import { OpportunityButton } from '../crm/OpportunityEntry'
import type { ActivityMail } from '../crm/activityMail'
import { ActivityOrigin } from './ActivityOrigin'
import { MailSplit } from './MailSplit'
import { MailComparison, locateAttachment } from './MailComparison'
import { DraftBody } from './DraftBody'
import { previewKeys } from '../ui/previewKeys'
import { Select } from '../ui/Select'
import { AttachmentList, sourceFilename, type AttachmentContext, type AttachmentLocation } from './AttachmentActions'
import { useDeferredValue, useRef, useState, type ReactNode, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Inbox, Link2, Mail, ChevronDown, Paperclip, RefreshCw, Reply, UserRound } from 'lucide-react'
import { dateLabel, request, type ContactQuery } from '../crm/api'
import { Empty, Field, Pagination } from '../crm/components'
import { useLeave, usePendingEdit } from '../ui/LeaveGuard'
import { ReviewMail } from './MailDiscovery'
import { mailError } from './api'
import { ToolPopover } from '../ui/WorkbenchUI'
import { MailSearch, MailTime } from './MailWorkspace'
import { useSyncFrequency } from './syncSettings'

import { inboxCall as call, useImapAccounts, type ImapAccount, type InboxCommand, type InboxFilter, type InboxMessage as Message, type ReplyTarget } from './inboxApi'

const syncLabels: Record<string, string> = {
  running: '同步中', ok: '已同步', more_available: '本批已同步，仍有较早或新增来信可继续取回',
  interrupted: '上次同步中断', imap_timeout: '同步超时',
}

function ErrorBox({ error }: { error: unknown }) {
  return <p role="alert" className="alert error">{mailError(error)}</p>
}

export function ImapAccountSettings({ account }: { account: ImapAccount }) {
  const [dirty, setDirty] = useState(false)
  const cache = useQueryClient()
  const [notice, setNotice] = useState('')
  const mutate = useMutation({
    mutationFn: async (command: InboxCommand) => command.action === 'configure' ? call(command, 'saved') : call(command, 'connection_verified'),
    onMutate: () => setNotice(''),
    onSuccess: async result => {
      if (result.kind === 'saved') setDirty(false)
      setNotice(result.kind === 'saved' ? '收件设置已保存。' : 'IMAP TLS、登录与 INBOX 访问均通过。')
      await cache.invalidateQueries({ queryKey: ['imap-accounts'] })
    },
  })
  usePendingEdit('IMAP 设置', dirty, mutate.isPending)
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    mutate.mutate({
      action: 'configure', account_id: account.account_id, host: String(data.get('host')), port: Number(data.get('port')),
      username: String(data.get('username')), password: String(data.get('password')),
    }, { onSettled: () => { const entry = form.elements.namedItem('password'); if (entry instanceof HTMLInputElement) entry.value = '' } })
  }
  return <>
      <form className="account-settings-form" onSubmit={save} onChange={() => setDirty(true)}>
        <fieldset disabled={mutate.isPending}>
        <div className="account-form-fields">
          <Field label="IMAP 主机"><input name="host" placeholder="imap.example.com" defaultValue={account.host ?? ''} required /></Field>
          <Field label="TLS 端口"><input name="port" type="number" min="1" max="65535" defaultValue={account.port ?? 993} required /></Field>
          <Field label="IMAP 登录名"><input name="username" defaultValue={account.username ?? account.email_address} required /></Field>
          <Field label="IMAP 授权码或密码"><input type="password" name="password" autoComplete="new-password" required /></Field>
        </div>
        {dirty && <span className="edit-state">未保存 · 连接测试使用已保存的设置</span>}
        <div className="form-footer"><button className="button" type="button" disabled={!account.host || mutate.isPending}
          onClick={() => mutate.mutate({ action: 'test', account_id: account.account_id })}><RefreshCw aria-hidden="true" />测试 IMAP</button>
          <button className="button primary" disabled={mutate.isPending}>保存收件设置</button></div>
        </fieldset>
      </form>
    {notice && <p className="muted" role="status">{notice}</p>}
    {mutate.isError && <ErrorBox error={mutate.error} />}
  </>
}

export function InboxView({ activityMail, showList, contactId, initialMessageId, attachment, initiallyReviewing, openContact, onReply }: { activityMail?: ActivityMail; showList: () => void; contactId?: string; initialMessageId?: string; attachment?: AttachmentLocation; initiallyReviewing?: boolean; openContact: (id: string) => void; onReply?: (message: ReplyTarget) => void }) {
  const accounts = useImapAccounts()
  const [frequency, setFrequency] = useSyncFrequency()
  const leave = useLeave()
  const [accountId, setAccount] = useState('')
  const [filter, setFilter] = useState<InboxFilter>(initiallyReviewing ? 'review' : 'all')
  const unmatched = !contactId && filter === 'review'
  const [checked, setChecked] = useState<Record<string, number>>({})
  const [input, setInput] = useState('')
  const keyword = useDeferredValue(input.trim())
  const [selectedId, setSelectedId] = useState('')
  const [dismissLinked, setDismissLinked] = useState(false)
  const [manualReviewId, setManualReviewId] = useState('')
  const direct = manualReviewId || (dismissLinked ? '' : initialMessageId ?? '')
  const [notice, setNotice] = useState('')
  const [offset, setOffset] = useState(0)
  const [fullReview, setFullReview] = useState(false)
  const configured = accounts.data?.rows.filter(account => account.host) ?? []
  const active = accounts.data?.rows.find(row => row.account_id === accountId) ?? (!accountId && configured.length === 1 ? configured[0] : undefined)
  const cache = useQueryClient()
  const rows = useQuery({
    queryKey: ['inbox', accountId, contactId, unmatched, offset, keyword, filter],
    queryFn: () => call({ action: 'list', account_id: accountId || null, contact_id: contactId ?? null, unmatched, offset, keyword, filter }, 'rows'),
  })
  const linked = useQuery({ queryKey: ['inbox-record', direct], enabled: Boolean(direct),
    queryFn: () => call({ action: 'get', id: direct }, 'message') })
  const sync = useMutation({
    mutationFn: (id: string) => call({ action: 'sync', account_id: id }, 'sync_started'),
    onSuccess: () => cache.invalidateQueries({ queryKey: ['imap-accounts'] }),
  })
  const classify = useMutation({
    mutationFn: ({ targets, non_customer }: { targets: { id: string; expected_revision: number }[]; non_customer: boolean }) => call({ action: 'classify', targets, non_customer }, 'saved'),
    onMutate: ({ targets }) => targets.map(target => {
      const row = rows.data?.rows.find(item => item.id === target.id) ?? (linked.data?.record.id === target.id ? linked.data.record : undefined)
      return { id: target.id, subject: row?.subject || '无主题', sender: row?.sender }
    }),
    onSuccess: async (_, input) => {
      select(); setChecked({}); setNotice('已处理 ' + input.targets.length + ' 封 · ' + (input.non_customer ? '已标记为非客户邮件，可在非客户邮件中恢复。' : '已恢复，按当前客户线索重新分类。'))
      await Promise.all(['inbox', 'inbox-record', 'inbox-thread', 'dashboard'].map(key => cache.invalidateQueries({ queryKey: [key] })))
    },
    onError: async () => { setChecked({}); await cache.invalidateQueries({ queryKey: ['inbox'] }) },
  })
  const page = rows.data?.rows ?? []
  const current = direct ? page.find(row => row.id === direct) ?? linked.data?.record : page.find(row => row.id === selectedId) ?? page[0]
  function select(id = '') {
    setManualReviewId('')
    setSelectedId(id)
    setDismissLinked(true)
    setFullReview(false)
    setNotice('')
  }
  function clearSelection() { select(); setChecked({}) }
  function searchMail(value: string) {
    setInput(value)
    setOffset(0)
    clearSelection()
  }
  const mailboxNames = new Map(accounts.data?.rows.map(row => [row.account_id, row.display_name]))
  const scope = initiallyReviewing ? 'review' : 'all'
  const syncStatus = active?.host ? active.outcome ? syncLabels[active.outcome] ?? mailError(active.outcome) : '尚未同步'
    : configured.length ? '选择邮箱后同步' : '请先配置 IMAP'
  const targets = Object.entries(checked).map(([id, expected_revision]) => ({ id, expected_revision }))
  return <MailSplit search={searchMail} searchPending={input.trim() !== keyword} className={`mail-split inbox-workspace${unmatched ? ' reply-review-workspace' : ''}`}
    rows={page} current={current?.id} select={select} showList={showList} list={
    <section className="mail-list-pane" aria-label="收件列表">
      <header className="mail-list-heading">
        <div className="section-heading">
          <h2>{contactId ? '客户来信' : unmatched ? '客户来信待核对' : '收件箱'}</h2>
          {contactId && <button className="text-button" onClick={() => leave(() => openContact(contactId))}>打开客户</button>}
          {input || accountId || filter !== scope ? <button type="button" className="text-button" onClick={() => leave(() => {
            setInput(''); setFilter(scope); setAccount(''); setOffset(0); clearSelection(); sync.reset()
          })}>重置筛选</button> : !contactId && rows.data && <small>本页 {page.length} 封</small>}
        </div>
        <MailSearch label="搜索主题或发件人" value={input} change={value => leave(() => searchMail(value))} />
        <div className="mail-filters">
          {!contactId && <Select aria-label="来信范围" value={filter} onChange={({ target: { value } }) => leave(() => { setFilter(value as InboxFilter); setOffset(0); clearSelection() })}>
          <option value="all">全部来信</option><option value="review">客户来信待核对</option><option value="unassociated">普通未关联来信</option><option value="non_customer">非客户邮件</option>
          </Select>}
          <Select aria-label="收件账户" value={accountId} onChange={({ target: { value } }) => leave(() => { setAccount(value); setOffset(0); clearSelection(); sync.reset() })}>
            <option value="">全部邮箱</option>{accounts.data?.rows.map(row => <option key={row.account_id} value={row.account_id}>{row.display_name}</option>)}
          </Select>
        </div>
        <div className="mail-inbox-tools">
          <button className="button" type="button" disabled={!active?.host || sync.isPending || active.outcome === 'running'}
            onClick={() => active && sync.mutate(active.account_id)}><RefreshCw aria-hidden="true" />{active?.outcome === 'running' ? '同步中…' : '同步'}</button>
          <small className="mail-sync-status" role="status" title={active?.last_sync ? dateLabel(active.last_sync) : undefined}>
            {syncStatus}{active?.last_sync ? <> · <MailTime epoch={active.last_sync} /></> : null}
          </small>
          <ToolPopover label="收件同步设置" className="mail-sync-popup" trigger={
            <button type="button" className="text-button" title="自动收件同步频率">
              {frequency ? '每 ' + frequency + ' 分钟' : '自动同步已关'}<ChevronDown aria-hidden="true" />
            </button>
          }>
            <strong>自动同步</strong>
            <Select aria-label="自动收件同步频率" value={frequency} onChange={event => setFrequency(Number(event.target.value))}>
              <option value={0}>关闭</option><option value={5}>每 5 分钟</option><option value={10}>每 10 分钟</option>
              <option value={30}>每 30 分钟</option><option value={60}>每小时</option>
            </Select>
            <small>FTW 运行时生效</small>
            {active?.last_sync ? <small>上次同步 · {dateLabel(active.last_sync)}</small> : null}
          </ToolPopover>
        </div>
        {classify.isError && <div className="mail-classify-failure" role="region" aria-label="分类未完成">
          <ErrorBox error={classify.error} />
          <details><summary>核对本次请求 · {classify.variables.targets.length} 封</summary>
            <p>请按最新状态重新选择，不会自动重试。</p>
            {classify.context?.map(item => <button type="button" key={item.id}
              disabled={!page.some(row => row.id === item.id)} onClick={() => leave(() => select(item.id))}>
              {item.subject} · {item.sender}{!page.some(row => row.id === item.id) && '（不在当前页）'}
            </button>)}
          </details>
          <button type="button" className="text-button" onClick={() => classify.reset()}>关闭提示</button>
        </div>}
        {targets.length > 0 && <div className="mail-batch-actions"><small>已选 {targets.length} 封</small>
          <button type="button" className="button" disabled={classify.isPending} onClick={() => classify.mutate({ targets, non_customer: true })}>标记非客户</button>
          <button type="button" className="button" disabled={classify.isPending} onClick={() => classify.mutate({ targets, non_customer: false })}>恢复</button>
          <button type="button" className="text-button" onClick={() => setChecked({})}>清除选择</button></div>}
      </header>
      <div className="mail-list-scroll">
        {accounts.isError && <ErrorBox error={accounts.error} />}
        {sync.isError && <ErrorBox error={sync.error} />}
        {rows.isError && <ErrorBox error={rows.error} />}
        {rows.isPending && <Empty>正在读取收件箱…</Empty>}
        {notice && <p role="status" className="review-notice">{notice}</p>}
        {rows.data && !page.length && <Empty>{unmatched ? '当前没有待核对归属的来信。' : '当前没有符合条件的来信。'}</Empty>}
        {page.map(row => <div className="mail-selectable-row" key={row.id}>
          <input type="checkbox" aria-label={`选择邮件 ${row.subject || '无主题'}`} checked={row.id in checked} disabled={classify.isPending || row.discovery_pending || (!!row.contact_id && row.match_state !== 'contact' && !row.non_customer)} title={row.discovery_pending ? '请先处理待审核建议' : undefined}
            onChange={event => setChecked(previous => { const next = { ...previous }; if (event.target.checked) next[row.id] = row.handling_revision; else delete next[row.id]; return next })} />
          <button type="button" className="mail-list-item" data-mail-row="" aria-pressed={current?.id === row.id} onClick={() => current?.id === row.id && unmatched ? setFullReview(false) : leave(() => select(row.id))}>
          <span className="mail-list-content">
            <strong title={row.subject}>{row.subject || '（无主题）'}</strong>
            <MailTime epoch={row.received_at} />
            <small title={row.sender}>{row.sender || '无可识别发件地址'}</small>
            <span className="mail-status" data-status={row.non_customer || row.message_role !== 'correspondence' ? 'system'
              : row.match_state === 'contact' || !row.contact_id ? 'unmatched' : 'linked'}>
              {row.non_customer ? '非客户邮件' : row.message_role === 'automatic' ? '自动来信' : row.message_role === 'delivery_report' ? '投递报告'
                : row.match_state === 'contact' ? '会话待确认' : row.contact_name ?? '待关联'}
            </span>
            <small title={mailboxNames.get(row.account_id)}>{mailboxNames.get(row.account_id)}</small>
          </span>
        </button></div>)}
      </div>
      {rows.data && <Pagination offset={offset} more={rows.data.has_more} change={next => leave(() => { setOffset(next); clearSelection() })} />}
    </section>}>
      {current && (current.non_customer || !current.contact_id || current.match_state === 'contact') && <div className="mail-handling-actions row-actions">
        <button type="button" className="button" disabled={classify.isPending || current.discovery_pending} title={current.discovery_pending ? '请先处理待审核建议' : undefined}
          onClick={() => classify.mutate({ targets: [{ id: current.id, expected_revision: current.handling_revision }], non_customer: !current.non_customer })}>{current.non_customer ? '恢复为普通来信' : '标记非客户邮件'}</button>
      </div>}
      {current ? <>
        {unmatched && <ReviewMail hidden={fullReview} key={current.id} row={current} openThread={() => setFullReview(true)} saved={name => {
        select()
        setNotice(name)
        if (page.length === 1 && offset) setOffset(previous => previous - 20)
      }} />}
        {(!unmatched || fullReview) && <MailThread key={current.id} id={current.id}
          reviewAction={!unmatched && !current.non_customer && !contactId && <button type="button" className="text-button" onClick={() => {
            setFilter('review'); setManualReviewId(current.id); setChecked({}); setFullReview(false)
          }}>核对 / 新建客户</button>}
          activityMail={activityMail?.id === current.id ? activityMail : undefined} attachment={direct === current.id ? attachment : undefined} close={unmatched ? () => setFullReview(false) : undefined} openContact={id => leave(() => openContact(id))} onReply={onReply ? message => leave(() => onReply(message)) : undefined} />}
      </> : direct && linked.isError ? <ErrorBox error={linked.error} />
          : <div className="mail-reader-empty"><Inbox aria-hidden="true" /><p>{direct ? '正在读取关联邮件…' : '选择来信查看正文与会话'}</p></div>}
  </MailSplit>
}

export function MailThread({ reviewAction, activityMail, id, threadId, attachment, reference, close, openContact, onReply }: {
  reviewAction?: ReactNode; activityMail?: ActivityMail; id?: string; threadId?: string; attachment?: AttachmentLocation; reference?: string; close?: () => void; openContact: (id: string) => void; onReply?: (message: ReplyTarget) => void
}) {
  const [offset, setOffset] = useState(0)
  const [filter, setFilter] = useState('')
  const [selected, setContact] = useState('')
  const [linking, setLinking] = useState(false)
  const cache = useQueryClient()
  const inbox = useQuery({ queryKey: ['inbox-record', id], enabled: Boolean(id), queryFn: () => call({ action: 'get', id: id! }, 'message') })
  const key = threadId ?? inbox.data?.record.thread_id
  const thread = useQuery({ queryKey: ['inbox-thread', key, offset], enabled: Boolean(key),
    queryFn: () => call({ action: 'thread', id: key!, offset }, 'thread') })
  const criteria: ContactQuery = {
    keyword: filter, quick_view: '', country: '', stage: '', level: '', customer_type: '', source: '',
    archive: 'active', sort: 'name', offset: 0,
  }
  const customer = useQuery({ queryKey: ['contacts', criteria], enabled: linking,
    queryFn: () => request({ action: 'list_contacts', query: criteria }, 'contacts') })
  const link = useMutation({
    mutationFn: () => call({ action: 'link', id: id!, contact_id: selected, expected_handling_revision: inbox.data?.record.handling_revision }, 'saved'),
    onSuccess: async () => {
      setLinking(false)
      setOffset(0)
      await Promise.all(['inbox', 'inbox-record', 'inbox-thread', 'activities', 'contacts', 'contact'].map(k =>
        cache.invalidateQueries({ queryKey: [k] })))
    },
    onError: () => Promise.all(['inbox', 'inbox-record'].map(key => cache.invalidateQueries({ queryKey: [key] }))),
  })
  const record = inbox.data?.record
  const mainMessage = useRef<HTMLButtonElement>(null)
  const conversation = useRef<HTMLDetailsElement>(null)
  const [browsing, setBrowsing] = useState(!id)
  const otherMessages = thread.data?.messages.filter(message => message.id !== record?.id) ?? []
  const hasConversation = thread.data && (otherMessages.length > 0 || offset > 0 || thread.data.has_more)
  const filename = record ? sourceFilename(attachment, record.contact_id, record.attachments) : reference
  function showConversation() {
    const section = conversation.current
    if (!section) return
    setBrowsing(true)
    requestAnimationFrame(() => {
      if (!section.isConnected || !section.open) return
      section.querySelector('summary')?.focus({ preventScroll: true })
      section.scrollIntoView({ block: 'start' })
    })
  }
  return <section className="panel mail-reading-panel">
    {activityMail && record && <ActivityOrigin entry={activityMail} changed={activityMail.contact !== record.contact_id ||
      record.non_customer || record.message_role !== 'correspondence' || !['thread', 'manual'].includes(record.match_state)} />}
    <div className="section-heading">
      <div>{close && <button className="text-button back-link" onClick={close}><ArrowLeft aria-hidden="true" />返回邮件详情</button>}
        {record?.contact_name && <span className="mail-status" data-status="linked">已关联 CRM · {record.contact_name}</span>}
        <h2>{record?.subject || '邮件往来'}</h2>
        {record && <p className="muted">{record.sender || '无可识别发件地址'} · {dateLabel(record.received_at)}</p>}
      </div>
      {record && <div className="row-actions">
        {record.contact_id && !record.non_customer && record.message_role === "correspondence" && ["manual","thread"].includes(record.match_state) && <OpportunityButton contact={record.contact_id} mail={record.id} />}
        {record.contact_id && <button className="button" onClick={() => openContact(record.contact_id!)}><UserRound aria-hidden="true" />客户档案</button>}
        <button className="button" onClick={() => setLinking(!linking)} aria-expanded={linking}><Link2 aria-hidden="true" />{record.contact_id ? '更正关联' : '关联客户'}</button>
      </div>}
    </div>
    {linking && <div className="inline-form">
      <div className="form-grid">
        <Field label="查找客户"><input value={filter} onChange={event => { setFilter(event.target.value); setContact('') }} /></Field>
        <Field label="选择客户"><Select value={selected} onChange={event => setContact(event.target.value)}>
          <option value="">请选择</option>{customer.data?.rows.map(row => <option value={row.id} key={row.id}>{row.display_name} {row.company_name}</option>)}
        </Select></Field>
      </div>
      {customer.isError && <ErrorBox error={customer.error} />}
      <div className="form-footer"><button className="button primary" disabled={!selected || link.isPending} onClick={() => link.mutate()}>保存关联</button></div>
      {link.isError && <ErrorBox error={link.error} />}
    </div>}
    {id && inbox.isError && <><ErrorBox error={inbox.error} />{reviewAction}</>}
    {thread.isError && <ErrorBox error={thread.error} />}
    {key && thread.isPending && <Empty>正在读取会话…</Empty>}
    {record && <MailMessage message={record} attachment={attachment}
      actions={<>
        {hasConversation && <button ref={mainMessage} type="button" className="text-button thread-jump" onClick={showConversation}><Mail aria-hidden="true" />查看同一会话 ↓</button>}
        {reviewAction}
      </>}
      context={{ contactId: record.contact_id, party: record.contact_name || record.sender, subject: record.subject,
        inspect: record.contact_id ? () => openContact(record.contact_id!) : undefined,
        browse: hasConversation ? showConversation : undefined }} selected onReply={onReply} />}
    {thread.data && hasConversation && <details ref={conversation} className="mail-conversation" open={browsing} onToggle={event => setBrowsing(event.currentTarget.open)}>
      <summary><Mail aria-hidden="true" />{record ? '同一会话的其他邮件' : '会话邮件'}</summary>
      {browsing && <ThreadBrowser key={offset} reference={filename} messages={otherMessages} onReply={onReply}
        back={record ? () => {
          if (filename && attachment) {
            const heading = conversation.current?.parentElement?.querySelector<HTMLHeadingElement>(':scope > article .attachment-tools h3')
            if (heading) return locateAttachment(heading, attachment.index)
          }
          mainMessage.current?.focus({ preventScroll: true })
          mainMessage.current?.scrollIntoView({ block: 'start' })
        } : undefined} />}
      <Pagination offset={offset} more={thread.data.has_more} change={setOffset} pageSize={10} />
    </details>}
  </section>
}

function ThreadBrowser({ messages, onReply, back, reference }: { reference?: string; back?: () => void; messages: Message[]; onReply?: (message: ReplyTarget) => void }) {
  const [scope, setScope] = useState('all')
  const [keyword, setKeyword] = useState('')
  const [selection, setSelection] = useState('')
  const [showIndex, setShowIndex] = useState(true)
  const index = useRef<HTMLDivElement>(null)
  const threadView = useRef<HTMLDivElement>(null)
  const term = keyword.trim().toLowerCase()
  const sameNames = reference ? messages.filter(row => row.received && row.attachments.includes(reference)) : []
  const visible = messages.filter(row => {
    if (scope === 'same' && !sameNames.includes(row)) return false
    if (scope === 'received' && !row.received) return false
    if (scope === 'sent' && row.received) return false
    if (scope === 'files' && !row.attachments.length) return false
    return !term || [row.subject, row.sender, row.body, ...row.attachments].some(value => value.toLowerCase().includes(term))
  })
  const active = visible.find(row => row.id === selection) ?? visible[0]
  const position = visible.indexOf(active)
  function step(direction: number) {
    const next = visible[position + direction]
    if (!next) return
    setSelection(next.id)
    requestAnimationFrame(() => {
      const selected = index.current?.querySelector<HTMLElement>('[aria-pressed="true"]')
      if (selected && index.current) index.current.scrollTop += selected.getBoundingClientRect().top - index.current.getBoundingClientRect().top
    })
  }
  return <>
    {reference && <div className="thread-reference" role="group" aria-label="本页同名附件核对">
      <Paperclip aria-hidden="true" />
      <div><small>来源文件 · 同名不代表内容相同</small><strong>{reference}</strong></div>
      <button type="button" className="button" aria-pressed={scope === 'same'} onClick={() => {
        setScope(scope === 'same' ? 'all' : 'same')
        setSelection(active?.id ?? '')
      }}>本页同名来信 · {sameNames.length}</button>
      {back && <button type="button" className="text-button" onClick={back}>返回来源附件 ↑</button>}
    </div>}
    <div className="thread-controls">
      <div role="group" aria-label="本页会话范围">
        {Object.entries({ all: '全部', received: '收件', sent: '发件', files: '含附件' }).map(([key, name]) =>
          <button type="button" key={key} aria-pressed={scope === key} onClick={() => setScope(key)}>{name}</button>)}
      </div>
      <input type="search" aria-label="查找本页会话内容" placeholder="查找本页标题、地址、摘要或文件名"
        value={keyword} onChange={event => setKeyword(event.target.value)} />
    </div>
    <nav className="thread-pager" aria-label="本页会话导航">
      <button type="button" className="text-button" aria-expanded={showIndex} onClick={() => setShowIndex(value => !value)}>
        {showIndex ? '收起目录' : '显示目录'}</button>
      <span role="status">本页 {position + 1} / {visible.length}</span>
      <button type="button" className="button" disabled={position <= 0} onClick={() => step(-1)}>上一封</button>
      <button type="button" className="button" disabled={position < 0 || position + 1 >= visible.length} onClick={() => step(1)}>下一封</button>
      {active && visible.length > 1 && <MailComparison
        sequence={{ id: active.id, position, count: visible.length, step }}
        subject={active.subject} sender={active.sender} files={active.attachments} body={active.body}
        label={(active.received ? '来信摘要' : '发件内容') + ' · ' + dateLabel(active.received_at)}
        locate={active.received ? i => locateAttachment(threadView.current?.querySelector<HTMLHeadingElement>('.attachment-tools h3') ?? null, i) : undefined} />}
      {(term || scope !== 'all') && <button type="button" className="text-button" onClick={() => {
        setKeyword(''); setScope('all'); setSelection(active?.id ?? '')
      }}>清除本页筛选</button>}
      {back && !reference && <button type="button" className="text-button" onClick={back}>返回当前来信 ↑</button>}
    </nav>
    <div ref={threadView} className="thread-layout" data-index={showIndex}>
      <div ref={index} hidden={!showIndex} className="thread-index" onKeyDown={previewKeys} role="group" aria-label="本页邮件">
        {visible.map(row => <button key={row.id} type="button" data-preview="" aria-pressed={row === active} onClick={() => setSelection(row.id)}>
          <span><b data-incoming={row.received}>{row.received ? '收' : '发'}</b>{dateLabel(row.received_at)}
            {!!row.attachments.length && <small><Paperclip aria-hidden="true" />{row.attachments.length}</small>}</span>
          <strong>{row.subject || '无主题'}</strong>
          <small>{row.sender}</small>
        </button>)}
      </div>
      {active && <MailMessage key={active.id} message={active} reference={reference} onReply={onReply} />}
    </div>
    {!active && <p className="muted">本页没有匹配的会话邮件。可清除筛选或翻页查看。</p>}
  </>
}

function MailMessage({ actions, message, selected = false, attachment, context, reference, onReply }: { actions?: ReactNode; message: Message; context?: AttachmentContext; reference?: string; attachment?: AttachmentLocation; selected?: boolean; onReply?: (message: ReplyTarget) => void }) {
  const contactId = message.contact_id
  const files = useRef<HTMLHeadingElement>(null)
  return <article className="mail-message" tabIndex={-1} data-selected={selected}>
    {!selected && <><h3>{message.subject}</h3><small>{message.received ? '收件' : '发件'} · {message.sender} · {dateLabel(message.received_at)}</small></>}
    {message.message_role === 'delivery_report' && <p className="muted">邮件服务投递报告</p>}
    {message.message_role === 'automatic' && <p className="muted">自动来信</p>}
    {message.match_state === 'contact' && <p className="muted">已找到同邮箱联系人，所属会话待确认。</p>}
    {message.received && reference && message.attachments.includes(reference) && <div className="thread-matches">
      <span>同名附件</span>
      {message.attachments.map((name, index) => name === reference && <button key={index} className="text-button" type="button"
        onClick={() => locateAttachment(files.current, index)}>定位第 {index + 1} 件</button>)}
    </div>}
    <div className="mail-message-actions">
      {onReply && contactId && message.received && message.message_role === 'correspondence' && ['thread', 'manual'].includes(message.match_state) &&
        <button type="button" className="button primary" onClick={() => onReply({ ...message, contact_id: contactId })}><Reply aria-hidden="true" />回复此邮件</button>}
      {message.received && message.attachments.length > 0 && !(reference && message.attachments.includes(reference)) && <button type="button" className="text-button thread-jump" onClick={() => {
        files.current?.focus({ preventScroll: true })
        files.current?.scrollIntoView({ block: 'center' })
      }}><Paperclip aria-hidden="true" />定位附件 · {message.attachments.length}</button>}
      {actions}
    </div>
    <DraftBody body={message.body || '此邮件没有可显示的纯文本内容。'} label={message.received ? '来信摘要' : '发件内容'}>
      <MailComparison label={(message.received ? '来信摘要' : '发件内容') + ' · ' + dateLabel(message.received_at)}
        subject={message.subject} sender={message.sender} body={message.body} files={message.attachments}
        locate={message.received ? index => locateAttachment(files.current, index) : undefined} />
    </DraftBody>
    {message.received && <InboxContents message={message} context={context} files={files} attachment={attachment} />}
  </article>
}

export function BodyReader({ id, renderText }: { id: string; renderText?: (text: string, page: number) => ReactNode }) {
  const [pages, setPages] = useState<number[]>([])
  const offset = pages.at(-1) ?? 0
  const body = useQuery({
    queryKey: ['inbox-body', id, offset], enabled: pages.length > 0,
    queryFn: () => call({ action: 'read_body', id, offset }, 'body'),
  })
  const next = body.data?.next_offset
  const heading = useRef<HTMLButtonElement>(null)
  function readSection(offsets: number[]) {
    setPages(offsets)
    heading.current?.focus({ preventScroll: true })
    heading.current?.scrollIntoView({ block: 'nearest' })
  }
  return <div className="thread-full">
    <button ref={heading} type="button" className="button" aria-expanded={!!pages.length}
      onClick={() => setPages(pages.length ? [] : [0])}>{pages.length ? '关闭完整正文' : '读取完整正文'}</button>
    {pages.length > 0 && <>
      {body.isError && <ErrorBox error={body.error} />}
      {body.isPending && <p role="status" className="muted">正在读取正文…</p>}
      {body.data && <div key={offset}>{renderText ? renderText(body.data.text, pages.length) :
        <DraftBody body={body.data.text || '没有纯文本正文。'} label={'完整正文 · 第 ' + pages.length + ' 段'} />}</div>}
      <div className="row-actions">
        <small role="status">第 {pages.length} 段</small>
        {pages.length > 1 && <>
          <button type="button" className="text-button" onClick={() => readSection([0])}>回到开头</button>
          <button type="button" className="button" onClick={() => readSection(pages.slice(0, -1))}>上一段</button>
        </>}
        {next != null && <button type="button" className="button" onClick={() => readSection([...pages, next])}>继续读取</button>}
      </div>
    </>}
  </div>
}

function InboxContents({ message, files, attachment, context }: { message: Message; context?: AttachmentContext; attachment?: AttachmentLocation; files: React.RefObject<HTMLHeadingElement | null> }) {
  const cache = useQueryClient()
  const download = useMutation({
    mutationFn: () => call({ action: 'download_full', id: message.id }, 'saved'),
    onSuccess: () => Promise.all([
      cache.invalidateQueries({ queryKey: ['inbox-thread'] }),
      cache.invalidateQueries({ queryKey: ['inbox-record', message.id] }),
    ]),
  })
  const pending = message.download_outcome === 'running'
  return <>
    {download.isError && <ErrorBox error={download.error} />}
    {!message.body_complete && <>
      {message.download_outcome && !['running','ok'].includes(message.download_outcome)
        && <ErrorBox error={message.download_outcome} />}
      <button className="button" disabled={download.isPending || pending} onClick={() => download.mutate()}>
        <Paperclip aria-hidden="true" />{pending ? '正在下载完整邮件…' : '下载完整邮件（最大 16 MiB）'}
      </button></>}
    {message.body_complete && <BodyReader id={message.id} renderText={(text, page) => <DraftBody body={text || '没有纯文本正文。'} label={'完整正文 · 第 ' + page + ' 段'}>
      <MailComparison label={'完整正文 · 第 ' + page + ' 段'} subject={message.subject} sender={message.sender}
        body={text} files={message.attachments} locate={index => locateAttachment(files.current, index)} />
    </DraftBody>} />}
    <AttachmentList key={message.id} source="inbox" files={message.attachments} context={context} target={attachment} id={message.id}
      complete={message.body_complete} heading={files} backLabel="返回邮件正文" back={() => {
        const article = files.current?.closest('article')
        article?.focus({ preventScroll: true })
        article?.scrollIntoView({ block: 'start' })
      }} />
  </>
}
