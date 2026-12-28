import { OpportunityButton } from '../crm/OpportunityEntry'
import type { ActivityMail } from '../crm/activityMail'
import { ActivityOrigin } from './ActivityOrigin'
import { DraftReview, DraftChanges, Resubmit, attachmentChange, origin, type DraftChange } from './DraftReview'
import { MailSplit } from './MailSplit'
import { MailComparison, locateAttachment } from './MailComparison'
import { useWorkspaceCommands } from '../ui/workspaceCommands'
import { DraftBody } from './DraftBody'
import { ActionMenu, MenuAction } from '../ui/WorkbenchUI'
import { ListFind } from '../ui/ListFind'
import { Select } from '../ui/Select'
import { useLeave, usePendingEdit } from '../ui/LeaveGuard'
import { rememberWorkspace, restoreWorkspace, type WorkspaceReturn } from '../ui/workspaceReturn'
import { Activity, useDeferredValue, useEffect, useId, useRef, useState } from 'react'
import { send } from '../data/api'
import type { JobPosition, TaskLookup } from '../data/AgentRuns'
import { Archive, Bot, Ban, ChevronDown, Maximize2, Minimize2, ChartColumn, CircleAlert, CircleHelp, Clock, FilePenLine, FolderOpen, Inbox, List, Mail, Paperclip, Pencil, Plus, RefreshCw, Send, Settings, ShieldCheck, Trash2, UserRound, type LucideIcon } from 'lucide-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { activityCaption, addressIssueLabel, dateLabel, outreachLabels, request, sourceLabel, stages, type Contact } from '../crm/api'
import { ConfirmButton, Empty, Field, Pagination } from '../crm/components'
import { useSavedViews } from '../crm/SavedViews'
import { AgentMail } from './AgentMail'
import { Accounts } from './Accounts'
import { ReplyReference } from './ReplyReference'
import { InboxView, MailThread } from './Inbox'
import type { ReplyTarget } from './inboxApi'
import { ExternalSent } from './ExternalSent'
import { DraftAttachments, FileIndex } from './DraftAttachments'
import { useDraftAttachments, fileNote, fileNumber, fileWeight } from './useDraftAttachments'
import { mailCall, mailError, mailPurposes, type Purpose, type Draft, type DraftRow, type DraftFolder, type DraftInput } from './api'
import { AttachmentList, sourceFilename, type AttachmentLocation } from './AttachmentActions'
import { MailTime, MailSearch, MailStatus } from './MailWorkspace'
import { DraftTemplatePicker, Templates } from './Templates'

export type Folder = DraftFolder | 'inbox' | 'review' | 'external-sent' | 'records' | 'accounts' | 'imap' | 'agent' | 'suppression' | 'templates'
const folders: Record<Folder, { label: string; icon: LucideIcon }> = {
  inbox: { label: '收件箱', icon: Inbox },
  'external-sent': { label: '外部已发送', icon: FolderOpen },
  accepted: { label: '已提交 SMTP', icon: Send },
  drafts: { label: '草稿与审批', icon: FilePenLine },
  returned: { label: '已退回', icon: FilePenLine },
  trash: { label: '回收站', icon: Trash2 },
  queue: { label: '发送队列', icon: Clock },
  submissions: { label: '全部提交记录', icon: List },
  failed: { label: '发送失败', icon: CircleAlert },
  unknown: { label: '结果未知', icon: CircleHelp },
  handled: { label: '已处理异常', icon: Archive },
  bounced: { label: '已退信', icon: Archive },
  unclassified: { label: '用途待分类', icon: CircleHelp },
  review: { label: '客户来信待核对', icon: Mail },
  records: { label: '全部发信记录', icon: List },
  accounts: { label: '发件账户', icon: Settings },
  imap: { label: '收件设置', icon: RefreshCw },
  agent: { label: 'Agent 发信权限', icon: ShieldCheck },
  suppression: { label: '拒发名单', icon: Ban },
  templates: { label: '邮件模板', icon: FilePenLine },
}
const messageFolders: Folder[] = ['inbox', 'review', 'drafts', 'returned', 'trash', 'external-sent']
const recordFolders: Folder[] = ['records', 'queue', 'accepted', 'failed', 'unknown', 'bounced', 'handled', 'unclassified']
const settingsFolders: Folder[] = ['accounts', 'imap', 'agent', 'suppression', 'templates']
const queueMetrics = [
  ['queue', '队列中', '等待或正在提交'], ['accepted', 'SMTP 已接受', '含接受后退信的提交'],
  ['failed', '发送失败', '未处理的失败记录'], ['unknown', '提交结果未知', '先核对发件记录'],
] as const

function submissionLabel(row: DraftRow) {
  if (!row.job_id) return sourceLabel(row.source)
  if (row.submission_source === 'agent') return row.agent_name || 'Agent 提交'
  return row.submission_source === 'manual' ? '人工提交' : '提交人待核实'
}

function isOutbound(folder: Folder): folder is DraftFolder | 'records' {
  return folder !== 'inbox' && folder !== 'review' && folder !== 'external-sent' && !settingsFolders.includes(folder)
}

function ErrorNotice({ error }: { error: unknown }) {
  return <p className="alert error" role="alert">{mailError(error)}</p>
}

type ReviewResult = '已移至已处理异常' | '已恢复待处理' | '已重新提交审核' | '已驳回' | '已移入回收站' | '已恢复草稿' | '已加入发件队列'
type MailSelection = { id: string; editing: boolean; receipt?: { label: ReviewResult; order: string[] } }

export function MailCenter({ initialAccount, activityMail, taskEntry, returnTask, initialContact, inboxContact, draftContact, initialDraftId, initialOffset, initialMessageId, initialAttachment, initialInbox, initialFolder, reviewInbox, pickContact, openContact, openTask, returnCustomer, openUnreplied, showAnalysis, onFolderChange }: {
  activityMail?: ActivityMail
  initialContact?: Contact; inboxContact?: string; draftContact?: string; initialDraftId?: string; initialOffset?: number; initialMessageId?: string; initialAttachment?: AttachmentLocation; initialInbox?: boolean; reviewInbox?: boolean
  openTask: (lookup: TaskLookup) => void; returnCustomer?: () => void
  taskEntry?: JobPosition; returnTask: () => void
  initialAccount?: string
  initialFolder?: Folder
  onFolderChange?: (folder: Folder) => void
  pickContact: () => void; openContact: (id: string) => void; openUnreplied: () => void; showAnalysis: () => void
}) {
  const [folder, setFolder] = useState<Folder>(initialFolder ?? (draftContact ? 'records' : reviewInbox && initialInbox ? 'review' : 'inbox'))
  useEffect(() => { onFolderChange?.(folder) }, [folder, onFolderChange])
  const [reading, setReading] = useState(Boolean(taskEntry || activityMail))
  const [editFocus, setEditFocus] = useState(true)
  const [compose, setCompose] = useState(initialContact !== undefined)
  const replyOrigin = useRef<WorkspaceReturn<boolean> | null>(null)
  const [replyTarget, setReplyTarget] = useState<ReplyTarget>()
  const [offset, setOffset] = useState(initialOffset ?? 0)
  const [input, setInput] = useState('')
  const [selection, setSelection] = useState<MailSelection | undefined>(initialDraftId ? { id: initialDraftId, editing: false } : undefined)
  const [linkedMessage, setLinkedMessage] = useState(initialMessageId)
  const keyword = useDeferredValue(input.trim())
  const outbound = isOutbound(folder)
  const queueArea = !compose && (queueMetrics.some(([key]) => key === folder) || folder === 'bounced' || folder === 'handled' || folder === 'unclassified' || folder === 'submissions')
  const reviewArea = !compose && folder === 'review'
  const accountsArea = !compose && (folder === 'accounts' || folder === 'imap')
  const templatesArea = !compose && folder === 'templates'
  const leave = useLeave()
  function selectFolder(next: Folder) {
    leave(() => switchFolder(next))
  }
  function switchFolder(next: Folder) {
    replyOrigin.current = null
    setReading(false)
    setFolder(next)
    setCompose(false)
    setReplyTarget(undefined)
    setSelection(undefined)
    setOffset(0)
    setInput('')
    setLinkedMessage(undefined)
  }
  function openDraft(id: string) {
    if (compose) switchFolder('drafts')
    setSelection({ id, editing: false })
  }
  function startReply(message: ReplyTarget) {
    replyOrigin.current = rememberWorkspace(reading, message.id)
    setReading(false)
    setReplyTarget(message)
    setCompose(true)
  }
  const drafts = useQuery({
    queryKey: ['mail-drafts', draftContact ?? null, folder, keyword, offset], enabled: !compose && outbound,
    queryFn: () => mailCall({ action: 'list_drafts', contact_id: draftContact ?? null, offset, keyword,
      folder: isOutbound(folder) && folder !== 'records' ? folder : undefined }, 'drafts'),
  })
  const summary = useQuery({
    queryKey: ['mail-queue-summary', draftContact ?? null], enabled: queueArea,
    queryFn: () => mailCall({ action: 'queue_summary', contact_id: draftContact ?? null }, 'queue_summary'),
  })
  const agent = useQuery({
    queryKey: ['agent-mail-settings'], queryFn: () => mailCall({ action: 'agent_mail_settings' }, 'agent_mail_settings'),
  })
  const views = useSavedViews()
  const mode = agent.data?.policy.mode
  const approvalMode = mode === 'automatic'
    ? agent.data?.automatic_available ? '持续授权自动发送' : '安全账本不可用'
    : mode === 'manual' ? '逐封人工审批' : '已禁止 Agent 发送'
  const page = drafts.data?.rows ?? []
  function searchMail(value: string) {
    setInput(value)
    setOffset(0)
    setSelection(undefined)
  }
  function pinReview(id: string) {
    // Keep the acted-on message in view even if a background refresh reorders the page.
    setSelection({ id, editing: false })
    return page.map(row => row.id)
  }
  function finishReview(id: string, label: ReviewResult, order: string[]) {
    setSelection({ id, editing: false, receipt: { label, order } })
  }
  const current = selection ?? (page[0] && { id: page[0].id, editing: false })
  const focused = current?.editing ? editFocus : reading
  const setFocused = current?.editing ? setEditFocus : setReading
  return <div className="mail-workspace">
    <header className="page-heading mail-page-heading">
      <div><h1>{compose ? replyTarget ? '回复邮件' : '撰写邮件' : folder === 'agent' ? 'Agent 邮件发送设置' : accountsArea ? '邮箱账户与签名' : templatesArea ? '开发邮件模板' : queueArea ? '邮件发送队列与异常' : reviewArea ? '客户回复匹配' : '邮件中心'}</h1>
        {(folder === 'agent' || accountsArea || templatesArea || queueArea || reviewArea) && <p>{folder === 'agent' ? '管理 MCP 发信身份、授权账户与用量限制' : accountsArea ? '管理 SMTP 发件、IMAP 收件和账户签名。' : templatesArea ? '按邮件用途整理模板，用客户资料生成预览。' : queueArea ? '查看队列、SMTP 提交结果和需要核对的发信记录。'
          : '核对待确认的来信、匹配依据与 CRM 联系人。'}</p>}</div>
      {folder !== 'agent' && mode && !queueArea && !reviewArea && !accountsArea && !templatesArea && <div className="mail-policy-banner" data-automatic={mode === 'automatic' && agent.data?.automatic_available}>
        <ShieldCheck aria-hidden="true" /><strong>Agent 发信</strong><span>{approvalMode}</span>
        {mode === 'automatic' && <small>{agent.data?.policy.accounts.length ?? 0} 个授权账户</small>}
        <button className="text-button" onClick={() => selectFolder('agent')}>管理权限</button>
      </div>}
      <div className="row-actions">
        {!compose && <button type="button" className="button" onClick={() => leave(showAnalysis)}><ChartColumn aria-hidden="true" />效果分析</button>}
        {queueArea && <>
          <button className="button" onClick={() => selectFolder('agent')}><ShieldCheck aria-hidden="true" />查看发信权限</button>
          <button className="button primary" disabled={summary.isFetching || drafts.isFetching}
            onClick={() => { void summary.refetch(); void drafts.refetch() }}><RefreshCw aria-hidden="true" />刷新队列</button>
        </>}
        {folder !== 'agent' && !compose && !queueArea && !reviewArea && !accountsArea && !templatesArea && <button className="button primary" onClick={() => leave(initialContact ? () => setCompose(true) : pickContact)}>
          <Pencil aria-hidden="true" />从客户写邮件
        </button>}
      </div>
    </header>
    <div className="mail-shell" data-reading={!compose && focused}>
      <nav className="mail-folders" aria-label="邮件分类">
        {messageFolders.map(key => {
          const { icon: Icon, label } = folders[key]
          return <button type="button" key={key} aria-current={!compose && folder === key ? 'page' : undefined}
            onClick={() => selectFolder(key)}><Icon aria-hidden="true" />{label}</button>
        })}
        {([['发信记录', recordFolders], ['设置', settingsFolders]] as const).map(([label, items]) => {
          const active = !compose && (items.includes(folder) || (items === recordFolders && folder === 'submissions'))
          return <ActionMenu key={label} trigger={<button type="button" aria-current={active ? 'page' : undefined}>
            {active ? folders[folder].label : label}<ChevronDown aria-hidden="true" />
          </button>}>
            {items.map(key => {
              const Icon = folders[key].icon
              return <MenuAction key={key} onSelect={() => selectFolder(key)}><Icon aria-hidden="true" />{folders[key].label}</MenuAction>
            })}
            {items === recordFolders && views.data?.views.some(view => view.id === 'mail_no_reply' && !view.archived) &&
              <MenuAction onSelect={() => leave(openUnreplied)}><UserRound aria-hidden="true" />已发未见回复</MenuAction>}
          </ActionMenu>
        })}
        {!compose && !settingsFolders.includes(folder) && folder !== 'external-sent' && <button type="button" className="mail-focus"
          aria-pressed={focused} onClick={() => setFocused(value => !value)}>
          {focused ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}{focused ? '显示列表' : current?.editing ? '展开写信' : '展开阅读'}
        </button>}
      </nav>
      <div className="mail-main" data-compose={compose}>
      {compose && replyTarget ? <ReplyComposer key={replyTarget.id} reply={replyTarget} saved={openDraft} close={() => {
        const origin = replyOrigin.current
        replyOrigin.current = null
        if (origin) {
          setReading(origin.page)
          restoreWorkspace(origin)
        }
        setCompose(false)
        setReplyTarget(undefined)
      }} />
        : compose && initialContact ? <DraftForm contact={initialContact} saved={openDraft} close={() => switchFolder(folder)} />
        : accountsArea ? <Accounts key={folder} initialAccount={initialAccount} initialTab={folder === 'imap' ? 'imap' : 'smtp'} manageLimits={() => selectFolder('agent')} />
        : templatesArea ? <Templates />
        : folder === 'agent' ? <AgentMail manageSuppression={() => selectFolder('suppression')} showRecords={() => selectFolder('records')} />
        : folder === 'suppression' ? <SuppressionSettings />
        : folder === 'external-sent' ? <ExternalSent />
        : null}
      {(!compose || replyTarget) && <Activity mode={compose ? 'hidden' : 'visible'}>
        {outbound ? <>
          {queueArea && <div className="mail-queue-metrics" aria-label="发送结果概览">
            {summary.isError && <ErrorNotice error={summary.error} />}
            {queueMetrics.map(([key, label, hint]) => {
              const Icon = folders[key].icon
              return <button type="button" key={key} data-metric={key} aria-pressed={folder === key} onClick={() => selectFolder(key)}>
                <span className="mail-queue-symbol"><Icon aria-hidden="true" /></span>
                <span><strong>{summary.data?.[key] ?? '—'}</strong><span>{label}</span><small>{hint}</small></span>
              </button>
            })}
          </div>}
          <MailSplit search={searchMail} searchPending={input.trim() !== keyword} className={`mail-split${queueArea ? ' mail-queue-split' : ''}`} key={folder}
            rows={page} current={current?.id} select={openDraft}
            receipt={selection?.receipt} refreshing={drafts.isFetching} failed={drafts.isError} showList={() => setFocused(false)} list={
          <section className="mail-list-pane" aria-label={folders[folder].label}>
            <header className="mail-list-heading">
              <div className="section-heading"><h2>{folders[folder].label}</h2>
                {queueArea && folder !== 'submissions' && <button className="text-button" onClick={() => selectFolder('submissions')}><List aria-hidden="true" />全部提交记录</button>}
              </div>
              <MailSearch label="搜索主题或收件邮箱" value={input} change={value => leave(() => searchMail(value))} />
              {draftContact && <button className="text-button" onClick={() => leave(() => {
                if (returnCustomer) return returnCustomer()
                if (selection?.editing) openDraft(selection.id)
                openContact(draftContact)
              })}>{activityMail ? '返回跟进记录' : '返回客户资料'}</button>}
            </header>
            <div className="mail-list-scroll">
              {drafts.isError && <ErrorNotice error={drafts.error} />}
              {drafts.isPending && <Empty>正在读取发件记录…</Empty>}
              {drafts.data && !page.length && <Empty>当前没有符合条件的发件记录。</Empty>}
              {queueArea && page.length > 0 ? <table className="mail-queue-table" aria-label={folders[folder].label}>
                <thead><tr><th>邮件 / 收件人</th><th>提交状态</th><th>更新时间</th></tr></thead>
                <tbody>{page.map(row => <tr key={row.id} data-active={current?.id === row.id}>
                  <td><button type="button" className="text-button" data-mail-row="" aria-pressed={current?.id === row.id} onClick={() => leave(() => openDraft(row.id))}>{row.subject || '（无主题）'}</button>
                    <small>{row.recipient}</small></td>
                  <td><MailStatus row={row} bounced={folder === 'bounced'} /></td>
                  <td>{dateLabel(row.updated_at)}<small>{submissionLabel(row)}</small></td>
                </tr>)}</tbody>
              </table> : page.map(row => <button type="button" className="mail-list-item" data-mail-row="" aria-pressed={current?.id === row.id} key={row.id} onClick={() => leave(() => openDraft(row.id))}>
                <span className="mail-list-content">
                  <strong title={row.subject}>{row.subject || '（无主题）'}</strong>
                  <MailTime epoch={row.updated_at} />
                  <small title={row.recipient}>{row.recipient}</small>
                  <MailStatus row={row} bounced={folder === 'bounced'} />
                  <small title={submissionLabel(row)}>{submissionLabel(row)}</small>
                </span>
              </button>)}
            </div>
            {drafts.data && <Pagination offset={offset} more={drafts.data.has_more} change={next => leave(() => { setOffset(next); setSelection(undefined) })} />}
          </section>}>
            {current ? <DraftView key={current.id} id={current.id}
              activityMail={activityMail?.direction === 'outbound' && activityMail.id === current.id ? activityMail : undefined}
              taskEntry={current.id === taskEntry?.target.draft ? taskEntry : undefined} returnTask={returnTask} attachment={current.id === initialDraftId ? initialAttachment : undefined} editing={current.editing} openContact={openContact} openTask={openTask}
              edit={() => { setEditFocus(true); setSelection({ id: current.id, editing: true }) }} saved={openDraft} pin={pinReview} complete={finishReview} bounced={folder === 'bounced'} queueArea={queueArea} onReply={startReply} />
              : <Empty>选择一封发件记录查看详情。</Empty>}
          </MailSplit></>
        : (folder === 'review' || folder === 'inbox') && <InboxView key={folder} activityMail={activityMail?.direction === 'inbox' ? activityMail : undefined} showList={() => setReading(false)} attachment={initialMessageId && linkedMessage === initialMessageId ? initialAttachment : undefined} contactId={folder === 'inbox' ? inboxContact : undefined} initialMessageId={linkedMessage} initiallyReviewing={folder === 'review'} openContact={openContact} onReply={startReply} />}
      </Activity>}
      </div>
    </div>
  </div>
}

function SuppressionSettings() {
  const [offset, setOffset] = useState(0)
  const [input, setInput] = useState('')
  const [notice, setNotice] = useState('')
  const cache = useQueryClient()
  const [find, setFind] = useState('')
  const rules = useQuery({ queryKey: ['mail-suppression', offset], queryFn: () => mailCall({ action: 'list_suppression', offset }, 'suppression') })
  const matches = rules.data?.rows.filter(target => target.toLowerCase().includes(find.trim().toLowerCase())) ?? []
  const change = useMutation({
    mutationFn: ({ target, blocked }: { target: string; blocked: boolean }) => mailCall({ action: 'set_suppression', target, blocked }, 'saved'),
    onMutate: () => setNotice(''),
    onSuccess: async (_, { blocked }) => {
      setFind('')
      if (blocked) { setInput(''); setOffset(0) }
      else if (offset && rules.data?.rows.length === 1) setOffset(Math.max(0, offset - 20))
      setNotice(blocked ? '已保存拒发规则。' : '已移出拒发名单。')
      await cache.invalidateQueries({ queryKey: ['mail-suppression'] })
    },
  })
  return <section className="panel mail-settings-panel">
    <h2><Ban aria-hidden="true" />拒发名单</h2>
    <p className="muted">按邮箱地址或域名阻止发送。Core 在入队和发送前应用此名单。</p>
    <form className="mail-suppression-form" onSubmit={event => { event.preventDefault(); change.mutate({ target: input.trim(), blocked: true }) }}>
      <Field label="邮箱或域名"><input value={input} onChange={event => setInput(event.target.value)} maxLength={320} required /></Field>
      <button className="button primary" disabled={!input.trim() || change.isPending}><Plus aria-hidden="true" />加入拒发名单</button>
    </form>
    {notice && <p role="status" className="muted">{notice}</p>}
    {(rules.isError || change.isError) && <ErrorNotice error={rules.error ?? change.error} />}
    {rules.isPending && <Empty>正在读取拒发名单…</Empty>}
    {rules.data && !rules.data.rows.length && <Empty>当前没有拒发规则。</Empty>}
    {rules.data && <><ListFind label="查找本页拒发地址或域名" value={find} change={setFind} count={matches.length} total={rules.data.rows.length} />
      {find && !matches.length && <p className="muted">本页没有匹配项，请核对其他页。</p>}
      <ul className="record-list">{matches.map(target => <li key={target}>
      <strong>{target}</strong>
      <ConfirmButton label={`将 ${target} 移出拒发名单？`} disabled={change.isPending}
        onConfirm={() => change.mutate({ target, blocked: false })}>移出</ConfirmButton>
    </li>)}</ul><Pagination offset={offset} more={rules.data.has_more} change={next => { setFind(''); setOffset(next) }} /></>}
  </section>
}

function ReplyComposer({ reply, saved, close }: { reply: ReplyTarget; saved: (id: string) => void; close: () => void }) {
  const contact = useQuery({ queryKey: ['contact', reply.contact_id], queryFn: () => request({ action: 'get_contact', id: reply.contact_id }, 'contact') })
  if (contact.isError) return <><ErrorNotice error={contact.error} /><button type="button" className="button" onClick={close}>返回原邮件</button></>
  return contact.data ? <DraftForm contact={contact.data.record} reply={reply} saved={saved} close={close} /> : <Empty>正在读取客户…</Empty>
}

function DraftForm({ contact, existing, refreshError, reply, saved, close }: {
  contact: Contact; existing?: Draft; refreshError?: unknown; reply?: ReplyTarget; saved: (id: string) => void; close: () => void
}) {
  const emails = contact.input.methods.filter(method => method.kind === 'email')
  const [account, setAccount] = useState(existing?.account_id ?? reply?.account_id ?? '')
  const [recipient, setRecipient] = useState(existing?.recipient ?? reply?.sender ?? (emails.find(m => m.is_primary) ?? emails[0])?.value ?? '')
  const [subject, setSubject] = useState(existing?.subject ?? '')
  const [body, setBody] = useState(existing?.body ?? '')
  const [purpose, setPurpose] = useState<Purpose | ''>(existing?.business_purpose ?? '')
  const [purposeChosen, setPurposeChosen] = useState(Boolean(existing))
  const [original] = useState({ account, recipient, subject, body, purpose })
  const [baseline] = useState(existing)
  const revision = baseline?.revision ?? null
  const selection = useDraftAttachments(contact.id, existing)
  const { attachments, picked, busy: readingFiles, error: fileError } = selection
  const replace = picked !== null
  const bodyId = useId()
  const bodyField = useRef<HTMLTextAreaElement>(null)
  const headers = useRef<HTMLDivElement>(null)
  const assets = useRef<HTMLDivElement>(null)
  const preview = useRef<HTMLDetailsElement>(null)
  const reference = useRef<HTMLElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [contextOpen, setContextOpen] = useState(true)
  const [choosingTemplate, setChoosingTemplate] = useState(false)
  const cache = useQueryClient()
  const accounts = useQuery({ queryKey: ['mail-accounts'], queryFn: () => mailCall({ action: 'list_accounts' }, 'accounts') })
  const suggestion = useQuery({ queryKey: ['reply-purpose', reply?.id], enabled: Boolean(reply),
    queryFn: () => mailCall({ action: 'reply_purpose_suggestion', inbox_message_id: reply!.id }, 'purpose_suggestion') })
  const effectivePurpose = purposeChosen ? purpose : suggestion.data?.purpose ?? purpose
  const overview = useQuery({ queryKey: ['development-overview', contact.id], queryFn: () => request({ action: 'development_overview', id: contact.id }, 'development_overview') })
  const senderRows = accounts.data?.kind === 'accounts' ? accounts.data.rows : []
  const sender = account ? (senderRows.some(row => row.id === account) ? account : '') : senderRows.find(row => row.is_default)?.id ?? senderRows[0]?.id ?? ''
  const currentRecipient = emails.find(item => item.value.toLowerCase() === recipient.toLowerCase())?.value ?? recipient
  const fixedReply = Boolean(reply || existing?.reply_to_inbox_id)
  const save = useMutation({
    mutationFn: () => {
      const input: DraftInput = { contact_id: contact.id, account_id: sender, recipient: currentRecipient,
        subject, body, business_purpose: effectivePurpose, attachments: [], replace_attachments: replace }
      const assetIds = picked?.map(file => file.id) ?? []
      if (reply) return mailCall({ action: 'create_reply_draft', input: { inbox_message_id: reply.id, subject: subject.trim() || null, body, business_purpose: effectivePurpose }, asset_ids: assetIds }, 'saved')
      if (existing && revision !== null) {
        return mailCall({ action: 'update_draft', id: existing.id, expected_revision: revision, input, asset_ids: replace ? assetIds : null }, 'saved')
      }
      return replace
        ? mailCall({ action: 'save_draft_with_assets', id: null, input, asset_ids: assetIds }, 'saved')
        : mailCall({ action: 'save_draft', id: null, input }, 'saved')
    },
    onSuccess: async result => {
      await Promise.all([cache.invalidateQueries({ queryKey: ['mail-drafts'] }), cache.invalidateQueries({ queryKey: ['mail-draft', result.id] })])
      saved(result.id)
    },
  })
  const dirty = account !== original.account || recipient !== original.recipient || subject !== original.subject ||
    body !== original.body || purpose !== original.purpose || replace
  const leave = usePendingEdit('邮件草稿', dirty, save.isPending || readingFiles)
  function locateFile(index: number) {
    jump(assets.current?.querySelectorAll<HTMLElement>('.draft-attachment')[index] ?? null)
  }
  const outreach = overview.data?.record.mail_outreach ?? contact.mail_outreach
  const senderAccount = senderRows.find(row => row.id === sender)
  function jump(target: HTMLElement | null) {
    if (!target) return
    target.focus({ preventScroll: true })
    target.scrollIntoView({ block: 'start', inline: 'nearest' })
  }
  function focusBody(position?: number) {
    requestAnimationFrame(() => {
      const area = bodyField.current
      jump(area)
      if (position !== undefined) area?.setSelectionRange(position, position)
    })
  }
  function showPreview() {
    if (preview.current) preview.current.open = true
    jump(preview.current?.querySelector('summary') ?? null)
  }
  function showReference() {
    setContextOpen(true)
    requestAnimationFrame(() => jump(reference.current))
  }
  useWorkspaceCommands({
    title: '写信 · ' + contact.input.display_name,
    actions: [
      { label: '写信正文', run: () => focusBody() },
      { label: '收发信息', run: () => jump(headers.current) },
      { label: '草稿附件', run: () => jump(assets.current) },
      { label: '草稿预览', run: showPreview },
      { label: fixedReply ? '原信与参考' : '写信参考', run: showReference },
    ],
  })
  function insertQuote(text: string) {
    if (save.isPending) return
    const area = bodyField.current
    if (!area) return
    // Insert after any selection. Never replace an existing draft selection.
    const at = area.selectionEnd
    const before = area.value.slice(0, at)
    const after = area.value.slice(at)
    const quote = text.replace(/\r\n?/g, '\n').split('\n').map(line => '> ' + line).join('\n')
    const prefix = before + (before && !before.endsWith('\n') ? '\n' : '') + quote + '\n'
    setBody(prefix + after)
    focusBody(prefix.length)
  }
  const signature = senderAccount?.signature?.trimEnd()
  const signed = Boolean(signature && body.trimEnd().endsWith(signature))
  const changes: DraftChange[] = []
  if (baseline) {
    if (account !== original.account) changes.push(['发件账户', baseline.sender, senderAccount?.email ?? ''])
    if (recipient !== original.recipient) changes.push(['收件人', original.recipient, recipient])
    if (purpose !== original.purpose) changes.push(['邮件用途', original.purpose ? mailPurposes[original.purpose] : '未标注', purpose ? mailPurposes[purpose] : '未标注'])
    if (subject !== original.subject) changes.push(['主题', original.subject, subject])
    if (body !== original.body) changes.push(['正文', original.body, body])
    if (replace) changes.push(attachmentChange(baseline.attachments, attachments))
  }
  const stale = existing && baseline && (existing.revision !== revision || existing.data_epoch !== baseline.data_epoch ||
    existing.contact_id !== baseline.contact_id || existing.state !== baseline.state || existing.trashed_at !== baseline.trashed_at) && !save.isPending
  const cannotSave = stale || Boolean(refreshError) || !sender || !emails.length || readingFiles || Boolean(fileError) || save.isPending
  return <form className="mail-compose-form" data-context={contextOpen} onSubmit={event => {
    event.preventDefault()
    if (!cannotSave) save.mutate()
  }} onKeyDown={event => {
    if (!event.ctrlKey || event.shiftKey || event.altKey || event.key.toLowerCase() !== 's') return
    event.preventDefault()
    if (!cannotSave && !event.repeat && !event.nativeEvent.isComposing && !choosingTemplate && !document.querySelector('dialog[open]')) {
      event.currentTarget.requestSubmit()
    }
  }}>
    <fieldset className="panel" disabled={save.isPending}>
      <div className="section-heading"><h2>{existing ? '编辑邮件草稿' : reply ? '回复邮件' : '写邮件'} · {contact.input.display_name}</h2>
        <div className="row-actions">
          <button type="button" className="button" aria-expanded={contextOpen} onClick={() => setContextOpen(value => !value)}>
            <UserRound aria-hidden="true" />{contextOpen ? '收起写信参考' : '显示写信参考'}</button>
          <button type="button" className="button" aria-expanded={choosingTemplate} onClick={() => setChoosingTemplate(value => !value)}>
          <FilePenLine aria-hidden="true" />选择模板</button>
          {dirty && <span className="edit-state">未保存</span>}
          <button type="button" className="button" onClick={() => leave(close)}>取消</button></div></div>
      <nav className="compose-jumps" aria-label="写信区域">
        <button type="button" onClick={() => jump(headers.current)}>收发信息</button>
        <button type="button" onClick={() => focusBody()}>正文</button>
        <button type="button" onClick={() => jump(assets.current)}><Paperclip />附件 {attachments.length}</button>
        <button type="button" onClick={showPreview}>草稿预览</button>
        <MailComparison subject={subject.trim() || (reply ? '留空沿用原邮件主题' : '尚未填写主题')} label="写信预览 · 当前输入"
          sender={senderAccount?.email ?? ''} recipient={currentRecipient} body={body} files={attachments} editBody={() => focusBody()}
          locate={locateFile} />
        <button type="button" onClick={showReference}>{fixedReply ? '原信与参考' : '写信参考'}</button>
      </nav>
      {baseline && <>
        <DraftReview record={baseline} editing />
        <DraftChanges revision={baseline.revision} changes={changes} />
      </>}
      {Boolean(refreshError) && <p className="alert warning" role="alert">暂时无法核对最新草稿或客户资料。已保留输入，刷新成功后可继续保存。</p>}
      {stale && <p className="alert warning" role="alert">草稿版本或状态已变化。当前输入已保留，请复制需要的内容，再重新打开草稿核对。</p>}
      {accounts.isError && <ErrorNotice error={accounts.error} />}
      {accounts.data && senderRows.length === 0 && <p className="alert warning">请先在「发件账户」配置 SMTP。</p>}
      {emails.length === 0 && <p className="alert warning">请先在客户资料中添加邮箱。</p>}
      {overview.isError && <p className="alert warning" role="status">无法读取相关联系人，请稍后在客户管理中核对。</p>}
      {overview.data && overview.data.record.related_contacts.length > 0 && <div className="alert warning">
        <strong>相关公司或同域联系人</strong>
        <p>请结合历史判断是否需要联系；不同联系人可以分别开发。</p>
        <ul>{overview.data.record.related_contacts.slice(0, 5).map(row => <li key={row.id}>
          {row.display_name} · {row.company_name || '公司未填写'} · {row.reason === 'email_domain' ? '邮箱域名相同' : row.reason === 'company_profile' ? '同公司档案' : '公司名称相同'} · {outreachLabels[row.mail_status]} · 最近联系 {dateLabel(row.last_contact_at)}
        </li>)}</ul>{(overview.data.record.related_contacts.length > 5 || overview.data.record.related_has_more) && <small>更多关联联系人可在客户详情或客户管理中查看。</small>}
      </div>}
      {reply && <p className="muted">原邮件 · {reply.subject || '无主题'}</p>}
      {choosingTemplate && <DraftTemplatePicker contactId={contact.id} hasText={Boolean(subject.trim() || body.trim())}
        onClose={() => setChoosingTemplate(false)} onApply={(data, templatePurpose) => { setSubject(data.subject); setBody(data.body); if (!purposeChosen && templatePurpose) { setPurpose(templatePurpose); setPurposeChosen(true) }; setChoosingTemplate(false) }} />}
      <div ref={headers} tabIndex={-1} className="compose-headers">
        <Field label="发件账户"><Select value={sender} onChange={e => setAccount(e.target.value)} disabled={fixedReply} required>
          <option value="" disabled>选择账户</option>{senderRows.map(row => <option key={row.id} value={row.id}>{row.name} · {row.email}</option>)}</Select></Field>
        <Field label="收件邮箱"><Select value={currentRecipient} onChange={e => setRecipient(e.target.value)} disabled={fixedReply} required>
          <option value="" disabled>选择邮箱</option>{emails.map(row => <option key={row.value} value={row.value}>{row.value}</option>)}</Select></Field>
        <Field label="邮件用途（可选）"><Select value={effectivePurpose} onChange={event => { setPurpose(event.target.value as Purpose | ''); setPurposeChosen(true) }}>
          <option value="">未标注</option>{Object.entries(mailPurposes).map(([value,label]) => <option value={value} key={value}>{label}</option>)}
        </Select><small>用于业务分类，不改变发送授权。</small></Field>
        <Field label="主题"><input value={subject} onChange={e => setSubject(e.target.value)} required={!reply} placeholder={reply ? '留空沿用原邮件主题' : undefined} /></Field>
      </div>
      <div className="compose-editor" data-expanded={expanded}>
        <div className="compose-tools">
          <label htmlFor={bodyId}>正文</label>
          <small>{body.length.toLocaleString()} 字符</small>
          {signature && <button type="button" className="text-button" disabled={signed} onClick={() => {
            const next = body.trimEnd() + (body.trim() ? '\n\n' : '') + signature
            setBody(next)
            focusBody(next.length)
          }}>{signed ? '已插入账户签名' : '插入账户签名'}</button>}
          <button type="button" className="text-button" aria-pressed={expanded} onClick={() => {
            setExpanded(value => !value)
            focusBody()
          }}>{expanded ? <Minimize2 /> : <Maximize2 />}{expanded ? '还原高度' : '展开正文'}</button>
        </div>
        <textarea id={bodyId} ref={bodyField} rows={10} value={body} onChange={e => setBody(e.target.value)} required />
      </div>
      <div ref={assets} tabIndex={-1} className="compose-assets">
        <DraftAttachments contact={contact.id} selection={selection} body={() => focusBody()} locate={locateFile} />
      </div>
      {save.isError && <ErrorNotice error={save.error} />}
      <details ref={preview} className="compose-check">
        <summary>草稿预览 · {effectivePurpose ? mailPurposes[effectivePurpose] : '未标注用途'}</summary>
        <div>{senderAccount?.email || '未选发件账户'} → {currentRecipient || '未选收件邮箱'}</div>
        <strong>{subject.trim() || (reply ? '留空沿用原邮件主题' : '尚未填写主题')}</strong>
        <p>{body.trim() ? body : '尚未填写正文'}</p>
        {attachments.length > 0 && <FileIndex files={attachments} locate={locateFile} />}
        {(subject.includes('{{') || body.includes('{{')) && <div role="status" className="alert warning">请核对主题或正文中的模板占位符。</div>}
      </details>
      <div className="form-footer compose-save"><small>{dirty && '未保存 · '}Ctrl + S 保存草稿，不会发送</small>
        <button className="button primary" aria-keyshortcuts="Control+s" disabled={cannotSave}>保存草稿</button></div>
    </fieldset>
    {contextOpen && <aside ref={reference} tabIndex={-1} className="panel compose-reference" aria-label="写信参考">
      <ReplyReference reply={reply} messageId={existing?.reply_to_inbox_id} contactId={contact.id} insert={insertQuote} />
      <section><h3><ShieldCheck aria-hidden="true" />草稿核对</h3>
        <dl>
          <div><dt>收件地址</dt><dd>{currentRecipient || '未选择'}</dd></div>
          <div><dt>邮件用途</dt><dd>{effectivePurpose ? mailPurposes[effectivePurpose] : '未标注'}</dd></div>
          <div><dt>附件</dt><dd>{attachments.length} 件 · {fileWeight(attachments).toLocaleString()} 字节</dd></div>
        </dl>
        {attachments.length > 0 && <FileIndex files={attachments} locate={locateFile} />}
        <p>保存草稿不会发送邮件。</p>
      </section>
      <section><h3><UserRound aria-hidden="true" />{contact.input.display_name}</h3>
        <p>{[contact.input.company_name, contact.input.country_region].filter(Boolean).join(' · ')}</p>
        <dl>
          <div><dt>客户阶段</dt><dd>{stages[contact.input.stage]}</dd></div>
          <div><dt>邮件开发</dt><dd>{outreach.status === 'not_started' ? '暂无主动开发记录' : outreachLabels[outreach.status]}</dd></div>
          <div><dt>最近来信</dt><dd>{dateLabel(contact.latest_thread_reply_at)}</dd></div>
        </dl>
        {contact.input.main_need && <details open><summary>采购需求</summary><p className="long-text">{contact.input.main_need}</p></details>}
      </section>
      <section><h3><Clock aria-hidden="true" />最近跟进</h3>
        {overview.isPending && <p role="status">正在读取…</p>}
        {overview.isError && <p role="alert">暂时无法读取跟进记录。</p>}
        {overview.data && !overview.data.record.activities.length && <p>暂无可显示的跟进摘要。</p>}
        {overview.data?.record.activities.slice(0, 4).map(event =>
          <div key={event.id}><p>{dateLabel(event.occurred_at)} · {activityCaption(event)}</p>{event.summary}</div>)}
      </section>
      <button type="button" className="text-button" onClick={() => focusBody()}>返回写信正文 ↑</button>
    </aside>}
  </form>
}

function focusRejection(form: HTMLFormElement | null) {
  if (!form) return
  form.querySelector('textarea')?.focus({ preventScroll: true })
  form.scrollIntoView({ block: 'center', behavior: 'instant' })
}

function ExistingDraft({ record, error, saved }: { record: Draft; error: unknown; saved: (id: string) => void }) {
  // A background reassignment must not unmount an editor with unsaved input.
  const [customer] = useState(record.contact_id)
  const contact = useQuery({
    queryKey: ['contact', customer],
    queryFn: () => request({ action: 'get_contact', id: customer }, 'contact'),
  })
  if (!contact.data) return contact.isError ? <ErrorNotice error={contact.error} /> : <Empty>正在读取客户…</Empty>
  return <DraftForm contact={contact.data.record} existing={record} saved={saved}
    refreshError={error ?? contact.error} close={() => saved(record.id)} />
}

function JobContext({ entry, record, back }: { entry: JobPosition; record: Draft; back: () => void }) {
  const { target, receipt } = entry
  const action = receipt?.job_id === target.id && receipt.draft_id === record.id ? receipt : undefined
  const changed = action && action.draft_revision !== record.revision
  const differentJob = record.job_id && record.job_id !== target.id
  return <section className="mail-task-source job-context" aria-label="任务与当前草稿">
    <Bot aria-hidden="true" />
    <div>
      <strong>来源任务 · {entry.task}</strong>
      <small>任务明细 {target.id}</small>
      {action && <span>{action.state === 'cancelled' ? '取消发送' : '准备重试'}时为修订 {action.draft_revision} · 当前修订 {record.revision}</span>}
      {changed && <span role="status">当前版本与操作回执不同，请重新核对邮件内容。</span>}
      {differentJob && <span role="status">当前邮件关联了其他发送记录，请分别核对。</span>}
    </div>
    <button type="button" className="text-button" onClick={back}>返回执行明细</button>
  </section>
}

function DraftView({ activityMail, taskEntry, returnTask, id, attachment, editing, edit, saved, pin, complete, openContact, openTask, bounced, queueArea, onReply }: {
  activityMail?: ActivityMail
  openTask: (lookup: TaskLookup) => void
  taskEntry?: JobPosition; returnTask: () => void
  id: string; attachment?: AttachmentLocation; editing: boolean; edit: () => void; saved: (id: string) => void; pin: (id: string) => string[]; complete: (id: string, result: ReviewResult, order: string[]) => void; openContact: (id: string) => void; bounced: boolean; queueArea: boolean; onReply: (message: ReplyTarget) => void
}) {
  const cache = useQueryClient()
  const [history, setHistory] = useState(false)
  const panel = useRef<HTMLElement>(null)
  const attachmentsHeading = useRef<HTMLHeadingElement>(null)
  const [rejecting, setRejecting] = useState<string>()
  const [reason, setReason] = useState('')
  const draft = useQuery({
    queryKey: ['mail-draft', id], queryFn: () => mailCall({ action: 'get_draft', id }, 'draft'),
    refetchInterval: query => query.state.data?.record.approval_attempt?.state === 'waiting' ? 2000 : false,
  })
  const record = draft.data?.kind === 'draft' ? draft.data.record : undefined
  const transition = useMutation({
    onMutate: () => pin(id),
    mutationFn: async (action: { revision: number; data_epoch: string } | 'approve_reviewed' | 'send_approved') => {
      if (typeof action === 'object') return mailCall({ action: 'request_approval', id, expected: action }, 'saved')
      if (action === 'approve_reviewed') return mailCall({ action, id, digest: record!.review_digest!,
        expected: { revision: record!.revision, data_epoch: record!.data_epoch } }, 'saved')
      return mailCall({ action, id }, 'queued')
    },
    onSuccess: async (_, action, order) => {
      if (action === 'send_approved') complete(id, '已加入发件队列', order)
      else if (typeof action === 'object' && record?.manual_review_required) complete(id, '已重新提交审核', order)
      else saved(id)
      await Promise.all([cache.invalidateQueries({ queryKey: ['mail-drafts'] }), cache.invalidateQueries({ queryKey: ['mail-draft', id] }),
        cache.invalidateQueries({ queryKey: ['mail-queue-summary'] })])
    },
  })
  const classify = useMutation({
    mutationFn: (purpose: Purpose | null) => mailCall({ action: 'set_business_purpose', job_id: record!.job_id!, expected_revision: record!.business_purpose_revision, purpose }, 'saved'),
    onSuccess: async () => { await Promise.all([cache.invalidateQueries({ queryKey: ['mail-draft', id] }), cache.invalidateQueries({ queryKey: ['mail-drafts'] }), cache.invalidateQueries({ queryKey: ['contacts'] }), cache.invalidateQueries({ queryKey: ['development-overview'] })]) },
  })
  const handling = useMutation({
    onMutate: () => pin(id),
    mutationFn: () => send({ action: 'update_mail_job', job_id: record!.job_id!,
      job_action: record!.handled_at ? 'unarchive' : 'archive',
      expected_revision: record!.handling_revision, expected_epoch: record!.data_epoch }, 'mail_job_updated'),
    onSuccess: (reply, _, order) => complete(id, reply.state === 'archived' ? '已移至已处理异常' : '已恢复待处理', order),
    onSettled: async () => {
      await Promise.all(['mail-drafts', 'mail-queue-summary', 'agent-run-mail', 'agent-runs', 'mail-draft', 'quality']
        .map(key => cache.invalidateQueries({ queryKey: key === 'mail-draft' ? [key, id] : [key] })))
    },
  })
  const decision = useMutation({
    onMutate: () => pin(id),
    mutationFn: (action: 'reject' | 'trash' | 'restore') => {
      const expected = { id, expected_revision: record!.revision, expected_epoch: record!.data_epoch }
      return action === 'reject' ? mailCall({ action: 'reject_draft', ...expected, reason }, 'saved')
        : mailCall({ action: 'set_draft_trashed', ...expected, trashed: action === 'trash' }, 'saved')
    },
    onSuccess: async (_, action, order) => {
      setRejecting(undefined); setReason('')
      complete(id, action === 'reject' ? '已驳回' : action === 'trash' ? '已移入回收站' : '已恢复草稿', order)
      await Promise.all([cache.invalidateQueries({ queryKey: ['mail-drafts'] }), cache.invalidateQueries({ queryKey: ['mail-draft', id] }),
        cache.invalidateQueries({ queryKey: ['mail-queue-summary'] })])
    },
    onError: async () => { await Promise.all([cache.invalidateQueries({ queryKey: ['mail-drafts'] }), cache.invalidateQueries({ queryKey: ['mail-draft', id] })]) },
  })
  useEffect(() => {
    if (decision.isError || decision.isSuccess || transition.isError || transition.isSuccess) {
      panel.current?.scrollIntoView({ block: 'start', behavior: 'instant' })
    }
  }, [decision.isError, decision.isSuccess, transition.isError, transition.isSuccess])
  const leaveReview = usePendingEdit('驳回说明', !!rejecting && !!reason, decision.isPending || transition.isPending)
  function cancelReview() {
    leaveReview(() => { setRejecting(undefined); setReason('') }, '驳回说明')
  }
  if (draft.isError && (!record || (!rejecting && !editing))) return <ErrorNotice error={draft.error} />
  if (!record) return <Empty>正在读取草稿…</Empty>
  const originalName = sourceFilename(attachment, record.contact_id, record.attachments.map(file => file.filename))
  if (history && record.thread_id) return <MailThread threadId={record.thread_id} reference={originalName} close={() => setHistory(false)} openContact={openContact} onReply={onReply} />
  if (editing) return <ExistingDraft record={record} error={draft.error} saved={saved} />
  const requestReview = () => transition.mutate({ revision: record.revision, data_epoch: record.data_epoch })

  const expired = record.approval_expired
  const attempt = record.approval_attempt
  const waiting = attempt?.state === 'waiting' && attempt.revision === record.revision
  const actionable = !record.trashed_at && ['draft', 'pending_approval', 'approved'].includes(record.state)
  const reviewVersion = JSON.stringify([record.id, record.revision, record.data_epoch, record.state, record.trashed_at])
  function inspect(open: () => void) {
    leaveReview(() => { setRejecting(undefined); setReason(''); open() })
  }
  const reading = <DraftBody key={reviewVersion} body={record.body}>
    <MailComparison label={'修订 ' + record.revision + ' · ' + origin(record)}
      subject={record.subject} sender={record.sender} recipient={record.recipient} body={record.body}
      files={record.attachments} locate={index => locateAttachment(attachmentsHeading.current, index)} />
  </DraftBody>
  const reviewChanged = rejecting && rejecting !== reviewVersion
  const reasonBytes = new TextEncoder().encode(reason.trim()).length
  const canReject = reasonBytes <= 2000 && actionable && ['pending_approval', 'approved'].includes(record.state)
    && !waiting && !decision.isPending && !transition.isPending && !reviewChanged && !draft.isError
  return <section ref={panel} tabIndex={-1} className="panel mail-reading-panel">
    {activityMail && <ActivityOrigin entry={activityMail} changed={activityMail.contact !== record.contact_id} />}
    {draft.isError && <ErrorNotice error={draft.error} />}
    <div className="section-heading">
      <div><MailStatus row={record} bounced={bounced} /><h2>{record.subject}</h2>
        <p className="muted">{record.reply_to_inbox_id ? '会话回复 · ' : ''}{record.has_reply ? '已有回复 · ' : ''}修订 {record.revision} · {origin(record)}</p></div>
      <div className="row-actions">
        {record.job_id && (record.state === 'failed' || record.bounced) &&
          <button className="button" type="button" disabled={handling.isPending || draft.isError} onClick={() => handling.mutate()}>
            <Archive aria-hidden="true" />{record.handled_at ? '恢复待处理' : '标为已处理'}</button>}
        {record.state === 'smtp_accepted' && <OpportunityButton contact={record.contact_id} mail={record.id} />}
        <button className="button" onClick={() => inspect(() => openContact(record.contact_id))}><UserRound aria-hidden="true" />打开客户</button>
        {!actionable && record.attachments.length > 0 && <button type="button" className="button" onClick={() => {
          attachmentsHeading.current?.focus({ preventScroll: true })
          attachmentsHeading.current?.scrollIntoView({ block: 'center' })
        }}><Paperclip />定位附件 · {record.attachments.length}</button>}
        {record.thread_id && <button className="button" onClick={() => inspect(() => setHistory(true))}><Mail aria-hidden="true" />邮件往来</button>}
      </div>
    </div>
    {handling.isError && <ErrorNotice error={handling.error} />}
    {record.job_id && (record.state === 'failed' || record.bounced) && <p className="muted">
      {record.handled_at ? '已处理 · ' + dateLabel(record.handled_at) : '核对后可移至“已处理异常”'}。保留原始投递结果，不会重发。</p>}
    {actionable && <div className="draft-checks" aria-label="当前修订核对">
      <span><ShieldCheck aria-hidden="true" />{record.state === 'draft' ? '草稿待提交' :
        expired ? '批准已过期' : record.state === 'approved' ? '当前版本已批准' : '待人工确认'}</span>
      <span>{record.business_purpose ? mailPurposes[record.business_purpose] : '用途未标注'}</span>
      {record.attachments.length ? <button type="button" className="text-button" onClick={() => {
        attachmentsHeading.current?.focus({ preventScroll: true })
        attachmentsHeading.current?.scrollIntoView({ block: 'center' })
      }}><Paperclip aria-hidden="true" />{record.attachments.length} 个附件 · {record.attachments.reduce((sum, file) => sum + file.size, 0).toLocaleString()} 字节</button>
        : <span>无附件</span>}
    </div>}
    {actionable && record.attachments.some((_, index) => fileNote(record.attachments, index)) &&
      <div className="draft-file-flags" role="group" aria-label="当前修订附件核对">
        <strong>请核对附件</strong>
        {record.attachments.map((file, index) => {
          const note = fileNote(record.attachments, index)
          return note && <button type="button" className="text-button" key={index} title={file.filename}
            onClick={() => locateAttachment(attachmentsHeading.current, index)}>{fileNumber(index)} · {note}</button>
        })}
      </div>}
    {taskEntry && <JobContext entry={taskEntry} record={record} back={returnTask} />}
    {record.task_id && (!taskEntry || taskEntry.task !== record.task_id || (record.job_id && record.job_id !== taskEntry.target.id)) &&
      <div className="mail-task-source">
      <Bot aria-hidden="true" /><span>Agent 发信任务</span><code>{record.task_id}</code>
      <button type="button" className="text-button" onClick={() => inspect(() => openTask({
        task: record.task_id!, job: record.job_id, draft: record.id, subject: record.subject,
      }))}>核对任务来源</button>
    </div>}
    <DraftReview record={record} />
    {record.trashed_at && <p role="status" className="muted">这封邮件在回收站，恢复后可继续编辑或提交审核。</p>}
    {actionable && (record.state === 'pending_approval' || expired) && <p className="muted">
      核对收发地址、正文和附件后，点击批准即授权工作台或 Agent 在 30 分钟内提交此版本。批准本身不会发信。</p>}
    {waiting && <p role="status" className="alert warning">等待你在 FTW 的 Windows 审批窗口确认。</p>}
    {!record.account_active && ['draft', 'pending_approval', 'approved'].includes(record.state) &&
      <p role="status" className="alert warning">发件账户已删除。请编辑草稿并选择其他发件账户。</p>}
    {attempt?.state === 'cancelled' && attempt.revision === record.revision && <p role="status">已取消此次审批。</p>}
    {attempt?.state === 'approved' && attempt.revision === record.revision && record.state === 'approved' && !expired && <p role="status">当前修订已批准，可以提交发件。</p>}
    {attempt?.outcome && attempt.revision === record.revision && (attempt.state === 'failed' || attempt.state === 'interrupted') && <ErrorNotice error={attempt.outcome} />}
    {transition.isError && <ErrorNotice error={transition.error} />}
    {decision.isError && <ErrorNotice error={decision.error} />}
    {classify.isError && <ErrorNotice error={classify.error} />}
    <dl className={queueArea ? 'review-properties mail-job-properties' : 'profile-grid'}>
      <div><dt>发件人</dt><dd>{record.sender}</dd></div>
      <div><dt>收件人</dt><dd>{record.recipient}</dd></div>
      {record.job_id && <div><dt>邮件用途</dt><dd><Select aria-label="邮件用途" value={record.business_purpose ?? ''} disabled={classify.isPending}
        onChange={event => classify.mutate((event.target.value || null) as Purpose | null)}>
        <option value="">未标注 / 使用原用途</option>{Object.entries(mailPurposes).map(([value,label]) => <option value={value} key={value}>{label}</option>)}
      </Select><small>只调整业务分类，不改变原发送记录。</small></dd></div>}
      {queueArea && <>
        <div><dt>更新时间</dt><dd>{dateLabel(record.updated_at)}</dd></div>
        {record.job_id && <div><dt>发送编号</dt><dd>{record.job_id}</dd></div>}
        {record.outcome && record.state !== 'smtp_accepted' && <div><dt>提交结果</dt><dd>{mailError(record.outcome)}</dd></div>}
      </>}
      {!queueArea && record.expires_at !== null && <div><dt>批准有效至</dt><dd>{dateLabel(record.expires_at)}</dd></div>}
    </dl>
    {record.state === 'delivery_unknown' && <p className="alert warning">请先核对邮箱服务记录，再决定后续处理。</p>}
    {queueArea ? <details className="mail-conversation"><summary><Mail aria-hidden="true" />查看邮件正文</summary>{reading}</details> : reading}
    <AttachmentList key={'attachments-' + reviewVersion} source="outbound" files={record.attachments} target={attachment} id={record.id}
      context={{ contactId: record.contact_id, party: record.recipient, subject: record.subject,
        inspect: () => inspect(() => openContact(record.contact_id)),
        browse: record.thread_id ? () => inspect(() => setHistory(true)) : undefined }}
      heading={attachmentsHeading} backLabel={actionable ? '返回审核依据' : '返回邮件信息'} back={() => {
        panel.current?.focus({ preventScroll: true })
        panel.current?.scrollIntoView({ block: 'start' })
      }} />
    {!queueArea && record.outcome && record.state !== 'smtp_accepted' && <ErrorNotice error={record.outcome} />}
    {record.job_id && <p className="muted">FTW 提交方式 · {submissionLabel(record)}</p>}
    {record.bounced ? <p className="alert warning">SMTP 接受后退信 · {record.bounce_origin === 'reviewed' ? '核对原件后关联' : '投递报告'} {record.bounce_status}。{addressIssueLabel(record.bounce_reason)}</p> :
      record.state === 'smtp_accepted' && <p className="muted">SMTP 服务器已接受提交，尚不能确认送达。</p>}
    {(actionable || record.trashed_at || rejecting) && <footer className="draft-controls">
      {rejecting ? <form ref={focusRejection} onSubmit={event => { event.preventDefault(); if (canReject) decision.mutate('reject') }}>
        {reviewChanged ? <p role="alert">邮件版本或状态已变化。请保留需要的说明，取消后重新核对。</p>
          : <p>驳回修订 {record.revision} · {record.recipient}</p>}
        <Field label="驳回说明（可选）"><textarea disabled={decision.isPending} value={reason} onChange={event => setReason(event.target.value)} aria-invalid={reasonBytes > 2000} rows={2} placeholder="例如：请补充报价信息后重新提交" /></Field>
        <div className="row-actions"><small role="status">{reasonBytes} / 2000 字节{reasonBytes > 2000 && ' · 请缩短驳回说明'}</small>
          <button type="button" className="button" disabled={decision.isPending} onClick={cancelReview}>取消</button>
          <button className="button primary" disabled={!canReject}>{decision.isPending ? '正在驳回…' : '确认驳回'}</button>
        </div>
      </form> : <div className="row-actions">
        <button type="button" className="text-button draft-return" onClick={() => {
          panel.current?.focus({ preventScroll: true })
          panel.current?.scrollIntoView({ block: 'start' })
        }}>核对收发人</button>
        {record.trashed_at && <button className="button" disabled={decision.isPending} onClick={() => decision.mutate('restore')}>恢复草稿</button>}
        {actionable && <button className="button" disabled={waiting || decision.isPending || transition.isPending} onClick={edit}><Pencil aria-hidden="true" />编辑草稿</button>}
        {actionable && ['pending_approval', 'approved'].includes(record.state) && <button className="button" disabled={!canReject} onClick={() => setRejecting(reviewVersion)}>驳回</button>}
        {actionable && <ConfirmButton key={'trash-' + reviewVersion} label="移到回收站？恢复后可重新编辑，原批准将失效。" disabled={waiting || decision.isPending || transition.isPending} onConfirm={() => decision.mutate('trash')}>移到回收站</ConfirmButton>}
        {record.account_active && actionable && record.state === 'draft' && (record.manual_review_required
          ? <Resubmit key={reviewVersion} record={record} edit={edit} disabled={transition.isPending || decision.isPending || draft.isError}
              submit={requestReview} />
          : <button className="button primary" disabled={transition.isPending || decision.isPending || draft.isError} onClick={requestReview}>提交审核</button>)}
        {record.account_active && actionable && (record.state === 'pending_approval' || (record.state === 'approved' && expired)) &&
          <button className="button primary" disabled={!record.review_digest || draft.isError || transition.isPending || decision.isPending || waiting} onClick={() => transition.mutate('approve_reviewed')}>{expired ? '重新审核' : '人工批准'}</button>}
        {record.account_active && actionable && record.state === 'approved' && !expired &&
          <ConfirmButton key={reviewVersion} label={`将修订 ${record.revision}「${record.subject}」加入发件队列？收件人 ${record.recipient}，共 ${record.attachments.length} 个附件。`} disabled={transition.isPending || decision.isPending || draft.isError}
            onConfirm={() => transition.mutate('send_approved')}>发送已批准版本</ConfirmButton>}
      </div>}
    </footer>}
  </section>
}
