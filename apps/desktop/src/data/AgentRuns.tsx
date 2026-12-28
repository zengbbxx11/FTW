import { useWorkspaceCommands } from '../ui/workspaceCommands'
import { useLeave, usePendingEdit } from '../ui/LeaveGuard'
import { previewKeys } from '../ui/previewKeys'
import { useDeferredValue, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, Bot, Maximize2, Minimize2, CircleCheck, ClipboardList, Clock, RotateCcw, Search, ShieldCheck, Square, TriangleAlert, UserRound } from 'lucide-react'
import { dateLabel, PAGE_SIZE, request } from '../crm/api'
import { ConfirmButton, Empty, Field, Pagination } from '../crm/components'
import { mailError, mailPurposes, states } from '../mail/api'
import { DataError } from './DataError'
import { OpsTag } from './OpsUI'
import { send, type AgentRun, type AgentRunFilter, type AgentRunRecord, type MailJobAction, type MailJobReceipt, type AgentMailJob } from './api'
import { FollowupCustomerPicker } from '../crm/Timeline'

export type AgentRecordLink = 'history' | 'contact' | 'lead' | 'activity' | 'draft'
export type TaskLookup = { task: string; job: string | null; draft: string; subject: string }
export type JobPosition = {
  offset: number; term: string; scope: string; task: string
  target: { id: string; draft: string; kind: 'draft' | 'contact' | 'receipt'; evidence: boolean }
  receipt?: MailJobReceipt
}
type RequestTrace = { request: string; contact: string; name: string }
export type AgentPosition = { expanded?: boolean; trace?: RequestTrace; filter: AgentRunFilter; keyword: string; offset: number; selection: string; jobs?: JobPosition }
type OpenRecord = (kind: AgentRecordLink, id: string, jobs?: JobPosition) => void
const filters = { all: '全部记录', active: '队列处理中', recorded: '已有结果', attention: '需核对' } as const
const operations: Record<string, { label: string; link?: AgentRecordLink }> = {
  create_customer: { label: '新建客户', link: 'contact' }, update_customer: { label: '补充客户资料', link: 'contact' },
  update_customer_profile: { label: '更新客户档案', link: 'contact' },
  create_customer_profile: { label: '新建完整客户档案', link: 'contact' },
  create_lead: { label: '登记候选客户', link: 'lead' }, add_activity: { label: '添加跟进记录', link: 'activity' },
  update_lead_candidate: { label: '补充候选客户资料', link: 'lead' },
  save_company_profile: { label: '保存公司档案' },
  save_company_record: { label: '保存公司档案' },
  set_company_membership: { label: '更改公司归属', link: 'contact' },
  associate_company_contact: { label: '关联公司联系人', link: 'contact' },
  create_company_contact: { label: '新增公司联系人', link: 'contact' },
  set_customer_field_archived: { label: '归档或恢复自定义字段' },
  move_customer_field: { label: '调整自定义字段顺序' },
  move_customer_view: { label: '调整共享视图顺序' },
  update_customer_batch: { label: '批量更新客户' },
  review_lead_candidate: { label: '审核候选客户', link: 'lead' },
  promote_lead_candidate: { label: '候选转正式客户', link: 'contact' },
  review_customer_evidence: { label: '核验调查证据' },
  confirm_reply_link: { label: '确认来信关联' },
  create_reply_draft: { label: '起草会话回复', link: 'draft' },
  suggest_customer_detail: { label: '提交客户资料建议', link: 'contact' }, add_lead_evidence: { label: '添加调查证据', link: 'lead' },
  add_contact_evidence: { label: '添加正式客户证据', link: 'contact' },
  patch_field_values: { label: '更新自定义属性', link: 'contact' }, create_email_draft: { label: '创建邮件草稿', link: 'draft' },
  save_email_template: { label: '保存邮件模板' }, set_email_template_archived: { label: '更改邮件模板归档状态' },
}
const requestResults: Record<string, string> = { uncertain: '结果未记录，请核对', error: '调用返回错误', duplicates: '检测到重复资料',
  agent_review_pending: '资料建议待核对', review_completed: '资料建议已处理', saved: '已保存', field_values: '已返回字段记录', template_saved: '已保存模板', lead_updated: '已更新候选客户',
  cells_updated: '已批量更新客户' }
const filterIcons = { all: ClipboardList, active: Clock, recorded: CircleCheck, attention: TriangleAlert }
function resultLabel(item: AgentRun) {
  const record = item.record
  return record.run_type === 'request' && record.review && record.review.disposition !== 'pending' ? '已处理' : filters[item.state]
}
const stateTone = { active: 'teal', recorded: 'green', attention: 'orange' } as const

function runKey(record: AgentRunRecord) {
  return record.run_type === 'mail' ? `mail:${record.agent_id}:${record.task_id}` : `request:${record.agent_id ?? ''}:${record.operation}:${record.request_id}`
}
function runTitle(record: AgentRunRecord) {
  return record.run_type === 'mail' ? record.task_id : operations[record.operation]?.label ?? record.operation
}

export function AgentRuns({ back, open, changes, initial, lookup }: {
  lookup?: TaskLookup
  back: () => void; open: (kind: AgentRecordLink, id: string, position: AgentPosition) => void
  changes: (position: AgentPosition) => void; initial?: AgentPosition
}) {
  const leave = useLeave()
  const trace = initial?.trace
  const list = useRef<HTMLTableElement>(null)
  const detail = useRef<HTMLElement>(null)
  const returning = useRef(initial?.jobs || initial?.expanded ? '' : initial?.selection)
  const [filter, setFilter] = useState<AgentRunFilter>(initial?.filter ?? 'all')
  const lookupTerm = lookup?.task.slice(0, 160)
  const [input, setInput] = useState(initial?.keyword ?? lookupTerm ?? '')
  const [offset, setOffset] = useState(initial?.offset ?? 0)
  const [expanded, setExpanded] = useState(initial?.expanded ?? false)
  const [selection, setSelection] = useState(initial?.selection ?? '')
  const [lastAction, setLastAction] = useState(initial?.jobs?.receipt ? { key: initial.selection, jobs: initial.jobs } : undefined)
  const keyword = useDeferredValue(input.trim())
  const query = useQuery({ queryKey: ['agent-runs', filter, keyword, offset], refetchInterval: 5000,
    queryFn: () => send({ action: 'agent_runs', filter, keyword, offset }, 'agent_runs') })
  const data = query.data
  const tracing = lookup && keyword === lookupTerm?.trim()
  const candidates = tracing ? data?.rows.filter(({ record }) => record.run_type === 'mail' && record.task_id === lookup.task) : undefined
  const checking = trace && trace.request.slice(0, 160).trim() === keyword
  const matches = checking ? data?.rows.filter(({ record }) => record.run_type === 'request' && record.request_id === trace.request) : undefined
  const selected = selection ? data?.rows.find(row => runKey(row.record) === selection)
    : checking ? (matches?.length === 1 ? matches[0] : undefined)
    : tracing ? (candidates?.length === 1 ? candidates[0] : undefined) : data?.rows[0]
  const current = selected ? runKey(selected.record) : selection
  const recent = lastAction?.key === current ? lastAction.jobs : undefined
  const position = { expanded, filter, keyword, offset, selection: current, trace, jobs: recent }
  const index = selected && data ? data.rows.indexOf(selected) : -1
  function focusDetail() {
    if (detail.current) detail.current.scrollTop = 0
    detail.current?.focus({ preventScroll: true })
    detail.current?.scrollIntoView({ block: 'start' })
  }
  const pendingFocus = useRef<'list' | 'detail' | null>(null)
  function focusRow() {
    const row = list.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
    row?.focus({ preventScroll: true })
    row?.scrollIntoView({ block: 'nearest' })
  }
  function focusList() {
    if (!expanded) return focusRow()
    pendingFocus.current = 'list'
    setExpanded(false)
  }
  useLayoutEffect(() => {
    if (pendingFocus.current === 'list') focusRow()
    if (pendingFocus.current === 'detail') focusDetail()
    pendingFocus.current = null
  }, [current, expanded])
  useEffect(() => {
    if (!data || !returning.current) return
    if (returning.current === current) focusRow()
    returning.current = ''
  }, [current, data])
  function step(delta: number) {
    const next = data?.rows[index + delta]
    if (!next || index < 0) return
    leave(() => {
      pendingFocus.current = 'detail'
      setSelection(runKey(next.record))
    })
  }
  return <div className="ops-workspace agent-runs">
    <header className="page-heading"><div><h1>Agent 开发任务中心</h1><p>查看 Agent 发信任务、MCP 写入结果和关联业务记录</p></div>
      <div className="row-actions"><button type="button" className="button" onClick={() => leave(back)}><ArrowLeft aria-hidden="true" />返回工作台</button>
        <button type="button" className="button" onClick={() => leave(() => changes(position))}><ShieldCheck aria-hidden="true" />查看 Agent 数据变更</button></div></header>
    {trace && <section className="task-lookup" aria-label="字段变更来源">
      <ShieldCheck aria-hidden="true" /><div><strong>{trace.name}</strong><small>MCP 请求 · {trace.request}</small></div>
      {checking && data && <span role="status">{matches?.length === 1 ? '本页 1 条同编号请求'
        : matches?.length ? '本页有多个同编号请求，请逐条核对' : '本页没有同编号请求'}</span>}
      {(!checking || filter !== 'all' || offset > 0) && <button type="button" className="text-button" onClick={() => leave(() => {
        setInput(trace.request.slice(0, 160)); setFilter('all'); setOffset(0); setSelection(''); setExpanded(false)
      })}>重新查找请求</button>}
    </section>}
    {lookup && <section className="task-lookup" aria-label="发件记录来源">
      <Bot aria-hidden="true" /><div><strong>{lookup.subject || '无主题'}</strong>
        <small>任务 {lookup.task} · {lookup.job ? '发送编号 ' + lookup.job : '草稿 ' + lookup.draft}</small></div>
      {tracing && data && <span role="status">{candidates?.length === 1 ? '本页 1 个同编号任务'
        : candidates?.length ? '本页多个同编号任务，请逐项核对' : '本页未找到同编号任务'}</span>}
      {(!tracing || filter !== 'all' || offset > 0) && <button type="button" className="text-button" onClick={() => leave(() => {
        setInput(lookupTerm ?? ''); setFilter('all'); setOffset(0); setSelection(''); setExpanded(false)
      })}>重新查找来源</button>}
    </section>}
    {query.isError && <DataError error={query.error} />}
    {query.isPending && <Empty>正在读取 Agent 执行记录…</Empty>}
    <div className="ops-controls">
      <div className="agent-filters" role="group" aria-label="执行记录状态">
        {(Object.keys(filters) as AgentRunFilter[]).map(state => {
          const Icon = filterIcons[state]
          return <button type="button" data-state={state} aria-pressed={filter === state} key={state}
            onClick={() => leave(() => { setFilter(state); setOffset(0); setSelection(''); setExpanded(false) })}>
            <Icon aria-hidden="true" />{filters[state]} <strong>{data?.counts[state] ?? '—'}</strong>
          </button>
        })}
      </div>
      <label className="followup-search"><Search aria-hidden="true" /><input type="search" aria-label="查找 Agent 记录" placeholder="任务 ID、请求 ID 或 Agent 名称"
        maxLength={160} value={input} onChange={({ target: { value } }) => leave(() => { setInput(value); setOffset(0); setSelection(''); setExpanded(false) })} /></label>
    </div>
    {data && <div className="ops-split agent-run-grid" data-tracing={tracing || checking || undefined} data-selected={Boolean(selected)} data-expanded={expanded && !!selected || undefined}
      onKeyDown={event => {
        const target = event.target as HTMLElement
        if (!selected || event.defaultPrevented || event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.shiftKey ||
          !event.currentTarget.contains(target) || target.closest('dialog, input, textarea, select, [contenteditable], [role="combobox"]')) return
        if (event.key === 'F6' && !event.altKey) {
          event.preventDefault()
          if (detail.current?.contains(target)) focusList()
          else focusDetail()
        } else if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
          event.preventDefault()
          if (!event.repeat) step(event.key === 'ArrowUp' ? -1 : 1)
        }
      }}>
        <section className="panel ops-table" hidden={expanded && !!selected} aria-label="Agent 执行记录">
          <div className="section-heading"><h2>{checking ? '请求编号搜索结果' : tracing ? '任务编号搜索结果' : '任务与调用'}</h2>
            {selected && <button type="button" className="text-button" onClick={focusDetail}>定位执行详情 ↓</button>}</div>
          {data.rows.length ? <div className="table-wrap"><table ref={list} onKeyDown={previewKeys}><thead><tr><th>任务或操作</th><th>状态</th><th>邮件记录</th><th>时间</th></tr></thead>
            <tbody>{data.rows.map(row => {
              const record = row.record
              return <tr key={runKey(record)} data-selected={selected === row}><td><button data-preview="" type="button" className="text-button"
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    if (selected === row) focusDetail()
                    else leave(() => { pendingFocus.current = 'detail'; setSelection(runKey(record)) })
                  }
                }}
                aria-pressed={selected === row} onClick={() => selected === row ? setSelection(current) : leave(() => setSelection(runKey(record)))}>{runTitle(record)}</button>
                {checking && record.run_type === 'request' && record.request_id === trace.request &&
                  <small className="task-id-match">{record.entity_id === trace.contact && operations[record.operation]?.link === 'contact'
                    ? '编号与客户一致' : '编号一致 · 需核对对象'}</small>}
                {tracing && record.run_type === 'mail' && record.task_id === lookup.task && <small className="task-id-match">编号一致</small>}
                <small>{record.run_type === 'mail' ? `${record.agent_name} · 发信任务` : `${record.agent_name || 'MCP'} · ${record.request_id}`}</small></td>
                <td><OpsTag tone={stateTone[row.state]}>{resultLabel(row)}</OpsTag></td>
                <td>{record.run_type === 'mail' ? `${record.accepted} 封已接受 / ${record.jobs} 条` : '—'}</td>
                <td>{dateLabel(row.occurred_at)}</td></tr>
            })}</tbody></table></div> : <Empty>当前没有符合条件的 Agent 执行记录。</Empty>}
          <Pagination offset={offset} more={data.counts[filter] > offset + 20} change={next => leave(() => { setOffset(next); setSelection(''); setExpanded(false) })} />
        </section>
        {!selected && selection && <p className="review-notice" role="status">此前选中的任务已不在本页，请重新选择记录。</p>}
        {!selected && recent?.receipt && <JobReceipt receipt={recent.receipt}
          onOpen={() => leave(() => open('draft', recent.receipt!.draft_id, position))} />}
        {selected && <aside key={current} className="panel ops-detail" ref={detail} tabIndex={-1} aria-label="执行记录详情"
          onFocus={() => { if (!selection) setSelection(current) }}>
          <nav className="review-nav" aria-label="本页任务导航">
            <button type="button" className="text-button" onClick={focusList} aria-keyshortcuts="F6" title="F6">返回任务列表 ↑</button>
            <span role="status">本页 {index + 1} / {data.rows.length}</span>
            <button type="button" className="button" aria-keyshortcuts="Alt+ArrowUp" title="Alt + ↑" disabled={index === 0} onClick={() => step(-1)}>上一项</button>
            <button type="button" className="button" aria-keyshortcuts="Alt+ArrowDown" title="Alt + ↓" disabled={index + 1 === data.rows.length} onClick={() => step(1)}>下一项</button>
            <button type="button" className="button" aria-expanded={expanded} onClick={() => {
              setSelection(current)
              setExpanded(!expanded)
              pendingFocus.current = 'detail'
            }}>{expanded ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}{expanded ? '收起详情' : '展开详情'}</button>
          </nav>
          <RunDetail item={selected} lookup={lookup} jobs={recent ?? (current === initial?.selection ? initial.jobs : undefined)}
          handledJob={jobs => setLastAction({ key: current, jobs })}
          open={(kind, id, jobs) => leave(() => open(kind, id, { ...position, jobs }))} />
        </aside>}
      </div>}
  </div>
}

function RunDetail({ item, open, jobs, lookup, handledJob }: { handledJob: (jobs: JobPosition) => void; lookup?: TaskLookup; item: AgentRun; open: OpenRecord; jobs?: JobPosition }) {
  const { record, state, occurred_at } = item
  const link = record.run_type === 'request' ? operations[record.operation]?.link : undefined
  const [copied, setCopied] = useState('')
  const entity = record.run_type === 'request' ? record.entity_id : null
  useWorkspaceCommands(link && entity ? {
    title: runTitle(record),
    actions: [
      { label: '打开关联记录', run: () => open(link, entity) },
      ...(link === 'contact' ? [{ label: '客户变更历史', run: () => open('history', entity) }] : []),
    ],
  } : undefined)
  const identifier = record.run_type === 'mail' ? record.task_id : record.request_id
  const handled = record.run_type === 'request' && record.review && record.review.disposition !== 'pending'
  return <>
    <div className="section-heading"><h2><Bot aria-hidden="true" />执行详情</h2><OpsTag tone={stateTone[state]}>{resultLabel(item)}</OpsTag></div>
    <h3>{runTitle(record)}</h3>
    <div className="run-source">
      <span>{record.agent_name || 'MCP'} · {record.run_type === 'mail' ? '邮件任务' : 'MCP 写入'}</span>
      <button type="button" className="text-button" onClick={() => void navigator.clipboard.writeText(identifier)
        .then(() => setCopied('已复制'), () => setCopied('无法复制，请手动选择 ID'))}>
        {record.run_type === 'mail' ? '复制任务 ID' : '复制请求 ID'}
      </button>
      {copied && <small role="status">{copied}</small>}
    </div>
    {record.run_type === 'mail' && record.unknown > 0 && <p className="alert warning">有 {record.unknown} 条发送结果未知。请先核对发件箱或服务商记录，避免重复发送。</p>}
    {record.run_type === 'request' && !handled && record.requires_human &&
      <p className="alert warning">{record.result === 'duplicates' ? '请核对下方候选记录，再决定关联客户或关闭提醒。' : '此操作需要人工核对，请查看结果及关联记录。'}</p>}
    {record.run_type === 'mail' ? <>
      <div className="job-metadata">
        <span>关联客户 <strong>{record.customers}</strong></span>
        <span>最后活动 {dateLabel(occurred_at)}</span>
      </div>
      <div className="agent-run-counts"><span>执行邮件 <strong>{record.jobs}</strong></span><span>SMTP 已接受 <strong>{record.accepted}</strong></span><span>等待或处理中 <strong>{record.active}</strong></span>
        <span data-attention={record.failures > 0}>提交失败 <strong>{record.failures}</strong></span>
        <span data-attention={record.unknown > 0}>结果未知 <strong>{record.unknown}</strong></span>
        <span data-attention={record.bounced > 0}>明确退信 <strong>{record.bounced}</strong></span></div>
      <p className="run-count-note">已接受指 SMTP 已接收。退信可能已计入接受数，各项不宜相加。</p>
      <MailJobList handledJob={handledJob} lookup={lookup?.task === record.task_id ? lookup : undefined} initial={jobs} agent={record.agent_id} task={record.task_id} open={open} />
    </> : <>
      <dl className="review-properties"><div><dt>操作</dt><dd><code>{record.operation}</code></dd></div>
        <div><dt>请求 ID</dt><dd><code>{record.request_id}</code></dd></div>
        <div><dt>操作时间</dt><dd>{dateLabel(occurred_at)}</dd></div><div><dt>结果</dt><dd>{requestResults[record.result] ?? record.result}</dd></div>
        {(record.requires_human || record.retryable) && !record.review?.disposition.match(/^(linked|closed)$/) && <div><dt>后续处理</dt><dd>{record.requires_human ? '需要核对后处理' : '读取最新版本后可重新发起'}</dd></div>}
        {record.outcome && <div><dt>错误代码</dt><dd><code>{record.outcome}</code></dd></div>}
      </dl>
      {record.result === 'duplicates' && <RequestReview key={runKey(record)} record={record} open={open} />}
      {link === 'contact' && record.entity_id && <button type="button" className="button" onClick={() => open('history', record.entity_id!)}>
        <Clock aria-hidden="true" />客户变更历史</button>}
      {link && record.entity_id && <button type="button" className="button primary" onClick={() => open(link, record.entity_id!)}>
        <ArrowRight aria-hidden="true" />打开关联记录</button>}
    </>}
  </>
}

function RequestReview({ record, open }: { record: Extract<AgentRunRecord, { run_type: 'request' }>; open: OpenRecord }) {
  const cache = useQueryClient()
  const [contact, setContact] = useState(record.review?.contact_id ?? '')
  const [note, setNote] = useState(record.review?.note ?? '')
  const [version, setVersion] = useState({ revision: record.review?.revision ?? 0, epoch: record.review_epoch })
  const changed = version.revision !== (record.review?.revision ?? 0) || version.epoch !== record.review_epoch
  const selectedCustomer = useQuery({ queryKey: ['contact', contact], enabled: Boolean(contact), queryFn: () => request({ action: 'get_contact', id: contact }, 'contact') })
  const handled = record.review && record.review.disposition !== 'pending'
  const update = useMutation({
    mutationFn: (disposition: 'linked' | 'closed' | 'pending') => send({ action: 'update_agent_run_review', input: {
      agent_id: record.agent_id ?? '', operation: record.operation, request_id: record.request_id,
      expected_revision: version.revision, expected_epoch: version.epoch,
      disposition, contact_id: disposition === 'linked' ? contact : null, note,
    } }, 'agent_run_reviewed'),
    onSuccess: result => { setVersion({ revision: result.revision, epoch: record.review_epoch }); return Promise.all(['agent-runs', 'audit', 'dashboard'].map(key => cache.invalidateQueries({ queryKey: [key] }))) },
  })
  const dirty = !handled && (note !== (record.review?.note ?? '') || contact !== (record.review?.contact_id ?? ''))
  usePendingEdit('Agent 核对记录', dirty, update.isPending)
  const reasons: Record<string, string> = { email: '邮箱相同', domain: '网站域名相同，可为不同联系人', company_country: '公司和地区相同，可为不同联系人' }
  return <section className="request-review">
    {changed && <div className="alert warning">处理状态已有新版本。当前输入已保留，请先核对最新记录。<button className="button" onClick={() => { setVersion({ revision: record.review?.revision ?? 0, epoch: record.review_epoch }); setContact(record.review?.contact_id ?? ''); setNote(record.review?.note ?? '') }}>重新读取处理状态</button></div>}
    <h3>当时匹配的资料</h3>
    <p className="muted">这是原调用的查重结果，不代表这些联系人是同一个人。处理提醒不会重新执行建档，也不会删除客户。</p>
    <ul className="record-list">{record.duplicates.map(item => <li key={item.entity + item.id}>
      <button type="button" className="text-button" onClick={() => open(item.entity === 'lead' ? 'lead' : 'contact', item.id)}>{item.display_name}</button>
      <small>{reasons[item.reason] ?? item.reason}</small>
    </li>)}</ul>
    {handled ? <><OpsTag tone="green">已处理</OpsTag><p>{record.review?.disposition === 'linked' ? '已关联最终客户' : '本次不再处理'} · {dateLabel(record.review?.updated_at ?? null)}</p>
      <p className="long-text">{record.review?.note}</p><small>处理者：{record.review?.actor_id}</small>
      {record.review?.contact_id && <button className="button" onClick={() => open('contact', record.review!.contact_id!)}>打开最终客户</button>}
      <ConfirmButton label="将这条重复建档提醒恢复为待核对？" disabled={update.isPending || changed} onConfirm={() => update.mutate('pending')}>恢复待核对</ConfirmButton>
    </> : <>
      <FollowupCustomerPicker label="选择最终客户" title="查找已经建档的最终客户" select={setContact} />
      {contact && <button className="text-button" onClick={() => open('contact', contact)}>{selectedCustomer.data?.record.input.display_name ?? '查看所选客户'}</button>}
      <Field label="处理说明"><textarea maxLength={2000} value={note} onChange={event => setNote(event.target.value)} placeholder="例如：属于同一公司不同联系人，已另行建档。" /></Field>
      <small className="review-note-count">{note.length} / 2000 · {contact ? '已选最终客户' : '尚未选择最终客户'}</small>
      <div className="row-actions"><ConfirmButton label="将这条提醒关联到所选客户并标记已处理？" disabled={!contact || update.isPending || changed} onConfirm={() => update.mutate('linked')}>关联客户并标记已处理</ConfirmButton>
        <ConfirmButton label="保留原始记录，并将本次提醒标记为不再处理？" disabled={!note.trim() || update.isPending || changed} onConfirm={() => update.mutate('closed')}>本次不再处理</ConfirmButton></div>
    </>}
    {update.isError && <DataError error={update.error} />}
  </section>
}

const jobScopes = { all: '全部', attention: '需核对', active: '处理中', accepted: '已接受', cancelled: '已取消', handled: '已处理' }

function jobGroup({ state, handled_at }: AgentMailJob) {
  if (handled_at) return 'handled'
  if (state === 'smtp_accepted') return 'accepted'
  if (state === 'sending' || state === 'queued') return 'active'
  return state === 'cancelled' ? 'cancelled' : 'attention'
}

function JobReceipt({ receipt, onOpen, link }: {
  receipt: MailJobReceipt; onOpen: () => void; link?: React.Ref<HTMLButtonElement>
}) {
  return <section className="job-receipt" aria-label="邮件操作回执">
    <CircleCheck aria-hidden="true" />
    <div role="status"><strong>{({ cancelled: '已取消发送', draft_ready: '已准备重试草稿', archived: '已处理异常', unarchived: '已恢复待处理' })[receipt.state]} · 修订 {receipt.draft_revision}</strong>
      <small>任务明细 {receipt.job_id} · 本次操作未发信</small></div>
    <button type="button" className="text-button" ref={link} onClick={onOpen}>
      核对草稿<ArrowRight aria-hidden="true" />
    </button>
  </section>
}

function MailJobList({ agent, task, open, initial, lookup, handledJob }: { handledJob: (jobs: JobPosition) => void; lookup?: TaskLookup; agent: string; task: string; open: OpenRecord; initial?: JobPosition }) {
  const [offset, setOffset] = useState(initial?.offset ?? 0)
  const [term, setTerm] = useState(initial?.term ?? '')
  const [scope, setScope] = useState(initial?.scope ?? 'all')
  const [receipt, setReceipt] = useState(initial?.receipt)
  const receiptLink = useRef<HTMLButtonElement>(null)
  const [evidence] = useState(() => initial?.target.evidence ? initial.target.id : undefined)
  const cache = useQueryClient()
  const update = useMutation({
    mutationFn: ({ row, action }: { row: AgentMailJob; action: MailJobAction }) =>
      send({ action: 'update_mail_job', job_id: row.id, job_action: action,
        expected_revision: row.handling_revision, expected_epoch: row.data_epoch }, 'mail_job_updated'),
    onSuccess: async result => {
      setReceipt(result)
      handledJob({ task, offset, scope, term, receipt: result,
        target: { id: result.job_id, draft: result.draft_id, kind: 'receipt', evidence: false } })
      await Promise.all([
        cache.invalidateQueries({ queryKey: ['mail-drafts'] }),
        cache.invalidateQueries({ queryKey: ['mail-queue-summary'] }),
        cache.invalidateQueries({ queryKey: ['agent-run-mail'] }),
        cache.invalidateQueries({ queryKey: ['agent-runs'] }),
        cache.invalidateQueries({ queryKey: ['mail-draft', result.draft_id] }),
      ])
    },
  })
  const query = useQuery({ queryKey: ['agent-run-mail', agent, task, offset],
    queryFn: () => send({ action: 'agent_run_mail', agent_id: agent, task_id: task, offset }, 'agent_run_mail') })
  const rows = query.data?.rows ?? []
  const keyword = term.trim().toLowerCase()
  const matched = rows.filter(row => !keyword || [row.subject, row.contact_name, row.id, row.draft_id]
    .some(value => value.toLowerCase().includes(keyword)))
  const visible = matched.filter(row => scope === 'all' || jobGroup(row) === scope)
  const attention = visible.filter(row => jobGroup(row) === 'attention')
  const [inspected, setInspected] = useState(initial?.target?.id)
  const cursor = attention.findIndex(row => row.id === inspected)
  const source = lookup && rows.find(row => row.draft_id === lookup.draft && (!lookup.job || row.id === lookup.job))
  const [returnTarget, setReturnTarget] = useState(initial?.target)
  const events = useRef<HTMLOListElement>(null)
  const returned = rows.find(row => row.id === returnTarget?.id && row.draft_id === returnTarget.draft)
  const outsideFilter = !!returned && !visible.includes(returned)
  const ready = !!query.data
  useEffect(() => {
    if (!returnTarget || !ready) return
    const frame = requestAnimationFrame(() => {
      const target = returnTarget.kind === 'receipt' ? receiptLink.current :
        events.current?.querySelector<HTMLElement>('[data-job="' + CSS.escape(returnTarget.id) + '"] [data-link="' + returnTarget.kind + '"]')
      if (target && (document.activeElement === document.body || document.activeElement?.matches('.workspace-return') || !document.activeElement?.getClientRects().length)) {
        target.focus({ preventScroll: true })
        target.scrollIntoView({ block: 'nearest' })
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [ready, returnTarget])
  function visit(kind: JobPosition['target']['kind'], row: Pick<AgentMailJob, 'id' | 'draft_id'>, contact?: string) {
    const evidence = !!events.current?.querySelector('[data-job="' + CSS.escape(row.id) + '"] details[open]')
    open(contact ? 'contact' : 'draft', contact ?? row.draft_id, {
      task, offset, scope, term, receipt, target: { id: row.id, draft: row.draft_id, kind, evidence },
    })
  }
  function inspectAt(index: number) {
    const row = attention[index]
    if (!row) return
    setInspected(row.id)
    requestAnimationFrame(() => {
      const target = events.current?.querySelector<HTMLElement>('[data-job="' + CSS.escape(row.id) + '"] [data-link="draft"]')
      target?.focus({ preventScroll: true })
      target?.closest('li')?.scrollIntoView({ block: 'nearest' })
    })
  }
  function locate(id: string) {
    if (!visible.some(row => row.id === id)) {
      setTerm('')
      setScope('all')
    }
    requestAnimationFrame(() => {
      const target = events.current?.querySelector<HTMLElement>('[data-job="' + CSS.escape(id) + '"] [data-link="draft"]')
      target?.focus({ preventScroll: true })
      target?.closest('li')?.scrollIntoView({ block: 'nearest' })
    })
  }
  return <>
    <div className="section-heading"><h3>邮件执行记录</h3>
      {query.data && <small>第 {Math.floor(offset / PAGE_SIZE) + 1} 页</small>}</div>
    {lookup && query.data && <div className="job-source" role="status">
      {source ? <><strong>{lookup.job ? '发送编号与草稿一致' : '草稿编号一致'}</strong>
        <button type="button" className="text-button" onClick={() => locate(source.id)}>{visible.includes(source) ? '定位原邮件' : '清除筛选并定位原邮件'}</button></>
        : <span>本页没有匹配的邮件明细。{(offset > 0 || query.data.has_more) && '可翻页继续核对。'}</span>}
    </div>}
    {returnTarget && query.data && (!returned || outsideFilter) && <div className="job-source">
      {returned ? <><span>原记录不符合当前筛选。</span>
        <button type="button" className="text-button" onClick={() => locate(returned.id)}>清除筛选并定位</button></>
        : <span>原记录已不在本页。</span>}<button className="text-button" type="button" onClick={() => setReturnTarget(undefined)}>知道了</button>
    </div>}
    <div className="job-tools">
      <div role="group" aria-label="本页执行状态" title="按本页搜索结果计数">
        {Object.entries(jobScopes).map(([key, label]) => <button type="button" key={key} aria-pressed={scope === key}
          onClick={() => { setReturnTarget(undefined); setScope(key) }}>
          {label}{ready && <span>{key === 'all' ? matched.length : matched.filter(row => jobGroup(row) === key).length}</span>}
        </button>)}
      </div>
      <input type="search" aria-label="查找本页执行记录" placeholder="本页客户、主题、任务明细 ID 或草稿 ID"
        value={term} onChange={event => { setReturnTarget(undefined); setTerm(event.target.value) }} />
    </div>
    {ready && !!visible.length && <div className="job-page-summary">
      <span role="status">本页显示 {visible.length} / {rows.length} 条 · 其中 {attention.length} 条需核对</span>
      {attention.length > 0 && <button type="button" className="text-button" onClick={() => inspectAt(0)}>定位首条需核对</button>}
      {(term || scope !== 'all') && <button type="button" className="text-button" onClick={() => {
        setTerm(''); setScope('all'); setReturnTarget(undefined)
      }}>清除本页筛选</button>}
    </div>}
    {query.isPending && <Empty>正在读取邮件队列…</Empty>}
    {query.isError && <DataError error={query.error} />}
    {update.isError && <p className="alert error" role="alert">{mailError(update.error)}</p>}
    {update.isPending && <p role="status" className="muted">正在更新邮件任务…</p>}
    {receipt && <JobReceipt receipt={receipt} link={receiptLink}
      onOpen={() => visit('receipt', { id: receipt.job_id, draft_id: receipt.draft_id })} />}
    {query.data && !query.data.rows.length && <Empty>当前页暂无邮件执行记录。</Empty>}
    {rows.length > 0 && !visible.length && !outsideFilter && <div className="muted">本页没有匹配项。<button type="button" className="text-button"
      onClick={() => { setTerm(''); setScope('all') }}>清除本页筛选</button></div>}
    <ol ref={events} className="ops-events job-events" onKeyDown={event => {
      if (event.defaultPrevented || event.nativeEvent.isComposing || event.ctrlKey || event.shiftKey || event.metaKey || event.altKey ||
        !['ArrowUp', 'ArrowDown'].includes(event.key)) return
      const target = event.target as HTMLElement
      if (!target.matches('[data-link="draft"]')) return
      const index = attention.findIndex(row => row.id === target.closest('li')?.dataset.job)
      if (index < 0) return
      event.preventDefault()
      inspectAt(index + (event.key === 'ArrowUp' ? -1 : 1))
    }}>{visible.map(row => <li key={row.id} data-job={row.id} data-source={source?.id === row.id || undefined}
      data-inspected={attention[cursor]?.id === row.id || undefined}
      data-returned={returned === row || undefined} data-group={jobGroup(row)}>
      <span className="job-mark" aria-hidden="true">{jobGroup(row) === 'attention' ? <TriangleAlert /> :
        row.state === 'smtp_accepted' ? <CircleCheck /> : row.state === 'cancelled' ? <Square /> : <Clock />}</span>
      <div><button type="button" className="text-button" data-link="draft" onFocus={() => setInspected(row.id)} onClick={() => visit('draft', row)}>{row.subject || '无主题'}</button>
        <small>{row.handled_at ? '已处理 · ' : ''}{row.state === 'bounced' ? '明确退信' : row.state === 'cancelled' ? '已取消' : states[row.state as keyof typeof states] ?? row.state} · {mailPurposes[row.purpose as keyof typeof mailPurposes] ?? row.purpose}</small>
        <small>{dateLabel(row.occurred_at)}{row.outcome && ` · ${mailError(row.outcome)}`}</small>
        <button type="button" className="text-button" data-link="contact" onClick={() => visit('contact', row, row.contact_id)}><UserRound aria-hidden="true" />{row.contact_name}</button>
        {source?.id === row.id && <small className="job-origin-label">来源邮件</small>}
        {returned === row && <small className="job-origin-label">刚刚查看</small>}
        {attention[cursor]?.id === row.id && <div className="job-inspector">
          <div role="group" aria-label="逐条核对本页异常">
            <span role="status">需核对 {cursor + 1} / {attention.length}</span>
            <button className="text-button" type="button" disabled={!cursor} title="↑" onClick={() => inspectAt(cursor - 1)}>上一条需核对</button>
            <button className="text-button" type="button" disabled={cursor + 1 >= attention.length} title="↓" onClick={() => inspectAt(cursor + 1)}>下一条需核对</button>
          </div>
          <p>{row.state === 'delivery_unknown' ? '先向服务商核实或检查发件箱，避免重复发送。' :
            row.state === 'bounced' ? '对照退信原因与客户档案中的邮箱地址。' : '检查下方结果说明和原草稿，再决定后续操作。'}</p>
        </div>}
        <details className="job-evidence" open={evidence === row.id || undefined}><summary>结果说明与编号</summary>
          <dl><dt>任务明细 ID</dt><dd><code>{row.id}</code></dd><dt>草稿 ID</dt><dd><code>{row.draft_id}</code></dd>
            {row.outcome && <><dt>结果代码</dt><dd><code>{row.outcome}</code></dd></>}</dl>
          {row.state === 'delivery_unknown' && <p>先核对发件箱或服务商记录，避免重复发送。</p>}
          {row.state === 'smtp_accepted' && <p>SMTP 服务已接受邮件，实际送达情况需另行确认。</p>}
          {row.state === 'bounced' && <p>请核对退信原因和客户邮箱。</p>}
        </details>
        {(row.state === 'bounced' || row.state === 'failed') && <button type="button" className="button" disabled={update.isPending}
          onClick={() => update.mutate({ row, action: row.handled_at ? 'unarchive' : 'archive' })}>
          {row.handled_at ? '恢复待处理' : '标为已处理'}</button>}
        {row.can_cancel && <ConfirmButton label="取消这项未发送邮件，并将内容退回草稿？" disabled={update.isPending}
          onConfirm={() => update.mutate({ row, action: 'cancel' })}><Square aria-hidden="true" />取消发送</ConfirmButton>}
        {row.can_reopen && <ConfirmButton label="创建可编辑的新草稿版本，以便人工核对后再提交？" disabled={update.isPending}
          onConfirm={() => update.mutate({ row, action: 'reopen' })}><RotateCcw aria-hidden="true" />准备重试</ConfirmButton>}
      </div>
    </li>)}</ol>
    {query.data && <Pagination offset={offset} more={query.data.has_more} change={next => { setReturnTarget(undefined); setOffset(next); setInspected(undefined); setTerm(''); setScope('all') }} />}
  </>
}
