import { useContext, useId, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowUpRight, ChevronDown, History, Package, Truck } from 'lucide-react'
import { activityMail, OpenActivityOrder, type ActivityMail } from '../crm/activityMail'
import { dateLabel, request } from '../crm/api'
import { batchStates, orderLabel, orderListOptions } from '../crm/orderApi'
import '../crm/activity-mail.css'
import './activity-orders.css'

export function ActivityOrigin({ entry, changed }: { entry: ActivityMail; changed: boolean }) {
  const [expanded, setExpanded] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useId()
  const open = useContext(OpenActivityOrder)
  return <section className="mail-origin" onKeyDown={event => {
    if (event.key !== 'Escape' || !expanded || event.defaultPrevented || event.nativeEvent.isComposing) return
    event.preventDefault()
    event.stopPropagation()
    setExpanded(false)
    trigger.current?.focus()
  }}>
    <div className="activity-mail-origin" data-changed={changed}>
      <History aria-hidden="true" />
      <strong>来源 · 沟通时间线</strong>
      <span>{entry.name}</span>
      <time>{dateLabel(entry.time)}</time>
      {changed ? <b role="status">当前邮件的客户或关联状态已变化，请返回时间线重新核对。</b>
        : open && <button type="button" className="text-button" ref={trigger} aria-expanded={expanded}
          aria-controls={panel} onClick={() => setExpanded(!expanded)}>核对关联单据<ChevronDown aria-hidden="true" /></button>}
    </div>
    <div hidden={!expanded || changed} id={panel}>
      {expanded && !changed && open && <LinkedOrders entry={entry} open={open} />}
    </div>
  </section>
}

function LinkedOrders({ entry, open }: {
  entry: ActivityMail; open: (source: ActivityMail, order: string, batch?: string) => void
}) {
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState<'all' | 'sample' | 'bulk'>('all')
  const list = useRef<HTMLDivElement>(null)
  const activity = useQuery({
    queryKey: ['activities', 'mail-origin', entry.activity],
    queryFn: () => request({ action: 'get_activity', id: entry.activity }, 'activities'),
  })
  const event = activity.data?.rows.find(row => row.id === entry.activity)
  const current = event && activityMail(event)
  const valid = current?.id === entry.id && current.direction === entry.direction &&
    current.contact === entry.contact && current.revision === entry.revision
  const orders = useQuery({ ...orderListOptions(entry.contact, true), enabled: valid })
  if (activity.isError || (valid && orders.isError)) return <p role="alert">暂时无法核对来源或单据。
    <button type="button" className="text-button" onClick={() => void (activity.isError ? activity.refetch() : orders.refetch())}>重新读取</button></p>
  if (activity.isPending || (valid && orders.isPending)) return <p role="status">正在核对跟进与单据…</p>
  if (!valid) return <p role="status">来源跟进或邮件关联已变化，请返回时间线重新核对。</p>
  const linked = orders.data?.orders.filter(row => row.input.id && row.input.contact_id === entry.contact &&
    row.activity_ids.includes(entry.activity)) ?? []
  if (!linked.length) return <p role="status">这条跟进尚未关联样品单或订单。</p>
  const term = search.trim().toLowerCase()
  const matches = (value: string) => value.toLowerCase().includes(term)
  const rows = linked.flatMap(order => {
    if (kind !== 'all' && order.input.kind !== kind) return []
    const whole = matches(order.input.title)
    const batches = order.batches.filter(({ input }) => input.id && input.order_id === order.input.id &&
      (whole || [input.reference, input.carrier, input.tracking_number].some(matches)))
    return whole || batches.length ? [{ order, batches }] : []
  })
  const loading = activity.isFetching || orders.isFetching
  const resetScroll = () => { if (list.current) list.current.scrollTop = 0 }
  return <div className="mail-origin-orders" aria-busy={loading}>
    <div className="mail-origin-tools">
      <div role="group" aria-label="跟进关联单据类型">
        {(['all', 'sample', 'bulk'] as const).map(key => <button type="button" key={key} aria-pressed={kind === key}
          onClick={() => { setKind(key); resetScroll() }}>
          {{ all: '全部', sample: '样品单', bulk: '批量订单' }[key]}
          <b>{key === 'all' ? linked.length : linked.filter(row => row.input.kind === key).length}</b>
        </button>)}
      </div>
      <input type="search" aria-label="查找跟进关联单据" placeholder="单据名称、批次号、承运商或运单号" value={search}
        onChange={event => { setSearch(event.target.value); resetScroll() }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Escape' && search) {
            event.preventDefault()
            event.stopPropagation()
            setSearch('')
            resetScroll()
          } else if (event.key === 'Enter' && !loading) {
            event.preventDefault()
            const target = list.current?.querySelector<HTMLButtonElement>(rows.length === 1 &&
              rows[0].batches.length === 1 && term && !matches(rows[0].order.input.title) ? '.mail-origin-batch' : 'button')
            target?.focus()
          }
        }} />
    </div>
    <div className="mail-origin-count" role="status">
      <span>{loading ? '正在刷新…' : '匹配 ' + rows.length + ' 单 · ' + rows.reduce((n, row) => n + row.batches.length, 0) + ' 批'}</span>
      <span>跟进关联单据 · 批次按单据列出</span>
    </div>
    <div className="mail-origin-list" ref={list} onKeyDown={event => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing ||
        !(event.target instanceof HTMLButtonElement) || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
      const buttons = Array.from(event.currentTarget.querySelectorAll('button'))
      const index = buttons.indexOf(event.target)
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : index + (event.key === 'ArrowDown' ? 1 : -1)
      event.preventDefault()
      buttons[next]?.focus()
    }}>
      {!rows.length && <p>没有匹配的单据或批次。<button type="button" className="text-button"
        onClick={() => { setKind('all'); setSearch(''); resetScroll() }}>清除条件</button></p>}
      {rows.map(({ order, batches }) => <section key={order.input.id}>
        <button type="button" className="mail-origin-order" aria-disabled={loading} onClick={() => !loading && open(entry, order.input.id!)}>
          <Package aria-hidden="true" /><strong>{order.input.title}</strong>
          <span>{order.input.kind === 'sample' ? '样品单' : '批量订单'} · {orderLabel(order)}{order.archived_at ? ' · 已归档' : ''}</span>
          <small>文件 {order.document_ids.length}</small><ArrowUpRight aria-hidden="true" />
        </button>
        {batches.map(({ input }) => <button type="button" key={input.id} className="mail-origin-batch"
          aria-disabled={loading} onClick={() => !loading && open(entry, order.input.id!, input.id!)}>
          <Truck aria-hidden="true" /><strong>{input.reference || '未填批次号'}</strong>
          <span>{input.carrier || '未填承运商'}</span><code>{input.tracking_number || '未填运单号'}</code>
          <small data-state={input.status}>{batchStates[input.status] ?? input.status}</small>
        </button>)}
      </section>)}
    </div>
  </div>
}
