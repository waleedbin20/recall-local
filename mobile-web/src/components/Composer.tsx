'use client'
import React, { useEffect, useRef, useState } from 'react'
import { ArrowUp, CornerUpRight, Mic, MicOff, Square, X, Zap } from 'lucide-react'
import { isCoarsePointer, matchSlashTrigger, rankSkills } from '@/lib/utils'
import type { SkillItem } from '@/lib/types'

interface SpeechRecLike {
  lang: string
  interimResults: boolean
  continuous: boolean
  onresult: ((ev: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null
  onerror: ((ev: { error?: string }) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
}

type SpeechRecCtor = new () => SpeechRecLike

function getSpeechCtor(): SpeechRecCtor | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { SpeechRecognition?: SpeechRecCtor; webkitSpeechRecognition?: SpeechRecCtor }
  return w.SpeechRecognition || w.webkitSpeechRecognition || null
}

export function Composer({
  sourceName,
  busy,
  queue,
  skills,
  draftAppend,
  onSend,
  onStop,
  onRemoveQueued,
  onHandoff,
}: {
  sourceName: string
  busy: boolean
  queue: string[]
  skills: SkillItem[]
  draftAppend?: { seq: number; text: string } | null
  onSend: (text: string) => Promise<void>
  onStop: () => Promise<void>
  onRemoveQueued: (index: number) => Promise<void>
  onHandoff: () => void
}) {
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [picker, setPicker] = useState<{ mode: 'slash' | 'button'; start: number; end: number; query: string; index: number } | null>(null)
  const [voiceSupported, setVoiceSupported] = useState(false)
  const [listening, setListening] = useState(false)
  const [voiceErr, setVoiceErr] = useState('')
  const taRef = useRef<HTMLTextAreaElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const recRef = useRef<SpeechRecLike | null>(null)
  const lastAppendSeqRef = useRef(0)

  const matched = picker ? rankSkills(skills, picker.query) : []

  useEffect(() => {
    setVoiceSupported(Boolean(getSpeechCtor()))
    return () => {
      try { recRef.current?.stop() } catch {}
    }
  }, [])

  useEffect(() => {
    if (!draftAppend || draftAppend.seq === lastAppendSeqRef.current) return
    lastAppendSeqRef.current = draftAppend.seq
    setDraft((prev) => {
      const sep = prev.trim() ? '\n\n' : ''
      return `${prev.trimEnd()}${sep}${draftAppend.text}\n`
    })
    requestAnimationFrame(() => {
      taRef.current?.focus()
    })
  }, [draftAppend])

  const toggleVoice = () => {
    if (listening) {
      try { recRef.current?.stop() } catch {}
      setListening(false)
      return
    }
    const Ctor = getSpeechCtor()
    if (!Ctor) return
    setVoiceErr('')
    try {
      const rec = new Ctor()
      rec.lang = navigator.language || 'en-US'
      rec.interimResults = false
      rec.continuous = false
      rec.onresult = (ev) => {
        let added = ''
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          if (ev.results[i].isFinal) added += ev.results[i][0].transcript + ' '
        }
        if (added.trim()) {
          setDraft((prev) => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}${added.trim()}`)
        }
      }
      rec.onerror = (ev) => {
        setListening(false)
        setVoiceErr(ev.error === 'not-allowed' ? 'Microphone access blocked.' : 'Voice input stopped.')
      }
      rec.onend = () => setListening(false)
      recRef.current = rec
      setListening(true)
      rec.start()
    } catch {
      setListening(false)
      setVoiceErr('Could not start voice input.')
    }
  }

  useEffect(() => {
    const el = taRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(148, Math.max(26, el.scrollHeight))}px`
  }, [draft])

  useEffect(() => {
    if (picker?.mode === 'button') {
      requestAnimationFrame(() => searchRef.current?.focus())
    }
  }, [picker?.mode])

  const insertSkill = (name: string) => {
    if (!picker) return
    const next =
      picker.mode === 'slash'
        ? `${draft.slice(0, picker.start)}/${name} ${draft.slice(picker.end)}`
        : draft.trim()
          ? `${draft} /${name} `
          : `/${name} `
    setDraft(next)
    setPicker(null)
    requestAnimationFrame(() => {
      taRef.current?.focus()
      const pos = next.length
      taRef.current?.setSelectionRange(pos, pos)
    })
  }

  const submit = async () => {
    const clean = draft.trim()
    if (!clean || sending) return
    if (listening) {
      try { recRef.current?.stop() } catch {}
      setListening(false)
    }
    setSending(true)
    try {
      await onSend(clean)
      setDraft('')
      setPicker(null)
    } finally {
      setSending(false)
    }
  }

  const onChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value
    setDraft(val)
    const caret = e.target.selectionStart ?? val.length
    const trig = matchSlashTrigger(val, caret)
    if (trig) {
      setPicker({ mode: 'slash', ...trig, index: 0 })
    } else if (picker?.mode === 'slash') {
      setPicker(null)
    }
  }

  const onPickerKey = (e: React.KeyboardEvent): boolean => {
    if (!picker) return false
    if (e.key === 'Escape') {
      e.preventDefault()
      setPicker(null)
      taRef.current?.focus()
      return true
    }
    if (e.key === 'ArrowDown' && matched.length) {
      e.preventDefault()
      setPicker((p) => (p ? { ...p, index: (p.index + 1) % matched.length } : null))
      return true
    }
    if (e.key === 'ArrowUp' && matched.length) {
      e.preventDefault()
      setPicker((p) => (p ? { ...p, index: (p.index - 1 + matched.length) % matched.length } : null))
      return true
    }
    if ((e.key === 'Enter' || e.key === 'Tab') && matched[picker.index]) {
      e.preventDefault()
      insertSkill(matched[picker.index].name)
      return true
    }
    return false
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (onPickerKey(e)) return
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault()
      submit()
    } else if (
      e.key === 'Enter' &&
      !e.shiftKey &&
      !e.altKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      !isCoarsePointer()
    ) {
      e.preventDefault()
      submit()
    }
  }

  return (
    <div className="safe-bottom relative shrink-0 bg-[var(--canvas)] px-3 pt-1.5 pb-3 md:px-6">
      <div className="mx-auto max-w-[760px] space-y-2">
        {picker ? (
          <div
            role="dialog"
            aria-label="Skills"
            className="anim-sheet overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--surface)] shadow-[var(--shadow-lg)]"
          >
            <div className="flex items-center justify-between border-b border-[var(--line-soft)] px-3.5 py-2">
              <span className="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--ink-faint)]">
                Skills
              </span>
              <button
                type="button"
                onClick={() => {
                  setPicker(null)
                  taRef.current?.focus()
                }}
                aria-label="Close skills"
                className="focus-ring grid h-7 w-7 place-items-center rounded-lg text-[var(--ink-mute)] hover:bg-[var(--well)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {picker.mode === 'button' ? (
              <div className="border-b border-[var(--line-soft)] px-3 py-2">
                <input
                  ref={searchRef}
                  id="rc-skill-search"
                  name="skill-search"
                  aria-label="Search skills"
                  type="text"
                  value={picker.query}
                  onChange={(e) => setPicker((p) => (p ? { ...p, query: e.target.value, index: 0 } : null))}
                  onKeyDown={onPickerKey}
                  placeholder="Search skills…"
                  className="focus-ring w-full rounded-lg bg-[var(--well)] px-3 py-1.5 text-[15px] text-[var(--ink)] placeholder:text-[var(--ink-faint)]"
                />
              </div>
            ) : null}
            <div className="thin-scroll max-h-[240px] overflow-y-auto p-1.5" role="listbox">
              {matched.length === 0 ? (
                <div className="px-3 py-6 text-center text-[13px] text-[var(--ink-mute)]">
                  No matching skills.
                </div>
              ) : (
                matched.map((sk, idx) => (
                  <button
                    key={sk.name}
                    type="button"
                    role="option"
                    aria-selected={idx === picker.index}
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={() => insertSkill(sk.name)}
                    className={`focus-ring flex w-full min-h-[44px] items-start justify-between gap-2 rounded-xl px-3 py-2 text-left ${
                      idx === picker.index ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--well)]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-semibold text-[var(--ink)]">/{sk.name}</div>
                      {sk.description ? (
                        <div className="truncate text-[12px] text-[var(--ink-mute)]">{sk.description}</div>
                      ) : null}
                    </div>
                    {sk.sources?.length ? (
                      <span className="shrink-0 text-[11px] text-[var(--ink-faint)]">{sk.sources.join(' · ')}</span>
                    ) : null}
                  </button>
                ))
              )}
            </div>
          </div>
        ) : null}

        {queue.length > 0 ? (
          <div className="space-y-1">
            {queue.map((item, i) => (
              <div
                key={`${i}-${item.slice(0, 16)}`}
                className="flex items-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-[12.5px]"
              >
                <span className="shrink-0 rounded-full bg-[var(--well)] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[var(--ink-mute)]">
                  #{i + 1}
                </span>
                <span className="min-w-0 flex-1 truncate text-[var(--ink)]">{item}</span>
                <button
                  type="button"
                  onClick={() => onRemoveQueued(i)}
                  aria-label="Remove queued prompt"
                  className="focus-ring grid h-7 w-7 place-items-center rounded-lg text-[var(--ink-mute)] hover:bg-[var(--well)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        ) : null}

        {voiceErr ? (
          <p role="alert" className="rounded-xl bg-[var(--red-soft)] px-3 py-1.5 text-[12px] text-[var(--red)]">
            {voiceErr}
          </p>
        ) : null}

        <div className="composer-shell flex flex-col gap-1.5 rounded-[22px] border border-[var(--line)] bg-[var(--surface)] px-3.5 pt-2.5 pb-2 shadow-[var(--shadow-sm)] transition-colors">
          <textarea
            ref={taRef}
            id="rc-composer-input"
            name="prompt"
            rows={1}
            value={draft}
            onChange={onChange}
            onKeyDown={onKeyDown}
            placeholder={`Message ${sourceName}…`}
            aria-label={`Message ${sourceName}`}
            className="w-full max-h-[148px] resize-none border-0 bg-transparent px-1 py-0.5 text-[16px] leading-[1.45] text-[var(--ink)] placeholder:text-[var(--ink-faint)] outline-none"
          />
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() =>
                  setPicker((p) => (p?.mode === 'button' ? null : { mode: 'button', start: 0, end: 0, query: '', index: 0 }))
                }
                aria-label="Insert skill"
                className="focus-ring inline-flex h-9 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] font-medium text-[var(--ink-mute)] hover:bg-[var(--well)] hover:text-[var(--ink)]"
              >
                <Zap className="h-3.5 w-3.5" />
                <span>Skills</span>
              </button>
              <button
                type="button"
                onClick={onHandoff}
                aria-label="Hand off to another session"
                className="focus-ring inline-flex h-9 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] font-medium text-[var(--ink-mute)] hover:bg-[var(--well)] hover:text-[var(--ink)]"
              >
                <CornerUpRight className="h-3.5 w-3.5" />
                <span>Hand off</span>
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              {voiceSupported ? (
                <button
                  type="button"
                  onClick={toggleVoice}
                  aria-label={listening ? 'Stop voice prompt' : 'Start voice prompt'}
                  aria-pressed={listening}
                  className={`focus-ring grid h-9 w-9 place-items-center rounded-full transition-colors ${
                    listening
                      ? 'bg-[var(--red-soft)] text-[var(--red)] anim-pulse-dot'
                      : 'text-[var(--ink-mute)] hover:bg-[var(--well)] hover:text-[var(--ink)]'
                  }`}
                >
                  {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                </button>
              ) : null}
              {busy ? (
                <button
                  type="button"
                  onClick={onStop}
                  aria-label="Stop generation"
                  className="focus-ring grid h-9 w-9 place-items-center rounded-full border border-[var(--line)] bg-[var(--well)] text-[var(--ink)] hover:bg-[var(--line)]"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                </button>
              ) : null}
              <button
                type="button"
                onClick={submit}
                disabled={!draft.trim() || sending}
                aria-label={busy ? 'Queue message' : 'Send message'}
                className="focus-ring grid h-9 w-9 place-items-center rounded-full bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:opacity-35"
              >
                <ArrowUp className="h-4.5 w-4.5 stroke-[2.2]" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
