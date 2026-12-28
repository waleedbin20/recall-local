'use client'
import React, { useMemo, useState } from 'react'
import { MessageSquarePlus, Send, X } from 'lucide-react'
import { Markdown } from '@/lib/markdown'
import { stripXml } from '@/lib/utils'

interface PlanSection {
  id: number
  startLine: number
  heading: string
  body: string
}

function splitSections(raw: string): PlanSection[] {
  const lines = stripXml(raw).replace(/\r\n?/g, '\n').split('\n')
  const sections: PlanSection[] = []
  let buf: string[] = []
  let startLine = 1
  let heading = 'Document'
  let inFence = false

  const flush = () => {
    const body = buf.join('\n').trim()
    if (!body) {
      buf = []
      return
    }
    sections.push({ id: sections.length + 1, startLine, heading, body })
    buf = []
  }

  lines.forEach((line, idx) => {
    const lineNo = idx + 1
    if (/^```/.test(line)) inFence = !inFence
    if (!inFence && /^#{1,3}\s+/.test(line) && buf.some((b) => b.trim())) {
      flush()
      startLine = lineNo
      heading = line.replace(/^#{1,3}\s+/, '').trim()
    } else if (!inFence && !line.trim() && buf.length >= 6) {
      flush()
      startLine = lineNo + 1
    } else if (!buf.length && line.trim()) {
      startLine = lineNo
      if (/^#{1,3}\s+/.test(line)) heading = line.replace(/^#{1,3}\s+/, '').trim()
    }
    buf.push(line)
  })
  flush()
  return sections
}

export function PlanReviewModal({
  text,
  title,
  onClose,
  onSubmitComments,
}: {
  text: string
  title?: string
  onClose: () => void
  onSubmitComments: (formatted: string) => void
}) {
  const sections = useMemo(() => splitSections(text), [text])
  const [activeId, setActiveId] = useState<number | null>(null)
  const [draft, setDraft] = useState('')
  const [comments, setComments] = useState<Record<number, string>>({})

  const commentCount = Object.values(comments).filter((c) => c.trim()).length

  const saveDraft = (secId: number) => {
    const clean = draft.trim()
    if (!clean) {
      const next = { ...comments }
      delete next[secId]
      setComments(next)
    } else {
      setComments((prev) => ({ ...prev, [secId]: clean }))
    }
    setActiveId(null)
    setDraft('')
  }

  const sendAll = () => {
    const parts: string[] = []
    for (const s of sections) {
      const c = comments[s.id]?.trim()
      if (!c) continue
      const excerpt = s.body.split('\n')[0].slice(0, 100)
      parts.push(`> Section "${s.heading}" (line ${s.startLine}): ${excerpt}\n${c}`)
    }
    if (parts.length) {
      onSubmitComments(parts.join('\n\n'))
    }
    onClose()
  }

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-[var(--canvas)]"
      role="dialog"
      aria-modal="true"
      aria-label="Full-screen plan review"
    >
      <header className="safe-top flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[var(--line)] bg-[var(--surface-glass)] px-4 backdrop-blur-md">
        <div className="min-w-0">
          <h2 className="truncate text-[15.5px] font-semibold text-[var(--ink)]">{title || 'Plan Review'}</h2>
          <p className="text-[11.5px] text-[var(--ink-faint)]">Tap any section to attach an inline comment</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close plan review"
          className="focus-ring grid h-10 w-10 shrink-0 place-items-center rounded-xl text-[var(--ink)] hover:bg-[var(--well)]"
        >
          <X className="h-5 w-5" />
        </button>
      </header>

      <div className="thin-scroll flex-1 overflow-y-auto px-4 py-5 md:px-8">
        <div className="mx-auto max-w-[760px] space-y-4">
          {sections.map((s) => {
            const saved = comments[s.id]
            const isOpen = activeId === s.id
            return (
              <article
                key={s.id}
                className={`rounded-2xl border p-4 transition-colors ${
                  saved
                    ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]/35'
                    : 'border-[var(--line)] bg-[var(--surface)]'
                }`}
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] tabular-nums text-[var(--ink-faint)]">
                    L{s.startLine} · {s.heading}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (isOpen) {
                        setActiveId(null)
                        setDraft('')
                      } else {
                        setActiveId(s.id)
                        setDraft(saved || '')
                      }
                    }}
                    className="focus-ring inline-flex min-h-[32px] items-center gap-1 rounded-lg px-2.5 text-[12px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
                  >
                    <MessageSquarePlus className="h-3.5 w-3.5" />
                    {saved ? 'Edit note' : 'Comment'}
                  </button>
                </div>

                <Markdown text={s.body} />

                {saved && !isOpen ? (
                  <p className="mt-3 rounded-xl border border-[var(--accent-border)] bg-[var(--surface)] px-3 py-2 text-[13px] text-[var(--ink)]">
                    <span className="font-semibold text-[var(--accent)]">Note: </span>
                    {saved}
                  </p>
                ) : null}

                {isOpen ? (
                  <div className="mt-3 space-y-2 border-t border-[var(--line-soft)] pt-3">
                    <textarea
                      id={`plan-comment-${s.id}`}
                      name={`plan-comment-${s.id}`}
                      aria-label={`Inline comment for ${s.heading}`}
                      rows={2}
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      placeholder="Write feedback for this section…"
                      className="focus-ring w-full rounded-xl border border-[var(--line)] bg-[var(--well)] px-3 py-2 text-[14.5px] text-[var(--ink)]"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => { setActiveId(null); setDraft('') }}
                        className="focus-ring min-h-[36px] rounded-lg border border-[var(--line)] px-3 text-[12.5px] text-[var(--ink-mute)]"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => saveDraft(s.id)}
                        className="focus-ring min-h-[36px] rounded-lg bg-[var(--accent)] px-3.5 text-[12.5px] font-semibold text-[var(--accent-ink)]"
                      >
                        Save note
                      </button>
                    </div>
                  </div>
                ) : null}
              </article>
            )
          })}
        </div>
      </div>

      <footer className="safe-bottom flex shrink-0 items-center justify-between gap-3 border-t border-[var(--line)] bg-[var(--surface)] px-4 py-3">
        <span className="text-[13px] tabular-nums text-[var(--ink-mute)]">
          {commentCount ? `${commentCount} inline ${commentCount === 1 ? 'note' : 'notes'} ready` : 'No notes yet'}
        </span>
        <button
          type="button"
          disabled={!commentCount}
          onClick={sendAll}
          className="focus-ring inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 text-[13.5px] font-semibold text-[var(--accent-ink)] disabled:opacity-40"
        >
          <Send className="h-3.5 w-3.5" /> Add to reply
        </button>
      </footer>
    </div>
  )
}

