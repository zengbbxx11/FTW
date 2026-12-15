import { useState } from 'react'
import { ChevronDown, Table2 } from 'lucide-react'
import { batchStates, type Order } from './orderApi'
import './batch-comparison.css'

export function focusBatch(button: HTMLElement, index: number) {
  const target = button.closest('article')?.querySelectorAll<HTMLElement>('.order-batch')[index]
  target?.focus({ preventScroll: true })
  target?.scrollIntoView({ block: 'center' })
}

export function BatchComparison({ order }: { order: Order }) {
  const [expanded, setExpanded] = useState(false)
  if (!order.batches.length || !order.input.items.length) return null
  return <section className="batch-comparison">
    <button type="button" className="text-button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      <Table2 aria-hidden="true" />型号与批次对照
      <span>{order.input.items.length} 个型号 × {order.batches.length} 批</span><ChevronDown aria-hidden="true" />
    </button>
    {expanded && <ComparisonGrid order={order} />}
  </section>
}

function ComparisonGrid({ order }: { order: Order }) {
  const [model, setModel] = useState('')
  const [batch, setBatch] = useState('')
  const products = order.input.items.filter(item => item.model.toLowerCase().includes(model.trim().toLowerCase()))
  const columns = order.batches.map(({ input }, index) => ({ input, index, state: batchStates[input.status] ?? input.status }))
    .filter(({ input, state }) => [input.reference, input.carrier, input.tracking_number, state]
      .some(value => value.toLowerCase().includes(batch.trim().toLowerCase())))
    .map(column => ({ ...column, quantities: new Map(column.input.items.map(item => [item.item_id, item.quantity])) }))
  return <>
    <div className="comparison-tools">
      <input type="search" aria-label="对照表查找型号" placeholder="查找型号" value={model} onChange={e => setModel(e.target.value)} />
      <input type="search" aria-label="对照表查找批次" placeholder="批次、状态、承运商或物流单号" value={batch} onChange={e => setBatch(e.target.value)} />
      <span role="status">{products.length} 个型号 · {columns.length} 批</span>
      {(model || batch) && <button type="button" className="text-button" onClick={() => { setBatch(''); setModel('') }}>清除查找</button>}
    </div>
    {!products.length || !columns.length ? <p role="status">没有匹配的{!products.length ? '型号' : '批次'}。</p> :
      <div className="comparison-scroll" tabIndex={0} role="region" aria-label="滚动查看批次数量">
        <table aria-label={order.input.title + '型号与批次对照'}>
          <thead><tr><th scope="col">产品型号</th><th scope="col">单据数量</th>
            {columns.map(({ input, index, state }) => <th scope="col" key={input.id}>
              <button type="button" onClick={event => focusBatch(event.currentTarget, index)}
                title={[input.carrier, input.tracking_number].filter(Boolean).join(' · ') || '定位批次'}>
                {input.reference || '批次 ' + (index + 1)} ↗<small>{state}</small>
              </button>
            </th>)}</tr></thead>
          <tbody>{products.map(item => <tr key={item.id}>
            <th scope="row">{item.model}</th><td>{item.quantity ?? '—'}</td>
            {columns.map(({ input, quantities }) => <td key={input.id}>{item.id ? quantities.get(item.id) ?? '—' : '—'}</td>)}
          </tr>)}</tbody>
        </table>
      </div>}
    <p>点击批次号查看详情。表中保留待发出和已取消的批次，— 表示未填写。</p>
  </>
}
