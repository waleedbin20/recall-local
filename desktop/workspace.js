'use strict'
// A PTY and its xterm instance belong to a session, independent of pane visibility.
const workers = new Map(),
  early = new Map(),
  earlyExit = new Map(),
  closed = new Set(),
  sending = new Set()
let launching = false
function fit() {
  for (const [sid, t] of terms) {
    const slot = $('slot-' + sid)
    if (!slot) {
      t.host.hidden = true
      continue
    }
    const box = slot.getBoundingClientRect()
    Object.assign(t.host.style, {
      left: box.x + 'px',
      top: box.y + 'px',
      width: box.width + 'px',
      height: box.height + 'px',
    })
    t.host.hidden = false
    if (box.width > 40 && box.height > 40) t.fit.fit()
  }
}
window.addEventListener('resize', fit)
api.onOutput((key, text) => {
  if (closed.has(key)) return
  const t = workers.get(key)
  if (t) t.x.write(text)
  else early.set(key, ((early.get(key) || '') + text).slice(-200000))
})
function exited(key, code) {
  if (closed.has(key)) return
  const t = workers.get(key)
  if (!t) {
    earlyExit.set(key, code)
    return
  }
  t.exited = true
  t.x.writeln('\r\n[Process exited · ' + code + ']')
  refresh().catch(fail)
}
api.onExit(exited)
function dispose(sid) {
  const t = terms.get(sid)
  if (!t) return
  closed.add(t.key)
  workers.delete(t.key)
  terms.delete(sid)
  if (!t.exited) api.term('close', t.key)
  t.x.dispose()
  t.host.remove()
}
function attachTerm(r) {
  const { sid, key } = r
  if (terms.has(sid) && terms.get(sid).key === key) return
  dispose(sid)
  const host = document.createElement('div')
  host.className = 'term-host'
  host.hidden = true
  document.body.append(host)
  const x = new Terminal({
    cursorBlink: true,
    fontFamily: 'Consolas, "Liberation Mono", monospace',
    fontSize: 13,
    lineHeight: 1.15,
    scrollback: 5000,
    theme: termTheme(theme),
  })
  const fitter = new FitAddon.FitAddon()
  x.loadAddon(fitter)
  const t = { ...r, x, fit: fitter, host, exited: false }
  terms.set(sid, t)
  workers.set(key, t)
  x.open(host)
  x.onData((text) => api.term('write', key, text))
  x.onResize((dim) => api.term('resize', key, dim))
  host.addEventListener('mousedown', () => selectPane(sid))
  if (early.has(key)) {
    x.write(early.get(key))
    early.delete(key)
  }
  if (earlyExit.has(key)) {
    const code = earlyExit.get(key)
    earlyExit.delete(key)
    exited(key, code)
  }
  return { t, host, x }
}
api.onStarted?.((r) => {
  if (!r?.sid || !r?.key) return
  attachTerm(r)
  refresh().catch(fail)
})
async function launch(args) {
  if (launching) return
  if (args.sid && live(args.sid)) {
    tabs.set(args.sid, 'Terminal')
    return openSession(args.sid)
  }
  launching = true
  try {
    const r = await call('launch', args)
    if (!r) return
    const attached = attachTerm(r)
    const { sid } = r
    tabs.set(sid, 'Terminal')
    if (!panes.includes(sid) && panes.length === size && size < 3) size++
    await openSession(sid)
    if (attached && !attached.host.hidden) attached.x.focus()
  } finally {
    launching = false
  }
}
function selectPane(id) {
  active = id
  document
    .querySelectorAll('[data-pane]')
    .forEach((p) => p.classList.toggle('current', p.dataset.pane === id))
}
function inlineMd(escaped) {
  return escaped
    .replace(/`([^`\n]+)`/g, '<code class="inline-code">$1</code>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*\n]+)\*/g, '<em>$1</em>')
}
function formatMessage(raw) {
  const text = stripXml(raw)
  const parts = text.split(/(```[\w-]*\n[\s\S]*?```)/g)
  return parts
    .map((part) => {
      if (part.startsWith('```') && part.endsWith('```')) {
        const inner = part.slice(3, -3)
        const nl = inner.indexOf('\n')
        const lang = (nl > -1 ? inner.slice(0, nl) : '').trim()
        const code = nl > -1 ? inner.slice(nl + 1) : inner
        return `<div class="code"><div class="code-head between"><span>${esc(lang || 'code')}</span></div><pre>${esc(code.replace(/\n$/, ''))}</pre></div>`
      }
      const lines = part.split('\n')
      let out = '',
        inList = false
      const closeList = () => {
        if (inList) {
          out += '</ul>'
          inList = false
        }
      }
      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed) {
          closeList()
          out += '<div class="md-gap"></div>'
        } else if (/^#{1,4}\s+/.test(trimmed)) {
          closeList()
          const level = trimmed.match(/^#+/)[0].length
          out += `<div class="md-h md-h${level}">${inlineMd(esc(trimmed.replace(/^#{1,4}\s+/, '')))}</div>`
        } else if (/^[-*•]\s+/.test(trimmed)) {
          if (!inList) {
            out += '<ul class="md-ul">'
            inList = true
          }
          out += `<li>${inlineMd(esc(trimmed.replace(/^[-*•]\s+/, '')))}</li>`
        } else if (/^>\s?/.test(trimmed)) {
          closeList()
          out += `<blockquote class="md-quote">${inlineMd(esc(trimmed.replace(/^>\s?/, '')))}</blockquote>`
        } else if (/^---+$/.test(trimmed)) {
          closeList()
          out += '<hr class="md-hr">'
        } else {
          closeList()
          out += `<p>${inlineMd(esc(line))}</p>`
        }
      }
      closeList()
      return out
    })
    .join('')
}
function transcript(s, d) {
  const id = s.sid,
    off = offsets.get(id) || 0
  const body = d.messages
    .map((m) => {
      const user = m.role === 'user',
        copy = icon('copyMsg:' + id + ':' + m.id, 'Copy', 'Copy message', 14)
      const rendered = user ? esc(stripXml(m.body)) : formatMessage(m.body)
      return `<article id="msg-${m.id}" class="${user ? 'prompt' : 'agent'} ${focusId === m.id ? 'highlight' : ''}">
 <div class="author flex">${user ? I('User', 15) : logo(idx(s))} ${user ? 'You' : name(s)}<time>${date(m.at)}</time><span class="grow"></span>${copy}</div>
 <div class="prose">${rendered}</div>${m.size > m.body.length ? B('full:' + id + ':' + m.id, 'Show full message', 'ctrl mini') : ''}</article>`
    })
    .join('')
  return (
    (s.messages > off + 80 ? B('older:' + id, 'Earlier messages', 'ctrl') : '') +
    (body ||
      '<div class="empty">Open the terminal for live output. Supported provider logs appear as separate histories after sync.</div>') +
    (off ? B('newer:' + id, 'Later messages', 'ctrl') : '')
  )
}
function route(m, id) {
  const sender = byId(m.sender)
  return B(
    'mail:' + id + ':' + m.id,
    (sender ? logo(idx(sender), 16) : I('Mail')) +
      '<span class="grow truncate">From ' +
      esc(m.sender_name || 'Session') +
      '</span>' +
      (m.seen ? 'View' : 'Review') +
      I('ChevronRight', 13),
    'route',
  )
}
function inboxView(id, d) {
  const sent = d.sent
    .map((m) => {
      const t = byId(m.target)
      return t
        ? B(
            'mail:' + t.sid + ':' + m.id,
            I('CornerDownRight', 16, 'purple') +
              '<span class="grow truncate">Sent to ' +
              esc(t.title) +
              '</span>' +
              I(m.seen ? 'CheckCheck' : 'Check', 15),
            'route',
          )
        : ''
    })
    .join('')
  return (
    d.mail.map((m) => route(m, id)).join('') + (sent ? '<small>Recently sent</small>' + sent : '') ||
    '<p class="empty">No handoffs yet</p>'
  )
}
function detailView(s, d) {
  return (
    '<div>' +
    [
      ['Project', s.project || 'Unassigned'],
      ['Folder', d.folder || '—'],
      ['Model', s.model || 'Not recorded'],
      ['Skills', s.skills.join(', ') || 'Not recorded'],
      ['Input', fmt(s.tokens_in)],
      ['Output', fmt(s.tokens_out)],
      ['Session ID', s.sid],
      ['Source', d.origin || 'Recall workspace'],
    ]
      .map(([k, v]) => '<div class="info"><small>' + k + '</small><span>' + esc(v) + '</span></div>')
      .join('') +
    '</div>' +
    B('assign:' + s.sid, I('Folder', 14) + 'Assign project', 'ctrl') +
    `<div><label for="notes-${s.sid}">Session instructions</label><textarea class="field" rows="4" id="notes-${s.sid}">${esc(notes.get(s.sid) ?? d.instructions)}</textarea></div>${B('saveNotes:' + s.sid, 'Save instructions', 'ctrl')}`
  )
}
function readPane(s, m) {
  const from = byId(m.sender)
  return `<section class="pane current" data-pane="${s.sid}"><div class="between panehead">${title(s)}${icon('back:' + s.sid, 'X', 'Back to session')}</div>
 <div class="thread scroll reviewpane"><div class="between"><h3>Incoming handoff</h3><small>${date(m.at)}</small></div>
 ${from ? title(from) : ''}<div class="inbody">${formatMessage(m.body)}</div></div>
 <div class="reviewfooter between"><div class="flex tight">${B('reply:' + s.sid + ':' + m.sender, I('Reply', 15) + 'Reply', 'ctrl bare')}${B('copyMail:' + s.sid + ':' + m.id, I('Copy', 14) + 'Copy', 'ctrl bare')}</div><div class="flex tight">${live(s.sid) ? B('sendMail:' + s.sid + ':' + m.id, I('Send', 14) + 'Send now', 'ctrl') : ''}${primary('insert:' + s.sid + ':' + m.id, 'Insert in draft ' + I('ArrowDownToLine', 14))}</div></div></section>`
}
function diffView(id, d) {
  const g = gitCache.get(id)
  if (!d.folder) return '<div class="empty">No working folder recorded for this session.</div>'
  if (!g) return '<div class="empty">Loading Git status and diff…</div>'
  if (!g.isRepo) return '<div class="empty">This folder is not a Git repository.</div>'
  const fileRows = g.files.length
    ? g.files
        .map(
          (f) =>
            `<div class="diff-file"><span class="diff-status diff-${esc(f.status[0] || 'M')}">${esc(f.status)}</span><span class="truncate">${esc(f.path)}</span></div>`,
        )
        .join('')
    : '<small class="block">Working tree clean.</small>'
  const diffLines = g.diff
    ? '<pre class="diff-pre">' +
      g.diff
        .split('\n')
        .map((ln) => {
          const cls = ln.startsWith('+++') || ln.startsWith('---')
            ? 'd-meta'
            : ln.startsWith('@@')
              ? 'd-hunk'
              : ln.startsWith('+')
                ? 'd-add'
                : ln.startsWith('-')
                  ? 'd-del'
                  : ''
          return cls ? `<span class="${cls}">${esc(ln)}</span>` : esc(ln)
        })
        .join('\n') +
      '</pre>'
    : ''
  return `<div class="between"><span class="pill flex tight">${I('GitBranch', 12)}${esc(g.branch || 'HEAD')} · ${g.files.length} changed</span>${B('refreshDiff:' + id, I('RefreshCw', 12) + 'Refresh', 'ctrl mini')}</div><div class="listbox diff-files">${fileRows}</div>${diffLines}`
}
function pane(id) {
  const s = byId(id),
    d = details.get(id),
    t = terms.get(id)
  const m = d.mail.find((m) => m.id === reviews.get(id))
  if (m) return readPane(s, m)
  const selected = tabs.get(id) || 'Chat',
    isTerm = selected === 'Terminal' && t
  const running = live(id)
  const g = gitCache.get(id)
  const q = queues.get(id) || []
  const tabsHTML = ['Chat', ...(t ? ['Terminal'] : []), ...(d.folder ? ['Diff'] : []), 'Details', 'Inbox']
    .map((v) =>
      B(
        'tab:' + id + ':' + v,
        v +
          (v === 'Inbox' && s.unread ? ' <span class="warm">' + s.unread + '</span>' : '') +
          (v === 'Diff' && g?.files?.length ? ' <span class="count">' + g.files.length + '</span>' : ''),
        selected === v ? 'selected' : '',
      ),
    )
    .join('')
  let body =
    selected === 'Inbox'
      ? inboxView(id, d)
      : selected === 'Diff'
        ? diffView(id, d)
        : selected === 'Details'
          ? detailView(s, d)
          : transcript(s, d)
  const skill = d.chosen || d.skills[0] || 'Skills'
  const recipient = d.mail.find((m) => !m.seen)
  const lastSent = d.sent[0],
    target = lastSent && byId(lastSent.target)
  const link = recipient
    ? route(recipient, id)
    : target
      ? B(
          'mail:' + target.sid + ':' + lastSent.id,
          I('CornerDownRight', 15) +
            '<span class="grow truncate">Sent to ' +
            esc(target.title) +
            '</span>' +
            I(lastSent.seen ? 'CheckCheck' : 'Check', 15),
          'route',
        )
      : ''
  const queueHTML = q.length
    ? '<div class="queue-strip">' +
      q
        .map(
          (text, i) =>
            `<div class="queue-item flex tight"><span class="count">#${i + 1}</span><span class="grow truncate" title="${esc(text)}">${esc(text)}</span>${running ? icon('runQueued:' + id + ':' + i, 'Play', 'Send queued prompt now', 13) : ''}${icon('dropQueued:' + id + ':' + i, 'X', 'Remove queued prompt', 13)}</div>`,
        )
        .join('') +
      '</div>'
    : ''
  return `<section class="pane ${active === id ? 'current' : ''}" data-pane="${id}"><div class="between panehead">${title(s)}
 <div class="flex tight">${running ? B('menu:' + id, dot(s) + '<span class="label">Running</span>' + I('ChevronDown', 12), 'status') : canRun(s) ? B('resume:' + id, I('Play', 13) + (s.native ? 'Resume' : 'Start'), 'ctrl mini') : ''}${icon('menu:' + id, 'Ellipsis', 'Session options', 17)}</div></div>
 <div class="between tabbar"><div class="tabs flex">${tabsHTML}</div>${icon('removePane:' + id, 'X', 'Hide pane')}</div>
 ${isTerm ? '<div class="slot" id="slot-' + id + '"></div>' : '<div class="thread scroll" id="thread-' + id + '">' + body + '</div>'}
 <div class="composezone">${selected !== 'Inbox' ? link : ''}${queueHTML}
 <div class="between footstatus"><span class="activity flex truncate">${I(running ? 'SquareTerminal' : 'MessagesSquare', 14)}<span class="truncate">${running ? (s.source === 'recall' ? 'Local search' : esc(base(t.cwd))) : t ? 'Process stopped' : fmt(s.messages) + ' messages'}</span>${g?.isRepo && g.branch ? `<span class="pill branch-pill">${I('GitBranch', 11)}${esc(g.branch)}</span>` : ''}</span>${running ? B('interrupt:' + id, I('OctagonPause', 13) + 'Interrupt', '', 'Send Ctrl+C to this session') : B('context:' + id, 'Context', '')}</div>
 <div class="compose"><textarea id="draft-${id}" rows="1" maxlength="16000" aria-label="Draft for ${esc(s.title)}" placeholder="${running ? 'Message ' + name(s) + '…' : 'Draft a message or handoff…'}">${esc(drafts.get(id) || '')}</textarea>
 <div class="flex tight">${B('skill:' + id, I('Zap', 14) + '<span class="truncate skill-name">' + esc(skill) + '</span>' + I('ChevronDown', 12), 'row-action', 'Session skills')}<div class="grow"></div>${running ? B('queue:' + id, I('ListTodo', 14) + 'Queue', 'row-action', 'Queue follow-up prompt (Ctrl+Shift+Enter)') : ''}${B('share:' + id, I('Forward', 15) + 'Hand off', 'transfer')}
 ${B('send:' + id, I(running ? 'ArrowUp' : canRun(s) ? 'Play' : 'Copy', 16), 'send action ' + (active === id ? '' : 'inactive'), running ? 'Send to this process' : canRun(s) ? 'Open terminal with draft' : 'Copy draft')}</div></div></div></section>`
}
function board() {
  let empty = `<section class="pane center"><div class="stack center gap16 emptybox">${I('PanelsTopLeft', 29, 'purple')}<h3>${panes.length ? 'Add a session' : 'Your workspace'}</h3>${primary('new', I('Plus', 15) + 'New session')}${B('pickPane', 'Open existing session', 'ctrl bare')}</div></section>`
  return `<div class="board ${size === 1 ? 'one' : ''}" style="--n:${size}">${panes.map(pane).join('') + empty.repeat(Math.max(0, size - panes.length))}</div>`
}
function render() {
  const old = document.activeElement,
    field = old?.id,
    selection = old?.selectionStart,
    end = old?.selectionEnd
  const scrolls = new Map(
    [...document.querySelectorAll('.scroll[id]')].map((n) => [
      n.id,
      [n.scrollTop, n.scrollHeight - n.scrollTop - n.clientHeight < 8],
    ]),
  )
  if (data.sources === null) {
    $('app').innerHTML = welcome()
    fit()
    return
  }
  const body =
    page === 'workspace'
      ? board()
      : '<div class="grow scroll" id="page-' +
        page +
        '"><div class="paper' + (navEntered ? ' t-panel-enter' : '') + '">' +
        { sessions: library, memory: memoryView, skills: skillsView, usage: analytics, settings }[page]() +
        '</div></div>'
  navEntered = false
  $('app').innerHTML = side() + '<main>' + header() + body + '</main>'
  for (const n of document.querySelectorAll('.scroll[id]')) {
    const saved = scrolls.get(n.id)
    if (n.id.startsWith('thread-') && (!saved || saved[1])) n.scrollTop = n.scrollHeight
    else if (saved) n.scrollTop = saved[0]
  }
  if (focusId) $('msg-' + focusId)?.scrollIntoView({ block: 'center' })
  for (const el of document.querySelectorAll('.compose textarea')) grow(el)
  if (field && $(field) && !dlg.open && selection != null) {
    $(field).focus({ preventScroll: true })
    $(field).setSelectionRange(selection, end)
  }
  fit()
}
function grow(el) {
  el.style.height = '35px'
  el.style.height = Math.min(110, Math.max(35, el.scrollHeight)) + 'px'
  el.style.overflowY = el.scrollHeight > 110 ? 'auto' : 'hidden'
}
async function refresh() {
  const version = ++epoch
  const state = await call('home')
  if (version !== epoch) return
  const valid = panes.filter((id) => state.sessions.some((s) => s.sid === id)).slice(0, size)
  const info = new Map()
  let hits = [],
    choices = []
  await Promise.all(
    valid.map(async (sid) => {
      const d = await call('session', { sid, offset: offsets.get(sid) || 0 })
      info.set(sid, d)
      if (d.folder && tabs.get(sid) === 'Diff') {
        try {
          gitCache.set(sid, await call('gitInfo', { folder: d.folder }))
        } catch {}
      }
    }),
  )
  if (page === 'memory') {
    if (query.trim()) hits = await call('search', { query, project: scope, source: tool, role, limit: 30 })
    const all = await call('decisions', { project: scope })
    choices = all.filter((g) =>
      g.items.some((x) => (!tool || x.source === tool) && (!query.trim() || hits.some((h) => h.id === x.id))),
    )
  }
  if (page === 'settings') {
    try {
      remoteInfo = await call('remoteStatus')
    } catch {}
    try {
      providerHealth = await call('providerHealth', { force: false })
    } catch {}
    try {
      autoApproveState = Boolean((await call('providerGetAutoApprove')).autoApprove)
    } catch {}
  }
  if (page === 'skills' && !installedSkills.length) {
    try {
      installedSkills = await call('skills')
    } catch {}
  }
  if (version !== epoch) return
  if (!valid.includes(active)) active = valid[0] || ''
  data = state
  panes = valid
  projects = [...new Set([...data.pins, ...data.sessions.map((s) => s.project).filter(Boolean)])]
  for (const [sid, d] of info) details.set(sid, d)
  results = hits
  decisions = choices
  render()
}
function navigate(view) {
  focusId = ''
  query = ''
  clearTimeout(searchTimer)
  role = ''
  archive = false
  scope = ''
  tool = ''
  page = view
  navEntered = true
  limit = 80
  return refresh()
}
async function openSession(sid, tab, add = false) {
  clearTimeout(searchTimer)
  page = 'workspace'
  active = sid
  focusId = ''
  if (!panes.includes(sid)) {
    if (add && size === panes.length && size < 3) size++
    if (panes.length >= size) {
      const replace = panes.findLastIndex((key) => !live(key))
      panes.splice(replace < 0 ? panes.length - 1 : replace, 1)
    }
    panes.push(sid)
  }
  if (tab) tabs.set(sid, tab)
  reviews.delete(sid)
  return refresh()
}
async function resize(n) {
  size = n
  const all = [
    ...new Set([
      ...panes,
      ...terms.keys(),
      ...data.sessions
        .filter((s) => !s.archived && (!scope || s.project === scope) && (!tool || s.source === tool))
        .map((s) => s.sid),
    ]),
  ]
  panes = all.slice(0, n)
  if (active && !panes.includes(active) && all.includes(active)) panes[n - 1] = active
  active = panes.includes(active) ? active : panes[0] || ''
  page = 'workspace'
  focusId = ''
  return refresh()
}
