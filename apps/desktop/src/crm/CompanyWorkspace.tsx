import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Building2, FileText, Globe, Link2, MessageSquare, Package, Pencil, Plus, Star, UsersRound } from 'lucide-react'
import { send, type CompanyDirectoryRow } from '../data/api'
import { request, dateLabel } from './api'
import { ConfirmButton, Empty, Pagination, Problem } from './components'
import { CompanyAvatar, CompanyCounts, CompanyTags, type CompanySection } from './CompanyDirectory'
import { CompanyContacts } from './CompanyContacts'
import { CompanyRecordEditor } from './CompanyRecordEditor'
import { ContactEditor } from './Contacts'
import { CompanyOrders } from './Orders'
import { FollowupCustomerPicker } from './Timeline'

export function CompanyWorkspace({ row, initialSection = 'overview', back, openContact, openOrders, history, files }: {
  row: CompanyDirectoryRow; initialSection?: CompanySection; back: () => void; openContact: (id: string) => void;
  openOrders: (id: string) => void; history: (id: string) => void; files: (id: string) => void
}) {
  const [section, setSection] = useState<CompanySection>(initialSection === 'edit' ? 'overview' : initialSection)
  const [anchor, setAnchor] = useState(row.anchor_id)
  const [editing, setEditing] = useState(initialSection === 'edit')
  const [creating, setCreating] = useState(false)
  const [candidate, setCandidate] = useState('')
  const cache = useQueryClient()
  const record = useQuery({ queryKey: ['contacts', 'company-record', row.profile_id], enabled: Boolean(row.profile_id),
    queryFn: () => request({ action: 'get_company_profile', id: row.profile_id! }, 'company_record') })
  const summary = useQuery({ queryKey: ['contacts', 'company-summary', row.profile_id, anchor], enabled: Boolean(row.profile_id || anchor),
    queryFn: () => send({ action: 'company_directory_item', profile_id: row.profile_id, anchor_id: row.profile_id ? null : anchor }, 'company_directory_item') })
  const contact = useQuery({ queryKey: ['contact', candidate], enabled: Boolean(candidate),
    queryFn: () => request({ action: 'get_contact', id: candidate }, 'contact') })
  const profile = record.data?.profile
  const details = record.data?.details
  const current = summary.data?.row ?? row
  const activeAnchor = summary.data ? summary.data.row?.anchor_id ?? '' : anchor
  const membership = useMutation({
    mutationFn: () => {
      const member = contact.data!.record
      return request({ action: 'set_company_membership', contact: { id: member.id, revision: member.record_revision, epoch: member.data_epoch },
        profile: { id: profile!.id, revision: profile!.revision, epoch: profile!.epoch }, branch: '' }, 'saved')
    },
    onSuccess: async () => {
      if (!activeAnchor) setAnchor(candidate)
      setCandidate('')
      await Promise.all(['contacts', 'contact', 'dashboard'].map(key => cache.invalidateQueries({ queryKey: [key] })))
    },
  })
  if (creating && profile) return <ContactEditor initialCompany={{ company_name: profile.name, country_region: details?.country_region ?? '' }}
    companyProfile={{ id: profile.id, revision: profile.revision, epoch: profile.epoch }} cancel={() => setCreating(false)}
    saved={id => { setAnchor(activeAnchor || id); setCreating(false); setSection('contacts') }} />
  if (editing && profile && details) return <CompanyRecordEditor key={profile.id + ':' + profile.revision} profile={profile} details={details}
    cancel={() => setEditing(false)} saved={() => { setEditing(false); setSection('overview') }} />
  const name = profile?.name ?? current.name
  const website = profile?.website ?? current.website
  const region = details?.country_region || current.regions
  const sections: { id: CompanySection; label: string; icon: typeof Building2 }[] = [
    { id: 'overview', label: '公司概况', icon: Building2 }, { id: 'contacts', label: '联系人', icon: UsersRound },
    { id: 'orders', label: '样品与订单', icon: Package }, { id: 'activities', label: '沟通记录', icon: MessageSquare },
    { id: 'documents', label: '相关文件', icon: FileText },
  ]
  return <section className="company-record-workspace">
    <button type="button" className="text-button back-link" onClick={back}><ArrowLeft />返回公司目录</button>
    {record.isError && <Problem error={record.error} />}
    {summary.isError && <Problem error={summary.error} />}
    {summary.data && !summary.data.row && <p className="relation-notice">这家公司当前没有可显示的关联资料，请返回目录刷新。</p>}
    <header className="panel company-record-hero"><CompanyAvatar name={name} /><div><h1>{name} {details?.favorite && <Star className="company-star" />}</h1>
      <p>{[region, details?.company_type].filter(Boolean).join(' · ') || '企业资料待补充'}</p>
      {website && <span className="company-site"><Globe />{website}</span>}</div>
      <div className="company-record-actions">{profile && <button className="button" onClick={() => setEditing(true)}><Pencil />编辑公司</button>}
        {profile && <button className="button primary" onClick={() => setCreating(true)}><Plus />新增联系人</button>}</div></header>
    {!row.profile_id && <p className="relation-notice">这是一组同公司、同地区联系人。可在“联系人”中创建独立公司档案；不会自动合并其他客户。</p>}
    <nav className="company-record-tabs" aria-label="公司档案分区">{sections.map(({ id, label, icon: Icon }) => <button type="button" key={id} aria-current={section === id || (id === 'orders' && (section === 'sample' || section === 'bulk')) ? 'page' : undefined} onClick={() => setSection(id)}><Icon />{label}</button>)}</nav>
    {section === 'overview' && <><section className="panel company-overview-summary"><h2>关联业务</h2><CompanyCounts row={current} open={setSection} /></section>
      <div className="company-record-overview">
      <section className="panel"><h2>企业资料</h2><dl className="company-profile-grid">
        <div><dt>公司名称</dt><dd>{name}</dd></div><div><dt>品牌</dt><dd>{details?.brand || '—'}</dd></div>
        <div><dt>国家或地区</dt><dd>{region || '—'}</dd></div><div><dt>企业类型</dt><dd>{details?.company_type || '—'}</dd></div>
        <div><dt>官网</dt><dd>{website || '—'}</dd></div><div><dt>别名</dt><dd>{profile?.aliases.join('、') || '—'}</dd></div>
        <div><dt>主营产品</dt><dd>{details?.main_products || '—'}</dd></div><div><dt>销售渠道</dt><dd>{details?.sales_channels || '—'}</dd></div>
        <div><dt>主要市场</dt><dd>{details?.markets || '—'}</dd></div><div><dt>潜在合作方向</dt><dd>{details?.cooperation || '—'}</dd></div>
      </dl>{Boolean(details?.tags.length) && <CompanyTags tags={details!.tags} />}</section>
      <div><section className="panel"><h2>公司简介</h2><p className="company-long-text">{details?.description || '暂无公司简介。'}</p></section>
        <section className="panel"><h2>调查与备注</h2><p className="company-long-text">{profile?.notes || '暂无备注。'}</p>{details?.research_url && <p className="company-site"><Globe />{details.research_url}</p>}</section></div>
    </div></>}
    {section === 'contacts' && (activeAnchor ? <CompanyContacts id={activeAnchor} embedded back={back} open={openContact} history={history} openOrders={openOrders} />
      : <section className="panel company-empty-contacts"><h2>联系人</h2><p>暂时没有联系人，可以先保存公司资料，找到联系人后再关联。</p>
        {profile && <div className="row-actions"><button type="button" className="button primary" onClick={() => setCreating(true)}><Plus />新增联系人</button>
          <FollowupCustomerPicker primary={false} icon={Link2} label="关联已有联系人" title="选择联系人" select={setCandidate} /></div>}
        {candidate && <div className="company-link-confirm">{contact.isPending && <p>正在读取联系人…</p>}{contact.isError && <Problem error={contact.error} />}
          {contact.data && <><p>将 <strong>{contact.data.record.input.display_name}</strong> 关联到这家公司？</p><div className="row-actions"><button className="button" onClick={() => setCandidate('')}>取消</button>
            <ConfirmButton primary label="确认关联该联系人？" disabled={membership.isPending} onConfirm={() => membership.mutate()}>确认关联</ConfirmButton></div></>}
          {membership.isError && <Problem error={membership.error} />}</div>}</section>)}
    {(section === 'orders' || section === 'sample' || section === 'bulk') && (activeAnchor ? <CompanyOrders key={section} anchor={activeAnchor} open={openOrders}
      kind={section === 'orders' ? undefined : section} /> : <Empty>关联联系人后，这里会显示其样品单和订单。</Empty>)}
    {(section === 'activities' || section === 'documents') && (activeAnchor
      ? <CompanyRelated key={section + activeAnchor} anchor={activeAnchor} category={section} openContact={openContact} files={files} />
      : <Empty>关联联系人后，这里会显示相关{section === 'activities' ? '沟通记录' : '文件'}。</Empty>)}
  </section>
}

function CompanyRelated({ anchor, category, openContact, files }: { anchor: string; category: 'activities' | 'documents'; openContact: (id: string) => void; files: (id: string) => void }) {
  const [offset, setOffset] = useState(0)
  const query = useQuery({ queryKey: ['contacts', 'company-records', anchor, category, offset],
    queryFn: () => request({ action: 'company_records', anchor_id: anchor, category, offset }, 'company_records') })
  return <section className="panel company-related"><h2>{category === 'activities' ? '沟通记录' : '相关文件'}</h2>
    <p className="muted">按已关联联系人汇总，原始记录仍属于各自的联系人。</p>
    {query.isError && <Problem error={query.error} />}{query.isPending && <Empty>正在读取…</Empty>}
    {query.data && !query.data.rows.length && <Empty>暂无相关记录。</Empty>}
    {query.data && <><ul>{query.data.rows.map(item => <li key={item.id}><span className="company-related-icon">{category === 'activities' ? <MessageSquare /> : <FileText />}</span>
      <div><strong>{item.title}</strong><small>{item.contact_name} · {dateLabel(item.occurred_at)}</small></div>
      <button className="text-button" onClick={() => category === 'documents' ? files(item.contact_id) : openContact(item.contact_id)}>{category === 'documents' ? '查看文件' : '查看联系人'}</button></li>)}</ul>
      <Pagination offset={offset} more={query.data.has_more} change={setOffset} /></>}
  </section>
}
