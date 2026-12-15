import { useLayoutEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, ArrowUpRight, Mail } from 'lucide-react'
import { FileEvidence, compareFile, fileKey } from '../data/FileEvidence'
import { mailCall, mailError, type CustomerMailFile } from '../mail/api'
import { previewKeys } from '../ui/previewKeys'
import { dateLabel, type CompanyFileTarget } from './api'
import { Pagination } from './components'
import './order-mail-trace.css'

export type OpenOrderAttachment = (target: Exclude<CompanyFileTarget, { origin: 'document' }>) => void

const sources = { outbound: '发件附件', inbox: '来信附件' } as const

export function OrderMailTrace({ base, open, close }: {
  base: CustomerMailFile; open: OpenOrderAttachment; close: () => void
}) {
  const [direction, setDirection] = useState<keyof typeof sources>('outbound')
  const [offset, setOffset] = useState(0)
  const [selection, setSelection] = useState('')
  const panel = useRef<HTMLElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const entered = useRef(false)
  useLayoutEffect(() => {
    if (entered.current) return
    entered.current = true
    panel.current?.focus({ preventScroll: true })
    panel.current?.scrollIntoView({ block: 'center' })
  }, [])
  const query = useQuery({
    queryKey: ['customer-files', base.contact_id, base.filename, direction, offset, undefined, true],
    queryFn: () => mailCall({ action: 'file_workspace', contact_id: base.contact_id, keyword: base.filename,
      exact_filename: true, direction, offset }, 'file_workspace'),
  })
  const rows = query.data?.rows.filter(row => row.contact_id === base.contact_id && row.origin === direction &&
    row.filename === base.filename) ?? []
  const current = selection ? rows.find(row => fileKey(row) === selection) : rows[0]
  function changePage(next: number) {
    setSelection('')
    setOffset(next)
    if (list.current) list.current.scrollTop = 0
  }
  function inspect(row: CustomerMailFile) {
    if (row.origin !== direction || query.isError) return
    open({ origin: direction, id: row.message_id, index: row.index, filename: row.filename, fromOrder: true })
  }
  return <section ref={panel} className="order-mail-trace" aria-label="单据文件往来核对" tabIndex={-1}
    onKeyDown={event => {
      if (event.key === 'Escape' && !event.nativeEvent.isComposing && !event.defaultPrevented) {
        event.preventDefault()
        event.stopPropagation()
        close()
      }
    }}>
    <header>
      <button type="button" className="text-button" onClick={close} aria-keyshortcuts="Escape"><ArrowLeft />返回单据文件</button>
      <strong>同名附件核对</strong>
      <span>当前客户 · 完整文件名 · 区分大小写</span>
    </header>
    <div className="order-mail-body">
      <div>
        <div className="order-mail-sources" role="group" aria-label="查找邮件方向">
          {(Object.keys(sources) as (keyof typeof sources)[]).map(key =>
            <button key={key} type="button" aria-pressed={direction === key} onClick={() => {
              if (key !== direction) { setDirection(key); changePage(0) }
            }}>{sources[key]}</button>)}
          {query.data && <small role="status">本页 {rows.length} 件</small>}
        </div>
        {query.isPending && <p role="status">正在查找同名附件…</p>}
        {query.isError && <p role="alert">{mailError(query.error)} <button type="button" className="text-button" onClick={() => void query.refetch()}>重新读取</button></p>}
        {query.isSuccess && !rows.length && <p className="muted">当前范围未找到同名{sources[direction]}。</p>}
        <div className="order-mail-list" ref={list} onKeyDown={previewKeys}>
          {rows.map(row => {
            const verdict = compareFile(base, row)
            return <button type="button" data-preview="" key={fileKey(row)} aria-pressed={current === row}
              onClick={() => setSelection(fileKey(row))}>
              <Mail aria-hidden="true" />
              <strong>{row.subject || '（无主题）'}</strong>
              <span>{dateLabel(row.occurred_at)} · 第 {row.index + 1} 件</span>
              <small data-check={verdict.state}>{verdict.state === 'unknown' ? '缺少校验值' : verdict.label}</small>
            </button>
          })}
        </div>
        <Pagination offset={offset} more={!!query.data?.has_more} change={changePage} />
      </div>
      <div>
        <FileEvidence base={base} current={current} />
        {query.data && selection && !current && <p role="status">原附件已不在本页，请重新选择。</p>}
        {current && <div className="order-mail-open">
          <span>{direction === 'outbound' ? '包含草稿，发送状态以邮件详情为准。' : '序号按原邮件附件顺序排列。'}</span>
          <button type="button" className="button primary" disabled={query.isError} onClick={() => inspect(current)}>
            打开邮件 · 第 {current.index + 1} 件<ArrowUpRight aria-hidden="true" />
          </button>
        </div>}
      </div>
    </div>
  </section>
}
