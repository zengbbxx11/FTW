import { useDeferredValue, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, ChevronDown, ChevronUp, FileSearch, Link2, Mail, UserRound } from 'lucide-react'
import { ContactEditor } from '../crm/Contacts'
import { dateLabel, request, type ContactQuery } from '../crm/api'
import { Field } from '../crm/components'
import { usePendingEdit } from '../ui/LeaveGuard'
import { Select } from '../ui/Select'
import { mailError } from './api'
import { inboxCall, type Classification, type DiscoveryRecord, type DiscoveryResolution, type InboxRow } from './inboxApi'

const labels: Record<Classification, string> = {
  business_reply: '有效业务回复', ordinary_reply: '普通回复', declined: '拒绝合作',
  unsubscribe: '退订', automatic: '自动回复', bounce: '退信',
}

type Props = { hidden: boolean; row: InboxRow; openThread: () => void; saved: (message: string) => void }

export function ReviewMail(props: Props) {
  const { row, openThread, hidden } = props
  const [expanded, setExpanded] = useState(false)
  const detail = useQuery({ queryKey: ['mail-discovery', row.id], queryFn: () => inboxCall({ action: 'discovery_detail', id: row.id }, 'discovery_record') })
  const preview = useQuery({ queryKey: ['inbox-record', row.id], queryFn: () => inboxCall({ action: 'get', id: row.id }, 'message') })
  return <section hidden={hidden} className="panel review-detail reply-review-detail" aria-label="邮件核对">
    <div className="section-heading"><div><h3>{row.subject || '（无主题）'}</h3>
      <p className="muted">{row.sender || '无可识别发件地址'} · {dateLabel(row.received_at)}</p></div>
      <button className="button" onClick={openThread}><Mail aria-hidden="true" />打开完整会话</button></div>
    {(detail.isError || preview.isError) && <p className="alert error" role="alert">{mailError(detail.error ?? preview.error)}</p>}
    {preview.data && <div className="review-preview" data-expanded={expanded}>
      <div className="review-preview-actions"><strong>来信正文</strong>
        <button type="button" className="text-button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? <><ChevronUp />收起正文</> : <><ChevronDown />展开正文</>}
        </button>
      </div>
      <p className="mail-body">{preview.data.record.body || '没有可显示的纯文本正文。'}</p>
      {!preview.data.record.body_complete && <small>可在完整会话中下载原邮件。</small>}
    </div>}
    {detail.isPending && <p role="status">正在读取核对资料…</p>}
    {detail.data && <ReviewForm key={row.id} {...props} record={detail.data.record} />}
  </section>
}

function ReviewForm({ row, record, saved }: Props & { record: DiscoveryRecord }) {
  const cache = useQueryClient()
  const [target] = useState(record.target)
  const stale = target.revision !== record.target.revision || target.epoch !== record.target.epoch
    || target.handling_revision !== record.target.handling_revision
  const role = row.message_role === 'automatic' ? 'automatic' : row.message_role === 'delivery_report' ? 'bounce' : null
  const [classification, setClassification] = useState<Classification>(role ?? record.classification ?? (record.bounce_candidate ? 'bounce' : 'ordinary_reply'))
  const [note, setNote] = useState(record.note)
  const [selected, select] = useState(() => record.contacts.find(item => item.id === record.contact_id) ??
    (record.contact_id ? { id: record.contact_id, name: '', company: '', country: '', exact_sender: false } : undefined))
  const contact = selected?.id ?? ''
  const [reason, setReason] = useState('')
  const [proof, setProof] = useState(record.external_sent_id ?? record.sent.find(item => item.reference_match)?.id ?? '')
  const reference = record.sent.find(item => item.id === proof)
  const [search, setSearch] = useState('')
  const [creating, setCreating] = useState(false)
  const [rejecting, setRejecting] = useState(false)
  const keyword = useDeferredValue(search.trim())
  const query: ContactQuery = { keyword, quick_view: '', country: '', stage: '', level: '', customer_type: '', source: '', archive: 'active', sort: 'name', offset: 0 }
  const customers = useQuery({ queryKey: ['contacts', query], enabled: Boolean(keyword),
    queryFn: () => request({ action: 'list_contacts', query }, 'contacts') })
  const matches = keyword ? (customers.data?.rows ?? []).map(item => ({ id: item.id, name: item.display_name, company: item.company_name, country: item.country_region, exact_sender: false })) : record.contacts
  const resolve = (resolution: DiscoveryResolution) =>
    inboxCall({ action: 'resolve_discovery', target, resolution }, 'discovery_saved', 'discovery_duplicates')
  const done = async (result: string) => {
    saved(result)
    await Promise.all(['mail-discovery', 'inbox', 'inbox-record', 'contacts', 'contact', 'mail-drafts', 'mail-draft', 'mail-analytics'].map(key => cache.invalidateQueries({ queryKey: [key] })))
  }
  const mutation = useMutation({
    mutationFn: resolve,
    onSuccess: (result, resolution) => done(resolution.decision === 'confirm_bounce' ? '已关联原发件并记录退信。' : resolution.decision === 'reopen' ? '已重新打开邮件核对。' : result.kind === 'discovery_saved' && result.contact_id ? '已确认客户关联。' : '已保存邮件审核结果。'),
  })
  const [initial] = useState({ note, classification, contact, proof })
  const dirty = note !== initial.note || reason !== '' || classification !== initial.classification ||
    contact !== initial.contact || proof !== initial.proof
  usePendingEdit('来信核对', dirty, mutation.isPending)
  const proposal = record.proposed
  const canCreate = ['business_reply', 'ordinary_reply', 'declined'].includes(classification) && row.message_role === 'correspondence' && !!row.sender
  const bounce = classification === 'bounce' && !rejecting ? record.bounce_candidate : null
  const final = record.state === 'confirmed' || record.state === 'rejected'
  if (final) return <div className="reply-match-guidance"><strong>{record.state === 'confirmed' ? '已确认' : '已拒绝'}</strong>
    {record.classification && <p>{labels[record.classification]}</p>}{record.note && <p className="mail-body">{record.note}</p>}
    <button type="button" className="button" disabled={mutation.isPending || stale} onClick={() => mutation.mutate({ decision: 'reopen' })}>重新核对</button>
    {mutation.isError && <p className="alert error" role="alert">{mailError(mutation.error)}</p>}</div>
  if (stale) return <div className="alert warning" role="status">邮件或建议已变化。请重新打开邮件并核对最新资料。</div>
  const evidence = { classification, note, external_sent_id: proof || null }
  if (creating) return <ContactEditor key={row.id} initialInput={{
    display_name: proposal?.display_name || row.sender.split('@')[0], company_name: proposal?.company_name ?? '',
    country_region: proposal?.country_region ?? '', website_url: proposal?.website_url ?? '',
    main_need: proposal?.business_summary ?? '', notes: proposal?.research_notes ?? '',
    customer_source: '邮件发现', first_contact_channel: '邮件',
    methods: [{ kind: 'email', value: row.sender, label: '来信发件人', is_primary: true, is_verified: false }],
  }} cancel={() => setCreating(false)} submitNew={async (input, fields, confirmed_relationship) => {
    const result = await resolve({ decision: 'confirm', ...evidence, contact_id: null, contact: input, fields, confirmed_relationship })
    if (result.kind === 'discovery_duplicates') return { kind: 'duplicates', matches: result.matches }
    if (!result.contact_id) throw new Error('邮件审核未返回客户编号。')
    return { kind: 'saved', id: result.contact_id }
  }} saved={() => { setCreating(false); void done('已新建客户并关联来信。') }} />
  return <>
    {proposal && <div className="reply-match-guidance"><h4>Agent 提交的客户资料</h4>
      <p>{[proposal.display_name, proposal.company_name, proposal.country_region].filter(Boolean).join(' · ')}</p>
      {proposal.email && <p>建议邮箱 · {proposal.email}</p>}
      {proposal.email && proposal.email.trim().toLowerCase() !== row.sender.trim().toLowerCase() &&
        <div role="status" className="alert warning">建议邮箱与来信发件地址不同，建档前请核对联系人身份。</div>}
      {proposal.business_summary && <p className="mail-body">{proposal.business_summary}</p>}
      {proposal.research_notes && <p className="mail-body">{proposal.research_notes}</p>}
      {proposal.source_urls.length > 0 && <ul>{proposal.source_urls.map(url => <li key={url}>{url}</li>)}</ul>}
    </div>}
    <h4 className="discovery-title"><FileSearch />分类与发件依据</h4>
    <div className="form-grid discovery-classification">
      <Field label="邮件分类"><Select value={classification} disabled={!!role} onChange={event => setClassification(event.target.value as Classification)}>
        {Object.entries(labels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </Select></Field>
      {record.sent.length > 0 && <Field label="外部发件依据"><Select value={proof} onChange={event => setProof(event.target.value)}>
        <option value="">未选择外部发件记录</option>{record.sent.map(item => <option value={item.id} key={item.id}>
          {item.reference_match ? '引用头相符 · ' : '同一收件地址 · '}{dateLabel(item.sent_at)} · {item.subject}{item.conflict ? ' · 邮件标识冲突' : ''}
        </option>)}</Select></Field>}
    </div>
    {reference && <div className="discovery-proof">
      <strong>{reference.reference_match ? '引用头相符' : '同一收件地址'}</strong>
      <span>{dateLabel(reference.sent_at)} · {reference.sent_at_source === 'header' ? '邮件头日期' : '邮箱存档日期'}</span>
      <p>{reference.subject || '（无主题）'}</p>
      <p>{reference.sender || '发件地址未知'} → {reference.recipients.map(recipient => recipient.address).join('、') || '收件地址未知'}</p>
      {reference.conflict && <p className="alert warning">邮件标识存在冲突，请结合原文核实。</p>}
      {!reference.trusted && <p>发件身份未核实，此信头仅供参考。</p>}
    </div>}
    {proof && !reference && <p className="alert warning">原发件依据不在当前列表中，请重新核对。编号 {proof}</p>}
    {classification === 'unsubscribe' && <p className="alert warning">确认后将此发件邮箱加入拒发名单。</p>}
    {canCreate && !rejecting && <>
      <h4 className="discovery-title"><UserRound />客户关联</h4>
      <Field label="查找并关联已有客户"><input type="search" value={search} placeholder="姓名、公司或邮箱" onChange={event => setSearch(event.target.value)} /></Field>
      {keyword && customers.isPending && <p className="muted" role="status">正在查找客户…</p>}
      {keyword && customers.data && !matches.length && <p className="muted">没有匹配的客户，请调整关键词。</p>}
      {matches.length > 0 && <div className="discovery-matches" role="group" aria-label="客户">
        {matches.map(item => <button type="button" key={item.id} aria-pressed={contact === item.id}
          disabled={mutation.isPending || keyword !== search.trim()} onClick={() => select(item)}>
          <span><strong>{item.name}</strong><small>{[item.company, item.country].filter(Boolean).join(' · ')}</small></span>
          <small>{item.exact_sender ? '发件邮箱相符' : keyword ? '搜索结果' : '待核实'}</small>
          {contact === item.id && <Check aria-hidden="true" />}
        </button>)}
      </div>}
      {keyword && customers.data?.has_more && <small className="muted">继续输入以缩小搜索范围。</small>}
      {customers.isError && <p className="alert error" role="alert">{mailError(customers.error)}</p>}
    </>}
    {bounce && <div className="reply-match-guidance"><strong>待核对原发件 · {bounce.status}</strong>
      <p>{dateLabel(bounce.submitted_at)} · {bounce.recipient} · {bounce.subject}</p>
      <p>请核对正文中的发件人、收件人、原主题和拒收原因，填写证据后确认。关联后暂停向该地址发信，可重新核对撤销。</p>
    </div>}
    <Field label={rejecting ? '拒绝原因' : '审核说明与证据'}><textarea rows={2} value={rejecting ? reason : note} maxLength={4000}
      onChange={event => rejecting ? setReason(event.target.value) : setNote(event.target.value)} /></Field>
    {mutation.isError && <p className="alert error" role="alert">{mailError(mutation.error)}</p>}
    <div className="discovery-actions">
      {!rejecting && <div className="discovery-outcome" role="status">
        <strong>{labels[classification]}</strong>
        {dirty && <span className="edit-state">未提交</span>}
        {bounce ? <span>关联原发件，不计为客户回复</span> : canCreate && selected ? <>
          <span>关联至 {selected.name || selected.id}{selected.company && ' · ' + selected.company}</span>
          <button type="button" className="text-button" disabled={mutation.isPending} onClick={() => select(undefined)}>取消选择</button>
        </> : <span>不关联客户</span>}
      </div>}
    <div className="form-footer">
      {record.state === 'pending' && <button type="button" className="button" disabled={mutation.isPending} onClick={() => {
        if (rejecting) mutation.mutate({ decision: 'reject', note: reason })
        else setRejecting(true)
      }}>{rejecting ? '确认拒绝' : '拒绝建议'}</button>}
      {rejecting && <button type="button" className="button" disabled={mutation.isPending} onClick={() => setRejecting(false)}>返回核对</button>}
      {!rejecting && canCreate && <button type="button" className="button" onClick={() => setCreating(true)} disabled={mutation.isPending}><UserRound aria-hidden="true" />从邮件建档</button>}
      {bounce && <button type="button" className="button primary" disabled={mutation.isPending || !note.trim()}
        onClick={() => mutation.mutate({ decision: 'confirm_bounce', job_id: bounce.job_id, note })}>确认退信并关联</button>}
      {!rejecting && !bounce && <button type="button" className="button primary" disabled={mutation.isPending || row.message_role === 'unparsed'}
        onClick={() => mutation.mutate({ decision: 'confirm', ...evidence, contact_id: canCreate ? contact || null : null })}>
        <Link2 aria-hidden="true" />{mutation.isPending ? '正在保存…' : contact && canCreate ? '确认并关联' : '确认分类'}
      </button>}
    </div>
    </div>
  </>
}
