'use strict'
const assert = require('node:assert/strict')
const md = require('./markdown.js')

// 1. XML wrapper stripping
assert.equal(md.stripXml('<USER_REQUEST>\nHello world\n</USER_REQUEST>\n<ADDITIONAL_METADATA>x</ADDITIONAL_METADATA>'), 'Hello world')
assert.equal(md.stripXml('Plain message'), 'Plain message')

// 2. HTML escaping / XSS prevention
const xss = md.renderMarkdown('<script>alert(1)</script><img src=x onerror="alert(2)">')
assert.ok(!xss.includes('<script>'), 'raw <script> must be escaped')
assert.ok(!xss.includes('<img'), 'raw <img> must be escaped')
assert.ok(xss.includes('&lt;script&gt;alert(1)&lt;/script&gt;'))

// 3. Dangerous URL protocols blocked
assert.equal(md.sanitizeUrl('javascript:alert(1)'), '')
assert.equal(md.sanitizeUrl('JAVASCRIPT:alert(1)'), '')
assert.equal(md.sanitizeUrl('data:text/html,<script>alert(1)</script>'), '')
assert.equal(md.sanitizeUrl('vbscript:msgbox(1)'), '')
assert.equal(md.sanitizeUrl('//evil.example/path'), '')
assert.equal(md.sanitizeUrl('https://example.com/docs'), 'https://example.com/docs')
assert.equal(md.sanitizeUrl('http://localhost:3000/test'), 'http://localhost:3000/test')
assert.equal(md.sanitizeUrl('mailto:user@example.com'), 'mailto:user@example.com')

const badLink = md.renderMarkdown('[click **here**](javascript:alert(1))')
assert.ok(!badLink.includes('<a '), 'javascript link must not produce <a>')
assert.ok(!badLink.includes('&amp;lt;'), 'unsafe link label must not double-escape')
assert.ok(badLink.includes('<strong>here</strong>'))

const goodLink = md.renderMarkdown('[Docs](https://example.com/a(b))')
assert.ok(goodLink.includes('<a class="md-link" href="https://example.com/a(b)" target="_blank" rel="noopener noreferrer">Docs</a>'))

// 4. Inline code protects syntax inside backticks
const codeInline = md.renderMarkdown('Use `**not bold** and <tag>` safely.')
assert.ok(codeInline.includes('<code class="inline-code">**not bold** and &lt;tag&gt;</code>'))
assert.ok(!codeInline.includes('<strong>'))

// 5. Fenced code block (including unclosed streaming fence) + copy button
const fenced = md.renderMarkdown('```js\nconst x = "<bad>"\n```')
assert.ok(fenced.includes('<span>js</span>'))
assert.ok(fenced.includes('data-copy-code="1"'))
assert.ok(fenced.includes('const x = &quot;&lt;bad&gt;&quot;'))

const unclosed = md.renderMarkdown('```python\nprint("streaming")')
assert.ok(unclosed.includes('<span>python</span>'))
assert.ok(unclosed.includes('print(&quot;streaming&quot;)'))

// 6. Headings, emphasis, strikethrough, blockquote, hr
const blocks = md.renderMarkdown('# Title\n\n**Bold** *ital* ~~gone~~\n\n> Quoted line\n\n---')
assert.ok(blocks.includes('<h1 class="md-h md-h1">Title</h1>'))
assert.ok(blocks.includes('<strong>Bold</strong>'))
assert.ok(blocks.includes('<em>ital</em>'))
assert.ok(blocks.includes('<del class="md-del">gone</del>'))
assert.ok(blocks.includes('<blockquote class="md-quote"><p>Quoted line</p></blockquote>'))
assert.ok(blocks.includes('<hr class="md-hr" />'))

// 7. Nested unordered & ordered lists
const lists = md.renderMarkdown('- One\n  - Nested\n- Two\n\n1. First\n2. Second')
assert.ok(lists.includes('<ul class="md-ul">'))
assert.ok(lists.includes('<li>Nested</li>'))
assert.ok(lists.includes('<ol class="md-ol">'))
assert.ok(lists.includes('<li>First</li>'))

// 8. GFM table with alignment and XSS safety
const table = md.renderMarkdown('| Name | Score |\n| :--- | ---: |\n| <b>Alice</b> | 42 |\n| Bob | 19 |')
assert.ok(table.includes('<div class="md-table-wrap"><table class="md-table">'))
assert.ok(table.includes('style="text-align:left">Name</th>'))
assert.ok(table.includes('style="text-align:right">Score</th>'))
assert.ok(table.includes('&lt;b&gt;Alice&lt;/b&gt;'))
assert.ok(!table.includes('<b>Alice</b>'))

console.log('PASS desktop/markdown.js (all 8 test suites)')
