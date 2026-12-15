import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { CircleCheck, ChevronDown, ChevronLeft, ChevronRight, List, Search } from 'lucide-react'
import { ToolPopover, ToolPopoverClose } from '../ui/WorkbenchUI'
import { useLeave } from '../ui/LeaveGuard'
import { dateLabel } from '../crm/api'
import type { DraftRow } from './api'
import type { InboxRow } from './inboxApi'
import './mail-sequence.css'

type Row = DraftRow | InboxRow
const address = (row: Row) => 'recipient' in row ? row.recipient : row.sender
const time = (row: Row) => 'recipient' in row ? row.updated_at : row.received_at

function PageDirectory({ rows, current, visit }: { rows: Row[]; current: string; visit: (id: string) => void }) {
  const [search, setSearch] = useState('')
  const term = search.trim().toLowerCase()
  const matches = rows.map((row, index) => ({ row, index })).filter(({ row }) =>
    [row.subject, address(row)].some(value => value.toLowerCase().includes(term)))
  return <div className="mail-directory" onKeyDown={event => {
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.shiftKey || event.metaKey) return
    const results = Array.from(event.currentTarget.querySelectorAll('button'))
    const index = results.indexOf(event.target as HTMLButtonElement)
    if (event.key === 'Enter' && index < 0) {
      event.preventDefault()
      results[0]?.click()
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const next = index + (event.key === 'ArrowDown' ? 1 : -1)
      if (next < 0) event.currentTarget.querySelector('input')?.focus()
      else results[next]?.focus()
    }
  }}>
    <label><input type="search" aria-label="查找本页邮件" placeholder="本页主题或邮箱" value={search} onChange={e => setSearch(e.target.value)} />
      <small role="status">{matches.length} / {rows.length}</small></label>
    <div>{matches.map(({ row, index }) => <ToolPopoverClose key={row.id} asChild>
      <button type="button" aria-current={row.id === current ? 'true' : undefined} onClick={() => visit(row.id)}>
        <span>{String(index + 1).padStart(2, '0')}</span>
        <strong>{row.subject || '无主题'}</strong>
        <small>{address(row) || '未识别地址'}</small>
        <time>{dateLabel(time(row))}</time>
      </button>
    </ToolPopoverClose>)}
    {!matches.length && <p role="status">本页没有匹配的邮件。</p>}</div>
  </div>
}

function MailDivider({ review }: { review: boolean }) {
  const key = review ? 'ftw.mail.review-width' : 'ftw.mail.list-width'
  const initial = review ? 43 : 32
  const [width, setWidth] = useState(() => {
    const saved = Number(localStorage.getItem(key))
    return saved >= 25 && saved <= 48 ? saved : initial
  })
  const divider = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const parent = divider.current?.parentElement
    parent?.style.setProperty('--mail-width', width + '%')
    return () => { parent?.style.removeProperty('--mail-width') }
  }, [width])
  function resize(value: number, save = true) {
    const next = Math.max(25, Math.min(48, Math.round(value)))
    setWidth(next)
    if (save) localStorage.setItem(key, String(next))
  }
  return <div ref={divider} className="mail-divider" role="separator" tabIndex={0}
    aria-orientation="vertical" aria-label="调整邮件列表宽度" aria-valuemin={25} aria-valuemax={48}
    aria-valuenow={width} aria-valuetext={width + '%'} title="拖动或用左右键调整列表，双击或按 Enter 还原"
    onDoubleClick={() => resize(initial)}
    onKeyDown={event => {
      if (event.key === 'Enter') resize(initial)
      else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') resize(width + (event.key === 'ArrowLeft' ? -2 : 2))
      else return
      event.preventDefault()
    }}
    onPointerDown={event => {
      if (event.button === 0) event.currentTarget.setPointerCapture(event.pointerId)
    }}
    onPointerMove={event => {
      if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
      const bounds = event.currentTarget.parentElement!.getBoundingClientRect()
      resize((event.clientX - bounds.left - event.currentTarget.offsetWidth / 2) / bounds.width * 100, false)
    }}
    onLostPointerCapture={() => resize(width)}
  />
}

export function MailSplit({ search, searchPending, className, rows, current, select, showList, list, children, receipt, refreshing, failed }: {
  receipt?: { label: string; order: string[] }; refreshing?: boolean; failed?: boolean
  search: (value: string) => void; searchPending: boolean
  className: string; rows: Row[]; current?: string; select: (id: string) => void
  showList: () => void; list: ReactNode; children: ReactNode
}) {
  const split = useRef<HTMLDivElement>(null)
  const reader = useRef<HTMLDivElement>(null)
  const leave = useLeave()
  const position = rows.findIndex(row => row.id === current)
  const resume = useRef<HTMLButtonElement>(null)
  const origin = receipt?.order.indexOf(current ?? '') ?? -1
  const rest = receipt && origin >= 0 ? receipt.order.slice(origin + 1) : []
  const earlier = receipt && origin >= 0 ? receipt.order.slice(0, origin).reverse() : []
  const byId = new Map(rows.map(row => [row.id, row]))
  const following = rest.find(id => byId.has(id))
  const preceding = earlier.find(id => byId.has(id))
  const candidate = following ?? preceding ?? rows.find(row => row.id !== current)?.id
  const destination = candidate && !failed && !refreshing ? byId.get(candidate) : undefined
  useLayoutEffect(() => {
    if (!receipt) return
    if (reader.current) reader.current.scrollTop = 0
    resume.current?.focus({ preventScroll: true })
  }, [receipt])
  const previous = position > 0 ? rows[position - 1] : undefined
  const next = position >= 0 ? rows[position + 1] : undefined
  const active = rows[position]
  const mailbox = active && address(active)?.trim()
  const caption = active ? ('recipient' in active ? '收件人 · ' : '发件人 · ') + (address(active) || '未识别地址') : ''
  useLayoutEffect(() => {
    if (reader.current) reader.current.scrollTop = 0
    const selected = split.current?.querySelector<HTMLElement>('[data-mail-row][aria-pressed="true"]')
    const list = selected?.closest('.mail-list-scroll')
    if (selected && list) {
      const item = selected.getBoundingClientRect()
      const viewport = list.getBoundingClientRect()
      if (item.top < viewport.top) list.scrollTop += item.top - viewport.top
      else if (item.bottom > viewport.bottom) list.scrollTop += item.bottom - viewport.bottom
    }
  }, [current])
  function focusReader() {
    reader.current?.focus({ preventScroll: true })
    reader.current?.scrollIntoView({ block: 'nearest' })
  }
  function visit(id: string, fromList = false) {
    function open() {
      if (id !== current) select(id)
      requestAnimationFrame(() => {
        if (fromList) split.current?.querySelector<HTMLElement>('[data-mail-row][aria-pressed="true"]')?.focus()
        else focusReader()
      })
    }
    if (id === current) open()
    else leave(open)
  }
  function focusList(search = false) {
    showList()
    requestAnimationFrame(() => {
      const pane = split.current?.querySelector('.mail-list-pane')
      const target = (search ? null : pane?.querySelector<HTMLElement>('[data-mail-row][aria-pressed="true"]'))
        ?? pane?.querySelector<HTMLElement>('.mail-search input')
      target?.focus({ preventScroll: true })
      if (search && target instanceof HTMLInputElement) target.select()
      target?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    })
  }
  function keys(event: KeyboardEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement
    if (!event.currentTarget.contains(target) || event.defaultPrevented || event.nativeEvent.isComposing ||
      event.metaKey || event.ctrlKey || event.shiftKey || target.closest('dialog,[aria-expanded="true"][role="combobox"]')) return
    if (event.key === 'F6' && !event.altKey) {
      event.preventDefault()
      if (target.closest('.mail-list-pane')) focusReader()
      else focusList()
      return
    }
    if (!event.altKey && event.key === 'Enter' && target.matches('.mail-search input')) {
      event.preventDefault()
      if (searchPending) return
      if (active) visit(active.id, true)
      else if (rows.length) visit(rows[0].id, true)
      return
    }
    if (target.closest('input,textarea,select,[contenteditable],[role="combobox"]')) return
    if (event.key === '/' && !event.altKey) {
      event.preventDefault()
      focusList(true)
      return
    }
    const fromList = target.hasAttribute('data-mail-row')
    if (fromList && !event.altKey && ['Home', 'End', 'Enter'].includes(event.key)) {
      event.preventDefault()
      const row = event.key === 'Enter' ? rows[Array.from(event.currentTarget.querySelectorAll('[data-mail-row]')).indexOf(target)]
        : event.key === 'Home' ? rows[0] : rows.at(-1)
      if (row && !event.repeat) visit(row.id, event.key !== 'Enter')
      return
    }
    if (!event.altKey && !fromList) return
    if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return
    event.preventDefault()
    const index = fromList ? Array.from(event.currentTarget.querySelectorAll('[data-mail-row]')).indexOf(target) : position
    const destination = rows[index + (event.key === 'ArrowUp' ? -1 : 1)]
    if (index >= 0 && destination && !event.repeat) visit(destination.id, fromList)
  }
  return <div ref={split} className={className} onKeyDown={keys}>
    {list}
    {!className.includes('mail-queue-split') && <MailDivider key={className} review={className.includes('reply-review-workspace')} />}
    <div className="mail-reading-stack">
      {current && (rows.length > 0 || receipt) && <nav className="mail-sequence" aria-label="本页连续阅读">
        <ToolPopover align="start" label="本页邮件目录" trigger={<button type="button" className="mail-position" title="本页邮件目录">
          <List aria-hidden="true" />{position < 0 ? '不在本页' : '本页 ' + (position + 1) + ' / ' + rows.length}<ChevronDown aria-hidden="true" />
        </button>}>
          <PageDirectory rows={rows} current={current} visit={visit} />
        </ToolPopover>
        {receipt ? <div className="mail-receipt">
          <span role="status"><CircleCheck aria-hidden="true" />{receipt.label}</span>
          <span className="mail-sequence-title">{failed ? '列表刷新失败' : refreshing ? '正在更新列表…' :
            destination ? (following ? '下一封 · ' : preceding ? '上一封 · ' : '本页首封 · ') + (destination.subject || '无主题') : '本页没有其他邮件'}</span>
          <button type="button" ref={resume} onClick={() => destination ? visit(destination.id) : focusList()}
            title={destination ? [destination.subject || '无主题', address(destination)].join(' · ') : '定位邮件列表'}>
            {destination ? following ? '继续下一封' : preceding ? '查看上一封' : '查看本页首封' : '返回列表'}<ChevronRight aria-hidden="true" />
          </button>
        </div> : <>
          <span className="mail-sequence-title" title={caption} aria-live="polite">{caption}</span>
          {mailbox && mailbox.length <= 100 && <button type="button" className="mail-address-search" title={'在当前范围搜索 ' + mailbox}
            aria-label={'搜索邮箱地址 ' + mailbox} onClick={() => leave(() => { search(mailbox); focusList(true) })}>
            <Search aria-hidden="true" /><span>搜地址</span>
          </button>}
          <button type="button" title="返回邮件列表 · F6" aria-label="定位邮件列表" aria-keyshortcuts="F6" onClick={() => focusList()}>列表</button>
          <button type="button" disabled={!previous} aria-label="本页上一封" aria-keyshortcuts="Alt+ArrowUp" title="上一封 · Alt+↑" onClick={() => previous && visit(previous.id)}><ChevronLeft /></button>
          <button type="button" disabled={!next} aria-label="本页下一封" aria-keyshortcuts="Alt+ArrowDown" title="下一封 · Alt+↓" onClick={() => next && visit(next.id)}><ChevronRight /></button>
        </>}
      </nav>}
      <div ref={reader} className="mail-reader" tabIndex={-1} role="region" aria-label="邮件阅读区">{children}</div>
    </div>
  </div>
}
