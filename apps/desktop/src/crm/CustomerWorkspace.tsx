import { useDeferredValue, useState, type ComponentProps } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Building2, Search, UsersRound } from 'lucide-react'
import { ContactDetail, ContactList } from './Contacts'
import { CompanyContacts } from './CompanyContacts'
import { Empty, Pagination, Problem } from './components'
import { dateLabel } from './api'
import { send } from '../data/api'

export function CustomerWorkspace(props: ComponentProps<typeof ContactList>) {
  const [tab, setTab] = useState<'contacts' | 'companies'>('contacts')
  const [company, setCompany] = useState<string | null>(null)
  const [contact, setContact] = useState<string | null>(null)
  const [contactEntry, setContactEntry] = useState<'orders' | undefined>()
  function openCompany(id: string) { setCompany(id) }
  return <div className="customer-workspace-tabs">
    {!company && !contact && <nav className="row-actions customer-entity-tabs" aria-label="客户资料类型">
      <button className="button" aria-pressed={tab === 'contacts'} onClick={() => setTab('contacts')}><UsersRound aria-hidden="true" />联系人</button>
      <button className="button" aria-pressed={tab === 'companies'} onClick={() => setTab('companies')}><Building2 aria-hidden="true" />公司</button>
    </nav>}
    <div className="customer-contact-pane" hidden={Boolean(company || contact) || tab !== 'contacts'}><ContactList {...props} company={openCompany} /></div>
    <div hidden={Boolean(company || contact) || tab !== 'companies'}><CompanyDirectory open={openCompany} /></div>
    {company && <div hidden={Boolean(contact)}><CompanyContacts id={company} back={() => setCompany(null)} open={id => { setContactEntry(undefined); setContact(id) }}
      openOrders={id => { setContactEntry('orders'); setContact(id) }} history={props.history} /></div>}
    {contact && <ContactDetail key={contact} id={contact} entry={contactEntry} back={() => setContact(null)} openRelated={id => { setContactEntry(undefined); setContact(id) }} compose={props.compose} history={props.history} files={props.files} company={id => { setContact(null); setCompany(id) }} />}
  </div>
}

function CompanyDirectory({ open }: { open: (id: string) => void }) {
  const [text,setText] = useState('')
  const [offset,setOffset] = useState(0)
  const keyword = useDeferredValue(text.trim())
  const query = useQuery({ queryKey: ['contacts','company-directory',keyword,offset],
    queryFn: () => send({ action: 'company_directory',keyword,offset },'company_directory') })
  return <section className="ops-workspace">
    <header className="page-heading"><div><h1>公司</h1><p>按公司查看联系人和联系情况；尚未建立独立档案的公司也会显示。</p></div></header>
    <label className="followup-search"><Search aria-hidden="true" /><input type="search" aria-label="搜索公司" placeholder="搜索公司名称、别名或地区" maxLength={300} value={text} onChange={event => { setText(event.target.value); setOffset(0) }} /></label>
    {query.isError && <Problem error={query.error} />}
    {query.isPending && <Empty>正在读取公司…</Empty>}
    {query.data && <section className="panel"><div className="section-heading"><h2>{query.data.total} 家公司</h2><small>仅汇总有效联系人；未填写公司者仍在联系人页管理。</small></div>
      {query.data.rows.length ? <div className="table-wrap"><table><thead><tr><th>公司</th><th>地区</th><th>联系人</th><th>已有发信记录</th><th>最近联系</th></tr></thead>
        <tbody>{query.data.rows.map(row => <tr key={row.anchor_id}><td><button className="text-button company-directory-link" onClick={() => open(row.anchor_id)}><Building2 aria-hidden="true" />{row.name}</button><small>{row.profile_id ? '已建公司档案' : '按公司与地区归集'}</small></td>
          <td>{row.regions || '未填写'}</td><td>{row.contacts}</td><td>{row.contacted}</td><td>{dateLabel(row.last_contact_at)}</td></tr>)}</tbody></table></div> : <Empty>没有匹配的公司。</Empty>}
      <Pagination offset={offset} more={query.data.has_more} change={setOffset} />
    </section>}
  </section>
}
