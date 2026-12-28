'use client'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, Check, Copy, AlertTriangle, Maximize2 } from 'lucide-react'
import { Markdown } from '@/lib/markdown'
import { ThinkingBlock, type ThoughtEntry, type ToolStep } from './ThinkingBlock'
import { formatBytes, shortTime, sourceLabel, stripXml } from '@/lib/utils'
import type { RuntimeEvent, SessionDetail, SessionSummary } from '@/lib/types'

interface TurnGroup {
  key: string
  thoughts: ThoughtEntry[]
  tools: ToolStep[]
  startedAt?: string
  endedAt?: string
  active: boolean
}

type RenderNode =
  | { kind: 'user'; key: string; text: string; at?: string; live?: boolean }
  | { kind: 'assistant'; key: string; text: string; at?: string; streaming?: boolean }
  | { kind: 'thinking'; key: string; group: TurnGroup }
  | { kind: 'media'; key: string; ev: RuntimeEvent }
  | { kind: 'media_unsupported'; key: string; ev: RuntimeEvent }
  | { kind: 'info'; key: string; text: string; pill?: boolean }
  | { kind: 'error'; key: string; message: string }

function CopyBtn({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  const handle = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {}
  }
  return (
    <button
      type="button"
      onClick={handle}
      className="focus-ring inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-[var(--ink-faint)] hover:bg-[var(--well)] hover:text-[var(--ink)]"
      aria-label="Copy message"
    >
      {copied ? <Check className="h-3 w-3 text-[var(--green)]" /> : <Copy className="h-3 w-3" />}
      {copied ? 'Copied' : 'Copy'}
    </button>
  )
}

function MediaFigure({
  ev,
  onZoom,
}: {
  ev: RuntimeEvent
  onZoom: (src: string, alt: string) => void
}) {
  const [failed, setFailed] = useState(false)
  const [dims, setDims] = useState<{ w?: number; h?: number }>({ w: ev.width, h: ev.height })
  const alt = ev.alt || ev.label || 'Streamed image'
  const meta = [String(ev.mimeType || 'image').replace(/^image\//, '').toUpperCase(), formatBytes(ev.bytes)]
    .filter(Boolean)
    .join(' · ')
  const imgWidth = dims.w || ev.width
  const imgHeight = dims.h || ev.height

  return (
    <figure className="anim-enter my-1 max-w-[min(100%,520px)] overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--well)]">
      {failed || !ev.url ? (
        <div className="px-4 py-6 text-center text-[13px] text-[var(--red)] bg-[var(--red-soft)]">
          Image could not be displayed.
        </div>
      ) : (
        <button
          type="button"
          onClick={() => onZoom(ev.url!, alt)}
          className="focus-ring block w-full p-0 text-left"
          aria-label={`Expand image: ${alt}`}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={ev.url}
            alt={alt}
            width={imgWidth}
            height={imgHeight}
            style={imgWidth && imgHeight ? { aspectRatio: `${imgWidth} / ${imgHeight}` } : undefined}
            onLoad={(e) => {
              if (!imgWidth || !imgHeight) {
                setDims({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })
              }
            }}
            onError={() => setFailed(true)}
            className="block max-h-[380px] w-full bg-[var(--surface)] object-contain"
          />
        </button>
      )}
      <figcaption className="flex items-center justify-between gap-3 border-t border-[var(--line)] px-3 py-1.5 text-[11.5px] text-[var(--ink-mute)]">
        <span className="truncate">{ev.label || alt}</span>
        <span className="shrink-0 tabular-nums">{meta}</span>
      </figcaption>
    </figure>
  )
}

function isReviewablePlan(text: string): boolean {
  const clean = stripXml(text)
  return clean.length >= 220 || /^#{1,3}\s+/m.test(clean) || /^\s*[-*+]\s+\[[ xX]\]\s+/m.test(clean)
}

export function ChatFeed({
  session,
  detail,
  onZoomImage,
  onReviewPlan,
}: {
  session: SessionSummary
  detail: SessionDetail
  onZoomImage: (src: string, alt: string) => void
  onReviewPlan?: (text: string) => void
}) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const stickBottomRef = useRef(true)
  const [showJump, setShowJump] = useState(false)

  const rt = detail.runtime
  const streaming = rt?.status === 'running' || rt?.status === 'starting'

  const nodes = useMemo<RenderNode[]>(() => {
    const out: RenderNode[] = []
    const hist = detail.messages || []
    const recentUsers = new Set(hist.slice(-6).filter((m) => m.role === 'user').map((m) => stripXml(m.body).trim()))

    hist.forEach((m, i) => {
      if (m.role === 'user') {
        out.push({ kind: 'user', key: `h-${i}`, text: stripXml(m.body), at: m.at })
      } else {
        out.push({ kind: 'assistant', key: `h-${i}`, text: m.body, at: m.at })
      }
    })

    const events = rt?.events || []
    const seenFullIds = new Set(events.filter((e) => e.kind === 'assistant' && e.messageId).map((e) => e.messageId))
    const toolMap = new Map<string, ToolStep>()
    let curGroup: TurnGroup | null = null

    const flushGroup = (endedAt?: string) => {
      if (!curGroup) return
      curGroup.active = false
      if (endedAt) curGroup.endedAt = endedAt
      curGroup = null
    }

    const ensureGroup = (idx: number, ts?: string): TurnGroup => {
      if (!curGroup) {
        curGroup = { key: `th-${idx}`, thoughts: [], tools: [], startedAt: ts, active: false }
        out.push({ kind: 'thinking', key: curGroup.key, group: curGroup })
      }
      if (!curGroup.startedAt && ts) curGroup.startedAt = ts
      return curGroup
    }

    let lastStreamIdx = -1
    events.forEach((ev, idx) => {
      if (ev.kind === 'assistant_delta' && !seenFullIds.has(ev.messageId)) lastStreamIdx = idx
    })

    events.forEach((ev, idx) => {
      if (ev.kind === 'user') {
        flushGroup(ev.ts)
        if (recentUsers.has(String(ev.text || '').trim())) return
        out.push({ kind: 'user', key: `u-${idx}`, text: ev.text || '', at: ev.ts, live: true })
      } else if (ev.kind === 'thought_delta' && String(ev.text || '').trim()) {
        const g = ensureGroup(idx, ev.ts)
        const idKey = ev.messageId || `td-${idx}`
        const existing = g.thoughts.find((t) => t.idKey === idKey)
        if (existing) existing.text = ev.text || existing.text
        else g.thoughts.push({ idKey, text: ev.text || '' })
      } else if (ev.kind === 'tool_call') {
        const g = ensureGroup(idx, ev.ts)
        const idKey = ev.toolCallId || `tc-${idx}`
        const entry: ToolStep = { idKey, title: ev.title || 'Tool', status: ev.status || 'running', detail: ev.detail }
        toolMap.set(idKey, entry)
        g.tools.push(entry)
      } else if (ev.kind === 'tool_update') {
        const match =
          (ev.toolCallId && toolMap.get(ev.toolCallId)) ||
          [...toolMap.values()].reverse().find((t) => !ev.title || t.title === ev.title)
        if (match) {
          if (ev.status) match.status = ev.status
          if (ev.title) match.title = ev.title
          if (ev.detail) match.detail = ev.detail
        } else {
          const g = ensureGroup(idx, ev.ts)
          g.tools.push({
            idKey: ev.toolCallId || `tu-${idx}`,
            title: ev.title || 'Tool result',
            status: ev.status || 'completed',
            detail: ev.detail,
          })
        }
      } else if (ev.kind === 'assistant_delta' && !seenFullIds.has(ev.messageId)) {
        if (curGroup) curGroup.endedAt = curGroup.endedAt || ev.ts
        out.push({
          kind: 'assistant',
          key: `ad-${ev.messageId || idx}`,
          text: ev.text || '',
          at: ev.ts,
          streaming: streaming && idx === lastStreamIdx,
        })
      } else if (ev.kind === 'assistant') {
        flushGroup(ev.ts)
        out.push({ kind: 'assistant', key: `as-${ev.messageId || idx}`, text: ev.text || '', at: ev.ts })
      } else if (ev.kind === 'media') {
        out.push({ kind: 'media', key: `m-${ev.mediaId || idx}`, ev })
      } else if (ev.kind === 'media_unsupported') {
        out.push({ kind: 'media_unsupported', key: `mu-${idx}`, ev })
      } else if (ev.kind === 'turn_done') {
        flushGroup(ev.ts)
      } else if (ev.kind === 'info' && ev.title?.startsWith('Auto-approved')) {
        out.push({ kind: 'info', key: `in-${idx}`, text: ev.title, pill: true })
      } else if (ev.kind === 'error') {
        flushGroup(ev.ts)
        out.push({ kind: 'error', key: `err-${idx}`, message: ev.message || 'Unknown error' })
      }
    })

    // Mark the final thinking group as live while streaming, or inject a live status pill if no thoughts/tools yet.
    if (streaming) {
      if (curGroup) {
        (curGroup as TurnGroup).active = true
      } else {
        out.push({
          kind: 'thinking',
          key: 'live-status-pill',
          group: {
            key: 'live-status-pill',
            thoughts: [],
            tools: [],
            active: true,
          },
        })
      }
    }

    return out
  }, [detail.messages, rt?.events, streaming])

  const scrollToBottom = (smooth = false) => {
    const el = scrollRef.current
    if (!el) return
    stickBottomRef.current = true
    setShowJump(false)
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' })
  }

  useEffect(() => {
    if (stickBottomRef.current) scrollToBottom(false)
  }, [nodes.length, rt?.events?.length, streaming])

  useEffect(() => {
    stickBottomRef.current = true
    setShowJump(false)
    requestAnimationFrame(() => scrollToBottom(false))
  }, [session.sid])

  const onScroll = () => {
    const el = scrollRef.current
    if (!el) return
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 120
    stickBottomRef.current = near
    setShowJump(!near)
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        onScroll={onScroll}
        className="thin-scroll flex-1 overflow-y-auto px-4 pt-4 pb-6 md:px-6"
      >
        <div className="mx-auto flex w-full max-w-[760px] flex-col gap-4">
          {nodes.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-center">
              <div className="mb-3 grid h-11 w-11 place-items-center rounded-2xl border border-[var(--line)] bg-[var(--surface)] text-[14px] font-semibold text-[var(--accent)] shadow-[var(--shadow-xs)]">
                {sourceLabel(session.source).slice(0, 2).toUpperCase()}
              </div>
              <h2 className="text-[18px] font-semibold tracking-tight text-[var(--ink)]">
                {sourceLabel(session.source)} session ready
              </h2>
              <p className="mt-1 max-w-[300px] text-[13.5px] text-[var(--ink-mute)]">
                Send a message below or type <kbd className="rounded bg-[var(--well)] px-1.5 py-0.5 font-mono text-[12px]">/</kbd> to run a skill.
              </p>
            </div>
          ) : null}

          {nodes.map((node) => {
            if (node.kind === 'user') {
              return (
                <div key={`${session.sid}:${node.key}`} className="anim-enter flex justify-end">
                  <div className="max-w-[85%] rounded-2xl rounded-br-md border border-[var(--user-border)] bg-[var(--user-bg)] px-4 py-2.5 text-[15.2px] leading-[1.52] whitespace-pre-wrap break-words text-[var(--ink)] sm:max-w-[72%]">
                    {node.text}
                  </div>
                </div>
              )
            }
            if (node.kind === 'thinking') {
              return (
                <ThinkingBlock
                  key={`${session.sid}:${node.key}`}
                  active={node.group.active}
                  statusDetail={node.group.active ? rt?.statusDetail : undefined}
                  startedAt={node.group.startedAt}
                  endedAt={node.group.endedAt}
                  thoughts={node.group.thoughts}
                  tools={node.group.tools}
                />
              )
            }
            if (node.kind === 'assistant') {
              return (
                <div key={`${session.sid}:${node.key}`} className="anim-enter group flex flex-col items-start gap-1">
                  <div className="w-full text-[var(--ink)]">
                    <Markdown text={node.text} />
                    {node.streaming ? <span className="stream-cursor" aria-hidden="true" /> : null}
                  </div>
                  {!node.streaming && node.text ? (
                    <div className="flex items-center gap-2 pt-0.5 text-[11.5px] text-[var(--ink-faint)]">
                      <CopyBtn text={stripXml(node.text)} />
                      {onReviewPlan && isReviewablePlan(node.text) ? (
                        <button
                          type="button"
                          onClick={() => onReviewPlan(stripXml(node.text))}
                          className="focus-ring inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-[var(--ink-faint)] hover:bg-[var(--well)] hover:text-[var(--ink)]"
                          aria-label="Review full screen with inline comments"
                        >
                          <Maximize2 className="h-3 w-3" /> Review plan
                        </button>
                      ) : null}
                      {node.at ? <span className="tabular-nums">{shortTime(node.at)}</span> : null}
                    </div>
                  ) : null}
                </div>
              )
            }
            if (node.kind === 'media') {
              return <MediaFigure key={node.key} ev={node.ev} onZoom={onZoomImage} />
            }
            if (node.kind === 'media_unsupported') {
              const meta = [node.ev.mimeType || node.ev.blockType, formatBytes(node.ev.bytes)]
                .filter(Boolean)
                .join(' · ')
              return (
                <div
                  key={node.key}
                  className="max-w-[min(100%,520px)] rounded-xl border border-dashed border-[var(--line)] bg-[var(--well)] px-3.5 py-2.5 text-[12.5px]"
                >
                  <div className="font-semibold text-[var(--ink)]">
                    {node.ev.name || node.ev.blockType || 'Attachment'}
                  </div>
                  <div className="text-[var(--ink-mute)]">
                    {meta ? `${meta} — ` : ''}
                    {node.ev.reason || 'Not supported inline.'}
                  </div>
                </div>
              )
            }
            if (node.kind === 'info') {
              return (
                <div key={node.key} className="flex justify-center">
                  <span className="inline-flex items-center gap-1 rounded-full bg-[var(--green-soft)] px-3 py-1 text-[11.5px] font-medium text-[var(--green)]">
                    <Check className="h-3 w-3" /> {node.text}
                  </span>
                </div>
              )
            }
            return (
              <div
                key={node.key}
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-[var(--red)]/30 bg-[var(--red-soft)] px-3.5 py-2.5 text-[13px] text-[var(--red)]"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span className="break-words">{node.message}</span>
              </div>
            )
          })}
        </div>
      </div>

      {showJump ? (
        <button
          type="button"
          onClick={() => scrollToBottom(true)}
          className="focus-ring absolute right-4 bottom-3 z-10 inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3.5 text-[12.5px] font-semibold text-[var(--ink)] shadow-[var(--shadow-sm)]"
        >
          <ArrowDown className="h-3.5 w-3.5" /> Latest
        </button>
      ) : null}
    </div>
  )
}
