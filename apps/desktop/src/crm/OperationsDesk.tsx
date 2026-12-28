import {useContext,useEffect,useRef,useState,useDeferredValue} from 'react'
import {createPortal} from 'react-dom'
import {useQuery} from '@tanstack/react-query'
import {VisitCustomer,actions,amounts,parties,phases,conditions,labels,options,sections,states,type Entry,type Fields,type Scope,type Section,type Stats} from './operationsApi'
import {endOfDay,local,stamp,when} from './opportunityApi'
import {OperationForm,type Edit} from './OperationForm'
import {OpportunityButton} from './OpportunityEntry'
import {errorMessage} from './api'
import './operations.css'

const tabs=Object.keys(sections) as Section[]
const pickStates:Partial<Record<Section,string[]>>={
 tracking:['check_due','scheduled','verify_link','payment_check','testing_open','plan_needed','commitment','unplanned','paused','resolved'],
 cohorts:['sent_day','review','development'],
 health:['address','market','source','unlinked','unclassified','sync_gap','payment','changed'],
 agenda:['task','exception','mail','suggestion'],assignments:['working','available','done'],
 priorities:['P0','P1','P2','P3','P4'],conversions:['check_due','plan_needed','scheduled','commitment','verify_link'],
 sample_sales:['paid','unverified','free','refunded','follow','undated'],research:['pending','conflict','confirmed','unchanged','rejected'],batches:['active','paused','complete'],members:['pending','checked','review','skipped','changed'],
 signals:['suggestion','exception'],tasks:['task','later','ignored','handled','done','cancelled'],cases:['won','lost','paused'],
 lessons:['confirmed','proposed','inactive'],capabilities:['confirmed','proposed','inactive','expired'],handoff:['agent','manual'],
}
const hints:Partial<Record<Section,string>>={
 tracking:'按单据或商机核对当前业务。优先级表示客户价值，内部复查日期决定是否到期。原件发生变化时先核实旧计划。',
 health:'疑点按联系人和问题分别列出。保留历史证据，核实后在原资料中更正。未关联企业的个人买家可独立保留。',
 channels:'按联系人原始来源归类。多位联系人可能来自同一家企业。国家待核实和同步缺口会影响分析。',
 cohorts:'按批次内在用联系人去重，展示当前结果。批次可重叠，不能跨批相加，不能据此认定成交由该批次带来。',
 priorities:'每位在用联系人只计一次，按最高已知进展排序。优先级随业务变化，保留已设等级和星标。P4 仍需核实匹配度。',
 conversions:'同一采购决定合并展示。内部复查与商机承诺分开记录。仅供内部安排，不代表客户已承诺采购。批量成交、暂停或流失后退出。',
 companies:'经营概况保留已核实的资料。调查结果、判断和待核实项分开记录。',research:'变动与已确认的资料比较。没有变化的复查仍会保留。',
 batches:'用明确目标组织一次开发，或按范围逐项回溯历史。通过成员清单交接进度。',members:'已确认同一公司只计一次。资料发生变化时请复核后再继续。',
 value:'按公司汇总所有有效批量订单，含尚未关联商机的历史订单。来源报表仅统计已关联的归属金额。订单额不代表利润。',signals:'建议供判断，异常需先核实。系统不会自动联系客户。',tasks:'只列出从建议转入的经营待办。商机承诺仍在商机详情和今日工作中管理。',
 cases:'根据商机结果自动归集。明确记录合作障碍后，才会与现行经营条件匹配。',capabilities:'只有经确认且未过期的条件才参与匹配。适用范围相同的新条件替代旧条件。',
 lessons:'已确认的经验优先展示。复用方法前核对本次业务条件与反例。',patterns:'按产品归集已知结果。历史样本不能证明因果，点击查看案例核实差异。',
 agenda:'按本机日期汇集到期承诺、复查、经营待办、核对项和建议。今日来信仅统计已同步且可靠关联的业务邮件，处理情况请查会话。',
 assignments:'共享任务支持人工和本机 Agent 接续。经手标记由客户端提供，不代表独立权限。人工可以接管或交出中断的工作。',
 handoff:'按录入时间查看处理结果。客户端标记仅供交接，本机 Agent 共用身份。可搜索请求编号或业务编号。',
}
const reviewStatus:Fields={today:'今日复查',overdue:'复查已逾期',scheduled:'已安排复查'}
function renderField(k:string,v:string){
  if(k==='review_status')return reviewStatus[v]||v
  if(k==='trial_state')return states[v]||v
  if(['created','updated','last_win','next_due','expires','since','through'].includes(k))return when(Number(v))
  if(k==='waiting')return parties[v]||states[v]||v
  if(k==='settlement')return states[v]||v
  if(k==='stage_code'||k==='shipping')return v.split(' / ').map(x=>({in_transit:'运输中',planned:'待寄送',delivered:'已签收',in_progress:'处理中',evaluating:'测试中',passed:'通过',failed:'未通过',testing:'测试中',negotiating:'洽谈中',quote_sample:'报价试样',prospect:'潜在客户',inquiry:'询价',quoted:'已报价',not_sent:'未寄送',production:'生产中',completed:'已完成',shipping:'发货中',quality:'质检',discussing:'沟通中'} as Fields)[x]||states[x]||x).join(' / ')
  if(k==='party')return v==='us'?'我方':v==='customer'?'客户':v
  if(k==='work_state')return states[v]||v
  if(k==='phase')return phases[v]||v
  if(k==='mode'&&v==='review')return '历史回溯'
  if(['mode','author','previous_state','batch_state'].includes(k))return states[v]||v
  if(k==='condition')return conditions[v]||v
  if(k==='amounts'||k==='sample_amounts'||k==='sample_receipts')return amounts(JSON.parse(v))
  if(k==='facts'||k==='current_facts'||k==='changes')return Object.entries(JSON.parse(v) as Fields).map(([a,b])=>(labels[a]||a)+'　'+b).join('\n')||'无'
  return v
}
function notices(values:Record<string,number>,extra=''){
 const messages=Object.entries(values).filter(([,n])=>n>0).map(([name,n])=>name+' '+n)
 if(extra)messages.push(extra)
 return messages.length?<p>{messages.join(' · ')}</p>:null
}
function SampleReport({stats,choose,filter}:{stats:Stats;choose:(s:string)=>void;filter:(s:string)=>void}){
 const a=stats.sample_sales
 const rate=a.projects?Math.round(a.converted/a.projects*1000)/10+'%':'暂无样本'
 return <section className="ops-report" aria-label="样品成交统计">
   <header><strong>付费样品 · 按样品单去重</strong><span>批量订单另计</span></header>
   <div className="ops-totals">
     <div>成交客户<strong>{a.customers} 位</strong></div>
     <div>样品成交<strong>{a.orders} 单</strong></div>
     <div>样品成交额<strong>{amounts(a.amounts)}</strong></div>
     <div>样品实收<strong>{amounts(a.receipts)}</strong></div>
   </div>
   <p>同一正式公司只计一位客户，未归属公司的按联系人统计。收款日期不明时不参与周期计算，日期筛选按收款日。</p>
   <div className="ops-toolbar">
     <strong>{a.projects?'已转批量 '+a.converted+' / '+a.projects+' · '+rate:'暂无可观察的转批量商机'}</strong>
     {a.converted>0&&<span>平均用时 {(a.days_total/a.converted).toFixed(1)} 天</span>}
     {a.follow_up>0&&<button className="text-button" onClick={()=>filter('follow')}>满 30 天待复盘 · {a.follow_up}</button>}
   </div>
   <p>按已关联且有收款日的商机去重，从首次样品收款到该商机确认批量下单。复盘提示仅供内部核查。</p>
   {(a.due_reviews>0||a.scheduled_reviews>0)&&<p>当前内部复查按采购决定去重 · 到期 {a.due_reviews} 项（含逾期 {a.overdue_reviews} 项） · 后续已安排 {a.scheduled_reviews} 项</p>}
   {notices({'免费':a.free,'收款待核实':a.unverified,'退款或取消':a.refunded,'成交金额资料不全':a.gaps,'成交未归属商机':a.unattributed,'成交日期待核实':a.orders-a.dated})}
   <div className="ops-breakdown"><table><thead><tr><th>商机来源</th><th>客户 / 成交单</th><th>样品成交额</th><th>样品实收</th><th>转批量 / 可观察商机</th></tr></thead>
     <tbody>{Object.entries(stats.groups).map(([k,g])=>{const m=g.sample_sales
       return <tr key={k}><td>{k?<button className="text-button" onClick={()=>choose(k)}>{k}</button>:'来源待核对'}</td>
        <td>{m.customers} / {m.orders}</td><td>{amounts(m.amounts)}</td><td>{amounts(m.receipts)}</td><td>{m.projects?m.converted+' / '+m.projects:'—'}</td></tr>})}</tbody></table></div>
 </section>
}

function Report({stats:s,enterprise,choose}:{stats:Stats;enterprise:boolean;choose:(s:string)=>void}){
  const numerator=enterprise?s.converted:s.won
  const denominator=enterprise?s.companies:s.opportunities
  return <section className="ops-report">
    <header><strong>按{enterprise?'正式企业':'采购决定'}去重</strong><span>{s.since?local(s.since,true):'全部历史'} 至 {local(s.through,true)}{s.since?' · '+(Math.floor((s.through-s.since)/86400)+1)+' 天':''}</span></header>
    <div className="ops-totals">
      <div>企业<strong>{s.companies} 家</strong></div><div>商机<strong>{s.opportunities} 项</strong></div>
      <div>批量成交<strong>{denominator?numerator+' / '+denominator:'暂无样本'}</strong></div><div>批量订单额<strong>{amounts(s.amounts)}</strong></div>
    </div>
    {s.sample_sales.orders>0&&<p>另有样品成交 {s.sample_sales.orders} 单 · {amounts(s.sample_sales.amounts)} · 实收 {amounts(s.sample_sales.receipts)}</p>}
    {notices({'批量结果未知':s.unknown,'未查、跳过或需复核':s.uncovered,[enterprise?'未归属公司（未计入企业）':'未归属公司（单列）']:s.unassigned,'成交待补单':s.without_order,'金额待核对':s.missing_amounts},Object.keys(s.unallocated).length?'未分配 '+amounts(s.unallocated):'')}
    <p>时间按需求发生日筛选。企业视角保留范围内未产生需求的公司。金额按当前已关联的有效订单分配，按原币种展示。未归属公司的采购决定只计入商机视角。</p>
    <div className="ops-breakdown"><table><thead><tr><th>来源</th><th>批量成交 / 样本</th><th>结果未知</th><th>批量订单额</th><th>样品成交 / 金额</th></tr></thead>
      <tbody>{Object.entries(s.groups).map(([key,g])=><tr key={key}><td>{key?<button className="text-button" onClick={()=>choose(key)}>{key}</button>:'来源未知'}</td>
        <td>{g.samples?g.won+' / '+g.samples:'—'}</td><td>{g.unknown}</td><td>{amounts(g.amounts)}</td><td>{g.sample_sales.orders} 单 · {amounts(g.sample_sales.amounts)}</td></tr>)}</tbody></table></div>
  </section>
}

type View=Scope&{section:Section;offset:number;country:string;industry:string;source:string;since:string;through:string;label?:string;compare?:string;compareLabel?:string}
function view(scope:Scope&{through?:string}):View{
 return {country:'',industry:'',source:'',since:'',through:'',offset:0,...scope,section:scope.section||'companies'}
}
export default function OperationsDesk({close,...scope}:Scope&{close:()=>void}){
 const visit=useContext(VisitCustomer)
 const dialog=useRef<HTMLDialogElement>(null)
 const main=useRef<HTMLElement>(null)
 const [v,set]=useState<View>(()=>view({...scope,through:scope.section==='tasks'&&scope.state==='task'?local(Date.now()/1000,true):''}))
 const [stack,remember]=useState<View[]>([])
 const [edit,form]=useState<Edit>()
 const [busy,setBusy]=useState(false)
 const [discard,ask]=useState(false)
 const [notice,notify]=useState('')
 const s=v.section
 const sample=s==='sample_sales'
 const report=s==='enterprise_sources'||s==='opportunity_sources'
 const filter=useDeferredValue(v)
 const queryFilter={contact_id:filter.contact,opportunity_id:filter.opportunity,company_id:filter.company,batch_id:filter.batch,state:filter.state,keyword:filter.keyword,product:filter.product,country:filter.country,industry:filter.industry,source:filter.source,since:stamp(filter.since),through:endOfDay(filter.through)}
 const q=useQuery(options(filter.section,queryFilter,filter.offset))
 const comparison=useQuery({...options(filter.section,{...queryFilter,batch_id:filter.compare}),enabled:report&&!!filter.compare})
 const [baseline,mark]=useState<Entry>()
 const data=q.data
 const selected=!!v.contact||!!v.opportunity||!!v.company||!!v.batch||!!v.product
 useEffect(()=>{const d=dialog.current!;d.showModal();return ()=>d.close()},[])
 function go(next:Scope&{compare?:string;compareLabel?:string},label?:string){
   remember([...stack,v]);set({...view(next),label});notify('');main.current?.scrollTo(0,0)
 }
 function back(){set(stack.at(-1)!);remember(stack.slice(0,-1));notify('')}
 function patch(values:Partial<View>){set({...v,offset:0,...values});notify('')}
 function begin(kind:Edit['kind'],row?:Entry,mode?:string){
   if(data&&filter===v){form({kind,row,mode,epoch:data.epoch});notify('');main.current?.scrollTo(0,0)}
 }
 function quit(){
   if(busy)return
   if(edit)ask(true)
   else close()
 }
 function finish(message:string,id:string){
   if(edit?.kind==='coordinate')go({section:'assignments',keyword:id},'协作任务')
   if(edit?.kind==='batch')go({section:'members',batch:id},'新建批次')
   form(undefined);ask(false);notify(message)
 }
 function card(r:Entry){
   const company=r.company_id
   const batch=r.id
   const review=r.fields.review_status
   const project:Scope=r.opportunity_id?{opportunity:r.opportunity_id}:{contact:r.fields.person||r.fields.sample_contact,keyword:r.fields.sample_order||r.fields.target||r.id}
   const projectLabel=(r.fields.product||r.title)+(r.opportunity_id?' · 当前商机':' · 当前样品单')
   const group=(section:Section)=>go({company,section},r.title)
   const blocked=review==='overdue'||['check_due','verify_link','P2'].includes(r.state)||r.state==='unverified'||!!r.fields.sample_review||r.state==='conflict'||r.state==='exception'||r.state==='changed'
   const title=s==='handoff'?actions[r.title]||r.title:r.title
   const isCase=s==='cases'
   const occupied=r.state==='active'
   const stampLabel:Partial<Record<Section,string>>={
     tracking:'内部记录',agenda:r.state==='mail'?'收件时间':'到期',assignments:'任务更新',conversions:'复查记录',companies:'最近调查',value:'最近调查',research:'调查时间',handoff:'录入时间',
     cases:r.state==='won'?'批量成交':'需求时间',tasks:r.state==='task'?'到期':'记录时间',
     batches:'录入时间',members:'资料更新',lessons:'资料更新',capabilities:'资料更新',blockers:'资料更新',
     opportunity_sources:'需求时间',
   }
   const identifiers=['request_id','target','contact_id','subject_id']
   const shown=Object.entries(r.fields).filter(([k,a])=>{
     if(!labels[k]||!a||identifiers.includes(k)||k==='potential')return false
     if(k==='review_status'&&(s==='agenda'||s==='tracking'||s==='conversions'))return false
     if(k==='review_on'&&s==='agenda'&&review)return false
     if(k==='trial_state'&&review)return false
     if(k==='current_facts')return ['pending','conflict'].includes(r.state)
     if(k==='previous_state')return r.state==='changed'
     if(s==='priorities'&&k==='review_on'&&r.basis.includes(a))return false
     if(k==='product'&&a===title||k==='next_step'&&a===r.detail)return false
     if(s==='priorities'&&a==='0'&&['paid_samples','unclear'].includes(k))return false
     return k!=='updated'||Number(a)!==r.at||!stampLabel[s]
   })
   return <article className="ops-card" key={r.id} data-warning={blocked}>
     <header><div><h3>{title||'未填写产品'}</h3>{s==='agenda'&&review?<small>内部复查 · {r.fields.review_on}</small>:r.at>0&&stampLabel[s]&&<small>{stampLabel[s]} · {s==='agenda'&&r.fields.date_only==='1'?local(r.at,true):when(r.at)}</small>}</div>
       <span>{review&&['agenda','tracking','conversions'].includes(s)?reviewStatus[review]:s==='enterprise_sources'&&r.fields.opportunities==='0'?'尚无商机':s==='members'&&r.state==='pending'?'未覆盖':states[r.state]||r.state}</span></header>
     {s!=='companies'&&!(s==='priorities'&&['P1','P2'].includes(r.state))&&r.detail&&<p>{s==='assignments'?'已完成 · ':report?'来源 · ':s==='value'?'合作方向 · ':s==='research'?'原始陈述 · ':s==='lessons'?'方法 · ':''}{r.detail}</p>}
     {s!=='companies'&&r.basis&&<p className="ops-basis">{s==='assignments'?'待核实 · ':s==='handoff'&&r.title!=='opportunity'?'客户端标记 · ':s==='lessons'?'反例或局限 · ':s==='value'?'采购情况 · ':s==='research'?'来源 · ':''}{s==='signals'&&r.id.startsWith('research/')?renderField('changes',r.basis):r.basis}</p>}
     <dl>{shown.map(([k,a])=><div key={k}><dt>{k==='people'&&['cohorts','channels'].includes(s)?'在用联系人':labels[k]}</dt><dd>{renderField(k,a)}</dd></div>)}</dl>
     <footer>
       {['priorities','batches','companies','cases'].includes(s)&&<button className="button" onClick={()=>begin('coordinate',r,s==='priorities'?'contact':s==='companies'?'company':s==='batches'?'batch':'opportunity')}>新建协作任务</button>}
       {s==='assignments'&&r.state==='available'&&<button className="button primary" onClick={()=>begin('coordinate',r,'claim')}>接手任务</button>}
       {s==='assignments'&&r.state==='working'&&<>
         <button className="button" onClick={()=>begin('coordinate',r,'progress')}>更新进展</button>
         <button className="button" onClick={()=>begin('coordinate',r,'release')}>交给下一位</button>
         <button className="button" onClick={()=>begin('coordinate',r,'finish')}>完成任务</button></>}
       {s==='assignments'&&<button className="text-button" onClick={()=>go({section:'handoff',keyword:r.id},r.title)}>交接历史</button>}
       {(s==='health'||s==='priorities'||s==='agenda'&&['tracking','opportunity_review'].includes(r.fields.origin))&&r.fields.person&&<button className="button" onClick={()=>go({section:'tracking',contact:r.fields.person},r.title)}>查看当前业务</button>}
       {s==='health'&&r.state==='source'&&company&&<button className="button" onClick={()=>group('enterprise_sources')}>核对企业来源</button>}
       {((s==='tracking'&&r.fields.queue_state)||(sample&&r.fields.trial_state)||(s==='agenda'&&r.fields.origin==='conversions'))&&<button className="button" onClick={()=>go({section:'conversions',...project},projectLabel)}>转批量跟进</button>}
       {s==='conversions'&&<button className="button" onClick={()=>go({section:'sample_sales',...project},projectLabel)}>{r.opportunity_id?'本商机样品明细':'样品成交明细'}</button>}
       {s==='health'&&r.state==='payment'&&<button className="button" onClick={()=>go({section:'sample_sales',contact:r.fields.person,state:'unverified'},r.title)}>核对样品收款</button>}
       {s==='tracking'&&!r.fields.queue_state&&r.fields.conflict!=='1'&&!(r.state==='resolved'&&r.fields.settlement==='paid')&&<button className="button" onClick={()=>begin('track',r)}>记录内部跟进</button>}
       {visit&&s==='tracking'&&r.fields.subject==='order'&&<button className="button" onClick={()=>visit(r.fields.person,close,r.fields.target)}>查看原单</button>}
       {s==='cohorts'&&r.state!=='sent_day'&&<button className="button" onClick={()=>go({section:'members',batch:r.id},r.title)}>查看成员</button>}
       {s==='agenda'&&['signals','tasks'].includes(r.fields.origin)&&<button className="button" onClick={()=>go({section:r.fields.origin as Section,keyword:r.fields.task_id||r.fields.signal_id},r.title)}>查看原项</button>}
       {s==='companies'&&<><button className="button primary" onClick={()=>begin('research',r)}>新增调查</button><button className="button" onClick={()=>group('research')}>调查历史</button></>}
       {s==='research'&&['conflict','pending'].includes(r.state)&&<button className="button primary" onClick={()=>begin('verify',r)}>人工核对</button>}
       {s==='batches'&&<>
         <button className="button primary" onClick={()=>go({section:'members',batch},r.title)}>查看成员</button>
         {occupied&&<button className="button" onClick={()=>begin('enroll',r)}>添加成员</button>}
         <button className="button" onClick={()=>begin('batch_state',r)}>调整状态</button>
         <button className="button" onClick={()=>go({section:'enterprise_sources',batch},r.title)}>分析效果</button>
         <button className="button" onClick={()=>mark(baseline?.id===batch?undefined:r)}>{baseline?.id===batch?'取消对照':'设为对照批次'}</button>
         {baseline&&baseline.id!==batch&&<button className="button" onClick={()=>go({section:'enterprise_sources',batch,compare:baseline.id,compareLabel:baseline.title},r.title)}>与「{baseline.title}」比较</button>}
         <button className="text-button" onClick={()=>go({section:'handoff',batch},r.title)}>查看批次交接</button>
       </>}
       {s==='members'&&r.fields.batch_state==='active'&&<button className="button primary" onClick={()=>begin('progress',r)}>记录进度</button>}
       {visit&&r.fields.person&&<button className="button" onClick={()=>visit(r.fields.person,close)}>打开客户</button>}
       {visit&&s==='conversions'&&<button className="button" onClick={()=>visit(r.fields.person,close,r.fields.sample_order)}>查看样品单</button>}
       {visit&&sample&&<button className="button" onClick={()=>visit(r.fields.sample_contact,close,r.id)}>查看样品单</button>}
       {s==='priorities'&&<>
         {(Number(r.fields.paid_samples)>0||Number(r.fields.unclear)>0)&&<button className="button" onClick={()=>go({section:'sample_sales',contact:r.id},r.title)}>样品成交明细</button>}
         {Number(r.fields.active_trials)>0&&<button className="button primary" onClick={()=>go({section:'conversions',contact:r.id},r.title)}>转批量跟进</button>}
         <OpportunityButton contact={r.id} label="该客户的商机"/>
       </>}
       {s==='conversions'&&r.opportunity_id&&r.state!=='verify_link'&&<button className="button" onClick={()=>begin('coordinate',{...r,id:r.opportunity_id},'opportunity')}>新建协作任务</button>}
       {s==='conversions'&&r.state!=='verify_link'&&<button className="button primary" onClick={()=>begin('trial_check',r)}>记录转批量跟进</button>}
       {s==='conversions'&&!r.opportunity_id&&<OpportunityButton contact={r.fields.person} origin={{kind:'order',id:r.fields.sample_order,revision:Number(r.fields.order_revision)}} label="核对商机归属"/>}
       {sample&&r.state==='paid'&&<button className="button primary" onClick={()=>begin('sample_date',r)}>核对收款日</button>}
       {sample&&!r.opportunity_id&&<OpportunityButton contact={r.fields.sample_contact} origin={{kind:'order',id:r.id,revision:Number(r.fields.order_revision)}} label="核对商机归属"/>}
       {s==='value'&&<button className="button" onClick={()=>group('sample_sales')}>样品成交明细</button>}
       {report&&<button className="button" onClick={()=>begin('attribution',r)}>核对来源</button>}
       {s==='signals'&&r.state==='suggestion'&&<button className="button primary" onClick={()=>begin('respond',r)}>处理建议</button>}
       {s==='signals'&&r.id.startsWith('conflict/')&&<button className="button" onClick={()=>group('research')}>核对调查</button>}
       {s==='tasks'&&r.state==='task'&&<button className="button primary" onClick={()=>begin('respond',r,'done')}>完成或取消</button>}
       {isCase&&r.state!=='paused'&&<button className="button" onClick={()=>begin('lesson',r)}>提炼经验</button>}
       {isCase&&r.state!=='won'&&<button className="button" onClick={()=>begin('blocker',r)}>记录合作障碍</button>}
       {['lessons','capabilities'].includes(s)&&['confirmed','proposed'].includes(r.state)&&<button className="button" onClick={()=>begin('review',r)}>{r.state==='proposed'?'人工审核':'停用'}</button>}
       {['patterns','lessons','capabilities','blockers'].includes(s)&&r.fields.product&&<button className="button" onClick={()=>go({section:'cases',product:r.fields.product,company:v.company},r.fields.product)}>对照案例</button>}
       {isCase&&r.fields.product&&<>
         <button className="button" onClick={()=>go({section:'lessons',product:r.fields.product},r.fields.product)}>同产品经验</button>
         <button className="button" onClick={()=>go({section:'capabilities',product:r.fields.product,state:'confirmed'},r.fields.product)}>现行条件</button>
       </>}
       {s==='value'&&<button className="button" onClick={()=>group('signals')}>查看跟进依据</button>}
       {s==='companies'&&<button className="text-button" onClick={()=>group('handoff')}>公司交接</button>}
       {company&&s!=='companies'&&<button className="text-button" onClick={()=>group('companies')}>企业情报</button>}
       {company&&s!=='value'&&<button className="text-button" onClick={()=>group('value')}>客户价值</button>}
       {s!=='priorities'&&(r.opportunity_id?<OpportunityButton initial={r.opportunity_id} label="查看商机"/>:company?<OpportunityButton company={company}/>:r.fields.contact_id?<OpportunityButton contact={r.fields.contact_id}/>:null)}
       <details><summary>编号</summary><small>{r.id}{r.revision>0?' · 第 '+r.revision+' 版':''}</small>{identifiers.map(k=>r.fields[k]&&r.fields[k]!==r.id?<div key={k}>{labels[k]} · {r.fields[k]}</div>:null)}</details>
     </footer>
   </article>
 }
 return createPortal(<dialog ref={dialog} className="ops" aria-label="客户经营" onCancel={e=>{e.preventDefault();quit()}} onKeyDown={e=>e.stopPropagation()}>
   <header className="ops-head"><div><h1>客户经营</h1><small>{v.label|| (v.opportunity?'当前商机':v.contact?'当前联系人':v.company?'当前公司':v.batch?'当前批次':'全部业务')}</small></div>
     {discard?<div role="alert">放弃未保存的内容？ <button className="button" onClick={()=>ask(false)}>继续填写</button>
       <button className="button" onClick={()=>{ask(false);form(undefined)}}>放弃修改</button></div>:
       <button className="button" disabled={busy} onClick={quit}>{edit?'取消编辑':'关闭'}</button>}</header>
   <nav aria-label="经营功能">{tabs.map((section,n)=><button key={section} type="button" className={[2,6,8,10,12,17].includes(n)?'ops-divider':''}
     disabled={!!edit} aria-current={section===s?'page':undefined}
     onClick={()=>{
       if(report&&['enterprise_sources','opportunity_sources'].includes(section))patch({section,source:'',state:''})
       else go({section,contact:['priorities','agenda','sample_sales','tracking','conversions','health','assignments'].includes(section)?v.contact:undefined,opportunity:['tracking','conversions','sample_sales','agenda'].includes(section)?v.opportunity:undefined,company:['companies','research','value','sample_sales','priorities','conversions','tracking','agenda','health','signals','tasks','cases','blockers','patterns','enterprise_sources','opportunity_sources'].includes(section)?v.company:undefined,batch:['members','cohorts','sample_sales','enterprise_sources','opportunity_sources','handoff'].includes(section)?v.batch:undefined})
     }}>{sections[section]}</button>)}</nav>
   <main ref={main}>
   {edit?<OperationForm edit={edit} finish={finish} setBusy={setBusy}/>:<>
     <div className="ops-toolbar">
       {!!stack.length&&<button className="text-button" onClick={back}>← 返回</button>}
       <h2>{sections[s]}</h2>{data&&<small>共 {data.total} 项</small>}
       {selected&&<button className="text-button" onClick={()=>go({section:s})}>解除范围</button>}
       {s==='priorities'&&<button className="button" onClick={()=>go({section:'conversions',company:v.company,contact:v.contact})}>转批量跟进</button>}
       {sample&&<button className="button" onClick={()=>go({section:'conversions',company:v.company,contact:v.contact,opportunity:v.opportunity})}>{v.opportunity?'本商机转批量跟进':v.contact?'该联系人转批量跟进':v.company?'公司转批量跟进':'全部转批量跟进'}</button>}
       {s==='batches'&&<><button className="button primary" disabled={!data} onClick={()=>begin('batch',undefined,'development')}>新建开发批次</button>
         <button className="button" disabled={!data} onClick={()=>begin('batch',undefined,'review')}>历史回溯</button></>}
       {s==='capabilities'&&<button className="button primary" disabled={!data} onClick={()=>begin('capability')}>提出新条件</button>}
       {s==='lessons'&&<button className="button" onClick={()=>go({section:'cases'})}>从案例提炼</button>}
     </div>
     {hints[s]&&<p className="ops-hint">{hints[s]}</p>}
     <div className="ops-filters">
       <label>查找<input type="search" value={v.keyword||''} onChange={e=>patch({keyword:e.target.value})} placeholder="按名称或内容查找"/></label>
       {pickStates[s]&&<label>状态<select value={v.state||''} onChange={e=>patch({state:e.target.value})}>
         <option value="">全部状态</option>{pickStates[s]!.map(k=><option key={k} value={k}>{states[k]}</option>)}</select></label>}
       {(sample||report||['companies','value','batches','priorities','conversions','channels','health','tracking','cohorts'].includes(s))&&<>
         <label>国家地区<input value={v.country} onChange={e=>patch({country:e.target.value})}/></label>
         {!['priorities','conversions','tracking','health','channels'].includes(s)&&<label>行业<input value={v.industry||''} onChange={e=>patch({industry:e.target.value})}/></label>}</>}
       {['cases','lessons','capabilities','blockers','patterns','tracking','conversions','sample_sales'].includes(s)&&<label>产品或型号<input value={v.product||''} onChange={e=>patch({product:e.target.value})} placeholder="精确匹配"/></label>}
       {(sample||report)&&<label>归属来源<input value={v.source} onChange={e=>patch({source:e.target.value})}/></label>}
       {(sample||report||['research','tasks','handoff','cases'].includes(s))&&<>
         <label>开始日期<input type="date" value={v.since} onChange={e=>patch({since:e.target.value})}/></label>
         <label>截止日期<input type="date" value={v.through} onChange={e=>patch({through:e.target.value})}/></label></>}
       <button className="button" onClick={()=>set({...view({section:s,company:v.company,batch:v.batch,contact:v.contact,opportunity:v.opportunity}),label:v.label,compare:v.compare,compareLabel:v.compareLabel})}>重置筛选</button>
     </div>
     {notice&&<p className="ops-tip" role="status">{notice}</p>}
     {q.isError?<div role="alert">{errorMessage(q.error)} <button className="button" onClick={()=>q.refetch()}>重试</button></div>:!data||filter!==v?<p>正在读取…</p>:<>
       {data.stats?.global_coverage&&<p className="ops-tip">全库企业覆盖 {data.stats.global_coverage.linked_contacts} / {data.stats.global_coverage.active_contacts} 位联系人 · 未归属企业的付费样品 {data.stats.global_coverage.paid_orders_without_company} 单 · 国家待核实 {data.stats.global_coverage.market_review} 位。企业报表不含未归属业务。</p>}
       {report&&v.compare&&<>
         <p>两批使用相同筛选条件。重叠企业各自在批次内去重，金额不能跨批相加。</p>
         <h3>对照批次 · {v.compareLabel}</h3>
         {comparison.isError?<button className="button" onClick={()=>comparison.refetch()}>对照读取失败，重试</button>:comparison.data?.stats?<Report stats={comparison.data.stats} enterprise={s==='enterprise_sources'} choose={source=>patch({source})}/>:<p>读取对照批次…</p>}
         <button className="button" onClick={()=>set({...v,batch:v.compare,compare:v.batch,label:v.compareLabel,compareLabel:v.label,offset:0})}>交换批次查看明细</button>
         <h3>当前批次 · {v.label}</h3>
       </>}
       {data.stats&&sample&&<SampleReport stats={data.stats} choose={source=>patch({source})} filter={state=>patch({state})}/>}
       {data.stats&&report&&<Report stats={data.stats} enterprise={s==='enterprise_sources'} choose={source=>patch({source})}/>}
       <div className="ops-cards">{data.rows.map(card)}</div>
       {!data.rows.length&&<p className="ops-tip">没有匹配记录。{s==='companies'?'请在公司管理中创建独立公司档案，或调整筛选条件。':s==='members'?'请从开发与回溯选择批次并添加成员。':'可调整筛选或查看其他业务。'}</p>}
     </>}
     {(v.offset>0||(data?.total??0)>20)&&<footer className="ops-toolbar">
       <button className="button" disabled={!v.offset} onClick={()=>{patch({offset:v.offset-20});main.current?.scrollTo(0,0)}}>上一页</button>
       第 {v.offset/20+1} 页
       <button className="button" disabled={!data||v.offset+20>=data.total} onClick={()=>{patch({offset:v.offset+20});main.current?.scrollTo(0,0)}}>下一页</button>
     </footer>}
   </>}
   </main>
 </dialog>,document.body)
}
