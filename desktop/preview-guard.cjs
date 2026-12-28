'use strict'
const { execFile } = require('node:child_process')

const MIN_PORT = 1024
const MAX_PORT = 65535
const POSITIVE_CACHE_MS = 750
const PID_REUSE_TOLERANCE_MS = 5000
const DOTNET_EPOCH_TICKS = 621355968000000000n

function execFileText(bin, args, timeout = 6000) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { windowsHide: true, timeout, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      if (err) return reject(err)
      resolve(String(stdout || ''))
    })
  })
}

function isLoopbackV4(addr) {
  return addr === '127.0.0.1' || addr === '0.0.0.0'
}

function parseNetstatListeners(text) {
  const out = []
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim()
    const m = /^TCP\s+(127\.0\.0\.1|0\.0\.0\.0):(\d+)\s+\S+\s+LISTENING\s+(\d+)$/i.exec(line)
    if (!m) continue
    const port = Number(m[2])
    const pid = Number(m[3])
    if (Number.isInteger(port) && port >= 1 && port <= MAX_PORT && Number.isInteger(pid) && pid > 0) {
      out.push({ address: m[1], port, pid })
    }
  }
  return out
}

function parseWinProcesses(text) {
  const out = []
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    const parts = line.split(',')
    if (parts.length < 2) continue
    const pid = Number(parts[0])
    const ppid = Number(parts[1])
    if (!Number.isInteger(pid) || pid <= 0 || !Number.isInteger(ppid) || ppid < 0) continue
    let createdAtMs = null
    if (parts[2] && /^\d+$/.test(parts[2])) {
      try {
        createdAtMs = Number((BigInt(parts[2]) - DOTNET_EPOCH_TICKS) / 10000n)
      } catch {
        createdAtMs = null
      }
    }
    out.push({ pid, ppid, createdAtMs })
  }
  return out
}

function parseWinCimListeners(text) {
  const out = []
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const parts = rawLine.trim().split(',')
    if (parts.length !== 3) continue
    const address = parts[0]
    const port = Number(parts[1])
    const pid = Number(parts[2])
    if (isLoopbackV4(address) && Number.isInteger(port) && port >= 1 && port <= MAX_PORT && Number.isInteger(pid) && pid > 0) {
      out.push({ address, port, pid })
    }
  }
  return out
}

function parsePosixProcesses(text) {
  const out = []
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const m = /^\s*(\d+)\s+(\d+)\s*$/.exec(rawLine)
    if (!m) continue
    const pid = Number(m[1])
    const ppid = Number(m[2])
    if (Number.isInteger(pid) && pid > 0 && Number.isInteger(ppid) && ppid >= 0) {
      out.push({ pid, ppid, createdAtMs: null })
    }
  }
  return out
}

function parseLsofListeners(text) {
  const out = []
  let currentPid = 0
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    if (rawLine.startsWith('p')) {
      const pid = Number(rawLine.slice(1))
      currentPid = Number.isInteger(pid) && pid > 0 ? pid : 0
    } else if (rawLine.startsWith('n') && currentPid > 0) {
      const val = rawLine.slice(1).trim()
      const m = /^(127\.0\.0\.1|0\.0\.0\.0|\*):(\d+)$/.exec(val)
      if (!m) continue
      const addr = m[1] === '*' ? '0.0.0.0' : m[1]
      const port = Number(m[2])
      if (Number.isInteger(port) && port >= 1 && port <= MAX_PORT) {
        out.push({ address: addr, port, pid: currentPid })
      }
    }
  }
  return out
}

async function defaultTakeSnapshot() {
  if (process.platform === 'win32') {
    const psExe = 'powershell.exe'
    const procCmd =
      "Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate -ErrorAction Stop | ForEach-Object { $t = if ($_.CreationDate) { $_.CreationDate.ToUniversalTime().Ticks } else { '' }; \"$($_.ProcessId),$($_.ParentProcessId),$t\" }"
    const [procOut, netstatOut] = await Promise.all([
      execFileText(psExe, ['-NoProfile', '-NonInteractive', '-Command', procCmd], 7000),
      execFileText('netstat.exe', ['-ano', '-p', 'tcp'], 4000).catch(() => ''),
    ])
    const processes = parseWinProcesses(procOut)
    if (!processes.length) throw Error('Process table lookup returned no entries.')
    let listeners = parseNetstatListeners(netstatOut)
    if (!listeners.length) {
      // Fallback for non-English Windows where "LISTENING" may be localized.
      const tcpCmd =
        "Get-NetTCPConnection -State Listen -ErrorAction Stop | Where-Object { $_.LocalAddress -eq '127.0.0.1' -or $_.LocalAddress -eq '0.0.0.0' } | ForEach-Object { \"$($_.LocalAddress),$($_.LocalPort),$($_.OwningProcess)\" }"
      const tcpOut = await execFileText(psExe, ['-NoProfile', '-NonInteractive', '-Command', tcpCmd], 7000)
      listeners = parseWinCimListeners(tcpOut)
    }
    return { processes, listeners }
  }
  const [psOut, lsofOut] = await Promise.all([
    execFileText('ps', ['-eo', 'pid=,ppid='], 4000),
    execFileText('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-F', 'pn'], 4000),
  ])
  const processes = parsePosixProcesses(psOut)
  if (!processes.length) throw Error('Process table lookup returned no entries.')
  return { processes, listeners: parseLsofListeners(lsofOut) }
}

function normalizeRoots(rawRoots) {
  const seen = new Set()
  const out = []
  for (const r of Array.isArray(rawRoots) ? rawRoots : []) {
    const pid = typeof r === 'number' ? r : Number(r?.pid)
    const startedAtMs = typeof r === 'object' && r && Number.isFinite(r.startedAtMs) ? Number(r.startedAtMs) : null
    if (!Number.isInteger(pid) || pid <= 0 || seen.has(pid)) continue
    seen.add(pid)
    out.push({ pid, startedAtMs })
  }
  out.sort((a, b) => a.pid - b.pid)
  return out
}

function buildDescendantSet(roots, processes) {
  const byPid = new Map()
  const childrenByParent = new Map()
  for (const p of processes) {
    byPid.set(p.pid, p)
    let list = childrenByParent.get(p.ppid)
    if (!list) {
      list = []
      childrenByParent.set(p.ppid, list)
    }
    list.push(p)
  }
  const descendants = new Set()
  const queue = []
  for (const r of roots) {
    const proc = byPid.get(r.pid)
    if (!proc) continue
    // Guard against PID reuse: if OS reports this PID started strictly after Recall recorded it, reject.
    if (r.startedAtMs !== null && proc.createdAtMs !== null && proc.createdAtMs > r.startedAtMs + PID_REUSE_TOLERANCE_MS) {
      continue
    }
    if (!descendants.has(proc.pid)) {
      descendants.add(proc.pid)
      queue.push(proc)
    }
  }
  while (queue.length) {
    const cur = queue.shift()
    const kids = childrenByParent.get(cur.pid) || []
    for (const k of kids) {
      if (descendants.has(k.pid)) continue
      // Child cannot legitimately predate its parent (guards against PID recycle adoption).
      if (cur.createdAtMs !== null && k.createdAtMs !== null && k.createdAtMs < cur.createdAtMs - PID_REUSE_TOLERANCE_MS) {
        continue
      }
      descendants.add(k.pid)
      queue.push(k)
    }
  }
  return descendants
}

function evaluateOwnership(roots, targetPort, ownPort, snapshot) {
  if (!roots.length) {
    return {
      ok: false,
      owned: false,
      pids: [],
      rootSig: '',
      reason: 'This session has no active launched process. Start the session and run the local server inside it first.',
    }
  }
  const rootSig = roots.map((r) => `${r.pid}:${r.startedAtMs ?? ''}`).join(',')
  const descendants = buildDescendantSet(roots, snapshot.processes)
  if (!descendants.size) {
    return {
      ok: false,
      owned: false,
      pids: [],
      rootSig,
      reason: 'The session’s launched process is no longer running.',
    }
  }
  if (ownPort && targetPort === ownPort) {
    return { ok: false, owned: false, pids: [], rootSig, reason: 'Cannot preview Recall Remote Control’s own port.' }
  }
  const matches = snapshot.listeners.filter((l) => isLoopbackV4(l.address) && l.port === targetPort)
  if (!matches.length) {
    return {
      ok: false,
      owned: false,
      pids: [],
      rootSig,
      reason: `No loopback listener found on 127.0.0.1:${targetPort} for this session.`,
    }
  }
  const foreign = matches.filter((m) => !descendants.has(m.pid))
  if (foreign.length) {
    return {
      ok: false,
      owned: false,
      pids: [],
      rootSig,
      reason: `Port ${targetPort} is owned by another process outside this session’s process tree and cannot be previewed.`,
    }
  }
  const pids = [...new Set(matches.map((m) => m.pid))].sort((a, b) => a - b)
  return { ok: true, owned: true, pids, rootSig, reason: '' }
}

function createPreviewGuard({ getSessionRootPids, getOwnPort, takeSnapshot = defaultTakeSnapshot, cacheMs = POSITIVE_CACHE_MS } = {}) {
  const posCache = new Map() // `${sid}:${port}` -> { expiresAt, rootSig, result }

  function invalidate(sid) {
    if (!sid) {
      posCache.clear()
      return
    }
    const prefix = sid + ':'
    for (const k of posCache.keys()) {
      if (k.startsWith(prefix)) posCache.delete(k)
    }
  }

  async function verifyPortOwnership(sid, rawPort, { fresh = false } = {}) {
    const port = Number(rawPort)
    if (!sid || typeof sid !== 'string') {
      return { ok: false, owned: false, pids: [], rootSig: '', reason: 'Missing session ID.' }
    }
    if (!Number.isInteger(port) || port < MIN_PORT || port > MAX_PORT) {
      return { ok: false, owned: false, pids: [], rootSig: '', reason: 'Choose a valid local port between 1024 and 65535.' }
    }
    const ownPort = typeof getOwnPort === 'function' ? Number(getOwnPort() || 0) : 0
    if (ownPort && port === ownPort) {
      return { ok: false, owned: false, pids: [], rootSig: '', reason: 'Cannot preview Recall Remote Control’s own port.' }
    }
    const roots = normalizeRoots(typeof getSessionRootPids === 'function' ? getSessionRootPids(sid) : [])
    const rootSig = roots.map((r) => `${r.pid}:${r.startedAtMs ?? ''}`).join(',')
    const cacheKey = `${sid}:${port}`
    if (!roots.length) {
      posCache.delete(cacheKey)
      return evaluateOwnership(roots, port, ownPort, { processes: [], listeners: [] })
    }
    const now = Date.now()
    if (!fresh && cacheMs > 0) {
      const hit = posCache.get(cacheKey)
      if (hit && hit.expiresAt > now && hit.rootSig === rootSig) return hit.result
    }
    let snapshot
    try {
      snapshot = await takeSnapshot()
    } catch (err) {
      posCache.delete(cacheKey)
      return {
        ok: false,
        owned: false,
        pids: [],
        rootSig,
        reason: `Could not verify port ownership (failing closed): ${err.message || err}`,
      }
    }
    const res = evaluateOwnership(roots, port, ownPort, snapshot)
    if (res.owned && cacheMs > 0) {
      posCache.set(cacheKey, { expiresAt: now + cacheMs, rootSig: res.rootSig, result: res })
    } else {
      posCache.delete(cacheKey)
    }
    return res
  }

  async function listOwnedPorts(sid) {
    if (!sid || typeof sid !== 'string') return { ok: false, ports: [], reason: 'Missing session ID.' }
    const roots = normalizeRoots(typeof getSessionRootPids === 'function' ? getSessionRootPids(sid) : [])
    if (!roots.length) {
      return { ok: true, ports: [], reason: 'No active launched process for this session.' }
    }
    let snapshot
    try {
      snapshot = await takeSnapshot()
    } catch (err) {
      return { ok: false, ports: [], reason: `Could not inspect local listeners: ${err.message || err}` }
    }
    const ownPort = typeof getOwnPort === 'function' ? Number(getOwnPort() || 0) : 0
    const descendants = buildDescendantSet(roots, snapshot.processes)
    if (!descendants.size) return { ok: true, ports: [], reason: 'Launched process is no longer running.' }
    const byPort = new Map()
    for (const l of snapshot.listeners) {
      if (!isLoopbackV4(l.address)) continue
      if (l.port < MIN_PORT || l.port > MAX_PORT || (ownPort && l.port === ownPort)) continue
      let list = byPort.get(l.port)
      if (!list) {
        list = []
        byPort.set(l.port, list)
      }
      list.push(l)
    }
    const owned = []
    for (const [port, list] of [...byPort.entries()].sort((a, b) => a[0] - b[0])) {
      if (list.every((m) => descendants.has(m.pid))) {
        owned.push({
          port,
          address: list[0].address,
          pids: [...new Set(list.map((m) => m.pid))].sort((a, b) => a - b),
        })
      }
    }
    return { ok: true, ports: owned, reason: '' }
  }

  return { verifyPortOwnership, listOwnedPorts, invalidate }
}

module.exports = {
  createPreviewGuard,
  parseNetstatListeners,
  parseWinProcesses,
  parseWinCimListeners,
  parsePosixProcesses,
  parseLsofListeners,
  buildDescendantSet,
  evaluateOwnership,
}
