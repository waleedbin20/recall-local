'use client'
import React, { useEffect, useState } from 'react'
import { Columns2, Menu, Plus, WifiOff, RefreshCw, Sparkles, X } from 'lucide-react'
import { apiFetch } from '@/lib/api'
import { useRecall } from '@/lib/use-recall'
import { cleanTitle, sourceLabel } from '@/lib/utils'
import type { ChatTab, MailItem, MainView, PendingApproval } from '@/lib/types'
import { PairScreen } from './PairScreen'
import { SessionDrawer } from './SessionDrawer'
import { EnvSwitcher } from './EnvSwitcher'
import { ApprovalDock } from './ApprovalDock'
import { ChatFeed } from './ChatFeed'
import { Composer } from './Composer'
import { PreviewPane } from './PreviewPane'
import { PlanReviewModal } from './PlanReviewModal'
import { ApprovalsView, DiffPane, InboxPane, InfoPane, MemoryView } from './SecondaryPanes'
import { HandoffDialog, ImageLightbox, NewSessionDialog } from './Dialogs'

type CompanionTab = Exclude<ChatTab, 'chat'>

export function RecallApp() {
  const rc = useRecall()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [mainView, setMainView] = useState<MainView>('chat')
  const [chatTab, setChatTab] = useState<ChatTab>('chat')
  const [splitOpen, setSplitOpen] = useState(false)
  const [companionTab, setCompanionTab] = useState<CompanionTab>('diff')
  const [theme, setTheme] = useState<'light' | 'dark'>('light')
  const [showNew, setShowNew] = useState(false)
  const [showHandoff, setShowHandoff] = useState(false)
  const [reviewPlan, setReviewPlan] = useState<string | null>(null)
  const [draftAppend, setDraftAppend] = useState<{ seq: number; text: string } | null>(null)
  const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(null)
  const [toast, setToast] = useState('')

  useEffect(() => {
    const cur = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'
    setTheme(cur)
  }, [])

  const showToast = (msg: string) => {
    setToast(msg)
    setTimeout(() => setToast((t) => (t === msg ? '' : t)), 2600)
  }

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark'
    setTheme(next)
    document.documentElement.dataset.theme = next
    try {
      localStorage.setItem('rc.theme', next)
    } catch {}
  }

  const appendToComposer = (text: string) => {
    setDraftAppend((prev) => ({ seq: (prev?.seq || 0) + 1, text }))
    setChatTab('chat')
    showToast('Added comment to draft')
  }

  if (!rc.authed) {
    return <PairScreen expired={rc.authExpired} onPaired={rc.afterPair} />
  }

  if (!rc.state) {
    return (
      <div className="flex h-[100dvh] items-center justify-center bg-[var(--canvas)] px-6">
        <div className="flex items-center gap-3 text-[14.5px] font-medium text-[var(--ink-mute)]">
          <span className="h-4 w-4 rounded-full border-2 border-[var(--accent)] border-r-transparent anim-spin" />
          Connecting to Recall…
        </div>
      </div>
    )
  }

  const cur = rc.state.sessions.find((s) => s.sid === rc.selectedSid) || null
  const rt = rc.detail?.runtime
  const isBusy = rt?.status === 'running' || rt?.status === 'starting'
  const pendingApprovals = Array.isArray(rt?.pendingApprovals) ? rt!.pendingApprovals : []
  const statusLabel =
    rt?.status === 'waiting_approval' || pendingApprovals.length > 0
      ? 'Needs approval'
      : isBusy
        ? rt?.statusDetail || 'Working…'
        : rt?.status === 'error'
          ? 'Error'
          : cur?.running
            ? 'Live'
            : 'Ready'

  const handleSelectSession = async (sid: string) => {
    setMainView('chat')
    setChatTab('chat')
    await rc.openSession(sid, splitOpen && companionTab === 'diff')
  }

  const handleSelectTab = async (t: ChatTab) => {
    setChatTab(t)
    if (!cur) return
    if (t === 'diff') {
      if (rc.detail?.folder) await rc.loadDiff(cur.sid, rc.detail.folder)
      else await rc.loadDetail(cur.sid, true)
    } else if (t === 'preview') {
      await rc.loadDetail(cur.sid, false)
    }
  }

  const handleSelectCompanionTab = async (t: CompanionTab) => {
    setCompanionTab(t)
    if (!cur) return
    if (t === 'diff') {
      if (rc.detail?.folder) await rc.loadDiff(cur.sid, rc.detail.folder)
      else await rc.loadDetail(cur.sid, true)
    } else if (t === 'preview') {
      await rc.loadDetail(cur.sid, false)
    }
  }

  const toggleSplit = async () => {
    const next = !splitOpen
    setSplitOpen(next)
    if (next && cur) {
      setChatTab('chat')
      const targetTab: CompanionTab = chatTab !== 'chat' ? chatTab : companionTab
      setCompanionTab(targetTab)
      if (targetTab === 'diff') {
        if (rc.detail?.folder) await rc.loadDiff(cur.sid, rc.detail.folder)
        else await rc.loadDetail(cur.sid, true)
      } else {
        await rc.loadDetail(cur.sid, false)
      }
    }
  }

  const handleSend = async (text: string) => {
    if (!cur) return
    const res = await apiFetch<{ queued?: boolean; position?: number }>('/api/prompt', {
      method: 'POST',
      body: JSON.stringify({ sid: cur.sid, text, queueIfBusy: true }),
    })
    showToast(res.queued ? `Queued (#${res.position || 1})` : `Sent to ${sourceLabel(cur.source)}`)
    setChatTab('chat')
    await rc.loadDetail(cur.sid)
  }

  const handleStop = async () => {
    if (!cur) return
    await apiFetch('/api/interrupt', { method: 'POST', body: JSON.stringify({ sid: cur.sid }) })
    showToast('Stop requested')
  }

  const handleRemoveQueued = async (index: number) => {
    if (!cur) return
    await apiFetch('/api/queue/remove', { method: 'POST', body: JSON.stringify({ sid: cur.sid, index }) })
    await rc.loadDetail(cur.sid)
  }

  const handleApprove = async (a: PendingApproval, optionId: string) => {
    const sid = a.sid || cur?.sid
    if (!sid) return
    await apiFetch('/api/approval', { method: 'POST', body: JSON.stringify({ sid, id: a.id, optionId }) })
    showToast('Response sent')
    await rc.refreshState()
  }

  const handleToggleAutoApprove = async () => {
    const next = !rc.state!.autoApprove
    const res = await apiFetch<{ autoApprove: boolean }>('/api/auto-approve', {
      method: 'POST',
      body: JSON.stringify({ enabled: next }),
    })
    rc.setState((prev) => (prev ? { ...prev, autoApprove: Boolean(res.autoApprove) } : prev))
    showToast(res.autoApprove ? 'Auto-approve ON' : 'Auto-approve OFF')
  }

  const handleToggleAlerts = async () => {
    const result = await rc.toggleAlerts()
    if (result === 'on') showToast('Signal-only alerts ON')
    else if (result === 'off') showToast('Alerts OFF')
    else if (result === 'denied') showToast('Notifications blocked by browser')
    else showToast('Notifications unavailable')
  }

  const handleReconnect = () => {
    if (rc.tunnelState === 'reconnecting' || rc.tunnelState === 'error') {
      apiFetch('/api/tunnel/reconnect', { method: 'POST' }).catch(() => {})
    }
    rc.reconnect()
  }

  const handleSync = async () => {
    await apiFetch('/api/sync', { method: 'POST' })
    showToast('Syncing…')
    setTimeout(() => rc.refreshState(), 1200)
  }

  const handleCreate = async (opts: { source: string; folder: string; title: string; refSid: string; worktree: boolean }) => {
    const r = await apiFetch<{ sid: string }>('/api/create', { method: 'POST', body: JSON.stringify(opts) })
    showToast('New session started')
    await rc.refreshState()
    await handleSelectSession(r.sid)
  }

  const handleHandoff = async (opts: { target: string; body: string; direct: boolean }) => {
    if (!cur) return
    await apiFetch('/api/handoff', {
      method: 'POST',
      body: JSON.stringify({ sid: cur.sid, target: opts.target, body: opts.body, direct: opts.direct }),
    })
    showToast(opts.direct ? 'Sent directly' : 'Delivered to inbox')
    await rc.refreshState()
  }

  const handleSendMail = async (m: MailItem) => {
    if (!cur) return
    await apiFetch('/api/seen', { method: 'POST', body: JSON.stringify({ sid: cur.sid, id: m.id }) })
    await apiFetch('/api/prompt', { method: 'POST', body: JSON.stringify({ sid: cur.sid, text: m.body }) })
    setChatTab('chat')
    showToast(`Sent to ${sourceLabel(cur.source)}`)
    await rc.loadDetail(cur.sid)
  }

  const handleMarkSeen = async (id: number) => {
    if (!cur) return
    await apiFetch('/api/seen', { method: 'POST', body: JSON.stringify({ sid: cur.sid, id }) })
    await rc.refreshState()
  }

  const handleSearch = (q: string) =>
    apiFetch<Array<{ sid: string; source: string; project?: string; at?: string; body: string }>>(
      `/api/search?q=${encodeURIComponent(q)}`,
    )

  const showConnBanner = rc.connLost || rc.tunnelState === 'reconnecting'

  const renderSecondary = (tab: CompanionTab) => {
    if (!cur || !rc.detail) return null
    if (tab === 'preview') {
      return (
        <PreviewPane
          sid={cur.sid}
          detail={rc.detail}
          onRefresh={async () => { await rc.loadDetail(cur.sid, false) }}
          onPreviewChange={(pv) => rc.setDetail((prev) => (prev ? { ...prev, preview: pv } : prev))}
        />
      )
    }
    if (tab === 'diff') {
      return <DiffPane diff={rc.diff} onAddComment={appendToComposer} />
    }
    if (tab === 'inbox') {
      return <InboxPane mail={rc.detail.mail || []} onSendMail={handleSendMail} onMarkSeen={handleMarkSeen} />
    }
    return <InfoPane session={cur} detail={rc.detail} globalLastSync={rc.state?.lastSync} />
  }

  return (
    <div className="flex h-[100dvh] w-full overflow-hidden bg-[var(--canvas)]">
      <SessionDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        state={rc.state}
        selectedSid={rc.selectedSid}
        mainView={mainView}
        theme={theme}
        alertsEnabled={rc.alertsEnabled}
        alertsSupported={rc.alertsSupported}
        alertsPermission={rc.alertsPermission}
        hideDesktopSidebar={splitOpen}
        onSelectSession={handleSelectSession}
        onSelectView={setMainView}
        onNewSession={() => setShowNew(true)}
        onToggleTheme={toggleTheme}
        onToggleAutoApprove={handleToggleAutoApprove}
        onToggleAlerts={handleToggleAlerts}
        onSync={handleSync}
      />

      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top bar */}
        <header className="safe-top flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[var(--line-soft)] bg-[var(--surface-glass)] px-3 backdrop-blur-md md:px-4">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open sessions menu"
              className={`focus-ring grid h-10 w-10 shrink-0 place-items-center rounded-xl text-[var(--ink)] hover:bg-[var(--well)] ${
                splitOpen ? 'min-[1240px]:hidden' : 'md:hidden'
              }`}
            >
              <Menu className="h-5 w-5" />
            </button>

            {mainView === 'chat' && cur ? (
              <div className="min-w-0 flex-1">
                <div className="truncate text-[15px] font-semibold tracking-tight text-[var(--ink)]">
                  {cleanTitle(cur.title)}
                </div>
                <div className="flex items-center gap-1.5 text-[11.5px] text-[var(--ink-faint)]">
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      isBusy
                        ? 'bg-[var(--accent)] anim-pulse-dot'
                        : rt?.status === 'waiting_approval' || pendingApprovals.length > 0
                          ? 'bg-[var(--amber)]'
                          : cur.running
                            ? 'bg-[var(--green)]'
                            : 'bg-[var(--ink-faint)]'
                    }`}
                  />
                  <span>{sourceLabel(cur.source)}</span>
                  <span>·</span>
                  <span className={isBusy ? 'think-shimmer font-medium' : ''}>{statusLabel}</span>
                </div>
              </div>
            ) : (
              <div className="text-[15.5px] font-semibold tracking-tight text-[var(--ink)]">
                {mainView === 'approvals' ? 'Approvals' : mainView === 'memory' ? 'Memory' : 'Recall'}
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <EnvSwitcher
              connected={rc.connected}
              tunnelState={rc.tunnelState}
              autoApprove={rc.state.autoApprove}
              onReconnect={handleReconnect}
              onSync={handleSync}
              onToggleAutoApprove={handleToggleAutoApprove}
            />
            {mainView === 'chat' && cur ? (
              <button
                type="button"
                onClick={toggleSplit}
                aria-pressed={splitOpen}
                aria-label={splitOpen ? 'Exit split view' : 'Open split view'}
                className={`focus-ring hidden h-9 items-center gap-1.5 rounded-xl px-2.5 text-[12px] font-medium min-[960px]:inline-flex ${
                  splitOpen
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent-border)]'
                    : 'text-[var(--ink-mute)] hover:bg-[var(--well)] hover:text-[var(--ink)]'
                }`}
              >
                <Columns2 className="h-4 w-4" />
                <span>Split</span>
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setShowNew(true)}
              aria-label="New session"
              className="focus-ring grid h-10 w-10 place-items-center rounded-xl text-[var(--ink)] hover:bg-[var(--well)]"
            >
              <Plus className="h-5 w-5" />
            </button>
          </div>
        </header>

        {/* Honest connection / tunnel recovery banner */}
        {showConnBanner ? (
          <div
            role="status"
            className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--amber)]/25 bg-[var(--amber-soft)] px-4 py-2 text-[12.5px] font-medium text-[var(--amber)]"
          >
            <span className="flex items-center gap-2">
              <WifiOff className="h-3.5 w-3.5 shrink-0" />
              {rc.tunnelState === 'reconnecting'
                ? 'Cloudflare tunnel reconnecting…'
                : 'Connection paused — reconnecting…'}
            </span>
            <button
              type="button"
              onClick={handleReconnect}
              className="focus-ring inline-flex items-center gap-1 rounded-lg bg-[var(--surface)] px-2.5 py-1 text-[12px] font-semibold text-[var(--ink)]"
            >
              <RefreshCw className="h-3 w-3" /> Retry
            </button>
          </div>
        ) : null}

        {/* Single-column tab bar (hidden when Split View owns the companion pane on >= 960px) */}
        {mainView === 'chat' && cur ? (
          <div className={`no-scrollbar flex shrink-0 items-center gap-1 overflow-x-auto border-b border-[var(--line-soft)] bg-[var(--canvas)] px-3 py-1.5 md:px-6 ${splitOpen ? 'min-[960px]:hidden' : ''}`}>
            <div className="mx-auto flex w-full max-w-[760px] items-center gap-1">
              {(['chat', 'preview', 'diff', 'inbox', 'info'] as ChatTab[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => handleSelectTab(t)}
                  className={`focus-ring relative min-h-[32px] shrink-0 rounded-full px-3 text-[12.5px] font-medium capitalize transition-colors ${
                    chatTab === t
                      ? 'bg-[var(--ink)] text-[var(--canvas)]'
                      : 'text-[var(--ink-mute)] hover:bg-[var(--well)] hover:text-[var(--ink)]'
                  }`}
                >
                  {t}
                  {t === 'preview' && rc.detail?.preview?.reachable ? (
                    <span className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-[var(--green)] align-middle" />
                  ) : null}
                  {t === 'inbox' && cur.unread ? (
                    <span className="ml-1 text-[11px] tabular-nums opacity-80">({cur.unread})</span>
                  ) : null}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {/* Main Content */}
        {mainView === 'approvals' ? (
          <ApprovalsView approvals={rc.state.approvals || []} onApprove={handleApprove} />
        ) : mainView === 'memory' ? (
          <MemoryView onSearch={handleSearch} onOpenSession={handleSelectSession} />
        ) : cur && rc.detail ? (
          <div className="flex min-h-0 flex-1 overflow-hidden">
            {/* Primary Chat column (always visible in Split View on >= 960px, or when chatTab === 'chat') */}
            <div className={`flex min-w-0 flex-1 flex-col overflow-hidden ${chatTab !== 'chat' ? (splitOpen ? 'hidden min-[960px]:flex' : 'hidden') : 'flex'}`}>
              <ChatFeed
                session={cur}
                detail={rc.detail}
                onZoomImage={(src, alt) => setLightbox({ src, alt })}
                onReviewPlan={(text) => setReviewPlan(text)}
              />
              <ApprovalDock approvals={pendingApprovals} onApprove={handleApprove} />
              <Composer
                sourceName={sourceLabel(cur.source)}
                busy={isBusy}
                queue={rt?.queue || []}
                skills={rc.skills}
                draftAppend={draftAppend}
                onSend={handleSend}
                onStop={handleStop}
                onRemoveQueued={handleRemoveQueued}
                onHandoff={() => setShowHandoff(true)}
              />
            </div>

            {/* Single-column secondary view */}
            {chatTab !== 'chat' ? (
              <div className={`flex min-w-0 flex-1 flex-col overflow-hidden ${splitOpen ? 'min-[960px]:hidden' : ''}`}>
                {renderSecondary(chatTab)}
              </div>
            ) : null}

            {/* Adaptive Split Workspace companion pane (open foldables & tablets >= 960px) */}
            {splitOpen ? (
              <aside
                aria-label="Companion review pane"
                data-split-pane="true"
                className="hidden min-w-[340px] w-[46%] max-w-[600px] shrink-0 flex-col overflow-hidden border-l border-[var(--line)] bg-[var(--canvas)] min-[960px]:flex"
              >
                <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--line-soft)] px-3 py-1.5">
                  <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                    {(['diff', 'preview', 'inbox', 'info'] as CompanionTab[]).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => handleSelectCompanionTab(t)}
                        className={`focus-ring min-h-[30px] shrink-0 rounded-full px-2.5 text-[12px] font-medium capitalize ${
                          companionTab === t
                            ? 'bg-[var(--ink)] text-[var(--canvas)]'
                            : 'text-[var(--ink-mute)] hover:bg-[var(--well)] hover:text-[var(--ink)]'
                        }`}
                      >
                        {t}
                        {t === 'preview' && rc.detail?.preview?.reachable ? (
                          <span className="ml-1 inline-block h-1.5 w-1.5 rounded-full bg-[var(--green)] align-middle" />
                        ) : null}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => setSplitOpen(false)}
                    aria-label="Close split pane"
                    className="focus-ring grid h-7 w-7 shrink-0 place-items-center rounded-lg text-[var(--ink-mute)] hover:bg-[var(--well)]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                {renderSecondary(companionTab)}
              </aside>
            ) : null}
          </div>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
            <div className="mb-4 grid h-12 w-12 place-items-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <Sparkles className="h-6 w-6" />
            </div>
            <h1 className="text-[22px] font-semibold tracking-tight text-[var(--ink)]">
              Your sessions, anywhere.
            </h1>
            <p className="mt-1.5 max-w-[320px] text-[14px] text-[var(--ink-mute)]">
              Pick a conversation from the menu or start a fresh Claude or Antigravity session.
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2.5">
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                className="focus-ring min-h-[44px] rounded-xl border border-[var(--line)] bg-[var(--surface)] px-4 text-[14px] font-medium text-[var(--ink)] md:hidden"
              >
                Browse chats
              </button>
              <button
                type="button"
                onClick={() => setShowNew(true)}
                className="focus-ring inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--accent)] px-5 text-[14px] font-semibold text-[var(--accent-ink)]"
              >
                <Plus className="h-4 w-4" /> New chat
              </button>
            </div>
          </div>
        )}
      </main>

      {showNew ? <NewSessionDialog state={rc.state} onClose={() => setShowNew(false)} onCreate={handleCreate} /> : null}
      {showHandoff && cur ? (
        <HandoffDialog state={rc.state} fromSid={cur.sid} onClose={() => setShowHandoff(false)} onSend={handleHandoff} />
      ) : null}
      {reviewPlan !== null ? (
        <PlanReviewModal
          text={reviewPlan}
          title={cur ? cleanTitle(cur.title) : 'Plan Review'}
          onClose={() => setReviewPlan(null)}
          onSubmitComments={appendToComposer}
        />
      ) : null}
      {lightbox ? <ImageLightbox src={lightbox.src} alt={lightbox.alt} onClose={() => setLightbox(null)} /> : null}

      {toast ? (
        <div
          role="status"
          aria-live="polite"
          className="anim-enter fixed top-16 left-1/2 z-50 -translate-x-1/2 rounded-full bg-[var(--ink)] px-4 py-2 text-[13px] font-medium text-[var(--canvas)] shadow-[var(--shadow-sm)]"
        >
          {toast}
        </div>
      ) : null}
    </div>
  )
}
