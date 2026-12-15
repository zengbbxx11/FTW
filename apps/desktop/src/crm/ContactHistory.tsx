import { useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { dateLabel, findState, request, sourceLabel, stages } from './api'
import type { StateOption } from './api'
import { Empty, Pagination, Problem } from './components'
import { useCustomerFields } from './Fields'
import type { CustomField, FieldValue } from './fieldTypes'

import { previewKeys } from '../ui/previewKeys'
import './contact-history.css'

const labels: Record<string, string> = {
  display_name: '客户名称', company_name: '公司', country_region: '国家或地区',
  stage: '客户阶段', customer_level: '客户等级', primary_language: '主要语言',
  customer_type: '客户类型', customer_source: '客户来源', first_contact_channel: '首次沟通渠道',
  bulk_order_status: '批量订单状态', is_priority: '重点客户', main_need: '主要需求', sample_status: '样品状态', notes: '备注', archived_at: '归档时间',
}

function display(field: string, value: string | number | null, catalog: StateOption[]) {
  if (value === null || value === '') return '—'
  if (field === 'stage' && value === 'sample_in_progress') return '样品推进中（旧阶段）'
  if (field === 'stage' && typeof value === 'string') return stages[value as keyof typeof stages] ?? value
  if (typeof value === 'string') return findState(catalog, field, value)?.label ?? value
  return field === 'archived_at' && typeof value === 'number' ? dateLabel(value) : String(value)
}

function customValue(value: FieldValue | null, field: CustomField | undefined) {
  if (value === null) return '—'
  const label = (id: string) => field?.options.find(option => option.id === id)?.label ?? id
  if (value.type === 'multi_select') return value.value.map(label).join('、')
  if (value.type === 'single_select') return label(value.value)
  if (value.type === 'checkbox') return value.value ? '是' : '否'
  return String(value.value)
}

type Entry = {
  key: string; actor: string; source: string; time: number; revision: number; task?: string | null
  fields: { name: string; before: string; after: string }[]
}
type Cursor = { offset: number; search: string; source: string; selection: string }
const start: Cursor = { offset: 0, search: '', source: '', selection: '' }

export function ContactHistory({ id }: { id: string }) {
  const [custom, setCustom] = useState(false)
  const [builtIn, setBuiltIn] = useState(start)
  const [extra, setExtra] = useState(start)
  const cursor = custom ? extra : builtIn
  const set = custom ? setExtra : setBuiltIn
  const { search, source, offset, selection } = cursor
  const list = useRef<HTMLDivElement>(null)
  const detail = useRef<HTMLElement>(null)
  const catalog = useQuery({ queryKey: ['crm-states'], queryFn: () => request({ action: 'state_catalog' }, 'state_catalog'), staleTime: Infinity, enabled: !custom })
  const definitions = useCustomerFields(true, custom)
  const defaults = useQuery({ queryKey: ['contact-history', id, builtIn.offset], enabled: !custom,
    queryFn: () => request({ action: 'contact_history', id, offset: builtIn.offset }, 'contact_history') })
  const changes = useQuery({ queryKey: ['contact-history', id, 'custom', extra.offset], enabled: custom,
    queryFn: () => request({ action: 'custom_field_history', id, offset: extra.offset }, 'custom_field_history') })
  const query = custom ? changes : defaults
  const entries: Entry[] = custom ? (changes.data?.rows ?? []).map(row => {
    const field = definitions.data?.fields.find(field => field.id === row.field_id)
    return { key: row.revision + ':' + row.field_id, time: row.occurred_at, source: row.source, revision: row.revision,
      actor: row.source === 'manual' ? '工作台用户' : row.actor_name, task: row.task_id,
      fields: [{ name: row.field_name, before: customValue(row.before, field), after: customValue(row.after, field) }] }
  }) : (defaults.data?.rows ?? []).map(row => ({
    key: String(row.revision), time: row.occurred_at, source: row.source, revision: row.revision,
    actor: row.source === 'manual' ? '工作台用户' : row.actor_name,
    fields: row.fields.map(item => ({
      name: labels[item.field] ?? item.field,
      before: display(item.field, item.before, catalog.data?.options ?? []),
      after: display(item.field, item.after, catalog.data?.options ?? []),
    })),
  }))
  const term = search.trim().toLowerCase()
  const visible = entries.filter(row => (!source || row.source === source) && (!term ||
    [row.actor, row.task, String(row.revision), ...row.fields.flatMap(item => [item.name, item.before, item.after])]
      .some(value => value?.toLowerCase().includes(term))))
  const current = selection ? visible.find(row => row.key === selection) : visible[0]
  const position = current ? visible.indexOf(current) : -1
  function focusDetail() {
    detail.current?.focus({ preventScroll: true })
    detail.current?.scrollIntoView({ block: 'start' })
  }
  function focusList() {
    list.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus()
  }
  function pick(key: string) {
    set({ ...cursor, selection: key })
    if (detail.current) detail.current.scrollTop = 0
  }
  function step(delta: number) {
    const next = visible[position + delta]
    if (!next) return
    pick(next.key)
    requestAnimationFrame(() => {
      const box = list.current
      const row = box?.querySelector<HTMLElement>('[aria-pressed="true"]')
      if (row && box) box.scrollTop += row.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight / 2 + row.offsetHeight / 2
    })
  }
  return <section className="panel contact-history">
    <header><h2>变更历史</h2>
      <div className="row-actions">
        <button type="button" className="button" aria-pressed={!custom} onClick={() => setCustom(false)}>内置字段</button>
        <button type="button" className="button" aria-pressed={custom} onClick={() => setCustom(true)}>自定义字段记录</button>
      </div>
    </header>
    <div className="revision-tools">
      <div role="group" aria-label="本页变更来源">
        {['', 'manual', 'agent', 'system'].map(key => <button type="button" key={key} aria-pressed={source === key}
          onClick={() => set({ ...cursor, source: key, selection: '' })}>{key ? sourceLabel(key) : '全部来源'}</button>)}
      </div>
      <input type="search" aria-label="查找本页变更" placeholder="查找本页字段、前后值、操作者或编号"
        value={search} onChange={e => set({ ...cursor, search: e.target.value, selection: '' })} />
      {(search || source) && <button className="text-button" type="button" onClick={() => set({ ...start, offset })}>清除本页筛选</button>}
    </div>
    {query.isError && <Problem error={query.error} />}
    {query.isPending && <Empty>正在读取客户变更…</Empty>}
    {query.data && <>
      <div className="revision-layout">
        <section aria-label="变更记录列表">
          <div className="revision-index"><span>本页 {visible.length} / {entries.length} 条</span>
            {current && <button type="button" className="text-button" onClick={focusDetail}>定位字段对照 ↓</button>}
          </div>
          {!visible.length && <Empty>{search || source ? '本页没有匹配项，可清除筛选或翻页。' : '本页没有已记录的字段变更。'}</Empty>}
          <div ref={list} className="revision-list" onKeyDown={previewKeys}>
            {visible.map(row => <button type="button" key={row.key} data-preview="" aria-pressed={current === row}
              onClick={() => pick(row.key)} onKeyDown={e => {
                if (e.key === 'Enter') { e.preventDefault(); pick(row.key); requestAnimationFrame(focusDetail) }
              }}>
              <span><b data-source={row.source}>{sourceLabel(row.source)}</b>版本 {row.revision}<time>{dateLabel(row.time)}</time></span>
              <strong>{row.fields.map(field => field.name).join('、') || '未记录字段明细'}</strong>
            </button>)}
          </div>
          <Pagination offset={offset} more={query.data.has_more} change={next => set({ ...cursor, offset: next, selection: '' })} />
        </section>
        {current ? <article className="revision-detail" ref={detail} tabIndex={-1} aria-label="字段对照">
          <nav aria-label="本页变更导航">
            <button type="button" className="text-button" onClick={focusList}>返回记录 ↑</button>
            <span role="status">{position + 1} / {visible.length}</span>
            <button type="button" className="button" disabled={position === 0} onClick={() => step(-1)}>上一条</button>
            <button type="button" className="button" disabled={position + 1 === visible.length} onClick={() => step(1)}>下一条</button>
          </nav>
          <h3>版本 {current.revision} · {current.fields.length} 项字段</h3>
          <p>{current.actor || sourceLabel(current.source)} · {dateLabel(current.time)}</p>
          {current.task && <p>任务 ID <code>{current.task}</code></p>}
          {current.fields.map(field => <section key={field.name} className="revision-field">
            <h4>{field.name}</h4>
            <div><div><small>原值</small><p>{field.before}</p></div>
              <div><small>新值</small><p>{field.after}</p></div></div>
          </section>)}
        </article> : visible.length > 0 && <p role="status">原记录已不在本页，请重新选择。</p>}
      </div>
    </>}
  </section>
}
