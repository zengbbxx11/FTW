import { lazy, Suspense, useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { endOfDay, local, opportunityQuery, parties, when, type Scope } from './opportunityApi'

const Desk = lazy(()=>import('./OpportunityDesk'))
export function OpportunityModal(props:Scope & {close:()=>void}){
  return <Suspense fallback={<span role="status">正在打开商机…</span>}><Desk {...props}/></Suspense>
}
export function OpportunityButton(props:Scope){
  const [open,setOpen]=useState(false)
  return <><button type="button" className={props.origin||props.mail?'text-button':'button'} onClick={()=>setOpen(true)}>
    {props.label||(props.origin||props.mail?'关联商机':'商业机会')}</button>
    {open&&<OpportunityModal {...props} close={()=>setOpen(false)}/>}</>
}
export function OpportunityToday(){
  const [now,setNow]=useState(Date.now)
  const [offset,page]=useState(0)
  useEffect(()=>{
    const tick=()=>setNow(Date.now())
    const timer=setInterval(tick,30000)
    document.addEventListener('visibilitychange',tick)
    window.addEventListener('focus',tick)
    return ()=>{clearInterval(timer);document.removeEventListener('visibilitychange',tick);window.removeEventListener('focus',tick)}
  },[])
  const day=local(now/1000,true)
  const q=useQuery(opportunityQuery('today',{through:endOfDay(day)!,offset}))
  if(q.isError)return <button className="button" onClick={()=>q.refetch()}>商机提醒读取失败，重试</button>
  if(!q.data||(!q.data.total&&!offset))return null
  return <section className="panel" aria-label="商机待办与异常"><div className="section-heading"><h2>商机待办与异常 · {q.data.total}</h2>
    <div className="row-actions">{offset>0&&<button className="button" onClick={()=>page(offset-20)}>上一页</button>}
    {offset+20<q.data.total&&<button className="button" onClick={()=>page(offset+20)}>下一页</button>}</div></div>
    {q.data.rows.map((r,n)=><div key={r.id+n} className="row-actions"><strong>{r.review?'待核对':r.due_at!<(r.date_only?new Date(day+'T00:00').getTime():now)/1000?'已到期':'今日待办'}</strong>
      <OpportunityButton initial={r.id} label={r.title}/><span>{r.review?'':parties[r.party]+' · '}{r.item}</span>{!r.review&&<time>{when(r.due_at,r.date_only)}</time>}</div>)}</section>
}
