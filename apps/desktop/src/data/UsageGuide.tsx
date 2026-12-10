import { useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, BookOpen, Bot, Copy, DatabaseBackup, Download, LifeBuoy, Mail, Send, UsersRound } from 'lucide-react'

type GuideTarget = 'accounts' | 'imap' | 'agent' | 'customers' | 'backup' | 'system'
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
        <p>客户管理保存联系人和业务资料；邮件中心处理收发；工作台和 Agent 共享同一份本地数据。</p>
        <p>客户管理默认打开“客户工作清单”，显示重点客户和已有回复、样品或业务进展的客户。仅发信未见回复的客户仍保存在“全部客户”和相应邮件视图。清单内搜索只覆盖当前视图；找其他客户可切换全部客户或使用全局搜索。在其他渠道收到回复时，可更新客户阶段或标记重点。</p>
        <p>点击客户管理标题旁的全库分类统计，可直接筛选工作清单、重点、样品或跟进中的客户。打开“当前视图”可按基础视图、邮件开发和我的视图切换；保存视图会读取原有筛选、排序与列布局。自建视图可以删除，删除不会影响客户资料。</p>
        <p>点击客户姓名打开客户主页，可查看资料、联系方式、采购需求、跟进、邮件和单据。工作清单在宽窗口中显示当前客户的快捷资料；点击姓名旁的快捷查看按钮可切换客户，窄窗口和全部联系人可按需打开。宽窗口中可拖动快捷区边缘调整宽度。</p>
        <p>拖动表头分界线调整列宽，双击可按当前页内容适配；表头小菜单可改显示名称、隐藏或移动列。“添加属性”可直接新建字段。列宽、顺序、显示状态和密度按保存视图自动记住，筛选和排序仍需主动保存。没有对应可见保存视图的临时分类，布局仅本次使用，可新建视图保存。需要重来时，在“属性与列设置”中选择“恢复默认列布局”。</p>
        <p>每行右侧直接提供编辑、跟进和邮件；点击客户姓名查看详情。较长的下拉列表可以输入文字查找，方向键选择、Enter 确认、Esc 关闭。</p>
        <p>鼠标停留时会提示当前行；勾选用于批量操作，打开详情的客户以左侧短线标识。使用键盘时，焦点会显示在当前控件上。</p>
        <p>跟进记录会完整显示沟通详情与客户反馈，标明方式、渠道和记录来源。填写时，“详情”记录沟通过程和我方处理，“客户反馈或需求”记录客户表达的意见和需求。</p>
        <p>客户阶段表示所有渠道的业务进展。邮件开发只统计明确标为开发用途的邮件；普通业务邮件继续保留在邮件往来中。历史用途不明时可在发件记录中标注用途。</p>
        <p>人工记录的电话、聊天或会议计入联系日期时，会作为已有业务往来依据；也可在新增客户、客户详情或勾选客户后批量确认。Agent 不能自行确认，撤销后旧跟进不会自动恢复确认。</p>
        <p>客户阶段表示整体商务进展。在客户详情的“样品与订单”分别维护样品单、批量订单和寄送批次，状态变化不会自动更改客户阶段。没有单据时保留原客户级进度；有单据后请修改具体单据。历史样品跟进可手动关联，确认属于同一单时可整理成历史样品单。</p>
        <p>点击客户列表或详情的样品进度即可修改；有多笔样品单或批次时，先选择要修改的那一项。客户管理顶部的“状态颜色”按等级、阶段和样品进度分类，提供 48 种预设和自选颜色。选色后立即应用并保存，失败时可重试或恢复已保存颜色；也可恢复当前项或全部默认颜色。</p>
        <p>在“属性与列设置 → 字段与属性”中，可给自定义字段及每个单选、多选项选择颜色。列表、详情和看板会显示选项颜色；Agent 也能读取和修改共享可写字段的颜色。</p>
        <p>“样品客户”统计进行中样品单或寄送批次，没有单据时按原样品进度判断。客户来源说明如何发现客户，例如“AI 寻客”或“阿里巴巴”；首次沟通渠道说明首次通过邮件、领英等什么方式联系；记录来源说明是人工还是 Agent 操作。客户工作清单和全部客户默认分别显示客户来源和邮件开发状态，主要邮箱也可显示；你可以在“属性与列设置”中调整列。领英沟通需由你或 Agent 添加跟进记录。</p>
        <p>归档会将客户从默认列表收起，保留资料、邮件和跟进历史；归档期间不能编辑、发信或新增跟进，新回复可能无法自动关联。需要时在“筛选 → 归档状态”选择“已归档”，打开客户后点击“恢复客户”。归档不等于加入禁止联系名单。</p>
        <p>左侧“客户管理”可展开工作清单、全部联系人和公司管理；邮件中心及数据与审计也提供常用子入口。折叠侧栏时可点击图标打开子菜单。</p>
        <p>顶部搜索或 Ctrl+K 可搜索整个工作台；在客户列表中按 Ctrl+F 可搜索当前视图。点击顶部“减少动效”可关闭界面浮动和展开动画，系统的减少动态效果设置也会生效。</p>
        <p>公司页支持卡片和表格、新建独立公司、收藏及查看关联业务；没有联系人的公司也可以先建档。可按地区、企业类型、业务情况和标签筛选，右侧详情可分别查看联系人、样品单和订单。旧的同名同地区联系人仍保留在目录中。</p>
        <p>点击公司卡片的名称、标签、简介或空白处切换右侧详情；卡片内的联系人、样品单、订单及最近动态可直接打开对应记录。</p>
        <p>在“Agent 任务”查看重复建档提醒的匹配原因，选择最终客户后标记已处理，或填写说明后选择本次不再处理。原调用记录会保留，需要时可以恢复待核对。</p>
        <button className="button" onClick={() => navigate('customers')}><UsersRound aria-hidden="true" />打开客户管理</button>
      </section>
      <section className="panel guide-card"><h2><Mail aria-hidden="true" />配置邮箱</h2>
        <p>在邮箱账户中填写服务商提供的 SMTP 信息和授权码。需要收取回复时，再配置 IMAP 并同步收件箱。</p>
        <p>收件箱保留全部来信；有客户匹配线索的邮件才进入“客户来信待核对”。无关来信可标记为非客户邮件并随时恢复，不会屏蔽后续来信。没有客户档案时，可从发件人新建客户后关联。</p>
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
          <pre className="guide-code"><code>{full}</code></pre>
          <details><summary>已有其他连接器？查看 ftw 片段</summary><p>将片段放在现有 <code>mcpServers</code> 的花括号内，并用逗号与其他连接器分隔。</p><pre className="guide-code"><code>{fragment}</code></pre></details>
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
        <button className="button" onClick={() => navigate('system')}>打开软件更新 <ArrowRight aria-hidden="true" /></button>
      </section>
      <section className="panel guide-card"><h2><LifeBuoy aria-hidden="true" />遇到问题</h2>
        <p>在系统状态查看连接和同步情况，必要时导出诊断报告，并附上发生时间与操作步骤。</p>
        <button className="button" onClick={() => navigate('system')}>打开系统状态 <ArrowRight aria-hidden="true" /></button>
      </section>
    </div>
  </div>
}
