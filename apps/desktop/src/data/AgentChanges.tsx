import { useWorkspaceCommands } from '../ui/workspaceCommands'
import { previewKeys } from '../ui/previewKeys'
import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bot, Check, CircleCheck, ClipboardList, Clock, ShieldCheck, TriangleAlert, UserRound } from 'lucide-react'
import { dateLabel, methodKinds, request, stages, type AgentChange, type MethodKind } from '../crm/api'
import { ConfirmButton, Empty, Pagination, Problem } from '../crm/components'
import { WorkspaceMetrics } from '../ui/WorkspaceMetrics'

const fields: Record<string, string> = {
  stage: '客户阶段', customer_level: '客户等级', primary_language: '沟通语言',
  main_need: '主要采购需求', sample_status: '样品进度', notes: '备注',
  contact_method: '联系渠道', product_interest: '产品兴趣与意向数量',
}
const states: Record<string, string> = { applied: '已写入', pending: '待核对', kept: '保留工作台值', accepted: '已采纳' }
const evidenceLabels = { research: 'Agent 调查', inferred: 'Agent 推断', unverified: '未核实' }
function display(row: AgentChange, value: string) {
  if (!value) return '（空）'
  if (row.field === 'stage') return value === 'sample_in_progress' ? '样品推进中（旧阶段）' : stages[value as keyof typeof stages] ?? value
  if (row.field !== 'contact_method' && row.field !== 'product_interest') return value
  try {
    const detail = JSON.parse(value)
    if (row.field === 'contact_method') {
      return [methodKinds[detail.kind as MethodKind], detail.value, detail.label].filter(Boolean).join(' · ')
    }
    return [detail.product_text, detail.intent_quantity != null ? `意向数量 ${detail.intent_quantity}${detail.quantity_is_estimate ? '（估计）' : ''}` : null,
      detail.type === 'correct_product_interest' && detail.requirement === '' ? '清空采购需求' : detail.requirement,
      detail.type === 'correct_product_interest' && detail.intent_quantity == null && detail.quantity_is_estimate != null
        ? (detail.quantity_is_estimate ? '标记数量为估计值' : '标记数量为确认值') : null,
    ].filter(Boolean).join(' · ')
  } catch {
    return value
  }
}

type Scope = '' | 'pending' | 'applied' | 'conflict'

export type ChangePosition = { scope: Scope; offset: number; selection: string; search: string }
type ChangeTarget = 'contact' | 'changes' | 'request'
export type VisitChange = (kind: ChangeTarget, row: AgentChange, position: ChangePosition) => void

export function AgentChanges({ visit, initial, openAudit }: { visit: VisitChange; initial?: ChangePosition; openAudit: () => void }) {
  const [scope, setScope] = useState<Scope>(initial?.scope ?? '')
  const [offset, setOffset] = useState(initial?.offset ?? 0)
  const [selection, setSelection] = useState(initial?.selection ?? '')
  const [search, setSearch] = useState(initial?.search ?? '')
  const [notice, setNotice] = useState('')
  const list = useRef<HTMLTableElement>(null)
  const detail = useRef<HTMLElement>(null)
  const restore = useRef(initial?.selection)
  const rows = useQuery({ queryKey: ['audit','agent-changes',scope,offset],
    queryFn: () => request({ action: 'list_agent_changes', pending: false, scope, offset }, 'agent_changes') })
  const term = search.trim().toLowerCase()
  const visible = (rows.data?.rows ?? []).filter(item => !term ||
    [item.contact_name, item.request_id, fields[item.field] ?? item.field, display(item, item.proposed_value)]
      .some(value => value.toLowerCase().includes(term)))
  const row = selection ? visible.find(item => item.id === selection) : visible[0]
  const index = row ? visible.indexOf(row) : -1
  function focusDetail() {
    detail.current?.focus({ preventScroll: true })
    detail.current?.scrollIntoView({ block: 'start' })
  }
  function focusList() {
    list.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus()
  }
  useEffect(() => {
    if (!restore.current || !rows.data) return
    if (selection === restore.current) focusList()
    restore.current = undefined
  }, [rows.data, selection])
  function pick(id: string) { setSelection(id); setNotice('') }
  function select(next: Scope) { setScope(next); setOffset(0); pick(''); setSearch('') }
  function step(delta: number) {
    const next = visible[index + delta]
    if (!next) return
    pick(next.id)
    requestAnimationFrame(() => {
      const table = list.current
      const button = table?.querySelector<HTMLElement>('[aria-pressed="true"]')
      const box = table?.parentElement
      if (button && box && box.scrollHeight > box.clientHeight) {
        box.scrollTop += button.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight / 2
      }
    })
  }
  return <section className="agent-change-workspace" aria-label="Agent 数据变更">
    <div className="section-heading"><div><h2>Agent 数据变更与冲突</h2><p className="muted">核对客户资料的原值、当前值和 Agent 建议。</p></div>
      <button className="button" onClick={openAudit}><ClipboardList aria-hidden="true" />查看操作审计</button></div>
    {rows.data && <WorkspaceMetrics label="Agent 字段变更分类" active={scope} select={select} items={[
      { id: '', label: '全部变更', count: rows.data.total, icon: Bot, tone: 'teal' },
      { id: 'applied', label: 'Agent 已写入', count: rows.data.applied, icon: CircleCheck, tone: 'blue' },
      { id: 'pending', label: '待人工核对', count: rows.data.pending, icon: Clock, tone: 'orange' },
      { id: 'conflict', label: '字段冲突', count: rows.data.conflicts, icon: TriangleAlert, tone: 'violet' },
    ] as const} />}
    {notice && <p className="review-notice" role="status">{notice}</p>}
    {rows.isError && <Problem error={rows.error} />}
    {rows.isPending && <Empty>正在读取变更记录…</Empty>}
    {rows.data?.rows.length === 0 && <Empty>当前没有此类字段变更。</Empty>}
    {rows.data && <div className="agent-change-layout" data-selected={!!row}>
      <section className="panel agent-change-list">
        <div className="change-tools">
          <h3>客户字段变更</h3><small>本页 {visible.length} / {rows.data.rows.length}</small>
          {row && <button type="button" className="text-button" onClick={focusDetail}>定位核对区 ↓</button>}
          <input type="search" aria-label="查找本页字段变更" placeholder="本页客户、字段、建议值或请求编号" value={search}
            onChange={e => { setSearch(e.target.value); pick('') }} />
          {search && <button type="button" className="text-button" onClick={() => { setSearch(''); pick('') }}>清除查找</button>}
        </div>
        {!!visible.length && <div className="table-wrap"><table ref={list} onKeyDown={previewKeys} aria-label="Agent 字段变更记录">
          <thead><tr><th>客户</th><th>字段与建议</th><th>状态</th><th>记录时间</th></tr></thead>
          <tbody>{visible.map(item => <tr key={item.id} data-selected={row?.id === item.id}>
            <td><button type="button" data-preview="" className="text-button" aria-pressed={row?.id === item.id} onClick={() => pick(item.id)}
              onKeyDown={e => {
                if (e.key === 'Enter') { e.preventDefault(); pick(item.id); requestAnimationFrame(focusDetail) }
              }}><Bot aria-hidden="true" />{item.contact_name}</button></td>
            <td>{fields[item.field] ?? item.field}<small className="change-proposal">{display(item, item.proposed_value)}</small></td>
            <td><ChangeBadge row={item} /></td><td>{dateLabel(item.created_at)}</td>
          </tr>)}</tbody></table></div>}
        {search && !visible.length && <Empty>本页没有匹配项，可清除查找或翻页。</Empty>}
        {selection && !row && !!visible.length && <p role="status">原变更不在本页，请重新选择。</p>}
        <Pagination offset={offset} more={rows.data.has_more} change={next => { setOffset(next); pick('') }} />
      </section>
      {row && <section className="panel agent-change-detail" ref={detail} tabIndex={-1} aria-label="变更核对">
        <nav className="review-nav" aria-label="本页核对导航">
          <button type="button" className="text-button" onClick={focusList}>返回列表 ↑</button>
          <span role="status">本页 {index + 1} / {visible.length}</span>
          <button type="button" className="button" disabled={index === 0} onClick={() => step(-1)}>上一条</button>
          <button type="button" className="button" disabled={index + 1 === visible.length} onClick={() => step(1)}>下一条</button>
        </nav>
        <ChangeDetail key={row.id} row={row} open={kind => visit(kind, row, { scope, offset, search, selection: row.id })}
          group={() => { setSearch(row.request_id); pick(row.id) }} changed={accept => {
            setNotice(accept ? '已采纳 Agent 建议。' : '已保留工作台当前值。')
            if (scope === 'pending' || scope === 'conflict') {
              setSelection('')
              if (rows.data?.rows.length === 1 && offset) setOffset(offset - 20)
            }
          }} />
      </section>}
    </div>}
  </section>
}

function ChangeBadge({ row }: { row: AgentChange }) {
  return <span className="review-badge" data-change-state={row.conflict ? 'conflict' : row.state}>
    {row.conflict ? '字段冲突' : states[row.state] ?? row.state}
  </span>
}

function ChangeDetail({ row, open, group, changed }: { row: AgentChange; open: (kind: ChangeTarget) => void; group: () => void; changed: (accept: boolean) => void }) {
  const cache = useQueryClient()
  const resolve = useMutation({
    mutationFn: (accept: boolean) => request({ action: 'resolve_agent_change', id: row.id, accept }, 'saved'),
    onSuccess: (_, accept) => {
      changed(accept)
      return Promise.all(['audit','contacts','contact','contact-history'].map(key => cache.invalidateQueries({ queryKey: [key] })))
    },
    onError: () => cache.invalidateQueries({ queryKey: ['audit'] }),
  })
  useWorkspaceCommands(resolve.isPending ? undefined : {
    title: row.contact_name + ' · ' + (fields[row.field] ?? row.field),
    actions: [
      { label: '查看客户', run: () => open('contact') },
      { label: '客户变更历史', run: () => open('changes') },
      ...(row.request_id ? [
        { label: '查找 MCP 请求', run: () => open('request') },
        { label: '在本页查找此编号', run: group },
      ] : []),
    ],
  })
  return <>
    <div className="section-heading"><h3>{fields[row.field] ?? row.field}</h3><ChangeBadge row={row} /></div>
    <p className="muted">{row.contact_name}</p>
    {row.conflict && <p className="alert warning" role="status">建议提出后字段已有修改，请先核对当前值。此处不能直接采纳。</p>}
    <div className="agent-change-values">
      <article data-version="previous"><h3><Clock aria-hidden="true" />记录时的工作台值</h3><p className="long-text">{display(row,row.previous_value)}</p></article>
      <article data-version="current"><h3><UserRound aria-hidden="true" />工作台当前值</h3><p className="long-text">{display(row,row.current_value)}</p></article>
      <article data-version="proposed"><h3><Bot aria-hidden="true" />{row.state === 'applied' ? 'Agent 写入值' : 'Agent 建议值'}</h3><p className="long-text">{display(row,row.proposed_value)}</p></article>
    </div>
    <dl className="review-properties agent-change-origin">
      <div><dt>信息来源</dt><dd>{row.evidence_kind ? evidenceLabels[row.evidence_kind] : 'Agent · 未记录来源类型'}</dd></div>
      {row.evidence_url && <div><dt>来源网址</dt><dd>{row.evidence_url}</dd></div>}
      {row.evidence_note && <div><dt>来源说明</dt><dd className="long-text">{row.evidence_note}</dd></div>}
      <div><dt>MCP 请求</dt><dd><code>{row.request_id}</code></dd></div><div><dt>记录时间</dt><dd>{dateLabel(row.created_at)}</dd></div>
    </dl>
    <div className="change-actions">
      <button type="button" className="button" onClick={() => open('contact')}><UserRound aria-hidden="true" />查看客户</button>
      <button type="button" className="button" onClick={() => open('changes')}>客户变更历史</button>
      {row.request_id && <>
        <button type="button" className="button" onClick={() => open('request')}>查找 MCP 请求</button>
        <button type="button" className="text-button" onClick={group}>在本页查找此编号</button>
      </>}
    </div>
    {row.state === 'pending' && <>
      {row.archived && <p className="muted">此客户已归档。可保留当前值并结束核对。</p>}
      <div className="form-footer">
        <button className="button" disabled={resolve.isPending} onClick={() => resolve.mutate(false)}><ShieldCheck aria-hidden="true" />保留当前值</button>
        <ConfirmButton primary label="用 Agent 建议值更新此字段？" disabled={row.conflict || row.archived || resolve.isPending}
          onConfirm={() => resolve.mutate(true)}><Check aria-hidden="true" />采纳建议</ConfirmButton>
      </div>
    </>}
    {resolve.isError && <Problem error={resolve.error} />}
  </>
}
