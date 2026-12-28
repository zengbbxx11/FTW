import { Archive, CircleAlert, CircleCheck, CircleHelp, Clock, FilePenLine, LoaderCircle, Search, Send } from 'lucide-react'
import { dateLabel } from '../crm/api'
import { states, type DraftRow } from './api'

const stateIcons = {
  draft: FilePenLine, pending_approval: Clock, approved: CircleCheck, queued: Clock, sending: LoaderCircle,
  smtp_accepted: Send, failed: CircleAlert, delivery_unknown: CircleHelp,
}

export function MailStatus({ row, bounced = false }: { row: DraftRow; bounced?: boolean }) {
  const returned = row.state === 'draft' && row.manual_review_required
  bounced = row.bounced ?? bounced
  const Icon = bounced || row.trashed_at ? Archive : row.approval_expired ? Clock : stateIcons[row.state]
  return <span className="mail-status" data-status={bounced ? 'bounced' : row.trashed_at ? 'trashed' : returned ? 'returned' : row.approval_expired ? 'expired' : row.state}>
    <Icon aria-hidden="true" />{bounced ? '已退信' : row.trashed_at ? '回收站' : returned ? '已退回' : row.approval_expired ? '批准已过期' : states[row.state]}{row.handled_at ? " · 已处理" : ""}
  </span>
}

export function MailTime({ epoch }: { epoch: number }) {
  const date = new Date(epoch * 1000)
  const today = new Date()
  const two = (n: number) => String(n).padStart(2, '0')
  const day = two(date.getMonth() + 1) + '-' + two(date.getDate())
  const full = dateLabel(epoch)
  return <time title={full} aria-label={full} dateTime={date.toISOString()}>
    {date.toDateString() === today.toDateString() ? two(date.getHours()) + ':' + two(date.getMinutes())
      : date.getFullYear() === today.getFullYear() ? day : date.getFullYear() + '-' + day}
  </time>
}

export function MailSearch({ label, value, change }: { label: string; value: string; change: (value: string) => void }) {
  return <label className="mail-search">
    <Search aria-hidden="true" />
    <input type="search" maxLength={100} aria-label={label} placeholder={label} value={value} onChange={event => change(event.target.value)}
      onKeyDown={event => {
        if (event.key === 'Escape' && value && !event.nativeEvent.isComposing) {
          event.preventDefault()
          event.stopPropagation()
          change('')
        }
      }} />
    {!value && <kbd aria-hidden="true" title="列表或阅读区按 / 搜索，Esc 清空">/</kbd>}
  </label>
}
