'use strict'

const label = (key, text) => '<label for="' + key + '">' + esc(text) + '</label>'
const para = (text) => '<p class="desc wrap">' + esc(text) + '</p>'
const pick = (key, text, pairs, value) =>
  label(key, text) + '<select class="field t-select" id="' + key + '">' + options(pairs, value) + '</select>'
const input = (key, text, value = '', hint = '') =>
  label(key, text) +
  '<input class="field" id="' +
  key +
  '" value="' +
  esc(value) +
  '" placeholder="' +
  esc(hint) +
  '">'
const editor = (key, value) =>
  '<textarea class="field" rows="6" maxlength="16000" id="' + key + '">' + esc(value) + '</textarea>'
const copy = async (text) => {
  await call('copy', { text })
  dlg.close()
  toast('Copied')
}
function addText(sid, text) {
  const draft = [drafts.get(sid), text].filter(Boolean).join('\n\n')
  if (draft.length > 16000) throw Error('Shorten the draft first.')
  drafts.set(sid, draft)
  reviews.delete(sid)
  if (live(sid)) tabs.set(sid, 'Terminal')
  dlg.close()
  render()
  $('draft-' + sid)?.focus()
}
function terminalText(sid) {
  const x = terms.get(sid)?.x
  if (!x) return ''
  if (x.hasSelection()) return x.getSelection().slice(0, 6000)
  const buf = x.buffer.active,
    lines = []
  for (let j = buf.length - 1; j >= 0 && lines.length < 15; j--) {
    const line = buf.getLine(j)?.translateToString(true)
    if (line?.trim()) lines.unshift(line)
  }
  return lines.join('\n').slice(-6000)
}
async function contextText(sid) {
  const c = await call('context', { sid })
  return [
    c.project ? 'Project · ' + c.project : '',
    c.instructions,
    c.chosen ? 'Selected skill · ' + c.chosen : '',
    c.skills.length ? 'Recorded skills · ' + c.skills.join(', ') : '',
    ...c.decisions.map(
      (x) =>
        x.topic + ' · ' + x.value + ' [' + x.evidence + ']' + (x.review ? ' (check newer evidence)' : ''),
    ),
    ...c.mail.map((x) => 'From ' + x.sender_name + '\n' + x.body),
  ]
    .filter(Boolean)
    .join('\n\n')
    .slice(0, 16000)
}
const rank = (s) =>
  (isRunning(s.sid) ? 4 : 0) +
  (panes.includes(s.sid) ? 2 : 0) +
  (s.project && s.project === byId(active)?.project ? 1 : 0)
async function handoff(id, to) {
  const s = byId(id)
  if (!s) return toast('Session not found')
  if (!details.get(id)) details.set(id, await call('session', { sid: id }))
  const d = details.get(id),
    others = data.sessions
      .filter((t) => t.sid !== id && (!t.archived || t.sid === to))
      .sort((a, b) => rank(b) - rank(a))
  if (!others.length)
    return modal(
      'Hand off',
      para('Start a second session to send work to it.'),
      cancel + primary('new', 'New session'),
    )
  const targets = others.map((t) => [
    t.sid,
    (live(t.sid) ? '● ' : '') + name(t) + ' · ' + cleanTitle(t.title) + ' · ' + t.sid.slice(-6),
  ])
  const optionsHTML = [
    ['context', 'Context', 'Layers'],
    ['last', 'Latest message', 'MessageSquare'],
    ['output', 'Terminal output', 'SquareTerminal'],
  ]
    .filter(([a]) => a === 'context' || (a === 'last' ? d.messages.length : terms.has(id)))
    .map(([a, t, n]) => B('attach:' + id + ':' + a, I(n, 13) + t, 'ctrl mini'))
    .join('')
  modal(
    to ? 'Reply' : 'Hand off',
    title(s) +
      pick('target', 'To', targets, to) +
      label('handoff', 'Message') +
      editor('handoff', drafts.get(id) || '') +
      '<div class="flex attach">' +
      optionsHTML +
      '</div>' +
      para('Deliver to the local inbox for review, or send straight into the target session.'),
    cancel +
      B('deliverDirect:' + id, I('Zap', 14) + 'Send directly', 'ctrl') +
      primary('deliver:' + id, 'Send to inbox ' + I('Send', 14)),
  )
  $('handoff').focus()
}
function chooser(picker = false) {
  modal(
    picker ? 'Open a session' : '',
    '<div class="flex field">' +
      I('Search') +
      '<input id="find" placeholder="Search sessions or run a command" autocomplete="off"><kbd>Esc</kbd></div><div id="matches" class="scroll"></div>',
    '',
    'quick',
  )
  const field = $('find')
  function update() {
    const q = field.value.trim().toLowerCase()
    const commands = [
      ['new', 'Plus', 'New session'],
      ['together', 'Columns3', 'Show running sessions'],
      ...navs.map(([a, n, t]) => ['nav:' + a, n, t]),
      ['settings', 'Settings2', 'Settings'],
      ['sync', 'RefreshCw', 'Sync sources'],
    ]
    const found = data.sessions
      .filter(
        (s) =>
          (!picker || !panes.includes(s.sid)) &&
          [s.title, s.project, name(s), ...s.skills].join(' ').toLowerCase().includes(q),
      )
      .sort((a, b) => rank(b) - rank(a))
      .slice(0, 60)
    $('matches').innerHTML =
      (!picker && q ? item('lookup', 'Layers', 'Search memory for “' + q + '”') : '') +
      (picker
        ? ''
        : commands
            .filter(([, , t]) => t.toLowerCase().includes(q))
            .map(([a, n, t]) => item(a, n, t))
            .join('')) +
      found
        .map((s) =>
          line(
            'open:' + s.sid,
            logo(idx(s)),
            s.title,
            name(s) + ' · ' + base(s.project) + (isRunning(s.sid) ? ' · Running' : ''),
          ),
        )
        .join('')
    $('matches').firstElementChild?.classList.add('armed')
  }
  field.oninput = update
  update()
  field.focus()
  field.onkeydown = (e) => {
    const el = $('matches').querySelector('.armed')
    if (e.key === 'Enter') el?.click()
    if (['ArrowUp', 'ArrowDown'].includes(e.key) && el) {
      e.preventDefault()
      const next = e.key === 'ArrowDown' ? el.nextElementSibling : el.previousElementSibling
      if (next) {
        el.classList.remove('armed')
        next.classList.add('armed')
        next.scrollIntoView({ block: 'nearest' })
      }
    }
  }
}
function preloadSkills() {
  if (installedSkills.length) return Promise.resolve(installedSkills)
  if (skillsPromise) return skillsPromise
  skillsPromise = call('skills')
    .then((list) => {
      installedSkills = Array.isArray(list) ? list : []
      if (inlineSkill) {
        inlineSkill.items = buildSkillCandidates(inlineSkill.sid, inlineSkill.query)
        inlineSkill.index = Math.min(inlineSkill.index, Math.max(0, inlineSkill.items.length - 1))
        updateSkillPickerDOM(inlineSkill.sid)
      }
      return installedSkills
    })
    .catch(() => [])
    .finally(() => {
      skillsPromise = null
    })
  return skillsPromise
}

function matchSlashTrigger(text, caret) {
  const pos = typeof caret === 'number' ? caret : text.length
  const before = text.slice(0, pos)
  const m = before.match(/(?:^|\s)(\/([a-zA-Z0-9._:-]*))$/)
  if (!m) return null
  const token = m[1]
  return { start: pos - token.length, end: pos, query: m[2] || '' }
}

function buildSkillCandidates(sid, rawQuery) {
  const q = String(rawQuery || '').trim().toLowerCase()
  const d = details.get(sid)
  const seen = new Set()
  const pool = []
  for (const name of d?.skills || []) {
    const key = String(name || '').toLowerCase()
    if (!key || seen.has(key)) continue
    seen.add(key)
    pool.push({ name, description: 'Used in this session', sources: ['session'], pinned: true })
  }
  for (const sk of installedSkills) {
    const key = String(sk?.name || '').toLowerCase()
    if (!key || seen.has(key)) continue
    seen.add(key)
    pool.push({
      name: sk.name,
      description: sk.description || '',
      sources: Array.isArray(sk.sources) ? sk.sources : [],
      pinned: false,
    })
  }
  const scored = []
  for (const sk of pool) {
    const n = sk.name.toLowerCase()
    const desc = (sk.description || '').toLowerCase()
    if (!q) {
      scored.push({ sk, score: sk.pinned ? 0 : 1 })
    } else if (n === q) {
      scored.push({ sk, score: 0 })
    } else if (n.startsWith(q)) {
      scored.push({ sk, score: 1 + (sk.pinned ? -0.2 : 0) })
    } else if (n.includes(q)) {
      scored.push({ sk, score: 2 })
    } else if (desc.includes(q)) {
      scored.push({ sk, score: 3 })
    }
  }
  scored.sort((a, b) => a.score - b.score || a.sk.name.localeCompare(b.sk.name))
  return scored.slice(0, 30).map((x) => x.sk)
}

function skillPickerHTML(sid) {
  if (!inlineSkill || inlineSkill.sid !== sid) return ''
  const items = inlineSkill.items || []
  const isBtn = inlineSkill.mode === 'button'
  const loading = Boolean(skillsPromise) && !installedSkills.length
  const rows = items.length
    ? items
        .map((sk, i) => {
          const activeCls = i === inlineSkill.index ? ' is-active' : ''
          const srcLabel = (sk.sources || []).join(' · ')
          return (
            `<button type="button" role="option" aria-selected="${i === inlineSkill.index ? 'true' : 'false'}" ` +
            `id="sp-opt-${i}" class="skill-picker-item t-focus-ring${activeCls}" data-pick-skill="${esc(sk.name)}" data-pick-idx="${i}">` +
            `<span class="grow"><b>/${esc(sk.name)}</b>` +
            (sk.description ? `<small class="truncate">${esc(sk.description)}</small>` : '') +
            `</span>` +
            (srcLabel ? `<span class="pill">${esc(srcLabel)}</span>` : '') +
            `</button>`
          )
        })
        .join('')
    : `<div class="skill-picker-empty">${loading ? 'Loading skills…' : 'No matching skills.'}</div>`
  const searchBar = isBtn
    ? `<div class="skill-picker-search">${I('Search', 14, 'sub')}` +
      `<input id="chosen" type="text" placeholder="Search or type a skill name…" value="${esc(inlineSkill.query)}" autocomplete="off" />` +
      `${primary('saveSkill:' + sid, 'Save')}</div>`
    : ''
  return (
    `<div class="skill-picker" data-skill-picker="${esc(sid)}">` +
    `<div class="skill-picker-head between"><span>Skills</span>${icon('closeSkillPicker', 'X', 'Close skills', 13)}</div>` +
    searchBar +
    `<div class="skill-picker-list" role="listbox" aria-label="Skills">${rows}</div>` +
    `<div class="skill-picker-foot"><span><kbd>↑↓</kbd> Navigate · <kbd>Enter</kbd> Insert · <kbd>Esc</kbd> Close</span>` +
    `<span>${items.length} ${items.length === 1 ? 'match' : 'matches'}</span></div>` +
    `</div>`
  )
}

function updateSkillPickerDOM(sid) {
  const slot = $('skill-picker-slot-' + sid)
  const ta = $('draft-' + sid)
  if (ta) ta.setAttribute('aria-expanded', inlineSkill?.sid === sid ? 'true' : 'false')
  if (!slot) return
  const activeId = document.activeElement?.id
  const keepChosen = activeId === 'chosen'
  const cStart = keepChosen ? $('chosen').selectionStart : null
  const cEnd = keepChosen ? $('chosen').selectionEnd : null
  slot.innerHTML = inlineSkill?.sid === sid ? skillPickerHTML(sid) : ''
  if (keepChosen && $('chosen')) {
    $('chosen').focus({ preventScroll: true })
    if (cStart != null) $('chosen').setSelectionRange(cStart, cEnd)
  }
  const activeOpt = slot.querySelector('.skill-picker-item.is-active')
  if (activeOpt && ta) ta.setAttribute('aria-activedescendant', activeOpt.id)
  else if (ta) ta.removeAttribute('aria-activedescendant')
}

function updateSkillPickerActive(sid) {
  const slot = $('skill-picker-slot-' + sid)
  if (!slot || !inlineSkill) return
  const opts = slot.querySelectorAll('.skill-picker-item')
  opts.forEach((el, i) => {
    const on = i === inlineSkill.index
    el.classList.toggle('is-active', on)
    el.setAttribute('aria-selected', on ? 'true' : 'false')
    if (on) {
      el.scrollIntoView({ block: 'nearest' })
      const ta = $('draft-' + sid)
      if (ta) ta.setAttribute('aria-activedescendant', el.id)
    }
  })
}

function closeSkillPicker() {
  if (!inlineSkill) return
  const sid = inlineSkill.sid
  inlineSkill = null
  updateSkillPickerDOM(sid)
}

function openInlineSkillPicker(sid, mode = 'slash', range = null) {
  if (inlineSkill && inlineSkill.sid !== sid) closeSkillPicker()
  const ta = $('draft-' + sid)
  const query = range ? range.query : ''
  inlineSkill = {
    sid,
    mode,
    start: range ? range.start : ta?.selectionStart ?? (drafts.get(sid) || '').length,
    end: range ? range.end : ta?.selectionEnd ?? (drafts.get(sid) || '').length,
    query,
    index: 0,
    items: buildSkillCandidates(sid, query),
  }
  updateSkillPickerDOM(sid)
  preloadSkills()
  if (mode === 'button') $('chosen')?.focus()
}

function applySkillChoice(sid, skillName) {
  const ta = $('draft-' + sid)
  const cur = ta ? ta.value : drafts.get(sid) || ''
  const insertion = '/' + skillName + ' '
  let next = cur
  let caret = cur.length
  if (inlineSkill && inlineSkill.sid === sid && inlineSkill.mode === 'slash') {
    const start = Math.max(0, Math.min(inlineSkill.start, cur.length))
    const end = Math.max(start, Math.min(inlineSkill.end, cur.length))
    next = cur.slice(0, start) + insertion + cur.slice(end)
    caret = start + insertion.length
  } else {
    const start = ta?.selectionStart ?? cur.length
    const end = ta?.selectionEnd ?? cur.length
    const needSpace = start > 0 && !/\s/.test(cur[start - 1]) ? ' ' : ''
    next = cur.slice(0, start) + needSpace + insertion + cur.slice(end)
    caret = start + needSpace.length + insertion.length
  }
  drafts.set(sid, next)
  inlineSkill = null
  updateSkillPickerDOM(sid)
  if (ta) {
    ta.value = next
    grow(ta)
    ta.focus({ preventScroll: true })
    ta.setSelectionRange(caret, caret)
    fit()
  }
  call('skill', { sid, value: skillName }).catch(() => {})
}

function isCoarsePointer() {
  try {
    return window.matchMedia('(pointer: coarse)').matches
  } catch {
    return false
  }
}

async function act(a) {
  const [type, id, k] = a.split(':'),
    s = byId(id),
    d = details.get(id),
    t = terms.get(id),
    p = projects[Number(id)]
  const change = async (method, args) => {
    await call(method, args)
    dlg.close()
    await refresh()
  }
  if (dlg.open && dlg.classList.contains('quick') && type !== 'lookup') dlg.close()
  switch (type) {
    case 'close':
      return dlg.close()
    case 'theme':
      applyTheme(theme === 'dark' ? 'light' : 'dark')
      return render()
    case 'setTheme':
      applyTheme(id)
      return render()
    case 'sidebar':
      sidebar = !sidebar
      return render()
    case 'settings':
      return navigate('settings')
    case 'nav':
      return navigate(id)
    case 'palette':
    case 'pickPane':
      return chooser(type === 'pickPane')
    case 'new': {
      const agents = types
        .slice(0, 3)
        .filter((x) => data.tools[x]?.cli)
        .map((x) => [x, providers[types.indexOf(x)]])
      const projOpts = [['', 'No project (isolated brand-new)'], ...projects.map((p) => [p, base(p) + ' · ' + p])]
      const refOpts = [
        ['', 'None — start completely fresh'],
        ...data.sessions
          .filter((x) => !x.archived && !x.subagent)
          .slice(0, 60)
          .map((x) => [x.sid, (x.pinned ? '★ ' : '') + name(x) + ' · ' + cleanTitle(x.title).slice(0, 48)]),
      ]
      return modal(
        'New session',
        pick('agent', 'Tool', [...agents, ['recall', 'Recall Local']], agents[0]?.[0] || 'recall') +
          pick('newProject', 'Project folder', projOpts, '') +
          input('roomName', 'Session name', '', 'Optional') +
          pick('refSession', 'Connect context from existing session (optional)', refOpts, '') +
          '<label class="checkbox" style="padding:10px 0"><input type="checkbox" id="useWorktree"><span class="grow">Isolate in Git worktree<small class="block">Keep parallel Claude &amp; Antigravity edits on separate branches</small></span></label>' +
          '<label class="checkbox" style="padding:6px 0 10px"><input type="checkbox" id="useRawPty"><span class="grow">Open in raw Terminal (PTY)<small class="block">Bypass structured live Chat for Claude Code / Antigravity</small></span></label>' +
          para(
            'Always starts a brand-new isolated session. Antigravity and Claude Code open directly in live Chat by default. Connecting a reference session only attaches its context into your inbox — it never reuses or overwrites that session.',
          ),
        cancel + primary('create', 'Start session'),
      )
    }
    case 'create': {
      const source = $('agent').value,
        folder = $('newProject')?.value || '',
        title = $('roomName').value,
        refSid = $('refSession')?.value || '',
        worktree = Boolean($('useWorktree')?.checked),
        rawPty = Boolean($('useRawPty')?.checked)
      dlg.close()
      let newSid = ''
      if ((source === 'antigravity' || source === 'claude') && !rawPty) {
        const r = await call('providerCreate', { source, folder, title, worktree, isolated: !folder })
        if (!r) return
        newSid = r.sid
        providerRuns.set(r.sid, r.runtime)
        tabs.set(r.sid, 'Chat')
        providerStickBottom.set(r.sid, true)
        if (!panes.includes(r.sid) && panes.length === size && size < 3) size++
        await openSession(r.sid, 'Chat')
        $('draft-' + r.sid)?.focus()
      } else {
        await launch({ source, folder, title, worktree, isolated: !folder })
        newSid = active
      }
      if (refSid && newSid && newSid !== refSid) {
        try {
          const ctx = await contextText(refSid)
          if (ctx) {
            await call('handoff', { sid: refSid, target: newSid, body: ctx })
            toast('Context attached to new session inbox')
            await refresh()
          }
        } catch {}
      }
      return
    }
    case 'resume':
      return modal(
        (s.native ? 'Resume ' : 'Start ') + name(s),
        title(s) +
          para(
            s.source === 'recall'
              ? 'Ask questions about indexed history on this computer.'
              : (s.native ? 'Resume this conversation in live Chat or raw Terminal.' : 'Start a fresh session in this workspace.') +
                  ' Only open trusted folders. This CLI may send data to its provider.',
          ) +
          para(s.folder || ''),
        cancel +
          (supportsChatProvider(s) ? B('launchChat:' + id, 'Resume in Chat', 'ctrl') : '') +
          primary('launch:' + id, s.native ? 'Resume' : 'Start'),
      )
    case 'launchChat': {
      dlg.close()
      const snap = await call('providerStart', { sid: id })
      if (snap) providerRuns.set(id, snap)
      tabs.set(id, 'Chat')
      providerStickBottom.set(id, true)
      if (!panes.includes(id) && panes.length === size && size < 3) size++
      await openSession(id, 'Chat')
      $('draft-' + id)?.focus()
      return
    }
    case 'launch':
      dlg.close()
      return launch({ sid: id })
    case 'sources':
    case 'skip': {
      const first = data.sources === null
      await call('sources', {
        sources:
          type === 'skip'
            ? []
            : Array.from(document.querySelectorAll('input[name=source]:checked'), (x) => x.value),
      })
      if (first) return navigate(type === 'skip' ? 'workspace' : 'sessions')
      toast('Sources saved')
      return refresh()
    }
    case 'chatgptImport':
      return modal(
        'Import from ChatGPT',
        '<div class="cg-section">' +
          '<h3>Conversation history</h3>' +
          para(
            'The installed ChatGPT Windows app offers no supported local API or automatic sync for consumer chat history, and Recall never reads browser cookies, session stores, or credentials. Per OpenAI’s export guide (help.openai.com/en/articles/7260999-exporting-your-chatgpt-history-and-data), self-service Export is NOT available for ChatGPT Business, Enterprise, or Healthcare workspaces — contact your workspace owner about organization-managed access. Eligible personal plans can export via Settings → Data controls → Export data, then import the ZIP or conversations.json below.',
          ) +
          '<div class="flex" style="margin-top:10px;flex-wrap:wrap">' +
          primary('import:chatgpt', I('FolderOpen', 14) + 'Import history (.zip / .json)') +
          B('folder:chatgpt', I('Folder', 14) + 'Watch export folder', 'ctrl') +
          '</div>' +
          '</div>' +
          '<div class="cg-section">' +
          '<h3>Saved memories</h3>' +
          para(
            'OpenAI’s self-service export guide does not confirm that saved memories are included in data exports (third-party guides report they are excluded; verify any archive you receive). To keep saved memories reliably in Recall, open ChatGPT → Settings → Personalization → Memory (Manage memories), copy them, and paste below or load a .txt / .md / .json file. Recall stores them separately as "ChatGPT Saved Memories (Manual Import)" and redacts common secret patterns.',
          ) +
          '<textarea class="field" rows="6" id="cgMemoryText" maxlength="131072" placeholder="- Prefers concise TypeScript examples&#10;- Works on Windows PowerShell 5.1"></textarea>' +
          '<div class="flex" style="margin-top:10px;flex-wrap:wrap">' +
          B('pickChatgptMemory', I('FileText', 14) + 'Load file', 'ctrl') +
          primary('saveChatgptMemory', I('Plus', 14) + 'Import saved memories') +
          '</div>' +
          '</div>',
        cancel,
      )
    case 'pickChatgptMemory': {
      const picked = await call('pickMemoryFile')
      if (picked && $('cgMemoryText')) {
        $('cgMemoryText').value = picked.text
        toast('Loaded ' + picked.name + ' — review and click Import saved memories')
      }
      return
    }
    case 'saveChatgptMemory': {
      const text = $('cgMemoryText')?.value || ''
      const res = await call('importChatgptMemories', { text })
      dlg.close()
      toast('Imported ' + fmt(res.count) + ' saved ' + (res.count === 1 ? 'memory' : 'memories'))
      return refresh()
    }
    case 'import':
    case 'folder': {
      const selected = Array.from(document.querySelectorAll('input[name=source]:checked'), (x) => x.value)
      if (await call('pick', { source: id || $('kind').value, folder: type === 'folder' })) {
        if (dlg.open && id === 'chatgpt') dlg.close()
        await refresh()
        document
          .querySelectorAll('input[name=source]')
          .forEach((x) => (x.checked = selected.includes(x.value)))
        toast('Source added')
      }
      return
    }
    case 'remove':
      return change('remove', { index: Number(id) })
    case 'backup':
    case 'wiki':
      if (await call(type === 'wiki' ? 'export' : 'backup', { project: p })) toast('File saved')
      return
    case 'mcp':
      return modal(
        'Connect an agent',
        para(
          'Only give trusted clients access to your local history. This configuration allows reads across projects.',
        ) + editor('config', await call('mcpConfig')),
        cancel + primary('copyConfig', 'Copy configuration'),
      )
    case 'copyConfig':
      return copy($('config').value)
    case 'sync':
      await call('sync')
      toast('Sync started')
      return refresh()
    case 'toggleProject': {
      const proj = projects[Number(id)]
      if (!proj) return
      if (expandedProjects.has(proj)) expandedProjects.delete(proj)
      else expandedProjects.add(proj)
      try { localStorage.setItem('recall.expandedProjects', JSON.stringify([...expandedProjects])) } catch {}
      return render()
    }
    case 'copySid':
      return copy(id)
    case 'clearScope':
      dlg.close()
      scope = ''
      page = 'sessions'
      tool = ''
      archive = false
      return refresh()
    case 'projects':
      return modal(
        'Projects',
        '<div class="between" style="margin-bottom:10px"><small>' +
          fmt(projects.length) +
          ' projects · ' +
          fmt(data.pins.length) +
          ' pinned</small>' +
          B('clearScope', 'Show all sessions', 'ctrl mini') +
          '</div>' +
          list(
            projects
              .map((p, i) => {
                const cnt = data.sessions.filter((s) => !s.archived && s.project === p).length
                return (
                  '<div class="between">' +
                  item('project:' + i, 'FolderGit2', base(p) + ' (' + fmt(cnt) + ')', p) +
                  icon('pin:' + i, data.pins.includes(p) ? 'PinOff' : 'Pin', 'Toggle pin') +
                  icon('wiki:' + i, 'BookOpen', 'Export Markdown') +
                  '</div>'
                )
              })
              .join(''),
            'Assign a project in session details to pin it.',
          ),
      )
    case 'project':
      dlg.close()
      scope = p
      page = 'sessions'
      tool = ''
      archive = false
      return refresh()
    case 'pin':
      return change('pin', { project: p, value: !data.pins.includes(p) })
    case 'filter':
    case 'tool':
      tool = id
      page = 'sessions'
      limit = 80
      return refresh()
    case 'archiveList':
      archive = !archive
      limit = 80
      return refresh()
    case 'more':
      limit += 80
      return render()
    case 'period':
      period = Number(id)
      return render()
    case 'open':
      return openSession(id)
    case 'removePane':
      panes = panes.filter((x) => x !== id)
      size = Math.max(1, panes.length)
      active = panes[0] || ''
      return refresh()
    case 'together': {
      const ids = [
        ...new Set([
          ...terms.keys(),
          ...[...providerRuns.entries()].filter(([, r]) => r?.active).map(([sid]) => sid),
        ]),
      ]
      const running = ids
        .filter((x) => isRunning(x) && byId(x) && (!scope || byId(x).project === scope) && (!tool || byId(x).source === tool))
        .slice(0, 3)
      if (!running.length) return toast('No matching sessions are running')
      panes = running
      active = panes[0]
      size = panes.length
      for (const x of panes) {
        reviews.delete(x)
        tabs.set(x, live(x) ? 'Terminal' : 'Chat')
      }
      return navigate('workspace')
    }
    case 'layout':
      return resize(Number(id))
    case 'menu':
      return modal(
        cleanTitle(s.title),
        list(
          item('focus:' + id, 'Focus', 'Focus session') +
            item('pinSess:' + id, s.pinned ? 'PinOff' : 'Pin', s.pinned ? 'Unpin session' : 'Pin session') +
            item('context:' + id, 'Layers', 'Review context') +
            item('assign:' + id, 'Folder', 'Assign project') +
            (isRunning(id)
              ? item('stop:' + id, 'CircleStop', 'Stop process')
              : canRun(s)
                ? item('resume:' + id, 'Play', s.native ? 'Resume session' : 'Start process')
                : '') +
            item('archive:' + id, 'Archive', s.archived ? 'Restore' : 'Archive') +
            item('forget:' + id, 'Trash2', 'Forget session'),
        ),
      )
    case 'pinSess':
      return change('pinSession', { sid: id, value: !s.pinned })
    case 'focus':
      dlg.close()
      size = 1
      panes = [id]
      return openSession(id)
    case 'interrupt':
      if (providerActive(id) && !live(id)) {
        await call('providerInterrupt', { sid: id })
        toast('Interrupt sent')
        return
      }
      if (t) api.term('write', t.key, '\x03')
      return
    case 'stop':
      return modal(
        'Stop this process?',
        para('Unsaved work in the active session may be lost. Your saved history and inbox stay here.'),
        cancel + primary('end:' + id, 'Stop process'),
      )
    case 'end': {
      if (providerActive(id)) {
        await call('providerStop', { sid: id }).catch(() => {})
        const snap = await call('providerSnapshot', { sid: id }).catch(() => null)
        if (snap) providerRuns.set(id, snap)
      }
      dispose(id)
      tabs.set(id, 'Chat')
      dlg.close()
      return refresh()
    }
    case 'archive':
      return change('archive', { sid: id, value: !s.archived })
    case 'forget':
      return modal(
        'Forget session?',
        para(
          'Remove the history, handoffs and related evidence from Recall. Original files and backups stay on disk. Stop any running process first.',
        ),
        cancel + primary('erase:' + id, 'Forget'),
      )
    case 'erase': {
      if (isRunning(id)) throw Error('Stop the process first.')
      await call('forget', { sid: id })
      dispose(id)
      providerRuns.delete(id)
      for (const m of [details, offsets, reviews, notes, tabs, drafts, providerPrevCounts, providerStickBottom]) m.delete(id)
      dlg.close()
      return refresh()
    }
    case 'assign':
      modal(
        'Assign project',
        input('projectName', 'Name or folder', s.project) +
          '<datalist id="known">' +
          options(projects.map((p) => [p, p])) +
          '</datalist>' +
          para('This changes grouping only. The terminal keeps its working folder.'),
        cancel + primary('saveProject:' + id, 'Save'),
      )
      return $('projectName').setAttribute('list', 'known')
    case 'saveProject':
      return change('project', { sid: id, value: $('projectName').value })
    case 'saveNotes':
      await change('instructions', { sid: id, value: $('notes-' + id).value })
      notes.delete(id)
      toast('Instructions saved')
      return
    case 'refreshDiff': {
      if (d?.folder) gitCache.set(id, await call('gitInfo', { folder: d.folder }))
      return render()
    }
    case 'queue': {
      const text = (drafts.get(id) || '').trim()
      if (!text) throw Error('Enter a message first.')
      if (providerActive(id) && !live(id)) {
        const res = await call('providerSend', { sid: id, text, queueIfBusy: true })
        drafts.delete(id)
        const snap = await call('providerSnapshot', { sid: id }).catch(() => null)
        if (snap) providerRuns.set(id, snap)
        toast(res?.queued ? 'Queued follow-up #' + res.position : 'Sent to ' + name(s))
        return render()
      }
      const listQ = queues.get(id) || []
      listQ.push(text)
      queues.set(id, listQ)
      drafts.delete(id)
      toast('Queued follow-up #' + listQ.length)
      return render()
    }
    case 'dropQueued': {
      if (providerActive(id) && !live(id)) {
        await call('providerQueueRemove', { sid: id, index: Number(k) })
        const snap = await call('providerSnapshot', { sid: id }).catch(() => null)
        if (snap) providerRuns.set(id, snap)
        return updateProviderPaneDOM(id)
      }
      const listQ = queues.get(id) || []
      listQ.splice(Number(k), 1)
      if (listQ.length) queues.set(id, listQ)
      else queues.delete(id)
      return render()
    }
    case 'approve': {
      const [, apSid, apId, ...optParts] = a.split(':')
      const optId = optParts.join(':')
      await call('providerApproval', { sid: apSid, id: apId, optionId: optId })
      const snap = await call('providerSnapshot', { sid: apSid }).catch(() => null)
      if (snap) providerRuns.set(apSid, snap)
      toast('Sent response')
      return render()
    }
    case 'jumpLatest': {
      providerStickBottom.set(id, true)
      const th = $('thread-' + id)
      if (th) th.scrollTop = th.scrollHeight
      th?.querySelector('.jump-latest')?.remove()
      return
    }
    case 'runQueued': {
      const listQ = queues.get(id) || []
      const text = listQ[Number(k)]
      if (!text || !live(id)) throw Error('This process has stopped.')
      if (sending.has(id)) return
      sending.add(id)
      try {
        await call('prompt', { key: t.key, text })
        listQ.splice(Number(k), 1)
        if (listQ.length) queues.set(id, listQ)
        else queues.delete(id)
        tabs.set(id, 'Terminal')
        active = id
        render()
      } finally {
        sending.delete(id)
      }
      return
    }
    case 'tab':
      focusId = ''
      active = id
      tabs.set(id, k)
      reviews.delete(id)
      return refresh()
    case 'older':
    case 'newer':
      offsets.set(id, Math.max(0, (offsets.get(id) || 0) + (type === 'older' ? 80 : -80)))
      focusId = ''
      return refresh()
    case 'copyMsg':
      return copy(stripXml(d.messages.find((m) => String(m.id) === k).body))
    case 'copyMail':
      return copy(d.mail.find((m) => m.id === Number(k)).body)
    case 'sendMail': {
      const mail = d.mail.find((m) => m.id === Number(k))
      if (!mail) return
      if (!live(id) && (providerActive(id) || supportsChatProvider(s))) {
        if (sending.has(id)) return
        sending.add(id)
        try {
          await call('providerSend', { sid: id, text: mail.body, queueIfBusy: true })
          const snap = await call('providerSnapshot', { sid: id }).catch(() => null)
          if (snap) providerRuns.set(id, snap)
          reviews.delete(id)
          tabs.set(id, 'Chat')
          providerStickBottom.set(id, true)
          active = id
          render()
          toast('Sent to ' + name(s))
        } finally {
          sending.delete(id)
        }
        return
      }
      if (!live(id)) throw Error('This process has stopped.')
      if (sending.has(id)) return
      sending.add(id)
      try {
        await call('prompt', { key: t.key, text: mail.body })
        reviews.delete(id)
        tabs.set(id, 'Terminal')
        active = id
        render()
        toast('Sent to ' + name(s))
      } finally {
        sending.delete(id)
      }
      return
    }
    case 'full': {
      let body = ''
      for (let offset = 0; ; offset += 4000) {
        const part = await call('read', { id: k, offset })
        body += part.body
        if (offset + 4000 >= part.length) break
      }
      return modal('Message', '<div class="prose">' + esc(body) + '</div>')
    }
    case 'review':
      return modal(
        'Confirm a decision',
        list(
          decisions[id].items
            .map((x, i) =>
              line('confirm:' + id + ':' + i, logo(idx(x)), x.value, date(x.at) + ' · ' + x.body),
            )
            .join(''),
        ),
      )
    case 'confirm': {
      const g = decisions[id],
        x = g.items[k]
      return change('confirm', { name: g.name, value: x.value, evidence: x.id })
    }
    case 'hit':
    case 'evidence': {
      const m = await call('read', { id })
      offsets.set(m.sid, Math.max(0, byId(m.sid).messages - m.seq - 40))
      await openSession(m.sid, 'Chat')
      focusId = id
      return render()
    }
    case 'clear':
    case 'lookup':
      query = type === 'clear' ? '' : $('find') && dlg.open ? $('find').value : $('query').value
      dlg.close()
      page = 'memory'
      return refresh()

    case 'skillFilter':
      skillFilter = id
      return render()
    case 'clearSkillQuery':
      skillQuery = ''
      return render()
    case 'previewSkill': {
      const sk = installedSkills[Number(id)]
      if (!sk) return
      const full = await call('readSkill', { path: sk.path })
      return modal(full.name, `<small class="block wrap">${esc(full.path)}</small><div class="prose" style="margin-top:12px">${formatMessage(full.body)}</div>`)
    }
    case 'copySkill': {
      const sk = installedSkills[Number(id)]
      if (!sk) return
      const res = await call('shareSkill', { path: sk.path, target: k })
      installedSkills = await call('skills')
      toast('Copied ' + res.name + ' to ' + k)
      return render()
    }
    case 'closeSkillPicker':
      return closeSkillPicker()
    case 'skill': {
      if (inlineSkill?.sid === id && inlineSkill.mode === 'button') return closeSkillPicker()
      return openInlineSkillPicker(id, 'button')
    }
    case 'choose':
      if ($('chosen')) $('chosen').value = d.skills[k]
      return
    case 'chooseAny':
      if ($('chosen')) $('chosen').value = decodeURIComponent(k)
      return
    case 'saveSkill':
    case 'use': {
      const value = ($('chosen')?.value || inlineSkill?.query || '').trim()
      if (!value) throw Error('Enter a skill name.')
      await change('skill', { sid: id, value })
      closeSkillPicker()
      if (type === 'use') addText(id, '/' + value + ' ')
      else toast('Saved default skill: ' + value)
      return
    }
    case 'context':
      return modal(
        'Session context',
        editor('summary', await contextText(id)) +
          para('Review instructions, decisions and recent handoffs before sharing.'),
        cancel + B('copySummary', 'Copy', 'ctrl') + primary('write:' + id, 'Insert in draft'),
      )
    case 'copySummary':
      return copy($('summary').value)
    case 'write':
      return addText(id, $('summary').value)
    case 'share':
    case 'reply':
      return handoff(id, k)
    case 'attach': {
      const field = $('handoff'),
        lastMsg = d?.messages?.at(-1),
        value =
          k === 'context'
            ? await contextText(id)
            : k === 'last'
              ? lastMsg
                ? stripXml(lastMsg.body)
                : ''
              : terminalText(id)
      if (!value) throw Error('Nothing available to attach.')
      if (field.value.length + value.length + 2 > 16000) throw Error('Shorten the message first.')
      field.value = [field.value, value].filter(Boolean).join('\n\n')
      field.focus()
      return
    }
    case 'zoomMedia': {
      const mKey = id + ':' + k
      const src = mediaUrlCache.get(mKey)
      if (!src || src === 'ERR') return toast('Image unavailable')
      return modal('Image preview', `<div class="media-lightbox"><img src="${esc(src)}" alt="Expanded streamed image" /></div>`, cancel)
    }
    case 'stopPreview': {
      remoteInfo = await call('previewStop', { sid: id })
      toast('Preview stopped')
      return render()
    }
    case 'rcStart': {
      const mode = $('rcMode')?.value || 'local'
      toast(mode === 'tunnel' ? 'Starting Cloudflare HTTPS tunnel…' : 'Starting Remote Control…')
      remoteInfo = await call('remoteStart', { mode, lan: mode === 'lan' })
      toast(
        mode === 'tunnel'
          ? 'Outside-LAN HTTPS tunnel live!'
          : 'Remote Control started' + (mode === 'lan' ? ' (LAN)' : ' (localhost)'),
      )
      return render()
    }
    case 'rcStop':
      remoteInfo = await call('remoteStop')
      toast('Remote Control stopped')
      return render()
    case 'rcRotate':
      remoteInfo = await call('remoteRotate')
      toast('Token rotated · previous clients disconnected')
      return render()
    case 'rcReconnect':
      toast('Reconnecting Cloudflare tunnel…')
      remoteInfo = await call('remoteReconnect')
      toast('Tunnel state: ' + (remoteInfo.tunnelState || 'reconnecting'))
      return render()
    case 'rcSaveCfg': {
      remoteInfo = await call('remoteUpdateConfig', {
        tunnelMode: $('rcTunnelMode')?.value || 'quick',
        protocol: $('rcProto')?.value || 'http2',
        namedHostname: $('rcNamedHost')?.value || '',
        namedToken: $('rcNamedTok')?.value || '',
        stayAwake: Boolean($('rcStayAwake')?.checked),
        autoStart: Boolean($('rcAutoStart')?.checked),
      })
      toast('Tunnel settings saved')
      return render()
    }
    case 'rcClearNamedTok':
      remoteInfo = await call('remoteUpdateConfig', { clearNamedToken: true })
      toast('Saved tunnel token cleared')
      return render()
    case 'refreshHealth':
      providerHealth = await call('providerHealth', { force: true })
      toast('Provider status updated')
      return render()
    case 'toggleAutoApprove': {
      const r = await call('providerAutoApprove', { enabled: !autoApproveState })
      autoApproveState = Boolean(r.autoApprove)
      toast(autoApproveState ? 'Auto-approve enabled' : 'Auto-approve disabled')
      return render()
    }
    case 'claudeLogin': {
      const r = await call('claudeLogin')
      if (r) {
        attachTerm(r)
        tabs.set(r.sid, 'Terminal')
        await openSession(r.sid, 'Terminal', true)
        toast('Follow /login in the terminal to sign in to Claude Code')
      }
      return
    }
    case 'copyRcUrl':
      return copy(remoteInfo.pairUrl)
    case 'copyRcToken':
      return copy(remoteInfo.token)
    case 'deliverDirect': {
      const target = $('target').value,
        body = $('handoff').value
      if (sending.has('mail' + id)) return
      sending.add('mail' + id)
      try {
        await call('handoffDirect', {
          sid: id,
          target,
          body,
          direct: true,
          startIfStopped: canRun(byId(target)),
        })
        dlg.close()
        if (!panes.includes(target)) await openSession(target, live(target) ? 'Terminal' : 'Chat', true)
        else await refresh()
        toast('Sent directly to ' + cleanTitle(byId(target).title).slice(0, 38))
      } finally {
        sending.delete('mail' + id)
      }
      return
    }
    case 'deliver': {
      const target = $('target').value,
        body = $('handoff').value
      if (sending.has('mail' + id)) return
      sending.add('mail' + id)
      try {
        await call('handoff', { sid: id, target, body })
        dlg.close()
        if (!panes.includes(target)) await openSession(target, live(target) ? 'Terminal' : 'Inbox', true)
        else await refresh()
        toast('Delivered to ' + cleanTitle(byId(target).title).slice(0, 38))
      } finally {
        sending.delete('mail' + id)
      }
      return
    }
    case 'mail': {
      clearTimeout(noticeTimer)
      $('notice').className = ''
      await call('seen', { sid: id, id: Number(k) })
      await openSession(id)
      reviews.set(id, Number(k))
      return render()
    }
    case 'insert':
      return addText(id, d.mail.find((m) => m.id === Number(k)).body)
    case 'back':
      reviews.delete(id)
      return render()
    case 'send': {
      if (sending.has(id)) return
      const text = drafts.get(id) || ''
      if (live(id)) {
        if (!text.trim()) throw Error('Enter a message first.')
        sending.add(id)
        try {
          await call('prompt', { key: t.key, text })
          if (drafts.get(id) === text) drafts.delete(id)
          tabs.set(id, 'Terminal')
          active = id
          render()
        } finally {
          sending.delete(id)
        }
        return
      }
      if (providerActive(id) || supportsChatProvider(s)) {
        if (!text.trim()) throw Error('Enter a message first.')
        sending.add(id)
        try {
          providerStickBottom.set(id, true)
          const res = await call('providerSend', { sid: id, text, queueIfBusy: true })
          if (drafts.get(id) === text) drafts.delete(id)
          const snap = await call('providerSnapshot', { sid: id }).catch(() => null)
          if (snap) providerRuns.set(id, snap)
          tabs.set(id, 'Chat')
          active = id
          render()
          if (res?.queued) toast('Queued follow-up #' + res.position)
        } finally {
          sending.delete(id)
        }
        return
      }
      if (canRun(s)) return act('resume:' + id)
      if (!text.trim()) throw Error('Enter a message first.')
      return copy(text)
    }
    default:
      throw Error('Unknown action')
  }
}
const invoke = (a) => act(a).catch(fail)
document.addEventListener('pointerdown', (e) => {
  const opt = e.target.closest('[data-pick-skill]')
  if (opt) e.preventDefault()
})
document.addEventListener('click', (e) => {
  const copyLive = e.target.closest('[data-copy-live]')
  if (copyLive) {
    call('copy', { text: copyLive.dataset.copyLive || '' })
      .then(() => toast('Copied'))
      .catch(fail)
    return
  }
  const copyCode = e.target.closest('[data-copy-code]')
  if (copyCode) {
    const codeText = copyCode.closest('.md-code')?.querySelector('code')?.textContent || ''
    call('copy', { text: codeText })
      .then(() => {
        copyCode.textContent = 'Copied'
        copyCode.classList.add('copied')
        setTimeout(() => {
          copyCode.textContent = 'Copy'
          copyCode.classList.remove('copied')
        }, 1500)
      })
      .catch(fail)
    return
  }
  const pickOpt = e.target.closest('[data-pick-skill]')
  if (pickOpt && inlineSkill) {
    applySkillChoice(inlineSkill.sid, pickOpt.dataset.pickSkill)
    return
  }
  if (inlineSkill && !e.target.closest('.skill-picker') && !e.target.closest('[data-do^="skill:"]') && !e.target.closest('[id^="draft-"]')) {
    closeSkillPicker()
  }
  const action = e.target.closest('[data-do]')?.dataset.do
  if (action) invoke(action)
})
document.addEventListener(
  'toggle',
  (e) => {
    const det = e.target
    if (det?.matches?.('details[data-detail-key]')) {
      const key = det.dataset.detailKey
      if (det.open) openProviderDetails.add(key)
      else openProviderDetails.delete(key)
    }
  },
  true,
)
document.addEventListener(
  'scroll',
  (e) => {
    const th = e.target
    if (!th?.id?.startsWith?.('thread-')) return
    const sid = th.id.slice(7)
    const nearBottom = th.scrollHeight - th.scrollTop - th.clientHeight < 120
    providerStickBottom.set(sid, nearBottom)
    if (nearBottom) th.querySelector('.jump-latest')?.remove()
  },
  true,
)
document.addEventListener('focusin', (e) => {
  const pane = e.target.closest('[data-pane]')
  if (pane) selectPane(pane.dataset.pane)
})
document.addEventListener('input', (e) => {
  const { id, value } = e.target
  if (id.startsWith('draft-')) {
    const sid = id.slice(6)
    drafts.set(sid, value)
    grow(e.target)
    fit()
    const trig = matchSlashTrigger(value, e.target.selectionStart)
    if (trig) {
      if (!inlineSkill || inlineSkill.sid !== sid || inlineSkill.mode !== 'slash') {
        openInlineSkillPicker(sid, 'slash', trig)
      } else {
        inlineSkill.start = trig.start
        inlineSkill.end = trig.end
        inlineSkill.query = trig.query
        inlineSkill.items = buildSkillCandidates(sid, trig.query)
        inlineSkill.index = 0
        updateSkillPickerDOM(sid)
      }
    } else if (inlineSkill?.sid === sid && inlineSkill.mode === 'slash') {
      closeSkillPicker()
    }
  }
  if (id === 'chosen' && inlineSkill) {
    inlineSkill.query = value
    inlineSkill.items = buildSkillCandidates(inlineSkill.sid, value)
    inlineSkill.index = 0
    updateSkillPickerDOM(inlineSkill.sid)
    return
  }
  if (id.startsWith('notes-')) notes.set(id.slice(6), value)
  if (id === 'skillQuery') {
    skillQuery = value
    render()
    return
  }
  if (id === 'query') {
    query = value
    epoch++
    clearTimeout(searchTimer)
    searchTimer = setTimeout(() => refresh().catch(fail), 260)
  }
})
document.addEventListener('change', (e) => {
  const { id, value } = e.target
  if (id === 'scope') scope = value
  else if (id === 'tool') tool = value
  else if (id === 'role') role = value
  else return
  limit = 80
  refresh().catch(fail)
})
document.addEventListener(
  'keydown',
  (e) => {
    if (!data || data.sources === null || dlg.open || e.isComposing || e.keyCode === 229) return
    const id = e.target.id
    // Inline slash-triggered skill picker keyboard controls (works from draft or #chosen).
    if (inlineSkill && (id === 'draft-' + inlineSkill.sid || id === 'chosen')) {
      const items = inlineSkill.items || []
      if (e.key === 'Escape') {
        const sid = inlineSkill.sid
        e.preventDefault()
        closeSkillPicker()
        $('draft-' + sid)?.focus()
        return
      }
      if (e.key === 'ArrowDown' && items.length) {
        e.preventDefault()
        inlineSkill.index = (inlineSkill.index + 1) % items.length
        updateSkillPickerActive(inlineSkill.sid)
        return
      }
      if (e.key === 'ArrowUp' && items.length) {
        e.preventDefault()
        inlineSkill.index = (inlineSkill.index - 1 + items.length) % items.length
        updateSkillPickerActive(inlineSkill.sid)
        return
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && items.length) {
        e.preventDefault()
        applySkillChoice(inlineSkill.sid, items[inlineSkill.index].name)
        return
      }
      if (id === 'chosen' && e.key === 'Enter') {
        e.preventDefault()
        invoke('saveSkill:' + inlineSkill.sid)
        return
      }
    }
    let action = ''
    if (e.ctrlKey && e.key.toLowerCase() === 'k') action = 'palette'
    if (e.ctrlKey && e.key.toLowerCase() === 'n') action = 'new'
    if (e.altKey && /^[1-3]$/.test(e.key)) action = 'layout:' + e.key
    if (e.key === 'Enter' && id === 'query') action = 'lookup'
    if (id.startsWith('draft-')) {
      const sid = id.slice(6)
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === 'Enter') action = 'queue:' + sid
      else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') action = 'send:' + sid
      else if (
        e.key === 'Enter' &&
        !e.shiftKey &&
        !e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !isCoarsePointer()
      ) {
        action = 'send:' + sid
      }
    }
    if (action) {
      e.preventDefault()
      invoke(action)
    }
  },
  true,
)
let checking = false
setInterval(async () => {
  if (checking || !data || dlg.open || data.sources === null) return
  checking = true
  try {
    const s = await call('status')
    const local = document.querySelector('.local')
    if (local) local.innerHTML = status(s)
    if (
      !dlg.open &&
      s.phase === 'idle' &&
      s.revision !== data.status.revision &&
      page !== 'settings' &&
      !document.querySelector('#query:focus')
    )
      await refresh()
    if (page === 'settings' && s.phase === 'idle' && $('counts')) {
      const current = await call('home')
      if ($('counts'))
        $('counts').textContent =
          fmt(current.sessions.length) + ' sessions · ' + fmt(current.vectors) + ' indexed passages'
      if ($('errors')) $('errors').textContent = s.errors.join(' · ')
    }
  } catch (e) {
    fail(e)
  } finally {
    checking = false
  }
}, 1600)
refresh()
  .then(() => setTimeout(preloadSkills, 250))
  .catch((e) => {
    $('app').textContent = 'Recall could not open your memory. ' + e.message
  })
