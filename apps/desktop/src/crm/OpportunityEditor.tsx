import { useRef, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { errorMessage, request } from './api'
import { caption, Picker, Snapshot } from './OpportunityDetails'
import { linkOf, local, opportunityCall, opportunityQuery, same, stages, states, stamp, type Input, type Detail, type Source, type Commitment } from './opportunityApi'

function Person({id}:{id:string}){
  const q=useQuery({queryKey:['opportunities','person',id],queryFn:()=>request({action:'get_contact',id},'contact')})
  return <strong>{q.data?.record.input.display_name||id}</strong>
}
function SourcePicker({contact,choose}:{contact:string;choose:(s:Source)=>void}){
  const [keyword,search]=useState('')
  const [offset,page]=useState(0)
  const q=useQuery(opportunityQuery('sources',{contact_id:contact,keyword,offset}))
  return <section className="op-block"><label>查找原件<input placeholder="跟进、报价、邮件主题或单据" value={keyword} onChange={e=>{search(e.target.value);page(0)}}/></label>
    {q.isError&&<button type="button" onClick={()=>q.refetch()}>读取失败，重试</button>}
    {q.data&&!q.data.rows.length&&<p>没有匹配的原件</p>}
    {q.data?.rows.map(s=><button key={s.kind+s.id} type="button" className="op-row" onClick={()=>choose(s)}>{caption(s)}</button>)}
    {!!offset&&<button className="button" type="button" onClick={()=>page(offset-20)}>上一页</button>}
    {q.data?.has_more&&<button className="button" type="button" onClick={()=>page(offset+20)}>下一页</button>}</section>
}
const zone=()=>Intl.DateTimeFormat().resolvedOptions().timeZone
function CommitmentFields({c,change}:{c:Commitment;change:(v:Partial<Commitment>)=>void}){
  return <section className="op-note op-grid">
    <label>责任方<select value={c.party} onChange={e=>change({party:e.target.value})}><option value="us">我方</option><option value="customer">客户</option></select></label>
    <label>状态<select value={c.state} onChange={e=>change({state:e.target.value})}>{Object.entries(states).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
    <label>约定事项<input required value={c.text} onChange={e=>change({text:e.target.value})}/></label>
    <label>约定依据<input required value={c.basis} onChange={e=>change({basis:e.target.value})}/></label>
    <label>到期时间 · 本地<input type={c.date_only?'date':'datetime-local'} value={local(c.due_at,c.date_only)} onChange={e=>change({due_at:stamp(e.target.value),zone:zone()})}/></label>
    <label><span><input type="checkbox" checked={c.date_only} onChange={e=>change({date_only:e.target.checked,due_at:stamp(local(c.due_at,e.target.checked)),zone:zone()})}/> 只约定日期</span><small>{c.zone} · 无日期可留空</small></label>
    <label className="op-wide">改期、完成或取消说明<input value={c.outcome} onChange={e=>change({outcome:e.target.value})}/></label>
  </section>
}

type Props={input:Input;original?:Detail;epoch:string;current?:Detail;busy:(v:boolean)=>void;saved:(id:string)=>void}
export function OpportunityEditor({input,original,epoch,current,busy,saved}:Props){
  const [i,set]=useState(input)
  const [error,report]=useState('')
  const [pending,wait]=useState(false)
  const [people,pick]=useState(false)
  const [person,inspect]=useState('')
  const [sources,store]=useState(original?.sources||[])
  const [base,rebase]=useState(original)
  const retry=useRef({payload:'',id:''})
  const cache=useQueryClient()
  const stale=base&&current&&base.id===current.id&&(base.revision!==current.revision||base.epoch!==current.epoch)
  const patch=(v:Partial<Input>)=>set({...i,...v})
  async function submit(e:FormEvent){
    e.preventDefault()
    if(pending||stale)return
    wait(true);busy(true);report('')
    const args={input:i,id:base?.id,expected_epoch:epoch,expected_revision:base?.revision}
    const payload=JSON.stringify(args)
    if(retry.current.payload!==payload)retry.current={payload,id:crypto.randomUUID()}
    try{
      const r=await opportunityCall('saved',{...args,request_id:retry.current.id})
      void cache.invalidateQueries({queryKey:['opportunities']})
      void cache.invalidateQueries({queryKey:['development-overview']})
      void cache.invalidateQueries({queryKey:['operations']})
      saved(r.id)
    }catch(err){
      report(errorMessage(err))
      void cache.invalidateQueries({queryKey:['opportunities']})
    }finally{wait(false);busy(false)}
  }
  function text(key:'title'|'product'|'quantity'|'budget'|'progress'|'next_step'|'source'|'enterprise_source'|'reason'|'resume_when'|'decision_basis',label:string,required=false){
    return <label>{label}<input required={required} value={i[key]} onChange={e=>patch({[key]:e.target.value})}/></label>
  }
  return <form className="op-edit" onSubmit={submit}>
    <fieldset disabled={pending}><div className="op-bar"><h2>采购需求</h2><Person id={i.contact_id}/>{i.previous_id&&<small>复购 · {i.previous_id}</small>}</div>
      <div className="op-grid">
        <label>具体需求 *<textarea required value={i.need} onChange={e=>patch({need:e.target.value})}/></label>
        <label>发生依据 *<textarea required placeholder="客户明确提出的需求与出处" value={i.evidence} onChange={e=>patch({evidence:e.target.value})}/></label>
        {text('title','商机名称 · 默认取需求摘要')}
        <label>需求发生时间 *<input type="datetime-local" required value={local(i.occurred_at)} onChange={e=>patch({occurred_at:stamp(e.target.value)||0})}/></label>
        {text('product','产品或型号')}{text('quantity','意向数量')}{text('budget','预算与币种')}
        <label>当前进展<select value={i.status} onChange={e=>patch({status:e.target.value,won_at:e.target.value==='won'?i.won_at:null})}>
          {Object.entries(stages).filter(([k])=>k!=='pending'||!original||original.input.status==='pending').map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        <small>付费样品按样品单单独计成交。批量采购明确下单后，再选择批量已成交。</small>
        {text('progress','最新进展')}{text('next_step','下一步')}
        {original?.input.enterprise_source?<p>建档时的企业来源 · {original.input.enterprise_source}<br/>当前企业来源 · {original.enterprise_source??original.input.enterprise_source}</p>:text('enterprise_source','企业首次来源')}
        {original?.input.source?<p>本次商机来源 · {original.input.source}<br/>如需更正，请在客户经营中核对来源。</p>:text('source','本次商机来源')}
        {i.status==='pending'&&<p className="op-notice">核实后再选择正式进展。暂不计入商机和成交统计，不能登记承诺或关联单据。无独立需求可归档。</p>}
        {text('reason','暂缓、未成交或更正原因',original?.input.status==='won'&&i.status!=='won')}
        {text('resume_when','恢复条件或时间')}
        {i.status==='won'&&<><label>实际成交时间 *<input required type="datetime-local" value={local(i.won_at)} onChange={e=>patch({won_at:stamp(e.target.value)})}/></label>
          {text('decision_basis','客户明确批量下单或已确认批量订单的依据 *',true)}</>}
      </div>
      <div className="op-bar"><h2>双方承诺</h2><button type="button" className="button" onClick={()=>patch({commitments:[...i.commitments,{id:crypto.randomUUID(),party:'us',state:'open',text:'',basis:'',date_only:true,due_at:null,zone:zone(),outcome:''}]})}>新增承诺</button></div>
      {i.commitments.map(c=><div key={c.id}><CommitmentFields c={c} change={v=>patch({commitments:i.commitments.map(x=>x===c?{...c,...v}:x)})}/>
        {!base?.input.commitments.some(x=>x.id===c.id)&&<button type="button" className="text-button" onClick={()=>patch({commitments:i.commitments.filter(x=>x!==c)})}>移除本次新增承诺</button>}</div>)}
      <div className="op-bar"><h2>参与人与原始依据</h2><button type="button" className="button" onClick={()=>pick(!people)}>{people?'收起':'添加同公司参与人'}</button></div>
      {people&&<Picker contact={i.contact_id} choose={m=>{if(![i.contact_id,...i.participants].includes(m.id))patch({participants:[...i.participants,m.id]});pick(false)}}/>}
      {[i.contact_id,...i.participants].map(id=><div className="op-bar" key={id}><Person id={id}/>
        <button type="button" className="button" onClick={()=>inspect(person===id?'':id)}>{person===id?'收起':'选择原件'}</button>
        {id!==i.contact_id&&<button type="button" className="text-button" onClick={()=>{inspect('');patch({participants:i.participants.filter(x=>x!==id)})}}>移除参与人</button>}</div>)}
      {person&&<SourcePicker key={person} contact={person} choose={s=>{
        store([...sources.filter(x=>!same(x,s)),s])
        patch({links:i.links.some(l=>same(l,s))?i.links.map(l=>same(l,s)?{...l,revision:s.revision}:l):[...i.links,linkOf(s)]})
        inspect('')
      }}/>}
      {i.links.map(l=>{
        const s=sources.find(x=>same(x,l))
        const update=(v:Partial<typeof l>)=>patch({links:i.links.map(x=>x===l?{...x,...v}:x)})
        return <section className="op-note" key={l.kind+l.id}>
          <div className="op-bar"><strong>{s?caption(s):(l.kind==='activity'?'跟进':'单据')+' · '+l.id}</strong>第 {l.revision} 版
          {s&&l.revision!==s.revision&&<button type="button" className="button" onClick={()=>update({revision:s.revision})}>已核对第 {s.revision} 版</button>}
          <button type="button" className="text-button" onClick={()=>patch({links:i.links.filter(x=>x!==l)})}>取消关联</button></div>
          <div className="op-grid"><label>对应型号或范围<input value={l.scope} onChange={e=>update({scope:e.target.value})}/></label>
          {l.kind==='order'&&<label>分配金额 · 仅已确认批量订单<input inputMode="decimal" placeholder="单独关联默认全额" value={l.allocation||''} onChange={e=>update({allocation:e.target.value||null})}/></label>}</div>
        </section>
      })}
      {stale&&<section className="op-notice" role="alert"><h3>当前资料已变化，本次输入已保留</h3>
        <div className="op-grid"><div>原第 {base.revision} 版<Snapshot input={base.input}/></div><div>最新第 {current.revision} 版<Snapshot input={current.input}/></div></div>
        {epoch===current.epoch?<button type="button" className="button" onClick={()=>{const merged={...current.input}
          for(const key of Object.keys(i) as (keyof Input)[]){
            if(JSON.stringify(i[key])!==JSON.stringify(base.input[key]))Object.assign(merged,{[key]:i[key]})
          }
          set(merged);rebase(current);store(current.sources);report('')}}>保留我改过的字段，其余采用最新版本</button>:<p>工作台已恢复，请重新打开。</p>}</section>}
    </fieldset>
    <footer className="op-bar"><label><input type="checkbox" disabled={pending} checked={i.archived} onChange={e=>patch({archived:e.target.checked})}/> 归档商机</label>
      {error&&<span role="alert">{error}</span>}<button className="button primary" disabled={pending||!!stale}>{pending?'保存中…':'保存商机'}</button></footer>
  </form>
}
