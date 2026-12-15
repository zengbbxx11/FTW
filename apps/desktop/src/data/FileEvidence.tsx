import { dateLabel } from '../crm/api'
import type { CustomerMailFile } from '../mail/api'
import './file-evidence.css'

export function fileKey(row: CustomerMailFile) {
  return row.document_id ?? JSON.stringify([row.origin, row.message_id, row.index])
}

export function fileSize(size: number | null) {
  if (size === null) return '—'
  if (size >= 1024 * 1024) return (size / 1024 / 1024).toFixed(1) + ' MiB'
  return size >= 1024 ? (size / 1024).toFixed(1) + ' KiB' : size + ' 字节'
}

export function originLabel(origin: CustomerMailFile['origin']) {
  return { document: '客户资料', inbox: '来信附件', outbound: '发件附件' }[origin]
}

export function compareFile(base: CustomerMailFile, row: CustomerMailFile) {
  if (fileKey(base) === fileKey(row) && base.filename === row.filename && base.sha256 === row.sha256) return { state: 'base', label: '原文件' }
  if (base.sha256 && row.sha256) return base.sha256 === row.sha256
    ? { state: 'same', label: 'SHA-256 相同' }
    : { state: 'different', label: 'SHA-256 不同' }
  return { state: 'unknown', label: (base.filename === row.filename ? '同名 · ' : '') + '缺少校验值，无法确认内容' }
}

function EvidenceRow({ title, file }: { title: string; file: CustomerMailFile }) {
  return <div className="evidence-row">
    <strong>{title}</strong>
    <span>{originLabel(file.origin)}{file.origin !== 'document' && ' · 第 ' + (file.index + 1) + ' 件'}</span>
    <time>{dateLabel(file.occurred_at)}</time>
    <span title={file.size == null ? undefined : file.size.toLocaleString() + ' 字节'}>{fileSize(file.size)}</span>
    <code title={file.sha256 ?? undefined}>{file.sha256 ? file.sha256.slice(0, 10) + '…' : '无校验值'}</code>
  </div>
}

export function FileEvidence({ base, current, close, closeLabel = '结束对照' }: {
  base: CustomerMailFile; current?: CustomerMailFile; close?: () => void; closeLabel?: string
}) {
  const result = current && compareFile(base, current)
  return <section className="file-evidence" aria-label="文件对照">
    <header>
      <strong>对照基准 · {base.contact_name}</strong>
      {close && <button type="button" className="text-button" onClick={close}>{closeLabel}</button>}
    </header>
    <div className="evidence-name">{base.filename}</div>
    <EvidenceRow title="基准" file={base} />
    {current && result?.state !== 'base' && <>
      <EvidenceRow title="当前" file={current} />
      <div className="evidence-result" data-check={result?.state}>
        <strong>{result?.label}</strong>
        <span>{base.filename === current.filename ? '文件名相同' : '文件名不同'}
          {current.contact_id !== base.contact_id && ' · 不同客户'}</span>
      </div>
    </>}
    {result?.state === 'base' && <small>选择另一份文件核对来源和内容。</small>}
  </section>
}
