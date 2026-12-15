import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpRight, PackageOpen, Rows3, Truck } from 'lucide-react'
import { previewKeys } from '../ui/previewKeys'
import { Select } from '../ui/Select'
import { dateLabel } from './api'
import { batchStates, orderLabel, type BatchInput, type Order } from './orderApi'
import './shipment-register.css'

export type ShipmentTarget = { orderId: string; batchId: string }
export const initialShipments = { kind: '', status: '', keyword: '', selection: '', compare: '' }
type Filters = typeof initialShipments

export function OrderViews({ orders, shipments, change }: {
  orders: Order[]; shipments: boolean; change: (value: boolean) => void
}) {
  return <div className="order-views" role="group" aria-label="单据查看方式">
    <button type="button" aria-pressed={!shipments} onClick={() => change(false)}><Rows3 aria-hidden="true" />
      单据明细 <span>{orders.length}</span></button>
    <button type="button" aria-pressed={shipments} onClick={() => change(true)}><Truck aria-hidden="true" />
      寄送清单 <span>{orders.reduce((count, order) => count + order.batches.length, 0)}</span></button>
  </div>
}

function shipmentRows(orders: Order[]) {
  return orders.flatMap(order => {
    const models = new Map(order.input.items.map(item => [item.id, item.model]))
    return order.batches.map(({ input }, index) => ({
      order, input, index, key: JSON.stringify([order.input.id, input.id]),
      models: input.items.map(line => models.get(line.item_id) ?? ''),
    }))
  }).sort((a, b) => a.input.shipped_at === b.input.shipped_at ? 0 :
    (b.input.shipped_at ?? -Infinity) - (a.input.shipped_at ?? -Infinity))
}

function batchName(input: BatchInput, index: number) {
  return input.reference || '未填批次号 · ' + (index + 1)
}

export function ShipmentRegister({ orders, filters, change, open, restore }: {
  orders: Order[]; filters: Filters; change: (value: Filters) => void
  open: (target: ShipmentTarget) => void; restore: boolean
}) {
  const { keyword, status, kind, selection, compare } = filters
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const term = keyword.trim().toLowerCase()
  const batches = useMemo(() => shipmentRows(orders), [orders])
  const rows = batches.filter(({ order, input, models }) =>
    (!kind || order.input.kind === kind) && (!term ||
      [order.input.title, input.reference, input.carrier, input.tracking_number, ...models]
        .some(value => value.toLowerCase().includes(term))))
  const counts = new Map<string, number>()
  for (const row of rows) counts.set(row.input.status, (counts.get(row.input.status) ?? 0) + 1)
  const results = status ? rows.filter(row => row.input.status === status) : rows
  const selected = results.find(row => row.key === selection)
  const current = selection ? selected : results[0]
  const update = (patch: Partial<Filters>) => change({ ...filters, selection: '', compare: '', ...patch })
  const focusList = () => (list.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]') ??
    list.current?.querySelector('button'))?.focus()
  useLayoutEffect(() => {
    if (!restore) return
    const target = list.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]') ?? search.current
    target?.focus({ preventScroll: true })
    target?.scrollIntoView({ block: 'nearest' })
  }, [restore])
  return <section className="shipments" aria-label="客户寄送清单">
    <div className="shipment-tools">
      <input type="search" aria-label="查找寄送批次" placeholder="单据、批次、所寄型号、承运商或物流单号"
        value={keyword} ref={search} onChange={e => update({ keyword: e.target.value })}
        onKeyDown={e => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing && results.length) {
            e.preventDefault()
            focusList()
          }
        }} />
      <Select aria-label="寄送单据种类" value={kind} onChange={e => update({ kind: e.target.value })}>
        <option value="">全部单据种类</option><option value="sample">样品单</option><option value="bulk">批量订单</option>
      </Select>
      {(keyword || status || kind) && <button type="button" className="text-button" onClick={() => {
        change(initialShipments); search.current?.focus()
      }}>清除寄送筛选</button>}
    </div>
    <div className="shipment-scopes" role="group" aria-label="寄送状态">
      <button type="button" aria-pressed={!status} onClick={() => update({ status: '' })}>全部批次 <b>{rows.length}</b></button>
      {Object.entries(batchStates).map(([key, text]) => (counts.has(key) || status === key) &&
        <button type="button" key={key} aria-pressed={status === key} data-state={key}
          onClick={() => update({ status: key })}>{text} <b>{counts.get(key) ?? 0}</b></button>)}
      <small role="status">{results.length} 批 · 寄送时间从新到旧</small>
    </div>
    {!results.length ? <p className="muted" role="status">{keyword || status || kind ? '没有符合条件的寄送批次。' : '当前范围内尚未登记寄送批次。'}</p> :
      <div className="shipment-layout">
        <div className="shipment-list" ref={list} role="group" aria-label="批次记录" onKeyDown={event => {
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); search.current?.focus() }
          else previewKeys(event)
        }}>
          {results.map(row => {
            const { input, order, key, index } = row
            return <button type="button" data-preview="" key={key} aria-pressed={row === current} data-kind={order.input.kind}
              onClick={() => { if (key !== current?.key) update({ selection: key }) }}>
              <strong>{batchName(input, index)}</strong>
              <span data-state={input.status}>{batchStates[input.status] ?? input.status}</span>
              <span className="shipment-title"><b>{order.input.kind === 'sample' ? '样品' : '订单'}</b>
                {order.input.title}{order.archived_at !== null && ' · 已归档'}</span>
              <small>{[input.carrier, input.tracking_number].filter(Boolean).join(' · ') || '未登记物流'}</small>
              <time>{input.shipped_at === null ? '未填时间' : dateLabel(input.shipped_at)}</time>
            </button>
          })}
        </div>
        {current ? <ShipmentDetail key={current.key} row={current} compare={compare}
          choose={id => update({ selection: current.key, compare: id })} open={() => {
            const orderId = current.order.input.id, batchId = current.input.id
            if (orderId && batchId) {
              change({ ...filters, selection: current.key })
              open({ orderId, batchId })
            }
          }} /> : <p role="status">原批次已不在当前结果中，请重新选择。</p>}
      </div>}
  </section>
}

function ShipmentDetail({ row, compare, choose, open }: {
  row: ReturnType<typeof shipmentRows>[number]; compare: string; choose: (id: string) => void; open: () => void
}) {
  const { order, input, index } = row
  const other = order.batches.find(batch => batch.input.id === compare && batch.input.id !== input.id)?.input
  const quantities = new Map(input.items.map(item => [item.item_id, item.quantity]))
  const prior = new Map(other?.items.map(item => [item.item_id, item.quantity]))
  return <section className="shipment-detail" aria-label="寄送批次核对">
    <div className="shipment-heading">
      <div><strong>{batchName(input, index)}</strong><span data-state={input.status}>{batchStates[input.status] ?? input.status}</span></div>
      <button type="button" className="text-button" disabled={!order.input.id || !input.id} onClick={open}>定位原批次 <ArrowUpRight aria-hidden="true" /></button>
    </div>
    <div className="shipment-order" data-kind={order.input.kind}><PackageOpen aria-hidden="true" /><strong>{order.input.title}</strong>
      <small>{order.input.kind === 'sample' ? '样品单' : '批量订单'} · {orderLabel(order)}{order.archived_at !== null && ' · 已归档'}</small></div>
    <dl className="shipment-route">
      <dt>寄送时间</dt><dd>{input.shipped_at === null ? '未记录' : dateLabel(input.shipped_at)}</dd>
      <dt>承运商</dt><dd>{input.carrier || '未记录'}</dd>
      <dt>物流单号</dt><dd>{input.tracking_number ? <TrackingNumber key={input.tracking_number} value={input.tracking_number} /> : '未记录'}</dd>
    </dl>
    <div className="shipment-compare"><strong>型号与数量</strong>
      {order.batches.length > 1 && <Select aria-label="选择同单对照批次" value={other?.id ?? ''} onChange={event => choose(event.target.value)}>
        <option value="">对照同单其他批次</option>
        {order.batches.map(({ input: item }, i) => item.id && item.id !== input.id &&
          <option key={item.id} value={item.id}>{i + 1} · {batchName(item, i)} · {batchStates[item.status] ?? item.status}</option>)}
      </Select>}
    </div>
    {compare && !other && <small role="status">对照批次已不可用。</small>}
    {other && <div className="shipment-other">对照批次 · {[other.reference, batchStates[other.status] ?? other.status, other.carrier, other.tracking_number].filter(Boolean).join(' · ')}</div>}
    {order.input.items.length ? <table aria-label="寄送数量核对">
      <thead><tr><th scope="col">型号</th><th scope="col">单据</th><th scope="col">本批</th>{other && <th scope="col">对照批</th>}</tr></thead>
      <tbody>{order.input.items.map((item, i) => <tr key={item.id ?? i}>
        <th scope="row">{item.model}</th><td>{item.quantity ?? '—'}</td>
        <td>{item.id ? quantities.get(item.id) ?? '—' : '—'}</td>
        {other && <td>{item.id ? prior.get(item.id) ?? '—' : '—'}</td>}
      </tr>)}</tbody>
    </table> : <small>单据未填写型号。</small>}
    <small>— 表示未登记数量。各批按原记录列示，不推算已发或剩余数量。</small>
    {input.notes && <p className="long-text">批次备注 · {input.notes}</p>}
  </section>
}

export function TrackingNumber({ value }: { value: string }) {
  const [feedback, setFeedback] = useState('')
  return <span className="tracking-number"><code>{value}</code>
    <button type="button" className="text-button" onClick={() => {
      void navigator.clipboard.writeText(value).then(() => setFeedback('已复制'), () => setFeedback('复制失败，请手动选择'))
    }}>复制单号</button>
    {feedback && <small role="status">{feedback}</small>}
  </span>
}
