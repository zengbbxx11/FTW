import type { VisitOrder, VisitPerson } from './CompanyPager'
import { useDeferredValue, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, ChevronLeft, ChevronRight, Building2, Clock3, Globe, Grid2X2, List, MessageSquare, Package, Pencil, Plus, Search, ShoppingCart, SlidersHorizontal, Star, UsersRound, X } from 'lucide-react'
import { send, type CompanyDirectoryRow } from '../data/api'
import { previewKeys } from '../ui/previewKeys'
import { Select } from '../ui/Select'
import { ToolPopover } from '../ui/WorkbenchUI'
import { dateLabel, request, shortDate } from './api'
import { Empty, Pagination, Problem } from './components'
import { orderCall, orderStates, type OrderKind } from './orderApi'

export type CompanySection = 'overview' | 'contacts' | 'orders' | 'sample' | 'bulk' | 'activities' | 'documents' | 'edit'
type Scope = 'all' | 'favorite' | 'sample' | 'bulk'
type CardFields = { website: boolean; tags: boolean; description: boolean; activity: boolean }
const wideCompany = window.matchMedia('(min-width: 1150px)')
function subscribeCompanyWidth(onChange: () => void) {
  wideCompany.addEventListener('change', onChange)
  return () => wideCompany.removeEventListener('change', onChange)
}

export function CompanyDirectory({ open, create, person, activity, openOrder }: { openOrder: VisitOrder; person: VisitPerson; activity: (id: string, event: string) => void; open: (row: CompanyDirectoryRow, section?: CompanySection) => void; create: () => void }) {
  const [text, setText] = useState('')
  const [offset, setOffset] = useState(0)
  const [scope, setScope] = useState<Scope>('all')
  const [sort, setSort] = useState('recent')
  const [country, setCountry] = useState('')
  const [companyType, setCompanyType] = useState('')
  const [tag, setTag] = useState('')
  const [layout, setLayout] = useState<'grid' | 'table'>(() => localStorage.getItem('ftw-company-layout') === 'table' ? 'table' : 'grid')
  const [density, setDensity] = useState<'detailed' | 'compact'>(() => localStorage.getItem('ftw-company-density') === 'compact' ? 'compact' : 'detailed')
  const [fields, setFields] = useState<CardFields>(() => ({ website: localStorage.getItem('ftw-company-website') !== '0',
    tags: localStorage.getItem('ftw-company-tags') !== '0', description: localStorage.getItem('ftw-company-description') !== '0',
    activity: localStorage.getItem('ftw-company-activity') !== '0' }))
  const [selected, setSelected] = useState<CompanyDirectoryRow | null>(null)
  const [detailClosed, setDetailClosed] = useState(false)
  const wide = useSyncExternalStore(subscribeCompanyWidth, () => wideCompany.matches)
  const keyword = useDeferredValue(text.trim())
  const facets = useQuery({ queryKey: ['contacts', 'company-facets'], queryFn: () => send({ action: 'company_directory', keyword: '', offset: 0,
    filters: { country: '', company_type: '', tag: '', include_facets: true } }, 'company_directory') })
  const query = useQuery({ queryKey: ['contacts', 'company-directory', keyword, offset, scope, sort, country, companyType, tag],
    queryFn: () => send({ action: 'company_directory', keyword, offset, scope, sort,
      filters: { country, company_type: companyType, tag, include_facets: false } }, 'company_directory') })
  const matching = selected && query.data?.rows.find(row => selected.profile_id ? row.profile_id === selected.profile_id : row.anchor_id === selected.anchor_id)
  const latest = matching || (!detailClosed && wide ? query.data?.rows[0] : undefined)
  useEffect(() => {
    if (selected && query.isSuccess && !matching) setSelected(null)
  }, [selected, matching, query.isSuccess])
  const openRow = (row: CompanyDirectoryRow, section: CompanySection) => { setSelected(row); open(row, section) }
  const position = latest && query.data ? query.data.rows.indexOf(latest) : -1
  function stepCompany(delta: number) {
    const row = query.data?.rows[position + delta]
    if (!row) return
    setSelected(row)
    requestAnimationFrame(() => {
      directory.current?.querySelector('button[data-preview][aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    })
  }
  const choose = (next: Scope) => { setScope(next); setOffset(0); setSelected(null) }
  const updateFilter = (change: () => void) => { change(); setOffset(0); setSelected(null) }
  const stats = query.data?.stats
  const metrics = [
    { id: 'all' as const, label: '全部公司', value: stats?.all, icon: Building2 },
    { id: 'favorite' as const, label: '已收藏', value: stats?.favorite, icon: Star },
    { id: 'sample' as const, label: '样品进行中', value: stats?.sample, icon: Package },
    { id: 'bulk' as const, label: '订单进行中', value: stats?.bulk, icon: ShoppingCart },
  ]
  const directory = useRef<HTMLElement>(null)
  function closePreview() {
    directory.current?.querySelector<HTMLButtonElement>('button[data-preview][aria-pressed="true"]')?.focus()
    setSelected(null)
    setDetailClosed(true)
  }
  return <section ref={directory} onKeyDown={event => {
    if (event.key === 'Escape' && !event.defaultPrevented && latest &&
        (event.target as HTMLElement).closest('.company-quick, button[data-preview]')) closePreview()
  }} className="company-directory-workspace" data-detail={Boolean(latest)}><div className="company-directory-main">
    <header className="page-heading company-directory-heading"><div><h1>公司管理</h1><p>集中查看企业资料、联系人和业务进展。</p></div>
      <div className="company-directory-actions"><div className="company-mode" aria-label="公司范围">
        <button type="button" aria-pressed={scope !== 'favorite'} onClick={() => choose('all')}><Grid2X2 />公司列表</button>
        <button type="button" aria-pressed={scope === 'favorite'} onClick={() => choose('favorite')}><Star />我的关注</button></div>
        <button className="button primary" type="button" onClick={create}><Plus />新建公司</button></div></header>
    <div className="company-metrics">{metrics.map(({ id, label, value, icon: Icon }) => <button type="button" key={id} className="company-metric" data-tone={id} aria-pressed={scope === id} onClick={() => choose(id)}>
      <span className="company-metric-icon"><Icon /></span><span><small>{label}</small><strong>{value ?? '—'}</strong></span></button>)}</div>
    <div className="company-toolbar"><label className="followup-search company-search"><Search /><input type="search" aria-label="搜索公司" placeholder="搜索公司名称、品牌、官网或标签" maxLength={300} value={text}
      onChange={event => { setText(event.target.value); setOffset(0); setSelected(null) }} /></label>
      <Select aria-label="国家或地区" value={country} onChange={event => updateFilter(() => setCountry(event.target.value))}>
        <option value="">全部地区</option>{facets.data?.facets?.countries.map(value => <option key={value} value={value}>{value}</option>)}</Select>
      <Select aria-label="企业类型" value={companyType} onChange={event => updateFilter(() => setCompanyType(event.target.value))}>
        <option value="">企业类型</option>{facets.data?.facets?.company_types.map(value => <option key={value} value={value}>{value}</option>)}</Select>
      <Select aria-label="业务情况" value={scope} onChange={event => choose(event.target.value as Scope)}>
        <option value="all">业务情况</option><option value="favorite">已收藏</option><option value="sample">样品进行中</option><option value="bulk">订单进行中</option></Select>
      <Select aria-label="企业标签" value={tag} onChange={event => updateFilter(() => setTag(event.target.value))}>
        <option value="">全部标签</option>{facets.data?.facets?.tags.map(value => <option key={value} value={value}>{value}</option>)}</Select>
      <div className="layout-switch row-actions" aria-label="公司显示方式"><button type="button" className="icon-control" aria-label="卡片视图" title="卡片视图" aria-pressed={layout === 'grid'} onClick={() => { setLayout('grid'); localStorage.setItem('ftw-company-layout', 'grid') }}><Grid2X2 /></button>
        <button type="button" className="icon-control" aria-label="表格视图" title="表格视图" aria-pressed={layout === 'table'} onClick={() => { setLayout('table'); localStorage.setItem('ftw-company-layout', 'table') }}><List /></button></div>
    </div>
    {(text || country || companyType || tag || scope !== 'all') && <div className="company-active-filters">
      <span>当前范围</span>
      {text && <button className="text-button" onClick={() => updateFilter(() => setText(''))}>{text}<X /></button>}
      {country && <button className="text-button" onClick={() => updateFilter(() => setCountry(''))}>{country}<X /></button>}
      {companyType && <button className="text-button" onClick={() => updateFilter(() => setCompanyType(''))}>{companyType}<X /></button>}
      {tag && <button className="text-button" onClick={() => updateFilter(() => setTag(''))}>{tag}<X /></button>}
      {scope !== 'all' && <button className="text-button" onClick={() => choose('all')}>{metrics.find(item => item.id === scope)?.label}<X /></button>}
      <button className="text-button" onClick={() => { setText(''); setCountry(''); setCompanyType(''); setTag(''); choose('all') }}>清除筛选</button>
    </div>}
    {facets.isError && <Problem error={facets.error} />}
    {query.isError && <Problem error={query.error} />}{query.isPending && <Empty>正在读取公司…</Empty>}
    {query.data && <div className="company-results" onKeyDown={previewKeys}>
      <div className="company-results-heading"><span>共 <strong>{query.data.total}</strong> 家公司 <small>· 上方为全库统计</small></span><div className="company-result-controls">
      <label className="company-control"><span>排序</span><Select value={sort} onChange={event => { setSort(event.target.value); setOffset(0) }}>
        <option value="recent">最近动态</option><option value="name">公司名称</option></Select></label>
      <label className="company-control"><span>显示</span><Select value={density} onChange={event => { const next = event.target.value as 'detailed' | 'compact'; setDensity(next); localStorage.setItem('ftw-company-density', next) }}>
        <option value="detailed">详细</option><option value="compact">紧凑</option></Select></label>
      <ToolPopover label="卡片显示属性" trigger={<button className="button" type="button"><SlidersHorizontal />显示属性</button>}>
        <div className="company-field-options">{([['website','公司官网'], ['tags','企业标签'], ['description','公司简介'], ['activity','最近动态']] as const).map(([key, label]) =>
          <label key={key}><input type="checkbox" checked={fields[key]} onChange={event => { const checked = event.target.checked
            setFields(current => ({ ...current, [key]: checked })); localStorage.setItem(`ftw-company-${key}`, checked ? '1' : '0') }} />{label}</label>)}</div>
      </ToolPopover>
      </div></div>
      {!query.data.rows.length ? <Empty>没有匹配的公司。</Empty> : layout === 'grid' ? <div className="company-card-grid" data-density={density}>
        {query.data.rows.map(row => <CompanyCard key={row.profile_id || row.anchor_id} row={row} fields={fields} selected={latest?.profile_id ? latest.profile_id === row.profile_id : latest?.anchor_id === row.anchor_id}
          choose={() => { setDetailClosed(false); setSelected(row) }} open={section => openRow(row, section)} />)}</div>
        : <div className="panel table-wrap company-table"><table aria-label="公司目录"><thead><tr><th>公司</th><th>地区</th><th>企业类型</th><th>联系人</th><th>样品单</th><th>批量订单</th><th>最近联系</th></tr></thead>
          <tbody>{query.data.rows.map(row => <tr key={row.profile_id || row.anchor_id} data-selected={latest?.profile_id ? latest.profile_id === row.profile_id : latest?.anchor_id === row.anchor_id}>
            <td><button type="button" data-preview="" className="text-button company-table-name" aria-pressed={latest === row} onClick={() => { setDetailClosed(false); setSelected(row) }}><CompanyAvatar name={row.name} />{row.name}{row.favorite && <Star className="company-star" />}</button></td>
            <td>{row.regions || '—'}</td><td>{row.company_type || '—'}</td><td><button className="text-button" onClick={() => openRow(row, 'contacts')}>{row.contacts}</button></td>
            <td><button className="text-button" onClick={() => openRow(row, 'sample')}>{row.sample_orders}</button></td><td><button className="text-button" onClick={() => openRow(row, 'bulk')}>{row.bulk_orders}</button></td><td>{shortDate(row.last_contact_at)}</td></tr>)}</tbody></table></div>}
      <Pagination offset={offset} more={query.data.has_more} change={next => { setOffset(next); setSelected(null) }} />
    </div>}</div>{latest && <CompanyQuickPanel openOrder={openOrder} openPerson={person} openActivity={activity} row={latest}
      position={position} size={query.data?.rows.length ?? 0} step={stepCompany}
      close={closePreview} open={section => openRow(latest, section)} />}</section>
}

export function CompanyAvatar({ name }: { name: string }) {
  const tone = Array.from(name.toLowerCase()).reduce((value, char) => (value * 31 + char.codePointAt(0)!) % 6, 0)
  return <span className="company-avatar" data-tone={tone} aria-hidden="true">{Array.from(name.trim())[0]?.toUpperCase() || <Building2 />}</span>
}

function CompanyCard({ row, fields, selected, choose, open }: { row: CompanyDirectoryRow; fields: CardFields; selected: boolean; choose: () => void; open: (section: CompanySection) => void }) {
  return <article className="company-card" data-selected={selected} onClick={event => {
    if (!(event.target as Element).closest('button, a, input, select, textarea')) choose()
  }}>
    <button type="button" data-preview="" className="company-card-identity" onClick={choose} aria-label={`查看${row.name}概况`} aria-pressed={selected}><CompanyAvatar name={row.name} />
      <span><strong>{row.name}</strong><small>{[row.regions, row.company_type].filter(Boolean).join(' · ') || '待补充企业资料'}</small>
        {fields.website && row.website && <small className="company-site"><Globe />{row.website.replace(/^https?:\/\//, '')}</small>}</span>
      {row.favorite && <Star className="company-star" aria-label="已收藏" />}</button>
    <div className="company-card-details">{fields.tags && Boolean(row.tags?.length) && <CompanyTags tags={row.tags!.slice(0, 3)} />}
      {fields.description && row.description && <p className="company-description">{row.description}</p>}</div>
    <CompanyCounts row={row} open={open} />
    {fields.activity && <button type="button" className="company-card-activity" onClick={() => open(row.recent_activity ? 'activities' : 'overview')}><Clock3 />
      <span>{row.recent_activity ? `${shortDate(row.recent_activity_at)} · ${row.recent_activity}` : row.last_contact_at ? `最近联系 ${shortDate(row.last_contact_at)}` : '暂无业务动态'}</span><ArrowRight /></button>}
  </article>
}

export function CompanyCounts({ row, open }: { row: CompanyDirectoryRow; open: (section: CompanySection) => void }) {
  return <div className="company-counts">
    <button type="button" onClick={() => open('contacts')}><UsersRound /><strong>{row.contacts}</strong><span>联系人</span></button>
    <button type="button" onClick={() => open('sample')}><Package /><strong>{row.sample_orders}</strong><span>样品单{row.sample_active > 0 && <small>{row.sample_active} 进行中</small>}</span></button>
    <button type="button" onClick={() => open('bulk')}><ShoppingCart /><strong>{row.bulk_orders}</strong><span>批量订单{row.bulk_active > 0 && <small>{row.bulk_active} 进行中</small>}</span></button>
  </div>
}

export function CompanyTags({ tags }: { tags: string[] }) {
  return <div className="company-tags">{tags.map(tag => <span key={tag} data-tone={Array.from(tag).reduce((value, char) => (value * 31 + char.codePointAt(0)!) % 5, 0)}>{tag}</span>)}</div>
}

function CompanyQuickPanel({ row, close, open, openPerson, openActivity, openOrder, position, size, step }: {
  position: number; size: number; step: (delta: number) => void
  openOrder: VisitOrder; openPerson: VisitPerson; openActivity: (id: string, event: string) => void; row: CompanyDirectoryRow; close: () => void; open: (section: CompanySection) => void }) {
  const [tab, setTab] = useState<'overview' | 'contacts' | 'sample' | 'bulk' | 'activities'>('overview')
  const profile = useQuery({ queryKey: ['contacts', 'company-record', row.profile_id], enabled: Boolean(row.profile_id),
    queryFn: () => request({ action: 'get_company_profile', id: row.profile_id! }, 'company_record') })
  const activities = useQuery({ queryKey: ['contacts', 'company-records', row.anchor_id, 'activities', 0], enabled: Boolean(row.anchor_id) && (tab === 'overview' || tab === 'activities'),
    queryFn: () => request({ action: 'company_records', anchor_id: row.anchor_id, category: 'activities', offset: 0 }, 'company_records') })
  const contacts = useQuery({ queryKey: ['contacts', 'company-contacts', row.anchor_id, 0], enabled: Boolean(row.anchor_id) && tab === 'contacts',
    queryFn: () => request({ action: 'company_contacts', id: row.anchor_id, offset: 0 }, 'company_contacts') })
  const kind: OrderKind | undefined = tab === 'sample' || tab === 'bulk' ? tab : undefined
  const orders = useQuery({ queryKey: ['orders', 'company', row.anchor_id, 0, kind], enabled: Boolean(row.anchor_id && kind),
    queryFn: () => orderCall({ action: 'company_directory', anchor_id: row.anchor_id, offset: 0, kind }, 'directory') })
  const details = profile.data?.details
  const tabs = [
    ['overview', '概况'], ['contacts', `联系人(${row.contacts})`], ['sample', `样品单(${row.sample_orders})`],
    ['bulk', `批量订单(${row.bulk_orders})`], ['activities', '沟通记录'],
  ] as const
  const openCount = (section: CompanySection) => {
    if (section === 'contacts' || section === 'sample' || section === 'bulk') setTab(section)
    else open(section)
  }
  return <aside className="company-quick panel" aria-label={`${row.name}快速详情`}>
    <div className="company-stepper" role="group" aria-label="本页公司切换">
      <span aria-live="polite">本页 {position + 1} / {size}<span className="sr-only"> · {row.name}</span></span>
      <button type="button" disabled={position <= 0} onClick={() => step(-1)}><ChevronLeft />上一家</button>
      <button type="button" disabled={position + 1 >= size} onClick={() => step(1)}>下一家<ChevronRight /></button>
    </div>
    <header><CompanyAvatar name={row.name} /><div><h2>{row.name} {row.favorite && <Star className="company-star" />}</h2>
      <p>{[row.regions, row.company_type].filter(Boolean).join(' · ') || '企业资料待补充'}</p>{row.website && <span className="company-site"><Globe />{row.website}</span>}</div>
      <button type="button" className="icon-control" aria-label="关闭公司详情" title="关闭" onClick={close}><X /></button></header>
    <nav className="company-quick-tabs" aria-label="公司快速详情分区">{tabs.map(([id, label]) =>
      <button type="button" key={id} aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>{label}</button>)}</nav>
    <div className="company-quick-body" key={JSON.stringify([row.profile_id, row.anchor_id, tab])}>
      {profile.isError && <Problem error={profile.error} />}
      {tab === 'overview' && <>
        <section className="company-quick-section"><h3>业务概况</h3><CompanyCounts row={row} open={openCount} /></section>
        <section className="company-quick-section"><div className="company-quick-heading"><h3>企业资料</h3>
          {row.profile_id && <button type="button" className="text-button" onClick={() => open('edit')}><Pencil />编辑</button>}</div>
          <dl className="company-quick-fields"><div><dt>企业类型</dt><dd>{details?.company_type || row.company_type || '—'}</dd></div>
            <div><dt>国家 / 地区</dt><dd>{details?.country_region || row.regions || '—'}</dd></div>
            <div><dt>公司官网</dt><dd>{row.website || '—'}</dd></div><div><dt>主营产品</dt><dd>{details?.main_products || '—'}</dd></div>
            <div><dt>销售渠道</dt><dd>{details?.sales_channels || '—'}</dd></div><div><dt>潜在合作方向</dt><dd>{details?.cooperation || '—'}</dd></div></dl>
          {Boolean(row.tags?.length) && <CompanyTags tags={row.tags!} />}</section>
        <section className="company-quick-section"><h3>公司简介</h3><p className="company-quick-description">{row.description || '暂无公司简介'}</p></section>
        <section className="company-quick-section"><div className="company-quick-heading"><h3>近期业务动态</h3>
          <button type="button" className="text-button" onClick={() => setTab('activities')}>查看全部<ArrowRight /></button></div>
          {!row.anchor_id && <p>关联联系人后显示业务动态。</p>}{activities.isError && <Problem error={activities.error} />}
          {activities.isPending && row.anchor_id && <p>正在读取…</p>}
          {activities.data?.rows.length === 0 && <p>暂无业务动态。</p>}
          {activities.data && <ul className="company-quick-list">{activities.data.rows.slice(0, 3).map(item => <li key={item.id}>
            <span className="company-related-icon"><MessageSquare /></span><div><button type="button" className="text-button" onClick={() => openActivity(item.contact_id, item.id)}>{item.title || '查看跟进'}</button><small>{shortDate(item.occurred_at)} · {item.contact_name}</small></div></li>)}</ul>}</section>
      </>}
      {tab === 'contacts' && <section className="company-quick-section"><h3>联系人</h3>
        {!row.anchor_id && <p>暂无关联联系人。</p>}{contacts.isError && <Problem error={contacts.error} />}
        {contacts.isPending && row.anchor_id && <p>正在读取…</p>}{contacts.data?.rows.length === 0 && <p>暂无关联联系人。</p>}
        {contacts.data && <ul className="company-quick-list">{contacts.data.rows.slice(0, 5).map(person => <li key={person.id}>
          <span className="company-related-icon"><UsersRound /></span><div><button type="button" className="text-button" data-company-person={person.id} onClick={() => openPerson(person.id, contacts.data?.rows.slice(0, 5))}>{person.display_name}</button><small>{person.email || '暂无邮箱'}</small></div></li>)}</ul>}
        {row.contacts > 0 && <button className="text-button" onClick={() => open('contacts')}>查看全部联系人<ArrowRight /></button>}</section>}
      {(tab === 'sample' || tab === 'bulk') && <section className="company-quick-section"><h3>{tab === 'sample' ? '样品单' : '批量订单'}</h3>
        {!row.anchor_id && <p>关联联系人后显示相关单据。</p>}{orders.isError && <Problem error={orders.error} />}
        {orders.isPending && row.anchor_id && <p>正在读取…</p>}{orders.data?.rows.length === 0 && <p>暂无相关单据。</p>}
        {orders.data && <ul className="company-quick-list">{orders.data.rows.slice(0, 5).map(order => <li key={order.id}>
          <span className="company-related-icon">{tab === 'sample' ? <Package /> : <ShoppingCart />}</span><div><button className="text-button" type="button" data-company-order={order.id} onClick={() => openOrder(order.contact_id, order.id, orders.data?.rows.slice(0, 5))}>{order.title}</button>
            <small>{order.contact_name} · {orderStates[order.kind][order.status] ?? order.status}</small></div></li>)}</ul>}
        {row.anchor_id && <button className="text-button" onClick={() => open(tab)}>查看全部{tab === 'sample' ? '样品单' : '订单'}<ArrowRight /></button>}</section>}
      {tab === 'activities' && <section className="company-quick-section"><h3>沟通记录</h3>
        {!row.anchor_id && <p>关联联系人后显示沟通记录。</p>}{activities.isError && <Problem error={activities.error} />}
        {activities.isPending && row.anchor_id && <p>正在读取…</p>}{activities.data?.rows.length === 0 && <p>暂无沟通记录。</p>}
        {activities.data && <ul className="company-quick-list">{activities.data.rows.slice(0, 5).map(item => <li key={item.id}>
          <span className="company-related-icon"><MessageSquare /></span><div><button type="button" className="text-button" onClick={() => openActivity(item.contact_id, item.id)}>{item.title || '查看跟进'}</button><small>{dateLabel(item.occurred_at)} · {item.contact_name}</small></div></li>)}</ul>}
        {row.anchor_id && <button className="text-button" onClick={() => open('activities')}>查看全部沟通记录<ArrowRight /></button>}</section>}
      {!row.profile_id && <p className="muted">该公司由联系人名称与地区归集，尚未创建独立档案。</p>}
    </div>
    <footer><button className="button primary company-open" type="button" onClick={() => open('overview')}>进入公司档案<ArrowRight /></button></footer>
  </aside>
}
