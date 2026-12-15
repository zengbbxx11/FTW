import { Search, X } from 'lucide-react'

export function ListFind({ label, value, change, count, total }: {
  label: string; value: string; change: (value: string) => void; count: number; total: number
}) {
  return <div className="list-find">
    <Search aria-hidden="true" />
    <input type="search" aria-label={label} placeholder={label} value={value} onChange={event => change(event.target.value)} />
    <small role="status">{count} / {total}</small>
    {value && <button type="button" aria-label={'清空' + label} onClick={event => {
      event.currentTarget.parentElement?.querySelector('input')?.focus()
      change('')
    }}><X aria-hidden="true" /></button>}
  </div>
}
