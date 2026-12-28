import { VisitCustomer } from './crm/operationsApi'
import { OperationsModal } from './crm/OperationsEntry'
import { OpportunityModal } from './crm/OpportunityEntry'
import { Activity as WorkspaceActivity, lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { invoke } from '@tauri-apps/api/core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StatusColorProvider } from './crm/StatusColors'
import { Activity, BookOpen, Bot, Building2, ChartNoAxesCombined, Target, PackageOpen, UserRoundSearch, ClipboardList, ContactRound, Database, DatabaseBackup, FilePenLine, FileSpreadsheet, History, Inbox, LayoutDashboard, ListChecks, Mail, MailCheck, Paperclip, Search, Send, Settings, ShieldCheck, UsersRound, type LucideIcon } from 'lucide-react'
import { LeaveGuard, useHasPendingEdit, useLeave } from './ui/LeaveGuard'
import { AppShell } from './AppShell'
import { OpenActivityMail, OpenActivityOrder, type ActivityMail } from './crm/activityMail'
import type { Contact, VisitFiles } from './crm/api'
import type { Folder } from './mail/MailCenter'
import type { CustomerMailFile } from './mail/api'
import type { DataTab } from './data/DataTools'
import type { DashboardLink } from './data/Dashboard'
import { CommandCenter } from './data/CommandCenter'
import type { FilePosition } from './data/CustomerFiles'
import type { AttachmentLocation } from './mail/AttachmentActions'
import { hitKey, type SearchAction } from './data/searchDisplay'
import type { SearchPosition } from './data/GlobalSearch'
import { rememberWorkspace, restoreWorkspace, type WorkspaceReturn } from './ui/workspaceReturn'
import type { ChangePosition, VisitChange } from './data/AgentChanges'
import type { AgentRecordLink, AgentPosition, JobPosition, TaskLookup } from './data/AgentRuns'
import type { MailReportLink } from './data/MailAnalytics'
import type { AuditTarget, SearchHit, SearchTarget } from './data/api'
import { CoreChanges } from './data/CoreChanges'
import { UpdateNotice } from './data/Updates'
import { AutoSync, ReplyNotice } from './mail/AutoSync'
import './styles.css'
import './data/workbench.css'
import './data/operations.css'
import './crm/insights.css'
import './ui/floating-workspace.css'

const ContactDetail = lazy(() => import('./crm/ContactDetail').then(module => ({ default: module.ContactDetail })))
const ContactEditor = lazy(() => import('./crm/ContactEditor').then(module => ({ default: module.ContactEditor })))
const CompanyContacts = lazy(() => import('./crm/CompanyContacts').then(module => ({ default: module.CompanyContacts })))
const CustomerWorkspace = lazy(() => import('./crm/CustomerWorkspace').then(module => ({ default: module.CustomerWorkspace })))
const LeadDetail = lazy(() => import('./crm/Leads').then(module => ({ default: module.LeadDetail })))
const LeadEditor = lazy(() => import('./crm/Leads').then(module => ({ default: module.LeadEditor })))
const LeadList = lazy(() => import('./crm/Leads').then(module => ({ default: module.LeadList })))
const Timeline = lazy(() => import('./crm/Timeline').then(module => ({ default: module.Timeline })))
const CustomerQuality = lazy(() => import('./crm/Quality').then(module => ({ default: module.CustomerQuality })))
const SampleWorkspace = lazy(() => import('./crm/Samples').then(module => ({ default: module.SampleWorkspace })))
const Dashboard = lazy(() => import('./data/Dashboard').then(module => ({ default: module.Dashboard })))
const MailAnalytics = lazy(() => import('./data/MailAnalytics').then(module => ({ default: module.MailAnalytics })))
const UsageGuide = lazy(() => import('./data/UsageGuide').then(module => ({ default: module.UsageGuide })))
const GlobalSearch = lazy(() => import('./data/GlobalSearch').then(module => ({ default: module.GlobalSearch })))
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

type TaskReturn = { runs: AgentPosition; lookup?: TaskLookup; mail?: WorkspaceReturn<MailPage>; previous?: Source }
type Source = 'dashboard' | 'search' | TaskReturn | { changes: ChangePosition; previous?: Source }
type FileReturn = { files: FilePosition; customers?: WorkspaceReturn<CustomerPage>; previous?: Source }
type AnalysisPage = { kind: 'mail-analysis'; fromMail?: WorkspaceReturn<MailPage> }
type CustomerPage = { kind: 'contacts'; report?: WorkspaceReturn<AnalysisPage>; initialView?: 'worklist' | 'all' | 'mail_no_reply' | 'mail_replied'; section?: 'contacts' | 'companies'; navSequence?: number }
type ContactPage = { kind: 'contact'; sourceActivity?: string; id: string; history?: boolean; mail?: WorkspaceReturn<MailPage>; orderId?: string; sourceDocument?: string; sourceBatch?: string; entry?: 'edit' | 'edit-channels' | 'edit-business' | 'orders' | 'activity'; returnTo?: ActivitiesPage | { kind: 'company'; id: string } | { kind: 'customer-quality' } | { kind: 'samples' } }
type ActivitiesPage = { kind: 'activities'; activityId?: string }
type MailPage = { kind: 'mail'; report?: WorkspaceReturn<AnalysisPage>; accountId?: string; activityMail?: ActivityMail; timelineReturn?: WorkspaceReturn<ActivitiesPage>; profileReturn?: WorkspaceReturn<ContactPage>; job?: JobPosition; contact?: Contact; inboxContact?: string; draftContact?: string; draftId?: string; draftOffset?: number; inboxMessage?: string; attachment?: AttachmentLocation; inboxOnly?: boolean; reviewInbox?: boolean; folder?: Folder; navSequence?: number; customers?: WorkspaceReturn<CustomerPage> }
type Page =
  | CustomerPage
  | AnalysisPage
  | { kind: 'system'; update?: boolean }
  | { kind: 'customer-quality'; duplicates?: boolean }
  | { kind: 'new-contact' | 'leads' | 'new-lead' | 'settings' | 'dashboard' | 'samples' | 'search' | 'guide' }
  | { kind: 'agent-runs'; position?: AgentPosition; lookup?: TaskLookup; mail?: WorkspaceReturn<MailPage> }
  | ActivitiesPage
  | { kind: 'data'; customers?: WorkspaceReturn<CustomerPage>; initialTab?: DataTab; changePosition?: ChangePosition; fileContact?: string; fileDocument?: string; filePosition?: FilePosition; navSequence?: number }
  | ContactPage
  | { kind: 'company' | 'lead'; id: string }
  | MailPage

const navigation: { kind: 'dashboard' | 'contacts' | 'leads' | 'activities' | 'mail' | 'system' | 'settings' | 'data' | 'search' | 'agent-runs' | 'guide'; label: string; sections: Page['kind'][]; icon: LucideIcon; children?: { id: string; label: string; icon: LucideIcon }[] }[] = [
  { kind: 'dashboard', label: '工作台', sections: ['dashboard'], icon: LayoutDashboard },
  { kind: 'search', label: '全局搜索', sections: ['search'], icon: Search },
  { kind: 'agent-runs', label: 'Agent 任务', sections: ['agent-runs'], icon: Bot },
  { kind: 'contacts', label: '客户管理', sections: ['contacts','customer-quality','contact','company','new-contact','samples','leads','new-lead'], icon: UsersRound, children: [
    { id: 'worklist', label: '客户工作清单', icon: ListChecks }, { id: 'all', label: '全部联系人', icon: ContactRound },
    { id: 'companies', label: '公司管理', icon: Building2 },
    { id: 'leads', label: '候选客户', icon: UserRoundSearch },
    { id: 'opportunities', label: '商业机会', icon: Target },
    { id: 'samples', label: '样品与订单', icon: PackageOpen },
    { id: 'operations', label: '客户经营', icon: ChartNoAxesCombined },
  ] },
  { kind: 'activities', label: '跟进记录', sections: ['activities'], icon: History },
  { kind: 'mail', label: '邮件中心', sections: ['mail', 'mail-analysis'], icon: Mail, children: [
    { id: 'inbox', label: '收件箱', icon: Inbox }, { id: 'review', label: '客户来信待核对', icon: MailCheck },
    { id: 'drafts', label: '草稿与审批', icon: FilePenLine }, { id: 'records', label: '发信记录', icon: Send },
    { id: 'accounts', label: '邮箱账户', icon: Settings }, { id: 'agent', label: 'Agent 发信权限', icon: ShieldCheck },
  ] },
  { kind: 'system', label: '系统状态', sections: ['system'], icon: Activity },
  { kind: 'data', label: '数据与审计', sections: ['data'], icon: Database, children: [
    { id: 'backup', label: '备份与恢复', icon: DatabaseBackup }, { id: 'csv', label: '客户 CSV', icon: FileSpreadsheet },
    { id: 'files', label: '客户附件', icon: Paperclip }, { id: 'agent-changes', label: 'Agent 数据变更', icon: Bot },
    { id: 'audit', label: '操作审计', icon: ClipboardList },
  ] },
  { kind: 'settings', label: '工作台设置', sections: ['settings'], icon: Settings },
  { kind: 'guide', label: '使用指南', sections: ['guide'], icon: BookOpen },
]

const dashboardPages: Record<DashboardLink, Page> = {
  failed: { kind: 'mail', folder: 'failed' }, unknown: { kind: 'mail', folder: 'unknown' }, queue: { kind: 'mail', folder: 'queue' },
  candidates: { kind: 'leads' }, samples: { kind: 'samples' },
  changes: { kind: 'data', initialTab: 'agent-changes' },
  replied: { kind: 'contacts', initialView: 'mail_replied' },
  customers: { kind: 'contacts' }, sent: { kind: 'mail', folder: 'accepted' }, waiting: { kind: 'contacts', initialView: 'mail_no_reply' },
  mail: { kind: 'mail' }, activities: { kind: 'activities' }, agent: { kind: 'agent-runs' }, analytics: { kind: 'mail-analysis' }, new: { kind: 'new-contact' },
  csv: { kind: 'data', initialTab: 'csv' }, review: { kind: 'mail', folder: 'review' }, approvals: { kind: 'mail', folder: 'drafts' },
  sync: { kind: 'mail', folder: 'imap' },
}

// Keep ancestor mail readers mounted only for the lifetime of this drill-down.
function mailReaders(origin: Source | FileReturn | undefined, current?: MailPage): MailPage[] {
  const readers = current ? [current] : []
  for (let entry = origin; typeof entry === 'object'; entry = entry.previous) {
    if ('runs' in entry && entry.mail) readers.unshift(entry.mail.page)
  }
  // A single-customer order can itself have been opened from an earlier message.
  return readers.flatMap(reader => {
    const previous = reader.report?.page.fromMail?.page ?? reader.profileReturn?.page.mail?.page
    return previous ? [...mailReaders(undefined, previous), reader] : [reader]
  })
}

function App() {
  const leave = useLeave()
  const hasPending = useHasPendingEdit()
  const [origin, setOrigin] = useState<Source | FileReturn>()
  const [searchPosition, setSearchPosition] = useState<SearchPosition>()
  const [page, setPage] = useState<Page>({ kind: 'contacts' })
  const [customerNavigation, setCustomerNavigation] = useState<'worklist' | 'all' | 'companies' | null>(null)
  const [mailNavigation, setMailNavigation] = useState<Folder>('inbox')
  const [dataNavigation, setDataNavigation] = useState<DataTab>('overview')
  const [operations, setOperations] = useState(false)
  const [opportunities, setOpportunities] = useState(false)
  const [commands, setCommands] = useState<'all' | 'actions'>()
  const [searchFocus, setSearchFocus] = useState(0)
  const [searchKeyword, setSearchKeyword] = useState('')
  const mailReturn = page.kind === 'contact' || page.kind === 'agent-runs' ? page.mail : undefined
  const mailPage = page.kind === 'mail' ? page : mailReturn?.page
  const reportReturn = page.kind === 'contacts' ? page.report : mailPage?.report ?? mailPage?.customers?.page.report
  const analysis = page.kind === 'mail-analysis' ? page : reportReturn?.page
  const readers = mailReaders(origin, mailPage ?? analysis?.fromMail?.page)
  const timeline = page.kind === 'activities' ? page : page.kind === 'contact' && page.returnTo?.kind === 'activities' ? page.returnTo : readers[0]?.timelineReturn?.page
  const profiles = readers.flatMap(reader => reader.profileReturn ? [reader.profileReturn.page] : [])
  if (page.kind === 'contact') profiles.push(page)
  const fileReturn = page.kind === 'data' ? page.customers : undefined
  const customerReturn = mailPage?.customers ?? fileReturn
  const fileOrigin = typeof origin === 'object' && 'files' in origin ? origin : undefined
  const customerPage = page.kind === 'contacts' ? page : (customerReturn ?? fileOrigin?.customers ?? readers[0]?.customers)?.page
  const openSearch = useCallback(() => { setPage({ kind: 'search' }); setSearchFocus(value => value + 1) }, [])
  function navigateSidebar(kind: string, child?: string) {
    if (kind === 'contacts' && child === 'operations') return setOperations(true)
    if (kind === 'contacts' && child === 'opportunities') return setOpportunities(true)
    leave(() => { setOrigin(undefined); changeSection(kind, child) })
  }
  function changeSection(kind: string, child?: string) {
    if (kind === 'contacts' && (child === 'samples' || child === 'leads')) return setPage({ kind: child })
    if (kind === 'samples' || kind === 'mail-analysis' || kind === 'new-lead' || kind === 'customer-quality') return setPage({ kind })
    const root = navigation.find(item => item.kind === kind)
    if (!root) return
    if (kind === 'search') { setSearchPosition(undefined); return openSearch() }
    if (kind === 'contacts' && (child || customerReturn || fileOrigin?.customers)) {
      setPage(current => ({ kind: 'contacts', initialView: child === 'worklist' || child === 'all' ? child : current.kind === 'contacts' ? current.initialView : undefined,
        section: child === 'companies' ? 'companies' : 'contacts', navSequence: (customerPage?.navSequence ?? 0) + 1 }))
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
      if (!event.isComposing && event.ctrlKey && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        if (document.querySelector('dialog:modal, [role="dialog"][data-state="open"]')) return
        if (!event.repeat) setCommands(event.shiftKey ? 'actions' : 'all')
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [])
  const openContact = (id: string) => setPage({ kind: 'contact', id })
  const openCompany = (id: string) => setPage({ kind: 'company', id })
  const openActivity = (id: string) => setPage({ kind: 'activities', activityId: id })
  const source = mailReturn ?? mailPage?.profileReturn ?? mailPage?.timelineReturn ?? customerReturn ??
    (page.kind === 'mail-analysis' ? page.fromMail : reportReturn)
  function returnOneStep() {
    if (!source) return
    setPage(source.page)
    restoreWorkspace(source)
  }
  function rememberCustomers() {
    return page.kind === 'contacts' && !hasPending()
      ? rememberWorkspace(page, customerNavigation === 'companies' ? '返回公司工作区' : '返回客户工作区') : undefined
  }
  function visitMail(next: MailPage) {
    setPage({ ...next, customers: rememberCustomers() })
  }
  function inspectCustomer(id: string) {
    if (page.kind !== 'mail') return
    setPage({ kind: 'contact', id, mail: rememberWorkspace(page, '返回原邮件') })
  }
  function inspectTask(lookup: TaskLookup) {
    if (page.kind !== 'mail') return
    setPage({ kind: 'agent-runs', lookup, mail: rememberWorkspace(page, '返回原邮件') })
  }
  const compose = (contact: Contact) => visitMail({ kind: 'mail', contact })
  const openCustomerDraft = (contactId: string, draftId: string, draftOffset: number) => visitMail({ kind: 'mail', draftContact: contactId, draftId, draftOffset })
  const history = (id: string) => visitMail({ kind: 'mail', inboxContact: id })
  function openActivityOrder(entry: ActivityMail, orderId: string, sourceBatch?: string) {
    if (page.kind !== 'mail' || page.activityMail !== entry) return
    leave(() => setPage({
      kind: 'contact', id: entry.contact, entry: 'orders', orderId, sourceBatch, sourceActivity: entry.activity,
      mail: rememberWorkspace(page, '返回原邮件'),
    }))
  }
  function openActivityMail(entry: ActivityMail) {
    leave(() => {
      const next: MailPage = entry.direction === 'inbox'
        ? { kind: 'mail', inboxContact: entry.contact, inboxMessage: entry.id, activityMail: entry }
        : { kind: 'mail', draftContact: entry.contact, draftId: entry.id, activityMail: entry }
      const label = '返回沟通时间线'
      if (page.kind === 'activities') setPage({ ...next, timelineReturn: rememberWorkspace(page, label) })
      if (page.kind === 'contacts') setPage({ ...next, customers: rememberWorkspace(page, label) })
      if (page.kind === 'contact') setPage({ ...next, profileReturn: rememberWorkspace(page, label) })
    })
  }
  const files: VisitFiles = (id, target) => {
    if (!target || target.origin === 'document') {
      setPage({ kind: 'data', initialTab: 'files', fileContact: id, fileDocument: target?.id, customers: rememberCustomers() })
    } else {
      const next = attachmentPage(id, target.origin, target.id, target.index, target.filename)
      if (target.fromOrder && !hasPending()) {
        if (page.kind === 'contact') return setPage({ ...next, profileReturn: rememberWorkspace(page, '返回单据核对') })
        if (page.kind === 'contacts') return setPage({ ...next, customers: rememberWorkspace(page, '返回单据核对') })
      }
      visitMail(next)
    }
  }
  function rememberFiles(position: FilePosition) {
    const previous = typeof origin === 'object' && 'files' in origin ? origin.previous : origin
    setOrigin({ files: position, previous, customers: fileReturn ?? fileOrigin?.customers })
  }
  function attachmentPage(contact: string, origin: 'inbox' | 'outbound', id: string, index: number, filename: string): MailPage {
    const attachment = { index, filename, contactId: contact }
    return origin === 'inbox'
      ? { kind: 'mail', inboxContact: contact, inboxMessage: id, attachment }
      : { kind: 'mail', draftContact: contact, draftId: id, attachment }
  }
  function openFileMail(file: CustomerMailFile, position: FilePosition) {
    if (file.origin === 'document') return
    rememberFiles(position)
    setPage(attachmentPage(file.contact_id, file.origin, file.message_id, file.index, file.filename))
  }
  const openLead = (id: string) => setPage({ kind: 'lead', id })
  const contacts = () => setPage({ kind: 'contacts' })
  const leads = () => setPage({ kind: 'leads' })
  function showAnalysis() {
    if (page.kind !== 'mail') return
    if (page.report) return returnOneStep()
    setPage({ kind: 'mail-analysis', fromMail: rememberWorkspace(page, '返回原邮件工作区') })
  }
  const openDraft = (id: string) => setPage({ kind: 'mail', draftId: id, folder: 'records' })
  const priorSource = typeof origin === 'object' && 'files' in origin ? origin.previous : origin
  const visitChange: VisitChange = (kind, row, position) => {
    setOrigin({ changes: position, previous: priorSource })
    if (kind === 'request') {
      const trace = { request: row.request_id, contact: row.contact_id, name: row.contact_name }
      setPage({ kind: 'agent-runs', position: { filter: 'all', keyword: trace.request.slice(0, 160), offset: 0, selection: '', trace } })
    } else setPage({ kind: 'contact', id: row.contact_id, history: kind === 'changes' })
  }
  function rememberTask(position: AgentPosition): TaskReturn {
    const task = page.kind === 'agent-runs' ? page : undefined
    return { runs: position, lookup: task?.lookup, mail: task?.mail, previous: priorSource }
  }
  function openAgentRecord(kind: AgentRecordLink, id: string, position: AgentPosition) {
    if (page.kind === 'agent-runs' && page.mail && kind === 'draft' && page.lookup?.draft === id &&
      position.jobs?.target.kind !== 'receipt' && (!page.lookup.job || page.lookup.job === position.jobs?.target.id)) return returnOneStep()
    setOrigin(rememberTask(position))
    if (kind === 'history') return setPage({ kind: 'contact', id, history: true })
    if (kind === 'contact') return openContact(id)
    if (kind === 'lead') return openLead(id)
    if (kind === 'activity') return openActivity(id)
    setPage({ kind: 'mail', draftId: id, folder: 'records', job: position.jobs })
  }
  function openMailReport(kind: MailReportLink, accountId?: string) {
    if (page.kind !== 'mail-analysis') return
    if (kind === 'mail') {
      if (page.fromMail) return returnOneStep()
      return setPage({ kind: 'mail', folder: 'inbox' })
    }
    const report = rememberWorkspace(page, '返回效果分析')
    if (kind === 'waiting') return setPage({ kind: 'contacts', initialView: 'mail_no_reply', report })
    setPage({ kind: 'mail', folder: kind === 'sync' ? 'imap' : kind, accountId, report })
  }
  function visitHit(hit: SearchHit, position: SearchPosition, action?: SearchAction) {
    setSearchPosition(position)
    setOrigin('search')
    if (hit.target.record_type === 'customer') {
      const { id } = hit.target
      if (action === 'files') return files(id)
      if (action === 'history') return history(id)
      if (action === 'changes') return setPage({ kind: 'contact', id, history: true })
      if (action === 'orders' || action === 'activity') return setPage({ kind: 'contact', id, entry: action })
    }
    if (action === 'customer' && hit.target.record_type === 'document') return openContact(hit.target.contact_id)
    if (action === 'message') {
      if (hit.target.record_type === 'inbox_attachment') return setPage({ kind: 'mail', inboxMessage: hit.target.id })
      if (hit.target.record_type === 'outbound_attachment') return openDraft(hit.target.id)
    }
    openSearchTarget(hit.target, hit.title)
  }
  function openSearchTarget(target: SearchTarget, filename?: string) {
    switch (target.record_type) {
      case 'customer': return openContact(target.id)
      case 'activity': return openActivity(target.id)
      case 'inbox': return setPage({ kind: 'mail', inboxMessage: target.id })
      case 'draft': return openDraft(target.id)
      case 'inbox_attachment': case 'outbound_attachment': {
        const attachment = { index: target.index, filename }
        return setPage(target.record_type === 'inbox_attachment'
          ? { kind: 'mail', inboxMessage: target.id, attachment }
          : { kind: 'mail', draftId: target.id, folder: 'records', attachment })
      }
      case 'document': return setPage({ kind: 'data', initialTab: 'files', fileContact: target.contact_id, fileDocument: target.id })
    }
  }

  function openAuditTarget(target: AuditTarget) {
    if (target.record_type === 'lead') return openLead(target.id)
    return openSearchTarget({ record_type: target.record_type, id: target.id })
  }

  const selectedMail = ['accepted', 'queue', 'failed', 'unknown', 'bounced', 'unclassified', 'submissions', 'records'].includes(mailNavigation) ? 'records'
    : mailNavigation === 'imap' ? 'accounts' : mailNavigation
  function returnToSource() {
    leave(() => {
      if (typeof origin === 'object' && 'files' in origin) {
        setOrigin(origin.previous)
        return setPage({ kind: 'data', initialTab: 'files', fileContact: origin.files.contactId, filePosition: origin.files, customers: origin.customers })
      }
      if (typeof origin === 'object') {
        setOrigin(origin.previous)
        if ('changes' in origin) return setPage({ kind: 'data', initialTab: 'agent-changes', changePosition: origin.changes })
        return setPage({ kind: 'agent-runs', position: origin.runs, lookup: origin.lookup, mail: origin.mail })
      }
      else if (origin === 'search') openSearch()
      else setPage({ kind: 'dashboard' })
      setOrigin(undefined)
    })
  }
  return <AppShell back={source ? { label: source.label, action: () => leave(returnOneStep) } : origin && origin !== page.kind ? { label: typeof origin === 'object' ? ('files' in origin ? '返回客户附件' : 'changes' in origin ? '返回字段核对' : '返回 Agent 任务') : origin === 'search' ? '返回搜索结果' : '返回今日工作', action: returnToSource } : undefined}
    commands={() => setCommands('all')} page={page.kind} navigate={navigateSidebar}
    navigation={navigation.map(({ sections, children, ...item }) => ({ ...item, active: operations || opportunities ? item.kind === 'contacts' : sections.includes(page.kind),
      children: children?.map(child => ({ ...child, active: item.kind === 'contacts' ? (operations ? child.id === 'operations' : opportunities ? child.id === 'opportunities' : page.kind === 'company' ? child.id === 'companies' : page.kind === 'samples' ? child.id === 'samples' : page.kind === 'leads' || page.kind === 'new-lead' ? child.id === 'leads' : page.kind === 'contacts' && child.id === customerNavigation)
        : !operations && !opportunities && (item.kind === 'mail' ? page.kind === 'mail' && child.id === selectedMail : item.kind === 'data' && page.kind === 'data' && child.id === dataNavigation) })) }))}>
      <VisitCustomer.Provider value={(id,close,order)=>leave(()=>{
        close()
        setOrigin(page.kind==='dashboard'?'dashboard':undefined)
        if(order)setPage({kind:'contact',id,entry:'orders',orderId:order})
        else openContact(id)
      })}>
      {operations && <OperationsModal close={() => setOperations(false)} />}
      {opportunities && <OpportunityModal close={() => setOpportunities(false)} />}
      {commands && <CommandCenter initial={commands} close={() => setCommands(undefined)} navigate={navigateSidebar}
        open={(hit, keyword, category, action) => leave(() => {
          setSearchKeyword(keyword)
          visitHit(hit, { category, offset: 0, selection: hitKey(hit) }, action)
        })}
        all={(keyword, category, selection) => leave(() => {
          setOrigin(undefined)
          setSearchPosition({ category, offset: 0, selection })
          setSearchKeyword(keyword)
          openSearch()
        })}
        create={() => leave(() => { setOrigin(undefined); setPage({ kind: 'new-contact' }) })} />}
      <AutoSync />
      <ReplyNotice open={() => navigateSidebar('mail', 'inbox')} />
      <UpdateNotice open={() => navigateSidebar('system')} />
      <OpenActivityMail.Provider value={openActivityMail}>
      <Suspense fallback={<p className="muted" role="status">正在打开工作区…</p>}>
      {page.kind === 'dashboard' && <Dashboard navigate={link => { setOrigin('dashboard'); setPage(dashboardPages[link]) }}
        openActivity={id => { setOrigin('dashboard'); openActivity(id) }} />}
      {page.kind === 'agent-runs' && <AgentRuns initial={page.position} lookup={page.lookup} back={() => navigateSidebar('dashboard')} open={openAgentRecord}
        changes={position => {
          if (typeof origin === 'object' && 'changes' in origin) return returnToSource()
          setOrigin(rememberTask(position))
          setPage({ kind: 'data', initialTab: 'agent-changes' })
        }} />}
      {analysis && <WorkspaceActivity mode={page === analysis ? 'visible' : 'hidden'}>
        <MailAnalytics open={openMailReport} fromMail={Boolean(analysis.fromMail)} />
      </WorkspaceActivity>}
      {page.kind === 'search' && <GlobalSearch key={searchFocus} focus={searchFocus} keyword={searchKeyword} setKeyword={value => { setSearchPosition(undefined); setSearchKeyword(value) }} initial={searchPosition}
        open={visitHit} />}
      {page.kind === 'data' && <DataTools key={`${page.initialTab ?? 'overview'}:${page.fileContact ?? ''}:${page.fileDocument ?? ''}:${page.navSequence ?? 0}`} initialTab={page.initialTab} fileContact={page.fileContact} fileDocument={page.fileDocument} filePosition={page.filePosition}
        openFileContact={(id, position) => {
          rememberFiles(position)
          if (position.orderView) setPage({ kind: 'contact', id, entry: 'orders', orderId: position.orderView.orderId,
            sourceDocument: position.selection, sourceBatch: position.orderView.batchId })
          else openContact(id)
        }} changePosition={page.changePosition} visitChange={visitChange} openFileMail={openFileMail} openAuditTarget={openAuditTarget} onTabChange={setDataNavigation} />}
      {customerPage && <WorkspaceActivity mode={page.kind === 'contacts' ? 'visible' : 'hidden'}>
        <CustomerWorkspace openDraft={openCustomerDraft} key={customerPage.initialView ?? 'default'} initialView={customerPage.initialView}
        navigationSection={customerPage.section} navigationSequence={customerPage.navSequence} onNavigationChange={setCustomerNavigation}
        compose={compose} history={history} files={files} company={openCompany} quality={duplicates => setPage({ kind: 'customer-quality', duplicates })} samples={() => setPage({ kind: 'samples' })}
        importCsv={() => setPage({ kind: 'data', initialTab: 'csv' })} create={() => setPage({ kind: 'new-contact' })} />
      </WorkspaceActivity>}
      {page.kind === 'customer-quality' && <CustomerQuality key={String(Boolean(page.duplicates))} back={contacts} open={openContact}
        duplicatesOnly={page.duplicates} edit={(id, area) => setPage({ kind: 'contact', id, entry: area === 'basic' ? 'edit' : `edit-${area}`, returnTo: { kind: 'customer-quality' } })}
        openMail={(id, draftId) => setPage({ kind: 'mail', draftContact: id, draftId })} />}
      {page.kind === 'company' && <CompanyContacts key={page.id} id={page.id} back={contacts} history={history}
        openOrders={(id, orderId) => setPage({ kind: 'contact', id, entry: 'orders', orderId, returnTo: { kind: 'company', id: page.id } })}
        open={(id, _rows, entry) => setPage({ kind: 'contact', id, entry, returnTo: { kind: 'company', id: page.id } })} />}
      {page.kind === 'samples' && <SampleWorkspace openOrders={id => setPage({ kind: 'contact', id, entry: 'orders', returnTo: { kind: 'samples' } })} back={contacts} openContact={openContact} openActivity={openActivity} />}
      {profiles.map((profile, level) => <WorkspaceActivity key={level} mode={page === profile ? 'visible' : 'hidden'}>
        <ContactDetail sourceActivity={profile.sourceActivity} initialSection={profile.history ? 'changes' : undefined} initialOrder={profile.orderId} sourceDocument={profile.sourceDocument} initialBatch={profile.sourceBatch} openDraft={openCustomerDraft} key={profile.id + (profile.history ? 'changes' : profile.entry ?? '')} id={profile.id} entry={profile.entry}
        back={() => profile.mail ? returnOneStep() : profile.returnTo ? setPage(profile.returnTo) : contacts()} backLabel={profile.mail ? '返回邮件阅读' : profile.returnTo?.kind === 'activities' ? '返回跟进记录' : profile.returnTo?.kind === 'samples' ? '返回样品与订单' : profile.returnTo?.kind === 'company' ? '返回公司' : profile.returnTo?.kind === 'customer-quality' ? '返回客户质量' : '返回客户列表'}
        openRelated={openContact} compose={compose} history={history} files={files} company={openCompany} />
      </WorkspaceActivity>)}
      {page.kind === 'new-contact' && <ContactEditor saved={openContact} cancel={contacts} />}
      {(page.kind === 'leads' || page.kind === 'lead' || page.kind === 'new-lead') && <div hidden={page.kind !== 'leads'}>
        <LeadList visible={page.kind === 'leads'} open={openLead} openContact={openContact} create={() => setPage({ kind: 'new-lead' })}
          openDiscovery={id => setPage({ kind: 'mail', folder: 'review', inboxMessage: id })} />
      </div>}
      {page.kind === 'lead' && <LeadDetail key={page.id} id={page.id} back={leads} openContact={openContact} openDiscovery={id => setPage({ kind: 'mail', folder: 'review', inboxMessage: id })} />}
      {page.kind === 'new-lead' && <LeadEditor saved={openLead} cancel={leads} />}
      {timeline && <WorkspaceActivity mode={page === timeline ? 'visible' : 'hidden'}>
        <Timeline key={timeline.activityId ?? 'activities'} openContact={id => setPage({ kind: 'contact', id, returnTo: timeline })} initialActivity={timeline.activityId}
          openOrder={(id, orderId) => setPage({ kind: 'contact', id, entry: 'orders', orderId, returnTo: timeline })} />
      </WorkspaceActivity>}
      <OpenActivityOrder.Provider value={openActivityOrder}>
      {readers.map((reader, level) => <WorkspaceActivity key={level} mode={page === reader ? 'visible' : 'hidden'}>
        <MailCenter key={`${reader.contact?.id ?? reader.inboxMessage ?? reader.draftId ?? reader.inboxContact ?? reader.draftContact ?? reader.folder ?? (reader.inboxOnly ? 'inbox' : 'mail')}:${reader.attachment?.index ?? ''}:${reader.navSequence ?? 0}`}
        activityMail={reader.activityMail} taskEntry={reader.job} returnTask={returnToSource} initialContact={reader.contact} inboxContact={reader.inboxContact} draftContact={reader.draftContact} initialInbox={reader.inboxOnly}
        initialAttachment={reader.attachment} initialMessageId={reader.inboxMessage} initialDraftId={reader.draftId} initialOffset={reader.draftOffset} initialFolder={reader.folder} initialAccount={reader.accountId}
        reviewInbox={reader.reviewInbox} pickContact={contacts} openContact={inspectCustomer} openTask={inspectTask} returnCustomer={reader.customers || reader.profileReturn || reader.timelineReturn ? returnOneStep : undefined} showAnalysis={showAnalysis}
        openUnreplied={() => setPage({ kind: 'contacts', initialView: 'mail_no_reply' })} onFolderChange={setMailNavigation} />
      </WorkspaceActivity>)}
      </OpenActivityOrder.Provider>
      {page.kind === 'system' && <SystemStatus focusUpdate={page.update} settings={() => setPage({ kind: 'settings' })} audit={() => setPage({ kind: 'data', initialTab: 'audit' })}
        mail={(protocol, accountId) => setPage({ kind: 'mail', accountId, folder: protocol === 'IMAP' ? 'imap' : 'accounts' })} />}
      {page.kind === 'guide' && <UsageGuide navigate={target => {
        if (target === 'customers') return contacts()
        if (target === 'backup') return setPage({ kind: 'data', initialTab: 'backup' })
        if (target === 'update') return setPage({ kind: 'system', update: true })
        if (target === 'system') return setPage({ kind: 'system' })
        setPage({ kind: 'mail', folder: target })
      }} />}
      </Suspense>
      </OpenActivityMail.Provider>
      </VisitCustomer.Provider>
  </AppShell>
}

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
})

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}><StatusColorProvider><CoreChanges /><LeaveGuard><App /></LeaveGuard></StatusColorProvider></QueryClientProvider>,
)
