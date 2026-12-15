import { useRef, useState } from 'react'
import { History, Undo2 } from 'lucide-react'
import { dateLabel, sourceLabel } from '../crm/api'
import { mailPurposes, type Draft, type DraftEvent } from './api'
import { fileNote, fileNumber, type FileInfo } from './useDraftAttachments'
import './draft-review.css'

const actions: Record<DraftEvent['operation'], string> = {
  create: '起草', edit: '保存修订', attach_assets: '调整附件', request_approval: '提交审核',
  reject: '驳回', approve: '批准', trash: '移入回收站', restore: '恢复草稿', enqueue: '加入发件队列',
}

export function origin(record: Draft) {
  return record.source === 'agent' ? (record.agent_name || 'Agent') + ' 起草' : sourceLabel(record.source) + '起草'
}

function ReturnNote({ record }: { record: Draft }) {
  const current = record.state === 'draft' && !record.trashed_at
  return <div className="draft-return-note">
    <div><Undo2 aria-hidden="true" /><strong>{current ? '待重新审核' : '上次驳回'}</strong>
      {record.rejected_revision != null && <span>驳回修订 {record.rejected_revision}</span>}
      {record.rejected_at != null && <time>{dateLabel(record.rejected_at)}</time>}
    </div>
    <p>{record.rejection_reason || '未填写驳回说明'}</p>
  </div>
}

export function DraftReview({ record, editing = false }: { record: Draft; editing?: boolean }) {
  const events = record.recent_events ?? []
  const latest = events[0]
  if (!latest && !record.manual_review_required && !editing) return null
  return <section className="draft-review" aria-label="草稿协作记录">
    {record.manual_review_required && <ReturnNote record={record} />}
    {latest ? <details onToggle={event => {
      if (event.currentTarget.open) event.currentTarget.scrollIntoView({ block: 'center', inline: 'nearest' })
    }}>
      <summary><History aria-hidden="true" />
        <span>{editing ? origin(record) + ' · 修订 ' + record.revision : '最近操作'}</span>
        <strong>{sourceLabel(latest.source)} · {actions[latest.operation]}</strong>
        <span>最近 {events.length} 条</span>
      </summary>
      <ol aria-label="最近操作，最多六条">{events.map((event, i) =>
        <li key={i} data-source={event.source}>
          <time>{dateLabel(event.created_at)}</time>
          <span>{sourceLabel(event.source)}</span><strong>{actions[event.operation]}</strong>
        </li>)}</ol>
    </details> : <span>{origin(record)} · 修订 {record.revision}</span>}
  </section>
}

function manifest(files: FileInfo[]) {
  return files.map((file, i) => fileNumber(i) + '  ' + file.filename + ' · ' + file.size.toLocaleString() +
    ' B · ' + (file.sha256.slice(0, 12) || '无校验值')).join('\n')
}

export type DraftChange = [label: string, before: string, after: string]
export function DraftChanges({ revision, changes }: { revision: number; changes: DraftChange[] }) {
  if (!changes.length) return null
  return <details className="draft-delta">
    <summary>本次修改 · {changes.map(([name]) => name).join('、')}</summary>
    {changes.map(([label, before, after]) => <div key={label}>
      <strong>{label}</strong>
      <div><small>编辑前 · 修订 {revision}</small><p>{before || '空'}</p></div>
      <div><small>当前输入 · 未保存</small><p>{after || '空'}</p></div>
    </div>)}
  </details>
}

export function attachmentChange(before: FileInfo[], after: FileInfo[]): DraftChange {
  return ['附件', manifest(before), manifest(after)]
}

export function Resubmit({ record, disabled, submit, edit }: {
  record: Draft; disabled: boolean; submit: () => void; edit: () => void
}) {
  const [open, setOpen] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  return <>
    <button type="button" className="button primary" disabled={disabled} aria-haspopup="dialog"
      onClick={() => { setOpen(true); dialog.current?.showModal() }}>重新提交审核</button>
    <dialog ref={dialog} className="draft-resubmit" aria-label="重新提交前核对" onClose={() => setOpen(false)}>{open && <>
      <header><strong>重新提交前核对</strong><span>修订 {record.revision} · {origin(record)}</span></header>
      <div className="resubmit-scroll">
        <ReturnNote record={record} />
        <dl>
          <div><dt>发件人</dt><dd>{record.sender}</dd></div>
          <div><dt>收件人</dt><dd>{record.recipient}</dd></div>
          <div><dt>用途</dt><dd>{record.business_purpose ? mailPurposes[record.business_purpose] : '未标注'}</dd></div>
          <div><dt>附件</dt><dd>{!record.attachments.length && '无附件'}
            {record.attachments.map((file, i) => <div key={i}>
              {fileNumber(i)} · {file.filename} · {file.size.toLocaleString()} B
              {fileNote(record.attachments, i) && <strong> · {fileNote(record.attachments, i)}</strong>}
            </div>)}</dd></div>
        </dl>
        <h3>{record.subject}</h3>
        <p>{record.body}</p>
      </div>
      <footer>
        <small>提交后等待人工批准，不会发送邮件。</small>
        <button type="button" className="button" onClick={() => dialog.current?.close()}>取消</button>
        <button type="button" className="button" disabled={disabled} onClick={() => { dialog.current?.close(); edit() }}>继续修改</button>
        <button type="button" className="button primary" disabled={disabled}
          onClick={() => { dialog.current?.close(); submit() }}>确认提交修订 {record.revision}</button>
      </footer>
    </>}</dialog>
  </>
}
