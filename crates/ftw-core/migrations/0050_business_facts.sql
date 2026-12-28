-- Internal plans. Preserve original records and their source revisions.
ALTER TABLE ops_trial_checks ADD COLUMN waiting TEXT NOT NULL DEFAULT 'us';
ALTER TABLE ops_trial_checks ADD COLUMN decision_version INTEGER;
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
)
SELECT p.*,d.revision decision_revision,d.next_due,json_extract(d.input,'$.product') product,
 json_extract(d.input,'$.progress') progress,json_extract(d.input,'$.next_step') next_step,
 c.search_id,c.company_name,t.revision check_revision,t.phase,t.observation,t.next_action,CASE WHEN t.decision_version IS NULL OR t.decision_version=d.revision THEN t.review_on END review_on,t.recorded,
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
WHERE p.position=1;

CREATE TABLE ops_followups(
 subject TEXT NOT NULL, target TEXT NOT NULL, revision INTEGER NOT NULL, target_version INTEGER NOT NULL,
 waiting TEXT NOT NULL, observation TEXT NOT NULL, next_action TEXT NOT NULL, review_on TEXT NOT NULL,
 recorded INTEGER NOT NULL DEFAULT(unixepoch()), PRIMARY KEY(subject,target,revision)
);
-- Never infer a hard bounce from arbitrary note text, a domain, or a different address.
CREATE VIEW ops_invalid_addresses AS
 SELECT m.contact_id,m.normalized,'invalid_label' evidence FROM contact_methods m
 WHERE m.kind='email' AND (trim(m.label) LIKE '邮箱无效%' OR trim(m.label) LIKE '无效邮箱%' OR lower(trim(m.label)) LIKE 'invalid email%')
 UNION ALL
 SELECT m.contact_id,m.normalized,'bounce' FROM contact_methods m
 WHERE m.kind='email' AND EXISTS(
 SELECT 1 FROM email_drafts d JOIN email_outbox_jobs j ON j.draft_id=d.id
 JOIN mail_delivery_events e ON e.outbox_id=j.id AND e.action='failed'
 WHERE d.contact_id=m.contact_id AND lower(trim(d.recipient))=m.normalized
 AND NOT EXISTS(SELECT 1 FROM email_messages newer WHERE newer.contact_id=m.contact_id AND lower(trim(newer.to_address))=m.normalized
 AND newer.submitted_at>(SELECT max(old.submitted_at) FROM email_messages old WHERE old.outbox_id=j.id)));
CREATE VIEW ops_sync_gaps AS
 SELECT e.account_id,e.contact_id,s.last_sync,s.outcome
 FROM email_messages e JOIN contacts c ON c.id=e.contact_id
 LEFT JOIN imap_sync_state s ON s.account_id=e.account_id AND s.folder='INBOX'
 WHERE c.merged_into IS NULL AND c.archived_at IS NULL AND
 (coalesce(s.outcome,'')<>'ok' OR coalesce(s.last_sync,0)<max(e.submitted_at,unixepoch()-86400))
 GROUP BY e.account_id,e.contact_id;
CREATE VIEW ops_market AS
 SELECT c.id,c.search_id,c.display_name,c.country_region country,c.company_name,c.record_revision,m.company_id,
 c.first_contact_channel,c.customer_source raw_source,
 CASE WHEN instr(lower(c.customer_source),'futern') THEN 'Futern'
 WHEN instr(c.customer_source,'阿里') OR lower(c.customer_source) LIKE '%alibaba%' THEN '阿里国际站'
 WHEN instr(c.customer_source,'官网') THEN '官网'
 WHEN lower(c.customer_source) LIKE '%linkedin%' THEN 'LinkedIn'
 WHEN c.customer_source='agent_research' THEN 'Agent 调查'
 WHEN trim(c.customer_source)='' THEN '来源待核实' ELSE substr(trim(c.customer_source),1,100) END channel,
 CASE WHEN trim(c.country_region) NOT IN ('','阿根廷','AR','Argentina') AND
 ((EXISTS(SELECT 1 FROM contact_methods e WHERE e.contact_id=c.id AND e.kind='email' AND e.normalized LIKE '%.ar')
 AND (instr(c.notes||c.customer_source,'阿根廷') OR instr(upper(c.notes||c.customer_source),'CUIT') OR instr(lower(c.website_url),'.ar')))
 OR (instr(upper(c.notes),'CUIT') AND (instr(c.notes,'+54') OR EXISTS(SELECT 1 FROM contact_methods e WHERE e.contact_id=c.id AND e.value LIKE '+54%'))))
 THEN '阿根廷线索与登记国家不一致，请核对经营地和目标市场'
 WHEN trim(p.country)<>'' AND trim(c.country_region)<>'' AND lower(trim(p.country))<>lower(trim(c.country_region))
 THEN '公司与联系人登记国家不同，请核对是否为分支或不同市场' ELSE '' END market_warning,
 EXISTS(SELECT 1 FROM ops_invalid_addresses i WHERE i.contact_id=c.id) invalid_address,
 EXISTS(SELECT 1 FROM ops_sync_gaps g WHERE g.contact_id=c.id) stale_inbox
 FROM contacts c LEFT JOIN crm_company_memberships m ON m.contact_id=c.id
 LEFT JOIN ops_companies p ON p.id=m.company_id
 WHERE c.archived_at IS NULL AND c.merged_into IS NULL;

CREATE VIEW ops_link_changes AS
 SELECT l.opportunity_id,l.kind,l.target,l.revision linked_version,s.revision current_version,
 CASE WHEN s.id IS NULL OR NOT EXISTS(SELECT 1 FROM opportunity_members m WHERE m.opportunity_id=l.opportunity_id AND m.contact_id=s.contact_id)
 THEN '原件不可用或归属变化'
 ELSE (CASE l.kind WHEN 'order' THEN '单据' ELSE '跟进' END)||'「'||substr(s.title,1,70)||'」 '||
 '引用第 '||l.revision||' 版，当前第 '||s.revision||' 版'||
 CASE WHEN s.status IN ('cancelled','archived') THEN '，已取消或归档' WHEN trim(coalesce(o.feedback,''))<>'' THEN '。最新反馈：'||substr(o.feedback,1,180)
 WHEN l.kind='activity' THEN '。请核对当前跟进内容' ELSE '。请核对单据状态和金额' END END reason
 FROM opportunity_links l LEFT JOIN opportunity_sources s ON s.kind=l.kind AND s.id=l.target
 LEFT JOIN crm_orders o ON o.id=l.target AND l.kind='order'
 WHERE s.revision IS NOT l.revision OR s.status IN ('archived','cancelled') OR NOT EXISTS(
 SELECT 1 FROM opportunity_members m WHERE m.opportunity_id=l.opportunity_id AND m.contact_id=s.contact_id);

-- Every row represents one concrete business subject. Paid decisions use their existing check log.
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
 LEFT JOIN ops_trial_queue q ON q.id=s.target
 LEFT JOIN ops_trial_checks t ON t.opportunity_id=q.opportunity_id AND t.revision=q.check_revision
 LEFT JOIN ops_followups h ON q.id IS NULL AND h.subject=s.subject AND h.target=s.target
 AND h.revision=(SELECT max(r.revision) FROM ops_followups r WHERE r.subject=s.subject AND r.target=s.target)
 WHERE c.archived_at IS NULL AND c.merged_into IS NULL
 ), facts AS (
 SELECT j.*,CASE
 WHEN stage IN ('paused','excluded','lost') THEN 'paused'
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
 WHEN status='in_transit' THEN '先核对物流和最近沟通，不以旧状态认定尚未收货'
 WHEN kind='bulk' THEN '核对履约和复购需求'
 ELSE '结合最新业务记录确认下一步' END recommended
 FROM facts f;

-- Consolidate an inbox outage once per account. Keep delivery-unknown and other evidence.
CREATE VIEW ops_daily AS
 SELECT a.id,a.revision,a.title,a.state,a.at,a.company_id,a.opportunity_id,
 CASE WHEN json_extract(a.fields,'$.origin')='opportunity_review' AND NOT coalesce(v.blocked,1)
 THEN coalesce((SELECT group_concat(reason,'；') FROM ops_link_changes WHERE opportunity_id=a.opportunity_id),a.detail)
 ELSE a.detail END detail,a.basis,
 CASE WHEN json_extract(a.fields,'$.origin')='opportunity_review' AND NOT coalesce(v.blocked,1)
 THEN json_set(a.fields,'$.person',o.contact_id) ELSE a.fields END fields
 FROM ops_agenda a LEFT JOIN opportunity_ownership v ON v.id=a.opportunity_id
 LEFT JOIN crm_opportunities o ON o.id=v.id
 WHERE NOT (a.id LIKE 'signal/risk/%/01')
 UNION ALL SELECT 'gap/'||account_id,0,'收件状态待更新','exception',0,NULL,NULL,
 '涉及 '||count(*)||' 位联系人。请先同步收件，再判断是否收到回复。',
 CASE WHEN last_sync IS NULL THEN '未见成功同步' ELSE '最近同步 '||datetime(last_sync,'unixepoch','localtime') END,
 json_object('origin','sync_gap','account_id',account_id,'sync_at',last_sync,'affected',count(*))
 FROM ops_sync_gaps GROUP BY account_id
 UNION ALL SELECT 'plan/'||subject||'/'||target,revision,'#'||search_id||' · '||display_name,
 CASE action_state WHEN 'check_due' THEN 'task' WHEN 'verify_link' THEN 'exception' ELSE 'suggestion' END,
 CASE WHEN action_state='check_due' THEN unixepoch(review_on,'utc') ELSE 0 END,
 company_id,opportunity_id,recommended,
 CASE action_state WHEN 'payment_check' THEN '样品收款待核实' WHEN 'testing_open' THEN '试样待复盘' ELSE observation END,
 json_object('origin','tracking','person',contact_id,'subject',subject,'target',target,'product',product,
 'waiting',waiting,'review_on',review_on,'queue_state',action_state)
 FROM ops_tracking WHERE queue_state IS NULL AND NOT conflict AND (
 (revision>0 AND action_state IN ('check_due','verify_link')) OR
 (action_state IN ('payment_check','testing_open') AND status NOT IN ('unknown','not_sent','planned','complete','passed')
 AND NOT EXISTS(SELECT 1 FROM ops_trial_queue q WHERE q.opportunity_id=ops_tracking.opportunity_id)));
