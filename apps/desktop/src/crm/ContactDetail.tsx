import { OpportunityButton } from './OpportunityEntry'
import { SleepNotice } from '../mail/Automation'
import { QuoteRecords } from './Quotes'
import { useWorkspaceCommands } from '../ui/workspaceCommands'
import { CompanyPager, type CompanyNavigation } from './CompanyPager'
import { useLeave } from '../ui/LeaveGuard'
import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { dateLabel, findState, methodKinds, addressIssueLabel, outreachLabels, request, sourceLabel, stages, type Contact, type Outreach, type VisitFiles } from './api'
import { ConfirmButton, Empty, Pagination, Problem } from './components'
import type { ActivityLinks } from './ActivityContext'
import { Timeline } from './Timeline'
import { mailCall, mailError, states as mailStates } from '../mail/api'
import { CustomerFieldPanel } from './Fields'
import { CustomerCellEditor, targetFor } from './CustomerTable'
import { systemColumns, type CellTarget } from './viewTypes'
import { IconButton } from '../ui/WorkbenchUI'
import { CustomerLevel } from './CustomerLevel'
import { CustomerIcon } from './CustomerIcon'
import { LeadEvidencePanel } from './LeadEvidence'
import { ContactHistory } from './ContactHistory'
import { CustomerOrders, useOrders } from './Orders'
import { OrderSummary, type SummaryTarget } from './OrderSummary'
import { SampleQuickEditor, sampleSummary } from './SampleQuickEditor'
import { CustomerEditorDialog, type EditorGroup } from './ContactEditor'
import { CustomerJourney, initialJourney, type JourneyPosition } from './CustomerJourney'
import { ContactOverview } from './ContactOverview'
import { stateLabel, textFields, useStateCatalog } from './contactState'
import './contact-profile.css'

const detailSections = { overview: '总览', basic: '基本资料', channels: '联系渠道', interests: '采购需求', quotes: '报价记录', orders: '样品与订单', activity: '跟进记录', mail: '邮件往来', evidence: '调查证据', changes: '变更历史' } as const
type FollowupSource = { activity: string; title: string; trigger: HTMLElement | null }
export type DetailSection = keyof typeof detailSections
const detailIcons = { overview: 'grid', basic: 'contact', channels: 'mail', interests: 'box', quotes: 'note', orders: 'box', activity: 'activity', mail: 'send', evidence: 'note', changes: 'clock' } as const
const quickFields = [
  ['company', 'company_name'], ['country', 'country_region'], ['stage', 'stage'],
  ['level', 'customer_level'], ['sample', 'sample_status'],
] as const

function outreachSyncLabel(outreach: Outreach) {
  if(outreach.stale_inbox)return outreach.sync_at?'最近同步 · '+dateLabel(outreach.sync_at)+'，请更新收件':'待同步'
  if (outreach.outreach_last_sent_at === null) return '暂无主动开发发信'
  if (outreach.outreach_sync_at === null) return '尚未同步'
  const time = dateLabel(outreach.outreach_sync_at)
  if (outreach.outreach_sync_outcome !== 'ok') return `同步未完成 · ${time}`
  return outreach.outreach_sync_at > outreach.outreach_last_sent_at ? `已同步 · ${time}` : `同步早于最近发信 · ${time}`
}

function generalSyncLabel(outreach: Outreach) {
  if(outreach.stale_inbox)return '请更新收件后再核对回复'
  if (outreach.last_sent_at === null) return '暂无关联发信'
  if (outreach.sync_at === null) return '尚未同步'
  const time = dateLabel(outreach.sync_at)
  if (outreach.sync_outcome !== 'ok') return `同步未完成 · ${time}`
  return outreach.sync_at > outreach.last_sent_at ? `已同步 · ${time}` : `同步早于最近发信 · ${time}`
}

export function ContactDetail({ id, entry, companyPage, initialSection, initialActivity, initialOrder, initialBatch, sourceActivity, sourceDocument, back, backLabel = '返回客户列表', openRelated, compose, history, openDraft, files, company, drawer }: {
  companyPage?: CompanyNavigation; initialSection?: DetailSection
  initialOrder?: string; initialBatch?: string; sourceActivity?: string; sourceDocument?: string; initialActivity?: string; id: string; back: () => void; openRelated: (id: string) => void; compose: (contact: Contact) => void; history: (id: string) => void
  openDraft: (contactId: string, draftId: string, offset: number) => void
  files: VisitFiles; company: (id: string) => void; drawer?: boolean; backLabel?: string; entry?: 'edit' | 'edit-channels' | 'edit-business' | 'mail' | 'followup' | 'activity' | 'orders' | 'interests'
}) {
  const [editing, setEditing] = useState<EditorGroup | null>(entry === 'edit' ? 'basic' : entry === 'edit-channels' ? 'channels' : entry === 'edit-business' ? 'business' : null)
  const leave = useLeave()
  const [section, setSection] = useState<DetailSection>(initialSection ?? (entry === 'mail' ? 'mail' : entry === 'followup' || entry === 'activity' ? 'activity' : entry === 'orders' || entry === 'interests' ? entry : 'overview'))
  const [copy, setCopy] = useState('')
  const [showEmpty, setShowEmpty] = useState(false)
  const [origin, setOrigin] = useState<FollowupSource>()
  const [inspection, setInspection] = useState<FollowupSource>()
  const contextBar = useRef<HTMLDivElement>(null)
  const sectionNav = useRef<HTMLElement>(null)
  const [journey, setJourney] = useState(initialJourney)
  const summaryPanel = useRef<HTMLElement>(null)
  const orderPanel = useRef<HTMLDivElement>(null)
  const [summarySource, setSummarySource] = useState<{ section: DetailSection; target: SummaryTarget }>()
  const [orderId, setOrderId] = useState(initialOrder)
  const [activityId, setActivityId] = useState(initialActivity)
  const [startFollowup, setStartFollowup] = useState(entry === 'followup')
  const [propertyEditor, setPropertyEditor] = useState<{ field: string; anchor: HTMLButtonElement } | null>(null)
  const catalog = useStateCatalog()
  const cache = useQueryClient()
  const query = useQuery({ queryKey: ['contact', id], queryFn: () => request({ action: 'get_contact', id }, 'contact') })
  const overview = useQuery({ queryKey: ['development-overview', id], queryFn: () => request({ action: 'development_overview', id }, 'development_overview') })
  const existingOrders = useOrders(id, true)
  const recent = useQuery({
    queryKey: ['activities', id, '', 0],
    enabled: Boolean(drawer && section === 'overview' && !editing),
    queryFn: () => request({ action: 'list_activities', contact_id: id, event_type: '', offset: 0 }, 'activities'),
  })
  const archive = useMutation({
    mutationFn: ({ archived, target }: { archived: boolean; target: CellTarget }) =>
      request({ action: 'set_contact_archive', target, archived }, 'saved'),
    onSuccess: () => Promise.all([
      cache.invalidateQueries({ queryKey: ['contacts'] }), cache.invalidateQueries({ queryKey: ['contact', id] }),
    ]),
  })
  const relationship = useMutation({
    mutationFn: ({ target, confirmed }: { target: CellTarget; confirmed: boolean }) =>
      request({ action: 'set_business_relationship', targets: [target], confirmed }, 'cells_updated'),
    onSuccess: () => Promise.all([cache.invalidateQueries({ queryKey: ['development-overview', id] }), cache.invalidateQueries({ queryKey: ['contacts'] })]),
  })
  const priority = useMutation({
    mutationFn: ({ target, mark }: { target: CellTarget; mark: boolean }) =>
      request({ action: 'set_customer_priority', targets: [target], priority: mark }, 'cells_updated'),
    onSuccess: () => Promise.all([cache.invalidateQueries({ queryKey: ['contact', id] }), cache.invalidateQueries({ queryKey: ['contacts'] }), cache.invalidateQueries({ queryKey: ['development-overview', id] })]),
  })
  useWorkspaceCommands(query.data ? {
    title: query.data.record.input.display_name,
    actions: [
      ...(Object.keys(detailSections) as DetailSection[]).filter(key => key !== section).map(key => ({
        label: detailSections[key],
        run: () => leave(() => {
          openSection(key)
          requestAnimationFrame(() => {
            const target = sectionNav.current?.querySelector<HTMLElement>('[aria-pressed="true"]')
            target?.focus({ preventScroll: true })
            target?.scrollIntoView({ block: 'nearest' })
          })
        }),
      })),
      { label: '客户文件', run: () => leave(() => files(id)) },
      { label: '客户来信', run: () => leave(() => history(id)) },
      { label: backLabel, run: () => leave(back) },
    ],
  } : undefined)
  if (!query.data) return <>{!drawer && <button className="button" onClick={back}>{backLabel}</button>}
    {query.isError ? <Problem error={query.error} /> : <Empty>正在读取客户…</Empty>}</>
  const record = query.data.record
  const showArchivedOrders = orderId
    ? existingOrders.data?.orders.find(row => row.input.id === orderId)?.archived_at || (sourceDocument && !existingOrders.data)
    : record.sample_order_count && existingOrders.data && existingOrders.data.orders.filter(order => order.input.kind === 'sample').every(order => order.archived_at)
  const { input } = record
  const archived = record.archived_at !== null
  const primaryEmail = input.methods.find(method => method.kind === 'email' && method.is_primary)
    ?? input.methods.find(method => method.kind === 'email')
  function copyChannel(value: string) {
    void navigator.clipboard.writeText(value).then(() => setCopy('已复制联系方式'), () => setCopy('无法写入剪贴板'))
  }
  const activityLinks: ActivityLinks = {
    orders: existingOrders.data?.orders, failed: existingOrders.isError,
    visit: (next, event, order) => follow(next, event.id, event.summary, order),
  }
  function follow(next: 'activity' | 'orders' | 'mail', activity: string, title: string, order?: string) {
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (next === 'activity') {
      // Retain the originating timeline when a second record is inspected from an order.
      setInspection({ activity, title, trigger })
    } else {
      if (inspection) {
        setActivityId(activity)
        setStartFollowup(false)
        setInspection(undefined)
      }
      setSummarySource(undefined)
      setOrigin({ activity, title, trigger })
      setOrderId(order)
    }
    setSection(next)
    requestAnimationFrame(() => {
      contextBar.current?.focus({ preventScroll: true })
      contextBar.current?.scrollIntoView({ block: 'start' })
    })
  }
  function resume() {
    const target = (inspection ?? origin)?.trigger
    if (inspection) {
      setSection('orders')
      setInspection(undefined)
    } else {
      setSection('activity')
      setOrigin(undefined)
    }
    requestAnimationFrame(() => {
      const button = target?.isConnected ? target :
        sectionNav.current?.querySelector<HTMLElement>('[aria-pressed="true"]')
      button?.focus({ preventScroll: true })
      button?.scrollIntoView({ block: 'center' })
    })
  }
  function openSection(next: keyof typeof detailSections) {
    if (inspection ? next === 'orders' : origin && next === 'activity') return resume()
    setSummarySource(undefined)
    if (next !== 'overview') setJourney(previous => ({ ...previous, selected: undefined }))
    setOrigin(undefined)
    setInspection(undefined)
    setActivityId(undefined)
    setOrderId(undefined)
    setStartFollowup(false)
    setSection(next)
  }
  function visitJourney(position: JourneyPosition, target: NonNullable<JourneyPosition['selected']>) {
    leave(() => {
      setJourney({ ...position, selected: target })
      setOrderId(target.type === 'activity' ? undefined : target.id)
      setActivityId(target.type === 'activity' ? target.id : undefined)
      setStartFollowup(false)
      setSection(target.type === 'activity' ? 'activity' : 'orders')
    })
  }
  const summary = <OrderSummary panel={summaryPanel} query={existingOrders} open={target => leave(() => {
    openSection('orders')
    setSummarySource({ section, target })
    setOrderId(target.order)
    requestAnimationFrame(() => {
      const node = orderPanel.current?.querySelector<HTMLElement>('.order-focus, .order-scope input') ?? contextBar.current
      node?.focus({ preventScroll: true })
      contextBar.current?.scrollIntoView({ block: 'start' })
    })
  })} />
  function returnToSummary() {
    if (!summarySource) return
    openSection(summarySource.section)
    const key = CSS.escape(JSON.stringify(summarySource.target))
    requestAnimationFrame(() => {
      const panel = summaryPanel.current
      const node = panel?.querySelector<HTMLButtonElement>('[data-summary-key="' + key + '"]') ??
        panel?.querySelector('button') ?? sectionNav.current?.querySelector('button[aria-pressed=true]')
      if (node instanceof HTMLElement) {
        node.focus({ preventScroll: true })
        node.scrollIntoView({ block: 'center' })
      }
    })
  }
  const journeyProps = {
    contact: id, overview: overview.data?.record, loading: overview.isPending, failed: overview.isError,
    orders: existingOrders, position: journey, change: setJourney, visit: visitJourney,
  }
  const journeySource = !origin && !inspection && section !== 'overview' ? journey.selected : undefined
  const additionalProperties = <>
    {textFields.filter(([key]) => !quickFields.some(([, source]) => source === key)).map(([key, label]) =>
      (input[key] || showEmpty || (key === 'bulk_order_status' && existingOrders.data?.orders.some(order => order.input.kind === 'bulk'))) && <div key={key}><dt>{label}</dt><dd>{key === 'bulk_order_status' && existingOrders.data?.orders.some(order => order.input.kind === 'bulk')
        ? <button type="button" className="text-button" onClick={() => openSection('orders')}>查看批量订单</button> : stateLabel(catalog, key, input[key])}</dd></div>)}
    {(!drawer || showEmpty || record.effective_first_contact_at) && <div><dt>首次联系</dt><dd>{dateLabel(record.effective_first_contact_at)}</dd></div>}
    {(!drawer || showEmpty || record.latest_thread_reply_at) && <div><dt>最近会话来信</dt><dd>{dateLabel(record.latest_thread_reply_at)}</dd></div>}
    <div><dt>资料更新</dt><dd>{dateLabel(record.updated_at)}</dd></div>
    <div><dt>记录来源</dt><dd>{sourceLabel(record.source)}</dd></div>
    {(input.notes || showEmpty) && <div><dt>备注</dt><dd>{input.notes || '—'}</dd></div>}
  </>
  return <>
    {editing && !archived && <CustomerEditorDialog record={record} group={editing} close={() => setEditing(null)} />}
    {!drawer && <div className="customer-return">
      <button className="text-button back-link" onClick={() => leave(back)}><CustomerIcon name="back" />{backLabel}</button>
      {companyPage && <CompanyPager page={companyPage} section={section} />}
    </div>}
    <div className="page-heading customer-profile-heading" data-profile={!drawer}>
      <div className="customer-identity">
        <span className="customer-avatar" aria-hidden="true">{Array.from(input.display_name)[0]?.toUpperCase()}</span>
        <div><h1>{input.display_name}</h1>
          {!archived && <SleepNotice id={id} />}
          <p>{input.company_name && input.company_name.trim().toLowerCase() !== input.display_name.trim().toLowerCase() && <button className="text-button" onClick={() => leave(() => company(id))}>{input.company_name}</button>}{input.company_name && input.company_name.trim().toLowerCase() !== input.display_name.trim().toLowerCase() && input.country_region && ' · '}{input.country_region}{archived && ' · 已归档'}</p>
          <span className="stage-tag" data-stage={input.stage}>{stages[input.stage]}</span>
          <CustomerLevel value={input.customer_level} catalog={catalog} />
        </div>
      </div>
      <div className="row-actions">
        {!archived && <button type="button" className="button customer-priority-toggle" aria-pressed={record.is_priority} disabled={priority.isPending}
          onClick={() => priority.mutate({ target: targetFor(record), mark: !record.is_priority })}><CustomerIcon name="star" />{record.is_priority ? '已标记重点' : '标记重点'}</button>}
        {!archived && primaryEmail && <button className="button primary" onClick={() => leave(() => compose(record))}><CustomerIcon name="send" />写邮件</button>}
        <OpportunityButton contact={id} />
        {!drawer && !archived && <button className="button" onClick={() => setEditing('basic')}><CustomerIcon name="edit" />编辑资料</button>}
        <button className="button" onClick={() => leave(() => company(id))}><CustomerIcon name="building" />公司联系人</button>
        {!archived && section !== 'activity' && <button className="button" onClick={() => leave(() => { setSummarySource(undefined); setOrigin(undefined); setInspection(undefined); setJourney(initialJourney); setActivityId(undefined); setStartFollowup(true); setSection('activity') })}>
          <CustomerIcon name="addActivity" />新增跟进
        </button>}
        {!record.merged_into && <ConfirmButton label={archived ? '恢复这个客户并重新显示在默认客户列表中？' : '归档后客户将从默认列表隐藏，资料和历史保留。归档期间不能编辑、发信或新增跟进，新的客户回复可能无法自动关联。可通过筛选已归档客户恢复。'}
          disabled={archive.isPending} onConfirm={() => archive.mutate({ archived: !archived, target: targetFor(record) })}>
          <CustomerIcon name={archived ? 'restore' : 'archive'} />{archived ? '恢复客户' : '归档客户'}
        </ConfirmButton>}
        {record.merged_into && <button className="button" onClick={() => openRelated(record.merged_into!)}>打开合并后的客户</button>}
      </div>
    </div>
    {archive.isError && <Problem error={archive.error} />}
    {priority.isError && <Problem error={priority.error} />}
    {copy && <p className="muted customer-copy-feedback" role="status">{copy}</p>}
    <nav ref={sectionNav} className="detail-sections" data-profile={!drawer} aria-label="客户详情分区">{Object.entries(detailSections).map(([key,label]) =>
      <button className="text-button" type="button" key={key} aria-pressed={section===key}
        onClick={() => { if (section !== key) leave(() => openSection(key as keyof typeof detailSections)) }}><CustomerIcon name={detailIcons[key as keyof typeof detailIcons]} />{label}</button>)}
    </nav>
    {journeySource && <CustomerJourney {...journeyProps} back={() => leave(() => openSection('overview'))} />}
    {summarySource && section === 'orders' && <div ref={contextBar} className="followup-return" tabIndex={-1}>
      <button type="button" className="text-button" onClick={() => leave(returnToSummary)}>
        <CustomerIcon name="back" />返回单据摘要
      </button>
      <span>{detailSections[summarySource.section]}</span>
    </div>}
    {(inspection || origin) && <div ref={contextBar} className="followup-return" tabIndex={-1}>
      <button type="button" className="text-button" onClick={() => leave(resume)}>
        <CustomerIcon name="back" />{inspection ? '返回单据关联区' : '返回原跟进'}
      </button>
      <span>{(inspection ?? origin)?.title}</span>
    </div>}
    {section === 'quotes' && <QuoteRecords key={id} contactId={id} archived={archived} />}
    {section === 'evidence' && <LeadEvidencePanel id={id} contact readOnly={archived} />}
    {section === 'changes' && <ContactHistory id={id} />}
    {(section === 'orders' || inspection) && <div ref={orderPanel} hidden={section !== 'orders'}>
      <CustomerOrders openAttachment={target => leave(() => files(id, target))} query={existingOrders} summary={summarySource?.target} key={journey.selected?.batch && !origin ? journey.selected.key : orderId ?? 'all'} initialOrder={orderId}
      sourceBatch={origin || summarySource ? undefined : journey.selected?.id === orderId ? journey.selected?.batch
          : orderId === initialOrder ? initialBatch : undefined}
      sourceDocument={orderId === initialOrder && !origin && !summarySource ? sourceDocument : undefined}
      sourceActivity={origin?.activity ?? (orderId === initialOrder ? sourceActivity : undefined)}
      readActivity={(activity, title) => follow('activity', activity, title)} contact={id} readOnly={archived} legacySample={input.sample_status} hasFormalSample={record.sample_order_count > 0}
      hasLegacyOrder={Boolean(existingOrders.data?.orders.some(order => order.legacy_import))}
      initialIncludeArchived={!summarySource && Boolean(showArchivedOrders)} />
    </div>}
    {!drawer && section === 'overview' && <ContactOverview record={record} summary={summary} journey={<CustomerJourney {...journeyProps} />} overview={overview.data?.record} loading={overview.isPending}
      failed={overview.isError} customerSource={stateLabel(catalog, 'customer_source', input.customer_source)} sync={overview.data ? generalSyncLabel(overview.data.record.mail_outreach) : ''}
      open={openSection} company={() => company(id)} files={() => files(id)} copy={copyChannel} />}
    <div hidden={section!==(drawer ? 'overview' : 'basic')}>
    {overview.isError && <p className="alert warning" role="status">开发概况暂不可用，请稍后重试。</p>}
    {overview.data && <section className="panel customer-development-summary">
      <div className="section-heading"><h2>开发概况</h2>{overview.data && <OpportunityButton contact={id} activeOnly label={'办理中商机 · ' + overview.data.record.open_opportunities} />}<button type="button" className="text-button" onClick={() => openSection('mail')}>查看邮件</button></div>
      <dl className="profile-grid">
        {overview.data.record.focus_opportunity_id&&<div><dt>当前商机</dt><dd><OpportunityButton initial={overview.data.record.focus_opportunity_id} label={overview.data.record.focus_opportunity_title||'查看商机'}/></dd></div>}
        {overview.data.record.opportunity_progress&&<div><dt>该商机进展</dt><dd>{overview.data.record.opportunity_progress}</dd></div>}
        {!!overview.data.record.next_commitment_at&&<div><dt>该商机最近承诺期限</dt><dd>{dateLabel(overview.data.record.next_commitment_at)}</dd></div>}
        <div><dt>邮件开发</dt><dd><span className="customer-status" data-status={overview.data.record.mail_outreach.status}>{overview.data.record.mail_outreach.status === 'not_started' ? '暂无主动开发记录' : outreachLabels[overview.data.record.mail_outreach.status]}</span></dd></div>
        <div><dt>最近发信</dt><dd>{dateLabel(overview.data.record.mail_outreach.last_sent_at)}</dd></div>
        <div><dt>最近回复</dt><dd>{dateLabel(overview.data.record.mail_outreach.last_reply_at)}</dd></div>
        <div><dt>收件同步</dt><dd>{generalSyncLabel(overview.data.record.mail_outreach)}</dd></div>
        {overview.data.record.mail_outreach.outreach_last_sent_at !== null && <div><dt>开发信同步</dt><dd>{outreachSyncLabel(overview.data.record.mail_outreach)}</dd></div>}
        <div><dt>其他渠道往来</dt><dd>{overview.data.record.business_relationship.confirmed ? '已确认' : '未确认'}
          {!archived && <ConfirmButton label={overview.data.record.business_relationship.confirmed ? '撤销此客户已有业务往来的确认？' : '确认你已经通过其他渠道与这位客户进行过业务沟通？'} disabled={relationship.isPending}
            onConfirm={() => relationship.mutate({ target: targetFor(record), confirmed: !overview.data!.record.business_relationship.confirmed })}>
            {overview.data.record.business_relationship.confirmed ? '撤销确认' : '确认已有往来'}</ConfirmButton>}</dd></div>
      </dl>
      {relationship.isError && <Problem error={relationship.error} />}
      {overview.data.record.mail_outreach.has_unclassified && <p className="muted">有历史邮件用途尚未标注，可在邮件中心查看并标注。</p>}
      {overview.data.record.related_contacts.length > 0 && <div className="customer-related-hint"><strong>相关公司或同域联系人</strong>
        <p className="muted">以下为资料关联提示，可分别维护和联系。</p>
        <ul>{overview.data.record.related_contacts.map(row => <li key={row.id}>
          <button type="button" className="text-button" onClick={() => openRelated(row.id)}>{row.display_name}</button>
          <span>{row.reason === 'email_domain' ? '邮箱域名相同' : row.reason === 'company_profile' ? '同公司档案' : '公司名称相同'} · {outreachLabels[row.mail_status]} · 最近联系 {dateLabel(row.last_contact_at)}</span>
        </li>)}</ul>{overview.data.record.related_has_more && <small>仅显示前 20 条关联联系人，可在客户管理中继续搜索。</small>}
      </div>}
    </section>}
    {section === (drawer ? 'overview' : 'basic') && summary}
    {drawer && <div className="customer-contact-summary">
      {primaryEmail && <div>
        <CustomerIcon name="mail" /><span title={primaryEmail.value}>{primaryEmail.value}</span>
        <IconButton label="复制主要邮箱" onClick={() => copyChannel(primaryEmail.value)}><CustomerIcon name="copy" /></IconButton>
      </div>}
      <button type="button" className="text-button" onClick={() => openSection('mail')}>
        <CustomerIcon name="send" />邮件开发<span className="customer-status" data-status={record.mail_outreach.status}>{outreachLabels[record.mail_outreach.status]}</span>
        <CustomerIcon name="arrow" />
      </button>
    </div>}
    <details open className="panel customer-properties">
      <summary><CustomerIcon name="contact" /><strong>基本资料</strong><CustomerIcon name="expand" /></summary>
      <div className="property-tools">
        {drawer && <label><input type="checkbox" checked={showEmpty} onChange={event => setShowEmpty(event.target.checked)} />显示空字段</label>}
        {!archived && <button className="text-button customer-section-edit" onClick={() => setEditing('basic')}><CustomerIcon name="edit" />编辑资料</button>}
      </div>
      <dl className="profile-grid">
        <div><dt>联系人 / 客户称呼</dt><dd>{input.display_name}</dd></div>
        {quickFields.map(([id, key]) => {
          const column = systemColumns.find(candidate => candidate.id === id)!
          const hasSampleOrders = key === 'sample_status' && record.sample_order_count > 0
          const summary = hasSampleOrders ? sampleSummary(existingOrders.data?.orders ?? []) : null
          const value = input[key]
          if (!value && !showEmpty && !hasSampleOrders && key !== 'sample_status') return null
          const label = summary?.label ?? (key === 'stage' ? stages[input.stage] : key === 'sample_status' && !value ? '未设置' : stateLabel(catalog, key, value))
          const content = key === 'stage' ? <span className="stage-tag" data-stage={input.stage}>{label}</span>
            : key === 'sample_status' && label ? <span className="customer-status" data-status="sample" data-value={summary?.value ?? findState(catalog, key, value)?.code ?? value}>{label}</span>
              : key === 'customer_level' && value ? <CustomerLevel value={value} catalog={catalog} /> : label
          return <div key={id}><dt>{column.title}</dt><dd>
            {hasSampleOrders && !archived ? <button type="button" className="customer-edit-property" aria-label={`编辑${column.title}`} onClick={event => setPropertyEditor({ field: id, anchor: event.currentTarget })}>{content}<CustomerIcon name="edit" /></button> : (drawer || key === 'sample_status') && !archived ? <button type="button" className="customer-edit-property" aria-label={`编辑${column.title}`}
              onClick={event => setPropertyEditor({ field: id, anchor: event.currentTarget })}>
              <span>{content}</span><CustomerIcon name="edit" />
            </button> : content}
            {propertyEditor?.field === id && (hasSampleOrders ? <SampleQuickEditor contact={record.id} anchor={propertyEditor.anchor} finish={(focus = true) => {
                const anchor = propertyEditor.anchor; setPropertyEditor(null); if (focus) requestAnimationFrame(() => anchor.focus())
              }} showOrders={() => { setPropertyEditor(null); openSection('orders') }} /> : <CustomerCellEditor key={id} record={record} initialValue={value} column={column}
              catalog={catalog} anchor={propertyEditor.anchor} finish={(_, focus = true) => {
                const anchor = propertyEditor.anchor
                setPropertyEditor(current => current?.field === id ? null : current)
                if (focus) requestAnimationFrame(() => anchor.focus())
              }} />)}
          </dd></div>
        })}
        {(!drawer || showEmpty || record.effective_last_contact_at) && <div><dt>最近联系</dt><dd>{dateLabel(record.effective_last_contact_at)}</dd></div>}
        {!drawer && additionalProperties}
      </dl>
      {drawer && <details className="customer-more-properties">
        <summary>更多属性<CustomerIcon name="expand" /></summary>
        <dl className="profile-grid">{additionalProperties}</dl>
      </details>}
    </details>
      {drawer && input.main_need && <section className="panel customer-detail-summary">
        <h2><CustomerIcon name="note" />主要需求</h2><p className="long-text customer-needs">{input.main_need}</p>
      </section>}
      {drawer && input.interests.length > 0 && <section className="panel customer-detail-summary">
        <div className="section-heading"><h2><CustomerIcon name="box" />产品兴趣</h2><button className="text-button" onClick={() => setSection('interests')}>全部产品</button></div>
        <ul className="customer-interest-cards">{input.interests.slice(0, 3).map(interest => <li key={interest.id}><CustomerIcon name="box" /><strong>{interest.product_text}</strong>
          {interest.intent_quantity !== null && <span>{interest.quantity_is_estimate ? '估计 ' : ''}{interest.intent_quantity.toLocaleString('zh-CN')} 件</span>}
        </li>)}</ul>
      </section>}
      {drawer && recent.data?.rows.length ? <section className="panel customer-detail-summary">
        <div className="section-heading"><h2><CustomerIcon name="clock" />最近跟进</h2><button className="text-button" onClick={() => setSection('activity')}>查看全部</button></div>
        <ul className="customer-recent-activity">{recent.data.rows.slice(0, 3).map(activity => <li key={activity.id}>
          <small>{dateLabel(activity.occurred_at)} · {sourceLabel(activity.source)}</small><strong>{activity.summary}</strong>
        </li>)}</ul>
      </section> : null}
      <CustomerFieldPanel contactId={record.id} archived={archived} />
    </div>
    {section==='channels' && <section className="panel"><div className="section-heading"><h2><CustomerIcon name="mail" />联系渠道</h2>
      {!archived && <button className="text-button customer-section-edit" onClick={() => setEditing('channels')}><CustomerIcon name="edit" />编辑</button>}</div>
      {input.methods.length ? <ul className="record-list contact-channels">{input.methods.map(method =>
        <li key={method.id}><div><strong>{methodKinds[method.kind]}</strong><p>{method.value}</p>
          {(method.label || method.is_primary || method.is_verified) && <small>{[method.label, method.is_primary ? '主要' : '', method.is_verified ? '已核实' : ''].filter(Boolean).join(' · ')}</small>}</div>
          <IconButton label={`复制${methodKinds[method.kind]}`} onClick={() => copyChannel(method.value)}><CustomerIcon name="copy" /></IconButton></li>)}</ul>
        : <p className="muted">尚无联系渠道</p>}
    </section>}
    {section==='interests' && <>
      {input.main_need && <section className="panel"><h2>采购需求</h2><p className="long-text">{input.main_need}</p></section>}
      <section className="panel"><div className="section-heading"><h2><CustomerIcon name="box" />产品兴趣</h2>
        {!archived && <button className="text-button customer-section-edit" onClick={() => setEditing('interests')}><CustomerIcon name="edit" />编辑</button>}</div>{input.interests.length ? <ul className="record-list interest-list">{input.interests.map(interest =>
        <li key={interest.id}><strong>{interest.product_text}</strong>{interest.intent_quantity !== null &&
          <span>{interest.quantity_is_estimate ? '估计数量 ' : '意向数量 '}{interest.intent_quantity.toLocaleString()}</span>}
          {interest.requirement && <p className="long-text">{interest.requirement}</p>}</li>)}</ul>
        : <p className="muted">尚无产品兴趣</p>}</section>
    </>}
    {(origin || (section === 'activity' && !inspection)) && <div hidden={section !== 'activity' || !!inspection}>
      <Timeline key={startFollowup ? 'new' : activityId ?? 'all'} contact={record} startNew={startFollowup}
        initialActivity={activityId} links={activityLinks} />
    </div>}
    {inspection && <Timeline key={inspection.activity} contact={record} initialActivity={inspection.activity} links={activityLinks} />}
    {section==='mail' && <CustomerMail openDraft={(draft, offset) => openDraft(id, draft, offset)} contactId={id} outreach={record.mail_outreach} open={() => history(id)} openFiles={() => files(id)} />}
  </>
}

function CustomerMail({ contactId, outreach, open, openFiles, openDraft }: { openDraft: (id: string, offset: number) => void; contactId: string; outreach: Outreach; open: () => void; openFiles: () => void }) {
  const [offset, setOffset] = useState(0)
  const { data, isPending, error } = useQuery({
    queryKey: ['mail-drafts', contactId, 'records', '', offset],
    queryFn: () => mailCall({ action: 'list_drafts', contact_id: contactId, offset }, 'drafts'),
  })
  return <section className="panel"><div className="section-heading">
    <h2>发件记录</h2><div className="row-actions"><button className="button" onClick={open}><CustomerIcon name="mail" />查看来信与会话</button>
      <button className="button" onClick={openFiles}><CustomerIcon name="note" />查看客户附件</button></div>
  </div>
    <dl className="profile-grid">
      {outreach.invalid_address&&<div><dt>地址异常</dt><dd>{addressIssueLabel(outreach.address_issue)}</dd></div>}
      <div><dt>开发状态</dt><dd><span className="customer-status" data-status={outreach.status}>{outreach.status === 'not_started' ? '暂无主动开发记录' : outreachLabels[outreach.status]}</span></dd></div>
      <div><dt>最近发信</dt><dd>{dateLabel(outreach.last_sent_at)}</dd></div>
      <div><dt>最近回复</dt><dd>{dateLabel(outreach.last_reply_at)}</dd></div>
      <div><dt>开发提交数</dt><dd>{outreach.outreach_count}</dd></div>
      {outreach.sync_at !== null && <div><dt>{outreach.sync_outcome==='ok' ? '上次同步完成' : '上次同步尝试'}</dt><dd>{dateLabel(outreach.sync_at)}</dd></div>}
    </dl>
    {isPending && <p className="muted">正在读取邮件…</p>}
    {error && <p className="alert error" role="alert">{mailError(error)}</p>}
    {data && (data.rows.length ? <ul className="record-list customer-mail-list">
      {data.rows.map(row => <li key={row.id}><button type="button" className="text-button customer-mail-subject" onClick={() => openDraft(row.id, offset)}>
        <CustomerIcon name="mail" />{row.subject || '（无主题）'}<CustomerIcon name="arrow" />
      </button>
        <small>{row.recipient} · {dateLabel(row.updated_at)}{row.agent_name ? ' · ' + row.agent_name : ''}</small>
        <span className="customer-status" data-status={row.state}>{row.approval_expired ? '批准已过期' : mailStates[row.state]}</span>
      </li>)}</ul> : <p className="muted">{offset ? '本页暂无发件记录' : '尚无发件记录'}</p>)}
    {data && <Pagination offset={offset} more={data.has_more} change={setOffset} />}
  </section>
}
