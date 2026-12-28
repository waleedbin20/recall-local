'use client'
import React, { useState } from 'react'
import { Check, CheckSquare, Copy, Square } from 'lucide-react'
import { stripXml } from './utils'

function safeHref(raw: string): string | null {
  try {
    const u = new URL(raw)
    if (u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'mailto:') {
      return u.href
    }
    return null
  } catch {
    return null
  }
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {}
  }
  return (
    <div className="my-2.5 overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--well)]">
      <div className="flex items-center justify-between border-b border-[var(--line)] px-3 py-1.5 text-[11.5px] font-mono text-[var(--ink-mute)]">
        <span>{lang || 'code'}</span>
        <button
          type="button"
          onClick={copy}
          className="focus-ring inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-sans font-medium text-[var(--ink-mute)] hover:bg-[var(--surface)] hover:text-[var(--ink)]"
          aria-label="Copy code"
        >
          {copied ? <Check className="h-3 w-3 text-[var(--green)]" /> : <Copy className="h-3 w-3" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="m-0 overflow-x-auto p-3 font-mono text-[12.5px] leading-relaxed text-[var(--ink)]">
        <code>{code}</code>
      </pre>
    </div>
  )
}

/** Pure React inline Markdown renderer — zero dangerouslySetInnerHTML. */
function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const out: React.ReactNode[] = []
  let i = 0
  let k = 0
  const pushText = (s: string) => {
    if (s) out.push(s)
  }

  while (i < text.length) {
    // Inline code
    if (text[i] === '`') {
      const end = text.indexOf('`', i + 1)
      if (end > i + 1) {
        out.push(
          <code
            key={`${keyPrefix}-c${k++}`}
            className="rounded-md bg-[var(--well)] px-1.5 py-0.5 font-mono text-[0.88em] text-[var(--ink)]"
          >
            {text.slice(i + 1, end)}
          </code>,
        )
        i = end + 1
        continue
      }
    }
    // Markdown link [label](url) with balanced parens
    if (text[i] === '[') {
      const closeBracket = text.indexOf(']', i + 1)
      if (closeBracket > i + 1 && text[closeBracket + 1] === '(') {
        let depth = 1
        let j = closeBracket + 2
        while (j < text.length && depth > 0) {
          if (text[j] === '(') depth++
          else if (text[j] === ')') depth--
          j++
        }
        if (depth === 0) {
          const label = text.slice(i + 1, closeBracket)
          const rawUrl = text.slice(closeBracket + 2, j - 1).trim()
          const href = safeHref(rawUrl)
          if (href) {
            out.push(
              <a
                key={`${keyPrefix}-a${k++}`}
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[var(--accent)] underline underline-offset-2"
              >
                {renderInline(label, `${keyPrefix}-al${k}`)}
              </a>,
            )
            i = j
            continue
          }
        }
      }
    }
    // Bold **...**
    if (text.startsWith('**', i)) {
      const end = text.indexOf('**', i + 2)
      if (end > i + 2) {
        out.push(
          <strong key={`${keyPrefix}-b${k++}`} className="font-semibold">
            {renderInline(text.slice(i + 2, end), `${keyPrefix}-bl${k}`)}
          </strong>,
        )
        i = end + 2
        continue
      }
    }
    // Strikethrough ~~...~~
    if (text.startsWith('~~', i)) {
      const end = text.indexOf('~~', i + 2)
      if (end > i + 2) {
        out.push(
          <del key={`${keyPrefix}-d${k++}`} className="opacity-65">
            {renderInline(text.slice(i + 2, end), `${keyPrefix}-dl${k}`)}
          </del>,
        )
        i = end + 2
        continue
      }
    }
    // Italic *...*
    if (text[i] === '*' && text[i + 1] !== ' ' && text[i + 1] !== '*') {
      const end = text.indexOf('*', i + 1)
      if (end > i + 1 && text[end - 1] !== ' ') {
        out.push(
          <em key={`${keyPrefix}-i${k++}`} className="italic">
            {renderInline(text.slice(i + 1, end), `${keyPrefix}-il${k}`)}
          </em>,
        )
        i = end + 1
        continue
      }
    }
    // Plain next char
    let next = i + 1
    while (next < text.length && !'`[*~'.includes(text[next])) next++
    pushText(text.slice(i, next))
    i = next
  }
  return out
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim())
}

export function Markdown({ text }: { text: string }) {
  const clean = stripXml(text).replace(/\r\n?/g, '\n')
  if (!clean) return null
  const lines = clean.split('\n')
  const blocks: React.ReactNode[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]
    // Fenced code block
    const fence = /^```([a-zA-Z0-9_+-]*)/.exec(line)
    if (fence) {
      const lang = fence[1] || ''
      const buf: string[] = []
      i++
      while (i < lines.length && !lines[i].startsWith('```')) {
        buf.push(lines[i])
        i++
      }
      if (i < lines.length) i++
      blocks.push(<CodeBlock key={`cb-${i}`} lang={lang} code={buf.join('\n')} />)
      continue
    }
    // Blank line
    if (!line.trim()) {
      i++
      continue
    }
    // Heading
    const h = /^(#{1,6})\s+(.+)$/.exec(line)
    if (h) {
      const lvl = h[1].length
      const cls =
        lvl === 1
          ? 'mt-3.5 mb-1.5 text-[18px] font-semibold tracking-tight'
          : lvl === 2
            ? 'mt-3 mb-1.5 text-[16.5px] font-semibold tracking-tight'
            : 'mt-2.5 mb-1 text-[15px] font-semibold'
      blocks.push(
        <div key={`h-${i}`} className={cls} role="heading" aria-level={lvl}>
          {renderInline(h[2], `h-${i}`)}
        </div>,
      )
      i++
      continue
    }
    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) {
      blocks.push(<hr key={`hr-${i}`} className="my-3 border-0 border-t border-[var(--line)]" />)
      i++
      continue
    }
    // Blockquote
    if (line.startsWith('>')) {
      const qLines: string[] = []
      while (i < lines.length && lines[i].startsWith('>')) {
        qLines.push(lines[i].replace(/^>\s?/, ''))
        i++
      }
      blocks.push(
        <blockquote
          key={`q-${i}`}
          className="my-2 border-l-2 border-[var(--accent)] bg-[var(--well)]/70 px-3 py-1.5 text-[var(--ink-mute)] rounded-r-lg"
        >
          {qLines.map((ql, idx) => (
            <p key={idx} className="my-0.5">
              {renderInline(ql, `q-${i}-${idx}`)}
            </p>
          ))}
        </blockquote>,
      )
      continue
    }
    // GFM table
    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]+\s*$/.test(lines[i + 1])) {
      const header = splitTableRow(line)
      i += 2
      const rows: string[][] = []
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        rows.push(splitTableRow(lines[i]))
        i++
      }
      blocks.push(
        <div key={`t-${i}`} className="my-2.5 overflow-x-auto rounded-xl border border-[var(--line)]">
          <table className="w-full border-collapse text-[13.5px] tabular-nums">
            <thead className="bg-[var(--well)]">
              <tr>
                {header.map((c, ci) => (
                  <th key={ci} className="border-b border-[var(--line)] px-3 py-2 text-left font-semibold">
                    {renderInline(c, `th-${i}-${ci}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri} className="border-b border-[var(--line-soft)] last:border-b-0">
                  {r.map((c, ci) => (
                    <td key={ci} className="px-3 py-1.5 align-top">
                      {renderInline(c, `td-${i}-${ri}-${ci}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      )
      continue
    }
    // Unordered list (with GFM task-list checklist support)
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*+]\s+/, ''))
        i++
      }
      const isTaskList = items.some((it) => /^\[[ xX]\]\s+/.test(it))
      if (isTaskList) {
        blocks.push(
          <ul key={`tl-${i}`} className="my-2 list-none space-y-1.5 pl-0.5" data-task-list="true">
            {items.map((it, idx) => {
              const tm = /^\[([ xX])\]\s+(.*)$/.exec(it)
              if (!tm) {
                return (
                  <li key={idx} className="pl-6">
                    {renderInline(it, `tl-${i}-${idx}`)}
                  </li>
                )
              }
              const done = tm[1].toLowerCase() === 'x'
              return (
                <li key={idx} className="flex items-start gap-2.5 leading-[1.48]">
                  {done ? (
                    <CheckSquare
                      className="mt-0.5 h-4 w-4 shrink-0 text-[var(--green)]"
                      aria-label="Completed"
                    />
                  ) : (
                    <Square
                      className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ink-faint)]"
                      aria-label="Not completed"
                    />
                  )}
                  <span className={done ? 'text-[var(--ink-mute)] line-through decoration-[var(--ink-faint)]/60' : ''}>
                    {renderInline(tm[2], `tl-${i}-${idx}`)}
                  </span>
                </li>
              )
            })}
          </ul>,
        )
      } else {
        blocks.push(
          <ul key={`ul-${i}`} className="my-1.5 list-disc space-y-1 pl-5">
            {items.map((it, idx) => (
              <li key={idx}>{renderInline(it, `ul-${i}-${idx}`)}</li>
            ))}
          </ul>,
        )
      }
      continue
    }
    // Ordered list
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+[.)]\s+/, ''))
        i++
      }
      blocks.push(
        <ol key={`ol-${i}`} className="my-1.5 list-decimal space-y-1 pl-5">
          {items.map((it, idx) => (
            <li key={idx}>{renderInline(it, `ol-${i}-${idx}`)}</li>
          ))}
        </ol>,
      )
      continue
    }
    // Paragraph
    const pLines: string[] = []
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].startsWith('```') &&
      !lines[i].startsWith('#') &&
      !lines[i].startsWith('>') &&
      !/^\s*[-*+]\s+/.test(lines[i]) &&
      !/^\s*\d+[.)]\s+/.test(lines[i])
    ) {
      pLines.push(lines[i])
      i++
    }
    blocks.push(
      <p key={`p-${i}`} className="my-1.5 first:mt-0 last:mb-0 whitespace-pre-wrap break-words">
        {renderInline(pLines.join('\n'), `p-${i}`)}
      </p>,
    )
  }

  return <div className="space-y-0.5 text-[15.2px] leading-[1.6] break-words">{blocks}</div>
}
