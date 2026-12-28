import { AgentGuide } from './AgentGuide'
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
  const [profile,setProfile]=useState('full')
  const server = connection.data && { type: 'stdio', command: connection.data.command, args: profile==='full'?connection.data.args:[...connection.data.args,'--tools',profile] }
  const full = server && JSON.stringify({ mcpServers: { ftw: server } }, null, 2)
  const fragment = server && JSON.stringify({ ftw: server }, null, 2).slice(1, -1).trim()
  async function copy(value: string) {
    try { await navigator.clipboard.writeText(value); setNotice('已复制配置。请到 WorkBuddy 的 MCP 配置中粘贴。') }
    catch { setNotice('无法访问剪贴板，请手动选择下方配置并复制。') }
  }
  return <div className="guide-workspace">
    <header className="page-heading"><div><h1>FTW 快速使用指南</h1><p>选择业务主题查看操作步骤。复制任务模板只会写入剪贴板，不会执行任务。</p></div></header>
    <div className="guide-grid">
      <AgentGuide />
      <section className="panel guide-card"><h2><BookOpen aria-hidden="true" />认识工作台</h2>
        <p>「常用」可进入工作台、全局搜索和 Agent 任务。「客户与销售」下的客户管理可展开工作清单、公司、商机、样品与订单和客户经营。「系统与支持」提供数据与审计、设置和使用指南。查找其他联系人可切换“全部联系人”，或按 Ctrl+K 打开“搜索与命令”。用方向键选择记录或操作，回车打开，Esc 返回。</p>
        <p>客户总览可直接打开最近跟进。按来源、沟通方式和关键词查找跟进，选中摘要后在详情阅读原文。F6 切换列表和详情。客户反馈只写客户明确表达的内容，未回复等状态写在详情。样品与订单支持按批次状态查找整张单据。</p>
        <p>写邮件时可展开写信参考，核对客户需求、收件地址、邮件用途和附件。保存草稿不会发送。</p>
        <p>点击客户姓名进入主页，可维护联系方式、采购需求、跟进、邮件和样品订单。电话、WhatsApp 和领英可在联系方式中添加。</p>
        <details><summary>核对历史发件与退信</summary>
          <p>在「发信记录 → 用途待分类」核对原件、此前往来及提交方式。客户来自 Futern 不代表通过 Futern 发件。人工审批和人工提交也要分开看。外部已发送可能混合人工与平台邮件，请检查同步覆盖。</p>
          <p>SMTP 接受后仍可能退信。收件箱内打开系统通知，选「核对 / 新建客户」。若有唯一候选，核实原发件和退信原因，填写证据再确认关联。选「重新核对」可撤销这次关联。邮箱已满时暂缓发送，保留原地址。</p>
        </details>
        <details><summary>查找邮件与连续阅读</summary>
          <p>选中邮件后按 / 定位搜索，Esc 清空关键词。Enter 从结果进入列表，再按 Enter 阅读。F6 在列表与正文间切换。</p>
          <p>「搜地址」沿用当前分类的关键词搜索。点「效果分析」查看趋势，打开业务清单后可逐级返回原邮件。</p>
        </details>
        <details><summary>视图、字段与颜色</summary>
          <p>“当前视图”切换分类与保存的视图；在“属性与列设置”中选择显示字段。布局自动保存到当前保存视图，筛选和排序需主动保存。客户等级、阶段和样品进度的颜色可在“状态颜色”中调整。</p>
        </details>
        <details><summary>客户经营、分析与经验</summary>
          <p>从「客户管理 → 客户经营」进入。今日业务分开显示待办、待核对、可选建议和今日来信。在资料核对中先查来源冲突与原始证据，再分别更正企业和商机归因。先在独立公司核实情报与变化，再按开发任务或回溯范围建立批次。到成员清单记录进度，核对未覆盖和已变更项。</p>
          <p>工作台的客户优先级按当前业务事实计算，保留已设等级和星标。P0 批量成交、P1 付费样品、P2 收款待核实、P3 需求与报价、P4 潜在客户。P0 客户的其他试样仍需跟进。进入转批量跟进可登记内部复查日、反馈依据和下一步，只有客户明确下单后才登记批量成交。客户动态显示跟进与寄送，查看原单请进入样品与订单。</p>
          <p>从客户优先级进入“样品成交明细”，查看该联系人名下的原单。从“转批量跟进”打开“本商机样品明细”，可一起核对参与同一采购的不同联系人。多张付费样品单保留各自金额，同一采购决定只复查一次。</p>
          <p>今日业务按内部复查日区分今日和逾期，先看跟进重点、等待事项和下一步。内部复查日不代表客户承诺时间。“满 30 天待复盘”只提示长期缺少联系记录的样品，不能替代到期复查。原件变化后，先核对旧计划再继续。</p>
          <p>在客户经营里打开样品成交，核对收款日与试样转批量用时。付费样品与批量成交分开统计。在相同观察期比较企业首次来源与商机来源。客户价值分开展示合作潜力、真实来信、报价、样品和有效订单金额。未归属公司或来源不明的记录需要单独核实。</p>
          <p>从成败案例记录合作障碍、提炼经验，在我方能力中提出并核实经营条件。可选建议不会触发联系。处理建议时可指定待办时间，业务交接页可查原操作编号。</p>
        </details>
        <details><summary>商业机会与交接</summary>
          <p>打开「客户管理 → 商业机会」，按一次独立采购决定建档。先查同一需求，已有商机可添加同公司的其他参与人。复购有独立决策时另建并引用前次采购。</p>
          <p>从跟进、报价、已关联的业务邮件或单据选择「关联商机」。保存后在详情查看原件与交接记录。双方承诺分别约定，今日工作列出已到期及今天的事项。</p>
          <p>客户明确下单时记录实际成交时间与依据，金额从有效批量订单按币种统计。共享订单填写分配额，取消订单后核对是否需要更正成交。</p>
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
        <p>在“草稿与审批”中可以驳回或移到回收站；普通模式下，退回的邮件修改后须再次人工批准。回收站中的草稿可恢复。</p>
        <div className="row-actions"><button className="button" onClick={() => navigate('accounts')}>发件账户 <ArrowRight aria-hidden="true" /></button>
          <button className="button" onClick={() => navigate('imap')}>收件设置 <ArrowRight aria-hidden="true" /></button></div>
      </section>
      <section className="panel guide-card guide-connection"><h2><Bot aria-hidden="true" />连接 WorkBuddy、Codex 和其他 Agent</h2>
        <ol><li>在 WorkBuddy 打开「连接器 → 自定义连接器 → MCP 服务管理」。</li>
          <li>若配置为空，复制完整配置并粘贴；已有其他连接器时，将下方 ftw 片段加入 <code>mcpServers</code>，保留其他内容。</li>
          <li>保存后按 WorkBuddy 提示信任或刷新连接器。移动 FTW 文件夹后重新复制配置。使用 Codex 等客户端时，选择本地 stdio 服务，按下方配置填写 command 与 args。</li></ol>
        <label>加载的 MCP 工具 <select value={profile} onChange={e=>{setProfile(e.target.value);setNotice('')}}>
          <option value="full">全部 · full</option><option value="daily">日常跟进 · daily</option>
          <option value="sales">销售业务 · sales</option><option value="research">客户调查 · research</option>
          <option value="mail">邮件处理 · mail</option><option value="admin">工作台管理 · admin</option>
        </select></label>
        <p>选择后复制下方配置并重新连接。工具范围只影响本次连接加载的功能，所有本机客户端仍共用同一身份与授权。</p>
        <p>接入后可用上方「只读检查连接」模板。日常跟进可选 daily。按名称用 list_customers 查客户时选 sales、research 或 full。工作台管理用 admin 或 full，提交并审核邮件线索用 full。</p>
        <details><summary>核对 Agent 权限与资料建议</summary>
          <p>用 get_workbench_context 查看当前自主权限和 agent.crm_permissions。切换模式后重读字段与视图。通过 discover_workflows 指定 administration 查看管理命令。</p>
          <p>在「数据与审计 → Agent 数据变更」核对原值、现值与建议。完全自主的本机 Agent 可按建议编号处理。全部处理包括采纳和保留原值，原始回执仍可追溯。</p>
        </details>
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
        <p>只需自动发信时，可单独设置持续授权的账户、用途和额度。也可逐封审批。SMTP 已接受仅表示服务器收到邮件，结果未知时先核实，避免重发。</p>
        <details><summary>开启完全自主前，先检查所有本机客户端和发信范围</summary>
          <p>完全自主由桌面开启，本机 Agent 可管理邮箱、授权和备份恢复，核对线索及更正业务资料。已持续授权时保留原范围。原为逐封审批或禁止发送时，开启会选入全部在用账户及支持的用途，有账户即切换至持续授权。关闭后切回逐封审批。自动整理另行开启。</p>
          <p>退回草稿须先修改，完全自主时新修订仍要符合授权。发信还会检查配额、节流、拒发和首次开发去重。</p>
        </details>
        <p>写邮件时可选用途，模板和已知会话会提供建议。用途用于分类，不改变原始发信授权。未同步、暂未发现回复和历史用途不明会分别显示。</p>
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
