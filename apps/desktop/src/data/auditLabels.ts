import {actions} from '../crm/operationsApi'

export const entities: Record<string, string> = {
  order:'单据', order_batch:'寄送批次', opportunity:'商机', operations:'客户经营', company:'公司',
  email_outbox_job:'邮件队列', customer_field:'客户字段', contact_field_values:'自定义属性',
  contact: '客户', lead: '候选客户', activity: '跟进记录', email_draft: '邮件草稿', email_outbox: '发送队列', inbox_message: '收件记录',
  email_account: '邮箱账户', imap_account: '收件账户', mail_asset: '邮件附件', customer_document: '客户文件', backup: '本地备份',
  customer_view: '客户视图', custom_field: '自定义字段', email_template: '邮件模板', suppression: '拒发名单',
  business_relationship: '客户业务往来',
  customer_priority: '客户重点标记', customer_level_options: '客户等级选项',
}
export const operations: Record<string, string> = {
  ...actions, link:'关联', unlink:'解除关联', patch:'补充', queue:'入队', save_company_record:'保存公司档案', create_company_contact:'新增公司联系人',
  create: '新建', update: '更新', edit: '编辑', restore: '恢复', create_backup: '创建备份', archive: '归档', unarchive: '取消归档',
  import: '导入', delete: '删除', merge: '合并', promote: '转为客户', approve: '人工批准', request_approval: '提交审核', enqueue: '加入发送队列',
  archive_mail_job: '邮件异常标为已处理', unarchive_mail_job: '邮件异常恢复待处理',
  authorized_enqueue: '按 Agent 授权入队', link_contact: '关联客户', patch_custom_fields: '编辑自定义属性', propose_agent_fields: '提交字段变更建议',
  agent_field_conflict: '发现字段冲突', smtp_accepted: 'SMTP 已接受', failed: '提交失败', delivery_unknown: '提交结果未知',
  block: '拒发', unblock: '取消拒发', move: '调整顺序', set_preferences: '保存偏好',
  confirm: '确认已有往来', revoke: '撤销往来确认', confirm_from_activity: '根据人工沟通记录确认', classify_business_purpose: '标注邮件用途',
  save_company_profile: '保存公司档案', set_company_membership: '更新公司归属', remove_company_membership: '解除公司关联',
  mark: '标记重点客户', unmark: '取消重点标记', save: '保存',
}
