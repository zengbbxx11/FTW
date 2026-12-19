import { QuoteEditor } from './Quotes'
import { markedQuote, quoteCategory } from './quote'
import { activityMail, OpenActivityMail, type ActivityMail } from './activityMail'
import './activity-mail.css'
import { ActivityContext, ActivityText, type ActivityLinks } from './ActivityContext'
import { previewKeys } from '../ui/previewKeys'
import { usePendingEdit } from '../ui/LeaveGuard'
import { Select } from '../ui/Select'
import { useContext, useDeferredValue, useId, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ArrowUpRight, FileText, History, MessageSquare, Package, Phone, Plus, Reply, Search, Send, UsersRound, type LucideIcon } from 'lucide-react'
import { activityTypes, dateInput, dateLabel, editableActivityTypes, fromDateInput, request, sourceLabel,
  type Activity, type ActivityInput, type ActivityType, type Contact, type ContactQuery } from './api'
import { Empty, Field, Pagination, Problem } from './components'
import { CustomerIcon } from './CustomerIcon'
import { ToolPopover, ToolPopoverClose } from '../ui/WorkbenchUI'

const activityIcons = {
  note: FileText, call: Phone, meeting: UsersRound, chat: MessageSquare, sample: Package,
  other: History, email_sent: Send, email_received: Reply,
}
const dayLabel = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' })
const timeLabel = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
type EditActivity = { contactId: string; name?: string; activity?: Activity }


export function Timeline({ contact, openContact, startNew = false, initialActivity, links }: {
  links?: ActivityLinks
  contact?: Contact; openContact?: (id: string) => void; startNew?: boolean; initialActivity?: string
}) {
  const openMail = useContext(OpenActivityMail)
  const [visited, setVisited] = useState<ActivityMail>()
  const [eventType, setEventType] = useState('')
  const [source, setSource] = useState('')
  const [offset, setOffset] = useState(0)
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState('')
  const [focused, setFocused] = useState(initialActivity)
  const [editor, setEditor] = useState<EditActivity | null>(startNew && contact?.archived_at === null ? { contactId: contact.id } : null)
  const [scope, setScope] = useState<{
    id: string; name: string; selected: string; source: string; eventType: string
    search: string; offset: number; focused?: string
  }>()
  const [compact, setCompact] = useState(Boolean(contact))
  const list = useRef<HTMLOListElement>(null)
  const reader = useRef<HTMLElement>(null)
  function focusReading() {
    reader.current?.focus({ preventScroll: true })
    reader.current?.scrollIntoView({ block: 'start' })
  }
  function focusSelected() {
    const button = list.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
    button?.focus({ preventScroll: true })
    button?.scrollIntoView({ block: 'center' })
  }
  const contactId = contact?.id ?? scope?.id ?? null
  const keyword = useDeferredValue(search.trim())
  const query = useQuery({
    queryKey: ['activities', contactId, eventType, offset, keyword, source, focused],
    queryFn: () => request(focused ? { action: 'get_activity', id: focused }
      : { action: 'list_activities', contact_id: contactId, event_type: eventType, offset, keyword,
      source: source || undefined }, 'activities'),
  })
  const records = query.data?.rows ?? []
  const rows = focused ? records.filter(row => row.id === focused && (!contact || row.contact_id === contact.id)) : records
  function clearFilters() {
    setOffset(0)
    setSource('')
    setEventType('')
    setSearch('')
    setSelected('')
  }
  function showHistory(event: Activity) {
    setScope({ id: event.contact_id, name: event.contact_name, selected: event.id, source, eventType, search, offset, focused })
    setFocused(undefined)
    clearFilters()
  }
  function restore() {
    if (!scope) return
    setSearch(scope.search)
    setSource(scope.source)
    setEventType(scope.eventType)
    setSelected(scope.selected)
    setFocused(scope.focused)
    setOffset(scope.offset)
    setScope(undefined)
  }
  const current = selected ? rows.find(row => row.id === selected) : rows[0]
  const position = current ? rows.indexOf(current) : -1
  const mail = current && activityMail(current)
  const mailRows = rows.flatMap((row, index) => activityMail(row) ? [index] : [])
  const before = rows[mailRows.filter(index => index < position).at(-1) ?? -1]
  const after = rows[mailRows.find(index => index > position) ?? -1]
  const sourceChanged = visited && visited.activity === current?.id && (visited.id !== mail?.id ||
    visited.direction !== mail?.direction || visited.contact !== mail?.contact || visited.revision !== current.revision)
  const linked = new Map<string, number>()
  if (contact && links && !links.failed) {
    for (const order of links.orders ?? []) {
      if (order.input.contact_id !== contact.id) continue
      for (const id of order.activity_ids) linked.set(id, (linked.get(id) ?? 0) + 1)
    }
  }
  const related = rows.filter(row => linked.has(row.id))
  const previousLink = rows.slice(0, position).reverse().find(row => linked.has(row.id))
  const nextLink = rows.slice(position + 1).find(row => linked.has(row.id))
  function select(id: string) {
    if (id !== current?.id) setVisited(undefined)
    setSelected(id)
    if (reader.current) reader.current.scrollTop = 0
  }
  function readEvent(next?: Activity) {
    if (!next || editor) return
    const fromList = list.current?.contains(document.activeElement)
    select(next.id)
    if (!fromList) reader.current?.focus({ preventScroll: true })
    requestAnimationFrame(() => {
      const target = list.current?.querySelector<HTMLElement>('[aria-pressed="true"]')
      if (fromList) target?.focus()
      else if (reader.current && reader.current.getBoundingClientRect().top > window.innerHeight * .6) focusReading()
      const box = list.current
      if (box && target && box.scrollHeight > box.clientHeight) {
        const top = target.getBoundingClientRect().top - box.getBoundingClientRect().top
        if (top < 0 || top + target.offsetHeight > box.clientHeight) box.scrollTop += top - box.clientHeight / 2
      }
    })
  }
  return <div className={contact ? 'followup-scoped' : 'followup-workspace'}>
    {!contact && <header className="page-heading">
      <div><h1>跟进记录</h1><p>客户邮件、沟通与样品记录</p></div>
      {!editor && <FollowupCustomerPicker select={(contactId, name) => setEditor({ contactId, name })} />}
    </header>}
    {scope && <div className="followup-scope">
      <button type="button" className="button" onClick={restore}><ArrowLeft aria-hidden="true" />返回原记录</button>
      <strong>{scope.name}</strong><span>仅查看这位客户的沟通</span>
    </div>}
    <div className="followup-layout" onKeyDown={event => {
      const target = event.target as HTMLElement
      if (!current || editor || event.defaultPrevented || event.ctrlKey || event.shiftKey || event.metaKey || event.nativeEvent.isComposing ||
        !event.currentTarget.contains(target) || target.closest('dialog, input, textarea, select, [contenteditable], [role="combobox"]')) return
      if (event.key === 'F6' && !event.altKey) {
        event.preventDefault()
        if (reader.current?.contains(target)) focusSelected()
        else focusReading()
      } else if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        event.preventDefault()
        if (!event.repeat) readEvent(rows[position + (event.key === 'ArrowUp' ? -1 : 1)])
      }
    }}>
    <section className="panel followup-panel">
    <div className="section-heading">
      <h2>沟通时间线</h2>
      <div className="row-actions">
        <button type="button" className="button" aria-pressed={compact} onClick={() => setCompact(!compact)}>
          {compact ? '展开全部详情' : contact ? '精简时间线' : '仅展开选中记录'}
        </button>
        {focused && <button type="button" className="button" onClick={() => { setFocused(undefined); setSelected('') }}><History aria-hidden="true" />全部跟进记录</button>}
        {!focused && <Select aria-label="筛选记录来源" value={source} onChange={event => { setSource(event.target.value); setOffset(0); setSelected('') }}>
          <option value="">所有来源</option><option value="manual">手动</option><option value="agent">Agent</option><option value="system">系统</option>
        </Select>}
        {!focused && <Select aria-label="筛选沟通方式" value={eventType} onChange={e => { setEventType(e.target.value); setOffset(0); setSelected('') }}>
          <option value="">全部方式</option>
          {Object.entries(activityTypes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </Select>}
        {contact && contact.archived_at === null && editor === null && <button className="button primary" onClick={() => setEditor({ contactId: contact.id })}>
          <CustomerIcon name="plus" />新增跟进
        </button>}
      </div>
    </div>
    {!focused && <div className="followup-tools"><label className="followup-search"><Search aria-hidden="true" />
      <input type="search" aria-label="搜索跟进" placeholder={contactId ? '搜索这位客户的跟进摘要或沟通内容' : '搜索客户、摘要或沟通内容'} maxLength={160}
        value={search} onChange={event => { setSearch(event.target.value); setOffset(0); setSelected('') }} />
    </label>
      {(search || source || eventType) && <button type="button" className="text-button" onClick={clearFilters}>清除筛选</button>}
    </div>}
    {editor !== null && (
      editor.activity && markedQuote(editor.activity)
        ? <QuoteEditor key={editor.activity.id} activity={editor.activity} contactId={editor.contactId} close={() => setEditor(null)} />
        : <ActivityEditor key={editor.activity?.id ?? editor.contactId} activity={editor.activity}
        contactId={editor.contactId} contactName={editor.activity?.contact_name ?? editor.name ?? contact?.input.display_name}
        close={() => setEditor(null)} />
    )}
    {query.isPending && <Empty>正在读取跟进…</Empty>}
    {query.isError && <Problem error={query.error} />}
    {query.data && <>
      {selected && !current && (rows.length > 0 || visited?.activity === selected) && <p role="status">原跟进不在本页，请重新选择。</p>}
      {current && <div className="followup-index">
        <span>本页 {rows.length} 条</span>
        {openMail && mailRows.length > 0 && <nav className="activity-mail-index" aria-label="本页可定位原信的跟进">
          <span>可查原信 <b>{mailRows.length}</b></span>
          {(before || after) && <>
            <button type="button" className="text-button" disabled={!!editor || !before} onClick={() => readEvent(before)}>上一封</button>
            <button type="button" className="text-button" disabled={!!editor || !after} onClick={() => readEvent(after)}>下一封</button>
          </>}
        </nav>}
        <button type="button" className="text-button" onClick={focusReading}>定位沟通详情 ↓</button>
      </div>}
      {rows.length === 0 ? <Empty>{focused ? '当前记录不可用，请返回全部跟进记录。' : contact ? '尚无符合条件的跟进。' : '尚无符合条件的跟进。可在客户详情添加记录。'}</Empty>
        : <ol ref={list} className="followup-list" onKeyDown={previewKeys}>{rows.map((event, index) => {
          const Icon = activityIcons[event.event_type] ?? History
          const day = dayLabel.format(event.occurred_at * 1000)
          const expanded = !compact || (!contact && current?.id === event.id)
          const newDay = !index || day !== dayLabel.format(rows[index - 1].occurred_at * 1000)
          return <li key={event.id} data-selected={current?.id === event.id}>
            {newDay && <h3 className="followup-day">{day}</h3>}
            <span className="followup-icon" data-type={event.event_type}><Icon aria-hidden="true" /></span>
            <div className="followup-event">
              <div className="followup-event-heading">
                <div className="followup-event-title">
                  <button type="button" className="text-button" data-preview="" aria-pressed={current?.id === event.id}
                    onClick={() => select(event.id)}
                    onKeyDown={e => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                        e.preventDefault()
                        select(event.id)
                        requestAnimationFrame(focusReading)
                      }
                    }}>{event.summary}</button>
                  <time aria-label={dateLabel(event.occurred_at)} title={dateLabel(event.occurred_at)}>{timeLabel.format(event.occurred_at * 1000)}</time>
                </div>
                {editor === null && event.source !== 'system' && (!contact || contact.archived_at === null) &&
                  <button type="button" className="text-button followup-edit" onClick={() => { setSelected(event.id); setEditor({ contactId: event.contact_id, activity: event }) }}>
                    <CustomerIcon name="edit" />{markedQuote(event) ? '编辑报价' : '编辑跟进'}
                  </button>}
              </div>
              <div className="followup-meta">
                <span className="followup-tag" data-kind="type">{activityTypes[event.event_type]}</span>
                <span className="followup-tag" data-source={event.source}>{sourceLabel(event.source)}</span>
                {!contact && <span className="followup-tag">客户：{event.contact_name}</span>}
                {openMail && activityMail(event) && <span className="followup-tag" data-kind="mail-source">可查原信</span>}
                {linked.has(event.id) && <span className="followup-tag" data-kind="linked">关联单据 {linked.get(event.id)}</span>}
                {event.channel && <span className="followup-tag">{event.channel}</span>}
                {event.followup_category && <span className="followup-tag">{markedQuote(event) ? '报价记录' : event.followup_category}</span>}
                {links && !editor && event.event_type === 'sample' &&
                  <button type="button" className="text-button" onClick={() => { select(event.id); links.visit('orders', event) }}>查看客户样品与订单 →</button>}
                {links && !editor && (event.event_type === 'email_received' || event.event_type === 'email_sent') &&
                  <button type="button" className="text-button" onClick={() => { select(event.id); links.visit('mail', event) }}>查看客户邮件往来 →</button>}
              </div>
              {expanded && <ActivityText event={event} />}
              {event.sample && (event.sample.model || event.sample.quantity != null || event.sample.batch_ref) &&
                <div className="followup-sample"><Package aria-hidden="true" /><span>样品
                  {event.sample.model && ` · ${event.sample.model}`}{event.sample.quantity != null && ` · ${event.sample.quantity} 件`}
                  {event.sample.batch_ref && ` · 批次 ${event.sample.batch_ref}`}</span></div>}
            </div>
          </li>
        })}</ol>}
      <Pagination offset={offset} more={query.data.has_more} change={next => { setOffset(next); setSelected('') }} />
    </>}
    </section>
    {current && <aside className="panel followup-detail" ref={reader} tabIndex={-1} aria-label="沟通概要">
      <nav className="followup-pager" aria-label="本页跟进导航">
        <button type="button" className="text-button" aria-keyshortcuts="F6" title="F6" onClick={focusSelected}>返回时间线 ↑</button>
        <span role="status">本页 {position + 1} / {rows.length}</span>
        <button type="button" className="button" aria-keyshortcuts="Alt+ArrowUp" title="Alt + ↑" disabled={!!editor || position <= 0} onClick={() => readEvent(rows[position - 1])}>上一条</button>
        <button type="button" className="button" aria-keyshortcuts="Alt+ArrowDown" title="Alt + ↓" disabled={!!editor || position + 1 >= rows.length} onClick={() => readEvent(rows[position + 1])}>下一条</button>
      </nav>
      {related.length > 0 && rows.length > 1 && <nav className="followup-related" aria-label="本页关联单据的跟进">
        <span>本页 {related.length} 条跟进有关联单据</span>
        <button type="button" className="text-button" disabled={!!editor || !previousLink} onClick={() => readEvent(previousLink)}>上一条关联跟进</button>
        <button type="button" className="text-button" disabled={!!editor || !nextLink} onClick={() => readEvent(nextLink)}>下一条关联跟进</button>
      </nav>}
      {contact ? <div className="activity-reading">
        <div className="followup-meta">
          <span className="followup-tag" data-kind="type">{activityTypes[current.event_type]}</span>
          <span className="followup-tag" data-source={current.source}>{sourceLabel(current.source)}</span>
          {current.revision != null && <span>修订 {current.revision}</span>}
        </div>
        <h2>{current.summary}</h2>
        <time>{dateLabel(current.occurred_at)}</time>
        <ActivityText event={current} />
        {!current.details && !current.customer_feedback && <p className="muted">暂无详细沟通内容。</p>}
      </div> : <>
      <h2>沟通概要</h2>
      <div className="followup-customer"><span className="followup-icon"><UsersRound aria-hidden="true" /></span>
        <div><strong>{current.contact_name}</strong><small>{activityTypes[current.event_type]} · {sourceLabel(current.source)}</small></div>
      </div>
      {!scope && !editor && <button className="button followup-history" type="button" onClick={() => showHistory(current)}>
        <History aria-hidden="true" />只看此客户的跟进
      </button>}
      </>}
      {sourceChanged && <p role="status" className="activity-mail-change">跟进内容或邮件关联已变化，请重新核对。
        <button type="button" className="text-button" onClick={() => setVisited(undefined)}>知道了</button>
      </p>}
      {openMail && (current.event_type === 'email_received' || current.event_type === 'email_sent') &&
        <div className="activity-mail-entry" data-direction={mail?.direction}>
          <div><strong>{current.event_type === 'email_received' ? '客户来信' : '发件记录'}</strong>
            <small>{mail ? '按原始记录定位 · ' + current.contact_name : '暂无可核对的原信关联'}</small>
          </div>
          {mail && <button type="button" className="button" disabled={!!editor || query.isError}
            onClick={() => { setSelected(current.id); setVisited(mail); openMail(mail) }}>
            {mail.direction === 'inbox' ? '打开来信' : '打开发件记录'}<ArrowUpRight aria-hidden="true" />
          </button>}
        </div>}
      <dl className="review-properties">
        {!contact && <div><dt>摘要</dt><dd>{current.summary}</dd></div>}
        {!contact && <div><dt>发生时间</dt><dd>{dateLabel(current.occurred_at)}</dd></div>}
        {current.counts_as_contact != null && <div><dt>计入联系日期</dt><dd>{current.counts_as_contact ? '是' : '否'}</dd></div>}
        {current.channel && <div><dt>沟通渠道</dt><dd>{current.channel}</dd></div>}
        {current.followup_category && <div><dt>跟进类型</dt><dd>{markedQuote(current) ? '报价记录' : current.followup_category}</dd></div>}
        {current.sample?.model && <div><dt>样品型号</dt><dd>{current.sample.model}</dd></div>}
        {current.sample?.quantity != null && <div><dt>样品数量</dt><dd>{current.sample.quantity} 件</dd></div>}
        {current.sample?.batch_ref && <div><dt>样品批次</dt><dd>{current.sample.batch_ref}</dd></div>}
      </dl>
      {links && <ActivityContext event={current} links={links} editing={!!editor} />}
      {!contact && current.customer_feedback && <section className="followup-content" data-kind="feedback">
        <h3>客户反馈或需求</h3><p>{current.customer_feedback}</p>
      </section>}
      {openContact && !editor && <button className="button" onClick={() => openContact(current.contact_id)}><UsersRound aria-hidden="true" />打开客户详情</button>}
    </aside>}
    </div>
  </div>
}

export function FollowupCustomerPicker({ select, label = '新增跟进记录', title = '选择跟进客户', icon: Icon = Plus, disabled, primary = true }: {
  select: (id: string, name: string) => void; label?: string; title?: string; icon?: LucideIcon; disabled?: boolean; primary?: boolean
}) {
  const [text, setText] = useState('')
  const keyword = useDeferredValue(text.trim())
  const criteria: ContactQuery = {
    keyword, quick_view: '', country: '', stage: '', level: '', customer_type: '', source: '',
    archive: 'active', sort: 'updated', offset: 0,
  }
  const customers = useQuery({
    queryKey: ['contacts', criteria], enabled: Boolean(keyword),
    queryFn: () => request({ action: 'list_contacts', query: criteria }, 'contacts'),
  })
  return <ToolPopover label={title} trigger={<button className={primary ? 'button primary' : 'button'} type="button" disabled={disabled}><Icon aria-hidden="true" />{label}</button>}>
    <h2 className="ftw-popup-heading">{title}</h2>
    <label className="followup-search"><Search aria-hidden="true" />
      <input type="search" aria-label="查找客户" placeholder="输入姓名、公司或邮箱" value={text} onChange={event => setText(event.target.value)} />
    </label>
    {keyword && customers.isPending && <p className="muted">正在查找客户…</p>}
    {customers.isError && <Problem error={customers.error} />}
    {customers.data?.rows.map(row => <ToolPopoverClose key={row.id} asChild><button type="button" className="followup-picker-item" onClick={() => select(row.id, row.display_name)}>
      <strong>{row.display_name}</strong><small>{row.company_name}</small>
    </button></ToolPopoverClose>)}
    {customers.data && !customers.data.rows.length && <p className="muted">没有符合条件的客户。</p>}
    {customers.data?.has_more && <p className="muted">继续输入以缩小搜索范围。</p>}
  </ToolPopover>
}

export function ActivityEditor({ activity, contactId, contactName, close, initialType, initialSample, focusSummary = true }: {
  activity?: Activity; contactId: string; contactName?: string; close: () => void; initialType?: 'sample'; initialSample?: ActivityInput['sample']; focusSummary?: boolean
}) {
  const hintId = useId()
  const [revision] = useState(activity?.revision)
  const [input, setInput] = useState<ActivityInput>({
    contact_id: contactId, event_type: activity?.event_type ?? initialType ?? 'note',
    occurred_at: activity?.occurred_at ?? Math.floor(Date.now() / 1000),
    summary: activity?.summary ?? '', details: activity?.details ?? '',
    channel: activity?.channel ?? '', followup_category: activity?.followup_category ?? '',
    customer_feedback: activity?.customer_feedback ?? '',
    counts_as_contact: activity?.counts_as_contact ?? null,
    sample: activity?.sample ?? initialSample,
  })
  const [original] = useState(input)
  const sample = input.sample ?? { model: '', quantity: null }
  const catalog = useQuery({ queryKey: ['crm-states'], staleTime: Infinity, enabled: input.event_type === 'sample',
    queryFn: () => request({ action: 'state_catalog' }, 'state_catalog') })
  const sampleStates = catalog.data?.options.filter(option => option.field === 'sample_status') ?? []
  const cache = useQueryClient()
  const mutation = useMutation({
    mutationFn: () => {
      if (input.followup_category.trim() === quoteCategory) throw Error('请在客户详情的「报价记录」中新增报价。')
      const details = { ...input, sample: input.event_type === 'sample' ? sample : undefined }
      return activity && revision !== undefined
        ? request({ action: 'update_activity', id: activity.id, expected_revision: revision, input: details }, 'saved')
        : request({ action: 'save_activity', id: null, input: details }, 'saved')
    },
    onSuccess: async () => {
      await Promise.all([
        cache.invalidateQueries({ queryKey: ['activities'] }), cache.invalidateQueries({ queryKey: ['contacts'] }),
        cache.invalidateQueries({ queryKey: ['contact', contactId] }), cache.invalidateQueries({ queryKey: ['development-overview', contactId] }),
        cache.invalidateQueries({ queryKey: ['sample-workspace'] }),
      ])
      close()
    },
  })
  const leave = usePendingEdit('跟进记录', original !== input, mutation.isPending)
  return <form className="inline-form activity-editor" onSubmit={event => { event.preventDefault(); mutation.mutate() }}>
    <fieldset disabled={mutation.isPending}>
      {contactName && <div className="activity-context"><UsersRound aria-hidden="true" />
        <strong>{contactName}</strong><span>{activity ? '编辑跟进' : '新增跟进'}</span></div>}
      <div className="form-grid activity-fields">
        <Field className="activity-field-wide" label="摘要（必填）"><input required autoFocus={focusSummary} value={input.summary}
          onChange={e => setInput(old => ({ ...old, summary: e.target.value }))} /></Field>
        {!initialType && <Field label="沟通方式"><Select value={input.event_type} onChange={e => setInput(old => ({ ...old, event_type: e.target.value as ActivityType }))}>
          {editableActivityTypes.map(type => <option value={type} key={type}>{activityTypes[type]}</option>)}
        </Select></Field>}
        <Field className={initialType ? 'activity-field-wide' : ''} label="计入客户联系日期"><Select value={input.counts_as_contact == null ? '' : String(input.counts_as_contact)} onChange={e => setInput(current => ({ ...current, counts_as_contact: e.target.value === '' ? null : e.target.value === 'true' }))}>
          {activity?.counts_as_contact == null && <option value="">按跟进类型判断</option>}<option value="true">是</option><option value="false">否</option>
        </Select></Field>
        <small className="activity-field-wide">人工记录的电话、即时沟通或会议计入联系日期时，也会作为已有业务往来的依据。</small>
        <Field className="activity-field-wide" label="发生时间"><input required type="datetime-local" value={dateInput(input.occurred_at || null)}
          onChange={e => setInput(old => ({ ...old, occurred_at: fromDateInput(e.target.value) ?? 0 }))} /></Field>
        <Field label="沟通渠道"><input placeholder="阿里国际站、邮件等" value={input.channel} onChange={e => setInput(old => ({ ...old, channel: e.target.value }))} /></Field>
        <Field label="跟进类型"><input placeholder="样品物流、认证或需求" value={input.followup_category} onChange={e => setInput(old => ({ ...old, followup_category: e.target.value }))} /></Field>
        {input.event_type === 'sample' && <>
          <Field label="样品型号"><input name="sample-model" maxLength={160} value={sample.model}
            onChange={event => setInput(old => ({ ...old, sample: { ...sample, model: event.target.value } }))} /></Field>
          <Field label="样品数量"><input name="sample-quantity" type="number" min={1} max={1000000} step={1} value={sample.quantity ?? ''}
            onChange={event => setInput(old => ({ ...old, sample: { ...sample, quantity: event.target.value ? event.target.valueAsNumber : null } }))} /></Field>
          <Field label="批次编号"><input name="sample-batch" maxLength={100} placeholder="相同批次沿用同一编号" value={sample.batch_ref ?? ''}
            onChange={event => setInput(old => ({ ...old, sample: { ...sample, batch_ref: event.target.value } }))} /></Field>
          <Field label="本次样品进度"><Select value={sample.progress ?? ''}
            onChange={event => setInput(old => ({ ...old, sample: { ...sample, progress: event.target.value } }))}>
            <option value="">未记录进度</option>{sampleStates.map(option => <option key={option.code} value={option.code}>{option.label}</option>)}
          </Select></Field>
        </>}
        <h3 className="activity-field-wide">沟通内容</h3>
        <Field className="activity-field-wide" label="客户反馈或需求"><textarea name="customer-feedback" rows={3} aria-describedby={`${hintId}-feedback`} value={input.customer_feedback} onChange={e => setInput(old => ({ ...old, customer_feedback: e.target.value }))} />
          <small className="activity-field-hint" id={`${hintId}-feedback`}>记录客户表达的意见、需求或反馈。</small></Field>
        <Field className="activity-field-wide" label="详情"><textarea name="details" rows={3} aria-describedby={`${hintId}-details`} value={input.details}
          onChange={e => setInput(old => ({ ...old, details: e.target.value }))} />
          <small className="activity-field-hint" id={`${hintId}-details`}>记录沟通过程和我方处理，已有的客户反馈不必重复填写。</small></Field>
      </div>
      {mutation.isError && <Problem error={mutation.error} />}
      <div className="form-footer">
        {original !== input && <span className="edit-state">未保存</span>}
        <button className="button" type="button" onClick={() => leave(close)}>取消</button>
        <button className="button primary" type="submit" disabled={mutation.isPending}><CustomerIcon name="check" />{mutation.isPending ? '正在保存…' : '保存跟进'}</button>
      </div>
    </fieldset>
  </form>
}
