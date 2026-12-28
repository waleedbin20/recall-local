'use strict'
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')

const MAX_SESSIONS = 32
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000 // 30 days

function configPath() {
  return path.join(os.homedir(), '.recall', 'remote-config.json')
}

function hashSession(sid) {
  return crypto.createHash('sha256').update(String(sid)).digest('hex')
}

function normalizeHostname(raw) {
  const s = String(raw || '').trim()
  if (!s) return ''
  let u
  try {
    u = new URL(s.includes('://') ? s : 'https://' + s)
  } catch {
    throw Error('Enter a valid HTTPS hostname (e.g. https://recall.example.com).')
  }
  if (u.protocol !== 'https:') throw Error('Named tunnel hostname must use HTTPS.')
  if (u.username || u.password) throw Error('Hostname must not include credentials.')
  return u.origin
}

function normalizeProtocol(raw) {
  const p = String(raw || 'http2').toLowerCase()
  return p === 'auto' || p === 'quic' || p === 'http2' ? p : 'http2'
}

function defaultConfig() {
  return {
    token: crypto.randomBytes(24).toString('base64url'),
    // Stored as { hash, exp } so raw session cookies never sit plaintext on disk.
    sessions: [],
    tunnelMode: 'quick', // 'quick' | 'named'
    namedHostname: '',
    namedToken: '',
    protocol: 'http2', // 'http2' avoids UDP/QUIC drops on mobile/corporate NATs; 'auto' and 'quic' selectable
    stayAwake: false,
    autoStart: false,
  }
}

function loadRemoteConfig() {
  const p = configPath()
  try {
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'))
    const now = Date.now()
    const token = typeof raw.token === 'string' && raw.token.length >= 16
      ? raw.token
      : crypto.randomBytes(24).toString('base64url')
    const sessions = Array.isArray(raw.sessions)
      ? raw.sessions
          .filter((s) => s && typeof s.hash === 'string' && /^[a-f0-9]{64}$/.test(s.hash) && Number(s.exp) > now)
          .slice(-MAX_SESSIONS)
      : []
    let namedHostname = ''
    try { namedHostname = normalizeHostname(raw.namedHostname) } catch { namedHostname = '' }
    return {
      token,
      sessions,
      tunnelMode: raw.tunnelMode === 'named' ? 'named' : 'quick',
      namedHostname,
      namedToken: typeof raw.namedToken === 'string' ? raw.namedToken.trim() : '',
      protocol: normalizeProtocol(raw.protocol),
      stayAwake: Boolean(raw.stayAwake),
      autoStart: Boolean(raw.autoStart),
    }
  } catch {
    return defaultConfig()
  }
}

function saveRemoteConfig(cfg) {
  const p = configPath()
  fs.mkdirSync(path.dirname(p), { recursive: true })
  const tmp = `${p}.${process.pid}.tmp`
  const payload = JSON.stringify(
    {
      token: cfg.token,
      sessions: (cfg.sessions || []).slice(-MAX_SESSIONS),
      tunnelMode: cfg.tunnelMode === 'named' ? 'named' : 'quick',
      namedHostname: cfg.namedHostname || '',
      namedToken: cfg.namedToken || '',
      protocol: normalizeProtocol(cfg.protocol),
      stayAwake: Boolean(cfg.stayAwake),
      autoStart: Boolean(cfg.autoStart),
    },
    null,
    2,
  )
  fs.writeFileSync(tmp, payload, { mode: 0o600 })
  fs.renameSync(tmp, p)
}

function publicTunnelConfig(cfg) {
  return {
    tunnelMode: cfg.tunnelMode === 'named' ? 'named' : 'quick',
    namedHostname: cfg.namedHostname || '',
    hasNamedToken: Boolean(cfg.namedToken),
    protocol: normalizeProtocol(cfg.protocol),
    stayAwake: Boolean(cfg.stayAwake),
    autoStart: Boolean(cfg.autoStart),
  }
}

module.exports = {
  SESSION_TTL_MS,
  MAX_SESSIONS,
  hashSession,
  normalizeHostname,
  normalizeProtocol,
  loadRemoteConfig,
  saveRemoteConfig,
  publicTunnelConfig,
}
