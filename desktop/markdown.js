(function (root, factory) {
  const api = factory()
  if (typeof module === 'object' && module.exports) module.exports = api
  if (root) root.RecallMarkdown = api
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict'

  function esc(s) {
    return String(s ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;')
  }

  function stripXml(raw) {
    const t = String(raw ?? '')
    if (!t.includes('<')) return t
    const m = t.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/)
    if (m) return m[1].trim()
    return t
      .replace(
        /<(?:ADDITIONAL_METADATA|USER_SETTINGS_CHANGE)>[\s\S]*?<\/(?:ADDITIONAL_METADATA|USER_SETTINGS_CHANGE)>/g,
        '',
      )
      .trim()
  }

  function sanitizeUrl(raw) {
    const trimmed = String(raw ?? '').trim()
    if (!trimmed) return ''
    // Reject control characters and whitespace obfuscation inside protocol prefix.
    if (/[\x00-\x1f\x7f]/.test(trimmed)) return ''
    // Reject protocol-relative URLs (//evil.com).
    if (trimmed.startsWith('//')) return ''
    try {
      const u = new URL(trimmed)
      if (u.protocol === 'https:' || u.protocol === 'http:' || u.protocol === 'mailto:') {
        return u.href
      }
      return ''
    } catch {
      return ''
    }
  }

  function formatInline(rawText) {
    const text = String(rawText ?? '')
    // Protect inline code spans first so markers inside backticks stay literal.
    const slots = []
    const hold = (html) => {
      const id = slots.length
      slots.push(html)
      return `\u0000${id}\u0000`
    }

    let out = text.replace(/`([^`\n]+)`/g, (_, code) => hold(`<code class="inline-code">${esc(code)}</code>`))

    // Safe Markdown links: [label](url). Supports balanced parens in simple URLs.
    out = out.replace(/\[([^\]\n]+)\]\(([^\s()]+(?:\([^\s()]*\)[^\s()]*)*)\)/g, (_, label, url) => {
      const safe = sanitizeUrl(url)
      const labelHtml = formatInlinePlain(esc(label))
      if (!safe) return hold(labelHtml)
      return hold(
        `<a class="md-link" href="${esc(safe)}" target="_blank" rel="noopener noreferrer">${labelHtml}</a>`,
      )
    })

    // Escape remaining literal text BEFORE applying emphasis markers.
    out = esc(out)
    out = formatInlinePlain(out)

    // Restore protected HTML slots.
    return out.replace(/\u0000(\d+)\u0000/g, (_, idx) => slots[Number(idx)] ?? '')
  }

  function formatInlinePlain(escaped) {
    return escaped
      .replace(/~~([^~\n]+?)~~/g, '<del class="md-del">$1</del>')
      .replace(/\*\*([^\n]+?)\*\*/g, '<strong>$1</strong>')
      .replace(/__([^\n]+?)__/g, '<strong>$1</strong>')
      .replace(/(^|[^\w*])\*([^*\n]+?)\*(?=[^\w*]|$)/g, '$1<em>$2</em>')
      .replace(/(^|[^\w_])_([^_\n]+?)_(?=[^\w_]|$)/g, '$1<em>$2</em>')
  }

  function renderCodeBlock(lang, code, codeCopy) {
    const cleanLang = String(lang || '').trim().replace(/[^a-zA-Z0-9_+#.-]/g, '').slice(0, 24)
    const body = String(code ?? '').replace(/\n$/, '')
    const copyBtn = codeCopy
      ? `<button type="button" class="md-copy-code t-press t-focus-ring" data-copy-code="1" aria-label="Copy code">Copy</button>`
      : ''
    return (
      `<div class="code md-code">` +
      `<div class="code-head between"><span>${esc(cleanLang || 'code')}</span>${copyBtn}</div>` +
      `<pre><code>${esc(body)}</code></pre>` +
      `</div>`
    )
  }

  function splitTableRow(line) {
    let s = line.trim()
    if (s.startsWith('|')) s = s.slice(1)
    if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1)
    const cells = []
    let cur = ''
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '\\' && s[i + 1] === '|') {
        cur += '|'
        i++
      } else if (s[i] === '|') {
        cells.push(cur.trim())
        cur = ''
      } else {
        cur += s[i]
      }
    }
    cells.push(cur.trim())
    return cells
  }

  function parseAlignRow(line) {
    const cells = splitTableRow(line)
    if (!cells.length) return null
    const aligns = []
    for (const c of cells) {
      if (!/^:?-{3,}:?$/.test(c)) return null
      if (c.startsWith(':') && c.endsWith(':')) aligns.push('center')
      else if (c.endsWith(':')) aligns.push('right')
      else aligns.push('left')
    }
    return aligns
  }

  function renderListBlock(items) {
    if (!items.length) return ''
    let html = ''
    const stack = []
    const closeTo = (depth) => {
      while (stack.length > depth) {
        const top = stack.pop()
        html += `</${top.tag}>`
      }
    }
    for (const item of items) {
      const targetDepth = item.indent
      while (stack.length && stack[stack.length - 1].indent > targetDepth) {
        html += `</${stack.pop().tag}>`
      }
      if (!stack.length || stack[stack.length - 1].indent < targetDepth) {
        const tag = item.ordered ? 'ol' : 'ul'
        const cls = item.ordered ? 'md-ol' : 'md-ul'
        html += `<${tag} class="${cls}">`
        stack.push({ tag, indent: targetDepth })
      } else if (stack[stack.length - 1].tag !== (item.ordered ? 'ol' : 'ul')) {
        html += `</${stack.pop().tag}>`
        const tag = item.ordered ? 'ol' : 'ul'
        const cls = item.ordered ? 'md-ol' : 'md-ul'
        html += `<${tag} class="${cls}">`
        stack.push({ tag, indent: targetDepth })
      }
      html += `<li>${formatInline(item.text)}</li>`
    }
    closeTo(0)
    return html
  }

  function renderMarkdown(raw, opts = {}) {
    const codeCopy = opts.codeCopy !== false
    const text = stripXml(raw).replace(/\r\n?/g, '\n')
    if (!text) return ''
    const lines = text.split('\n')
    const out = []
    let i = 0

    while (i < lines.length) {
      const line = lines[i]
      const trimmed = line.trim()

      if (!trimmed) {
        i++
        continue
      }

      // Fenced code block (``` or ~~~), also handles unclosed fences while streaming.
      const fenceMatch = line.match(/^\s*(`{3,}|~{3,})([^\n]*)$/)
      if (fenceMatch) {
        const fence = fenceMatch[1]
        const fenceChar = fence[0]
        const minLen = fence.length
        const lang = fenceMatch[2].trim().split(/\s+/)[0] || ''
        const buf = []
        i++
        while (i < lines.length) {
          const closeRe = new RegExp(`^\\s*${fenceChar}{${minLen},}\\s*$`)
          if (closeRe.test(lines[i])) {
            i++
            break
          }
          buf.push(lines[i])
          i++
        }
        out.push(renderCodeBlock(lang, buf.join('\n'), codeCopy))
        continue
      }

      // Horizontal rule.
      if (/^(?:---+|\*\*\*+|___+)$/.test(trimmed)) {
        out.push('<hr class="md-hr" />')
        i++
        continue
      }

      // ATX heading.
      const hMatch = trimmed.match(/^(#{1,6})\s+(.+?)\s*#*$/)
      if (hMatch) {
        const lvl = hMatch[1].length
        out.push(`<h${lvl} class="md-h md-h${lvl}">${formatInline(hMatch[2])}</h${lvl}>`)
        i++
        continue
      }

      // GFM table (header line + separator line).
      if (i + 1 < lines.length && trimmed.includes('|')) {
        const aligns = parseAlignRow(lines[i + 1])
        if (aligns) {
          const headCells = splitTableRow(line)
          if (headCells.length === aligns.length) {
            const ths = headCells
              .map((c, idx) => `<th style="text-align:${aligns[idx]}">${formatInline(c)}</th>`)
              .join('')
            i += 2
            const rowsHtml = []
            while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
              const cells = splitTableRow(lines[i])
              const tds = aligns
                .map((al, idx) => `<td style="text-align:${al}">${formatInline(cells[idx] ?? '')}</td>`)
                .join('')
              rowsHtml.push(`<tr>${tds}</tr>`)
              i++
            }
            out.push(
              `<div class="md-table-wrap"><table class="md-table"><thead><tr>${ths}</tr></thead>` +
                (rowsHtml.length ? `<tbody>${rowsHtml.join('')}</tbody>` : '') +
                `</table></div>`,
            )
            continue
          }
        }
      }

      // Blockquote.
      if (/^>\s?/.test(trimmed)) {
        const qLines = []
        while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
          qLines.push(lines[i].trim().replace(/^>\s?/, ''))
          i++
        }
        out.push(
          `<blockquote class="md-quote">${qLines.map((q) => (q ? `<p>${formatInline(q)}</p>` : '')).join('')}</blockquote>`,
        )
        continue
      }

      // Unordered / ordered list.
      const listMatch = line.match(/^(\s*)([-*•]|\d+\.)\s+(.*)$/)
      if (listMatch) {
        const items = []
        while (i < lines.length) {
          const lm = lines[i].match(/^(\s*)([-*•]|\d+\.)\s+(.*)$/)
          if (!lm) break
          items.push({
            indent: Math.floor(lm[1].replace(/\t/g, '  ').length / 2),
            ordered: /^\d+\.$/.test(lm[2]),
            text: lm[3],
          })
          i++
        }
        out.push(renderListBlock(items))
        continue
      }

      // Paragraph (stops before block-level triggers).
      const pLines = []
      while (i < lines.length) {
        const ln = lines[i]
        const tr = ln.trim()
        if (!tr) break
        if (
          /^\s*(`{3,}|~{3,})/.test(ln) ||
          /^#{1,6}\s+/.test(tr) ||
          /^(?:---+|\*\*\*+|___+)$/.test(tr) ||
          /^>\s?/.test(tr) ||
          /^(\s*)([-*•]|\d+\.)\s+/.test(ln) ||
          (i + 1 < lines.length && tr.includes('|') && parseAlignRow(lines[i + 1]))
        ) {
          break
        }
        pLines.push(formatInline(ln))
        i++
      }
      out.push(`<p>${pLines.join('<br />')}</p>`)
    }

    return out.join('')
  }

  return { esc, stripXml, sanitizeUrl, renderMarkdown }
})
