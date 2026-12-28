-- Preserve the full history. Default business views use only verified system mail.
CREATE VIEW crm_business_activities AS
SELECT a.*, CASE WHEN a.event_type='email_received' THEN EXISTS(
 SELECT 1 FROM inbox_messages i WHERE i.id=a.related_message_id AND i.contact_id=a.contact_id
 AND i.kind IN ('message','large_message') AND i.message_role='correspondence'
 AND i.non_customer=0 AND i.match_state IN ('thread','manual')
 AND NOT EXISTS(SELECT 1 FROM inbox_discoveries x WHERE x.message_id=i.id AND x.state='confirmed'
 AND x.classification IN ('automatic','bounce','unsubscribe')))
 ELSE coalesce(a.counts_as_contact,a.event_type IN ('call','meeting','chat','sample','email_sent')) END is_contact
FROM activities a;

DROP VIEW opportunity_activities;
CREATE VIEW opportunity_activities AS SELECT * FROM crm_business_activities
 WHERE source<>'system' OR event_type<>'email_received' OR is_contact;

-- Keep manually recorded dates and the original external sent-message conflict rules.
DROP VIEW crm_contact_dates;
CREATE VIEW crm_contact_dates AS
WITH communication AS (
 SELECT c.id,c.first_contact_at,c.last_contact_at,
   (SELECT min(value) FROM (
     SELECT a.occurred_at value FROM crm_business_activities a WHERE a.contact_id=c.id AND a.is_contact
     UNION ALL SELECT coalesce(e.header_sent_at,e.sent_at) FROM external_sent_recipients x JOIN external_sent_messages e ON e.id=x.sent_id
       WHERE x.contact_id=c.id AND x.purpose IN ('outreach','business') AND e.trusted AND e.local_message_id IS NULL AND NOT x.is_duplicate AND (x.conflict_reviewed OR e.header_id='' OR NOT EXISTS(SELECT 1 FROM external_sent_messages other WHERE other.account_id=e.account_id AND other.header_id=e.header_id AND other.id<>e.id))
   )) observed_first,
   (SELECT max(value) FROM (
     SELECT a.occurred_at value FROM crm_business_activities a WHERE a.contact_id=c.id AND a.is_contact
     UNION ALL SELECT coalesce(e.header_sent_at,e.sent_at) FROM external_sent_recipients x JOIN external_sent_messages e ON e.id=x.sent_id
       WHERE x.contact_id=c.id AND x.purpose IN ('outreach','business') AND e.trusted AND e.local_message_id IS NULL AND NOT x.is_duplicate AND (x.conflict_reviewed OR e.header_id='' OR NOT EXISTS(SELECT 1 FROM external_sent_messages other WHERE other.account_id=e.account_id AND other.header_id=e.header_id AND other.id<>e.id))
   )) observed_last
 FROM contacts c
)
SELECT id,observed_first,observed_last,
 (SELECT min(value) FROM (SELECT first_contact_at value UNION ALL SELECT last_contact_at UNION ALL SELECT observed_first)) effective_first,
 (SELECT max(value) FROM (SELECT first_contact_at value UNION ALL SELECT last_contact_at UNION ALL SELECT observed_last)) effective_last
FROM communication;

-- Only an internal review date can make the internal review due.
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
 c.search_id,c.company_name,t.revision check_revision,t.phase,t.observation,t.next_action,t.review_on,t.recorded,
 CASE WHEN p.opportunity_id IS NULL OR EXISTS(SELECT 1 FROM opportunity_review v WHERE v.id=d.id) THEN 'verify_link'
 WHEN t.review_on<=date('now','localtime') THEN 'check_due'
 WHEN t.review_on IS NULL AND d.next_due IS NOT NULL THEN 'commitment'
 WHEN t.review_on IS NULL THEN 'plan_needed'
 ELSE 'scheduled' END queue_state
FROM paid p LEFT JOIN crm_opportunities d ON d.id=p.opportunity_id
JOIN contacts c ON c.id=p.contact_id AND c.merged_into IS NULL AND c.stage NOT IN ('lost','paused','excluded')
LEFT JOIN ops_trial_checks t ON t.opportunity_id=d.id AND t.revision=(
 SELECT max(h.revision) FROM ops_trial_checks h WHERE h.opportunity_id=d.id)
WHERE p.position=1;


DROP VIEW ops_signals;
CREATE VIEW ops_signals AS
 WITH raw AS (
 SELECT s.*,'suggestion' category FROM ops_signal_candidates s
 JOIN ops_contact_flags g ON g.company_id=s.company_id
 WHERE NOT (g.suppressed OR g.gap OR g.uncertain)
 AND (s.opportunity_id IS NULL OR EXISTS(SELECT 1 FROM ops_decisions v WHERE v.id=s.opportunity_id AND v.company_id=s.company_id AND NOT v.archived AND (s.id NOT LIKE 'sample/%' OR v.status<>'paused')))
 AND NOT EXISTS(SELECT 1 FROM ops_research r WHERE r.company_id=s.company_id AND r.state='conflict')
 AND NOT EXISTS(SELECT 1 FROM ops_decisions d WHERE d.company_id=s.company_id AND EXISTS(
 SELECT 1 FROM json_each(d.input,'$.commitments') j WHERE json_extract(j.value,'$.state')='open' AND json_extract(j.value,'$.due_at')>unixepoch()))
 AND NOT EXISTS(SELECT 1 FROM opportunity_review v WHERE v.id=s.opportunity_id)
 UNION ALL
 SELECT 'risk/'||company_id||'/'||uncertain||gap,company_id,NULL,0,'邮件待核对',
 CASE WHEN uncertain THEN '发送结果未知，禁止盲目重发。' ELSE '收件同步有缺口，不能认定客户没有回复。' END,'','exception' FROM ops_contact_flags WHERE uncertain OR gap
 UNION ALL
 SELECT 'conflict/'||id,company_id,CASE WHEN EXISTS(SELECT 1 FROM ops_decisions v WHERE v.id=ops_research.opportunity_id AND v.company_id=ops_research.company_id) THEN opportunity_id END,observed,'调查有冲突','请核对最新调查与已确认资料。',questions,'exception' FROM ops_research WHERE state='conflict'
 )
 SELECT raw.*,coalesce(r.revision,0) revision FROM raw LEFT JOIN ops_responses r ON r.id=raw.id
 WHERE category='exception' OR r.id IS NULL OR (r.decision='later' AND r.due_at<=unixepoch());
