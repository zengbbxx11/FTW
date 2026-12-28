import {createContext} from 'react'
import {invoke} from '@tauri-apps/api/core'

export const VisitCustomer=createContext<((id:string,close:()=>void,order?:string)=>void)|null>(null)
export const sections={
  agenda:'今日业务',tracking:'跟进复盘',health:'资料核对',channels:'获客渠道',cohorts:'批次复盘',assignments:'协作任务',companies:'企业情报',research:'调查与变化',batches:'开发与回溯',members:'批次成员',
  enterprise_sources:'企业首次来源',opportunity_sources:'商机来源',value:'客户价值',sample_sales:'样品成交',priorities:'客户优先级',conversions:'转批量跟进',
  signals:'建议与异常',tasks:'经营待办',cases:'成败案例',blockers:'合作障碍',
  capabilities:'我方能力',patterns:'历史规律',lessons:'销售经验',handoff:'业务交接',
}
export type Section=keyof typeof sections
export type Scope={contact?:string;opportunity?:string;company?:string;batch?:string;section?:Section;state?:string;keyword?:string;product?:string}
export type Fields=Record<string,string>
export type Entry={id:string;title:string;state:string;revision:number;company_id:string;opportunity_id:string;detail:string;basis:string;at:number;fields:Fields}
export type SampleSummary={orders:number;customers:number;amounts:Fields;receipts:Fields;gaps:number;dated:number;projects:number;converted:number;days_total:number;follow_up:number;due_reviews:number;overdue_reviews:number;scheduled_reviews:number;unverified:number;free:number;refunded:number;unattributed:number}
export type Stats={
  global_coverage?:Fields
  sample_sales:SampleSummary
  companies:number;opportunities:number;won:number;converted:number;unknown:number;uncovered:number;unassigned:number
  missing_amounts:number;without_order:number;amounts:Fields;unallocated:Fields;since:number|null;through:number
  groups:Record<string,{sample_sales:SampleSummary;samples:number;won:number;unknown:number;amounts:Fields}>
}
export type Filter=Partial<Record<'contact_id'|'company_id'|'batch_id'|'opportunity_id'|'keyword'|'product'|'country'|'industry'|'state'|'source',string>&{since:number|null;through:number|null}>
export const parties:Fields={us:'我方处理',customer:'客户反馈',logistics:'物流进展',technical:'技术支持',internal:'内部核实',date:'约定日期'}
export const phases:Fields={receipt:'核实签收',testing:'测试反馈',blocker:'解决障碍',terms:'批量条件'}
export type Change=
 | {kind:'coordinate';id?:string;subject_kind:string;subject_id:string;title:string;action:string;completed:string;unresolved:string;next_action:string}
 | {kind:'track';subject:string;target:string;target_version:number;waiting:string;observation:string;next_action:string;review_on:string}
 | {kind:'trial_check';waiting:string;opportunity_id:string;opportunity_revision:number;phase:string;observation:string;next_action:string;review_on:string}
 | {kind:'sample_date';order_id:string;order_revision:number;paid_on:string|null;basis:string}
 | {kind:'research';company_id:string;facts:Fields;statement:string;source:string;observed_at:number;judgment:string;questions:string;confirm:boolean;opportunity_id:string|null}
 | {kind:'verify';research_id:string;profile_revision:number;accept:boolean;reason:string}
 | {kind:'attribution';previous:string;company_id?:string;opportunity_id?:string;source:string;reason:string}
 | {kind:'batch';title:string;mode:string;country:string;industry:string;strategy:string;channel:string;executor:string;reason:string;since:number|null;through:number|null;company_ids:string[];contact_ids:string[]}
 | {kind:'enroll';batch_id:string;company_ids:string[];contact_ids:string[]}
 | {kind:'progress';member_id:string;business_version:number;state:string;note:string}
 | {kind:'batch_state';batch_id:string;state:string;note:string}
 | {kind:'respond';signal_id:string;decision:string;reason:string;due_at:number|null}
 | {kind:'blocker';opportunity_id:string;opportunity_revision:number;condition:string;scope:string;required:string;basis:string}
 | {kind:'capability';condition:string;product:string;scope:string;value:string;basis:string;expires_at:number}
 | {kind:'lesson';opportunity_id:string;method:string;scope:string;counterexample:string}
 | {kind:'review';record_id:string;approve:boolean;reason:string}
type Result={kind:'page';rows:Entry[];total:number;epoch:string;stats:Stats|null}|{kind:'saved';id:string;revision:number;affected:number;epoch:string}
async function call<K extends Result['kind']>(command:object,kind:K):Promise<Extract<Result,{kind:K}>>{
  const result=await invoke<{kind:string;data:Result}>('crm_request',{command:{action:'operations',command}})
  if(result.kind!=='operations'||result.data.kind!==kind)throw Error('经营工作台返回异常')
  return result.data as Extract<Result,{kind:K}>
}
export function options(section:Section|'today',filter:Filter={},offset=0){
  return {queryKey:['operations',section,filter,offset],queryFn:()=>call({action:'page',section,filter,offset},'page'),refetchInterval:['tracking','health','channels','cohorts','agenda','today','conversions','signals','tasks','capabilities','priorities','sample_sales'].includes(section)?60000:false as const}
}
export function save(change:Change,expected_epoch:string,expected_revision:number,request_id:string){
  return call({action:'apply',client:'FTW',change,expected_epoch,expected_revision,request_id},'saved')
}
export const states:Fields={sent_day:'首发日期组',resolved:'已解决',payment_check:'收款待核实',testing_open:'试样待跟进',unplanned:'尚无复查计划',address:'邮箱待核实',market:'国家待核实',source:'来源待核实',unlinked:'未关联公司',unclassified:'用途待分类',sync_gap:'收件待同步',payment:'收款待核实',channel:'渠道分组',working:'处理中',available:'待接手',mail:'今日来信',P0:'P0 · 批量成交',P1:'P1 · 付费样品',P2:'P2 · 样品收款待核实',P3:'P3 · 需求与报价',P4:'P4 · 潜在客户',plan_needed:'待安排复查',scheduled:'已安排复查',commitment:'按商机承诺跟进',check_due:'今日或逾期复查',verify_link:'先核对归属或版本',paid:'样品已成交',unverified:'收款待核实',free:'免费样品',refunded:'已退款或取消',follow:'满 30 天待复盘',undated:'成交日期待核实',company:'企业',value:'经营记录',unknown:'结果未知',won:'批量已成交',lost:'未成交',paused:'已暂缓',active:'进行中',complete:'已结束',development:'客户开发',review:'待复核',pending:'待处理',checked:'已查',skipped:'已跳过',changed:'资料已变化',unchanged:'没有变化',confirmed:'已确认',conflict:'资料矛盾',rejected:'未采纳',suggestion:'可选建议',exception:'待核对',task:'待办',later:'稍后查看',ignored:'已忽略',handled:'已处理',done:'已完成',cancelled:'已取消',expired:'过期',inactive:'已停用',observed:'历史样本',proposed:'待验证',manual:'人工',agent:'本机 Agent'}
export const facts:Fields={business:'主营业务',products:'在售产品',brand:'经营品牌',markets:'市场',channels:'销售渠道',purchasing:'采购情况',roles:'参与者与角色',cooperation:'合作方向',industry:'行业'}
export const conditions:Fields={moq:'起订量（件）',lead_time:'最长交期（天）',certification:'认证',custom:'定制',range:'产品范围',other:'其他原因'}
export const labels:Fields={review_status:'复查进度',trial_state:'转批量跟进',recorded_source:'原登记来源（待核）',suggested_source:'联系人渠道（供核对）',waiting:'等待事项',stage_code:'原件状态',settlement:'收款性质',shipping:'寄送批次',previous_plan:'旧计划（暂不执行）',channel_group:'归类渠道',first_channel:'首次沟通',source_original:'原始来源',linked:'已关联联系人',enterprises:'关联企业',market_issues:'国家待核实',blocked_email:'地址异常人数',paid_people:'样品成交人数',bulk_people:'批量成交人数',responded:'有回复记录',unsynced:'收件待核人数',subject_name:'关联对象',owner:'经手标记',next_action:'接下来做',completed:'已完成事项',unresolved:'待核实',work_state:'任务状态',party:'承诺方',phase:'跟进重点',review_on:'内部复查日',progress:'商机进展',next_step:'商机下一步',trial_feedback:'样品反馈',first_paid:'首笔已知收款日',unclear:'待核实样品单数',...facts,...conditions,paid_samples:'样品成交单数',sample_amounts:'样品成交额',sample_receipts:'样品实收',sample_total:'样品单金额',sample_received:'登记收款',currency_gap:'金额异常',paid_on:'确认收款日',sample_review:'跟进提示',sample_link:'商机归属',conversion_days:'转批量用时',mode:'任务类型',country:'国家地区',channel:'发现渠道',executor:'执行者',people:'公司联系人',communication:'首次沟通渠道',industry:'行业',potential:'合作潜力',since:'起始',through:'截至',total:'样本',pending:'未覆盖',review:'需复核',checked:'已查',skipped:'跳过',changed:'资料有变',unknown:'未知结果',first_source:'企业首次来源',source:'商机来源',blocker_basis:'障碍依据',current_facts:'当前经营概况',facts:'本次观察',judgment:'判断',changes:'与已确认资料比较',questions:'待核实',note:'处理记录',author:'记录来源',created:'录入',company:'公司',updated:'更新',opportunities:'商机',won:'批量成交',lost:'未成交',samples:'样品单',feedback:'样品反馈',replies:'已核实业务来信',quotes:'报价次数',last_win:'最近成交',next_due:'下次承诺',orders:'有效批量订单',without_order:'成交待补单',amounts:'批量订单额',missing_amounts:'金额待核对',scope:'适用范围',condition:'条件',required:'客户要求',product:'产品',quantity:'意向数量',reason:'处理理由',evidence:'依据',expires:'有效期',target:'业务编号',affected:'影响记录',request_id:'请求编号',previous_state:'上次进度',batch_state:'批次状态',contact_id:'未归属联系人'}
export const actions:Fields={track:'记录内部跟进',coordinate:'协作任务',trial_check:'记录转批量跟进',sample_date:'核对样品收款日',research:'记录调查',verify:'核对调查',attribution:'更正来源',batch:'创建批次',enroll:'添加成员',batch_state:'批次状态',progress:'处理成员',respond:'处理建议',blocker:'记录障碍',capability:'提出经营条件',lesson:'提炼经验',review:'审核条件或经验',opportunity:'商机交接'}
export const amounts=(v:Fields)=>Object.entries(v).map(([k,n])=>k+' '+n).join(' · ')||'暂无可计金额'
