import {lazy,Suspense,useState,useEffect} from 'react'
import {useQuery} from '@tanstack/react-query'
import {options,type Scope} from './operationsApi'
import {endOfDay,local} from './opportunityApi'

const Desk=lazy(()=>import('./OperationsDesk'))
export function OperationsModal(props:Scope&{close:()=>void}){
  return <Suspense fallback={<span role="status">正在打开客户经营…</span>}><Desk {...props}/></Suspense>
}
export function OperationsButton({label,...scope}:Scope&{label:string}){
  const [open,setOpen]=useState(false)
  return <><button type="button" className="button" onClick={()=>setOpen(true)}>{label}</button>
    {open&&<OperationsModal {...scope} close={()=>setOpen(false)}/>}</>
}
export function OperationsToday(){
  const [day,setDay]=useState(()=>local(Date.now()/1000,true))
  useEffect(()=>{
    const update=()=>setDay(local(Date.now()/1000,true))
    const timer=setInterval(update,30000)
    window.addEventListener('focus',update)
    document.addEventListener('visibilitychange',update)
    return ()=>{clearInterval(timer);window.removeEventListener('focus',update);document.removeEventListener('visibilitychange',update)}
  },[])
  const counts=useQuery(options('today',{through:endOfDay(day)}))
  const totals=counts.data?.rows[0]?.fields
  if(counts.isError)return <button className="button" onClick={()=>counts.refetch()}>经营提醒读取失败，重试</button>
  return <section className="panel section-heading" aria-label="客户经营提醒"><h2>客户经营</h2>
    <div className="row-actions"><OperationsButton section="agenda" label="今日业务"/><OperationsButton section="assignments" label="协作任务"/><OperationsButton section="priorities" label="客户优先级"/>
    <OperationsButton section="conversions" label={Number(totals?.trial_open)>0?'转批量跟进 · 待安排或核对 '+totals?.trial_open:'转批量跟进'}/>
    {Number(totals?.trial_due)>0&&<OperationsButton section="conversions" state="check_due" label={'今日或逾期复查 · '+totals?.trial_due}/>}
    <OperationsButton section="sample_sales" label="样品成交"/><OperationsButton section="agenda" state="task" label={'今日及逾期待办 · '+(totals?.agenda_tasks??'…')}/>
    <OperationsButton section="agenda" state="suggestion" label={'可选建议 · '+(totals?.agenda_suggestions??'…')}/>
    <OperationsButton section="agenda" state="exception" label={'待核对异常 · '+(totals?.agenda_exceptions??'…')}/></div></section>
}
