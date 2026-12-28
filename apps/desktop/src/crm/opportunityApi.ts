import type {SampleSummary} from './operationsApi'
import { invoke } from '@tauri-apps/api/core'

export type Member = { id: string; name: string }
export type Origin = { kind: 'order' | 'activity'; id: string; revision: number }
export type Link = Origin & { scope: string; allocation: string | null }
export type Source = Origin & { time_basis?:'activity_occurred'|'order_updated'; category: string; title: string; status: string; contact_id: string; occurred_at: number }
export type Scope = { activeOnly?:boolean; contact?: string; company?: string; origin?: Origin; mail?: string; initial?: string; label?: string }
export type Commitment = { id:string; party:string; text:string; basis:string; due_at:number|null; date_only:boolean; zone:string; state:string; outcome:string }
export type Input = {
  contact_id:string; title:string; need:string; product:string; quantity:string; budget:string; status:string; evidence:string
  occurred_at:number; progress:string; next_step:string; reason:string; resume_when:string; enterprise_source:string; source:string
  previous_id:string|null; won_at:number|null; decision_basis:string; archived:boolean; participants:string[]; links:Link[]; commitments:Commitment[]
}
export type Summary = Pick<Input,'contact_id'|'title'|'product'|'status'|'source'|'next_step'|'archived'> & {
  id:string; revision:number; contact_name:string; company:string; next_due:number|null; paid_samples:number; review:boolean; updated_at:number
}
export type Detail = { id:string; revision:number; epoch:string; sample_sales:SampleSummary; enterprise_source:string|null; input:Input; members:Member[]; sources:Source[]; review:boolean
  amounts:Record<string,string>; orders:number; unallocated:number; remaining:Record<string,string> }
type Task = { id:string; title:string; item:string; party:string; due_at:number|null; date_only:boolean; review:boolean }
type Replies = {
  list:{rows:Summary[]; total:number; epoch:string}
  record:Detail
  today:{rows:Task[]; total:number}
  sources:{rows:Source[];has_more:boolean}
  candidates:{rows:Member[];has_more:boolean}
  history:{rows:{revision:number;at:number;source:string;snapshot:Input}[];has_more:boolean}
  saved:{id:string;revision:number;epoch:string}
}
type Commands = {
 list:{filter: Partial<Record<'company_id'|'contact_id'|'keyword'|'source'|'status'|'link_id'|'link_kind',string> & {due_before:number|null}>;offset?:number}
 record:{id:string}
 today:{through:number;offset:number}
 sources:{contact_id:string;keyword?:string;offset?:number;mail_id?:string}
 candidates:{contact_id:string;company_id:string;keyword:string;offset:number}
 history:{id:string;offset:number}
 saved:{id?:string;request_id:string;expected_revision?:number;expected_epoch:string;input:Input}
}
export function opportunityQuery<K extends keyof Commands>(kind:K, args:Commands[K]) {
  return { queryKey:['opportunities',kind,args], queryFn:()=>opportunityCall(kind,args) }
}
export async function opportunityCall<K extends keyof Commands>(kind:K, args:Commands[K]):Promise<Replies[K]> {
  const command={action:kind==='record'?'get':kind==='saved'?'save':kind,...args}
  const result=await invoke<{kind:string;data:Replies[K]&{kind:string}}>('crm_request',{command:{action:'opportunities',command}})
  if(result.kind!=='opportunities'||result.data.kind!==kind) throw new Error('商机响应异常')
  return result.data
}
export const stages:Record<string,string>={pending:'需求待核对',inquiry:'需求确认',quoted:'报价',testing:'样品测试',negotiating:'采购洽谈',paused:'暂缓',won:'批量已成交',lost:'未成交'}
export const parties:Record<string,string>={us:'我方',customer:'客户'}
export const states:Record<string,string>={open:'待完成',done:'已完成',cancelled:'已取消'}
export function local(t:number|null,dateOnly=false) {
  if(!t)return ''
  const d=new Date(t*1000)
  return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,dateOnly?10:16)
}
export const stamp=(t:string)=>t?Math.floor(new Date(t.length===10?t+'T00:00':t).getTime()/1000):null
export const when=(t:number|null,day=false)=>local(t,day).replace('T',' ')||'未定日期'
export const endOfDay=(d:string)=>d?Math.floor(new Date(d+'T23:59:59').getTime()/1000):null
export const same=(a:Origin,b:Origin)=>a.kind===b.kind&&a.id===b.id
export const linkOf=({kind,id,revision}:Origin):Link=>({kind,id,revision,scope:'',allocation:null})
export const blank=(contact_id:string):Input=>({
  contact_id,title:'',need:'',product:'',quantity:'',budget:'',status:'inquiry',evidence:'',occurred_at:Math.floor(Date.now()/60000)*60,
  progress:'',next_step:'',reason:'',resume_when:'',enterprise_source:'',source:'',previous_id:null,won_at:null,decision_basis:'',
  archived:false,participants:[],links:[],commitments:[],
})
