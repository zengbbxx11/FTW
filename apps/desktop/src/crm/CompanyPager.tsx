import { ChevronLeft, ChevronRight, UsersRound, Package } from 'lucide-react'
import { useLeave } from '../ui/LeaveGuard'
import { Select } from '../ui/Select'
import type { CompanyContact } from './api'
import type { DetailSection } from './ContactDetail'

type Person = Pick<CompanyContact, 'id' | 'display_name'>
type Document = { id: string; contact_id: string; contact_name: string; title: string }
export type VisitPerson = (id: string, rows?: Person[], section?: 'orders' | 'activity') => void
export type VisitOrder = (id: string, order: string, rows?: Document[]) => void

export type CompanyItem = { contact: string; order?: string; label: string }
export type CompanyPage = { items: CompanyItem[]; index: number }
export function peoplePage(id: string, rows: Person[]): CompanyPage {
  return { items: rows.map(row => ({ contact: row.id, label: row.display_name })), index: rows.findIndex(row => row.id === id) }
}
export function ordersPage(id: string, rows: Document[]): CompanyPage {
  return { items: rows.map(row => ({ contact: row.contact_id, order: row.id, label: row.contact_name + ' · ' + row.title })),
    index: rows.findIndex(row => row.id === id) }
}

export type CompanyNavigation = CompanyPage & { visit: (index: number, section: DetailSection) => void }

export function CompanyPager({ page, section }: { page: CompanyNavigation; section: DetailSection }) {
  const leave = useLeave()
  const { items, index, visit } = page
  if (index < 0 || items.length < 2) return null
  const order = Boolean(items[index].order)
  const name = order ? '公司单据' : '公司联系人'
  function go(next: number) {
    if (next !== index && items[next]) leave(() => visit(next, order ? 'orders' : section))
  }
  return <nav className="company-pager" aria-label={name + '连续浏览'}>
    <span>{order ? <Package /> : <UsersRound />}{name} · 本页 {index + 1} / {items.length}</span>
    <button type="button" className="button" disabled={!index} aria-label={order ? '上一张公司单据' : '上一位公司联系人'}
      title={items[index - 1]?.label} onClick={() => go(index - 1)}><ChevronLeft /></button>
    <Select aria-label={'跳转到' + name} value={String(index)} onChange={event => go(Number(event.target.value))}>
      {items.map((item, i) => <option key={item.order ?? item.contact} value={String(i)}>{i + 1} · {item.label}</option>)}
    </Select>
    <button type="button" className="button" disabled={index === items.length - 1} aria-label={order ? '下一张公司单据' : '下一位公司联系人'}
      title={items[index + 1]?.label} onClick={() => go(index + 1)}><ChevronRight /></button>
  </nav>
}
