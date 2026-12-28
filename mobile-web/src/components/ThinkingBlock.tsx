'use client'
import React, { useEffect, useState } from 'react'
import { Check, ChevronDown, Sparkles, Terminal, AlertCircle } from 'lucide-react'
import { formatElapsed } from '@/lib/utils'

export interface ToolStep {
  idKey: string
  title: string
  status: string
  detail?: string
}

export interface ThoughtEntry {
  idKey: string
  text: string
}

/**
 * Claude-mobile-style Thinking & Activity timeline.
 * Strictly truthful: displays only genuine provider thought_delta, tool_call/tool_update,
 * and live statusDetail. Never invents reasoning.
 */
export function ThinkingBlock({
  active,
  statusDetail,
  startedAt,
  endedAt,
  thoughts,
  tools,
  defaultOpen,
}: {
  active: boolean
  statusDetail?: string
  startedAt?: string
  endedAt?: string
  thoughts: ThoughtEntry[]
  tools: ToolStep[]
  defaultOpen?: boolean
}) {
  const hasRealContent = thoughts.some((t) => t.text.trim()) || tools.length > 0
  const [userToggled, setUserToggled] = useState<boolean | null>(null)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!active) return
    const id = setInterval(() => setNow(Date.now()), 200)
    return () => clearInterval(id)
  }, [active])

  // Auto-expand while actively thinking/running tools; collapse crisply once done (unless user toggled).
  const isOpen = userToggled !== null ? userToggled : Boolean(defaultOpen || (active && hasRealContent))

  const startMs = startedAt ? new Date(startedAt).getTime() : now
  const endMs = !active && endedAt ? new Date(endedAt).getTime() : now
  const elapsedMs = Number.isFinite(endMs - startMs) && endMs >= startMs ? endMs - startMs : 0

  const stepCount = tools.length
  const thoughtCount = thoughts.filter((t) => t.text.trim()).length

  const headerLabel = active
    ? statusDetail || (thoughtCount ? 'Thinking…' : stepCount ? 'Working…' : 'Thinking…')
    : thoughtCount && stepCount
      ? `Thought for ${formatElapsed(elapsedMs)} · ${stepCount} ${stepCount === 1 ? 'step' : 'steps'}`
      : thoughtCount
        ? `Thought for ${formatElapsed(elapsedMs)}`
        : stepCount
          ? `Used ${stepCount} ${stepCount === 1 ? 'tool' : 'tools'}${elapsedMs > 400 ? ` · ${formatElapsed(elapsedMs)}` : ''}`
          : statusDetail || 'Activity'

  const toggle = () => {
    if (!hasRealContent && !active) return
    setUserToggled((prev) => !(prev !== null ? prev : isOpen))
  }

  return (
    <div className="anim-enter my-1 max-w-[78ch]" data-thinking-block={active ? 'active' : 'done'}>
      <button
        type="button"
        onClick={toggle}
        aria-expanded={isOpen}
        className="focus-ring inline-flex max-w-full items-center gap-2 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-[13px] font-medium text-[var(--ink-mute)] shadow-[var(--shadow-xs)] hover:border-[var(--accent-border)] hover:text-[var(--ink)]"
      >
        {active ? (
          <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--accent)] anim-pulse-dot" aria-hidden="true" />
        ) : (
          <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--ink-faint)]" aria-hidden="true" />
        )}
        <span className={`truncate ${active ? 'think-shimmer font-semibold' : ''}`}>{headerLabel}</span>
        {active && elapsedMs > 200 ? (
          <span className="shrink-0 text-[11.5px] tabular-nums text-[var(--ink-faint)]">
            {formatElapsed(elapsedMs)}
          </span>
        ) : null}
        {hasRealContent ? (
          <ChevronDown
            className={`h-3.5 w-3.5 shrink-0 text-[var(--ink-faint)] transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`}
            aria-hidden="true"
          />
        ) : null}
      </button>

      {hasRealContent ? (
        <div className="disclosure mt-1.5" data-open={isOpen ? 'true' : 'false'}>
          <div>
            <div className="ml-1.5 border-l-2 border-[var(--accent-border)] pl-3.5 py-1 space-y-2.5">
              {thoughts
                .filter((t) => t.text.trim())
                .map((t) => (
                  <div
                    key={t.idKey}
                    className="whitespace-pre-wrap break-words text-[13.5px] leading-[1.55] text-[var(--ink-mute)]"
                  >
                    {t.text}
                  </div>
                ))}

              {tools.length > 0 ? (
                <div className="space-y-1.5">
                  {tools.map((tool) => (
                    <ToolRow key={tool.idKey} tool={tool} />
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function ToolRow({ tool }: { tool: ToolStep }) {
  const [open, setOpen] = useState(false)
  const st = tool.status.toLowerCase()
  const isErr = st.includes('fail') || st.includes('err')
  const isDone = st.includes('comp') || st.includes('done') || st.includes('ok')

  return (
    <div className="rounded-xl border border-[var(--line)] bg-[var(--well)]/65 text-[12.5px]">
      <button
        type="button"
        onClick={() => tool.detail && setOpen((v) => !v)}
        aria-expanded={open}
        className={`focus-ring flex w-full items-center gap-2 px-2.5 py-1.5 text-left ${tool.detail ? 'cursor-pointer' : 'cursor-default'}`}
      >
        {isErr ? (
          <AlertCircle className="h-3.5 w-3.5 shrink-0 text-[var(--red)]" aria-hidden="true" />
        ) : isDone ? (
          <Check className="h-3.5 w-3.5 shrink-0 text-[var(--green)]" aria-hidden="true" />
        ) : (
          <span
            className="h-3 w-3 shrink-0 rounded-full border-2 border-[var(--accent)] border-r-transparent anim-spin"
            aria-hidden="true"
          />
        )}
        <Terminal className="h-3 w-3 shrink-0 text-[var(--ink-faint)]" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate font-medium text-[var(--ink)]">{tool.title}</span>
        {tool.detail ? (
          <ChevronDown
            className={`h-3 w-3 shrink-0 text-[var(--ink-faint)] transition-transform ${open ? 'rotate-180' : ''}`}
            aria-hidden="true"
          />
        ) : null}
      </button>
      {tool.detail && open ? (
        <pre className="m-0 max-h-40 overflow-auto border-t border-[var(--line)] px-2.5 py-2 font-mono text-[11px] leading-relaxed text-[var(--ink-mute)] whitespace-pre-wrap break-words">
          {tool.detail}
        </pre>
      ) : null}
    </div>
  )
}
