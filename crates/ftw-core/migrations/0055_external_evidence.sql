-- A message's channel is independent of its purpose and of the customer's lead source.
ALTER TABLE external_sent_messages ADD COLUMN origin TEXT NOT NULL DEFAULT 'unknown'
 CHECK(origin IN ('unknown','manual','futern','agent','other'));
ALTER TABLE external_sent_messages ADD COLUMN origin_note TEXT NOT NULL DEFAULT '';
ALTER TABLE external_sent_messages ADD COLUMN origin_revision INTEGER NOT NULL DEFAULT 0;

CREATE TABLE external_sent_evidence (
 sent_id TEXT PRIMARY KEY NOT NULL REFERENCES external_sent_messages(id),
 preview TEXT, text_hash TEXT NOT NULL, futern_marker INTEGER NOT NULL, size INTEGER NOT NULL
);
CREATE TRIGGER sent_origin_change AFTER UPDATE OF origin,object_hash ON external_sent_messages BEGIN
 UPDATE app_change_counters SET revision=revision+1 WHERE domain='mail';
END;
CREATE TRIGGER sent_evidence_change AFTER INSERT ON external_sent_evidence BEGIN
 UPDATE app_change_counters SET revision=revision+1 WHERE domain='mail';
END;

-- Continuous authorization has a separate enqueue audit operation.
DROP VIEW mail_drafts_delivery;
CREATE VIEW mail_drafts_delivery AS
 SELECT d.*,b.inbox_id IS NOT NULL bounced,b.inbox_id bounce_message_id,
 b.status bounce_status,b.reason bounce_reason,b.origin bounce_origin,
 CASE WHEN j.queued_source='agent' THEN 'agent' ELSE
 (SELECT a.source FROM audit_logs a WHERE a.entity='email_draft' AND a.entity_id=d.id
  AND a.operation='enqueue' AND d.job_id IS NOT NULL ORDER BY a.created_at DESC,a.rowid DESC LIMIT 1) END submission_source
 FROM mail_drafts_review d LEFT JOIN mail_bounces b ON b.outbox_id=d.job_id
 LEFT JOIN email_outbox_jobs j ON j.id=d.job_id;
