import { useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Mail, Paperclip, Quote } from 'lucide-react'
import { dateLabel } from '../crm/api'
import { BodyReader } from './Inbox'
import { inboxCall, type InboxMessage } from './inboxApi'
import { mailError } from './api'

type QuoteAction = (selection: string) => void

function QuoteText({ text, label, insert }: { text: string; label: string; insert: QuoteAction }) {
  const field = useRef<HTMLTextAreaElement>(null)
  const [length, setLength] = useState(0)
  if (!text) return <p>没有可引用的纯文本。</p>
  function selection() {
    const area = field.current
    return area ? area.value.slice(area.selectionStart, area.selectionEnd) : ''
  }
  return <div className="quote-text">
    <textarea ref={field} rows={6} aria-label={label} readOnly value={text}
      onSelect={() => setLength(selection().trim().length)} />
    <div><small aria-live="polite">{length ? '选中 ' + length + ' 字符' : '选取原信文字后引用'}</small>
      <button type="button" className="text-button" disabled={!length} onClick={() => {
        const value = selection()
        if (value.trim()) insert(value)
      }}><Quote aria-hidden="true" />引用选段</button>
    </div>
  </div>
}

export function ReplyReference({ reply, messageId, contactId, insert }: {
  reply?: InboxMessage; messageId?: string; contactId: string; insert: QuoteAction
}) {
  const [requested, setRequested] = useState(false)
  const original = useQuery({
    queryKey: ['inbox-record', messageId], enabled: requested && !!messageId && !reply,
    queryFn: () => inboxCall({ action: 'get', id: messageId! }, 'message'),
  })
  if (!reply && !messageId) return null
  const message = reply ?? (requested ? original.data?.record : undefined)
  return <section className="reply-source">
    <h3><Mail aria-hidden="true" />正在回复的来信</h3>
    {!reply && !requested && <button type="button" className="button" onClick={() => setRequested(true)}>查看原信</button>}
    {requested && original.isPending && <p role="status">正在读取来信…</p>}
    {requested && original.isError && <p role="alert">{mailError(original.error)}</p>}
    {message && (message.contact_id !== contactId || !message.received
      ? <p role="status">原信关联已变化，请先核对客户与邮件。</p>
      : <>
        <strong>{message.subject || '无主题'}</strong>
        <p>{message.sender} · {dateLabel(message.received_at)}</p>
        <QuoteText text={message.body} label="原信摘要" insert={insert} />
        {message.body_complete ? <BodyReader id={message.id} renderText={text =>
          <QuoteText text={text} label="原信正文当前段" insert={insert} />} />
          : <p>仅显示已取得的摘要，可回到来信下载完整邮件。</p>}
        {message.attachments.length > 0 && <details>
          <summary>原信附件 · {message.attachments.length} 件，未自动附加</summary>
          <ul>{message.attachments.map((name, index) => <li key={index}><Paperclip aria-hidden="true" />{name}</li>)}</ul>
        </details>}
      </>)}
  </section>
}
