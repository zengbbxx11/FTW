import { GridFinder, moveInGrid } from './GridFinder'
import { Select } from '../ui/Select'
import { useEffect, useRef, useState, type Ref, type MouseEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { columnResizingFeature, columnSizingFeature, functionalUpdate, rowSelectionFeature,
  tableFeatures, useTable, type ColumnDef } from '@tanstack/react-table'
import { dateLabel, findState, outreachLabels, request, shortDate, sourceLabel, stages, type ContactQuery, type ContactRow, type StateOption } from './api'
import { ConfirmButton, Field, Problem } from './components'
import { CustomFieldValue, displayFieldValue, FieldInput } from './Fields'
import type { FieldValue } from './fieldTypes'
import type { AvailableColumn, CellTarget, ColumnSetting } from './viewTypes'
import { ActionMenu, IconButton, MenuAction } from '../ui/WorkbenchUI'
import { levelStatusStyle, statusSurface } from '../ui/colors'

import { CustomerIcon } from './CustomerIcon'
import { SampleQuickEditor } from './SampleQuickEditor'

const features = tableFeatures({ columnSizingFeature, columnResizingFeature, rowSelectionFeature })
const canEdit = new Set(['name', 'company', 'country', 'stage', 'level', 'sample'])

export function targetFor(row: Pick<ContactRow, 'id' | 'record_revision' | 'data_epoch'>): CellTarget {
  return { id: row.id, revision: row.record_revision, epoch: row.data_epoch }
}

function optionsFor(field: string, options: StateOption[]): Array<Omit<StateOption, 'field'>> {
  if (field === 'stage') return Object.entries(stages).map(([code,label]) => ({ code, label, aliases: [] }))
  const code = field === 'level' ? 'customer_level' : field === 'sample' ? 'sample_status' : field
  return options.filter(option => option.field === code)
}

function statusLabel(field: string, value: string, options: StateOption[]) {
  if (field === 'sample' && value === 'multiple') return '多种进度'
  if (field === 'sample' && value === 'archived') return '样品单已归档'
  if (field === 'sample' && value === 'unknown') return '待核对进度'
  if (field === 'level') return findState(options, 'customer_level', value)?.label ?? value
  const key = value.toLowerCase().trim()
  return optionsFor(field,options).find(option => option.code.toLowerCase() === key || option.aliases.includes(key))?.label ?? value
}

function systemValue(row: ContactRow, field: string) {
  switch (field) {
    case 'name': return row.display_name
    case 'company': return row.company_name
    case 'country': return row.country_region
    case 'stage': return row.stage
    case 'level': return row.customer_level
    case 'sample': return row.sample_status
    case 'product': return row.primary_interest
    case 'customer_source': return row.customer_source
    case 'customer_type': return row.customer_type
    case 'first_contact_channel': return row.first_contact_channel
    case 'last_contact': return shortDate(row.last_contact_at)
    case 'email': return row.email ?? ''
    case 'phone': return row.phone ?? ''
    case 'whatsapp': return row.whatsapp ?? ''
    case 'linkedin': return row.linkedin ?? ''
    case 'mail_status': return outreachLabels[row.mail_outreach.status]
    case 'mail_last_sent': return shortDate(row.mail_outreach.outreach_last_sent_at)
    case 'mail_last_reply': return shortDate(row.mail_outreach.outreach_last_reply_at)
    case 'mail_count': return String(row.mail_outreach.outreach_count)
    case 'mail_subject': return row.mail_outreach.recent_subject ?? ''
    case 'source': return sourceLabel(row.source)
    default: return ''
  }
}

function valueText(row: ContactRow, column: AvailableColumn, catalog: StateOption[]) {
  if (column.custom) return displayFieldValue(column.custom,row.custom_values.find(entry => entry.field_id === column.id)?.value)
  const value = systemValue(row,column.id)
  return value ? column.kind === 'single_select' ? statusLabel(column.id,value,catalog) : value : '—'
}

function SystemEditor({ field, label, value, change, catalog, autoFocus = true }: {
  autoFocus?: boolean
  field: string; label: string; value: string; change: (value: string) => void; catalog: StateOption[]
}) {
  if (['stage','level','sample'].includes(field)) {
    const options = optionsFor(field,catalog)
    const matching = field === 'level' ? findState(catalog, 'customer_level', value)
      : options.find(option => option.code === value || option.aliases.includes(value.trim().toLowerCase()))
    return <Field label={label}><Select autoFocus={autoFocus} statusField={field as 'stage' | 'sample' | 'level'} value={matching?.code ?? value} onChange={event => change(event.target.value)}>
      {field !== 'stage' ? <option value="">未设置</option> : !autoFocus && <option value="" disabled>选择阶段</option>}
      {value && !matching && <option value={value}>{value}</option>}
      {options.filter(option => !option.archived || option.code === matching?.code).map(option =>
        <option value={option.code} key={option.code} disabled={option.archived}>{option.label}{option.archived ? '（已停用）' : ''}</option>)}
    </Select></Field>
  }
  return <Field label={label}><input autoFocus value={value} onChange={event => change(event.target.value)} /></Field>
}

export function CustomerCellEditor({ record, initialValue, column, catalog, anchor, finish }: {
  record: Pick<ContactRow, 'id' | 'record_revision' | 'data_epoch'>; initialValue: string; column: AvailableColumn
  catalog: StateOption[]; anchor: HTMLElement; finish: (next?: -1 | 1, focus?: boolean) => void
}) {
  const [system, setSystem] = useState(initialValue)
  const [customValue, setCustomValue] = useState<FieldValue | null | undefined>(undefined)
  const [target] = useState(() => targetFor(record))
  const cache = useQueryClient()
  const custom = column.custom
  const values = useQuery({
    queryKey: ['contact-fields',target.id],
    queryFn: () => request({ action: 'get_field_values', contact_id: target.id },'field_values'),
    enabled: Boolean(custom),
  })
  const fieldRecord = values.data?.record
  const existing = fieldRecord?.entries.find(entry => entry.field_id === column.id)?.value
  const [initialSystem] = useState(system)
  const changed = custom ? customValue !== undefined : system !== initialSystem
  const save = useMutation<unknown, Error, -1 | 1 | undefined>({
    mutationFn: async () => {
      if (custom && fieldRecord) return request({ action: 'patch_field_values', patch: {
        contact_id: target.id, expected_revision: target.revision, expected_epoch: target.epoch,
        entries: [{ field_id: column.id, value: customValue ?? null }],
      } }, 'saved')
      const result = await request({ action: 'update_cells', targets: [target], field: column.id, value: system },'cells_updated','duplicates')
      if (result.kind === 'duplicates') throw new Error('发现可能重复的客户，请打开详情核对后编辑。')
      return result
    },
    onSuccess: async (_,direction) => {
      await Promise.all([cache.invalidateQueries({ queryKey: ['contacts'] }),cache.invalidateQueries({ queryKey: ['contact',target.id] }),
        cache.invalidateQueries({ queryKey: ['contact-fields',target.id] })])
      finish(direction)
    },
  })
  const saveable = changed && !save.isPending && (!custom || Boolean(fieldRecord))
  const popover = useRef<HTMLFormElement>(null)
  useEffect(() => {
    const form = popover.current!
    function place() {
      const rect = anchor.getBoundingClientRect()
      const left = Math.max(10, Math.min(rect.left, window.innerWidth - form.offsetWidth - 10))
      const top = rect.bottom + 8 + form.offsetHeight <= window.innerHeight
        ? rect.bottom + 6 : Math.max(10, rect.top - form.offsetHeight - 6)
      Object.assign(form.style, { left: left + 'px', top: top + 'px' })
    }
    form.showPopover()
    place()
    form.querySelector<HTMLElement>('input:not([hidden]),button.ftw-select-trigger,textarea')?.focus()
    const bounds = new ResizeObserver(place)
    bounds.observe(form)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      bounds.disconnect()
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [anchor])
  return <form ref={popover} popover="auto" className="cell-editor" aria-label={'编辑 ' + column.title}
    onToggle={event => { if (event.newState === 'closed') finish(undefined, false) }}
    onSubmit={event => { event.preventDefault(); if (saveable) save.mutate(undefined) }}
    onKeyDown={event => {
      if (event.defaultPrevented || popover.current?.querySelector('.ftw-select-trigger[data-state="open"]')) return
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish() }
      if (event.key === 'Tab' && saveable) { event.preventDefault(); save.mutate(event.shiftKey ? -1 : 1) }
    }}>
    {custom ? (values.isError ? <Problem error={values.error} /> : fieldRecord ?
      <FieldInput label={column.title} kind={custom.kind} options={custom.options} value={customValue === undefined ? existing : customValue} change={setCustomValue} />
      : <small>正在读取…</small>)
      : <SystemEditor field={column.id} label={column.title} value={system} change={setSystem} catalog={catalog} />}
    {save.isError && <Problem error={save.error} />}
    <div className="row-actions"><button className="button primary" disabled={!saveable}><CustomerIcon name="save" />保存</button>
      <button type="button" className="button" onClick={() => finish()}>取消</button></div>
  </form>
}

const bulkLabels: Record<string, string> = { stage: '客户阶段', level: '客户等级', sample: '样品进度' }
function reviewRow(row: ContactRow) {
  return {
    id: row.id, name: row.display_name, company: row.company_name, email: row.email, stage: row.stage,
    level: row.customer_level, sample: row.sample_status, orders: row.sample_order_count, priority: row.is_priority,
  }
}
type ReviewRow = ReturnType<typeof reviewRow>

function BatchPreview({ rows, matched, count, catalog, field, value }: {
  rows: ReviewRow[]; matched: boolean; count: number; catalog: StateOption[]
  field: string; value: string
}) {
  const [search, setSearch] = useState('')
  const term = search.trim().toLowerCase()
  const filtered = term ? rows.filter(row => [row.name, row.company, row.email].some(text => text?.toLowerCase().includes(term))) : rows
  const isRelation = field === 'relationship'
  const label = field === 'priority' ? '重点标记' : isRelation ? '业务往来' : bulkLabels[field]
  const target = field === 'priority' ? (value === '1' ? '标记重点' : '取消重点')
    : isRelation ? '确认已有往来' : statusLabel(field, value, catalog)
  function before(row: ReviewRow) {
    if (field === 'priority') return row.priority ? '已标记' : '未标记'
    if (isRelation) return row.email || '未填写邮箱'
    const code = field === 'stage' ? row.stage : field === 'level' ? row.level : row.sample
    return (statusLabel(field, code, catalog) || '未设置') + (field === 'sample' && row.orders ? ' · 单据汇总' : '')
  }
  return <section className="batch-review" aria-label="批量操作预览">
    <div className="batch-target"><span>{label}</span><strong>{target}</strong><span>{matched ? '全部匹配' : '手动勾选'} · {count} 位</span></div>
    <p>{matched ? '下方仅展示本页匹配示例，提交范围包含其他页。' : '以下为勾选时的资料，提交时会核对记录版本。'}</p>
    {field === 'sample' && <p>有样品单的客户请在单据中修改进度。此操作不会调整客户阶段。</p>}
    {isRelation && <p>只确认已发生的其他渠道业务沟通。此操作不会发送邮件。</p>}
    {rows.length > 5 && <label><input type="search" aria-label="查找预览客户" placeholder="查找姓名、公司或邮箱" value={search} onChange={event => setSearch(event.target.value)} />
      <small>显示 {filtered.length} / {rows.length}，不改变提交范围</small></label>}
    <div className="batch-rows"><table aria-label="客户核对明细">
      <thead><tr><th>客户 / 公司</th><th>{isRelation ? '邮箱' : '原' + label}</th></tr></thead>
      <tbody>{filtered.map(row => <tr key={row.id}><td>{row.name}<small>{row.company || row.email}</small></td><td>{before(row)}</td></tr>)}</tbody>
    </table>{!filtered.length && <p role="status">{term ? '没有匹配的预览记录' : '本页暂无可展示的客户'}</p>}</div>
  </section>
}

export type BulkSelection = {
  snapshots?: Record<string, ReviewRow>
  targets: Record<string, CellTarget>
  match?: { count: number; fingerprint: string }
}

export default function CustomerTable({ finder, data, available, columns, density, catalog, open, preview, openOrders, resize, sort, order, activeRow, editCustomer, showMail, emailPreview, bulkQuery, selection, setSelection, filtering, followup, company, addField, changeColumns }: {
  finder: Ref<() => void>
  data: ContactRow[]; available: AvailableColumn[]; columns: ColumnSetting[]; density: string; openOrders: (id: string) => void
  catalog: StateOption[]; open: (id: string) => void; preview: (id: string) => void; resize: (widths: Record<string,number>) => void
  sort: (field: string) => void; order?: { field: string; descending: boolean }
  activeRow: string | null; editCustomer: (id: string) => void; showMail: (id: string) => void; emailPreview: boolean
  bulkQuery: ContactQuery; selection: BulkSelection; setSelection: (value: BulkSelection) => void; filtering: boolean
  followup: (id: string) => void; addField: () => void; changeColumns: (columns: ColumnSetting[]) => void
  company: (id: string) => void
}) {
  const [editing, setEditing] = useState<{ key: string; anchor: HTMLElement } | null>(null)
  const grid = useRef<HTMLTableElement>(null)
  const [clipboardError, setClipboardError] = useState(false)
  const [copied, setCopied] = useState('')
  useEffect(() => {
    if (!copied) return
    const timeout = window.setTimeout(() => setCopied(''), 1450)
    return () => window.clearTimeout(timeout)
  }, [copied])
  const [bulkField, setBulkField] = useState('stage')
  const [bulkValue, setBulkValue] = useState('')
  const [bulkNotice, setBulkNotice] = useState('')
  const cache = useQueryClient()
  const columnMeta = new Map(available.map(column => [column.id,column]))
  const visible = columns.filter(column => !column.hidden && columnMeta.has(column.field))
  const widths = Object.fromEntries(visible.map(column => [column.field,column.width]))
  const defs: ColumnDef<typeof features, ContactRow>[] = visible.map(setting => ({
    id: setting.field,
    header: setting.label ?? (setting.field === 'country' ? '国家地区' : columnMeta.get(setting.field)?.title ?? setting.field),
    size: setting.width,
    accessorFn: row => valueText(row,columnMeta.get(setting.field)!,catalog),
  }))
  const pageTargets = data.filter(row => row.archived_at === null).map(targetFor)
  const rowSelection = Object.fromEntries(pageTargets
    .filter(target => selection.match || Object.hasOwn(selection.targets, target.id)).map(target => [target.id, true as const]))
  const allPage = pageTargets.length > 0 && pageTargets.every(target => rowSelection[target.id])
  const selectedCount = selection.match?.count ?? Object.keys(selection.targets).length
  const table = useTable({
    features, columns: defs, data, getRowId: row => row.id, enableRowSelection: row => row.original.archived_at === null,
    defaultColumn: { minSize: 72, maxSize: 640 },
    columnResizeMode: 'onChange',
    state: { columnSizing: widths, rowSelection },
    onColumnSizingChange: updater => resize(functionalUpdate(updater,widths)),
  })
  const [renaming, setRenaming] = useState<string | null>(null)
  const [columnName, setColumnName] = useState('')
  function patchColumn(field: string, patch: Partial<ColumnSetting>) { changeColumns(columns.map(column => column.field === field ? { ...column, ...patch } : column)) }
  function moveColumn(field: string, direction: number) {
    if (field === 'name') return
    const index = columns.findIndex(column => column.field === field)
    const current = visible.findIndex(column => column.field === field)
    const neighborField = visible[current + direction]?.field
    const neighbor = columns.findIndex(column => column.field === neighborField)
    if (neighbor < 0 || neighbor >= columns.length) return
    if (neighborField === 'name') return
    const next = [...columns]; [next[index], next[neighbor]] = [next[neighbor], next[index]]; changeColumns(next)
  }
  function fitColumn(field: string) {
    const meta = columnMeta.get(field)!
    const measure = document.createElement('canvas').getContext('2d')!
    measure.font = '13px "Segoe UI", "Microsoft YaHei UI", sans-serif'
    const textWidth = Math.max(measure.measureText(columns.find(column => column.field === field)?.label ?? meta.title).width,
      ...data.map(row => measure.measureText(valueText(row, meta, catalog)).width))
    patchColumn(field, { width: Math.round(Math.max(72, Math.min(640, textWidth + (field === 'name' ? 70 : 48)))) })
  }
  const selectMatching = useMutation({
    mutationFn: () => request({ action: 'preview_bulk_contacts', query: bulkQuery }, 'bulk_contacts'),
    onSuccess: result => {
      setBulkNotice(result.count ? '' : '当前筛选没有在用客户。')
      setSelection({ targets: {}, match: result.count ? result : undefined })
    },
  })
  const bulk = useMutation({
    mutationFn: () => request(selection.match
      ? { action: 'update_matching_contacts', query: bulkQuery, fingerprint: selection.match.fingerprint, field: bulkField, value: bulkValue }
      : { action: 'update_cells', targets: Object.values(selection.targets), field: bulkField, value: bulkValue }, 'cells_updated'),
    onSuccess: async result => {
      setSelection({ targets: {} })
      setBulkNotice('已更新 ' + result.count + ' 位客户。')
      await Promise.all([cache.invalidateQueries({ queryKey: ['contacts'] }), cache.invalidateQueries({ queryKey: ['contact'] })])
    },
  })
  const confirmRelationships = useMutation({
    mutationFn: () => request({ action: 'set_business_relationship', targets: Object.values(selection.targets), confirmed: true }, 'cells_updated'),
    onSuccess: async result => {
      setSelection({ targets: {} })
      setBulkNotice('已确认 ' + result.count + ' 位客户有其他渠道业务往来。')
      await Promise.all([cache.invalidateQueries({ queryKey: ['contacts'] }), cache.invalidateQueries({ queryKey: ['development-overview'] })])
    },
  })
  const priority = useMutation({
    mutationFn: ({ targets, mark }: { targets: CellTarget[]; mark: boolean }) => selection.match
      ? request({ action: 'update_matching_contacts', query: bulkQuery, fingerprint: selection.match.fingerprint, field: 'priority', value: mark ? '1' : '0' }, 'cells_updated')
      : request({ action: 'set_customer_priority', targets, priority: mark }, 'cells_updated'),
    onSuccess: async result => {
      setSelection({ targets: {} })
      setBulkNotice('已更新 ' + result.count + ' 位客户的重点标记。')
      await Promise.all([cache.invalidateQueries({ queryKey: ['contacts'] }), cache.invalidateQueries({ queryKey: ['contact'] }), cache.invalidateQueries({ queryKey: ['development-overview'] })])
    },
  })
  function toggleTargets(targets: CellTarget[], checked: boolean) {
    const next = { ...selection.targets }
    const snapshots = { ...selection.snapshots }
    const page = new Map(data.map(row => [row.id, row]))
    for (const target of targets) {
      if (checked) {
        next[target.id] ??= target
        snapshots[target.id] ??= reviewRow(page.get(target.id)!)
      } else {
        delete next[target.id]
        delete snapshots[target.id]
      }
    }
    setBulkNotice('')
    setSelection({ targets: next, snapshots })
  }
  const onPage = Object.keys(rowSelection).length
  const previewRows = selection.match ? data.filter(row => row.archived_at === null).map(reviewRow) : Object.values(selection.snapshots ?? {})
  function batchPreview(field: string, value: string) {
    return <BatchPreview rows={previewRows} matched={!!selection.match} count={selectedCount} catalog={catalog} field={field} value={value} />
  }
  const selectionBusy = filtering || bulk.isPending || selectMatching.isPending || confirmRelationships.isPending || priority.isPending
  function finish(key: string, next?: -1 | 1, focus = true) {
    setEditing(current => current?.key === key ? null : current)
    if (!focus) return
    window.requestAnimationFrame(() => {
      const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-edit-cell]'))
      const index = buttons.findIndex(button => button.dataset.editCell === key)
      if (index >= 0) (buttons[index + (next ?? 0)] ?? buttons[index]).focus()
    })
  }
  function start(key: string, anchor: HTMLElement) { setEditing({ key, anchor }) }
  return <>
    <span role="status" className="sr-only">{copied && '已复制单元格'}</span>
    {clipboardError && <p className="alert warning" role="status">无法写入剪贴板。<button className="text-button" onClick={() => setClipboardError(false)}>关闭</button></p>}
    {bulkNotice && <p className="review-notice" role="status">{bulkNotice}</p>}
    {priority.isError && <Problem error={priority.error} />}
    {selectedCount > 0 && <div className="row-actions customer-bulk">
      <strong>{selection.match ? '已选全部匹配的' : '跨页已选'} {selectedCount} 位客户 <small>本页 {onPage}</small></strong>
      {!selection.match && pageTargets.length > 0 && <button type="button" className="button" disabled={selectionBusy}
        title="选择当前筛选中所有未归档客户，包括其他页面"
        onClick={() => selectMatching.mutate()}><CustomerIcon name="check" />选择全部匹配客户</button>}
      {selectedCount > 0 && <>
      <Field label="批量修改字段"><Select value={bulkField} onChange={event => { setBulkField(event.target.value); setBulkValue('') }}>
        <option value="stage">客户阶段</option><option value="level">客户等级</option><option value="sample">样品进度</option>
      </Select></Field>
      <SystemEditor autoFocus={false} field={bulkField} label="目标值" value={bulkValue} change={setBulkValue} catalog={catalog} />
      <ConfirmButton preview={batchPreview(bulkField, bulkValue)} label={'将 ' + selectedCount + ' 位客户的' + bulkLabels[bulkField] + '更新为「' + statusLabel(bulkField, bulkValue, catalog) + '」？'}
        disabled={selectionBusy || !bulkValue || (!selection.match && selectedCount > 1000)} onConfirm={() => bulk.mutate()}>确认批量修改</ConfirmButton>
      <ConfirmButton preview={batchPreview('priority', '1')} label={'将选中的 ' + selectedCount + ' 位客户标记为重点？'} disabled={selectionBusy || (!selection.match && selectedCount > 1000)}
        onConfirm={() => priority.mutate({ targets: Object.values(selection.targets), mark: true })}>标记重点</ConfirmButton>
      <ConfirmButton preview={batchPreview('priority', '0')} label={'取消选中的 ' + selectedCount + ' 位客户的重点标记？'} disabled={selectionBusy || (!selection.match && selectedCount > 1000)}
        onConfirm={() => priority.mutate({ targets: Object.values(selection.targets), mark: false })}>取消重点</ConfirmButton>
      <ConfirmButton preview={batchPreview('relationship', '1')} label={'确认选中的 ' + selectedCount + ' 位客户都已通过其他渠道进行过业务沟通？'}
        disabled={selectionBusy || Boolean(selection.match) || selectedCount > 100} onConfirm={() => confirmRelationships.mutate()}>确认已有往来</ConfirmButton>
      {(selection.match || selectedCount > 100) && <small>确认往来请手动勾选客户，每次最多 100 位。</small>}
      <button type="button" className="text-button" disabled={selectionBusy} onClick={() => { bulk.reset(); setSelection({ targets: {} }) }}><CustomerIcon name="close" />取消选择</button>
      {!selection.match && selectedCount > 1000 && <span>逐项选择最多提交 1,000 条，可用筛选后选择全部匹配客户。</span>}
      </>}
      {bulk.isError && <Problem error={bulk.error} />}
      {confirmRelationships.isError && <Problem error={confirmRelationships.error} />}
      {selectMatching.isError && <Problem error={selectMatching.error} />}
    </div>}
    {renaming && <form className="column-rename panel" onSubmit={event => { event.preventDefault(); patchColumn(renaming, { label: columnName.trim() || null }); setRenaming(null) }}>
      <Field label="列显示名称"><input autoFocus maxLength={96} value={columnName} onChange={event => setColumnName(event.target.value)} /></Field>
      <button type="submit" className="button primary">保存名称</button><button type="button" className="button" onClick={() => setRenaming(null)}>取消</button>
    </form>}
    <GridFinder trigger={finder} table={grid} rows={data} columns={visible.map((item, i) => ({ id: item.field, title: String(defs[i].header) }))}
      read={(row, id) => {
        const value = valueText(row, columnMeta.get(id)!, catalog)
        if (id !== 'name') return value
        const email = (emailPreview || !row.company_name) && !widths.email && row.email
        const company = !emailPreview && !widths.company && row.company_name.trim().toLowerCase() !== row.display_name.trim().toLowerCase() && row.company_name
        return [value, email, company].filter(Boolean).join(' · ')
      }} />
    <div className={'table-wrap customer-grid is-' + density}><table ref={grid} aria-label="客户表格" style={{ minWidth: visible.reduce((sum, column) => sum + column.width, 0) + 354 }}>
      {/* The flexible gap absorbs spare room without changing saved data-column widths. */}
      <colgroup><col style={{ width: 34 }} />{visible.map(column => <col key={column.field} style={{ width: column.width }} />)}<col style={{ width: 112 }} /><col /><col style={{ width: 208 }} /></colgroup>
      <thead>{table.getHeaderGroups().map(group => <tr key={group.id}>
        <th className="grid-row-select"><input type="checkbox" aria-label="选择本页客户" checked={allPage}
          ref={input => { if (input) input.indeterminate = Boolean(Object.keys(rowSelection).length) && !allPage }}
          onChange={event => toggleTargets(pageTargets, event.target.checked)} disabled={selectionBusy || Boolean(selection.match) || !pageTargets.length} /></th>
        {group.headers.map(header => {
          const ordered = order?.field === header.column.id
          const sortable = columnMeta.get(header.column.id)?.kind !== 'multi_select'
          return <th key={header.id} scope="col" data-field={header.column.id} aria-sort={ordered ? order.descending ? 'descending' : 'ascending' : undefined}
            style={{ width: header.getSize(), minWidth: header.getSize() }}>
          <button className="text-button customer-column-sort" onClick={() => sort(header.column.id)} disabled={!sortable}>
            <span><table.FlexRender header={header} /></span>
            {sortable && <CustomerIcon name={ordered ? order.descending ? 'down' : 'up' : 'sort'} />}
          </button>
          <ActionMenu trigger={<IconButton className="column-options" label={`${columnMeta.get(header.column.id)?.title}列设置`}><CustomerIcon name="expand" /></IconButton>}>
            <MenuAction disabled={!sortable} onSelect={() => sort(header.column.id)}><CustomerIcon name="sort" />切换排序</MenuAction>
            <MenuAction onSelect={() => { setRenaming(header.column.id); setColumnName(columns.find(column => column.field === header.column.id)?.label ?? columnMeta.get(header.column.id)!.title) }}><CustomerIcon name="edit" />修改显示名称</MenuAction>
            <MenuAction onSelect={() => fitColumn(header.column.id)}>适应本页内容</MenuAction>
            <MenuAction onSelect={() => patchColumn(header.column.id, { width: columnMeta.get(header.column.id)!.width })}>恢复默认宽度</MenuAction>
            <MenuAction disabled={visible.findIndex(column => column.field === header.column.id) <= 1} onSelect={() => moveColumn(header.column.id, -1)}>向左移动</MenuAction>
            <MenuAction disabled={header.column.id === 'name' || visible[visible.length - 1].field === header.column.id} onSelect={() => moveColumn(header.column.id, 1)}>向右移动</MenuAction>
            <MenuAction disabled={header.column.id === 'name'} onSelect={() => patchColumn(header.column.id, { hidden: true })}>隐藏这一列</MenuAction>
          </ActionMenu>
          <span role="separator" aria-label={`调整${columnMeta.get(header.column.id)?.title ?? '当前列'}列宽`}
            aria-orientation="vertical" aria-valuenow={header.getSize()} aria-valuemin={72} aria-valuemax={640}
            tabIndex={0} className="column-resize"
            onMouseDown={header.getResizeHandler()} onTouchStart={header.getResizeHandler()}
            onDoubleClick={() => fitColumn(header.column.id)}
            onKeyDown={event => {
              if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                event.preventDefault()
                const width = Math.max(72, Math.min(640, header.getSize() + (event.key === 'ArrowLeft' ? -12 : 12)))
                table.setColumnSizing(previous => ({ ...previous, [header.column.id]: width }))
              }
            }} />
        </th>})}<th scope="col" className="customer-add-field"><button type="button" className="text-button" onClick={addField}><CustomerIcon name="plus" />添加属性</button></th>
        <th className="customer-grid-fill" aria-hidden="true" />
        <th scope="col" className="customer-row-actions">快捷操作</th></tr>)}</thead>
      <tbody>{table.getRowModel().rows.map(entry => <tr data-customer-id={entry.id} key={entry.id} data-selected={entry.getIsSelected()} data-active={entry.id === activeRow}
        onClick={event => {
          const target = event.target as HTMLElement
          if (event.currentTarget.contains(target) && !target.closest('button, a, input, select, textarea, label, [role="button"], [data-edit-cell]')
            && !window.getSelection()?.toString()) preview(entry.id)
        }}>
        <td className="grid-row-select"><input type="checkbox" aria-label={'选择 ' + entry.original.display_name} checked={entry.getIsSelected()}
          onChange={event => toggleTargets([targetFor(entry.original)], event.target.checked)}
          disabled={selectionBusy || Boolean(selection.match) || !entry.getCanSelect()} /></td>
        {entry.getAllCells().map(cell => {
          const column = columnMeta.get(cell.column.id)!
          const value = valueText(entry.original,column,catalog)
          const fullDate = column.id === 'last_contact' ? entry.original.last_contact_at
            : column.id === 'mail_last_sent' ? entry.original.mail_outreach.outreach_last_sent_at
              : column.id === 'mail_last_reply' ? entry.original.mail_outreach.outreach_last_reply_at : undefined
          const secondary = visible.some(setting => setting.field === 'email') ? null : entry.original.email
          const sampleSummary = column.id === 'sample' && entry.original.sample_order_count > 0
          const editable = (canEdit.has(column.id) || Boolean(column.custom)) && entry.original.archived_at === null && !sampleSummary
          const status = column.id === 'stage' || column.id === 'level' || column.id === 'sample' || column.id === 'mail_status'
          const levelCode = column.id === 'level' ? findState(catalog, 'customer_level', entry.original.customer_level)?.code ?? entry.original.customer_level : ''
          const surface = statusSurface(column.id, column.id === 'stage' ? entry.original.stage : levelCode)
          const display = column.custom ? <CustomFieldValue field={column.custom} value={entry.original.custom_values.find(item => item.field_id === column.id)?.value} /> : status && value !== '—'
            ? <span className="customer-status" data-status={column.id === 'mail_status' ? entry.original.mail_outreach.status : column.id} data-value={column.id === 'sample' ? entry.original.sample_status : column.id === 'level' ? levelCode : undefined} data-stage={column.id === 'stage' ? entry.original.stage : undefined}
              style={column.id === 'level' ? levelStatusStyle(levelCode) : undefined}>{value}</span>
            : status ? <span className="customer-status-placeholder">{value}</span> : value
          function editOnClick(event: MouseEvent<HTMLButtonElement>) {
            if (status && column.id !== 'mail_status') start(cell.id,event.currentTarget)
          }
          const editor = editing?.key === cell.id && (sampleSummary ? <SampleQuickEditor contact={entry.id} anchor={editing.anchor}
            finish={focus => finish(cell.id, undefined, focus)} showOrders={() => { finish(cell.id, undefined, false); openOrders(entry.id) }} />
            : <CustomerCellEditor record={entry.original} column={column} initialValue={systemValue(entry.original, column.id)}
              anchor={editing.anchor} catalog={catalog} finish={(next, focus) => finish(cell.id,next,focus)} />)
          return <td key={cell.id} data-field={column.id} data-editing={Boolean(editor)} data-copied={copied === cell.id || undefined}
            onKeyDown={event => {
              if (editor || event.defaultPrevented || !(event.target instanceof HTMLElement) || !event.target.hasAttribute('data-grid-value')) return
              if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c') {
                if (window.getSelection()?.toString()) return
                event.preventDefault()
                void navigator.clipboard.writeText(value === '—' ? '' : value).then(() => {
                  setCopied(cell.id)
                  setClipboardError(false)
                }, () => setClipboardError(true))
              } else if (event.altKey && event.key === 'Enter') {
                event.preventDefault()
                preview(entry.id)
              } else moveInGrid(event)
            }}>
            {column.id === 'name' ? <><div className="customer-name-line"><button data-grid-value="" className="text-button customer-name" aria-current={entry.id === activeRow ? 'true' : undefined}
                data-edit-cell={editable ? cell.id : undefined} onClick={() => open(entry.id)}
                onKeyDown={event => { if (event.key === 'F2' && editable) { event.preventDefault(); start(cell.id,event.currentTarget) } }}>
                <span className="customer-row-avatar" aria-hidden="true">{Array.from(value)[0]?.toUpperCase()}</span>
                <span className="customer-row-identity"><span className="customer-name-text" title={value}>{value}</span>
                  {secondary && (emailPreview || !entry.original.company_name) && <small title={secondary}>{secondary}</small>}</span>
              </button><IconButton className="customer-priority-toggle" label={(entry.original.is_priority ? '取消重点 ' : '标记重点 ') + entry.original.display_name}
                aria-pressed={entry.original.is_priority} disabled={entry.original.archived_at !== null || priority.isPending || Boolean(selection.match)}
                onClick={() => priority.mutate({ targets: [targetFor(entry.original)], mark: !entry.original.is_priority })}><CustomerIcon name="star" /></IconButton>
              <IconButton className="customer-preview-trigger" label={'快速查看 ' + entry.original.display_name} onClick={() => preview(entry.id)}><CustomerIcon name="contact" /></IconButton></div>
              {!emailPreview && !visible.some(setting => setting.field === 'company') && entry.original.company_name && entry.original.company_name.trim().toLowerCase() !== entry.original.display_name.trim().toLowerCase() && <button className="text-button customer-company-link" title={entry.original.company_name + ' · 查看公司联系人'} onClick={() => company(entry.id)}>{entry.original.company_name}</button>}</>
              : column.id === 'company' && value !== '—' ? <button data-grid-value="" className="text-button" title="查看公司联系人" onClick={() => company(entry.id)}>{value}</button>
              : sampleSummary && entry.original.archived_at === null ? <button type="button" data-grid-value="" className="grid-cell-button" data-edit-cell={cell.id} title="点击修改样品进度"
                onClick={event => start(cell.id, event.currentTarget)}>{display}</button>
              : editable ? <button data-grid-value="" style={surface} data-tinted={surface ? true : undefined} className="grid-cell-button" data-edit-cell={cell.id} onClick={editOnClick}
                onDoubleClick={event => { if (!status) start(cell.id,event.currentTarget) }}
                onKeyDown={event => {
                  if (event.key === 'F2' || (event.key === 'Enter' && !event.altKey)) {
                    event.preventDefault()
                    start(cell.id,event.currentTarget)
                  }
                }}
                title={surface ? value + ' · 点击修改' : status ? '点击修改' : value + ' · 双击或按 F2 编辑'}>{display}</button>
                : <span data-grid-value="" tabIndex={-1} title={fullDate === undefined ? value : dateLabel(fullDate)}>{display}</span>}
              {editor}
          </td>
        })}
        <td className="customer-add-field" />
        <td className="customer-grid-fill" aria-hidden="true" />
        <td className="customer-row-actions"><div className="customer-quick-actions">
          <button type="button" className="text-button" aria-label={`编辑 ${entry.original.display_name}`} disabled={entry.original.archived_at !== null} onClick={() => editCustomer(entry.id)}><CustomerIcon name="edit" />编辑</button>
          <button type="button" className="text-button" aria-label={`跟进 ${entry.original.display_name}`} disabled={entry.original.archived_at !== null} onClick={() => followup(entry.id)}><CustomerIcon name="addActivity" />跟进</button>
          <button type="button" className="text-button" aria-label={`邮件 ${entry.original.display_name}`} onClick={() => showMail(entry.id)}><CustomerIcon name="mail" />邮件</button>
          </div>
        </td>
      </tr>)}</tbody>
    </table></div>
  </>
}
