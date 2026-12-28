import { DatabaseSync } from 'node:sqlite'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import { createInterface } from 'node:readline'

const executable = path.resolve(process.argv[2] ?? 'target/debug')
const base = path.resolve('.ftw-dev')
await mkdir(base, { recursive: true })
const profile = await mkdtemp(path.join(base, 'operations-fixture-'))
const core = spawn(path.join(executable, 'ftw-core.exe'), ['serve', '--dev-root', profile], { windowsHide: true, stdio: 'ignore' })
function startClient(scope){
  const client = spawn(path.join(executable, 'ftw-mcp.exe'), ['--dev-root', profile,...(scope?['--tools',scope]:[])], { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] })
  const lines = createInterface({ input: client.stdout })
  const pending = new Map()
  let next = 0
  lines.on('line', line => {
    const message = JSON.parse(line)
    pending.get(message.id)?.(message)
  })
  function send(method, params = {}) {
    const id = ++next
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Timed out: ${method}`)) }, 25_000)
      pending.set(id, response => { clearTimeout(timer); pending.delete(id); resolve(response) })
      client.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    })
  }
  return {client,send,lines}
}
const {client,send,lines}=startClient()
async function call(name, fields = {}) {
  const response = await send('tools/call', { name, arguments: fields })
  assert.ok(!response.error && !response.result?.isError, JSON.stringify(response))
  return JSON.parse(response.result.content[0].text)
}

try {
  const init = await send('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'ftw-orders-fixture', version: '1' } })
  assert.equal(init.result.protocolVersion, '2025-06-18')
  client.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
  const tools = (await send('tools/list')).result.tools
  assert.ok(tools.some(t=>t.name==='manage_opportunities'))
  assert.ok(tools.some(t=>t.name==='manage_customer_operations'))
  const op = async command => (await call('manage_opportunities',{command})).data
  const ids=[]
  for (const name of ['Purchasing','Engineering','Other']) ids.push((await call('create_customer',{request_id:'op-customer-'+name,display_name:name})).id)
  const db=new DatabaseSync(path.join(profile,'data','workbench.db'),{timeout:5000})
  db.exec("INSERT INTO crm_company_profiles(id,name) VALUES ('one','Fixture'),('two','Fixture')")
  ids.forEach((id,n)=>db.prepare('INSERT INTO crm_company_memberships(contact_id,company_id) VALUES (?,?)').run(id,n===2?'two':'one'))
  const [buyer,engineer,other]=ids
  const now=Math.floor(Date.now()/1000)-100
  db.prepare("INSERT INTO activities(id,contact_id,event_type,occurred_at,summary,details,source,actor_id) VALUES ('act1',?,'chat',?,'two models','Fixture','manual','desktop-user')").run(engineer,now)
  const input={contact_id:buyer,title:'',need:'800 pieces',product:'A',status:'quoted',evidence:'Customer brief',occurred_at:now,
    progress:'Two tiers',next_step:'Send specs',reason:'',resume_when:'',enterprise_source:'',source:'Show',decision_basis:'',archived:false,
    participants:[engineer],links:[{kind:'activity',id:'act1',revision:1,scope:'A'}],
    commitments:[{id:'promise-1',party:'us',text:'Specs',basis:'call',due_at:now,date_only:false,zone:'Asia/Shanghai',state:'open',outcome:''}]}
  const ops=async command=>(await call('manage_customer_operations',{command})).data
  const page=(section,filter={},offset=0)=>ops({action:'page',section,filter,offset})
  const {epoch}=await page('companies')
  let seq=0
  const change=(change,expected_revision=0,client='A')=>({action:'apply',request_id:'operation-'+(++seq),expected_epoch:epoch,expected_revision,client,change})
  const write=(...args)=>ops(change(...args))
  async function denied(command,code){
    const r=await send('tools/call',{name:'manage_customer_operations',arguments:{command}})
    assert.ok(r.result?.isError&&JSON.stringify(r).includes(code),JSON.stringify(r))
  }
  const sections=['companies','research','batches','members','enterprise_sources','opportunity_sources','value','signals','tasks','cases','blockers','capabilities','lessons','patterns','handoff']
  for(const section of sections){
    try { assert.equal((await page(section)).epoch,epoch) }catch(e){console.log(section);throw e}
  }
  const research={kind:'research',company_id:'one',observed_at:now,source:'Catalog',statement:'A brand',judgment:'Verify OEM',questions:'MOQ?',facts:{brand:'A',purchasing:'500'}}
  const initial=change(research,1)
  for (const [name,args,code] of [
    ['create_customer',{request_id:'short',display_name:'Invalid request fixture'},'agent_request_id_invalid'],
    ['manage_customer_operations',{command:{...initial,request_id:'invalid key'}},'crm_invalid_field']
  ]) {
    const failure=(await send('tools/call',{name,arguments:args})).result
    assert(failure.isError)
    assert.equal(failure.structuredContent.code,code)
    assert.equal(failure.structuredContent.retryable,false)
    assert.match(failure.structuredContent.hint,/request_id of 8-120/)
    assert(failure.content[0].text.includes(failure.structuredContent.hint))
  }
  const r=await ops(initial)
  assert.deepEqual(await ops(initial),r)
  assert.deepEqual(await ops({action:'receipt',request_id:initial.request_id}),r)
  const otherClient=startClient()
  try {
    const reply=await otherClient.send('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'peer-two',version:'1'}})
    assert.equal(reply.result.protocolVersion,'2025-11-25')
    otherClient.client.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n')
    const remote=command=>otherClient.send('tools/call',{name:'manage_customer_operations',arguments:{command}})
    const ack=await remote({action:'receipt',request_id:initial.request_id})
    assert.deepEqual(JSON.parse(ack.result.content[0].text).data,r)
    const task=await write({kind:'batch',mode:'development',title:'Parallel',country:'DE',industry:'Parts',channel:'Search',strategy:'catalog',executor:'A',reason:'scope',company_ids:['two']})
    const changeState={kind:'batch_state',batch_id:task.id,state:'paused',note:'handoff'}
    const req=change(changeState,1)
    const counter=()=>db.prepare("SELECT revision FROM app_change_counters WHERE domain='operations'").get().revision
    const before=counter()
    const started=performance.now()
    const pair=await Promise.all([send('tools/call',{name:'manage_customer_operations',arguments:{command:req}}),remote(change(changeState,1,'B'))])
    assert.equal(pair.filter(x=>x.result.isError).length,1)
    assert.match(JSON.stringify(pair),/crm_revision_conflict/)
    const readBack=await remote({action:'page',section:'batches',filter:{keyword:'Parallel'}})
    assert.equal(JSON.parse(readBack.result.content[0].text).data.rows[0].revision,2)
    assert.equal(counter(),before+1)
    console.log('Two-client race and fresh read, ms', (performance.now()-started).toFixed(1))
  } finally {
    otherClient.lines.close()
    otherClient.client.stdin.end()
    if(otherClient.client.exitCode===null)await new Promise(resolve=>otherClient.client.once('exit',resolve))
  }
  await denied({...initial,client:'B'},'request_id_reused')
  await denied({...initial,expected_epoch:'old'},'opportunity_epoch')
  await denied(change({...research,confirm:true},1),'crm_read_only')
  await denied(change({kind:'verify',accept:true,research_id:r.id,profile_revision:1,reason:'No'},1),'crm_read_only')
  assert.equal((await page('research')).total,1)
  db.prepare("INSERT INTO ops_profiles VALUES ('one',?,?,?)").run(JSON.stringify(research.facts),now,r.id)
  db.prepare("UPDATE ops_research SET state='confirmed' WHERE id=?").run(r.id)
  await write({...research,observed_at:now+1,questions:''},1)
  assert.equal((await page('research',{state:'unchanged'})).total,1)
  const conflict=await write({...research,observed_at:now+2,facts:{purchasing:'100'}},1)
  assert.equal((await page('research',{state:'conflict'})).total,1)
  assert.equal((await page('companies',{company_id:'one'})).rows[0].fields.purchasing,'500')
  assert.equal((await page('signals',{state:'exception'})).total,1)
  db.prepare("UPDATE ops_research SET state='rejected' WHERE id=?").run(conflict.id)
  const batch={kind:'batch',mode:'development',title:'One',country:'Test',industry:'Parts',channel:'Platform',strategy:'Search',executor:'A',reason:'fit',company_ids:['one']}
  const b1=await write(batch)
  await write({...batch,title:'Two',contact_ids:[engineer]})
  assert.equal((await write({kind:'enroll',batch_id:b1.id,company_ids:['one'],contact_ids:[buyer,engineer]},1)).affected,0)
  await denied(change({...batch,mode:'review'}),'crm_read_only')
  const member=(await page('members',{batch_id:b1.id})).rows[0]
  const progress={kind:'progress',member_id:member.id,state:'checked',business_version:Number(member.fields.business_version),note:'verified'}
  await write({kind:'batch_state',batch_id:b1.id,state:'paused',note:'hold'},2)
  await denied(change(progress,1),'crm_read_only')
  await write({kind:'batch_state',batch_id:b1.id,state:'active',note:'next'},3)
  await write(progress,1,'B')
  await denied(change(progress,1),'crm_revision_conflict')
  assert.equal((await page('members',{state:'checked'})).total,1)
  async function sale(key,amount,source,days,contact_id=buyer){
    const order=(await call('manage_customer_order',{request_id:'op-order-'+key,command:{action:'save',input:{contact_id,kind:'bulk',title:key,status:'confirmed',currency:'USD',total_override:String(amount)}}})).data
    const t=now-86400*days
    return op({action:'save',request_id:'purchase-'+key,expected_epoch:epoch,input:{...input,source,enterprise_source:'Search',occurred_at:t,won_at:t,status:'won',decision_basis:'confirmed',commitments:[],links:[{kind:'order',id:order.id,revision:order.revision,scope:key}]}})
  }
  const a=await sale('first',5000,'Fair',91)
  await sale('second',3000,'Platform',61,engineer)
  assert.equal((await page('members',{state:'changed'})).total,1)
  for(const section of ['enterprise_sources','opportunity_sources']){
    const s=await page(section,{batch_id:b1.id})
    assert.equal(s.stats.companies,1)
    assert.equal(s.stats.opportunities,2)
    assert.equal(s.stats.won,2)
    assert.equal(s.stats.amounts.USD,'8000')
    assert.equal(s.total,section==='enterprise_sources'?1:2)
    assert.equal(Object.keys(s.stats.groups).length,s.total)
  }
  const attr={kind:'attribution',previous:'Fair',opportunity_id:a.id,source:'Referral',reason:'Evidence'}
  await denied(change(attr),'crm_read_only')
  assert.equal((await page('value',{company_id:'one'})).rows[0].fields.amounts,'{"USD":"8000"}')
  await sale('third',1500,'Fair',31)
  const repeat=(await page('signals')).rows.find(x=>x.title==='复购调查')
  assert.ok(repeat)
  await write({kind:'respond',signal_id:repeat.id,decision:'ignored',reason:'hold'})
  assert.ok(!(await page('signals')).rows.some(x=>x.id===repeat.id))
  const signal=(await page('signals')).rows.find(x=>x.title==='企业变化')
  await write({kind:'respond',signal_id:signal.id,decision:'task',reason:'Research',due_at:now+10000})
  assert.equal((await page('tasks',{state:'task'})).total,1)
  await write({kind:'respond',signal_id:signal.id,decision:'done',reason:'Done'},1)
  assert.equal((await page('tasks',{state:'task'})).total,0)
  const lost=await op({action:'save',request_id:'purchase-lost',expected_epoch:epoch,input:{...input,reason:'MOQ 500',quantity:'200',status:'lost',commitments:[],links:[]}})
  const blocker={kind:'blocker',opportunity_id:lost.id,opportunity_revision:1,scope:'EU',condition:'moq',required:'200',basis:'customer order size'}
  await write(blocker)
  const cap=await write({kind:'capability',product:'A',scope:'EU',condition:'moq',value:'100',basis:'factory',expires_at:now+30000})
  const lesson=await write({kind:'lesson',opportunity_id:a.id,method:'Use a test sheet',scope:'Samples',counterexample:'Rush orders'})
  for(const record_id of [cap.id,lesson.id])await denied(change({kind:'review',record_id,approve:true,reason:'verify'},1),'crm_read_only')
  const matches=async()=> (await page('signals')).rows.filter(r=>r.title==='经营条件变化')
  assert.equal((await matches()).length,0)
  db.prepare("UPDATE ops_knowledge SET state='confirmed' WHERE id=?").run(cap.id)
  assert.equal((await matches()).length,1)
  await write({...blocker,required:'50'},1)
  assert.equal((await matches()).length,0)
  await write({...blocker,required:'200',condition:'other'},2)
  assert.equal((await matches()).length,0)
  await write(blocker,3)
  db.prepare("INSERT INTO contact_methods(id,contact_id,kind,value,normalized,label,is_primary,is_verified,position) VALUES('fixture-method',?,'email','test@example.test','test@example.test','',1,1,0)").run(buyer)
  db.exec("INSERT INTO suppression_list(normalized) VALUES('example.test')")
  assert.equal((await matches()).length,0)
  db.exec("DELETE FROM suppression_list WHERE normalized='example.test'")
  const pending=await op({action:'save',request_id:'future-promise',expected_epoch:epoch,input:{...input,need:'later',links:[],commitments:[{...input.commitments[0],due_at:now+86400*30}]}})
  assert.equal((await matches()).length,0)
  const updated=(await op({action:'get',id:pending.id})).input
  updated.commitments[0].state='done'
  await op({action:'save',request_id:'fulfilled-promise',expected_epoch:epoch,expected_revision:1,id:pending.id,input:updated})
  assert.equal((await matches()).length,1)
  const today=await page('today',{through:now+86400})
  assert.equal(today.rows[0].fields.suggestions,'1')
  db.exec("INSERT INTO local_secrets VALUES ('fixture',x'00')")
  db.exec("INSERT INTO email_accounts(id,display_name,email_address,smtp_host,smtp_port,smtp_security,smtp_username,secret_ref) VALUES ('acct','Fixture','test@example.test','invalid.example.test',465,'tls','test','fixture')")
  db.prepare("INSERT INTO email_drafts(id,contact_id,account_id,recipient,subject,body_text,attachments_json,source,state) VALUES('draft',?,'acct','test@example.test','Fixture','body','[]','manual','smtp_accepted')").run(buyer)
  db.exec("INSERT INTO email_approvals(id,draft_id,revision,content_sha256,approved_by_user,expires_at) VALUES('approved','draft',1,'hash','user',1)")
  db.exec("INSERT INTO email_outbox_jobs(id,draft_id,approval_id,revision,message_id_header,state,business_purpose) VALUES('outbox','draft','approved',1,'synthetic','smtp_accepted','first_outreach')")
  db.prepare("INSERT INTO email_messages(id,contact_id,account_id,outbox_id,message_id_header,from_address,to_address,subject,body_text,submitted_at) VALUES('sent',?,'acct','outbox','synthetic','sender@example.test','test@example.test','Fixture','body',unixepoch()-1000)").run(buyer)
  assert.equal((await matches()).length,0)
  assert.equal((await page('signals',{state:'exception'})).total,1)
  for (const section of ['signals','agenda']) {
    const scoped=await page(section,{company_id:'one',state:'exception'})
    assert.equal(scoped.rows.filter(x=>x.fields.origin==='sync_gap').length,1)
    assert.equal((await page(section,{company_id:'two',state:'exception'})).rows.filter(x=>x.fields.origin==='sync_gap').length,0)
  }
  db.exec("INSERT INTO imap_sync_state(account_id,folder,uid_validity,last_uid,last_sync,outcome) VALUES('acct','INBOX',1,1,unixepoch(),'ok')")
  assert.equal((await matches()).length,1)
  db.exec("UPDATE email_drafts SET state='delivery_unknown' WHERE id='draft'")
  assert.equal((await matches()).length,0)
  assert.equal((await page('signals',{state:'exception'})).total,1)
  db.exec("UPDATE email_drafts SET state='smtp_accepted' WHERE id='draft'")
  db.prepare("UPDATE ops_knowledge SET expires=1 WHERE id=?").run(cap.id)
  assert.equal((await matches()).length,0)
  assert.equal((await page('patterns')).rows[0].fields.won,'3')
  assert.ok((await page('handoff')).rows.length>0)
  assert.equal((await page('capabilities')).rows[0].state,'expired')
  // A pending request can be handed off without inflating the sales funnel.
  const loose=(await call('create_customer',{request_id:'audit-loose-buyer',display_name:'Loose'})).id
  const pendingInput={...input,contact_id:loose,participants:[],links:[],commitments:[],need:'Check quantity',status:'pending'}
  const beforePending=(await page('opportunity_sources')).total
  const lead=await op({action:'save',request_id:'audit-pending',expected_epoch:epoch,input:pendingInput})
  assert.equal((await page('opportunity_sources')).total,beforePending)
  assert.ok((await op({action:'list',filter:{status:'review'}})).rows.some(x=>x.id===lead.id))
  assert.ok((await op({action:'today',through:now+1000})).rows.some(x=>x.id===lead.id&&x.review))
  const withPromise=await send('tools/call',{name:'manage_opportunities',arguments:{command:{action:'save',request_id:'audit-bad-pending',expected_epoch:epoch,input:{...pendingInput,commitments:input.commitments}}}})
  assert.match(JSON.stringify(withPromise),/pending_evidence/)
  const reviewBatch=await write({...batch,title:'Loose batch',company_ids:[],contact_ids:[loose]})
  const overlap=await write({...batch,title:'Overlap',contact_ids:[loose]})
  const work=async id=>(await page('members',{batch_id:id})).rows
  const checkMember=async m=>write({...progress,member_id:m.id,business_version:Number(m.fields.business_version)},m.revision)
  const firstMember=(await work(reviewBatch.id))[0]
  await checkMember(firstMember)
  const wonInput={...pendingInput,status:'won',won_at:now,decision_basis:'Buyer placed the order'}
  await op({action:'save',id:lead.id,expected_revision:1,request_id:'audit-confirm',expected_epoch:epoch,input:wonInput})
  const looseReport=await page('opportunity_sources',{batch_id:reviewBatch.id})
  assert.equal(looseReport.total,1)
  assert.equal(looseReport.stats.companies,0)
  assert.equal(looseReport.stats.without_order,1)
  assert.equal(looseReport.stats.unassigned,1)
  assert.equal((await work(reviewBatch.id))[0].state,'changed')
  assert.equal((await page('batches',{keyword:'Loose batch'})).rows[0].fields.checked,'0')
  await checkMember((await work(reviewBatch.id))[0])
  db.prepare("INSERT INTO crm_company_memberships(contact_id,company_id) VALUES (?,'one')").run(loose)
  for (const id of [reviewBatch.id,overlap.id]){
    const members=await work(id)
    assert.equal(members.length,1)
    assert.equal(members[0].company_id,'one')
    assert.equal(members[0].state,'changed')
    assert.equal((await page('enterprise_sources',{batch_id:id})).total,1)
    assert.equal((await page('opportunity_sources',{batch_id:id,opportunity_id:lead.id})).total,1)
    await checkMember(members[0])
  }
  assert.equal((await page('handoff',{batch_id:reviewBatch.id})).total,4)
  assert.ok((await page('handoff',{company_id:'one',keyword:'audit-confirm'})).total)
  assert.equal((await page('cases',{product:'Aa'})).total,0)
  assert.ok((await page('cases',{product:'A'})).total>0)
  assert.equal((await page('lessons',{product:'A'})).total,1)
  const attributed=await page('opportunity_sources',{opportunity_id:a.id})
  assert.equal(attributed.rows[0].fields.amounts,'{"USD":"5000"}')
  assert.equal(attributed.stats.without_order,0)
  const unlinked=(await call('manage_customer_order',{request_id:'audit-unlinked',command:{action:'save',input:{contact_id:loose,kind:'bulk',title:'Historical order',status:'confirmed',currency:'EUR',total_override:'22.75'}}})).data
  assert.ok(unlinked.id)
  const companyValue=(await page('value',{company_id:'one'})).rows[0].fields
  assert.deepEqual(JSON.parse(companyValue.amounts),{EUR:'22.75',USD:'9500'})
  assert.equal(companyValue.orders,'4')
  assert.deepEqual((await page('enterprise_sources',{company_id:'one'})).stats.amounts,{USD:'9500'})
  db.exec("INSERT INTO ops_attribution(id,company_id,source,previous,reason,revision) VALUES('manual','one','Referral','Search','verified',1)")
  const corrected=await op({action:'get',id:a.id})
  assert.equal(corrected.enterprise_source,'Referral')
  assert.equal(corrected.input.enterprise_source,'Search')
  assert.equal((await work(reviewBatch.id))[0].state,'changed')
  // Correcting a case retires its previous recommendation until verified again.
  db.prepare("UPDATE ops_knowledge SET state='confirmed' WHERE id=?").run(lesson.id)
  await op({action:'save',request_id:'audit-case-reason',expected_epoch:epoch,id:a.id,expected_revision:corrected.revision,input:{...corrected.input,decision_basis:'Corrected purchase evidence'}})
  assert.equal((await page('lessons',{product:'A'})).rows[0].state,'proposed')
  const originalSignal=(await page('signals')).rows.find(r=>r.title==='企业变化')
  assert.equal(originalSignal,undefined)
  const newObservation=await write({...research,facts:{brand:'B'},observed_at:now+3},1)
  db.prepare("UPDATE ops_research SET state='confirmed' WHERE id=?").run(newObservation.id)
  db.prepare("UPDATE ops_profiles SET research_id=?,facts=? WHERE company_id='one'").run(newObservation.id,JSON.stringify({brand:'B'}))
  const reviewed=(await page('signals')).rows.find(r=>r.title==='企业变化')
  assert.equal(reviewed.id,'research/'+newObservation.id)
  const recheck=await write({...research,facts:{brand:'B'},observed_at:now+4,questions:''},1)
  db.prepare("UPDATE ops_research SET state='confirmed' WHERE id=?").run(recheck.id)
  db.prepare("UPDATE ops_profiles SET research_id=? WHERE company_id='one'").run(recheck.id)
  assert.equal((await page('signals')).rows.find(r=>r.title==='企业变化').id,reviewed.id)
  await write({kind:'respond',signal_id:reviewed.id,decision:'ignored',reason:'unchanged'})
  assert.ok(!(await page('signals')).rows.some(r=>r.title==='企业变化'))
  console.log('Corrected case, confirmed new brand, unchanged repeat and notification dismissal passed.')
  console.log('Pending demand, contact promotion, batch overlap, assigned and historical revenue, report details and scoped handoff passed.')
  // Two sample payments for one decision, distinct from its bulk close.
  const sample=async (key,fields,contact_id=buyer)=>{
    const command={action:'save',input:{kind:'sample',title:key,contact_id,status:'evaluating',currency:'CNY',...fields}}
    return (await call('manage_customer_order',{request_id:'sample-order-'+key,command})).data
  }
  const onePaid=await sample('paid',{payment_status:'paid',paid_amount:'1099.10',total_override:'1099.10'})
  const twoPaid=await sample('partial',{payment_status:'部分收款',paid_amount:'50',items:[{model:'A',quantity:'2',unit_price:'60.50'}]},engineer)
  await sample('free',{payment_status:'免费',total_override:'0'})
  await sample('review',{total_override:'254.88'})
  await sample('refund',{payment_status:'refunded',total_override:'8',paid_amount:'8'})
  const sampleLink=x=>({kind:'order',id:x.id,revision:x.revision,scope:'A'})
  const paidProject=await op({action:'save',request_id:'audit-sample-project',expected_epoch:epoch,input:{...input,occurred_at:now-86400*70,source:'Direct',status:'testing',links:[sampleLink(onePaid),sampleLink(twoPaid)],commitments:[]}})
  const getSales=async(filter={})=>page('sample_sales',filter)
  const sales=await getSales()
  assert.equal(sales.total,5)
  const stats=sales.stats.sample_sales
  assert.equal(stats.orders,2)
  assert.equal(stats.customers,1)
  assert.deepEqual(stats.amounts,{CNY:'1220.1'})
  assert.deepEqual(stats.receipts,{CNY:'1149.1'})
  assert.equal(stats.unverified,1)
  assert.equal(stats.free,1)
  assert.equal(stats.refunded,1)
  assert.equal(stats.dated,0)
  assert.equal((await getSales({state:'paid'})).total,2)
  assert.equal((await getSales({state:'undated'})).total,2)
  assert.equal((await getSales({state:'unverified'})).total,1)
  const first='2026-01-01',second='2026-01-11'
  const record=(o,paid_on)=>({kind:'sample_date',order_id:o.id,order_revision:o.revision,paid_on,basis:'verified transfer'})
  await denied(change(record(onePaid,'2026-02-30')),'sample_date')
  const initialDate=change(record(onePaid,first))
  const ack=await ops(initialDate)
  assert.deepEqual(await ops(initialDate),ack)
  await denied(change(record(onePaid,second),1),'crm_read_only')
  await write(record(twoPaid,second))
  const recordGet=async()=>op({action:'get',id:paidProject.id})
  const beforeBulk=await recordGet()
  const projects=filter=>page('conversions',filter)
  const tier=async contact_id=>(await page('priorities',{contact_id})).rows[0].state
  assert.equal(await tier(buyer),'P0')
  const joint=await projects({opportunity_id:paidProject.id})
  assert.equal(joint.total,1)
  assert.equal(joint.rows[0].fields.paid_samples,'2')
  assert.equal(joint.rows[0].state,'plan_needed')
  // Two payments and two contacts, but one project and one actionable review.
  {
    const f={opportunity_id:paidProject.id}
    const ownerSales=await getSales({...f,contact_id:buyer})
    assert.deepEqual(ownerSales.rows.map(r=>r.id),[onePaid.id])
    assert.deepEqual(ownerSales.stats.sample_sales.receipts,{CNY:'1099.1'})
    assert.deepEqual((await getSales({...f,contact_id:engineer})).stats.sample_sales.receipts,{CNY:'50'})
    assert.equal((await getSales({...f,contact_id:other})).total,0)
    const row=joint.rows[0]
    const review_on=db.prepare("SELECT date('now','localtime') day").get().day
    const check={kind:'trial_check',opportunity_id:row.opportunity_id,opportunity_revision:Number(row.fields.decision_revision),
      waiting:'technical',phase:'blocker',observation:'Received samples',next_action:'Review test results',review_on}
    await write(check,row.revision)
    const due=await getSales(f)
    assert.equal(due.stats.sample_sales.orders,2)
    assert.equal(due.stats.sample_sales.due_reviews,1)
    assert.equal(due.stats.sample_sales.overdue_reviews,0)
    assert.equal(due.stats.sample_sales.follow_up,0)
    assert(due.rows.every(s=>s.fields.review_status==='today'&&s.fields.review_order===twoPaid.id))
    const plans=(await page('tracking',f)).rows
    assert.equal(plans.length,1)
    assert.equal(plans[0].fields.target,twoPaid.id)
    for (const contact_id of [buyer,engineer]){
      const facts=(await call('get_customer_briefs',{contact_ids:[contact_id],sections:['work']})).data.rows[0].facts
      assert.equal(facts.work.due_reviews,1)
      assert.equal(facts.work.trials[0].owner_contact_id,engineer)
      assert.equal(facts.work.trials[0].paid_samples,2)
      const priority=(await page('priorities',{contact_id})).rows[0]
      assert.equal(priority.fields.active_trials,'1')
      assert.equal(priority.fields.owner_contact_id,engineer)
      assert.equal(priority.fields.review_status,'today')
      const agenda=(await call('get_today_work',{...f,contact_id})).data.rows
      assert.equal(agenda.length,1)
      const task=agenda[0]
      assert.equal(task.time_basis,'review_on')
      assert.equal(task.fields.review_on,review_on)
      assert.equal(task.fields.review_status,'today')
      assert.equal(task.fields.product,'A')
      assert.equal(task.fields.phase,'blocker')
      assert.equal(task.fields.waiting,'technical')
      assert.equal(task.fields.person,engineer)
    }
    db.prepare("UPDATE ops_trial_checks SET review_on=date('now','localtime','-1 day') WHERE opportunity_id=?").run(row.opportunity_id)
    assert.equal((await getSales(f)).stats.sample_sales.overdue_reviews,1)
    assert.equal((await page('agenda',f)).rows[0].fields.review_status,'overdue')
    const only=await call('get_customer_briefs',{contact_ids:[buyer],fields:['work.overdue_reviews']})
    assert.deepEqual(only.data.rows[0].facts,{work:{overdue_reviews:1}})
    console.log('Contact totals, shared decisions, single review, owner, waiting party, today and overdue passed.')
  }
  assert.equal(beforeBulk.sample_sales.orders,2)
  assert.equal(beforeBulk.sample_sales.projects,1)
  assert.equal(beforeBulk.sample_sales.converted,0)
  assert.deepEqual(beforeBulk.amounts,{})
  assert.equal((await op({action:'list',filter:{status:'paid_sample'}})).rows[0].paid_samples,2)
  const paidSource=await page('opportunity_sources',{source:'Direct'})
  assert.equal(paidSource.stats.won,0)
  assert.equal(paidSource.stats.groups.Direct.sample_sales.orders,2)
  assert.equal(paidSource.stats.sample_sales.orders,2)
  assert.equal((await page('value',{company_id:'one'})).rows[0].fields.paid_samples,'2')
  const bulk=(await call('manage_customer_order',{request_id:'audit-test-bulk',command:{action:'save',input:{kind:'bulk',title:'B',contact_id:buyer,status:'confirmed',currency:'USD',total_override:'2400'}}})).data
  const won_at=new Date('2026-02-01T12:00:00').getTime()/1000
  await op({action:'save',request_id:'audit-test-conversion',id:paidProject.id,expected_revision:1,expected_epoch:epoch,input:{...beforeBulk.input,status:'won',won_at,occurred_at:won_at-86400*40,decision_basis:'Confirmed bulk order',links:[...beforeBulk.input.links,sampleLink(bulk)]}})
  const afterBulk=await recordGet()
  assert.equal((await projects({opportunity_id:paidProject.id})).total,0)
  assert.equal(afterBulk.sample_sales.converted,1)
  assert.equal(afterBulk.sample_sales.due_reviews,0)
  assert.equal((await page('agenda',{opportunity_id:paidProject.id})).rows.filter(r=>r.fields.origin==='conversions').length,0)
  assert.equal(afterBulk.sample_sales.days_total,31)
  assert.deepEqual(afterBulk.amounts,{USD:'2400'})
  const bySource=(await page('enterprise_sources',{company_id:'one'})).stats
  assert.equal(bySource.sample_sales.orders,2)
  assert.equal(bySource.sample_sales.converted,1)
  assert.equal(bySource.sample_sales.days_total,31)
  assert.equal((await getSales({source:'Direct'})).stats.sample_sales.projects,1)
  assert.equal((await getSales({through:won_at-86400})).stats.sample_sales.converted,0)
  assert.equal((await getSales({since:won_at-86400*22})).stats.sample_sales.orders,1)
  const order=(await call('list_customer_orders',{contact_id:buyer})).data.orders.find(o=>o.input.id===onePaid.id)
  await sample('returned',{...order.input,payment_status:'已退款'})
  assert.equal((await getSales()).stats.sample_sales.orders,1)
  assert.equal((await recordGet()).sample_sales.days_total,21)
  assert.equal((await recordGet()).review,true)
  await call('manage_customer_order',{request_id:'sample-order-archive',command:{action:'set_archived',archived:true,id:twoPaid.id,expected_epoch:epoch,expected_revision:1}})
  assert.equal((await getSales()).stats.sample_sales.orders,0)
  assert.deepEqual((await recordGet()).amounts,{USD:'2400'})
  console.log('Sample wins, payment dates, permissions, attribution, conversion days, refund and archival passed.')
  const solo=(await call('create_customer',{request_id:'solo-test-001',display_name:'Single buyer'})).id
  assert.equal(await tier(solo),'P4')
  const setStage=stage=>db.prepare("UPDATE contacts SET stage=? WHERE id=?").run(stage,solo)
  setStage('negotiation')
  assert.equal(await tier(solo),'P3')
  setStage('prospect')
  await sample('pendingPayment',{total_override:'12'},solo)
  assert.equal(await tier(solo),'P2')
  const soloPaid=await sample('solo',{payment_status:'已付清',currency:'EUR',paid_amount:'12.75',total_override:'12.75'},solo)
  assert.equal(await tier(solo),'P1')
  assert.equal((await projects({contact_id:solo})).rows[0].state,'verify_link')
  const until=now-86400*60
  const soloInput={...input,contact_id:solo,participants:[],commitments:[],links:[sampleLink(soloPaid)],occurred_at:until-86400,need:'Single buyer trial',status:'testing',source:'Market'}
  const soloDeal=await op({action:'save',request_id:'sample-solo-decision',expected_epoch:epoch,input:soloInput})
  await write(record(soloPaid,new Date(until*1000).toISOString().slice(0,10)))
  const follow=await getSales({state:'follow'})
  assert.equal(follow.rows[0].opportunity_id,soloDeal.id)
  assert.equal(follow.stats.sample_sales.customers,1)
  assert.deepEqual(follow.stats.sample_sales.receipts,{EUR:'12.75'})
  const check={kind:'trial_check',opportunity_id:soloDeal.id,opportunity_revision:1,phase:'receipt',observation:'Awaiting receipt',next_action:'Verify tracking',review_on:'2099-01-10'}
  const queue=async()=>(await projects({opportunity_id:soloDeal.id})).rows[0]
  assert.equal((await queue()).state,'plan_needed')
  await denied(change({...check,opportunity_revision:8}),'crm_revision_conflict')
  const request=change(check)
  const receipt=await ops(request)
  assert.deepEqual(await ops(request),receipt)
  assert.equal(receipt.revision,1)
  await denied(change(check),'crm_revision_conflict')
  assert.equal((await queue()).state,'scheduled')
  assert.equal((await getSales({contact_id:solo})).stats.sample_sales.scheduled_reviews,1)
  assert.equal((await getSales({contact_id:solo})).stats.sample_sales.due_reviews,0)
  assert.equal((await getSales({state:'follow'})).total,0)
  const reviewToday=db.prepare("SELECT date('now','localtime') day").get().day
  await write({...check,phase:'testing',review_on:reviewToday},1)
  assert.equal((await queue()).state,'check_due')
  assert.ok(+(await page('today')).rows[0].fields.trial_due>=1)
  assert.equal((await page('handoff',{opportunity_id:soloDeal.id})).rows.filter(r=>r.title==='trial_check').length,2)
  setStage('excluded')
  assert.equal(await queue(),undefined)
  setStage('prospect')
  console.log('P0-P4 and conversion workflow, due, escalation, exclusion, idempotency and handoff passed.')
  await op({action:'save',id:soloDeal.id,expected_revision:1,request_id:'sample-solo-commit',expected_epoch:epoch,input:{...soloInput,commitments:[{...input.commitments[0],due_at:now+86400}]}})
  assert.equal((await getSales({state:'follow'})).total,0)
  const looseSample=await sample('unlinked',{payment_status:'paid',currency:'USD',total_override:'7.5',paid_amount:'7.5'},solo)
  assert.ok(looseSample.id)
  const late=(await getSales()).stats.sample_sales
  assert.equal(late.orders,2)
  assert.equal(late.customers,1)
  assert.deepEqual(late.amounts,{EUR:'12.75',USD:'7.5'})
  assert.equal(late.unattributed,1)
  const details=(await page('opportunity_sources',{source:'Market'})).stats
  assert.equal(details.sample_sales.orders,1)
  assert.equal(details.won,0)
  console.log('Standalone contact, separate currencies, unassigned sample, 30-day review and future commitment passed.')
  console.log('Isolated operations MCP, attribution 1/2/USD 8000, history, decisions, limits and handoff passed.')
  const fresh=(await call('create_customer',{request_id:'clarity-user',display_name:'Focused'})).id
  const dueCount=async()=>(await page('today')).rows[0].fields.trial_due
  const beforeDue=await dueCount()
  const paid=await sample('clarity',{payment_status:'paid',paid_amount:'10',total_override:'10'},fresh)
  const focus={...soloInput,contact_id:fresh,links:[sampleLink(paid)],title:'Active trial',progress:'Verify specs',commitments:input.commitments}
  const active=await op({action:'save',request_id:'clarity-active',expected_epoch:epoch,input:focus})
  const source=(await op({action:'get',id:active.id})).sources.find(r=>r.id===paid.id)
  assert.equal(source.time_basis,'order_updated')
  const currentTrial=async()=>(await projects({contact_id:fresh})).rows[0]
  assert.equal((await currentTrial()).state,'commitment')
  assert.equal(await dueCount(),beforeDue)
  await write({...check,opportunity_id:active.id,review_on:'2099-01-12'})
  assert.equal((await currentTrial()).state,'scheduled')
  assert.equal(await dueCount(),beforeDue)
  await op({action:'save',request_id:'clarity-paused',expected_epoch:epoch,input:{...focus,title:'Paused',need:'Other specs',links:[],status:'paused',reason:'Delay',resume_when:'Next year',progress:'On hold',commitments:[]}})
  const append=db.prepare("INSERT INTO activities(id,contact_id,event_type,occurred_at,summary,details,source,actor_id) VALUES (?,?,?,?,'summary','Fixture',?,'desktop-user')")
  for(let n=0;n<6;n++)append.run('note-'+n,fresh,'note',now+n,'manual')
  append.run('unverified-system',fresh,'email_received',now+7,'system')
  const brief=(await call('get_customer_development_overview',{contact_id:fresh})).record
  assert.equal(brief.open_opportunities,1)
  assert.equal(brief.focus_opportunity_id,active.id)
  assert.equal(brief.focus_opportunity_title,'Active trial')
  assert.equal(brief.opportunity_progress,focus.progress)
  assert.equal(brief.next_commitment_at,now)
  assert.equal(brief.activities_has_more,true)
  assert.equal(brief.activities.length,5)
  assert.ok(brief.activities.every(a=>a.source==='manual' && a.counts_as_contact===false))
  assert.equal(db.prepare("SELECT count(*) n FROM activities WHERE contact_id=?").get(fresh).n,7)
  console.log('Overview focus, verified mail boundary, original notes, source times and independent internal reviews passed.')
  {
  const rpcResult=async(name,args,run=send)=>(await run('tools/call',{name,arguments:args})).result
  const receiptOf=async(name,args)=>(await rpcResult(name,args)).structuredContent
  assert.equal(init.result.serverInfo.name,'ftw-mcp')
  assert(tools.every(t=>t.outputSchema?.type==='object'&&typeof t.annotations?.readOnlyHint==='boolean'))
  assert.equal(tools.find(t=>t.name==='manage_workbench').annotations.readOnlyHint,false)
  assert.equal(tools.find(t=>t.name==='get_today_work').annotations.readOnlyHint,true)
  const context=await call('get_workbench_context')
  assert.equal(context.reported_client,'ftw-orders-fixture')
  assert.equal(context.changes.epoch,epoch)
  assert.equal((await receiptOf('get_workbench_context',{})).data.changes.epoch,epoch)
  const catalog=(await receiptOf('discover_workflows',{domain:'customers'})).data.domains.customers.brief_fields
  assert(catalog.sales.includes('commitments'))
  assert(catalog.work.includes('due_reviews'))
  const help=await receiptOf('discover_workflows',{domain:'analysis'})
  assert.match(help.data.domains.analysis.sample_review.trial_check,/opportunity_revision=integer/)
  assert.equal((await receiptOf('get_today_work',{unexpected:true})).code,'invalid_arguments')
  for(const field of ['level','sample_status']){
    const bad=await receiptOf('list_customers',{[field]:'invalid-status-no-results'})
    assert.equal(bad.code,'invalid_filter')
    assert.equal(bad.invalid_filter.field,field)
  }
  for(const fields of [['profile.typo'],['work.assignments']]){
    const bad=await receiptOf('get_customer_briefs',{contact_ids:['absent'],sections:['profile'],fields})
    assert.equal(bad.code,'invalid_filter')
    assert.deepEqual(bad.invalid_filter.allowed,{profile:catalog.profile})
  }
  for(const [section,state] of [['priorities','P9'],['priorities','p4'],['conversions','overdue'],['sample_sales','bad']]){
    const err=await receiptOf('manage_customer_operations',{command:{action:'page',section,filter:{state}}})
    assert.equal(err.code,'invalid_filter')
    assert.equal(err.invalid_filter.field,'state')
    assert(err.invalid_filter.allowed.length)
  }
  assert.equal((await receiptOf('get_today_work',{batch_id:'wrong'})).code,'invalid_filter')
  assert.equal((await page('priorities',{},10000)).total,(await page('priorities')).total)
  const pageToday=await receiptOf('get_today_work',{state:'task',contact_id:fresh})
  assert.equal(pageToday.total,1)
  assert.equal(pageToday.data.rows[0].source_tool,'manage_opportunities')
  assert.equal(pageToday.data.rows[0].time_basis,'due_at')
  assert((await receiptOf('manage_opportunities',{command:{action:'list',filter:{status:'wrong'}}})).invalid_filter.allowed.includes('paid_sample'))
  assert((await receiptOf('list_customers',{stage:'unknown'})).invalid_filter.allowed.includes('prospect'))
  assert((await receiptOf('query_customers',{quick_view:'typo'})).invalid_filter.allowed.includes('sleeping'))
  assert.equal(pageToday.data.rows[0].fields.origin,'commitment')
  assert.equal(pageToday.data.rows[0].opportunity_id,active.id)
  const batchQuery={contact_ids:[fresh,buyer]}
  const briefs=async args=>(await receiptOf('get_customer_briefs',args)).data
  const initial=await briefs(batchQuery)
  assert.equal(initial.rows[0].facts.profile.tier,'P1')
  assert.equal(initial.rows[0].facts.sales.focus_id,active.id)
  assert.equal(initial.rows[0].facts.sales.commitments[0].party,'us')
  assert.equal(initial.rows[0].facts.work.trials[0].state,'scheduled')
  const versions=Object.fromEntries(initial.rows.map(x=>[x.contact_id,x.version]))
  for(const [section,fields] of Object.entries(catalog)){
    assert.deepEqual(Object.keys(initial.rows[0].facts[section]).sort(),fields.sort())
  }
  const delta=()=>briefs({...batchQuery,known_versions:versions})
  assert((await delta()).rows.every(x=>x.status==='unchanged'&&!x.facts))
  assert.deepEqual((await briefs({...batchQuery,fields:['profile.tier']})).rows[0].facts,{profile:{tier:'P1'}})
  assert.equal((await rpcResult('get_customer_briefs',{...batchQuery,fields:['profile.nonexistent']})).isError,true)
  assert.equal((await receiptOf('get_customers_batch',{items:[{contact_id:'absent1'},{contact_id:'absent2'}]})).status,'failed')
  const emails=await receiptOf('get_email_statuses',{items:['missing']})
  assert.equal(emails.success,false)
  db.exec("UPDATE email_drafts SET state='delivery_unknown' WHERE id='draft'")
  const uncertain=await receiptOf('get_email_statuses',{items:['draft','missing']})
  assert.equal(uncertain.success,null)
  assert.equal(uncertain.status,'delivery_unknown')
  assert.equal(uncertain.delivery.delivery_unknown,1)
  assert.equal(uncertain.delivery.not_found,1)
  assert.equal(uncertain.requires_human,true)
  assert.equal(uncertain.retryable,false)
  db.exec("UPDATE email_drafts SET state='smtp_accepted' WHERE id='draft'")
  const multi={items:[fresh,'absent'].map((contact_id,i)=>({request_id:'multi-activity-'+i,contact_id,event_type:'note',occurred_at:now+19,summary:'Progress'}))}
  const partial=await rpcResult('add_customer_activities_batch',multi)
  assert.equal(partial.structuredContent.success,false)
  assert.equal(partial.structuredContent.status,'partial_success')
  assert.equal(partial.structuredContent.summary.completed,1)
  assert.equal(partial.structuredContent.summary.failed,1)
  assert.deepEqual(JSON.parse(partial.content[0].text).summary,partial.structuredContent.summary)
  assert.deepEqual(await rpcResult('add_customer_activities_batch',multi),partial)
  assert.deepEqual((await delta()).rows.map(r=>r.status),['current','unchanged'])
  const work={request_id:'start-assignment',expected_revision:0,expected_epoch:epoch,action:'start',client:'Agent A',subject_kind:'contact',subject_id:fresh,title:'Review purchase',next_action:'Verify sample'}
  const start=await receiptOf('coordinate_work',work)
  assert.equal(start.entity_version,1)
  assert.deepEqual(await receiptOf('coordinate_work',work),start)
  const id=start.entity_id
  const released={...work,id,action:'release',expected_revision:1,completed:'Verified sample',unresolved:'Quantity',next_action:'Request quantity',request_id:'release-assignment'}
  for(const a of [{...work,request_id:'concurrent-start'},{...released,expected_epoch:'stale'},{...released,client:'Agent B'},{...released,expected_revision:0}])assert.equal((await rpcResult('coordinate_work',a)).isError,true)
  assert.equal((await receiptOf('coordinate_work',released)).entity_version,2)
  const shared=(await receiptOf('list_shared_work',{contact_id:fresh,state:'available'})).data
  assert.equal(shared.rows[0].fields.next_action,released.next_action)
  assert.equal(shared.rows[0].detail,released.completed)
  const claim={...shared.rows[0].resume_input,client:'Agent B',expected_revision:2,request_id:'claim-existing',action:'claim'}
  assert.equal((await rpcResult('coordinate_work',{...claim,completed:''})).isError,true)
  for(const scope of ['daily','sales','research','mail','admin']){
    const scoped=startClient(scope)
    try{
      await scoped.send('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:scope,version:'1'}})
      scoped.client.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n')
      const loaded=(await scoped.send('tools/list')).result.tools.map(t=>t.name)
      const guide=(await rpcResult('discover_workflows',{},scoped.send)).structuredContent.data
      assert.equal(guide.profile,scope)
      assert.deepEqual(Object.values(guide.domains).flatMap(d=>d.available).sort(),loaded.sort())
      for(const {workflow} of Object.values(guide.domains)){
        for(const token of workflow.match(/\b[a-z]+(?:_[a-z]+)+\b/g)??[]){
          if(tools.some(t=>t.name===token))assert(loaded.includes(token),scope+' suggests missing '+token)
        }
      }
      assert(loaded.includes('get_customer_state_catalog'))
      if(scope==='mail')assert(loaded.includes('check_customer_outreach'))
      if(scope==='daily')assert(!loaded.includes('manage_workbench'))
    }finally{scoped.lines.close();scoped.client.stdin.end()}
  }
  const peer=startClient('daily')
  try{
    await peer.send('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'Second',version:'1'}})
    peer.client.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n')
    const pair=await Promise.all([rpcResult('coordinate_work',claim,peer.send),rpcResult('coordinate_work',{...claim,client:'Agent C',request_id:'parallel-claim'})])
    assert.equal(pair.filter(r=>r.isError).length,1)
    const winner=pair[0].isError?'Agent C':'Agent B'
    const visible=(await briefs({contact_ids:[fresh],sections:['work']})).rows[0].facts.work.assignments[0]
    assert.equal(visible.owner,winner)
    const finish={...claim,client:winner,expected_revision:3,request_id:'assignment-done',action:'finish',next_action:'',completed:'Confirmed quote quantity',unresolved:''}
    assert.equal((await receiptOf('coordinate_work',finish)).entity_version,4)
    assert.equal((await receiptOf('list_shared_work',{state:'done',keyword:id})).total,1)
    assert.equal((await page('handoff',{keyword:id})).rows.filter(r=>r.title==='coordinate').length,4)
    assert.equal((await briefs({contact_ids:[fresh]})).rows[0].facts.work.assignments.length,0)
  }finally{peer.lines.close();peer.client.stdin.end()}
    const company={...work,subject_kind:'company',subject_id:'one',request_id:'company-assignment'}
  const companyStart=await receiptOf('coordinate_work',company)
  assert.equal(companyStart.entity_version,1)
  const companyRelease={...released,subject_kind:'company',subject_id:'one',id:companyStart.entity_id,request_id:'company-handoff'}
  assert.equal((await receiptOf('coordinate_work',companyRelease)).entity_version,2)
  const found=await receiptOf('list_shared_work',{contact_id:buyer,state:'available'})
  assert.equal(found.total,1)
  assert.equal(found.data.rows[0].resume_input.unresolved,companyRelease.unresolved)
  assert.equal((await receiptOf('list_shared_work',{contact_id:other,state:'available'})).total,0)
  assert.equal((await briefs({contact_ids:[buyer]})).rows[0].facts.work.assignments[0].subject_id,'one')
  assert.equal((await receiptOf('coordinate_work',{...found.data.rows[0].resume_input,action:'claim',client:'Second',request_id:'company-claim'})).entity_version,3)
  assert.deepEqual((await page('handoff',{keyword:companyStart.entity_id})).rows.map(r=>r.revision),[3,2,1])
  console.log('Routing, annotations, filters, failure summaries, agenda, projection, incremental briefs and two-client claim passed')
  }
  {
    const subject=(await call('create_customer',{request_id:'verify-35-identity',display_name:'Review buyer'})).id
    db.prepare("UPDATE contacts SET country_region='秘鲁',customer_source='Futern + 阿根廷',company_name='Studio' WHERE id=?").run(subject)
    db.prepare("INSERT INTO contact_methods(id,contact_id,kind,value,normalized,label,is_primary,is_verified,position) VALUES('old-mail',?,'email','sales@fixture.ar','sales@fixture.ar','邮箱无效 — 退信',1,0,0)").run(subject)
    const facts=async()=>(await ops({action:'briefs',query:{contact_ids:[subject]}})).rows[0].facts
    const buyerFacts=await facts()
    assert.equal(buyerFacts.current.channel,'Futern')
    assert(buyerFacts.current.market_warning)
    assert.equal(buyerFacts.mail.general,'invalid_address')
    assert.equal((await call('check_customer_outreach',{recipient:'sales@fixture.ar'})).outcome,'recipient_invalid_address')
    assert.notEqual((await call('check_customer_outreach',{recipient:'fresh@fixture.ar'})).outcome,'recipient_invalid_address')
    assert.equal((await page('health',{state:'market',contact_id:subject})).total,1)
    assert.equal((await page('health',{state:'address',contact_id:subject})).total,1)
    assert((await page('channels',{country:'秘鲁'})).rows.some(r=>r.fields.market_issues==='1'))
    assert((await page('cohorts',{state:'sent_day'})).total>0)
    assert((await page('cohorts',{state:'development'})).total>0)
    const card=await sample('new-unpaid',{feedback:'awaiting test'},subject)
    const filter={contact_id:subject}
    const item=async()=>(await page('tracking',filter)).rows.find(r=>r.fields.target===card.id)
    assert.equal((await item()).state,'payment_check')
    assert((await page('agenda',filter)).rows.some(r=>r.fields.origin==='tracking'))
    const t={kind:'track',subject:'order',target:card.id,target_version:card.revision,waiting:'customer',observation:'Delivered to office',next_action:'Confirm test',review_on:'2099-01-01'}
    const c=change(t)
    assert.deepEqual(await ops(c),await ops(c))
    await denied(change(t),'crm_revision_conflict')
    await denied(change({...t,target_version:99},1),'crm_revision_conflict')
    await denied(change({...t,waiting:'invalid'},1),'crm_invalid_field')
    await denied(change(t,1),'tracking_unchanged')
    assert.equal((await item()).state,'scheduled')
    const priority=(await page('priorities',filter)).rows[0]
    assert.match(priority.basis,/Confirm test/)
    assert.equal(priority.fields.review_on,'2099-01-01')
    assert.equal(priority.fields.waiting,'customer')
    assert.equal((await facts()).current.latest_contact,null)
    assert.equal((await facts()).current.subjects[0].waiting,'customer')
    assert.equal((await page('agenda',filter)).total,0)
    const day=db.prepare("SELECT date('now','localtime') day").get().day
    await write({...t,review_on:day},1)
    assert.equal((await page('agenda',filter)).rows[0].state,'task')
    db.prepare('UPDATE crm_orders SET revision=revision+1 WHERE id=?').run(card.id)
    const oldPlan=await item()
    assert.equal(oldPlan.state,'verify_link')
    assert(!oldPlan.fields.waiting && !oldPlan.fields.review_on && !oldPlan.basis)
    assert.equal(oldPlan.fields.previous_plan,t.next_action)
    assert.equal((await facts()).work.due_reviews,0)
    assert.equal((await page('agenda',filter)).rows[0].state,'exception')
    await write({...t,target_version:card.revision+1,waiting:'resolved',observation:'Reviewed',next_action:'',review_on:''},2)
    assert.equal((await page('agenda',filter)).total,0)
    assert.equal((await item()).state,'resolved')
    assert.equal((await call('get_customer_timeline',filter)).rows.length,0)
    const projection=async()=>(await ops({action:'briefs',query:{contact_ids:[fresh],sections:['current']}})).rows[0].facts.current
    await write({...check,opportunity_id:active.id,waiting:'technical',phase:'blocker',review_on:'2099-01-19'},1)
    assert((await projection()).subjects.some(x=>x.waiting==='technical'))
    db.prepare("UPDATE crm_opportunities SET revision=revision+1 WHERE id=?").run(active.id)
    assert.equal((await currentTrial()).state,'plan_needed')
    assert.match((await currentTrial()).detail,/重新登记/)
    assert.equal((await currentTrial()).fields.waiting,undefined)
    const stale=(await projection()).subjects.find(x=>x.opportunity_id===active.id)
    assert.equal(stale.action_state,'plan_needed')
    assert(!stale.waiting && !stale.phase && !stale.review_on)
    assert(!stale.observation && !stale.next_action.includes('Verify tracking'))
    assert.equal((await page('tracking',{opportunity_id:active.id})).rows[0].state,'plan_needed')
    await write({...check,opportunity_id:active.id,opportunity_revision:2,waiting:'technical',phase:'blocker',review_on:'2099-01-20'},2)
    assert.equal((await currentTrial()).state,'scheduled')
    db.prepare("UPDATE crm_orders SET revision=revision+1,feedback='Delivered; check video' WHERE id=?").run(paid.id)
    const changed=await projection()
    assert.equal(changed.changes[0].linked,paid.revision)
    assert.equal(changed.changes[0].current,paid.revision+1)
    assert.match(changed.changes[0].reason,/check video/)
    assert((await page('agenda',{contact_id:fresh})).rows.some(x=>x.fields.origin==='opportunity_review'&&x.detail.includes('check video')))
    assert.equal((await currentTrial()).state,'verify_link')
    const reminderOwner=(await call('create_customer',{request_id:'reminder-owner',display_name:'Trial review'})).id
    const reminderPaid=await sample('reminder-paid',{payment_status:'paid',paid_amount:'20',total_override:'20',feedback:'Already received'},reminderOwner)
    const reminderDeal=await op({action:'save',request_id:'reminder-deal',expected_epoch:epoch,input:{...soloInput,contact_id:reminderOwner,links:[sampleLink(reminderPaid)],commitments:[]}})
    await write({...check,opportunity_id:reminderDeal.id,review_on:'2099-02-01'})
    db.exec("INSERT INTO crm_company_profiles(id,name) VALUES('reminder','Trial reminder')")
    db.prepare("INSERT INTO crm_company_memberships(contact_id,company_id) VALUES (?,'reminder')").run(reminderOwner)
    assert.equal(db.prepare('SELECT count(*) n FROM ops_signal_candidates WHERE opportunity_id=?').get(reminderDeal.id).n,1)
    assert.equal((await page('signals',{opportunity_id:reminderDeal.id})).total,0)
    assert.equal((await page('agenda',{contact_id:reminderOwner})).total,0)
    const proof=(await ops({action:'briefs',query:{contact_ids:[fresh]}})).rows[0].facts
    assert.equal(proof.work.trials[0].state,'verify_link')
    assert.equal(proof.work.trials[0].waiting,null)
    assert.equal(proof.work.trials[0].phase,null)
    assert.equal(proof.work.trials[0].previous_plan.waiting,'technical')
    assert.equal(proof.work.trials[0].previous_plan.phase,'blocker')
    assert.equal(proof.work.trials[0].previous_plan.review_on,'2099-01-20')
    assert.equal(proof.work.scheduled_reviews,0)
    const noteId=(await call('add_customer_activity',{request_id:'current-object-test',contact_id:subject,event_type:'chat',summary:'Customer reply',occurred_at:now,counts_as_contact:true})).id
    const activity=await facts()
    assert.equal(activity.current.latest_contact.summary,'Customer reply')
    assert.equal(activity.activity.latest_record.id,noteId)
    db.exec("INSERT INTO crm_company_profiles(id,name) VALUES('group-src','Source review')")
    db.prepare("INSERT INTO crm_company_memberships(contact_id,company_id) VALUES (?,'group-src')").run(subject)
    const attribution={kind:'attribution',company_id:'group-src',previous:'',source:'Futern',reason:'initial'}
    await write(attribution)
    const sourceRow=async()=>(await page('enterprise_sources',{company_id:'group-src'})).rows[0]
    assert.equal((await sourceRow()).detail,'Futern')
    db.prepare("UPDATE contacts SET customer_source='官网' WHERE id=?").run(subject)
    assert.equal((await page('health',{...filter,state:'source'})).total,1)
    const contested=await sourceRow()
    assert.equal(contested.detail,'')
    assert.equal(contested.fields.recorded_source,'Futern')
    assert.equal(contested.fields.suggested_source,'官网')
    await denied(change({...attribution,previous:'Futern',source:'官网'},1),'crm_read_only')
    const grouped=await op({action:'save',request_id:'scheduled-order-linked',expected_epoch:epoch,input:{...soloInput,contact_id:subject,links:[sampleLink({...card,revision:card.revision+1})],commitments:[]}})
    const groupedRows=(await page('tracking',{opportunity_id:grouped.id})).rows
    assert.equal(groupedRows.length,1)
    assert.equal(groupedRows[0].fields.target,card.id)
    const stats=(await page('sample_sales')).stats
    assert(+stats.global_coverage.active_contacts>0)
    assert.equal(stats.sample_sales.follow_up,stats.sample_sales.review_after_30_days)
    const timeline=await call('get_customer_timeline',{contact_id:buyer})
    assert(timeline.rows.every(x=>typeof x.counts_as_contact==='boolean'&&x.contact_basis))
    // A desktop opt-in changes authority in the same running client, never the recorded actor.
    const scope=async()=> (await call('get_workbench_context')).agent
    assert.equal((await scope()).crm_permissions.correct_attribution,false)
    const oldSource={...attribution,previous:'Futern',source:'官网',reason:'Verified website record'}
    const setStar=async(value)=>{
      const r=(await call('get_customer',{contact_id:subject})).record
      return {request_id:'crm-star-test-'+(++seq),change:{selection:'selected',targets:[{id:subject,revision:r.record_revision,epoch}],field:'priority',value}}
    }
    const refuse=async(name,args)=>{
      const m=await send('tools/call',{name,arguments:args})
      assert(m.result?.isError,JSON.stringify(m))
    }
    await refuse('update_customer_batch',await setStar('1'))
    const viewsBefore=(await call('get_workbench_context')).definitions.views
    db.exec('UPDATE workbench_automation SET autonomous=1')
    assert.equal((await scope()).crm_permissions.correct_attribution,true)
    assert.notEqual((await call('get_workbench_context')).definitions.views,viewsBefore)
    const revise=change(oldSource,1)
    assert.deepEqual(await ops(revise),await ops(revise))
    await denied(change(oldSource,1),'crm_revision_conflict')
    await denied(change({...oldSource,source:'Search'},2),'attribution_changed')
    assert.equal((await sourceRow()).detail,'官网')
    assert.equal((await page('health',{...filter,state:'source'})).total,0)
    assert.equal(db.prepare('SELECT origin FROM ops_journal WHERE request_id=?').get(revise.request_id).origin,'agent')
    await call('update_customer_batch',await setStar('1'))
    assert.equal((await call('get_customer',{contact_id:subject})).record.is_priority,true)
    await call('update_customer_batch',await setStar('0'))
    const firm='group-src'
    const version=async()=>(await page('companies',{company_id:firm})).rows[0].revision
    const investigation={...research,company_id:firm,observed_at:now,confirm:true}
    await write(investigation,await version())
    const follow=await write({...investigation,confirm:false,observed_at:now+1,facts:{brand:'Brand B'}},await version())
    await write({kind:'verify',research_id:follow.id,profile_revision:await version(),accept:true,reason:'Verified catalog'},1)
    assert.equal((await page('companies',{company_id:firm})).rows[0].fields.brand,'Brand B')
    await write({...batch,mode:'review',company_ids:[],contact_ids:[],title:'Autonomous review'})
    const proposal=await write({kind:'capability',product:'B',scope:'EU',condition:'moq',value:'99',basis:'written quote',expires_at:now+30000})
    await write({kind:'review',record_id:proposal.id,approve:true,reason:'Factory confirmed'},1)
    await write(record(reminderPaid,first))
    await write(record(reminderPaid,second),1)
    await write(attr)
    const field=(await call('save_customer_field_definition',{name:'Hidden QA',kind:'text',color:'teal',agent_access:'hidden',show_in_details:true,options:[]})).id
    const vconfig=(await call('list_customer_views')).views.find(v=>v.id==='worklist').config
    const view=await call('save_customer_view',{name:'Hidden view',hidden:true,is_default:false,config:vconfig})
    assert((await call('list_customer_views')).views.some(v=>v.id===view.id))
    assert((await call('list_customer_fields')).fields.some(f=>f.id===field&&f.agent_access==='hidden'))
    await call('manage_workbench',{operation:'crm',command:{action:'update_status_color',key:'level.A',color:'teal'},reason:'test',request_id:'test-status-color'})
    await refuse('manage_workbench',{operation:'crm',command:{action:'update_status_color',key:'not-a-key',color:'teal'},reason:'test',request_id:'invalid-status-color'})
    await refuse('manage_workbench',{operation:'crm',command:{action:'set_business_relationship',targets:[],confirmed:true},reason:'test',request_id:'no-mail-relationship'})
    const admin=(operation,command,write=false)=>({operation,command,...(write?{reason:'Verified isolated record',request_id:'admin-case-'+(++seq)}:{})})
    const manage=async(...args)=>call('manage_workbench',admin(...args))
    const fails=async(code,...args)=>{
      const r=await send('tools/call',{name:'manage_workbench',arguments:admin(...args)})
      assert.equal(r.result.isError,true,JSON.stringify(r))
      assert.equal(r.result.structuredContent.success,false)
      assert.equal(r.result.structuredContent.code,code)
    }
    const logs=()=>db.prepare('SELECT count(*) n FROM automation_history').get().n
    const priorLogs=logs()
    const colors=await manage('crm',{action:'get_status_colors'})
    assert.equal(colors.value.data.colors['level.A'],'teal')
    await manage('crm',{action:'list_agent_changes',offset:0,pending:true})
    await manage('mail',{action:'list_assets'})
    await manage('inbox',{action:'accounts'})
    assert.equal(logs(),priorLogs)
    await fails('mail_not_found','inbox',{action:'external_sent_detail',id:'missing-entity'})
    await fails('automation_denied','inbox',{action:'export_external_sent',id:'missing',destination:'never'},true)
    db.exec("INSERT INTO external_sent_messages(id,account_id,header_id,header_hash,sender,subject,sent_at,raw_header,trusted) VALUES ('ext-361','acct','ext-361@test','header-361','test@example.test','Test',unixepoch(),x'00',1); INSERT INTO external_sent_recipients(sent_id,recipient) VALUES ('ext-361','person@sent.test')")
    const sent=(await manage('inbox',{action:'list_external_sent',account_id:'acct',offset:0})).value.data.rows.find(x=>x.id==='ext-361')
    const recipient=sent.recipients[0]
    const purpose={action:'set_external_purpose',target:{id:sent.id,recipient:recipient.address,revision:recipient.revision,epoch},purpose:'business'}
    await manage('inbox',purpose,true)
    await fails('mail_discovery_changed','inbox',purpose,true)
    assert.equal((await manage('inbox',{action:'external_sent_detail',id:sent.id})).value.data.record.recipients[0].purpose,'business')
    const priorBusiness=await call('check_customer_outreach',{recipient:'person@sent.test'})
    assert.equal(priorBusiness.allowed_for_first_outreach,false)
    assert.equal(priorBusiness.outcome,'outreach_external_business')
    await fails('mail_not_found','inbox',{action:'start_external_download',id:'missing'},true)
    const assertActor=(id,op)=>{
      const a=db.prepare('SELECT actor_id,source,task_id FROM audit_logs WHERE entity_id=? AND operation=? ORDER BY rowid DESC LIMIT 1').get(id,op)
      assert.equal(a?.actor_id,'local-mcp',op)
      assert.equal(a.source,'agent')
    }
    assertActor(sent.id,'classify_external_sent')
    assert.equal(sent.origin,'unknown')
    const origin={action:'set_external_origin',id:sent.id,epoch,revision:sent.origin_revision,origin:'manual',note:'Operator confirmed the webmail account'}
    await fails('mail_discovery_invalid','inbox',{...origin,note:'  '},true)
    await manage('inbox',origin,true)
    await fails('mail_discovery_changed','inbox',origin,true)
    assertActor(sent.id,'classify_external_origin')
    const verifiedSent=(await manage('inbox',{action:'external_sent_detail',id:sent.id})).value.data.record
    assert.equal(verifiedSent.origin,'manual')
    assert.equal(verifiedSent.recipients[0].purpose,'business')
    await fails('invalid_batch_size','inbox',{action:'load_sent_evidence',account_id:'acct',ids:[sent.id,sent.id]},true)
    db.exec("INSERT INTO imap_sent_settings(account_id,folder,history_days,coverage_start) VALUES('acct','Sent',90,0)")
    db.exec("INSERT INTO external_sent_evidence(sent_id,preview,text_hash,futern_marker,size) VALUES('ext-361','Text only','test-hash',0,2000000)")
    const cached=(await manage('inbox',{action:'load_sent_evidence',account_id:'acct',ids:[sent.id]},true)).value.data.rows[0]
    assert(cached.preview_only&&!cached.original_saved)
    assert.equal((await manage('inbox',{action:'read_external_sent_body',id:sent.id,offset:0})).value.data.text,'Text only')
    db.exec("INSERT INTO external_sent_messages(id,account_id,header_id,header_hash,sender,subject,sent_at,raw_header,trusted) VALUES('copy','acct','ext-361@test','other','test@example.test','Test',unixepoch(),x'00',1); INSERT INTO external_sent_recipients(sent_id,recipient) VALUES ('copy','person@sent.test')")
    const duplicate={...purpose,target:{...purpose.target,id:'copy'},conflict_resolution:'duplicate'}
    await fails('mail_duplicate_primary_required','inbox',duplicate,true)
    await manage('inbox',{...purpose,target:{...purpose.target,revision:2},conflict_resolution:'unique'},true)
    await manage('inbox',duplicate,true)
    await fails('mail_duplicate_primary_required','inbox',{...duplicate,target:{...purpose.target,revision:3}},true)
    const coverage=(await manage('inbox',{action:'sent_status',account_id:'acct'})).value.data.rows[0]
    assert.deepEqual([coverage.indexed,coverage.external,coverage.duplicate_copies,coverage.pending_recipients],[2,2,1,0])
    console.log('Origin attribution, stale edits, preview, exclusions and last-copy protection passed')
    const insert=db.prepare("INSERT INTO inbox_messages(id,account_id,thread_id,message_id_header,raw_sha256,sender,subject,body_text,attachment_names,received_at,raw,kind,message_role,match_state) VALUES (?,'acct',?,?,?,?,'Review','Fixture','[]',unixepoch(),x'00','message','correspondence','pending')")
    for(const id of ['class-361','discover-361','link-361'])insert.run(id,id,id,id,id+'@example.test')
    const handling=id=>db.prepare('SELECT handling_revision r FROM inbox_messages WHERE id=?').get(id).r
    const classification={action:'classify',targets:[{id:'class-361',expected_revision:handling('class-361')}],non_customer:true}
    await manage('inbox',classification,true)
    assertActor('class-361','mark_non_customer')
    await fails('mail_link_changed','inbox',{action:'review_link',id:'link-361',contact_id:buyer,expected_match:'pending',expected_handling_revision:999},true)
    await manage('inbox',{action:'review_link',id:'link-361',contact_id:buyer,expected_match:'pending',expected_handling_revision:handling('link-361')},true)
    assertActor('link-361','link_contact')
    const detail=async()=>(await manage('inbox',{action:'discovery_detail',id:'discover-361'})).value.data.record
    const proposed=await call('submit_mail_discovery',{request_id:'mail-proposal-361',target:(await detail()).target,classification:'business_reply',note:'Explicit request',candidate:{display_name:'Verified buyer'}})
    assert(proposed.lead_id)
    const contact={display_name:'Verified buyer',methods:[{kind:'email',value:'discover-361@example.test',label:'',is_primary:true,is_verified:false}]}
    await refuse('create_customer_profile',{request_id:'guard-361',input:contact,entries:[]})
    const resolve={target:(await detail()).target,resolution:{decision:'confirm',classification:'business_reply',note:'Verified request',contact}}
    const saved=await manage('discovery',resolve,true)
    assert(saved.value.contact_id)
    assert.equal((await call('get_customer',{contact_id:saved.value.contact_id})).record.input.methods[0].is_verified,false)
    assert.equal(db.prepare('SELECT review_status s FROM lead_candidates WHERE id=?').get(proposed.lead_id).s,'promoted')
    assertActor('discover-361','confirm_mail_discovery')
    await fails('mail_discovery_changed','discovery',resolve,true)
    assert.equal((await detail()).state,'confirmed')
    console.log('Autonomy inbox and CRM readback, stale targets, actual actor, guarded discovery and external purpose passed.')
    db.exec("UPDATE email_outbox_jobs SET business_purpose_source='manual' WHERE id='outbox'")
    // Same mailbox and draft author are not evidence of who submitted the job.
    db.exec("UPDATE email_outbox_jobs SET business_purpose=NULL WHERE id='outbox'")
    const drafts=async folder=>(await call('list_email_drafts',{folder,contact_id:buyer,offset:0})).rows
    assert.equal((await drafts('unclassified'))[0].id,'draft')
    const issues=async state=>(await page('health',{state,contact_id:buyer})).rows
    assert.equal((await issues('unclassified'))[0].fields.unclassified_count,'1')
    db.exec("UPDATE email_outbox_jobs SET business_purpose='first_outreach' WHERE id='outbox'")
    assert.equal((await drafts('unclassified')).length,0)
    const report='reviewed-report'
    insert.run(report,report,report,report,'spoof@example.test')
    const failure='From\tsender@example.test\nTo\ttest@example.test\nSubject\tFixture\nsmtp; 554 5.1.1 <test@example.test>: rejected'
    db.prepare("UPDATE inbox_messages SET body_text=?,subject='系统退信',body_complete=1 WHERE id=?").run(failure,report)
    const review=async()=>(await manage('inbox',{action:'discovery_detail',id:report})).value.data.record
    assert.equal((await review()).bounce_candidate,null)
    db.prepare("UPDATE inbox_messages SET sender='postmaster@example.test' WHERE id=?").run(report)
    const match=await review()
    assert.equal(match.bounce_candidate.job_id,'outbox')
    const correction={target:match.target,resolution:{decision:'confirm_bounce',job_id:'outbox',note:'Verified addresses, subject and rejection'}}
    // A second matching submission between read and write must invalidate the candidate.
    db.prepare("INSERT INTO email_drafts(id,contact_id,account_id,recipient,subject,body_text,attachments_json,source,state) VALUES('duplicate',?,'acct','test@example.test','Fixture','body','[]','manual','smtp_accepted')").run(buyer)
    db.exec("INSERT INTO email_approvals(id,draft_id,revision,content_sha256,approved_by_user,expires_at) VALUES('duplicate','duplicate',1,'hash','user',1)")
    db.exec("INSERT INTO email_outbox_jobs(id,draft_id,approval_id,revision,message_id_header,state,business_purpose) VALUES('duplicate','duplicate','duplicate',1,'duplicate','smtp_accepted','first_outreach')")
    db.prepare("INSERT INTO email_messages(id,contact_id,account_id,outbox_id,message_id_header,from_address,to_address,subject,body_text,submitted_at) VALUES('duplicate',?,'acct','duplicate','duplicate','sender@example.test','test@example.test','Fixture','body',unixepoch()-900)").run(buyer)
    assert.equal((await review()).bounce_candidate,null)
    await fails('mail_bounce_mismatch','discovery',correction,true)
    db.exec("DELETE FROM email_messages WHERE id='duplicate'; DELETE FROM email_outbox_jobs WHERE id='duplicate'; DELETE FROM email_approvals WHERE id='duplicate'; DELETE FROM email_drafts WHERE id='duplicate'")
    await fails('mail_bounce_mismatch','discovery',{...correction,resolution:{...correction.resolution,job_id:'other'}},true)
    await fails('mail_discovery_invalid','discovery',{...correction,resolution:{...correction.resolution,note:' '}},true)
    assert.equal((await manage('discovery',correction,true)).value.contact_id,buyer)
    await fails('mail_discovery_changed','discovery',correction,true)
    const afterMatch=await review()
    assert.equal(afterMatch.state,'confirmed')
    assert.equal(afterMatch.bounce_candidate,null)
    const status=async()=>(await call('get_email_statuses',{items:['draft']})).rows[0]
    for(const row of [(await drafts('bounced'))[0],(await call('get_email_draft',{draft_id:'draft'})).record,await status()]){
      assert.equal(row.state,'smtp_accepted')
      assert.equal(row.bounced,true)
      assert.equal(row.bounce_message_id,report)
      assert.equal(row.bounce_status,'5.1.1')
      assert.equal(row.bounce_reason,'address_rejected')
      assert.equal(row.bounce_origin,'reviewed')
    }
    assert.equal((await issues('address'))[0].fields.address_issue,'address_rejected')
    assert.equal(db.prepare("SELECT count(*) n FROM activities WHERE related_message_id=?").get(report).n,0)
    await manage('discovery',{target:afterMatch.target,resolution:{decision:'reopen'}},true)
    assert.equal((await review()).contact_id,null)
    assert.equal((await status()).bounced,false)
    assert.equal((await issues('address')).length,0)
    assert.equal(db.prepare("SELECT thread_id t FROM inbox_messages WHERE id=?").get(report).t,report)
    db.prepare("INSERT INTO mail_delivery_events(inbox_id,outbox_id,action,status) VALUES(?,'outbox','failed','5.2.2')").run(report)
    assert.equal((await status()).bounce_origin,'dsn')
    assert.equal((await issues('address'))[0].fields.address_issue,'mailbox_full')
    assert.equal((await call('get_customer',{contact_id:buyer})).record.mail_outreach.address_issue,'mailbox_full')
    assert.equal((await review()).bounce_candidate,null)
    db.prepare("DELETE FROM mail_delivery_events WHERE inbox_id=?").run(report)
    await manage('discovery',{target:(await review()).target,resolution:{decision:'reject',note:'end of test'}},true)
    console.log('Reviewed failure association, undo, unclassified filter and mailbox-full semantics passed.')
    const purposeSnapshot=()=>db.prepare("SELECT business_purpose_revision v,business_purpose_source origin,business_purpose category,purpose,approval_id,state FROM email_outbox_jobs WHERE id='outbox'").get()
    const before=purposeSnapshot()
    const reclassify={job_id:'outbox',expected_revision:before.v,purpose:'other_business'}
    await call('set_email_business_purpose',reclassify)
    await refuse('set_email_business_purpose',reclassify)
    assert.deepEqual({...purposeSnapshot()},{...before,v:before.v+1,origin:'agent',category:'other_business'})
    assertActor('outbox','classify_business_purpose')
    db.prepare("INSERT INTO email_drafts(id,contact_id,account_id,recipient,subject,body_text,attachments_json,source,state,business_purpose,business_purpose_source) VALUES ('draft361',?,'acct','discover-361@example.test','Example','Text','[]','manual','draft','first_outreach','manual')").run(saved.value.contact_id)
    const editDraft={draft_id:'draft361',expected_revision:1,contact_id:saved.value.contact_id,account_id:'acct',recipient:'discover-361@example.test',subject:'Example',body:'Text',business_purpose:'other_business'}
    await call('edit_email_draft',editDraft)
    await refuse('edit_email_draft',editDraft)
    assert.equal(db.prepare("SELECT business_purpose_source s FROM email_drafts WHERE id='draft361' AND state='draft'").get().s,'agent')
    const guide=await call('discover_workflows',{domain:'administration'})
    assert(guide.domains.administration.commands.inbox.set_external_purpose)
    assertActor('global','update')
    const rejected=await call('create_lead_candidate',{request_id:'qa-manual-lead-361',display_name:'Test for reopen'})
    db.prepare("UPDATE lead_candidates SET review_status='rejected',record_revision=record_revision+1 WHERE id=?").run(rejected.id)
    db.prepare("INSERT INTO audit_logs(id,actor_id,source,entity,entity_id,operation) VALUES ('manual-361','desktop-user','manual','lead',?,'reject')").run(rejected.id)
    const reopen=async(request_id)=>{
      const lead=(await call('get_lead_candidate',{lead_id:rejected.id})).record
      return {request_id,lead_id:lead.id,expected:{epoch:lead.data_epoch,revision:lead.record_revision},decision:'reopen'}
    }
    await call('review_lead_candidate',await reopen('qa-reopen-361'))
    assert.equal((await call('get_lead_candidate',{lead_id:rejected.id})).record.review_status,'pending')
    const customer=(await call('create_customer',{display_name:'Change review',request_id:'change-review-361'})).id
    const initialRecord=(await call('get_customer',{contact_id:customer})).record
    const submit=await send('tools/call',{name:'update_customer',arguments:{contact_id:customer,expected_epoch:initialRecord.data_epoch,expected_revision:initialRecord.record_revision,review_only:true,request_id:'qa-pending-361',notes:'Example',primary_language:'English'}})
    const receipt=submit.result.structuredContent
    assert.equal(receipt.requires_human,false,JSON.stringify(receipt))
    assert.equal(receipt.success,false)
    const pending=JSON.parse(submit.result.content[0].text)
    assert.equal(pending.change_ids.length,2)
    const changes=async()=> (await manage('crm',{action:'list_agent_changes',offset:0,pending:true})).value.data.rows.filter(r=>pending.change_ids.includes(r.id))
    const currentRun=async()=> (await call('list_agent_runs',{keyword:'qa-pending-361'})).rows[0]
    const requests=await changes()
    assert.equal(requests.length,2)
    assert.equal((await currentRun()).state,'attention')
    assert.equal((await currentRun()).record.requires_human,false)
    for(const r of requests){
      await manage('crm',{action:'resolve_agent_change',id:r.id,accept:r.field==='notes'},true)
      assert.equal((await currentRun()).state,(await changes()).length?'attention':'recorded')
    }
    assert.equal((await currentRun()).record.result,'review_completed')
    const updatedCustomer=(await call('get_customer',{contact_id:customer})).record
    assert.equal(updatedCustomer.input.notes,'Example')
    assert.notEqual(updatedCustomer.input.primary_language,'English')
    console.log('Autonomous reopening, suggestion IDs, partial and final review, task status and command guide passed.')
    const definitions=(await call('get_workbench_context')).definitions
    db.exec('UPDATE workbench_automation SET autonomous=0')
    await fails('automation_denied','inbox',origin,true)
    await fails('automation_denied','discovery',correction,true)
    await fails('automation_denied','inbox',{action:'list_external_sent',account_id:'acct',offset:0})
    db.exec("UPDATE email_outbox_jobs SET business_purpose_source='manual' WHERE id='outbox'")
    await refuse('set_email_business_purpose',{...reclassify,expected_revision:before.v+1,purpose:'first_outreach'})
    assert.equal(purposeSnapshot().category,'other_business')
    assert.equal((await scope()).crm_permissions.correct_attribution,false)
    assert(!(await call('list_customer_views')).views.some(v=>v.id===view.id))
    assert(!(await call('list_customer_fields')).fields.some(f=>f.id===field))
    assert.equal((await call('get_workbench_definitions',{kind:'fields',known_version:definitions.fields})).unchanged,false)
    await denied(change({...oldSource,previous:'官网',source:'Futern'},2),'crm_read_only')
    await refuse('update_customer_batch',await setStar('1'))
    console.log('Autonomy: mode flip, attribution, history, dates, research, capability, stars, fields, views, colors and safety passed')
    console.log('3.5 internal plans, review scope, address safety, coverage, changes and cohorts passed')
  }
  if (process.argv.includes('--ui')) {
    const { verifyTrialUI } = await import('./test-trial-followup-ui.mjs')
    await verifyTrialUI(call, db)
  }
  db.close()
} finally {
  lines.close()
  client.stdin.end()
  if (client.exitCode === null) await new Promise(resolve => client.once('exit', resolve))
  if (core.exitCode === null) core.kill()
}
