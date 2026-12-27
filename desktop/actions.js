'use strict'

const label = (key, text) => '<label for="' + key + '">' + esc(text) + '</label>'
const para = (text) => '<p class="desc wrap">' + esc(text) + '</p>'
const pick = (key, text, pairs, value) =>
  label(key, text) + '<select class="field" id="' + key + '">' + options(pairs, value) + '</select>'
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
  (live(s.sid) ? 4 : 0) +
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
            name(s) + ' · ' + base(s.project) + (live(s.sid) ? ' · Running' : ''),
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
          para(
            'Always starts a brand-new isolated session. Connecting a reference session only attaches its context into your inbox — it never reuses or overwrites that session.',
          ),
        cancel + primary('create', 'Start session'),
      )
    }
    case 'create': {
      const source = $('agent').value,
        folder = $('newProject')?.value || '',
        title = $('roomName').value,
        refSid = $('refSession')?.value || '',
        worktree = Boolean($('useWorktree')?.checked)
      dlg.close()
      await launch({ source, folder, title, worktree, isolated: !folder })
      if (refSid && active && active !== refSid) {
        try {
          const ctx = await contextText(refSid)
          if (ctx) {
            await call('handoff', { sid: refSid, target: active, body: ctx })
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
              : (s.native ? 'Resume this conversation.' : 'Start a fresh process in this workspace.') +
                  ' Only open trusted folders. This CLI may send data to its provider.',
          ) +
          para(s.folder || ''),
        cancel + primary('launch:' + id, s.native ? 'Resume' : 'Start'),
      )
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
    case 'import':
    case 'folder': {
      const selected = Array.from(document.querySelectorAll('input[name=source]:checked'), (x) => x.value)
      if (await call('pick', { source: id || $('kind').value, folder: type === 'folder' })) {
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
    case 'projects':
      return modal(
        'Projects',
        list(
          projects
            .map(
              (p, i) =>
                '<div class="between">' +
                item('project:' + i, 'FolderGit2', base(p), p) +
                icon('pin:' + i, data.pins.includes(p) ? 'PinOff' : 'Pin', 'Toggle pin') +
                icon('wiki:' + i, 'BookOpen', 'Export Markdown') +
                '</div>',
            )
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
      const running = [...terms.keys()]
        .filter((x) => live(x) && (!scope || byId(x).project === scope) && (!tool || byId(x).source === tool))
        .slice(0, 3)
      if (!running.length) return toast('No matching sessions are running')
      panes = running
      active = panes[0]
      size = panes.length
      for (const x of panes) {
        reviews.delete(x)
        tabs.set(x, 'Terminal')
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
            (live(id)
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
      api.term('write', t.key, '\x03')
      return
    case 'stop':
      return modal(
        'Stop this process?',
        para('Unsaved work in the terminal may be lost. Your saved history and inbox stay here.'),
        cancel + primary('end:' + id, 'Stop process'),
      )
    case 'end':
      dispose(id)
      tabs.set(id, 'Chat')
      dlg.close()
      return refresh()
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
      if (live(id)) throw Error('Stop the process first.')
      await call('forget', { sid: id })
      dispose(id)
      for (const m of [details, offsets, reviews, notes, tabs, drafts]) m.delete(id)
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
      const listQ = queues.get(id) || []
      listQ.push(text)
      queues.set(id, listQ)
      drafts.delete(id)
      toast('Queued follow-up #' + listQ.length)
      return render()
    }
    case 'dropQueued': {
      const listQ = queues.get(id) || []
      listQ.splice(Number(k), 1)
      if (listQ.length) queues.set(id, listQ)
      else queues.delete(id)
      return render()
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
      if (!mail || !live(id)) throw Error('This process has stopped.')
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
    case 'skill':
      if (!installedSkills.length) {
        try {
          installedSkills = await call('skills')
        } catch {}
      }
      return modal(
        'Session skill',
        input('chosen', 'Skill name', d.chosen || d.skills[0] || '') +
          (d.skills.length
            ? '<small class="block">Used in this session</small>' +
              d.skills.map((v, i) => item('choose:' + id + ':' + i, 'Zap', v)).join('')
            : '') +
          (installedSkills.length
            ? '<small class="block">Available across Claude & Antigravity</small>' +
              installedSkills
                .slice(0, 40)
                .map((sk) =>
                  item('chooseAny:' + id + ':' + encodeURIComponent(sk.name), 'Sparkles', sk.name, sk.sources.join(' · ')),
                )
                .join('')
            : '') +
          para(
            'Save a preference or insert the skill name into your draft. The CLI controls which skills run.',
          ),
        cancel + B('use:' + id, 'Insert in draft', 'ctrl') + primary('saveSkill:' + id, 'Save'),
      )
    case 'choose':
      $('chosen').value = d.skills[k]
      return
    case 'chooseAny':
      $('chosen').value = decodeURIComponent(k)
      return
    case 'saveSkill':
    case 'use': {
      const value = $('chosen').value.trim()
      await change('skill', { sid: id, value })
      if (type === 'use' && value) addText(id, 'Use the ' + value + ' skill.')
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
        if (!panes.includes(target)) await openSession(target, 'Terminal', true)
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
      if (!live(id) && canRun(s)) return act('resume:' + id)
      if (!text.trim()) throw Error('Enter a message first.')
      if (!live(id)) return copy(text)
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
    default:
      throw Error('Unknown action')
  }
}
const invoke = (a) => act(a).catch(fail)
document.addEventListener('click', (e) => {
  const action = e.target.closest('[data-do]')?.dataset.do
  if (action) invoke(action)
})
document.addEventListener('focusin', (e) => {
  const pane = e.target.closest('[data-pane]')
  if (pane) selectPane(pane.dataset.pane)
})
document.addEventListener('input', (e) => {
  const { id, value } = e.target
  if (id.startsWith('draft-')) {
    drafts.set(id.slice(6), value)
    grow(e.target)
    fit()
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
    if (!data || data.sources === null || dlg.open || e.isComposing) return
    const id = e.target.id
    let action = ''
    if (e.ctrlKey && e.key.toLowerCase() === 'k') action = 'palette'
    if (e.ctrlKey && e.key.toLowerCase() === 'n') action = 'new'
    if (e.altKey && /^[1-3]$/.test(e.key)) action = 'layout:' + e.key
    if (e.key === 'Enter' && id === 'query') action = 'lookup'
    if (e.ctrlKey && e.shiftKey && e.key === 'Enter' && id.startsWith('draft-')) action = 'queue:' + id.slice(6)
    else if (e.ctrlKey && e.key === 'Enter' && id.startsWith('draft-')) action = 'send:' + id.slice(6)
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
refresh().catch((e) => {
  $('app').textContent = 'Recall could not open your memory. ' + e.message
})
