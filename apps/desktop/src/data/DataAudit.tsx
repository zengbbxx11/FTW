import {entities,operations} from './auditLabels'
import { previewKeys } from '../ui/previewKeys'
import { Select } from '../ui/Select'
import { useDeferredValue, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, ClipboardList, Funnel, Search } from 'lucide-react'
import { dateLabel } from '../crm/api'
import { Empty, Pagination } from '../crm/components'
import { DataError } from './DataError'
import { OpsTag } from './OpsUI'
import { send, type AuditEntry, type AuditFilter, type AuditTarget } from './api'

const initial: AuditFilter = { source: '', entity: '', days: 0, keyword: '' }
const sources: Record<string, string> = { manual: '人工', agent: 'Agent / MCP', system: '系统' }

function operation(row: AuditEntry) {
  if (row.entity === 'backup' && row.operation === 'create') return '创建本地备份'
  return operations[row.operation] ?? row.operation
}

function useAudit(filter: AuditFilter, offset: number) {
  return useQuery({ queryKey: ['audit', 'workspace', filter, offset], queryFn: () => send({ action: 'audit_workspace', offset, ...filter }, 'audit_workspace') })
}

export function RecentAudit({ open }: { open: (id?: string) => void }) {
  const query = useAudit(initial, 0)
  return <section className="panel ops-table data-recent-audit" aria-label="近期操作审计">
    <div className="section-heading"><h2>操作审计记录</h2><button type="button" className="button" onClick={() => open()}><Funnel aria-hidden="true" />筛选审计</button></div>
    {query.isError && <DataError error={query.error} />}
    {query.isPending && <Empty>正在读取操作记录…</Empty>}
    {query.data && <AuditTable rows={query.data.rows.slice(0, 5)} pick={open} />}
  </section>
}

export function AuditWorkspace({ open, initialId }: { initialId?: string; open: (target: AuditTarget) => void }) {
  const [filter, setFilter] = useState(initial)
  const [offset, setOffset] = useState(0)
  const [selected, setSelected] = useState(initialId ?? '')
  const [origin, setOrigin] = useState<{ filter: AuditFilter; offset: number; selected: string } | null>(null)
  const deferred = useDeferredValue(filter.keyword.trim())
  const query = useAudit({ ...filter, keyword: deferred }, offset)
  const current = query.data?.rows.find(row => row.id === selected) ?? query.data?.rows[0]
  function change(patch: Partial<AuditFilter>) {
    setFilter(old => ({ ...old, ...patch })); setOffset(0); setSelected('')
  }
  function trace(keyword: string, entity = '') {
    setOrigin(previous => previous ?? { filter, offset, selected: current?.id ?? '' })
    change({ ...initial, keyword, entity })
  }

  return <>
    {origin && <div className="audit-return" role="status">
      <span>正在追查关联操作 · 编号按关键词匹配</span>
      <button type="button" className="button" onClick={() => {
        setFilter(origin.filter)
        setOffset(origin.offset)
        setSelected(origin.selected)
        setOrigin(null)
      }}>返回原筛选</button>
    </div>}
    <div className="panel ops-controls data-audit-filters">
      <label className="followup-search"><Search aria-hidden="true" /><input type="search" maxLength={160} aria-label="搜索审计记录"
        placeholder="记录名称、编号、来源或操作代码" value={filter.keyword} onChange={event => change({ keyword: event.target.value })} /></label>
      <div className="row-actions"><Select aria-label="审计来源" value={filter.source} onChange={event => change({ source: event.target.value })}>
        <option value="">全部来源</option>{Object.entries(sources).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
      </Select><Select aria-label="审计对象类型" value={filter.entity} onChange={event => change({ entity: event.target.value })}>
        <option value="">全部对象</option>{(query.data?.entities ?? (filter.entity ? [filter.entity] : [])).map(key => <option key={key} value={key}>{entities[key] ?? key}</option>)}
      </Select><Select aria-label="审计时间范围" value={filter.days} onChange={event => change({ days: Number(event.target.value) })}>
        <option value="0">全部日期</option>{[7,30,90].map(days => <option key={days} value={days}>最近 {days} 天</option>)}
      </Select><button type="button" className="button" disabled={!filter.source && !filter.entity && !filter.keyword && !filter.days} onClick={() => change(initial)}>清除筛选</button></div>
    </div>
    <div className="ops-split data-audit-grid" data-selected={Boolean(current)}>
      <section className="panel ops-table"><div className="section-heading"><h2>操作记录</h2></div>
        {query.isPending && <Empty>正在读取审计…</Empty>}
        {query.isError && <DataError error={query.error} />}
        {query.data && <><AuditTable rows={query.data.rows} current={current?.id} pick={setSelected} />
          <Pagination offset={offset} pageSize={20} more={query.data.has_more} change={next => { setOffset(next); setSelected('') }} /></>}
      </section>
      {current && <section className="panel ops-detail data-audit-detail" aria-label="审计详情">
        <div className="section-heading"><h2><ClipboardList aria-hidden="true" />审计详情</h2><SourceTag source={current.source} /></div>
        <h3>{operation(current)}</h3>
        <dl className="review-properties"><div><dt>操作时间</dt><dd>{dateLabel(current.occurred_at)}</dd></div>
          <div><dt>操作者</dt><dd>{current.actor_name ?? current.actor}</dd></div><div><dt>对象类型</dt><dd>{entities[current.entity] ?? current.entity}</dd></div>
          {current.task_id && <div><dt>任务或请求编号</dt><dd>{current.task_id}</dd></div>}
          {current.label && <div><dt>关联记录</dt><dd>{current.label}</dd></div>}
          <div><dt>对象编号</dt><dd><code>{current.entity_id}</code></dd></div>
          <div><dt>操作代码</dt><dd><code>{current.operation}</code></dd></div></dl>
        <div className="row-actions audit-trace">
          {current.task_id && current.task_id.length <= 160 &&
            <button type="button" className="button" onClick={() => trace(current.task_id!)}><Search />按任务编号检索</button>}
          {current.entity_id && current.entity_id.length <= 160 &&
            <button type="button" className="button" onClick={() => trace(current.entity_id, current.entity)}><Search />按对象编号检索</button>}
        </div>
        {current.target && <button type="button" className="button primary" onClick={() => open(current.target!)}><ArrowRight aria-hidden="true" />打开关联记录</button>}
      </section>}
    </div>
  </>
}

function SourceTag({ source }: { source: string }) {
  return <OpsTag tone={source === 'agent' ? 'purple' : source === 'manual' ? 'teal' : 'gray'}>{sources[source] ?? source}</OpsTag>
}

function AuditTable({ rows, current, pick }: { rows: AuditEntry[]; current?: string; pick?: (id: string) => void }) {
  if (!rows.length) return <Empty>没有符合条件的审计记录。</Empty>
  return <div className="table-wrap"><table onKeyDown={current ? previewKeys : undefined} aria-label="操作审计记录"><thead><tr><th>时间</th><th>来源</th><th>操作</th><th>关联记录</th></tr></thead>
    <tbody>{rows.map(row => <tr key={row.id} data-selected={row.id === current}>
      <td>{dateLabel(row.occurred_at)}</td><td><SourceTag source={row.source} /></td>
      <td>{pick ? <button type="button" className="text-button" data-preview="" aria-pressed={current ? row.id === current : undefined} onClick={() => pick(row.id)}>{operation(row)}</button> : <strong>{operation(row)}</strong>}</td>
      <td>{row.label || (row.entity === 'backup' ? row.entity_id : entities[row.entity] ?? row.entity)}</td>
    </tr>)}</tbody>
  </table></div>
}
