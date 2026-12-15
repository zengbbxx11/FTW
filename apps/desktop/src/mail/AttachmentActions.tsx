import { useEffect, useRef, useState, type RefObject, type ReactNode } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { useMutation } from '@tanstack/react-query'
import { ArrowUp, Download, Mail, Paperclip, UserRound } from 'lucide-react'
import { fileNote } from './useDraftAttachments'
import { mailError } from './api'

export type AttachmentLocation = { index: number; filename?: string; contactId?: string }
export type AttachmentContext = {
  contactId: string | null; party: string; subject: string; inspect?: () => void; browse?: () => void
}

export function sourceFilename(target: AttachmentLocation | undefined, contact: string | null, names: string[]) {
  if (!target || (target.contactId !== undefined && target.contactId !== contact)) return
  const name = names[target.index]
  if (name && (!target.filename || target.filename === name)) return name
}

type DraftFile = { filename: string; size: number; sha256: string }
type AttachmentSet = { source: 'inbox'; files: string[]; complete: boolean } | { source: 'outbound'; files: DraftFile[] }

export function AttachmentList(props: AttachmentSet & {
  id: string; target?: AttachmentLocation; context?: AttachmentContext; heading: RefObject<HTMLHeadingElement | null>
  back: () => void; backLabel: string
}) {
  const { files, source, id, target, context, heading } = props
  const [text, setText] = useState('')
  const search = useRef<HTMLInputElement>(null)
  const term = text.trim().toLowerCase()
  const list = useRef<HTMLUListElement>(null)
  const names = files.map(file => typeof file === 'string' ? file : file.filename)
  const matches = names.flatMap((name, i) => term && name.toLowerCase().includes(term) ? [i] : [])
  const duplicates = new Set<string>()
  const seen = new Set<string>()
  for (const name of names) {
    if (seen.has(name)) duplicates.add(name)
    seen.add(name)
  }
  function locate(index: number) {
    const row = list.current?.children[index]
    if (row instanceof HTMLElement) {
      row.focus({ preventScroll: true })
      row.scrollIntoView({ block: 'center', inline: 'nearest' })
    }
  }
  const linked = target && context && sourceFilename(target, context.contactId, names)
  return <>
    {target && !linked && <p className="alert warning" role="status">无法核对原客户或附件，请检查邮件关联和文件列表。</p>}
    {files.length > 0 && <div className="mail-attachments">
      {linked && <div className="attachment-context" role="group" aria-label="附件所属邮件">
        <div><small>{source === 'inbox' ? '来自' : '发往'} · {context.party}</small>
          <strong>{context.subject || '（无主题）'}</strong></div>
        {context.inspect && <button type="button" className="button" onClick={context.inspect}><UserRound aria-hidden="true" />查看客户</button>}
        {context.browse && <button type="button" className="button" onClick={context.browse}><Mail aria-hidden="true" />查看往来</button>}
      </div>}
      <div className="attachment-tools">
        <h3 ref={heading} tabIndex={-1}><Paperclip aria-hidden="true" />附件（{files.length}）</h3>
        {linked && <button className="text-button" type="button" onClick={() => locate(target.index)}>来源附件 · {target.index + 1}</button>}
        <button className="text-button" type="button" onClick={props.back}><ArrowUp />{props.backLabel}</button>
      </div>
      {files.length > 1 && <div className="attachment-find">
        <input ref={search} type="search" aria-label="查找此邮件附件" placeholder="查找文件名或扩展名" value={text} onChange={event => setText(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing && matches.length) {
              event.preventDefault()
              locate(event.shiftKey ? matches[matches.length - 1] : matches[0])
            }
          }} />
        <small role="status">{term ? '匹配 ' + matches.length + ' / ' + files.length : '按原邮件顺序'}</small>
        {matches.map(i => <button key={i} type="button" title={names[i]} aria-label={'定位第 ' + (i + 1) + ' 件附件'}
          onClick={() => locate(i)}>{String(i + 1).padStart(2, '0')}</button>)}
      </div>}
      {props.source === 'inbox' && !props.complete && <small>读取完整邮件后可以另存附件。</small>}
      <ul ref={list} className="attachment-register" onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return
        const row = event.target as HTMLElement
        if (row.parentElement !== list.current) return
        if (event.key === 'Escape' && search.current) {
          event.preventDefault()
          event.stopPropagation()
          search.current.focus()
          return
        }
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
        const indices = term ? matches : names.map((_, i) => i)
        const position = indices.indexOf(Array.from(event.currentTarget.children).indexOf(row))
        if (position < 0) return
        event.preventDefault()
        const next = indices[position + (event.key === 'ArrowDown' ? 1 : -1)]
        if (next !== undefined) locate(next)
        else if (event.key === 'ArrowUp') search.current?.focus()
      }}>{files.map((file, index) => {
        const filename = names[index]
        return <AttachmentRow key={JSON.stringify([id, index, filename, typeof file === 'string' ? null : file.sha256])}
          active={linked !== undefined && target?.index === index} match={matches.includes(index)}>
          <span className="attachment-number">{String(index + 1).padStart(2, '0')}</span>
          <div className="draft-file"><strong>{filename}</strong>
            {linked && target.index === index && <small className="attachment-location">已定位</small>}
            {props.source === 'inbox' ? duplicates.has(filename) && <small>同名文件</small>
              : fileNote(props.files, index) && <small className="attachment-flag">{fileNote(props.files, index)}</small>}
            {typeof file !== 'string' && <><span>{file.size.toLocaleString()} 字节</span>
              <details><summary>SHA-256 校验值</summary><code>{file.sha256}</code></details></>}
          </div>
          {(props.source === 'outbound' || props.complete) && <AttachmentActions source={source} id={id} index={index} filename={filename} />}
        </AttachmentRow>
      })}</ul>
    </div>}
  </>
}

function AttachmentRow({ active, match, children }: { active: boolean; match: boolean; children: ReactNode }) {
  const row = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (!active) return
    const frame = requestAnimationFrame(() => {
      row.current?.focus({ preventScroll: true })
      row.current?.scrollIntoView({ block: 'center', inline: 'nearest' })
    })
    return () => cancelAnimationFrame(frame)
  }, [active])
  return <li ref={row} tabIndex={-1} data-match={match || undefined} data-located={active || undefined}>
    {children}
  </li>
}

export function AttachmentActions({ source, id, index, filename }: {
  source: 'inbox' | 'outbound'; id: string; index: number; filename: string
}) {
  const save = useMutation({
    mutationFn: () => invoke<boolean>(source === 'inbox' ? 'save_inbox_attachment' : 'save_outbound_attachment', { id, index, filename }),
  })
  return <div>
    <button type="button" className="button" disabled={save.isPending} onClick={() => save.mutate()}>
      <Download aria-hidden="true" />另存附件
    </button>
    {save.data && <small role="status">附件已保存</small>}
    {save.isError && <p className="alert error" role="alert">{mailError(save.error)}</p>}
  </div>
}
