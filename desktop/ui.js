'use strict'
const $=id=>document.getElementById(id)
const api=window.recall,call=api.call
const names={claude:'Claude Code',codex:'Codex',antigravity:'Antigravity',chatgpt:'ChatGPT',manual:'Other'}
const views={sessions:['MessagesSquare','Sessions'],decisions:['GitCompareArrows','Decisions'],usage:['ChartNoAxesColumn','Usage'],term:['SquareTerminal','Terminals'],projects:['Folder','Projects'],settings:['Settings2','Settings']}
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const icon=n=>`<svg class="ico" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${glyphs[n]||glyphs.CircleDot}</svg>`
const brand=`<div class="brand"><svg viewBox="0 0 34 34" class="mark"><rect width="34" height="34" rx="10" fill="#1b4338"/><path d="M8 22V13l9-5 9 5v4l-9 5-4-2.4V16l4 2.2 5-3-5-3-5 3V24l5 3" fill="none" stroke="#CBF0D5" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/></svg>Recall</div>`
const appIcon=s=>`<span class="appicon" aria-hidden="true">${s==='claude'?'<svg viewBox="0 0 24 24" stroke="#c56943" stroke-width="2.5" stroke-linecap="round">'+Array.from({length:11},(_,i)=>'<path transform="rotate('+i*360/11+' 12 12)" d="M12 12L12 2"/>').join('')+'</svg>':s==='codex'?'<svg viewBox="0 0 24 24"><rect x="1" y="1" width="22" height="22" rx="7" fill="#476dc8"/><path d="M6 8l4 4-4 4m6 0h6" stroke="white" fill="none" stroke-width="2"/></svg>':s==='antigravity'?'<svg viewBox="0 0 24 24"><path d="M2 19Q9 18 12 4Q15 18 22 19" fill="none" stroke="#7654b4" stroke-width="3.2" stroke-linecap="round"/></svg>':icon(s==='chatgpt'?'Workflow':'FileText')}</span>`
const btn=(act,inside,cl='subtle',key='',label='')=>`<button class="${cl}" data-act="${act}" data-key="${esc(key)}" ${label?'title="'+esc(label)+'" aria-label="'+esc(label)+'"':''}>${inside}</button>`
const ib=(act,s,label,key='')=>btn(act,icon(s),'icon',key,label)
const num=n=>n==null?'—':n.toLocaleString('en-US')
const base=p=>p?.split(/[\\/]/).filter(Boolean).pop()||'Unassigned'
const date=(t,clock=false)=>t?new Date(t).toLocaleString('en-GB',clock?{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}:{day:'numeric',month:'short'}):'Undated'
const group=t=>{if(!t)return 'Undated';const now=new Date();if(new Date(t).toDateString()===now.toDateString())return 'Today';now.setDate(now.getDate()-1);if(new Date(t).toDateString()===now.toDateString())return 'Yesterday';return 'Earlier'}
const stamp=t=>group(t)==='Today'?new Date(t).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'}):date(t)
const empty=(symbol,title,body,action='')=>`<div class="empty">${icon(symbol)}<h3>${esc(title)}</h3><p>${esc(body)}</p>${action}</div>`
const selected=b=>b?'selected':''
const options=(list,val)=>list.map(([key,name])=>`<option value="${esc(key)}" ${key===val?'selected':''}>${esc(name)}</option>`).join('')
const toolOptions=()=>`<select aria-label="Filter by tool" class="filter" id="tool">${options([['','All tools'],...Object.entries(names)],tool)}</select>`
const projectList=()=>Array.from(new Set([...data.pins,...data.sessions.map(s=>s.project).filter(Boolean)]))
const session=id=>data.sessions.find(x=>x.sid===id)
const scoped=()=>data.sessions.filter(x=>(!project||x.project===project)&&(!tool||x.source===tool)&&!!x.archived===archived)
const ellipsis=(s,n)=>s.length>n?s.slice(0,n)+'…':s
let data,view='sessions',sid='',project='',tool='',archived=false,tab='Chat',query='',focus='',detail,hits=[],decisions=[],epoch=0,toastId,searchTimer,offset=0,launchInfo,sourceFilter='',period=14
let active='',split=false
const terms=new Map(),early=new Map()
function toast(text){
  clearTimeout(toastId);$('toast').textContent=text;$('toast').hidden=false
  toastId=setTimeout(()=>$('toast').hidden=true,3600)
}
function fail(e){
  console.error(String(e))
  const msg=String(e.message||e).split('Error: ').pop()
  if($('dialog').open)$('error').textContent=msg
  else toast(msg)
}
window.addEventListener('unhandledrejection',e=>{fail(e.reason);console.error(e.reason)})
function modal(title,body,actions=''){
  const d=$('dialog')
  d.innerHTML=`<div class="between"><h2>${esc(title)}</h2>${ib('cancel','X','Close')}</div>${body}<div id="error" role="alert"></div>${actions?'<div class="actions">'+btn('cancel','Cancel')+actions+'</div>':''}`
  if(!d.open)d.showModal()
}
const status=s=>`<span class="dot ${s.errors?.length?'warn':''}"></span><span class="trunc">${s.phase==='idle'?(s.errors?.length?'Review imports':'Local memory'):s.phase==='error'?'Index error':(s.phase==='reading'?'Importing':'Indexing')+(s.total?' '+Math.min(100,Math.round(s.done/s.total*100))+'%':'…')}</span>`
function sources(){
  return Object.entries(data.tools).map(([s,x])=>{
    const selectable=s!=='chatgpt'&&(x.logs||x.app||data.sources?.includes(s))
    const note=s==='chatgpt'?(x.app?'Installed · import an export':'Import an export file'):(x.logs?num(x.logs)+' transcript'+(x.logs===1?'':'s')+(x.cli?' · CLI ready':''):x.app?'Installed · no logs yet':'No local logs found')
    return `<label class="line source-line"><span class="bigicon">${appIcon(s)}</span><span class="grow"><strong>${names[s]}</strong><small>${note}</small></span>${s==='chatgpt'?btn('pick','Import','secondary','chatgpt'):`<input type="checkbox" aria-label="${names[s]}" name="sources" value="${s}" ${!selectable?'disabled':''} ${(data.sources||[]).includes(s)||(data.sources===null&&selectable)?'checked':''}>`}</label>`
  }).join('')
}
function welcome(){
  $('root').innerHTML=`<div class="welcome"><article>${brand}<h1>Bring your sessions together</h1><p>Pick the histories to index on this computer.</p>${sources()}<p class="small">${data.extras.length?data.extras.length+' extra imports selected. ':''}Recall keeps a local copy. You can change what syncs later.</p><div class="actions">${btn('skip','Start empty')}${btn('sources','Set up Recall '+icon('ArrowRight'),'primary')}</div></article></div>`
}
function nav(){
  const unread=data.sessions.reduce((a,b)=>a+b.unread,0)
  return `<aside>${brand}${btn('new',icon('Plus')+'New terminal<kbd>Ctrl N</kbd>','launch')}<nav>${Object.entries(views).filter(([v])=>v!=='settings').map(([v,[i,title]])=>btn('nav',icon(i)+title+(v==='sessions'&&unread?'<span class="count">'+unread+'</span>':v==='term'&&terms.size?'<small>'+terms.size+'</small>':''),selected(view===v&&!project),v)).join('')}</nav>
  <div class="section-label">Pinned projects</div>${data.pins.map(p=>btn('project',icon('Folder')+`<span class="trunc">${esc(base(p))}</span>`,'project '+selected(p===project),p,p)).join('')||btn('nav',icon('Pin')+'Pin a project','muted','projects')}
  <footer>${btn('nav',icon('Settings2')+'Settings',selected(view==='settings'),'settings')}<div class="status" id="state">${status(data.status)}</div></footer></aside>`
}
function header(){
  return `<header><div class="row crumb"><span class="trunc">${esc(project?base(project):'Workspace')}</span>${icon('ChevronRight')}${views[view]?.[1]||'Search'}</div><div class="grow"></div><div class="search">${icon('Search')}<input id="query" aria-label="Search memory" placeholder="${project?'Search this project':'Search your memory'}" value="${esc(query)}">${query?ib('clear','X','Clear search'):'<kbd>Ctrl K</kbd>'}</div>${ib('sync','RefreshCw','Sync now')}</header>`
}
function list(){
  let last=''
  const rows=scoped().map(x=>{
    const day=group(x.at)
    const separator=day!==last?'<div class="section-label">'+day+'</div>':''
    last=day
    return separator+btn('open',`<span class="headline">${esc(x.title)}</span><span class="row meta">${appIcon(x.source)}<span class="trunc">${esc(x.project?base(x.project):names[x.source])}</span>${x.unread?'<span class="count">'+x.unread+'</span>':''}<span class="grow"></span>${stamp(x.at)}</span>`,'item '+(x.sid===sid?'current':''),x.sid,names[x.source]+' · '+x.title)
  }).join('')
  return `<section class="index"><div class="index-head"><div class="between"><h2 class="trunc">${archived?'Archive':project?esc(base(project)):'Sessions'}</h2>${ib('archive-list',archived?'ArrowLeft':'Archive',archived?'Show sessions':'Show archive')}</div><div class="between" style="margin-top:13px">${toolOptions()}${project?btn('project-decisions','Decisions '+icon('ArrowRight'),'subtle'):`<small>${scoped().length} sessions</small>`}</div></div><div class="list scroll" id="list">${rows||empty('Inbox','No sessions','Change the filter or sync a source.')}</div></section>`
}
function thread(){
  const x=session(sid)
  if(!x||!detail)return `<section class="reader">${empty('Layers','Your history starts here','Choose a tool or import a conversation.',btn('nav','Manage sources','secondary','settings'))}</section>`
  const cli=data.tools[x.source]?.cli&&detail.native&&(x.source!=='antigravity'||detail.origin.includes('antigravity-cli'))
  const tabs=['Chat','Details','Inbox']
  let body=''
  if(tab==='Chat'){
    body=(offset+80<x.messages?btn('older','Earlier messages','secondary'):'')+detail.messages.map(m=>`<article class="msg ${m.id===focus?'focus':''}" id="m${m.id}"><div class="row"><span class="${m.role==='user'?'avatar':'service'}">${m.role==='user'?icon('User'):appIcon(x.source)}</span><b>${m.role==='user'?'You':names[x.source]}</b><small>${date(m.at,true)}</small><span class="grow"></span>${ib('copy-msg','Copy','Copy message',m.id)}</div><div class="prose">${esc(m.body)}</div>${m.body.length<m.size?btn('full','Show full message','subtle',m.id):''}</article>`).join('')+(offset?btn('newer','Later messages','secondary'):'')
  }else if(tab==='Details'){
    body=[['Project',x.project||'Unassigned'],['Folder',detail.folder||'Unknown'],['Model',x.model||'Not recorded'],['Skills used',x.skills.join(', ')||'Not recorded'],['Messages',num(x.messages)],['Input tokens',num(x.tokens_in)],['Output tokens',num(x.tokens_out)],['Session ID',x.sid],['Source',detail.origin]].map(([k,v])=>`<div class="detail-row"><span class="muted">${k}</span><div>${esc(v)}</div></div>`).join('')+`<div class="section"><label for="instructions">Instructions for handoffs</label><textarea id="instructions" placeholder="What should the next session know?">${esc(detail.instructions)}</textarea><div class="actions">${btn('save-notes','Save instructions','secondary')}</div></div>`
  }else{
    body=detail.mail.map(m=>`<article class="msg"><div class="between"><b class="trunc">${esc(m.sender_name)}</b><small>${date(m.at,true)}</small></div><div class="prose">${esc(m.body)}</div><div class="actions">${btn('open','View source','subtle',m.sender)}${btn('copy-mail','Copy handoff','secondary',m.id)}</div></article>`).join('')||empty('Inbox','No handoffs','Handoffs sent here will appear in this session.')
  }
  return `<section class="reader"><div class="reader-top"><div class="row">${appIcon(x.source)}<b>${names[x.source]}</b>${icon('ChevronRight')}${btn('assign','<span class="trunc">'+esc(base(x.project))+'</span>','subtle grow')}<span class="grow"></span>${x.project?ib('pin','Pin',data.pins.includes(x.project)?'Unpin this project':'Pin this project',x.project):''}${ib('more','Ellipsis','Session options')}</div><h2>${esc(x.title)}</h2><div class="tabs">${tabs.map(t=>btn('tab',t+(t==='Inbox'&&x.unread?' <span class="count">'+x.unread+'</span>':''),selected(tab===t),t)).join('')}</div></div><div class="read-body scroll" id="reader">${body}</div><div class="between reader-bottom"><small>${num(x.messages)} messages</small><div class="actions">${btn('handoff',icon('Send')+'Hand off','secondary')}${cli?btn('resume',icon('Terminal')+'Resume','primary'):''}</div></div></section>`
}
const page=(title,note,content,right='')=>`<section class="page" id="page"><div class="page-inner"><div class="page-head between"><div><h1>${esc(title)}</h1><div class="subtitle">${esc(note)}</div></div><div class="row">${right}</div></div>${content}</div></section>`
function results(){
  return page('Memory',project?base(project):'All projects',hits.map(h=>btn('hit',`<div class="grow"><div class="row">${appIcon(h.source)}<b>${h.role==='user'?'You':names[h.source]}</b><small>${esc(base(h.project))} · ${date(h.at,true)}</small></div><div class="prose">${esc(h.body)}</div></div>${icon('ChevronRight')}`,'line result',h.id)).join('')||empty('Search','No close matches','Try another phrase or check your sources.'),toolOptions()+`<select class="filter" id="role" aria-label="Speaker">${options([['','Everyone'],['user','You'],['assistant','Assistants']],sourceFilter)}</select>`)
}
function changes(){
  const rows=decisions.map((g,i)=>{
    const now=g.current,old=g.previous,confirmed=g.confirmed[0]
    return `<section class="decision"><div class="between"><small>${esc(base(g.project))} &nbsp; / &nbsp; ${esc(g.key)}</small><small>${g.ambiguous?'Check dates':old?'Changed':'Detected'}</small></div>
      <div class="between"><h2>${old&&!g.ambiguous?'<span class="old">'+esc(old.value)+'</span>'+icon('ArrowRight'):''}${esc(now.value)}</h2>${btn('review','Review','secondary',i)}</div>
      ${confirmed?'<div class="confirmed">Confirmed by you · '+esc(confirmed.value)+'</div>':''}
      ${[now,...(old?[old]:[])].map(x=>btn('evidence',`${appIcon(x.source)}<div class="grow"><span class="trunc">${esc(x.body)}</span><small>${names[x.source]} · ${date(x.at,true)}</small></div>${icon('ArrowUpRight')}`,'line',x.id)).join('')}</section>`
  }).join('')
  return page('Decisions','Detected from your messages. Review changes before relying on them.',rows||empty('GitCompareArrows','No decisions found','Assign related sessions to the same project.'),`<select class="filter" id="scope" aria-label="Project">${options([['','All projects'],...projectList().map(p=>[p,base(p)])],project)}</select>${project?ib('wiki','BookOpen','Export Obsidian note'):''}`)
}
function projects(){
  return page('Projects','Group sessions from different tools.',projectList().map(p=>{
    const count=data.sessions.filter(x=>x.project===p).length
    return `<div class="row">${btn('project',`<span class="bigicon">${icon('Folder')}</span><span class="grow"><strong>${esc(base(p))}</strong><small class="trunc">${esc(p)} · ${count} sessions</small></span>`,'line grow',p)}${ib('wiki','BookOpen','Export Obsidian note',p)}${ib('pin',data.pins.includes(p)?'PinOff':'Pin',data.pins.includes(p)?'Unpin':'Pin',p)}</div>`
  }).join('')||empty('Folder','No projects yet','Use the project name in a session to group it.'))
}
function usage(){
  const days=Array.from({length:period},(_,i)=>{let d=new Date();d.setHours(0,0,0,0);d.setDate(d.getDate()-period+1+i);return d})
  const rows=data.sessions.filter(s=>s.at&&new Date(s.at)>=days[0]&&(!project||s.project===project))
  const total=(list,key)=>list.some(x=>x[key]!=null)?list.reduce((v,x)=>v+(x[key]||0),0):null
  const counts=days.map(d=>rows.filter(x=>new Date(x.at).toDateString()===d.toDateString()).length)
  const peak=Math.max(...counts,1)
  const summary=[['Sessions',rows.length],['Your messages',total(rows,'prompts')||0],['Input tokens',total(rows,'tokens_in')],['Output tokens',total(rows,'tokens_out')]]
  return page('Usage','Whole sessions grouped by their last activity.',`<div class="numeral"><div class="totals">${summary.map(([t,n])=>'<div><small>'+t+'</small><strong>'+num(n)+'</strong></div>').join('')}</div><div class="chart">${counts.map((v,i)=>`<div class="bar" title="${date(days[i])} · ${v}"><b>${v||''}</b><i style="height:${v/peak*80}%"></i><small>${date(days[i])}</small></div>`).join('')}</div>
  <div class="metrics small"><div>Tool</div><span>Sessions</span><span>Prompts</span><span>Input</span><span>Output</span></div>
  ${Object.keys(names).map(s=>{const a=rows.filter(x=>x.source===s);return a.length?btn('by-tool',`<span class="row">${appIcon(s)}${names[s]}</span><span>${a.length}</span><span>${num(total(a,'prompts'))}</span><span>${num(total(a,'tokens_in'))}</span><span>${num(total(a,'tokens_out'))}</span>`,'metrics',s):''}).join('')}</div><p class="small section">Token counts reported for ${rows.filter(x=>x.tokens_in!=null).length} of ${rows.length} sessions. Missing counts are excluded.</p>`,`<select class="filter" id="period" aria-label="Usage period">${options([[7,'7 days'],[14,'14 days']],period)}</select>`)
}
function settings(){
  return page('Settings','Your memory stays on this computer.',`<div class="section"><h3>Watch local histories</h3>${sources()}<div class="between" style="margin-top:16px"><small>Turning off a source keeps previous imports.</small>${btn('sources','Save sources','secondary')}</div></div>
  <div class="section"><h3>Additional sources</h3>${data.extras.map(([s,p],i)=>`<div class="line row">${appIcon(s)}<span class="grow trunc" title="${esc(p)}">${esc(p)}</span>${ib('remove','X','Stop syncing',i)}</div>`).join('')}
  <div class="row"><select class="filter" id="add-kind">${options(Object.entries(names),'manual')}</select>${btn('pick','Add file','secondary')}${btn('pick-folder','Add folder','secondary')}</div></div>
  <div class="section"><h3>Local memory</h3><p class="small">${esc(data.vault)}<br><span id="vault-info">${num(data.sessions.length)} sessions · ${num(data.vectors)} indexed passages</span></p>
  <div class="row" style="margin-top:16px">${btn('backup',icon('Download')+'Back up','secondary')}${btn('mcp','Connect an agent','secondary')}${btn('sync','Sync now','secondary')}</div></div>
  <div class="section" id="import-errors">${data.status.errors.map(t=>'<p>'+esc(t)+'</p>').join('')}</div>`)
}
function terminals(){
  return terms.size?`<div class="term-tabs">${[...terms.values()].map(t=>btn('switch',appIcon(t.source)+'<span class="trunc">'+esc(base(t.cwd))+(t.exited?' · Closed':'')+'</span>','subtle '+selected(active===t.key),t.key)).join('')}<span class="grow"></span>${terms.size>1?ib('split','Columns2',split?'Single pane':'Split view'):''}${ib('new','Plus','New terminal')}</div>`:empty('Terminal','Start a terminal','Open a CLI or resume a session from its history.',btn('new','New terminal','primary'))
}
function fit(){
  const visible=view==='term'&&terms.size
  $('terminals').hidden=!visible
  let companion=[...terms.keys()].find(k=>k!==active)
  for(const t of terms.values()){
    t.pane.hidden=!visible||!(active===t.key||split&&t.key===companion)
    if(!t.pane.hidden)requestAnimationFrame(()=>{t.fit.fit();if(t.key===active)t.x.focus()})
  }
}
window.addEventListener('resize',fit)
api.onOutput((key,text)=>{
  if(terms.has(key))terms.get(key).x.write(text)
  else early.set(key,((early.get(key)||'')+text).slice(-300000))
})
api.onExit((key,code)=>{
  const t=terms.get(key)
  if(t){
    t.exited=true;t.x.writeln('\r\n[Process exited · '+code+']')
    if(view==='term')render()
  }
})
async function launch(){
  const r=await call('launch',launchInfo)
  if(!r)return
  const pane=document.createElement('section')
  pane.className='term-pane'
  pane.innerHTML=`<div class="between"><small class="trunc">${names[r.source]} · ${esc(r.cwd)}</small><div class="row">${r.sid?btn('context','Session context','subtle',r.key):''}${ib('end','X','Close terminal',r.key)}</div></div><div class="term-host"></div>`
  $('terminals').append(pane)
  const x=new Terminal({cursorBlink:true,scrollback:5000,fontFamily:'Consolas, monospace',fontSize:14,allowProposedApi:false,theme:{background:'#16201e',foreground:'#edf5f0',cursor:'#b5e7cf'}})
  const fitTerm=new FitAddon.FitAddon()
  x.loadAddon(fitTerm)
  terms.set(r.key,{...r,pane,x,fit:fitTerm})
  x.open(pane.lastElementChild)
  x.onData(text=>api.term('write',r.key,text))
  x.onResize(size=>api.term('resize',r.key,size))
  if(early.has(r.key)){x.write(early.get(r.key));early.delete(r.key)}
  active=r.key
  await go('term')
}
function render(keep=false){
  if(data.sources===null)return welcome()
  const scrolls=['list','reader','page'].map(id=>[id,$(id)?.scrollTop||0])
  const wasQuery=document.activeElement?.id==='query'
  const position=wasQuery?$('query').selectionStart:0
  const content={sessions:()=>list()+thread(),decisions:changes,settings,projects,usage,term:terminals,search:results}[view]()
  $('root').innerHTML=`<div class="shell">${nav()}<main>${header()}<div class="view">${content}</div></main></div>`
  for(const [key,y] of scrolls)if($(key)&&(keep||key==='list'))$(key).scrollTop=y
  if(focus)$('m'+focus)?.scrollIntoView({block:'center'})
  if(wasQuery){$('query').focus();$('query').setSelectionRange(position,position)}
  fit()
}
async function refresh(keep=false){
  const n=++epoch
  const fresh=await call('home')
  if(n!==epoch)return
  data=fresh
  if(data.sources===null)return welcome()
  if(view==='sessions'){
    if(!scoped().some(x=>x.sid===sid)){sid=scoped()[0]?.sid||'';tab='Chat';offset=0;focus=''}
    const info=sid?await call('session',{sid,offset}):null
    if(n!==epoch)return
    detail=info
  }
  if(view==='decisions'){
    const groups=await call('decisions',{project})
    if(n!==epoch)return
    decisions=groups
  }
  if(view==='search'){
    const result=await call('search',{query,project,source:tool,role:sourceFilter,limit:30})
    if(n!==epoch)return
    hits=result
  }
  render(keep)
}
async function go(v,p=''){
  clearTimeout(searchTimer)
  view=v;project=p;tool='';query='';sourceFilter='';archived=false;focus='';tab='Chat';offset=0
  await refresh()
}
async function open(id,tid=''){
  const x=session(id)
  if(!x)throw Error('Session unavailable')
  if(project&&project!==x.project)project=''
  if(tool&&tool!==x.source)tool=''
  archived=!!x.archived;view='sessions';query='';sid=id;tab='Chat';focus=tid;offset=0
  if(tid){
    const msg=await call('read',{id:tid})
    offset=Math.max(0,x.messages-msg.seq-40)
  }
  await refresh()
}
const mailText=m=>m.map(x=>x.body).join('\n\n')
function decisionNotes(d){
  return (d.decisions||[]).map(x=>x.topic+' — '+x.value+(x.review?' (newer evidence differs, check before use)':'')).join('\n')
}
function packet(d){
  return [d.instructions,decisionNotes(d),d.skills.length?'Skills used: '+d.skills.join(', '):'',mailText(d.mail.slice(0,4))].filter(Boolean).join('\n\n')
}
function startModal(source,id){
  launchInfo={source,sid:id}
  modal('Open '+names[source],`<p>${id?'Resume the native conversation':'Choose a project folder'} in a terminal. Only open trusted projects. The CLI may send data to its provider.</p>${id?'<small>'+esc(detail.folder||'Choose folder on launch')+'</small>':''}`,btn('launch','Open terminal','primary'))
}
async function act(a,k){
  const d=$('dialog'),close=()=>d.close()
  if(a==='cancel')return close()
  if(a==='nav'||a==='clear')return go(k||'sessions',a==='clear'?project:'')
  if(a==='project'){sid='';return go('sessions',k)}
  if(a==='open'){close();return open(k)}
  if(a==='archive-list'){archived=!archived;sid='';return refresh()}
  if(a==='project-decisions')return go('decisions',project)
  if(a==='by-tool'){view='sessions';tool=k;archived=false;return refresh()}
  if(a==='hit'||a==='evidence'){
    close()
    const obj=a==='hit'?hits.find(h=>h.id===k):decisions.flatMap(g=>g.items).find(x=>x.id===k)
    return open(obj.sid,obj.id)
  }
  if(a==='tab'){
    tab=k;focus=''
    if(k==='Inbox')await call('seen',{sid})
    return refresh()
  }
  if(a==='older'||a==='newer'){offset=Math.max(0,offset+(a==='older'?80:-80));focus='';return refresh()}
  if(a==='sync'){await call('sync');toast('Checking sources…');return}
  if(a==='sources'||a==='skip'){
    const sources=a==='skip'?[]:[...document.querySelectorAll('input[name=sources]:checked')].map(e=>e.value)
    await call('sources',{sources})
    return go('sessions')
  }
  if(a==='pick'||a==='pick-folder'){
    const checks=[...document.querySelectorAll('input[name=sources]:checked')].map(x=>x.value)
    if(await call('pick',{source:k||$('add-kind').value,folder:a==='pick-folder'})){
      await refresh(true)
      for(const x of document.querySelectorAll('input[name=sources]'))x.checked=checks.includes(x.value)
      toast('Source added')
    }
    return
  }
  if(a==='remove'){await call('remove',{index:+k});return refresh(true)}
  if(a==='pin'){await call('pin',{project:k,value:!data.pins.includes(k)});return refresh(true)}
  if(a==='assign'){close();return modal('Assign project',`<label for="assignment">Choose a project or enter a new name</label><input class="field" list="choices" id="assignment" value="${esc(detail.project)}"><datalist id="choices">${projectList().map(p=>'<option value="'+esc(p)+'"></option>').join('')}</datalist>`,btn('save-project','Save project','primary'))}
  if(a==='save-project'){
    const value=$('assignment').value.trim()
    await call('project',{sid,value});close();project='';return refresh()
  }
  if(a==='save-notes'){
    await call('instructions',{sid,value:$('instructions').value})
    toast('Instructions saved');return refresh(true)
  }
  if(a==='more')return modal('Session options',btn('assign',icon('Folder')+'Assign project','line')+btn('archive',icon('Archive')+(archived?'Restore session':'Archive session'),'line')+btn('forget',icon('Trash2')+'Forget session','line'))
  if(a==='archive'){await call('archive',{sid,value:!archived});close();return refresh()}
  if(a==='forget'){close();return modal('Forget this session?', '<p>This removes its indexed messages, confirmations and handoffs, and blocks reimport of this session. Source files and backups remain.</p>',btn('erase','Forget session','danger'))}
  if(a==='erase'){await call('forget',{sid});close();return refresh()}
  if(a==='handoff'){
    const targets=data.sessions.filter(x=>x.sid!==sid&&!x.archived).sort((a,b)=>Number(b.project===detail.project)-Number(a.project===detail.project))
    if(!targets.length)return toast('Import another session to send a handoff.')
    const choices=targets.map(x=>[x.sid,names[x.source]+' · '+base(x.project)+' · '+ellipsis(x.title,48)])
    const snapshot=await call('context',{sid})
    const body=[detail.instructions,decisionNotes(snapshot),detail.skills.length?'Skills used: '+detail.skills.join(', '):'',...detail.messages.slice(-4).map(m=>(m.role==='user'?'User':'Assistant')+': '+ellipsis(m.body,1500))].filter(Boolean).join('\n\n')
    return modal('Hand off context',`<label for="target">Destination</label><select class="field" id="target">${options(choices,'')}</select><label for="draft">Review what to share</label><textarea id="draft" rows="10" maxlength="16000">${esc(body)}</textarea><p>Saved in the destination inbox on this computer.</p>`,btn('deliver','Send to inbox','primary'))
  }
  if(a==='deliver'){await call('handoff',{sid,target:$('target').value,body:$('draft').value});close();toast('Handoff saved');return refresh(true)}
  if(a==='full'||a==='copy-msg'){
    let m=detail.messages.find(x=>x.id===k),text=m.body
    if(m.size>12000){
      text=''
      for(let i=0;i<m.size;i+=4000)text+=(await call('read',{id:k,offset:i})).body
    }
    if(a==='full'){m.body=text;return render(true)}
    await call('copy',{text});return toast('Message copied')
  }
  if(a==='copy-mail'){await call('copy',{text:detail.mail.find(x=>x.id===+k).body});return toast('Handoff copied')}
  if(a==='review'){
    const g=decisions[+k]
    return modal('Review '+g.key,`<p>${esc(base(g.project))} · Select the statement that still applies.</p>${g.items.map(x=>btn('evidence',appIcon(x.source)+'<div class="grow"><strong>'+esc(x.value)+'</strong><small>'+date(x.at,true)+' · '+esc(ellipsis(x.body,120))+'</small></div>'+icon('ArrowUpRight'),'line',x.id)).join('')}<div class="section"><label for="decision">Confirm a value</label><select id="decision" class="field">${options(g.items.map(x=>[x.id,x.value+' · '+date(x.at,true)]),g.current.id)}</select></div>${g.confirmed.map(c=>'<small>Confirmed '+esc(c.value)+' · '+date(c.at,true)+'</small><br>').join('')}`,btn('confirm','Confirm decision','primary',k))
  }
  if(a==='confirm'){
    const g=decisions[+k],x=g.items.find(i=>i.id===$('decision').value)
    await call('confirm',{name:g.name,value:x.value,evidence:x.id})
    close();toast('Decision confirmed');return refresh(true)
  }
  if(a==='backup'||a==='wiki'){if(await call(a==='wiki'?'export':'backup',{project:k||project}))toast('Saved');return}
  if(a==='mcp')return modal('Connect an agent',`<p>Merge this entry into your MCP configuration. A connected client can read the entire vault and may send matches to its provider.</p><textarea readonly rows="9" id="config">${esc(await call('mcpConfig'))}</textarea>`,btn('copy-config','Copy configuration','primary'))
  if(a==='copy-config'||a==='copy-packet'){
    await call('copy',{text:$(a==='copy-config'?'config':'packet').value});close();return toast('Copied')
  }
  if(a==='new'){
    const tools=Object.entries(data.tools).filter(([s,x])=>x.cli)
    return modal('New terminal',tools.length?'<p>Choose a trusted folder next. These tools may use their own cloud services.</p>'+tools.map(([s,x])=>btn('select-cli',appIcon(s)+'<div class="grow"><strong>'+names[s]+'</strong><small class="trunc">'+esc(x.cli)+'</small></div>'+icon('ArrowRight'),'line',s)).join(''):'<p>No supported CLI found. Install Claude Code, Codex or the Antigravity CLI and reopen Recall.</p>')
  }
  if(a==='select-cli'){launchInfo={source:k};close();return launch()}
  if(a==='resume'){
    const exists=[...terms.values()].find(t=>t.sid===sid&&!t.exited)
    if(exists){active=exists.key;return go('term')}
    return startModal(session(sid).source,sid)
  }
  if(a==='launch'){close();return launch()}
  if(a==='switch'){active=k;return render()}
  if(a==='split'){split=!split;return render()}
  if(a==='end'){
    if(!terms.get(k).exited)return modal('Stop this terminal?', '<p>Any running task in this terminal will stop.</p>',btn('end-now','Stop terminal','danger',k))
    a='end-now'
  }
  if(a==='end-now'){
    close();api.term('close',k);const t=terms.get(k);t.x.dispose();t.pane.remove();terms.delete(k)
    active=terms.keys().next().value||'';return render()
  }
  if(a==='insert'){
    const text=$('packet').value
    if(!terms.has(k)||terms.get(k).exited)throw Error('The session has stopped')
    close();api.term('insert',k,text);terms.get(k).x.focus();return
  }
  if(a==='context'){
    const d=await call('context',{sid:terms.get(k).sid})
    return modal('Session context',`<p>Review before pasting into the terminal.</p><textarea rows="10" id="packet">${esc(packet(d))}</textarea>`,btn('copy-packet','Copy context','secondary')+btn('insert','Insert draft','primary',k))
  }
}
document.addEventListener('click',e=>{
  const b=e.target.closest('button[data-act]')
  if(b)act(b.dataset.act,b.dataset.key).catch(fail)
})
document.addEventListener('change',e=>{
  const v=e.target.value
  switch(e.target.id){
    case 'scope':project=v;break
    case 'tool':tool=v;break
    case 'role':sourceFilter=v;break
    case 'period':period=Number(v);break
    default:return
  }
  refresh()
})
document.addEventListener('input',e=>{
  if(e.target.id!=='query')return
  query=e.target.value
  clearTimeout(searchTimer);++epoch
  searchTimer=setTimeout(()=>{view=query.trim()?'search':'sessions';refresh()},250)
})
document.addEventListener('keydown',e=>{
  if($('dialog').open||!$('query'))return
  if(e.key==='Escape'&&query)go('sessions',project)
  if(e.ctrlKey||e.metaKey){
    if(e.key.toLowerCase()==='k'){e.preventDefault();$('query').focus();$('query').select()}
    if(e.key.toLowerCase()==='n'){e.preventDefault();act('new')}
  }
})
async function start(){
  await refresh()
  setInterval(async()=>{
    if(!data||data.sources===null||document.hidden)return
    const s=await call('status')
    if($('state'))$('state').innerHTML=status(s)
    if(s.revision!==data.status.revision&&s.phase!=='reading'&&!$('dialog').open&&!['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName)){
      if(view==='settings'||$('instructions')){
        if(view==='settings'){
          const state=await call('home')
          if($('vault-info'))$('vault-info').textContent=num(state.sessions.length)+' sessions · '+num(state.vectors)+' indexed passages'
          if($('import-errors'))$('import-errors').textContent=s.errors.join(' · ')
        }
        data.status=s
        return
      }
      await refresh(true)
    }
  },1400)
}
start().catch(e=>{$('root').innerHTML=empty('CircleAlert','Unable to open memory',e.message)})
