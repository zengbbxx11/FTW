import { DatabaseSync } from 'node:sqlite'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createInterface } from 'node:readline'

const executable = path.resolve(process.argv[2] ?? 'target/debug')
const base = path.resolve('.ftw-dev')
await mkdir(base, { recursive: true })
const profile = await mkdtemp(path.join(base, 'opportunity-mcp-fixture-'))
const core = spawn(path.join(executable, 'ftw-core.exe'), ['serve', '--dev-root', profile], { windowsHide: true, stdio: 'ignore' })
const client = spawn(path.join(executable, 'ftw-mcp.exe'), ['--dev-root', profile], { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] })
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
  const op = async command => (await call('manage_opportunities',{command})).data
  const fail = async (command,code) => {
    const r=await send('tools/call',{name:'manage_opportunities',arguments:{command}})
    assert.ok(r.result?.isError, JSON.stringify(r))
    assert.match(JSON.stringify(r),new RegExp(code))
  }
  const ids=[]
  for (const name of ['Purchasing','Engineering','Other']) ids.push((await call('create_customer',{request_id:'op-customer-'+name,display_name:name})).id)
  const db=new DatabaseSync(path.join(profile,'data','workbench.db'))
  db.exec("INSERT INTO crm_company_profiles(id,name) VALUES ('one','Fixture'),('two','Fixture')")
  ids.forEach((id,n)=>db.prepare('INSERT INTO crm_company_memberships(contact_id,company_id) VALUES (?,?)').run(id,n===2?'two':'one'))
  const [buyer,engineer,other]=ids
  const now=Math.floor(Date.now()/1000)-100
  db.prepare("INSERT INTO activities(id,contact_id,event_type,occurred_at,summary,details,source,actor_id) VALUES ('act1',?,'chat',?,'two models','Fixture','manual','desktop-user')").run(engineer,now)
  const list=filter=>op({action:'list',filter})
  const get=id=>op({action:'get',id})
  const {epoch,total}=await list({})
  assert.equal(total,0)
  assert.equal((await op({action:'sources',contact_id:engineer,keyword:'models'})).rows[0].id,'act1')
  const input={contact_id:buyer,title:'',need:'800 pieces',product:'A',status:'quoted',evidence:'Customer brief',occurred_at:now,
    progress:'Two tiers',next_step:'Send specs',reason:'',resume_when:'',enterprise_source:'',source:'Show',decision_basis:'',archived:false,
    participants:[engineer],links:[{kind:'activity',id:'act1',revision:1,scope:'A'}],
    commitments:[{id:'promise-1',party:'us',text:'Specs',basis:'call',due_at:now,date_only:false,zone:'Asia/Shanghai',state:'open',outcome:''}]}
  const create={action:'save',request_id:'op-create',expected_epoch:epoch,input}
  const a=await op(create)
  assert.equal(a.revision,1)
  assert.deepEqual(await op({action:'receipt',request_id:'op-create'}),a)
  assert.equal((await op({action:'candidates',contact_id:buyer,company_id:'',keyword:'',offset:0})).rows.length,2)
  assert.deepEqual(await op(create),a)
  await fail({...create,input:{...input,title:'wrong'}},'request_id_reused')
  await fail({...create,request_id:'op-duplicate'},'duplicate_opportunity')
  await fail({...create,expected_epoch:'stale'},'opportunity_epoch')
  await fail({...create,request_id:'op-owner',input:{...input,participants:[other]}},'opportunity_membership')
  assert.equal((await list({contact_id:engineer})).total,1)
  assert.equal((await list({company_id:'two'})).total,0)
  assert.equal((await list({company_id:'one'})).total,1)
  assert.equal((await list({link_kind:'activity',link_id:'act1'})).total,1)
  assert.equal((await op({action:'today',through:now})).total,1)
  assert.equal((await op({action:'today',through:now-1})).total,0)
  const edit=(rec,changes,request_id)=>({...create,id:rec.id,expected_revision:rec.revision,request_id,input:{...rec.input,...changes}})
  const overview=await call('get_customer_development_overview',{contact_id:engineer})
  assert.equal(overview.record.open_opportunities,1)
  assert.equal(overview.record.opportunity_progress,'Two tiers')
  assert.equal(overview.record.next_commitment_at,now)
  const old=await get(a.id)
  await fail(edit(old,{archived:true},'archive-1'),'open_commitment')
  await fail(edit(old,{status:'won'},'op-no-proof'),'decision_basis')
  const win={status:'won',won_at:now+1,decision_basis:'Explicit confirmation',commitments:[{...input.commitments[0],state:'done'}]}
  await op(edit(old,win,'op-won-1'))
  await fail(edit(old,win,'op-stale'),'crm_revision_conflict')
  assert.equal((await get(a.id)).orders,0)
  const orderCall=async (command,key)=>(await call('manage_customer_order',{request_id:'fixture-'+key,command})).data
  const sale=await orderCall({action:'save',input:{contact_id:buyer,kind:'bulk',title:'800 pcs',currency:'USD',status:'confirmed',items:[{model:'A',quantity:'800',unit_price:'3.00'}]}},'bulk')
  const order=async()=> (await call('list_customer_orders',{contact_id:buyer})).data.orders.find(o=>o.input.id===sale.id)
  for (const quantity of ['300','500']){
    const o=await order()
    await orderCall({action:'save_batch',input:{order_id:sale.id,expected_order_revision:o.revision,expected_epoch:epoch,reference:quantity,status:'in_transit',items:[{item_id:o.input.items[0].id,quantity}]}},quantity)
  }
  const bulk=await order()
  const link={kind:'order',id:sale.id,revision:bulk.revision,scope:'800'}
  await op(edit(await get(a.id),{links:[...input.links,link]},'op-link-1'))
  assert.deepEqual((await get(a.id)).amounts,{USD:'2400'})
  const report=async()=> (await call('manage_customer_operations',{command:{action:'page',section:'opportunity_sources',filter:{company_id:'one'}}})).data.stats
  const beforeSplit=await report()
  assert.equal(beforeSplit.won,1)
  assert.deepEqual(beforeSplit.amounts,{USD:'2400'})
  const b=await op({...create,request_id:'op-create-b',input:{...input,...win,commitments:[],product:'B',links:[...input.links,{...link,allocation:'300'}]}})
  assert.equal((await get(a.id)).remaining[sale.id],'2100')
  assert.deepEqual((await get(b.id)).amounts,{USD:'300'})
  const split=allocation=>({links:[...input.links,{...link,allocation}]})
  await fail(edit(await get(a.id),split('2101'),'op-overflow'),'allocation')
  await op(edit(await get(a.id),split('2100'),'op-share'))
  assert.deepEqual((await get(a.id)).amounts,{USD:'2100'})
  assert.equal((await list({status:'won'})).total,2)
  assert.deepEqual((await report()).amounts,{USD:'2400'})
  await orderCall({action:'save',input:{...bulk.input,status:'cancelled'}},'cancel')
  assert.deepEqual((await report()).amounts,{})
  assert.equal((await report()).without_order,2)
  assert.deepEqual((await get(a.id)).amounts,{})
  assert.equal((await list({status:'review'})).total,2)
  assert.equal((await op({action:'history',id:a.id})).rows.length,4)
  db.prepare("UPDATE crm_company_memberships SET company_id='two' WHERE contact_id=?").run(engineer)
  assert.equal((await list({status:'all'})).total,0)
  await fail({action:'get',id:a.id},'opportunity_membership')
  db.prepare("UPDATE crm_company_memberships SET company_id='one' WHERE contact_id=?").run(engineer)
  const target=id=>({id,epoch,revision:db.prepare("SELECT record_revision FROM contacts WHERE id=?").get(id).record_revision})
  await call('merge_customers',{primary:target(buyer),secondary:target(engineer)})
  assert.deepEqual((await get(a.id)).input.participants,[])
  assert.equal((await list({status:'all',contact_id:buyer})).total,2)
  const usd=await orderCall({action:'save',input:{contact_id:buyer,kind:'bulk',title:'USD',status:'confirmed',currency:'USD',total_override:'2.25'}},'usd')
  const eur=await orderCall({action:'save',input:{contact_id:buyer,kind:'bulk',title:'EUR',status:'completed',currency:'EUR',total_override:'3.75'}},'eur')
  const missing=await orderCall({action:'save',input:{contact_id:buyer,kind:'bulk',title:'No currency',status:'confirmed',currency:'',total_override:'5'}},'empty')
  const links=[usd,eur,missing].map(r=>({kind:'order',id:r.id,revision:r.revision,scope:''}))
  await op(edit(await get(b.id),{links},'op-replace'))
  const mixed=await get(b.id)
  assert.deepEqual(mixed.amounts,{USD:'2.25',EUR:'3.75'})
  assert.equal(mixed.unallocated,1)
  assert.equal(mixed.review,true)
  const noDate={...input.commitments[0],due_at:null}
  const c=await op({...create,request_id:'op-reorder',input:{...input,previous_id:b.id,participants:[],links:[],commitments:[noDate]}})
  const revise=async (state,due_at,key)=>op(edit(await get(c.id),{commitments:[{...noDate,state,due_at}]},key))
  await revise('open',now,'reschedule-1')
  assert.ok((await op({action:'today',through:now})).rows.some(t=>t.id===c.id))
  await revise('open',now+4000,'reschedule-2')
  assert.ok(!(await op({action:'today',through:now})).rows.some(t=>t.id===c.id))
  await revise('cancelled',now,'cancel-task')
  await op(edit(await get(c.id),{archived:true},'archive-now'))
  assert.equal((await list({status:'archived'})).total,1)
  const size=1000
  db.exec('BEGIN IMMEDIATE')
  const seed=db.prepare("INSERT INTO crm_opportunities(id,contact_id,revision,input,updated_at) VALUES(?,?,1,?,12345)")
  const member=db.prepare("INSERT INTO opportunity_members VALUES(?,?)")
  for(let n=0;n<size;n++){
    const id='seed-'+String(n).padStart(4,'0')
    seed.run(id,buyer,JSON.stringify({...input,participants:[],links:[],commitments:[]}))
    member.run(id,buyer)
  }
  db.exec('COMMIT')
  const t=performance.now()
  const first=await list({contact_id:buyer,status:'active'})
  assert.equal(first.total,size)
  assert.equal(first.rows.length,20)
  console.log('List one MCP call / 1000 active',Math.round(performance.now()-t),'ms',Buffer.byteLength(JSON.stringify(first)),'bytes')
  console.log(db.prepare("EXPLAIN QUERY PLAN SELECT opportunity_id FROM opportunity_members WHERE contact_id=?").get(buyer).detail)
  assert.equal((await op({action:'list',filter:{status:'active'},offset:20})).rows[0].id,'seed-0020')
  if(process.argv.includes('--retention')){
    // Two silent prospects share one attachment. Only the one without a decision may be cleaned.
    const dormant=await call('create_customer',{request_id:'silent-control',display_name:'Silent control'})
    await op({...create,request_id:'protect-1',input:{...input,contact_id:other,participants:[],links:[]}})
    db.exec("INSERT INTO local_secrets VALUES ('fixture',x'00')")
    db.exec("INSERT INTO email_accounts(id,display_name,email_address,smtp_host,smtp_port,smtp_security,smtp_username,secret_ref) VALUES ('acct','Fixture','test@example.test','invalid.example.test',465,'tls','test','fixture')")
    db.exec("INSERT INTO imap_sync_state(account_id,folder,uid_validity,last_uid,last_sync,outcome) VALUES('acct','INBOX',1,1,unixepoch(),'ok')")
    const bytes=Buffer.alloc(100,43)
    const digest=createHash('sha256').update(bytes).digest('hex')
    const directory=path.join(profile,'data','mail-objects')
    await mkdir(directory,{recursive:true})
    await writeFile(path.join(directory,digest),bytes)
    db.prepare("INSERT INTO mail_assets(id,filename,sha256,size,content_type) VALUES('asset','fixture.pdf',?,100,'application/pdf')").run(digest)
    for(const [key,customer] of [['protected',other],['control',dormant.id]]){
      db.prepare("INSERT INTO email_drafts(id,contact_id,account_id,recipient,subject,body_text,attachments_json,source,asset_ids_json,state) VALUES(?,?,'acct','receiver@example.test','Test','body','[]','manual',?,'smtp_accepted')").run(key,customer,JSON.stringify(['asset']))
      db.prepare("INSERT INTO email_approvals(id,draft_id,revision,content_sha256,approved_by_user,expires_at) VALUES(?,?,1,'hash','user',1)").run(key,key)
      db.prepare("INSERT INTO email_outbox_jobs(id,draft_id,approval_id,revision,message_id_header,state,business_purpose) VALUES(?,?,?,1,?,'smtp_accepted','first_outreach')").run(key,key,key,key)
      db.prepare("INSERT INTO email_messages(id,contact_id,account_id,outbox_id,message_id_header,from_address,to_address,subject,body_text,submitted_at) VALUES(?,?,'acct',?,?,'sender@example.test','receiver@example.test','Fixture','body',unixepoch()-15552001)").run(key,customer,key,key)
    }
    db.prepare("INSERT INTO activities(id,contact_id,event_type,occurred_at,summary,details,related_message_id,source,actor_id) VALUES ('sent-link',?,'email_sent',?,'Sent','','protected','system','smtp-worker')").run(other,now)
    db.prepare("INSERT INTO inbox_messages(id,account_id,contact_id,thread_id,message_id_header,raw_sha256,sender,subject,body_text,attachment_names,received_at,raw,kind,message_role,match_state) VALUES ('in-1','acct',?,'thread-1','msg-in','sha-in','buyer@example.test','Inquiry','Need two models','[]',unixepoch(),x'00','message','correspondence','manual')").run(buyer)
    db.prepare("INSERT INTO activities(id,contact_id,event_type,occurred_at,summary,details,related_message_id,source,actor_id) VALUES ('in-activity',?,'email_received',?,'New inquiry','','in-1','system','imap-worker')").run(buyer,now)
    db.prepare("INSERT INTO activities(id,contact_id,event_type,occurred_at,summary,details,followup_category,source,actor_id) VALUES ('quote-1',?,'note',?,'Two price tiers','A 500 / 800','FTW:quote:v1','manual','desktop-user')").run(buyer,now)
    const incoming=await op({action:'sources',contact_id:buyer,mail_id:'in-1'})
    assert.equal(incoming.rows[0].id,'in-activity')
    const quoteSources=await op({action:'sources',contact_id:buyer,keyword:'tiers'})
    assert.equal(quoteSources.rows[0].category,'quote')
    const evidence=[{kind:'activity',id:'in-activity',revision:1,scope:'A'},{kind:'activity',id:'quote-1',revision:1,scope:'A'}]
    const enquiry=await op({...create,request_id:'op-mail-in',input:{...input,need:'Inquiry via email',participants:[],links:evidence}})
    assert.equal((await get(enquiry.id)).review,false)
    db.exec("UPDATE activities SET record_revision=record_revision+1 WHERE id='quote-1'")
    assert.equal((await get(enquiry.id)).review,true)
    await fail(edit(await get(enquiry.id),{},'op-stale-link'),'source_changed')
    db.exec("UPDATE inbox_messages SET non_customer=1 WHERE id='in-1'")
    await fail({action:'sources',contact_id:buyer,mail_id:'in-1'},'source_missing')
    assert.equal((await get(enquiry.id)).sources.some(x=>x.id==='in-activity'),false)
    const sent=await op({action:'sources',contact_id:other,mail_id:'protected'})
    assert.equal(sent.rows[0].id,'sent-link')
    await fail({action:'sources',contact_id:buyer,mail_id:'protected'},'source_missing')
    const linked=await get((await list({contact_id:other})).rows[0].id)
    await op(edit(linked,{links:[{kind:'activity',id:'sent-link',revision:1,scope:''}]},'link-sent'))
    assert.equal(db.prepare('SELECT count(*) n FROM outreach_only').get().n,2)
    db.exec("UPDATE workbench_automation SET organize=1,last_run=NULL")
    for(let k=0;k<75;k++){
      if(db.prepare('SELECT count(*) n FROM mail_retention').get().n)break
      await new Promise(resolve=>setTimeout(resolve,500))
    }
    assert.equal(db.prepare("SELECT body_text FROM email_messages WHERE id='control'").get().body_text,'')
    assert.equal(db.prepare("SELECT body_text FROM email_messages WHERE id='protected'").get().body_text,'body')
    assert.equal(db.prepare("SELECT count(*) n FROM mail_assets WHERE id='asset'").get().n,1)
    assert.equal(createHash('sha256').update(await readFile(path.join(directory,digest))).digest('hex'),digest)
    console.log('Optional retention with a shared attachment reference passed.')
  }
  db.close()
  console.log('Isolated opportunity handoff, ownership, duplicate checks, commitments, 800/300/500 and shared order passed.')
} finally {
  lines.close()
  client.stdin.end()
  if (client.exitCode === null) await new Promise(resolve => client.once('exit', resolve))
  if (core.exitCode === null) core.kill()
}
