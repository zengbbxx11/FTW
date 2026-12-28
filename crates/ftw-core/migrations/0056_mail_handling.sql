-- Handling a delivery exception never mutates its SMTP result or the draft revision.
ALTER TABLE email_outbox_jobs ADD COLUMN handled_at INTEGER;
ALTER TABLE email_outbox_jobs ADD COLUMN handling_revision INTEGER NOT NULL DEFAULT 0;

DROP VIEW mail_drafts_delivery;
CREATE VIEW mail_drafts_delivery AS
 SELECT d.*,j.handled_at,coalesce(j.handling_revision,0) handling_revision,b.inbox_id IS NOT NULL bounced,b.inbox_id bounce_message_id,
 b.status bounce_status,b.reason bounce_reason,b.origin bounce_origin,
 CASE WHEN j.queued_source='agent' THEN 'agent' ELSE
 (SELECT a.source FROM audit_logs a WHERE a.entity='email_draft' AND a.entity_id=d.id
  AND a.operation='enqueue' AND d.job_id IS NOT NULL ORDER BY a.created_at DESC,a.rowid DESC LIMIT 1) END submission_source
 FROM mail_drafts_review d LEFT JOIN mail_bounces b ON b.outbox_id=d.job_id
 LEFT JOIN email_outbox_jobs j ON j.id=d.job_id;

-- A new report or correction needs its own review.
CREATE TRIGGER mail_handling_new_bounce AFTER INSERT ON mail_delivery_events WHEN NEW.action='failed'
BEGIN
 UPDATE email_outbox_jobs SET handled_at=NULL, handling_revision=handling_revision+1
 WHERE id=NEW.outbox_id AND handled_at IS NOT NULL;
END;
CREATE TRIGGER mail_handling_removed_bounce AFTER DELETE ON mail_delivery_events WHEN OLD.action='failed'
BEGIN
 UPDATE email_outbox_jobs SET handled_at=NULL, handling_revision=handling_revision+1
 WHERE id=OLD.outbox_id AND handled_at IS NOT NULL;
END;
