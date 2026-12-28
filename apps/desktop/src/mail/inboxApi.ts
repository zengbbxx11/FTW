import { invoke } from '@tauri-apps/api/core'
import { useQuery } from '@tanstack/react-query'
import type { ContactInput, Duplicate, LeadInput } from '../crm/api'
import type { FieldEntry } from '../crm/fieldTypes'

export type ImapAccount = {
  account_id: string; display_name: string; email_address: string; host: string | null
  port: number | null; username: string | null; last_sync: number | null; outcome: string | null
}
export type InboxRow = {
  id: string; account_id: string; contact_id: string | null; contact_name: string | null
  thread_id: string; sender: string; subject: string; received_at: number; kind: string; received: boolean; message_role: string; match_state: string; body_complete: boolean; download_outcome: string | null
  non_customer: boolean; handling_revision: number; discovery_pending?: boolean
}
export type InboxFilter = 'all' | 'review' | 'unassociated' | 'non_customer'
export type ReviewCandidate = { id: string; name: string; company: string; country: string; exact_sender: boolean; suggested_by?: string[] }
export type InboxMessage = InboxRow & { body: string; attachments: string[] }
export type ReplyTarget = InboxMessage & { contact_id: string }
export type InboxReply =
  | { kind: 'body'; text: string; next_offset: number | null }
  | { kind: 'accounts'; rows: ImapAccount[] }
  | { kind: 'rows'; rows: InboxRow[]; has_more: boolean }
  | { kind: 'review_candidates'; rows: ReviewCandidate[] }
  | { kind: 'message'; record: InboxMessage }
  | { kind: 'thread'; messages: InboxMessage[]; has_more: boolean }
  | { kind: 'download_started'; id: string }
  | { kind: 'saved'; id: string }
  | { kind: 'sync_started'; account_id: string }
  | { kind: 'connection_verified' }
  | { kind: 'reply_updates'; cursor: number; count: number }
  | { kind: 'sent_folders'; rows: { name: string; recommended: boolean }[] }
  | { kind: 'sent_status'; rows: SentStatus[] }
  | { kind: 'external_sent_rows'; rows: ExternalSent[]; has_more: boolean }
  | { kind: 'external_sent'; record: ExternalSent }
  | { kind: 'discovery_record'; record: DiscoveryRecord }
  | { kind: 'discovery_saved'; id: string; contact_id: string | null; lead_id: string | null }
  | { kind: 'discovery_duplicates'; matches: Duplicate[] }

export type InboxCommand =
  | { action: 'accounts' }
  | { action: 'configure'; account_id: string; host: string; port: number; username: string; password: string }
  | { action: 'test' | 'sync'; account_id: string }
  | { action: 'list'; account_id: string | null; contact_id: string | null; unmatched: boolean; offset: number; keyword?: string; filter?: InboxFilter }
  | { action: 'classify'; targets: { id: string; expected_revision: number }[]; non_customer: boolean }
  | { action: 'review_candidates'; id: string }
  | { action: 'review_link'; id: string; contact_id: string; expected_contact: string | null; expected_match: string; expected_handling_revision?: number }
  | { action: 'get'; id: string }
  | { action: 'thread'; id: string; offset: number }
  | { action: 'download_full'; id: string }
  | { action: 'read_body'; id: string; offset: number }
  | { action: 'link'; id: string; contact_id: string; expected_handling_revision?: number }
  | { action: 'reply_updates'; after: number | null }
  | { action: 'list_sent_folders' | 'sync_sent'; account_id: string }
  | { action: 'configure_sent'; account_id: string; folder: string; history_days: number }
  | { action: 'sent_status'; account_id: string | null }
  | { action: 'set_external_origin'; id: string; epoch: string; revision: number; origin: string; note: string }
  | { action: 'load_sent_evidence'; account_id: string; ids: string[] }
  | { action: 'list_external_sent'; account_id: string; offset: number }
  | { action: 'external_sent_detail' | 'start_external_download' | 'download_external_sent' | 'discovery_detail'; id: string }
  | { action: 'set_external_purpose'; target: { id: string; recipient: string; epoch: string; revision: number }; purpose: ExternalPurpose; contact_id: string | null; conflict_resolution?: 'unresolved' | 'unique' | 'duplicate' }
  | { action: 'resolve_discovery'; target: DiscoveryTarget; resolution: DiscoveryResolution }
  | { action: 'read_external_sent_body'; id: string; offset: number }
  | { action: 'export_external_sent'; id: string; destination: string }

export async function inboxCall<K extends InboxReply['kind']>(command: InboxCommand, ...expected: K[]): Promise<Extract<InboxReply, { kind: K }>> {
  const result = await invoke<InboxReply>('inbox_request', { command })
  if (!expected.includes(result.kind as K)) throw new Error('收到意外的收件服务响应。')
  return result as Extract<InboxReply, { kind: K }>
}

export function syncStatus(accounts: ImapAccount[]) {
  if (!accounts.length) return { tone: 'gray', label: '未配置' } as const
  if (accounts.some(row => row.outcome && !['ok', 'running', 'more_available'].includes(row.outcome))) return { tone: 'red', label: '同步异常' } as const
  if (accounts.some(row => row.outcome === 'running')) return { tone: 'teal', label: '正在同步' } as const
  if (accounts.every(row => row.outcome === 'ok')) return { tone: 'green', label: '已同步' } as const
  if (accounts.some(row => row.outcome === 'more_available')) return { tone: 'orange', label: '待继续同步' } as const
  return { tone: 'gray', label: '同步待确认' } as const
}

export function useImapAccounts() {
  return useQuery({ queryKey: ['imap-accounts'], queryFn: () => inboxCall({ action: 'accounts' }, 'accounts') })
}

export function testImapAccount(accountId: string) {
  return inboxCall({ action: 'test', account_id: accountId }, 'connection_verified')
}

export type SentStatus = { indexed: number; ftw_copies: number; external: number; duplicate_copies: number; pending_recipients: number; account_id: string; folder: string; history_days: number; coverage_start: number; last_sync: number | null; outcome: string | null; complete: boolean }
export type ExternalPurpose = 'unknown' | 'outreach' | 'business'
export type ExternalSent = {
  origin: string; origin_revision: number; origin_note: string; client_hint: string | null; preview_only: boolean
  message_group: string | null; tracking_group: string | null; text_hash: string | null; futern_marker: boolean; message_size: number | null
  id: string; account_id: string; sender: string; subject: string; sent_at: number; internal_date: number; sent_at_source: string; original_saved: boolean; download_status?: string | null
  trusted: boolean; conflict: boolean; local_message_id: string | null; reference_match?: boolean
  recipients: { address: string; purpose: ExternalPurpose; contact_id: string | null; revision: number; conflict_reviewed: boolean; is_duplicate: boolean }[]
}
export type Classification = 'business_reply' | 'ordinary_reply' | 'declined' | 'unsubscribe' | 'automatic' | 'bounce'
export type DiscoveryTarget = { message_id: string; epoch: string; handling_revision: number; revision: number }
export type DiscoveryResolution =
  | { decision: 'confirm'; classification: Classification; note: string; contact_id: string | null; contact?: ContactInput; fields?: FieldEntry[]; confirmed_relationship?: boolean; external_sent_id: string | null }
  | { decision: 'confirm_bounce'; job_id: string; note: string }
  | { decision: 'reject'; note: string }
  | { decision: 'reopen' }
export type DiscoveryRecord = {
  bounce_candidate?: { job_id: string; contact_id: string; recipient: string; subject: string; submitted_at: number; status: string } | null
  target: DiscoveryTarget; state: string | null; classification: Classification | null; note: string
  contact_id: string | null; lead_id: string | null; external_sent_id: string | null
  contacts: ReviewCandidate[]; sent: ExternalSent[]; proposed: LeadInput | null
}
