'use client'
import React, { useState } from 'react'
import { apiFetch } from '@/lib/api'

export function PairScreen({
  expired,
  onPaired,
}: {
  expired?: boolean
  onPaired: () => void
}) {
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const clean = token.trim()
    if (!clean) {
      setError('Enter the pairing token from Recall Desktop.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await apiFetch('/api/pair', { method: 'POST', body: JSON.stringify({ token: clean }) })
      onPaired()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid pairing token.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-[var(--canvas)] px-5">
      <form
        onSubmit={submit}
        className="anim-enter w-full max-w-[380px] rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6 shadow-[var(--shadow-sm)]"
      >
        <div className="mb-4 flex items-center gap-2.5">
          <div className="grid h-9 w-9 place-items-center rounded-xl bg-[var(--accent)] text-[var(--accent-ink)]">
            <svg width="18" height="18" viewBox="0 0 32 32" fill="none" aria-hidden="true">
              <path d="M3 20V11Q3 8 6 6L13 2Q16 0 19 2L28 7L22 11L16 7L9 11V23Z" fill="currentColor" />
              <path d="M12 29V15L17 12L23 15L17 18V26Z" fill="currentColor" opacity=".75" />
              <path d="M29 10V20Q29 23 26 25L18 30L18 23L23 20V14Z" fill="currentColor" opacity=".5" />
            </svg>
          </div>
          <div>
            <h1 className="text-[18px] font-semibold tracking-tight text-[var(--ink)]">Recall</h1>
            <p className="text-[12.5px] text-[var(--ink-mute)]">Remote Control</p>
          </div>
        </div>

        <p className="mb-4 text-[13.5px] leading-relaxed text-[var(--ink-mute)]">
          {expired
            ? 'Your pairing session expired or was rotated. Enter your token or scan the QR code in Recall Desktop.'
            : 'Scan the QR code in Recall Desktop → Settings → Remote Control, or paste your pairing token.'}
        </p>

        <label htmlFor="pair-token" className="mb-1.5 block text-[12px] font-medium text-[var(--ink-mute)]">
          Pairing token
        </label>
        <input
          id="pair-token"
          type="password"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="Paste pairing token"
          autoComplete="off"
          className="focus-ring mb-2 w-full rounded-xl border border-[var(--line)] bg-[var(--well)] px-3.5 py-2.5 text-[16px] text-[var(--ink)] placeholder:text-[var(--ink-faint)]"
        />

        {error ? (
          <p role="alert" className="mb-3 rounded-lg bg-[var(--red-soft)] px-3 py-2 text-[12.5px] text-[var(--red)]">
            {error}
          </p>
        ) : null}

        <button
          type="submit"
          disabled={busy}
          className="focus-ring mt-1 min-h-[44px] w-full rounded-xl bg-[var(--accent)] px-4 text-[14.5px] font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:opacity-60"
        >
          {busy ? 'Connecting…' : 'Connect'}
        </button>
      </form>
    </div>
  )
}
