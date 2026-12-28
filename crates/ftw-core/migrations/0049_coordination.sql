-- A client label is descriptive only. Revision checks serialize competing claims.
CREATE TABLE ops_assignments (
 id TEXT PRIMARY KEY, subject_kind TEXT NOT NULL, subject_id TEXT NOT NULL,
 title TEXT NOT NULL, owner TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('working','available','done')),
 completed TEXT NOT NULL, unresolved TEXT NOT NULL, next_action TEXT NOT NULL,
 revision INTEGER NOT NULL, updated INTEGER NOT NULL DEFAULT(unixepoch())
);
CREATE UNIQUE INDEX ops_active_topic ON ops_assignments(subject_kind,subject_id,lower(trim(title))) WHERE state<>'done';
CREATE TABLE ops_assignment_history(
 id TEXT NOT NULL REFERENCES ops_assignments(id),revision INTEGER NOT NULL,
 owner TEXT NOT NULL,state TEXT NOT NULL,completed TEXT NOT NULL,unresolved TEXT NOT NULL,next_action TEXT NOT NULL,
 PRIMARY KEY(id,revision)
);
CREATE VIEW ops_agenda AS
SELECT 'promise/'||o.id||'/'||json_extract(j.value,'$.id') id, o.revision, json_extract(o.input,'$.title') title,'task' state,
 json_extract(j.value,'$.due_at') at,v.owner_id company_id,o.id opportunity_id,json_extract(j.value,'$.text') detail,
 '商机承诺' basis,json_object('origin','commitment','person',o.contact_id,'party',json_extract(j.value,'$.party'),'date_only',json_extract(j.value,'$.date_only')) fields
 FROM crm_opportunities o JOIN opportunity_ownership v USING(id),json_each(o.input,'$.commitments') j
 WHERE NOT v.blocked AND NOT o.archived AND json_extract(j.value,'$.state')='open'
 AND json_extract(j.value,'$.due_at')<unixepoch('now','localtime','start of day','+1 day','utc')
UNION ALL SELECT 'review/'||o.id,o.revision,CASE WHEN v.blocked THEN '公司归属待核对' ELSE json_extract(o.input,'$.title') END,
 'exception',0,v.owner_id,o.id,CASE WHEN v.blocked THEN '请核对联系人合并或公司变更' WHEN o.status='pending' THEN '请核对独立采购需求' ELSE '请核对原件版本或订单状态' END,
 '商机核对',json_object('origin','opportunity_review')
 FROM crm_opportunities o JOIN opportunity_ownership v USING(id) LEFT JOIN opportunity_review r USING(id)
 WHERE NOT o.archived AND (v.blocked OR r.id IS NOT NULL)
UNION ALL SELECT 'trial/'||coalesce(q.opportunity_id,q.id),coalesce(q.check_revision,0),q.display_name,
 CASE q.queue_state WHEN 'check_due' THEN 'task' WHEN 'verify_link' THEN 'exception' ELSE 'suggestion' END,
 CASE WHEN q.queue_state='check_due' THEN unixepoch(q.review_on,'utc') ELSE 0 END,q.company_id,q.opportunity_id,
 CASE q.queue_state WHEN 'check_due' THEN q.next_action WHEN 'verify_link' THEN '核对样品归属' ELSE '安排付费样品复查' END,
 '转批量跟进',json_object('origin','conversions','person',q.contact_id,'sample_order',q.id,'review_on',q.review_on,'queue_state',q.queue_state)
 FROM ops_trial_queue q WHERE q.queue_state IN ('check_due','plan_needed','verify_link') AND
 (q.queue_state<>'verify_link' OR q.opportunity_id IS NULL OR NOT EXISTS(SELECT 1 FROM opportunity_review r WHERE r.id=q.opportunity_id))
UNION ALL SELECT 'task/'||t.id,t.revision,t.title,'task',t.due_at,t.company_id,t.opportunity_id,t.reason,p.name,
 json_object('origin','tasks','task_id',t.id)
 FROM ops_responses t JOIN ops_companies p ON p.id=t.company_id WHERE t.decision='task'
 AND t.due_at<unixepoch('now','localtime','start of day','+1 day','utc')
 AND (t.opportunity_id IS NULL OR EXISTS(SELECT 1 FROM ops_decisions d WHERE d.id=t.opportunity_id AND d.company_id=t.company_id))
UNION ALL SELECT 'signal/'||s.id,s.revision,s.title,s.category,0,s.company_id,s.opportunity_id,s.detail,s.basis,
 json_object('origin','signals','signal_id',s.id,'company',p.name) FROM ops_signals s JOIN ops_companies p ON p.id=s.company_id
 WHERE s.id NOT LIKE 'sample/%' OR NOT EXISTS(SELECT 1 FROM ops_trial_queue q WHERE q.opportunity_id=s.opportunity_id AND q.queue_state IN ('check_due','plan_needed','verify_link'))
UNION ALL SELECT 'mail/'||i.id,0,c.display_name,'mail',i.received_at,m.company_id,NULL,substr(i.subject,1,180),
 '今日收到的业务来信，处理情况请查会话',json_object('origin','inbox','person',c.id,'mail_id',i.id,'thread_id',i.thread_id)
 FROM inbox_messages i JOIN contacts c ON c.id=i.contact_id LEFT JOIN crm_company_memberships m ON m.contact_id=c.id
 WHERE c.archived_at IS NULL AND c.merged_into IS NULL AND i.received_at BETWEEN unixepoch('now','localtime','start of day','utc') AND unixepoch()
 AND i.kind IN ('message','large_message') AND i.message_role='correspondence' AND NOT i.non_customer AND i.match_state IN ('thread','manual')
 AND NOT EXISTS(SELECT 1 FROM inbox_discoveries x WHERE x.message_id=i.id AND x.state='confirmed' AND x.classification IN ('automatic','bounce','unsubscribe'));
