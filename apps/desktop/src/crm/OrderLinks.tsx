import { markedQuote } from './quote'
import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { OrderMailTrace, type OpenOrderAttachment } from './OrderMailTrace'
import { Clock, Download, FileText, FolderSearch } from 'lucide-react'
import { FileEvidence, compareFile, fileKey } from '../data/FileEvidence'
import { canPreview, PhotoPreview } from '../data/PhotoPreview'
import { exportCustomerDocument, mailCall, mailError, type CustomerMailFile } from '../mail/api'
import { dateLabel, request } from './api'
import { Empty, Pagination, Problem } from './components'
import type { Order } from './orderApi'

type LinksProps = {
  openAttachment: OpenOrderAttachment; fromBatch?: string; returnBatch: () => void
  contact: string; order: Order; sourceDocument?: string; sourceActivity?: string
  readActivity?: (id: string, summary: string) => void; readOnly: boolean; busy: boolean
  change: (type: 'activity' | 'document', id: string, linked: boolean) => void
}

export function OrderLinks(props: LinksProps) {
  const [trace, setTrace] = useState<CustomerMailFile>()
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const batch = props.order.batches.find(row => row.input.id === props.fromBatch)
  function close() {
    setTrace(undefined)
    requestAnimationFrame(() => {
      const target = trigger.current?.getClientRects().length ? trigger.current : panel.current
      target?.focus({ preventScroll: true })
      target?.scrollIntoView({ block: 'center' })
    })
  }
  return <div className="order-links" tabIndex={-1} ref={panel}>
    {props.fromBatch && <div className="order-batch-context">
      <strong>{batch ? '查看批次 · ' + (batch.input.reference || '未填批次号') : '原批次已不在单据中'}</strong>
      <span>文件关联整张单据 · {props.order.input.title}</span>
      <button type="button" className="text-button" onClick={props.returnBatch}>{batch ? '返回此批次' : '返回单据'}</button>
    </div>}
    {trace?.document_id && !props.order.document_ids.includes(trace.document_id) &&
      <p role="status">此文件未关联当前单据，仅按客户文件核对。</p>}
    {trace && <OrderMailTrace base={trace} open={props.openAttachment} close={close} />}
    <div hidden={!!trace}>
      <p>{props.readOnly ? '仅可查看关联内容。' : '勾选即关联，取消勾选只解除关联，原记录和文件会保留。'}</p>
      <div className="order-link-columns">
        <LinkColumn {...props} type="activity" ids={props.order.activity_ids} />
        <LinkColumn {...props} type="document" ids={props.order.document_ids}
          inspect={(file, button) => { trigger.current = button; setTrace(file) }} />
      </div>
    </div>
  </div>
}

function LinkColumn({ type, ids, fromBatch, inspect, contact, readOnly, busy, change, sourceDocument, sourceActivity, readActivity }: LinksProps & {
  type: 'activity' | 'document'; ids: string[]; inspect?: (file: CustomerMailFile, button: HTMLButtonElement) => void
}) {
  const [input, setInput] = useState('')
  const [offset, setOffset] = useState(0)
  const sourceId = type === 'document' ? sourceDocument : sourceActivity
  const sourceIndex = sourceId ? ids.indexOf(sourceId) : -1
  const [current, setCurrent] = useState(sourceIndex >= 0 ? sourceId : type === 'document' && fromBatch ? ids[0] : undefined)
  const [base, setBase] = useState<CustomerMailFile>()
  const cursor = current ? ids.indexOf(current) : -1
  const linkedId = ids[cursor]
  const isDocument = type === 'document'
  const label = isDocument ? '客户文件' : '跟进记录'
  const keyword = input.trim()
  const query = useQuery({
    queryKey: [isDocument ? 'customer-files' : 'activities', contact, 'order-links',
      ...(linkedId ? ['linked', linkedId] : ['search', keyword, offset])],
    queryFn: async () => {
      if (isDocument) {
        const result = await mailCall({ action: 'file_workspace', direction: 'document', contact_id: contact,
          document_id: linkedId, keyword: linkedId ? '' : keyword, offset: linkedId ? 0 : offset }, 'file_workspace')
        return { more: result.has_more, items: result.rows.flatMap(file =>
          file.document_id && file.origin === 'document' && file.contact_id === contact && (!linkedId || linkedId === file.document_id)
            ? [{ id: file.document_id, title: file.filename, when: file.occurred_at, file, details: '' }] : []) }
      }
      const result = await request(linkedId ? { action: 'get_activity', id: linkedId }
        : { action: 'list_activities', contact_id: contact, event_type: '', offset, keyword }, 'activities')
      return { more: result.has_more, items: result.rows.filter(row => row.contact_id === contact && (!linkedId || linkedId === row.id))
        .map(row => ({ id: row.id, title: row.summary, when: row.occurred_at, details: markedQuote(row) ? row.summary : row.details, file: null })) }
    },
  })
  const column = useRef<HTMLElement>(null)
  const locateSource = useRef(sourceIndex >= 0)
  useEffect(() => {
    if (!locateSource.current || query.isPending) return
    locateSource.current = false
    const panel = column.current?.closest('.order-links')
    if (panel === document.activeElement || panel?.contains(document.activeElement)) {
      column.current?.scrollIntoView({ block: 'center' })
    }
  }, [query.isPending])
  return <section className="order-link-column" ref={column} aria-label={'单据' + label}>
    <header>{isDocument ? <FileText /> : <Clock />}<strong>{label}</strong>
      {sourceIndex >= 0 && <button type="button" className="text-button" disabled={busy || cursor === sourceIndex}
        onClick={() => setCurrent(sourceId)}>{isDocument ? '来源文件' : '来源跟进'}</button>}
      <button type="button" className="text-button" aria-pressed={!!linkedId} disabled={!ids.length || busy}
        onClick={() => setCurrent(linkedId ? undefined : ids[0])}>{linkedId ? '返回全部' : '已关联 ' + ids.length}</button>
    </header>
    {linkedId ? <nav aria-label={'已关联' + label}>
      <button type="button" className="text-button" disabled={cursor === 0 || busy} onClick={() => setCurrent(ids[cursor - 1])}>上一项</button>
      <span role="status">已关联 {cursor + 1} / {ids.length}</span>
      <button type="button" className="text-button" disabled={cursor + 1 === ids.length || busy} onClick={() => setCurrent(ids[cursor + 1])}>下一项</button>
    </nav> : <input type="search" aria-label={'搜索单据' + label} value={input} maxLength={isDocument ? 320 : 160}
      placeholder={isDocument ? '按文件名查找' : '查找摘要或沟通内容'} onChange={e => { setInput(e.target.value); setOffset(0) }} />}
    {base && <FileEvidence base={base} current={linkedId ? query.data?.items[0]?.file ?? undefined : undefined} close={() => setBase(undefined)} />}
    {query.isError ? <Problem error={query.error} /> : query.isPending ? <p role="status">正在读取…</p> :
      query.data.items.length === 0 ? <Empty>{linkedId ? '未找到符合当前客户的关联项。' : '没有匹配的' + label + '。'}</Empty> :
      <ul>{query.data.items.map(item => <li key={item.id} data-linked={ids.includes(item.id)}>
        <label><input type="checkbox" disabled={readOnly || busy} checked={ids.includes(item.id)}
          onChange={e => change(type, item.id, e.target.checked)} />
          <span>{item.id === sourceId && <strong>来源 · </strong>}{item.title}<small>{dateLabel(item.when)}{item.file?.size != null && ' · ' + item.file.size.toLocaleString() + ' 字节'}</small></span>
        </label>
        {!isDocument && readActivity && <button type="button" disabled={busy} className="text-button order-read-activity"
          onClick={() => readActivity(item.id, item.title)}>查看跟进原文 →</button>}
        {item.file ? <>
          <div className="order-file-actions">
            {inspect && (new TextEncoder().encode(item.title).length <= 320 && !/\p{Cc}/u.test(item.title) && item.title.trim()
              ? <button type="button" className="text-button" disabled={busy}
                  onClick={event => inspect(item.file!, event.currentTarget)}><FolderSearch />核对同名附件</button>
              : <small>文件名不符合完整同名查找条件</small>)}
            <button type="button" className="text-button" aria-pressed={base?.document_id === item.id}
              onClick={() => setBase(base?.document_id === item.id ? undefined : item.file ?? undefined)}>
              {base?.document_id === item.id ? '取消基准' : '设为对照基准'}
            </button>
            {base && !linkedId && fileKey(base) !== item.id && <span data-check={compareFile(base, item.file).state}>
              {compareFile(base, item.file).label}
            </span>}
            {item.file.sha256 && <code title={item.file.sha256}>{item.file.sha256.slice(0, 10)}…</code>}
          </div>
          <FileCheck file={item.file} id={item.id} />
        </> : item.details &&
          <details><summary>沟通内容</summary><p className="long-text">{item.details}</p></details>}
      </li>)}</ul>}
    {!linkedId && <Pagination offset={offset} more={query.data?.more ?? false} change={setOffset} />}
  </section>
}

export function FileCheck({ file, id }: { file: CustomerMailFile; id: string }) {
  const save = useMutation({ mutationFn: () => exportCustomerDocument(id, file.filename) })
  return <details>
    <summary>核对文件</summary>
    <small>{file.source === 'agent' ? file.created_by_name || 'Agent' : '工作台用户'} · {file.content_type || '未知类型'}</small>
    {file.sha256 && <code>SHA-256 · {file.sha256}</code>}
    {canPreview(file.content_type) && <PhotoPreview id={id} mime={file.content_type} name={file.filename} />}
    <button type="button" className="text-button" disabled={save.isPending} onClick={() => save.mutate()}>
      <Download />另存文件</button>
    {save.isError && <p role="alert">{mailError(save.error)}</p>}
    {save.isSuccess && save.data && <small role="status">客户文件已导出。</small>}
  </details>
}
