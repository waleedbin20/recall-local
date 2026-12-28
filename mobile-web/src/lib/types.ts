export interface ApprovalOption {
  optionId: string
  name: string
  kind: string
}

export interface PendingApproval {
  id: string
  sid?: string
  source?: string
  title: string
  toolTitle?: string
  kind?: string
  detail?: string
  options: ApprovalOption[]
  ts?: string
}

export interface RuntimeEvent {
  seq?: number
  ts?: string
  sid?: string
  source?: string
  kind:
    | 'user'
    | 'assistant'
    | 'assistant_delta'
    | 'thought_delta'
    | 'tool_call'
    | 'tool_update'
    | 'media'
    | 'media_unsupported'
    | 'turn_done'
    | 'info'
    | 'error'
    | 'status'
    | 'queue'
    | 'usage'
    | 'approval_request'
    | 'approval_resolved'
  text?: string
  messageId?: string
  toolCallId?: string
  title?: string
  status?: string
  detail?: string
  toolKind?: string
  mediaId?: string
  mimeType?: string
  bytes?: number
  width?: number
  height?: number
  alt?: string
  label?: string
  url?: string
  blockType?: string
  name?: string
  reason?: string
  stopReason?: string
  message?: string
  queue?: string[]
  used?: number
  size?: number
}

export interface SessionRuntime {
  sid?: string
  source?: string
  mode?: string
  cwd?: string
  sessionId?: string
  status: 'starting' | 'idle' | 'running' | 'waiting_approval' | 'error' | 'stopped'
  statusDetail?: string
  active: boolean
  model?: string
  usage?: { used: number; size: number } | null
  queue: string[]
  queueCount?: number
  pendingApprovals: PendingApproval[] | number
  events?: RuntimeEvent[]
}

export interface SessionSummary {
  sid: string
  source: string
  title: string
  project?: string
  pinned?: boolean
  archived?: boolean
  subagent?: boolean
  running?: boolean
  ptyLive?: boolean
  at?: string
  unread?: number
  model?: string
  origin?: string
  runtime?: SessionRuntime | null
}

export interface ProviderStatus {
  installed?: boolean
  loggedIn?: boolean | null
  message?: string
}

export interface RemoteState {
  sessions: SessionSummary[]
  projects: string[]
  pins: string[]
  approvals: PendingApproval[]
  autoApprove: boolean
  providers: Record<string, ProviderStatus>
  status?: { phase?: string; errors?: string[]; lastSync?: string; files?: number; failed?: number }
  lastSync?: string
  vectors?: number
  tunnelState?: TunnelState
}

export type TunnelState = 'off' | 'starting' | 'connected' | 'reconnecting' | 'error'

export interface HistoryMessage {
  role: 'user' | 'assistant' | string
  body: string
  at?: string
}

export interface MailItem {
  id: number
  sender?: string
  sender_name?: string
  body: string
  at?: string
  seen?: number
}

export interface PreviewInfo {
  sid: string
  port: number
  label: string
  startedAt: string
  reachable: boolean
  lastError: string
  url: string
  status: 'running' | 'unreachable'
}

export interface OwnedPort {
  port: number
  address: string
  pids: number[]
}

export interface SessionDetail {
  folder?: string
  origin?: string
  lastSync?: string
  messages: HistoryMessage[]
  mail: MailItem[]
  runtime: SessionRuntime | null
  ptyLive?: boolean
  preview: PreviewInfo | null
  ownedPorts?: OwnedPort[]
  ownedPortsOk?: boolean
  ownedPortsReason?: string
}

export interface GitDiffInfo {
  branch?: string
  files: Array<{ status: string; path: string }>
  diff: string
}

export interface SkillItem {
  name: string
  description?: string
  sources?: string[]
}

export interface SearchHit {
  sid: string
  source: string
  project?: string
  at?: string
  body: string
}

export type MainView = 'chat' | 'approvals' | 'memory'
export type ChatTab = 'chat' | 'preview' | 'diff' | 'inbox' | 'info'
