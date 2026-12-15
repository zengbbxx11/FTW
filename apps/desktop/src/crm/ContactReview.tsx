import { FieldReview } from './FieldReview'
import { dateLabel, methodKinds, stages, type ContactInput, type Interest, type Method, type StateOption } from './api'
import { stateLabel, textFields } from './contactState'
import { displayFieldValue, useCustomerFields } from './Fields'
import type { FieldValue } from './fieldTypes'
import type { EditorGroup } from './ContactEditor'

type Entry = {
  group: EditorGroup; label: string; before: string; after: string; modified: boolean
  selector?: string; index?: number; change?: '新增' | '移除'
}

function collection<T extends Method | Interest>(group: 'channels' | 'interests', label: string, before: T[], after: T[], describe: (item: T) => string): Entry[] {
  // Persisted rows keep their identity after a removal. Unsaved rows have no Core ID.
  const remaining = new Set(before)
  const entries: Entry[] = after.map((item, index) => {
    const old = item.id ? before.find(row => row.id === item.id)
      : before.find(row => row === item) ?? before.find(row => !row.id && remaining.has(row) && !after.includes(row))
    if (old) remaining.delete(old)
    return {
      group, label: label + ' ' + (index + 1), index, before: old ? describe(old) : '未添加',
      after: describe(item), change: old ? undefined : '新增', modified: JSON.stringify(item) !== JSON.stringify(old),
    }
  })
  for (const item of remaining) entries.push({
    group, label: label + ' · 原第 ' + (before.indexOf(item) + 1) + ' 项', before: describe(item), after: '已移除', change: '移除', modified: true,
  })
  return entries
}

function describeMethod(item: Method) {
  return [methodKinds[item.kind], item.value || '账号待填写', item.label, item.is_primary && '主要', item.is_verified && '已核实'].filter(Boolean).join(' · ')
}
function describeInterest(item: Interest) {
  return [item.product_text || '型号待填写', item.intent_quantity === null ? '' : '数量 ' + item.intent_quantity,
    item.quantity_is_estimate && '估算', item.requirement].filter(Boolean).join(' · ')
}

function standardFields(original: ContactInput, input: ContactInput, catalog: StateOption[], managed: string[]) {
  type Key = Exclude<keyof ContactInput, 'methods' | 'interests'>
  function field(group: EditorGroup, key: Key, title?: string): Entry {
    function format(data: ContactInput) {
      if (key === 'stage') return stages[data.stage] ?? data.stage
      if (key === 'first_contact_at' || key === 'last_contact_at') return dateLabel(data[key])
      if (managed.includes(key)) return '由单据汇总，请在具体单据中修改'
      return stateLabel(catalog, key, data[key])
    }
    return { group, label: title ?? textFields.find(([name]) => name === key)?.[1] ?? key,
      before: format(original), after: format(input), modified: original[key] !== input[key], selector: '.edit-' + key }
  }
  return [
    field('basic', 'display_name', '联系人 / 客户称呼'), field('basic', 'company_name'), field('basic', 'country_region'),
    field('basic', 'stage', '客户阶段'), field('basic', 'customer_level'), field('basic', 'customer_source'),
    field('channels', 'website_url'), field('channels', 'primary_language'),
    ...collection('channels', '联系方式', original.methods, input.methods, describeMethod),
    field('business', 'customer_type'), field('business', 'first_contact_channel'), field('business', 'sample_status'),
    field('business', 'bulk_order_status'), field('business', 'alibaba_buyer_id'),
    field('business', 'first_contact_at', '人工记录的首次联系时间'), field('business', 'last_contact_at', '人工记录的最近联系时间'),
    ...collection('interests', '产品兴趣', original.interests, input.interests, describeInterest),
    field('notes', 'main_need', '主要需求'), field('notes', 'notes', '备注'),
  ]
}

export function ContactReview({ original, input, catalog, managed, groups, confirmed, custom, changesOnly, stale, close, locate }: {
  original: ContactInput; input: ContactInput; catalog: StateOption[]; managed: string[]; confirmed: boolean
  groups: Record<EditorGroup, string>; custom?: Record<string, FieldValue | null>
  changesOnly: boolean; stale: boolean; close: () => void; locate: (item: Entry) => void
}) {
  const fields = useCustomerFields(false, Boolean(custom))
  const items = standardFields(original, input, catalog, managed)
  if (custom) {
    items.push({ group: 'basic', label: '已有其他渠道往来', before: '否', after: confirmed ? '是' : '否', modified: confirmed, selector: '.edit-relationship' })
    for (const [index, field] of (fields.data?.fields ?? []).entries()) {
      const before = displayFieldValue(field, field.default_value)
      const modified = Object.hasOwn(custom, field.id)
      items.push({ group: 'custom', label: field.name, before, index, modified, after: modified ? displayFieldValue(field, custom[field.id]) : before })
    }
  }
  const unavailable = custom && fields.data && Object.keys(custom).some(id => !fields.data.fields.some(field => field.id === id))
  return <FieldReview title={input.display_name || original.display_name || '新增客户'} ariaLabel="定位与核对客户字段"
    items={items} groups={groups} changesOnly={changesOnly} locate={locate} close={close}>
    {stale && <p className="alert warning">客户资料已有更新，左侧仍为开始编辑时的值。</p>}
    {custom && fields.isError && <p className="alert warning">自定义属性读取失败，请回到表单重新读取。</p>}
    {unavailable && <p className="alert warning">部分已编辑的自定义属性不在当前字段列表中，请返回表单核对。</p>}
    {custom && fields.isPending && <p role="status">正在读取自定义属性…</p>}
  </FieldReview>
}
