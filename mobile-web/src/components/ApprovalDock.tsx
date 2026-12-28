'use client'
import React, { useState } from 'react'
import { ChevronDown, ShieldAlert } from 'lucide-react'
import type { PendingApproval } from '@/lib/types'

/**
 * Sticky One-Handed Approval Dock anchored directly above the thumb-reach Composer.
 * Keeps permission prompts and clarifying questions reachable without scrolling up.
 */
export function ApprovalDock({
  approvals,
  onApprove,
}: {
  approvals: PendingApproval[]
  onApprove: (a: PendingApproval, optionId: string) => void
}) {
  const [expandedId, setExpandedId] = useState<string | null>(null)
  if (!approvals.length) return null

  const current = approvals[0]
  const isExpanded = expandedId === current.id

  return (
    <section
      aria-label="Pending approval"
      data-approval-dock="true"
      className="shrink-0 bg-[var(--canvas)] px-3 pt-2 md:px-6"
    >
      <div className="anim-sheet mx-auto max-w-[760px] rounded-2xl border border-[var(--amber)]/55 bg-[var(--amber-soft)] p-3 shadow-[var(--shadow-sm)]">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-start gap-2">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--amber)]" aria-hidden="true" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="truncate text-[13.5px] font-semibold text-[var(--ink)]">{current.title}</span>
                {approvals.length > 1 ? (
                  <span className="rounded-full bg-[var(--surface)]/85 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[var(--amber)]">
                    1 of {approvals.length}
                  </span>
                ) : null}
              </div>
              {current.toolTitle && current.toolTitle !== current.title ? (
                <div className="truncate text-[12px] text-[var(--ink-mute)]">{current.toolTitle}</div>
              ) : null}
            </div>
          </div>

          {current.detail ? (
            <button
              type="button"
              onClick={() => setExpandedId(isExpanded ? null : current.id)}
              aria-expanded={isExpanded}
              aria-label={isExpanded ? 'Hide approval details' : 'Show approval details'}
              className="focus-ring grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[var(--amber)] hover:bg-[var(--surface)]/60"
            >
              <ChevronDown className={`h-4 w-4 transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
            </button>
          ) : null}
        </div>

        {current.detail ? (
          <pre
            className={`mt-2 overflow-auto rounded-xl bg-[var(--surface)]/80 px-2.5 py-2 font-mono text-[11.5px] leading-relaxed text-[var(--ink-mute)] whitespace-pre-wrap break-words ${
              isExpanded ? 'max-h-48' : 'max-h-14'
            }`}
          >
            {current.detail}
          </pre>
        ) : null}

        <div className="mt-2.5 flex flex-wrap gap-2">
          {current.options.map((o) => {
            const isAllow = o.kind.includes('allow')
            return (
              <button
                key={o.optionId}
                type="button"
                onClick={() => onApprove(current, o.optionId)}
                className={`focus-ring min-h-[44px] min-w-[84px] flex-1 rounded-xl px-3.5 text-[13.5px] font-semibold transition-colors sm:flex-none ${
                  isAllow
                    ? 'bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hover)]'
                    : 'border border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--well)]'
                }`}
              >
                {o.name}
              </button>
            )
          })}
        </div>
      </div>
    </section>
  )
}

