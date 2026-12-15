import type { Ref } from 'react'
import { dateLabel } from './api'
import { Problem } from './components'
import { CustomerIcon } from './CustomerIcon'
import { batchStates, orderLabel, orderStates, type Order, type OrderKind } from './orderApi'
import type { useOrders } from './Orders'
import './order-summary.css'

export type SummaryTarget = { kind?: OrderKind; order?: string; status?: string; batch?: string }
export const kindLabels = { sample: '样品单', bulk: '批量订单' }

function sampleTime(order: Order) {
  return order.legacy_import && order.revision === 1
    ? order.latest_activity_at ?? order.updated_at : Math.max(order.updated_at, order.latest_activity_at ?? 0)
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
      const sample = kind === 'sample'
      const latest = sample ? rows.reduce<Order | undefined>((last, row) =>
        !last || sampleTime(row) > sampleTime(last) ? row : last, undefined) : rows[0]
      return <div className="order-lane" role="group" aria-label={kindLabels[kind]} key={kind} data-kind={kind}>
        <header><strong>{kindLabels[kind]}</strong><span>{rows.length} 单 · {batches.length} 批</span></header>
        {!latest ? <span className="muted">暂无在用单据</span> : <>
          <div className="order-breakdown"><span>单据</span>{counts(rows.map(row => row.input.status)).map(([status, n]) =>
            <button type="button" key={status} data-summary-key={JSON.stringify({ kind, status })}
              onClick={() => open({ kind, status })}>{orderStates[kind][status] ?? status} <b>{n}</b></button>)}</div>
          <div className="order-breakdown"><span>批次</span>{batches.length ? counts(batches.map(row => row.input.status)).map(([batch, n]) =>
            <button type="button" key={batch} data-summary-key={JSON.stringify({ kind, batch })}
              onClick={() => open({ kind, batch })}>{batchStates[batch] ?? batch} <b>{n}</b></button>) : <span>尚无批次</span>}</div>
          <button type="button" className="order-recent" data-summary-key={JSON.stringify({ kind, order: latest.input.id })}
            onClick={() => open({ kind, order: latest.input.id! })}>
            <small>{sample ? '最近样品动态' : '最近订单'} · {dateLabel(sample ? sampleTime(latest) : latest.updated_at)}</small>
            <strong>{latest.input.title}</strong><CustomerIcon name="arrow" />
            <span>{sample && latest.latest_activity_summary || orderLabel(latest)}</span>
          </button>
        </>}
      </div>
    })}</div> : <p className="muted">暂无在用样品单或批量订单。</p>}
    {query.data.unassigned_sample_activities > 0 && <p className="muted">另有 {query.data.unassigned_sample_activities} 条历史样品跟进尚未关联单据。</p>}
  </section>
}
