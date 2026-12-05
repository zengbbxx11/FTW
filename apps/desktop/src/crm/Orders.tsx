import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Select } from '../ui/Select'
import { mailCall } from '../mail/api'
import { dateInput, dateLabel, fromDateInput, request } from './api'
import { ConfirmButton, Empty, Field, Pagination, Problem } from './components'
import { CustomerIcon } from './CustomerIcon'
import { batchStates, blankOrder, orderCall, orderLabel, orderStates, type BatchInput, type Order, type OrderCommand, type OrderInput, type OrderKind } from './orderApi'

export function useOrders(contact: string, includeArchived = false) {
  return useQuery({ queryKey: ['orders', contact, includeArchived], enabled: Boolean(contact),
    queryFn: () => orderCall({ action: 'list', contact_id: contact, include_archived: includeArchived }, 'list') })
}

function countStates(orders: Order[], kind: OrderKind) {
  const counts = new Map<string, number>()
  orders.filter(order => order.input.kind === kind).forEach(order => counts.set(orderLabel(order), (counts.get(orderLabel(order)) ?? 0) + 1))
  return [...counts].map(([label, count]) => `${label} ${count}`).join(' · ') || '暂无'
}

export function OrderSummary({ contact, open }: { contact: string; open: () => void }) {
  const query = useOrders(contact)
  if (query.isError) return <Problem error={query.error} />
  if (!query.data) return null
  const samples = query.data.orders.filter(order => order.input.kind === 'sample')
  const bulk = query.data.orders.filter(order => order.input.kind === 'bulk')
  const batches = samples.flatMap(order => order.batches)
  const batchCounts = new Map<string, number>()
  batches.forEach(batch => batchCounts.set(batchStates[batch.input.status] ?? batch.input.status, (batchCounts.get(batchStates[batch.input.status] ?? batch.input.status) ?? 0) + 1))
  const sampleTime = (order: Order) => order.legacy_import && order.revision === 1
    ? order.latest_activity_at ?? order.updated_at : Math.max(order.updated_at, order.latest_activity_at ?? 0)
  const recentSample = [...samples].sort((a, b) => sampleTime(b) - sampleTime(a))[0]
  const recentBulk = bulk[0]
  return <section className="panel order-summary">
    <div className="section-heading"><h2><CustomerIcon name="box" />样品与订单</h2><button type="button" className="text-button" onClick={open}>查看全部</button></div>
    <dl className="profile-grid">
      <div><dt>样品单 / 寄送批次</dt><dd>{samples.length} 单 · {batches.length} 批</dd></div>
      <div><dt>样品进度</dt><dd>{countStates(samples, 'sample')}</dd></div>
      <div><dt>寄送批次进度</dt><dd>{[...batchCounts].map(([label, count]) => `${label} ${count}`).join(' · ') || '暂无'}</dd></div>
      <div><dt>批量订单</dt><dd>{bulk.length} 单 · {countStates(bulk, 'bulk')}</dd></div>
      <div><dt>最近样品动态</dt><dd>{recentSample ? `${recentSample.input.title} · ${recentSample.latest_activity_summary || orderLabel(recentSample)} · ${dateLabel(sampleTime(recentSample))}` : '暂无单据'}</dd></div>
      <div><dt>最近订单</dt><dd>{recentBulk ? `${recentBulk.input.title} · ${orderLabel(recentBulk)} · ${dateLabel(recentBulk.updated_at)}` : '暂无订单'}</dd></div>
    </dl>
    {query.data.unassigned_sample_activities > 0 && <p className="muted">另有 {query.data.unassigned_sample_activities} 条历史样品跟进尚未关联单据。</p>}
  </section>
}

export function CompanyOrders({ anchor, open, kind }: { anchor: string; open: (id: string) => void; kind?: OrderKind }) {
  const [offset, setOffset] = useState(0)
  const query = useQuery({ queryKey: ['orders', 'company', anchor, offset, kind],
    queryFn: () => orderCall({ action: 'company_directory', anchor_id: anchor, offset, kind }, 'directory') })
  return <section className="panel customer-orders company-order-directory"><h2>{kind === 'sample' ? '公司相关样品单' : kind === 'bulk' ? '公司相关批量订单' : '公司相关样品单与订单'}</h2>
    <p className="muted">按当前公司联系人关系汇总；订单仍归属于各自的联系人。</p>
    {query.isError && <Problem error={query.error} />}
    {query.data?.rows.length === 0 && <Empty>当前公司没有单据。</Empty>}
    <div className="order-list">{query.data?.rows.map(row => <article className="order-card company-order-card" key={row.id}>
      <span className="company-order-icon"><CustomerIcon name="box" /></span>
      <div className="company-order-content">
        <div className="company-order-title"><strong>{row.title}</strong><span className="company-order-kind">{row.kind === 'sample' ? '样品单' : '批量订单'}</span>
          <span className={row.kind === 'sample' ? 'customer-status' : 'company-order-kind'} data-status={row.kind === 'sample' ? 'sample' : undefined}
            data-value={row.kind === 'sample' ? row.status : undefined}>{orderStates[row.kind][row.status] ?? row.status}</span></div>
        <div className="company-order-meta"><span><CustomerIcon name="contact" />{row.contact_name}</span>
          <span><CustomerIcon name="box" />{row.batch_count} 个批次</span><span><CustomerIcon name="clock" />更新于 {dateLabel(row.updated_at)}</span></div>
      </div>
      <button type="button" className="button" onClick={() => open(row.contact_id)}>查看单据<CustomerIcon name="arrow" /></button>
    </article>)}</div>
    {query.data && <Pagination offset={offset} more={query.data.has_more} change={setOffset} />}
  </section>
}

export function CustomerOrders({ contact, readOnly, legacySample, hasFormalSample, hasLegacyOrder, initialIncludeArchived = false }: { contact: string; readOnly: boolean; legacySample: string; hasFormalSample: boolean; hasLegacyOrder: boolean; initialIncludeArchived?: boolean }) {
  const [includeArchived, setIncludeArchived] = useState(initialIncludeArchived)
  const [editing, setEditing] = useState<OrderInput | null>(null)
  const [editingBatch, setEditingBatch] = useState<BatchInput | null>(null)
  const [linking, setLinking] = useState<string | null>(null)
  const query = useOrders(contact, includeArchived)
  const migration = useQuery({ queryKey: ['orders', 'migration-report'], queryFn: () => orderCall({ action: 'migration_report' }, 'migration_report') })
  const cache = useQueryClient()
  const mutation = useMutation({ mutationFn: (command: OrderCommand) => orderCall(command, 'saved'),
    onSuccess: async () => {
      setEditing(null); setEditingBatch(null)
      await Promise.all(['orders', 'contacts', 'contact', 'development-overview', 'dashboard'].map(key => cache.invalidateQueries({ queryKey: [key] })))
    } })
  const rows = query.data?.orders ?? []
  const selected = rows.find(order => order.input.id === linking)
  return <section className="panel customer-orders">
    <div className="section-heading"><h2><CustomerIcon name="box" />样品单与批量订单</h2>
      <label><input type="checkbox" checked={includeArchived} onChange={event => setIncludeArchived(event.target.checked)} />显示归档单据</label></div>
    <p className="muted">每张单据可包含多个型号和寄送批次；客户阶段不会随单据状态自动改变。</p>
    {migration.data && <details className="order-migration"><summary>查看历史资料迁移情况</summary>
      <p>旧阶段已转换 {String(migration.data.report.stage_contacts ?? 0)} 位客户；已整理 {String(migration.data.report.legacy_orders_created ?? 0)} 张历史样品单；尚有 {String(migration.data.report.unassigned_sample_activities ?? 0)} 条样品跟进未关联。</p>
      <p>旧“样品推进中”已并入“报价跟进”，以下视图的匹配范围可能扩大：{Array.isArray(migration.data.report.affected_views) && migration.data.report.affected_views.length
        ? migration.data.report.affected_views.map((view: { name: string }) => view.name).join('、') : '无'}。</p>
      {Array.isArray(migration.data.report.issues) && migration.data.report.issues.map((issue: { contact_name: string; detail: string }, index: number) => <p key={index}>{issue.contact_name}：{issue.detail}</p>)}
    </details>}
    {!readOnly && <div className="row-actions">
      <button type="button" className="button primary" onClick={() => { setEditing(blankOrder(contact, 'sample')); setEditingBatch(null) }}><CustomerIcon name="plus" />新增样品单</button>
      <button type="button" className="button" onClick={() => { setEditing(blankOrder(contact, 'bulk')); setEditingBatch(null) }}><CustomerIcon name="plus" />新增批量订单</button>
    </div>}
    {query.isError && <Problem error={query.error} />}
    {mutation.isError && <Problem error={mutation.error} />}
    {query.data && (query.data.unassigned_sample_activities > 0 || Boolean(legacySample && !['none', 'not_sent'].includes(legacySample) && !hasFormalSample)) && <p className="review-notice">{query.data.unassigned_sample_activities > 0 ? `有 ${query.data.unassigned_sample_activities} 条历史样品跟进尚未关联单据，可在单据中逐条关联。` : '已有历史样品进度，尚未整理为单据。'}
      {!readOnly && !hasLegacyOrder && <ConfirmButton label="确认这些历史样品资料属于同一笔样品单？FTW 将关联原有跟进，不会凭空生成寄送批次。" onConfirm={() => mutation.mutate({ action: 'import_legacy_samples', contact_id: contact })}>整理为一张历史样品单</ConfirmButton>}</p>}
    {editing && <OrderEditor key={editing.id ?? editing.kind} input={editing} pending={mutation.isPending} close={() => setEditing(null)} save={input => mutation.mutate({ action: 'save', input })} />}
    {editingBatch && <BatchEditor key={editingBatch.id ?? editingBatch.order_id} input={editingBatch}
      order={rows.find(order => order.input.id === editingBatch.order_id)!} pending={mutation.isPending}
      close={() => setEditingBatch(null)} save={input => mutation.mutate({ action: 'save_batch', input })} />}
    {query.isPending && <Empty>正在读取单据…</Empty>}
    {query.data && rows.length === 0 && <Empty>{hasFormalSample && !includeArchived ? '没有在用单据；可勾选“显示归档单据”查看历史。' : '暂无样品单或批量订单，原客户资料仍保留。'}</Empty>}
    <div className="order-list">{rows.map(order => <article className="order-card" key={order.input.id}>
      <div className="section-heading"><div><strong>{order.input.title}</strong>
        <small>{order.input.kind === 'sample' ? '样品单' : '批量订单'} · {order.input.kind === 'sample'
          ? <span className="customer-status" data-status="sample" data-value={order.input.status}>{orderLabel(order)}</span> : orderLabel(order)}{order.archived_at ? ' · 已归档' : ''} · 更新于 {dateLabel(order.updated_at)}</small></div>
        {!readOnly && <div className="row-actions">
          {!order.archived_at && <button type="button" className="text-button" onClick={() => setEditing(order.input)}><CustomerIcon name="edit" />编辑</button>}
          <ConfirmButton label={order.archived_at ? '恢复这张单据？' : '归档后单据从默认列表收起，原有产品、批次和关联仍保留。'}
            disabled={mutation.isPending} onConfirm={() => mutation.mutate({ action: 'set_archived', id: order.input.id!, expected_revision: order.revision, expected_epoch: order.epoch, archived: !order.archived_at })}>
            {order.archived_at ? '恢复' : '归档'}
          </ConfirmButton>
        </div>}</div>
      <p>{order.input.items.length ? order.input.items.map(item => `${item.model}${item.quantity ? ` × ${item.quantity}` : ''}${item.unit_price ? ` · 单价 ${item.unit_price}` : ''}`).join('；') : '尚未填写产品明细'}</p>
      {order.input.kind === 'bulk' && <p>金额：{order.effective_total ?? '明细未填写完整'} {order.input.currency} {order.input.total_override !== null ? '（手动）' : '（自动）'} · 已付：{order.input.paid_amount ?? '未记录'} {order.input.currency}
        {[order.input.payment_status, order.input.production_status, order.input.quality_status].filter(Boolean).map(value => ` · ${value}`)}</p>}
      {order.input.test_status && <p>测试情况：{order.input.test_status}</p>}
      {order.input.feedback && <p className="long-text">客户反馈：{order.input.feedback}</p>}
      {order.input.notes && <p className="long-text">备注：{order.input.notes}</p>}
      <div className="section-heading"><strong>寄送 / 发货批次（{order.batches.length}）</strong>
        {!readOnly && !order.archived_at && <button type="button" className="text-button" onClick={() => setEditingBatch({ id: null, order_id: order.input.id!, expected_order_revision: order.revision, expected_epoch: order.epoch,
          reference: '', status: 'planned', shipped_at: null, carrier: '', tracking_number: '', notes: '', items: [] })}><CustomerIcon name="plus" />新增批次</button>}</div>
      {order.batches.map(batch => <div className="order-batch" key={batch.input.id}>
        <span>{batch.input.reference && `${batch.input.reference} · `}{batchStates[batch.input.status] ?? batch.input.status} · {dateLabel(batch.input.shipped_at)}{batch.input.carrier && ` · ${batch.input.carrier}`}{batch.input.tracking_number && ` · ${batch.input.tracking_number}`}</span>
        <small>{batch.input.items.map(item => `${order.input.items.find(product => product.id === item.item_id)?.model ?? '型号'} × ${item.quantity}`).join('；') || '未填写型号数量'}{batch.input.notes && ` · ${batch.input.notes}`}</small>
        {!readOnly && !order.archived_at && <button type="button" className="text-button" onClick={() => setEditingBatch(batch.input)}>编辑批次</button>}
      </div>)}
      <div className="row-actions"><button type="button" className="text-button" onClick={() => setLinking(linking === order.input.id ? null : order.input.id)}>
        关联记录与客户文件（{order.activity_ids.length} / {order.document_ids.length}）</button></div>
      {selected?.input.id === order.input.id && <OrderLinks contact={contact} order={selected} readOnly={readOnly || Boolean(order.archived_at)}
        busy={mutation.isPending} change={(type, target, linked) => mutation.mutate({ action: 'set_link', id: order.input.id!, expected_revision: order.revision, expected_epoch: order.epoch, link_type: type, target_id: target, linked })} />}
    </article>)}</div>
  </section>
}

function OrderEditor({ input: initial, pending, close, save }: { input: OrderInput; pending: boolean; close: () => void; save: (input: OrderInput) => void }) {
  const [input, setInput] = useState<OrderInput>(() => structuredClone(initial))
  function set<K extends keyof OrderInput>(key: K, value: OrderInput[K]) { setInput(current => ({ ...current, [key]: value })) }
  function item(index: number, patch: Partial<OrderInput['items'][number]>) { set('items', input.items.map((row, i) => i === index ? { ...row, ...patch } : row)) }
  return <div className="order-editor"><h3>{input.id ? '编辑' : '新增'}{input.kind === 'sample' ? '样品单' : '批量订单'}</h3>
    <div className="form-grid">
      <Field label="单据名称 *"><input value={input.title} onChange={event => set('title', event.target.value)} /></Field>
      <Field label="进度"><Select statusField={input.kind === 'sample' ? 'sample' : undefined} value={input.status} onChange={event => set('status', event.target.value)}>{Object.entries(orderStates[input.kind]).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Select></Field>
      {input.kind === 'sample' ? <>
        <Field label="测试情况"><input value={input.test_status} onChange={event => set('test_status', event.target.value)} /></Field>
        <Field label="客户反馈"><textarea value={input.feedback} onChange={event => set('feedback', event.target.value)} /></Field>
      </> : <>
        <Field label="币种"><input placeholder="例如 USD" value={input.currency} onChange={event => set('currency', event.target.value)} /></Field>
        <Field label="总金额（留空按完整明细自动计算）"><input inputMode="decimal" value={input.total_override ?? ''} onChange={event => set('total_override', event.target.value || null)} /></Field>
        <Field label="已付金额"><input inputMode="decimal" value={input.paid_amount ?? ''} onChange={event => set('paid_amount', event.target.value || null)} /></Field>
        <Field label="付款情况"><input value={input.payment_status} onChange={event => set('payment_status', event.target.value)} /></Field>
        <Field label="生产情况"><input value={input.production_status} onChange={event => set('production_status', event.target.value)} /></Field>
        <Field label="质检情况"><input value={input.quality_status} onChange={event => set('quality_status', event.target.value)} /></Field>
      </>}
      <Field label="备注"><textarea value={input.notes} onChange={event => set('notes', event.target.value)} /></Field>
    </div>
    <div className="section-heading"><strong>产品明细</strong><button type="button" className="text-button" onClick={() => set('items', [...input.items, { id: null, model: '', quantity: null, unit_price: null }])}><CustomerIcon name="plus" />添加型号</button></div>
    {input.items.map((row, index) => <div className="order-item-editor" key={row.id ?? `new-${index}`}>
      <Field label="型号 *"><input value={row.model} onChange={event => item(index, { model: event.target.value })} /></Field>
      <Field label="数量"><input inputMode="decimal" value={row.quantity ?? ''} onChange={event => item(index, { quantity: event.target.value || null })} /></Field>
      {input.kind === 'bulk' && <Field label="单价"><input inputMode="decimal" value={row.unit_price ?? ''} onChange={event => item(index, { unit_price: event.target.value || null })} /></Field>}
      <button type="button" className="text-button" onClick={() => set('items', input.items.filter((_, i) => i !== index))}>移除</button>
    </div>)}
    <p className="muted">已用于寄送批次的型号不能直接移除；请先调整对应批次。数量与金额最多保留四位小数。</p>
    <div className="form-footer"><button type="button" className="button" onClick={close}>取消</button>
      <button type="button" className="button primary" disabled={pending || !input.title.trim()} onClick={() => save(input)}>保存单据</button></div>
  </div>
}

function BatchEditor({ input: initial, order, pending, close, save }: { input: BatchInput; order: Order; pending: boolean; close: () => void; save: (input: BatchInput) => void }) {
  const [input, setInput] = useState<BatchInput>(() => structuredClone(initial))
  function set<K extends keyof BatchInput>(key: K, value: BatchInput[K]) { setInput(current => ({ ...current, [key]: value })) }
  function quantity(itemId: string, value: string) {
    const other = input.items.filter(item => item.item_id !== itemId)
    set('items', value ? [...other, { item_id: itemId, quantity: value }] : other)
  }
  return <div className="order-editor"><h3>{input.id ? '编辑' : '新增'}寄送批次</h3>
    <div className="form-grid">
      <Field label="批次名称 / 编号"><input value={input.reference} onChange={event => set('reference', event.target.value)} /></Field>
      <Field label="批次状态"><Select value={input.status} onChange={event => set('status', event.target.value)}>{Object.entries(batchStates).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Select></Field>
      <Field label="寄送 / 发货时间"><input type="datetime-local" value={dateInput(input.shipped_at)} onChange={event => set('shipped_at', fromDateInput(event.target.value))} /></Field>
      <Field label="承运商"><input value={input.carrier} onChange={event => set('carrier', event.target.value)} /></Field>
      <Field label="物流单号"><input value={input.tracking_number} onChange={event => set('tracking_number', event.target.value)} /></Field>
      <Field label="备注"><textarea value={input.notes} onChange={event => set('notes', event.target.value)} /></Field>
    </div>
    <strong>本批次各型号数量</strong>
    {order.input.items.map(item => <Field key={item.id} label={item.model}><input inputMode="decimal" placeholder="留空表示本批未寄送" value={input.items.find(row => row.item_id === item.id)?.quantity ?? ''}
      onChange={event => quantity(item.id!, event.target.value)} /></Field>)}
    {!order.input.items.length && <p className="muted">可先保存单据，再添加产品型号。</p>}
    <div className="form-footer"><button type="button" className="button" onClick={close}>取消</button>
      <button type="button" className="button primary" disabled={pending} onClick={() => save(input)}>保存批次</button></div>
  </div>
}

function OrderLinks({ contact, order, readOnly, busy, change }: { contact: string; order: Order; readOnly: boolean; busy: boolean; change: (type: 'activity' | 'document', id: string, linked: boolean) => void }) {
  const [activityOffset, setActivityOffset] = useState(0)
  const [fileOffset, setFileOffset] = useState(0)
  const activities = useQuery({ queryKey: ['activities', contact, 'order-links', activityOffset],
    queryFn: () => request({ action: 'list_activities', contact_id: contact, event_type: '', offset: activityOffset }, 'activities') })
  const files = useQuery({ queryKey: ['customer-files', contact, 'order-links', fileOffset],
    queryFn: () => mailCall({ action: 'file_workspace', contact_id: contact, keyword: '', direction: 'document', offset: fileOffset }, 'file_workspace') })
  return <div className="order-links"><p className="muted">勾选已有记录或文件，不会创建副本。</p>
    {activities.isError && <Problem error={activities.error} />}{files.isError && <Problem error={files.error} />}
    <strong>跟进记录</strong>
    {activities.data?.rows.map(row => <label key={row.id}><input type="checkbox" disabled={readOnly || busy} checked={order.activity_ids.includes(row.id)}
      onChange={event => change('activity', row.id, event.target.checked)} />{dateLabel(row.occurred_at)} · {row.summary}</label>)}
    <Pagination offset={activityOffset} more={activities.data?.has_more ?? false} change={setActivityOffset} />
    <strong>客户文件</strong>
    {files.data?.rows.filter(row => row.document_id).map(row => <label key={row.document_id}><input type="checkbox" disabled={readOnly || busy} checked={order.document_ids.includes(row.document_id!)}
      onChange={event => change('document', row.document_id!, event.target.checked)} />{row.filename}</label>)}
    <Pagination offset={fileOffset} more={files.data?.has_more ?? false} change={setFileOffset} />
  </div>
}
