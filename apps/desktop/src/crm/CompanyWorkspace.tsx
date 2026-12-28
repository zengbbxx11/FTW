import { OperationsButton } from './OperationsEntry'
import { OpportunityButton } from './OpportunityEntry'
import type { VisitOrder, VisitPerson } from './CompanyPager'
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Building2, FileText, Globe, Link2, MessageSquare, Package, Pencil, Plus, Star, UsersRound } from 'lucide-react'
import { send, type CompanyDirectoryRow } from '../data/api'
import { activityTypes, dateLabel, request, stages, type VisitFiles } from './api'
import { AssociationReview } from './AssociationReview'
import { Empty, Problem } from './components'
import { CompanyAvatar, CompanyCounts, CompanyTags, type CompanySection } from './CompanyDirectory'
import { CompanyRelated } from './CompanyRelated'
import { CompanyContacts } from './CompanyContacts'
import { CompanyRecordEditor } from './CompanyRecordEditor'
import { ContactEditor } from './Contacts'
import { CompanyOrders } from './Orders'
import { FollowupCustomerPicker } from './Timeline'

export function CompanyWorkspace({ row, initialSection = 'overview', back, openContact, openActivity, openOrders, history, files }: {
  row: CompanyDirectoryRow; initialSection?: CompanySection; back: () => void; openContact: VisitPerson;
  openActivity: (contact: string, activity: string) => void
  openOrders: VisitOrder; history: (id: string) => void; files: VisitFiles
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
    mutationFn: (branch: string) => {
      const member = contact.data!.record
      return request({ action: 'set_company_membership', contact: { id: member.id, revision: member.record_revision, epoch: member.data_epoch },
        profile: { id: profile!.id, revision: profile!.revision, epoch: profile!.epoch }, branch }, 'saved')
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
    { id: 'orders', label: '样品与订单', icon: Package }, { id: 'activities', label: '跟进记录', icon: MessageSquare },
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
      <div className="company-record-actions">{row.profile_id && <OperationsButton company={row.profile_id} label="企业情报" />}{row.profile_id && <OpportunityButton company={row.profile_id} />}{profile && <button className="button" onClick={() => setEditing(true)}><Pencil />编辑公司</button>}
        {profile && <button className="button primary" onClick={() => setCreating(true)}><Plus />新增联系人</button>}</div></header>
    {!row.profile_id && <p className="relation-notice">这是一组同公司、同地区联系人。可在“联系人”中创建独立公司档案；不会自动合并其他客户。</p>}
    <nav className="company-record-tabs" aria-label="公司档案分区">{sections.map(({ id, label, icon: Icon }) => <button type="button" key={id} aria-current={section === id || (id === 'orders' && (section === 'sample' || section === 'bulk')) ? 'page' : undefined} onClick={() => setSection(id)}><Icon />{label}</button>)}</nav>
    {section === 'overview' && <><section className="panel company-overview-summary" aria-label="关联业务">
      <CompanyCounts row={current} open={setSection} />
      <div><span>最近联系</span><strong>{dateLabel(current.last_contact_at)}</strong></div>
    </section>
      <div className="company-record-overview">
      <div className="panel company-connections">
        {activeAnchor ? <CompanyNetwork anchor={activeAnchor} openContact={openContact} openActivity={openActivity}
          history={history} open={setSection} /> : <div className="company-empty-contacts">
          <h2>联系人与沟通</h2><p className="muted">关联联系人后，可在这里查看各自的跟进记录。</p>
          <button className="button" onClick={() => setSection('contacts')}>管理联系人</button>
        </div>}
      </div>
      <div className="panel company-facts">
      <section><h2>企业资料</h2><dl className="company-profile-grid">
        <div><dt>公司名称</dt><dd>{name}</dd></div><div><dt>品牌</dt><dd>{details?.brand || '—'}</dd></div>
        <div><dt>国家或地区</dt><dd>{region || '—'}</dd></div><div><dt>企业类型</dt><dd>{details?.company_type || '—'}</dd></div>
        <div><dt>官网</dt><dd>{website || '—'}</dd></div><div><dt>别名</dt><dd>{profile?.aliases.join('、') || '—'}</dd></div>
        <div><dt>主营产品</dt><dd>{details?.main_products || '—'}</dd></div><div><dt>销售渠道</dt><dd>{details?.sales_channels || '—'}</dd></div>
        <div><dt>主要市场</dt><dd>{details?.markets || '—'}</dd></div><div><dt>潜在合作方向</dt><dd>{details?.cooperation || '—'}</dd></div>
      </dl>{Boolean(details?.tags.length) && <CompanyTags tags={details!.tags} />}</section>
      <section><h2>公司简介</h2><p className="company-long-text">{details?.description || '暂无公司简介。'}</p></section>
        <section><h2>调查与备注</h2><p className="company-long-text">{profile?.notes || '暂无备注。'}</p>{details?.research_url && <p className="company-site"><Globe />{details.research_url}</p>}</section></div>
    </div></>}
    {section === 'contacts' && (activeAnchor ? <CompanyContacts id={activeAnchor} embedded back={back} open={openContact} history={history} openOrders={openOrders} />
      : <section className="panel company-empty-contacts"><h2>联系人</h2><p>暂时没有联系人，可以先保存公司资料，找到联系人后再关联。</p>
        {profile && <div className="row-actions"><button type="button" className="button primary" onClick={() => setCreating(true)}><Plus />新增联系人</button>
          <FollowupCustomerPicker primary={false} icon={Link2} label="关联已有联系人" title="选择联系人" disabled={membership.isPending} select={id => { membership.reset(); setCandidate(id) }} /></div>}
        {candidate && <div className="company-link-confirm">{contact.isPending && <p>正在读取联系人…</p>}{contact.isError && <Problem error={contact.error} />}
          {contact.data && profile && <AssociationReview key={candidate} member={contact.data.record} profile={profile}
            busy={membership.isPending || record.isError || contact.isError} confirm={branch => membership.mutate(branch)} />}
          <button className="button" disabled={membership.isPending} onClick={() => setCandidate('')}>取消</button>
          {membership.isError && <Problem error={membership.error} />}</div>}</section>)}
    {(section === 'orders' || section === 'sample' || section === 'bulk') && (activeAnchor ? <CompanyOrders key={section} anchor={activeAnchor} open={openOrders}
      kind={section === 'orders' ? undefined : section} /> : <Empty>关联联系人后，这里会显示其样品单和订单。</Empty>)}
    {(section === 'activities' || section === 'documents') && (activeAnchor
      ? <CompanyRelated openActivity={openActivity} key={section + activeAnchor} anchor={activeAnchor} category={section} openContact={openContact} files={files} />
      : <Empty>关联联系人后，这里会显示相关{section === 'activities' ? '跟进记录' : '文件'}。</Empty>)}
  </section>
}

function CompanyNetwork({ anchor, openContact, openActivity, history, open }: {
  anchor: string; openContact: VisitPerson; openActivity: (contact: string, activity: string) => void
  history: (id: string) => void; open: (section: CompanySection) => void
}) {
  const members = useQuery({ queryKey: ['contacts', 'company-contacts', anchor, 0],
    queryFn: () => request({ action: 'company_contacts', id: anchor, offset: 0 }, 'company_contacts') })
  const events = useQuery({ queryKey: ['contacts', 'company-records', anchor, 'activities', 0],
    queryFn: () => request({ action: 'company_records', anchor_id: anchor, category: 'activities', offset: 0 }, 'company_records') })
  return <>
    <section>
      <div className="section-heading"><h2><UsersRound />联系人</h2>
        <button type="button" className="text-button" onClick={() => open('contacts')}>管理全部联系人 →</button></div>
      {members.isError && <Problem error={members.error} />}
      {members.isPending && <p role="status">正在读取联系人…</p>}
      {members.data && !members.data.rows.length && <p className="muted">暂无联系人。</p>}
      {members.data?.rows.slice(0, 4).map(person => <div className="network-member" key={person.id}>
        <span className="network-initial" aria-hidden="true">{Array.from(person.display_name)[0]?.toUpperCase()}</span>
        <div><button className="text-button" data-company-person={person.id} onClick={() => openContact(person.id, members.data?.rows.slice(0, 4))}>{person.display_name}</button>
          <small>{[person.branch, person.email].filter(Boolean).join(' · ') || '暂无邮箱'}</small></div>
        <span className="stage-tag" data-stage={person.stage}>{stages[person.stage]}</span>
        <button className="text-button" onClick={() => history(person.id)} aria-label={'查看 ' + person.display_name + ' 的邮件往来'}>邮件往来</button>
      </div>)}
    </section>
    <section>
      <div className="section-heading"><h2><MessageSquare />最近跟进</h2>
        <button type="button" className="text-button" onClick={() => open('activities')}>全部跟进记录 →</button></div>
      {events.isError && <Problem error={events.error} />}
      {events.isPending && <p role="status">正在读取沟通…</p>}
      {events.data && !events.data.rows.length && <p className="muted">暂无关联跟进记录。</p>}
      {events.data?.rows.slice(0, 5).map(item => <div key={item.id} className="network-activity">
        <time>{dateLabel(item.occurred_at)}</time>
        <div><button className="text-button" onClick={() => openActivity(item.contact_id, item.id)}>{item.title || '查看跟进'}</button>
          <small>{item.contact_name} · {activityTypes[item.category as keyof typeof activityTypes] ?? item.category}</small></div>
      </div>)}
    </section>
  </>
}
