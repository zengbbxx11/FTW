import { useImperativeHandle, useLayoutEffect, useRef, useState, type KeyboardEvent, type Ref, type RefObject } from 'react'
import { CustomerIcon } from './CustomerIcon'
import { Select } from '../ui/Select'
import type { ContactRow } from './api'

export function moveInGrid(event: KeyboardEvent<HTMLTableCellElement>) {
  if (event.altKey || event.shiftKey || event.metaKey || event.nativeEvent.isComposing) return
  const cell = event.currentTarget
  const row = cell.closest('tr')!
  const column = cell.cellIndex
  const body = row.closest('tbody')!
  if (event.ctrlKey && event.key !== 'Home' && event.key !== 'End') return
  let target: HTMLTableCellElement | undefined
  switch (event.key) {
    case 'ArrowRight': target = row.cells[column + 1]; break
    case 'ArrowLeft': target = row.cells[column - 1]; break
    case 'ArrowUp': target = (row.previousElementSibling as HTMLTableRowElement | null)?.cells[column]; break
    case 'ArrowDown': target = (row.nextElementSibling as HTMLTableRowElement | null)?.cells[column]; break
    case 'PageUp':
    case 'PageDown': {
      const pane = cell.closest<HTMLElement>('.customer-grid')!
      const height = pane.clientHeight - (pane.querySelector('thead')?.clientHeight ?? 0)
      const jump = Math.max(1, Math.floor(height / row.offsetHeight) - 1)
      const offset = row.sectionRowIndex + (event.key === 'PageUp' ? -jump : jump)
      target = body.rows[Math.max(0, Math.min(body.rows.length - 1, offset))].cells[column]
      break
    }
    case 'Home': target = (event.ctrlKey ? body.rows[0] : row).querySelector<HTMLTableCellElement>('td[data-field]') ?? undefined; break
    case 'End': target = Array.from((event.ctrlKey ? body.rows[body.rows.length - 1] : row).querySelectorAll<HTMLTableCellElement>('td[data-field]')).at(-1); break
    default: return
  }
  event.preventDefault()
  if (target?.hasAttribute('data-field')) showCell(target, true)
}

function showCell(target: HTMLTableCellElement, focus: boolean) {
  const pane = target.closest<HTMLElement>('.customer-grid')!
  if (focus) target.querySelector<HTMLElement>('[data-grid-value]')?.focus({ preventScroll: true })
  target.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
  // A cell can be inside the scrollport but covered by a pinned column.
  if (getComputedStyle(target).position === 'sticky') return
  const bounds = pane.getBoundingClientRect()
  const box = target.getBoundingClientRect()
  const pinned = Array.from(target.closest('tr')!.cells).filter(item => getComputedStyle(item).position === 'sticky')
  const left = bounds.left + pinned.filter(item => item.cellIndex < target.cellIndex).reduce((sum, item) => sum + item.offsetWidth, 0)
  const right = bounds.left + pane.clientWidth - pinned.filter(item => item.cellIndex > target.cellIndex).reduce((sum, item) => sum + item.offsetWidth, 0)
  if (box.left < left || box.width > right - left) pane.scrollLeft += box.left - left
  else if (box.right > right) pane.scrollLeft += box.right - right
}

type Column = { id: string; title: string }
type Match = { row: number; col: number; key: string; value: string }

export function GridFinder({ trigger, table, rows, columns, read }: {
  trigger: Ref<() => void>; table: RefObject<HTMLTableElement | null>
  rows: ContactRow[]; columns: Column[]; read: (row: ContactRow, id: string) => string
}) {
  const [opened, setOpened] = useState(false)
  const [text, setText] = useState('')
  const [field, setField] = useState('')
  const [selection, setSelection] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const lastMatch = useRef<HTMLTableCellElement | null>(null)
  const origin = useRef<HTMLElement | null>(null)
  useImperativeHandle(trigger, () => () => {
    if (!input.current) {
      origin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      setOpened(true)
    } else {
      input.current.focus()
      input.current.select()
    }
  }, [])
  const scope = columns.some(column => column.id === field) ? field : ''
  const needle = text.trim().toLowerCase()
  const results: Match[] = []
  if (opened && needle) rows.forEach((record, row) => columns.forEach(({ id }, col) => {
    if (scope && scope !== id) return
    const value = read(record, id)
    if (value !== '—' && value.toLowerCase().includes(needle)) results.push({ row, col, value, key: JSON.stringify([record.id, id]) })
  }))
  const index = Math.max(0, results.findIndex(item => item.key === selection))
  const active = results[index]
  function cell(item: Match) { return table.current?.tBodies[0]?.rows[item.row]?.cells[item.col + 1] }
  useLayoutEffect(() => {
    if (!active) { lastMatch.current = null; return }
    const cells = results.map(cell)
    cells.forEach(item => item?.setAttribute('data-match', 'other'))
    const target = cells[index]
    if (target) {
      target.dataset.match = 'current'
      if (target !== lastMatch.current) showCell(target, false)
      lastMatch.current = target
    }
    return () => cells.forEach(item => item?.removeAttribute('data-match'))
  })
  if (!opened) return null
  function step(delta: number) {
    if (!active) return
    const next = results[(index + delta + results.length) % results.length]
    if (next !== active) setSelection(next.key)
    else {
      const target = cell(active)
      if (target) showCell(target, false)
    }
  }
  function close(enter = false) {
    const target = enter && active ? cell(active) : null
    setOpened(false)
    setSelection('')
    setText('')
    setField('')
    requestAnimationFrame(() => {
      if (target?.isConnected) showCell(target, true)
      else if (origin.current?.getClientRects().length) origin.current.focus()
      else table.current?.closest('.contact-workbench')?.querySelector<HTMLButtonElement>('.find-on-page')?.focus()
    })
  }
  return <div className="grid-finder" role="search" aria-label="本页单元格定位" onKeyDown={event => {
    if (event.nativeEvent.isComposing || event.defaultPrevented) return
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close() }
    if (event.target === input.current && event.key === 'Enter') {
      event.preventDefault()
      if (event.ctrlKey && active) close(true)
      else step(event.shiftKey ? -1 : 1)
    }
  }}>
    <div className="grid-find-tools">
      <label><CustomerIcon name="search" />本页定位
        <input ref={input} autoFocus type="search" aria-label="查找本页单元格" placeholder="输入已显示的值" maxLength={160}
          value={text} onChange={event => { setText(event.target.value); setSelection('') }} />
      </label>
      <Select aria-label="定位列" value={scope} onChange={event => { setField(event.target.value); setSelection('') }}>
        <option value="">所有可见列</option>
        {columns.map(col => <option key={col.id} value={col.id}>{col.title}</option>)}
      </Select>
      <div className="grid-find-steps">
        <span role="status">{needle ? (active ? (index + 1) + ' / ' + results.length : '无匹配') : rows.length + ' 行'}</span>
        <button type="button" className="icon-control" aria-label="上一处匹配" title="Shift + Enter" disabled={!active} onClick={() => step(-1)}><CustomerIcon name="up" /></button>
        <button type="button" className="icon-control" aria-label="下一处匹配" title="Enter" disabled={!active} onClick={() => step(1)}><CustomerIcon name="down" /></button>
        <button type="button" className="text-button" disabled={!active} title="Ctrl + Enter" onClick={() => close(true)}>进入单元格</button>
        <button type="button" className="icon-control" aria-label="关闭本页定位" title="Esc" onClick={() => close()}><CustomerIcon name="close" /></button>
      </div>
    </div>
    {active ? <div className="grid-find-detail"><strong>{rows[active.row].display_name} · {columns[active.col].title}</strong>
      <span>{active.value}</span></div> : <small>仅查找本页可见列，不改变筛选或勾选范围。Enter 下一处，Ctrl + Enter 进入单元格。</small>}
  </div>
}
