import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { ChevronRight, Link2, Search } from 'lucide-react'
import { Select } from '../ui/Select'
import { dateLabel } from '../crm/api'
import { useOrders } from '../crm/Orders'
import { batchStates, orderLabel } from '../crm/orderApi'

export type FileOrderPosition = { orderId: string; batchId?: string }
export type FileOrderFilters = { document: string; keyword: string; status: string }

export function DocumentOrders({ contact, documentId, filename, expanded, toggle, initial, open, filters, change }: {
  contact: string; documentId: string; filename: string; expanded: boolean; toggle: () => void
  filters?: FileOrderFilters; change: (value: FileOrderFilters) => void
  initial?: FileOrderPosition; open: (position: FileOrderPosition) => void
}) {
  const orders = useOrders(expanded ? contact : '', true)
  const { keyword, status } = filters?.document === documentId ? filters : { keyword: '', status: '' }
  const restore = useRef(initial)
  const panel = useRef<HTMLElement>(null)
  const [missing, setMissing] = useState('')
  function filter(value: string, state: string) {
    setMissing('')
    change({ document: documentId, keyword: value, status: state })
  }
  const term = keyword.trim().toLowerCase()
  const linked = orders.data?.orders.filter(row => row.input.contact_id === contact && row.document_ids.includes(documentId)) ?? []
  const matches = linked.flatMap(order => {
    const { id, title, kind, items } = order.input
    const label = kind === 'sample' ? '样品单' : '批量订单'
    const matchesText = (text: string) => text.toLowerCase().includes(term)
    const whole = !term || [title, label, orderLabel(order)].some(matchesText)
    const models = new Map(items.map(item => [item.id, item.model]))
    const batches = order.batches.filter(({ input }) =>
      input.order_id === id && (!status || input.status === status) &&
      (whole || [input.reference, input.carrier, input.tracking_number, batchStates[input.status] ?? input.status].some(matchesText) ||
        input.items.some(item => matchesText(models.get(item.item_id) ?? ''))))
    const onOrder = whole || items.some(item => matchesText(item.model))
    return (!status && onOrder) || batches.length ? [{ order, label, batches, models }] : []
  })
  useEffect(() => {
    const target = restore.current
    if (!target || !expanded || orders.isPending) return
    restore.current = undefined
    const selector = '[data-order="' + CSS.escape(target.orderId) + '"]' +
      (target.batchId ? '[data-batch="' + CSS.escape(target.batchId) + '"]' : ':not([data-batch])')
    const button = panel.current?.querySelector<HTMLButtonElement>(selector)
    if (!button && !orders.isError) setMissing(target.batchId ? '原批次' : '原单据')
    const element = button ?? panel.current?.querySelector('input') ?? panel.current?.querySelector('button')
    element?.focus({ preventScroll: true })
    element?.scrollIntoView({ block: 'nearest' })
  }, [expanded, orders.isPending, orders.isError])

  function browse(event: KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing || event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return
    const rows = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('input, [data-order]:enabled'))
    const index = rows.indexOf(event.target as HTMLElement)
    if (index < 0) return
    if (event.key === 'ArrowDown' || (!index && event.key === 'Enter')) {
      event.preventDefault()
      rows[index + 1]?.focus()
    } else if (index && (event.key === 'ArrowUp' || event.key === 'Escape')) {
      event.preventDefault()
      rows[event.key === 'Escape' ? 0 : index - 1].focus()
    }
  }

  return <section className="file-orders" ref={panel} onKeyDown={browse}>
    <div className="file-order-heading">
      <button type="button" className="text-button" onClick={toggle} aria-expanded={expanded}>
        <Link2 aria-hidden="true" />关联样品与订单{expanded ? ' −' : ' ＋'}</button>
      <span title={filename}>{filename}</span>
    </div>
    {expanded && (orders.isPending ? <small role="status">正在核对单据…</small>
      : orders.isError ? <small role="alert">无法读取单据，请稍后重试。</small>
      : linked.length === 0 ? <small>这份客户资料尚未关联单据。</small>
      : <>
        <div className="file-order-tools">
          <label className="file-order-search"><Search aria-hidden="true" />
            <input type="search" value={keyword} onChange={event => filter(event.target.value, status)}
              aria-label="查找关联单据和寄送批次" placeholder="单据、型号、批次、承运商或物流单号" /></label>
          <Select aria-label="关联单据批次状态" value={status} onChange={event => filter(keyword, event.target.value)}>
            <option value="">全部批次状态</option>
            {Object.entries(batchStates).map(([key, text]) => <option value={key} key={key}>{text}</option>)}
          </Select>
          <div className="file-order-count" role="status">
            <span>单据 {matches.length} / {linked.length}</span>
            <span>寄送批次 {matches.reduce((sum, row) => sum + row.batches.length, 0)}</span>
            {(keyword || status) && <button type="button" className="text-button" onClick={() => {
              filter('', ''); panel.current?.querySelector('input')?.focus()
            }}>清除查找</button>}
          </div>
        </div>
        <small>文件关联到单据。批次仅供核对，查找型号时只列出登记该型号的批次。</small>
        {missing && <small role="status">{missing}已不在当前结果中。</small>}
        {!matches.length && <small>关联单据中没有匹配的记录。</small>}
        <div className="file-order-columns">{matches.map(({ order, label, batches, models }) => {
          const id = order.input.id
          return <div className="file-order-group" key={id} data-kind={order.input.kind}>
            <button type="button" className="file-order" data-order={id} disabled={!id}
              onClick={() => id && open({ orderId: id })}>
              <span><strong>{order.input.title}</strong>
                <small>{label} · {orderLabel(order)} · {batches.length} / {order.batches.length} 批{order.archived_at != null && ' · 已归档'}</small></span>
              <ChevronRight aria-hidden="true" />
            </button>
            {!batches.length && <small className="file-no-batches">{order.batches.length ? '仅单据匹配，未找到对应批次' : '暂无批次'}</small>}
            {batches.map(({ input }) => <button key={input.id} type="button" className="file-batch"
              data-order={id} data-batch={input.id} disabled={!id || !input.id}
              onClick={() => id && input.id && open({ orderId: id, batchId: input.id })}>
              <span className="file-shipment"><strong>{input.reference || '未填批次号'}</strong>
                <time>{input.shipped_at == null ? '未登记寄送时间' : dateLabel(input.shipped_at)}</time>
                <small>{[input.carrier, input.tracking_number].filter(Boolean).join(' · ') || '暂无物流信息'}</small>
                {input.items.map(item => <span className="file-shipment-line" key={item.item_id}>
                  <span>{models.get(item.item_id) || '未填写型号'}</span><b>× {item.quantity}</b>
                </span>)}</span>
              <span data-state={input.status}>{batchStates[input.status] ?? input.status}</span>
            </button>)}
          </div>
        })}</div>
      </>)}
  </section>
}
