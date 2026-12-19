import type { Activity } from './api'

export const quoteCategory = 'FTW:quote:v1'
export type QuoteItem = { model: string; quantity: string; unit_price: string }
export type Quote = { items: QuoteItem[]; currency: string; terms: string; freight: string; total: string; remarks: string }
export const blankItem = (): QuoteItem => ({ model: '', quantity: '', unit_price: '' })
export const blankQuote = (): Quote => ({ items: [blankItem()], currency: 'USD', terms: '', freight: '', total: '', remarks: '' })

export function markedQuote(event: Activity) {
  return event.event_type === 'note' && event.source !== 'system' && event.followup_category === quoteCategory
}

const decimal = (value: string) => value === '' || /^[0-9]+(?:\.[0-9]+)?$/.test(value)
export function quoteJson(q: Quote) {
  return JSON.stringify(q, (_, value) => value === '' ? undefined : value)
}

export function quoteProblem(q: Quote) {
  if (!q.currency.trim()) return '请填写币种。'
  if (!q.items.length || q.items.some(i => !i.model.trim())) return '请填写每行的型号，或移除空行。'
  if (![q.freight, q.total, ...q.items.flatMap(i => [i.quantity, i.unit_price])].every(decimal))
    return '数量和金额请填写非负数字，小数使用英文句点，未知可留空。'
  if (new TextEncoder().encode(quoteJson(q)).length > 4000) return '报价明细超过 4,000 字节，请缩短备注或减少明细行。'
  return ''
}

export function readQuote(event: Activity): Quote | null {
  if (!markedQuote(event)) return null
  try {
    const raw = JSON.parse(event.details)
    const q: Quote = { ...blankQuote(), ...raw, items: raw.items.map((i: QuoteItem) => ({ ...blankItem(), ...i })) }
    if (typeof raw.currency !== 'string' || Object.keys(q).length !== 6 ||
        ![q.terms, q.freight, q.total, q.remarks].every(x => typeof x === 'string') ||
        q.items.some(i => Object.keys(i).length !== 3 || !Object.values(i).every(x => typeof x === 'string'))) return null
    return quoteProblem(q) ? null : q
  } catch { return null }
}
