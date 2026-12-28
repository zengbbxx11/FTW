import { invoke } from '@tauri-apps/api/core'

export type OrderKind = 'sample' | 'bulk'
export type OrderItem = { id: string | null; model: string; quantity: string | null; unit_price: string | null }
export type OrderInput = {
  id: string | null; expected_revision: number | null; expected_epoch: string | null; contact_id: string; kind: OrderKind; title: string; status: string
  test_status: string; feedback: string; currency: string; total_override: string | null; paid_amount: string | null
  payment_status: string; production_status: string; quality_status: string; notes: string; items: OrderItem[]
}
export type BatchInput = {
  id: string | null; order_id: string; expected_order_revision: number; expected_epoch: string; status: string; shipped_at: number | null
  reference: string; carrier: string; tracking_number: string; notes: string; items: { item_id: string; quantity: string }[]
}
export type OrderBatch = { input: BatchInput; revision: number; created_at: number; updated_at: number }
export type Order = {
  input: OrderInput; revision: number; epoch: string; archived_at: number | null; created_at: number; updated_at: number
  calculated_total: string | null; effective_total: string | null; batches: OrderBatch[]; activity_ids: string[]
  latest_activity_at: number | null; latest_activity_summary: string | null
  document_ids: string[]; legacy_import: boolean
}
export type OrderCommand =
  | { action: 'list'; contact_id: string; include_archived: boolean }
  | { action: 'company_directory'; anchor_id: string; offset: number; kind?: OrderKind }
  | { action: 'get'; id: string }
  | { action: 'save'; input: OrderInput }
  | { action: 'save_batch'; input: BatchInput }
  | { action: 'set_archived'; id: string; expected_revision: number; expected_epoch: string; archived: boolean }
  | { action: 'set_link'; id: string; expected_revision: number; expected_epoch: string; link_type: 'activity' | 'document'; target_id: string; linked: boolean }
  | { action: 'import_legacy_samples'; contact_id: string }
  | { action: 'migration_report' }
type OrderResult =
  | { kind: 'list'; orders: Order[]; unassigned_sample_activities: number }
  | { kind: 'directory'; rows: { id: string; contact_id: string; contact_name: string; kind: OrderKind; title: string; status: string; updated_at: number; batch_count: number }[]; has_more: boolean }
  | { kind: 'order'; order: Order }
  | { kind: 'saved'; id: string; revision: number }
  | { kind: 'migration_report'; report: Record<string, unknown> }

export async function orderCall<K extends OrderResult['kind']>(command: OrderCommand, expected: K): Promise<Extract<OrderResult, { kind: K }>> {
  const response = await invoke<{ kind: 'orders'; data: OrderResult }>('crm_request', { command: { action: 'orders', command } })
  if (response.kind !== 'orders' || response.data.kind !== expected) throw new Error('工作台收到意外的订单响应。')
  return response.data as Extract<OrderResult, { kind: K }>
}

export function orderListOptions(contact: string, includeArchived: boolean) {
  return {
    queryKey: ['orders', contact, includeArchived],
    queryFn: () => orderCall({ action: 'list', contact_id: contact, include_archived: includeArchived }, 'list'),
  }
}

export const orderStates: Record<OrderKind, Record<string, string>> = {
  sample: { unknown: '待核对进度', not_sent: '未寄样', planned: '待安排寄样', in_progress: '样品推进中', in_transit: '样品在途', evaluating: '样品评估中', passed: '样品通过', complete: '样品已完成', failed: '样品未通过' },
  bulk: { inquiry: '初步询盘', discussing: '采购洽谈中', confirmed: '订单已确认', production: '生产中', quality: '质检中', shipping: '发货中', completed: '已完成', cancelled: '已取消' },
}
export const batchStates: Record<string, string> = { unknown: '未记录状态', planned: '待发出', in_transit: '运输中', delivered: '已送达', exception: '异常', cancelled: '已取消' }
export function hasShipment(batch: BatchInput): batch is BatchInput & { id: string; shipped_at: number } {
  return !!batch.id && batch.shipped_at != null && batch.shipped_at > 0 && batch.shipped_at <= Date.now() / 1000
    && batch.status !== 'planned' && batch.status !== 'cancelled'
}

export function orderTitle(order: Order) {
  const models = [...new Set(order.input.items.map(item => item.model.trim()).filter(Boolean))]
  return order.legacy_import && models.length && order.input.title === '历史样品资料'
    ? models.join('、') + ' · 历史样品单' : order.input.title
}
export function orderLabel(order: Order) { return orderStates[order.input.kind][order.input.status] ?? order.input.status }

export function blankOrder(contact: string, kind: OrderKind): OrderInput {
  return { id: null, expected_revision: null, expected_epoch: null, contact_id: contact, kind, title: '', status: kind === 'sample' ? 'planned' : 'inquiry',
    test_status: '', feedback: '', currency: '', total_override: null, paid_amount: null, payment_status: '', production_status: '',
    quality_status: '', notes: '', items: [] }
}
