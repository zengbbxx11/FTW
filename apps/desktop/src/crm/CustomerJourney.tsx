import { useLayoutEffect, useRef } from 'react'
import { activityCaption, dateLabel, type DevelopmentOverview } from './api'
import { batchStates, hasShipment, orderTitle, type Order } from './orderApi'
import type { useOrders } from './Orders'
import { CustomerIcon } from './CustomerIcon'

const views = { all: '全部动态', activity: '沟通跟进', batch: '寄送记录' }
type Target = { key: string; type: 'activity' | 'batch'; id: string; batch?: string }
type Moment = Target & { kind: string; time: number; label: string; title: string; note?: string; models?: string[] }
export type JourneyPosition = {
  view: keyof typeof views; keyword: string; limit: number; selected?: Target
}
export const initialJourney: JourneyPosition = { view: 'all', keyword: '', limit: 6 }

function moments(contact: string, overview: DevelopmentOverview | undefined, orders: Order[]) {
  const events: Moment[] = []
  const linked = new Map<string, Order[]>()
  for (const order of orders) {
    const { id, items } = order.input
    if (!id || order.input.contact_id !== contact || order.archived_at != null) continue
    for (const activity of order.activity_ids) linked.set(activity, [...(linked.get(activity) ?? []), order])
    const modelById = new Map(items.map(item => [item.id, item.model]))
    for (const { input } of order.batches) {
      if (!hasShipment(input) || input.order_id !== id) continue
      events.push({ key: 'batch-' + input.id, type: 'batch', id, batch: input.id, kind: 'batch',
        time: input.shipped_at, label: '寄送批次', title: [input.reference, orderTitle(order)].filter(Boolean).join(' · '),
        models: input.items.flatMap(item => modelById.get(item.item_id) ?? []),
        note: [batchStates[input.status] ?? input.status, input.carrier, input.tracking_number].filter(Boolean).join(' · ') })
    }
  }
  for (const row of overview?.activities ?? []) {
    const related = linked.get(row.id) ?? []
    events.push({ key: 'activity-' + row.id, type: 'activity', id: row.id, kind: row.event_type, time: row.occurred_at,
      label: activityCaption(row), title: row.summary,
      models: [...new Set(related.flatMap(order => order.input.items.map(item => item.model)))],
      note: related.length ? '关联 ' + related.length + ' 张在用单据' : undefined })
  }
  return events.sort((a, b) => b.time - a.time)
}

export function CustomerJourney({ contact, overview, loading, failed, orders, position, change, visit, back }: {
  contact: string; overview?: DevelopmentOverview; loading: boolean; failed: boolean
  orders: ReturnType<typeof useOrders>
  position: JourneyPosition; change: (position: JourneyPosition) => void
  visit: (position: JourneyPosition, target: Target) => void; back?: () => void
}) {
  const { view, keyword, limit, selected } = position
  const list = useRef<HTMLOListElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const bar = useRef<HTMLElement>(null)
  const restore = useRef(!back && selected?.key)
  const needsActivity = (key: keyof typeof views) => key === 'all' || key === 'activity'
  const pending = (needsActivity(view) && loading) || (view !== 'activity' && orders.isPending)
  const unavailable = (needsActivity(view) && failed) || (view !== 'activity' && orders.isError)
  const term = keyword.trim().toLowerCase()
  const matches = moments(contact, overview, orders.isError ? [] : orders.data?.orders ?? []).filter(row => !term ||
    [row.title, row.label, row.note, ...(row.models ?? [])].some(text => text?.toLowerCase().includes(term)))
  const items = matches.filter(row => view === 'all' || view === row.type)
  const index = items.findIndex(row => row.key === selected?.key)
  const size = Math.max(limit, index + 1)
  function open(row: Moment) {
    const { key, type, id, batch } = row
    visit({ ...position, limit: Math.max(limit, items.indexOf(row) + 1) }, { key, type, id, batch })
  }
  useLayoutEffect(() => {
    if (pending || !restore.current) return
    restore.current = false
    const target = list.current?.querySelector<HTMLButtonElement>('[aria-current="true"]') ?? search.current
    target?.focus({ preventScroll: true })
    target?.scrollIntoView({ block: 'nearest' })
  }, [pending])
  const key = selected?.key
  useLayoutEffect(() => {
    if (!bar.current || selected?.batch) return
    bar.current.focus({ preventScroll: true })
    bar.current.scrollIntoView({ block: 'nearest' })
  }, [key, selected?.batch])

  if (back) return <nav ref={bar} tabIndex={-1} className="journey-return" aria-label="客户动态导航">
    <button type="button" className="text-button" onClick={back}><CustomerIcon name="back" />返回客户动态</button>
    <span className="journey-origin" title={items[index]?.title}>来源 · {views[view]}{term && ' · ' + keyword} · {items[index]?.title ?? '来源已变化'}</span>
    <span role="status">{pending ? '读取中…' : unavailable ? '部分动态不可用' : index < 0 ? '原动态已不在此范围' : '动态 ' + (index + 1) + ' / ' + items.length}</span>
    <button type="button" className="button" disabled={index <= 0 || pending || unavailable} onClick={() => open(items[index - 1])}>上一条动态</button>
    <button type="button" className="button" disabled={index < 0 || index + 1 >= items.length || pending || unavailable} onClick={() => open(items[index + 1])}>下一条动态</button>
  </nav>

  return <>
    <div className="journey-views" role="group" aria-label="客户动态范围">
      {(Object.keys(views) as (keyof typeof views)[]).map(key =>
        <button key={key} type="button" aria-pressed={view === key} onClick={() => change({ ...initialJourney, keyword, view: key })}>
          {views[key]}<span aria-hidden="true">{(key !== 'activity' && (orders.isPending || orders.isError)) || (needsActivity(key) && (loading || failed))
            ? '—' : key === 'all' ? matches.length : matches.filter(row => row.type === key).length}</span>
        </button>)}
    </div>
    <div className="journey-search"><CustomerIcon name="search" />
      <input ref={search} type="search" placeholder="查找动态摘要、型号、批次或物流单号" aria-label="查找客户动态"
        value={keyword} maxLength={160} onChange={e => change({ ...initialJourney, view, keyword: e.target.value })}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing || !items.length) return
          if (e.key === 'ArrowDown' || e.key === 'Enter') {
            e.preventDefault()
            list.current?.querySelector('button')?.focus()
          }
        }} />
      {keyword && <button type="button" className="text-button" onClick={() => {
        change({ ...initialJourney, view }); search.current?.focus()
      }}>清除查找</button>}
      <small role="status">{pending ? '读取中…' : unavailable ? '部分可用' : '显示 ' + Math.min(items.length, size) + ' / ' + items.length}</small>
    </div>
    {unavailable && <p role="status" className="alert warning">部分动态未能读取，请前往对应详情核对。</p>}
    {selected && index < 0 && !pending && !unavailable && <p role="status" className="muted">原动态已不在当前范围。</p>}
    {!pending && !unavailable && !items.length && <p className="muted">{term ? '当前范围没有匹配动态。' : view === 'batch' ? '暂无已寄送的批次。' : '当前范围暂无动态。'}</p>}
    <ol ref={list} className="contact-journey" onKeyDown={e => {
      if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || e.nativeEvent.isComposing) return
      const buttons = Array.from(e.currentTarget.querySelectorAll('button'))
      const at = buttons.indexOf(e.target as HTMLButtonElement)
      if (at < 0 || !['ArrowDown','ArrowUp','Home','End','Escape'].includes(e.key)) return
      e.preventDefault()
      if (e.key === 'Escape' || (at === 0 && e.key === 'ArrowUp')) search.current?.focus()
      else buttons[e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : at + (e.key === 'ArrowUp' ? -1 : 1)]?.focus()
    }}>{items.slice(0, size).map(row => {
      const models = term && row.models?.filter(model => model.toLowerCase().includes(term))
      return <li key={row.key}>
        <button type="button" onClick={() => open(row)} data-kind={row.kind} aria-current={selected?.key === row.key || undefined}>
          <time>{dateLabel(row.time)}</time><span className="journey-point" aria-hidden="true" />
          <span className="journey-type">{row.label}</span>
          <strong>{row.title}{row.note && <small>{row.note}</small>}{models && models.length > 0 && <small>关联型号 · {models.join('、')}</small>}</strong>
          <CustomerIcon name="arrow" />
        </button>
      </li>
    })}</ol>
    <div className="journey-foot">
      <small>{view === 'batch' ? '仅显示已登记寄送时间的有效批次' : overview?.activities_has_more ? '仅含最近 5 条跟进，更早内容请查看跟进记录' : view === 'all' ? '跟进和寄送按发生时间排列' : '近期跟进摘要'}</small>
      {items.length > size && <button type="button" className="text-button" onClick={() => change({ ...position, limit: size + 6 })}>显示更多</button>}
      {size > 6 && <button type="button" className="text-button" onClick={() => change({ ...position, limit: 6, selected: undefined })}>收起</button>}
    </div>
  </>
}
