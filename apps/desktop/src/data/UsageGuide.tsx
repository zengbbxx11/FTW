import { useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, BookOpen, Bot, Copy, DatabaseBackup, Download, LifeBuoy, Mail, Send, UsersRound } from 'lucide-react'

type GuideTarget = 'accounts' | 'imap' | 'agent' | 'customers' | 'backup' | 'system' | 'update'
type ConnectionConfig = { command: string; args: string[] }

function connectionError(error: unknown) {
  if (typeof error === 'string' && /not allowed|denied|forbidden/i.test(error)) return '当前程序的连接配置权限异常，请更新工作台程序。'
  const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : ''
  if (code === 'mcp_missing') return '找不到 ftw-mcp.exe，请确认它与工作台位于同一目录。'
  return '无法生成连接配置，请在系统状态查看工作台状态。'
}

export function UsageGuide({ navigate }: { navigate: (target: GuideTarget) => void }) {
  const [notice, setNotice] = useState('')
  const connection = useQuery({ queryKey: ['mcp-connection-config'], queryFn: () => invoke<ConnectionConfig>('mcp_connection_config') })
  const server = connection.data && { type: 'stdio', command: connection.data.command, args: connection.data.args }
  const full = server && JSON.stringify({ mcpServers: { ftw: server } }, null, 2)
  const fragment = server && JSON.stringify({ ftw: server }, null, 2).slice(1, -1).trim()
  async function copy(value: string) {
    try { await navigator.clipboard.writeText(value); setNotice('已复制配置。请到 WorkBuddy 的 MCP 配置中粘贴。') }
    catch { setNotice('无法访问剪贴板，请手动选择下方配置并复制。') }
  }
  return <div className="guide-workspace">
    <header className="page-heading"><div><h1>FTW 快速使用指南</h1><p>从配置邮箱到与 Agent 协作，按需要查看以下步骤。</p></div></header>
    <div className="guide-grid">
      <section className="panel guide-card"><h2><BookOpen aria-hidden="true" />认识工作台</h2>
        <p>工作清单集中显示需要关注的客户。查找其他联系人可切换“全部联系人”，或按 Ctrl+K 打开“搜索与命令”。用方向键选择记录或操作，回车打开，Esc 返回。</p>
        <p>客户总览可直接打开最近跟进。在跟进记录里可按来源、沟通方式和关键词查找。样品与订单支持按批次状态查找整张单据。</p>
        <p>写邮件时可展开写信参考，核对客户需求、收件地址、邮件用途和附件。保存草稿不会发送。</p>
        <p>点击客户姓名进入主页，可维护联系方式、采购需求、跟进、邮件和样品订单。电话、WhatsApp 和领英可在联系方式中添加。</p>
        <details><summary>查找邮件与连续阅读</summary>
          <p>选中邮件后按 / 定位搜索，Esc 清空关键词。Enter 从结果进入列表，再按 Enter 阅读。F6 在列表与正文间切换。</p>
          <p>「搜地址」沿用当前分类的关键词搜索。点「效果分析」查看趋势，打开业务清单后可逐级返回原邮件。</p>
        </details>
        <details><summary>视图、字段与颜色</summary>
          <p>“当前视图”切换分类与保存的视图；在“属性与列设置”中选择显示字段。布局自动保存到当前保存视图，筛选和排序需主动保存。客户等级、阶段和样品进度的颜色可在“状态颜色”中调整。</p>
        </details>
        <details><summary>跟进、样品与归档</summary>
          <p>客户阶段反映跨渠道业务进展；样品和订单按单据维护，不会自动更改客户阶段。电话、聊天或会议可记录为跟进，确认计入联系日期后作为业务往来依据。</p>
          <p>归档保留资料和历史，在“筛选 → 归档状态”找到后可恢复；归档并不等于拒发。</p>
        </details>
        <button className="button" onClick={() => navigate('customers')}><UsersRound aria-hidden="true" />打开客户管理</button>
      </section>
      <section className="panel guide-card"><h2><Mail aria-hidden="true" />配置邮箱</h2>
        <p>在邮箱账户中填写服务商提供的 SMTP 信息和授权码。需要收取回复时，再配置 IMAP 并同步收件箱。</p>
        <p>收件箱保留全部来信；有客户匹配线索的邮件才进入“客户来信待核对”。无关来信可标记为非客户邮件并随时恢复，不会屏蔽后续来信。没有客户档案时，可从发件人新建客户后关联。</p>
        <p>在“草稿与审批”中可以驳回或移到回收站；退回的邮件修改后须再次人工批准。回收站中的草稿可恢复。</p>
        <div className="row-actions"><button className="button" onClick={() => navigate('accounts')}>发件账户 <ArrowRight aria-hidden="true" /></button>
          <button className="button" onClick={() => navigate('imap')}>收件设置 <ArrowRight aria-hidden="true" /></button></div>
      </section>
      <section className="panel guide-card guide-connection"><h2><Bot aria-hidden="true" />连接 WorkBuddy</h2>
        <ol><li>在 WorkBuddy 打开「连接器 → 自定义连接器 → MCP 服务管理」。</li>
          <li>若配置为空，复制完整配置并粘贴；已有其他连接器时，将下方 ftw 片段加入 <code>mcpServers</code>，保留其他内容。</li>
          <li>保存后按 WorkBuddy 提示信任或刷新连接器。移动 FTW 文件夹后重新复制配置。</li></ol>
        {connection.isPending && <p className="muted">正在生成本机配置…</p>}
        {connection.isError && <p className="alert error" role="alert">{connectionError(connection.error)}</p>}
        {full && fragment && <><div className="row-actions"><button className="button primary" onClick={() => void copy(full)}><Copy aria-hidden="true" />复制完整配置</button>
          <button className="button" onClick={() => void copy(fragment)}><Copy aria-hidden="true" />复制 ftw 片段</button></div>
          <details><summary>查看配置内容</summary><pre className="guide-code"><code>{full}</code></pre>
            <p>已有连接器时，将以下片段放入现有 <code>mcpServers</code> 内，并用逗号分隔。</p><pre className="guide-code"><code>{fragment}</code></pre></details>
        </>}
        {notice && <p role="status" className="review-notice">{notice}</p>}
      </section>
      <section className="panel guide-card"><h2><Send aria-hidden="true" />Agent 发信</h2>
        <p>让 WorkBuddy 查询客户、起草或跟进邮件。自动发信前，在工作台选择本机 Agent、发件账户、用途和限额；也可选择逐封审批。</p>
        <p>写邮件时可选用途；模板和已知会话会提供建议。用途用于分类，不改变原始发信授权。未同步、暂未发现回复和历史用途不明会分别显示。</p>
        <button className="button" onClick={() => navigate('agent')}>打开发信设置 <ArrowRight aria-hidden="true" /></button>
      </section>
      <section className="panel guide-card"><h2><DatabaseBackup aria-hidden="true" />备份与换设备</h2>
        <p>定期创建备份。迁移便携版前关闭 FTW 和 MCP 客户端，完整复制工作台及数据目录；换设备后重新配置邮箱凭据和 MCP 路径。</p>
        <button className="button" onClick={() => navigate('backup')}>备份与恢复 <ArrowRight aria-hidden="true" /></button>
      </section>
      <section className="panel guide-card"><h2><Download aria-hidden="true" />更新 FTW</h2>
        <p>在系统状态检查 GitHub 正式版本并点击“立即更新”。原来的客户资料、邮箱配置和连接器路径会保留；更新前请完成任务并关闭 WorkBuddy。</p>
        <p>旧版本首次升级时，打开旧 FTW，再运行新版便携包中的 FTW-Update.exe。</p>
        <button className="button" onClick={() => navigate('update')}>打开软件更新 <ArrowRight aria-hidden="true" /></button>
      </section>
      <section className="panel guide-card"><h2><LifeBuoy aria-hidden="true" />遇到问题</h2>
        <p>在系统状态查看连接和同步情况，必要时导出诊断报告，并附上发生时间与操作步骤。</p>
        <details><summary>多邮箱同步异常</summary>
          <p>在「系统状态」定位「同步记录」，从异常账户打开对应收件设置。检查邮箱地址后再测试连接。同步未完成时，不能据此认定客户没有回复。</p>
        </details>
        <button className="button" onClick={() => navigate('system')}>打开系统状态 <ArrowRight aria-hidden="true" /></button>
      </section>
    </div>
  </div>
}
