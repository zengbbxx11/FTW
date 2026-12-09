import { useCallback, useEffect, useRef, useState, type ComponentProps } from 'react'
import { ContactDetail, ContactList } from './Contacts'
import { CompanyContacts } from './CompanyContacts'
import { CompanyDirectory, type CompanySection } from './CompanyDirectory'
import { CompanyWorkspace } from './CompanyWorkspace'
import { CompanyRecordEditor } from './CompanyRecordEditor'
import type { CompanyDirectoryRow } from '../data/api'
import type { ContactEntry } from './ContactQuick'
import './company-workspace.css'

type CompanySelection = { kind: 'contact'; id: string } | { kind: 'directory'; row: CompanyDirectoryRow; section: CompanySection }

export function CustomerWorkspace({ navigationSection, navigationSequence, onNavigationChange, ...props }: Omit<ComponentProps<typeof ContactList>, 'openHome' | 'visible'> & {
  navigationSection?: 'contacts' | 'companies'; navigationSequence?: number
  onNavigationChange?: (view: 'worklist' | 'all' | 'companies' | null) => void
}) {
  const [tab, setTab] = useState<'contacts' | 'companies'>(navigationSection ?? 'contacts')
  const [company, setCompany] = useState<CompanySelection | null>(null)
  const [creatingCompany, setCreatingCompany] = useState(false)
  const [contact, setContact] = useState<string | null>(null)
  const [contactEntry, setContactEntry] = useState<ContactEntry | undefined>()
  const root = useRef<HTMLDivElement>(null)
  const previousScroll = useRef(0)
  useEffect(() => {
    if (navigationSequence === undefined) return
    setTab(navigationSection ?? 'contacts')
    setCompany(null)
    setContact(null)
    setCreatingCompany(false)
  }, [navigationSection, navigationSequence])
  useEffect(() => {
    if (company || creatingCompany || tab === 'companies') onNavigationChange?.('companies')
  }, [company, creatingCompany, tab, onNavigationChange])
  const reportView = useCallback((view: 'worklist' | 'all' | null) => {
    if (!company && !creatingCompany && tab === 'contacts') onNavigationChange?.(view)
  }, [company, creatingCompany, tab, onNavigationChange])
  function openCompany(id: string) { setCompany({ kind: 'contact', id }) }
  function createSaved(id: string) {
    setCreatingCompany(false)
    setCompany({ kind: 'directory', section: 'overview', row: { anchor_id: '', profile_id: id, name: '公司档案', regions: '',
      contacts: 0, contacted: 0, last_contact_at: null, favorite: false, sample_orders: 0, sample_active: 0,
      bulk_orders: 0, bulk_active: 0, recent_activity: null, recent_activity_at: null } })
  }
  const openContact = (id: string, entry?: ContactEntry) => {
    if (!contact) previousScroll.current = root.current?.closest<HTMLElement>('.workspace')?.scrollTop ?? 0
    setContactEntry(entry); setContact(id)
    requestAnimationFrame(() => { const workspace = root.current?.closest<HTMLElement>('.workspace'); if (workspace) workspace.scrollTop = 0 })
  }
  const openOrders = (id: string) => openContact(id, 'orders')
  const listVisible = !company && !contact && !creatingCompany && tab === 'contacts'
  function backFromContact() {
    setContact(null)
    requestAnimationFrame(() => { const workspace = root.current?.closest<HTMLElement>('.workspace'); if (workspace) workspace.scrollTop = previousScroll.current })
  }
  return <div className="customer-workspace-tabs" ref={root}>
    <div className="customer-contact-pane" hidden={!listVisible}><ContactList {...props} openHome={openContact} visible={listVisible} company={openCompany} onViewChange={reportView}
      viewRequestSequence={navigationSection === 'contacts' ? navigationSequence : undefined} /></div>
    <div hidden={Boolean(company || contact) || creatingCompany || tab !== 'companies'}><CompanyDirectory create={() => setCreatingCompany(true)}
      open={(row, section = 'overview') => setCompany({ kind: 'directory', row, section })} /></div>
    {creatingCompany && <CompanyRecordEditor cancel={() => setCreatingCompany(false)} saved={createSaved} />}
    {company && <div hidden={Boolean(contact)}>{company.kind === 'contact'
      ? <CompanyContacts id={company.id} back={() => setCompany(null)} open={openContact} openOrders={openOrders} history={props.history} />
      : <CompanyWorkspace key={company.row.profile_id || company.row.anchor_id} row={company.row} initialSection={company.section}
        back={() => setCompany(null)} openContact={openContact} openOrders={openOrders} history={props.history} files={props.files} />}</div>}
    {contact && <div className="customer-home-page"><ContactDetail key={contact + (contactEntry ?? '')} id={contact} entry={contactEntry} back={backFromContact} backLabel={company ? '返回公司' : '返回客户列表'} openRelated={openContact} compose={props.compose}
      history={props.history} files={props.files} company={id => { setContact(null); setCompany({ kind: 'contact', id }) }} /></div>}
  </div>
}
