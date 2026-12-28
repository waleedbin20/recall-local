'use client'
import React, { useState } from 'react'
import { Check, Copy, Maximize2, MessageSquarePlus, Minimize2, Search } from 'lucide-react'
import { Markdown } from '@/lib/markdown'
import { baseName, cleanTitle, provenanceLabel, relSync, shortTime, sourceLabel } from '@/lib/utils'
import type { GitDiffInfo, MailItem, PendingApproval, SearchHit, SessionDetail, SessionSummary } from '@/lib/types'

interface DiffRow {
  key: number
  kind: 'meta' | 'hunk' | 'add' | 'del' | 'ctx'
  file: string
  oldLine: number | null
  newLine: number | null
  text: string
}

function parseDiffLines(raw: string): DiffRow[] {
  const rows: DiffRow[] = []
  let file = ''
  let oldNo = 0
  let newNo = 0
  raw.split('\n').forEach((line, idx) => {
    if (line.startsWith('diff --git ')) {
      const m = / b\/(.+)$/.exec(line)
      if (m) file = m[1]
      rows.push({ key: idx, kind: 'meta', file, oldLine: null, newLine: null, text: line })
    } else if (line.startsWith('+++ ')) {
      const p = line.slice(4).trim()
      if (p && p !== '/dev/null') file = p.replace(/^b\//, '')
      rows.push({ key: idx, kind: 'meta', file, oldLine: null, newLine: null, text: line })
    } else if (line.startsWith('--- ') || line.startsWith('index ') || line.startsWith('new file') || line.startsWith('deleted file')) {
      rows.push({ key: idx, kind: 'meta', file, oldLine: null, newLine: null, text: line })
    } else if (line.startsWith('@@')) {
      const m = /@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
      if (m) {
        oldNo = Number(m[1])
        newNo = Number(m[2])
      }
      rows.push({ key: idx, kind: 'hunk', file, oldLine: null, newLine: null, text: line })
    } else if (line.startsWith('+')) {
      rows.push({ key: idx, kind: 'add', file, oldLine: null, newLine: newNo++, text: line })
    } else if (line.startsWith('-')) {
      rows.push({ key: idx, kind: 'del', file, oldLine: oldNo++, newLine: null, text: line })
    } else {
      rows.push({ key: idx, kind: 'ctx', file, oldLine: oldNo ? oldNo++ : null, newLine: newNo ? newNo++ : null, text: line })
    }
  })
  return rows
}

export function DiffPane({
  diff,
  onAddComment,
}: {
  diff: GitDiffInfo | null
  onAddComment?: (formatted: string) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const [activeRowKey, setActiveRowKey] = useState<number | null>(null)
  const [commentText, setCommentText] = useState('')
  const [fileFilter, setFileFilter] = useState('')

  if (!diff) {
    return (
      <div className="flex flex-1 items-center justify-center p-8 text-[13.5px] text-[var(--ink-mute)]">
        Loading git status…
      </div>
    )
  }

  const allRows = diff.diff ? parseDiffLines(diff.diff) : []
  const rows = fileFilter ? allRows.filter((r) => !r.file || r.file === fileFilter) : allRows

  const submitComment = (r: DiffRow) => {
    const clean = commentText.trim()
    if (!clean || !onAddComment) return
    const loc = `${r.file || 'diff'}:${r.newLine ?? r.oldLine ?? '?'}`
    onAddComment(`> Review on \`${loc}\`: \`${r.text.slice(0, 120)}\`\n${clean}`)
    setActiveRowKey(null)
    setCommentText('')
  }

  const shell = (
    <div className="thin-scroll flex-1 overflow-y-auto px-4 py-4 md:px-5">
      <div className="mx-auto max-w-[820px] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[12px] font-medium text-[var(--accent)]">
              {diff.branch || 'HEAD'}
            </span>
            <span className="text-[12.5px] tabular-nums text-[var(--ink-mute)]">
              {diff.files?.length || 0} changed
            </span>
          </div>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-label={expanded ? 'Exit full screen diff' : 'Expand diff full screen'}
            className="focus-ring inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 text-[12px] font-medium text-[var(--ink-mute)] hover:text-[var(--ink)]"
          >
            {expanded ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            {expanded ? 'Collapse' : 'Full screen'}
          </button>
        </div>

        {diff.files?.length ? (
          <div className="flex flex-wrap gap-1.5">
            {diff.files.length > 1 ? (
              <button
                type="button"
                onClick={() => setFileFilter('')}
                className={`focus-ring rounded-full px-2.5 py-1 text-[11.5px] font-medium ${
                  !fileFilter ? 'bg-[var(--ink)] text-[var(--canvas)]' : 'border border-[var(--line)] bg-[var(--surface)] text-[var(--ink-mute)]'
                }`}
              >
                All files
              </button>
            ) : null}
            {diff.files.map((f) => (
              <button
                key={f.path}
                type="button"
                onClick={() => setFileFilter(fileFilter === f.path ? '' : f.path)}
                className={`focus-ring inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-mono text-[11.5px] ${
                  fileFilter === f.path
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent-border)]'
                    : 'border border-[var(--line)] bg-[var(--surface)] text-[var(--ink-mute)]'
                }`}
              >
                <span className="font-semibold text-[var(--accent)]">{f.status}</span>
                <span className="max-w-[180px] truncate">{f.path}</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-6 text-center text-[13.5px] text-[var(--ink-mute)]">
            Working tree clean.
          </p>
        )}

        {rows.length > 0 ? (
          <div className="overflow-x-auto rounded-xl border border-[var(--line)] bg-[var(--surface)] font-mono text-[11.5px] leading-relaxed">
            {onAddComment ? (
              <div className="border-b border-[var(--line-soft)] bg-[var(--well)]/60 px-3 py-1.5 font-sans text-[11.5px] text-[var(--ink-faint)]">
                Tap any diff line to attach an inline comment to your reply.
              </div>
            ) : null}
            {rows.map((r) => {
              const isCode = r.kind === 'add' || r.kind === 'del' || r.kind === 'ctx'
              const rowCls =
                r.kind === 'add'
                  ? 'bg-[var(--green-soft)]/70 text-[var(--green)]'
                  : r.kind === 'del'
                    ? 'bg-[var(--red-soft)]/75 text-[var(--red)]'
                    : r.kind === 'hunk'
                      ? 'bg-[var(--accent-soft)]/60 text-[var(--accent)] font-semibold'
                      : r.kind === 'meta'
                        ? 'bg-[var(--well)] text-[var(--ink-faint)] font-semibold'
                        : 'text-[var(--ink-mute)]'
              const lineNum = r.newLine ?? r.oldLine
              const isCommenting = activeRowKey === r.key
              return (
                <div key={r.key} className="border-b border-[var(--line-soft)]/50 last:border-b-0">
                  <div className={`flex items-start gap-2 px-2 py-0.5 ${rowCls}`}>
                    <span className="w-8 shrink-0 select-none text-right tabular-nums opacity-60">
                      {lineNum ?? ''}
                    </span>
                    <span className="min-w-0 flex-1 overflow-x-auto whitespace-pre pr-2">{r.text || ' '}</span>
                    {isCode && onAddComment ? (
                      <button
                        type="button"
                        onClick={() => {
                          setActiveRowKey(isCommenting ? null : r.key)
                          setCommentText('')
                        }}
                        aria-label={`Comment on line ${lineNum ?? ''}`}
                        className="focus-ring grid h-6 w-6 shrink-0 place-items-center rounded text-[var(--ink-faint)] opacity-70 hover:bg-[var(--surface)] hover:text-[var(--accent)] hover:opacity-100"
                      >
                        <MessageSquarePlus className="h-3.5 w-3.5" />
                      </button>
                    ) : null}
                  </div>
                  {isCommenting ? (
                    <div className="space-y-2 border-t border-[var(--line)] bg-[var(--well)] p-2.5 font-sans">
                      <input
                        id={`diff-comment-${r.key}`}
                        name={`diff-comment-${r.key}`}
                        aria-label={`Inline comment for ${r.file || 'diff'} line ${lineNum ?? ''}`}
                        type="text"
                        value={commentText}
                        onChange={(e) => setCommentText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault()
                            submitComment(r)
                          } else if (e.key === 'Escape') {
                            setActiveRowKey(null)
                          }
                        }}
                        placeholder="Add review note for this line…"
                        className="focus-ring w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-[13.5px] text-[var(--ink)]"
                      />
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setActiveRowKey(null)}
                          className="focus-ring min-h-[30px] rounded-lg border border-[var(--line)] px-2.5 text-[12px] text-[var(--ink-mute)]"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => submitComment(r)}
                          className="focus-ring min-h-[30px] rounded-lg bg-[var(--accent)] px-3 text-[12px] font-semibold text-[var(--accent-ink)]"
                        >
                          Add to reply
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>
        ) : null}
      </div>
    </div>
  )

  if (expanded) {
    return (
      <div className="fixed inset-0 z-50 flex flex-col bg-[var(--canvas)]" role="dialog" aria-modal="true" aria-label="Full-screen diff">
        {shell}
      </div>
    )
  }
  return shell
}

export function InboxPane({
  mail,
  onSendMail,
  onMarkSeen,
}: {
  mail: MailItem[]
  onSendMail: (m: MailItem) => Promise<void>
  onMarkSeen: (id: number) => Promise<void>
}) {
  return (
    <div className="thin-scroll flex-1 overflow-y-auto px-4 py-4 md:px-6">
      <div className="mx-auto max-w-[760px] space-y-3">
        {mail.length === 0 ? (
          <div className="py-16 text-center text-[13.5px] text-[var(--ink-mute)]">
            No handoffs yet. Messages relayed from other sessions appear here.
          </div>
        ) : (
          mail.map((m) => (
            <div key={m.id} className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4 shadow-[var(--shadow-xs)]">
              <div className="mb-2 flex items-center justify-between text-[12px] text-[var(--ink-faint)]">
                <span className="font-semibold text-[var(--ink)]">From {m.sender_name || m.sender}</span>
                <span className="tabular-nums">{shortTime(m.at)}</span>
              </div>
              <Markdown text={m.body} />
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => onSendMail(m)}
                  className="focus-ring min-h-[36px] rounded-xl bg-[var(--accent)] px-3.5 text-[12.5px] font-semibold text-[var(--accent-ink)]"
                >
                  Send to session
                </button>
                <button
                  type="button"
                  onClick={() => onMarkSeen(m.id)}
                  className="focus-ring min-h-[36px] rounded-xl border border-[var(--line)] px-3 text-[12.5px] text-[var(--ink-mute)]"
                >
                  {m.seen ? 'Seen' : 'Mark seen'}
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  )
}

export function InfoPane({
  session,
  detail,
  globalLastSync,
}: {
  session: SessionSummary
  detail: SessionDetail
  globalLastSync?: string
}) {
  const [copied, setCopied] = useState(false)
  const copySid = async () => {
    try {
      await navigator.clipboard.writeText(session.sid)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {}
  }

  const rows: Array<[string, string]> = [
    ['Source', `${sourceLabel(session.source)} · ${provenanceLabel(detail.origin || session.origin, session.source, detail.runtime?.mode, detail.runtime?.active)}`],
    ['Last sync', relSync(detail.lastSync || globalLastSync)],
    ['Project', session.project || 'Unassigned'],
    ['Folder', detail.folder || '—'],
    ['Origin', detail.origin || session.origin || 'Recall workspace'],
    ['Model', detail.runtime?.model || session.model || '—'],
  ]

  return (
    <div className="thin-scroll flex-1 overflow-y-auto px-4 py-4 md:px-6">
      <div className="mx-auto max-w-[760px] rounded-2xl border border-[var(--line)] bg-[var(--surface)] divide-y divide-[var(--line-soft)] shadow-[var(--shadow-xs)]">
        {rows.map(([k, v]) => (
          <div key={k} className="px-4 py-3">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-faint)]">{k}</div>
            <div className="mt-0.5 break-words text-[13.5px] text-[var(--ink)]">{v}</div>
          </div>
        ))}
        <div className="flex items-center justify-between gap-2 px-4 py-3">
          <div className="min-w-0">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-faint)]">Session ID</div>
            <div className="mt-0.5 truncate font-mono text-[12px] text-[var(--ink-mute)]">{session.sid}</div>
          </div>
          <button
            type="button"
            onClick={copySid}
            className="focus-ring inline-flex shrink-0 items-center gap-1 rounded-lg border border-[var(--line)] px-2.5 py-1.5 text-[12px] text-[var(--ink-mute)]"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-[var(--green)]" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>
    </div>
  )
}

export function ApprovalsView({
  approvals,
  onApprove,
}: {
  approvals: PendingApproval[]
  onApprove: (a: PendingApproval, optionId: string) => void
}) {
  return (
    <div className="thin-scroll flex-1 overflow-y-auto px-4 py-5 md:px-6">
      <div className="mx-auto max-w-[760px] space-y-3">
        <h2 className="text-[20px] font-semibold tracking-tight text-[var(--ink)]">Approvals</h2>
        {approvals.length === 0 ? (
          <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-10 text-center text-[14px] text-[var(--ink-mute)]">
            All caught up — no pending tool approvals.
          </div>
        ) : (
          approvals.map((a) => (
            <div key={`${a.sid}-${a.id}`} className="rounded-2xl border border-[var(--amber)]/50 bg-[var(--amber-soft)] p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[14px] font-semibold text-[var(--ink)]">
                  {sourceLabel(a.source)} · {cleanTitle(a.title)}
                </span>
                <span className="rounded-full bg-[var(--surface)]/80 px-2.5 py-0.5 text-[11px] font-medium text-[var(--amber)]">
                  {a.kind || 'tool'}
                </span>
              </div>
              <p className="text-[13.5px] text-[var(--ink)]">{a.toolTitle || a.title}</p>
              {a.detail ? (
                <pre className="max-h-32 overflow-auto rounded-xl bg-[var(--surface)]/75 p-2.5 font-mono text-[11.5px] text-[var(--ink-mute)] whitespace-pre-wrap break-words">
                  {a.detail}
                </pre>
              ) : null}
              <div className="flex flex-wrap gap-2 pt-1">
                {a.options.map((o) => {
                  const allow = o.kind.includes('allow')
                  return (
                    <button
                      key={o.optionId}
                      type="button"
                      onClick={() => onApprove(a, o.optionId)}
                      className={`focus-ring min-h-[40px] rounded-xl px-4 text-[13px] font-medium ${
                        allow
                          ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                          : 'border border-[var(--line)] bg-[var(--surface)] text-[var(--ink)]'
                      }`}
                    >
                      {o.name}
                    </button>
                  )
                })}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  )
}

export function MemoryView({
  onSearch,
  onOpenSession,
}: {
  onSearch: (q: string) => Promise<SearchHit[]>
  onOpenSession: (sid: string) => void
}) {
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<SearchHit[] | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!query.trim()) return
    setBusy(true)
    try {
      setHits(await onSearch(query.trim()))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="thin-scroll flex-1 overflow-y-auto px-4 py-5 md:px-6">
      <div className="mx-auto max-w-[760px] space-y-4">
        <h2 className="text-[20px] font-semibold tracking-tight text-[var(--ink)]">Memory</h2>
        <form onSubmit={submit} className="flex gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[var(--ink-faint)]" />
            <input
              id="mem-search-input"
              name="memory-query"
              aria-label="Search memory"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search past decisions & conversations…"
              className="focus-ring w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] py-2.5 pr-3 pl-10 text-[15px] text-[var(--ink)] placeholder:text-[var(--ink-faint)]"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="focus-ring min-h-[44px] rounded-xl bg-[var(--accent)] px-4 text-[13.5px] font-semibold text-[var(--accent-ink)]"
          >
            {busy ? '…' : 'Search'}
          </button>
        </form>

        {hits === null ? (
          <p className="py-12 text-center text-[13.5px] text-[var(--ink-mute)]">
            Semantic search across all indexed Claude Code and Antigravity sessions.
          </p>
        ) : hits.length === 0 ? (
          <p className="py-12 text-center text-[13.5px] text-[var(--ink-mute)]">
            No matching passages found.
          </p>
        ) : (
          <div className="space-y-2">
            {hits.map((h, i) => (
              <button
                key={`${h.sid}-${i}`}
                type="button"
                onClick={() => onOpenSession(h.sid)}
                className="focus-ring block w-full rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-3.5 text-left hover:border-[var(--accent-border)]"
              >
                <div className="mb-1 flex items-center gap-2 text-[11.5px] text-[var(--ink-faint)]">
                  <span className="font-semibold text-[var(--ink-mute)]">{sourceLabel(h.source)}</span>
                  {h.project ? <span>· {baseName(h.project)}</span> : null}
                  {h.at ? <span className="ml-auto tabular-nums">{shortTime(h.at)}</span> : null}
                </div>
                <p className="line-clamp-3 text-[13.5px] leading-relaxed text-[var(--ink)]">{h.body}</p>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
