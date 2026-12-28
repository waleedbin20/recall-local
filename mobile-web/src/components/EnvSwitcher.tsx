'use client'
import React, { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, Laptop, Plus, RefreshCw, ShieldCheck, Trash2, X, ExternalLink } from 'lucide-react'
import type { TunnelState } from '@/lib/types'

export interface SavedEnv {
  id: string
  name: string
  url: string
}

const STORAGE_KEY = 'rc.envs'

function isPrivateLanHost(host: string): boolean {
  if (host === 'localhost' || host === '127.0.0.1') return true
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (!m) return false
  const [a, b, c, d] = m.slice(1).map(Number)
  if ([a, b, c, d].some((n) => n < 0 || n > 255)) return false
  if (a === 10) return true
  if (a === 192 && b === 168) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  return false
}

export function validateEnvUrl(raw: string): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = raw.trim()
  if (!trimmed) return { ok: false, error: 'Enter the machine URL.' }
  let u: URL
  try {
    u = new URL(trimmed)
  } catch {
    return { ok: false, error: 'Enter a valid URL (e.g. https://recall.example.com).' }
  }
  if (u.username || u.password) {
    return { ok: false, error: 'Do not include credentials or tokens in the URL.' }
  }
  if (u.protocol === 'https:') {
    return { ok: true, url: u.origin }
  }
  if (u.protocol === 'http:' && isPrivateLanHost(u.hostname)) {
    return { ok: true, url: u.origin }
  }
  return { ok: false, error: 'Remote URLs must use HTTPS. HTTP is only allowed for localhost or private LAN IPs.' }
}

function loadEnvs(): SavedEnv[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]')
    if (!Array.isArray(raw)) return []
    const out: SavedEnv[] = []
    for (const item of raw) {
      if (!item || typeof item.id !== 'string' || typeof item.name !== 'string' || typeof item.url !== 'string') continue
      const checked = validateEnvUrl(item.url)
      if (checked.ok) out.push({ id: item.id, name: item.name.slice(0, 48), url: checked.url })
    }
    return out.slice(0, 20)
  } catch {
    return []
  }
}

function saveEnvs(list: SavedEnv[]) {
  try {
    // Store origin labels only — never pairing tokens or cookies.
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list))
  } catch {}
}

export function EnvSwitcher({
  connected,
  tunnelState,
  autoApprove,
  onReconnect,
  onSync,
  onToggleAutoApprove,
}: {
  connected: boolean
  tunnelState: TunnelState
  autoApprove: boolean
  onReconnect: () => void
  onSync: () => void
  onToggleAutoApprove: () => void
}) {
  const [open, setOpen] = useState(false)
  const [mounted, setMounted] = useState(false)
  const [envs, setEnvs] = useState<SavedEnv[]>([])
  const [origin, setOrigin] = useState('')
  const [hostLabel, setHostLabel] = useState('This machine')
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [urlInput, setUrlInput] = useState('')
  const [err, setErr] = useState('')

  useEffect(() => {
    setMounted(true)
    setEnvs(loadEnvs())
    setOrigin(window.location.origin)
    const h = window.location.hostname
    setHostLabel(h === '127.0.0.1' || h === 'localhost' ? 'This PC' : h.split('.')[0] || 'Remote')
  }, [])

  const tunnelLabel =
    tunnelState === 'connected'
      ? 'Tunnel live'
      : tunnelState === 'reconnecting'
        ? 'Tunnel retrying'
        : tunnelState === 'starting'
          ? 'Tunnel starting'
          : tunnelState === 'error'
            ? 'Tunnel error'
            : connected
              ? 'Local / LAN'
              : 'Reconnecting'

  const pillTone = !connected || tunnelState === 'reconnecting' || tunnelState === 'error'
    ? 'bg-[var(--amber-soft)] text-[var(--amber)]'
    : 'bg-[var(--green-soft)] text-[var(--green)]'

  const addEnv = (e: React.FormEvent) => {
    e.preventDefault()
    const cleanName = name.trim()
    if (!cleanName) {
      setErr('Give this machine a short name.')
      return
    }
    const checked = validateEnvUrl(urlInput)
    if (!checked.ok) {
      setErr(checked.error)
      return
    }
    if (checked.url === origin) {
      setErr('This machine is already active.')
      return
    }
    const next = [...envs.filter((x) => x.url !== checked.url), { id: `${Date.now()}`, name: cleanName, url: checked.url }]
    setEnvs(next)
    saveEnvs(next)
    setName('')
    setUrlInput('')
    setErr('')
    setAdding(false)
  }

  const removeEnv = (id: string) => {
    const next = envs.filter((x) => x.id !== id)
    setEnvs(next)
    saveEnvs(next)
  }

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label="Switch environment or machine"
        className={`focus-ring inline-flex min-h-[34px] max-w-[160px] items-center gap-1.5 rounded-full px-2.5 text-[11.5px] font-semibold transition-colors ${pillTone}`}
      >
        <span
          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
            connected && tunnelState !== 'reconnecting' && tunnelState !== 'error' ? 'bg-[var(--green)]' : 'bg-[var(--amber)] anim-pulse-dot'
          }`}
        />
        <span className="truncate">{connected ? hostLabel : 'Syncing'}</span>
        <ChevronDown className="h-3 w-3 shrink-0 opacity-75" />
      </button>

      {open && mounted
        ? createPortal(
            <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 p-0 backdrop-blur-[1px] sm:items-start sm:justify-end sm:bg-transparent sm:p-0 sm:pt-14 sm:pr-4 sm:backdrop-blur-none" role="dialog" aria-modal="true" aria-label="Environments">
          <button
            type="button"
            aria-label="Close environments"
            onClick={() => setOpen(false)}
            className="fixed inset-0 cursor-default"
          />
          <div className="anim-sheet relative z-10 safe-bottom w-full max-w-[360px] rounded-t-3xl border border-[var(--line)] bg-[var(--surface)] p-4 shadow-[var(--shadow-lg)] sm:rounded-2xl space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Laptop className="h-4 w-4 text-[var(--accent)]" />
                <h2 className="text-[14.5px] font-semibold text-[var(--ink)]">Environments</h2>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close environments menu"
                className="focus-ring grid h-8 w-8 place-items-center rounded-lg text-[var(--ink-mute)] hover:bg-[var(--well)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Active environment card + daemon toggles */}
            <div className="rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)]/55 p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-[13.5px] font-semibold text-[var(--ink)]">{hostLabel}</div>
                  <div className="truncate font-mono text-[11px] text-[var(--ink-mute)]">{origin || 'Current origin'}</div>
                </div>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${pillTone}`}>
                  {tunnelLabel}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => { onReconnect(); setOpen(false) }}
                  className="focus-ring inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 text-[12px] font-medium text-[var(--ink)] hover:bg-[var(--well)]"
                >
                  <RefreshCw className="h-3 w-3" /> Reconnect
                </button>
                <button
                  type="button"
                  onClick={() => { onSync(); setOpen(false) }}
                  className="focus-ring inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 text-[12px] font-medium text-[var(--ink)] hover:bg-[var(--well)]"
                >
                  Sync now
                </button>
                <button
                  type="button"
                  onClick={onToggleAutoApprove}
                  className={`focus-ring inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2.5 text-[12px] font-medium ${
                    autoApprove
                      ? 'bg-[var(--green-soft)] text-[var(--green)]'
                      : 'border border-[var(--line)] bg-[var(--surface)] text-[var(--ink-mute)]'
                  }`}
                >
                  <ShieldCheck className="h-3 w-3" />
                  {autoApprove ? 'Auto ON' : 'Auto OFF'}
                </button>
              </div>
            </div>

            {/* Saved remote machines */}
            {envs.length > 0 ? (
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-faint)]">
                  Saved machines
                </div>
                {envs.map((env) => (
                  <div key={env.id} className="flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--well)]/60 px-3 py-2">
                    <button
                      type="button"
                      onClick={() => window.location.assign(env.url)}
                      className="focus-ring flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[13px] font-medium text-[var(--ink)]">{env.name}</div>
                        <div className="truncate font-mono text-[11px] text-[var(--ink-faint)]">{env.url}</div>
                      </div>
                      <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[var(--ink-mute)]" />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeEnv(env.id)}
                      aria-label={`Remove ${env.name}`}
                      className="focus-ring grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[var(--ink-faint)] hover:bg-[var(--red-soft)] hover:text-[var(--red)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}

            {/* Add machine form */}
            {adding ? (
              <form onSubmit={addEnv} className="space-y-2 rounded-xl border border-[var(--line)] bg-[var(--well)]/50 p-3">
                <input
                  id="env-name"
                  name="env-name"
                  aria-label="Machine name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Name (e.g. Home Workstation)"
                  className="focus-ring w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-[14px] text-[var(--ink)]"
                />
                <input
                  id="env-url"
                  name="env-url"
                  aria-label="Machine HTTPS URL"
                  type="url"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="https://recall.example.com"
                  className="focus-ring w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-[14px] text-[var(--ink)]"
                />
                {err ? <p role="alert" className="text-[12px] text-[var(--red)]">{err}</p> : null}
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => { setAdding(false); setErr('') }}
                    className="focus-ring min-h-[34px] rounded-lg border border-[var(--line)] px-3 text-[12px] text-[var(--ink-mute)]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="focus-ring min-h-[34px] rounded-lg bg-[var(--accent)] px-3 text-[12px] font-semibold text-[var(--accent-ink)]"
                  >
                    Save
                  </button>
                </div>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => setAdding(true)}
                className="focus-ring flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-[var(--line)] text-[13px] font-medium text-[var(--ink-mute)] hover:border-[var(--accent-border)] hover:text-[var(--ink)]"
              >
                <Plus className="h-4 w-4" /> Add paired machine
              </button>
            )}

            <p className="text-[11px] leading-relaxed text-[var(--ink-faint)]">
              Stores machine labels and origins only — no pairing tokens or cookies are saved here. Each machine authenticates with its own HttpOnly session cookie.
            </p>
          </div>
        </div>,
            document.body,
          )
        : null}
    </div>
  )
}
