import { useDeferredValue, useRef, useState, type KeyboardEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { FileText, FolderOpen, Paperclip, Search, Trash2, Undo2 } from 'lucide-react'
import { dateLabel } from '../crm/api'
import { fileSize } from '../data/FileEvidence'
import { mailCall, mailError } from './api'
import { byteLimit, fileLimit, fileNote, fileNumber, fileWeight, type FileInfo, type useDraftAttachments } from './useDraftAttachments'
import './draft-attachments.css'

type Selection = ReturnType<typeof useDraftAttachments>

export function FileIndex({ files, locate }: { files: FileInfo[]; locate: (index: number) => void }) {
  return <ol className="compose-file-index">{files.map((file, index) => <li key={index}>
    <button type="button" onClick={() => locate(index)} title={'定位附件 ' + fileNumber(index)}>
      <b>{fileNumber(index)}</b><span>{file.filename}
        <small title={file.sha256}>{fileSize(file.size)} · {file.sha256.slice(0, 10)}…</small>
        {fileNote(files, index) && <em>{fileNote(files, index)}</em>}
      </span>
    </button>
  </li>)}</ol>
}

export function DraftAttachments({ contact, selection, body, locate }: {
  contact: string; selection: Selection; body: () => void; locate: (index: number) => void
}) {
  const { attachments, busy, notice, error } = selection
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [exact, setExact] = useState(false)
  const [offset, setOffset] = useState(0)
  const search = useRef<HTMLInputElement>(null)
  const picker = useRef<HTMLButtonElement>(null)
  const deferred = useDeferredValue(text.trim())
  const keyword = exact ? text : deferred
  const pending = !exact && text.trim() !== keyword
  const documents = useQuery({
    queryKey: ['customer-files', contact, 'draft', keyword, offset, exact],
    enabled: open,
    queryFn: () => mailCall({ action: 'file_workspace', contact_id: contact, keyword, direction: 'document',
      offset, exact_filename: exact }, 'file_workspace'),
  })
  const total = fileWeight(attachments)
  function find(name?: string) {
    if (name !== undefined) { setText(name); setExact(true); setOffset(0) }
    setOpen(true)
    requestAnimationFrame(() => {
      search.current?.focus({ preventScroll: true })
      search.current?.scrollIntoView({ block: 'center' })
    })
  }
  function close() {
    setOpen(false)
    picker.current?.focus()
  }
  function browse(event: KeyboardEvent<HTMLDivElement>) {
    if (event.nativeEvent.isComposing || event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      if (event.target === search.current) close()
      else search.current?.focus()
      return
    }
    const targets = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('input, li button:enabled'))
    const index = targets.indexOf(event.target as HTMLElement)
    if (index < 0) return
    if (event.key === 'ArrowDown' || (!index && event.key === 'Enter')) {
      event.preventDefault()
      targets[index + 1]?.focus()
    } else if (index && event.key === 'ArrowUp') {
      event.preventDefault()
      targets[index - 1].focus()
    }
  }

  return <>
    <div className="compose-file-bar">
      <strong><Paperclip />附件 <b>{attachments.length} / {fileLimit}</b></strong>
      <button className="button" type="button" disabled={busy || attachments.length >= fileLimit} onClick={() => void selection.local()}>
        添加本地附件
      </button>
      <button ref={picker} type="button" className="button" aria-expanded={open} onClick={() => open ? close() : find()}>
        <FolderOpen />选择客户文件
      </button>
      <button type="button" className="text-button" onClick={body}>返回正文 ↑</button>
    </div>
    <div className="attachment-capacity">
      <span>PDF、JPEG、PNG 或 WebP</span>
      <progress aria-label="附件容量" value={total} max={byteLimit} />
      <span title={total.toLocaleString() + ' 字节'}>{fileSize(total)} / 10 MiB</span>
    </div>
    {attachments.map((file, i) => <div className="draft-attachment" tabIndex={-1} key={file.sha256 + ':' + i}>
      <b>{fileNumber(i)}</b>
      <div><strong>{file.filename}</strong>
        <small>{selection.origin(i)} · {file.size.toLocaleString()} 字节 · <code title={file.sha256}>{file.sha256.slice(0, 10)}…</code></small>
        {fileNote(attachments, i) && <em>{fileNote(attachments, i)}</em>}
      </div>
      <div className="compose-file-options">
        <button type="button" className="text-button" onClick={() => find(file.filename)}>查同名</button>
        <button type="button" className="text-button" disabled={busy} aria-label={'移除附件 ' + file.filename}
          onClick={async () => {
            await selection.remove(i)
            requestAnimationFrame(() => attachments.length > 1 ? locate(Math.min(i, attachments.length - 2)) : picker.current?.focus())
          }}><Trash2 />移除</button>
      </div>
    </div>)}
    <div className="compose-file-foot">
      {busy ? <span role="status">正在读取附件…</span> : notice && <span role="status">{notice}</span>}
      {selection.picked && <button type="button" className="text-button" disabled={busy} onClick={selection.reset}><Undo2 />恢复编辑前附件</button>}
      {!!attachments.length && <button type="button" className="text-button" disabled={busy} onClick={selection.clear}>移除全部附件</button>}
    </div>
    {error && <div role="alert" className="alert error">{error}
      <button className="text-button" type="button" disabled={busy} onClick={selection.keep}>保留当前附件并继续</button>
    </div>}
    {open && <div className="draft-documents" onKeyDown={browse}>
      <div className="draft-document-search">
        <label><Search /><input ref={search} type="search" aria-label="搜索客户文件" placeholder="按文件名查找客户文件" maxLength={320}
          value={text} onChange={event => { setText(event.target.value); setExact(false); setOffset(0) }} /></label>
        <button type="button" className="text-button" disabled={!text.trim()} aria-pressed={exact}
          onClick={() => { setExact(!exact); setOffset(0) }}>完整同名</button>
        <button type="button" className="text-button" onClick={close}>收起</button>
      </div>
      <small>{exact ? '完整同名 · 区分大小写' : '当前客户资料'} · 替换仅影响当前草稿</small>
      {documents.isPending && <small role="status">正在读取客户文件…</small>}
      {documents.isError && <p role="alert">{mailError(documents.error)}</p>}
      {documents.data && <>
        {documents.data.rows.length ? <ul>{documents.data.rows.map(file => {
          const names = attachments.flatMap((row, i) => row.filename === file.filename ? [i] : [])
          const selected = names.find(i => file.sha256 && file.sha256 === attachments[i].sha256)
          const sameContent = attachments.findIndex(row => file.sha256 && file.sha256 === row.sha256)
          const disabled = !file.document_id || busy || pending
          const over = total + (file.size ?? 0) > byteLimit
          const full = attachments.length >= fileLimit
          return <li key={file.document_id} data-picked={selected !== undefined}>
            <FileText />
            <div><strong>{file.filename}</strong>
              <small>{dateLabel(file.occurred_at)} · {file.source === 'agent' ? file.created_by_name || 'Agent' : '工作台用户'}</small>
              <small>{fileSize(file.size)} · <code title={file.sha256 ?? undefined}>{file.sha256 ? file.sha256.slice(0, 10) + '…' : '无校验值'}</code></small>
              {selected === undefined && names.length > 0 && <em>{file.sha256 ? '同名 · 校验值不同' : '同名 · 缺少校验值'}</em>}
              {selected === undefined && sameContent >= 0 && <em>与附件 {fileNumber(sameContent)} 内容相同</em>}
            </div>
            <div className="compose-file-options">{selected !== undefined
              ? <button type="button" className="text-button" onClick={() => locate(selected)}>已选 {fileNumber(selected)} ↑</button>
              : <>
                {names.map(i => <button key={i} type="button" className="text-button"
                  disabled={disabled || total - attachments[i].size + (file.size ?? 0) > byteLimit}
                  onClick={() => void selection.customer(file, i)}>替换 {fileNumber(i)}</button>)}
                <button type="button" className="text-button" disabled={disabled || full || over}
                  onClick={() => void selection.customer(file)}>{full ? '已满 4 件' : over ? '超出容量' : names.length ? '另行添加' : '添加'}</button>
              </>}
            </div>
          </li>
        })}</ul> : <small>{keyword ? '没有匹配的客户文件。' : '该客户尚无文件。'}</small>}
        {(offset > 0 || documents.data.has_more) && <div className="row-actions">
          <button type="button" className="text-button" disabled={!offset} onClick={() => setOffset(offset - 20)}>上一页</button>
          <span>第 {offset / 20 + 1} 页</span>
          <button type="button" className="text-button" disabled={!documents.data.has_more} onClick={() => setOffset(offset + 20)}>下一页</button>
        </div>}
      </>}
    </div>}
  </>
}
