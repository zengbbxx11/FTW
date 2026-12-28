-- One current review per independent paid decision. Historical payments and checks remain unchanged.
DROP VIEW ops_agenda;
DROP VIEW ops_tracking;
DROP VIEW ops_trial_queue;
CREATE VIEW ops_trial_queue AS
WITH paid AS (
 SELECT s.*,o.status shipment,o.feedback,
 row_number() OVER(PARTITION BY s.opportunity_id,CASE WHEN s.opportunity_id IS NULL THEN s.id END
   ORDER BY s.paid_on DESC,o.created_at DESC,s.id) position,
 count(*) OVER(PARTITION BY s.opportunity_id,CASE WHEN s.opportunity_id IS NULL THEN s.id END) num_paid,
 min(s.paid_on) OVER(PARTITION BY s.opportunity_id,CASE WHEN s.opportunity_id IS NULL THEN s.id END) first_paid
 FROM sample_sales s
 JOIN crm_orders o ON o.id=s.id
 WHERE s.settlement='paid' AND s.contact_archived IS NULL AND
 (s.opportunity_id IS NULL OR (NOT s.archived AND s.stage NOT IN ('won','lost','paused')))
), ranked AS (
SELECT p.*,d.revision decision_revision,d.next_due,
 coalesce(nullif(json_extract(d.input,'$.product'),''),(SELECT group_concat(model,' / ') FROM crm_order_items WHERE order_id=p.id),p.title) product,
 json_extract(d.input,'$.progress') progress,json_extract(d.input,'$.next_step') next_step,
 c.search_id,c.company_name,t.revision check_revision,t.phase last_phase,t.observation last_observation,
 t.next_action last_action,t.waiting last_waiting,t.review_on last_review,t.recorded,
 CASE WHEN p.opportunity_id IS NULL OR EXISTS(SELECT 1 FROM opportunity_review v WHERE v.id=d.id) THEN 'verify_link'
 WHEN t.decision_version IS NOT NULL AND t.decision_version<>d.revision THEN 'plan_needed'
 WHEN t.review_on<=date('now','localtime') THEN 'check_due'
 WHEN t.review_on IS NULL AND d.next_due IS NOT NULL THEN 'commitment'
 WHEN t.review_on IS NULL THEN 'plan_needed'
 ELSE 'scheduled' END queue_state
FROM paid p LEFT JOIN crm_opportunities d ON d.id=p.opportunity_id
JOIN contacts c ON c.id=p.contact_id AND c.merged_into IS NULL AND c.stage NOT IN ('lost','paused','excluded')
LEFT JOIN ops_trial_checks t ON t.opportunity_id=d.id AND t.revision=(
 SELECT max(h.revision) FROM ops_trial_checks h WHERE h.opportunity_id=d.id)
WHERE p.position=1
)
SELECT r.*,
 CASE WHEN queue_state IN ('check_due','scheduled') THEN last_review END review_on,
 CASE WHEN queue_state IN ('check_due','scheduled') THEN last_phase END phase,
 CASE WHEN queue_state IN ('check_due','scheduled') THEN last_observation END observation,
 CASE WHEN queue_state IN ('check_due','scheduled') THEN last_action END next_action,
 CASE WHEN queue_state IN ('check_due','scheduled') THEN last_waiting END waiting,
 CASE WHEN queue_state='check_due' THEN CASE WHEN last_review<date('now','localtime') THEN 'overdue' ELSE 'today' END
      WHEN queue_state='scheduled' THEN 'scheduled' END review_status
FROM ranked r;

CREATE VIEW ops_tracking AS
 WITH subjects AS (
 SELECT 'order' subject,o.id target,o.contact_id,o.revision target_version,o.title topic,o.status,
 o.kind,o.feedback,s.settlement,s.opportunity_id,
 (SELECT group_concat(model,' / ') FROM crm_order_items WHERE order_id=o.id) product,
 (SELECT group_concat(status,' / ') FROM crm_order_batches WHERE order_id=o.id AND status<>'cancelled') shipping,
 o.total_override amount
 FROM crm_orders o LEFT JOIN sample_sales s ON o.id=s.id
 WHERE o.archived_at IS NULL AND o.status<>'cancelled' AND coalesce(s.settlement,'')<>'refunded'
 UNION ALL
 SELECT 'opportunity',o.id,o.contact_id,o.revision,json_extract(o.input,'$.title'),o.status,'decision',
 json_extract(o.input,'$.progress'),NULL,o.id,json_extract(o.input,'$.product'),NULL,NULL
 FROM crm_opportunities o JOIN opportunity_ownership v USING(id)
 WHERE NOT v.blocked AND NOT o.archived AND o.status NOT IN ('won','lost','paused')
 AND NOT EXISTS(SELECT 1 FROM ops_trial_queue q WHERE q.opportunity_id=o.id)
 AND (EXISTS(SELECT 1 FROM ops_followups f WHERE f.subject='opportunity' AND f.target=o.id)
 OR NOT EXISTS(SELECT 1 FROM sample_sales x JOIN ops_followups f ON f.subject='order' AND f.target=x.id
    WHERE x.opportunity_id=o.id AND x.settlement<>'refunded' AND x.contact_archived IS NULL))
 UNION ALL SELECT 'contact',id,id,record_revision,display_name,stage,'contact','',NULL,NULL,NULL,NULL,NULL
 FROM contacts WHERE archived_at IS NULL AND merged_into IS NULL
 ), joined AS (
 SELECT s.*,c.search_id,c.display_name,c.stage,c.country_region,m.company_id,
 coalesce(q.check_revision,h.revision,0) revision,q.last_action previous_trial_action,
 coalesce(q.observation,h.observation,'') plan_observation,coalesce(q.review_on,h.review_on,'') plan_review,
 coalesce(q.next_action,h.next_action,'') planned,coalesce(q.waiting,h.waiting,'') plan_waiting,
 q.num_paid,q.first_paid,
 coalesce(q.recorded,h.recorded,0) recorded,q.queue_state,q.phase,q.decision_revision,
 EXISTS(SELECT 1 FROM opportunity_review v WHERE v.id=s.opportunity_id) conflict,
 CASE WHEN q.id IS NOT NULL THEN q.queue_state='plan_needed' AND q.check_revision IS NOT NULL
 ELSE h.target_version IS NOT NULL AND h.target_version<>s.target_version END changed,
 (SELECT group_concat(reason,'；') FROM ops_link_changes l WHERE l.opportunity_id=s.opportunity_id) differences
 FROM subjects s JOIN contacts c ON c.id=s.contact_id LEFT JOIN crm_company_memberships m ON m.contact_id=c.id
 LEFT JOIN ops_trial_queue q ON q.id=s.target OR (s.settlement='paid' AND q.opportunity_id=s.opportunity_id)
 LEFT JOIN ops_followups h ON q.id IS NULL AND h.subject=s.subject AND h.target=s.target
 AND h.revision=(SELECT max(r.revision) FROM ops_followups r WHERE r.subject=s.subject AND r.target=s.target)
 WHERE c.archived_at IS NULL AND c.merged_into IS NULL AND (q.id IS NULL OR q.id=s.target)
 ), facts AS (
 SELECT j.*,CASE
 WHEN stage IN ('paused','excluded','lost') THEN 'paused'
 WHEN settlement='paid' AND queue_state IS NULL AND EXISTS(SELECT 1 FROM crm_opportunities d
   WHERE d.id=j.opportunity_id AND (d.archived OR d.status IN ('lost','paused','won'))) THEN 'resolved'
 WHEN queue_state IS NOT NULL THEN queue_state
 WHEN conflict OR changed THEN 'verify_link'
 WHEN plan_waiting IN ('paused','resolved') THEN plan_waiting
 WHEN plan_review<>'' AND plan_review<=date('now','localtime') THEN 'check_due'
 WHEN plan_review<>'' THEN 'scheduled'
 WHEN settlement='unverified' THEN 'payment_check'
 WHEN kind='sample' AND status IN ('evaluating','failed','in_transit','in_progress') THEN 'testing_open'
 ELSE 'unplanned' END action_state
 FROM joined j)
 SELECT f.*,
 CASE WHEN action_state='verify_link' THEN '' ELSE plan_observation END observation,
 CASE WHEN action_state IN ('check_due','scheduled') THEN plan_review ELSE '' END review_on,
 CASE WHEN action_state IN ('check_due','scheduled') THEN plan_waiting ELSE '' END waiting,
 CASE WHEN action_state='check_due' THEN CASE WHEN plan_review<date('now','localtime') THEN 'overdue' ELSE 'today' END
 WHEN action_state='scheduled' THEN 'scheduled' END review_status,
 CASE
 WHEN action_state IN ('resolved','paused') THEN '已处理或暂停，无需主动联系'
 WHEN action_state='verify_link' THEN coalesce(differences,CASE WHEN changed THEN '原件已有更新，先核对复查计划是否仍适用' ELSE '核对商机归属、原单或金额分配' END)
 WHEN action_state='plan_needed' AND changed THEN '商机已有更新，核对后重新登记跟进计划'
 WHEN subject='contact' AND revision=0 THEN '联系人级跟进入口，尚未登记单独计划'
 WHEN planned<>'' THEN planned
 WHEN action_state='payment_check' THEN '核实是否收费及实收依据，未核实前不计成交'
 WHEN action_state='commitment' THEN '按商机承诺跟进，不重复安排'
 WHEN status='failed' THEN '核对问题、解决方法与复测条件'
 WHEN status='evaluating' THEN '核实使用反馈和后续采购条件'
 WHEN instr(shipping,'delivered') AND instr(shipping,'in_transit')=0 THEN '已有签收记录，核对测试反馈与后续采购条件'
 WHEN status='in_transit' THEN '先核对物流和最近沟通，不以旧状态认定尚未收货'
 WHEN kind='bulk' THEN '核对履约和复购需求'
 ELSE '结合最新业务记录确认下一步' END recommended
 FROM facts f;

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
UNION ALL SELECT 'trial/'||coalesce(q.opportunity_id,q.id),coalesce(q.check_revision,0),'#'||q.search_id||' · '||q.display_name,
 CASE q.queue_state WHEN 'check_due' THEN 'task' WHEN 'verify_link' THEN 'exception' ELSE 'suggestion' END,
 CASE WHEN q.queue_state='check_due' THEN unixepoch(q.review_on,'utc') ELSE 0 END,q.company_id,q.opportunity_id,
 CASE q.queue_state WHEN 'check_due' THEN q.next_action WHEN 'verify_link' THEN '核对样品归属'
 WHEN 'plan_needed' THEN CASE WHEN q.check_revision IS NOT NULL THEN '商机已有更新，核对后重新登记跟进计划' ELSE '安排付费样品复查' END END,
 '转批量跟进',json_object('origin','conversions','person',q.contact_id,'sample_order',q.id,'review_on',q.review_on,'queue_state',q.queue_state,
 'product',q.product,'phase',q.phase,'waiting',q.waiting,'settlement','paid',
 'decision_revision',q.decision_revision,'paid_samples',q.num_paid)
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
