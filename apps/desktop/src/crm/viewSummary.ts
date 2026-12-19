import { findState, type StateOption, stages, outreachLabels, type ContactQuery } from './api'
import { systemColumns, type AvailableColumn, type ViewConfig, type Filter } from './viewTypes'

export const builtinViewIds = new Set(['worklist', 'all', 'priority', 'sample', 'mail_no_reply', 'mail_replied', 'mail_bounced'])
export function metricScope(query: Partial<ContactQuery>) {
  if (query.keyword || query.country || query.stage || query.level || query.sample_status || query.customer_type || query.source
    || (query.archive && query.archive !== 'active') || query.filter || query.group) return null
  return query.quick_view === 'worklist' ? 'worklist' : query.quick_view === 'priority' ? 'priority' : query.quick_view === 'sample' ? 'sample'
    : query.quick_view === 'in_progress' ? 'in_progress' : !query.quick_view ? 'active' : null
}
export function viewQuery(config: ViewConfig): ContactQuery {
  return { keyword: '', quick_view: '', country: '', stage: '', level: '', customer_type: '', source: '', archive: 'active', sort: 'updated', ...config.query, offset: 0 }
}
function fieldValue(field: string, value: FilterValue, columns: AvailableColumn[], catalog: StateOption[]) {
  if (typeof value === 'boolean') return value ? '是' : '否'
  if (value === null || value === '') return ''
  const code = String(value)
  const column = columns.find(item => item.id === field)
  if (column?.custom && ['single_select', 'multi_select'].includes(column.kind))
    return column.custom.options.find(item => item.id === code)?.label ?? '未识别选项'
  if (field === 'stage') return stages[code as keyof typeof stages] ?? code
  if (field === 'mail_status') return outreachLabels[code as keyof typeof outreachLabels] ?? code
  if (field === 'customer_source' || field === 'customer_type' || field === 'first_contact_channel')
    return findState(catalog, field, code)?.label ?? code
  if (field === 'level' || field === 'sample')
    return findState(catalog, field === 'level' ? 'customer_level' : 'sample_status', code)?.label ?? code
  return code
}

type FilterValue = Extract<Filter, { type: 'rule' }>['value']

export function filterText(filter: Filter, columns: AvailableColumn[], catalog: StateOption[]): string {
  if (filter.type === 'group') {
    const children = filter.children.map(child => filterText(child, columns, catalog))
    return children.length === 1 ? children[0] : '(' + children.join(filter.logic === 'and' ? ' 且 ' : ' 或 ') + ')'
  }
  const title = columns.find(column => column.id === filter.field)?.title ?? '不可用字段'
  const op = { eq: '等于', not_eq: '不等于', contains: '包含', empty: '为空', gte: '≥', lte: '≤', within_days: '最近', older_than_days: '早于' }[filter.operator]
  if (filter.field === 'mail_last_sent' && filter.operator === 'gte' && filter.value === 0) return '有开发发信记录'
  const days = filter.operator === 'within_days' || filter.operator === 'older_than_days'
  const text = fieldValue(filter.field, filter.value, columns, catalog)
  return [title, op, days ? text + ' 天' : text].join(' ').trim()
}

export function queryParts(q: ContactQuery, columns: AvailableColumn[], catalog: StateOption[]) {
  const parts: Array<{ label: string; value: string; clear: Partial<ContactQuery> }> = []
  if (q.quick_view) parts.push({ label: '范围', value: { sleeping: '沉睡客户', worklist: '客户工作清单', priority: '重点客户', sample: '样品客户', in_progress: '跟进中' }[q.quick_view], clear: { quick_view: '' } })
  if (q.keyword) parts.push({ label: '搜索', value: q.keyword, clear: { keyword: '' } })
  if (q.country) parts.push({ label: '地区', value: q.country, clear: { country: '' } })
  if (q.stage) parts.push({ label: '阶段', value: fieldValue('stage', q.stage, columns, catalog), clear: { stage: '' } })
  if (q.level) parts.push({ label: '等级', value: fieldValue('level', q.level, columns, catalog), clear: { level: '' } })
  if (q.sample_status) parts.push({ label: '样品', value: fieldValue('sample', q.sample_status, columns, catalog), clear: { sample_status: '' } })
  if (q.customer_type) parts.push({ label: '类型', value: fieldValue('customer_type', q.customer_type, columns, catalog), clear: { customer_type: '' } })
  if (q.source) parts.push({ label: '来源', value: fieldValue('customer_source', q.source, columns, catalog), clear: { source: '' } })
  if (q.archive !== 'active') parts.push({ label: '归档', value: q.archive === 'all' ? '包含已归档' : '仅已归档', clear: { archive: 'active' } })
  if (q.filter) parts.push({ label: '组合', value: filterText(q.filter, columns, catalog), clear: { filter: null } })
  if (q.order?.length || q.sort !== 'updated') {
    const value = q.order?.length ? q.order.map(item =>
      (columns.find(column => column.id === item.field)?.title ?? '不可用字段') + (item.descending ? ' 降序' : ' 升序')).join('、')
      : q.sort === 'name' ? '客户名称' : '最近联系'
    parts.push({ label: '排序', value, clear: { order: [], sort: 'updated' } })
  }
  return parts
}

export function viewSummary(config: ViewConfig, columns: AvailableColumn[] = systemColumns, catalog: StateOption[] = []) {
  const query = viewQuery(config)
  const parts = queryParts(query, columns, catalog)
  const layout = config.layout === 'board' ? '看板 · ' + (columns.find(item => item.id === (config.group_field ?? 'stage'))?.title ?? '不可用字段') + '分组'
    : '表格 · ' + (config.density === 'compact' ? '紧凑' : '标准') + '行高 · 每页 ' + (query.page_size ?? 20) + ' 位'
  return [...parts.map(part => part.label + ' ' + part.value), ...(!parts.length ? ['全部有效客户'] : []), layout].join(' · ')
}
