import { markedQuote } from './quote'
import { QuoteDetails } from './Quotes'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { FileText, FolderOpen, Layers, Package } from 'lucide-react'
import { mailCall, mailError } from '../mail/api'
import { dateLabel, type Activity } from './api'
import { orderLabel, type Order } from './orderApi'
import { Pagination } from './components'
import { FileCheck } from './OrderLinks'

export function ActivityText({ event }: { event: Activity }) {
  if (markedQuote(event)) return <QuoteDetails event={event} />
  return <>
    {event.customer_feedback && <section className="followup-content" data-kind="feedback" aria-label="客户反馈或需求">
      <h3>客户反馈或需求</h3><p>{event.customer_feedback}</p>
    </section>}
    {event.details && <section className="followup-content" aria-label="沟通详情">
      <h3>沟通详情</h3><p>{event.details}</p>
    </section>}
  </>
}

export type ActivityLinks = {
  orders?: Order[]
  failed: boolean
  visit: (section: 'orders' | 'mail', event: Activity, orderId?: string) => void
}

export function ActivityContext({ event, links, editing }: { event: Activity; links: ActivityLinks; editing: boolean }) {
  const [files, setFiles] = useState(false)
  const linked = links.orders?.filter(order => order.input.contact_id === event.contact_id && order.activity_ids.includes(event.id))
  return <div className="followup-relations">
    {(links.failed || !linked || linked.length > 0) && <section>
      <h3><Layers aria-hidden="true" />关联单据{linked && !links.failed && <span>{linked.length}</span>}</h3>
      {links.failed ? <p role="alert">暂时无法核对关联单据。</p> : !linked ? <p role="status">正在读取单据…</p>
        : linked.map(order => {
          const { input } = order
          return <button type="button" key={input.id} disabled={editing || !input.id} className="activity-order"
            onClick={() => input.id && links.visit('orders', event, input.id)}>
            {input.kind === 'sample' ? <Package /> : <FileText />}
            <span><strong>{input.title}</strong>
              <small>{input.kind === 'sample' ? '样品单' : '批量订单'} · {orderLabel(order)}{order.archived_at ? ' · 已归档' : ''}</small>
              <small>寄送批次 {order.batches.length} · 关联文件 {order.document_ids.length}</small></span>
            <span aria-hidden="true">→</span>
          </button>
        })}
    </section>}
    <button type="button" className="text-button" aria-expanded={files} onClick={() => setFiles(!files)}>
      <FolderOpen aria-hidden="true" />{files ? '收起客户文件' : '查阅客户文件'}</button>
    {files && <ReferenceFiles key={event.contact_id} contact={event.contact_id} />}
  </div>
}

function ReferenceFiles({ contact }: { contact: string }) {
  const [input, setInput] = useState('')
  const [offset, setOffset] = useState(0)
  const keyword = input.trim()
  const query = useQuery({
    queryKey: ['customer-files', contact, keyword, 'document', offset, undefined],
    queryFn: () => mailCall({ action: 'file_workspace', contact_id: contact, direction: 'document', keyword, offset }, 'file_workspace'),
  })
  const rows = query.data?.rows.filter(row => row.contact_id === contact && row.origin === 'document' && row.document_id)
  return <section className="activity-files" aria-label="客户参考文件">
    <p>这里显示该客户的资料，文件与本次跟进的关系需另行核对。</p>
    <input type="search" maxLength={320} placeholder="按文件名查找" aria-label="搜索客户参考文件" value={input}
      onChange={event => { setInput(event.target.value); setOffset(0) }} />
    {query.isError ? <p role="alert">{mailError(query.error)}</p> : !rows ? <p role="status">正在读取文件…</p>
      : !rows.length ? <p>没有匹配的客户资料。</p>
      : <ul>{rows.map(file => <li key={file.document_id}>
        <strong>{file.filename}</strong>
        <small>{dateLabel(file.occurred_at)}{file.size != null && ' · ' + file.size.toLocaleString() + ' 字节'}</small>
        <FileCheck file={file} id={file.document_id!} />
      </li>)}</ul>}
    <Pagination offset={offset} more={query.data?.has_more ?? false} change={setOffset} />
  </section>
}
