import { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useQuery } from '@tanstack/react-query'
import { errorMessage } from './api'
import { blank, endOfDay, linkOf, opportunityQuery, same, stages, when, type Origin, type Scope, type Detail, type Input } from './opportunityApi'
import { OpportunityDetails, Picker } from './OpportunityDetails'
import { OpportunityEditor } from './OpportunityEditor'
import './opportunities.css'

type Draft={input:Input;epoch:string;original?:Detail}
export default function OpportunityDesk({contact,company,origin,mail,initial,activeOnly,close}:Scope&{close:()=>void}){
  const ref=useRef<HTMLDialogElement>(null)
  const [id,select]=useState(initial)
  const [draft,edit]=useState<Draft>()
  const [creating,create]=useState(false)
  const [offset,page]=useState(0)
  const [keyword,search]=useState('')
  const [source,channel]=useState('')
  const [due,date]=useState('')
  const [status,stage]=useState(!activeOnly&&(contact||company||initial)?'all':'active')
  const [linked,onlyLinked]=useState(false)
  const [discard,confirmDiscard]=useState(false)
  const [busy,setBusy]=useState(false)
  useEffect(()=>{
    const dialog=ref.current!
    dialog.showModal()
    return ()=>dialog.close()
  },[])
  const message=useQuery({...opportunityQuery('sources',{contact_id:contact||'',mail_id:mail}),enabled:!!mail})
  const target=origin??message.data?.rows[0]
  const list=useQuery(opportunityQuery('list',{offset,filter:{contact_id:contact,company_id:company,keyword,source,status,due_before:endOfDay(due),
    link_kind:linked?target?.kind:undefined,link_id:linked?target?.id:undefined}}))
  const record=useQuery({...opportunityQuery('record',{id:id||''}),enabled:!!id})
  const data=record.data
  function start(contactId:string,previous?:string) {
    if(!list.data)return
    const input=blank(contactId)
    if(target)input.links=[linkOf(target)]
    input.previous_id=previous||null
    edit({input,epoch:list.data.epoch})
    create(false)
  }
  function change(original:Detail,add?:Origin) {
    const input=structuredClone(original.input)
    if(add&&!input.links.some(l=>same(l,add))) input.links.push(linkOf(add))
    edit({original,input,epoch:original.epoch})
  }
  function quit(){
    if(busy)return
    if(draft)confirmDiscard(true)
    else close()
  }
  const listData=list.data
  return createPortal(<dialog ref={ref} aria-labelledby="op-title" className="op-desk" onCancel={e=>{e.preventDefault();quit()}} onKeyDown={e=>e.stopPropagation()}>
    <div className="op-head"><div><h1 id="op-title">{draft?draft.original?'编辑商机':'新建商机':'商业机会'}</h1>
      <small>{company?'当前公司':contact?'当前联系人':'客户管理'} · 按独立采购决定跟进</small></div>
      {discard?<div className="op-bar" role="alert">放弃未保存的修改？
        <button className="button" onClick={()=>confirmDiscard(false)}>继续编辑</button>
        <button className="button" disabled={busy} onClick={()=>{edit(undefined);confirmDiscard(false)}}>放弃修改</button></div>
      :<button className="button" disabled={busy} onClick={quit}>{draft?'取消编辑':'关闭'}</button>}</div>
    {draft?<OpportunityEditor {...draft} current={data} busy={setBusy} saved={newId=>{edit(undefined);confirmDiscard(false);select(newId)}}/>:
    <div className="op-columns" data-preview={!!id||creating}>
      <section className="op-list" aria-label="商机清单">
        <div className="op-bar"><strong>{listData?listData.total+' 项商机':'商机清单'}</strong>
        <button className="button primary" disabled={!listData||!!mail&&!target} onClick={()=>contact?start(contact):create(true)}>新建商机</button></div>
        {(origin||mail)&&<p className="op-notice">{message.isError?'原信暂不可用，请核对邮件归属。':'先核对已有采购决定，选择商机后可关联当前记录。'}
          {target&&<label><input type="checkbox" checked={linked} onChange={e=>{onlyLinked(e.target.checked);page(0)}}/> 仅看已关联</label>}</p>}
        <div className="op-grid">
          <label>搜索<input type="search" placeholder="公司、客户或产品" value={keyword} onChange={e=>{search(e.target.value);page(0)}}/></label>
          <label>进展<select value={status} onChange={e=>{stage(e.target.value);page(0)}}>{Object.entries({active:'办理中',all:'全部记录',paid_sample:'含付费样品成交',review:'待核对',...stages,archived:'已归档'}).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
          <label>商机来源<input value={source} onChange={e=>{channel(e.target.value);page(0)}}/></label>
          <label>承诺截止<input type="date" value={due} onChange={e=>{date(e.target.value);page(0)}}/></label>
        </div>
        {list.isError?<button className="button" onClick={()=>list.refetch()}>清单读取失败，重试</button>:!listData?<p>正在读取…</p>:!listData.rows.length?<p>没有匹配的商机，可调整筛选或新建。</p>:null}
        {listData?.rows.map(r=><button className="op-row" key={r.id} aria-current={r.id===id} onClick={()=>{select(r.id);create(false)}}>
          <span><strong>{r.title}</strong><b>{r.archived?'归档 · ':''}{stages[r.status]}</b></span>
          <small>{[r.company,r.contact_name,r.product].filter(Boolean).join(' · ')}</small>
          {r.paid_samples>0&&<small>样品已成交 · {r.paid_samples} 单</small>}
          {!r.archived&&r.next_step&&<span>{r.next_step}</span>}<small>{r.review&&r.status!=='pending'?'需核对原件 · ':''}{r.next_due?'承诺到期 '+when(r.next_due):''}</small></button>)}
        <div className="op-bar"><button className="button" disabled={!offset} onClick={()=>page(offset-20)}>上一页</button>
          {offset/20+1}<button className="button" disabled={offset+20>=(listData?.total||0)} onClick={()=>page(offset+20)}>下一页</button></div>
      </section>
      <section key={creating?'create':id} className="op-preview" aria-label="商机详情">
        {(creating||id)&&<button className="text-button" onClick={()=>{create(false);select(undefined)}}>← 返回清单</button>}
        {creating?<Picker company={company} choose={m=>start(m.id)}/>:!id?<div className="op-empty"><h2>选择一项采购决定</h2><p>查看需求、双方承诺、原始依据和成交记录。</p></div>:
          record.isError?<><p role="alert">{errorMessage(record.error)}</p><button className="button" onClick={()=>record.refetch()}>重试</button></>:data?<>
          <div className="op-bar"><button className="button primary" onClick={()=>change(data)}>编辑与推进</button>
          {target&&(data.input.links.some(l=>same(l,target))?<strong>已关联当前记录</strong>:<button className="button" onClick={()=>change(data,target)}>关联当前记录</button>)}
          {!target&&<button className="button" onClick={()=>start(data.input.contact_id,data.id)}>另建复购</button>}</div>
          <OpportunityDetails data={data} previous={select}/></>:<p>正在读取…</p>}
      </section>
    </div>}
  </dialog>,document.body)
}
