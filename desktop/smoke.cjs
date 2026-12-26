'use strict'
const { _electron: electron } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'recall-e2e-'))
const windows = process.platform === 'win32'
const env = {
  ...process.env,
  HOME: tmp,
  USERPROFILE: tmp,
  APPDATA: path.join(tmp, 'AppData', 'Roaming'),
  LOCALAPPDATA: path.join(tmp, 'AppData', 'Local'),
  CODEX_HOME: path.join(tmp, '.codex'),
  CLAUDE_CONFIG_DIR: path.join(tmp, '.claude'),
  PYTHONUTF8: '1',
  RECALL_PYTHON: process.env.RECALL_PYTHON || 'python',
}
const capture = path.resolve('desktop/captures')
fs.mkdirSync(capture, { recursive: true })
fs.mkdirSync(env.APPDATA, { recursive: true })
fs.mkdirSync(env.LOCALAPPDATA, { recursive: true })
execFileSync(env.RECALL_PYTHON, ['desktop/fixtures.py', tmp], { env })
// Real PTY, deterministic local executable. No external agent sign-in or requests.
for (const cli of ['claude', 'codex', 'agy']) {
  const stub = path.join(tmp, cli + (windows ? '.cmd' : ''))
  fs.writeFileSync(
    stub,
    windows
      ? '@echo off\r\necho READY %*\r\nset /p value=\r\necho GOT %value%\r\npause\r\n'
      : '#!/bin/sh\necho READY "$@"\nread value\necho GOT "$value"\nread next\n',
    { mode: 0o755 },
  )
}
env.PATH = tmp + path.delimiter + process.env.PATH
if (windows) env.Path = env.PATH
let app, page
const failures = [],
  network = []
async function launch() {
  const binary = process.argv[2]
  const args = ['--user-data-dir=' + path.join(tmp, 'profile')]
  if (process.platform === 'linux') args.push('--no-sandbox', '--disable-gpu', '--ozone-platform=headless')
  app = await electron.launch({
    args: binary ? args : [...args, '.'],
    executablePath: binary || require('electron'),
    env,
    timeout: 40000,
  })
  page = await app.firstWindow({ timeout: 30000 })
  page.setDefaultTimeout(18000)
  page.on('pageerror', (e) => {
    failures.push(e.message)
    console.error(e.message)
  })
  page.on('console', (m) => {
    if (m.type() === 'error') console.log('renderer:', m.text().slice(0, 200))
  })
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) network.push(r.url())
  })
  await page.waitForSelector('aside,.welcome,.empty')
  if (!(await page.locator('aside,.welcome').count())) throw Error(await page.locator('body').innerText())
}

const button = (a) => page.locator('[data-do="' + a + '"]:visible').first()
const click = (a) => button(a).click()
const prefix = (a) => page.locator('[data-do^="' + a + ':"]').first()
const screenshot = (name) => page.screenshot({ path: path.join(capture, name + '.png') })
const rpc = (name, args = {}) => page.evaluate(([name, args]) => window.recall.call(name, args), [name, args])
async function until(predicate) {
  const end = Date.now() + 40000
  while (Date.now() < end) {
    if (await predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 120))
  }
  throw Error('Timeout checking ' + predicate.toString())
}
const idle = () =>
  until(async () => {
    const r = await rpc('home')
    return r.sessions.length >= 8 && r.vectors >= 16 && r.status.phase === 'idle'
  })
const ready = async (sid, token) =>
  page.waitForFunction(
    ([id, text]) => {
      const b = terms.get(id)?.x.buffer.active
      return (
        b &&
        Array.from({ length: b.length }, (_, i) => b.getLine(i)?.translateToString(true))
          .join('')
          .includes(text)
      )
    },
    [sid, token],
    { timeout: 30000 },
  )
async function routeMessage(from, to, text, screenshotName) {
  await click('share:' + from)
  await page.selectOption('#target', to)
  await page.fill('#handoff', text)
  if (screenshotName) await screenshot('handoff')
  await click('deliver:' + from)
  await page.locator('dialog').waitFor({ state: 'hidden' })
  const m = (await rpc('session', { sid: to })).mail[0]
  assert.equal(m.sender, from)
  assert.equal(m.body, text)
  assert.equal(m.seen, 0)
  await click('mail:' + to + ':' + m.id)
  await page.locator('.reviewpane').waitFor()
  if (screenshotName) await screenshot('receive')
  await click('insert:' + to + ':' + m.id)
  assert.equal(await page.inputValue('#draft-' + to), text)
  assert.equal((await rpc('session', { sid: to })).mail[0].seen, 1)
  assert.ok(!(await rpc('session', { sid: to })).messages.some((x) => x.body === text))
  await click('send:' + to)
}
async function stop(sid) {
  await click('menu:' + sid)
  await click('stop:' + sid)
  await click('end:' + sid)
  await page.waitForFunction((id) => !terms.has(id), sid)
}
async function run() {
  console.log('Starting Recall')
  await launch()
  await screenshot('welcome')
  await click('sources')
  await idle()
  await page.waitForFunction(() => document.querySelectorAll('.paper .entry').length === 8)
  const h = await rpc('home')
  const first = h.sessions[0].sid
  await page.selectOption('#scope', h.sessions[0].project)
  await prefix('pin').click()
  await page.locator('aside .project').first().waitFor()
  await screenshot('sessions')
  await click('nav:memory')
  await page.fill('#query', 'How can someone who forgot their credentials regain access?')
  await page.locator('.result').first().waitFor()
  assert.match(await page.locator('.result').first().innerText(), /password reset/i)
  await screenshot('search')
  await prefix('hit').click()
  await page.locator('.highlight').waitFor()
  await click('nav:memory')
  await page.getByText('PostgreSQL', { exact: false }).first().waitFor()
  await screenshot('decisions')
  await prefix('review').click()
  await page.locator('dialog .entry').filter({ hasText: 'PostgreSQL' }).first().click()
  await page.locator('.confirm').filter({ hasText: 'Confirmed' }).waitFor()
  await click('nav:usage')
  await page.locator('.hist').waitFor()
  await screenshot('usage')
  await click('period:7')
  await page.waitForFunction(() => document.querySelectorAll('.bar').length === 7)
  console.log('Passed onboarding, search, decisions and usage')
  await click('nav:sessions')
  await click('open:' + first)
  await click('tab:' + first + ':Details')
  await page.fill('#notes-' + first, 'Keep the rollback plan.')
  await click('saveNotes:' + first)
  await until(async () => (await rpc('session', { sid: first })).instructions === 'Keep the rollback plan.')
  await click('skill:' + first)
  await page.fill('#chosen', 'schema-review')
  await click('saveSkill:' + first)
  await page.locator('dialog').waitFor({ state: 'hidden' })
  await click('menu:' + first)
  await page.locator('dialog [data-do^="context:"]').click()
  assert.match(await page.inputValue('#summary'), /Keep the rollback plan/)
  assert.match(await page.inputValue('#summary'), /PostgreSQL/)
  assert.match(await page.inputValue('#summary'), /database-review/)
  assert.match(await page.inputValue('#summary'), /schema-review/)
  await click('close')
  const agents = ['claude', 'codex', 'antigravity'].map((x) =>
    h.sessions.find((s) => s.source === x && s.project === h.sessions[0].project),
  )
  await click('layout:3')
  for (const [i, s] of agents.entries()) {
    if (!(await button('resume:' + s.sid).count())) {
      await click('nav:sessions')
      await click('open:' + s.sid)
    }
    await click('resume:' + s.sid)
    await click('launch:' + s.sid)
    await ready(s.sid, 'READY ' + ['--resume', 'resume', '--conversation'][i] + ' ' + s.native)
  }
  await click('nav:sessions')
  await click('together')
  await page.waitForFunction(() => document.querySelectorAll('.term-host:not([hidden])').length === 3)
  for (const s of agents) await click('tab:' + s.sid + ':Chat')
  await page.locator('#notice').waitFor({ state: 'hidden' })
  await screenshot('workspace')
  for (const s of agents) await click('tab:' + s.sid + ':Terminal')
  console.log('Three provider launch contracts passed')
  for (let i = 0; i < 3; i++) {
    const to = agents[(i + 1) % 3].sid
    await routeMessage(agents[i].sid, to, 'packet-' + i)
    await ready(to, 'GOT packet-' + i)
  }
  for (const s of agents) await stop(s.sid)
  console.log('Three CLI fixture PTYs passed')
  const locals = []
  for (const label of ['Architecture', 'Checkout', 'Account recovery']) {
    await click('new')
    await page.selectOption('#agent', 'recall')
    await page.fill('#roomName', label)
    await click('create')
    await page.waitForFunction((n) => terms.size === n && !launching, locals.length + 1)
    const id = await page.evaluate(() => active)
    await ready(id, 'Recall ready')
    locals.push(id)
  }
  await click('nav:sessions')
  await click('together')
  await page.waitForFunction(() => document.querySelectorAll('.term-host:not([hidden])').length === 3)
  await page.fill('#draft-' + locals[0], 'Retain this draft')
  await click('layout:1')
  await page.waitForFunction(
    () => document.querySelectorAll('.term-host:not([hidden])').length === 1 && terms.size === 3,
  )
  await page.keyboard.press('Alt+3')
  await page.waitForFunction(() => document.querySelectorAll('.term-host:not([hidden])').length === 3)
  assert.equal(await page.inputValue('#draft-' + locals[0]), 'Retain this draft')
  await page.fill('#draft-' + locals[0], '')
  const prompts = [
    'shoppers leaving before paying because of postage',
    'How can someone who forgot their credentials regain access?',
    'For Atlas use SQLite as the database for our prototype.',
  ]
  const answers = [/delivery fee|shipping charge/i, /password reset/i, /SQLite/i]
  for (let i = 0; i < 3; i++) {
    const target = locals[(i + 1) % 3]
    await routeMessage(locals[i], target, prompts[i], i === 2)
    await until(async () => (await rpc('session', { sid: target })).messages.length === 2)
    const detail = await rpc('session', { sid: target })
    assert.equal(detail.messages[0].body, prompts[i])
    assert.match(detail.messages[1].body, answers[i])
  }
  console.log('Three real offline workers exchanged messages and returned indexed evidence')
  await page.locator('#notice').waitFor({ state: 'hidden' })
  await screenshot('three')
  for (const id of locals) {
    await page.fill('#draft-' + id, '/inbox')
    await click('send:' + id)
    await until(async () => (await rpc('session', { sid: id })).messages.length === 4)
    const d = await rpc('session', { sid: id })
    assert.ok(d.messages[3].body.includes(d.mail[0].body))
  }
  // Each worker now replies from its own database connection, without renderer routing.
  for (const [i, id] of locals.entries()) {
    const d = await rpc('session', { sid: id })
    const incoming = d.mail.find((m) => m.body === prompts[(i + 2) % 3])
    await page.fill('#draft-' + id, '/reply ' + incoming.id + ' Checked by worker ' + i)
    await click('send:' + id)
    await until(async () => (await rpc('session', { sid: id })).messages.length === 6)
    const recipient = await rpc('session', { sid: incoming.sender })
    assert.equal(recipient.mail[0].body, 'Checked by worker ' + i)
    assert.equal(recipient.mail[0].sender, id)
  }
  console.log('Three cross-process replies passed')
  for (const id of locals) {
    await page.fill('#draft-' + id, '/exit')
    await click('send:' + id)
    await page.waitForFunction((sid) => terms.get(sid).exited, id)
  }
  await app.close()
  app = null
  await launch()
  await idle()
  const fresh = await rpc('home')
  assert.equal(fresh.pins.length, 1)
  assert.equal(fresh.sessions.length, 11)
  assert.equal((await rpc('session', { sid: first })).chosen, 'schema-review')
  for (const sid of locals) {
    const detail = await rpc('session', { sid })
    assert.equal(detail.mail.length, 2)
    assert.equal(detail.messages.length, 6)
  }
  assert.equal((await rpc('decisions')).filter((g) => g.confirmed.length).length, 1)
  await app.close()
  app = null
  assert.deepEqual(failures, [])
  assert.deepEqual(network, [])
  console.log('PASS installed workflow, routed mail, offline answers, restart, zero renderer HTTP requests')
}
const watchdog = setTimeout(() => {
  console.error('Desktop test stalled')
  app?.process().kill()
  process.exit(1)
}, 160000)
run()
  .catch(async (err) => {
    console.error(err)
    if (page && !page.isClosed()) {
      console.error((await page.locator('body').innerText()).slice(-800))
      await screenshot('failed').catch(() => {})
    }
    process.exitCode = 1
  })
  .finally(async () => {
    if (app) {
      try {
        await app.evaluate(({ app }) => app.exit(0))
      } catch {}
    }
    clearTimeout(watchdog)
    // The CI workspace is ephemeral. Windows may briefly retain a Chromium profile lock.
    try {
      await fs.promises.rm(tmp, { recursive: true, force: true, maxRetries: 6, retryDelay: 350 })
    } catch (err) {
      if (!windows || !['EPERM', 'EBUSY', 'ENOTEMPTY'].includes(err.code)) throw err
      console.warn('Windows retained a temporary synthetic test profile:', tmp)
    }
  })
