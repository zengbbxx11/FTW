import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, Ban, Bot, Check, CircleCheck, ClipboardCheck, FileUp, LockKeyhole, Mail, ShieldCheck } from 'lucide-react'
import { usePendingEdit } from '../ui/LeaveGuard'
import { Field } from '../crm/components'
import { AutomationPanel } from './Automation'
import type { AccountLimitChange, SendQuota } from './api'
import { chooseMailAssets, mailCall, mailError, mailPurposes as purposes, type Account, type AgentMailPolicy, type MailCommand, type RegisteredAgent } from './api'

type SettingsCommand = Extract<MailCommand, {
  action: 'set_agent_mail_policy' | 'revoke_mail_agent' | 'set_asset_access' | 'set_agent_paused'
}>

export function AgentMail({ manageSuppression, showRecords }: { manageSuppression: () => void; showRecords: () => void }) {
  const [policyNotice, setPolicyNotice] = useState('')
  const cache = useQueryClient()
  const settings = useQuery({
    queryKey: ['agent-mail-settings'],
    refetchInterval: 30_000,
    queryFn: () => mailCall({ action: 'agent_mail_settings' }, 'agent_mail_settings'),
  })
  const accounts = useQuery({ queryKey: ['mail-accounts'], queryFn: () => mailCall({ action: 'list_accounts' }, 'accounts') })
  const assets = useQuery({ queryKey: ['mail-assets'], queryFn: () => mailCall({ action: 'list_assets' }, 'assets') })
  const importFiles = useMutation({
    mutationFn: chooseMailAssets,
    onSuccess: () => cache.invalidateQueries({ queryKey: ['mail-assets'] }),
  })
  const change = useMutation({
    mutationFn: (command: SettingsCommand) => mailCall(command, 'saved'),
    onMutate: () => setPolicyNotice(''),
    onSuccess: async (_, command) => {
      if (command.action === 'set_agent_mail_policy') setPolicyNotice('发送权限已保存并生效。')
      if (command.action === 'set_agent_paused') setPolicyNotice(command.paused ? 'Agent 已暂停。' : 'Agent 已恢复。')
      await Promise.all([cache.invalidateQueries({ queryKey: ['agent-mail-settings'] }),
        command.action === 'set_agent_mail_policy' && command.account_limits.length > 0 && cache.invalidateQueries({ queryKey: ['mail-accounts'] }),
        cache.invalidateQueries({ queryKey: ['mail-assets'] })])
    },
  })
  const current = settings.data

  return <div className="agent-settings">
    {(settings.isError || change.isError || accounts.isError) &&
      <p className="alert error" role="alert">{mailError(settings.error ?? change.error ?? accounts.error)}</p>}
    {policyNotice && <p className="agent-policy-notice" role="status"><CircleCheck aria-hidden="true" />{policyNotice}</p>}
    <AutomationPanel />
    <div className="agent-settings-layout">
      {current && accounts.data ? <PolicyEditor key={current.policy.revision} policy={current.policy} accounts={accounts.data.rows}
        agents={current.agents.filter(agent => !agent.revoked)}
        available={current.automatic_available} busy={change.isPending}
        quotas={current.quotas ?? []}
        save={(policy, agent_ids, account_limits, done) => change.mutate({ action: 'set_agent_mail_policy', policy, agent_ids, account_limits }, { onSuccess: done })} />
        : settings.isPending || accounts.isPending ? <section className="panel">正在读取发信权限…</section> : null}
      <aside className="agent-rules" aria-label="发信规则与记录">
        <section className="panel">
          <h2><ShieldCheck aria-hidden="true" />Core 发信规则</h2>
          <ul>{[
            '逐封核对授权账户、用途、收件人和内容快照',
            '首次开发按邮箱去重，限制任务用量和实际发送频率',
            '拒发规则在入队和发送前生效',
            '提交结果未知时保留记录，核对前不自动重发',
            '队列、SMTP 结果与 Agent 来源写入审计',
          ].map(rule => <li key={rule}><CircleCheck aria-hidden="true" />{rule}</li>)}</ul>
          <button className="button" onClick={manageSuppression}><Ban aria-hidden="true" />查看拒发名单</button>
        </section>
        <section className="panel">
          <h2><LockKeyhole aria-hidden="true" />工作台授权</h2>
          <p className="muted">完全自主模式下，本机 Agent 可管理发信权限。Agent 按保存时的账户、用途、上限和速率执行。</p>
          <button className="text-button" onClick={showRecords}>查看发信记录<ArrowRight aria-hidden="true" /></button>
        </section>
      </aside>
    </div>
    <div className="agent-administration">
      <section className="panel">
        <h2><Bot aria-hidden="true" />本机 Agent 接入</h2>
        <p className="muted">当前 Windows 用户运行的本地 MCP 客户端直接使用“本机 Agent”身份，无需登记或令牌。自动发信仍需在上方授权该身份、发件邮箱和发送范围。</p>
        <p className="muted">如果此前只授权了 WorkBuddy，请在上方勾选“本机 Agent”并保存发送权限。</p>
        {current?.agents.length ? <ul className="record-list agent-list">{current.agents.map(agent => <li key={agent.id}>
          <strong>{agent.name}</strong>
          <span className="customer-status">{agent.revoked ? '已撤销' : agent.paused ? '已暂停' : current.policy.mode === 'automatic' && agent.automatic ? current.automatic_available ? '已获持续授权' : '自动发送暂停' : '已登记'}</span>
          <small>{agent.last_seen_at ? `最近连接 ${new Date(agent.last_seen_at * 1000).toLocaleString()}` : '尚未连接'}</small>
          {!agent.revoked && <button className="text-button" disabled={change.isPending}
            onClick={() => change.mutate({ action: 'set_agent_paused', id: agent.id, paused: !agent.paused })}>
            {agent.paused ? '恢复接入' : '暂停接入'}
          </button>}
          {!agent.revoked && agent.id !== 'local-mcp' && <button className="text-button" disabled={change.isPending}
            onClick={() => change.mutate({ action: 'revoke_mail_agent', id: agent.id })}>撤销身份</button>}
        </li>)}</ul> : <p className="muted">尚未登记 Agent。</p>}
      </section>
    <section className="panel">
      <div className="section-heading"><h2>Agent 可用附件</h2><button className="button" disabled={importFiles.isPending}
        onClick={() => importFiles.mutate()}><FileUp aria-hidden="true" />导入 PDF 或图片</button></div>
      {(assets.isError || importFiles.isError) && <p className="alert error" role="alert">{mailError(assets.error ?? importFiles.error)}</p>}
      {assets.data?.rows.length ? <ul className="record-list">{assets.data.rows.map(asset => <li key={asset.id}>
        <strong>{asset.filename}</strong><span>{Math.ceil(asset.size / 1024)} KiB</span>
        <button className="button" disabled={change.isPending}
          onClick={() => change.mutate({ action: 'set_asset_access', id: asset.id, allowed: !asset.agent_allowed })}>
          {asset.agent_allowed ? '撤销 Agent 使用权' : '授权 Agent 使用'}
        </button>
      </li>)}</ul> : <p className="muted">尚无本地附件。</p>}
    </section>
    </div>
  </div>
}

const modeName = { automatic: '持续授权自动发送', manual: '人工逐封审批', disabled: '禁止 Agent 发送' }

function PolicyEditor({ policy, accounts, agents, available, busy, quotas, save }: {
  policy: AgentMailPolicy; accounts: Account[]; agents: RegisteredAgent[]; available: boolean; busy: boolean; quotas: SendQuota[]
  save: (policy: AgentMailPolicy, ids: string[], limits: AccountLimitChange[], done: () => void) => void
}) {
  const firstSetup = policy.revision === 1 && policy.mode === 'manual' && available
  const [value, setValue] = useState(policy)
  const [limits, setLimits] = useState<AccountLimitChange[]>([])
  function editLimit(quota: SendQuota, daily_limit: number) {
    setLimits(current => {
      const id = quota.account_id
      const next = current.filter(entry => entry.id !== id)
      const expected_limit = current.find(entry => entry.id === id)?.expected_limit ?? quota.account_limit
      if (daily_limit !== expected_limit) next.push({ id, expected_limit, daily_limit })
      return next
    })
  }
  const [ids, setIds] = useState<string[] | null>(() => firstSetup ? null : agents.filter(agent => agent.automatic).map(agent => agent.id))
  const [accountIds, setAccountIds] = useState<string[] | null>(() => firstSetup ? null : policy.accounts)
  const selected = (ids ?? agents.map(agent => agent.id)).filter(id => agents.some(agent => agent.id === id))
  const selectedAccounts = (accountIds ?? accounts.map(account => account.id)).filter(id => accounts.some(account => account.id === id))
  const incomplete = value.mode === 'automatic' && (!available || !selected.length || !selectedAccounts.length || !value.purposes.length)
  const savedAgents = agents.filter(agent => agent.automatic).map(agent => agent.id)
  const changed = limits.length > 0 || value.mode !== policy.mode || (value.mode === 'automatic' && (
    value.task_limit !== policy.task_limit || value.daily_limit !== policy.daily_limit ||
    value.interval_seconds !== policy.interval_seconds || value.purposes.join() !== policy.purposes.join() ||
    selectedAccounts.join() !== policy.accounts.join() || selected.join() !== savedAgents.join()))
  usePendingEdit('Agent 发信权限', changed, busy)
  function reset() {
    setLimits([])
    setValue(policy)
    setIds(firstSetup ? null : savedAgents)
    setAccountIds(firstSetup ? null : policy.accounts)
  }
  function selectMode(mode: AgentMailPolicy['mode']) {
    setValue(previous => {
      if (mode === 'automatic' && firstSetup && !previous.purposes.length) {
        return { ...previous, mode, purposes: Object.keys(purposes), task_limit: 20, daily_limit: 30, interval_seconds: 60 }
      }
      return { ...previous, mode }
    })
  }
  function togglePurpose(entry: string) {
    setValue(previous => ({ ...previous, purposes: previous.purposes.includes(entry)
      ? previous.purposes.filter(item => item !== entry) : [...previous.purposes, entry] }))
  }
  const active = available && policy.mode === 'automatic' && agents.some(agent => agent.automatic && !agent.paused)
  const stale = limits.some(entry => quotas.find(q => q.account_id === entry.id)?.account_limit !== entry.expected_limit)
  return <form className="panel agent-policy-form" onSubmit={event => {
    event.preventDefault()
    if (!incomplete && !stale && changed) save(value.mode === 'automatic' ? { ...value, accounts: selectedAccounts } : { ...policy, mode: value.mode }, selected, limits, () => setLimits([]))
  }}>
    <h2><Mail aria-hidden="true" />发送模式</h2>
    <div className="policy-current">
      <strong>当前生效 · {modeName[policy.mode]}{changed && ' · 下方有未保存修改'}</strong>
      {policy.mode === 'automatic' && <span>{policy.accounts.length} 个邮箱 · {policy.purposes.length} 种用途 · 每任务 {policy.task_limit} 封 · 每邮箱 24 小时 {policy.daily_limit} 封 · 间隔 {policy.interval_seconds} 秒</span>}
      {!available && <span role="status">安全账本当前不可用，暂停自动发送。</span>}
    </div>
    <fieldset disabled={busy}>
      <div className="agent-mode-options" role="group" aria-label="Agent 发信模式">
        {([
          ['automatic', '持续授权自动发送', '授权范围内可直接提交', ShieldCheck],
          ['manual', '人工逐封审批', '经工作台批准后提交', ClipboardCheck],
          ['disabled', '禁止 Agent 发送', '保留 Agent 起草能力', Ban],
        ] as const).map(([mode, label, hint, Icon]) => <label key={mode} className="agent-mode-option" data-selected={value.mode === mode}>
          <Icon aria-hidden="true" /><input type="radio" name="mail-mode" value={mode} checked={value.mode === mode}
            disabled={mode === 'automatic' && !available} onChange={() => selectMode(mode)} />
          <strong>{label}</strong><small>{hint}</small>
        </label>)}
      </div>
      {value.mode === 'automatic' && <>
        <h3>允许自动发信的 Agent</h3>
        <div className="agent-policy-pills">{agents.map(agent => <label key={agent.id}>
          <input type="checkbox" checked={selected.includes(agent.id)} onChange={event =>
            setIds(event.target.checked ? [...selected, agent.id] : selected.filter(id => id !== agent.id))} />{agent.name}
        </label>)}</div>
        {!agents.length && <p className="muted">请先登记要授权的 Agent。</p>}
        <h3>允许使用的发件邮箱</h3>
        <div className="agent-policy-pills">{accounts.map(account => <label key={account.id}>
          <input type="checkbox" checked={selectedAccounts.includes(account.id)} onChange={event =>
            setAccountIds(event.target.checked ? [...selectedAccounts, account.id] : selectedAccounts.filter(id => id !== account.id))} />{account.email}
        </label>)}</div>
        {!accounts.length && <p className="muted">请先添加发件账户。</p>}
        <h3>允许的邮件用途</h3>
        <div className="agent-policy-pills">{Object.entries(purposes).map(([code,label]) => <label key={code}>
          <input type="checkbox" checked={value.purposes.includes(code)} onChange={() => togglePurpose(code)} />{label}
        </label>)}</div>
      </>}
      <h3>近 24 小时发送额度</h3>
      <p className="muted">账户总额度包含人工和 Agent 发送，排队邮件会预占名额。下方用量按当前生效的设置计算。</p>
      {value.mode === 'automatic' && <div className="form-grid">{([
          ['daily_limit','Agent 每邮箱上限（1–100）',1,100], ['task_limit','每任务上限',1,20], ['interval_seconds','最短发送间隔（秒）',60,3600],
        ] as const).map(([key,label,min,max]) => <Field key={key} label={label}><input type="number" min={min} max={max}
          value={Number.isNaN(value[key]) ? '' : value[key]} required onChange={event => setValue({ ...value, [key]: event.target.valueAsNumber })} /></Field>)}</div>}
      {accounts.map(account => {
        const quota = quotas.find(q => q.account_id === account.id)
        if (!quota) return <p key={account.id} role="status">{account.email} 的额度暂不可用</p>
        const limit = limits.find(entry => entry.id === account.id)?.daily_limit ?? quota.account_limit
        const authorized = active && policy.accounts.includes(account.id)
        const release = authorized ? quota.next_release_at : quota.account_next_release_at
        const canMatch = value.mode === 'automatic' && selectedAccounts.includes(account.id) &&
          Number.isInteger(value.daily_limit) && value.daily_limit <= 100 && value.daily_limit > limit
        return <section key={account.id} className="sender-quota" aria-label={account.email}>
          <div className="sender-quota-usage">
            <strong>{account.email}</strong>
            <span>账户已用 {quota.account_used} / {quota.account_limit} · 排队 {quota.account_queued} · 剩余 {quota.account_remaining} 封</span>
            {authorized && <span>Agent 已用 {quota.agent_used} / {policy.daily_limit} · 排队 {quota.agent_queued} · 剩余 {quota.agent_remaining} 封</span>}
            {authorized && <strong>Agent 实际可入队 {quota.remaining} 封</strong>}
            {release ? <span>下次释放 {new Date(release * 1000).toLocaleString()}</span>
              : (authorized ? quota.remaining : quota.account_remaining) === 0 && <span>额度已被排队邮件占用，释放时间待定</span>}
          </div>
          <Field label="账户总上限（1–500）"><input type="number" min={1} max={500} required
            aria-label={account.email + ' 账户总上限'} value={Number.isNaN(limit) ? '' : limit}
            onChange={event => editLimit(quota, event.target.valueAsNumber)} /></Field>
          {canMatch && <div className="sender-quota-match">
            账户总上限低于 Agent 上限。
            <button type="button" className="text-button" onClick={() => editLimit(quota, value.daily_limit)}>将账户上限同步为 {value.daily_limit} 封</button>
          </div>}
        </section>
      })}
      {!accounts.length && value.mode !== 'automatic' && <p className="muted">添加发件账户后可在此设置总额度。</p>}
      {stale && <p role="alert" className="alert warning">账户额度已在其他地方修改，请撤销本次修改后重新核对。</p>}
      {changed && <section className="policy-review" aria-label="权限变更预览">
        <strong>尚未保存{value.mode !== policy.mode && ' · ' + modeName[policy.mode] + ' → ' + modeName[value.mode]}</strong>
        {limits.map(entry => <p key={entry.id}>{accounts.find(a => a.id === entry.id)?.email} 账户总上限由 {entry.expected_limit} 封改为 {Number.isNaN(entry.daily_limit) ? '待填写' : entry.daily_limit + ' 封'}</p>)}
        {value.mode === 'automatic' ? <>
          <p>保存后，符合持续授权和 Core 限制的单收件人邮件可直接提交。</p>
          <dl>
            <div><dt>Agent</dt><dd>{agents.filter(agent => selected.includes(agent.id)).map(agent => agent.name + (agent.paused ? '（已暂停）' : '')).join('、') || '未选择'}</dd></div>
            <div><dt>邮箱</dt><dd>{accounts.filter(account => selectedAccounts.includes(account.id)).map(account => account.email).join('、') || '未选择'}</dd></div>
            <div><dt>用途</dt><dd>{value.purposes.map(code => purposes[code as keyof typeof purposes] ?? code).join('、') || '未选择'}</dd></div>
          </dl>
          {incomplete && <p role="status">请核对安全账本、Agent、发件邮箱和邮件用途。</p>}
        </> : <p>{value.mode === 'manual' ? '新提交的 Agent 发信请求需要逐封人工审批。' : '保留起草能力，禁止 Agent 提交发送。'}</p>}
      </section>}
      <div className="form-footer">
        {changed && <button type="button" className="button" onClick={reset}>撤销本次修改</button>}
        <button className="button primary" disabled={incomplete || busy || stale || !changed}>
        <Check aria-hidden="true" />{busy ? '正在保存…' : '保存发送权限'}
      </button></div>
    </fieldset>
  </form>
}
