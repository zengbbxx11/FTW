import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, Columns2, Paperclip, X } from 'lucide-react'
import { DraftBody } from './DraftBody'
import './mail-comparison.css'

type FileInfo = string | { filename: string; size: number; sha256: string }
type Props = {
  sequence?: { id: string; position: number; count: number; step: (direction: number) => void }
  subject: string; sender: string; recipient?: string; body: string; label: string
  files: FileInfo[]; locate?: (index: number) => void; editBody?: () => void
}

export function locateAttachment(heading: HTMLHeadingElement | null, index: number) {
  const row = heading?.closest('.mail-attachments')?.querySelectorAll<HTMLElement>('.attachment-register li')[index]
  row?.focus({ preventScroll: true })
  row?.scrollIntoView({ block: 'center', inline: 'nearest' })
}

export function MailComparison(props: Props) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  function close(next?: () => void) {
    setOpen(false)
    requestAnimationFrame(() => {
      if (next) next()
      else trigger.current?.focus({ preventScroll: true })
    })
  }
  return <>
    <button type="button" className="text-button compare-mail" aria-haspopup="dialog" ref={trigger} onClick={() => setOpen(true)}>
      <Columns2 aria-hidden="true" />{props.sequence ? '连续对照' : '对照阅读'}
    </button>
    {open && createPortal(<ComparisonDialog {...props} close={close} />, document.body)}
  </>
}

function ComparisonDialog({ sequence, subject, sender, recipient, body, label, files, locate, editBody, close }: Props & {
  close: (next?: () => void) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [search, setSearch] = useState({ id: sequence?.id, value: '' })
  const filter = search.id === sequence?.id ? search.value : ''
  function move(direction: number) {
    if (!sequence || sequence.position + direction < 0 || sequence.position + direction >= sequence.count) return
    setSearch({ id: undefined, value: '' })
    sequence.step(direction)
  }
  const [details, setDetails] = useState(true)
  const [large, setLarge] = useState(false)
  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [])
  useLayoutEffect(() => {
    dialog.current?.querySelector<HTMLElement>('.mail-body')?.focus({ preventScroll: true })
  }, [sequence?.id])
  const names = files.map(file => typeof file === 'string' ? file : file.filename)
  const counts = new Map<string, number>()
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1)
  const matches = names.flatMap((name, index) => name.toLowerCase().includes(filter.trim().toLowerCase()) ? [index] : [])
  return <dialog ref={dialog} className="mail-comparison" aria-label="邮件对照阅读" data-large={large}
    onCancel={e => { e.preventDefault(); close() }}
    onKeyDown={e => {
      if (sequence && e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.nativeEvent.isComposing &&
        (e.key === 'ArrowUp' || e.key === 'ArrowDown') && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault()
        e.stopPropagation()
        if (!e.repeat) move(e.key === 'ArrowUp' ? -1 : 1)
        return
      }
      if (e.ctrlKey && !e.altKey && !e.shiftKey && !e.nativeEvent.isComposing && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        e.stopPropagation()
        const input = dialog.current?.querySelector<HTMLInputElement>('.draft-find input')
        if (input) { input.focus(); input.select() }
        else dialog.current?.querySelector<HTMLButtonElement>('.draft-find button')?.click()
      }
    }}>
    <header>
      <div><small>{label}</small><h2>{subject || '无主题'}</h2></div>
      <button className="icon-control" type="button" aria-label="关闭对照阅读" onClick={() => close()}><X /></button>
    </header>
    {sequence && <nav aria-label="本页会话连续对照" className="comparison-sequence">
      <button type="button" title="上一封 · Alt+↑" aria-label="对照上一封" disabled={sequence.position === 0} onClick={() => move(-1)}><ChevronLeft /></button>
      <span role="status">本页会话 {sequence.position + 1} / {sequence.count}</span>
      <button type="button" title="下一封 · Alt+↓" aria-label="对照下一封" disabled={sequence.position + 1 === sequence.count} onClick={() => move(1)}><ChevronRight /></button>
      <small>Alt + ↑ ↓ 切换</small>
    </nav>}
    <div key={sequence?.id} className="comparison-panes" data-details={details}>
      <DraftBody body={body || '没有可显示的纯文本内容。'} label="邮件文本" />
      <aside hidden={!details} aria-label="收发信息与附件">
        <dl>
          <div><dt>发件人</dt><dd>{sender || '未选择'}</dd></div>
          {recipient !== undefined && <div><dt>收件人</dt><dd>{recipient || '未选择'}</dd></div>}
        </dl>
        <div className="comparison-files"><h3><Paperclip aria-hidden="true" />附件 · {files.length}</h3>
        {files.length > 1 && <input type="search" aria-label="对照查找附件" placeholder="文件名或扩展名" value={filter} onChange={e => setSearch({ id: sequence?.id, value: e.target.value })} />}
        </div>
        {!!files.length && !matches.length && <p role="status">没有匹配的附件。</p>}
        <ol>{matches.map(index => {
          const file = files[index]
          const name = names[index]
          return <li key={index}>
            <span>{String(index + 1).padStart(2, '0')}</span>
            <div className="comparison-file"><strong>{name}</strong>
              {(counts.get(name) ?? 0) > 1 && <small>同名文件</small>}
              {typeof file !== 'string' && <>
                <small>{file.size.toLocaleString()} 字节</small>
                <details><summary>SHA-256</summary><code>{file.sha256}</code></details>
              </>}
              {locate && <button type="button" className="text-button" aria-label={'定位原附件 ' + (index + 1)}
                onClick={() => close(() => locate(index))}>定位原附件 ↗</button>}
            </div>
          </li>
        })}</ol>
      </aside>
    </div>
    <footer>
      <button type="button" className="button" aria-pressed={large} onClick={() => setLarge(!large)}>放大正文</button>
      <button type="button" className="button" aria-expanded={details} onClick={() => setDetails(!details)}>{details ? '收起信息' : '收发与附件'}</button>
      <small>Ctrl+F 查找正文 · Esc 返回</small>
      {editBody && <button type="button" className="text-button" onClick={() => close(editBody)}>继续写信</button>}
      <button type="button" className="button" onClick={() => close()}>{sequence ? '返回会话' : '返回原位'}</button>
    </footer>
  </dialog>
}
