import { useId, useRef, useState, type KeyboardEvent } from 'react'
import { ArrowDown, ArrowUp, RotateCcw } from 'lucide-react'
import type { BatchInput, Order, OrderInput, OrderItem } from './orderApi'
import './order-entry.css'

// Match crm/orders.rs decimal(): 12 whole and 4 fractional digits. Never round the draft.
function scaled(value: string) {
  if (!/^\d{1,12}(?:\.\d{0,4})?$/.test(value)) return null
  const [whole, fraction = ''] = value.split('.')
  return BigInt(whole + fraction.padEnd(4, '0'))
}

function amount(items: OrderItem[]) {
  if (!items.length) return
  let sum = 0n
  for (const item of items) {
    const q = scaled(item.quantity ?? ''), p = scaled(item.unit_price ?? '')
    if (q === null || p === null) return
    sum += q * p
  }
  const fraction = String(sum % 100000000n).padStart(8, '0').replace(/0+$/, '')
  return String(sum / 100000000n) + (fraction ? '.' + fraction : '')
}

export function DecimalEntry({ label, field, value, original, change, batch, placeholder }: {
  label: string; field: string; value: string | null; original: string | null; change: (value: string) => void
  batch?: boolean; placeholder?: string
}) {
  const hint = useId()
  const number = value ? scaled(value) : undefined
  const message = number === null ? '请输入非负数，整数最多 12 位，小数最多 4 位' :
    batch && number === 0n ? '本批数量须大于 0，未寄送请留空' : ''
  return <div className="entry-value" data-changed={value !== original || undefined}>
    <input inputMode="decimal" aria-label={label} data-review={field} aria-invalid={!!message}
      aria-describedby={message ? hint : undefined} placeholder={placeholder}
      value={value ?? ''} onChange={event => change(event.target.value)} />
    {message && <small id={hint} className="entry-error">{message}</small>}
  </div>
}

function advance(event: KeyboardEvent<HTMLDivElement>) {
  const input = event.target
  if (!(input instanceof HTMLInputElement) || !input.dataset.review || event.key !== 'Enter' ||
    event.altKey || event.metaKey || event.ctrlKey || event.nativeEvent.isComposing) return
  const column = input.dataset.review.split('-')[0]
  const cells = Array.from(event.currentTarget.querySelectorAll<HTMLInputElement>('input[data-review^="' + column + '-"]'))
  event.preventDefault()
  const next = cells[cells.indexOf(input) + (event.shiftKey ? -1 : 1)]
  next?.focus()
  next?.select()
}

export function ProductLines({ input, original, batches, update }: {
  input: OrderInput; original: OrderInput; batches: Order['batches']; update: (rows: OrderItem[]) => void
}) {
  const list = useRef<HTMLDivElement>(null)
  const bulk = input.kind === 'bulk'
  const previous = new Map(original.items.map(row => [row.id, row]))
  const used = new Set(batches.flatMap(batch => batch.input.items.map(item => item.item_id)))
  const total = bulk ? amount(input.items) : undefined
  const gaps = input.items.filter(row => !row.quantity || (bulk && !row.unit_price)).length
  function patch(index: number, changes: Partial<OrderItem>) {
    update(input.items.map((row, i) => i === index ? { ...row, ...changes } : row))
  }
  function add() {
    update([...input.items, { id: null, model: '', quantity: null, unit_price: null }])
    requestAnimationFrame(() => list.current?.querySelector<HTMLInputElement>('[data-review="model-' + input.items.length + '"]')?.focus())
  }
  return <section className="entry-lines">
    <div className="entry-head"><strong>产品明细 <span>{input.items.length} 行</span></strong>
      <button type="button" className="text-button" data-review="add" onClick={add} aria-label="添加型号">＋ 添加型号</button></div>
    {!input.items.length && <p className="order-placeholder">添加产品型号后，可在寄送批次中分别登记数量。</p>}
    <div className="entry-sheet" ref={list} onKeyDown={advance} data-bulk={bulk}>
      {!!input.items.length && <div className="entry-grid entry-labels"><span>行</span><span>产品型号 *</span><span>数量</span>
        {bulk && <span>单价</span>}<span>操作</span></div>}
      {input.items.map((row, i) => {
        const old = row.id ? previous.get(row.id) : undefined
        const pinned = row.id && used.has(row.id)
        return <div key={row.id ?? 'new-' + i} className="entry-grid">
          <span className="entry-index">{i + 1}</span>
          <div className="entry-value" data-changed={row.model !== (old?.model ?? '') || undefined}>
            <input data-review={'model-' + i} aria-label={'第 ' + (i + 1) + ' 行型号'} aria-required="true"
              aria-invalid={!row.model.trim()} placeholder="填写型号" value={row.model} onChange={e => patch(i, { model: e.target.value })} />
            {!row.model.trim() && <small className="entry-error">请填写型号</small>}
          </div>
          <DecimalEntry label={'第 ' + (i + 1) + ' 行数量'} field={'quantity-' + i} value={row.quantity} original={old?.quantity ?? null}
            change={value => patch(i, { quantity: value || null })} />
          {bulk && <DecimalEntry label={'第 ' + (i + 1) + ' 行单价'} field={'price-' + i} value={row.unit_price} original={old?.unit_price ?? null}
            change={value => patch(i, { unit_price: value || null })} />}
          {pinned ? <span className="entry-bound" title="已关联寄送批次，请先调整对应批次">已关联</span> :
            <button type="button" className="text-button" aria-label={'移除第 ' + (i + 1) + ' 行'}
              onClick={() => update(input.items.filter((_, index) => i !== index))}>移除</button>}
        </div>
      })}
    </div>
    {bulk && <div className="entry-totals" aria-label="订单金额预览">
      <div><span>明细合计</span><strong>{total === undefined ? '—' : total + ' ' + input.currency}</strong></div>
      <div><span>{input.total_override !== null ? '手动总额' : '总额来源'}</span>
        <strong>{input.total_override !== null ? (scaled(input.total_override) === null ? '格式待核对' : input.total_override + ' ' + input.currency) : '按明细计算'}</strong></div>
    </div>}
    {gaps > 0 && <button type="button" className="text-button entry-gap" onClick={() => {
      const cells = list.current?.querySelectorAll<HTMLInputElement>('input[inputmode="decimal"]')
      if (cells) Array.from(cells).find(cell => !cell.value)?.focus()
    }}>{gaps} 行未填{bulk ? '数量或单价' : '数量'} · 定位首个空项</button>}
    <p className="entry-help">Enter 向下录入同列，Shift + Enter 向上。数量和金额最多四位小数。{used.size > 0 && '已关联的型号须先调整对应批次才能移除。'}</p>
  </section>
}

export function BatchQuantities({ order, input, original, change }: {
  order: Order; input: BatchInput; original: BatchInput; change: (id: string, value: string) => void
}) {
  const [term, setTerm] = useState('')
  const [match, setMatch] = useState(-1)
  const sheet = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const before = new Map(original.items.map(row => [row.item_id, row.quantity]))
  const current = new Map(input.items.map(row => [row.item_id, row.quantity]))
  const query = term.trim().toLowerCase()
  const matches = order.input.items.flatMap((item, i) => query.length > 0 && item.model.toLowerCase().includes(query) ? [i] : [])
  function locate(delta: number) {
    if (!matches.length) return
    const next = ((match < 0 && delta < 0 ? 0 : match) + delta + matches.length) % matches.length
    setMatch(next)
    const cell = sheet.current?.querySelector<HTMLInputElement>('[data-review="qty-' + matches[next] + '"]')
    cell?.focus()
    cell?.select()
  }
  return <section className="entry-lines">
    <div className="entry-head"><strong>本批型号与数量</strong><span>{current.size} / {order.input.items.length} 项已填写</span></div>
    {!order.input.items.length ? <p className="order-placeholder">原单暂无产品明细，仍可登记本批物流。</p> : <>
      <div className="entry-find">
        <input ref={search} type="search" aria-label="查找本批型号" value={term} placeholder="查找型号，Enter 定位数量"
          onChange={e => { setTerm(e.target.value); setMatch(-1) }} onKeyDown={e => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); locate(e.shiftKey ? -1 : 1) }
          }} />
        {query && <><span role="status">{matches.length ? (match < 0 ? '匹配 ' + matches.length + ' 行' : (match + 1) + ' / ' + matches.length) : '无匹配型号'}</span>
          <button type="button" className="icon-control" disabled={!matches.length} aria-label="上一个匹配型号" onClick={() => locate(-1)}><ArrowUp /></button>
          <button type="button" className="icon-control" disabled={!matches.length} aria-label="下一个匹配型号" onClick={() => locate(1)}><ArrowDown /></button></>}
      </div>
      <div className="entry-sheet" ref={sheet} onKeyDown={event => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
          event.preventDefault()
          event.stopPropagation()
          search.current?.focus()
        } else advance(event)
      }}>
        <div className="entry-grid batch-grid entry-labels"><span>行</span><span>型号</span><span>单据数量</span><span>编辑前</span><span>本批数量</span><span /></div>
        {order.input.items.map((item, i) => {
          const id = item.id!
          const from = before.get(id) ?? null, value = current.get(id) ?? null
          return <div key={id} className="entry-grid batch-grid" data-found={matches[match] === i || undefined}
            onFocus={() => { if (query) setMatch(matches.indexOf(i)) }}>
            <span className="entry-index">{i + 1}</span><strong>{item.model}</strong>
            <span>{item.quantity ?? '—'}</span><span>{from ?? '—'}</span>
            <DecimalEntry batch label={(i + 1) + ' · ' + item.model + ' 本批数量'} field={'qty-' + i} value={value} original={from}
              placeholder="未寄送" change={text => change(id, text)} />
            {value !== from && <button type="button" className="icon-control" title="恢复编辑前数量" aria-label={'恢复第 ' + (i + 1) + ' 行原数量'}
              onClick={() => { change(id, from ?? ''); sheet.current?.querySelector<HTMLInputElement>('[data-review="qty-' + i + '"]')?.focus() }}><RotateCcw /></button>}
          </div>
        })}
      </div>
      <p className="entry-help">未寄送的型号留空，已填写的数量须大于 0，最多四位小数。单据数量为原始登记量。Enter 向下，Shift + Enter 向上。</p>
    </>}
  </section>
}
