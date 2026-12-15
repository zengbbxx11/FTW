import { useState } from 'react'
import { FieldReview } from './FieldReview'
import { batchStates, orderStates, type BatchInput, type Order, type OrderInput } from './orderApi'

const time = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'medium' })
const dateLabel = (value: number | null) => value === null ? null : time.format(value * 1000)

const groups = { main: '基本信息', payment: '金额与付款', factory: '生产与质检', lines: '产品明细', shipping: '物流', quantities: '本批数量' }
type Entry = {
  group: keyof typeof groups; label: string; before: string; after: string; modified: boolean
  target: string; change?: '新增' | '移除' | '清空' | '填入'
}
type Props = { editor: React.RefObject<HTMLFieldSetElement | null>; stale: boolean } & (
  { order?: undefined; original: OrderInput; input: OrderInput } |
  { order: Order; original: BatchInput; input: BatchInput }
)

export function orderFields(props: Props) {
  const items: Entry[] = []
  function add(group: Entry['group'], target: string, label: string, from: string | null, to: string | null, change?: Entry['change']) {
    items.push({ group, target, label, before: from || '—', after: to || '—', modified: !!change || from !== to,
      change: change ?? (from && !to ? '清空' : !from && to ? '填入' : undefined) })
  }
  if (props.order) {
    const { input, original, order } = props
    add('main', 'reference', '批次名称 / 编号', original.reference, input.reference)
    add('main', 'status', '批次状态', batchStates[original.status] ?? original.status, batchStates[input.status] ?? input.status)
    add('main', 'notes', '备注', original.notes, input.notes)
    add('shipping', 'shipped_at', '寄送 / 发货时间', dateLabel(original.shipped_at), dateLabel(input.shipped_at))
    add('shipping', 'carrier', '承运商', original.carrier, input.carrier)
    add('shipping', 'tracking_number', '物流单号', original.tracking_number, input.tracking_number)
    const amounts = (batch: BatchInput) => new Map(batch.items.map(item => [item.item_id, item.quantity]))
    const before = amounts(original), after = amounts(input)
    order.input.items.forEach((item, i) => {
      if (item.id) add('quantities', 'qty-' + i, (i + 1) + ' · ' + item.model, before.get(item.id) ?? null, after.get(item.id) ?? null)
    })
  } else {
    const { input, original } = props
    const states = orderStates[input.kind]
    add('main', 'title', '单据名称', original.title, input.title)
    add('main', 'status', '进度', states[original.status] ?? original.status, states[input.status] ?? input.status)
    add('main', 'notes', '备注', original.notes, input.notes)
    if (input.kind === 'sample') {
      add('main', 'test_status', '测试情况', original.test_status, input.test_status)
      add('main', 'feedback', '客户反馈', original.feedback, input.feedback)
    } else {
      add('payment', 'currency', '币种', original.currency, input.currency)
      add('payment', 'total_override', '总金额', original.total_override ?? '按明细计算', input.total_override ?? '按明细计算')
      add('payment', 'paid_amount', '已付金额', original.paid_amount, input.paid_amount)
      add('payment', 'payment_status', '付款情况', original.payment_status, input.payment_status)
      add('factory', 'production_status', '生产情况', original.production_status, input.production_status)
      add('factory', 'quality_status', '质检情况', original.quality_status, input.quality_status)
    }
    const remaining = new Map(original.items.map(row => [row.id, row]))
    input.items.forEach((row, i) => {
      const previous = row.id ? remaining.get(row.id) : undefined
      remaining.delete(row.id)
      const line = (i + 1) + ' · '
      add('lines', 'model-' + i, line + '型号', previous?.model ?? '', row.model, previous ? undefined : '新增')
      add('lines', 'quantity-' + i, line + (row.model || '未填型号') + ' 数量', previous?.quantity ?? null, row.quantity)
      if (input.kind === 'bulk') add('lines', 'price-' + i, line + (row.model || '未填型号') + ' 单价', previous?.unit_price ?? null, row.unit_price)
    })
    for (const row of remaining.values()) {
      add('lines', 'add', '产品明细', [row.model, '数量 ' + (row.quantity ?? '—'), ...(input.kind === 'bulk' ? ['单价 ' + (row.unit_price ?? '—')] : [])].join(' · '), null, '移除')
    }
  }
  return items
}

export function OrderReview(props: Props & { fields: Entry[] }) {
  const [mode, setMode] = useState<'all' | 'changes'>()
  const changed = props.fields.filter(field => field.modified).length
  const close = () => setMode(undefined)
  function locate(item: Entry) {
    close()
    requestAnimationFrame(() => {
      const target = props.editor.current?.querySelector<HTMLElement>('[data-review="' + item.target + '"]')
      target?.focus({ preventScroll: true })
      target?.scrollIntoView({ block: 'center' })
    })
  }
  return <div className="row-actions">
    {changed > 0 && <span className="edit-state">{changed} 项未保存</span>}
    <button type="button" data-find-field title="定位字段 (Ctrl+F)" aria-keyshortcuts="Control+f" className="text-button" onClick={() => setMode('all')}>定位字段</button>
    <button type="button" className="button" onClick={() => setMode('changes')}>核对修改</button>
    {mode && <FieldReview items={props.fields} groups={groups} changesOnly={mode === 'changes'} close={close} locate={locate}
      title={props.order ? props.order.input.title + ' · ' + (props.input.reference || '寄送批次') : props.input.title || (props.input.kind === 'bulk' ? '批量订单' : '样品单')}
      ariaLabel={props.order ? '定位与核对批次字段' : '定位与核对单据字段'}>
      {props.stale && <p className="alert warning">单据已有更新，左侧仍为开始编辑时的值。</p>}
    </FieldReview>}
  </div>
}
