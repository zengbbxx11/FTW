-- Only an explicit review of an unlinked plain-text report may set this.
ALTER TABLE mail_delivery_events ADD COLUMN review_thread_id TEXT;

CREATE VIEW mail_bounces AS
 SELECT b.outbox_id,b.inbox_id,b.status,
 CASE b.status WHEN '5.2.2' THEN 'mailbox_full' WHEN '5.1.10' THEN 'recipient_not_found'
 WHEN '5.1.1' THEN 'address_rejected' ELSE 'other_bounce' END reason,
 CASE WHEN b.review_thread_id IS NULL THEN 'dsn' ELSE 'reviewed' END origin
 FROM mail_delivery_events b JOIN inbox_messages i ON i.id=b.inbox_id
 WHERE b.action='failed' AND NOT EXISTS (
 SELECT 1 FROM mail_delivery_events x JOIN inbox_messages y ON y.id=x.inbox_id
 WHERE x.outbox_id=b.outbox_id AND x.action='failed' AND (y.received_at,y.id)>(i.received_at,i.id));

CREATE VIEW mail_drafts_delivery AS
 SELECT d.*,b.inbox_id IS NOT NULL bounced,b.inbox_id bounce_message_id,
 b.status bounce_status,b.reason bounce_reason,b.origin bounce_origin,
 (SELECT a.source FROM audit_logs a WHERE a.entity='email_draft' AND a.entity_id=d.id
  AND a.operation='enqueue' AND d.job_id IS NOT NULL ORDER BY a.created_at DESC,a.rowid DESC LIMIT 1) submission_source
 FROM mail_drafts_review d LEFT JOIN mail_bounces b ON b.outbox_id=d.job_id;

-- Per current address. A label and a report for that address do not count twice.
CREATE VIEW ops_address_issues AS
 WITH evidence AS (
 SELECT i.contact_id,i.normalized,coalesce(b.reason,'other_bounce') reason,b.status
 FROM ops_invalid_addresses i JOIN email_messages e ON e.contact_id=i.contact_id
 AND lower(trim(e.to_address))=i.normalized JOIN mail_bounces b ON b.outbox_id=e.outbox_id
 WHERE i.evidence='bounce' AND NOT EXISTS (SELECT 1 FROM email_messages n WHERE n.contact_id=i.contact_id
 AND lower(trim(n.to_address))=i.normalized AND n.submitted_at>e.submitted_at)
 UNION ALL
 SELECT i.contact_id,i.normalized,'invalid_label',NULL FROM ops_invalid_addresses i WHERE i.evidence='invalid_label'
 AND NOT EXISTS (SELECT 1 FROM ops_invalid_addresses v WHERE v.contact_id=i.contact_id AND v.normalized=i.normalized AND v.evidence='bounce'))
 SELECT contact_id,CASE WHEN count(DISTINCT reason)=1 THEN min(reason) ELSE 'multiple' END reason,
 CASE WHEN count(DISTINCT status)=1 AND count(status)=count(*) THEN min(status) END status
 FROM evidence GROUP BY contact_id;
