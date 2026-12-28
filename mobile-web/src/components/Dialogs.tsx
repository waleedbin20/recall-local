'use client'
import React, { useState } from 'react'
import { X } from 'lucide-react'
import { baseName, cleanTitle, sourceLabel } from '@/lib/utils'
import type { RemoteState } from '@/lib/types'

export function NewSessionDialog({
  state,
  onClose,
  onCreate,
}: {
  state: RemoteState
  onClose: () => void
  onCreate: (opts: { source: string; folder: string; title: string; refSid: string; worktree: boolean }) => Promise<void>
}) {
  const [source, setSource] = useState<'antigravity' | 'claude'>('antigravity')
  const [folder, setFolder] = useState('')
  const [title, setTitle] = useState('')
  const [refSid, setRefSid] = useState('')
  const [worktree, setWorktree] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const projects = state.projects || state.pins || []
  const refs = state.sessions.filter((s) => !s.archived && !s.subagent).slice(0, 60)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setErr('')
    try {
      await onCreate({ source, folder, title, refSid, worktree })
      onClose()
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Could not start session.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 backdrop-blur-[2px] sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label="New session">
      <form
        onSubmit={submit}
        className="anim-sheet safe-bottom w-full max-w-[460px] rounded-t-3xl border border-[var(--line)] bg-[var(--surface)] p-5 shadow-[var(--shadow-lg)] sm:rounded-2xl space-y-3"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-[17px] font-semibold tracking-tight text-[var(--ink)]">New Session</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="focus-ring grid h-8 w-8 place-items-center rounded-lg text-[var(--ink-mute)] hover:bg-[var(--well)]">
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        <p className="text-[12.5px] text-[var(--ink-mute)]">Starts a fresh isolated session without reusing an existing one.</p>

        <div className="space-y-1">
          <label htmlFor="ns-agent" className="text-[12px] font-medium text-[var(--ink-mute)]">Agent</label>
          <select id="ns-agent" name="agent" value={source} onChange={(e) => setSource(e.target.value as 'antigravity' | 'claude')} className="focus-ring w-full rounded-xl border border-[var(--line)] bg-[var(--well)] px-3 py-2.5 text-[15px] text-[var(--ink)]">
            <option value="antigravity">Antigravity (ACP Live)</option>
            <option value="claude">Claude Code (stream-json)</option>
          </select>
        </div>

        <div className="space-y-1">
          <label htmlFor="ns-proj" className="text-[12px] font-medium text-[var(--ink-mute)]">Project folder</label>
          <select id="ns-proj" name="project" value={folder} onChange={(e) => setFolder(e.target.value)} className="focus-ring w-full rounded-xl border border-[var(--line)] bg-[var(--well)] px-3 py-2.5 text-[15px] text-[var(--ink)]">
            <option value="">No project (isolated)</option>
            {projects.map((p) => (
              <option key={p} value={p}>{baseName(p)} ({p})</option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label htmlFor="ns-title" className="text-[12px] font-medium text-[var(--ink-mute)]">Session name (optional)</label>
          <input id="ns-title" name="title" type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Review checkout flow" className="focus-ring w-full rounded-xl border border-[var(--line)] bg-[var(--well)] px-3 py-2.5 text-[15px] text-[var(--ink)]" />
        </div>

        <div className="space-y-1">
          <label htmlFor="ns-ref" className="text-[12px] font-medium text-[var(--ink-mute)]">Include context from (optional)</label>
          <select id="ns-ref" name="reference-session" value={refSid} onChange={(e) => setRefSid(e.target.value)} className="focus-ring w-full rounded-xl border border-[var(--line)] bg-[var(--well)] px-3 py-2.5 text-[15px] text-[var(--ink)]">
            <option value="">None — start fresh</option>
            {refs.map((s) => (
              <option key={s.sid} value={s.sid}>{s.pinned ? '★ ' : ''}{sourceLabel(s.source)} · {cleanTitle(s.title).slice(0, 48)}</option>
            ))}
          </select>
        </div>

        <label className="flex min-h-[36px] items-center gap-2.5 text-[13.5px] text-[var(--ink)]">
          <input id="ns-worktree" name="worktree" type="checkbox" checked={worktree} onChange={(e) => setWorktree(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
          Isolate in Git worktree
        </label>

        {err ? <p role="alert" className="rounded-xl bg-[var(--red-soft)] px-3 py-2 text-[12.5px] text-[var(--red)]">{err}</p> : null}

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="focus-ring min-h-[42px] rounded-xl border border-[var(--line)] px-4 text-[13.5px] text-[var(--ink-mute)]">Cancel</button>
          <button type="submit" disabled={busy} className="focus-ring min-h-[42px] rounded-xl bg-[var(--accent)] px-5 text-[13.5px] font-semibold text-[var(--accent-ink)] disabled:opacity-60">
            {busy ? 'Starting…' : 'Start session'}
          </button>
        </div>
      </form>
    </div>
  )
}

export function HandoffDialog({
  state,
  fromSid,
  onClose,
  onSend,
}: {
  state: RemoteState
  fromSid: string
  onClose: () => void
  onSend: (opts: { target: string; body: string; direct: boolean }) => Promise<void>
}) {
  const others = state.sessions
    .filter((s) => s.sid !== fromSid && !s.archived)
    .sort((a, b) => (b.running ? 1 : 0) - (a.running ? 1 : 0))
  const [target, setTarget] = useState(others[0]?.sid || '')
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const submit = async (direct: boolean) => {
    if (!body.trim()) { setErr('Enter a handoff message.'); return }
    setBusy(true)
    setErr('')
    try {
      await onSend({ target, body: body.trim(), direct })
      onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Handoff failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 backdrop-blur-[2px] sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label="Hand off">
      <div className="anim-sheet safe-bottom w-full max-w-[460px] rounded-t-3xl border border-[var(--line)] bg-[var(--surface)] p-5 shadow-[var(--shadow-lg)] sm:rounded-2xl space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-[17px] font-semibold tracking-tight text-[var(--ink)]">Hand off</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="focus-ring grid h-8 w-8 place-items-center rounded-lg text-[var(--ink-mute)] hover:bg-[var(--well)]">
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        <select id="ho-target" name="handoff-target" value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Target session" className="focus-ring w-full rounded-xl border border-[var(--line)] bg-[var(--well)] px-3 py-2.5 text-[15px] text-[var(--ink)]">
          {others.slice(0, 80).map((o) => (
            <option key={o.sid} value={o.sid}>{o.running ? '● ' : ''}{sourceLabel(o.source)} · {cleanTitle(o.title).slice(0, 48)}</option>
          ))}
        </select>

        <textarea id="ho-body" name="handoff-body" aria-label="Handoff message" rows={4} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write instructions or context to relay…" className="focus-ring w-full rounded-xl border border-[var(--line)] bg-[var(--well)] px-3 py-2.5 text-[15px] text-[var(--ink)]" />

        {err ? <p role="alert" className="rounded-xl bg-[var(--red-soft)] px-3 py-2 text-[12.5px] text-[var(--red)]">{err}</p> : null}

        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" onClick={onClose} className="focus-ring min-h-[40px] rounded-xl border border-[var(--line)] px-3.5 text-[13px] text-[var(--ink-mute)]">Cancel</button>
          <button type="button" disabled={busy} onClick={() => submit(false)} className="focus-ring min-h-[40px] rounded-xl border border-[var(--line)] px-3.5 text-[13px] font-medium text-[var(--ink)]">To inbox</button>
          <button type="button" disabled={busy} onClick={() => submit(true)} className="focus-ring min-h-[40px] rounded-xl bg-[var(--accent)] px-4 text-[13px] font-semibold text-[var(--accent-ink)]">Send now</button>
        </div>
      </div>
    </div>
  )
}

export function ImageLightbox({ src, alt, onClose }: { src: string; alt: string; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Image preview" onClick={onClose}>
      <button type="button" onClick={onClose} aria-label="Close" className="focus-ring fixed top-4 right-4 grid h-10 w-10 place-items-center rounded-full bg-white/15 text-white hover:bg-white/25">
        <X className="h-5 w-5" />
      </button>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={alt} onClick={(e) => e.stopPropagation()} className="max-h-[88dvh] max-w-[94vw] rounded-xl object-contain shadow-2xl" />
    </div>
  )
}
