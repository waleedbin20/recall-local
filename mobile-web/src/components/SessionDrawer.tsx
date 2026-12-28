'use client'
import React, { useMemo, useState } from 'react'
import {
  Bell,
  BellOff,
  CheckSquare,
  MessageSquare,
  Moon,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Sun,
  X,
} from 'lucide-react'
import { baseName, cleanTitle, getRunState, pendingApprovalCount, relSync, runStateLabel, shortTime, sourceBadge } from '@/lib/utils'
import type { MainView, RemoteState, SessionSummary } from '@/lib/types'

export function SessionDrawer({
  open,
  onClose,
  state,
  selectedSid,
  mainView,
  theme,
  alertsEnabled,
  alertsSupported,
  alertsPermission,
  hideDesktopSidebar,
  onSelectSession,
  onSelectView,
  onNewSession,
  onToggleTheme,
  onToggleAutoApprove,
  onToggleAlerts,
  onSync,
}: {
  open: boolean
  onClose: () => void
  state: RemoteState
  selectedSid: string
  mainView: MainView
  theme: 'light' | 'dark'
  alertsEnabled: boolean
  alertsSupported: boolean
  alertsPermission: NotificationPermission
  hideDesktopSidebar?: boolean
  onSelectSession: (sid: string) => void
  onSelectView: (v: MainView) => void
  onNewSession: () => void
  onToggleTheme: () => void
  onToggleAutoApprove: () => void
  onToggleAlerts: () => void
  onSync: () => void
}) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | 'needs_you' | 'live' | 'pinned'>('all')
  const [project, setProject] = useState('')

  const appCount = state.approvals?.length || 0
  const projects = state.projects || state.pins || []

  const needsYouTotal = useMemo(
    () => state.sessions.filter((s) => !s.archived && getRunState(s) === 'needs_you').length,
    [state.sessions],
  )

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = state.sessions.filter((s) => {
      if (s.archived) return false
      if (s.subagent && !s.pinned && !s.running) return false
      if (project && s.project !== project) return false
      const rs = getRunState(s)
      if (filter === 'needs_you' && rs !== 'needs_you') return false
      if (filter === 'live' && !s.running && rs !== 'working') return false
      if (filter === 'pinned' && !s.pinned) return false
      if (q && !(cleanTitle(s.title) + ' ' + s.source + ' ' + (s.project || '')).toLowerCase().includes(q)) return false
      return true
    })
    return {
      needsYou: list.filter((s) => getRunState(s) === 'needs_you'),
      pinned: list.filter((s) => s.pinned && getRunState(s) !== 'needs_you'),
      working: list.filter((s) => !s.pinned && getRunState(s) === 'working'),
      live: list.filter((s) => !s.pinned && getRunState(s) === 'ready'),
      recent: list.filter((s) => !s.pinned && getRunState(s) === 'idle').slice(0, 80),
    }
  }, [state.sessions, query, filter, project])

  const renderRow = (s: SessionSummary) => {
    const isSel = mainView === 'chat' && s.sid === selectedSid
    const pending = pendingApprovalCount(s)
    const rs = getRunState(s)

    return (
      <button
        key={s.sid}
        type="button"
        onClick={() => {
          onSelectSession(s.sid)
          onClose()
        }}
        className={`focus-ring flex w-full min-h-[52px] items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors ${
          isSel ? 'bg-[var(--surface)] shadow-[var(--shadow-xs)] border border-[var(--line)]' : 'border border-transparent hover:bg-[var(--surface)]/60'
        }`}
      >
        <span
          className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[10.5px] font-bold ${
            s.source === 'claude'
              ? 'bg-[#fdf0eb] text-[#b5471e] dark:bg-[#33231d]'
              : s.source === 'antigravity'
                ? 'bg-[#edf0ff] text-[#3452c7] dark:bg-[#1d2338]'
                : 'bg-[var(--accent-soft)] text-[var(--accent)]'
          }`}
        >
          {sourceBadge(s.source)}
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13.5px] font-medium text-[var(--ink)]">{cleanTitle(s.title)}</div>
          <div className="flex items-center gap-1.5 truncate text-[11.5px] text-[var(--ink-faint)]">
            {s.pinned ? <span className="text-[var(--accent)]" aria-label="Pinned">★</span> : null}
            <span className="truncate">{baseName(s.project) || s.source}</span>
            {rs !== 'idle' ? <span className="sr-only">· {runStateLabel(rs)}</span> : null}
          </div>
        </div>
        {rs === 'needs_you' ? (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--amber-soft)] px-2 py-0.5 text-[10.5px] font-semibold tabular-nums text-[var(--amber)]">
            <ShieldAlert className="h-3 w-3" aria-hidden="true" />
            {pending > 0 ? pending : '!'}
          </span>
        ) : rs === 'working' ? (
          <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--accent)] anim-pulse-dot" aria-label="Working" />
        ) : rs === 'ready' ? (
          <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--green)]" aria-label="Ready" />
        ) : (
          <span className="shrink-0 text-[11px] tabular-nums text-[var(--ink-faint)]">{shortTime(s.at)}</span>
        )}
      </button>
    )
  }

  const content = (
    <div className="flex h-full w-full flex-col bg-[var(--side)]">
      {/* Drawer Header */}
      <div className="safe-top flex items-center justify-between gap-2 px-3.5 pt-3 pb-2">
        <div className="flex items-center gap-2">
          <span className="grid h-7 w-7 place-items-center rounded-lg bg-[var(--accent)] text-[var(--accent-ink)]">
            <svg width="14" height="14" viewBox="0 0 32 32" fill="none" aria-hidden="true">
              <path d="M3 20V11Q3 8 6 6L13 2Q16 0 19 2L28 7L22 11L16 7L9 11V23Z" fill="currentColor" />
              <path d="M12 29V15L17 12L23 15L17 18V26Z" fill="currentColor" opacity=".75" />
            </svg>
          </span>
          <span className="text-[15.5px] font-semibold tracking-tight text-[var(--ink)]">Recall</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              onNewSession()
              onClose()
            }}
            aria-label="New session"
            className="focus-ring grid h-9 w-9 place-items-center rounded-xl text-[var(--ink)] hover:bg-[var(--surface)]"
          >
            <Plus className="h-4.5 w-4.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sidebar"
            className={`focus-ring grid h-9 w-9 place-items-center rounded-xl text-[var(--ink-mute)] hover:bg-[var(--surface)] ${hideDesktopSidebar ? 'min-[1240px]:hidden' : 'md:hidden'}`}
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>
      </div>

      {/* Primary views */}
      <div className="flex gap-1 px-3 pb-2">
        {([
          ['chat', 'Chats', MessageSquare, 0],
          ['approvals', 'Approvals', CheckSquare, appCount],
          ['memory', 'Memory', Search, 0],
        ] as const).map(([id, label, Icon, badge]) => (
          <button
            key={id}
            type="button"
            onClick={() => {
              onSelectView(id)
              onClose()
            }}
            className={`focus-ring relative flex flex-1 min-h-[34px] items-center justify-center gap-1.5 rounded-lg text-[12px] font-medium ${
              mainView === id
                ? 'bg-[var(--surface)] text-[var(--ink)] shadow-[var(--shadow-xs)]'
                : 'text-[var(--ink-mute)] hover:bg-[var(--surface)]/50'
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            <span>{label}</span>
            {badge > 0 ? (
              <span className="rounded-full bg-[var(--amber)] px-1.5 text-[10px] font-bold text-[#1f1606] tabular-nums">
                {badge}
              </span>
            ) : null}
          </button>
        ))}
      </div>

      {/* Search + filter */}
      <div className="space-y-2 px-3 pb-2">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ink-faint)]" />
          <input
            type="search"
            name="session-search"
            aria-label="Search sessions"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search sessions…"
            className="focus-ring w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] py-2 pr-3 pl-8.5 text-[14px] text-[var(--ink)] placeholder:text-[var(--ink-faint)]"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {([
            ['all', 'All', 0],
            ['needs_you', 'Needs you', needsYouTotal],
            ['live', 'Live', 0],
            ['pinned', 'Pinned', 0],
          ] as const).map(([k, label, count]) => (
            <button
              key={k}
              type="button"
              onClick={() => setFilter(k)}
              className={`focus-ring inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-medium ${
                filter === k
                  ? 'bg-[var(--ink)] text-[var(--canvas)]'
                  : 'bg-[var(--surface)] text-[var(--ink-mute)] border border-[var(--line)]'
              }`}
            >
              <span>{label}</span>
              {count > 0 ? (
                <span className={`rounded-full px-1.5 text-[10px] font-bold tabular-nums ${filter === k ? 'bg-[var(--amber)] text-[#1f1606]' : 'bg-[var(--amber-soft)] text-[var(--amber)]'}`}>
                  {count}
                </span>
              ) : null}
            </button>
          ))}
          {projects.length > 0 ? (
            <select
              name="session-project-filter"
              value={project}
              onChange={(e) => setProject(e.target.value)}
              aria-label="Filter by project"
              className="focus-ring ml-auto min-w-0 max-w-[125px] truncate rounded-full border border-[var(--line)] bg-[var(--surface)] px-2 py-1 text-[11.5px] text-[var(--ink-mute)]"
            >
              <option value="">All projects</option>
              {projects.map((p) => (
                <option key={p} value={p}>
                  {baseName(p)}
                </option>
              ))}
            </select>
          ) : null}
        </div>
      </div>

      {/* Quiet Home Session List (Needs you -> Pinned -> Working -> Ready -> Recent) */}
      <div className="thin-scroll flex-1 overflow-y-auto px-2.5 pb-3 space-y-3">
        {groups.needsYou.length > 0 ? (
          <div>
            <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--amber)]">
              Needs you · {groups.needsYou.length}
            </div>
            <div className="space-y-0.5">{groups.needsYou.map(renderRow)}</div>
          </div>
        ) : null}
        {groups.pinned.length > 0 ? (
          <div>
            <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-faint)]">
              Pinned · {groups.pinned.length}
            </div>
            <div className="space-y-0.5">{groups.pinned.map(renderRow)}</div>
          </div>
        ) : null}
        {groups.working.length > 0 ? (
          <div>
            <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--accent)]">
              Working · {groups.working.length}
            </div>
            <div className="space-y-0.5">{groups.working.map(renderRow)}</div>
          </div>
        ) : null}
        {groups.live.length > 0 ? (
          <div>
            <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-faint)]">
              Ready · {groups.live.length}
            </div>
            <div className="space-y-0.5">{groups.live.map(renderRow)}</div>
          </div>
        ) : null}
        <div>
          <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-faint)]">
            Recent
          </div>
          {groups.recent.length > 0 ? (
            <div className="space-y-0.5">{groups.recent.map(renderRow)}</div>
          ) : (
            <p className="px-2 py-4 text-[12.5px] text-[var(--ink-faint)]">No matching sessions.</p>
          )}
        </div>
      </div>

      {/* Footer */}
      <div className="safe-bottom border-t border-[var(--line)] px-3 py-2.5 space-y-2">
        <div className="flex items-center justify-between gap-1.5">
          <button
            type="button"
            onClick={onToggleAutoApprove}
            className={`focus-ring inline-flex min-h-[34px] items-center gap-1 rounded-full px-2.5 text-[11.5px] font-medium ${
              state.autoApprove
                ? 'bg-[var(--green-soft)] text-[var(--green)]'
                : 'border border-[var(--line)] bg-[var(--surface)] text-[var(--ink-mute)]'
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            {state.autoApprove ? 'Auto ON' : 'Auto OFF'}
          </button>
          <div className="flex items-center gap-1">
            {alertsSupported ? (
              <button
                type="button"
                onClick={onToggleAlerts}
                aria-label={alertsEnabled ? 'Disable signal-only alerts' : 'Enable signal-only alerts'}
                title={
                  alertsPermission === 'denied'
                    ? 'Notifications blocked by browser settings'
                    : alertsEnabled
                      ? 'Alerts ON — only when finished or blocked'
                      : 'Enable alerts for finished or blocked turns'
                }
                className={`focus-ring grid h-8 w-8 place-items-center rounded-lg ${
                  alertsEnabled
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-[var(--ink-mute)] hover:bg-[var(--surface)]'
                }`}
              >
                {alertsEnabled ? <Bell className="h-3.5 w-3.5" /> : <BellOff className="h-3.5 w-3.5" />}
              </button>
            ) : null}
            <button
              type="button"
              onClick={onSync}
              aria-label="Sync sessions"
              className="focus-ring grid h-8 w-8 place-items-center rounded-lg text-[var(--ink-mute)] hover:bg-[var(--surface)]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label="Toggle theme"
              className="focus-ring grid h-8 w-8 place-items-center rounded-lg text-[var(--ink-mute)] hover:bg-[var(--surface)]"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </div>
        <div className="flex items-center justify-between text-[11px] text-[var(--ink-faint)]">
          <span>{relSync(state.lastSync)}</span>
          <span>
            AG {state.providers?.antigravity?.installed ? '●' : '○'} · CL{' '}
            {state.providers?.claude?.loggedIn ? '●' : '○'}
          </span>
        </div>
      </div>
    </div>
  )

  return (
    <>
      {/* Desktop persistent sidebar (auto-tucked during compact split view so panes stay roomy) */}
      <aside className={`${hideDesktopSidebar ? 'hidden min-[1240px]:block' : 'hidden md:block'} h-full w-[278px] shrink-0 border-r border-[var(--line)]`}>
        {content}
      </aside>

      {/* Slide-over drawer */}
      {open ? (
        <div className={`fixed inset-0 z-40 flex ${hideDesktopSidebar ? 'min-[1240px]:hidden' : 'md:hidden'}`} role="dialog" aria-modal="true" aria-label="Sessions">
          <button
            type="button"
            aria-label="Close drawer"
            onClick={onClose}
            className="fixed inset-0 bg-black/35 backdrop-blur-[2px]"
          />
          <aside className="anim-drawer relative z-10 h-full w-[min(86vw,320px)] border-r border-[var(--line)] shadow-[var(--shadow-lg)]">
            {content}
          </aside>
        </div>
      ) : null}
    </>
  )
}
