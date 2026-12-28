import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { mailCall, type AutomationInput } from './api'
import './automation.css'

type Status = { autonomous: boolean; organize: boolean; revision: number; sleeping: number; cleaned: number
  paused: boolean; last_run: number | null; error: string | null }
type Rest = { revision: number; pending: number; since: number; reason: string }
async function read<T>(input: AutomationInput) {
  return (await mailCall({ action: 'automation', input }, 'automation')).value as T
}
function useChange() {
  const cache = useQueryClient()
  return useMutation({
    mutationFn: (input: AutomationInput) => read(input),
    onSettled: () => cache.invalidateQueries({ predicate: q => ['automation', 'contacts', 'agent-mail-settings'].includes(String(q.queryKey[0])) }),
  })
}

export function AutomationPanel() {
  const { data, isError } = useQuery({ queryKey: ['automation', 'status'], queryFn: () => read<Status>({ operation: 'status' }), refetchInterval: 15000 })
  const change = useChange()
  const [confirm, setConfirm] = useState<keyof Pick<Status, 'autonomous' | 'organize'> | null>(null)
  if (!data) return <p role="status">{isError ? '无法读取自主协作设置' : '正在读取自主协作设置…'}</p>
  return <section className="panel ftw-automation" aria-label="自主协作与整理">
    {(['autonomous', 'organize'] as const).map(key => {
      const auto = key === 'autonomous'
      const title = auto ? '完全自主模式' : '自动整理开发客户'
      const enabled = data[key]
      function save() {
        setConfirm(null)
        change.mutate({ operation: key, expected_revision: data!.revision, enabled: !enabled })
      }
      return <div key={key}>
        <strong>{title} · {enabled ? '已开启' : '未开启'}</strong>
        <p>{auto ? '本机所有 Agent 共享管理权限，可更正已登记来源和收款日、核准调查和经验、管理全部客户字段与视图、邮箱授权和备份。' : '仅整理从未产生业务往来的开发客户。30 天沉睡，180 天清理本地开发信正文和独占附件。'}</p>
        <small>{auto ? (data.paused ? '本机接入已暂停' : '发信范围与额度见下方设置') :
          data.error ? '整理已暂停，请检查备份、磁盘与文件权限后重新开启。' :
          `沉睡 ${data.sleeping} 人 · 已清理 ${data.cleaned} 封${data.last_run ? ' · ' + new Date(data.last_run * 1000).toLocaleString() : enabled ? ' · 等待后台完成' : ''}`}</small>
        {confirm === key && !enabled ? <div role="alert">
          <p>{auto ? '启用后，本机 Agent 可读写普通模式下隐藏或只读的客户字段及视图，并可修改授权和限制，修改退回邮件后可自主发送。已有持续授权沿用原范围，否则授权全部在用邮箱及用途。关闭后恢复逐封审批。' : '备份成功后立即处理历史数据，无缓冲期。已清理的正文和独占附件无法直接撤销。'}</p>
          <button className="button primary" disabled={change.isPending} onClick={save}>确认开启</button>
          <button className="button" onClick={() => setConfirm(null)}>取消</button>
        </div> : <button className="button" disabled={change.isPending} onClick={() => enabled ? save() : setConfirm(key)}>{enabled ? '关闭' : '开启'}{title}</button>}
      </div>
    })}
    {change.isError && <p role="alert">保存失败，请核对最新设置后再试。</p>}
  </section>
}

export function SleepNotice({ id }: { id: string }) {
  const { data } = useQuery({ queryKey: ['automation', 'sleeping', id], queryFn: () => read<Rest[]>({ operation: 'sleeping', subject: id }), refetchInterval: 30000 })
  const change = useChange()
  const row = data?.[0]
  if (!row) return null
  return <div className="ftw-rest">
    <strong>沉睡中</strong> · {new Date(row.since * 1000).toLocaleDateString()} · {row.reason === 'no_reply' ? '整理时未见开发回复' : row.reason}
    {row.pending > 0 && <span> · {row.pending} 封来信待判断</span>}
    <button className="text-button" disabled={change.isPending} onClick={() => change.mutate({ operation: 'wake', subject: id, reason: '人工唤醒', expected_revision: row.revision })}>唤醒客户</button>
    {change.isError && <span role="alert">状态已变化，请重新核对。</span>}
  </div>
}
