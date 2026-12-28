-- Use the latest explicit plan. Keep changes and the original source auditable.
DROP VIEW ops_tracking;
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
 coalesce(q.check_revision,h.revision,0) revision,
 coalesce(q.observation,h.observation,'') observation,coalesce(q.review_on,h.review_on,'') review_on,
 coalesce(q.next_action,h.next_action,'') planned,coalesce(t.waiting,h.waiting,'') waiting,
 coalesce(q.recorded,h.recorded,0) recorded,q.queue_state,q.phase,q.decision_revision,
 EXISTS(SELECT 1 FROM opportunity_review v WHERE v.id=s.opportunity_id) conflict,
 CASE WHEN q.id IS NOT NULL THEN t.decision_version IS NOT NULL AND t.decision_version<>q.decision_revision
 ELSE h.target_version IS NOT NULL AND h.target_version<>s.target_version END changed,
 (SELECT group_concat(reason,'；') FROM ops_link_changes l WHERE l.opportunity_id=s.opportunity_id) differences
 FROM subjects s JOIN contacts c ON c.id=s.contact_id LEFT JOIN crm_company_memberships m ON m.contact_id=c.id
 LEFT JOIN ops_trial_queue q ON q.id=s.target OR (s.settlement='paid' AND q.opportunity_id=s.opportunity_id)
 LEFT JOIN ops_trial_checks t ON t.opportunity_id=q.opportunity_id AND t.revision=q.check_revision
 LEFT JOIN ops_followups h ON q.id IS NULL AND h.subject=s.subject AND h.target=s.target
 AND h.revision=(SELECT max(r.revision) FROM ops_followups r WHERE r.subject=s.subject AND r.target=s.target)
 WHERE c.archived_at IS NULL AND c.merged_into IS NULL
 ), facts AS (
 SELECT j.*,CASE
 WHEN stage IN ('paused','excluded','lost') THEN 'paused'
 WHEN settlement='paid' AND queue_state IS NULL AND EXISTS(SELECT 1 FROM crm_opportunities d
   WHERE d.id=j.opportunity_id AND (d.archived OR d.status IN ('lost','paused','won'))) THEN 'resolved'
 WHEN conflict OR changed OR queue_state='verify_link' THEN 'verify_link'
 WHEN waiting IN ('paused','resolved') THEN waiting
 WHEN review_on<>'' AND review_on<=date('now','localtime') THEN 'check_due'
 WHEN review_on<>'' THEN 'scheduled'
 WHEN queue_state IS NOT NULL THEN queue_state
 WHEN settlement='unverified' THEN 'payment_check'
 WHEN kind='sample' AND status IN ('evaluating','failed','in_transit','in_progress') THEN 'testing_open'
 ELSE 'unplanned' END action_state
 FROM joined j)
 SELECT f.*, CASE
 WHEN action_state IN ('resolved','paused') THEN '已处理或暂停，无需主动联系'
 WHEN action_state='verify_link' THEN coalesce(differences,CASE WHEN changed THEN '原件已有更新，先核对复查计划是否仍适用' ELSE '核对商机归属、原单或金额分配' END)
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

-- Only flag a conflict with an agent's first attribution if all current contacts
-- have the same different known source. Never rewrite a registered attribution.
CREATE VIEW ops_source_conflicts AS
 WITH channels AS (
 SELECT company_id,min(channel) suggested FROM ops_market WHERE company_id IS NOT NULL
 GROUP BY company_id HAVING count(DISTINCT channel)=1 AND min(channel) IN ('官网','Futern','阿里国际站','LinkedIn')
 )
 SELECT c.company_id,c.suggested,p.first_source recorded
 FROM channels c JOIN ops_companies p ON p.id=c.company_id
 WHERE p.source_revision=1 AND p.first_source<>c.suggested AND p.first_source IN ('官网','Futern','阿里国际站','LinkedIn')
 AND EXISTS(SELECT 1 FROM ops_journal j WHERE j.action='attribution' AND j.origin='agent'
   AND j.target=c.company_id AND j.revision=1);

CREATE VIEW ops_report_companies AS
 SELECT p.*,CASE WHEN x.company_id IS NULL THEN p.first_source ELSE '' END report_source,
 x.recorded,x.suggested FROM ops_companies p LEFT JOIN ops_source_conflicts x ON x.company_id=p.id;
