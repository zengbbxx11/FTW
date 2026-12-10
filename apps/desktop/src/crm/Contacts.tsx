import { Select } from '../ui/Select'
import { colorStyle } from '../ui/colors'
import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useRef, useState, type CSSProperties } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { findState, request, stages, type Contact, type ContactQuery, type StateOption, type ContactRow } from './api'
import { Empty, Field, Pagination, Problem } from './components'
import { FieldManager, useCustomerFields } from './Fields'
import CustomerTable, { targetFor, type BulkSelection } from './CustomerTable'
import { ColumnSettings, SavedViewBar, useSavedViews } from './SavedViews'
import { availableColumns, columnsWithDefaults, initialColumnsForView, type AvailableColumn, type ViewConfig } from './viewTypes'
import { ActionMenu, IconButton, MenuAction, ToolPopover } from '../ui/WorkbenchUI'
import { CustomerIcon } from './CustomerIcon'
import { useViewLayout } from './useViewLayout'
import { metricScope } from './viewSummary'
import { StatusColorSettings } from './StatusColors'
import { ContactQuick, type ContactEntry } from './ContactQuick'
import { useStateCatalog } from './contactState'

export { ContactDetail } from './ContactDetail'
export { ContactEditor, type CompanyIdentity } from './ContactEditor'
export { stateLabel, useStateCatalog } from './contactState'

const wideDrawer = '(min-width: 1440px)'
const AdvancedFilters = lazy(() => import('./AdvancedFilters'))

const defaultQuery: ContactQuery = {
  keyword: '', quick_view: '', country: '', stage: '', level: '', customer_type: '', source: '', archive: 'active', sort: 'updated', offset: 0,
}
const contactSorts = { updated: '最近更新', name: '客户名称', last_contact: '最近联系' } as const
const presetLabels: Record<string, string> = {
  active: '全部联系人', worklist: '客户工作清单', priority: '重点客户', sample: '样品客户', in_progress: '跟进中',
  mail_no_reply: '已发未见回复', mail_replied: '已回复', mail_bounced: '已退信',
}

export function ContactList({ compose, company, create, importCsv, quality, samples, initialView, onViewChange, viewRequestSequence, openHome, visible }: {
  compose: (contact: Contact) => void; history: (id: string) => void; files: (id: string) => void; create: () => void
  company: (id: string) => void; importCsv: () => void; quality: (duplicates?: boolean) => void; samples: () => void; initialView?: string
  onViewChange?: (view: 'worklist' | 'all' | null) => void
  viewRequestSequence?: number; openHome: (id: string, entry?: ContactEntry) => void; visible: boolean
}) {
  const catalog = useStateCatalog()
  const fields = useCustomerFields()
  const views = useSavedViews()
  const records = views.data?.views ?? []
  const [activeId,setActiveId] = useState(initialView ?? '')
  const [preset, setPreset] = useState<string | null>(initialView === 'all' ? 'active' : initialView ?? null)
  const [temporaryLabel, setTemporaryLabel] = useState<string | null>(null)
  const active = records.find(view => view.id === activeId && !view.archived) ?? records.find(view => view.is_default)
  const requestedViewHidden = !views.isPending && (initialView === 'all' || initialView === 'worklist') && preset !== null
    && !records.some(view => view.id === initialView && !view.archived && !view.hidden)
  const shownTemporaryLabel = temporaryLabel ?? (requestedViewHidden ? (initialView === 'all' ? '全部联系人' : '客户工作清单') : null)
  const [local,setLocal] = useState<{ id: string; revision: number | null; config: ViewConfig; temporary?: boolean } | null>(null)
  const [offset,setOffset] = useState(0)
  const [showAdvanced,setShowAdvanced] = useState(false)
  const [manageFields,setManageFields] = useState(false)
  const [newField, setNewField] = useState(false)
  const [columnNotice, setColumnNotice] = useState('')
  const layout = useViewLayout(active, (id, from, to, patch) => setLocal(current => current?.id === id && !current.temporary
    ? { ...current, revision: current.revision === from ? to : current.revision, config: { ...current.config, ...patch } } : current))
  const baseConfig = { ...(local?.id === (active?.id ?? '') ? local.config : active?.config ?? {}), ...(!shownTemporaryLabel ? layout.draft : undefined) }
  const config: ViewConfig = preset ? { ...baseConfig, query: { ...defaultQuery,
    sort: baseConfig.query?.sort ?? 'updated', order: baseConfig.query?.order, page_size: baseConfig.query?.page_size,
    ...(preset.startsWith('mail_') ? { filter: { type: 'group', logic: 'and', children: [
      { type: 'rule', field: 'mail_status', operator: 'eq', value: preset === 'mail_replied' ? 'replied' : 'sent_no_reply_seen' },
      { type: 'rule', field: 'mail_last_sent', operator: 'gte', value: 0 },
    ] } }
      : { quick_view: (preset === 'active' ? '' : preset) as ContactQuery['quick_view'] }),
  } } : baseConfig
  const board = config.layout === 'board'
  const available = availableColumns(fields.data?.fields ?? [])
  const columns = columnsWithDefaults(config.columns?.length ? config.columns : initialColumnsForView(active?.id), available,
    active?.id === 'worklist' || active?.id === 'all')
  const projection = columns.filter(column => !column.hidden && available.some(field => field.id === column.field && field.custom)).map(column => column.field)
  const query: ContactQuery = { ...defaultQuery, ...config.query, offset, custom_columns: projection }
  const navigationView = query.quick_view === 'worklist' ? 'worklist' : (preset === 'active' || active?.id === 'all') && !query.quick_view ? 'all' : null
  const categoryLabel = shownTemporaryLabel ?? (preset ? presetLabels[preset] ?? active?.name ?? '客户分类' : null)
  useEffect(() => { onViewChange?.(navigationView) }, [navigationView, onViewChange])
  const keyword = useDeferredValue(query.keyword)
  const requestQuery = { ...query, keyword }
  const bulkQuery: ContactQuery = { ...requestQuery, offset: 0, order: [], custom_columns: [], page_size: undefined, sort: 'updated' }
  const bulkKey = (active?.id ?? '') + JSON.stringify(bulkQuery)
  const liveBulkKey = useRef(bulkKey)
  useEffect(() => { liveBulkKey.current = bulkKey }, [bulkKey])
  const [bulkSelection, setBulkSelection] = useState<{ key: string; data: BulkSelection }>({ key: '', data: { targets: {} } })
  const [selection, setSelection] = useState<{ id: string; sequence: number } | null>(null)
  const selected = selection?.id ?? null
  const [drawerWidth, setDrawerWidth] = useState(() => {
    const saved = Number(localStorage.getItem('ftw-customer-quick-width'))
    return saved >= 420 && saved <= 720 ? saved : 560
  })
  const [wide, setWide] = useState(() => window.matchMedia(wideDrawer).matches)
  const [quickBusy, setQuickBusy] = useState(false)
  const drawer = useRef<HTMLDialogElement>(null)
  const drawerTrigger = useRef<HTMLElement | null>(null)
  const keepSelection = useRef(false)
  const search = useRef<HTMLInputElement>(null)
  const openQuick = useCallback((id: string, auto = false) => {
    const dialog = drawer.current
    if (!dialog) return
    if (!dialog.open) {
      const previous = document.activeElement as HTMLElement | null
      drawerTrigger.current = auto ? null : previous
      if (wide) dialog.show()
      else dialog.showModal()
      if (auto && previous && previous !== document.body) previous.focus({ preventScroll: true })
    }
    setSelection(previous => previous?.id === id ? previous : ({ id, sequence: (previous?.sequence ?? 0) + 1 }))
  }, [wide])
  const close = () => drawer.current?.close()
  function showCompany(id: string) { close(); setSelection(null); company(id) }
  function goHome(id: string, entry?: ContactEntry) {
    setSelection(previous => previous?.id === id ? previous : ({ id, sequence: (previous?.sequence ?? 0) + 1 }))
    if (drawer.current?.open) { keepSelection.current = true; drawer.current.close() }
    openHome(id, entry)
  }
  useEffect(() => {
    const media = window.matchMedia(wideDrawer)
    function resize() { setWide(media.matches) }
    function keyboard(event: KeyboardEvent) {
      if (!event.isComposing && event.key.toLowerCase() === 'f' && event.ctrlKey && !event.altKey && !event.shiftKey
        && search.current?.getClientRects().length && !document.querySelector('dialog:modal')) {
        event.preventDefault()
        search.current?.focus()
      }
    }
    media.addEventListener('change', resize)
    window.addEventListener('keydown', keyboard)
    return () => { media.removeEventListener('change', resize); window.removeEventListener('keydown', keyboard) }
  }, [])
  useEffect(() => {
    const dialog = drawer.current
    if (!dialog?.open || quickBusy || dialog.matches(':modal') === !wide) return
    dialog.close()
    if (wide) dialog.show(); else dialog.showModal()
  }, [wide, quickBusy])
  function configure(change: Partial<ViewConfig>, reset = true) {
    setPreset(null)
    if (shownTemporaryLabel && !temporaryLabel) setTemporaryLabel(shownTemporaryLabel)
    setLocal({ id: active?.id ?? '', revision: local?.id === active?.id ? local?.revision ?? null : active?.revision ?? null,
      config: { ...config, ...change }, temporary: Boolean(shownTemporaryLabel) })
    if (reset) setOffset(0)
  }
  function changeLayout(patch: Pick<ViewConfig, 'columns' | 'density'>) {
    if (!shownTemporaryLabel) { layout.change(patch); return }
    setLocal({ id: active?.id ?? '', revision: local?.id === active?.id ? local?.revision ?? null : active?.revision ?? null,
      config: { ...config, ...patch }, temporary: true })
  }
  function update(change: Partial<ContactQuery>) {
    if (Object.keys(change).some(key => !['order', 'sort', 'page_size'].includes(key))) {
      setBulkSelection({ key: '', data: { targets: {} } })
    }
    const next = { ...config.query, ...change }
    configure({ query:next })
  }
  function select(id: string) {
    if (id !== active?.id) close()
    setPreset(null)
    setTemporaryLabel(null)
    setBulkSelection({ key: '', data: { targets: {} } })
    setActiveId(id)
    setLocal(null)
    setOffset(0)
    setShowAdvanced(false)
  }
  function selectMetric(key: string, label: string) {
    const target = records.find(view => view.id === (key === 'active' ? 'all' : key) && !view.archived && !view.hidden)
    if (target) select(target.id)
    else { setLocal(null); setOffset(0); setBulkSelection({ key: '', data: { targets: {} } }); setShowAdvanced(false) }
    setTemporaryLabel(target ? null : label)
    setPreset(key)
    close()
  }
  useEffect(() => {
    if (viewRequestSequence === undefined || (initialView !== 'worklist' && initialView !== 'all')) return
    setActiveId(initialView)
    setPreset(initialView === 'all' ? 'active' : initialView)
    setTemporaryLabel(null)
    setLocal(null)
    setOffset(0)
    setBulkSelection({ key: '', data: { targets: {} } })
    setShowAdvanced(false)
    drawer.current?.close()
  }, [initialView, viewRequestSequence])
  function manageColumnFields() {
    close()
    setSelection(null)
    setManageFields(true)
    setNewField(false)
  }
  function addColumnField() { manageColumnFields(); setNewField(true) }
  const result = useQuery({
    queryKey: ['contacts', requestQuery], enabled: !board && fields.isFetched && !views.isPending,
    queryFn: () => request({ action: 'list_contacts', query: requestQuery }, 'contacts'),
  })
  const overview = useQuery({
    queryKey: ['contacts', 'customer-stats'],
    queryFn: () => request({ action: 'customer_stats' }, 'customer_stats'),
  })
  const worklistCount = useQuery({
    queryKey: ['contacts', 'worklist-count'],
    queryFn: () => request({ action: 'preview_contacts', query: { ...defaultQuery, quick_view: 'worklist' } }, 'contact_preview'),
  })
  const pageRows = result.data?.rows ?? []
  const selectedIndex = pageRows.findIndex(row => row.id === selected)
  const sideStyle = { '--customer-drawer-width': drawerWidth + 'px' } as CSSProperties
  const setWidth = (width: number, persist = false) => {
    const next = Math.max(420, Math.min(720, Math.round(width)))
    setDrawerWidth(next)
    if (persist) localStorage.setItem('ftw-customer-quick-width', String(next))
  }
  useEffect(() => {
    if (!visible || !wide || query.quick_view !== 'worklist' || board || quickBusy || !result.data) return
    const rows = result.data.rows
    if (!rows.length) { close(); return }
    const target = rows.some(row => row.id === selected) ? selected! : rows[0].id
    if (!drawer.current?.open || target !== selected) openQuick(target, true)
  }, [visible, wide, query.quick_view, board, quickBusy, result.data, selected, openQuick])
  if (manageFields) return <FieldManager initialNew={newField} back={() => setManageFields(false)} created={id => {
    const displaced = projection.length >= 12 ? projection.at(-1) : undefined
    changeLayout({ columns: [...columns.filter(column => column.field !== id).map(column => column.field === displaced ? { ...column, hidden: true } : column), { field: id, label: null, width: 148, hidden: false }] })
    setColumnNotice(displaced ? '新属性已显示。当前视图最多同时显示 12 个自定义属性，已收起最后一个旧属性，可在属性与列设置中调整。' : '')
    setManageFields(false)
  }} />
  return <section className="contact-workbench" aria-label="客户管理" style={sideStyle}>
    <div className="customer-command">
    <header className="page-heading customer-heading">
      <div className="customer-heading-main">
      <div className="customer-heading-title"><h1>{navigationView === 'worklist' ? '客户工作清单' : navigationView === 'all' ? '全部联系人' : shownTemporaryLabel ?? active?.name ?? '客户管理'}</h1>
        {overview.data && <span>{overview.data.active.toLocaleString('zh-CN')} 位在用客户</span>}</div>
      {overview.data && <div className="customer-overview" role="group" aria-label="全库客户分类统计">
        <span className="customer-overview-label">全库：</span>
        {([
          ['worklist', '客户工作清单', 'users'], ['priority', '重点客户', 'star'], ['sample', '样品客户', 'box'],
          ['in_progress', '跟进中', 'growth'],
        ] as const).map(([key, label, symbol]) => {
          const count = key === 'worklist' ? (worklistCount.isError ? undefined : worklistCount.data?.total) : overview.data![key]
          const countStatus = key === 'worklist' && count === undefined ? (worklistCount.isError ? '数量读取失败' : '数量读取中') : undefined
          return <button type="button" className="customer-metric" key={key} data-metric={key} aria-pressed={metricScope(query) === key}
            title={key === 'sample' ? '统计有进行中样品单或寄送批次的客户；没有单据时使用原样品进度。' : '全库分类统计'} onClick={() => selectMetric(key,label)}>
            <span className="customer-metric-icon"><CustomerIcon name={symbol} /></span>
            <span>{label}</span><strong aria-label={countStatus} title={countStatus}>{count === undefined ? '—' : count.toLocaleString('zh-CN')}</strong>
          </button>
        })}
      </div>}
      </div>
      <div className="row-actions">
        <button className="button" onClick={importCsv}><CustomerIcon name="upload" />导入 CSV</button>
        <button className="button primary" onClick={create}><CustomerIcon name="plus" />新增客户</button>
        <StatusColorSettings />
        <ActionMenu trigger={<IconButton label="更多客户操作"><CustomerIcon name="more" /></IconButton>}>
          <MenuAction onSelect={samples}><CustomerIcon name="box" />历史样品跟进</MenuAction>
          <MenuAction onSelect={() => quality(true)}><CustomerIcon name="users" />客户查重与合并</MenuAction>
          <MenuAction onSelect={() => quality()}><CustomerIcon name="shield" />客户数据质量</MenuAction>
        </ActionMenu>
      </div>
    </header>
    {views.isError && <Problem error={views.error} />}
    {fields.isError && <Problem error={fields.error} />}
    <SavedViewBar views={records} active={active} config={config} available={available} catalog={catalog} manageFields={manageColumnFields} savingLayout={layout.busy}
      selectedId={shownTemporaryLabel ? null : active?.id} categoryLabel={categoryLabel} categoryKind={shownTemporaryLabel && !preset ? '临时视图' : '快捷分类'} temporary={Boolean(shownTemporaryLabel)}
      baseRevision={local?.id === active?.id ? local?.revision ?? null : preset && active && metricScope(active.config.query ?? {}) !== metricScope(config.query ?? {}) && !shownTemporaryLabel ? active.revision : null}
      select={select} saved={select} />
    <div className="customer-toolbar">
      <div className="customer-search">
        <span className="search-symbol"><CustomerIcon name="search" /></span>
        <input type="search" aria-label="搜索客户" ref={search} placeholder="搜索姓名、公司、邮箱或产品" value={query.keyword}
          onChange={event => update({keyword:event.target.value})} />
        <kbd aria-hidden="true">Ctrl F</kbd>
      </div>
      <div className="customer-toolbar-group" role="group" aria-label="筛选与排序">
      <ToolPopover label="筛选客户" trigger={<button className="button" type="button" data-filtered={isFiltered({ ...query, keyword: '' }) || Boolean(query.filter)}>
        <CustomerIcon name="filter" />筛选<CustomerIcon name="expand" />
      </button>}>
        <h2 className="ftw-popup-heading">筛选客户</h2>
        <div className="form-grid">
          <Field label="客户阶段"><Select statusField="stage" value={query.stage} onChange={event => update({stage:event.target.value})}>
            <option value="">全部阶段</option>{Object.entries(stages).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
          </Select></Field>
          <Field label="国家或地区"><input value={query.country} onChange={event=>update({country:event.target.value})} /></Field>
          <Field label="客户等级"><StateFilter field="customer_level" catalog={catalog} value={query.level} change={level=>update({level})} /></Field>
          <Field label="样品进度"><StateFilter field="sample_status" catalog={catalog} value={query.sample_status ?? ''} change={sample_status=>update({sample_status})} /></Field>
          <Field label="客户类型"><input value={query.customer_type} onChange={event=>update({customer_type:event.target.value})} /></Field>
          <Field label="客户来源"><input value={query.source} onChange={event=>update({source:event.target.value})} /></Field>
          <Field label="归档状态"><Select value={query.archive} onChange={event=>update({archive:event.target.value as ContactQuery['archive']})}>
            <option value="active">未归档</option><option value="archived">已归档</option><option value="all">全部</option>
          </Select></Field>
        </div>
        <div className="ftw-popup-footer">
        <button className="button" type="button" onClick={() => update({
          quick_view: '', country: '', stage: '', level: '', customer_type: '', source: '', archive: 'active', sample_status: '', filter: undefined,
        })}>
            <CustomerIcon name="restore" />清除筛选
          </button>
        </div>
      </ToolPopover>
      <ActionMenu trigger={<button type="button" className="button" title={query.order?.length ? '按表格列排序' : contactSorts[query.sort]}>
        <CustomerIcon name="sort" />排序<CustomerIcon name="expand" />
      </button>}>
        {(Object.keys(contactSorts) as (keyof typeof contactSorts)[]).map(sort =>
          <MenuAction key={sort} onSelect={() => update({sort,order:[]})}>
            {sort === query.sort && !query.order?.length && <CustomerIcon name="check" />}{contactSorts[sort]}
          </MenuAction>)}
        {Boolean(query.order?.length) && <MenuAction disabled><CustomerIcon name="check" />按表格列排序</MenuAction>}
      </ActionMenu>
      <button className="button" onClick={() => setShowAdvanced(value=>!value)} aria-expanded={showAdvanced} data-filtered={Boolean(query.filter)}>
        <CustomerIcon name="sliders" />高级筛选
      </button>
      </div>
      <div className="customer-toolbar-group customer-display-actions" role="group" aria-label="显示与布局">
      {!board && <ColumnSettings available={available} saved={columns} change={items=>changeLayout({columns:items})}
        density={config.density ?? 'standard'} setDensity={density => changeLayout({density})}
        manageFields={manageColumnFields} reset={() => changeLayout({ columns: initialColumnsForView(active?.id), density: 'standard' })} />}
      {!board && <button type="button" className="button" onClick={addColumnField}><CustomerIcon name="plus" />添加属性</button>}
      {layout.busy && <small role="status">正在记住列布局…</small>}
      {board && <button className="button" onClick={manageColumnFields}><CustomerIcon name="settings" />字段管理</button>}
      <div className="layout-switch" role="group" aria-label="客户视图布局">
        <IconButton label="表格视图" aria-pressed={!board} onClick={() => configure({ layout: 'table' })}><CustomerIcon name="grid" /></IconButton>
        <IconButton label="看板视图" aria-pressed={board} onClick={() => configure({ layout: 'board' })}><CustomerIcon name="board" /></IconButton>
      </div>
      {board && <Field label="分组字段"><Select value={config.group_field ?? 'stage'} onChange={event => configure({group_field:event.target.value})}>
        <option value="stage">客户阶段</option>
        {(fields.data?.fields ?? []).filter(field => field.kind === 'single_select').map(field => <option key={field.id} value={field.id}>{field.name}</option>)}
      </Select></Field>}
      </div>
    </div>
    {layout.error != null && <div className="alert warning"><Problem error={layout.error} /><p>列布局未保存，未覆盖其他人的修改。</p><button type="button" className="button" onClick={layout.discard}>重新读取已保存布局</button></div>}
    {columnNotice && <p className="review-notice" role="status">{columnNotice}<button type="button" className="text-button" onClick={() => setColumnNotice('')}>关闭</button></p>}
    {query.quick_view === 'worklist' && <p className="customer-mail-context">
      <CustomerIcon name="note" />工作清单显示重点客户及已有回复、样品或业务进展的客户；搜索仅限当前视图。
      <button type="button" className="text-button" onClick={() => selectMetric('active', '全部客户')}>查看全部客户</button>，或使用全局搜索。
    </p>}
    {active?.id === 'mail_no_reply' && <p className="customer-mail-context">
      <CustomerIcon name="clock" />仅显示最新发信后已完成 IMAP 同步、暂未查到已关联客户回复的记录。
    </p>}
    {query.quick_view === 'priority' && overview.data?.priority === 0 && <p className="customer-mail-context">
      <CustomerIcon name="note" />重点客户由你单独标记。从旧版升级时，原重点客户保留为 A 级，可在全部联系人筛选后重新标记。
    </p>}
    {showAdvanced && <Suspense fallback={<Empty>正在加载组合筛选…</Empty>}><AdvancedFilters key={active?.id}
      columns={available} catalog={catalog} filter={query.filter} close={()=>setShowAdvanced(false)}
      query={requestQuery} apply={filter=>{update({filter});setShowAdvanced(false)}} /></Suspense>}
    </div>
    <section className="customer-data" aria-label={board ? '客户看板' : '客户表格'}>
    {board ? <ContactBoard query={requestQuery} group={config.group_field ?? 'stage'} available={available} open={goHome} preview={openQuick} /> : <>
      {result.isPending && <div className="customer-loading" role="status">
        <span>正在读取客户…</span>
        <div aria-hidden="true">{[0, 1, 2, 3].map(line => <div key={line} />)}</div>
      </div>}
      {result.isError && <Problem error={result.error} />}
      {result.data && <>
        {result.data.rows.length === 0 ? <Empty>{query.quick_view === 'worklist' ? <>
          <p>工作清单中暂无符合条件的客户。其他客户仍可在全部客户中查看。</p><div className="row-actions">
            <button className="button" onClick={() => configure({ query: { ...defaultQuery, quick_view: 'worklist' } })}><CustomerIcon name="restore" />清除其他筛选</button>
            <button className="button" onClick={() => selectMetric('active', '全部客户')}><CustomerIcon name="users" />查看全部客户</button>
          </div>
        </> : isFiltered(query) || query.filter ? <>
          <p>没有符合筛选条件的客户。</p><button className="button" onClick={()=>configure({query:{...defaultQuery}})}>
            <CustomerIcon name="restore" />清除筛选
          </button>
        </> : <><p>当前没有客户记录。</p><div className="row-actions">
          <button className="button primary" onClick={create}><CustomerIcon name="plus" />新增客户</button>
          <button className="button" onClick={importCsv}><CustomerIcon name="upload" />导入客户 CSV</button>
        </div></>}</Empty> : <CustomerTable key={(active?.id ?? '') + JSON.stringify(requestQuery)} data={result.data.rows} available={available}
          bulkQuery={bulkQuery} selection={bulkSelection.key === bulkKey ? bulkSelection.data : { targets: {} }}
          setSelection={data => { if (liveBulkKey.current === bulkKey) setBulkSelection({ key: bulkKey, data }) }} filtering={requestQuery.keyword !== query.keyword}
          columns={columns} catalog={catalog} density={config.density ?? 'standard'} open={goHome} preview={openQuick} openOrders={id => goHome(id, 'orders')} activeRow={selected} order={query.order?.[0]}
          editCustomer={id => goHome(id, 'edit')} showMail={id => goHome(id, 'mail')} emailPreview={Boolean(active?.id.startsWith('mail_'))}
          followup={id => goHome(id, 'followup')} company={showCompany} addField={addColumnField} changeColumns={items => changeLayout({ columns: items })}
          resize={widths=>changeLayout({columns:columns.map(column=>({...column,width:widths[column.field]??column.width}))})}
          sort={field=>update({order:[{field,descending:query.order?.[0]?.field===field && !query.order[0].descending}]})} />}
        <div className="customer-list-footer">
          <span>{result.data.rows.length > 0 ? `第 ${offset + 1}–${offset + result.data.rows.length} 条` : '本页无记录'}</span>
          <label className="customer-page-size">每页 <Select aria-label="每页客户数" value={query.page_size ?? 20}
            onChange={event => update({page_size:Number(event.target.value) as 20|50|100})}>
            <option value="20">20</option><option value="50">50</option><option value="100">100</option>
          </Select> 条</label>
          <div className="customer-pagination" role="group" aria-label="客户分页">
            <IconButton label="上一页" disabled={!offset} onClick={() => setOffset(Math.max(0, offset - (query.page_size ?? 20)))}>
              <CustomerIcon name="back" />
            </IconButton>
            <span aria-current="page">第 {Math.floor(offset / (query.page_size ?? 20)) + 1} 页</span>
            <IconButton label="下一页" disabled={!result.data.has_more} onClick={() => setOffset(offset + (query.page_size ?? 20))}>
              <CustomerIcon name="arrow" />
            </IconButton>
          </div>
        </div>
      </>}
    </>}
    </section>
    <dialog className="contact-drawer" ref={drawer} aria-label="客户快捷查看"
      onKeyDown={event => {
        if (event.key === 'Escape' && !event.defaultPrevented && (event.target as HTMLElement).closest('dialog') === event.currentTarget) {
          event.preventDefault(); if (!(wide && query.quick_view === 'worklist')) close()
        }
      }}
      onClose={event => {
        if (event.currentTarget.open) return
        if (keepSelection.current) { keepSelection.current = false; return }
        setSelection(null); setQuickBusy(false)
        if (drawerTrigger.current?.getClientRects().length) drawerTrigger.current.focus({ preventScroll: true })
      }}>
      <div className="customer-drawer-grip" role="separator" aria-label="调整客户详情宽度" aria-orientation="vertical"
        aria-valuemin={420} aria-valuemax={720} aria-valuenow={drawerWidth} tabIndex={0}
        onPointerDown={event => event.currentTarget.setPointerCapture(event.pointerId)}
        onPointerMove={event => {
          if (event.currentTarget.hasPointerCapture(event.pointerId) && drawer.current)
            setWidth(drawer.current.getBoundingClientRect().right - event.clientX)
        }}
        onPointerUp={event => { if (drawer.current) setWidth(drawer.current.getBoundingClientRect().right - event.clientX, true) }}
        onKeyDown={event => {
          if (!drawer.current || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return
          event.preventDefault()
          setWidth(drawer.current.offsetWidth + (event.key === 'ArrowLeft' ? 16 : -16), true)
        }} />
      {selection && <ContactQuick key={selection.id + selection.sequence} id={selection.id} openHome={goHome} compose={compose} busyChange={setQuickBusy}
        previous={!board && selectedIndex > 0 ? () => openQuick(pageRows[selectedIndex - 1].id) : undefined}
        next={!board && selectedIndex >= 0 && selectedIndex < pageRows.length - 1 ? () => openQuick(pageRows[selectedIndex + 1].id) : undefined}
        close={wide && query.quick_view === 'worklist' ? undefined : close} />}
    </dialog>
  </section>
}

function ContactBoard({ query, group, available, open, preview }: {
  query: ContactQuery; group:string; available:AvailableColumn[]; open:(id:string)=>void; preview:(id:string)=>void
}) {
  const [drag,setDrag] = useState<ContactRow|null>(null)
  const cache = useQueryClient()
  const custom = available.find(column=>column.id===group)?.custom
  const groups: Array<{id:string|null; label:string; color?:string}> = group==='stage'
    ? Object.entries(stages).filter(([stage])=>!query.stage||stage===query.stage).map(([id,label])=>({id,label}))
    : [...(custom?.options.map(option=>({id:option.id,label:option.label+(option.archived?'（已归档）':''),color:option.color})) ?? []),{id:null,label:'未设置'}]
  const move = useMutation({
    mutationFn: async ({row,value}:{row:ContactRow;value:string|null}) => {
      if (group==='stage') return request({action:'update_cells',targets:[targetFor(row)],field:'stage',value:value??''},'cells_updated')
      return request({action:'patch_field_values',patch:{contact_id:row.id,expected_revision:row.record_revision,expected_epoch:row.data_epoch,
        entries:[{field_id:group,value:value?{type:'single_select',value}:null}]}},'saved')
    },
    onSuccess:()=>Promise.all([cache.invalidateQueries({queryKey:['contacts']}),cache.invalidateQueries({queryKey:['contact']}),
      cache.invalidateQueries({queryKey:['contact-fields']})]),
  })
  if (group!=='stage'&&!custom) return <Empty>此看板的分组字段已归档，请选择另一个字段。</Empty>
  return <>
    {move.isError && <Problem error={move.error} />}
    <div className="stage-board" aria-label="客户看板">
      {groups.map(item=><BoardColumn key={JSON.stringify({...query,offset:0,group,item:item.id})}
        query={query} group={group} value={item.id} label={item.label} color={item.color} open={open} preview={preview}
        groups={groups.filter(option=>!custom?.options.find(x=>x.id===option.id&&x.archived))}
        move={(row,value)=>move.mutate({row,value})} drag={drag} setDrag={setDrag} />)}
    </div>
  </>
}

function BoardColumn({ query, group, value, label, color, open, preview, groups, move, drag, setDrag }: {
  query:ContactQuery;group:string;value:string|null;label:string;color?:string;open:(id:string)=>void;preview:(id:string)=>void
  groups:Array<{id:string|null;label:string;color?:string}>;move:(row:ContactRow,value:string|null)=>void
  drag:ContactRow|null;setDrag:(row:ContactRow|null)=>void
}) {
  const [offset,setOffset]=useState(0)
  const filters: ContactQuery={...query,group:[group,value],offset,page_size:20,custom_columns:[]}
  const result=useQuery({queryKey:['contacts',filters],queryFn:()=>request({action:'list_contacts',query:filters},'contacts')})
  return <section className="stage-column" onDragOver={event=>{if(drag)event.preventDefault()}} onDrop={event=>{
    if(!drag)return
    event.preventDefault()
    setDrag(null)
    if(event.dataTransfer.getData('application/x-ftw-contact')===drag.id&&groups.some(x=>x.id===value))move(drag,value)
  }}>
    <h2>{group === 'stage' && value ? <span className="stage-tag" data-stage={value}>{label}</span>
      : color ? <span className="custom-field-value" style={colorStyle(color)}>{label}</span> : label}</h2>
    {result.isError&&<Problem error={result.error}/>}
    {result.isPending&&<small>正在读取…</small>}
    {result.data?.rows.length===0&&<small>暂无客户</small>}
    {result.data?.rows.map(row=><div className="stage-card" key={row.id} draggable={row.archived_at===null}
      onDragStart={event=>{setDrag(row);event.dataTransfer.setData('application/x-ftw-contact',row.id)}}
      onDragEnd={()=>setDrag(null)}>
      <button className="text-button" onClick={()=>open(row.id)}>{row.display_name}</button>
      <button type="button" className="text-button stage-card-preview" onClick={() => preview(row.id)} aria-label={'快速查看 ' + row.display_name}><CustomerIcon name="contact" />快速查看</button>
      <small>{[row.company_name,row.country_region,row.primary_interest].filter(Boolean).join(' · ')}</small>
      {row.archived_at===null&&<Select statusField={group === 'stage' ? 'stage' : undefined} optionColors={Object.fromEntries(groups.filter(item=>item.id && item.color).map(item=>[item.id!,item.color!]))} aria-label={'移动客户 ' + row.display_name} value={value??''}
        onChange={event=>move(row,event.target.value||null)}>
        {!groups.some(item=>item.id===value)&&<option value={value??''} disabled>{label}</option>}
        {groups.map(item=><option key={item.id??'unset'} value={item.id??''}>{item.label}</option>)}
      </Select>}
    </div>)}
    {result.data&&<Pagination offset={offset} more={result.data.has_more} change={setOffset}/>}
  </section>
}

function StateFilter({ field, catalog, value, change }: {
  field: string; catalog: StateOption[]; value: string; change: (value: string) => void
}) {
  const option = findState(catalog, field, value)
  return <Select statusField={field === 'sample_status' ? 'sample' : field === 'customer_level' ? 'level' : undefined} value={option?.code ?? value} onChange={event => change(event.target.value)}>
    <option value="">全部</option>
    {value && !option && <option value={value}>历史值 · {value}</option>}
    {catalog.filter(item => item.field === field).map(item => <option key={item.code} value={item.code}>{item.label}</option>)}
  </Select>
}

function isFiltered(query: ContactQuery) {
  return Boolean(query.keyword || query.quick_view || query.country || query.stage || query.level ||
    query.customer_type || query.source || query.sample_status || query.archive !== 'active')
}
