'use strict'
const http = require('node:http')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')
const { spawn } = require('node:child_process')

const COOKIE = 'recall_rc'
const MAX_BODY = 64 * 1024
const MAX_CLIENTS = 16
const htmlPath = path.join(__dirname, 'remote.html')
const transitionsCssPath = path.join(__dirname, 'transitions.css')

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false
  const ba = Buffer.from(a)
  const bb = Buffer.from(b)
  if (ba.length !== bb.length) return false
  return crypto.timingSafeEqual(ba, bb)
}

function parseCookies(header) {
  const out = {}
  if (!header) return out
  for (const part of String(header).split(';')) {
    const idx = part.indexOf('=')
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim())
  }
  return out
}

function lanAddress() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const info of list || []) {
      if (info.family === 'IPv4' && !info.internal) return info.address
    }
  }
  return '127.0.0.1'
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (c) => {
      size += c.length
      if (size > MAX_BODY) {
        req.destroy()
        reject(Object.assign(Error('Payload too large'), { status: 413 }))
        return
      }
      chunks.push(c)
    })
    req.on('end', () => {
      if (!chunks.length) return resolve({})
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        reject(Object.assign(Error('Invalid JSON'), { status: 400 }))
      }
    })
    req.on('error', reject)
  })
}

function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    ...extraHeaders,
  })
  res.end(body)
}

function findCloudflared() {
  const names = process.platform === 'win32' ? ['cloudflared.exe', 'cloudflared'] : ['cloudflared']
  const dirs = [
    path.join(os.homedir(), '.local', 'bin'),
    ...(process.env.PATH || '').split(path.delimiter),
  ]
  for (const d of dirs) {
    if (!d) continue
    for (const n of names) {
      const p = path.join(d, n)
      if (fs.existsSync(p) && fs.statSync(p).isFile()) return p
    }
  }
  return ''
}

function createRemoteServer(handlers) {
  let server = null
  let port = 0
  let host = '127.0.0.1'
  let lan = false
  let mode = 'local' // local | lan | tunnel
  let tunnelProc = null
  let tunnelUrl = ''
  let token = crypto.randomBytes(24).toString('base64url')
  const sessions = new Set()
  const clients = new Set()
  const attempts = new Map()

  function status() {
    const publicHost = lan ? lanAddress() : '127.0.0.1'
    const activeUrl = mode === 'tunnel' && tunnelUrl ? tunnelUrl + '/' : (server ? `http://${publicHost}:${port}/` : '')
    return {
      running: Boolean(server),
      mode,
      host,
      lan,
      tunnel: mode === 'tunnel',
      tunnelUrl,
      tunnelAvailable: Boolean(findCloudflared()),
      port,
      url: activeUrl,
      pairUrl: activeUrl ? `${activeUrl}?token=${token}` : '',
      token,
      clients: clients.size,
    }
  }

  function isSecureReq(req) {
    return String(req.headers['x-forwarded-proto'] || '').toLowerCase() === 'https'
  }

  function rateOk(ip) {
    const now = Date.now()
    const rec = attempts.get(ip) || { count: 0, until: 0 }
    if (rec.until > now) return false
    if (rec.until && rec.until <= now) {
      rec.count = 0
      rec.until = 0
    }
    attempts.set(ip, rec)
    return true
  }

  function markFail(ip) {
    const rec = attempts.get(ip) || { count: 0, until: 0 }
    rec.count += 1
    if (rec.count >= 8) rec.until = Date.now() + 60_000
    attempts.set(ip, rec)
  }

  function isAuthed(req, urlObj) {
    const auth = req.headers.authorization || ''
    if (auth.startsWith('Bearer ') && safeEqual(auth.slice(7).trim(), token)) return true
    const q = urlObj.searchParams.get('token')
    if (q && safeEqual(q, token)) return true
    const c = parseCookies(req.headers.cookie)[COOKIE]
    if (c && sessions.has(c)) return true
    return false
  }

  function broadcast(event, payload) {
    if (!clients.size) return
    const frame = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`
    for (const res of clients) {
      try {
        res.write(frame)
      } catch {
        clients.delete(res)
      }
    }
  }

  async function handle(req, res) {
    const ip = req.socket.remoteAddress || 'unknown'
    const urlObj = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`)
    const pathname = urlObj.pathname

    if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/transitions.css') {
      res.writeHead(200, {
        'Content-Type': 'text/css; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      })
      res.end(req.method === 'HEAD' ? undefined : fs.readFileSync(transitionsCssPath))
      return
    }

    if ((req.method === 'GET' || req.method === 'HEAD') && (pathname === '/' || pathname === '/index.html')) {
      const qToken = urlObj.searchParams.get('token')
      const headers = {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy':
          "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'",
      }
      if (qToken && req.method === 'GET') {
        if (!rateOk(ip)) return sendJson(res, 429, { error: 'Too many attempts. Wait a minute.' })
        if (safeEqual(qToken, token)) {
          const sid = crypto.randomBytes(24).toString('base64url')
          sessions.add(sid)
          headers['Set-Cookie'] = `${COOKIE}=${encodeURIComponent(sid)}; HttpOnly; SameSite=Strict${isSecureReq(req) ? '; Secure' : ''}; Path=/`
          res.writeHead(302, { ...headers, Location: '/' })
          res.end()
          return
        }
        markFail(ip)
      }
      res.writeHead(200, headers)
      res.end(req.method === 'HEAD' ? undefined : fs.readFileSync(htmlPath))
      return
    }

    if (pathname === '/api/pair' && req.method === 'POST') {
      if (!rateOk(ip)) return sendJson(res, 429, { error: 'Too many attempts. Wait a minute.' })
      let body
      try {
        body = await readJson(req)
      } catch (e) {
        return sendJson(res, e.status || 400, { error: e.message })
      }
      if (!safeEqual(String(body.token || ''), token)) {
        markFail(ip)
        return sendJson(res, 401, { error: 'Invalid pairing token.' })
      }
      const sid = crypto.randomBytes(24).toString('base64url')
      sessions.add(sid)
      return sendJson(
        res,
        200,
        { ok: true },
        { 'Set-Cookie': `${COOKIE}=${encodeURIComponent(sid)}; HttpOnly; SameSite=Strict${isSecureReq(req) ? '; Secure' : ''}; Path=/` },
      )
    }

    if (!pathname.startsWith('/api/')) return sendJson(res, 404, { error: 'Not found' })
    if (!isAuthed(req, urlObj)) return sendJson(res, 401, { error: 'Unauthorized' })

    if (pathname === '/api/events' && req.method === 'GET') {
      if (clients.size >= MAX_CLIENTS) return sendJson(res, 503, { error: 'Too many remote clients' })
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      })
      res.write(': connected\n\n')
      clients.add(res)
      const ping = setInterval(() => {
        try {
          res.write(': ping\n\n')
        } catch {
          clearInterval(ping)
          clients.delete(res)
        }
      }, 20_000)
      req.on('close', () => {
        clearInterval(ping)
        clients.delete(res)
      })
      return
    }

    try {
      if (pathname === '/api/state' && req.method === 'GET') {
        return sendJson(res, 200, await handlers.getState())
      }
      if (pathname === '/api/providers' && req.method === 'GET') {
        const force = urlObj.searchParams.get('refresh') === '1'
        return sendJson(res, 200, await handlers.getProviders(force))
      }
      if (pathname === '/api/approvals' && req.method === 'GET') {
        return sendJson(res, 200, handlers.getApprovals())
      }
      if (pathname === '/api/skills' && req.method === 'GET') {
        return sendJson(res, 200, await handlers.getSkills())
      }
      if (pathname.startsWith('/api/session/') && req.method === 'GET') {
        const sid = decodeURIComponent(pathname.slice('/api/session/'.length))
        const offset = Math.max(0, Number(urlObj.searchParams.get('offset') || 0) | 0)
        return sendJson(res, 200, await handlers.getSession(sid, offset))
      }
      if (pathname.startsWith('/api/term/') && req.method === 'GET') {
        const sid = decodeURIComponent(pathname.slice('/api/term/'.length))
        return sendJson(res, 200, handlers.getTermOutput(sid))
      }
      if (pathname === '/api/diff' && req.method === 'GET') {
        const folder = urlObj.searchParams.get('folder') || ''
        return sendJson(res, 200, await handlers.getDiff(folder))
      }
      if (pathname === '/api/search' && req.method === 'GET') {
        const query = urlObj.searchParams.get('q') || ''
        const project = urlObj.searchParams.get('project') || ''
        const source = urlObj.searchParams.get('source') || ''
        return sendJson(res, 200, await handlers.search(query, project, source))
      }
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' })
      const body = await readJson(req)
      if (pathname === '/api/launch') {
        return sendJson(res, 200, await handlers.launch(body))
      }
      if (pathname === '/api/create') {
        return sendJson(res, 200, await handlers.create(body))
      }
      if (pathname === '/api/prompt') {
        return sendJson(res, 200, await handlers.prompt(body))
      }
      if (pathname === '/api/approval') {
        return sendJson(res, 200, handlers.approval(body))
      }
      if (pathname === '/api/auto-approve') {
        return sendJson(res, 200, handlers.setAutoApprove(Boolean(body.enabled)))
      }
      if (pathname === '/api/queue/remove') {
        return sendJson(res, 200, handlers.removeQueued(body))
      }
      if (pathname === '/api/interrupt') {
        return sendJson(res, 200, handlers.interrupt(body))
      }
      if (pathname === '/api/stop') {
        return sendJson(res, 200, handlers.stop(body))
      }
      if (pathname === '/api/handoff') {
        return sendJson(res, 200, await handlers.handoff(body))
      }
      if (pathname === '/api/seen') {
        return sendJson(res, 200, await handlers.seen(body))
      }
      if (pathname === '/api/sync') {
        return sendJson(res, 200, await handlers.sync())
      }
      if (pathname === '/api/logout') {
        const c = parseCookies(req.headers.cookie)[COOKIE]
        if (c) sessions.delete(c)
        return sendJson(res, 200, { ok: true }, { 'Set-Cookie': `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0` })
      }
      return sendJson(res, 404, { error: 'Not found' })
    } catch (e) {
      return sendJson(res, e.status || 400, { error: e.message || String(e) })
    }
  }

  function stopTunnel() {
    tunnelUrl = ''
    if (tunnelProc) {
      try { tunnelProc.kill() } catch {}
      tunnelProc = null
    }
  }

  async function startTunnel(localPort) {
    const bin = findCloudflared()
    if (!bin) throw Error('cloudflared is not installed. Install it or place cloudflared.exe in ~/.local/bin.')
    stopTunnel()
    return new Promise((resolve, reject) => {
      const proc = spawn(bin, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${localPort}`], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      tunnelProc = proc
      let settled = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        stopTunnel()
        reject(Error('Timed out waiting for Cloudflare HTTPS tunnel URL.'))
      }, 25_000)
      const inspect = (chunk) => {
        const txt = chunk.toString('utf8')
        // Ignore Cloudflare's control-plane URL (https://api.trycloudflare.com); only accept the assigned tunnel subdomain.
        for (const m of txt.matchAll(/https:\/\/([a-z0-9-]+)\.trycloudflare\.com/gi)) {
          const sub = m[1].toLowerCase()
          if (sub === 'api' || sub === 'www' || sub === 'dash' || !sub.includes('-')) continue
          if (!settled) {
            settled = true
            clearTimeout(timer)
            tunnelUrl = m[0]
            resolve(tunnelUrl)
            return
          }
        }
      }
      proc.stdout.on('data', inspect)
      proc.stderr.on('data', inspect)
      proc.on('error', (err) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        stopTunnel()
        reject(err)
      })
      proc.on('exit', (code) => {
        tunnelProc = null
        tunnelUrl = ''
        if (!settled) {
          settled = true
          clearTimeout(timer)
          reject(Error(`cloudflared exited (${code}) before opening tunnel.`))
        }
      })
    })
  }

  async function start(opts = {}) {
    const wantMode = opts.mode || (opts.lan ? 'lan' : 'local')
    const wantLan = wantMode === 'lan'
    const wantPort = Number.isInteger(opts.port) && opts.port >= 0 && opts.port <= 65535 ? opts.port : 3789
    if (server && wantMode === mode) return status()
    if (server) await stop()
    mode = wantMode
    lan = wantLan
    host = lan ? '0.0.0.0' : '127.0.0.1'
    await new Promise((resolve, reject) => {
      const srv = http.createServer((req, res) => {
        handle(req, res).catch((err) => {
          if (!res.headersSent) sendJson(res, 500, { error: err.message || 'Internal error' })
        })
      })
      srv.on('error', reject)
      srv.listen(wantPort, host, () => {
        server = srv
        port = srv.address().port
        resolve()
      })
    })
    if (mode === 'tunnel') {
      try {
        await startTunnel(port)
      } catch (err) {
        await stop()
        throw err
      }
    }
    return status()
  }

  async function stop() {
    stopTunnel()
    for (const res of clients) {
      try {
        res.end()
      } catch {}
    }
    clients.clear()
    if (!server) return status()
    const srv = server
    server = null
    port = 0
    await new Promise((resolve) => srv.close(() => resolve()))
    return status()
  }

  function rotateToken() {
    token = crypto.randomBytes(24).toString('base64url')
    sessions.clear()
    for (const res of clients) {
      try {
        res.end()
      } catch {}
    }
    clients.clear()
    attempts.clear()
    return status()
  }

  return { start, stop, status, rotateToken, broadcast }
}

module.exports = { createRemoteServer }
