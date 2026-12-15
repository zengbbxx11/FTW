import { useLayoutEffect, useRef, useState } from 'react'
import { CustomerIcon } from './CustomerIcon'
import './contact-review.css'

type ReviewField = {
  group: string; label: string; before: string; after: string; modified: boolean; change?: string
}

export function FieldReview<T extends ReviewField>({ title, ariaLabel, items, groups, changesOnly, locate, close, children }: {
  title: string; ariaLabel: string; items: T[]; groups: Record<string, string>; changesOnly: boolean
  locate: (item: T) => void; close: () => void; children?: React.ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [changed, setChanged] = useState(changesOnly)
  const [filter, setFilter] = useState('')
  const [group, setGroup] = useState('')
  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    search.current?.focus()
    return () => node.close()
  }, [])
  const term = filter.trim().toLowerCase()
  const matches = items.filter(item => (!changed || item.modified) && [groups[item.group], item.label, item.before, item.after].some(value => value.toLowerCase().includes(term)))
  const visible = matches.filter(item => !group || item.group === group)
  function move(event: React.KeyboardEvent, index: number) {
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.shiftKey) return
    if (index < 0 && event.key === 'Enter' && visible.length) {
      event.preventDefault()
      locate(visible[0])
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const next = index + (event.key === 'ArrowDown' ? 1 : -1)
    if (next < 0) search.current?.focus()
    else list.current?.querySelectorAll('button')[next]?.focus()
  }
  return <dialog ref={dialog} className="contact-review" aria-label={ariaLabel}
    onCancel={event => { event.preventDefault(); close() }}>
    <header><h2>定位与核对字段</h2><span>{title}</span>
      <button className="icon-control" type="button" aria-label="关闭字段核对" onClick={close}><CustomerIcon name="close" /></button>
    </header>
    <div className="contact-review-tools">
      <input type="search" aria-label="查找字段或内容" ref={search} placeholder="字段、原值或当前输入" value={filter}
        onChange={event => { setFilter(event.target.value); setGroup('') }} onKeyDown={event => move(event, -1)} />
      <button type="button" aria-pressed={!changed} onClick={() => { setChanged(false); setGroup('') }}>全部字段</button>
      <button type="button" aria-pressed={changed} onClick={() => { setChanged(true); setGroup('') }}>本次修改 {items.filter(item => item.modified).length}</button>
    </div>
    {children}
    <nav aria-label="核对分区">
      <button type="button" aria-pressed={!group} onClick={() => setGroup('')}>全部 {matches.length}</button>
      {Object.entries(groups).map(([key, name]) => {
        const count = matches.filter(item => item.group === key).length
        return count || group === key ? <button type="button" aria-pressed={group === key} key={key} onClick={() => setGroup(key)}>{name} {count}</button> : null
      })}
    </nav>
    <div className="contact-review-labels"><span>字段</span><span>编辑前</span><span>当前输入</span></div>
    <div className="contact-review-list" ref={list}>
      {visible.map((item, index) => <button type="button" key={item.group + ':' + index} onClick={() => locate(item)}
        onKeyDown={event => move(event, index)} data-modified={item.modified}>
        <strong>{item.label}{item.modified && <small data-change={item.change}>{item.change ?? '已改'}</small>}</strong>
        <span>{item.before}</span><span>{item.after}</span><CustomerIcon name="arrow" />
      </button>)}
      {!visible.length && <p role="status">没有符合条件的字段。</p>}
    </div>
    <footer><span>选择字段回到表单 · ↑ ↓ 切换 · Esc 关闭</span><button className="button" type="button" onClick={close}>继续编辑</button></footer>
  </dialog>
}
