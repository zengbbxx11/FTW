import { OperationsButton } from './OperationsEntry'
import { OpportunityButton } from './OpportunityEntry'
import { initialShipments, OrderViews, ShipmentRegister, TrackingNumber, type ShipmentTarget } from './ShipmentRegister'
import { OrderReview, orderFields } from './OrderReview'
import { BatchQuantities, DecimalEntry, ProductLines } from './OrderEntry'
import { BatchComparison, focusBatch } from './BatchComparison'
import { kindLabels, type SummaryTarget } from './OrderSummary'
import { CompanyFind, moveCompanyFocus, useCompanyRows } from './CompanyFind'
import type { VisitOrder } from './CompanyPager'
import { usePendingEdit } from '../ui/LeaveGuard'
import { useLayoutEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Select } from '../ui/Select'
import type { OpenOrderAttachment } from './OrderMailTrace'
import { OrderLinks } from './OrderLinks'
import { dateInput, dateLabel, fromDateInput } from './api'
import { ConfirmButton, Empty, Field, Pagination, Problem } from './components'
import { CustomerIcon } from './CustomerIcon'
import { batchStates, blankOrder, orderCall, orderLabel, orderListOptions, orderStates, type BatchInput, type Order, type OrderCommand, type OrderInput, type OrderKind } from './orderApi'

export function useOrders(contact: string, includeArchived = false) {
  return useQuery({ ...orderListOptions(contact, includeArchived), enabled: Boolean(contact) })
}

export function CompanyOrders({ anchor, open, kind }: { anchor: string; open: VisitOrder; kind?: OrderKind }) {
  const [offset, setOffset] = useState(0)
  const query = useQuery({ queryKey: ['orders', 'company', anchor, offset, kind],
    queryFn: () => orderCall({ action: 'company_directory', anchor_id: anchor, offset, kind }, 'directory') })
  const { matches, search, resetPerson } = useCompanyRows(query.data?.rows ?? [], row =>
    [row.id, row.kind === 'sample' ? '样品单' : '批量订单', orderStates[row.kind][row.status] ?? row.status])
  const [scope, setScope] = useState<'all' | 'with' | 'without'>('all')
  const withBatches = matches.filter(row => row.batch_count > 0)
  const orders = scope === 'with' ? withBatches : scope === 'without' ? matches.filter(row => !row.batch_count) : matches
  return <section className="panel customer-orders company-order-directory" onKeyDown={moveCompanyFocus}><h2>{kind === 'sample' ? '公司相关样品单' : kind === 'bulk' ? '公司相关批量订单' : '公司相关样品单与订单'}</h2>
    <p className="muted">按当前公司联系人汇总在用单据，单据仍归属于各自的联系人。</p>
    {query.isError && <Problem error={query.error} />}
    {query.data?.rows.length === 0 && <Empty>当前公司没有单据。</Empty>}
    {query.isPending && <Empty>正在读取单据…</Empty>}
    {query.data && query.data.rows.length > 0 && <>
      <CompanyFind label="本页查找单据" hint="联系人、单据名称、编号或进度" {...search} count={orders.length} />
      <div className="company-batch-scope" role="group" aria-label="按本页批次记录筛选">
        {(['all', 'with', 'without'] as const).map(key =>
          <button key={key} type="button" className="text-button" aria-pressed={scope === key} onClick={() => setScope(key)}>
            {{ all: '全部', with: '已有批次', without: '暂无批次' }[key]}
            <b>{key === 'all' ? matches.length : key === 'with' ? withBatches.length : matches.length - withBatches.length}</b>
          </button>)}
        <span role="status">本页匹配 {orders.length} 单 · {orders.reduce((n, row) => n + row.batch_count, 0)} 批</span>
      </div>
      {!orders.length && <Empty>本页没有匹配的单据。</Empty>}
    </>}
    {orders.length > 0 && <div className="company-order-table">
      <div className="company-order-columns" aria-hidden="true">
        <span>单据名称</span><span>联系人</span><span>单据进度</span><span>批次</span><span>更新时间</span>
      </div>
      {orders.map(row => <article className="company-order-card" key={row.id} data-kind={row.kind}>
        <div className="company-order-title"><span>{kindLabels[row.kind]}</span><strong>{row.title}</strong></div>
        <span className="company-owner"><CustomerIcon name="contact" />{row.contact_name}</span>
        <span className={row.kind === 'sample' ? 'customer-status' : 'company-bulk-state'}
          data-status={row.kind === 'sample' ? 'sample' : undefined}
          data-value={row.kind === 'sample' ? row.status : undefined}>{orderStates[row.kind][row.status] ?? row.status}</span>
        <span className="company-batch-count">{row.batch_count} 批</span>
        <time>更新于 {dateLabel(row.updated_at)}</time>
        <button type="button" className="text-button" data-company-order={row.id} onClick={() => open(row.contact_id, row.id, orders)}>查看单据<CustomerIcon name="arrow" /></button>
      </article>)}
    </div>}
    {query.data && <Pagination offset={offset} more={query.data.has_more} change={next => { resetPerson(); setScope('all'); setOffset(next) }} />}
  </section>
}

export function CustomerOrders({ openAttachment, query, summary, contact, initialOrder, sourceBatch, sourceDocument, sourceActivity, readActivity, readOnly, legacySample, hasFormalSample, hasLegacyOrder, initialIncludeArchived = false }: { openAttachment: OpenOrderAttachment; query: ReturnType<typeof useOrders>; summary?: SummaryTarget; contact: string; initialOrder?: string; sourceBatch?: string; sourceDocument?: string; sourceActivity?: string; readActivity?: (id: string, summary: string) => void; readOnly: boolean; legacySample: string; hasFormalSample: boolean; hasLegacyOrder: boolean; initialIncludeArchived?: boolean }) {
  const [includeArchived, setIncludeArchived] = useState(initialIncludeArchived)
  const [kind, setKind] = useState<OrderKind | 'all'>(summary?.kind ?? 'all')
  const [only, setOnly] = useState(initialOrder)
  const [shipments, setShipments] = useState(false)
  const [shipmentFilters, setShipmentFilters] = useState(initialShipments)
  const [picked, setPicked] = useState<ShipmentTarget>()
  const orderList = useRef<HTMLDivElement>(null)
  const focusBar = useRef<HTMLDivElement>(null)
  const [keyword, setKeyword] = useState('')
  const [state, setState] = useState(summary?.status ?? '')
  const [batchState, setBatchState] = useState(summary?.batch ?? '')
  const [editing, setEditing] = useState<OrderInput | null>(null)
  const [editingBatch, setEditingBatch] = useState<{ batch: BatchInput; order: Order } | null>(null)
  const [links, setLinks] = useState<{ order: string; batch?: string }>()
  const linking = links?.order
  const pendingFocus = useRef<{ order: string; batch?: string } | null>(null)
  const migration = useQuery({ queryKey: ['orders', 'migration-report'], queryFn: () => orderCall({ action: 'migration_report' }, 'migration_report') })
  const report = migration.data?.report
  const totals = report ? [
    Number(report.stage_contacts) > 0 && '迁移时转换旧阶段 ' + report.stage_contacts + ' 位客户',
    Number(report.legacy_orders_created) > 0 && '历史样品单 ' + report.legacy_orders_created + ' 张',
    Number(report.unassigned_sample_activities) > 0 && '未关联的样品跟进 ' + report.unassigned_sample_activities + ' 条',
  ].filter(Boolean).join(' · ') : ''
  const cache = useQueryClient()
  const mutation = useMutation({ mutationFn: (command: OrderCommand) => orderCall(command, 'saved'),
    onSuccess: async (result, command) => {
      if (command.action === 'save' || command.action === 'save_batch' || command.action === 'import_legacy_samples') {
        if (command.action === 'import_legacy_samples') clear()
        else {
          const order = command.action === 'save_batch' ? command.input.order_id : result.id
          pendingFocus.current = { order, batch: command.action === 'save_batch' ? result.id : undefined }
          setOnly(order)
        }
      }
      if (command.action === 'set_archived' && command.archived && !includeArchived) setOnly(undefined)
      setEditing(null); setEditingBatch(null)
      await Promise.all(['orders', 'contacts', 'contact', 'development-overview', 'dashboard'].map(key => cache.invalidateQueries({ queryKey: [key] })))
    } })
  const rows = (query.data?.orders ?? []).filter(order => includeArchived || order.archived_at == null)
  useLayoutEffect(() => {
    const saved = pendingFocus.current
    if (!saved || !mutation.isSuccess) return
    pendingFocus.current = null
    if (saved.order !== only || !focusBar.current?.getClientRects().length) return
    const batch = saved.batch && orderList.current?.querySelector<HTMLElement>('[data-batch-id="' + CSS.escape(saved.batch) + '"]')
    const target = batch || focusBar.current
    target.focus({ preventScroll: true })
    target.scrollIntoView({ block: batch ? 'center' : 'nearest' })
  }, [mutation.isSuccess, only])
  const saved = mutation.isSuccess && mutation.variables
  const savedOrder = saved && (saved.action === 'save' || saved.action === 'save_batch') &&
    (saved.action === 'save' ? mutation.data.id : saved.input.order_id) === only &&
    rows.find(order => order.input.id === only && order.revision === mutation.data.revision)
  const selected = rows.find(order => order.input.id === linking)
  const term = keyword.trim().toLowerCase()
  const byBatch = rows.filter(({ input, batches }) => {
    if (batchState && !batches.some(batch => batch.input.status === batchState)) return false
    return !term || [input.title, ...input.items.map(item => item.model),
      ...batches.flatMap(({ input }) => [input.reference, input.carrier, input.tracking_number])]
      .some(value => value.toLowerCase().includes(term))
  })
  const results = byBatch.filter(order => (kind === 'all' || order.input.kind === kind) && (!state || order.input.status === state))
  const visible = only ? rows.filter(order => order.input.id === only) : (shipments ? [] : results)
  const jumpPending = useRef(Boolean(sourceBatch))
  const sourceRow = useRef<HTMLDivElement>(null)
  const sourceLinked = (!sourceDocument || visible[0]?.document_ids.includes(sourceDocument)) &&
    (!sourceActivity || visible[0]?.activity_ids.includes(sourceActivity))
  const batchId = picked && picked.orderId === only ? picked.batchId :
    sourceLinked && only === initialOrder ? sourceBatch : undefined
  const originBatch = batchId ? visible[0]?.batches.find(({ input }) =>
    input.id === batchId && input.order_id === only) : undefined
  function jumpToSource() {
    const target = sourceRow.current
    target?.focus({ preventScroll: true })
    target?.scrollIntoView({ block: 'center' })
  }
  useLayoutEffect(() => {
    if (!jumpPending.current || !sourceRow.current) return
    jumpPending.current = false
    jumpToSource()
  }, [originBatch])
  const filtered = Boolean(term || batchState || state || kind !== 'all')
  const position = results.findIndex(order => order.input.id === only)
  function focusOrder(order: Order) {
    if (!order.input.id) return
    setOnly(order.input.id)
    requestAnimationFrame(() => {
      focusBar.current?.focus({ preventScroll: true })
      focusBar.current?.scrollIntoView({ block: 'nearest' })
    })
  }
  function returnToList(all: boolean) {
    setShipments(false)
    setPicked(undefined)
    if (all) clear()
    else setOnly(undefined)
    requestAnimationFrame(() => {
      const button = orderList.current?.querySelector<HTMLButtonElement>('[data-order-id="' + CSS.escape(only ?? '') + '"] .focus-order')
      const target = button ?? orderList.current?.closest('section')?.querySelector<HTMLInputElement>('.order-scope input')
      target?.focus({ preventScroll: true })
      target?.scrollIntoView({ block: 'center' })
    })
  }
  function toggleLinks(id: string, batch?: string) {
    const close = !batch && linking === id
    setLinks(close ? undefined : { order: id, batch })
    if (!close) requestAnimationFrame(() => {
      const panel = orderList.current?.querySelector<HTMLElement>('.order-links')
      panel?.focus({ preventScroll: true })
      panel?.scrollIntoView({ block: 'start' })
    })
  }
  function returnBatch() {
    if (!links?.batch) return
    const card = orderList.current?.querySelector<HTMLElement>('[data-order-id="' + CSS.escape(links.order) + '"]')
    const batch = card?.querySelector<HTMLElement>('[data-batch-id="' + CSS.escape(links.batch) + '"]')
    const target = batch ?? card?.querySelector<HTMLButtonElement>('.order-links-toggle')
    setLinks(undefined)
    target?.focus({ preventScroll: true })
    target?.scrollIntoView({ block: 'center' })
  }
  function matchesBatch(batch: BatchInput) {
    if (batchState) return batchState === batch.status
    return Boolean(term && [batch.reference, batch.carrier, batch.tracking_number].some(text => text.toLowerCase().includes(term)))
  }
  function clear() {
    setOnly(undefined)
    setKind('all')
    setState('')
    setKeyword('')
    setBatchState('')
  }
  const sourceId = editing?.id ?? editingBatch?.order.input.id
  const latest = sourceId ? rows.find(row => row.input.id === sourceId) : undefined
  const stale = Boolean(sourceId && query.data && (!latest || latest.revision !== (editing?.expected_revision ?? editingBatch?.order.revision)
    || latest.epoch !== (editing?.expected_epoch ?? editingBatch?.order.epoch)))
  function cancelEditor() {
    const entry = editingBatch ? ['batch', editingBatch.order.input.id, editingBatch.batch.id] :
      ['order', editing?.kind, editing?.id]
    setEditing(null)
    setEditingBatch(null)
    requestAnimationFrame(() => {
      const panel = orderList.current?.closest('.customer-orders')
      const trigger = panel?.querySelector<HTMLButtonElement>('[data-entry="' + CSS.escape(JSON.stringify(entry)) + '"]')
      const target = trigger ?? focusBar.current ?? panel?.querySelector<HTMLInputElement>('.order-scope input')
      target?.focus({ preventScroll: true })
      target?.scrollIntoView({ block: 'nearest' })
    })
  }
  if (editing || editingBatch) return <section className="panel customer-orders">
    {mutation.isError && <Problem error={mutation.error} />}
    {editing && <OrderEditor batches={latest?.batches ?? []} stale={stale} key={editing.id ?? editing.kind} input={editing} pending={mutation.isPending}
      close={cancelEditor} save={input => mutation.mutate({ action: 'save', input })} />}
    {editingBatch && <BatchEditor stale={stale} input={editingBatch.batch} order={editingBatch.order} pending={mutation.isPending}
      close={cancelEditor} save={input => mutation.mutate({ action: 'save_batch', input })} />}
  </section>
  return <section className="panel customer-orders">
    <div className="section-heading"><h2><CustomerIcon name="box" />样品单与批量订单</h2>
      <label><input type="checkbox" checked={includeArchived} disabled={mutation.isPending} onChange={event => setIncludeArchived(event.target.checked)} />显示归档单据</label></div>
    <div className="order-guidance">
      <span>单据和寄送批次分别记录进度，客户阶段保持独立。</span>
      {report && (totals || [report.affected_views,report.issues].some(v=>Array.isArray(v)&&v.length)) &&
        <details className="order-migration"><summary>全库历史迁移情况</summary>
          {totals && <p>{totals}</p>}
          {Array.isArray(report.affected_views) && report.affected_views.length>0 && <p>旧“样品推进中”并入“报价跟进”后，可能扩大匹配范围的视图有{report.affected_views.map((view: { name: string }) => view.name).join('、')}。</p>}
          {Array.isArray(report.issues) && report.issues.map((issue: { contact_name: string; detail: string }, index: number) => <p key={index}>{issue.contact_name} · {issue.detail}</p>)}
        </details>}
    </div>
    {!only && (rows.length > 0 || shipments) && <OrderViews orders={rows} shipments={shipments}
      change={value => { setShipments(value); setPicked(undefined) }} />}
    {!readOnly && !only && !shipments && <div className="row-actions">
      <button type="button" disabled={mutation.isPending} className="button primary" data-entry={JSON.stringify(['order', 'sample', null])} onClick={() => { setEditing(blankOrder(contact, 'sample')); setEditingBatch(null) }}><CustomerIcon name="plus" />新增样品单</button>
      <button type="button" disabled={mutation.isPending} className="button" data-entry={JSON.stringify(['order', 'bulk', null])} onClick={() => { setEditing(blankOrder(contact, 'bulk')); setEditingBatch(null) }}><CustomerIcon name="plus" />新增批量订单</button>
    </div>}
    {query.isError && <Problem error={query.error} />}
    {mutation.isError && <Problem error={mutation.error} />}
    {query.data && (query.data.unassigned_sample_activities > 0 || Boolean(legacySample && !['none', 'not_sent'].includes(legacySample) && !hasFormalSample)) && <p className="review-notice">{query.data.unassigned_sample_activities > 0 ? `有 ${query.data.unassigned_sample_activities} 条历史样品跟进尚未关联单据，可在单据中逐条关联。` : '已有历史样品进度，尚未整理为单据。'}
      {!readOnly && !hasLegacyOrder && <ConfirmButton label="确认这些历史样品资料属于同一笔样品单？FTW 将关联原有跟进，不会凭空生成寄送批次。" onConfirm={() => mutation.mutate({ action: 'import_legacy_samples', contact_id: contact })}>整理为一张历史样品单</ConfirmButton>}</p>}
    {query.isPending && <Empty>正在读取单据…</Empty>}
    {!only && shipments && query.data && <ShipmentRegister orders={rows} filters={shipmentFilters} change={setShipmentFilters}
      restore={Boolean(picked)} open={target => {
        jumpPending.current = true
        setPicked(target)
        setOnly(target.orderId)
      }} />}
    {!only && !shipments && query.data && rows.length === 0 && <Empty>{hasFormalSample && !includeArchived ? '没有在用单据；可勾选“显示归档单据”查看历史。' : '暂无样品单或批量订单，原客户资料仍保留。'}</Empty>}
    {only && <div className="order-focus" ref={focusBar} tabIndex={-1}>
      <div><strong>{visible[0]?.input.title ?? (query.isPending ? '正在定位单据…' : '当前范围内未找到这张单据，请检查归档状态。')}</strong>
        {savedOrder && saved && saved.action === 'save' && <small role="status">单据已保存</small>}
        {!shipments && query.data && <small>{position >= 0 ? (filtered ? '客户筛选结果 ' : '客户单据 ') + (position + 1) + ' / ' + results.length
          : visible.length ? '这张单据不在原筛选结果中' : ''}</small>}</div>
      <div className="row-actions">
        {shipments && <button type="button" className="button" onClick={() => setOnly(undefined)}>返回寄送清单</button>}
        {shipments && picked && visible[0] && !originBatch && <small role="status">原批次已不在这张单据中。</small>}
        {!shipments && sourceBatch && sourceLinked && only === initialOrder && visible[0] && (originBatch
          ? <button type="button" className="button" onClick={jumpToSource}>{sourceDocument ? '定位所选批次' : '定位来源批次'}</button>
          : <small role="status">来源批次已不在这张单据中。</small>)}
        {sourceActivity && only === initialOrder && visible[0] && (visible[0].activity_ids.includes(sourceActivity)
          ? <button type="button" className="button" aria-expanded={linking === only} onClick={() => toggleLinks(only)}>
            {linking === only ? '收起关联区' : '核对来源跟进'}</button>
          : <small role="status">原跟进已不在这张单据的关联列表中。</small>)}
        {sourceDocument && only === initialOrder && visible[0] && (sourceLinked
          ? <button type="button" className="button" aria-expanded={linking === only} onClick={() => toggleLinks(only)}>
            {linking === only ? '收起关联区' : '核对来源文件'}</button>
          : <small role="status">原文件已不在这张单据的关联列表中。</small>)}
        {!shipments && position >= 0 && results.length > 1 && <>
          <button type="button" className="button" disabled={!position || mutation.isPending} onClick={() => focusOrder(results[position - 1])}>上一张</button>
          <button type="button" className="button" disabled={position === results.length - 1 || mutation.isPending} onClick={() => focusOrder(results[position + 1])}>下一张</button>
        </>}
        {!shipments && filtered && <button type="button" className="button" onClick={() => returnToList(false)}>返回筛选结果</button>}
        <button type="button" className="button" onClick={() => returnToList(true)}>查看客户全部单据</button>
      </div>
    </div>}
    {!only && !shipments && rows.length > 0 && <div className="order-scope">
      <input type="search" placeholder="单据名称、型号、批次、承运商或物流单号" aria-label="搜索此客户单据" value={keyword} onChange={e => setKeyword(e.target.value)} />
      <div role="group" aria-label="单据种类">{(['all', 'sample', 'bulk'] as const).map(key =>
        <button type="button" key={key} className="text-button" aria-pressed={key === kind} onClick={() => { setKind(key); setState('') }}>
          {key === 'all' ? '全部单据' : kindLabels[key]}
          <strong>{key === 'all' ? byBatch.length : byBatch.filter(order => order.input.kind === key).length}</strong>
        </button>)}</div>
      {kind !== 'all' && <Select aria-label="按单据进度筛选" value={state} onChange={event => setState(event.target.value)}>
        <option value="">全部单据进度</option>
        {Object.entries(orderStates[kind]).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </Select>}
      <Select value={batchState} aria-label="按批次状态查找单据" onChange={event => setBatchState(event.target.value)}>
        <option value="">所有批次状态</option>
        {Object.entries(batchStates).map(([key, label]) => <option value={key} key={key}>含{label}批次</option>)}
      </Select>
      {(kind !== 'all' || batchState || keyword) && <button type="button" className="text-button" onClick={clear}>清除筛选</button>}
    </div>}
    {!only && !shipments && rows.length > 0 && !visible.length && <Empty>没有符合筛选条件的单据。</Empty>}
    <div className="order-list" ref={orderList}>{visible.map(order => <article className="order-card" key={order.input.id} data-order-id={order.input.id} data-kind={order.input.kind}>
      <div className="section-heading"><div><strong>{order.input.title}</strong>
        <small>{order.input.kind === 'sample' ? '样品单' : '批量订单'} · {order.input.kind === 'sample'
          ? <span className="customer-status" data-status="sample" data-value={order.input.status}>{orderLabel(order)}</span> : orderLabel(order)}{order.archived_at ? ' · 已归档' : ''} · 更新于 {dateLabel(order.updated_at)}</small></div>
        <div className="row-actions">
          {!order.archived_at && order.input.kind==='sample' && order.input.id && <OperationsButton section="sample_sales" keyword={order.input.id} label="样品成交核对"/>}
          {!order.archived_at && order.input.id && <OpportunityButton contact={order.input.contact_id} origin={{kind:"order",id:order.input.id,revision:order.revision}} />}
          {!only && <button type="button" className="text-button focus-order" disabled={mutation.isPending} onClick={() => focusOrder(order)}>单张查看<CustomerIcon name="arrow" /></button>}
          {!readOnly && <>
          {!order.archived_at && <button type="button" className="text-button" disabled={mutation.isPending} data-entry={JSON.stringify(['order', order.input.kind, order.input.id])} onClick={() => setEditing(order.input)}><CustomerIcon name="edit" />编辑</button>}
          <ConfirmButton label={order.archived_at ? '恢复这张单据？' : '归档后单据从默认列表收起，原有产品、批次和关联仍保留。'}
            disabled={mutation.isPending} onConfirm={() => mutation.mutate({ action: 'set_archived', id: order.input.id!, expected_revision: order.revision, expected_epoch: order.epoch, archived: !order.archived_at })}>
            {order.archived_at ? '恢复' : '归档'}
          </ConfirmButton>
          </>}
        </div></div>
      {order.input.items.length ? <div className="order-lines" role="region" aria-label="滚动查看产品明细" tabIndex={0}><table aria-label={order.input.title + '产品明细'}>
        <thead><tr><th scope="col">产品型号</th><th scope="col">数量</th><th scope="col">单价{order.input.currency && ' · ' + order.input.currency}</th></tr></thead>
        <tbody>{order.input.items.map((item, index) => <tr key={item.id ?? index}><td>{item.model}</td>
          <td>{item.quantity ?? '—'}</td><td>{item.unit_price ?? '—'}</td></tr>)}</tbody>
      </table></div> : <p>尚未填写产品明细</p>}
      <BatchComparison order={order} />
      <dl className="order-terms">
        <div><dt>订单金额 · {order.input.total_override !== null ? '手动' : '自动'}</dt><dd>{order.effective_total ?? '明细未填写完整'} {order.input.currency}</dd></div>
        <div><dt>已付</dt><dd>{order.input.paid_amount ?? '未记录'} {order.input.currency}</dd></div>
        <div><dt>付款</dt><dd>{order.input.payment_status || '—'}</dd></div>
        {order.input.kind==='bulk'&&<><div><dt>生产</dt><dd>{order.input.production_status || '—'}</dd></div>
        <div><dt>质检</dt><dd>{order.input.quality_status || '—'}</dd></div></>}
      </dl>
      {order.input.test_status && <p>测试情况：{order.input.test_status}</p>}
      {order.input.feedback && <p className="long-text">客户反馈：{order.input.feedback}</p>}
      {order.input.notes && <p className="long-text">备注：{order.input.notes}</p>}
      <div className="section-heading"><strong>寄送 / 发货批次（{order.batches.length}）</strong>
        {!readOnly && !order.archived_at && <button type="button" className="text-button" disabled={mutation.isPending} data-entry={JSON.stringify(['batch', order.input.id, null])} onClick={() => setEditingBatch({ order, batch: { id: null, order_id: order.input.id!, expected_order_revision: order.revision, expected_epoch: order.epoch,
          reference: '', status: 'planned', shipped_at: null, carrier: '', tracking_number: '', notes: '', items: [] } })}><CustomerIcon name="plus" />新增批次</button>}</div>
      {order.batches.length > 1 && <nav className="batch-index" aria-label={order.input.title + '批次定位'}>
        {order.batches.map((batch, index) => <button type="button" key={batch.input.id} data-match={matchesBatch(batch.input)}
          onClick={event => focusBatch(event.currentTarget, index)}>
          <span>{String(index + 1).padStart(2, '0')}</span>{batch.input.reference || '未填批次号'}
          <small>{batchStates[batch.input.status] ?? batch.input.status}</small>
        </button>)}
      </nav>}
      {order.batches.map((batch, index) => <div className="order-batch" data-batch-id={batch.input.id} data-source-batch={originBatch === batch || undefined}
        ref={originBatch === batch ? sourceRow : undefined} key={batch.input.id} tabIndex={-1} data-match={matchesBatch(batch.input)}
        onKeyDown={event => {
          if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
            event.nativeEvent.isComposing || order.batches.length < 2) return
          if (event.key === 'Escape') {
            event.preventDefault()
            event.currentTarget.closest('article')?.querySelectorAll<HTMLButtonElement>('.batch-index button')[index]?.focus()
          } else if (['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
            event.preventDefault()
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? order.batches.length - 1 : index + (event.key === 'ArrowUp' ? -1 : 1)
            focusBatch(event.currentTarget, next)
          }
        }}>
        <div className="batch-route">
          {savedOrder && saved && saved.action === 'save_batch' && batch.input.id === mutation.data.id &&
            <span className="batch-origin" role="status">批次已保存</span>}
          {order.batches.length > 1 && <span className="batch-number" title="↑ ↓ 切换批次，Esc 返回批次索引">{index + 1} / {order.batches.length}</span>}{originBatch === batch && <span className="batch-origin">{picked ? '清单所选' : sourceDocument ? '所选批次' : '来源批次'}</span>}<strong>{batch.input.reference || '未填批次号'}</strong>
          <span data-state={batch.input.status}>{batchStates[batch.input.status] ?? batch.input.status}</span>
          <time>{batch.input.shipped_at === null ? '未记录寄送时间' : dateLabel(batch.input.shipped_at)}</time>
          {batch.input.carrier && <span>{batch.input.carrier}</span>}{batch.input.tracking_number && <TrackingNumber value={batch.input.tracking_number} />}</div>
        <div className="batch-contents">
          {batch.input.items.length ? <dl>{batch.input.items.map(item => <div key={item.item_id}>
            <dt>{order.input.items.find(product => product.id === item.item_id)?.model ?? '型号'}</dt>
            <dd>× {item.quantity}</dd>
          </div>)}</dl> : <small>未填写型号数量</small>}
          {batch.input.notes && <small className="long-text">{batch.input.notes}</small>}
        </div>
        {((shipments && originBatch === batch) || (!readOnly && !order.archived_at) || order.document_ids.length > 0) && <div className="row-actions">
          {order.document_ids.length > 0 && batch.input.id && order.input.id && <button type="button" className="text-button"
            disabled={mutation.isPending} onClick={() => toggleLinks(order.input.id!, batch.input.id!)}>
            核对单据文件 · {order.document_ids.length}</button>}
          {shipments && originBatch === batch && <button type="button" className="text-button" onClick={() => setOnly(undefined)}>回到清单</button>}
          {!readOnly && !order.archived_at && <button type="button" className="text-button" disabled={mutation.isPending} data-entry={JSON.stringify(['batch', order.input.id, batch.input.id])} onClick={() => setEditingBatch({ order, batch: batch.input })}>编辑批次</button>}
        </div>}
      </div>)}
      <div className="row-actions"><button type="button" className="text-button order-links-toggle" aria-expanded={linking === order.input.id} onClick={() => order.input.id && toggleLinks(order.input.id)}>
        {linking === order.input.id ? '收起关联记录与客户文件' : '关联记录与客户文件'}（{order.activity_ids.length} / {order.document_ids.length}）</button></div>
      {selected?.input.id === order.input.id && <OrderLinks key={links?.batch ?? 'links'} contact={contact} order={selected} readActivity={readActivity}
        openAttachment={openAttachment} fromBatch={links?.batch} returnBatch={returnBatch}
        sourceActivity={order.input.id === initialOrder ? sourceActivity : undefined} sourceDocument={order.input.id === initialOrder ? sourceDocument : undefined} readOnly={readOnly || Boolean(order.archived_at)}
        busy={mutation.isPending} change={(type, target, linked) => mutation.mutate({ action: 'set_link', id: order.input.id!, expected_revision: order.revision, expected_epoch: order.epoch, link_type: type, target_id: target, linked })} />}
    </article>)}</div>
  </section>
}

function locateOrderField(event: React.KeyboardEvent<HTMLFieldSetElement>) {
  if (!event.ctrlKey || event.altKey || event.shiftKey || event.nativeEvent.isComposing || event.key.toLowerCase() !== 'f') return
  if ((event.target as HTMLElement).closest('dialog, [role="listbox"]')) return
  event.preventDefault()
  event.stopPropagation()
  event.currentTarget.querySelector<HTMLButtonElement>('[data-find-field]')?.click()
}

function submitEntry(editor: HTMLFieldSetElement | null, submit: () => void) {
  const invalid = editor?.querySelector<HTMLInputElement>('input[aria-invalid="true"]')
  if (!invalid) return submit()
  invalid.focus({ preventScroll: true })
  invalid.scrollIntoView({ block: 'center' })
}

function OrderEditor({ input: initial, stale, batches, pending, close, save }: { batches: Order['batches']; stale: boolean; input: OrderInput; pending: boolean; close: () => void; save: (input: OrderInput) => void }) {
  const [input, setInput] = useState<OrderInput>(() => structuredClone(initial))
  const [original] = useState(input)
  function set<K extends keyof OrderInput>(key: K, value: OrderInput[K]) { setInput(current => ({ ...current, [key]: value })) }
  const editor = useRef<HTMLFieldSetElement>(null)
  const review = { editor, stale, original, input }
  const fields = orderFields(review)
  const dirty = fields.some(field => field.modified)
  const leave = usePendingEdit(input.kind === 'sample' ? '样品单' : '批量订单', dirty, pending)
  return <fieldset ref={editor} onKeyDown={locateOrderField} disabled={pending} className="order-editor" data-kind={input.kind}>
    <div className="section-heading"><h3>{input.id ? '编辑' : '新增'}{input.kind === 'sample' ? '样品单' : '批量订单'}</h3>
      <OrderReview {...review} fields={fields} /></div>
    {stale && <p role="status" className="alert warning">单据已更新。请核对本次修改，重新打开后再编辑。</p>}
    <div className="order-columns"><section>
    <h4 className="entry-section-title">单据信息</h4>
    <div className="form-grid">
      <Field label="单据名称 *"><input data-review="title" autoFocus value={input.title} onChange={event => set('title', event.target.value)} /></Field>
      <Field label="进度"><Select data-review="status" statusField={input.kind === 'sample' ? 'sample' : undefined} value={input.status} onChange={event => set('status', event.target.value)}>{Object.entries(orderStates[input.kind]).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Select></Field>
      {input.kind === 'sample' && <>
        <Field label="测试情况"><input data-review="test_status" value={input.test_status} onChange={event => set('test_status', event.target.value)} /></Field>
        <Field className="order-wide" label="客户反馈"><textarea data-review="feedback" value={input.feedback} onChange={event => set('feedback', event.target.value)} /></Field>
      </>}
        <h4 className="order-break">金额与付款</h4>
        <Field label="币种"><input data-review="currency" placeholder="例如 USD" value={input.currency} onChange={event => set('currency', event.target.value)} /></Field>
        <Field label="手动总额"><DecimalEntry label="手动总额" field="total_override" original={original.total_override} value={input.total_override} placeholder="留空按明细计算" change={value => set('total_override', value || null)} /></Field>
        <Field label="已付金额"><DecimalEntry label="已付金额" field="paid_amount" original={original.paid_amount} value={input.paid_amount} change={value => set('paid_amount', value || null)} /></Field>
        <Field label="付款情况"><input list={input.kind==='sample'?'sample-payment-options':undefined} data-review="payment_status" value={input.payment_status} onChange={event => set('payment_status', event.target.value)} />{input.kind==='sample'&&<><datalist id="sample-payment-options">{['已付清','部分收款','免费','未付款','已退款'].map(v=><option value={v} key={v}/>)}</datalist><small>付费样品单独计成交，请核对实收、币种及付款情况。免费样品请填写「免费」。</small></>}</Field>
      {input.kind==='bulk'&&<>
        <h4 className="order-break">生产与质检</h4>
        <Field label="生产情况"><input data-review="production_status" value={input.production_status} onChange={event => set('production_status', event.target.value)} /></Field>
        <Field label="质检情况"><input data-review="quality_status" value={input.quality_status} onChange={event => set('quality_status', event.target.value)} /></Field>
      </>}
      <Field className="order-wide" label="备注"><textarea data-review="notes" value={input.notes} onChange={event => set('notes', event.target.value)} /></Field>
    </div>
    </section>
    <ProductLines input={input} original={original} batches={batches} update={rows => set('items', rows)} />
    </div>
    <div className="form-footer"><button type="button" className="button" onClick={() => leave(close)}>取消</button>
      <button type="button" className="button primary" disabled={pending || !input.title.trim()} onClick={() => submitEntry(editor.current, () => save(input))}>保存单据</button></div>
  </fieldset>
}

function BatchEditor({ input: initial, stale, order, pending, close, save }: { stale: boolean; input: BatchInput; order: Order; pending: boolean; close: () => void; save: (input: BatchInput) => void }) {
  const [input, setInput] = useState<BatchInput>(() => structuredClone(initial))
  function set<K extends keyof BatchInput>(key: K, value: BatchInput[K]) { setInput(current => ({ ...current, [key]: value })) }
  function quantity(itemId: string, value: string) {
    const other = input.items.filter(item => item.item_id !== itemId)
    set('items', value ? [...other, { item_id: itemId, quantity: value }] : other)
  }
  const [original] = useState(input)
  const editor = useRef<HTMLFieldSetElement>(null)
  const review = { editor, stale, original, input, order }
  const fields = orderFields(review)
  const dirty = fields.some(field => field.modified)
  const leave = usePendingEdit('寄送批次', dirty, pending)
  return <fieldset ref={editor} onKeyDown={locateOrderField} disabled={pending} className="order-editor" data-kind="batch">
    <div className="section-heading"><h3>{input.id ? '编辑' : '新增'}寄送批次 · {order.input.title}</h3>
      <OrderReview {...review} fields={fields} /></div>
    {stale && <p role="status" className="alert warning">单据已更新。请核对本次修改，重新打开后再编辑。</p>}
    <div className="order-columns"><section>
    <h4 className="entry-section-title">批次信息</h4>
    <div className="form-grid">
      <Field label="批次名称 / 编号"><input data-review="reference" autoFocus value={input.reference} onChange={event => set('reference', event.target.value)} /></Field>
      <Field label="批次状态"><Select data-review="status" value={input.status} onChange={event => set('status', event.target.value)}>{Object.entries(batchStates).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Select></Field>
      <h4 className="order-break">寄送与物流</h4>
      <Field label="寄送 / 发货时间"><input data-review="shipped_at" type="datetime-local" value={dateInput(input.shipped_at)} onChange={event => set('shipped_at', fromDateInput(event.target.value))} /></Field>
      <Field label="承运商"><input data-review="carrier" value={input.carrier} onChange={event => set('carrier', event.target.value)} /></Field>
      <Field className="order-wide" label="物流单号"><input data-review="tracking_number" value={input.tracking_number} onChange={event => set('tracking_number', event.target.value)} /></Field>
      <Field className="order-wide" label="备注"><textarea data-review="notes" value={input.notes} onChange={event => set('notes', event.target.value)} /></Field>
    </div>
    </section>
    <BatchQuantities order={order} input={input} original={original} change={quantity} />
    </div>
    <div className="form-footer"><button type="button" className="button" onClick={() => leave(close)}>取消</button>
      <button type="button" className="button primary" disabled={pending} onClick={() => submitEntry(editor.current, () => save(input))}>保存批次</button></div>
  </fieldset>
}
