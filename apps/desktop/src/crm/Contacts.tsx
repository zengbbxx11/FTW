import { Select } from '../ui/Select'
import { colorStyle } from '../ui/colors'
import { lazy, Suspense, useDeferredValue, useEffect, useRef, useState, type CSSProperties } from 'react'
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
import { ContactDetail } from './ContactDetail'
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

export function ContactList({ compose, history, files, company, create, importCsv, quality, samples, initialView, onViewChange, viewRequestSequence }: {
  compose: (contact: Contact) => void; history: (id: string) => void; files: (id: string) => void; create: () => void
  company: (id: string) => void; importCsv: () => void; quality: (duplicates?: boolean) => void; samples: () => void; initialView?: string
  onViewChange?: (view: 'worklist' | 'all' | null) => void
  viewRequestSequence?: number
}) {
  const catalog = useStateCatalog()
  const fields = useCustomerFields()
  const views = useSavedViews()
  const records = views.data?.views ?? []
  const [activeId,setActiveId] = useState(initialView ?? '')
  const [preset, setPreset] = useState<string | null>(initialView === 'all' ? 'active' : initialView ?? null)
  const [temporaryLabel, setTemporaryLabel] = useState<string | null>(null)
  const active = records.find(view => view.id === activeId && !view.archived) ?? records.find(view => view.is_default)
  const [local,setLocal] = useState<{ id: string; revision: number | null; config: ViewConfig } | null>(null)
  const [offset,setOffset] = useState(0)
  const [showAdvanced,setShowAdvanced] = useState(false)
  const [manageFields,setManageFields] = useState(false)
  const [newField, setNewField] = useState(false)
  const [columnNotice, setColumnNotice] = useState('')
  const layout = useViewLayout(active, (id, from, to, patch) => setLocal(current => current?.id === id
    ? { ...current, revision: current.revision === from ? to : current.revision, config: { ...current.config, ...patch } } : current))
  const baseConfig = { ...(local?.id === (active?.id ?? '') ? local.config : active?.config ?? {}), ...layout.draft }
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
  const requestedViewHidden = !views.isPending && (initialView === 'all' || initialView === 'worklist') && preset !== null
    && !records.some(view => view.id === initialView && !view.archived && !view.hidden)
  const shownTemporaryLabel = temporaryLabel ?? (requestedViewHidden ? (initialView === 'all' ? '全部联系人' : '客户工作清单') : null)
  useEffect(() => { onViewChange?.(navigationView) }, [navigationView, onViewChange])
  const keyword = useDeferredValue(query.keyword)
  const requestQuery = { ...query, keyword }
  const bulkQuery: ContactQuery = { ...requestQuery, offset: 0, order: [], custom_columns: [], page_size: undefined, sort: 'updated' }
  const bulkKey = (active?.id ?? '') + JSON.stringify(bulkQuery)
  const liveBulkKey = useRef(bulkKey)
  useEffect(() => { liveBulkKey.current = bulkKey }, [bulkKey])
  const [bulkSelection, setBulkSelection] = useState<{ key: string; data: BulkSelection }>({ key: '', data: { targets: {} } })
  const [selection, setSelection] = useState<{ id: string; entry?: 'edit' | 'mail' | 'followup' | 'orders'; sequence: number } | null>(null)
  const selected = selection?.id ?? null
  const [drawerWidth, setDrawerWidth] = useState<number | undefined>(undefined)
  const drawer = useRef<HTMLDialogElement>(null)
  const drawerTrigger = useRef<HTMLElement | null>(null)
  const search = useRef<HTMLInputElement>(null)
  function open(id: string, entry?: 'edit' | 'mail' | 'followup' | 'orders') {
    const dialog = drawer.current
    if (!dialog) return
    if (!dialog.open) {
      drawerTrigger.current = document.activeElement as HTMLElement
      if (window.matchMedia(wideDrawer).matches) dialog.show()
      else dialog.showModal()
    }
    setSelection(previous => ({ id, entry, sequence: (previous?.sequence ?? 0) + 1 }))
  }
  const close = () => drawer.current?.close()
  function showCompany(id: string) { close(); setSelection(null); company(id) }
  useEffect(() => {
    const media = window.matchMedia(wideDrawer)
    function resize() {
      const dialog = drawer.current
      if (!dialog?.open) return
      dialog.close()
      if (media.matches) dialog.show()
      else dialog.showModal()
    }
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
  function configure(change: Partial<ViewConfig>, reset = true) {
    setPreset(null)
    setLocal({ id: active?.id ?? '', revision: local?.id === active?.id ? local?.revision ?? null : active?.revision ?? null,
      config: { ...config, ...change } })
    if (reset) setOffset(0)
  }
  function update(change: Partial<ContactQuery>) {
    if (Object.keys(change).some(key => !['order', 'sort', 'page_size'].includes(key))) {
      setBulkSelection({ key: '', data: { targets: {} } })
    }
    const next = { ...config.query, ...change }
    configure({ query:next })
  }
  function select(id: string) {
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
  const sideStyle = drawerWidth === undefined ? undefined : { '--customer-drawer-width': drawerWidth + 'px' } as CSSProperties
  const setWidth = (width: number) => setDrawerWidth(Math.max(340, Math.min(620, width)))
  if (manageFields) return <FieldManager initialNew={newField} back={() => setManageFields(false)} created={id => {
    const displaced = projection.length >= 12 ? projection.at(-1) : undefined
    layout.change({ columns: [...columns.filter(column => column.field !== id).map(column => column.field === displaced ? { ...column, hidden: true } : column), { field: id, label: null, width: 148, hidden: false }] })
    setColumnNotice(displaced ? '新属性已显示。当前视图最多同时显示 12 个自定义属性，已收起最后一个旧属性，可在属性与列设置中调整。' : '')
    setManageFields(false)
  }} />
  return <section className="contact-workbench" aria-label="客户管理" style={sideStyle}>
    <div className="customer-command">
    <header className="page-heading customer-heading">
      <div><h1>客户管理</h1><p>
        {overview.data && <><strong>{overview.data.active.toLocaleString('zh-CN')}</strong> 位客户 · </>}
        {active?.id === 'mail_no_reply' ? '按最新 SMTP / IMAP 记录计算' : '管理客户资料、样品进度与邮件往来'}
      </p></div>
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
    {overview.data && <div className="customer-overview" aria-label="客户分类统计">
      {([
        ['worklist', '客户工作清单', 'users'], ['priority', '重点客户', 'star'], ['sample', '样品客户', 'box'],
        ['in_progress', '跟进中', 'growth'],
      ] as const).map(([key, label, symbol]) => {
        const count = key === 'worklist' ? (worklistCount.isError ? undefined : worklistCount.data?.total) : overview.data![key]
        const countStatus = key === 'worklist' && count === undefined ? (worklistCount.isError ? '数量读取失败' : '数量读取中') : undefined
        return <button type="button" className="customer-metric" key={key} data-metric={key} aria-pressed={metricScope(query) === key}
          title={key === 'sample' ? '统计有进行中样品单或寄送批次的客户；没有单据时使用原样品进度。' : undefined} onClick={() => selectMetric(key,label)}>
          <span className="customer-metric-icon"><CustomerIcon name={symbol} /></span>
          <div><strong aria-label={countStatus} title={countStatus}>{count === undefined ? '—' : count.toLocaleString('zh-CN')}</strong><span>{label}</span></div>
        </button>
      })}
    </div>}
    <SavedViewBar views={records} active={active} config={config} available={available} catalog={catalog} manageFields={manageColumnFields} savingLayout={layout.busy}
      selectedId={shownTemporaryLabel ? null : active?.id} temporaryLabel={shownTemporaryLabel}
      baseRevision={local?.id === active?.id ? local?.revision ?? null : preset && active && metricScope(active.config.query ?? {}) !== metricScope(config.query ?? {}) && !shownTemporaryLabel ? active.revision : null}
      counts={overview.data} select={select} saved={select} />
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
      {!board && <ColumnSettings available={available} saved={columns} change={items=>layout.change({columns:items})}
        density={config.density ?? 'standard'} setDensity={density => layout.change({density})}
        manageFields={manageColumnFields} />}
      {!board && <button type="button" className="button" onClick={addColumnField}><CustomerIcon name="plus" />添加属性</button>}
      {!board && <button type="button" className="button" onClick={() => layout.change({ columns: initialColumnsForView(active?.id), density: 'standard' })}><CustomerIcon name="restore" />恢复默认列布局</button>}
      <small role="status">{layout.busy ? '正在记住列布局…' : '列布局自动记住'}</small>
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
    {showAdvanced && <Suspense fallback={<Empty>正在加载组合筛选…</Empty>}><AdvancedFilters key={active?.id}
      columns={available} catalog={catalog} filter={query.filter} close={()=>setShowAdvanced(false)}
      query={requestQuery} apply={filter=>{update({filter});setShowAdvanced(false)}} /></Suspense>}
    </div>
    <section className="customer-data" aria-label={board ? '客户看板' : '客户表格'}>
    {board ? <ContactBoard query={requestQuery} group={config.group_field ?? 'stage'} available={available} open={open} /> : <>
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
          columns={columns} catalog={catalog} density={config.density ?? 'standard'} open={open} openOrders={id => open(id, 'orders')} activeRow={selected} order={query.order?.[0]}
          editCustomer={id => open(id, 'edit')} showMail={id => open(id, 'mail')} emailPreview={Boolean(active?.id.startsWith('mail_'))}
          followup={id => open(id, 'followup')} company={showCompany} addField={addColumnField} changeColumns={items => layout.change({ columns: items })}
          resize={widths=>layout.change({columns:columns.map(column=>({...column,width:widths[column.field]??column.width}))})}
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
    <dialog className="contact-drawer" ref={drawer} aria-label="客户详情"
      onKeyDown={event => {
        if (event.key === 'Escape' && !event.defaultPrevented && (event.target as HTMLElement).closest('dialog') === event.currentTarget) close()
      }}
      onClose={event => {
        if (event.currentTarget.open) return
        setSelection(null)
        drawerTrigger.current?.focus()
      }}>
      <div className="customer-drawer-grip" role="separator" aria-label="调整客户详情宽度" aria-orientation="vertical"
        aria-valuemin={340} aria-valuemax={620} aria-valuenow={drawerWidth ?? 460} tabIndex={0}
        onPointerDown={event => event.currentTarget.setPointerCapture(event.pointerId)}
        onPointerMove={event => {
          if (event.currentTarget.hasPointerCapture(event.pointerId) && drawer.current)
            setWidth(drawer.current.getBoundingClientRect().right - event.clientX)
        }}
        onKeyDown={event => {
          if (!drawer.current || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return
          event.preventDefault()
          setWidth(drawer.current.offsetWidth + (event.key === 'ArrowLeft' ? 16 : -16))
        }} />
      <header className="contact-drawer-header"><span className="font-semibold">客户详情</span>
        <div className="row-actions">
          {!board && <><IconButton label="上一位客户" disabled={selectedIndex < 1}
            onClick={() => open(pageRows[selectedIndex - 1].id)}><CustomerIcon name="back" /></IconButton>
            <IconButton label="下一位客户" disabled={selectedIndex < 0 || selectedIndex >= pageRows.length - 1}
              onClick={() => open(pageRows[selectedIndex + 1].id)}><CustomerIcon name="arrow" /></IconButton></>}
          <IconButton autoFocus label="关闭详情" onClick={close}><CustomerIcon name="close" /></IconButton>
        </div>
      </header>
      <div className="contact-drawer-body" role="region" aria-label="客户资料和跟进" tabIndex={0}>
        {selection && <ContactDetail key={selection.id + selection.sequence} id={selection.id} entry={selection.entry} back={close} openRelated={open} compose={compose} history={history} files={files} company={showCompany} drawer />}
      </div>
    </dialog>
  </section>
}

function ContactBoard({ query, group, available, open }: {
  query: ContactQuery; group:string; available:AvailableColumn[]; open:(id:string)=>void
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
        query={query} group={group} value={item.id} label={item.label} color={item.color} open={open}
        groups={groups.filter(option=>!custom?.options.find(x=>x.id===option.id&&x.archived))}
        move={(row,value)=>move.mutate({row,value})} drag={drag} setDrag={setDrag} />)}
    </div>
  </>
}

function BoardColumn({ query, group, value, label, color, open, groups, move, drag, setDrag }: {
  query:ContactQuery;group:string;value:string|null;label:string;color?:string;open:(id:string)=>void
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
