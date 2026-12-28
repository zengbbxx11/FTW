import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { activityCaption, dateLabel, methodKinds, outreachLabels, request, stages, type Contact } from './api'
import { Empty, Problem } from './components'
import { CustomerEditorDialog } from './ContactEditor'
import { CustomerLevel } from './CustomerLevel'
import { useStateCatalog } from './contactState'
import { CustomerIcon } from './CustomerIcon'
import { useOrders } from './Orders'
import { ActivityEditor } from './Timeline'
import { IconButton } from '../ui/WorkbenchUI'
import './contact-quick.css'

export type ContactEntry = 'edit' | 'mail' | 'followup' | 'activity' | 'orders' | 'interests'

export function ContactQuick({ id, openHome, compose, previous, next, close, busyChange }: {
  id: string; openHome: (id: string, entry?: ContactEntry) => void; compose: (contact: Contact) => void
  previous?: () => void; next?: () => void; close?: () => void; busyChange: (busy: boolean) => void
}) {
  const [editor, setEditor] = useState<'followup' | 'contact' | null>(null)
  const [copy, setCopy] = useState('')
  const catalog = useStateCatalog()
  const contact = useQuery({ queryKey: ['contact', id], queryFn: () => request({ action: 'get_contact', id }, 'contact') })
  const overview = useQuery({ queryKey: ['development-overview', id], queryFn: () => request({ action: 'development_overview', id }, 'development_overview') })
  const orders = useOrders(id)
  function edit(nextEditor: 'followup' | 'contact' | null) { busyChange(nextEditor !== null); setEditor(nextEditor) }
  if (!contact.data) return <div className="contact-quick-loading">{contact.isError ? <Problem error={contact.error} /> : <Empty>正在读取客户…</Empty>}</div>
  const record = contact.data.record
  const { input } = record
  const archived = record.archived_at !== null
  const primary = input.methods.find(method => method.kind === 'email' && method.is_primary) ?? input.methods.find(method => method.kind === 'email')
  const methods = [...input.methods].sort((a, b) => Number(b.is_primary) - Number(a.is_primary)).slice(0, 3)
  const samples = orders.data?.orders.filter(order => order.input.kind === 'sample') ?? []
  const bulk = orders.data?.orders.filter(order => order.input.kind === 'bulk') ?? []
  const batches = samples.reduce((count, order) => count + order.batches.length, 0)
  return <>
    {editor === 'contact' && <CustomerEditorDialog record={record} group="basic" close={() => edit(null)} />}
    {editor === 'followup' && <QuickFollowup id={id} close={() => edit(null)} />}
    <header className="contact-quick-header"><strong>客户概况</strong><div className="row-actions">
      <IconButton label="上一位客户" disabled={!previous || Boolean(editor)} onClick={previous}><CustomerIcon name="back" /></IconButton>
      <IconButton label="下一位客户" disabled={!next || Boolean(editor)} onClick={next}><CustomerIcon name="arrow" /></IconButton>
      {close && <IconButton label="关闭快捷查看" disabled={Boolean(editor)} onClick={close}><CustomerIcon name="close" /></IconButton>}
    </div></header>
    <div className="contact-quick-body" role="region" aria-label="客户快捷资料" tabIndex={0}>
      <div className="contact-quick-identity"><span className="customer-avatar" aria-hidden="true">{Array.from(input.display_name)[0]?.toUpperCase()}</span>
        <div><h2>{input.display_name}</h2><p>{[input.company_name, input.country_region].filter(Boolean).join(' · ') || '尚未填写公司和地区'}</p>
          <div className="contact-quick-states"><span className="stage-tag" data-stage={input.stage}>{stages[input.stage]}</span>
          <CustomerLevel value={input.customer_level} catalog={catalog} />{archived && <span className="muted">已归档</span>}</div></div></div>
      <div className="contact-quick-actions">
        <button type="button" className="button" onClick={() => openHome(id)}><CustomerIcon name="arrow" />打开客户主页</button>
        {!archived && primary && <button type="button" className="button" onClick={() => compose(record)}><CustomerIcon name="send" />写邮件</button>}
        {!archived && <button type="button" className="button primary" onClick={() => edit('followup')}><CustomerIcon name="addActivity" />新增跟进</button>}
        {!archived && <button type="button" className="text-button" onClick={() => edit('contact')}><CustomerIcon name="edit" />编辑资料</button>}
      </div>
      <section className="panel contact-quick-card"><div className="section-heading"><h3>联系方式与进展</h3><button type="button" className="text-button" onClick={() => openHome(id)}>完整资料</button></div>
        <dl className="profile-grid">
          {methods.map((method, index) => <div key={method.id ?? index}><dt>{methodKinds[method.kind]}{method.is_primary ? ' · 主要' : ''}</dt><dd><button type="button" className="contact-quick-copy" title="复制联系方式" onClick={() => {
            void navigator.clipboard.writeText(method.value).then(() => setCopy('已复制联系方式'), () => setCopy('无法写入剪贴板'))
          }}>{method.value}<CustomerIcon name="copy" /></button></dd></div>)}
          {!methods.length && <div><dt>联系方式</dt><dd>尚未填写</dd></div>}
          <div><dt>最近联系</dt><dd>{dateLabel(record.effective_last_contact_at)}</dd></div>
          <div><dt>邮件开发</dt><dd><span className="customer-status" data-status={record.mail_outreach.status}>{record.mail_outreach.status === 'not_started' ? '暂无主动开发记录' : outreachLabels[record.mail_outreach.status]}</span></dd></div>
        </dl>{copy && <small role="status">{copy}</small>}
      </section>
      {input.main_need && <section className="panel contact-quick-card">
        <div className="section-heading"><h3>采购需求</h3>
          <button type="button" className="text-button" onClick={() => openHome(id, 'interests')}>查看需求</button>
        </div>
        <p className="quick-need">{input.main_need}</p>
      </section>}
      <section className="panel contact-quick-card"><div className="section-heading"><h3><CustomerIcon name="activity" />最近跟进</h3><button type="button" className="text-button" onClick={() => openHome(id, 'activity')}>查看全部</button></div>
        {overview.isPending && <p className="muted" role="status">正在读取跟进…</p>}
        {overview.isError && <p className="alert warning" role="status">跟进概况暂不可用。</p>}
        {overview.data && (overview.data.record.activities.length ? <ul className="customer-recent-activity">{overview.data.record.activities.slice(0, 3).map(activity =>
          <li key={activity.id}><small>{activityCaption(activity)} · {dateLabel(activity.occurred_at)}</small><strong>{activity.summary}</strong></li>)}</ul> : <p className="muted">暂无可显示的跟进摘要。</p>)}
      </section>
      <section className="panel contact-quick-card"><div className="section-heading"><h3><CustomerIcon name="box" />样品与订单</h3><button type="button" className="text-button" onClick={() => openHome(id, 'orders')}>查看全部</button></div>
        {orders.isPending && <p className="muted" role="status">正在读取单据…</p>}{orders.isError && <Problem error={orders.error} />}
        {orders.data && <p>样品 {samples.length} 单 · 寄送 {batches} 批 · 批量订单 {bulk.length} 单</p>}
      </section>
    </div>
  </>
}

function QuickFollowup({ id, close }: { id: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { dialog.current?.showModal() }, [])
  return <dialog ref={dialog} className="customer-editor-dialog contact-quick-followup" aria-label="新增客户跟进" onCancel={event => event.preventDefault()} onClose={close}>
    <header className="section-heading"><h2>新增跟进</h2></header>
    <ActivityEditor contactId={id} close={() => dialog.current?.close()} />
  </dialog>
}
