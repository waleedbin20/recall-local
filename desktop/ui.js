'use strict'

const $ = (x) => document.getElementById(x),
  esc = (s) =>
    String(s)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
const I = (n, s = 16, c = '') =>
  `<svg width="${s}" height="${s}" viewBox="0 0 24 24" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.75" fill="none" class="${c}" aria-hidden="true">${glyphs[n] || ''}</svg>`
const B = (action, content, cl = '', label = '') =>
  `<button type="button" class="${cl}" data-do="${esc(action)}" ${label ? 'aria-label="' + esc(label) + '" title="' + esc(label) + '"' : ''}>${content}</button>`
const icon = (a, name, title, sz = 16, cl = '') => B(a, I(name, sz), 'icon ' + cl, title)
const mark = `<svg width="28" height="28" viewBox="0 0 32 32" fill="none"><path d="M3 20V11Q3 8 6 6L13 2Q16 0 19 2L28 7L22 11L16 7L9 11V23Z" fill="#d6ceff"/><path d="M12 29V15L17 12L23 15L17 18V26Z" fill="#aa96fa"/><path d="M29 10V20Q29 23 26 25L18 30L18 23L23 20V14Z" fill="#9e8af0"/><path d="M3 23L9 26V30Z" fill="#c1b0ff"/></svg>`
const providers = ['Claude Code', 'Codex', 'Antigravity', 'ChatGPT', 'Recall Local', 'Other']
function logo(i, s = 18) {
  const shapes = [
    Array.from(
      { length: 12 },
      (_, j) =>
        `<path stroke="#ef946d" stroke-width="2.1" stroke-linecap="round" d="M12 12 L${j % 2 ? 11 : 12} ${j % 3 === 0 ? 1 : 2}" transform="rotate(${j * 30} 12 12)"/>`,
    ).join(''),
    '<path fill="#83b6ff" d="M10 1.5h4C19 1.5 23 5.8 23 11v2c0 5.5-4 9.5-9.5 9.5h-3C5 22.5 1 18.5 1 13v-2c0-5.2 4-9.5 9-9.5Z"/><path d="m6.4 8.1 4.2 4-4.2 3.8m6.6 0h4.6" stroke="#16273e" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    '<path d="M2 19C9.2 17.6 7.4 5 12 5s2.8 12.6 10 14" fill="none" stroke="#7298ff" stroke-width="3.5" stroke-linecap="round"/><path d="M2 19c2.6-.45 4.2-2.9 5.2-5.8" stroke="#60dcb0" stroke-width="3.5" fill="none" stroke-linecap="round"/><path d="M9.2 7.5C10.4 4 13.4 4 15 8" stroke="#fa887d" stroke-width="3.5" stroke-linecap="round" fill="none"/><path d="M17.3 14.5c1 2.7 2.5 4 4.7 4.5" fill="none" stroke-width="3.5" stroke-linecap="round" stroke="#f8c47c"/>',
  ]
  return i === 4
    ? I('Layers', s, 'purple')
    : i === 5
      ? I('FileText', s)
      : i === 3
        ? I('Aperture', s)
        : `<svg width="${s}" height="${s}" viewBox="0 0 24 24">${shapes[i]}</svg>`
}
const provider = (i) =>
  `<span class="provider p-${i}">${logo(i, 22)}</span>`
function stripXml(s) {
  return window.RecallMarkdown ? window.RecallMarkdown.stripXml(s) : String(s || '')
}
function cleanTitle(s) {
  return stripXml(s).replace(/\s+/g, ' ').trim() || s
}
let theme = localStorage.getItem('recall.theme') || 'light'
function termTheme(t = theme) {
  return t === 'dark'
    ? {
      background: '#19191d',
      foreground: '#e8e8f1',
      cursor: '#bcb1ff',
      selectionBackground: '#534d73',
    }
    : {
      background: '#fafafa',
      foreground: '#1e1e26',
      cursor: '#5e4ae3',
      selectionBackground: '#d8d2ff',
    }
}
function applyTheme(next) {
  theme = next === 'dark' ? 'dark' : 'light'
  document.documentElement.dataset.theme = theme
  try {
    localStorage.setItem('recall.theme', theme)
  } catch { }
  if (typeof terms !== 'undefined') {
    for (const t of terms.values()) {
      t.x.options.theme = termTheme(theme)
    }
  }
  if (window.recall?.call) window.recall.call('setTheme', { theme }).catch(() => { })
}

const api = window.recall,
  call = api.call,
  dlg = $('dialog')
const types = ['claude', 'codex', 'antigravity', 'chatgpt', 'recall', 'manual'],
  idx = (x) => types.indexOf(x.source),
  name = (x) => providers[idx(x)]
const base = (p) => p?.split(/[\\/]/).filter(Boolean).pop() || 'Unassigned'
const fmt = (n) => (n == null ? '—' : n.toLocaleString('en-GB'))
const date = (t) =>
  t
    ? new Date(t).toLocaleString('en-GB', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    })
    : 'Undated'
const relSync = (t) => {
  if (!t) return 'Never synced'
  const ms = Date.now() - new Date(t).getTime()
  if (!Number.isFinite(ms) || ms < 0) return 'Synced'
  const mins = Math.floor(ms / 60000)
  if (mins < 1) return 'Synced just now'
  if (mins < 60) return 'Synced ' + mins + 'm ago'
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return 'Synced ' + hrs + 'h ago'
  return 'Synced ' + Math.floor(hrs / 24) + 'd ago'
}
const provenanceLabel = (s, d, rt) => {
  const origin = String(d?.origin || s?.origin || '')
  if (origin === 'manual://chatgpt-saved-memory') return 'Manual saved-memory import'
  if (rt?.active) return rt.mode === 'acp' ? 'Live ACP Chat (in-memory)' : 'Live stream-json (in-memory)'
  if (s?.source === 'recall') return 'Local Recall room'
  if (s?.source === 'chatgpt') return origin ? 'Manual history export' : 'ChatGPT'
  if (origin) return 'Indexed local transcript'
  return 'Local workspace'
}
const list = (body, empty = 'No sessions yet') =>
  '<div class="listbox">' + (body || '<div class="empty">' + esc(empty) + '</div>') + '</div>'
const line = (a, ic, t, d = '') =>
  B(
    a,
    ic +
    '<span class="grow"><b>' +
    esc(t) +
    '</b><small>' +
    esc(d) +
    '</small></span>' +
    I('ChevronRight', 15, 'quiet'),
    'entry',
  )
const item = (a, n, t, d = '') => line(a, I(n, 17, 'sub'), t, d)
const primary = (a, t) => B(a, t, 'ctrl action'),
  cancel = B('close', 'Cancel', 'ctrl bare')
const options = (pairs, val) =>
  pairs
    .map(
      ([k, t]) =>
        '<option value="' +
        esc(k) +
        '" ' +
        (String(k) === String(val) ? 'selected' : '') +
        '>' +
        esc(t) +
        '</option>',
    )
    .join('')
const navs = [
  ['workspace', 'PanelsTopLeft', 'Workspace'],
  ['sessions', 'MessagesSquare', 'Sessions'],
  ['memory', 'Layers', 'Memory'],
  ['skills', 'Sparkles', 'Skills'],
  ['usage', 'ChartNoAxesColumn', 'Usage'],
]
const terms = new Map(),
  providerRuns = new Map(),
  openProviderDetails = new Set(),
  providerStickBottom = new Map(),
  providerFeedRaf = new Map(),
  providerPrevCounts = new Map(),
  drafts = new Map(),
  tabs = new Map(),
  details = new Map(),
  offsets = new Map(),
  reviews = new Map(),
  notes = new Map(),
  queues = new Map(),
  gitCache = new Map()
applyTheme(theme)
let data,
  active = '',
  panes = [],
  size = 1,
  page = 'workspace',
  projects = [],
  scope = '',
  tool = '',
  role = '',
  query = '',
  results = [],
  decisions = [],
  installedSkills = [],
  skillFilter = '',
  skillQuery = '',
  inlineSkill = null,
  skillsPromise = null,
  remoteInfo = { running: false, lan: false, url: '', pairUrl: '', token: '', clients: 0 },
  providerHealth = { antigravity: null, claude: null },
  autoApproveState = false,
  expandedProjects = (() => {
    try { return new Set(JSON.parse(localStorage.getItem('recall.expandedProjects') || '[]')) }
    catch { return new Set() }
  })(),
  period = 14,
  archive = false,
  showSubagents = false,
  sidebar = true,
  limit = 80,
  epoch = 0,
  searchTimer,
  noticeTimer,
  focusId = '',
  navEntered = false
const byId = (id) => data?.sessions.find((s) => s.sid === id)
const live = (id) => terms.has(id) && !terms.get(id).exited
const supportsChatProvider = (s) => Boolean(s && (s.source === 'antigravity' || s.source === 'claude'))
const providerRun = (id) => providerRuns.get(id) || null
const providerActive = (id) => Boolean(providerRuns.get(id)?.active)
const isRunning = (id) => live(id) || providerActive(id)
const canRun = (s) => s.source === 'recall' || Boolean(data.tools[s.source]?.cli)
const group = () => [...new Set(panes.map((id) => byId(id)?.project).filter(Boolean))]
const dot = (s) => {
  const rt = providerRun(s.sid)
  const cls = s.unread || rt?.status === 'waiting_approval' ? 'wait' : rt?.status === 'running' || rt?.status === 'starting' ? 'pulse' : isRunning(s.sid) ? '' : 'off'
  return '<i class="dot ' + cls + '"></i>'
}
const title = (s) =>
  `<div class="flex who grow">${provider(idx(s))}<div class="grow"><h3 class="truncate" title="${esc(cleanTitle(s.title))}">${esc(cleanTitle(s.title))}</h3><small>${name(s)}</small></div></div>`
function toast(msg) {
  clearTimeout(noticeTimer)
  const el = $('notice')
  const wasHidden = el.hidden
  el.hidden = false
  el.textContent = msg
  if (wasHidden) void el.offsetWidth
  el.className = 'on'
  noticeTimer = setTimeout(() => (el.className = ''), 3500)
}
function fail(e) {
  let t = e.message?.split('Error: ').pop() || String(e)
  if (dlg.open && $('error')) $('error').textContent = t
  else toast(t)
}
function modal(heading, body, footer = '', cls = '') {
  dlg.className = cls
  dlg.innerHTML =
    (heading
      ? '<div class="between modalhead"><h2>' +
      esc(heading) +
      '</h2>' +
      icon('close', 'X', 'Close') +
      '</div>'
      : '') +
    '<div class="content">' +
    body +
    '<div id="error" role="alert"></div></div>' +
    (footer ? '<div class="modalfoot">' + footer + '</div>' : '')
  if (!dlg.open) dlg.showModal()
  dlg.scrollTop = 0
}
function sources() {
  return types
    .slice(0, 4)
    .map((source, i) => {
      const x = data.tools[source],
        checked = data.sources?.includes(source) || (data.sources === null && (x.app || x.logs))
      const label = x.logs
        ? fmt(x.logs) + ' transcript files' + (x.cli ? ' · CLI ready' : '')
        : x.app
          ? 'Installed · no logs yet'
          : 'No local logs detected'
      if (i === 3) {
        const cgNote = x.app
          ? 'Desktop app detected · No automatic sync — import history or saved memories'
          : 'No automatic sync · Import history (.zip/.json) or saved memories'
        return (
          '<div class="checkbox">' +
          provider(i) +
          '<span class="grow">ChatGPT<small class="block">' + esc(cgNote) + '</small></span>' +
          B('chatgptImport', 'Import', 'ctrl mini') +
          '</div>'
        )
      }
      return `<label class="checkbox">${provider(i)}<span class="grow">${providers[i]}<small class="block">${esc(label)}</small></span><input name="source" type="checkbox" value="${source}" ${checked ? 'checked' : ''}></label>`
    })
    .join('')
}
function welcome() {
  return `<div class="first"><section class="welcome"><div class="brand flex">${mark}Recall</div><h1>Bring your sessions together</h1><p class="desc">Choose the histories to keep on this computer.</p>${list(sources())}<div class="flex small">${I('LockKeyhole', 15)}Local storage · ${data.extras.length ? data.extras.length + ' additional sources' : 'No account required'}</div><div class="between setup-actions">${B('skip', 'Start empty', 'ctrl bare')}${primary('sources', 'Set up Recall ' + I('ArrowRight', 15))}</div></section></div>`
}
function status(s) {
  const syncing = s.phase === 'reading' || s.phase === 'embedding'
  const text = s.errors?.length
    ? 'Check imports'
    : s.phase === 'embedding'
      ? 'Indexing ' + s.done + ' / ' + s.total
      : s.phase === 'reading'
        ? 'Syncing ' + s.done + ' / ' + s.total
        : relSync(s.lastSync)
  const lead = syncing ? '<span class="t-spinner" aria-hidden="true"></span>' : I('HardDrive', 15)
  const trail = syncing
    ? ''
    : I(s.errors?.length ? 'CircleHelp' : s.lastSync ? 'CircleCheck' : 'Clock', 13, s.errors?.length ? 'warm' : s.lastSync ? 'green' : 'quiet')
  return lead + '<span class="grow truncate">' + esc(text) + '</span>' + trail
}
function side() {
  if (!sidebar) return ''
  const activeProviderIds = [...providerRuns.entries()].filter(([, r]) => r?.active).map(([sid]) => sid)
  const open = [...new Set([...panes, ...terms.keys(), ...activeProviderIds])].map(byId).filter(Boolean)
  const liveCount = new Set([
    ...[...terms.entries()].filter(([, t]) => !t.exited).map(([sid]) => sid),
    ...activeProviderIds,
  ]).size
  const row = (s) =>
    B(
      'open:' + s.sid,
      logo(idx(s), 15) + '<span class="grow truncate">' + esc(cleanTitle(s.title)) + '</span>' + dot(s),
      'nav ' + (panes.includes(s.sid) && page === 'workspace' ? 'visible' : ''),
      name(s) + ' · ' + cleanTitle(s.title),
    )
  const unpinned = open.filter((s) => !data.pins.includes(s.project))
  const pinnedSessions = data.sessions.filter((s) => !s.archived && s.pinned)
  const visibleRecent = data.sessions.filter((s) => !s.archived && !s.pinned && !open.includes(s) && (showSubagents || !s.subagent))
  return `<aside class="sidebar"><div class="between brandbar">${B('nav:workspace', mark + 'Recall', 'brand')}${icon('sidebar', 'PanelLeft', 'Collapse sidebar')}</div>
 ${B('palette', I('Search') + '<span class="grow">Search</span><kbd>Ctrl K</kbd>', 'nav find')}
 <div class="navblock">${navs.map(([a, n, t]) => B('nav:' + a, I(n, 17) + '<span class="grow">' + t + '</span>' + (a === 'workspace' ? '<span class="count">' + (liveCount || '') + '</span>' : a === 'sessions' && data.sessions.some((s) => s.unread) ? I('Mail', 14, 'warm') : ''), 'nav ' + (page === a ? 'on' : ''))).join('')}</div>
 <div class="scroll grow" id="sidescroll">${unpinned.length ? '<div class="between sectiontitle">Open sessions</div>' + unpinned.map(row).join('') : ''}
 ${pinnedSessions.length ? '<div class="between sectiontitle">Pinned</div>' + pinnedSessions.map(row).join('') : ''}
 <div class="between sectiontitle">Pinned projects${icon('projects', 'Ellipsis', 'Manage projects')}</div>
 ${data.pins
      .map((p) => {
        const pi = projects.indexOf(p)
        const groupSessions = data.sessions.filter((s) => !s.archived && s.project === p && (showSubagents || !s.subagent || s.pinned))
        const openInProj = open.filter((s) => s.project === p)
        const isOpen = expandedProjects.has(p) || openInProj.length > 0
        const shown = isOpen ? [...new Set([...openInProj, ...groupSessions.slice(0, 6)])] : []
        return (
          '<div class="proj-group">' +
          '<div class="flex tight proj-head">' +
          B(
            'toggleProject:' + pi,
            I(isOpen ? 'ChevronDown' : 'ChevronRight', 13, 'quiet'),
            'icon proj-chev',
            (isOpen ? 'Collapse ' : 'Expand ') + base(p),
          ) +
          B(
            'project:' + pi,
            I('FolderGit2', 15, 'purple') +
              '<span class="grow truncate">' +
              esc(base(p)) +
              '</span>' +
              '<span class="count">' +
              (groupSessions.length || '') +
              '</span>',
            'nav project grow',
            p,
          ) +
          '</div>' +
          (isOpen && shown.length ? '<div class="tree">' + shown.map(row).join('') + '</div>' : '') +
          '</div>'
        )
      })
      .join('') || B('projects', I('Pin') + 'Pin a project', 'nav')
    }
 <div class="between sectiontitle">Recent</div>${visibleRecent
      .slice(0, 8)
      .map(row)
      .join('')}</div>
 ${B('settings', status(data.status), 'local')}
 <div class="profile flex">${B('settings', '<span class="avatar">' + I('User', 15) + '</span><b class="grow">Settings</b>' + I('Settings2', 17, 'sub'), 'full')}</div></aside>`
}
const projectPicker = () =>
  `<select id="scope" aria-label="Project" class="ctrl t-select">${options([['', 'All projects'], ...projects.map((p) => [p, base(p)])], scope)}</select>`
function header() {
  const work = page === 'workspace',
    g = group(),
    label = g.length === 1 ? base(g[0]) : 'Recall'
  return `<div class="topbar flex">${!sidebar ? icon('sidebar', 'PanelLeft', 'Show sidebar') : ''}<div class="crumb flex grow">${work ? B('projects', I('FolderGit2', 16, 'purple') + '<span class="truncate">' + esc(label) + '</span>') : 'Recall'}<span class="slash">/</span><b>${navs.find((a) => a[0] === page)?.[2] || 'Settings'}</b></div>${remoteInfo?.running ? B('settings', '<i class="dot"></i>Remote', 'ctrl mini', 'Remote Control active') : ''}${icon('theme', theme === 'dark' ? 'Sparkles' : 'Aperture', theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme', 15)}${icon('sync', 'RefreshCw', 'Sync sources', 15)}
 ${work ? '<div class="switch">' + [1, 2, 3].map((n) => B('layout:' + n, I(['', 'Square', 'Columns2', 'Columns3'][n], 15), n === size ? 'selected' : '', n + ' pane layout · Alt+' + n)).join('') + '</div><div class="rule"></div>' : ''}
 ${primary('new', I('Plus', 16) + 'New session')}</div>`
}
function library() {
  const matches = data.sessions.filter(
    (x) =>
      !!x.archived === archive &&
      (showSubagents || !x.subagent || x.pinned) &&
      (!scope || scope === x.project) &&
      (!tool || tool === x.source),
  )
  const row = (s) =>
    B(
      'open:' + s.sid,
      provider(idx(s)) +
      '<span class="grow"><b class="truncate block">' +
      esc(cleanTitle(s.title)) +
      '</b><small>' +
      esc(base(s.project)) +
      ' · ' +
      name(s) +
      '</small></span>' +
      (s.unread ? '<span class="warm flex">' + I('Inbox', 15) + s.unread + '</span>' : '') +
      (isRunning(s.sid)
        ? '<span class="status flex">' + dot(s) + (providerRun(s.sid)?.status === 'waiting_approval' ? 'Needs approval' : 'Running') + '</span>'
        : '<small>' + date(s.at) + '</small>') +
      I('ChevronRight', 14, 'quiet'),
      'entry',
    )
  const running = matches.filter((x) => isRunning(x.sid)),
    rest = matches.filter((x) => !isRunning(x.sid))
  return `<div class="between"><h1>${archive ? 'Archive' : 'Sessions'}</h1><div class="flex">${projectPicker()}${scope ? icon('pin:' + projects.indexOf(scope), data.pins.includes(scope) ? 'PinOff' : 'Pin', 'Toggle pin') : ''}${icon('archiveList', archive ? 'ArrowLeft' : 'Archive', archive ? 'Sessions' : 'Archive')}</div></div>
 <div class="filters" style="margin-top:22px">${['', ...types]
      .filter((t) => !t || data.sessions.some((s) => s.source === t))
      .map((t) =>
        B(
          'filter:' + t,
          t ? logo(types.indexOf(t), 14) + providers[types.indexOf(t)] : 'All',
          tool === t ? 'selected' : '',
        ),
      )
      .join('')}</div>
 ${running.length ? '<div class="sectionbar between"><h3>Running</h3>' + B('together', I('Columns3', 14) + 'Open side by side', 'row-action') + '</div>' + list(running.map(row).join('')) : ''}
 <div class="between sectionbar"><h3>History</h3><small>${fmt(rest.length)} sessions</small></div>${list(rest.slice(0, limit).map(row).join(''), 'No sessions in this view') + (rest.length > limit ? B('more', 'Show more', 'ctrl') : '')}`
}
function memoryView() {
  let filters = `<div class="flex">${projectPicker()}${scope ? icon('wiki:' + projects.indexOf(scope), 'BookOpen', 'Export Obsidian note') : ''}<select id="tool" class="ctrl t-select" aria-label="Tool">${options([['', 'All tools'], ...types.map((t, i) => [t, providers[i]])], tool)}</select><select id="role" class="ctrl t-select" aria-label="Speaker">${options(
    [
      ['', 'Everyone'],
      ['user', 'You'],
      ['assistant', 'Assistants'],
    ],
    role,
  )}</select></div>`
  const rows = results
    .map((h) =>
      B(
        'hit:' + h.id,
        logo(idx(h), 18) +
        `<div class="grow"><small>${h.role === 'user' ? 'You · ' : ''}${name(h)} · ${esc(base(h.project))} · ${date(h.at)}</small><p class="prose">${esc(h.body)}</p></div>${I('ArrowUpRight', 15)}`,
        'entry result',
        h.body.slice(0, 120),
      ),
    )
    .join('')
  const cards = decisions
    .map((g, j) => {
      let now = g.current,
        old = g.previous,
        c = g.confirmed[0]
      return `<div class="listbox decision"><div class="between"><div><small>${esc(base(g.project))}</small><h3>${esc(g.key)}</h3></div>${B('review:' + j, I(c ? 'CircleCheck' : 'CircleDashed', 15, c ? 'green' : 'quiet') + (c ? 'Confirmed · ' + esc(c.value) : 'Review'), 'ctrl confirm')}</div>
 <div class="flex gap16 values">${old && !g.ambiguous ? '<span class="value old">' + esc(old.value) + '</span>' + I('ArrowRight', 19, 'quiet') : ''}<span class="value">${esc(now.value)}</span></div>
 ${g.ambiguous ? '<small class="warm">Check dates before relying on the order.</small>' : c && c.value !== now.value ? '<small class="warm">A later statement differs from your confirmation.</small>' : ''}
 <div class="evidence">${[now, old]
          .filter(Boolean)
          .map((x) =>
            B(
              'evidence:' + x.id,
              logo(idx(x), 18) +
              '<div class="grow"><small>You · ' +
              name(x) +
              ' · ' +
              date(x.at) +
              '</small><p>' +
              esc(x.body) +
              '</p></div>' +
              I('ArrowUpRight', 15, 'quiet'),
              'entry',
            ),
          )
          .join('')}</div></div>`
    })
    .join('')
  return `<div class="between"><h1>Memory</h1>${filters}</div><div class="memory-search field flex t-focus-outer">${I('Search', 17, 'sub')}<input id="query" placeholder="Search sessions and decisions" aria-label="Search memory" value="${esc(query)}">${icon(query ? 'clear' : 'lookup', query ? 'X' : 'ArrowRight', query ? 'Clear search' : 'Search')}</div>
 ${query ? '<div class="sectionbar"><h3>Matching messages</h3></div>' + list(rows, 'No close matches') : ''}<div class="sectionbar"><h3>${query ? 'Related decisions' : 'Project decisions'}</h3></div>${cards || '<div class="empty">No matching decisions</div>'}`
}
function analytics() {
  let days = Array.from({ length: period }, (_, i) => {
    const d = new Date()
    d.setHours(0, 0, 0, 0)
    d.setDate(d.getDate() - period + 1 + i)
    return d
  })
  const rows = data.sessions.filter(
    (s) =>
      s.at && new Date(s.at) >= days[0] && new Date(s.at) <= new Date() && (!scope || scope === s.project),
  )
  const keys = ['sessions', 'prompts', 'tokens_in', 'tokens_out'],
    colors = ['#e99977', '#89aff9', '#a998ed', '#7ac6af', '#dcb674', '#aaaab2']
  const stat = (list, k) =>
    k === 'sessions'
      ? list.length
      : list.some((s) => s[k] != null)
        ? list.reduce((v, s) => v + (s[k] || 0), 0)
        : null
  let vals = days.map((d) => {
    let set = rows.filter((s) => new Date(s.at).toDateString() === d.toDateString())
    return types.map((t) => set.filter((s) => s.source === t).length)
  })
  let totals = vals.map((v) => v.reduce((a, b) => a + b, 0)),
    max = Math.max(1, ...totals)
  const used = types.filter((t) => rows.some((s) => s.source === t))
  return `<div class="between"><h1>Usage</h1><div class="flex">${projectPicker()}<div class="switch">${[7, 14].map((n) => B('period:' + n, n + ' days', period === n ? 'selected' : '')).join('')}</div></div></div>
 <div class="listbox flex gap0">${['Sessions', 'Messages sent', 'Input tokens', 'Output tokens'].map((s, i) => '<div class="stat"><small>' + s + '</small><span class="metric">' + fmt(stat(rows, keys[i])) + '</span></div>').join('')}</div>
 <div class="sectionbar between"><h3>Sessions by day</h3><small>Grouped by last activity</small></div><div class="listbox"><div class="hist">${vals.map((v, i) => `<div class="bar" title="${days[i].toDateString()} · ${totals[i]}"><div class="pile" style="height:${(totals[i] * 80) / max}%">${v.map((n, j) => (n ? '<i style="background:' + colors[j] + ';flex:' + n + '"></i>' : '')).join('')}</div><small>${days[i].getDate()}</small></div>`).join('')}</div>
 <div class="center legend">${used.map((t) => '<span class="flex tight"><i style="background:' + colors[types.indexOf(t)] + '"></i>' + providers[types.indexOf(t)] + '</span>').join('')}</div></div>
 <h3 class="sectionbar">By tool</h3>${list(
    '<div class="data-row small"><span>Tool</span><span>Sessions</span><span>Messages</span><span>Input</span><span>Output</span></div>' +
    used
      .map((t) =>
        B(
          'tool:' + t,
          '<span class="flex">' +
          logo(types.indexOf(t), 18) +
          providers[types.indexOf(t)] +
          '</span>' +
          keys
            .map(
              (k) =>
                '<span>' +
                fmt(
                  stat(
                    rows.filter((s) => s.source === t),
                    k,
                  ),
                ) +
                '</span>',
            )
            .join(''),
          'data-row',
        ),
      )
      .join(''),
  )}
 <p class="small sectionbar">Token counts reported for ${rows.filter((x) => x.tokens_in != null).length} of ${rows.length} sessions. Missing counts are excluded.</p>`
}
function skillsView() {
  const q = skillQuery.trim().toLowerCase()
  const filtered = installedSkills.filter(
    (sk) =>
      (!skillFilter || sk.sources.includes(skillFilter)) &&
      (!q ||
        sk.name.toLowerCase().includes(q) ||
        (sk.description || '').toLowerCase().includes(q)),
  )
  const counts = {
    '': installedSkills.length,
    claude: installedSkills.filter((s) => s.sources.includes('claude')).length,
    antigravity: installedSkills.filter((s) => s.sources.includes('antigravity')).length,
    shared: installedSkills.filter((s) => s.sources.includes('shared')).length,
  }
  const badge = (src) => {
    const label = src === 'claude' ? 'Claude' : src === 'antigravity' ? 'Antigravity' : 'Shared'
    return `<span class="pill">${label}</span>`
  }
  const rows = filtered
    .slice(0, 120)
    .map((sk) => {
      const idxAll = installedSkills.indexOf(sk)
      const shareBtns = ['claude', 'antigravity', 'shared']
        .filter((t) => !sk.sources.includes(t))
        .map((t) =>
          B(
            'copySkill:' + idxAll + ':' + t,
            I('Plus', 12) + (t === 'claude' ? 'Claude' : t === 'antigravity' ? 'Antigravity' : 'Shared'),
            'ctrl mini',
            'Copy skill to ' + t,
          ),
        )
        .join('')
      return `<div class="entry skill-entry"><div class="grow"><div class="flex tight"><b>${esc(sk.name)}</b>${sk.sources.map(badge).join('')}</div><small class="wrap">${esc(sk.description || sk.path)}</small></div><div class="flex tight skill-actions">${B('previewSkill:' + idxAll, I('Eye', 13) + 'View', 'ctrl mini bare')}${shareBtns}</div></div>`
    })
    .join('')
  return `<div class="between"><h1>Skills</h1><small>${fmt(filtered.length)} of ${fmt(installedSkills.length)}</small></div>
 <div class="filters" style="margin-top:16px">${[
      ['', 'All'],
      ['claude', 'Claude Code'],
      ['antigravity', 'Antigravity'],
      ['shared', 'Shared'],
    ]
      .map(([k, t]) => B('skillFilter:' + k, `${t} <span class="count">${counts[k]}</span>`, skillFilter === k ? 'selected' : ''))
      .join('')}</div>
 <div class="memory-search field flex t-focus-outer">${I('Search', 17, 'sub')}<input id="skillQuery" placeholder="Filter skills by name or description" aria-label="Filter skills" value="${esc(skillQuery)}">${skillQuery ? icon('clearSkillQuery', 'X', 'Clear') : ''}</div>
 ${list(rows, 'No matching skills')}${filtered.length > 120 ? `<p class="small block">Showing first 120 of ${fmt(filtered.length)}. Refine your search to narrow down.</p>` : ''}`
}
function settings() {
  const rc = remoteInfo || {}
  const ph = providerHealth || {}
  const agOk = ph.antigravity?.installed
  const clOk = ph.claude?.loggedIn
  const provBlock = `<div class="between sectionbar"><h3>Providers</h3>${B('refreshHealth', I('RefreshCw', 13) + 'Check', 'ctrl mini')}</div>
 <div class="listbox">
  <div class="entry"><span class="grow"><b>Antigravity (ACP Live)</b><small>${esc(ph.antigravity?.message || 'Press Check to inspect status.')}</small></span><span class="pill">${agOk ? 'Ready' : 'Check'}</span></div>
  <div class="entry"><span class="grow"><b>Claude Code (stream-json)</b><small>${esc(ph.claude?.message || 'Press Check to inspect auth status.')}</small></span>${clOk ? '<span class="pill">Signed in</span>' : ph.claude?.installed ? primary('claudeLogin', 'Sign in (/login)') : '<span class="pill">Missing CLI</span>'}</div>
  <div class="entry"><span class="grow"><b>Auto-approve tools</b><small>Skip per-tool confirmation prompts in Remote Control and live sessions.</small></span>${B('toggleAutoApprove', autoApproveState ? 'On · Click to disable' : 'Off · Click to enable', 'ctrl mini')}</div>
 </div>`
  const rcCfg = rc.config || {}
  const tunnelBadge = rc.mode === 'tunnel' ? ` · Tunnel: ${esc(rc.tunnelState || 'starting')}${rc.tunnelReconnects ? ` (${rc.tunnelReconnects} reconnects)` : ''}` : ''
  const rcBlock = `<div class="between sectionbar"><h3>Remote Control</h3><span class="flex tight">${rc.running ? '<i class="dot"></i><small>Live · ' + fmt(rc.clients || 0) + ' connected' + tunnelBadge + '</small>' : '<small>Off</small>'}</span></div>
 <div class="listbox decision">
  <p class="desc">Control Claude Code, Antigravity, and Recall sessions from the new Next.js mobile app over LAN or Cloudflare HTTPS. Pairing stays saved across restarts; rotate token anytime to revoke.</p>
  <div class="flex sectionbar" style="flex-wrap:wrap">
   <select id="rcMode" class="ctrl t-select" aria-label="Remote bind mode"><option value="local" ${(rc.mode || 'local') === 'local' ? 'selected' : ''}>Localhost only (127.0.0.1)</option><option value="lan" ${rc.mode === 'lan' ? 'selected' : ''}>LAN (same Wi-Fi)</option><option value="tunnel" ${rc.mode === 'tunnel' ? 'selected' : ''}>Outside LAN (Cloudflare HTTPS)</option></select>
   ${rc.running ? (rc.mode === 'tunnel' ? B('rcReconnect', I('RefreshCw', 13) + 'Reconnect', 'ctrl') : '') + B('rcStop', I('CircleStop', 14) + 'Stop server', 'ctrl') + B('rcRotate', I('RefreshCw', 13) + 'Rotate token', 'ctrl') : primary('rcStart', I('Play', 14) + 'Start Remote Control')}
  </div>
  <details class="sectionbar" style="margin-top:10px">
   <summary class="small" style="cursor:pointer;font-weight:600">Persistent Cloudflare &amp; keep-awake settings</summary>
   <div style="margin-top:10px;display:flex;flex-direction:column;gap:8px">
    <div class="flex" style="flex-wrap:wrap;gap:8px">
     <select id="rcTunnelMode" class="ctrl t-select" aria-label="Cloudflare tunnel type"><option value="quick" ${(rcCfg.tunnelMode || 'quick') === 'quick' ? 'selected' : ''}>Quick Tunnel (zero setup, URL changes on restart)</option><option value="named" ${rcCfg.tunnelMode === 'named' ? 'selected' : ''}>Named Tunnel (permanent HTTPS URL)</option></select>
     <select id="rcProto" class="ctrl t-select" aria-label="Cloudflare protocol"><option value="http2" ${(rcCfg.protocol || 'http2') === 'http2' ? 'selected' : ''}>HTTP/2 (firewall-friendly)</option><option value="auto" ${rcCfg.protocol === 'auto' ? 'selected' : ''}>Auto (QUIC → HTTP/2)</option><option value="quic" ${rcCfg.protocol === 'quic' ? 'selected' : ''}>QUIC</option></select>
    </div>
    <input id="rcNamedHost" class="ctrl" type="text" placeholder="Permanent HTTPS URL (e.g. https://recall.yourdomain.com)" value="${esc(rcCfg.namedHostname || '')}" aria-label="Named tunnel hostname" />
    <div class="flex" style="gap:8px">
     <input id="rcNamedTok" class="ctrl grow" type="password" placeholder="${rcCfg.hasNamedToken ? 'Token saved (hidden) — paste to replace' : 'Cloudflare Zero Trust tunnel token (optional)'}" autocomplete="off" aria-label="Cloudflare tunnel token" />
     ${rcCfg.hasNamedToken ? B('rcClearNamedTok', 'Clear', 'ctrl mini') : ''}
    </div>
    <label class="checkbox" style="padding:2px 0"><input id="rcStayAwake" type="checkbox" ${rcCfg.stayAwake ? 'checked' : ''} /><span class="grow">Keep PC awake while Remote Control is live (app suspension blocker only)</span></label>
    <label class="checkbox" style="padding:2px 0"><input id="rcAutoStart" type="checkbox" ${rcCfg.autoStart ? 'checked' : ''} /><span class="grow">Auto-start Cloudflare Remote Control when Recall launches</span></label>
    <div class="flex" style="gap:8px">${B('rcSaveCfg', 'Save tunnel settings', 'ctrl mini')}<small class="muted">Stored locally in ~/.recall/remote-config.json (0600). Named tunnel token is passed via env var, never CLI args.</small></div>
   </div>
  </details>
  ${rc.lastTunnelError ? `<small class="warm block" style="margin-top:6px">Tunnel status: ${esc(rc.lastTunnelError)}</small>` : ''}
  ${
    rc.running && rc.previews?.length
      ? `<div class="sectionbar"><small class="block"><b>Active session previews</b> (loopback-only, sandboxed)</small>${rc.previews
          .map(
            (pv) =>
              `<div class="info"><small>127.0.0.1:${esc(pv.port)}</small><span class="grow truncate">${esc(pv.label || pv.sid)}</span>${B('stopPreview:' + pv.sid, 'Stop', 'ctrl mini')}</div>`,
          )
          .join('')}</div>`
      : ''
  }
  ${
    rc.running
      ? `<div class="rc-pair flex" style="margin-top:14px;align-items:flex-start;gap:18px;flex-wrap:wrap">
  ${rc.qrSvg ? `<div class="rc-qr" role="img" aria-label="Remote Control pairing QR code">${rc.qrSvg}</div>` : ''}
  <div class="grow" style="min-width:220px">
    <div class="info"><small>URL</small><span class="grow wrap">${esc(rc.url)}</span>${B('copyRcUrl', I('Copy', 13) + 'Copy link', 'ctrl mini')}</div>
    <div class="info"><small>Token</small><span class="grow wrap" style="font-family:var(--mono)">${esc(rc.token.slice(0, 8))}••••••••••••</span>${B('copyRcToken', I('Copy', 13) + 'Copy token', 'ctrl mini')}</div>
    <small class="block" style="margin-top:8px">${rc.mode === 'tunnel' ? (rcCfg.tunnelMode === 'named' ? 'Permanent Cloudflare HTTPS URL. Scan once with your phone and Add to Home Screen.' : 'Quick Tunnel HTTPS URL with auto-reconnect. For a permanent URL that never changes, enable Named Tunnel above.') : rc.mode === 'lan' ? 'Scan with your phone camera on the same Wi-Fi to pair immediately.' : 'Currently bound to localhost only. Switch to LAN or Outside LAN (Cloudflare HTTPS) to pair your phone.'}</small>
    <small class="block">Anyone with this QR code or token can steer active sessions. Rotate anytime to revoke.</small>
  </div>
</div>`
      : ''
  }
 </div>`
  const syncSt = data.status || {}
  const syncBlock = `<div class="between sectionbar"><h3>Sync &amp; Provenance</h3><span class="pill ${syncSt.errors?.length ? 'warn' : syncSt.lastSync ? 'ok' : ''}">${esc(relSync(syncSt.lastSync))}</span></div>
 <div class="listbox">
  <div class="entry"><span class="grow"><b>Last completed sync</b><small>${esc(syncSt.lastSync ? date(syncSt.lastSync) : 'Not synced yet — press Sync now below.')}</small></span><small class="num">${syncSt.files != null ? fmt(syncSt.files) + ' files' : '—'}</small></div>
  <div class="entry"><span class="grow"><b>Sources &amp; guarantees</b><small>Claude Code, Antigravity &amp; Codex read local transcripts only. ChatGPT history and saved memory are manual imports only — zero browser cookies or credentials read.</small></span><span class="pill">${syncSt.failed ? fmt(syncSt.failed) + ' failed' : 'Local-only'}</span></div>
 </div>`
  return `<h1>Settings</h1><div class="between sectionbar"><h3>Appearance</h3><div class="switch">${B('setTheme:light', 'Light', theme === 'light' ? 'selected' : '')}${B('setTheme:dark', 'Dark', theme === 'dark' ? 'selected' : '')}</div></div>
 ${rcBlock}
 ${provBlock}
 ${syncBlock}
 <div class="between sectionbar"><h3>Local histories</h3>${B('sources', 'Save sources', 'ctrl')}</div>${list(sources())}
 <p class="small block">Turning off a source keeps previous imports. ChatGPT history and saved memory require manual import (self-service history export is unavailable on Business/Enterprise/Healthcare workspaces; Recall never reads browser cookies or credentials).</p>
 <div class="between sectionbar"><h3>Additional sources</h3><div class="flex"><select class="ctrl t-select" id="kind" aria-label="Format">${options(
    types.filter((t) => t !== 'recall').map((t) => [t, providers[types.indexOf(t)]]),
    'manual',
  )}</select>${B('import', 'Add file', 'ctrl') + B('folder', 'Add folder', 'ctrl')}</div></div>
 ${data.extras.length ? list(data.extras.map(([s, p], i) => '<div class="entry">' + logo(types.indexOf(s)) + '<span class="grow wrap">' + esc(p) + '</span>' + icon('remove:' + i, 'X', 'Stop syncing') + '</div>').join('')) : ''}
 <div class="sectionbar"><h3>Local memory</h3></div><div class="listbox decision"><p class="desc wrap">${esc(data.vault)} · Plaintext</p><p class="desc" id="counts">${fmt(data.sessions.length)} sessions · ${fmt(data.vectors)} indexed passages</p><div class="flex sectionbar">${B('backup', 'Back up', 'ctrl') + B('mcp', 'Connect an agent', 'ctrl') + B('sync', 'Sync now', 'ctrl')}</div></div>
 <p class="warm block" id="errors">${data.status.errors.map(esc).join(' · ')}</p>`
}
