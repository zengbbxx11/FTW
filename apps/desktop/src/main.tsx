import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { invoke } from '@tauri-apps/api/core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StatusColorProvider } from './crm/StatusColors'
import { Activity, BookOpen, Bot, Building2, ClipboardList, ContactRound, Database, DatabaseBackup, FilePenLine, FileSpreadsheet, History, Inbox, LayoutDashboard, ListChecks, Mail, MailCheck, Paperclip, Search, Send, Settings, ShieldCheck, UserSearch, UsersRound, type LucideIcon } from 'lucide-react'
import { AppShell } from './AppShell'
import { ContactDetail, ContactEditor } from './crm/Contacts'
import { CustomerQuality } from './crm/Quality'
import { CompanyContacts } from './crm/CompanyContacts'
import { CustomerWorkspace } from './crm/CustomerWorkspace'
import { LeadDetail, LeadEditor, LeadList } from './crm/Leads'
import { Timeline } from './crm/Timeline'
import type { Contact } from './crm/api'
import type { Folder } from './mail/MailCenter'
import type { CustomerMailFile } from './mail/api'
import { SampleWorkspace } from './crm/Samples'
import type { DataTab } from './data/DataTools'
import { Dashboard, type DashboardLink } from './data/Dashboard'
import { GlobalSearch } from './data/GlobalSearch'
import type { AgentRecordLink } from './data/AgentRuns'
import { MailAnalytics, type MailReportLink } from './data/MailAnalytics'
import type { AuditTarget, SearchTarget } from './data/api'
import { CoreChanges } from './data/CoreChanges'
import { UsageGuide } from './data/UsageGuide'
import { UpdateNotice } from './data/Updates'
import { AutoSync, ReplyNotice } from './mail/AutoSync'
import './styles.css'
import './data/workbench.css'
import './data/operations.css'
import './crm/insights.css'
import './ui/floating-workspace.css'

const MailCenter = lazy(() => import('./mail/MailCenter').then(module => ({ default: module.MailCenter })))
const DataTools = lazy(() => import('./data/DataTools').then(module => ({ default: module.DataTools })))
const AgentRuns = lazy(() => import('./data/AgentRuns').then(module => ({ default: module.AgentRuns })))
const SystemStatus = lazy(() => import('./data/SystemStatus').then(module => ({ default: module.SystemStatus })))

let lastWebviewFailure = 0
function reportWebviewFailure(failure: 'script_error' | 'unhandled_rejection') {
  const now = Date.now()
  if (now - lastWebviewFailure < 5000) return
  lastWebviewFailure = now
  void invoke('report_webview_failure', { failure }).catch(() => {})
}
window.addEventListener('error', () => reportWebviewFailure('script_error'))
window.addEventListener('unhandledrejection', () => reportWebviewFailure('unhandled_rejection'))

type Page =
  | { kind: 'contacts'; initialView?: 'worklist' | 'all' | 'mail_no_reply' | 'mail_replied'; section?: 'contacts' | 'companies'; navSequence?: number }
  | { kind: 'customer-quality'; duplicates?: boolean }
  | { kind: 'new-contact' | 'leads' | 'new-lead' | 'system' | 'dashboard' | 'samples' | 'search' | 'agent-runs' | 'mail-analysis' | 'guide' }
  | { kind: 'activities'; activityId?: string }
  | { kind: 'data'; initialTab?: DataTab; fileContact?: string; fileDocument?: string; navSequence?: number }
  | { kind: 'contact'; id: string; entry?: 'edit' | 'edit-channels' | 'edit-business' | 'orders'; returnTo?: { kind: 'company'; id: string } | { kind: 'customer-quality' } }
  | { kind: 'company' | 'lead'; id: string }
  | { kind: 'mail'; contact?: Contact; inboxContact?: string; draftContact?: string; draftId?: string; inboxMessage?: string; inboxOnly?: boolean; reviewInbox?: boolean; folder?: Folder; navSequence?: number }

const navigation: { kind: 'dashboard' | 'contacts' | 'leads' | 'activities' | 'mail' | 'system' | 'data' | 'search' | 'agent-runs' | 'guide'; label: string; sections: Page['kind'][]; icon: LucideIcon; children?: { id: string; label: string; icon: LucideIcon }[] }[] = [
  { kind: 'dashboard', label: '工作台', sections: ['dashboard'], icon: LayoutDashboard },
  { kind: 'contacts', label: '客户管理', sections: ['contacts','customer-quality','contact','company','new-contact','samples'], icon: UsersRound, children: [
    { id: 'worklist', label: '客户工作清单', icon: ListChecks }, { id: 'all', label: '全部联系人', icon: ContactRound },
    { id: 'companies', label: '公司管理', icon: Building2 },
  ] },
  { kind: 'leads', label: '候选客户', sections: ['leads','lead','new-lead'], icon: UserSearch },
  { kind: 'activities', label: '跟进记录', sections: ['activities'], icon: History },
  { kind: 'mail', label: '邮件中心', sections: ['mail', 'mail-analysis'], icon: Mail, children: [
    { id: 'inbox', label: '收件箱', icon: Inbox }, { id: 'review', label: '客户来信待核对', icon: MailCheck },
    { id: 'drafts', label: '草稿与审批', icon: FilePenLine }, { id: 'records', label: '发信记录', icon: Send },
    { id: 'accounts', label: '邮箱账户', icon: Settings }, { id: 'agent', label: 'Agent 发信权限', icon: ShieldCheck },
  ] },
  { kind: 'agent-runs', label: 'Agent 任务', sections: ['agent-runs'], icon: Bot },
  { kind: 'system', label: '系统状态', sections: ['system'], icon: Activity },
  { kind: 'data', label: '数据与审计', sections: ['data'], icon: Database, children: [
    { id: 'backup', label: '备份与恢复', icon: DatabaseBackup }, { id: 'csv', label: '客户 CSV', icon: FileSpreadsheet },
    { id: 'files', label: '客户附件', icon: Paperclip }, { id: 'agent-changes', label: 'Agent 数据变更', icon: Bot },
    { id: 'audit', label: '操作审计', icon: ClipboardList },
  ] },
  { kind: 'search', label: '全局搜索', sections: ['search'], icon: Search },
  { kind: 'guide', label: '使用指南', sections: ['guide'], icon: BookOpen },
]

const dashboardPages: Record<DashboardLink, Page> = {
  replied: { kind: 'contacts', initialView: 'mail_replied' },
  customers: { kind: 'contacts' }, sent: { kind: 'mail', folder: 'accepted' }, waiting: { kind: 'contacts', initialView: 'mail_no_reply' },
  mail: { kind: 'mail' }, activities: { kind: 'activities' }, agent: { kind: 'agent-runs' }, analytics: { kind: 'mail-analysis' }, new: { kind: 'new-contact' },
  csv: { kind: 'data', initialTab: 'csv' }, review: { kind: 'mail', folder: 'review' }, approvals: { kind: 'mail', folder: 'drafts' },
  sync: { kind: 'mail', folder: 'imap' },
}

function App() {
  const [page, setPage] = useState<Page>({ kind: 'contacts' })
  const [customerNavigation, setCustomerNavigation] = useState<'worklist' | 'all' | 'companies' | null>(null)
  const [mailNavigation, setMailNavigation] = useState<Folder>('inbox')
  const [dataNavigation, setDataNavigation] = useState<DataTab>('overview')
  const [searchFocus, setSearchFocus] = useState(0)
  const [searchKeyword, setSearchKeyword] = useState('')
  const openSearch = useCallback(() => { setPage({ kind: 'search' }); setSearchFocus(value => value + 1) }, [])
  function navigateSidebar(kind: string, child?: string) {
    const root = navigation.find(item => item.kind === kind)
    if (!root) return
    if (kind === 'search') return openSearch()
    if (kind === 'contacts' && child) {
      setPage(current => ({ kind: 'contacts', initialView: child === 'worklist' || child === 'all' ? child : current.kind === 'contacts' ? current.initialView : undefined,
        section: child === 'companies' ? 'companies' : 'contacts', navSequence: current.kind === 'contacts' ? (current.navSequence ?? 0) + 1 : 1 }))
      return
    }
    if (kind === 'mail' && child) {
      setPage(current => ({ kind: 'mail', folder: child as Folder, navSequence: current.kind === 'mail' ? (current.navSequence ?? 0) + 1 : 1 }))
      return
    }
    if (kind === 'data' && child) {
      setPage(current => ({ kind: 'data', initialTab: child as DataTab, navSequence: current.kind === 'data' ? (current.navSequence ?? 0) + 1 : 1 }))
      return
    }
    setPage({ kind: root.kind })
  }
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (!event.isComposing && event.ctrlKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        if (document.querySelector('.customer-editor-dialog:modal')) return
        if (!event.repeat) openSearch()
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [openSearch])
  const openContact = (id: string) => setPage({ kind: 'contact', id })
  const openCompany = (id: string) => setPage({ kind: 'company', id })
  const openActivity = (id: string) => setPage({ kind: 'activities', activityId: id })
  const compose = (contact: Contact) => setPage({ kind: 'mail', contact })
  const history = (id: string) => setPage({ kind: 'mail', inboxContact: id })
  const files = (id: string) => setPage({ kind: 'data', initialTab: 'files', fileContact: id })
  const openFileMail = (file: CustomerMailFile) => setPage(file.origin === 'inbox'
    ? { kind: 'mail', inboxContact: file.contact_id, inboxMessage: file.message_id }
    : { kind: 'mail', draftContact: file.contact_id, draftId: file.message_id })
  const openLead = (id: string) => setPage({ kind: 'lead', id })
  const contacts = () => setPage({ kind: 'contacts' })
  const leads = () => setPage({ kind: 'leads' })
  const showAnalysis = () => setPage({ kind: 'mail-analysis' })
  const openDraft = (id: string) => setPage({ kind: 'mail', draftId: id, folder: 'records' })
  function openAgentRecord(kind: AgentRecordLink, id: string) {
    if (kind === 'contact') return openContact(id)
    if (kind === 'lead') return openLead(id)
    if (kind === 'activity') return openActivity(id)
    return openDraft(id)
  }
  function openMailReport(kind: MailReportLink) {
    if (kind === 'waiting') return setPage({ kind: 'contacts', initialView: 'mail_no_reply' })
    setPage({ kind: 'mail', folder: kind === 'mail' ? 'inbox' : kind === 'sync' ? 'imap' : kind })
  }
  function openSearchTarget(target: SearchTarget) {
    switch (target.record_type) {
      case 'customer': return openContact(target.id)
      case 'activity': return openActivity(target.id)
      case 'inbox': case 'inbox_attachment': return setPage({ kind: 'mail', inboxMessage: target.id })
      case 'draft': case 'outbound_attachment': return openDraft(target.id)
      case 'document': return setPage({ kind: 'data', initialTab: 'files', fileContact: target.contact_id, fileDocument: target.id })
    }
  }

  function openAuditTarget(target: AuditTarget) {
    if (target.record_type === 'lead') return openLead(target.id)
    return openSearchTarget({ record_type: target.record_type, id: target.id })
  }

  const selectedMail = ['accepted', 'queue', 'failed', 'unknown', 'bounced', 'submissions', 'records'].includes(mailNavigation) ? 'records'
    : mailNavigation === 'imap' ? 'accounts' : mailNavigation
  return <AppShell page={page.kind} navigate={navigateSidebar}
    navigation={navigation.map(({ sections, children, ...item }) => ({ ...item, active: sections.includes(page.kind),
      children: children?.map(child => ({ ...child, active: item.kind === 'contacts' ? (page.kind === 'company' ? child.id === 'companies' : page.kind === 'contacts' && child.id === customerNavigation)
        : item.kind === 'mail' ? page.kind === 'mail' && child.id === selectedMail : item.kind === 'data' && page.kind === 'data' && child.id === dataNavigation })) }))}>
      <AutoSync />
      <ReplyNotice open={() => setPage({ kind: 'mail', folder: 'inbox' })} />
      <UpdateNotice open={() => setPage({ kind: 'system' })} />
      <Suspense fallback={<p className="muted" role="status">正在打开工作区…</p>}>
      {page.kind === 'dashboard' && <Dashboard navigate={link => setPage(dashboardPages[link])} openActivity={openActivity} />}
      {page.kind === 'agent-runs' && <AgentRuns back={() => setPage({ kind: 'dashboard' })} open={openAgentRecord}
        changes={() => setPage({ kind: 'data', initialTab: 'agent-changes' })} />}
      {page.kind === 'mail-analysis' && <MailAnalytics open={openMailReport} />}
      {page.kind === 'search' && <GlobalSearch focus={searchFocus} keyword={searchKeyword} setKeyword={setSearchKeyword} open={openSearchTarget} />}
      {page.kind === 'data' && <DataTools key={`${page.initialTab ?? 'overview'}:${page.fileContact ?? ''}:${page.fileDocument ?? ''}:${page.navSequence ?? 0}`} initialTab={page.initialTab} fileContact={page.fileContact} fileDocument={page.fileDocument}
        openContact={openContact} openFileMail={openFileMail} openAuditTarget={openAuditTarget} onTabChange={setDataNavigation} />}
      {page.kind === 'contacts' && <CustomerWorkspace key={page.initialView ?? 'default'} initialView={page.initialView}
        navigationSection={page.section} navigationSequence={page.navSequence} onNavigationChange={setCustomerNavigation}
        compose={compose} history={history} files={files} company={openCompany} quality={duplicates => setPage({ kind: 'customer-quality', duplicates })} samples={() => setPage({ kind: 'samples' })}
        importCsv={() => setPage({ kind: 'data', initialTab: 'csv' })} create={() => setPage({ kind: 'new-contact' })} />}
      {page.kind === 'customer-quality' && <CustomerQuality key={String(Boolean(page.duplicates))} back={contacts} open={openContact}
        duplicatesOnly={page.duplicates} edit={(id, area) => setPage({ kind: 'contact', id, entry: area === 'basic' ? 'edit' : `edit-${area}`, returnTo: { kind: 'customer-quality' } })}
        openMail={(id, draftId) => setPage({ kind: 'mail', draftContact: id, draftId })} />}
      {page.kind === 'company' && <CompanyContacts key={page.id} id={page.id} back={contacts} history={history}
        openOrders={id => setPage({ kind: 'contact', id, entry: 'orders', returnTo: { kind: 'company', id: page.id } })}
        open={id => setPage({ kind: 'contact', id, returnTo: { kind: 'company', id: page.id } })} />}
      {page.kind === 'samples' && <SampleWorkspace back={contacts} openContact={openContact} openActivity={openActivity} />}
      {page.kind === 'contact' && <ContactDetail key={page.id + (page.entry ?? '')} id={page.id} entry={page.entry}
        back={() => page.returnTo ? setPage(page.returnTo) : contacts()} backLabel={page.returnTo?.kind === 'company' ? '返回公司' : page.returnTo?.kind === 'customer-quality' ? '返回客户质量' : '返回客户列表'}
        openRelated={openContact} compose={compose} history={history} files={files} company={openCompany} />}
      {page.kind === 'new-contact' && <ContactEditor saved={openContact} cancel={contacts} />}
      {page.kind === 'leads' && <LeadList open={openLead} openContact={openContact} create={() => setPage({ kind: 'new-lead' })} />}
      {page.kind === 'lead' && <LeadDetail key={page.id} id={page.id} back={leads} openContact={openContact} openDiscovery={id => setPage({ kind: 'mail', folder: 'review', inboxMessage: id })} />}
      {page.kind === 'new-lead' && <LeadEditor saved={openLead} cancel={leads} />}
      {page.kind === 'activities' && <Timeline key={page.activityId ?? 'activities'} openContact={openContact} initialActivity={page.activityId} />}
      {page.kind === 'mail' && <MailCenter key={`${page.contact?.id ?? page.inboxMessage ?? page.draftId ?? page.inboxContact ?? page.draftContact ?? page.folder ?? (page.inboxOnly ? 'inbox' : 'mail')}:${page.navSequence ?? 0}`}
        initialContact={page.contact} inboxContact={page.inboxContact} draftContact={page.draftContact} initialInbox={page.inboxOnly}
        initialMessageId={page.inboxMessage} initialDraftId={page.draftId} initialFolder={page.folder}
        reviewInbox={page.reviewInbox} pickContact={contacts} openContact={openContact} showAnalysis={showAnalysis}
        openUnreplied={() => setPage({ kind: 'contacts', initialView: 'mail_no_reply' })} onFolderChange={setMailNavigation} />}
      {page.kind === 'system' && <SystemStatus audit={() => setPage({ kind: 'data', initialTab: 'audit' })}
        mail={protocol => setPage({ kind: 'mail', folder: protocol === 'IMAP' ? 'imap' : 'accounts' })} />}
      {page.kind === 'guide' && <UsageGuide navigate={target => {
        if (target === 'customers') return contacts()
        if (target === 'backup') return setPage({ kind: 'data', initialTab: 'backup' })
        if (target === 'system') return setPage({ kind: 'system' })
        setPage({ kind: 'mail', folder: target })
      }} />}
      </Suspense>
  </AppShell>
}

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
})

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}><StatusColorProvider><CoreChanges /><App /></StatusColorProvider></QueryClientProvider>,
)
