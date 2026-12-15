import { previewKeys } from '../ui/previewKeys'
import { useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { dateLabel, request, type ContactQuery } from '../crm/api'
import { Empty, Field, Pagination } from '../crm/components'
import type { Versions } from '../data/changeKeys'
import { Select } from '../ui/Select'
import { mailError } from './api'
import { inboxCall, useImapAccounts, type ExternalPurpose, type ExternalSent as SentRecord } from './inboxApi'

export function ExternalSent() {
  const accounts = useImapAccounts()
  const [selected, select] = useState('')
  const available = accounts.data?.rows.filter(account => account.host) ?? []
  const current = available.find(account => account.account_id === selected) ?? available[0]
  return <section className="panel review-detail external-workspace">
    <h2>外部已发送</h2>
    <p className="muted">从邮箱的已发送文件夹同步信头，用于核对开发记录和客户回复。</p>
    {accounts.isError && <Failure error={accounts.error} />}
    {accounts.isPending && <Empty>正在读取邮箱账户…</Empty>}
    {accounts.data && !current && <Empty>请先在「收件设置」配置 IMAP。</Empty>}
    {current && <>
      <Field label="邮箱账户"><Select value={current.account_id} onChange={event => select(event.target.value)}>
        {available.map(account => <option key={account.account_id} value={account.account_id}>{account.display_name} · {account.email_address}</option>)}
      </Select></Field>
      <SentAccount key={current.account_id} account={current.account_id} />
    </>}
  </section>
}

function SentAccount({ account }: { account: string }) {
  const cache = useQueryClient()
  const [folder, setFolder] = useState<string | null>(null)
  const [days, setDays] = useState<number | null>(null)
  const [offset, setOffset] = useState(0)
  const [selected, select] = useState('')
  const status = useQuery({ queryKey: ['external-sent-status', account], queryFn: () => inboxCall({ action: 'sent_status', account_id: account }, 'sent_status') })
  const config = status.data?.rows[0]
  const chosen = folder ?? config?.folder ?? ''
  const range = days ?? config?.history_days ?? 90
  const folders = useMutation({
    mutationFn: () => inboxCall({ action: 'list_sent_folders', account_id: account }, 'sent_folders'),
    onSuccess: result => { if (!chosen) setFolder(result.rows.find(item => item.recommended)?.name ?? '') },
  })
  const save = useMutation({
    mutationFn: () => inboxCall({ action: 'configure_sent', account_id: account, folder: chosen, history_days: range }, 'saved'),
    onSuccess: () => cache.invalidateQueries({ queryKey: ['external-sent-status', account] }),
  })
  const sync = useMutation({
    mutationFn: () => inboxCall({ action: 'sync_sent', account_id: account }, 'sync_started'),
    onSuccess: () => cache.invalidateQueries({ queryKey: ['external-sent-status', account] }),
  })
  const records = useQuery({ queryKey: ['external-sent', account, offset], enabled: !!config,
    queryFn: () => inboxCall({ action: 'list_external_sent', account_id: account, offset }, 'external_sent_rows') })
  const mail = records.data?.rows.find(record => record.id === selected)
  const running = config?.outcome === 'running'
  return <>
    <details className="external-config" key={config ? 'existing' : 'new'} open={!config}>
      <summary>同步设置{config && ' · ' + config.folder + ' · 回溯 ' + config.history_days + ' 天'}</summary>
    <form onSubmit={event => { event.preventDefault(); save.mutate() }}>
      <div className="form-grid">
        <Field label="已发送文件夹"><input value={chosen} onChange={event => setFolder(event.target.value)} required maxLength={512} /></Field>
        <Field label="回溯天数"><input type="number" value={range} onChange={event => setDays(Number(event.target.value))} required min={1} max={36500} /></Field>
        {folders.data && <Field label="邮箱中的文件夹"><Select value={folders.data.rows.some(row => row.name === chosen) ? chosen : ''}
          onChange={event => setFolder(event.target.value)}>
          <option value="">请选择</option>{folders.data.rows.map(row => <option key={row.name} value={row.name}>
            {row.name}{row.recommended ? ' · 已发送' : ''}
          </option>)}
        </Select></Field>}
      </div>
      <div className="form-footer">
        <button className="button" type="button" disabled={folders.isPending || running} onClick={() => folders.mutate()}>读取邮箱文件夹</button>
        <button className="button" type="submit" disabled={save.isPending || running}>保存同步设置</button>
      </div>
    </form>
    </details>
    {[folders.error, save.error, sync.error, status.error, records.error].filter(Boolean).map((error, index) => <Failure key={index} error={error} />)}
    {config && <div className="external-status"><p role="status" className="muted">已保存范围从 {dateLabel(config.coverage_start)} 起
      {config.last_sync ? ' · 上次同步 ' + dateLabel(config.last_sync) : ''} · {
        running ? '同步中' : config.complete ? '此范围已同步' : config.outcome === 'more_available' ? '此范围还有邮件' : config.outcome ? mailError(config.outcome) : '等待同步'
      }</p>
        <button className="button primary" type="button" disabled={sync.isPending || running}
          onClick={() => sync.mutate()}>{config.outcome === 'more_available' ? '继续同步下一批' : '同步已发送'}</button>
    </div>}
    {records.data && records.data.rows.length === 0 && <Empty>此页暂无外部发件记录。</Empty>}
    {config && records.isPending && <Empty>正在读取外部发件记录…</Empty>}
    {records.data && <div className="external-results" data-open={!!mail}>
      <div>
        <div className="external-list" onKeyDown={previewKeys}>
          {records.data.rows.map(row => <button key={row.id} type="button" data-preview="" aria-pressed={selected === row.id} onClick={() => select(row.id)}>
            <span><strong>{row.subject || '（无主题）'}</strong><time>{dateLabel(row.sent_at)}</time></span>
            <small>{row.recipients.map(item => item.address).join('、') || '无可识别收件人'}</small>
            <small>{row.original_saved ? '已存原件' : '仅信头'}{!row.trusted && ' · 身份待核实'}
              {row.conflict && ' · 标识冲突'}{row.recipients.some(item => item.purpose === 'unknown') && ' · 用途待核对'}</small>
          </button>)}
        </div>
        <Pagination offset={offset} more={records.data.has_more} change={next => { setOffset(next); select('') }} />
      </div>
      {mail && <SentDetail key={mail.id} initial={mail} close={() => select('')} />}
    </div>}
  </>
}

function SentDetail({ initial, close }: { initial: SentRecord; close: () => void }) {
  const cache = useQueryClient()
  const [text, setText] = useState<string | null>(null)
  const [next, setNext] = useState<number | null>(null)
  const detail = useQuery({ queryKey: ['external-sent-detail', initial.id], queryFn: () => inboxCall({ action: 'external_sent_detail', id: initial.id }, 'external_sent') })
  const record = detail.data?.record ?? initial
  const download = useMutation({ mutationFn: () => inboxCall({ action: 'download_external_sent', id: initial.id }, 'saved'),
    onSuccess: () => cache.invalidateQueries({ queryKey: ['external-sent-detail', initial.id] }) })
  const body = useMutation({ mutationFn: (offset: number) => inboxCall({ action: 'read_external_sent_body', id: initial.id, offset }, 'body'),
    onSuccess: (result, offset) => { setText(previous => offset ? (previous ?? '') + result.text : result.text); setNext(result.next_offset) } })
  const exportMail = useMutation({ mutationFn: async () => {
    const destination = await invoke<string | null>('choose_export_path', { filename: '外部已发送邮件.eml' })
    if (destination) return inboxCall({ action: 'export_external_sent', id: initial.id, destination }, 'saved')
  } })
  return <section className="reply-match-guidance">
    <div className="section-heading"><h3>{record.subject || '（无主题）'}</h3>
      <button className="text-button" type="button" onClick={close}>收起详情</button></div><p>{record.sender || '发件人无法识别'} · {dateLabel(record.sent_at)}（{record.sent_at_source === 'header' ? '邮件头日期' : '邮箱存档日期'}） · {record.original_saved ? '本地原件已保存' : '本地已保留邮件信头'}</p>
    {!record.trusted && <p className="muted">信头不完整或发件人未核实，此记录仅供人工核对。</p>}
    {record.conflict && <p className="alert warning">同一邮件标识有多个信头版本，请结合原文核实。</p>}
    <div className="row-actions">
      {record.original_saved
        ? <><button type="button" className="button" disabled={body.isPending} onClick={() => body.mutate(0)}>读取原文</button>
          <button type="button" className="button" disabled={exportMail.isPending} onClick={() => exportMail.mutate()}>另存原始邮件及附件</button></>
        : <button type="button" className="button" disabled={download.isPending} onClick={() => download.mutate()}>保存邮箱原件</button>}
    </div>
    {[detail.error, download.error, body.error, exportMail.error].filter(Boolean).map((error, index) => <Failure key={index} error={error} />)}
    {exportMail.data && <p role="status">已另存原始邮件。</p>}
    {text !== null && <p className="mail-body">{text || '没有可显示的纯文本正文。'}</p>}
    {next !== null && <button type="button" className="button" disabled={body.isPending} onClick={() => body.mutate(next)}>继续读取原文</button>}
    {record.recipients.map(item => <Purpose key={item.address + ':' + item.revision} id={record.id} item={item} conflict={record.conflict} />)}
  </section>
}

function Purpose({ id, item, conflict }: { id: string; item: SentRecord['recipients'][number]; conflict: boolean }) {
  const cache = useQueryClient()
  const [purpose, setPurpose] = useState(item.purpose)
  const [contact, setContact] = useState(item.contact_id ?? '')
  const initialResolution = item.is_duplicate ? 'duplicate' : item.conflict_reviewed ? 'unique' : 'unresolved'
  const [resolution, setResolution] = useState<'unresolved' | 'unique' | 'duplicate'>(initialResolution)
  const [lookup, setLookup] = useState(false)
  const versions = useQuery({ queryKey: ['core-changes'], queryFn: () => invoke<Versions>('core_changes') })
  const query: ContactQuery = { keyword: item.address, quick_view: '', country: '', stage: '', level: '', customer_type: '', source: '', archive: 'active', sort: 'name', offset: 0 }
  const customers = useQuery({ queryKey: ['contacts', query], enabled: lookup,
    queryFn: () => request({ action: 'list_contacts', query }, 'contacts') })
  const save = useMutation({ mutationFn: () => inboxCall({ action: 'set_external_purpose',
    target: { id, recipient: item.address, epoch: versions.data!.epoch, revision: item.revision }, purpose, contact_id: contact || null,
    conflict_resolution: conflict ? resolution : undefined }, 'saved'),
    onSuccess: () => Promise.all(['external-sent-detail', 'external-sent', 'mail-discovery'].map(key => cache.invalidateQueries({ queryKey: [key] }))) })
  return <div className="inline-form">
    <strong>{item.address}</strong>
    <div className="form-grid">
      <Field label="已发邮件用途"><Select value={purpose} onChange={event => setPurpose(event.target.value as ExternalPurpose)}>
        <option value="unknown">用途待核对</option><option value="outreach">开发邮件</option><option value="business">普通业务邮件</option>
      </Select></Field>
      {conflict && <Field label="邮件标识冲突"><Select value={resolution} onChange={event => setResolution(event.target.value as typeof resolution)}>
        <option value="unresolved">仍待核对</option><option value="unique">确认是独立邮件</option><option value="duplicate">确认是重复副本</option>
      </Select></Field>}
      {lookup && <Field label="关联客户"><Select value={contact} onChange={event => setContact(event.target.value)}>
        <option value="">暂不关联</option>{customers.data?.rows.map(row => <option key={row.id} value={row.id}>{row.display_name} {row.company_name}</option>)}
      </Select></Field>}
    </div>
    <div className="form-footer">
      {!lookup && <button type="button" className="button" onClick={() => setLookup(true)}>{contact ? '更改客户关联' : '查找此邮箱的客户'}</button>}
      <button type="button" className="button primary" disabled={!versions.data || save.isPending || (purpose === item.purpose && contact === (item.contact_id ?? '') && resolution === initialResolution)}
        onClick={() => save.mutate()}>确认用途</button>
    </div>
    {(save.isError || customers.isError) && <Failure error={save.error ?? customers.error} />}
  </div>
}

function Failure({ error }: { error: unknown }) {
  return <p role="alert" className="alert error">{mailError(error)}</p>
}
