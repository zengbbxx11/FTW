import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Select } from '../ui/Select'
import { colorStyle } from '../ui/colors'
import { PAGE_SIZE, request, shortDate, stages, type ContactQuery, type ContactRow } from './api'
import { Empty, Pagination, Problem } from './components'
import { CustomerLevel } from './CustomerLevel'
import { useStateCatalog } from './contactState'
import { CustomerIcon } from './CustomerIcon'
import { targetFor } from './CustomerTable'
import type { AvailableColumn } from './viewTypes'
import './contact-board.css'

type Lane = { id: string | null; label: string; color?: string; archived?: boolean }
type Drag = { row: ContactRow; from: Lane }
type Navigation = { open: (id: string) => void; preview: (id: string) => void }
type BoardProps = Navigation & { query: ContactQuery; group: string; available: AvailableColumn[]; active: string | null }

function visitLane(column: HTMLElement, index = 0) {
  const cards = column.querySelectorAll<HTMLButtonElement>('.stage-name')
  const target = cards[Math.min(index, cards.length - 1)] ?? column.querySelector('h2')
  target?.focus({ preventScroll: true })
  column.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  target?.closest('article')?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
}

function navigate(event: KeyboardEvent<HTMLElement>, index: number) {
  const column = event.currentTarget.closest<HTMLElement>('.stage-column')
  if (!column) return
  const sibling = event.key === 'ArrowLeft' ? column.previousElementSibling : column.nextElementSibling
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault()
    if (sibling instanceof HTMLElement) visitLane(sibling, index)
  } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    event.preventDefault()
    visitLane(column, Math.max(0, index + (event.key === 'ArrowUp' ? -1 : 1)))
  }
}

export default function ContactBoard({ query, group, available, active, open, preview }: BoardProps) {
  const [drag, setDrag] = useState<Drag | null>(null)
  const board = useRef<HTMLDivElement>(null)
  const cache = useQueryClient()
  const custom = available.find(column => column.id === group)?.custom
  const lanes: Lane[] = group === 'stage'
    ? Object.entries(stages).filter(([stage]) => !query.stage || stage === query.stage).map(([id, label]) => ({ id, label }))
    : [...(custom?.options.map(option => ({ id: option.id, label: option.label + (option.archived ? '（已归档）' : ''),
      color: option.color, archived: option.archived })) ?? []), { id: null, label: '未设置' }]
  const choices = lanes.filter(lane => !lane.archived)
  const move = useMutation({
    mutationFn: async ({ row, to }: Drag & { to: Lane }) => {
      if (group === 'stage') return request({ action: 'update_cells', targets: [targetFor(row)], field: 'stage', value: to.id! }, 'cells_updated')
      return request({ action: 'patch_field_values', patch: { contact_id: row.id, expected_revision: row.record_revision,
        expected_epoch: row.data_epoch, entries: [{ field_id: group, value: to.id ? { type: 'single_select', value: to.id } : null }] } }, 'saved')
    },
    onSuccess: () => Promise.all(['contacts', 'contact', 'contact-fields'].map(key => cache.invalidateQueries({ queryKey: [key] }))),
  })
  const change = move.variables
  const sourceIndex = lanes.findIndex(lane => lane.id === change?.from.id)
  useEffect(() => {
    if (!move.isSuccess || !change) return
    const frame = requestAnimationFrame(() => {
      const root = board.current
      if (!root?.getClientRects().length || document.activeElement !== document.body) return
      const card = root.querySelector<HTMLElement>('[data-customer-id="' + CSS.escape(change.row.id) + '"]')
      const target = card?.querySelector('button.stage-name') ?? root.children[sourceIndex]?.querySelector('h2')
      if (target instanceof HTMLElement) {
        target.focus({ preventScroll: true })
        const visible = card ?? target
        visible.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [move.isSuccess, change, sourceIndex])
  if (group !== 'stage' && !custom) return <Empty>此看板的分组字段已归档，请选择另一个字段。</Empty>
  return <>
    <div className="board-tools">
      <span><CustomerIcon name="board" />{custom?.name ?? '客户阶段'} · {lanes.length} 列</span>
      <Select aria-label="定位看板分组" value="" onChange={event => {
        const lane = board.current?.children[Number(event.target.value)]
        if (lane instanceof HTMLElement) visitLane(lane)
      }}>
        <option value="" disabled>跳转到分组</option>
        {lanes.map((lane, index) => <option key={lane.id ?? 'unset'} value={String(index)}>{lane.label}</option>)}
      </Select>
      {change && (move.isSuccess || move.isPending) ? <span role="status">
        {move.isPending ? '正在移动' : '已移动'} {change.row.display_name} · {change.from.label} → {change.to.label}
      </span> : <small>姓名上用方向键浏览，PgUp / PgDn 翻列内页，回车打开档案</small>}
    </div>
    {move.isError && <Problem error={move.error} />}
    <div ref={board} className="stage-board" role="region" aria-label="客户看板">
      {lanes.map(lane => <BoardColumn key={lane.id ?? 'unset'} lane={lane} query={query} group={group} active={active}
        open={open} preview={preview} choices={choices} drag={drag} setDrag={setDrag} pending={move.isPending}
        move={(row, from, to) => {
          if (!move.isPending && from.id !== to.id && !to.archived && row.archived_at === null) move.mutate({ row, from, to })
        }} />)}
    </div>
  </>
}

function BoardColumn({ query, group, active, lane, open, preview, choices, move, drag, setDrag, pending }: Omit<BoardProps, 'available'> & {
  lane: Lane; choices: Lane[]; move: (row: ContactRow, from: Lane, to: Lane) => void
  drag: Drag | null; setDrag: (drag: Drag | null) => void; pending: boolean
}) {
  const [offset, setOffset] = useState(0)
  const [over, setOver] = useState(false)
  const column = useRef<HTMLElement>(null)
  const focusAfterPage = useRef<number | null>(null)
  const filters: ContactQuery = { ...query, group: [group, lane.id], offset, page_size: PAGE_SIZE, custom_columns: [] }
  const catalog = useStateCatalog()
  const result = useQuery({ queryKey: ['contacts', filters], queryFn: () => request({ action: 'list_contacts', query: filters }, 'contacts') })
  const rows = result.data?.rows ?? []
  function turnPage(next: number, index = 0) {
    if (next < 0 || next === offset || (next > offset && !result.data?.has_more)) return
    focusAfterPage.current = index
    column.current?.querySelector('h2')?.focus({ preventScroll: true })
    setOffset(next)
  }
  function browse(event: KeyboardEvent<HTMLElement>, index: number) {
    if (event.altKey || event.ctrlKey || event.shiftKey || event.metaKey) return
    if (event.key === 'PageDown' || event.key === 'PageUp') {
      event.preventDefault()
      turnPage(offset + (event.key === 'PageDown' ? PAGE_SIZE : -PAGE_SIZE), Math.max(index, 0))
    } else navigate(event, index)
  }
  useEffect(() => {
    const element = column.current
    if (result.isPending || !element) return
    if (!result.isFetching && !result.isError && !rows.length && offset > 0 && !result.data?.has_more) {
      setOffset(current => Math.max(0, current - PAGE_SIZE))
      return
    }
    if (focusAfterPage.current !== null && element.querySelector('h2') === document.activeElement) {
      visitLane(element, focusAfterPage.current)
    }
    focusAfterPage.current = null
  }, [offset, result.isPending, result.isFetching, result.isError, result.data, rows.length])
  const accepts = drag && !pending && !lane.archived && drag.from.id !== lane.id
  const colors = Object.fromEntries(choices.filter(item => item.id && item.color).map(item => [item.id!, item.color!]))
  return <section className="stage-column" ref={column} aria-label={lane.label} data-drop={!!accepts && over}
    onDragOver={event => { if (accepts) { event.preventDefault(); setOver(true) } }}
    onDragLeave={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setOver(false) }}
    onDrop={event => {
      setOver(false)
      if (!accepts || !drag) return
      event.preventDefault()
      setDrag(null)
      if (event.dataTransfer.getData('application/x-ftw-contact') === drag.row.id) move(drag.row, drag.from, lane)
    }}>
    <h2 tabIndex={-1} onKeyDown={event => browse(event, -1)}>{group === 'stage' && lane.id ? <span className="stage-tag" data-stage={lane.id}>{lane.label}</span>
      : lane.color ? <span className="custom-field-value" style={colorStyle(lane.color)}>{lane.label}</span> : lane.label}
      {result.data && <small>{rows.length ? (offset + 1) + '–' + (offset + rows.length) : '本页 0'}{result.data.has_more && ' · 还有更多'}</small>}
    </h2>
    <div className="stage-stack" key={offset}>
      {result.isError && <Problem error={result.error} />}
      {result.isPending && <small>正在读取…</small>}
      {result.data && !rows.length && <small>{offset ? '本页已空，正在返回上一页…' : '暂无客户'}</small>}
      {rows.map((row, index) => <article className="stage-card" key={row.id} data-active={active === row.id} data-customer-id={row.id}
        draggable={!pending && row.archived_at === null}
        onDragStart={event => { setDrag({ row, from: lane }); event.dataTransfer.setData('application/x-ftw-contact', row.id) }}
        onDragEnd={() => setDrag(null)}>
        <div className="stage-identity">
          {row.is_priority && <span title="重点客户" role="img" aria-label="重点客户"><CustomerIcon name="star" /></span>}
          <button type="button" className="stage-name" onClick={() => open(row.id)} onKeyDown={event => browse(event, index)}>{row.display_name}</button>
          <button type="button" className="stage-card-preview" onClick={() => preview(row.id)} aria-label={'快速查看 ' + row.display_name}><CustomerIcon name="contact" />快览</button>
        </div>
        <p>{[row.company_name, row.country_region].filter(Boolean).join(' · ') || '公司与地区待补充'}</p>
        {row.primary_interest && <p className="stage-product"><CustomerIcon name="box" />{row.primary_interest}</p>}
        <div className="stage-meta">
          <CustomerLevel value={row.customer_level} catalog={catalog} />
          {group !== 'stage' && <span className="stage-tag" data-stage={row.stage}>{stages[row.stage]}</span>}
          <small>{row.last_contact_at === null ? '暂无联系时间' : '最近联系 ' + shortDate(row.last_contact_at)}</small>
        </div>
        {row.archived_at === null ? <Select statusField={group === 'stage' ? 'stage' : undefined} optionColors={colors}
          disabled={pending} aria-label={'移动客户 ' + row.display_name} value={lane.id ?? ''}
          onChange={event => {
            const to = choices.find(item => (item.id ?? '') === event.target.value)
            if (to) move(row, lane, to)
          }}>
          {lane.archived && <option value={lane.id ?? ''} disabled>{lane.label}</option>}
          {choices.map(item => <option key={item.id ?? 'unset'} value={item.id ?? ''}>{item.label}</option>)}
        </Select> : <small>已归档 · 只读</small>}
      </article>)}
    </div>
    {result.data && <Pagination offset={offset} more={result.data.has_more} change={turnPage} />}
  </section>
}
