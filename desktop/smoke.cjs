'use strict'
const {_electron:electron}=require('playwright-core')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
const {execFileSync}=require('node:child_process')
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'recall-e2e-'))
const windows=process.platform==='win32'
const env={...process.env,HOME:tmp,USERPROFILE:tmp,APPDATA:path.join(tmp,'AppData','Roaming'),LOCALAPPDATA:path.join(tmp,'AppData','Local'),
  CODEX_HOME:path.join(tmp,'.codex'),CLAUDE_CONFIG_DIR:path.join(tmp,'.claude'),PYTHONUTF8:'1',RECALL_PYTHON:process.env.RECALL_PYTHON||'python'}
const capture=path.resolve('desktop/captures')
fs.mkdirSync(capture,{recursive:true})
fs.mkdirSync(env.APPDATA,{recursive:true})
fs.mkdirSync(env.LOCALAPPDATA,{recursive:true})
execFileSync(env.RECALL_PYTHON,['desktop/fixtures.py',tmp],{env})
// Real PTY, deterministic local executable. No external agent sign-in or requests.
const stub=path.join(tmp,windows?'claude.cmd':'claude')
fs.writeFileSync(stub,windows?'@echo off\r\necho READY %*\r\nset /p value=\r\necho GOT %value%\r\npause\r\n':'#!/bin/sh\necho READY "$@"\nread value\necho GOT "$value"\nread next\n',{mode:0o755})
env.PATH=tmp+path.delimiter+process.env.PATH
if(windows)env.Path=env.PATH
let app,page
const failures=[],network=[]
async function launch(){
  const binary=process.argv[2]
  const args=['--user-data-dir='+path.join(tmp,'profile')]
  if(process.platform==='linux')args.push('--no-sandbox','--disable-gpu','--ozone-platform=headless')
  app=await electron.launch({args:binary?args:[...args,'.'],executablePath:binary||require('electron'),env,timeout:40000})
  page=await app.firstWindow({timeout:30000})
  page.setDefaultTimeout(18000)
  page.on('pageerror',e=>{failures.push(e.message);console.error(e.message)})
  page.on('console',m=>{if(m.type()==='error')console.log('renderer:',m.text().slice(0,200))})
  page.on('request',r=>{if(/^https?:/.test(r.url()))network.push(r.url())})
  await page.waitForSelector('aside,.welcome,.empty')
  if(!await page.locator('aside,.welcome').count())throw Error(await page.locator('body').innerText())
}
const click=(act,key)=>page.locator('[data-act="'+act+'"]'+(key===undefined?'':'[data-key="'+key+'"]')).first().click()
const screenshot=name=>page.screenshot({path:path.join(capture,name+'.png')})
const rpc=(name,args={})=>page.evaluate(([name,args])=>window.recall.call(name,args),[name,args])
async function waitForIndex(){
  await page.waitForFunction(async()=>{const r=await window.recall.call('home');return r.sessions.length===8&&r.vectors>=16&&r.status.phase==='idle'},null,{timeout:45000})
}
async function run(){
  await launch()
  await screenshot('welcome')
  await click('sources')
  await waitForIndex()
  await page.locator('.item').first().waitFor()
  assert.equal(await page.locator('.item').count(),8)
  await click('pin')
  await page.locator('aside .project').first().waitFor()
  await screenshot('sessions')
  await page.fill('#query','How can someone who forgot their credentials regain access?')
  await page.locator('.result').first().waitFor()
  assert.match(await page.locator('.result').first().innerText(),/password reset/i)
  await click('hit')
  await page.locator('.focus').waitFor()
  await click('nav','decisions')
  await page.getByText('PostgreSQL',{exact:false}).first().waitFor()
  await screenshot('decisions')
  await click('review')
  await click('confirm')
  await page.locator('.confirmed').waitFor()
  await click('nav','usage')
  await page.locator('.chart').waitFor()
  await screenshot('usage')
  await click('nav','sessions')
  await page.locator('.item').first().click()
  await click('tab','Details')
  await page.fill('#instructions','Keep the rollback plan.')
  await click('save-notes')
  await page.waitForFunction(async()=>{const h=await window.recall.call('home');return (await window.recall.call('session',{sid:h.sessions[0].sid})).instructions==='Keep the rollback plan.'})
  await click('handoff')
  assert.match(await page.inputValue('#draft'),/Keep the rollback plan/)
  const target=await page.inputValue('#target')
  await click('deliver')
  await page.locator('dialog').waitFor({state:'hidden'})
  await click('open',target)
  await click('tab','Inbox')
  await page.locator('.reader .prose').first().waitFor()
  assert.match(await page.locator('.reader .prose').first().innerText(),/rollback plan/)
  const h=await rpc('home')
  assert.equal(h.sessions.reduce((n,s)=>n+s.messages,0),16)
  const claude=h.sessions.find(s=>s.source==='claude')
  await click('open',claude.sid)
  await page.locator('.reader-top').getByText('Claude Code',{exact:true}).first().waitFor()
  await click('resume')
  await click('launch')
  await page.locator('.term-pane').waitFor()
  await page.waitForFunction(()=>{const t=[...terms.values()][0];return t&&t.x.buffer.active.getLine(0)?.translateToString().includes('READY')})
  await page.keyboard.type('hello')
  await page.keyboard.press('Enter')
  await page.waitForFunction(()=>{const t=[...terms.values()][0];return Array.from({length:10},(_,i)=>t.x.buffer.active.getLine(i)?.translateToString()).join('').includes('GOT hello')})
  await click('end')
  if(await page.locator('[data-act=end-now]').count())await click('end-now')
  await page.locator('.term-pane').waitFor({state:'detached'})
  await app.close()
  await launch()
  await waitForIndex()
  const fresh=await rpc('home')
  assert.equal(fresh.pins.length,1)
  assert.equal((await rpc('session',{sid:target})).mail.length,1)
  assert.equal((await rpc('decisions')).filter(g=>g.confirmed.length).length,1)
  assert.deepEqual(failures,[])
  assert.deepEqual(network,[])
  console.log('PASS onboarding, embeddings, project pin, source navigation, decision review, usage, skill handoff, native PTY input and restart')
}
run().catch(async err=>{
  console.error(err)
  if(page&&!page.isClosed()){
    console.error((await page.locator('body').innerText()).slice(-800))
    await screenshot('failed').catch(()=>{})
  }
  process.exitCode=1
}).finally(async()=>{
  if(app){try{await app.evaluate(({app})=>app.exit(0))}catch{}}
  fs.rmSync(tmp,{recursive:true,force:true,maxRetries:4,retryDelay:400})
})
