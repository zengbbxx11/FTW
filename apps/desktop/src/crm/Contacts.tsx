import { Select } from '../ui/Select'
import { colorStyle } from '../ui/colors'
import { lazy, Suspense, useDeferredValue, useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { dateInput, dateLabel, findState, fromDateInput, methodKinds, outreachLabels, request, sourceLabel, stages,
  type Contact, type ContactInput, type ContactQuery, type Duplicate, type Interest, type Method, type MethodKind, type Outreach, type Stage, type StateOption, type ContactRow } from './api'
import { ConfirmButton, Duplicates, Empty, Field, Pagination, Problem } from './components'
import { Timeline } from './Timeline'
import { mailCall, mailError, states as mailStates } from '../mail/api'
import { CustomerFieldPanel, FieldManager, NewCustomerFields, useCustomerFields } from './Fields'
import { fieldEntries, type FieldValue } from './fieldTypes'
import CustomerTable, { CustomerCellEditor, targetFor, type BulkSelection } from './CustomerTable'
import { ColumnSettings, SavedViewBar, useSavedViews } from './SavedViews'
import { availableColumns, columnsWithDefaults, initialColumnsForView, systemColumns, type AvailableColumn, type CellTarget, type ViewConfig } from './viewTypes'
import { ActionMenu, IconButton, MenuAction, ToolPopover } from '../ui/WorkbenchUI'

import { CustomerIcon } from './CustomerIcon'
import { LeadEvidencePanel } from './LeadEvidence'
import { ContactHistory } from './ContactHistory'
import { useViewLayout } from './useViewLayout'
import { metricScope } from './viewSummary'
import { CustomerOrders, OrderSummary, useOrders } from './Orders'
import { StatusColorSettings } from './StatusColors'
import { SampleQuickEditor, sampleSummary } from './SampleQuickEditor'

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

const blank: ContactInput = {
  display_name: '', company_name: '', country_region: '', customer_type: '', customer_source: '', customer_level: '',
  stage: 'prospect', first_contact_channel: '', primary_language: '', main_need: '', sample_status: '',
  bulk_order_status: '', first_contact_at: null, last_contact_at: null, website_url: '', alibaba_buyer_id: '',
  notes: '', methods: [], interests: [],
}
const textFields = [
  ['company_name', '公司或店铺'], ['country_region', '国家或地区'], ['customer_level', '客户等级'],
  ['customer_type', '客户类型'], ['customer_source', '客户来源'], ['first_contact_channel', '首次沟通渠道'],
  ['primary_language', '主要沟通语言'], ['sample_status', '样品进度'], ['bulk_order_status', '批量订单进度'],
  ['website_url', '网站或店铺地址'], ['alibaba_buyer_id', '阿里买家 ID'],
] as const

const editorGroups = {
  basic: '基本信息', channels: '联系方式', business: '业务状态', interests: '产品兴趣',
  custom: '自定义属性', notes: '备注与需求',
} as const
type EditorGroup = keyof typeof editorGroups

function revealEditorSection(id: string) {
  const section = document.getElementById(id)
  if (!section) return
  if (section instanceof HTMLDetailsElement) section.open = true
  section.scrollIntoView({ block: 'start' })
  section.focus({ preventScroll: true })
}

export type CompanyIdentity = Pick<ContactInput, 'company_name' | 'country_region'>

export function ContactEditor({ record, saved, cancel, initialGroup = 'basic', initialCompany, companyProfile, initialInput }: {
  record?: Contact; saved: (id: string) => void; cancel: () => void; initialGroup?: EditorGroup; initialCompany?: CompanyIdentity
  companyProfile?: CellTarget
  initialInput?: Partial<ContactInput>
}) {
  const [input, setInput] = useState(record?.input ?? { ...blank, ...initialCompany, ...initialInput })
  const [original, setOriginal] = useState(input)
  const [group, setGroup] = useState<EditorGroup>(initialGroup)
  const [managingFields, setManagingFields] = useState(false)
  const header = useRef<HTMLDivElement>(null)
  const discard = useRef<HTMLDialogElement>(null)
  const sectionPrefix = useId()
  const [custom, setCustom] = useState<Record<string, FieldValue | null>>({})
  const [confirmedRelationship, setConfirmedRelationship] = useState(false)
  const [base, setBase] = useState(() => record && { revision: record.record_revision, epoch: record.data_epoch })
  const changed = record && base && (record.record_revision !== base.revision || record.data_epoch !== base.epoch)
  const catalog = useStateCatalog()
  const existingOrders = useOrders(record?.id ?? '', true)
  const [duplicate, setDuplicate] = useState<Duplicate[]>([])
  const cache = useQueryClient()
  const mutation = useMutation({
    mutationFn: (allow: boolean) => request(record && base
      ? { action: 'save_contact_checked', id: record.id, input, allow_duplicate: allow, expected_revision: base.revision, expected_epoch: base.epoch }
      : { action: 'create_contact_with_fields', input, allow_duplicate: allow, entries: fieldEntries(custom), company: companyProfile, confirmed_relationship: confirmedRelationship }, 'saved', 'duplicates'),
    onSuccess: async result => {
      if (result.kind === 'duplicates') { setDuplicate(result.matches); return }
      await Promise.all([
        cache.invalidateQueries({ queryKey: ['contacts'] }), cache.invalidateQueries({ queryKey: ['contact', result.id] }),
        cache.invalidateQueries({ queryKey: ['lead'] }),
      ])
      saved(result.id)
    },
  })
  const update = <K extends keyof ContactInput>(key: K, value: ContactInput[K]) => {
    setDuplicate([])
    setInput(current => ({ ...current, [key]: value }))
  }
  const updateMethod = (index: number, changes: Partial<Method>) => {
    const next = { ...input.methods[index], ...changes }
    update('methods', input.methods.map((method, position) => position === index ? next
      : next.is_primary && method.kind === next.kind ? { ...method, is_primary: false } : method))
  }
  const updateInterest = (index: number, changes: Partial<Interest>) =>
    update('interests', input.interests.map((interest, position) => position === index ? { ...interest, ...changes } : interest))

  const dirty = input !== original || Object.keys(custom).length > 0 || confirmedRelationship
  function cancelEdit() {
    if (!mutation.isPending) {
      if (dirty) discard.current?.showModal()
      else cancel()
    }
  }
  function goTo(item: EditorGroup) {
    setGroup(item)
    revealEditorSection(sectionPrefix + item)
  }
  function addMethod(kind: MethodKind) {
    update('methods', [...input.methods, { kind, value: '', label: '',
      is_primary: !input.methods.some(method => method.kind === kind), is_verified: false }])
  }
  useEffect(() => {
    const bar = header.current
    const editor = bar?.parentElement
    if (!bar || !editor) return
    const measure = () => editor.style.setProperty('--editor-header-height', bar.offsetHeight + 'px')
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(bar)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (initialGroup === 'basic') return
    const frame = requestAnimationFrame(() => revealEditorSection(sectionPrefix + initialGroup))
    return () => cancelAnimationFrame(frame)
  }, [initialGroup, sectionPrefix])
  function fieldsFor(keys: Array<typeof textFields[number][0]>) {
    return keys.map(key => {
      const label = textFields.find(([field]) => field === key)![1]
      const hasOrder = (key === 'sample_status' || key === 'bulk_order_status') && existingOrders.data?.orders.some(order => order.input.kind === (key === 'sample_status' ? 'sample' : 'bulk'))
      return <Field key={key} label={label}>
        {hasOrder ? <><input readOnly value="由单据汇总，请在具体单据中修改" /><small>原有客户字段作为历史信息保留。</small></> : <>
        {initialCompany && !companyProfile && (key === 'company_name' || key === 'country_region') ? <input readOnly value={input[key]} /> : catalog.some(option => option.field === key)
          ? <StateSelect field={key} catalog={catalog} value={input[key]} change={value => update(key, value)} />
          : <input type={key === 'website_url' ? 'url' : 'text'} value={input[key]} onChange={event => update(key, event.target.value)} />}
        {key === 'customer_source' && <small>在哪里发现这位客户，例如展会或平台。</small>}
        {key === 'first_contact_channel' && <small>首次通过什么渠道联系，例如邮件或电话。</small>}
        {key === 'customer_level' && <small>A 级为重点客户，等级由你或 Agent 按资料维护。</small>}
        </>}
      </Field>
    })
  }

  return <>
  <form className="contact-editor" onSubmit={event => { event.preventDefault(); mutation.mutate(false) }}
    onKeyDown={event => {
      if (event.key === 'Escape' && !(event.target as HTMLElement).closest('.confirmation')) {
        event.stopPropagation()
        event.preventDefault()
        cancelEdit()
      }
    }}
    onInvalidCapture={event => {
      const details = (event.target as HTMLElement).closest('details')
      if (details) details.open = true
    }}>
    <div ref={header} className="contact-editor-status"><header className="page-heading contact-editor-heading">
      <div><h1>{record ? '编辑客户' : '新增客户'}</h1>
        <p>{record ? record.input.display_name : '先填写基本信息，联系方式和其他资料可随时补充。'}</p></div>
      <div className="row-actions">
        <button className="button" type="button" disabled={mutation.isPending} onClick={cancelEdit}><CustomerIcon name="close" />取消</button>
        <button className="button primary" type="submit" disabled={mutation.isPending}><CustomerIcon name="check" />{mutation.isPending ? '正在保存…' : '保存客户'}</button>
      </div>
    </header>
    {changed && <div className="alert warning" role="status">客户资料已更新，当前输入仍保留。
      <ConfirmButton label="放弃本次编辑并读取最新的客户资料？" onConfirm={() => {
        setOriginal(record.input)
        setInput(record.input)
        setBase({ revision: record.record_revision, epoch: record.data_epoch })
        setDuplicate([])
        mutation.reset()
      }}>重新载入客户资料</ConfirmButton>
    </div>}
    {mutation.isError && <Problem error={mutation.error} />}
    <Duplicates matches={duplicate}><button className="button" type="button" disabled={mutation.isPending} onClick={() => mutation.mutate(true)}>确认继续保存</button></Duplicates>
    </div>
    <div className="editor-workspace">
    <nav className="editor-nav" aria-label="客户表单分区">{(Object.entries(editorGroups) as Array<[EditorGroup, string]>)
      .filter(([key]) => key !== 'custom' || !record).map(([key,label]) =>
        <button type="button" key={key} aria-controls={sectionPrefix + key}
          aria-current={group === key ? 'location' : undefined} onClick={() => goTo(key)}>
          <CustomerIcon name={key === 'basic' ? 'contact' : key === 'channels' ? 'mail' : key === 'interests' ? 'box' : key === 'notes' ? 'note' : 'settings'} />{label}
        </button>)}</nav>
    <fieldset className="editor-fields" disabled={mutation.isPending}
      onFocusCapture={event => {
        const section = (event.target as HTMLElement).closest<HTMLElement>('[data-editor-group]')
        if (section) setGroup(section.dataset.editorGroup as EditorGroup)
      }}>
      <section className="panel" id={sectionPrefix+'basic'} data-editor-group="basic" data-active={group === 'basic'} tabIndex={-1}>
        <h2><CustomerIcon name="contact" />基本信息</h2>
        <div className="form-grid">
          <Field label="联系人 / 客户称呼 *"><input required autoFocus={initialGroup === 'basic'} placeholder="联系人姓名，也可先填写公司称呼" value={input.display_name} onChange={e => update('display_name', e.target.value)} /></Field>
          {fieldsFor(['company_name','country_region'])}
          <Field label="客户阶段"><Select statusField="stage" value={input.stage} onChange={e => update('stage', e.target.value as Stage)}>
            {Object.entries(stages).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </Select></Field>
          {fieldsFor(['customer_level','customer_source'])}
        </div>
        {!record && <label><input type="checkbox" checked={confirmedRelationship} onChange={event => setConfirmedRelationship(event.target.checked)} /> 已通过其他渠道与这位客户进行过业务沟通</label>}
      </section>
      <section className="panel" id={sectionPrefix+'channels'} data-editor-group="channels" data-active={group === 'channels'} tabIndex={-1}>
        <div className="section-heading"><h2><CustomerIcon name="mail" />联系方式</h2></div>
        <div className="form-grid">{fieldsFor(['website_url','primary_language'])}</div>
        <div className="row-actions editor-channel-tools">
          <button className="button" type="button" disabled={input.methods.length >= 12} onClick={() => addMethod('email')}><CustomerIcon name="mail" />添加邮箱</button>
          <button className="button" type="button" disabled={input.methods.length >= 12} onClick={() => addMethod('phone')}><CustomerIcon name="plus" />添加电话 / 其他渠道</button>
        </div>
        {input.methods.map((method, index) => (
          <div className="form-grid collection-row" key={method.id ?? 'new-method-' + index}>
            <Field label="渠道类型"><Select value={method.kind} onChange={e => updateMethod(index, { kind: e.target.value as MethodKind })}>
              {Object.entries(methodKinds).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </Select></Field>
            <Field label="账号"><input required autoFocus={!method.id && !method.value} type={method.kind === 'email' ? 'email' : 'text'}
              value={method.value} onChange={e => updateMethod(index, { value: e.target.value, is_verified: false })} /></Field>
            <Field label="渠道备注"><input value={method.label} onChange={e => updateMethod(index, { label: e.target.value })} /></Field>
            <div className="row-actions"><label><input type="checkbox" checked={method.is_primary} onChange={e => updateMethod(index, { is_primary: e.target.checked })} />主要</label>
              <label><input type="checkbox" checked={method.is_verified} onChange={e => updateMethod(index, { is_verified: e.target.checked })} />已核实</label>
              <button type="button" className="text-button" onClick={() => update('methods', input.methods.filter((_, i) => i !== index))}>移除</button></div>
          </div>
        ))}
      </section>
      <details className="panel editor-section" id={sectionPrefix+'business'} data-editor-group="business" data-active={group === 'business'} tabIndex={-1}>
        <summary><CustomerIcon name="settings" />业务状态<span>客户类型 · 样品 · 批量订单</span></summary>
        <div className="form-grid">
          {fieldsFor(['customer_type','first_contact_channel','sample_status','bulk_order_status','alibaba_buyer_id'])}
          <Field label="人工记录的首次联系时间"><input type="datetime-local" value={dateInput(input.first_contact_at)}
            onChange={e => update('first_contact_at', fromDateInput(e.target.value))} /></Field>
          <Field label="人工记录的最近联系时间"><input type="datetime-local" value={dateInput(input.last_contact_at)}
            onChange={e => update('last_contact_at', fromDateInput(e.target.value))} /></Field>
        </div>
      </details>
      <details className="panel editor-section" id={sectionPrefix+'interests'} data-editor-group="interests" data-active={group === 'interests'} tabIndex={-1}><summary><CustomerIcon name="box" />产品兴趣{input.interests.length > 0 && ' · ' + input.interests.length}</summary>
        <div className="section-heading"><button className="button" type="button" disabled={input.interests.length >= 20}
          onClick={() => update('interests', [...input.interests, { product_text: '', intent_quantity: null, quantity_is_estimate: false, requirement: '' }])}>添加产品</button></div>
        {input.interests.map((interest, index) => (
          <div className="form-grid collection-row" key={interest.id ?? 'new-interest-' + index}>
            <Field label="型号或品类"><input required value={interest.product_text} onChange={e => updateInterest(index, { product_text: e.target.value })} /></Field>
            <Field label="意向数量"><input type="number" min="0" max="9000000000000000" step="1" value={interest.intent_quantity ?? ''}
              onChange={e => updateInterest(index, { intent_quantity: e.target.value ? e.target.valueAsNumber : null })} /></Field>
            <Field label="采购要求"><input value={interest.requirement} onChange={e => updateInterest(index, { requirement: e.target.value })} /></Field>
            <div className="row-actions"><label><input type="checkbox" checked={interest.quantity_is_estimate}
              onChange={e => updateInterest(index, { quantity_is_estimate: e.target.checked })} />估算</label>
              <button className="text-button" type="button" onClick={() => update('interests', input.interests.filter((_, i) => i !== index))}>移除</button></div>
          </div>
        ))}
      </details>
      {!record && <details className="panel editor-section" id={sectionPrefix+'custom'} data-editor-group="custom"
        data-active={group === 'custom'} tabIndex={-1}>
        <summary><CustomerIcon name="settings" />自定义属性</summary>
        <NewCustomerFields values={custom} manage={() => setManagingFields(true)}
          change={(id, value) => setCustom(old => ({ ...old, [id]: value }))} />
      </details>}
      <details className="panel editor-section" id={sectionPrefix+'notes'} data-editor-group="notes" data-active={group === 'notes'} tabIndex={-1}>
        <summary><CustomerIcon name="note" />备注与需求</summary><div className="form-grid">
          <Field label="主要需求"><textarea rows={3} value={input.main_need} onChange={e => update('main_need', e.target.value)} /></Field>
          <Field label="备注"><textarea rows={3} value={input.notes} onChange={e => update('notes', e.target.value)} /></Field>
        </div>
      </details>
    </fieldset>
    <aside className="editor-guide" aria-label="填写提示">
      <h2>填写进度</h2>
      <ul className="editor-progress">
        <li data-complete={Boolean(input.display_name.trim())}><CustomerIcon name={input.display_name.trim() ? 'checkCircle' : 'contact'} />{input.display_name.trim() ? '已有客户名称' : '待填写客户名称'}</li>
        <li data-complete={input.methods.some(method => method.value.trim())}><CustomerIcon name="mail" />{input.methods.filter(method => method.value.trim()).length} 个联系渠道</li>
        <li data-complete={input.interests.some(interest => interest.product_text.trim())}><CustomerIcon name="box" />{input.interests.filter(interest => interest.product_text.trim()).length} 项产品兴趣</li>
      </ul>
      <h2>保存时检查</h2>
      <ul><li>姓名、邮箱与网址格式</li><li>现有客户与候选客户中的可能重复项</li></ul>
    </aside>
    </div>
    <dialog ref={discard} className="confirmation" aria-label="放弃客户编辑">
      <p>放弃本次修改并返回？</p><div className="form-footer">
        <button className="button" type="button" onClick={() => discard.current?.close()}>继续编辑</button>
        <button className="button" type="button" onClick={cancel}>放弃修改</button>
      </div>
    </dialog>
  </form>
  {managingFields && <NewCustomerFieldManager close={() => { setManagingFields(false); goTo('custom') }} />}
  </>
}

function NewCustomerFieldManager({ close }: { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { dialog.current?.showModal() }, [])
  return <dialog ref={dialog} className="customer-editor-dialog" aria-label="客户字段" onClose={close}>
    <FieldManager back={() => dialog.current?.close()} backLabel="返回新增客户" />
  </dialog>
}

function CustomerEditorDialog({ record, group, close }: { record: Contact; group: EditorGroup; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { dialog.current?.showModal() }, [])
  return <dialog className="customer-editor-dialog" ref={dialog} aria-label="编辑客户" onCancel={event => event.preventDefault()}>
    <ContactEditor record={record} initialGroup={group} cancel={close} saved={close} />
  </dialog>
}

const detailSections = { overview: '基本资料', channels: '联系渠道', interests: '采购需求', orders: '样品与订单', activity: '跟进记录', mail: '邮件往来', evidence: '调查证据', changes: '变更历史' } as const
const detailIcons = { overview: 'contact', channels: 'mail', interests: 'box', orders: 'box', activity: 'activity', mail: 'send', evidence: 'note', changes: 'clock' } as const
const quickFields = [
  ['company', 'company_name'], ['country', 'country_region'], ['stage', 'stage'],
  ['level', 'customer_level'], ['sample', 'sample_status'],
] as const

function outreachSyncLabel(outreach: Outreach) {
  if (outreach.outreach_last_sent_at === null) return '暂无主动开发发信'
  if (outreach.outreach_sync_at === null) return '尚未同步'
  const time = dateLabel(outreach.outreach_sync_at)
  if (outreach.outreach_sync_outcome !== 'ok') return `同步未完成 · ${time}`
  return outreach.outreach_sync_at > outreach.outreach_last_sent_at ? `已同步 · ${time}` : `同步早于最近发信 · ${time}`
}

function generalSyncLabel(outreach: Outreach) {
  if (outreach.last_sent_at === null) return '暂无关联发信'
  if (outreach.sync_at === null) return '尚未同步'
  const time = dateLabel(outreach.sync_at)
  if (outreach.sync_outcome !== 'ok') return `同步未完成 · ${time}`
  return outreach.sync_at > outreach.last_sent_at ? `已同步 · ${time}` : `同步早于最近发信 · ${time}`
}

export function ContactDetail({ id, entry, back, openRelated, compose, history, files, company, drawer }: {
  id: string; back: () => void; openRelated: (id: string) => void; compose: (contact: Contact) => void; history: (id: string) => void
  files: (id: string) => void; company: (id: string) => void; drawer?: boolean; entry?: 'edit' | 'edit-channels' | 'edit-business' | 'mail' | 'followup' | 'orders'
}) {
  const [editing, setEditing] = useState<EditorGroup | null>(entry === 'edit' ? 'basic' : entry === 'edit-channels' ? 'channels' : entry === 'edit-business' ? 'business' : null)
  const [section, setSection] = useState<keyof typeof detailSections>(entry === 'mail' ? 'mail' : entry === 'followup' ? 'activity' : entry === 'orders' ? 'orders' : 'overview')
  const [copy, setCopy] = useState('')
  const [showEmpty, setShowEmpty] = useState(false)
  const [startFollowup, setStartFollowup] = useState(entry === 'followup')
  const [propertyEditor, setPropertyEditor] = useState<{ field: string; anchor: HTMLButtonElement } | null>(null)
  const catalog = useStateCatalog()
  const cache = useQueryClient()
  const query = useQuery({ queryKey: ['contact', id], queryFn: () => request({ action: 'get_contact', id }, 'contact') })
  const overview = useQuery({ queryKey: ['development-overview', id], queryFn: () => request({ action: 'development_overview', id }, 'development_overview') })
  const existingOrders = useOrders(id, true)
  const recent = useQuery({
    queryKey: ['activities', id, '', 0],
    enabled: Boolean(drawer && section === 'overview' && !editing),
    queryFn: () => request({ action: 'list_activities', contact_id: id, event_type: '', offset: 0 }, 'activities'),
  })
  const archive = useMutation({
    mutationFn: ({ archived, target }: { archived: boolean; target: CellTarget }) =>
      request({ action: 'set_contact_archive', target, archived }, 'saved'),
    onSuccess: () => Promise.all([
      cache.invalidateQueries({ queryKey: ['contacts'] }), cache.invalidateQueries({ queryKey: ['contact', id] }),
    ]),
  })
  const relationship = useMutation({
    mutationFn: ({ target, confirmed }: { target: CellTarget; confirmed: boolean }) =>
      request({ action: 'set_business_relationship', targets: [target], confirmed }, 'cells_updated'),
    onSuccess: () => Promise.all([cache.invalidateQueries({ queryKey: ['development-overview', id] }), cache.invalidateQueries({ queryKey: ['contacts'] })]),
  })
  if (!query.data) return <>{!drawer && <button className="button" onClick={back}>返回客户列表</button>}
    {query.isError ? <Problem error={query.error} /> : <Empty>正在读取客户…</Empty>}</>
  const record = query.data.record
  const { input } = record
  const archived = record.archived_at !== null
  const primaryEmail = input.methods.find(method => method.kind === 'email' && method.is_primary)
    ?? input.methods.find(method => method.kind === 'email')
  function copyChannel(value: string) {
    void navigator.clipboard.writeText(value).then(() => setCopy('已复制联系方式'), () => setCopy('无法写入剪贴板'))
  }
  function openSection(next: keyof typeof detailSections) {
    setStartFollowup(false)
    setSection(next)
  }
  const additionalProperties = <>
    {textFields.filter(([key]) => !quickFields.some(([, source]) => source === key)).map(([key, label]) =>
      (input[key] || showEmpty || (key === 'bulk_order_status' && existingOrders.data?.orders.some(order => order.input.kind === 'bulk'))) && <div key={key}><dt>{label}</dt><dd>{key === 'bulk_order_status' && existingOrders.data?.orders.some(order => order.input.kind === 'bulk')
        ? <button type="button" className="text-button" onClick={() => openSection('orders')}>查看批量订单</button> : stateLabel(catalog, key, input[key])}</dd></div>)}
    {(!drawer || showEmpty || record.effective_first_contact_at) && <div><dt>首次联系</dt><dd>{dateLabel(record.effective_first_contact_at)}</dd></div>}
    {(!drawer || showEmpty || record.latest_thread_reply_at) && <div><dt>最近会话来信</dt><dd>{dateLabel(record.latest_thread_reply_at)}</dd></div>}
    <div><dt>资料更新</dt><dd>{dateLabel(record.updated_at)}</dd></div>
    <div><dt>记录来源</dt><dd>{sourceLabel(record.source)}</dd></div>
    {(input.notes || showEmpty) && <div><dt>备注</dt><dd>{input.notes || '—'}</dd></div>}
  </>
  return <>
    {editing && !archived && <CustomerEditorDialog record={record} group={editing} close={() => setEditing(null)} />}
    {!drawer && <button className="text-button back-link" onClick={back}>返回客户列表</button>}
    <div className="page-heading customer-profile-heading">
      <div className="customer-identity">
        <span className="customer-avatar" aria-hidden="true">{Array.from(input.display_name)[0]?.toUpperCase()}</span>
        <div><h1>{input.display_name}</h1>
          <p>{input.company_name && input.company_name.trim().toLowerCase() !== input.display_name.trim().toLowerCase() && <button className="text-button" onClick={() => company(id)}>{input.company_name}</button>}{input.company_name && input.company_name.trim().toLowerCase() !== input.display_name.trim().toLowerCase() && input.country_region && ' · '}{input.country_region}{archived && ' · 已归档'}</p>
          <span className="stage-tag" data-stage={input.stage}>{stages[input.stage]}</span>
          {input.customer_level && <span className="customer-status" data-status="level" data-value={findState(catalog, 'customer_level', input.customer_level)?.code ?? input.customer_level}>{stateLabel(catalog,'customer_level',input.customer_level)}</span>}
        </div>
      </div>
      <div className="row-actions">
        {!archived && primaryEmail && <button className="button primary" onClick={() => compose(record)}><CustomerIcon name="send" />写邮件</button>}
        <button className="button" onClick={() => company(id)}><CustomerIcon name="building" />公司联系人</button>
        {!archived && section !== 'activity' && <button className="button" onClick={() => { setStartFollowup(true); setSection('activity') }}>
          <CustomerIcon name="addActivity" />新增跟进
        </button>}
        {!record.merged_into && <ConfirmButton label={archived ? '恢复这个客户并重新显示在默认客户列表中？' : '归档后客户将从默认列表隐藏，资料和历史保留。归档期间不能编辑、发信或新增跟进，新的客户回复可能无法自动关联。可通过筛选已归档客户恢复。'}
          disabled={archive.isPending} onConfirm={() => archive.mutate({ archived: !archived, target: targetFor(record) })}>
          <CustomerIcon name={archived ? 'restore' : 'archive'} />{archived ? '恢复客户' : '归档客户'}
        </ConfirmButton>}
        {record.merged_into && <button className="button" onClick={() => openRelated(record.merged_into!)}>打开合并后的客户</button>}
      </div>
    </div>
    {archive.isError && <Problem error={archive.error} />}
    {copy && <p className="muted customer-copy-feedback" role="status">{copy}</p>}
    <nav className="detail-sections" aria-label="客户详情分区">{Object.entries(detailSections).map(([key,label]) =>
      <button className="text-button" type="button" key={key} aria-pressed={section===key}
        onClick={() => openSection(key as keyof typeof detailSections)}><CustomerIcon name={detailIcons[key as keyof typeof detailIcons]} />{label}</button>)}
    </nav>
    {section === 'evidence' && <LeadEvidencePanel id={id} contact readOnly={archived} />}
    {section === 'changes' && <ContactHistory id={id} />}
    {section === 'orders' && <CustomerOrders contact={id} readOnly={archived} legacySample={input.sample_status} hasFormalSample={record.sample_order_count > 0}
      hasLegacyOrder={Boolean(existingOrders.data?.orders.some(order => order.legacy_import))}
      initialIncludeArchived={Boolean(record.sample_order_count && existingOrders.data && existingOrders.data.orders.filter(order => order.input.kind === 'sample').every(order => order.archived_at))} />}
    <div hidden={section!=='overview'}>
    {overview.isError && <p className="alert warning" role="status">开发概况暂不可用，请稍后重试。</p>}
    {overview.data && <section className="panel customer-development-summary">
      <div className="section-heading"><h2>开发概况</h2><button type="button" className="text-button" onClick={() => openSection('mail')}>查看邮件</button></div>
      <dl className="profile-grid">
        <div><dt>邮件开发</dt><dd><span className="customer-status" data-status={overview.data.record.mail_outreach.status}>{overview.data.record.mail_outreach.status === 'not_started' ? '暂无主动开发记录' : outreachLabels[overview.data.record.mail_outreach.status]}</span></dd></div>
        <div><dt>最近发信</dt><dd>{dateLabel(overview.data.record.mail_outreach.last_sent_at)}</dd></div>
        <div><dt>最近回复</dt><dd>{dateLabel(overview.data.record.mail_outreach.last_reply_at)}</dd></div>
        <div><dt>收件同步</dt><dd>{generalSyncLabel(overview.data.record.mail_outreach)}</dd></div>
        {overview.data.record.mail_outreach.outreach_last_sent_at !== null && <div><dt>开发信同步</dt><dd>{outreachSyncLabel(overview.data.record.mail_outreach)}</dd></div>}
        <div><dt>其他渠道往来</dt><dd>{overview.data.record.business_relationship.confirmed ? '已确认' : '未确认'}
          {!archived && <ConfirmButton label={overview.data.record.business_relationship.confirmed ? '撤销此客户已有业务往来的确认？' : '确认你已经通过其他渠道与这位客户进行过业务沟通？'} disabled={relationship.isPending}
            onConfirm={() => relationship.mutate({ target: targetFor(record), confirmed: !overview.data!.record.business_relationship.confirmed })}>
            {overview.data.record.business_relationship.confirmed ? '撤销确认' : '确认已有往来'}</ConfirmButton>}</dd></div>
      </dl>
      {relationship.isError && <Problem error={relationship.error} />}
      {overview.data.record.mail_outreach.has_unclassified && <p className="muted">有历史邮件用途尚未标注，可在邮件中心查看并标注。</p>}
      {overview.data.record.related_contacts.length > 0 && <div className="customer-related-hint"><strong>相关公司或同域联系人</strong>
        <p className="muted">以下为资料关联提示，可分别维护和联系。</p>
        <ul>{overview.data.record.related_contacts.map(row => <li key={row.id}>
          <button type="button" className="text-button" onClick={() => openRelated(row.id)}>{row.display_name}</button>
          <span>{row.reason === 'email_domain' ? '邮箱域名相同' : row.reason === 'company_profile' ? '同公司档案' : '公司名称相同'} · {outreachLabels[row.mail_status]} · 最近联系 {dateLabel(row.last_contact_at)}</span>
        </li>)}</ul>{overview.data.record.related_has_more && <small>仅显示前 20 条关联联系人，可在客户管理中继续搜索。</small>}
      </div>}
    </section>}
    <OrderSummary contact={id} open={() => openSection('orders')} />
    {drawer && <div className="customer-contact-summary">
      {primaryEmail && <div>
        <CustomerIcon name="mail" /><span title={primaryEmail.value}>{primaryEmail.value}</span>
        <IconButton label="复制主要邮箱" onClick={() => copyChannel(primaryEmail.value)}><CustomerIcon name="copy" /></IconButton>
      </div>}
      <button type="button" className="text-button" onClick={() => openSection('mail')}>
        <CustomerIcon name="send" />邮件开发<span className="customer-status" data-status={record.mail_outreach.status}>{outreachLabels[record.mail_outreach.status]}</span>
        <CustomerIcon name="arrow" />
      </button>
    </div>}
    <details open className="panel customer-properties">
      <summary><CustomerIcon name="contact" /><strong>基本资料</strong><CustomerIcon name="expand" /></summary>
      <div className="property-tools">
        {drawer && <label><input type="checkbox" checked={showEmpty} onChange={event => setShowEmpty(event.target.checked)} />显示空字段</label>}
        {!archived && <button className="text-button customer-section-edit" onClick={() => setEditing('basic')}><CustomerIcon name="edit" />编辑资料</button>}
      </div>
      <dl className="profile-grid">
        <div><dt>联系人 / 客户称呼</dt><dd>{input.display_name}</dd></div>
        {quickFields.map(([id, key]) => {
          const column = systemColumns.find(candidate => candidate.id === id)!
          const hasSampleOrders = key === 'sample_status' && record.sample_order_count > 0
          const summary = hasSampleOrders ? sampleSummary(existingOrders.data?.orders ?? []) : null
          const value = input[key]
          if (!value && !showEmpty && !hasSampleOrders && key !== 'sample_status') return null
          const label = summary?.label ?? (key === 'stage' ? stages[input.stage] : key === 'sample_status' && !value ? '未设置' : stateLabel(catalog, key, value))
          const content = key === 'stage' ? <span className="stage-tag" data-stage={input.stage}>{label}</span>
            : key === 'sample_status' && label ? <span className="customer-status" data-status="sample" data-value={summary?.value ?? findState(catalog, key, value)?.code ?? value}>{label}</span>
              : key === 'customer_level' && value ? <span className="customer-status" data-status="level" data-value={findState(catalog, key, value)?.code ?? value}>{label}</span> : label
          return <div key={id}><dt>{column.title}</dt><dd>
            {hasSampleOrders && !archived ? <button type="button" className="customer-edit-property" aria-label={`编辑${column.title}`} onClick={event => setPropertyEditor({ field: id, anchor: event.currentTarget })}>{content}<CustomerIcon name="edit" /></button> : (drawer || key === 'sample_status') && !archived ? <button type="button" className="customer-edit-property" aria-label={`编辑${column.title}`}
              onClick={event => setPropertyEditor({ field: id, anchor: event.currentTarget })}>
              <span>{content}</span><CustomerIcon name="edit" />
            </button> : content}
            {propertyEditor?.field === id && (hasSampleOrders ? <SampleQuickEditor contact={record.id} anchor={propertyEditor.anchor} finish={(focus = true) => {
                const anchor = propertyEditor.anchor; setPropertyEditor(null); if (focus) requestAnimationFrame(() => anchor.focus())
              }} showOrders={() => { setPropertyEditor(null); openSection('orders') }} /> : <CustomerCellEditor key={id} record={record} initialValue={value} column={column}
              catalog={catalog} anchor={propertyEditor.anchor} finish={(_, focus = true) => {
                const anchor = propertyEditor.anchor
                setPropertyEditor(current => current?.field === id ? null : current)
                if (focus) requestAnimationFrame(() => anchor.focus())
              }} />)}
          </dd></div>
        })}
        {(!drawer || showEmpty || record.effective_last_contact_at) && <div><dt>最近联系</dt><dd>{dateLabel(record.effective_last_contact_at)}</dd></div>}
        {!drawer && additionalProperties}
      </dl>
      {drawer && <details className="customer-more-properties">
        <summary>更多属性<CustomerIcon name="expand" /></summary>
        <dl className="profile-grid">{additionalProperties}</dl>
      </details>}
    </details>
      {drawer && input.main_need && <section className="panel customer-detail-summary">
        <h2><CustomerIcon name="note" />主要需求</h2><p className="long-text customer-needs">{input.main_need}</p>
      </section>}
      {drawer && input.interests.length > 0 && <section className="panel customer-detail-summary">
        <div className="section-heading"><h2><CustomerIcon name="box" />产品兴趣</h2><button className="text-button" onClick={() => setSection('interests')}>全部产品</button></div>
        <ul className="customer-interest-cards">{input.interests.slice(0, 3).map(interest => <li key={interest.id}><CustomerIcon name="box" /><strong>{interest.product_text}</strong>
          {interest.intent_quantity !== null && <span>{interest.quantity_is_estimate ? '估计 ' : ''}{interest.intent_quantity.toLocaleString('zh-CN')} 件</span>}
        </li>)}</ul>
      </section>}
      {drawer && recent.data?.rows.length ? <section className="panel customer-detail-summary">
        <div className="section-heading"><h2><CustomerIcon name="clock" />最近跟进</h2><button className="text-button" onClick={() => setSection('activity')}>查看全部</button></div>
        <ul className="customer-recent-activity">{recent.data.rows.slice(0, 3).map(activity => <li key={activity.id}>
          <small>{dateLabel(activity.occurred_at)} · {sourceLabel(activity.source)}</small><strong>{activity.summary}</strong>
        </li>)}</ul>
      </section> : null}
      <CustomerFieldPanel contactId={record.id} archived={archived} />
    </div>
    {section==='channels' && <section className="panel"><div className="section-heading"><h2><CustomerIcon name="mail" />联系渠道</h2>
      {!archived && <button className="text-button customer-section-edit" onClick={() => setEditing('channels')}><CustomerIcon name="edit" />编辑</button>}</div>
      {input.methods.length ? <ul className="record-list contact-channels">{input.methods.map(method =>
        <li key={method.id}><div><strong>{methodKinds[method.kind]}</strong><p>{method.value}</p>
          {(method.label || method.is_primary || method.is_verified) && <small>{[method.label, method.is_primary ? '主要' : '', method.is_verified ? '已核实' : ''].filter(Boolean).join(' · ')}</small>}</div>
          <IconButton label={`复制${methodKinds[method.kind]}`} onClick={() => copyChannel(method.value)}><CustomerIcon name="copy" /></IconButton></li>)}</ul>
        : <p className="muted">尚无联系渠道</p>}
    </section>}
    {section==='interests' && <>
      {input.main_need && <section className="panel"><h2>采购需求</h2><p className="long-text">{input.main_need}</p></section>}
      <section className="panel"><div className="section-heading"><h2><CustomerIcon name="box" />产品兴趣</h2>
        {!archived && <button className="text-button customer-section-edit" onClick={() => setEditing('interests')}><CustomerIcon name="edit" />编辑</button>}</div>{input.interests.length ? <ul className="record-list interest-list">{input.interests.map(interest =>
        <li key={interest.id}><strong>{interest.product_text}</strong>{interest.intent_quantity !== null &&
          <span>{interest.quantity_is_estimate ? '估计数量 ' : '意向数量 '}{interest.intent_quantity.toLocaleString()}</span>}
          {interest.requirement && <p className="long-text">{interest.requirement}</p>}</li>)}</ul>
        : <p className="muted">尚无产品兴趣</p>}</section>
    </>}
    {section==='activity' && <Timeline contact={record} startNew={startFollowup} />}
    {section==='mail' && <CustomerMail contactId={id} outreach={record.mail_outreach} open={() => history(id)} openFiles={() => files(id)} />}
  </>
}

function CustomerMail({ contactId, outreach, open, openFiles }: { contactId: string; outreach: Outreach; open: () => void; openFiles: () => void }) {
  const { data, isPending, error } = useQuery({
    queryKey: ['mail-drafts', contactId, 0],
    queryFn: () => mailCall({ action: 'list_drafts', contact_id: contactId, offset: 0 }, 'drafts'),
  })
  return <section className="panel"><div className="section-heading">
    <h2>发件记录</h2><div className="row-actions"><button className="button" onClick={open}><CustomerIcon name="mail" />查看来信与会话</button>
      <button className="button" onClick={openFiles}><CustomerIcon name="note" />查看客户附件</button></div>
  </div>
    <dl className="profile-grid">
      <div><dt>开发状态</dt><dd><span className="customer-status" data-status={outreach.status}>{outreach.status === 'not_started' ? '暂无主动开发记录' : outreachLabels[outreach.status]}</span></dd></div>
      <div><dt>最近发信</dt><dd>{dateLabel(outreach.last_sent_at)}</dd></div>
      <div><dt>最近回复</dt><dd>{dateLabel(outreach.last_reply_at)}</dd></div>
      <div><dt>开发提交数</dt><dd>{outreach.outreach_count}</dd></div>
      {outreach.sync_at !== null && <div><dt>{outreach.sync_outcome==='ok' ? '上次同步完成' : '上次同步尝试'}</dt><dd>{dateLabel(outreach.sync_at)}</dd></div>}
    </dl>
    {isPending && <p className="muted">正在读取邮件…</p>}
    {error && <p className="alert error" role="alert">{mailError(error)}</p>}
    {data && (data.rows.length ? <ul className="record-list customer-mail-list">
      {data.rows.map(row => <li key={row.id}><strong>{row.subject}</strong>
        <small>{row.recipient} · {dateLabel(row.updated_at)}{row.agent_name ? ' · ' + row.agent_name : ''}</small>
        <span className="customer-status" data-status={row.state}>{row.approval_expired ? '批准已过期' : mailStates[row.state]}</span>
      </li>)}</ul> : <p className="muted">尚无发件记录</p>)}
  </section>
}

export function useStateCatalog() {
  return useQuery({ queryKey: ['crm-states'], queryFn: () => request({ action: 'state_catalog' }, 'state_catalog'), staleTime: Infinity }).data?.options ?? []
}

export function stateLabel(catalog: StateOption[], field: string, value: string) {
  return findState(catalog, field, value)?.label ?? (value || '—')
}

function StateSelect({ field, catalog, value, change }: {
  field: string; catalog: StateOption[]; value: string; change: (value: string) => void
}) {
  const option = findState(catalog, field, value)
  const allowCustom = field === 'customer_type' || field === 'customer_source'
  const [custom, setCustom] = useState(false)
  const editingCustom = allowCustom && (custom || Boolean(value && !option))
  return <><Select statusField={field === 'sample_status' ? 'sample' : field === 'customer_level' ? 'level' : undefined} value={editingCustom ? '__custom__' : option?.code ?? value} onChange={e => {
    if (e.target.value === '__custom__') { setCustom(true); if (option) change('') }
    else { setCustom(false); change(e.target.value) }
  }}>
    <option value="">未设置</option>
    {value && !option && !allowCustom && <option value={value}>历史值 · {value}</option>}
    {catalog.filter(item => item.field === field).map(item => <option key={item.code} value={item.code}>{item.label}</option>)}
    {allowCustom && <option value="__custom__">自定义填写</option>}
  </Select>{editingCustom && <input aria-label={`自定义${field === 'customer_type' ? '客户类型' : '客户来源'}`} value={value} onChange={event => change(event.target.value)} />}</>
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
