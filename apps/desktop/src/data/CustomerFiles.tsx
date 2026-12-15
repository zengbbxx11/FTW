import { useDeferredValue, useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { previewKeys } from '../ui/previewKeys'
import { ArrowLeft, ChevronLeft, ChevronRight, FolderSearch, Copy, Download, FileText, Image, Mail, Paperclip, Search, Upload, UserRound } from 'lucide-react'
import { dateLabel, request } from '../crm/api'
import { Empty, Pagination } from '../crm/components'
import { FollowupCustomerPicker } from '../crm/Timeline'
import { exportCustomerDocument, importCustomerDocuments, mailCall, mailError, type CustomerMailFile } from '../mail/api'
import { AttachmentActions } from '../mail/AttachmentActions'

import { canPreview, PhotoPreview } from './PhotoPreview'
import { FileEvidence, compareFile, fileKey, fileSize, originLabel } from './FileEvidence'
import { DocumentOrders, type FileOrderFilters, type FileOrderPosition } from './DocumentOrders'

const directions = [['', '全部文件'], ['document', '客户资料'], ['inbox', '来信附件'], ['outbound', '发件附件']] as const

type FileScope = {
  contactId?: string; focused?: string; keyword: string; direction: string; offset: number; selection: string
  scroll?: number; expanded?: boolean; exact?: boolean; orderFilters?: FileOrderFilters
}

type Reference = { previous: FileScope; file: CustomerMailFile }
export type FilePosition = FileScope & { reference?: Reference; orderView?: FileOrderPosition }

function filenameSearch(filename: string) {
  const encoder = new TextEncoder()
  let bytes = 0
  let value = ''
  for (const char of filename) {
    bytes += encoder.encode(char).length
    if (bytes > 320 || /\p{Cc}/u.test(char)) break
    value += char
  }
  return value
}

export function CustomerFiles({ contactId: initialContact, initialDocument, initial, openContact, openMail }: {
  contactId?: string; initialDocument?: string; initial?: FilePosition
  openContact: (id: string, position: FilePosition) => void; openMail: (file: CustomerMailFile, position: FilePosition) => void
}) {
  const [contactId, setContactId] = useState(initial?.contactId ?? initialContact)
  const [input, setInput] = useState(initial?.keyword ?? '')
  const [exact, setExact] = useState(initial?.exact ?? false)
  const deferred = useDeferredValue(input)
  const keyword = exact ? input : deferred.trim()
  const [filters, setFilters] = useState(initial?.orderFilters)
  const [direction, setDirection] = useState(initial?.direction ?? '')
  const [offset, setOffset] = useState(initial?.offset ?? 0)
  const [selection, setSelection] = useState(initial?.selection ?? '')
  const [focused, setFocused] = useState(initial?.focused ?? initialDocument)
  const [reference, setReference] = useState(initial?.reference)
  const [expanded, setExpanded] = useState(initial?.expanded ?? false)
  const detail = useRef<HTMLElement>(null)
  const scroll = useRef(initial?.scroll ?? 0)
  const list = useRef<HTMLTableElement>(null)
  const restore = useRef(initial?.selection)
  const [orderView, setOrderView] = useState(initial?.orderView)
  const [notice, setNotice] = useState('')
  const cache = useQueryClient()
  const query = useQuery({ queryKey: ['customer-files', contactId, keyword, direction, offset, focused, exact],
    queryFn: () => mailCall({ action: 'file_workspace', contact_id: contactId ?? null, keyword, direction, offset, document_id: focused, exact_filename: exact }, 'file_workspace') })
  const contact = useQuery({ queryKey: ['contact', contactId], enabled: Boolean(contactId),
    queryFn: () => request({ action: 'get_contact', id: contactId! }, 'contact') })
  const upload = useMutation({ mutationFn: importCustomerDocuments, onMutate: () => setNotice(''), onSuccess: async count => {
    if (count === null) return
    setExact(false); setDirection('document'); setInput(''); setOffset(0); setSelection(''); setFocused(undefined)
    await cache.invalidateQueries({ queryKey: ['customer-files'] })
    setNotice(count > 0 ? `已导入 ${count} 个客户文件。` : '选中的文件已关联到这位客户。')
  } })
  const download = useMutation({ mutationFn: ({ id, name }: { id: string; name: string }) => exportCustomerDocument(id, name),
    onMutate: () => setNotice(''), onSuccess: saved => { if (saved) setNotice('客户文件已导出。') } })
  const allowAgent = useMutation({ mutationFn: async ({ contact, document }: { contact: string; document: string }) => {
    const asset = await mailCall({ action: 'customer_document_asset', contact_id: contact, document_id: document }, 'assets')
    await mailCall({ action: 'set_asset_access', id: asset.rows[0].id, allowed: true }, 'saved')
  }, onMutate: () => setNotice(''), onSuccess: async () => {
    await cache.invalidateQueries({ queryKey: ['mail-assets'] })
    setNotice('已允许本机 Agent 将该文件用于邮件附件。')
  } })
  const busy = upload.isPending || download.isPending || allowAgent.isPending
  const rows = query.data?.rows ?? []
  const file = selection ? rows.find(row => fileKey(row) === selection) : rows[0]
  useEffect(() => {
    if (!query.data || !restore.current || input !== deferred) return
    if (restore.current === selection && list.current) {
      const box = list.current.parentElement
      if (box) box.scrollTop = scroll.current
      const button = list.current.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')
      if (!orderView) {
        button?.focus({ preventScroll: true })
        button?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      }
    }
    restore.current = undefined
    setOrderView(undefined)
  }, [query.data, selection, orderView, input, deferred])
  function location(row: CustomerMailFile): FilePosition {
    return { contactId, keyword, offset, direction, focused, exact, selection: fileKey(row),
      orderFilters: filters?.document === row.document_id ? filters : undefined,
      scroll: list.current?.parentElement?.scrollTop, reference, expanded }
  }
  const position = file ? rows.indexOf(file) : -1
  const checks = reference ? rows.map(row => compareFile(reference.file, row)) : []
  const comparison = checks[position]
  function selectAt(index: number) {
    const row = rows[index]
    if (!row) return
    setSelection(fileKey(row))
    setNotice('')
    requestAnimationFrame(() => {
      const table = list.current
      const selected = table?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')
      const box = table?.parentElement
      if (box && selected) {
        const top = selected.getBoundingClientRect().top - box.getBoundingClientRect().top
        if (top < (table.tHead?.offsetHeight ?? 0) || top + selected.offsetHeight > box.clientHeight) {
          box.scrollTop += top - box.clientHeight / 2
        }
      }
    })
  }
  function compare(row: CustomerMailFile) {
    const value = filenameSearch(row.filename)
    setReference({ previous: location(row), file: row })
    scope(row.contact_id)
    setInput(value)
    setExact(value === row.filename && !!value.trim())
    if (value !== row.filename) setNotice('文件名超出搜索范围，已改用关键词查找。请核对完整名称。')
  }
  function resume() {
    if (!reference) return
    const prior = reference.previous
    restore.current = prior.selection
    scroll.current = prior.scroll ?? 0
    setContactId(prior.contactId)
    setFocused(prior.focused)
    setDirection(prior.direction)
    setExact(!!prior.exact)
    setFilters(prior.orderFilters)
    setInput(prior.keyword)
    setSelection(prior.selection)
    setOffset(prior.offset)
    setExpanded(!!prior.expanded)
    setReference(undefined)
    setNotice('')
  }
  function scope(id?: string) {
    setContactId(id)
    setExact(false)
    setFilters(undefined)
    setExpanded(false)
    setInput('')
    setDirection('')
    setFocused(undefined)
    setOffset(0)
    setSelection('')
    setNotice('')
  }
  function visit(row: CustomerMailFile) {
    if (row.origin === 'document') openContact(row.contact_id, location(row))
    else openMail(row, location(row))
  }
  return <section className="file-workspace" aria-label="客户文件与邮件附件">
    <div className="section-heading"><div><h2>客户文件与邮件附件</h2><p className="muted">{contact.data ? `${contact.data.record.input.display_name} · ` : ''}选择文件核对来源，按 Enter 打开所属客户或关联邮件。</p></div>
      <div className="row-actions">
        {contactId && <button type="button" className="button" disabled={busy} onClick={() => scope()}>全部客户</button>}
        {focused && <button type="button" className="button" onClick={() => scope(contactId)}><Paperclip aria-hidden="true" />查看客户全部文件</button>}
        {contactId ? <>
          <button className="button" onClick={() => openContact(contactId, file ? location(file) : { contactId, keyword, direction, offset, focused, selection, reference, expanded, exact, orderFilters: filters })}><UserRound aria-hidden="true" />返回客户</button>
          <button className="button primary" disabled={busy || !contact.data || contact.data.record.archived_at !== null} onClick={() => upload.mutate(contactId)}><Upload aria-hidden="true" />导入本地文件</button>
        </> : <FollowupCustomerPicker label="导入本地文件" title="选择文件所属客户" icon={Upload} disabled={busy} select={id => upload.mutate(id)} />}
      </div></div>
    {!focused && <div className="file-tools"><div className="account-settings-tabs" role="group" aria-label="文件来源">{directions.map(([value, label]) =>
      <button type="button" className="button" key={value} aria-pressed={direction === value} onClick={() => { setDirection(value); setOffset(0); setSelection('') }}>{label}</button>)}
    </div>
    <div className="sample-toolbar">
      <label className="followup-search"><Search aria-hidden="true" /><input type="search" aria-label="搜索客户附件" maxLength={320}
        placeholder="搜索文件名、客户或邮件主题" value={input} onChange={event => { setExact(false); setInput(event.target.value); setOffset(0); setSelection('') }} /></label>
    </div>
    <FollowupCustomerPicker label={contactId ? '切换客户' : '按客户查找'} title="选择文件所属客户" icon={UserRound} disabled={busy} primary={false} select={scope} />
    {(keyword || direction) && <button className="text-button" onClick={() => scope(contactId)}>清除筛选</button>}
    </div>}
    {reference && <div className="file-reference">
      <button type="button" className="button" onClick={resume} disabled={busy}><ArrowLeft />返回原文件</button>
      <div><small>对照基准 · {reference.file.contact_name}{exact && ' · 区分大小写'}</small><strong>{reference.file.filename}</strong></div>
      {filenameSearch(reference.file.filename) === reference.file.filename && !!reference.file.filename.trim() &&
        <div className="file-match-mode" role="group" aria-label="文件对照范围">
          {[true, false].map(value => <button key={String(value)} type="button" className="text-button"
            aria-pressed={exact === value} onClick={() => {
              setExact(value); setInput(value ? reference.file.filename : input); setOffset(0); setSelection('')
            }}>{value ? '完整同名' : '关键词'}</button>)}
        </div>}
      <span role="status" data-check={comparison?.state}>{comparison?.label}</span>
    </div>}
    {notice && <p className="review-notice" role="status">{notice}</p>}
    {(upload.isError || download.isError || allowAgent.isError || contact.isError) && <p className="alert error" role="alert">{mailError(upload.error ?? download.error ?? allowAgent.error ?? contact.error)}</p>}
    {query.isError && <p className="alert error" role="alert">{mailError(query.error)}</p>}
    {query.isPending && <Empty>正在读取附件…</Empty>}
    {query.data && <div className="sample-layout file-layout" data-selected={Boolean(file)}>
      <section className="panel sample-list"><div className="section-heading"><h3>{focused ? '定位文件' : '已关联文件'}</h3>
        <div className="file-list-actions"><small>本页 {rows.length} 件</small>
          {file && <button type="button" className="text-button" onClick={() => {
            detail.current?.focus({ preventScroll: true })
            detail.current?.scrollIntoView({ block: 'nearest' })
          }}>定位详情 ↓</button>}</div></div>
        {reference && rows.length > 0 && <nav className="file-check-jumps" aria-label="本页对照定位">
          <span>本页定位</span>
          {(['different', 'unknown', 'same'] as const).map(state => {
            const indices = checks.flatMap((check, index) => check.state === state ? [index] : [])
            const label = { different: '校验值不同', unknown: '缺少校验值', same: '校验值相同' }[state]
            return <button type="button" key={state} className="text-button" data-check={state}
              disabled={!indices.length} title={'定位本页下一件' + label + '的文件'}
              onClick={() => selectAt(indices.find(index => index > position) ?? indices[0])}>
              {label} <b>{indices.length}</b>
            </button>
          })}
        </nav>}
        {selection && !file && <p className="review-notice" role="status">原文件不在当前页，请重新选择。</p>}
        {rows.length ? <div className="table-wrap"><table ref={list} onKeyDown={previewKeys} aria-label="客户附件列表"><thead><tr><th>文件名</th><th>关联客户</th><th>来源</th><th>大小</th><th>记录时间</th></tr></thead>
          <tbody>{rows.map((row, index) => {
            const check = checks[index]
            return <tr key={fileKey(row)} data-selected={file === row}>
            <td><button type="button" data-preview="" className="text-button" aria-pressed={file === row}
              onClick={() => { setSelection(fileKey(row)); setNotice('') }} onDoubleClick={() => visit(row)}
              onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); visit(row) } }}>
              {row.content_type?.startsWith('image/') ? <Image aria-hidden="true" /> : <FileText aria-hidden="true" />}
              <span>{row.filename}
                {row.origin !== 'document' && <small>附件 {row.index + 1} · {row.subject || '无主题'}</small>}
                {check && <small className="file-verdict" data-check={check.state}>
                  {check.state === 'unknown' ? '缺少校验值' : check.label}
                  {row.sha256 && ' · ' + row.sha256.slice(0, 10) + '…'}</small>}
                <small className="file-compact">{row.contact_name} · {fileSize(row.size)} · {dateLabel(row.occurred_at)}</small></span>
            </button></td>
            <td>{row.contact_name}</td><td><span className="file-origin" data-origin={row.origin}>{originLabel(row.origin)}</span></td><td>{fileSize(row.size)}</td><td>{dateLabel(row.occurred_at)}</td>
          </tr>})}</tbody></table></div> : <Empty>当前没有符合条件的附件。</Empty>}
        <Pagination offset={offset} more={query.data.has_more} change={next => { setOffset(next); setSelection('') }} />
        {file?.document_id && <DocumentOrders key={file.document_id} contact={file.contact_id} documentId={file.document_id}
          filters={filters} change={setFilters} filename={file.filename} initial={orderView} expanded={expanded} toggle={() => setExpanded(!expanded)}
          open={view => openContact(file.contact_id, { ...location(file), orderView: view })} />}
      </section>
      {file && <aside className="panel file-detail" ref={detail} tabIndex={-1} aria-label="文件详情">
        <nav aria-label="本页文件切换" className="file-pager">
          <button type="button" className="text-button" onClick={() => list.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.focus()}>返回列表 ↑</button>
          <span role="status">本页 {position + 1} / {rows.length}</span>
          <button type="button" className="icon-control" aria-label="上一件文件" title="上一件文件" disabled={position <= 0} onClick={() => selectAt(position - 1)}><ChevronLeft /></button>
          <button type="button" className="icon-control" aria-label="下一件文件" title="下一件文件" disabled={position === rows.length - 1} onClick={() => selectAt(position + 1)}><ChevronRight /></button>
        </nav>
        <div className="file-heading">
          <span className="file-symbol">{file.content_type?.startsWith('image/') ? <Image aria-hidden="true" /> : <FileText aria-hidden="true" />}</span>
          <div><small>{originLabel(file.origin)}{file.origin !== 'document' && ' · 第 ' + (file.index + 1) + ' 件'} · {dateLabel(file.occurred_at)}</small><h3>{file.filename}</h3></div>
          <CopyFileValue key={fileKey(file)} value={file.filename} label="复制文件名" />
        </div>
        {reference && <FileEvidence base={reference.file} current={file} close={resume} closeLabel="回到原文件" />}
        <dl className="review-properties">
          <div><dt>关联客户</dt><dd><button type="button" className="text-button" onClick={() => openContact(file.contact_id, location(file))}>{file.contact_name}</button></dd></div>
          {!contactId && <div><dt>文件范围</dt><dd><button type="button" className="text-button" disabled={busy} onClick={() => scope(file.contact_id)}>查看该客户全部文件</button></dd></div>}
          {file.source && <div><dt>导入主体</dt><dd>{file.source === 'agent' ? file.created_by_name || 'Agent' : '工作台用户'}</dd></div>}
          {file.origin !== 'document' && <div><dt>邮件主题</dt><dd>{file.subject || '（无主题）'}</dd></div>}
          {file.content_type && <div><dt>文件类型</dt><dd>{file.content_type}</dd></div>}
          {file.size !== null && <div><dt>大小</dt><dd>{file.size.toLocaleString()} 字节</dd></div>}
          {file.sha256 && <div><dt>SHA-256</dt><dd><code>{file.sha256}</code><CopyFileValue key={file.sha256} value={file.sha256} label="复制校验值" /></dd></div>}
        </dl>
        {file.document_id && canPreview(file.content_type) &&
          <PhotoPreview key={file.document_id} id={file.document_id} mime={file.content_type} name={file.filename} />}
        <div className="file-actions">
        {file.document_id ? <>
          <button className="button primary" disabled={busy} onClick={() => download.mutate({ id: file.document_id!, name: file.filename })}>
            <Download aria-hidden="true" />另存文件</button>
          <button className="button" disabled={busy} onClick={() => allowAgent.mutate({ contact: file.contact_id, document: file.document_id! })}>
            <Paperclip aria-hidden="true" />允许 Agent 用于邮件</button>
        </> : <>
          <AttachmentActions key={fileKey(file)} source={file.origin === 'inbox' ? 'inbox' : 'outbound'}
            id={file.message_id} index={file.index} filename={file.filename} />
          <button className="button primary" onClick={() => visit(file)}><Mail aria-hidden="true" />打开关联邮件</button>
        </>}
        {!reference && <button type="button" className="button" disabled={busy} onClick={() => compare(file)}>
          <FolderSearch />按文件名查找往来</button>}
        </div>
      </aside>}
    </div>}
  </section>
}

function CopyFileValue({ value, label }: { value: string; label: string }) {
  const [message, setMessage] = useState('')
  return <span className="file-copy">
    <button type="button" aria-label={label} title={label} className="icon-control"
      onClick={() => void navigator.clipboard.writeText(value).then(() => setMessage('已复制'), () => setMessage('复制失败'))}>
      <Copy aria-hidden="true" /></button>
    <small role="status">{message}</small>
  </span>
}
