'use strict'
const { app, BrowserWindow, ipcMain, dialog, session, clipboard } = require('electron')
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const readline = require('node:readline')
const { randomUUID } = require('node:crypto')
const { pathToFileURL } = require('node:url')
const { createRemoteServer } = require('./remote.cjs')
const QRCode = require('qrcode')
async function withQr(st) {
  if (!st?.running || !st.pairUrl) return { ...st, qrSvg: '' }
  try {
    const qrSvg = await QRCode.toString(st.pairUrl, {
      type: 'svg',
      margin: 2,
      width: 176,
      color: { dark: '#18181d', light: '#ffffff' },
    })
    return { ...st, qrSvg }
  } catch {
    return { ...st, qrSvg: '' }
  }
}
const base = path.resolve(__dirname, '..')
const win32 = process.platform === 'win32'
const page = pathToFileURL(path.join(__dirname, 'index.html')).href
function resolveExe(bin) {
  if (!win32 || path.isAbsolute(bin)) return bin
  const exts = (process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';')
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue
    for (const ext of ['', ...exts]) {
      const candidate = path.join(dir, bin + ext)
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate
    }
  }
  return bin
}
const engine = app.isPackaged
  ? path.join(process.resourcesPath, 'engine', 'recall-engine' + (win32 ? '.exe' : ''))
  : resolveExe(process.env.RECALL_PYTHON || 'python')
const args = app.isPackaged ? [] : [path.join(base, 'engine.py')]
const vault = path.join(
  (win32 ? process.env.USERPROFILE : process.env.HOME) || app.getPath('home'),
  '.recall',
  'memory.db',
)
const jobs = new Map(),
  terminals = new Map(),
  termBySid = new Map(),
  termBuffers = new Map()
let remote = null
function stripAnsi(s) {
  return String(s || '').replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\r/g, '')
}
function appendBuffer(sid, chunk) {
  const clean = stripAnsi(chunk)
  if (!clean) return
  termBuffers.set(sid, ((termBuffers.get(sid) || '') + clean).slice(-40000))
  remote?.broadcast('term', { sid, text: clean })
}
function liveTermForSid(sid) {
  const key = termBySid.get(sid)
  return key && terminals.has(key) ? { key, proc: terminals.get(key) } : null
}
async function sendPromptToKey(key, textRaw) {
  const term = terminals.get(key)
  if (!term) throw Error('This process has stopped.')
  if (typeof textRaw !== 'string' || textRaw.length > 16000) throw Error('Use up to 16,000 characters.')
  // Preserve multi-line structure for structured handoffs via bracketed paste,
  // while keeping single-line prompts direct for simple line editors.
  const cleaned = textRaw
    .replace(/\r\n?/g, '\n')
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u2028\u2029]/g, '')
    .trim()
  if (!cleaned) throw Error('Enter a message first.')
  if (cleaned.includes('\n')) {
    term.write('\x1b[200~' + cleaned + '\x1b[201~')
  } else {
    term.write(cleaned)
  }
  await new Promise((resolve) => setTimeout(resolve, cleaned.includes('\n') ? 140 : 100))
  if (terminals.get(key) !== term) throw Error('Session closed before submission.')
  term.write('\r')
  setTimeout(() => {
    if (!closing) call('sync').catch(() => {})
  }, 2000).unref()
  return true
}
async function relayHandoff({ sid, target, body, direct = false, startIfStopped = false }) {
  const mid = await call('handoff', { sid, target, body })
  if (direct) {
    let live = liveTermForSid(target)
    if (!live && startIfStopped) {
      const launched = await openTerm({ sid: target })
      if (launched) {
        emit('term:started', launched)
        await new Promise((r) => setTimeout(r, 900))
        live = liveTermForSid(target)
      }
    }
    if (!live) throw Error('Target session is not running. Message saved in its inbox.')
    await call('seen', { sid: target, id: Number(mid) })
    await sendPromptToKey(live.key, body)
  }
  remote?.broadcast('change', { sid, target, mid })
  return { id: mid, deliveredDirect: Boolean(direct) }
}
let id = 0,
  child,
  win,
  closing = false,
  timer,
  fatal = ''
app.setName('Recall')
app.commandLine.appendSwitch('disable-background-networking')
app.commandLine.appendSwitch('disable-component-update')
function startEngine() {
  child = spawn(engine, [...args, '--vault', vault], {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, PYTHONUTF8: '1', HF_HUB_OFFLINE: '1' },
  })
  const failed = () => {
    fatal = 'The local engine stopped. Reopen Recall to retry.'
    for (const job of jobs.values()) job.reject(Error(fatal))
    jobs.clear()
  }
  child.on('error', failed)
  child.on('exit', failed)
  child.stdin.on('error', failed)
  child.stderr.on('data', (buf) => {
    if (!app.isPackaged) process.stderr.write(buf)
  })
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    let data
    try {
      data = JSON.parse(line)
    } catch {
      return
    }
    const job = jobs.get(data.id)
    if (!job) return
    jobs.delete(data.id)
    if (data.error) job.reject(Error(data.error))
    else job.resolve(data.result)
  })
}
function call(method, args = {}) {
  return new Promise((resolve, reject) => {
    if (fatal) return reject(Error(fatal))
    const job = ++id
    jobs.set(job, { resolve, reject })
    child.stdin.write(JSON.stringify({ id: job, method, args }) + '\n')
  })
}
function trusted(event) {
  return (
    event.sender === win.webContents &&
    event.senderFrame === win.webContents.mainFrame &&
    event.senderFrame.url === page
  )
}
function emit(name, ...args) {
  if (win && !win.isDestroyed()) win.webContents.send(name, ...args)
}
async function openTerm(a) {
  const info = await call('home')
  const record = a.sid ? await call('session', { sid: a.sid }) : null
  const source = record?.source || a.source
  const local = source === 'recall'
  const tool = local ? { cli: engine } : info.tools[source]
  if (!local && (!tool?.cli || !['claude', 'codex', 'antigravity'].includes(source)))
    throw Error('Install the command-line tool and reopen Recall.')
  let cmd = path.resolve(tool.cli),
    argv = []
  if (!local && (!path.isAbsolute(tool.cli) || path.dirname(cmd) === process.cwd() || !fs.existsSync(cmd)))
    throw Error('Check your CLI installation.')
  let cwd = local ? path.dirname(vault) : record?.folder
  if (win32 && cwd && /^[\\/]{2}/.test(cwd)) cwd = null
  if (!cwd || !path.isAbsolute(cwd) || !fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) {
    const picked = await dialog.showOpenDialog(win, {
      title: 'Choose a trusted project folder',
      properties: ['openDirectory'],
    })
    if (picked.canceled) return null
    cwd = picked.filePaths[0]
  }
  if (!local && a.worktree && !record?.native) {
    const wt = await call('createWorktree', { folder: cwd, title: String(a.title || '') })
    cwd = wt.path
  }
  if (record?.native) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,120}$/.test(record.native)) throw Error('No usable native session ID.')
    argv = [{ claude: '--resume', codex: 'resume', antigravity: '--conversation' }[source], record.native]
  }
  if (win32 && /\.(cmd|bat)$/i.test(cmd)) {
    if (/[&|<>^%!"\r\n]/.test(cmd)) throw Error('Unsupported CLI installation path.')
    argv = '/d /s /c ""' + cmd + '" ' + argv.join(' ') + '"'
    cmd = path.join(process.env.SystemRoot, 'System32', 'cmd.exe')
  }
  const sid =
    a.sid || (await call('room', { source, folder: local ? '' : cwd, title: String(a.title || '') }))
  if (local) {
    cmd = engine
    argv = [...args, '--vault', vault, '--local-session', sid]
  }
  const key = randomUUID()
  // Windows ConPTY launches a worker and helper relative to the real package path.
  const pty =
    app.isPackaged && win32
      ? require(
        path.join(
          process.resourcesPath,
          'app.asar.unpacked',
          'node_modules',
          'node-pty',
          'lib',
          'index.js',
        ),
      )
      : require('node-pty')
  const proc = pty.spawn(cmd, argv, {
    name: 'xterm-256color',
    cols: 100,
    rows: 26,
    cwd,
    env: { ...process.env, TERM: 'xterm-256color', PYTHONUTF8: '1', RECALL_SESSION_ID: sid },
  })
  terminals.set(key, proc)
  termBySid.set(sid, key)
  termBuffers.set(sid, '')
  proc.onData((data) => {
    emit('term:out', key, data)
    appendBuffer(sid, data)
  })
  proc.onExit(({ exitCode }) => {
    terminals.delete(key)
    if (termBySid.get(sid) === key) termBySid.delete(sid)
    emit('term:exit', key, exitCode)
    remote?.broadcast('exit', { sid, code: exitCode })
    if (!closing) call('sync').catch(() => { })
  })
  remote?.broadcast('change', { sid })
  return { key, source, sid, cwd }
}
const allowed = new Set([
  'home',
  'status',
  'sources',
  'remove',
  'sync',
  'search',
  'session',
  'context',
  'read',
  'decisions',
  'confirm',
  'pin',
  'project',
  'instructions',
  'archive',
  'skill',
  'seen',
  'handoff',
  'forget',
  'skills',
  'readSkill',
  'shareSkill',
  'gitInfo',
  'createWorktree',
])
ipcMain.handle('rpc', async (event, method, a = {}) => {
  if (!trusted(event)) throw Error('Untrusted frame')
  if (allowed.has(method)) return call(method, a)
  if (method === 'pick') {
    const picked = await dialog.showOpenDialog(win, {
      title: 'Select history',
      properties: [a.folder ? 'openDirectory' : 'openFile'],
      filters: a.folder ? [] : [{ name: 'Conversations', extensions: ['jsonl', 'json', 'zip'] }],
    })
    return picked.canceled ? null : call('add', { source: a.source, path: picked.filePaths[0] })
  }
  if (method === 'backup' || method === 'export') {
    const backup = method === 'backup'
    const ext = backup ? 'db' : 'md'
    const result = await dialog.showSaveDialog(win, {
      defaultPath: 'Recall-' + Date.now() + '.' + ext,
      filters: [{ name: 'Recall', extensions: [ext] }],
    })
    if (result.canceled) return null
    if (!result.filePath.endsWith('.' + ext)) throw Error('Choose a .' + ext + ' file.')
    if (backup) await call('backup', { path: result.filePath })
    else
      fs.writeFileSync(result.filePath, await call('export', { project: a.project }), {
        flag: 'wx',
        mode: 0o600,
      })
    return true
  }
  if (method === 'mcpConfig')
    return JSON.stringify(
      { mcpServers: { recall: { command: engine, args: [...args, '--vault', vault, '--mcp'] } } },
      null,
      2,
    )
  if (method === 'copy') {
    clipboard.writeText(String(a.text))
    return true
  }
  if (method === 'setTheme') {
    if (win && !win.isDestroyed())
      win.setBackgroundColor(a.theme === 'dark' ? '#111114' : '#f5f5f7')
    return true
  }
  if (method === 'launch') return openTerm(a)
  if (method === 'handoffDirect') return relayHandoff(a)
  if (method === 'remoteStatus') return withQr(remote.status())
  if (method === 'remoteStart') return withQr(await remote.start(a))
  if (method === 'remoteStop') return withQr(await remote.stop())
  if (method === 'remoteRotate') return withQr(remote.rotateToken())
  if (method === 'prompt') return sendPromptToKey(a.key, a.text)
  throw Error('Unknown action')
})
ipcMain.on('term:action', (event, action, key, data) => {
  if (!trusted(event)) return
  const term = terminals.get(key)
  if (!term) return
  if (action === 'write' && typeof data === 'string') term.write(data)
  if (action === 'resize' && Number.isInteger(data.cols) && Number.isInteger(data.rows))
    term.resize(Math.max(2, Math.min(500, data.cols)), Math.max(1, Math.min(200, data.rows)))
  if (action === 'close') {
    // The user already confirmed stop. A Windows exit event may arrive after the window closes.
    terminals.delete(key)
    for (const [sid, k] of termBySid.entries()) {
      if (k === key) termBySid.delete(sid)
    }
    term.kill()
  }
})
app.whenReady().then(async () => {
  if (win32 && !app.requestSingleInstanceLock()) {
    app.quit()
    return
  }
  app.on('second-instance', () => {
    if (win) {
      win.restore()
      win.focus()
    }
  })
  session.defaultSession.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
    (_, callback) => callback({ cancel: true }),
  )
  session.defaultSession.setPermissionRequestHandler((wc, p, cb) => cb(false))
  startEngine()
  remote = createRemoteServer({
    getState: async () => {
      const h = await call('home')
      return {
        sessions: h.sessions.map((s) => ({
          ...s,
          running: Boolean(liveTermForSid(s.sid)),
        })),
        tools: h.tools,
        pins: h.pins,
        status: h.status,
      }
    },
    getSession: (sid, offset) => call('session', { sid, offset }),
    getTermOutput: (sid) => ({ sid, running: Boolean(liveTermForSid(sid)), text: termBuffers.get(sid) || '' }),
    getDiff: (folder) => call('gitInfo', { folder }),
    search: (query, project, source) => call('search', { query, project, source, limit: 25 }),
    launch: async (body) => {
      const r = await openTerm({ sid: body.sid, source: body.source, title: body.title, worktree: Boolean(body.worktree) })
      if (!r) throw Error('Folder selection canceled.')
      emit('term:started', r)
      return r
    },
    prompt: async (body) => {
      const live = body.key ? { key: body.key } : liveTermForSid(body.sid)
      if (!live) throw Error('Session is not running.')
      await sendPromptToKey(live.key, body.text)
      return { ok: true }
    },
    interrupt: (body) => {
      const live = liveTermForSid(body.sid)
      if (!live) throw Error('Session is not running.')
      live.proc.write('\x03')
      return { ok: true }
    },
    stop: (body) => {
      const live = liveTermForSid(body.sid)
      if (!live) return { ok: true }
      terminals.delete(live.key)
      termBySid.delete(body.sid)
      live.proc.kill()
      emit('term:exit', live.key, 0)
      remote?.broadcast('exit', { sid: body.sid, code: 0 })
      return { ok: true }
    },
    handoff: (body) =>
      relayHandoff({
        sid: body.sid,
        target: body.target,
        body: body.body,
        direct: Boolean(body.direct),
        startIfStopped: Boolean(body.startIfStopped),
      }),
    seen: (body) => call('seen', { sid: body.sid, id: body.id }),
    sync: () => call('sync'),
  })
  win = new BrowserWindow({
    width: 1420,
    height: 910,
    minWidth: 1060,
    minHeight: 670,
    backgroundColor: '#f5f5f7',
    autoHideMenuBar: true,
    title: 'Recall',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
    },
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.on('close', (e) => {
    if (
      terminals.size &&
      !closing &&
      dialog.showMessageBoxSync(win, {
        type: 'question',
        buttons: ['Keep working', 'Close terminals'],
        defaultId: 0,
        cancelId: 0,
        message: 'Close all running terminals?',
      }) === 0
    ) {
      e.preventDefault()
      return
    }
    closing = true
  })
  await win.loadFile(path.join(__dirname, 'index.html'))
  const poll = async () => {
    try {
      if ((await call('home')).sources !== null) await call('sync')
    } catch { }
  }
  await poll()
  timer = setInterval(poll, 10000)
})
app.on('before-quit', () => {
  if (!win || win.isDestroyed()) closing = true
})
app.on('window-all-closed', () => {
  clearInterval(timer)
  remote?.stop().catch(() => {})
  for (const proc of terminals.values()) proc.kill()
  if (child) {
    child.stdin.end()
    setTimeout(() => child.kill(), 2200).unref()
  }
  app.quit()
})
