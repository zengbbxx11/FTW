import { invoke } from '@tauri-apps/api/core'
import type { CustomField, FieldDefinition, FieldEntry, FieldPatch, FieldValue, FieldValues } from './fieldTypes'
import type { CellTarget, Filter, SavedView, ViewInput } from './viewTypes'

export const PAGE_SIZE = 20

export const stages = {
  prospect: '待开发', contacted: '已联系', replied: '已回复', requirements: '需求沟通',
  quote_sample: '报价跟进', lost: '客户流失', negotiation: '商务谈判', won: '已成交', paused: '暂停', excluded: '不开发',
} as const
export type Stage = keyof typeof stages

export const activityTypes = {
  note: '备注', call: '电话', meeting: '会议', chat: '即时沟通', sample: '样品', other: '其他',
  email_sent: '邮件发送', email_received: '收到邮件',
} as const
export type ActivityType = keyof typeof activityTypes
export const editableActivityTypes = ['note', 'call', 'meeting', 'chat', 'sample', 'other'] as const

export const methodKinds = { email: '邮箱', phone: '电话', whatsapp: 'WhatsApp', linkedin: '领英', wechat: '微信', other: '其他' } as const
export type MethodKind = keyof typeof methodKinds
export const leadStatuses = { pending: '待审核', rejected: '已拒绝', promoted: '已转正', closed: '已结束' } as const
export type LeadStatus = keyof typeof leadStatuses

export type Method = {
  id?: string
  kind: MethodKind
  value: string
  label: string
  is_primary: boolean
  is_verified: boolean
}

export type Interest = {
  id?: string
  product_text: string
  intent_quantity: number | null
  quantity_is_estimate: boolean
  requirement: string
}

export type ContactInput = {
  display_name: string
  company_name: string
  country_region: string
  customer_type: string
  customer_source: string
  customer_level: string
  stage: Stage
  first_contact_channel: string
  primary_language: string
  main_need: string
  sample_status: string
  bulk_order_status: string
  first_contact_at: number | null
  last_contact_at: number | null
  website_url: string
  alibaba_buyer_id: string
  notes: string
  methods: Method[]
  interests: Interest[]
}

export function addressIssueLabel(issue?: string | null) {
  switch (issue) {
    case 'mailbox_full': return '邮箱已满，暂缓发信。不能据此判定地址无效。'
    case 'recipient_not_found': return '收件方报告找不到该收件人，请核实地址。'
    case 'address_rejected': return '收件方拒收该地址，具体原因待核实。'
    case 'invalid_label': return '当前地址有无效标记，请核实原始依据。'
    default: return '邮箱异常，请核对原始退信和地址标记。'
  }
}

export const outreachLabels = {
  not_started: '—', history_unclassified: '历史用途待确认', discovery_replied: '已确认来信', external_sent: '外部已发 · 回复待核对', reply_link_pending: '有来信 · 待核对', pending: '待发送', sent_no_reply_seen: '已发 · 暂未发现回复',
  sent_reply_pending_sync: 'SMTP 已接受 · 回复待同步', replied: '已回复', failed: '发送失败',
  delivery_unknown: '提交结果未知', bounced: '已退信', do_not_contact: '拒发名单',
} as const

export type Outreach = {
  status: keyof typeof outreachLabels; last_sent_at: number | null; last_reply_at: number | null
  outreach_count: number; recent_subject: string | null; thread_id: string | null
  sync_outcome: string | null; sync_at: number | null
  outreach_last_sent_at: number | null; outreach_last_reply_at: number | null; invalid_address?: boolean; address_issue?: string | null; stale_inbox?: boolean; has_unclassified: boolean; has_unmatched_reply: boolean
  outreach_sync_outcome: string | null; outreach_sync_at: number | null
}

export type DevelopmentOverview = {
  focus_opportunity_id?: string | null; focus_opportunity_title?: string | null; activities_has_more?: boolean
  open_opportunities: number; opportunity_progress: string | null; next_commitment_at: number | null
  id: string; record_revision: number; data_epoch: string; display_name: string; company_name: string
  country_region: string; stage: string; customer_level: string; is_priority: boolean; email: string | null; mail_outreach: Outreach
  business_relationship: { confirmed: boolean; source: string }
  sample_status: string; main_need: string; main_need_truncated: boolean; product_interests: string[]; interests_has_more: boolean
  activities: { id: string; source?: string; counts_as_contact?: boolean; event_type: string; summary: string; occurred_at: number }[]
  related_contacts: { id: string; display_name: string; company_name: string; reason: string; last_contact_at: number | null; mail_status: Outreach['status'] }[]
  related_has_more: boolean
}

export type ContactRow = Pick<ContactInput, 'display_name' | 'company_name' | 'country_region' | 'stage' | 'customer_level' | 'customer_source' | 'customer_type' | 'first_contact_channel' | 'last_contact_at'> & {
  is_priority: boolean
  id: string
  sample_status: string
  sample_order_count: number
  record_revision: number
  data_epoch: string
  primary_interest: string
  mail_outreach: Outreach
  custom_values: FieldEntry[]
  email: string | null
  phone?: string | null
  whatsapp?: string | null
  linkedin?: string | null
  archived_at: number | null
  source: string
}

export type Contact = {
  is_priority: boolean
  sample_order_count: number
  bulk_order_count: number
  mail_outreach: Outreach
  id: string
  record_revision: number
  data_epoch: string
  effective_first_contact_at: number | null
  effective_last_contact_at: number | null
  latest_thread_reply_at: number | null
  updated_at: number
  input: ContactInput
  archived_at: number | null
  source: string
  observed_first_contact_at: number | null
  observed_last_contact_at: number | null
  merged_into?: string | null
}

export type ContactQuery = {
  filter?: Filter | null
  order?: Array<{ field: string; descending: boolean }>
  custom_columns?: string[]
  page_size?: 20 | 50 | 100
  group?: [string, string | null] | null
  keyword: string
  quick_view: '' | 'sleeping' | 'worklist' | 'priority' | 'sample' | 'in_progress'
  country: string
  stage: string
  level: string
  sample_status?: string
  customer_type: string
  source: string
  archive: 'active' | 'archived' | 'all'
  sort: 'updated' | 'name' | 'last_contact'
  offset: number
}

export type LeadInput = {
  display_name: string
  company_name: string
  country_region: string
  email: string
  website_url: string
  business_summary: string
  source_urls: string[]
  research_notes: string
  confidence: number | null
}

export type Lead = {
  id: string
  record_revision: number
  data_epoch: string
  input: LeadInput
  review_status: LeadStatus
  promoted_contact_id: string | null
  discovery_message_id?: string
  source: string
  created_at: number
}

export type LeadVersion = { revision: number; epoch: string }

export type LeadRow = Pick<LeadInput, 'display_name' | 'company_name' | 'country_region' | 'email'> &
  Pick<Lead, 'id' | 'review_status' | 'source'>

type LeadWorkspaceRow = LeadRow & Pick<LeadInput, 'website_url' | 'business_summary'> & { evidence_count: number }
export type LeadEvidenceInput = { subject: string; url: string; note: string; observed_at: number | null }
export type EvidenceStatus = 'pending' | 'verified' | 'rejected'
export type LeadEvidence = LeadEvidenceInput & {
  id: string; source: string; request_id: string | null; created_at: number; status: EvidenceStatus
  reviewed_at: number | null; revision: number
  review_source?: 'manual' | 'agent'
  candidate?: string
}

export type ActivityInput = {
  counts_as_contact?: boolean | null
  contact_id: string
  event_type: ActivityType
  occurred_at: number
  summary: string
  details: string
  channel: string
  followup_category: string
  customer_feedback: string
  sample?: { model: string; quantity: number | null; batch_ref?: string; progress?: string }
}

export type Activity = ActivityInput & { mail_target_id?: string; id: string; revision: number; contact_name: string; source: string }
type ContactRevision = {
  revision: number; actor_id: string; actor_name: string; source: string; occurred_at: number
  fields: { field: string; before: string | number | null; after: string | number | null }[]
}
type CustomFieldChange = {
  revision: number; field_id: string; field_name: string; actor_id: string; actor_name: string
  source: string; task_id: string | null; before: FieldValue | null; after: FieldValue | null; occurred_at: number
}
export type Duplicate = { id: string; entity: 'contact' | 'lead'; display_name: string; reason: string }

export type AgentChange = {
  id: string; contact_id: string; contact_name: string; field: string; previous_value: string;
  current_value: string; proposed_value: string; request_id: string; state: string; created_at: number
  conflict: boolean; archived: boolean
  evidence_kind: 'research' | 'inferred' | 'unverified' | null
  evidence_url: string | null; evidence_note: string | null
}

export type SampleRow = {
  id: string; contact_id: string; contact_name: string; company_name: string; country_region: string;
  status: string; model: string; quantity: number | null; summary: string; details: string; feedback: string; occurred_at: number | null
  batch_ref: string; events: number | null; activity_id: string | null
}

export type QualityIssue = {
  category: string; contact_id: string; contact_name: string; other_id: string | null; other_name: string | null; detail: string; draft_id: string | null
}

export type CompanyRelatedRecord = {
  file_source?: { id: string; index: number }
  id: string; contact_id: string; contact_name: string; title: string; category: string; occurred_at: number
}
export type CompanyFileTarget = { origin: 'document'; id: string }
  | { origin: 'inbox' | 'outbound'; id: string; index: number; filename: string; fromOrder?: boolean }
export type VisitFiles = (id: string, target?: CompanyFileTarget) => void

// Legacy records only carry the composite key. Never infer an attachment from its filename.
function legacyFileSource(row: CompanyRelatedRecord) {
  const parts = /^(.+):(document|inbox|outbound):(0|[1-9]\d*)$/.exec(row.id)
  return parts && parts[2] === row.category ? { id: parts[1], index: Number(parts[3]) } : undefined
}

export function companyFileTarget(row: CompanyRelatedRecord): CompanyFileTarget | undefined {
  const source = row.file_source ?? legacyFileSource(row)
  if (!source?.id || !Number.isSafeInteger(source.index) || source.index < 0) return
  const { id, index } = source
  const origin = row.category
  if (origin === 'document' && index === 0) return { origin, id }
  if (origin === 'inbox' || origin === 'outbound') return { origin, id, index, filename: row.title }
}

export type CompanyContact = Pick<ContactRow, 'id' | 'display_name' | 'email' | 'stage' | 'last_contact_at'> & {
  mail_status: Outreach['status']
  country_region: string; branch: string
}
export type CompanyProfileInput = { name: string; website: string; notes: string; aliases: string[] }
export type CompanyProfile = CompanyProfileInput & CellTarget
export type CompanyDetails = { brand: string; country_region: string; company_type: string; description: string; main_products: string;
  sales_channels: string; markets: string; cooperation: string; tags: string[]; research_url: string; favorite: boolean }

export type StateOption = { field: string; code: string; label: string; aliases: string[]; archived?: boolean }
export type LevelOption = { code: string | null; label: string; archived: boolean }

export function findState(catalog: StateOption[], field: string, value: string) {
  const normalized = value.trim().toLowerCase()
  const code = field === 'customer_level' && normalized.startsWith('a |') ? 'a' : normalized
  return catalog.find(option => option.field === field &&
    (option.code.toLowerCase() === code || option.aliases.some(alias => alias.toLowerCase() === code)))
}

type Result =
  | { kind: 'status_colors'; colors: Record<string, string> }
  | { kind: 'views'; views: SavedView[] }
  | { kind: 'cells_updated'; count: number }
  | { kind: 'bulk_contacts'; count: number; fingerprint: string }
  | { kind: 'fields'; fields: CustomField[] }
  | { kind: 'field_values'; record: FieldValues }
  | { kind: 'state_catalog'; options: StateOption[] }
  | { kind: 'customer_level_options'; options: LevelOption[]; revision: number; epoch: string }
  | { kind: 'agent_changes'; rows: AgentChange[]; has_more: boolean; total: number; pending: number; applied: number; conflicts: number }
  | { kind: 'sample_workspace'; rows: SampleRow[]; counts: Array<[string, number]>; has_more: boolean }
  | { kind: 'customer_quality'; rows: QualityIssue[]; counts: Array<[string, number]>; active_customers: number; has_more: boolean }
  | { kind: 'company_contacts'; rows: CompanyContact[]; total: number; contacted: number; has_more: boolean; profile: CompanyProfile | null; branch: string }
  | { kind: 'company_profiles'; rows: CompanyProfile[]; has_more: boolean }
  | { kind: 'company_record'; profile: CompanyProfile; details: CompanyDetails }
  | { kind: 'company_records'; rows: CompanyRelatedRecord[]; has_more: boolean }
  | { kind: 'customer_stats'; active: number; priority: number; sample: number; in_progress: number; won: number }
  | { kind: 'contacts'; rows: ContactRow[]; has_more: boolean }
  | { kind: 'contact_preview'; rows: ContactRow[]; total: number }
  | { kind: 'contact'; record: Contact }
  | { kind: 'development_overview'; record: DevelopmentOverview }
  | { kind: 'leads'; rows: LeadRow[]; has_more: boolean }
  | { kind: 'lead_workspace'; rows: LeadWorkspaceRow[]; has_more: boolean }
  | { kind: 'lead_evidence'; rows: LeadEvidence[]; total: number; verified: number; pending: number; has_more: boolean; epoch: string }
  | { kind: 'lead'; record: Lead; duplicates: Duplicate[] }
  | { kind: 'activity_page'; rows: Activity[]; has_more: boolean; offset: number }
  | { kind: 'activities'; rows: Activity[]; has_more: boolean }
  | { kind: 'contact_history'; rows: ContactRevision[]; has_more: boolean }
  | { kind: 'custom_field_history'; rows: CustomFieldChange[]; has_more: boolean }
  | { kind: 'saved'; id: string }
  | { kind: 'duplicates'; matches: Duplicate[] }

type Command =
  | { action: 'get_status_colors' }
  | { action: 'save_status_colors'; colors: Record<string, string> }
  | { action: 'update_status_color'; key: string; color: string | null }
  | { action: 'list_views'; include_archived?: boolean }
  | { action: 'save_view'; view: ViewInput }
  | { action: 'move_view'; id: string; expected_revision: number; direction: -1 | 1 }
  | { action: 'archive_view'; id: string; expected_revision: number; archived: boolean }
  | { action: 'delete_view'; id: string; expected_revision: number }
  | { action: 'update_cells'; targets: CellTarget[]; field: string; value: string }
  | { action: 'preview_bulk_contacts'; query: ContactQuery }
  | { action: 'update_matching_contacts'; query: ContactQuery; fingerprint: string; field: string; value: string }
  | { action: 'list_fields'; include_archived?: boolean }
  | { action: 'save_field'; definition: FieldDefinition }
  | { action: 'archive_field'; id: string; expected_revision: number; archived: boolean }
  | { action: 'move_field'; id: string; expected_revision: number; direction: -1 | 1 }
  | { action: 'get_field_values'; contact_id: string }
  | { action: 'patch_field_values'; patch: FieldPatch }
  | { action: 'create_contact_with_fields'; input: ContactInput; allow_duplicate: boolean; entries: FieldEntry[]; company?: CellTarget; confirmed_relationship?: boolean }
  | { action: 'state_catalog' }
  | { action: 'customer_level_options'; command: { operation: 'list' } | { operation: 'save'; expected_revision: number; expected_epoch: string; options: LevelOption[] } }
  | { action: 'save_contact_checked'; id: string; input: ContactInput; allow_duplicate: boolean; expected_revision: number; expected_epoch: string }
  | { action: 'customer_stats' }
  | { action: 'customer_quality'; category: string; keyword?: string; offset: number }
  | { action: 'company_contacts'; id: string; offset: number }
  | { action: 'associate_company'; anchor: CellTarget; contact: CellTarget }
  | { action: 'find_company_profiles'; keyword: string }
  | { action: 'get_company_profile'; id: string }
  | { action: 'company_records'; anchor_id: string; category: 'activities' | 'documents'; offset: number }
  | { action: 'save_company_record'; profile: CellTarget | null; input: CompanyProfileInput; details: CompanyDetails }
  | { action: 'save_company_profile'; anchor: CellTarget; profile: CellTarget | null; input: CompanyProfileInput; include_group: boolean }
  | { action: 'set_company_membership'; contact: CellTarget; profile: CellTarget | null; branch: string }
  | { action: 'merge_contacts'; primary: CellTarget; secondary: CellTarget }
  | { action: 'list_agent_changes'; offset: number; pending: boolean; scope?: '' | 'pending' | 'applied' | 'conflict' }
  | { action: 'sample_workspace'; keyword: string; status: string; offset: number; by_batch?: boolean }
  | { action: 'resolve_agent_change'; id: string; accept: boolean }
  | { action: 'list_contacts'; query: ContactQuery }
  | { action: 'preview_contacts'; query: ContactQuery }
  | { action: 'get_contact' | 'get_lead'; id: string }
  | { action: 'development_overview'; id: string }
  | { action: 'set_business_relationship'; targets: CellTarget[]; confirmed: boolean }
  | { action: 'set_customer_priority'; targets: CellTarget[]; priority: boolean }
  | { action: 'list_lead_evidence'; lead_id: string; offset: number }
  | { action: 'add_lead_evidence'; lead_id: string; input: LeadEvidenceInput }
  | { action: 'list_contact_evidence'; contact_id: string; offset: number }
  | { action: 'add_contact_evidence'; contact_id: string; input: LeadEvidenceInput }
  | { action: 'review_lead_evidence'; id: string; revision: number; epoch: string; status: EvidenceStatus }
  | { action: 'save_contact'; id: string | null; input: ContactInput; allow_duplicate: boolean }
  | { action: 'set_archived'; id: string; archived: boolean }
  | { action: 'set_contact_archive'; target: CellTarget; archived: boolean }
  | { action: 'list_leads'; offset: number; review_status: string }
  | { action: 'lead_workspace'; offset: number; review_status: string; keyword: string; source: string }
  | { action: 'save_lead'; id: string | null; input: LeadInput; allow_duplicate: boolean; expected: LeadVersion | null }
  | { action: 'set_lead_review'; id: string; rejected: boolean; expected: LeadVersion }
  | { action: 'promote_lead'; id: string; allow_duplicate: boolean; expected: LeadVersion }
  | { action: 'list_activities'; contact_id: string | null; event_type: string; offset: number; keyword?: string; source?: string }
  | { action: 'locate_activity'; contact_id: string; id: string }
  | { action: 'get_activity'; id: string }
  | { action: 'save_activity'; id: string | null; input: ActivityInput }
  | { action: 'update_activity'; id: string; expected_revision: number; input: ActivityInput }
  | { action: 'contact_history'; id: string; offset: number }
  | { action: 'custom_field_history'; id: string; offset: number }

export type WriteResult = Extract<Result, { kind: 'saved' | 'duplicates' }>

export async function request<Kind extends Result['kind']>(
  command: Command,
  ...expected: Kind[]
): Promise<Extract<Result, { kind: Kind }>> {
  const result = await invoke<Result>('crm_request', { command })
  if (!expected.some(kind => kind === result.kind)) throw new Error('工作台收到意外的 Core 响应。')
  return result as Extract<Result, { kind: Kind }>
}

const fieldLabels: Record<string, string> = {
  lesson_changed:'原案例的结果或产品已变，请从新案例重新提炼',
  sample_date:'请填写真实且不晚于今天的样品收款日期',
  pending_evidence:'待核对需求不能登记承诺、复购或单据，正式商机不能转回待核对',enterprise_attribution:'企业首次来源请在客户经营中核对并填写更正理由',
  attribution_reason:'请在客户经营的商机来源中填写更正原因',attribution_changed:'来源已更新，请重新打开资料核对',
  operations_input:'请核对必填内容、观察时间和有效时间范围', older_research:'已有更新的确认资料，请重新核对', condition_value:'起订量或交期请填写正整数，其他条件请填写明确要求', review_scope:'请先指定回溯范围', unfinished_batch:'仍有未覆盖或资料有变的成员，请先核查或说明跳过原因', request_id_reused:'请求编号已被其他内容使用，请先核对操作记录',
  opportunity:'客户、具体需求、发生时间和依据', opportunity_epoch:'工作台数据已恢复，请重新打开商机', opportunity_membership:'请核对联系人合并及独立公司归属，必要时恢复原关联',
  source_missing:'原件不可用，请核对归属', source_changed:'原件已变化，请重新选择并核对版本与参与人', duplicate_opportunity:'已有相同需求引用这条原件，请先核对原商机',
  allocation:'请核对订单状态、金额、币种与分配总额', pause_reason:'请记录暂缓原因或恢复条件', correction_reason:'请填写成交更正原因', commitment:'承诺事项、责任方、时间与依据', open_commitment:'仍有待完成承诺，请先完成或取消', decision_basis:'请填写明确下单依据，成交时间不能早于需求',
  quote_edit: '请在报价记录中重新打开原报价后编辑', quote_size: '报价明细最多 4,000 字节', quote_record: '报价型号、币种和数字格式',
  order_status_is_summary: '已有单据，请到具体样品单或订单中修改进度；其他客户资料可以正常保存。',
  order_title: '单据名称不能为空', order_kind: '请选择样品单或批量订单', order_status: '请选择有效的单据状态',
  order_revision: '请重新读取单据后编辑', order_epoch: '请重新读取工作台数据后编辑', order_contact: '请选择未归档的客户',
  item_model: '请填写产品型号', item_quantity: '数量须为不超过四位小数的非负数', item_unit_price: '单价须为不超过四位小数的非负数',
  total_override: '手动总金额须为不超过四位小数的非负数', paid_amount: '已付金额须为不超过四位小数的非负数',
  batch_status: '请选择有效的批次状态', batch_quantity: '批次数量须为大于零且不超过四位小数的数值',
  batch_item: '批次中的型号必须属于当前单据', order_item_has_batches: '这个型号已有寄送批次，请先调整对应批次再移除。',
  order_link_target: '请选择当前客户的跟进记录或文件', no_legacy_sample_data: '没有可整理的历史样品资料',
  view_name: '视图名称', view_duplicate: '已有同名视图', view_default_hidden: '默认视图须保持可见',
  view_choose_default: '请先将另一个视图设为默认', view_columns: '列数、列宽或引用字段超出范围',
  view_builtin_delete: '内置视图可隐藏或归档，不能删除。',
  query_field: '视图引用了已归档或不可访问的字段，请编辑视图以修复', query_columns: '每次最多载入 12 个自定义列',
  query_value: '检查筛选条件的值', query_depth: '请减少筛选条件或嵌套分组', query_empty_group: '筛选分组至少需要一个条件',
  field_name: '字段名称', field_name_duplicate: '已有同名的启用字段', field_color: '选择有效的标签颜色',
  field_value: '检查字段类型、数值、日期或选项是否有效', field_url: '网址须为有效的 HTTP 或 HTTPS 地址',
  field_options: '选项数量或字段类型', field_option_label: '选项名称必填且不能重复',
  customer_level_unavailable: '此客户等级未配置或已停用，请先在客户字段中配置等级选项。',
  level_options: '客户等级选项数量须为 1 到 36 个', level_option_label: '等级名称不能为空',
  level_option_duplicate: '等级名称与现有或历史选项重复，请使用其他名称。',
  level_option_archive_required: '请停用已有等级以保留历史数据。',
  field_option_archive_required: '已有选项需要归档以保留历史值', field_limit: '自定义字段数量达到上限',
  display_name: '姓名或客户名称', company_name: '公司', country_region: '国家或地区',
  stage: '客户阶段', method_kind: '渠道类型', method_value: '联系账号', method_label: '渠道备注',
  duplicate_method: '存在重复的联系渠道', primary_method: '每种渠道只能选一个主要账号',
  website_url: '网站须为有效的 HTTP 或 HTTPS 地址', source_urls: '来源网址须为有效的 HTTP 或 HTTPS 地址',
  company_aliases: '公司别名最多 20 个且不得重复', company_branch: '分支名称',
  evidence_subject: '证据主题', evidence_url: '来源网址须为有效的 HTTP 或 HTTPS 地址',
  evidence_note: '证据说明', evidence_observed_at: '调查时间', evidence_status: '证据核验状态',
  lead_promotion_review_required: '请先由人工在候选档案中保存已复核的资料',
  contact_method_verification_required: '请由人工核实联系方式',
  email: '邮箱地址', description: '描述', intent_quantity: '意向数量', product_text: '型号或品类',
  requirement: '采购要求', occurred_at: '发生时间', summary: '跟进摘要', details: '跟进详情',
  notes: '备注', research_notes: '调查备注', business_summary: '业务摘要', confidence: '置信度须为 0 到 100',
  first_contact_at: '首次联系时间', last_contact_at: '最近联系时间须晚于或等于首次联系时间',
  collection_limit: '渠道最多 12 个，产品兴趣最多 20 项',
}

const messages: Record<string, string> = {
  crm_not_found: '记录不存在，请重新打开列表。',
  crm_read_only: '此记录的当前状态不允许修改。',
  invalid_request: 'Core 版本不支持该操作。请关闭旧版 FTW 和 Core 后重试。',
  database_unavailable: '数据库暂时不可用，请查看 Core 日志。',
  core_timeout: 'Core 响应超时，请重新检查列表中的记录再决定是否重试。',
  core_running_unreachable: '数据目录已被其他 Core 占用，但当前工作台无法连接。请检查其他 Windows 用户或连接器，等待其安全退出后重试。',
  core_missing: '找不到同目录下的 ftw-core.exe。',
  profile_unavailable: '无法打开数据目录。',
  core_start_failed: 'Core 启动失败，请查看错误详情。',
  pipe_unavailable: '本机 Core 连接不可用。',
}

export function errorMessage(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = String(error.code)
    const detail = 'detail' in error ? String(error.detail) : ''
    if (code === 'crm_revision_conflict') return '这条记录已由其他操作更新。本次修改仍在表单中，请核对最新资料后再保存。'
    if (detail === 'field_in_use_by_view') return '此字段仍用于在用视图的筛选、排序或分组。请先调整该视图的配置，再归档字段。'
    if (detail === 'merge_open_mail') return '待归档客户仍有草稿、审批或发送任务，请先处理这些邮件。'
    if (detail === 'priority_manual_merge_required') return '待合并客户已标记重点，请在工作台或完全自主模式下核对并合并，保留重点标记。'
    if (detail === 'company_identity_conflict') return '所选客户已有不同的公司或地区。请在客户资料中核对后再关联。'
    if (detail === 'company_incomplete') return '请先在当前客户资料中补全公司和国家或地区。'
    if (detail === 'company_contact') return '该客户已经在当前公司中。'
    if (detail === 'company_membership_conflict' || detail === 'company_profile_required') return '此联系人已关联独立公司档案。请从其公司工作区核对当前关联。'
    if (detail === 'contact_already_merged') return '这条记录已合并，请打开保留的客户。'
    if (detail === 'agent_change_superseded') return '这个字段在发生冲突后又被修改。请核对最新值后在客户详情中编辑。'
    if (detail === 'bulk_scope_changed') return '匹配客户或资料版本已变化，未执行修改。请重新选择全部匹配客户。'
    if (detail === 'agent_email_already_assigned') return '该邮箱已关联另一位客户。请先核对客户身份。'
    if (detail === 'agent_detail_overwrite' || detail === 'agent_interest_ambiguous') return '产品已有相关资料。请在客户详情中核对原记录。'
    if (code === 'crm_invalid_field') {
      return '请检查：' + (fieldLabels[detail] ?? detail)
    }
    const message = messages[code] ?? '操作失败。'
    return detail ? message + ' ' + detail : message
  }
  return error instanceof Error ? error.message : String(error)
}

const dateFormatter = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })
const recentDate = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
const historicalDate = new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit' })

export function shortDate(epoch: number | null) {
  if (epoch === null) return '—'
  const date = new Date(epoch * 1000)
  return (date.getFullYear() === new Date().getFullYear() ? recentDate : historicalDate).format(date)
}

export function dateLabel(epoch: number | null) {
  return epoch === null ? '—' : dateFormatter.format(new Date(epoch * 1000))
}

export function dateInput(epoch: number | null) {
  if (epoch === null) return ''
  const date = new Date(epoch * 1000)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

export function fromDateInput(value: string) {
  return value ? Math.floor(new Date(value).getTime() / 1000) : null
}

export function activityCaption(event: DevelopmentOverview['activities'][number]) {
  const type = activityTypes[event.event_type as ActivityType] ?? event.event_type
  if (event.counts_as_contact === false) return type + ' · 不计联系'
  return type
}

export function sourceLabel(source: string) {
  return source === 'agent' ? 'Agent' : source === 'system' ? '系统' : source === 'manual' ? '手动' : source === 'import' ? '导入' : '来源待核实'
}
