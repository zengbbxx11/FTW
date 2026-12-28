-- Commercial priority is derived, independent of manual levels and stars.
CREATE VIEW ops_priorities AS
WITH samples AS (
 SELECT s.contact_id,
 sum(s.settlement='paid') paid,
 sum(s.settlement='unverified' AND o.status NOT IN ('unknown','not_sent','planned')) unclear,
 sum(s.settlement IN ('free','unverified') AND o.status<>'unknown') trial
 FROM sample_sales s JOIN crm_orders o ON o.id=s.id GROUP BY s.contact_id
), deals AS (
 SELECT m.contact_id,max(d.status='won') win,
 max(d.archived=0 AND d.status IN ('inquiry','quoted','testing','negotiating')) active
 FROM ops_decisions d JOIN opportunity_members m ON m.opportunity_id=d.id GROUP BY m.contact_id
), bulk AS (
 SELECT contact_id,max(status IN ('confirmed','production','quality','shipping','completed')) win,
 max(status IN ('inquiry','discussing')) demand
 FROM crm_orders WHERE kind='bulk' AND archived_at IS NULL GROUP BY contact_id
), quotes AS (
 SELECT DISTINCT contact_id FROM activities WHERE followup_category='FTW:quote:v1'
)
SELECT c.id,c.search_id,c.stage,c.display_name,c.country_region,c.company_name,c.record_revision,m.company_id,
 coalesce(s.paid,0) paid,coalesce(s.unclear,0) unclear,
 CASE WHEN d.win OR b.win THEN 'P0'
 WHEN s.paid THEN 'P1'
 WHEN s.unclear THEN 'P2'
 WHEN c.stage IN ('requirements','quote_sample','negotiation') OR d.active OR b.demand OR q.contact_id IS NOT NULL OR s.trial THEN 'P3'
 ELSE 'P4' END tier
FROM contacts c LEFT JOIN crm_company_memberships m ON m.contact_id=c.id
LEFT JOIN samples s ON s.contact_id=c.id LEFT JOIN deals d ON d.contact_id=c.id
LEFT JOIN bulk b ON b.contact_id=c.id LEFT JOIN quotes q ON q.contact_id=c.id
WHERE c.archived_at IS NULL AND c.merged_into IS NULL;

-- Internal checkpoints never create customer promises or contact events.
CREATE TABLE ops_trial_checks(
 opportunity_id TEXT NOT NULL REFERENCES crm_opportunities(id),
 revision INTEGER NOT NULL, phase TEXT NOT NULL, observation TEXT NOT NULL,
 next_action TEXT NOT NULL, review_on TEXT NOT NULL, recorded INTEGER NOT NULL DEFAULT(unixepoch()),
 PRIMARY KEY(opportunity_id,revision)
);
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
 WHEN d.next_due IS NOT NULL AND date(d.next_due,'unixepoch','localtime')<=date('now','localtime') THEN 'check_due'
 WHEN t.review_on<=date('now','localtime') THEN 'check_due'
 WHEN d.next_due IS NOT NULL THEN 'scheduled'
 WHEN t.review_on IS NULL THEN 'plan_needed'
 ELSE 'scheduled' END queue_state
FROM paid p LEFT JOIN crm_opportunities d ON d.id=p.opportunity_id
JOIN contacts c ON c.id=p.contact_id AND c.merged_into IS NULL AND c.stage NOT IN ('lost','paused','excluded')
LEFT JOIN ops_trial_checks t ON t.opportunity_id=d.id AND t.revision=(
 SELECT max(h.revision) FROM ops_trial_checks h WHERE h.opportunity_id=d.id)
WHERE p.position=1;
