import { Bot, Database, LayoutDashboard, Mail, UsersRound } from 'lucide-react'

export const destinations = [
  { label: '客户与跟进', icon: UsersRound, items: [
    ['新增客户', 'new-contact', '', '新建 客户建档'],
    ['客户工作清单', 'contacts', 'worklist'], ['全部联系人', 'contacts', 'all'], ['公司管理', 'contacts', 'companies'],
    ['客户质量', 'customer-quality', '', '重复 资料'], ['候选客户', 'leads'], ['新增候选客户', 'new-lead'],
    ['跟进记录', 'activities'], ['历史样品跟进', 'samples', '', '样品与订单'],
  ] },
  { label: '邮件中心', icon: Mail, items: [
    ['收件箱', 'mail', 'inbox'], ['客户来信待核对', 'mail', 'review', '回复匹配'], ['草稿与审批', 'mail', 'drafts', '审核'],
    ['外部已发送', 'mail', 'external-sent'], ['已退回', 'mail', 'returned'], ['回收站', 'mail', 'trash'],
    ['发信记录', 'mail', 'records'], ['发送队列', 'mail', 'queue'], ['已提交 SMTP', 'mail', 'accepted'],
    ['发送失败', 'mail', 'failed'], ['结果未知', 'mail', 'unknown'], ['已退信', 'mail', 'bounced'],
    ['全部提交记录', 'mail', 'submissions'], ['邮件效果分析', 'mail-analysis'],
    ['邮箱账户', 'mail', 'accounts', '发件 签名 SMTP'], ['收件设置 IMAP', 'mail', 'imap'],
    ['邮件模板', 'mail', 'templates'], ['拒发名单', 'mail', 'suppression'],
  ] },
  { label: 'Agent 协作', icon: Bot, items: [
    ['Agent 任务', 'agent-runs', '', 'MCP 请求 执行记录'], ['Agent 数据变更', 'data', 'agent-changes', '字段核对'],
    ['Agent 发信权限', 'mail', 'agent', '持续授权'],
  ] },
  { label: '数据与审计', icon: Database, items: [
    ['客户附件', 'data', 'files', '文件'], ['CSV 导入导出', 'data', 'csv'], ['备份与恢复', 'data', 'backup'], ['操作审计', 'data', 'audit'],
  ] },
  { label: '工作台', icon: LayoutDashboard, items: [
    ['工作台', 'dashboard', '', '首页 今日'], ['工作台设置', 'settings', '', '主题 外观'], ['系统状态', 'system', '', '软件更新'], ['使用指南', 'guide'],
  ] },
] as const
