import type { SessionSummary, SkillItem } from './types'

export type RunState = 'needs_you' | 'working' | 'ready' | 'idle'

export function pendingApprovalCount(s: SessionSummary): number {
  const pa = s.runtime?.pendingApprovals
  if (typeof pa === 'number') return pa
  if (Array.isArray(pa)) return pa.length
  return 0
}

export function getRunState(s: SessionSummary): RunState {
  if (
    pendingApprovalCount(s) > 0 ||
    s.runtime?.status === 'waiting_approval' ||
    s.runtime?.status === 'error'
  ) {
    return 'needs_you'
  }
  if (s.runtime?.status === 'running' || s.runtime?.status === 'starting') {
    return 'working'
  }
  if (s.running) return 'ready'
  return 'idle'
}

export function runStateLabel(state: RunState): string {
  if (state === 'needs_you') return 'Needs you'
  if (state === 'working') return 'Working'
  if (state === 'ready') return 'Ready'
  return 'Idle'
}

export function stripXml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gi, '')
    .replace(/<local-command-stdout>[\s\S]*?<\/local-command-stdout>/gi, '')
    .replace(/<command-[a-z-]+>[\s\S]*?<\/command-[a-z-]+>/gi, '')
    .trim()
}

export function cleanTitle(raw: unknown): string {
  const s = stripXml(raw).replace(/\s+/g, ' ').trim()
  return s || 'Untitled session'
}

export function baseName(p: unknown): string {
  return String(p ?? '').split(/[\\/]/).filter(Boolean).pop() || ''
}

export function shortTime(iso?: string): string {
  if (!iso) return ''
  const ms = Date.now() - new Date(iso).getTime()
  if (!Number.isFinite(ms)) return ''
  const mins = Math.round(ms / 60000)
  if (mins < 1) return 'now'
  if (mins < 60) return `${mins}m`
  const hrs = Math.round(mins / 60)
  if (hrs < 24) return `${hrs}h`
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export function relSync(iso?: string): string {
  if (!iso) return 'Not synced'
  const ms = Date.now() - new Date(iso).getTime()
  if (!Number.isFinite(ms) || ms < 0) return 'Synced'
  const mins = Math.floor(ms / 60000)
  if (mins < 1) return 'Synced just now'
  if (mins < 60) return `Synced ${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `Synced ${hrs}h ago`
  return `Synced ${Math.floor(hrs / 24)}d ago`
}

export function formatBytes(n?: number): string {
  if (!n || !Number.isFinite(n) || n <= 0) return ''
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

export function formatElapsed(ms: number): string {
  const secs = Math.max(0, ms / 1000)
  if (secs < 60) return `${secs.toFixed(secs < 10 ? 1 : 0)}s`
  const m = Math.floor(secs / 60)
  const s = Math.floor(secs % 60)
  return `${m}m ${s}s`
}

export function sourceLabel(source?: string): string {
  if (source === 'antigravity') return 'Antigravity'
  if (source === 'claude') return 'Claude'
  if (source === 'codex') return 'Codex'
  if (source === 'chatgpt') return 'ChatGPT'
  return 'Recall'
}

export function sourceBadge(source?: string): string {
  if (source === 'antigravity') return 'AG'
  if (source === 'claude') return 'CL'
  if (source === 'codex') return 'CX'
  if (source === 'chatgpt') return 'GP'
  return 'RC'
}

export function isCoarsePointer(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return window.matchMedia('(pointer: coarse)').matches
  } catch {
    return false
  }
}

export function matchSlashTrigger(text: string, caret: number): { start: number; end: number; query: string } | null {
  const before = text.slice(0, caret)
  const m = before.match(/(?:^|\s)(\/([a-zA-Z0-9._:-]*))$/)
  if (!m) return null
  return { start: caret - m[1].length, end: caret, query: m[2] || '' }
}

export function rankSkills(skills: SkillItem[], rawQuery: string): SkillItem[] {
  const term = rawQuery.trim().toLowerCase()
  const scored: Array<{ sk: SkillItem; score: number }> = []
  for (const sk of skills) {
    const n = sk.name.toLowerCase()
    const desc = (sk.description || '').toLowerCase()
    if (!term) scored.push({ sk, score: 1 })
    else if (n === term) scored.push({ sk, score: 0 })
    else if (n.startsWith(term)) scored.push({ sk, score: 1 })
    else if (n.includes(term)) scored.push({ sk, score: 2 })
    else if (desc.includes(term)) scored.push({ sk, score: 3 })
  }
  scored.sort((a, b) => a.score - b.score || a.sk.name.localeCompare(b.sk.name))
  return scored.slice(0, 30).map((x) => x.sk)
}

export function provenanceLabel(origin?: string, source?: string, runtimeMode?: string, active?: boolean): string {
  if (origin === 'manual://chatgpt-saved-memory') return 'Manual saved-memory import'
  if (active) return runtimeMode === 'acp' ? 'Live ACP stream' : 'Live stream-json'
  if (source === 'recall') return 'Local Recall room'
  if (source === 'chatgpt') return origin ? 'Manual history export' : 'ChatGPT'
  if (origin) return 'Indexed local transcript'
  return 'Local workspace'
}
