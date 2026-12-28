import type { Ref } from 'react'
import { dateLabel } from './api'
import { Problem } from './components'
import { CustomerIcon } from './CustomerIcon'
import { batchStates, hasShipment, orderLabel, orderTitle, orderStates, type Order, type OrderKind } from './orderApi'
import type { useOrders } from './Orders'
import './order-summary.css'

export type SummaryTarget = { kind?: OrderKind; order?: string; status?: string; batch?: string }
export const kindLabels = { sample: '样品单', bulk: '批量订单' }

function latestEvent(orders: Order[]) {
  let recent: { order: Order; at: number; label: string; summary?: string | null } | undefined
  for (const order of orders) {
    for (const { input } of order.batches) {
      if (input.order_id === order.input.id && hasShipment(input) && input.shipped_at > (recent?.at ?? 0)) {
        recent = { order, at: input.shipped_at, label: '最近寄送' }
      }
    }
    if (order.latest_activity_at && order.latest_activity_at >= (recent?.at ?? 0)) {
      recent = { order, at: order.latest_activity_at, label: '最近关联跟进', summary: order.latest_activity_summary }
    }
  }
  return recent
}

function counts(values: string[]) {
  const result = new Map<string, number>()
  for (const key of values) result.set(key, (result.get(key) ?? 0) + 1)
  return [...result]
}

export function OrderSummary({ query, panel, open }: {
  query: ReturnType<typeof useOrders>; panel: Ref<HTMLElement>; open: (target: SummaryTarget) => void
}) {
  if (query.isError) return <Problem error={query.error} />
  if (!query.data) return null
  const active = query.data.orders.filter(order => order.archived_at == null)
  return <section className="panel order-summary" ref={panel}>
    <div className="section-heading"><h2><CustomerIcon name="box" />样品与订单</h2>
      <button type="button" className="text-button" onClick={() => open({})}>查看样品与订单 →</button></div>
    {active.length ? <div className="order-lanes">{(['sample', 'bulk'] as const).map(kind => {
      const rows = active.filter(order => order.input.kind === kind)
      const batches = rows.flatMap(order => order.batches)
      const recent = latestEvent(rows)
      return <div className="order-lane" role="group" aria-label={kindLabels[kind]} key={kind} data-kind={kind}>
        <header><strong>{kindLabels[kind]}</strong><span>{rows.length} 单{batches.length > 0 && ' · ' + batches.length + ' 批'}</span></header>
        {!rows.length ? <span className="muted">暂无在用单据</span> : <>
          <div className="order-breakdown"><span>单据</span>{counts(rows.map(row => row.input.status)).map(([status, n]) =>
            <button type="button" key={status} data-summary-key={JSON.stringify({ kind, status })}
              onClick={() => open({ kind, status })}>{orderStates[kind][status] ?? status} <b>{n}</b></button>)}</div>
          {batches.length > 0 && <div className="order-breakdown"><span>批次</span>{counts(batches.map(row => row.input.status)).map(([batch, n]) =>
            <button type="button" key={batch} data-summary-key={JSON.stringify({ kind, batch })}
              onClick={() => open({ kind, batch })}>{batchStates[batch] ?? batch} <b>{n}</b></button>)}</div>}
          {recent && <button type="button" className="order-recent" data-summary-key={JSON.stringify({ kind, order: recent.order.input.id })}
            onClick={() => open({ kind, order: recent.order.input.id! })}>
            <small>{recent.label} · {dateLabel(recent.at)}</small>
            <strong>{orderTitle(recent.order)}</strong><CustomerIcon name="arrow" />
            <span>{recent.summary || orderLabel(recent.order)}</span>
          </button>}
        </>}
      </div>
    })}</div> : <p className="muted">暂无在用样品单或批量订单。</p>}
    {query.data.unassigned_sample_activities > 0 && <p className="muted">另有 {query.data.unassigned_sample_activities} 条历史样品跟进尚未关联单据。</p>}
  </section>
}
