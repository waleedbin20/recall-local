'use strict'
const { spawn } = require('node:child_process')
const readline = require('node:readline')
const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')

const PREFS_FILE = path.join(os.homedir(), '.recall', 'runtime-prefs.json')
function loadPrefs() {
  try {
    return JSON.parse(fs.readFileSync(PREFS_FILE, 'utf8'))
  } catch {
    return { autoApprove: false }
  }
}
function savePrefs(p) {
  try {
    fs.mkdirSync(path.dirname(PREFS_FILE), { recursive: true })
    fs.writeFileSync(PREFS_FILE, JSON.stringify(p, null, 2), { mode: 0o600 })
  } catch {}
}

const crypto = require('node:crypto')
const MAX_EVENTS = 400
const MAX_DELTA_CHARS = 80_000
const MAX_MEDIA_ITEM_BYTES = 10 * 1024 * 1024
const MAX_RUN_MEDIA_BYTES = 32 * 1024 * 1024
const MAX_RUN_MEDIA_ITEMS = 32
const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

function sniffImageMime(buf) {
  if (!buf || buf.length < 12) return ''
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) return 'image/png'
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return 'image/gif'
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp'
  return ''
}

function sniffImageSize(buf, mime) {
  if (!buf) return null
  const valid = (w, h) => (Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0 && w <= 65535 && h <= 65535 ? { width: w, height: h } : null)
  if (mime === 'image/png' && buf.length >= 24 && buf.subarray(12, 16).toString('ascii') === 'IHDR') {
    return valid(buf.readUInt32BE(16), buf.readUInt32BE(20))
  }
  if (mime === 'image/gif' && buf.length >= 10) {
    return valid(buf.readUInt16LE(6), buf.readUInt16LE(8))
  }
  if (mime === 'image/jpeg') {
    let off = 2
    while (off + 4 < buf.length) {
      if (buf[off] !== 0xff) return null
      while (off < buf.length && buf[off] === 0xff) off++
      if (off >= buf.length) return null
      const marker = buf[off++]
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) continue
      if (off + 2 > buf.length) return null
      const segLen = buf.readUInt16BE(off)
      if (segLen < 2 || off + segLen > buf.length) return null
      const isSof = (marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)
      if (isSof && segLen >= 7 && off + 7 <= buf.length) {
        return valid(buf.readUInt16BE(off + 5), buf.readUInt16BE(off + 3))
      }
      off += segLen
    }
    return null
  }
  if (mime === 'image/webp' && buf.length >= 30) {
    const chunk = buf.subarray(12, 16).toString('ascii')
    if (chunk === 'VP8X' && buf.length >= 30) {
      return valid(buf.readUIntLE(24, 3) + 1, buf.readUIntLE(27, 3) + 1)
    }
    if (chunk === 'VP8L' && buf.length >= 25 && buf[20] === 0x2f) {
      const b0 = buf[21], b1 = buf[22], b2 = buf[23], b3 = buf[24]
      return valid(1 + (((b1 & 0x3f) << 8) | b0), 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)))
    }
    if (chunk === 'VP8 ' && buf.length >= 30 && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
      return valid(buf.readUInt16LE(26) & 0x3fff, buf.readUInt16LE(28) & 0x3fff)
    }
  }
  return null
}

function fmtBytes(n) {
  if (!Number.isFinite(n) || n <= 0) return '0 B'
  if (n < 1024) return n + ' B'
  if (n < 1024 * 1024) return Math.round(n / 1024) + ' KB'
  return (n / (1024 * 1024)).toFixed(1) + ' MB'
}

function detectAppDataDir(origin) {
  const s = String(origin || '').toLowerCase()
  if (s.includes('antigravity-ide')) return 'antigravity-ide'
  if (s.includes('antigravity-cli')) return 'antigravity-cli'
  if (s.includes('antigravity')) return 'antigravity'
  return 'antigravity-cli'
}

function summarizeToolArgs(raw) {
  if (!raw) return ''
  if (typeof raw === 'string') return raw.slice(0, 260)
  try {
    return JSON.stringify(raw).slice(0, 260)
  } catch {
    return String(raw).slice(0, 260)
  }
}

function extractTextFromContent(content) {
  if (!content) return ''
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part
        if (part && typeof part === 'object' && part.type === 'text' && typeof part.text === 'string') return part.text
        return ''
      })
      .filter(Boolean)
      .join('\n')
  }
  if (typeof content === 'object' && typeof content.text === 'string') return content.text
  return ''
}

function probeClaudeAuth(claudeExe) {
  return new Promise((resolve) => {
    if (!claudeExe || !fs.existsSync(claudeExe)) {
      return resolve({ installed: false, loggedIn: false, authMethod: 'missing', message: 'Claude Code CLI not found.' })
    }
    let out = ''
    let settled = false
    const done = (val) => {
      if (settled) return
      settled = true
      resolve(val)
    }
    const timer = setTimeout(() => {
      try { child.kill() } catch {}
      done({ installed: true, loggedIn: null, authMethod: 'unknown', message: 'Auth check timed out.' })
    }, 6000)
    let child
    try {
      child = spawn(claudeExe, ['auth', 'status'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (e) {
      clearTimeout(timer)
      return done({ installed: false, loggedIn: false, authMethod: 'error', message: e.message })
    }
    child.stdout.on('data', (d) => { out += d.toString('utf8') })
    child.on('error', (e) => {
      clearTimeout(timer)
      done({ installed: true, loggedIn: false, authMethod: 'error', message: e.message })
    })
    child.on('exit', () => {
      clearTimeout(timer)
      try {
        const j = JSON.parse(out.trim())
        const loggedIn = Boolean(j.loggedIn)
        done({
          installed: true,
          loggedIn,
          authMethod: j.authMethod || (loggedIn ? 'oauth' : 'none'),
          message: loggedIn ? 'Signed in and ready.' : 'Not signed in — open Login in Recall Desktop to run /login.',
        })
      } catch {
        done({ installed: true, loggedIn: null, authMethod: 'unknown', message: 'Could not parse auth status.' })
      }
    })
  })
}

function spawnCli(cli, argv, opts) {
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(cli)) {
    if (/[&|<>^%!"\r\n]/.test(cli)) throw Error('Unsupported CLI installation path.')
    const quoted = [cli, ...argv]
      .map((arg) => {
        const s = String(arg)
        if (/[\r\n]/.test(s)) throw Error('Unsupported CLI argument.')
        return /[\s"&|<>^%]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
      })
      .join(' ')
    const cmdExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe')
    return spawn(cmdExe, ['/d', '/s', '/c', '"' + quoted + '"'], { ...opts, windowsVerbatimArguments: true })
  }
  return spawn(cli, argv, opts)
}

function createProviderManager({ getTools, onEvent, onSyncNeeded, onExit }) {
  // sid -> session runtime state
  const runs = new Map()
  // global monotonic event sequence for SSE reconnects
  let globalSeq = 0
  let prefs = loadPrefs()
  let autoApprove = Boolean(prefs.autoApprove)
  // cached auth probe
  let healthCache = {
    claude: { installed: false, loggedIn: null, message: 'Not checked yet.', checkedAt: 0 },
    antigravity: { installed: false, loggedIn: true, message: 'Not checked yet.', checkedAt: 0 },
  }

  function pushEvent(run, kind, data = {}) {
    const { kind: payloadKind, ...restData } = data
    const ev = {
      ...restData,
      ...(payloadKind !== undefined ? { toolKind: payloadKind } : {}),
      seq: ++globalSeq,
      ts: new Date().toISOString(),
      sid: run.sid,
      source: run.source,
      kind,
    }
    if (kind === 'assistant_delta' && data.text) {
      run.draftText = ((run.draftText || '') + data.text).slice(-MAX_DELTA_CHARS)
      // Coalesce deltas with the same messageId even if tool_update/usage arrives between chunks.
      const match = data.messageId
        ? [...run.events].reverse().find((e) => e.kind === 'assistant_delta' && e.messageId === data.messageId)
        : run.events[run.events.length - 1]
      if (match && match.kind === 'assistant_delta' && (!data.messageId || match.messageId === data.messageId)) {
        match.text = (match.text + data.text).slice(-MAX_DELTA_CHARS)
        match.ts = ev.ts
        match.seq = ev.seq
        onEvent(ev)
        return ev
      }
    }
    if (kind === 'thought_delta' && data.text) {
      const match = data.messageId
        ? [...run.events].reverse().find((e) => e.kind === 'thought_delta' && e.messageId === data.messageId)
        : run.events[run.events.length - 1]
      if (match && match.kind === 'thought_delta' && (!data.messageId || match.messageId === data.messageId)) {
        match.text = (match.text + data.text).slice(-16000)
        match.ts = ev.ts
        match.seq = ev.seq
        onEvent(ev)
        return ev
      }
    }
    run.events.push(ev)
    if (run.events.length > MAX_EVENTS) run.events.splice(0, run.events.length - MAX_EVENTS)
    onEvent(ev)
    return ev
  }

  function setStatus(run, status, detail = '') {
    run.status = status
    run.statusDetail = detail
    pushEvent(run, 'status', { status, detail })
  }

  function storeMedia(run, { mimeType, base64, alt = '', label = '' }) {
    const declared = String(mimeType || '').toLowerCase().split(';')[0].trim()
    if (!ALLOWED_IMAGE_MIMES.has(declared)) {
      return { ok: false, reason: declared === 'image/svg+xml' ? 'SVG images are blocked inline for security.' : `Unsupported image type (${declared || 'unknown'}).`, mimeType: declared }
    }
    const cleanB64 = String(base64 || '').replace(/\s+/g, '')
    if (!cleanB64 || cleanB64.length > Math.ceil(MAX_MEDIA_ITEM_BYTES * 4 / 3) + 16 || !/^[A-Za-z0-9+/=]+$/.test(cleanB64)) {
      return { ok: false, reason: 'Invalid or oversized image payload.', mimeType: declared }
    }
    let buf
    try {
      buf = Buffer.from(cleanB64, 'base64')
    } catch {
      return { ok: false, reason: 'Could not decode image data.', mimeType: declared }
    }
    if (!buf.length || buf.length > MAX_MEDIA_ITEM_BYTES) {
      return { ok: false, reason: `Image exceeds ${fmtBytes(MAX_MEDIA_ITEM_BYTES)} limit.`, mimeType: declared, bytes: buf.length }
    }
    const sniffed = sniffImageMime(buf)
    if (!sniffed || sniffed !== declared) {
      return { ok: false, reason: 'Image bytes do not match declared MIME type.', mimeType: declared, bytes: buf.length }
    }
    const dims = sniffImageSize(buf, sniffed)
    if (!run.media) run.media = new Map()
    const mediaId = crypto.randomBytes(12).toString('base64url')
    run.media.set(mediaId, { mediaId, mimeType: sniffed, buffer: buf, bytes: buf.length, width: dims?.width, height: dims?.height, alt: String(alt || '').slice(0, 200), label: String(label || '').slice(0, 120), ts: new Date().toISOString() })
    let totalBytes = 0
    for (const item of run.media.values()) totalBytes += item.bytes
    while (run.media.size > MAX_RUN_MEDIA_ITEMS || totalBytes > MAX_RUN_MEDIA_BYTES) {
      const oldestKey = run.media.keys().next().value
      if (!oldestKey) break
      const old = run.media.get(oldestKey)
      run.media.delete(oldestKey)
      totalBytes -= old?.bytes || 0
    }
    return {
      ok: true,
      mediaId,
      mimeType: sniffed,
      bytes: buf.length,
      ...(dims ? { width: dims.width, height: dims.height } : {}),
      alt: String(alt || '').slice(0, 200),
      label: String(label || '').slice(0, 120),
      url: `/api/media/${encodeURIComponent(run.sid)}/${encodeURIComponent(mediaId)}`,
    }
  }

  function emitContentParts(run, content, baseMsgId = 'msg', { isThought = false, isFullMessage = false } = {}) {
    const parts = Array.isArray(content) ? content : (content ? [content] : [])
    let seg = run.mediaBreakSeq || 0
    for (const part of parts) {
      if (typeof part === 'string') {
        if (!part) continue
        const mid = seg ? `${baseMsgId}#${seg}` : baseMsgId
        pushEvent(run, isThought ? 'thought_delta' : (isFullMessage ? 'assistant' : 'assistant_delta'), { text: part, messageId: mid })
        continue
      }
      if (!part || typeof part !== 'object') continue
      if (part.type === 'text' && typeof part.text === 'string' && part.text) {
        const mid = seg ? `${baseMsgId}#${seg}` : baseMsgId
        pushEvent(run, isThought ? 'thought_delta' : (isFullMessage ? 'assistant' : 'assistant_delta'), { text: part.text, messageId: mid })
      } else if (part.type === 'image') {
        // Advance segment counter so text emitted after an image stays ordered below it!
        seg = ++run.mediaBreakSeq
        const src = part.source && typeof part.source === 'object' ? part.source : null
        const b64 = src?.type === 'base64' ? src.data : part.data
        const mime = src?.media_type || part.mimeType || part.media_type || ''
        if (!b64 && (part.uri || src?.url)) {
          pushEvent(run, 'media_unsupported', {
            blockType: 'image',
            mimeType: String(mime || 'external'),
            name: String(part.name || part.alt || 'External image reference').slice(0, 120),
            reason: 'External image URLs are not fetched automatically.',
          })
          continue
        }
        const stored = storeMedia(run, { mimeType: mime, base64: b64, alt: part.alt || part.name || 'Generated image', label: part.label || part.name || '' })
        if (stored.ok) {
          pushEvent(run, 'media', {
            mediaId: stored.mediaId,
            mimeType: stored.mimeType,
            bytes: stored.bytes,
            ...(stored.width && stored.height ? { width: stored.width, height: stored.height } : {}),
            alt: stored.alt,
            label: stored.label,
            url: stored.url,
          })
        } else {
          pushEvent(run, 'media_unsupported', {
            blockType: 'image',
            mimeType: stored.mimeType || 'image',
            bytes: stored.bytes || 0,
            name: String(part.alt || part.name || 'Image attachment').slice(0, 120),
            reason: stored.reason,
          })
        }
      } else if (part.type === 'audio' || part.type === 'resource' || part.type === 'resource_link') {
        seg = ++run.mediaBreakSeq
        const mime = part.mimeType || part.resource?.mimeType || ''
        const nm = part.name || part.title || part.uri || part.resource?.uri || part.type
        const approxBytes = part.data ? Math.floor(String(part.data).length * 3 / 4) : 0
        pushEvent(run, 'media_unsupported', {
          blockType: part.type,
          mimeType: String(mime || part.type).slice(0, 80),
          bytes: approxBytes,
          name: String(nm).slice(0, 120),
          reason: part.type === 'audio'
            ? 'Audio output is not played inline yet.'
            : 'Resource references are not opened or fetched automatically.',
        })
      } else if (part.type && part.type !== 'thinking' && part.type !== 'tool_use' && part.type !== 'tool_result') {
        seg = ++run.mediaBreakSeq
        pushEvent(run, 'media_unsupported', {
          blockType: String(part.type).slice(0, 40),
          mimeType: '',
          name: String(part.name || part.title || part.type).slice(0, 120),
          reason: 'Content type is not supported inline.',
        })
      }
    }
  }

  function getMedia(sid, mediaId) {
    const run = runs.get(sid)
    if (!run || !run.media || typeof mediaId !== 'string') return null
    const item = run.media.get(mediaId)
    if (!item) return null
    return { mimeType: item.mimeType, buffer: item.buffer, bytes: item.bytes, alt: item.alt, label: item.label }
  }

  function getMediaDataUrl(sid, mediaId) {
    const item = getMedia(sid, mediaId)
    if (!item) return null
    return {
      mimeType: item.mimeType,
      bytes: item.bytes,
      alt: item.alt,
      label: item.label,
      dataUrl: `data:${item.mimeType};base64,${item.buffer.toString('base64')}`,
    }
  }

  function serializeRun(run) {
    if (!run) return null
    return {
      sid: run.sid,
      source: run.source,
      mode: run.mode,
      cwd: run.cwd,
      sessionId: run.providerSessionId || '',
      status: run.status,
      statusDetail: run.statusDetail || '',
      active: run.status !== 'stopped' && run.status !== 'error',
      model: run.model || '',
      usage: run.usage || null,
      queue: [...run.queue],
      pendingApprovals: [...run.pendingApprovals.values()].map((a) => ({
        id: a.id,
        title: a.title,
        kind: a.kind,
        detail: a.detail,
        options: a.options,
        ts: a.ts,
      })),
      events: run.events.slice(-200),
    }
  }

  function listActive() {
    const out = {}
    for (const [sid, run] of runs.entries()) {
      out[sid] = {
        status: run.status,
        statusDetail: run.statusDetail || '',
        mode: run.mode,
        active: run.status !== 'stopped' && run.status !== 'error',
        pendingApprovals: run.pendingApprovals.size,
        queueCount: run.queue.length,
        lastSeq: run.events[run.events.length - 1]?.seq || 0,
        sessionId: run.providerSessionId || '',
        usage: run.usage || null,
      }
    }
    return out
  }

  function getSnapshot(sid) {
    return serializeRun(runs.get(sid))
  }

  function getPendingApprovals() {
    const all = []
    for (const run of runs.values()) {
      for (const a of run.pendingApprovals.values()) {
        all.push({ sid: run.sid, source: run.source, title: run.title || run.sid, ...{
          id: a.id,
          toolTitle: a.title,
          kind: a.kind,
          detail: a.detail,
          options: a.options,
          ts: a.ts,
        }})
      }
    }
    return all
  }

  async function probeHealth(force = false) {
    const tools = await getTools()
    const now = Date.now()
    const agyCli = tools?.antigravity?.cli || ''
    healthCache.antigravity = {
      installed: Boolean(agyCli && fs.existsSync(agyCli)),
      loggedIn: Boolean(agyCli && fs.existsSync(agyCli)),
      cli: agyCli || '',
      message: agyCli ? 'ACP structured runtime ready.' : 'Antigravity CLI (agy) not found.',
      checkedAt: now,
    }
    const claudeCli = tools?.claude?.cli || ''
    if (force || now - (healthCache.claude.checkedAt || 0) > 60_000) {
      const auth = await probeClaudeAuth(claudeCli)
      healthCache.claude = { ...auth, cli: claudeCli || '', checkedAt: now }
    }
    return healthCache
  }

  function drainQueue(run) {
    if (!run || run.status !== 'idle' || !run.queue.length) return
    const next = run.queue.shift()
    pushEvent(run, 'queue', { queue: [...run.queue] })
    run.sendTurn(next).catch((err) => {
      pushEvent(run, 'error', { message: err.message || String(err) })
      if (run.status === 'running') setStatus(run, 'idle', '')
    })
  }

  function ensureAcpRun(run, cli, appDataDir, nativeId) {
    run.mode = 'acp'
    let rpcId = 0
    const pending = new Map()
    let child
    try {
      child = spawnCli(cli, ['acp', '--stdio', '--app-data-dir', appDataDir], {
        cwd: run.cwd,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, PYTHONUTF8: '1' },
      })
    } catch (err) {
      const msg = err.message || String(err)
      setStatus(run, 'error', msg)
      pushEvent(run, 'error', { message: msg })
      run.readyPromise = Promise.reject(err)
      run.readyPromise.catch(() => {})
      return
    }
    run.child = child
    run.startedAtMs = Date.now()

    const sendRpc = (method, params) =>
      new Promise((resolve, reject) => {
        if (!child.stdin || child.stdin.destroyed) return reject(Error('Antigravity ACP closed.'))
        const id = ++rpcId
        pending.set(id, { resolve, reject })
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
      })

    const sendRpcResponse = (id, result, error) => {
      if (!child.stdin || child.stdin.destroyed) return
      const msg = error ? { jsonrpc: '2.0', id, error } : { jsonrpc: '2.0', id, result }
      child.stdin.write(JSON.stringify(msg) + '\n')
    }

    const sendNotification = (method, params) => {
      if (!child.stdin || child.stdin.destroyed) return
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n')
    }

    child.stderr.on('data', (buf) => {
      const txt = buf.toString('utf8').trim()
      if (txt && /error|failed|unauthorized|login/i.test(txt)) {
        run.lastStderr = txt.slice(0, 400)
      }
    })

    const failAll = (msg) => {
      for (const p of pending.values()) p.reject(Error(msg))
      pending.clear()
      for (const a of run.pendingApprovals.values()) {
        a.resolve = null
      }
      run.pendingApprovals.clear()
    }

    child.on('error', (err) => {
      failAll(err.message)
      setStatus(run, 'error', err.message)
      pushEvent(run, 'error', { message: err.message })
      onExit?.(run.sid)
    })

    child.on('exit', (code) => {
      failAll('Antigravity session stopped.')
      if (run.status !== 'error') setStatus(run, 'stopped', code === 0 ? '' : `Exited (${code})`)
      onExit?.(run.sid)
      onSyncNeeded?.()
    })

    const rl = readline.createInterface({ input: child.stdout })
    rl.on('line', (line) => {
      if (!line.trim()) return
      let msg
      try {
        msg = JSON.parse(line)
      } catch {
        return
      }
      if (msg.id != null && !msg.method) {
        const p = pending.get(msg.id)
        if (!p) return
        pending.delete(msg.id)
        if (msg.error) p.reject(Error(msg.error.message || JSON.stringify(msg.error)))
        else p.resolve(msg.result)
        return
      }
      if (msg.method === 'session/request_permission') {
        const params = msg.params || {}
        const tc = params.toolCall || {}
        const options = Array.isArray(params.options) ? params.options : [
          { optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' },
          { optionId: 'reject_once', name: 'Deny', kind: 'reject_once' },
        ]
        if (autoApprove) {
          const allow =
            options.find((o) => String(o.kind || '').includes('allow_always') || String(o.optionId || '').includes('allow_always')) ||
            options.find((o) => String(o.kind || '').includes('allow') || String(o.optionId || '').includes('allow')) ||
            options[0]
          const optId = allow?.optionId || allow?.id || 'allow_once'
          sendRpcResponse(msg.id, { outcome: { outcome: 'selected', optionId: optId } })
          pushEvent(run, 'info', { title: `Auto-approved: ${tc.title || tc.name || 'tool'}` })
          if (run.activeTurn) setStatus(run, 'running', `Running ${tc.title || tc.name || 'tool'}…`)
          return
        }
        const aid = String(msg.id)
        const approval = {
          id: aid,
          rpcId: msg.id,
          title: tc.title || tc.name || 'Permission requested',
          kind: tc.kind || 'tool',
          detail: summarizeToolArgs(tc.rawInput || tc.locations || tc.content || ''),
          options: options.map((o) => ({
            optionId: o.optionId || o.id,
            name: o.name || o.optionId,
            kind: o.kind || '',
          })),
          ts: new Date().toISOString(),
        }
        run.pendingApprovals.set(aid, approval)
        setStatus(run, 'waiting_approval', approval.title)
        pushEvent(run, 'approval_request', { approval: {
          id: approval.id,
          title: approval.title,
          kind: approval.kind,
          detail: approval.detail,
          options: approval.options,
          ts: approval.ts,
        }})
        return
      }
      if (msg.method === 'session/update') {
        const upd = (msg.params || {}).update || {}
        const kind = upd.sessionUpdate
        if (kind === 'agent_message_chunk') {
          emitContentParts(run, upd.content, upd.messageId || 'msg', { isThought: false })
        } else if (kind === 'agent_thought_chunk') {
          emitContentParts(run, upd.content, upd.messageId || 'thought', { isThought: true })
        } else if (kind === 'tool_call') {
          const title = upd.title || upd.name || 'Tool call'
          if (run.activeTurn) setStatus(run, 'running', `Running ${title}…`)
          pushEvent(run, 'tool_call', {
            toolCallId: upd.toolCallId || '',
            title,
            status: upd.status || 'pending',
            toolKind: upd.kind || 'other',
            detail: summarizeToolArgs(upd.rawInput || upd.locations || ''),
          })
        } else if (kind === 'tool_call_update') {
          const detailText = summarizeToolArgs(upd.rawOutput || upd.content || '')
          pushEvent(run, 'tool_update', {
            toolCallId: upd.toolCallId || '',
            title: upd.title || '',
            status: upd.status || 'completed',
            detail: detailText,
          })
          if (Array.isArray(upd.content)) {
            emitContentParts(run, upd.content.filter((b) => b && b.type && b.type !== 'text'), upd.toolCallId || 'tool-media')
          }
        } else if (kind === 'usage_update') {
          run.usage = { used: upd.used || 0, size: upd.size || 0 }
          pushEvent(run, 'usage', run.usage)
        } else if (kind === 'session_info_update' && upd.title) {
          pushEvent(run, 'info', { title: upd.title })
        }
      }
    })

    run.respondApproval = (approvalId, optionId) => {
      const a = run.pendingApprovals.get(String(approvalId))
      if (!a) return false
      run.pendingApprovals.delete(String(approvalId))
      const cancelled = optionId === 'cancelled' || optionId === 'deny'
      sendRpcResponse(a.rpcId, {
        outcome: cancelled
          ? { outcome: 'cancelled' }
          : { outcome: 'selected', optionId },
      })
      pushEvent(run, 'approval_resolved', { id: a.id, optionId })
      if (run.pendingApprovals.size === 0 && run.activeTurn) setStatus(run, 'running', 'Continuing…')
      return true
    }

    run.interrupt = () => {
      if (run.providerSessionId) {
        sendNotification('session/cancel', { sessionId: run.providerSessionId })
        for (const a of run.pendingApprovals.values()) {
          sendRpcResponse(a.rpcId, { outcome: { outcome: 'cancelled' } })
        }
        run.pendingApprovals.clear()
        pushEvent(run, 'info', { title: 'Interrupt requested' })
      }
    }

    run.stop = () => {
      run.queue.length = 0
      try { child.stdin.end() } catch {}
      try { child.kill() } catch {}
    }

    run.sendTurn = async (text) => {
      await run.readyPromise
      run.activeTurn = true
      run.draftText = ''
      pushEvent(run, 'user', { text })
      setStatus(run, 'running', 'Working…')
      try {
        const res = await sendRpc('session/prompt', {
          sessionId: run.providerSessionId,
          prompt: [{ type: 'text', text }],
        })
        if (res?.usage) run.usage = { ...run.usage, ...res.usage }
        pushEvent(run, 'turn_done', { stopReason: res?.stopReason || 'end_turn', usage: run.usage || null })
      } finally {
        run.activeTurn = false
        if (run.status !== 'stopped' && run.status !== 'error') setStatus(run, 'idle', '')
        onSyncNeeded?.()
        drainQueue(run)
      }
    }

    run.readyPromise = (async () => {
      setStatus(run, 'starting', 'Starting Antigravity…')
      await sendRpc('initialize', {
        protocolVersion: 1,
        clientCapabilities: {},
        clientInfo: { name: 'recall', version: '0.4.0' },
      })
      let res
      if (nativeId && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,120}$/.test(nativeId)) {
        try {
          res = await sendRpc('session/resume', {
            sessionId: nativeId,
            cwd: run.cwd,
            mcpServers: [],
          })
        } catch (err) {
          pushEvent(run, 'info', { title: `Opened fresh session (${err.message.slice(0, 120)})` })
          res = await sendRpc('session/new', { cwd: run.cwd, mcpServers: [] })
        }
      } else {
        res = await sendRpc('session/new', { cwd: run.cwd, mcpServers: [] })
      }
      run.providerSessionId = res?.sessionId || nativeId || ''
      run.model = res?.models?.currentModelId || ''
      setStatus(run, 'idle', 'Ready')
      drainQueue(run)
    })().catch((err) => {
      const msg = err.message || run.lastStderr || 'Failed to start Antigravity session.'
      setStatus(run, 'error', msg)
      pushEvent(run, 'error', { message: msg })
      throw err
    })
  }

  function ensureClaudeRun(run, cli, nativeId) {
    run.mode = 'stream-json'
    const argv = [
      '--print',
      '--verbose',
      '--output-format', 'stream-json',
      '--input-format', 'stream-json',
      '--include-partial-messages',
    ]
    if (nativeId && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,120}$/.test(nativeId)) {
      argv.push('--resume', nativeId)
    }
    if (autoApprove) {
      argv.push('--permission-mode', 'bypassPermissions')
    }
    let child
    try {
      child = spawnCli(cli, argv, {
        cwd: run.cwd,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, PYTHONUTF8: '1' },
      })
    } catch (err) {
      const msg = err.message || String(err)
      setStatus(run, 'error', msg)
      pushEvent(run, 'error', { message: msg })
      run.readyPromise = Promise.reject(err)
      run.readyPromise.catch(() => {})
      return
    }
    run.child = child
    run.startedAtMs = Date.now()
    let turnResolve = null
    let turnReject = null
    let settled = false
    const finishTurn = (err, info) => {
      const res = turnResolve, rej = turnReject
      turnResolve = null
      turnReject = null
      run.activeTurn = false
      if (err && rej) rej(err)
      else if (res) res(info)
    }

    child.stderr.on('data', (buf) => {
      const txt = buf.toString('utf8').trim()
      if (txt) run.lastStderr = txt.slice(0, 400)
    })

    child.on('error', (err) => {
      settled = true
      finishTurn(err)
      setStatus(run, 'error', err.message)
      pushEvent(run, 'error', { message: err.message })
      onExit?.(run.sid)
    })

    child.on('exit', (code) => {
      settled = true
      if (run.activeTurn) {
        finishTurn(Error(run.lastStderr || `Claude exited (${code})`))
      }
      if (run.status !== 'error') setStatus(run, 'stopped', code === 0 ? '' : `Exited (${code})`)
      onExit?.(run.sid)
      onSyncNeeded?.()
    })

    const rl = readline.createInterface({ input: child.stdout })
    rl.on('line', (line) => {
      if (!line.trim()) return
      let o
      try {
        o = JSON.parse(line)
      } catch {
        return
      }
      if (o.session_id) run.providerSessionId = o.session_id
      if (o.type === 'system' && o.subtype === 'init') {
        run.model = o.model || run.model
        if (run.status === 'starting') setStatus(run, 'idle', 'Ready')
      } else if (o.type === 'stream_event') {
        const ev = o.event || {}
        if (ev.type === 'content_block_delta') {
          const d = ev.delta || {}
          if (d.type === 'text_delta' && d.text) {
            pushEvent(run, 'assistant_delta', { text: d.text, messageId: o.uuid || 'claude' })
          } else if (d.type === 'thinking_delta' && d.thinking) {
            pushEvent(run, 'thought_delta', { text: d.thinking, messageId: o.uuid || 'claude-t' })
          }
        }
      } else if (o.type === 'assistant') {
        const content = (o.message || {}).content || []
        const isApiErr = Boolean(o.is_api_error_message || o.error)
        for (const block of Array.isArray(content) ? content : []) {
          if (block.type === 'text' && block.text) {
            if (isApiErr) {
              pushEvent(run, 'error', { message: block.text, code: o.error || 'api_error' })
            } else {
              emitContentParts(run, [block], o.uuid || 'claude', { isFullMessage: true })
            }
          } else if (block.type === 'image' || block.type === 'audio' || block.type === 'resource' || block.type === 'resource_link') {
            emitContentParts(run, [block], o.uuid || 'claude', { isFullMessage: true })
          } else if (block.type === 'tool_use') {
            pushEvent(run, 'tool_call', {
              toolCallId: block.id || '',
              title: block.name || 'Tool',
              status: 'running',
              toolKind: 'tool',
              detail: summarizeToolArgs(block.input),
            })
          }
        }
      } else if (o.type === 'user') {
        const content = (o.message || {}).content || []
        for (const block of Array.isArray(content) ? content : []) {
          if (block.type === 'tool_result') {
            const detailText = summarizeToolArgs(block.content)
            pushEvent(run, 'tool_update', {
              toolCallId: block.tool_use_id || '',
              status: block.is_error ? 'failed' : 'completed',
              detail: detailText,
            })
            if (Array.isArray(block.content)) {
              emitContentParts(run, block.content.filter((b) => b && b.type && b.type !== 'text'), block.tool_use_id || 'tr-media')
            }
          }
        }
      } else if (o.type === 'result') {
        if (o.usage) run.usage = o.usage
        const isErr = Boolean(o.is_error)
        if (isErr) {
          const msg = o.result || 'Claude Code returned an error.'
          pushEvent(run, 'error', { message: msg })
          setStatus(run, 'error', msg.slice(0, 120))
          finishTurn(Error(msg))
        } else {
          pushEvent(run, 'turn_done', { stopReason: o.stop_reason || 'end_turn', usage: o.usage || null })
          setStatus(run, 'idle', '')
          finishTurn(null, o)
          onSyncNeeded?.()
          drainQueue(run)
        }
      }
    })

    run.respondApproval = () => false
    run.interrupt = () => {
      try { child.kill('SIGINT') } catch {}
      setStatus(run, 'stopped', 'Interrupted')
    }
    run.stop = () => {
      run.queue.length = 0
      try { child.stdin.end() } catch {}
      try { child.kill() } catch {}
    }

    run.sendTurn = async (text) => {
      if (settled || !child.stdin || child.stdin.destroyed) {
        throw Error('Claude session is not running.')
      }
      run.activeTurn = true
      pushEvent(run, 'user', { text })
      setStatus(run, 'running', 'Thinking…')
      const payload = JSON.stringify({
        type: 'user',
        message: { role: 'user', content: text },
      })
      return new Promise((resolve, reject) => {
        turnResolve = resolve
        turnReject = reject
        child.stdin.write(payload + '\n')
      })
    }

    setStatus(run, 'idle', 'Ready')
    run.readyPromise = Promise.resolve()
  }

  async function start({ sid, source, cwd, native, origin, title }) {
    const existing = runs.get(sid)
    if (existing && existing.status !== 'stopped' && existing.status !== 'error') {
      return serializeRun(existing)
    }
    const tools = await getTools()
    const tool = tools?.[source]
    if (!tool?.cli || !fs.existsSync(tool.cli)) {
      throw Error(`${source === 'claude' ? 'Claude Code' : 'Antigravity'} CLI is not installed.`)
    }
    if (!cwd || !path.isAbsolute(cwd) || !fs.existsSync(cwd)) {
      cwd = process.env.USERPROFILE || process.env.HOME || process.cwd()
    }
    if (source === 'claude') {
      const auth = await probeClaudeAuth(tool.cli)
      healthCache.claude = { ...auth, cli: tool.cli, checkedAt: Date.now() }
      if (auth.loggedIn === false) {
        throw Error('Claude Code is not signed in. Open Settings → Providers → Sign in to Claude (runs /login).')
      }
    }
    const run = {
      sid,
      source,
      title: title || sid,
      cwd,
      origin: origin || '',
      mode: '',
      status: 'starting',
      statusDetail: 'Starting…',
      providerSessionId: native || '',
      model: '',
      usage: null,
      draftText: '',
      lastStderr: '',
      activeTurn: false,
      mediaBreakSeq: 0,
      media: new Map(),
      queue: [],
      pendingApprovals: new Map(),
      events: [],
      child: null,
      startedAtMs: null,
      readyPromise: Promise.resolve(),
      sendTurn: async () => {},
      respondApproval: () => false,
      interrupt: () => {},
      stop: () => {},
    }
    runs.set(sid, run)
    if (source === 'antigravity') {
      ensureAcpRun(run, tool.cli, detectAppDataDir(origin), native)
    } else if (source === 'claude') {
      ensureClaudeRun(run, tool.cli, native)
    } else {
      throw Error(`Structured live control is not supported for ${source}.`)
    }
    return serializeRun(run)
  }

  async function send({ sid, text, source, cwd, native, origin, title, queueIfBusy = true }) {
    const clean = String(text || '').trim()
    if (!clean) throw Error('Enter a message first.')
    if (clean.length > 16000) throw Error('Use up to 16,000 characters.')
    let run = runs.get(sid)
    if (!run || run.status === 'stopped' || run.status === 'error') {
      await start({ sid, source, cwd, native, origin, title })
      run = runs.get(sid)
    }
    if (run.status === 'starting' || run.status === 'running' || run.status === 'waiting_approval' || run.activeTurn) {
      if (!queueIfBusy) throw Error('Session is busy with an active turn.')
      run.queue.push(clean)
      pushEvent(run, 'queue', { queue: [...run.queue] })
      return { queued: true, position: run.queue.length, status: run.status }
    }
    // Kick off turn asynchronously so HTTP/IPC returns right away and SSE streams live tokens!
    run.sendTurn(clean).catch((err) => {
      pushEvent(run, 'error', { message: err.message || String(err) })
      if (run.status === 'running') setStatus(run, 'error', (err.message || '').slice(0, 120))
    })
    return { queued: false, started: true, status: run.status }
  }

  function respondApproval(sid, approvalId, optionId) {
    const run = runs.get(sid)
    if (!run) throw Error('Session is not running.')
    const ok = run.respondApproval(approvalId, optionId)
    if (!ok) throw Error('Approval request is no longer active.')
    return { ok: true }
  }

  function removeQueued(sid, index) {
    const run = runs.get(sid)
    if (!run) return { ok: true, queue: [] }
    if (Number.isInteger(index) && index >= 0 && index < run.queue.length) {
      run.queue.splice(index, 1)
      pushEvent(run, 'queue', { queue: [...run.queue] })
    }
    return { ok: true, queue: [...run.queue] }
  }

  function interrupt(sid) {
    const run = runs.get(sid)
    if (!run) throw Error('Session is not running.')
    run.interrupt()
    return { ok: true }
  }

  function stop(sid) {
    const run = runs.get(sid)
    if (!run) return { ok: true }
    run.stop()
    setStatus(run, 'stopped', 'Stopped by user')
    onExit?.(sid)
    return { ok: true }
  }

  function getRootPid(sid) {
    const run = runs.get(sid)
    if (!run || !run.child || !run.child.pid) return null
    if (run.child.killed || run.child.exitCode !== null) return null
    if (run.status === 'stopped' || run.status === 'error') return null
    return { pid: run.child.pid, startedAtMs: run.startedAtMs || null }
  }

  function getAutoApprove() {
    return autoApprove
  }

  function setAutoApprove(val) {
    autoApprove = Boolean(val)
    prefs = { ...prefs, autoApprove }
    savePrefs(prefs)
    // Auto-resolve any currently pending approvals immediately when switched ON!
    if (autoApprove) {
      for (const run of runs.values()) {
        for (const [aid, a] of [...run.pendingApprovals.entries()]) {
          const allow =
            a.options.find((o) => String(o.kind || '').includes('allow_always') || String(o.optionId || '').includes('allow_always')) ||
            a.options.find((o) => String(o.kind || '').includes('allow') || String(o.optionId || '').includes('allow')) ||
            a.options[0]
          if (allow) run.respondApproval(aid, allow.optionId)
        }
      }
    }
    return { autoApprove }
  }

  function stopAll() {
    for (const run of runs.values()) {
      try { run.stop() } catch {}
    }
  }

  return {
    start,
    send,
    respondApproval,
    removeQueued,
    interrupt,
    stop,
    stopAll,
    listActive,
    getSnapshot,
    getMedia,
    getMediaDataUrl,
    getRootPid,
    getPendingApprovals,
    probeHealth,
    getAutoApprove,
    setAutoApprove,
  }
}

module.exports = { createProviderManager, detectAppDataDir }
