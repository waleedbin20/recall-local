'use strict'
const http = require('node:http')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')
const { spawn } = require('node:child_process')
const { createPreviewGuard } = require('./preview-guard.cjs')
const {
  SESSION_TTL_MS,
  MAX_SESSIONS,
  hashSession,
  normalizeHostname,
  normalizeProtocol,
  loadRemoteConfig,
  saveRemoteConfig,
  publicTunnelConfig,
} = require('./remote-config.cjs')

const STATIC_MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
}

function resolveMobileOutDir() {
  const candidates = []
  if (process.resourcesPath) candidates.push(path.join(process.resourcesPath, 'mobile-web'))
  candidates.push(path.join(__dirname, '..', 'mobile-web', 'out'))
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'index.html'))) return path.resolve(dir)
  }
  return ''
}

const COOKIE = 'recall_rc'
const MAX_BODY = 64 * 1024
const MAX_CLIENTS = 16
const htmlPath = path.join(__dirname, 'remote.html')
const transitionsCssPath = path.join(__dirname, 'transitions.css')
const markdownJsPath = path.join(__dirname, 'markdown.js')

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
  let cfg = loadRemoteConfig()
  let token = cfg.token
  let tunnelProc = null
  let tunnelUrl = ''
  let tunnelState = 'off' // off | starting | connected | reconnecting | error
  let tunnelReconnects = 0
  let lastTunnelConnectedAt = ''
  let lastTunnelError = ''
  let tunnelStopping = false
  let tunnelRetryTimer = null
  let tunnelRetryDelay = 2000
  const sessions = new Map() // sha256(sid) -> expiryMs
  for (const s of cfg.sessions || []) sessions.set(s.hash, Number(s.exp))
  const clients = new Set()
  const attempts = new Map()
  const mobileOutDir = resolveMobileOutDir()

  function persistAuthState() {
    const now = Date.now()
    const pruned = []
    for (const [h, exp] of sessions.entries()) {
      if (exp > now) pruned.push({ hash: h, exp })
      else sessions.delete(h)
    }
    cfg.token = token
    cfg.sessions = pruned.slice(-MAX_SESSIONS)
    try { saveRemoteConfig(cfg) } catch {}
  }

  function createSessionCookie(req) {
    const sid = crypto.randomBytes(24).toString('base64url')
    const exp = Date.now() + SESSION_TTL_MS
    sessions.set(hashSession(sid), exp)
    while (sessions.size > MAX_SESSIONS) {
      const oldest = sessions.keys().next().value
      if (oldest) sessions.delete(oldest)
      else break
    }
    persistAuthState()
    const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000)
    return `${COOKIE}=${encodeURIComponent(sid)}; HttpOnly; SameSite=Strict${isSecureReq(req) ? '; Secure' : ''}; Path=/; Max-Age=${maxAgeSec}`
  }

  function setTunnelState(nextState, errMsg = '') {
    tunnelState = nextState
    if (nextState === 'connected') {
      lastTunnelConnectedAt = new Date().toISOString()
      lastTunnelError = ''
      tunnelRetryDelay = 2000
    } else if (errMsg) {
      lastTunnelError = String(errMsg).slice(0, 240)
    }
    broadcast('tunnel', { tunnelState, tunnelUrl, tunnelReconnects, lastTunnelConnectedAt, lastTunnelError })
  }
  // Session-scoped loopback-only preview proxy state (cleared on stop / owner exit / token rotate).
  const previews = new Map() // sid -> { cap, sid, port, label, startedAt, reachable, lastError, ownerPids, rootSig }
  const caps = new Map() // cap -> sid
  let previewWatchTimer = null
  const previewGuard = createPreviewGuard({
    getSessionRootPids: typeof handlers.getSessionRootPids === 'function' ? handlers.getSessionRootPids : () => [],
    getOwnPort: () => port,
    ...(handlers.previewGuardOptions || {}),
  })
  const MAX_PREVIEW_REQ_BYTES = 2 * 1024 * 1024
  const MAX_PREVIEW_RES_BYTES = 16 * 1024 * 1024

  function ensurePreviewWatchdog() {
    if (!previews.size) {
      if (previewWatchTimer) {
        clearInterval(previewWatchTimer)
        previewWatchTimer = null
      }
      return
    }
    if (previewWatchTimer) return
    previewWatchTimer = setInterval(() => {
      for (const pv of [...previews.values()]) {
        previewGuard.verifyPortOwnership(pv.sid, pv.port, { fresh: true }).then((own) => {
          const cur = previews.get(pv.sid)
          if (!cur || cur.cap !== pv.cap) return
          if (!own.owned || own.rootSig !== cur.rootSig) {
            stopPreview(pv.sid)
          }
        }).catch(() => {
          const cur = previews.get(pv.sid)
          if (cur && cur.cap === pv.cap) stopPreview(pv.sid)
        })
      }
    }, 2000)
    previewWatchTimer.unref?.()
  }

  function validatePreviewPort(raw) {
    const n = Number(raw)
    if (!Number.isInteger(n) || n < 1024 || n > 65535) {
      throw Object.assign(Error('Choose a valid local port between 1024 and 65535.'), { status: 400 })
    }
    if (port && n === port) {
      throw Object.assign(Error('Cannot preview Recall Remote Control’s own port.'), { status: 400 })
    }
    return n
  }

  function probeLoopback(targetPort) {
    return new Promise((resolve) => {
      const req = http.request(
        { hostname: '127.0.0.1', family: 4, port: targetPort, path: '/', method: 'GET', timeout: 2000 },
        (resp) => {
          resp.resume()
          resolve({ reachable: true, statusCode: resp.statusCode || 200 })
        },
      )
      req.on('timeout', () => { req.destroy(); resolve({ reachable: false, error: 'Timed out connecting to 127.0.0.1:' + targetPort }) })
      req.on('error', (err) => resolve({ reachable: false, error: err.code === 'ECONNREFUSED' ? 'Nothing is listening on 127.0.0.1:' + targetPort : err.message }))
      req.end()
    })
  }

  function serializePreview(p) {
    if (!p) return null
    return {
      sid: p.sid,
      port: p.port,
      label: p.label || '',
      startedAt: p.startedAt,
      reachable: Boolean(p.reachable),
      lastError: p.lastError || '',
      url: `/preview/${p.cap}/`,
      status: p.reachable ? 'running' : 'unreachable',
    }
  }

  function listPreviews() {
    return [...previews.values()].map(serializePreview)
  }

  function stopPreview(sid) {
    previewGuard.invalidate(sid)
    const existing = previews.get(sid)
    if (existing) {
      caps.delete(existing.cap)
      previews.delete(sid)
      broadcast('preview', { sid, preview: null })
    }
    ensurePreviewWatchdog()
    return { ok: true }
  }

  function clearAllPreviews() {
    previewGuard.invalidate()
    previews.clear()
    caps.clear()
    ensurePreviewWatchdog()
  }

  async function startPreview({ sid, port: rawPort, label = '' }) {
    if (!sid || typeof sid !== 'string') throw Object.assign(Error('Missing session ID.'), { status: 400 })
    const targetPort = validatePreviewPort(rawPort)
    const ownership = await previewGuard.verifyPortOwnership(sid, targetPort, { fresh: true })
    if (!ownership.owned) {
      throw Object.assign(Error(ownership.reason || 'Port is not owned by this session’s process tree.'), { status: 403 })
    }
    const probe = await probeLoopback(targetPort)
    stopPreview(sid)
    const cap = crypto.randomBytes(24).toString('base64url')
    const rec = {
      cap,
      sid,
      port: targetPort,
      label: String(label || '').slice(0, 80),
      startedAt: new Date().toISOString(),
      reachable: probe.reachable,
      lastError: probe.reachable ? '' : (probe.error || 'Unreachable'),
      ownerPids: ownership.pids,
      rootSig: ownership.rootSig,
    }
    previews.set(sid, rec)
    caps.set(cap, sid)
    ensurePreviewWatchdog()
    const pub = serializePreview(rec)
    broadcast('preview', { sid, preview: pub })
    return pub
  }

  function rewritePreviewHtml(html, prefix, targetPort) {
    let out = html
    // Strip meta CSP and <base> tags so upstream cannot break path scoping or escape the sandbox.
    out = out.replace(/<meta[^>]+http-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/gi, '')
    out = out.replace(/<base\b[^>]*>/gi, '')
    // Rewrite root-relative href/src/action/poster (skip //, data:, mailto:, javascript:, #).
    out = out.replace(/\b(href|src|action|poster)\s*=\s*(["'])\/(?!\/)/gi, `$1=$2${prefix}/`)
    // Rewrite same-origin absolute localhost URLs targeting this exact preview port.
    const sameOriginRe = new RegExp(`\\b(href|src|action|poster)\\s*=\\s*(["'])https?://(?:127\\.0\\.0\\.1|localhost):${targetPort}(?=\\/|["'])`, 'gi')
    out = out.replace(sameOriginRe, `$1=$2${prefix}`)
    // Rewrite root-relative srcset URLs.
    out = out.replace(/\bsrcset\s*=\s*(["'])([^"']+)\1/gi, (_, q, val) => {
      const fixed = val
        .split(',')
        .map((entry) => entry.replace(/^(\s*)\/(?!\/)/, `$1${prefix}/`))
        .join(',')
      return `srcset=${q}${fixed}${q}`
    })
    return out
  }

  function rewritePreviewCss(css, prefix) {
    return css.replace(/url\(\s*(["']?)\/(?!\/)/gi, `url($1${prefix}/`)
  }

  function rewriteLocationHeader(loc, prefix, targetPort) {
    if (!loc) return { blocked: false, value: '' }
    const s = String(loc).trim()
    if (s.startsWith('/') && !s.startsWith('//')) return { blocked: false, value: prefix + s }
    try {
      const u = new URL(s)
      const isLocal = u.hostname === '127.0.0.1' || u.hostname === 'localhost'
      if (isLocal && Number(u.port || (u.protocol === 'https:' ? 443 : 80)) === targetPort) {
        return { blocked: false, value: prefix + u.pathname + u.search + u.hash }
      }
      return { blocked: true, value: '' }
    } catch {
      return { blocked: false, value: s }
    }
  }

  async function handlePreviewRequest(req, res, urlObj) {
    const rest = urlObj.pathname.slice('/preview/'.length)
    const slashIdx = rest.indexOf('/')
    const cap = slashIdx >= 0 ? rest.slice(0, slashIdx) : rest
    const rawSub = slashIdx >= 0 ? rest.slice(slashIdx) : '/'
    const sid = caps.get(cap)
    if (!sid) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
      res.end('Preview not active or stopped.')
      return
    }
    const pv = previews.get(sid)
    if (!pv) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end('Preview stopped.')
      return
    }
    // Fail closed if the session exited, process tree changed, or port ownership was lost.
    const ownership = await previewGuard.verifyPortOwnership(sid, pv.port)
    if (!ownership.owned || ownership.rootSig !== pv.rootSig) {
      stopPreview(sid)
      res.writeHead(403, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': 'sandbox',
      })
      res.end('Preview revoked: ' + (ownership.reason || 'port is no longer owned by this session.'))
      return
    }
    if (slashIdx < 0) {
      res.writeHead(302, {
        Location: `/preview/${cap}/`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': 'sandbox allow-scripts allow-forms allow-modals allow-popups',
      })
      res.end()
      return
    }
    const normalizedPath = path.posix.normalize(rawSub.startsWith('/') ? rawSub : '/' + rawSub)
    const safePath = (normalizedPath.startsWith('/') ? normalizedPath : '/' + normalizedPath) + (urlObj.search || '')
    const prefix = `/preview/${cap}`
    const allowedMethods = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])
    if (!allowedMethods.has(req.method || 'GET')) {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end('Method not allowed')
      return
    }
    const fwdHeaders = {}
    for (const [k, v] of Object.entries(req.headers)) {
      const lk = k.toLowerCase()
      // Never forward Recall cookies, auth headers, or proxy metadata to the previewed app!
      if (['host', 'cookie', 'authorization', 'proxy-authorization', 'origin', 'referer', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'connection', 'keep-alive', 'accept-encoding'].includes(lk)) continue
      fwdHeaders[k] = v
    }
    fwdHeaders.host = `127.0.0.1:${pv.port}`
    fwdHeaders['accept-encoding'] = 'identity'

    let reqBytes = 0
    const reqChunks = []
    let aborted = false
    req.on('data', (c) => {
      reqBytes += c.length
      if (reqBytes > MAX_PREVIEW_REQ_BYTES) {
        aborted = true
        req.destroy()
        if (!res.headersSent) {
          res.writeHead(413, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
          res.end('Preview request too large.')
        }
        return
      }
      reqChunks.push(c)
    })
    req.on('end', () => {
      if (aborted) return
      const upBody = Buffer.concat(reqChunks)
      if (upBody.length) fwdHeaders['content-length'] = String(upBody.length)
      const upReq = http.request(
        { hostname: '127.0.0.1', family: 4, port: pv.port, path: safePath, method: req.method, headers: fwdHeaders, timeout: 10_000 },
        (upRes) => {
          const code = upRes.statusCode || 200
          const outHeaders = {
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
            'Referrer-Policy': 'no-referrer',
            'X-Recall-Preview': 'session-scoped',
            // Force opaque null origin even on direct top-level navigation!
            'Content-Security-Policy': 'sandbox allow-scripts allow-forms allow-modals allow-popups',
          }
          for (const [k, v] of Object.entries(upRes.headers)) {
            const lk = k.toLowerCase()
            if (['set-cookie', 'content-security-policy', 'content-security-policy-report-only', 'x-frame-options', 'content-length', 'transfer-encoding', 'connection', 'keep-alive', 'access-control-allow-origin', 'access-control-allow-credentials'].includes(lk)) continue
            if (lk === 'location') {
              const rw = rewriteLocationHeader(v, prefix, pv.port)
              if (rw.blocked) {
                upRes.resume()
                res.writeHead(502, { ...outHeaders, 'Content-Type': 'text/plain; charset=utf-8' })
                res.end('Preview blocked redirect outside 127.0.0.1:' + pv.port)
                return
              }
              outHeaders.location = rw.value
              continue
            }
            outHeaders[k] = v
          }
          pv.reachable = true
          pv.lastError = ''
          const ct = String(upRes.headers['content-type'] || '').toLowerCase()
          let total = 0
          const chunks = []
          upRes.on('data', (chunk) => {
            total += chunk.length
            if (total > MAX_PREVIEW_RES_BYTES) {
              upRes.destroy()
              if (!res.headersSent) {
                res.writeHead(502, { ...outHeaders, 'Content-Type': 'text/plain; charset=utf-8' })
                res.end('Preview response exceeded 16 MiB cap.')
              }
              return
            }
            chunks.push(chunk)
          })
          upRes.on('end', () => {
            if (res.headersSent) return
            let body = Buffer.concat(chunks)
            if (ct.includes('text/html')) {
              body = Buffer.from(rewritePreviewHtml(body.toString('utf8'), prefix, pv.port), 'utf8')
            } else if (ct.includes('text/css')) {
              body = Buffer.from(rewritePreviewCss(body.toString('utf8'), prefix), 'utf8')
            }
            outHeaders['Content-Length'] = String(body.length)
            res.writeHead(code, outHeaders)
            res.end(req.method === 'HEAD' ? undefined : body)
          })
        },
      )
      upReq.on('timeout', () => {
        upReq.destroy()
        pv.reachable = false
        pv.lastError = 'Timed out connecting to 127.0.0.1:' + pv.port
        if (!res.headersSent) {
          res.writeHead(504, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': 'sandbox' })
          res.end('Preview timed out.')
        }
      })
      upReq.on('error', (err) => {
        pv.reachable = false
        pv.lastError = err.code === 'ECONNREFUSED' ? 'Nothing is listening on 127.0.0.1:' + pv.port : err.message
        if (!res.headersSent) {
          res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': 'sandbox' })
          res.end('Preview unreachable: ' + pv.lastError)
        }
      })
      if (upBody.length) upReq.write(upBody)
      upReq.end()
    })
  }

  function status() {
    const publicHost = lan ? lanAddress() : '127.0.0.1'
    const activeUrl = mode === 'tunnel' && tunnelUrl ? tunnelUrl.replace(/\/$/, '') + '/' : (server ? `http://${publicHost}:${port}/` : '')
    return {
      running: Boolean(server),
      mode,
      host,
      lan,
      tunnel: mode === 'tunnel',
      tunnelUrl,
      tunnelState,
      tunnelReconnects,
      lastTunnelConnectedAt,
      lastTunnelError,
      tunnelAvailable: Boolean(findCloudflared()),
      mobileAppBundled: Boolean(resolveMobileOutDir()),
      config: publicTunnelConfig(cfg),
      port,
      url: activeUrl,
      pairUrl: activeUrl ? `${activeUrl}?token=${token}` : '',
      token,
      clients: clients.size,
      previews: listPreviews(),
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
    if (c) {
      const h = hashSession(c)
      const exp = sessions.get(h)
      if (exp && exp > Date.now()) return true
      if (exp) {
        sessions.delete(h)
        persistAuthState()
      }
    }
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

    if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/markdown.js') {
      res.writeHead(200, {
        'Content-Type': 'text/javascript; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      })
      res.end(req.method === 'HEAD' ? undefined : fs.readFileSync(markdownJsPath))
      return
    }

    const activeMobileDir = mobileOutDir || resolveMobileOutDir()
    const htmlCsp =
      "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data: blob:; frame-src 'self'; manifest-src 'self'; font-src 'self' data:; base-uri 'none'; form-action 'none'"

    if ((req.method === 'GET' || req.method === 'HEAD') && (pathname === '/' || pathname === '/index.html')) {
      const qToken = urlObj.searchParams.get('token')
      const headers = {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': htmlCsp,
      }
      if (qToken && req.method === 'GET') {
        if (!rateOk(ip)) return sendJson(res, 429, { error: 'Too many attempts. Wait a minute.' })
        if (safeEqual(qToken, token)) {
          headers['Set-Cookie'] = createSessionCookie(req)
          res.writeHead(302, { ...headers, Location: '/' })
          res.end()
          return
        }
        markFail(ip)
      }
      const indexFile = activeMobileDir ? path.join(activeMobileDir, 'index.html') : htmlPath
      res.writeHead(200, headers)
      res.end(req.method === 'HEAD' ? undefined : fs.readFileSync(indexFile))
      return
    }

    // Serve static assets emitted by the Next.js export (strictly contained inside mobile-web/out).
    if ((req.method === 'GET' || req.method === 'HEAD') && activeMobileDir && !pathname.startsWith('/api/') && !pathname.startsWith('/preview/')) {
      let decodedPath
      try { decodedPath = decodeURIComponent(pathname) } catch { return sendJson(res, 400, { error: 'Bad path' }) }
      const rel = decodedPath.replace(/^\/+/, '')
      const resolved = path.resolve(activeMobileDir, rel)
      if (resolved.startsWith(activeMobileDir + path.sep) && fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
        const ext = path.extname(resolved).toLowerCase()
        const isImmutable = decodedPath.startsWith('/_next/static/')
        res.writeHead(200, {
          'Content-Type': STATIC_MIME[ext] || 'application/octet-stream',
          'Cache-Control': isImmutable ? 'public, max-age=31536000, immutable' : 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'no-referrer',
        })
        res.end(req.method === 'HEAD' ? undefined : fs.readFileSync(resolved))
        return
      }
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
      return sendJson(
        res,
        200,
        { ok: true },
        { 'Set-Cookie': createSessionCookie(req) },
      )
    }

    if (pathname.startsWith('/preview/')) {
      await handlePreviewRequest(req, res, urlObj)
      return
    }

    if (!pathname.startsWith('/api/')) return sendJson(res, 404, { error: 'Not found' })
    // Reject opaque null Origin (e.g., sandboxed preview iframe JS) and cross-origin calls on Recall APIs.
    const reqOrigin = req.headers.origin
    if (reqOrigin !== undefined) {
      let originOk = false
      if (reqOrigin !== 'null') {
        try {
          const parsedO = new URL(reqOrigin)
          originOk = parsedO.host === req.headers.host
        } catch {
          originOk = false
        }
      }
      if (!originOk) return sendJson(res, 403, { error: 'Cross-origin or sandboxed request denied.' })
    }
    if (!isAuthed(req, urlObj)) return sendJson(res, 401, { error: 'Unauthorized' })

    if (pathname === '/api/events' && req.method === 'GET') {
      if (clients.size >= MAX_CLIENTS) return sendJson(res, 503, { error: 'Too many remote clients' })
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      })
      res.write(`event: ping\ndata: ${JSON.stringify({ ts: Date.now(), tunnelState })}\n\n`)
      clients.add(res)
      const ping = setInterval(() => {
        try {
          res.write(`event: ping\ndata: ${JSON.stringify({ ts: Date.now(), tunnelState })}\n\n`)
        } catch {
          clearInterval(ping)
          clients.delete(res)
        }
      }, 12_000)
      req.on('close', () => {
        clearInterval(ping)
        clients.delete(res)
      })
      return
    }

    try {
      if (pathname === '/api/state' && req.method === 'GET') {
        const st = await handlers.getState()
        return sendJson(res, 200, { ...st, tunnelState })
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
      if (pathname.startsWith('/api/media/') && (req.method === 'GET' || req.method === 'HEAD')) {
        const rest = pathname.slice('/api/media/'.length).split('/')
        if (rest.length !== 2) return sendJson(res, 404, { error: 'Media not found' })
        const sid = decodeURIComponent(rest[0])
        const mediaId = decodeURIComponent(rest[1])
        const item = handlers.getMedia ? handlers.getMedia(sid, mediaId) : null
        if (!item) return sendJson(res, 404, { error: 'Media not found' })
        res.writeHead(200, {
          'Content-Type': item.mimeType,
          'Content-Length': String(item.bytes),
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'no-referrer',
          'Content-Security-Policy': "default-src 'none'",
        })
        res.end(req.method === 'HEAD' ? undefined : item.buffer)
        return
      }
      if (pathname === '/api/previews' && req.method === 'GET') {
        return sendJson(res, 200, listPreviews())
      }
      if (pathname.startsWith('/api/session/') && req.method === 'GET') {
        const sid = decodeURIComponent(pathname.slice('/api/session/'.length))
        const offset = Math.max(0, Number(urlObj.searchParams.get('offset') || 0) | 0)
        const [sessionData, owned] = await Promise.all([
          handlers.getSession(sid, offset),
          previewGuard.listOwnedPorts(sid),
        ])
        return sendJson(res, 200, {
          ...sessionData,
          preview: previews.has(sid) ? serializePreview(previews.get(sid)) : null,
          ownedPorts: owned.ports,
          ownedPortsOk: owned.ok,
          ownedPortsReason: owned.reason || '',
        })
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
      if (pathname === '/api/stop' && req.method === 'POST') {
        stopPreview(body.sid)
        return sendJson(res, 200, handlers.stop(body))
      }
      if (pathname === '/api/preview/start') {
        return sendJson(res, 200, await startPreview(body))
      }
      if (pathname === '/api/preview/stop') {
        return sendJson(res, 200, stopPreview(String(body.sid || '')))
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
      if (pathname === '/api/tunnel/reconnect') {
        return sendJson(res, 200, await reconnectTunnel())
      }
      if (pathname === '/api/logout') {
        const c = parseCookies(req.headers.cookie)[COOKIE]
        if (c) {
          sessions.delete(hashSession(c))
          persistAuthState()
        }
        return sendJson(res, 200, { ok: true }, { 'Set-Cookie': `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0` })
      }
      return sendJson(res, 404, { error: 'Not found' })
    } catch (e) {
      return sendJson(res, e.status || 400, { error: e.message || String(e) })
    }
  }

  function stopTunnel() {
    tunnelStopping = true
    if (tunnelRetryTimer) {
      clearTimeout(tunnelRetryTimer)
      tunnelRetryTimer = null
    }
    tunnelUrl = ''
    if (tunnelProc) {
      try { tunnelProc.kill() } catch {}
      tunnelProc = null
    }
    setTunnelState('off')
  }

  function scheduleTunnelReconnect(localPort) {
    if (tunnelStopping || mode !== 'tunnel' || !server || tunnelRetryTimer) return
    const delay = tunnelRetryDelay
    tunnelRetryDelay = Math.min(30_000, delay * 2)
    tunnelReconnects += 1
    setTunnelState('reconnecting', `Reconnecting Cloudflare tunnel in ${Math.round(delay / 1000)}s…`)
    tunnelRetryTimer = setTimeout(() => {
      tunnelRetryTimer = null
      if (tunnelStopping || mode !== 'tunnel' || !server) return
      startTunnel(localPort).catch((err) => {
        if (!tunnelStopping && mode === 'tunnel' && server) {
          setTunnelState('reconnecting', err.message || 'Tunnel retry failed')
          scheduleTunnelReconnect(localPort)
        }
      })
    }, delay)
    tunnelRetryTimer.unref?.()
  }

  async function startTunnel(localPort) {
    const bin = findCloudflared()
    if (!bin) throw Error('cloudflared is not installed. Place cloudflared.exe in ~/.local/bin.')
    if (tunnelRetryTimer) {
      clearTimeout(tunnelRetryTimer)
      tunnelRetryTimer = null
    }
    if (tunnelProc) {
      tunnelStopping = true
      try { tunnelProc.kill() } catch {}
      tunnelProc = null
    }
    tunnelStopping = false
    const proto = normalizeProtocol(cfg.protocol)
    const isNamed = cfg.tunnelMode === 'named'
    if (isNamed && (!cfg.namedToken || !cfg.namedHostname)) {
      throw Error('Named tunnel mode requires both an HTTPS hostname and a Cloudflare tunnel token.')
    }
    setTunnelState('starting')
    const baseArgs = ['tunnel', '--no-autoupdate', '--protocol', proto, '--heartbeat-interval', '5s', '--heartbeat-count', '5']
    const cfArgs = isNamed ? [...baseArgs, 'run'] : [...baseArgs, '--url', `http://127.0.0.1:${localPort}`]
    // Pass TUNNEL_TOKEN via environment variable — never expose secrets in process argv!
    const cfEnv = isNamed ? { ...process.env, TUNNEL_TOKEN: cfg.namedToken } : { ...process.env }

    return new Promise((resolve, reject) => {
      const proc = spawn(bin, cfArgs, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: cfEnv,
      })
      tunnelProc = proc
      let settled = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        tunnelStopping = true
        try { proc.kill() } catch {}
        tunnelProc = null
        setTunnelState('error', 'Timed out waiting for Cloudflare tunnel connection.')
        reject(Error('Timed out waiting for Cloudflare HTTPS tunnel URL.'))
      }, 30_000)

      const inspect = (chunk) => {
        const txt = chunk.toString('utf8')
        if (isNamed) {
          if (/Registered tunnel connection|Connection .* registered/i.test(txt)) {
            tunnelUrl = cfg.namedHostname
            setTunnelState('connected')
            if (!settled) {
              settled = true
              clearTimeout(timer)
              resolve(tunnelUrl)
            }
          }
          return
        }
        // Quick Tunnel: ignore Cloudflare control-plane URLs (api/www/dash).
        for (const m of txt.matchAll(/https:\/\/([a-z0-9-]+)\.trycloudflare\.com/gi)) {
          const sub = m[1].toLowerCase()
          if (sub === 'api' || sub === 'www' || sub === 'dash' || !sub.includes('-')) continue
          tunnelUrl = m[0]
          setTunnelState('connected')
          if (!settled) {
            settled = true
            clearTimeout(timer)
            resolve(tunnelUrl)
            return
          }
        }
      }
      proc.stdout.on('data', inspect)
      proc.stderr.on('data', inspect)
      proc.on('error', (err) => {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          setTunnelState('error', err.message)
          reject(err)
          return
        }
        scheduleTunnelReconnect(localPort)
      })
      proc.on('exit', (code) => {
        if (tunnelProc === proc) tunnelProc = null
        if (!settled) {
          settled = true
          clearTimeout(timer)
          const msg = `cloudflared exited (${code}) before opening tunnel.`
          setTunnelState('error', msg)
          reject(Error(msg))
          return
        }
        if (!tunnelStopping && mode === 'tunnel' && server) {
          tunnelUrl = ''
          scheduleTunnelReconnect(localPort)
        }
      })
    })
  }

  async function reconnectTunnel() {
    if (!server || mode !== 'tunnel') return status()
    tunnelRetryDelay = 2000
    try {
      await startTunnel(port)
    } catch (err) {
      setTunnelState('reconnecting', err.message || 'Reconnect failed')
      scheduleTunnelReconnect(port)
    }
    return status()
  }

  async function updateConfig(patch = {}) {
    const next = { ...cfg }
    if (patch.tunnelMode === 'named' || patch.tunnelMode === 'quick') next.tunnelMode = patch.tunnelMode
    if (patch.namedHostname !== undefined) next.namedHostname = normalizeHostname(patch.namedHostname)
    if (patch.clearNamedToken) next.namedToken = ''
    else if (typeof patch.namedToken === 'string' && patch.namedToken.trim()) next.namedToken = patch.namedToken.trim()
    if (patch.protocol !== undefined) next.protocol = normalizeProtocol(patch.protocol)
    if (patch.stayAwake !== undefined) next.stayAwake = Boolean(patch.stayAwake)
    if (patch.autoStart !== undefined) next.autoStart = Boolean(patch.autoStart)
    cfg = next
    saveRemoteConfig(cfg)
    if (server && mode === 'tunnel' && (patch.tunnelMode || patch.protocol || patch.namedHostname !== undefined || patch.namedToken || patch.clearNamedToken)) {
      await reconnectTunnel()
    }
    return status()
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
    clearAllPreviews()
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
    clearAllPreviews()
    token = crypto.randomBytes(24).toString('base64url')
    sessions.clear()
    persistAuthState()
    for (const res of clients) {
      try {
        res.end()
      } catch {}
    }
    clients.clear()
    attempts.clear()
    return status()
  }

  return {
    start,
    stop,
    status,
    rotateToken,
    reconnectTunnel,
    updateConfig,
    getConfig: () => publicTunnelConfig(cfg),
    broadcast,
    startPreview,
    stopPreview,
    listPreviews,
    getPreview: (sid) => serializePreview(previews.get(sid)),
    listOwnedPorts: (sid) => previewGuard.listOwnedPorts(sid),
  }
}

module.exports = { createRemoteServer }
