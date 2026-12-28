import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { amounts } from './operationsApi'
import { request } from './api'
import { ActivityText } from './ActivityContext'
import { batchStates, orderCall, orderLabel } from './orderApi'
import { inboxCall } from '../mail/inboxApi'
import { mailCall } from '../mail/api'
import { opportunityQuery, parties, same, stages, states, when, type Detail, type Input, type Member, type Source } from './opportunityApi'

export function Picker({company='',contact='',choose}:{company?:string;contact?:string;choose:(m:Member)=>void}){
  const [keyword,search]=useState('')
  const [offset,page]=useState(0)
  const q=useQuery(opportunityQuery('candidates',{company_id:company,contact_id:contact,keyword,offset}))
  return <section className="op-block"><label>{contact?'选择同一公司参与人':'选择已确认的客户'}
    <input placeholder="搜索姓名、公司" value={keyword} onChange={e=>{search(e.target.value);page(0)}}/></label>
    <div className="op-bar">{q.data?.rows.map(m=><button type="button" className="button" key={m.id} onClick={()=>choose(m)}>{m.name}</button>)}
    {q.data&&!q.data.rows.length&&<p>没有匹配的联系人，请先核对公司归属。</p>}
    {q.isError&&<button type="button" onClick={()=>q.refetch()}>读取失败，重试</button>}
    {!!offset&&<button type="button" className="button" onClick={()=>page(offset-20)}>上一页</button>}
    {q.data?.has_more&&<button type="button" className="button" onClick={()=>page(offset+20)}>下一页</button>}</div></section>
}
const categories:Record<string,string>={quote:'报价',sample:'样品',bulk:'订单',email_received:'来信',email_sent:'发件'}
export const caption=(s:Source)=>[categories[s.category]||'跟进',s.title,s.kind==='order'?'':when(s.occurred_at)].filter(Boolean).join(' · ')
function Original({source:s}:{source:Source}){
  const q=useQuery({queryKey:['opportunities','original',s],queryFn:async()=>{
    if(s.kind==='order'){
      const {order}=await orderCall({action:'get',id:s.id},'order')
      if(order.input.contact_id!==s.contact_id||order.revision!==s.revision)throw Error()
      return {order}
    }
    const a=(await request({action:'get_activity',id:s.id},'activities')).rows[0]
    if(!a||a.contact_id!==s.contact_id||a.revision!==s.revision)throw Error()
    return {a}
  }})
  if(q.isError)return <button className="button" onClick={()=>q.refetch()}>原件不可用，重试</button>
  if(!q.data)return <p>正在读取…</p>
  const {a,order}=q.data
  if(a)return <><ActivityText event={a}/>{a.mail_target_id&&<Letter id={a.mail_target_id} incoming={a.event_type==='email_received'} contact={a.contact_id}/>}</>
  if(!order)return null
  return <div><p>{orderLabel(order)} · {order.input.currency} {order.effective_total??'金额待核对'}</p>
    <p>{order.input.test_status} {order.input.feedback}</p>
    {order.input.items.map(i=><p key={i.id}>{i.model} · {i.quantity??'数量待定'} × {i.unit_price??'价格待定'}</p>)}
    {order.batches.map(({input:b})=><p key={b.id}>{batchStates[b.status]} · {b.reference} {b.tracking_number} · {b.items.map(i=>i.quantity).join(' / ')}</p>)}</div>
}
function Letter({id,incoming,contact}:{id:string;incoming:boolean;contact:string}){
  const q=useQuery({queryKey:['opportunities','letter',id,contact,incoming],gcTime:0,queryFn:async()=>{
    if(incoming){
      const {record:r}=await inboxCall({action:'get',id},'message')
      if(r.contact_id!==contact||r.non_customer||r.message_role!=='correspondence'||!['manual','thread'].includes(r.match_state))throw Error()
      return r.body
    }
    const {record:r}=await mailCall({action:'get_draft',id},'draft')
    if(r.contact_id!==contact||r.state!=='smtp_accepted')throw Error()
    return r.body
  }})
  return <p>{q.isError?'原信不可用，请核对邮件归属。':q.data||'暂无可显示的正文'}</p>
}
export function Snapshot({input:i}:{input:Input}){
  return <><div className="op-grid">
    {Object.entries({'进展':stages[i.status]+(i.archived?' · 已归档':''),'需求发生':when(i.occurred_at),'具体需求':i.need,'产品与数量':[i.product,i.quantity,i.budget].filter(Boolean).join(' · '),'最新进展':i.progress,'下一步':i.next_step,'业务依据':i.evidence,'结果依据':i.decision_basis,'实际成交':i.won_at&&when(i.won_at),'原因':i.reason,'恢复条件':i.resume_when,'企业首次来源':i.enterprise_source,'商机来源':i.source}).map(([key,value])=>value?<div key={key}><small>{key}</small><p>{value}</p></div>:null)}
  </div>{i.commitments.map(c=><div className="op-note" key={c.id}><strong>{parties[c.party]} · {states[c.state]}</strong> {when(c.due_at,c.date_only)}
    <p>{c.text}</p><small>依据 {c.basis} {c.outcome}</small></div>)}</>
}
function History({id}:{id:string}){
  const [offset,page]=useState(0)
  const q=useQuery(opportunityQuery('history',{id,offset}))
  return <>{q.isError&&<button className="button" onClick={()=>q.refetch()}>读取失败，重试</button>}
    {q.data?.rows.map(r=><details key={r.revision}><summary>第 {r.revision} 版 · {when(r.at)} · {r.source==='manual'?'人工':'本机 Agent'} · {stages[r.snapshot.status]}</summary>
      <strong>{r.snapshot.title}</strong><Snapshot input={r.snapshot}/>
      <p>参与人编号 {[r.snapshot.contact_id,...r.snapshot.participants].join('、')}</p>
      {r.snapshot.links.map(l=><p key={l.kind+l.id}>{l.kind==='activity'?'跟进':'单据'} {l.id} · 第 {l.revision} 版 {l.scope} {l.allocation}</p>)}</details>)}
    {!!offset&&<button className="button" onClick={()=>page(offset-10)}>上一页</button>}
    {q.data?.has_more&&<button className="button" onClick={()=>page(offset+10)}>下一页</button>}</>
}
export function OpportunityDetails({data:d,previous}:{data:Detail;previous:(id:string)=>void}){
  const i=d.input
  const [open,expand]=useState('')
  const [history,show]=useState(false)
  return <><header className="op-block"><small>{d.members.map(m=>m.name).join('、')}</small>
    <h2>{i.title}</h2><details><summary>商机编号与版本</summary><small>{d.id} · 第 {d.revision} 版</small></details>
    {i.previous_id&&<button className="text-button" onClick={()=>previous(i.previous_id!)}>查看上次采购</button>}</header>
    {i.status==='pending'?<p className="op-notice">{i.archived?'已归档的待核对线索':'需求待核对，请核实是否为独立采购决定。'}</p>:d.review&&<p className="op-notice">请核对原件变更、取消状态或未分配的金额。</p>}
    {d.enterprise_source!==null&&d.enterprise_source!==i.enterprise_source&&<p className="op-notice">当前企业首次来源 · {d.enterprise_source||'待核对'}，原记录 · {i.enterprise_source||'未登记'}</p>}
    <Snapshot input={{...i,enterprise_source:d.enterprise_source??i.enterprise_source}}/>
    {!!d.sample_sales?.orders&&<section className="op-block"><h3>样品已成交 · {d.sample_sales.orders} 单</h3><strong>{amounts(d.sample_sales.amounts)}</strong><p>样品实收 · {amounts(d.sample_sales.receipts)}</p>{!!d.sample_sales.gaps&&<p>金额或币种待核对 · {d.sample_sales.gaps} 张</p>}</section>}
    {(d.orders>0||d.unallocated>0||i.status==='won')&&<section className="op-block"><h3>批量订单金额 · {d.orders} 张有效且金额完整的批量订单</h3>
      <strong>{Object.entries(d.amounts).map(([k,v])=>k+' '+v).join(' · ')||(i.status==='won'?'金额待登记':'暂无可计金额')}</strong>
      {!!d.unallocated&&<p>{d.unallocated} 张订单的金额、币种或分配待核对</p>}</section>}
    {!!i.links.length&&<h3>原始依据 · {i.links.length}</h3>}
    {i.links.map(l=>{
      const s=d.sources.find(x=>same(x,l))
      return <section className="op-block" key={l.kind+l.id}>
        {s?<button className="text-button" aria-expanded={open===s.id} onClick={()=>expand(open===s.id?'':s.id)}>{caption(s)} · {open===s.id?'收起':'查看原件'}</button>:<p>原件不可用 · {l.id}</p>}
        <p>引用第 {l.revision} 版 {l.scope} {l.allocation&&'分配 '+l.allocation} {d.remaining[l.id]&&'整单未分配 '+d.remaining[l.id]}</p>
        {s&&s.revision!==l.revision&&<strong>当前第 {s.revision} 版，需重新核对</strong>}
        {s&&open===s.id&&<Original source={s}/>}</section>
    })}
    <button className="button" aria-expanded={history} onClick={()=>show(!history)}>{history?'收起':'查看'}交接记录</button>
    {history&&<History id={d.id}/>}</>
}
