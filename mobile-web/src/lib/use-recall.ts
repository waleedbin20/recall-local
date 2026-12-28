'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { apiFetch, ApiError, setUnauthorizedHandler } from '@/lib/api'
import { cleanTitle, getRunState, type RunState } from '@/lib/utils'
import type { GitDiffInfo, PreviewInfo, RemoteState, RuntimeEvent, SessionDetail, SkillItem, TunnelState } from '@/lib/types'

const SILENT_DROP_MS = 32_000 // Server pings every 12s; reconnect if silent >32s.

export function useRecall() {
  const [state, setState] = useState<RemoteState | null>(null)
  const [authed, setAuthed] = useState(true)
  const [authExpired, setAuthExpired] = useState(false)
  const [connected, setConnected] = useState(false)
  const [connLost, setConnLost] = useState(false)
  const [tunnelState, setTunnelState] = useState<TunnelState>('off')
  const [selectedSid, setSelectedSid] = useState('')
  const [detail, setDetail] = useState<SessionDetail | null>(null)
  const [diff, setDiff] = useState<GitDiffInfo | null>(null)
  const [skills, setSkills] = useState<SkillItem[]>([])
  const [alertsEnabled, setAlertsEnabled] = useState(false)
  const [alertsSupported, setAlertsSupported] = useState(false)
  const [alertsPermission, setAlertsPermission] = useState<NotificationPermission>('default')

  const selRef = useRef('')
  const esRef = useRef<EventSource | null>(null)
  const everConnectedRef = useRef(false)
  const lastBeatRef = useRef(0)
  const retryDelayRef = useRef(1000)
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const autoSelectedRef = useRef(false)
  const alertsRef = useRef(false)
  const prevRunStatesRef = useRef<Map<string, RunState>>(new Map())
  const initializedStatesRef = useRef(false)

  useEffect(() => {
    alertsRef.current = alertsEnabled
  }, [alertsEnabled])

  useEffect(() => {
    if (typeof window === 'undefined' || !('Notification' in window)) return
    setAlertsSupported(true)
    setAlertsPermission(Notification.permission)
    try {
      setAlertsEnabled(localStorage.getItem('rc.alerts') === '1' && Notification.permission === 'granted')
    } catch {}
  }, [])

  const notifySignal = useCallback((title: string, body: string) => {
    if (!alertsRef.current) return
    if (typeof window === 'undefined' || !('Notification' in window)) return
    if (Notification.permission !== 'granted') return
    if (document.visibilityState === 'visible') return
    try {
      new Notification(title, { body, tag: `recall-${title}` })
    } catch {}
  }, [])

  const toggleAlerts = useCallback(async (): Promise<'on' | 'off' | 'denied' | 'unsupported'> => {
    if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported'
    if (alertsEnabled) {
      setAlertsEnabled(false)
      try { localStorage.setItem('rc.alerts', '0') } catch {}
      return 'off'
    }
    let perm = Notification.permission
    if (perm === 'default') {
      perm = await Notification.requestPermission().catch(() => 'denied' as NotificationPermission)
      setAlertsPermission(perm)
    }
    if (perm === 'granted') {
      setAlertsEnabled(true)
      try { localStorage.setItem('rc.alerts', '1') } catch {}
      return 'on'
    }
    setAlertsEnabled(false)
    return 'denied'
  }, [alertsEnabled])

  useEffect(() => {
    selRef.current = selectedSid
  }, [selectedSid])

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setAuthed(false)
      setAuthExpired(true)
      setConnLost(false)
      setConnected(false)
      if (esRef.current) {
        esRef.current.close()
        esRef.current = null
      }
    })
    return () => setUnauthorizedHandler(null)
  }, [])

  const loadDiff = useCallback(async (sid: string, folder: string) => {
    if (!sid || !folder) return
    const df = await apiFetch<GitDiffInfo>(`/api/diff?folder=${encodeURIComponent(folder)}`).catch(() => null)
    if (selRef.current === sid) setDiff(df)
  }, [])

  const loadDetail = useCallback(async (sid: string, includeDiff = false) => {
    if (!sid) return
    const d = await apiFetch<SessionDetail>(`/api/session/${encodeURIComponent(sid)}`)
    if (selRef.current === sid) setDetail(d)
    if (includeDiff && d.folder) {
      await loadDiff(sid, d.folder)
    }
    return d
  }, [loadDiff])

  const refreshState = useCallback(async () => {
    try {
      const st = await apiFetch<RemoteState>('/api/state')
      const nextStates = new Map<string, RunState>()
      for (const s of st.sessions) {
        const rs = getRunState(s)
        nextStates.set(s.sid, rs)
        if (initializedStatesRef.current && rs === 'needs_you' && prevRunStatesRef.current.get(s.sid) !== 'needs_you') {
          notifySignal('Recall · Needs you', cleanTitle(s.title))
        }
      }
      prevRunStatesRef.current = nextStates
      initializedStatesRef.current = true
      setState(st)
      setAuthed(true)
      setAuthExpired(false)
      if (st.tunnelState) setTunnelState(st.tunnelState)
      if (!autoSelectedRef.current && st.sessions.length > 0 && !selRef.current) {
        const live = st.sessions.find((s) => s.running && !s.archived)
        if (live) {
          autoSelectedRef.current = true
          selRef.current = live.sid
          setSelectedSid(live.sid)
          loadDetail(live.sid).catch(() => {})
        }
      } else if (selRef.current && st.sessions.some((s) => s.sid === selRef.current)) {
        loadDetail(selRef.current).catch(() => {})
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return
    }
  }, [loadDetail])

  const loadSkills = useCallback(async () => {
    try {
      const list = await apiFetch<SkillItem[]>('/api/skills')
      setSkills(Array.isArray(list) ? list : [])
    } catch {}
  }, [])

  const connect = useCallback(() => {
    if (esRef.current) {
      esRef.current.close()
      esRef.current = null
    }
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current)
      retryTimerRef.current = null
    }
    const es = new EventSource('/api/events')
    esRef.current = es

    const scheduleReconnect = () => {
      if (retryTimerRef.current) return
      const delay = retryDelayRef.current
      retryDelayRef.current = Math.min(15_000, delay * 2)
      retryTimerRef.current = setTimeout(() => {
        retryTimerRef.current = null
        connect()
      }, delay)
    }

    es.onopen = () => {
      const recovered = everConnectedRef.current
      everConnectedRef.current = true
      lastBeatRef.current = Date.now()
      retryDelayRef.current = 1000
      setConnected(true)
      setConnLost(false)
      setAuthExpired(false)
      if (recovered) refreshState()
    }

    es.addEventListener('ping', (e) => {
      lastBeatRef.current = Date.now()
      try {
        const d = JSON.parse((e as MessageEvent).data) as { tunnelState?: TunnelState }
        if (d.tunnelState) setTunnelState(d.tunnelState)
      } catch {}
    })

    es.addEventListener('tunnel', (e) => {
      lastBeatRef.current = Date.now()
      try {
        const d = JSON.parse((e as MessageEvent).data) as { tunnelState?: TunnelState }
        if (d.tunnelState) setTunnelState(d.tunnelState)
      } catch {}
    })

    es.addEventListener('change', () => {
      lastBeatRef.current = Date.now()
      refreshState()
    })

    es.addEventListener('exit', () => {
      lastBeatRef.current = Date.now()
      refreshState()
    })

    es.addEventListener('preview', (e) => {
      lastBeatRef.current = Date.now()
      try {
        const p = JSON.parse((e as MessageEvent).data) as { sid: string; preview: PreviewInfo | null }
        if (p.sid === selRef.current) {
          setDetail((prev) => (prev ? { ...prev, preview: p.preview || null } : prev))
        }
      } catch {}
    })

    es.addEventListener('auto_approve', (e) => {
      lastBeatRef.current = Date.now()
      try {
        const p = JSON.parse((e as MessageEvent).data) as { autoApprove: boolean }
        setState((prev) => (prev ? { ...prev, autoApprove: Boolean(p.autoApprove) } : prev))
      } catch {}
    })

    es.addEventListener('provider', (e) => {
      lastBeatRef.current = Date.now()
      let ev: RuntimeEvent & { detail?: string }
      try {
        ev = JSON.parse((e as MessageEvent).data)
      } catch {
        return
      }
      if (!ev.sid) return

      setState((prev) => {
        if (!prev) return prev
        return {
          ...prev,
          sessions: prev.sessions.map((s) => {
            if (s.sid !== ev.sid) return s
            const rt = s.runtime || { status: 'running', active: true, queue: [], pendingApprovals: 0 }
            if (ev.kind === 'status') {
              const st = (ev.status || 'running') as typeof rt.status
              const active = st !== 'stopped' && st !== 'error'
              return { ...s, running: Boolean(s.ptyLive || active), runtime: { ...rt, status: st, statusDetail: ev.detail || '', active } }
            }
            if (ev.kind === 'queue') {
              return { ...s, runtime: { ...rt, queue: ev.queue || [], queueCount: (ev.queue || []).length } }
            }
            return s
          }),
        }
      })

      if (ev.kind === 'approval_request' || ev.kind === 'approval_resolved') {
        refreshState()
        return
      }
      if (ev.kind === 'turn_done') {
        notifySignal('Recall · Finished', 'Agent completed its turn.')
      }

      if (ev.sid === selRef.current) {
        setDetail((prev) => {
          if (!prev) return prev
          const rt = prev.runtime || { status: 'running' as const, active: true, queue: [], pendingApprovals: [], events: [] }
          const events = [...(rt.events || [])]
          let status = rt.status
          let statusDetail = rt.statusDetail
          let active = rt.active
          let queue = rt.queue
          let usage = rt.usage

          if (ev.kind === 'status') {
            status = (ev.status || 'running') as typeof status
            statusDetail = ev.detail || ''
            active = status !== 'stopped' && status !== 'error'
          } else if (ev.kind === 'queue') {
            queue = ev.queue || []
          } else if (ev.kind === 'usage') {
            usage = { used: ev.used || 0, size: ev.size || 0 }
          } else if (ev.kind === 'assistant_delta' || ev.kind === 'thought_delta') {
            let matchIdx = -1
            for (let i = events.length - 1; i >= 0; i--) {
              const x = events[i]
              if (x.kind === ev.kind && (!ev.messageId || x.messageId === ev.messageId)) {
                matchIdx = i
                break
              }
            }
            if (matchIdx >= 0) {
              const cur = events[matchIdx]
              events[matchIdx] = { ...cur, text: (cur.text || '') + (ev.text || ''), ts: ev.ts || cur.ts }
            } else {
              events.push(ev)
            }
          } else {
            events.push(ev)
          }

          return {
            ...prev,
            runtime: { ...rt, status, statusDetail, active, queue, usage, events: events.slice(-300) },
          }
        })
      }
    })

    es.onerror = () => {
      setConnected(false)
      if (everConnectedRef.current) setConnLost(true)
      fetch('/api/state', { credentials: 'same-origin' })
        .then((res) => {
          if (res.status === 401) {
            setAuthed(false)
            setAuthExpired(true)
            setConnLost(false)
            es.close()
            esRef.current = null
            return
          }
          scheduleReconnect()
        })
        .catch(() => scheduleReconnect())
    }
  }, [refreshState])

  // Watchdog catches silent half-open TCP drops common on Cloudflare / cellular networks.
  useEffect(() => {
    const id = setInterval(() => {
      if (!authed || !everConnectedRef.current || !lastBeatRef.current) return
      if (Date.now() - lastBeatRef.current > SILENT_DROP_MS) {
        setConnected(false)
        setConnLost(true)
        connect()
      }
    }, 6000)
    return () => clearInterval(id)
  }, [authed, connect])

  // Instant reconnect on wake / tab return / network switch.
  useEffect(() => {
    const revive = () => {
      if (!authed) return
      if (!esRef.current || esRef.current.readyState === EventSource.CLOSED || Date.now() - lastBeatRef.current > 18_000) {
        connect()
      }
      refreshState()
    }
    const onVis = () => { if (document.visibilityState === 'visible') revive() }
    window.addEventListener('online', revive)
    window.addEventListener('pageshow', revive)
    window.addEventListener('focus', revive)
    document.addEventListener('visibilitychange', onVis)
    return () => {
      window.removeEventListener('online', revive)
      window.removeEventListener('pageshow', revive)
      window.removeEventListener('focus', revive)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [authed, connect, refreshState])

  useEffect(() => {
    refreshState().then(() => {
      connect()
      loadSkills()
    })
    return () => {
      if (esRef.current) esRef.current.close()
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const openSession = useCallback(
    async (sid: string, includeDiff = false) => {
      setSelectedSid(sid)
      selRef.current = sid
      setDiff(null)
      await loadDetail(sid, includeDiff)
    },
    [loadDetail],
  )

  const afterPair = useCallback(() => {
    setAuthed(true)
    setAuthExpired(false)
    setConnLost(false)
    refreshState().then(() => {
      connect()
      loadSkills()
    })
  }, [connect, loadSkills, refreshState])

  return {
    state,
    setState,
    authed,
    authExpired,
    connected,
    connLost,
    tunnelState,
    selectedSid,
    detail,
    setDetail,
    diff,
    setDiff,
    skills,
    refreshState,
    loadDetail,
    loadDiff,
    openSession,
    reconnect: () => {
      setConnLost(true)
      retryDelayRef.current = 1000
      connect()
      refreshState()
    },
    alertsEnabled,
    alertsSupported,
    alertsPermission,
    toggleAlerts,
    afterPair,
  }
}
