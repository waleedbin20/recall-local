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
function formatMessage(raw) {
  return window.RecallMarkdown
    ? window.RecallMarkdown.renderMarkdown(raw, { codeCopy: true })
    : esc(stripXml(raw))
}
function transcript(s, d) {
  const id = s.sid,
    off = offsets.get(id) || 0,
    rt = providerRun(id),
    t = terms.get(id)
  const hist = d.messages || []
  const recentUserTexts = new Set(
    hist.slice(-6).filter((m) => m.role === 'user').map((m) => stripXml(m.body).trim()),
  )
  const parts = []
  for (const m of hist) {
    const user = m.role === 'user',
      copy = icon('copyMsg:' + id + ':' + m.id, 'Copy', 'Copy message', 14)
    const rendered = user ? esc(stripXml(m.body)) : formatMessage(m.body)
    parts.push(`<article id="msg-${m.id}" class="${user ? 'prompt' : 'agent'} ${focusId === m.id ? 'highlight' : ''}">
 <div class="author flex">${user ? I('User', 15) : logo(idx(s))} ${user ? 'You' : name(s)}<time>${date(m.at)}</time><span class="grow"></span>${copy}</div>
 <div class="prose${user ? '' : ' md-rich'}">${rendered}</div>${m.size > m.body.length ? B('full:' + id + ':' + m.id, 'Show full message', 'ctrl mini') : ''}</article>`)
  }
  const events = rt?.events || []
  const streaming = rt?.status === 'running' || rt?.status === 'starting'
  const prevCount = providerPrevCounts.get(id) ?? events.length
  const toolMap = new Map()
  const renderList = []
  const seenAssistantMsgIds = new Set(
    events.filter((e) => e.kind === 'assistant' && e.messageId).map((e) => e.messageId),
  )
  events.forEach((ev, i) => {
    const isNew = i >= prevCount
    if (ev.kind === 'tool_call') {
      const idKey = ev.toolCallId || 'tc-' + i
      const entry = {
        kind: 'tool_call',
        idKey,
        title: ev.title || 'Tool',
        status: ev.status || 'running',
        detail: ev.detail || '',
        isNew,
      }
      toolMap.set(idKey, entry)
      renderList.push(entry)
    } else if (ev.kind === 'tool_update') {
      const match =
        (ev.toolCallId && toolMap.get(ev.toolCallId)) ||
        [...toolMap.values()].reverse().find((x) => !ev.title || x.title === ev.title)
      if (match) {
        if (ev.status) match.status = ev.status
        if (ev.title) match.title = ev.title
        if (ev.detail) match.detail = ev.detail
      } else {
        renderList.push({
          kind: 'tool_call',
          idKey: ev.toolCallId || 'tu-' + i,
          title: ev.title || 'Tool result',
          status: ev.status || 'completed',
          detail: ev.detail || '',
          isNew,
        })
      }
    } else {
      renderList.push({ ...ev, isNew, _idx: i })
    }
  })
  const lastStreamMsgId = streaming
    ? [...renderList]
        .reverse()
        .find((e) => e.kind === 'assistant_delta' && !seenAssistantMsgIds.has(e.messageId))?.messageId
    : null
  for (const ev of renderList) {
    const cls = ev.isNew ? ' t-stream-in' : ''
    if (ev.kind === 'user') {
      if (recentUserTexts.has(String(ev.text || '').trim())) continue
      parts.push(
        `<article class="prompt${cls}"><div class="author flex">${I('User', 15)} You<time>live</time></div><div class="prose plain-user">${esc(ev.text)}</div></article>`,
      )
    } else if (ev.kind === 'assistant_delta' && !seenAssistantMsgIds.has(ev.messageId)) {
      const showCursor = streaming && ev.messageId === lastStreamMsgId
      parts.push(
        `<article class="agent${cls}"><div class="author flex">${logo(idx(s))} ${name(s)}<time>${streaming ? 'streaming' : 'live'}</time><span class="grow"></span><button type="button" class="icon copy-live-btn" data-copy-live="${esc(stripXml(ev.text))}" aria-label="Copy message" title="Copy message">${I('Copy', 14)}</button></div><div class="prose md-rich">${formatMessage(ev.text)}${showCursor ? '<span class="cursor"></span>' : ''}</div></article>`,
      )
    } else if (ev.kind === 'assistant') {
      parts.push(
        `<article class="agent${cls}"><div class="author flex">${logo(idx(s))} ${name(s)}<time>${date(ev.ts)}</time><span class="grow"></span><button type="button" class="icon copy-live-btn" data-copy-live="${esc(stripXml(ev.text))}" aria-label="Copy message" title="Copy message">${I('Copy', 14)}</button></div><div class="prose md-rich">${formatMessage(ev.text)}</div></article>`,
      )
    } else if (ev.kind === 'thought_delta' && String(ev.text || '').trim()) {
      const dKey = id + ':thought:' + (ev.messageId || ev._idx)
      const isOpen = openProviderDetails.has(dKey) ? ' open' : ''
      parts.push(
        `<details class="thought-card${cls}" data-detail-key="${esc(dKey)}"${isOpen}><summary><span class="pill accent">${streaming ? 'Thinking summary' : 'Thought summary'}</span>${streaming ? '<span class="t-think-text quiet" data-text="Updating…">Updating…</span>' : '<span class="quiet">Provider summary</span>'}</summary><div class="thought-body">${esc(ev.text)}</div></details>`,
      )
    } else if (ev.kind === 'tool_call') {
      const dKey = id + ':tool:' + ev.idKey
      const isOpen = openProviderDetails.has(dKey) ? ' open' : ''
      const st = String(ev.status || 'running').toLowerCase()
      const pillCls =
        st.includes('fail') || st.includes('err')
          ? 'err'
          : st.includes('comp') || st.includes('done')
            ? 'ok'
            : st.includes('pend') || st.includes('run')
              ? 'accent'
              : ''
      parts.push(
        `<details class="tool-card${cls}" data-detail-key="${esc(dKey)}"${isOpen}><summary><span class="pill ${pillCls}">${esc(ev.status || 'tool')}</span><span class="truncate">${esc(ev.title)}</span></summary>${ev.detail ? `<pre>${esc(ev.detail)}</pre>` : ''}</details>`,
      )
    } else if (ev.kind === 'media') {
      const mKey = id + ':' + ev.mediaId
      const cached = mediaUrlCache.get(mKey)
      const sizeStr = ev.bytes ? (ev.bytes < 1024 ? ev.bytes + ' B' : ev.bytes < 1048576 ? Math.round(ev.bytes / 1024) + ' KB' : (ev.bytes / 1048576).toFixed(1) + ' MB') : ''
      const metaLbl = [String(ev.mimeType || 'image').replace(/^image\//, '').toUpperCase(), sizeStr].filter(Boolean).join(' · ')
      const alt = ev.alt || ev.label || 'Streamed image'
      parts.push(
        `<figure class="stream-media${cls}" data-media-sid="${esc(id)}" data-media-id="${esc(ev.mediaId)}">` +
          (cached === 'ERR'
            ? `<div class="media-fallback">Image could not be loaded (${esc(metaLbl)}).</div>`
            : cached
              ? `<button type="button" class="media-zoom" data-do="zoomMedia:${esc(id)}:${esc(ev.mediaId)}" aria-label="Expand image: ${esc(alt)}"><img src="${esc(cached)}" alt="${esc(alt)}" loading="lazy" /></button>`
              : `<div class="media-loading t-skel-pulse"><span>Loading image…</span></div>`) +
          `<figcaption class="media-cap"><span class="truncate">${esc(ev.label || alt)}</span><span class="num">${esc(metaLbl)}</span></figcaption>` +
          `</figure>`,
      )
    } else if (ev.kind === 'media_unsupported') {
      const sizeStr = ev.bytes ? (ev.bytes < 1024 ? ev.bytes + ' B' : Math.round(ev.bytes / 1024) + ' KB') : ''
      const meta = [ev.mimeType || ev.blockType, sizeStr].filter(Boolean).join(' · ')
      parts.push(
        `<div class="media-fallback${cls}"><b>${esc(ev.name || ev.blockType || 'Attachment')}</b><small>${esc(meta ? meta + ' — ' : '')}${esc(ev.reason || 'Not supported inline.')}</small></div>`,
      )
    } else if (ev.kind === 'turn_done') {
      const sr = ev.stopReason && ev.stopReason !== 'end_turn' ? ' · ' + ev.stopReason : ''
      parts.push(`<div class="turn-note">Turn completed${esc(sr)}</div>`)
    } else if (ev.kind === 'info' && ev.title) {
      if (ev.title.startsWith('Auto-approved')) {
        parts.push(`<div class="info-pill${cls}">✓ ${esc(ev.title)}</div>`)
      } else {
        parts.push(`<div class="turn-note${cls}">${esc(ev.title)}</div>`)
      }
    } else if (ev.kind === 'error') {
      parts.push(`<div class="err-card${cls}"><b>Error:</b> ${esc(ev.message)}</div>`)
    }
  }
  providerPrevCounts.set(id, events.length)
  let emptyMsg =
    'Open the terminal for live output. Supported provider logs appear as separate histories after sync.'
  if (t && !t.exited && !rt?.active) {
    emptyMsg =
      'Running in Terminal (raw CLI session). Switch to the Terminal tab for live output, or start a new Antigravity/Claude session for live Markdown chat.'
  } else if (supportsChatProvider(s)) {
    emptyMsg =
      'Send a message below to chat live with ' +
      name(s) +
      '. Type / for skills, Enter to send, or Shift+Enter for a newline.'
  }
  const stick = providerStickBottom.get(id) !== false
  const jumpBtn =
    !stick && parts.length
      ? B('jumpLatest:' + id, '↓ Latest', 'jump-latest', 'Scroll to latest message')
      : ''
  return (
    (s.messages > off + 80 ? B('older:' + id, 'Earlier messages', 'ctrl') : '') +
    (parts.join('') || '<div class="empty">' + esc(emptyMsg) + '</div>') +
    (off ? B('newer:' + id, 'Later messages', 'ctrl') : '') +
    jumpBtn
  )
}
function approvalDockHTML(id, rt) {
  const listA = rt?.pendingApprovals || []
  if (!listA.length) return ''
  const autoPill = B(
    'toggleAutoApprove',
    (autoApproveState ? '<i class="dot"></i>Auto-approve ON' : '<i class="dot off"></i>Auto-approve OFF'),
    'ctrl mini' + (autoApproveState ? ' ok' : ''),
    'Toggle auto-approve for tool permission requests',
  )
  const cards = listA
    .map(
      (a) =>
        `<div class="approval-item"><div class="between" style="flex-wrap:wrap;gap:8px"><div class="grow" style="min-width:160px"><b>${esc(a.title)}</b>${a.detail ? `<small class="block truncate" style="font-family:var(--mono)">${esc(a.detail)}</small>` : ''}</div><div class="flex tight" style="flex-wrap:wrap">${(
          a.options || []
        )
          .map((o) =>
            B(
              'approve:' + id + ':' + a.id + ':' + o.optionId,
              esc(o.name),
              String(o.kind || '').includes('allow') ? 'ctrl mini action' : 'ctrl mini',
            ),
          )
          .join('')}</div></div></div>`,
    )
    .join('')
  return `<div class="approval-dock" id="approvals-${id}"><div class="between"><small class="warm"><b>Approval requested</b></small>${autoPill}</div>${cards}</div>`
}
function queueStripHTML(id, rt, ptyLive) {
  const pActive = Boolean(rt?.active)
  if (pActive) {
    const pq = rt?.queue || []
    if (!pq.length) return ''
    return (
      '<div class="queue-strip" id="queue-' +
      id +
      '">' +
      pq
        .map(
          (text, i) =>
            `<div class="queue-item flex tight"><span class="count">#${i + 1}</span><span class="grow truncate" title="${esc(text)}">${esc(text)}</span>${icon('dropQueued:' + id + ':' + i, 'X', 'Remove queued prompt', 13)}</div>`,
        )
        .join('') +
      '</div>'
    )
  }
  const q = queues.get(id) || []
  if (!q.length) return ''
  return (
    '<div class="queue-strip" id="queue-' +
    id +
    '">' +
    q
      .map(
        (text, i) =>
          `<div class="queue-item flex tight"><span class="count">#${i + 1}</span><span class="grow truncate" title="${esc(text)}">${esc(text)}</span>${ptyLive ? icon('runQueued:' + id + ':' + i, 'Play', 'Send queued prompt now', 13) : ''}${icon('dropQueued:' + id + ':' + i, 'X', 'Remove queued prompt', 13)}</div>`,
      )
      .join('') +
    '</div>'
  )
}
function statusPillHTML(s, rt, ptyLive) {
  const pActive = Boolean(rt?.active)
  const running = ptyLive || pActive
  if (!running) {
    return canRun(s)
      ? B('resume:' + s.sid, I('Play', 13) + (s.native ? 'Resume' : 'Start'), 'ctrl mini')
      : ''
  }
  const busy = rt?.status === 'running' || rt?.status === 'starting'
  const waiting = rt?.status === 'waiting_approval' || Boolean(rt?.pendingApprovals?.length)
  const label = waiting
    ? 'Needs approval'
    : rt?.status === 'starting'
      ? 'Starting…'
      : rt?.status === 'running'
        ? 'Working…'
        : 'Running'
  const cls = 'status' + (waiting ? ' warn' : '')
  return B(
    'menu:' + s.sid,
    dot(s) +
      '<span class="label">' +
      (busy ? `<span class="t-think-text" data-text="${esc(label)}">${esc(label)}</span>` : esc(label)) +
      '</span>' +
      I('ChevronDown', 12),
    cls,
  )
}
function updateProviderPaneDOM(id) {
  if (page !== 'workspace' || !panes.includes(id)) return
  const s = byId(id)
  const d = details.get(id)
  if (!s || !d) return
  const rt = providerRun(id)
  const ptyLive = live(id)
  const pActive = Boolean(rt?.active)
  const running = ptyLive || pActive
  const busy = rt?.status === 'running' || rt?.status === 'starting'
  const threadEl = $('thread-' + id)
  if (threadEl && (tabs.get(id) || 'Chat') === 'Chat') {
    const prevTop = threadEl.scrollTop
    const stick = providerStickBottom.get(id) !== false
    threadEl.innerHTML = transcript(s, d)
    hydrateDesktopMedia(id)
    threadEl.scrollTop = stick ? threadEl.scrollHeight : prevTop
  }
  const actEl = $('activity-' + id)
  if (actEl) {
    if (pActive && busy) {
      const txt = rt.statusDetail || 'Working…'
      actEl.hidden = false
      actEl.innerHTML = `<i class="dot pulse"></i><span class="t-think-text truncate" data-text="${esc(txt)}">${esc(txt)}</span>`
    } else {
      actEl.hidden = true
    }
  }
  const stWrap = $('status-wrap-' + id)
  if (stWrap) stWrap.innerHTML = statusPillHTML(s, rt, ptyLive)
  const qWrap = $('queue-wrap-' + id)
  if (qWrap) qWrap.innerHTML = queueStripHTML(id, rt, ptyLive)
  const footEl = $('foot-activity-' + id)
  if (footEl) {
    const g = gitCache.get(id)
    const label = pActive
      ? rt.status === 'running'
        ? 'Live Chat · Streaming'
        : rt.status === 'starting'
          ? 'Starting live chat…'
          : rt.status === 'waiting_approval'
            ? 'Waiting for approval'
            : 'Live Chat · ' + base(rt.cwd || d.folder)
      : ptyLive
        ? s.source === 'recall'
          ? 'Local search'
          : base(terms.get(id)?.cwd)
        : terms.get(id)
          ? 'Process stopped'
          : fmt(s.messages) + ' messages'
    footEl.innerHTML = `${I(running ? (pActive ? 'MessagesSquare' : 'SquareTerminal') : 'MessagesSquare', 14)}<span class="truncate">${esc(label)}</span>${g?.isRepo && g.branch ? `<span class="pill branch-pill">${I('GitBranch', 11)}${esc(g.branch)}</span>` : ''}`
  }
  const footAction = $('foot-action-' + id)
  if (footAction) {
    footAction.outerHTML =
      (pActive && busy) || (ptyLive && !pActive)
        ? `<button type="button" id="foot-action-${id}" data-do="interrupt:${id}" aria-label="Interrupt active turn" title="Interrupt active turn">${I('OctagonPause', 13)}Interrupt</button>`
        : `<button type="button" id="foot-action-${id}" data-do="context:${id}">Context</button>`
  }
  const sendBtn = $('send-btn-' + id)
  if (sendBtn) {
    const ico = pActive || ptyLive || supportsChatProvider(s) ? 'ArrowUp' : canRun(s) ? 'Play' : 'Copy'
    const lbl = pActive
      ? busy
        ? 'Queue follow-up message'
        : 'Send message'
      : ptyLive
        ? 'Send to this process'
        : supportsChatProvider(s)
          ? 'Start live chat and send'
          : canRun(s)
            ? 'Open terminal with draft'
            : 'Copy draft'
    sendBtn.setAttribute('aria-label', lbl)
    sendBtn.setAttribute('title', lbl)
    sendBtn.innerHTML = I(ico, 16)
  }
}
function hydrateDesktopMedia(rootSid) {
  const scopeEl = rootSid ? $('thread-' + rootSid) : document
  if (!scopeEl) return
  scopeEl.querySelectorAll('figure.stream-media[data-media-id]').forEach((fig) => {
    const sid = fig.dataset.mediaSid
    const mediaId = fig.dataset.mediaId
    const key = sid + ':' + mediaId
    if (mediaUrlCache.has(key) || mediaLoading.has(key)) return
    mediaLoading.add(key)
    call('providerMedia', { sid, mediaId })
      .then((res) => {
        mediaUrlCache.set(key, res?.dataUrl || 'ERR')
      })
      .catch(() => {
        mediaUrlCache.set(key, 'ERR')
      })
      .finally(() => {
        mediaLoading.delete(key)
        updateProviderPaneDOM(sid)
      })
  })
}
const mediaUrlCache = new Map()
const mediaLoading = new Set()

function scheduleProviderUpdate(id) {
  if (providerFeedRaf.has(id)) return
  const raf = requestAnimationFrame(() => {
    providerFeedRaf.delete(id)
    updateProviderPaneDOM(id)
  })
  providerFeedRaf.set(id, raf)
}
api.onProviderEvent?.((ev) => {
  if (!ev?.sid) return
  let rt = providerRuns.get(ev.sid)
  const isNewRun = !rt
  if (!rt) {
    rt = {
      sid: ev.sid,
      source: ev.source || 'antigravity',
      mode: ev.source === 'claude' ? 'stream-json' : 'acp',
      cwd: '',
      status: 'starting',
      statusDetail: 'Starting…',
      active: true,
      queue: [],
      pendingApprovals: [],
      events: [],
    }
    providerRuns.set(ev.sid, rt)
  }
  if (ev.kind === 'status') {
    rt.status = ev.status
    rt.statusDetail = ev.detail || ''
    rt.active = ev.status !== 'stopped' && ev.status !== 'error'
  } else if (ev.kind === 'queue') {
    rt.queue = Array.isArray(ev.queue) ? ev.queue : []
  } else if (ev.kind === 'usage') {
    rt.usage = { used: ev.used, size: ev.size }
  } else if (ev.kind === 'approval_request' || ev.kind === 'approval_resolved') {
    call('providerSnapshot', { sid: ev.sid })
      .then((snap) => {
        if (snap) providerRuns.set(ev.sid, snap)
        render()
      })
      .catch(() => {})
    return
  } else if (ev.kind === 'assistant_delta' || ev.kind === 'thought_delta') {
    const match = ev.messageId
      ? [...rt.events].reverse().find((x) => x.kind === ev.kind && x.messageId === ev.messageId)
      : rt.events[rt.events.length - 1]
    if (match && match.kind === ev.kind && (!ev.messageId || match.messageId === ev.messageId)) {
      match.text = (match.text || '') + ev.text
      match.ts = ev.ts || match.ts
    } else {
      rt.events.push(ev)
    }
  } else {
    rt.events.push(ev)
  }
  if (rt.events.length > 260) rt.events.splice(0, rt.events.length - 260)
  if (isNewRun && !byId(ev.sid)) {
    refresh().catch(() => {})
    return
  }
  scheduleProviderUpdate(ev.sid)
})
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
  const rt = providerRun(s.sid)
  const prov = provenanceLabel(s, d, rt)
  const lastSync = data?.status?.lastSync ? date(data.status.lastSync) : 'Never synced'
  return (
    '<div class="prov-card listbox">' +
    [
      ['Source', name(s)],
      ['Provenance', prov],
      ['Last sync', lastSync],
      ['Origin', d.origin || 'Recall workspace'],
      ['Project', s.project || 'Unassigned'],
      ['Folder', d.folder || '—'],
      ['Model', rt?.model || s.model || 'Not recorded'],
      ['Skills', s.skills.join(', ') || 'Not recorded'],
      ['Input tokens', fmt(s.tokens_in)],
      ['Output tokens', fmt(s.tokens_out)],
      ['Session ID', s.sid],
    ]
      .map(([k, v]) => '<div class="info"><small>' + k + '</small><span class="wrap">' + esc(v) + '</span></div>')
      .join('') +
    '</div>' +
    '<div class="flex tight" style="flex-wrap:wrap">' +
    B('assign:' + s.sid, I('Folder', 14) + 'Assign project', 'ctrl') +
    B('copySid:' + s.sid, I('Copy', 14) + 'Copy ID', 'ctrl') +
    '</div>' +
    `<div><label for="notes-${s.sid}">Session instructions</label><textarea class="field" rows="4" id="notes-${s.sid}">${esc(notes.get(s.sid) ?? d.instructions)}</textarea></div>${B('saveNotes:' + s.sid, 'Save instructions', 'ctrl')}`
  )
}
function readPane(s, m) {
  const from = byId(m.sender)
  return `<section class="pane current" data-pane="${s.sid}"><div class="between panehead">${title(s)}${icon('back:' + s.sid, 'X', 'Back to session')}</div>
 <div class="thread scroll reviewpane"><div class="between"><h3>Incoming handoff</h3><small>${date(m.at)}</small></div>
 ${from ? title(from) : ''}<div class="inbody md-rich">${formatMessage(m.body)}</div></div>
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
    t = terms.get(id),
    rt = providerRun(id)
  const m = d.mail.find((m) => m.id === reviews.get(id))
  if (m) return readPane(s, m)
  const selected = tabs.get(id) || 'Chat',
    isTerm = selected === 'Terminal' && t
  const ptyLive = live(id)
  const pActive = Boolean(rt?.active)
  const running = ptyLive || pActive
  const busy = rt?.status === 'running' || rt?.status === 'starting'
  const g = gitCache.get(id)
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
  const footLabel = pActive
    ? rt.status === 'running'
      ? 'Live Chat · Streaming'
      : rt.status === 'starting'
        ? 'Starting live chat…'
        : rt.status === 'waiting_approval'
          ? 'Waiting for approval'
          : 'Live Chat · ' + base(rt.cwd || d.folder)
    : ptyLive
      ? s.source === 'recall'
        ? 'Local search'
        : base(t.cwd)
      : t
        ? 'Process stopped'
        : fmt(s.messages) + ' messages'
  const sendIco = pActive || ptyLive || supportsChatProvider(s) ? 'ArrowUp' : canRun(s) ? 'Play' : 'Copy'
  const sendLbl = pActive
    ? busy
      ? 'Queue follow-up message'
      : 'Send message'
    : ptyLive
      ? 'Send to this process'
      : supportsChatProvider(s)
        ? 'Start live chat and send'
        : canRun(s)
          ? 'Open terminal with draft'
          : 'Copy draft'
  const draftPlaceholder =
    supportsChatProvider(s) && !ptyLive
      ? 'Message ' + name(s) + '… (/ for skills, Enter to send, Shift+Enter for newline)'
      : running
        ? 'Message ' + name(s) + '… (/ for skills, Enter to send)'
        : 'Draft a message… (/ for skills)'
  const showInterrupt = (pActive && busy) || (ptyLive && !pActive)
  const footActionHTML = showInterrupt
    ? `<button type="button" id="foot-action-${id}" data-do="interrupt:${id}" aria-label="Interrupt active turn" title="Interrupt active turn">${I('OctagonPause', 13)}Interrupt</button>`
    : `<button type="button" id="foot-action-${id}" data-do="context:${id}">Context</button>`
  return `<section class="pane ${active === id ? 'current' : ''}" data-pane="${id}"><div class="between panehead">${title(s)}
 <div class="flex tight"><span id="status-wrap-${id}">${statusPillHTML(s, rt, ptyLive)}</span>${icon('menu:' + id, 'Ellipsis', 'Session options', 17)}</div></div>
 <div class="between tabbar"><div class="tabs flex">${tabsHTML}</div>${icon('removePane:' + id, 'X', 'Hide pane')}</div>
 ${isTerm ? '<div class="slot" id="slot-' + id + '"></div>' : '<div class="thread scroll" id="thread-' + id + '">' + body + '</div>'}
 <div class="activity-bar" id="activity-${id}" ${pActive && busy ? '' : 'hidden'}>${pActive && busy ? `<i class="dot pulse"></i><span class="t-think-text truncate" data-text="${esc(rt?.statusDetail || 'Working…')}">${esc(rt?.statusDetail || 'Working…')}</span>` : ''}</div>
 ${approvalDockHTML(id, rt)}
 <div class="composezone"><div id="skill-picker-slot-${id}">${inlineSkill?.sid === id ? skillPickerHTML(id) : ''}</div>${selected !== 'Inbox' ? link : ''}<div id="queue-wrap-${id}">${queueStripHTML(id, rt, ptyLive)}</div>
 <div class="between footstatus"><span class="activity flex truncate" id="foot-activity-${id}">${I(running ? (pActive ? 'MessagesSquare' : 'SquareTerminal') : 'MessagesSquare', 14)}<span class="truncate">${esc(footLabel)}</span>${g?.isRepo && g.branch ? `<span class="pill branch-pill">${I('GitBranch', 11)}${esc(g.branch)}</span>` : ''}</span>${footActionHTML}</div>
 <div class="compose t-focus-outer"><textarea id="draft-${id}" rows="1" maxlength="16000" aria-label="Draft for ${esc(s.title)}" aria-autocomplete="list" aria-expanded="${inlineSkill?.sid === id ? 'true' : 'false'}" placeholder="${esc(draftPlaceholder)}">${esc(drafts.get(id) || '')}</textarea>
 <div class="flex tight compose-bar">${B('skill:' + id, I('Zap', 14) + '<span class="truncate skill-name">' + esc(skill) + '</span>' + I('ChevronDown', 12), 'row-action', 'Session skills')}<div class="grow"></div>${running ? B('queue:' + id, I('ListTodo', 14) + '<span class="queue-label">Queue</span>', 'row-action', 'Queue follow-up prompt (Ctrl+Shift+Enter)') : ''}${B('share:' + id, I('Forward', 15) + '<span class="ho-label">Hand off</span>', 'transfer', 'Hand off to another session')}
 <button type="button" id="send-btn-${id}" class="send action ${active === id ? '' : 'inactive'}" data-do="send:${id}" aria-label="${esc(sendLbl)}" title="${esc(sendLbl)}">${I(sendIco, 16)}</button></div></div></div></section>`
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
  if (typeof hydrateDesktopMedia === 'function') panes.forEach((sid) => hydrateDesktopMedia(sid))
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
  let activeProviders = {}
  try {
    activeProviders = (await call('providerList')) || {}
  } catch {}
  const valid = panes.filter((id) => state.sessions.some((s) => s.sid === id)).slice(0, size)
  const info = new Map()
  const snaps = new Map()
  let hits = [],
    choices = []
  await Promise.all([
    ...valid.map(async (sid) => {
      const d = await call('session', { sid, offset: offsets.get(sid) || 0 })
      info.set(sid, d)
      if (activeProviders[sid] || providerRuns.has(sid)) {
        try {
          const snap = await call('providerSnapshot', { sid })
          if (snap) snaps.set(sid, snap)
        } catch {}
      }
      if (d.folder && tabs.get(sid) === 'Diff') {
        try {
          gitCache.set(sid, await call('gitInfo', { folder: d.folder }))
        } catch {}
      }
    }),
    // Keep minimal runtime metadata for active non-pane sessions (e.g., started from Remote Control).
    ...Object.keys(activeProviders)
      .filter((sid) => !valid.includes(sid) && !providerRuns.has(sid))
      .map(async (sid) => {
        try {
          const snap = await call('providerSnapshot', { sid })
          if (snap) snaps.set(sid, snap)
        } catch {}
      }),
  ])
  if (page === 'memory') {
    if (query.trim()) hits = await call('search', { query, project: scope, source: tool, role, limit: 30 })
    const all = await call('decisions', { project: scope })
    choices = all.filter((g) =>
      g.items.some((x) => (!tool || x.source === tool) && (!query.trim() || hits.some((h) => h.id === x.id))),
    )
  }
  if (page === 'settings' || valid.some((sid) => snaps.get(sid)?.pendingApprovals?.length || providerRuns.get(sid)?.pendingApprovals?.length)) {
    try {
      autoApproveState = Boolean((await call('providerGetAutoApprove')).autoApprove)
    } catch {}
  }
  if (page === 'settings') {
    try {
      remoteInfo = await call('remoteStatus')
    } catch {}
    try {
      providerHealth = await call('providerHealth', { force: false })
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
  for (const [sid, snap] of snaps) providerRuns.set(sid, snap)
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
      ...[...providerRuns.entries()].filter(([, r]) => r?.active).map(([sid]) => sid),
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
