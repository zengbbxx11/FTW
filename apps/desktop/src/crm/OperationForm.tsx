import {useState,useRef,type FormEvent} from 'react'
import {useQuery,useQueryClient} from '@tanstack/react-query'
import {actions,conditions,facts,parties,phases,options,save,type Change,type Entry,type Fields} from './operationsApi'
import {endOfDay,local,opportunityQuery,stamp} from './opportunityApi'
import {errorMessage} from './api'

export type Edit={kind:Change['kind'];row?:Entry;epoch:string;mode?:string}
function Choices({pick,chosen,contacts}:{pick:(ids:string[])=>void;chosen:string[];contacts:boolean}){
  const [keyword,search]=useState('')
  const [offset,page]=useState(0)
  const profiles=useQuery({...options('companies',{keyword},offset),enabled:!contacts})
  const people=useQuery({...opportunityQuery('candidates',{keyword,offset,company_id:'',contact_id:''}),enabled:contacts})
  const q=contacts?people:profiles
  const rows=contacts?people.data?.rows.map(r=>({id:r.id,title:r.name})):profiles.data?.rows
  return <details className="ops-choices ops-wide"><summary>{contacts?'按联系人加入':'选择独立公司'} · 已选 {chosen.length}</summary>
    <input type="search" aria-label="查找成员" placeholder="按名称搜索" value={keyword} onChange={e=>{search(e.target.value);page(0)}}/>
    {q.isError&&<button type="button" onClick={()=>q.refetch()}>读取失败，重试</button>}
    {rows?.map(r=><label key={r.id}><input type="checkbox" checked={chosen.includes(r.id)} onChange={e=>pick(e.target.checked?[...chosen,r.id]:chosen.filter(x=>x!==r.id))}/> {r.title} · {r.id.slice(0,8)}</label>)}
    {!!offset&&<button type="button" className="button" onClick={()=>page(offset-20)}>上一页</button>}
    {(contacts?people.data?.has_more:offset+20<(profiles.data?.total??0))&&<button type="button" className="button" onClick={()=>page(offset+20)}>下一页</button>}
  </details>
}
function Related({company}:{company:string}){
  const [keyword,search]=useState('')
  const [offset,page]=useState(0)
  const [selected,set]=useState('')
  const q=useQuery(opportunityQuery('list',{filter:{company_id:company,keyword,status:'all'},offset}))
  return <><label>查找相关商机<input type="search" value={keyword} onChange={e=>{search(e.target.value);page(0)}}/></label>
    <label>关联商机<select name="opportunity" value={selected} onChange={e=>set(e.target.value)}><option value="">不关联</option>
      {selected&&!q.data?.rows.some(r=>r.id===selected)&&<option value={selected}>{selected}</option>}
      {q.data?.rows.map(r=><option value={r.id} key={r.id}>{r.title}</option>)}</select></label>
    {offset>0&&<button type="button" className="button" onClick={()=>page(offset-20)}>上一页商机</button>}
    {offset+20<(q.data?.total??0)&&<button type="button" className="button" onClick={()=>page(offset+20)}>下一页商机</button>}
    {q.isError&&<button type="button" onClick={()=>q.refetch()}>读取失败，重试</button>}</>
}

export function OperationForm({edit,finish,setBusy}:{edit:Edit;finish:(message:string,id:string)=>void;setBusy:(busy:boolean)=>void}){
  const {row:r,kind,mode,epoch}=edit
  const [companies,pick]=useState<string[]>([])
  const [contacts,people]=useState<string[]>([])
  const [decision,choose]=useState(mode||'handled')
  const [party,setParty]=useState(r?.fields.waiting||'us')
  const [error,show]=useState('')
  const [pending,wait]=useState(false)
  const retry=useRef({id:'',payload:''})
  const cache=useQueryClient()
  const review=mode==='review'
  const field=(name:string,label:string,required=false,initial='',type='text')=><label key={name}>{label}{required?' *':''}<input name={name} type={type} required={required} defaultValue={initial}/></label>
  const area=(name:string,label:string,required=true)=><label className="ops-wide">{label}{required?' *':''}<textarea name={name} required={required}/></label>
  const select=(name:string,label:string,choices:Fields,initial='')=><label>{label}<select name={name} defaultValue={initial||Object.keys(choices)[0]} onChange={e=>{if(name==='decision')choose(e.target.value)}}>
    {Object.entries(choices).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault()
    if(pending)return
    const form=new FormData(e.currentTarget)
    const read=(k:string)=>String(form.get(k)??'').trim()
    const reason=read('reason'),scope=read('scope'),condition=read('condition'),basis=read('basis')
    let revision=r?.revision??0
    const id=r?.id??''
    let change:Change
    switch(kind){
      case 'coordinate':{
        const start=['opportunity','batch','company','contact'].includes(mode!)
        if(start)revision=0
        change={kind,id:start?undefined:id,subject_kind:start?mode!:r!.fields.subject_kind,subject_id:start?id:r!.fields.subject_id,
          title:start?read('title'):r!.title,action:start?'start':mode!,
          completed:mode==='claim'?r!.detail:read('completed'),unresolved:mode==='claim'?r!.basis:read('unresolved'),
          next_action:mode==='claim'?r!.fields.next_action:read('next_action')}
        break
      }
      case 'track':change={kind,subject:r!.fields.subject,target:r!.fields.target,target_version:Number(r!.fields.target_version),waiting:party,observation:read('observation'),next_action:read('next_action'),review_on:read('review_on')};break
      case 'trial_check':change={kind,waiting:read('waiting'),opportunity_id:r!.opportunity_id,opportunity_revision:Number(r!.fields.decision_revision),phase:read('phase'),observation:read('observation'),next_action:read('next_action'),review_on:read('review_on')};break
      case 'sample_date':change={kind,order_id:id,order_revision:Number(r!.fields.order_revision),paid_on:read('paid_on')||null,basis};break
      case 'research':change={kind,company_id:id,observed_at:stamp(read('observed'))!,source:read('source'),statement:read('statement'),judgment:read('judgment'),questions:read('questions'),
        facts:Object.fromEntries(Object.keys(facts).map(k=>[k,read(k)]).filter(([,v])=>v)),confirm:form.has('confirm'),opportunity_id:read('opportunity')||null};break
      case 'verify':change={kind,research_id:id,profile_revision:Number(r!.fields.profile_revision),accept:read('result')==='accept',reason};break
      case 'attribution':change={kind,...(r?.opportunity_id?{opportunity_id:id}:{company_id:id}),previous:r!.fields.recorded_source||r!.detail,source:read('source'),reason};break
      case 'batch':change={kind,title:read('title'),mode:mode!,country:read('country'),industry:read('industry'),channel:read('channel'),strategy:read('strategy'),executor:read('executor'),reason,
        since:stamp(read('since')),through:endOfDay(read('through')),company_ids:companies,contact_ids:contacts};break
      case 'enroll':change={kind,batch_id:id,company_ids:companies,contact_ids:contacts};break
      case 'batch_state':change={kind,batch_id:id,state:read('state'),note:reason};break
      case 'progress':change={kind,member_id:id,business_version:Number(r!.fields.business_version),state:read('state'),note:reason};break
      case 'respond':change={kind,signal_id:id,decision,reason,due_at:stamp(read('due'))};break
      case 'blocker':revision=Number(r!.fields.blocker_revision);change={kind,opportunity_id:id,opportunity_revision:r!.revision,condition,scope,required:read('required'),basis};break
      case 'capability':change={kind,condition,scope,product:read('product'),value:read('value'),basis,expires_at:endOfDay(read('expires'))!};break
      case 'lesson':revision=0;change={kind,opportunity_id:id,method:read('method'),scope,counterexample:read('counterexample')};break
      case 'review':change={kind,record_id:id,approve:read('result')==='accept',reason};break
    }
    if(kind==='enroll'&&!companies.length&&!contacts.length){show('请至少选择一家公司或联系人。');return}
    const payload=JSON.stringify(change)
    if(payload!==retry.current.payload)retry.current={id:crypto.randomUUID(),payload}
    try{
      wait(true);setBusy(true);show('')
      const result=await save(change,epoch,revision,retry.current.id)
      await cache.invalidateQueries({queryKey:['operations']})
      if(kind==='attribution'||kind==='sample_date')void cache.invalidateQueries({queryKey:['opportunities']})
      if(kind==='research'||kind==='verify')void cache.invalidateQueries({queryKey:['contacts']})
      finish('已保存 · '+result.affected+' 条记录 · 第 '+result.revision+' 版',result.id)
    }catch(err){show(errorMessage(err));void cache.invalidateQueries({queryKey:['operations']})}
    finally{wait(false);setBusy(false)}
  }
  return <form className="ops-form" onSubmit={submit}>
    <h2>{review?'启动历史回溯':actions[kind]}</h2>
    {r&&<div className="ops-tip"><strong>{r.title}</strong> {r.detail} {r.basis}</div>}
    <fieldset disabled={pending}>
      {kind==='coordinate'&&<>
        {mode==='claim'?<p className="ops-wide">接手后请继续处理 · {r!.fields.next_action}</p>:<>
          {['opportunity','batch','company','contact'].includes(mode!)&&field('title','任务名称',true)}
          <label className="ops-wide">已完成事项<textarea name="completed" required={mode==='finish'} defaultValue={r?.fields.subject_kind?r.detail:''}/></label>
          {mode!=='finish'?<>
            <label className="ops-wide">待核实<textarea name="unresolved" defaultValue={r?.fields.subject_kind?r.basis:''}/></label>
            <label className="ops-wide">接下来做 *<textarea name="next_action" required defaultValue={r?.fields.next_action}/></label>
          </>:<p>请确认待核实事项均已处理。原交接内容会保留在历史中。</p>}
        </>}
      </>}
      {kind==='track'&&<>
        <p className="ops-wide ops-tip">记录这项业务的内部安排，不改变客户阶段、成交或实际联系时间。</p>
        <label>等待事项<select value={party} onChange={e=>setParty(e.target.value)}>{Object.entries({...parties,paused:'暂停',resolved:'已解决'}).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        {area('observation','核实情况与依据')}
        {!['resolved','paused'].includes(party)&&<>
          <label>内部复查日 *<input type="date" name="review_on" min={local(Date.now()/1000,true)} required/></label>
          {area('next_action','下一步具体行动')}
        </>}
      </>}
      {kind==='trial_check'&&<>
        <p className="ops-wide ops-tip">仅记录内部复查，不代表已联系客户或已确认采购。客户明确下单后请在商机中登记批量成交。</p>
        {select('phase','跟进重点',phases,r?.fields.phase)}{select('waiting','等待事项',parties,r?.fields.waiting)}
        <label>下次内部复查日 *<input name="review_on" type="date" min={local(Date.now()/1000,true)} required/></label>
        {area('observation','本次核实情况与依据')}{area('next_action','下一步具体行动')}
      </>}
      {kind==='sample_date'&&<>
        <p className="ops-wide ops-tip">按实际收款日计算转批量用时。历史日期不明时可留空，不能用发货或建档日代替。付款状态和金额请在原样品单核对。</p>
        {field('paid_on','实际收款日',!r?.at,r?.at?local(r.at,true):'','date')}{area('basis','核对依据与更正理由')}
      </>}
      {kind==='research'&&<>
        {field('observed','观察时间',true,local(Date.now()/1000),'datetime-local')}{field('source','信息来源')}
        {area('statement','原始陈述')}{area('judgment','业务判断',false)}{area('questions','待核对事项',false)}
        <div className="ops-wide ops-tip">仅填写本次观察到的内容。留空保留原有资料，采购能力不明可留空。</div>
        {Object.entries(facts).map(([k,v])=><label key={k}>{v}<input name={k} placeholder={r?.fields[k]||'未知'}/></label>)}
        <Related company={r!.id}/>
        <label className="ops-wide"><span><input type="checkbox" name="confirm"/> 我已核实本次资料，更新已确认的经营概况</span></label>
      </>}
      {kind==='verify'&&<div className="ops-wide ops-tip">{Object.entries(JSON.parse(r!.fields.facts) as Fields).map(([k,value])=><p key={k}>{facts[k]||k} · {(JSON.parse(r!.fields.current_facts) as Fields)[k]||'未知'} → {value}</p>)}<p>{r!.fields.questions}</p></div>}
      {kind==='verify'&&select('result','调查结论',{reject:'不采纳',accept:'核实并采纳'})}
      {kind==='attribution'&&field('source','新的归属来源 · 未知可留空',false,r?.fields.recorded_source||r?.detail)}
      {kind==='batch'&&<>
        {field('title','批次目标',true)}{field('executor','执行者')}{field('country','国家或地区')}{field('industry','行业')}
        {field('channel','发现渠道')}{field('strategy','搜索策略')}
        {field('since',review?'建档起始日期':'计划开始',false,'','date')}{field('through',review?'建档截止日期':'计划结束',false,'','date')}
        {review&&<p className="ops-tip ops-wide">指定公司或联系人时只回溯已选对象。未指定时，按国家、行业与建档时间筛选。系统不自动补写商机、承诺或发送邮件。</p>}
      </>}
      {(kind==='batch'||kind==='enroll')&&<>
        <Choices chosen={companies} pick={pick} contacts={false}/><Choices chosen={contacts} pick={people} contacts/>
      </>}
      {kind==='batch_state'&&select('state','任务状态',{active:'继续',paused:'暂停',complete:'结束'},r?.state)}
      {kind==='progress'&&select('state','核查结果',{checked:'已查',review:'需要复核',skipped:'跳过',pending:'重新打开'})}
      {kind==='respond'&&<>
        {select('decision','处理方式',mode==='done'?{done:'已完成',cancelled:'取消待办'}:{handled:'已处理',later:'稍后查看',ignored:'忽略',task:'转为明确待办'},decision)}
        {['later','task'].includes(decision)&&field('due','提醒时间',true,'','datetime-local')}
      </>}
      {(kind==='capability'||kind==='blocker')&&<>
        {kind==='capability'&&field('product','产品或型号',true)}
        {select('condition','经营条件',kind==='blocker'?conditions:Object.fromEntries(Object.entries(conditions).filter(([k])=>k!=='other')),r?.fields.condition)}
        {kind==='capability'?field('value','现行条件值',true):field('required','客户实际需求值',true,r?.fields.required)}
        {field('scope','适用范围',true,r?.fields.scope)}
        <p className="ops-tip ops-wide">起订量用件数，交期用天数。其他条件按同一产品、范围和要求精确核对。仅担心库存时请选择其他原因。</p>
        {kind==='capability'&&field('expires','有效期至',true,'','date')}
        {area('basis','确认来源与依据')}
      </>}
      {kind==='lesson'&&<>
        <p className="ops-tip ops-wide">提炼可复用的沟通方法。请去掉客户身份、专属价格、附件和历史承诺。</p>
        {area('method','可复用的方法')}{area('scope','适用条件与不适用情形')}{area('counterexample','反例或局限',false)}
      </>}
      {kind==='review'&&select('result','人工审核',r?.state==='proposed'?{decline:'停用',accept:'确认采用'}:{decline:'停用'})}
      {['review','batch','attribution','verify','progress','respond','batch_state'].includes(kind)&&area('reason',kind==='batch'?'筛选理由':'处理依据与交接说明')}
    </fieldset>
    <footer>{error&&<strong role="alert">{error}</strong>}<button className="button primary" disabled={pending}>{pending?'保存中…':'保存记录'}</button></footer>
  </form>
}
