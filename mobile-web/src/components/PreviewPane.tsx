'use client'
import React, { useEffect, useState } from 'react'
import { ExternalLink, RefreshCw, Square, Play } from 'lucide-react'
import { apiFetch } from '@/lib/api'
import type { PreviewInfo, SessionDetail } from '@/lib/types'

export function PreviewPane({
  sid,
  detail,
  onRefresh,
  onPreviewChange,
}: {
  sid: string
  detail: SessionDetail
  onRefresh: () => Promise<void>
  onPreviewChange: (pv: PreviewInfo | null) => void
}) {
  const pv = detail.preview
  const owned = detail.ownedPorts || []
  const [portInput, setPortInput] = useState(String(pv?.port || owned[0]?.port || ''))
  const [label, setLabel] = useState(pv?.label || '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [forceInline, setForceInline] = useState(false)
  const [frameKey, setFrameKey] = useState(0)
  const [isHiDpiChromium, setIsHiDpiChromium] = useState(false)
  const [dprPct, setDprPct] = useState(100)

  useEffect(() => {
    if (pv?.port) setPortInput(String(pv.port))
    else if (!portInput && owned[0]?.port) setPortInput(String(owned[0].port))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pv?.port, owned[0]?.port])

  useEffect(() => {
    const dpr = window.devicePixelRatio || 1
    setDprPct(Math.round(dpr * 100))
    setIsHiDpiChromium(dpr > 1 && /Chrome|Chromium|Edg/i.test(navigator.userAgent || ''))
  }, [])

  const start = async () => {
    const n = Number(portInput)
    if (!Number.isInteger(n) || n < 1024 || n > 65535) {
      setErr('Enter a port from 1024 to 65535.')
      return
    }
    setBusy(true)
    setErr('')
    try {
      const next = await apiFetch<PreviewInfo>('/api/preview/start', {
        method: 'POST',
        body: JSON.stringify({ sid, port: n, label }),
      })
      onPreviewChange(next)
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not start preview.')
    } finally {
      setBusy(false)
    }
  }

  const stop = async () => {
    setBusy(true)
    setErr('')
    setForceInline(false)
    try {
      await apiFetch('/api/preview/stop', { method: 'POST', body: JSON.stringify({ sid }) })
      onPreviewChange(null)
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not stop preview.')
    } finally {
      setBusy(false)
    }
  }

  const showInline = Boolean(pv) && (!isHiDpiChromium || forceInline)

  return (
    <div className="thin-scroll flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-4 md:px-6">
      <div className="mx-auto flex w-full max-w-[760px] flex-1 flex-col gap-3">
        <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4 shadow-[var(--shadow-xs)] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[14.5px] font-semibold text-[var(--ink)]">Session Local Preview</h2>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11.5px] font-medium ${
                pv?.reachable
                  ? 'bg-[var(--green-soft)] text-[var(--green)]'
                  : pv
                    ? 'bg-[var(--amber-soft)] text-[var(--amber)]'
                    : 'bg-[var(--well)] text-[var(--ink-mute)]'
              }`}
            >
              {pv ? (pv.reachable ? `Running · :${pv.port}` : `Unreachable · :${pv.port}`) : 'Stopped'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
            {owned.length > 0 ? (
              <>
                <span className="text-[var(--ink-faint)]">Owned by session:</span>
                {owned.map((p) => (
                  <button
                    key={p.port}
                    type="button"
                    onClick={() => {
                      setPortInput(String(p.port))
                      setErr('')
                    }}
                    className="focus-ring rounded-full border border-[var(--line)] bg-[var(--well)] px-3 py-1 font-mono text-[12px] text-[var(--ink)] hover:border-[var(--accent-border)]"
                  >
                    :{p.port}
                  </button>
                ))}
              </>
            ) : (
              <span className="text-[var(--ink-mute)]">
                {detail.ownedPortsReason || 'No loopback listeners owned by this session’s process tree yet.'}
              </span>
            )}
            <button
              type="button"
              onClick={() => onRefresh()}
              aria-label="Refresh session-owned ports"
              className="focus-ring ml-auto inline-flex items-center gap-1 rounded-lg border border-[var(--line)] px-2.5 py-1 text-[12px] text-[var(--ink-mute)] hover:bg-[var(--well)]"
            >
              <RefreshCw className="h-3 w-3" /> Refresh
            </button>
          </div>

          <div className="flex items-center gap-2">
            <input
              id="pvPortInput"
              name="port"
              type="number"
              min={1024}
              max={65535}
              inputMode="numeric"
              value={portInput}
              onChange={(e) => setPortInput(e.target.value)}
              placeholder="Port"
              aria-label="Session-owned localhost port"
              className="focus-ring w-[108px] shrink-0 rounded-xl border border-[var(--line)] bg-[var(--well)] px-3 py-2 text-[15px] tabular-nums text-[var(--ink)]"
            />
            <input
              id="pvLabelInput"
              name="label"
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Label (optional)"
              aria-label="Preview label"
              className="focus-ring min-w-0 flex-1 rounded-xl border border-[var(--line)] bg-[var(--well)] px-3 py-2 text-[15px] text-[var(--ink)] placeholder:text-[var(--ink-faint)]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {pv ? (
              <>
                <a
                  id="pvOpenTab"
                  href={pv.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="focus-ring inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 text-[13px] font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)]"
                >
                  <ExternalLink className="h-3.5 w-3.5" /> Open tab
                </a>
                <button
                  type="button"
                  onClick={() => setFrameKey((k) => k + 1)}
                  className="focus-ring inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 text-[13px] font-medium text-[var(--ink)] hover:bg-[var(--well)]"
                >
                  <RefreshCw className="h-3.5 w-3.5" /> Reload
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={stop}
                  className="focus-ring inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[var(--red-soft)] px-3 text-[13px] font-medium text-[var(--red)]"
                >
                  <Square className="h-3.5 w-3.5" /> Stop
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={start}
                className="focus-ring inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 text-[13px] font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)]"
              >
                <Play className="h-3.5 w-3.5" /> Start preview
              </button>
            )}
          </div>

          {err ? (
            <div role="alert" className="rounded-xl bg-[var(--red-soft)] px-3 py-2 text-[12.5px] text-[var(--red)]">
              {err}
            </div>
          ) : null}
          {pv?.lastError ? (
            <div className="rounded-xl bg-[var(--amber-soft)] px-3 py-2 text-[12.5px] text-[var(--amber)]">
              {pv.lastError}
            </div>
          ) : null}

          <p className="text-[11.5px] leading-relaxed text-[var(--ink-faint)]">
            Server-enforced ownership: only IPv4 loopback listeners inside this session’s active process tree are allowed. Sandboxed in an opaque origin without Recall cookies or API access. HMR WebSockets are not proxied.
          </p>
        </div>

        {pv && isHiDpiChromium ? (
          <div className="rounded-2xl border border-[var(--accent-border)] bg-[var(--accent-soft)] p-3.5 text-[12.5px] leading-relaxed text-[var(--ink)]">
            <p>
              <strong>HiDPI / mobile emulation ({dprPct}%):</strong> Chromium can clip embedded opaque-origin sandboxed iframes (compositor limitation — isolation is kept strict). Use <strong>Open tab</strong> above as the full-viewport sandboxed fallback.
            </p>
            <button
              type="button"
              onClick={() => setForceInline((v) => !v)}
              className="focus-ring mt-2.5 inline-flex min-h-[34px] items-center rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 text-[12px] font-medium text-[var(--ink)]"
            >
              {forceInline ? 'Hide inline iframe' : 'Show inline iframe anyway'}
            </button>
          </div>
        ) : null}

        {showInline && pv ? (
          <div className="flex min-h-[380px] flex-1 flex-col overflow-hidden rounded-2xl border border-[var(--line)] bg-white">
            <iframe
              key={frameKey}
              id="previewFrame"
              title="Sandboxed session preview"
              sandbox="allow-scripts allow-forms allow-modals"
              referrerPolicy="no-referrer"
              src={pv.url}
              className="block min-h-[380px] w-full flex-1 border-0 bg-white"
            />
          </div>
        ) : !pv ? (
          <div className="py-12 text-center text-[13.5px] text-[var(--ink-mute)]">
            Start a local dev server inside this session, then tap its verified port above.
          </div>
        ) : null}
      </div>
    </div>
  )
}
