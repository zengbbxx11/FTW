import { useCallback, useEffect, useRef, useState, type ComponentProps } from 'react'
import type { VisitFiles } from './api'
import type { DetailSection } from './ContactDetail'
import { peoplePage, ordersPage, type CompanyPage, type VisitPerson, type VisitOrder } from './CompanyPager'
import { ContactDetail, ContactList } from './Contacts'
import { CompanyContacts } from './CompanyContacts'
import { CompanyDirectory, type CompanySection } from './CompanyDirectory'
import { CompanyWorkspace } from './CompanyWorkspace'
import { CompanyRecordEditor } from './CompanyRecordEditor'
import type { CompanyDirectoryRow } from '../data/api'
import type { ContactEntry } from './ContactQuick'
import './company-workspace.css'

type CompanySelection = { kind: 'contact'; id: string } | { kind: 'directory'; row: CompanyDirectoryRow; section: CompanySection }

export function CustomerWorkspace({ navigationSection, navigationSequence, onNavigationChange, openDraft, ...props }: Omit<ComponentProps<typeof ContactList>, 'openHome' | 'visible' | 'files'> & {
  files: VisitFiles
  openDraft: (contactId: string, draftId: string, offset: number) => void
  navigationSection?: 'contacts' | 'companies'; navigationSequence?: number
  onNavigationChange?: (view: 'worklist' | 'all' | 'companies' | null) => void
}) {
  const [tab, setTab] = useState<'contacts' | 'companies'>(navigationSection ?? 'contacts')
  const [company, setCompany] = useState<CompanySelection | null>(null)
  const [creatingCompany, setCreatingCompany] = useState(false)
  const [contact, setContact] = useState<string | null>(null)
  const [eventId, setEventId] = useState<string>()
  const [orderId, setOrderId] = useState<string>()
  const [page, setPage] = useState<CompanyPage>()
  const [initialSection, setInitialSection] = useState<DetailSection>()
  const [contactEntry, setContactEntry] = useState<ContactEntry | undefined>()
  const root = useRef<HTMLDivElement>(null)
  const previousScroll = useRef(0)
  const personTrigger = useRef<HTMLElement | null>(null)
  const companyOrigin = useRef<{ trigger: HTMLElement | null; scroll: number } | null>(null)
  function rememberCompanyList() {
    companyOrigin.current = {
      trigger: document.activeElement instanceof HTMLElement ? document.activeElement : null,
      scroll: root.current?.closest<HTMLElement>('.workspace')?.scrollTop ?? 0,
    }
  }
  function restorePosition(scroll: number, trigger: HTMLElement | null) {
    requestAnimationFrame(() => {
      const workspace = root.current?.closest<HTMLElement>('.workspace')
      if (workspace) workspace.scrollTop = scroll
      if (trigger?.getClientRects().length && root.current?.contains(trigger)) trigger.focus({ preventScroll: true })
    })
  }
  function backFromCompany() {
    setCompany(null)
    const origin = companyOrigin.current
    companyOrigin.current = null
    if (origin) restorePosition(origin.scroll, origin.trigger)
  }
  const appliedNavigation = useRef<number>(undefined)
  useEffect(() => {
    if (navigationSequence === undefined || navigationSequence === appliedNavigation.current) return
    appliedNavigation.current = navigationSequence
    companyOrigin.current = null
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
  const openContact = (id: string, entry?: ContactEntry, { activity, order, source, section }: {
    activity?: string; order?: string; source?: CompanyPage; section?: DetailSection
  } = {}) => {
    setPage(source)
    setInitialSection(section)
    if (!contact) {
      previousScroll.current = root.current?.closest<HTMLElement>('.workspace')?.scrollTop ?? 0
      personTrigger.current = (company || tab === 'companies') && document.activeElement instanceof HTMLElement ? document.activeElement : null
    }
    setOrderId(order); setEventId(activity); setContactEntry(entry); setContact(id)
    requestAnimationFrame(() => { const workspace = root.current?.closest<HTMLElement>('.workspace'); if (workspace) workspace.scrollTop = 0 })
  }
  const openPerson: VisitPerson = (id, rows, section) => openContact(id, undefined, { section, source: rows && peoplePage(id, rows) })
  const openOrders: VisitOrder = (id, order, rows) => openContact(id, 'orders', { order, source: rows && ordersPage(order, rows) })
  function visit(index: number, section: DetailSection) {
    const item = page?.items[index]
    if (!item || !page) return
    openContact(item.contact, item.order ? 'orders' : undefined, { order: item.order, source: { ...page, index }, section })
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>('.customer-home-page')?.focus({ preventScroll: true }))
  }
  const listVisible = !company && !contact && !creatingCompany && tab === 'contacts'
  function backFromContact() {
    setContact(null)
    const item = page?.items[page.index]
    const origin = personTrigger.current
    if (!item) return restorePosition(previousScroll.current, origin)
    const source = root.current?.querySelector(company ? '[data-company-source="record"]' : '[data-company-source="directory"]')
    const action = origin?.dataset.personSection
    const person = '[data-company-person="' + CSS.escape(item.contact) + '"]'
    const target = source?.querySelector<HTMLElement>(item.order
      ? '[data-company-order="' + CSS.escape(item.order) + '"]'
      : action ? '[data-person-id="' + CSS.escape(item.contact) + '"][data-person-section="' + CSS.escape(action) + '"]' : person)
    restorePosition(previousScroll.current, target ?? origin)
    if (target && target !== origin) requestAnimationFrame(() => target.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
  }
  return <div className="customer-workspace-tabs" ref={root}>
    <div className="customer-contact-pane" hidden={!listVisible}><ContactList {...props} openHome={openContact} visible={listVisible} company={openCompany} onViewChange={reportView}
      viewRequestSequence={navigationSection === 'contacts' ? navigationSequence : undefined} /></div>
    <div data-company-source="directory" hidden={Boolean(company || contact) || creatingCompany || tab !== 'companies'}><CompanyDirectory openOrder={openOrders} person={openPerson} activity={(id, event) => openContact(id, 'activity', { activity: event })} create={() => setCreatingCompany(true)}
      open={(row, section = 'overview') => { rememberCompanyList(); setCompany({ kind: 'directory', row, section }); restorePosition(0, null) }} /></div>
    {creatingCompany && <CompanyRecordEditor cancel={() => setCreatingCompany(false)} saved={createSaved} />}
    {company && <div data-company-source="record" hidden={Boolean(contact)}>{company.kind === 'contact'
      ? <CompanyContacts id={company.id} back={() => setCompany(null)} open={openPerson} openOrders={openOrders} history={props.history} />
      : <CompanyWorkspace openActivity={(id, event) => openContact(id, 'activity', { activity: event })} key={company.row.profile_id || company.row.anchor_id} row={company.row} initialSection={company.section}
        back={backFromCompany} openContact={openPerson} openOrders={openOrders} history={props.history} files={props.files} />}</div>}
    {contact && <div className="customer-home-page" tabIndex={-1}><ContactDetail initialSection={initialSection}
      companyPage={page && { ...page, visit }} initialOrder={orderId} initialActivity={eventId} openDraft={openDraft} key={JSON.stringify([contact, contactEntry, orderId])} id={contact} entry={contactEntry} back={backFromContact} backLabel={company ? '返回公司' : tab === 'companies' ? '返回公司列表' : '返回客户列表'} openRelated={openContact} compose={props.compose}
      history={props.history} files={props.files} company={id => { setContact(null); setCompany({ kind: 'contact', id }) }} /></div>}
  </div>
}
