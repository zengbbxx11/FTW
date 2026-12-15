import { useState } from 'react'
import { Select } from '../ui/Select'
import { Search } from 'lucide-react'
import './company-find.css'

export function moveCompanyFocus(event: React.KeyboardEvent<HTMLElement>) {
  if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.shiftKey || event.metaKey) return
  const target = event.target as HTMLElement
  const input = event.currentTarget.querySelector<HTMLInputElement>('.company-find input')
  const rows = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[data-company-person], [data-company-order], [data-company-record]'))
  const index = rows.indexOf(target)
  if (index < 0 && target !== input) return
  if (event.key === 'ArrowDown' || (target === input && event.key === 'Enter')) {
    event.preventDefault()
    rows[index + 1]?.focus()
  } else if (index >= 0 && event.key === 'ArrowUp') {
    event.preventDefault()
    if (index === 0) input?.focus()
    else rows[index - 1].focus()
  }
}

export function useCompanyRows<T extends { contact_id: string; contact_name: string; title: string }>(
  rows: T[], details: (row: T) => string[],
) {
  const [filter, setFilter] = useState('')
  const [selected, setSelected] = useState('')
  const people = new Map(rows.map(row => [row.contact_id, row.contact_name]))
  const missing = selected && !people.has(selected)
  const needle = filter.trim().toLowerCase()
  const matches = rows.filter(row => (!selected || row.contact_id === selected) && (!needle ||
    [row.contact_name, row.title, ...details(row)].some(text => text.toLowerCase().includes(needle))))
  const names = Array.from(people.values())
  const scope = (people.size > 1 || selected) && <Select aria-label="限定本页联系人" value={selected} onChange={event => setSelected(event.target.value)}>
    <option value="">本页全部联系人</option>
    {missing && <option disabled value={selected}>原联系人已不在本页</option>}
    {Array.from(people, ([id, name]) => <option key={id} value={id}>
      {names.indexOf(name) === names.lastIndexOf(name) ? name : name + ' · ' + id.slice(-8)}
    </option>)}
  </Select>
  return { matches, search: { filter, setFilter, total: rows.length, count: matches.length, scope }, resetPerson: () => setSelected('') }
}

export function CompanyFind({ label, hint, filter, setFilter, total, count, scope }: {
  scope?: React.ReactNode
  label: string; hint: string; filter: string; setFilter: (value: string) => void; total: number; count: number
}) {
  return <div className="company-find">
    <label><Search aria-hidden="true" /><input type="search" value={filter} aria-label={label} placeholder={hint}
      onChange={event => setFilter(event.target.value)} /></label>
    {scope}
    <span role="status">本页 {count} / {total}</span>
    {filter && <button type="button" className="text-button" onClick={e => {
      e.currentTarget.parentElement?.querySelector('input')?.focus()
      setFilter('')
    }}>清除查找</button>}
    <small>Enter 定位 · ↑ ↓ 切换</small>
  </div>
}
