import type { ContactQuery } from './api'
import type { CustomField, FieldKind } from './fieldTypes'

export type FieldOperator = 'eq' | 'not_eq' | 'contains' | 'gte' | 'lte' | 'empty' | 'within_days' | 'older_than_days'
export type Filter = { type: 'group'; logic: 'and' | 'or'; children: Filter[] }
  | { type: 'rule'; field: string; operator: FieldOperator; value: string | number | boolean | null }
export type ColumnSetting = { field: string; label: string | null; width: number; hidden: boolean }
export type ViewConfig = {
  query?: Partial<ContactQuery>; layout?: 'table' | 'board'; density?: 'compact' | 'standard'
  group_field?: string | null; columns?: ColumnSetting[]
}
export type SavedView = {
  id: string; revision: number; name: string; hidden: boolean; is_default: boolean; archived: boolean; config: ViewConfig
}
export type ViewInput = Omit<SavedView, 'id' | 'revision' | 'archived'> & { id: string | null; expected_revision: number | null }
export type CellTarget = { id: string; revision: number; epoch: string }
export type AvailableColumn = { id: string; title: string; kind: FieldKind; width: number; custom?: CustomField }

export const systemColumns: AvailableColumn[] = [
  { id: 'name', title: '客户姓名', kind: 'text', width: 210 },
  { id: 'company', title: '公司 / 店铺', kind: 'text', width: 126 },
  { id: 'country', title: '国家 / 地区', kind: 'text', width: 124 },
  { id: 'stage', title: '客户阶段', kind: 'single_select', width: 118 },
  { id: 'sample', title: '样品进度', kind: 'single_select', width: 118 },
  { id: 'level', title: '客户等级', kind: 'single_select', width: 118 },
  { id: 'product', title: '产品兴趣', kind: 'text', width: 148 },
  { id: 'customer_source', title: '客户来源', kind: 'single_select', width: 136 },
  { id: 'customer_type', title: '客户类型', kind: 'single_select', width: 126 },
  { id: 'first_contact_channel', title: '首次沟通渠道', kind: 'text', width: 146 },
  { id: 'mail_status', title: '邮件开发', kind: 'single_select', width: 180 },
  { id: 'mail_last_sent', title: '最近开发发信', kind: 'date', width: 122 },
  { id: 'mail_last_reply', title: '最近开发回复', kind: 'date', width: 122 },
  { id: 'mail_count', title: '开发提交数', kind: 'number', width: 112 },
  { id: 'mail_subject', title: '最近开发主题', kind: 'text', width: 150 },
  { id: 'last_contact', title: '最近联系', kind: 'date', width: 122 },
  { id: 'email', title: '主要邮箱', kind: 'text', width: 186 },
  { id: 'phone', title: '主要电话', kind: 'text', width: 160 },
  { id: 'whatsapp', title: 'WhatsApp', kind: 'text', width: 160 },
  { id: 'linkedin', title: '领英', kind: 'text', width: 186 },
  { id: 'source', title: '记录来源', kind: 'text', width: 104 },
]

const defaultHidden = new Set(['company', 'email', 'phone', 'whatsapp', 'linkedin', 'source', 'customer_type', 'first_contact_channel', 'mail_last_sent', 'mail_last_reply', 'mail_count', 'mail_subject'])
const defaultOrder = ['name', 'stage', 'sample', 'level', 'product', 'customer_source', 'mail_status', 'last_contact', 'country', 'email']
export const initialColumns: ColumnSetting[] = [...systemColumns].sort((a, b) => {
  const position = (id: string) => { const index = defaultOrder.indexOf(id); return index < 0 ? defaultOrder.length : index }
  return position(a.id) - position(b.id)
}).map(column => ({
  field: column.id, label: null, width: column.width, hidden: defaultHidden.has(column.id),
}))

export function initialColumnsForView(id: string | undefined): ColumnSetting[] {
  if (id === 'worklist' || id === 'all') return initialColumns.map(column =>
    column.field.startsWith('mail_') && column.field !== 'mail_status' ? { ...column, hidden: true }
      : column.field === 'email' ? { ...column, hidden: false } : column)
  const order = id === 'sample' ? ['name', 'country', 'product', 'sample', 'stage', 'last_contact']
    : id?.startsWith('mail_') ? ['name', 'country', 'mail_last_sent', 'mail_status', 'mail_count', 'mail_last_reply'] : null
  if (!order) return initialColumns
  return [...order, ...initialColumns.map(column => column.field).filter(field => !order.includes(field))]
    .map(field => ({ ...initialColumns.find(column => column.field === field)!, hidden: !order.includes(field) }))
}

export function columnsWithDefaults(saved: ColumnSetting[] | undefined, available: AvailableColumn[], showMissingSource = false) {
  const columns = [...(saved?.length ? saved : initialColumns)]
  const defined = new Set(columns.map(column => column.field))
  for (const column of available.filter(column => !defined.has(column.id))) {
    const setting = { field: column.id, label: null, width: column.width, hidden: !(showMissingSource && column.id === 'customer_source') }
    const beforeContact = setting.hidden ? -1 : columns.findIndex(item => item.field === 'last_contact')
    if (beforeContact < 0) columns.push(setting)
    else columns.splice(beforeContact, 0, setting)
  }
  return columns
}

export function availableColumns(fields: CustomField[]): AvailableColumn[] {
  return [...systemColumns, ...fields.map(field => ({ id: field.id, title: field.name, kind: field.kind, width: 148, custom: field }))]
}
