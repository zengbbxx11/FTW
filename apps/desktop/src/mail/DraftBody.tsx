import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react'

function findOccurrence(body: string, query: string, position: number) {
  let count = 0
  let start = -1
  if (query) {
    const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')
    for (const match of body.matchAll(pattern)) {
      if (position === count) start = match.index
      count++
    }
  }
  return { count, start }
}

function PlainText({ text }: { text: string }) {
  return text.split(/((?:^[ \t]*>[^\n]*(?:\n|$))+)/gm).map((part, index) =>
    index % 2 ? <span className="mail-quote" key={index}>{part}</span> : part)
}

export function DraftBody({ body, label = '正文', children }: { body: string; label?: string; children?: ReactNode }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [position, setPosition] = useState(0)
  const { count, start } = useMemo(() => findOccurrence(body, query, position), [body, query, position])
  const current = useRef<HTMLElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    current.current?.scrollIntoView({ block: 'center', behavior: 'instant' })
  }, [query, start])
  function move(step: number) {
    if (count) setPosition(value => (value + count + step) % count)
  }
  function close() {
    setOpen(false)
    setQuery('')
    setPosition(0)
    requestAnimationFrame(() => trigger.current?.focus())
  }
  return <div className="draft-body">
    <div className="draft-find" data-open={open}>
      <h3>{label}</h3>
      {children}
      {open ? <div role="search" aria-label="查找邮件正文" onKeyDown={event => {
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close() }
      }}>
        <input autoFocus aria-label="正文关键词" placeholder="查找条款或金额" value={query}
          onChange={event => { setQuery(event.target.value); setPosition(0) }}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); move(event.shiftKey ? -1 : 1) }
          }} />
        <span role="status">{!query ? '' : count ? (position + 1) + ' / ' + count : '未找到'}</span>
        <button type="button" disabled={count < 2} aria-label="上一处" title="上一处 · Shift + Enter" onClick={() => move(-1)}><ChevronUp /></button>
        <button type="button" disabled={count < 2} aria-label="下一处" title="下一处 · Enter" onClick={() => move(1)}><ChevronDown /></button>
        <button type="button" aria-label="关闭正文查找" title="关闭 · Esc" onClick={close}><X /></button>
      </div> : <button type="button" ref={trigger} onClick={() => setOpen(true)}><Search />查找正文</button>}
    </div>
    <p className="mail-body" tabIndex={0}>{start < 0 ? <PlainText text={body} /> : <>{body.slice(0, start)}<mark ref={current}>{body.slice(start, start + query.length)}</mark>{body.slice(start + query.length)}</>}</p>
  </div>
}
