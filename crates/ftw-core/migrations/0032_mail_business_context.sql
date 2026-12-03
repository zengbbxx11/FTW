-- Business classification is independent of the immutable authorization purpose.
ALTER TABLE email_drafts ADD COLUMN business_purpose TEXT;
ALTER TABLE email_drafts ADD COLUMN business_purpose_source TEXT;
ALTER TABLE email_outbox_jobs ADD COLUMN business_purpose TEXT;
ALTER TABLE email_outbox_jobs ADD COLUMN business_purpose_source TEXT;
ALTER TABLE email_outbox_jobs ADD COLUMN business_purpose_revision INTEGER NOT NULL DEFAULT 0;

DROP VIEW mail_drafts_review;
CREATE VIEW mail_drafts_review AS SELECT d.rowid,d.*,
    (d.state='approved' AND NOT EXISTS(SELECT 1 FROM email_approvals a WHERE a.draft_id=d.id
        AND a.revision=d.revision AND a.expires_at>unixepoch())) approval_expired,
    coalesce(j.purpose,'legacy_unclassified') purpose,j.id job_id,j.task_id,a.name agent_name,
    CASE WHEN j.id IS NULL THEN d.business_purpose ELSE coalesce(j.business_purpose,nullif(j.purpose,'legacy_unclassified')) END effective_business_purpose,
    coalesce(j.business_purpose_revision,0) business_purpose_revision,
    coalesce(j.business_purpose_source,d.business_purpose_source) effective_purpose_source
FROM email_drafts d LEFT JOIN email_outbox_jobs j ON j.draft_id=d.id AND j.revision=d.revision
LEFT JOIN mail_agent_clients a ON a.id=j.agent_id;

CREATE TABLE contact_business_relationships (
    contact_id TEXT PRIMARY KEY REFERENCES contacts(id),
    confirmed INTEGER NOT NULL CHECK(confirmed IN (0,1)),
    confirmed_by TEXT NOT NULL,
    confirmed_at INTEGER NOT NULL DEFAULT(unixepoch()),
    activity_id TEXT REFERENCES activities(id),
    revision INTEGER NOT NULL DEFAULT 1
);

-- Historical human conversations can count, but an Agent-edited record is not
-- evidence that the current contents were confirmed by the user.
INSERT OR IGNORE INTO contact_business_relationships(contact_id,confirmed,confirmed_by,activity_id)
SELECT a.contact_id,1,a.actor_id,a.id FROM activities a
WHERE a.source='manual' AND a.event_type IN ('call','meeting','chat')
  AND coalesce(a.counts_as_contact,1)=1 AND a.occurred_at<=unixepoch()
  AND EXISTS(SELECT 1 FROM audit_logs l WHERE l.entity='activity' AND l.entity_id=a.id AND l.source='manual' AND l.operation='create')
  AND NOT EXISTS(SELECT 1 FROM audit_logs l WHERE l.entity='activity' AND l.entity_id=a.id AND l.source='agent');

CREATE TRIGGER notify_business_relationship_insert AFTER INSERT ON contact_business_relationships
BEGIN UPDATE app_change_counters SET revision=revision+1 WHERE domain='contacts'; END;
CREATE TRIGGER notify_business_relationship_update AFTER UPDATE ON contact_business_relationships
BEGIN UPDATE app_change_counters SET revision=revision+1 WHERE domain='contacts'; END;

-- Preserve existing built-in view settings except for the email columns.
UPDATE crm_views SET config_json=json_set(config_json,'$.columns',json((
    SELECT json_group_array(json(CASE WHEN json_extract(value,'$.field') IN
      ('mail_status','mail_last_sent','mail_last_reply','mail_count','mail_subject')
      THEN json_set(value,'$.hidden',json('true')) ELSE value END))
    FROM json_each(crm_views.config_json,'$.columns')
))),revision=revision+1
WHERE id IN ('worklist','all') AND json_type(config_json,'$.columns')='array'
  AND json_array_length(config_json,'$.columns')>0;

DROP VIEW mail_contact_outreach;
CREATE VIEW mail_contact_outreach AS
WITH facts AS (
  SELECT c.id contact_id,
    EXISTS(SELECT 1 FROM contact_methods m JOIN suppression_list s
      ON s.normalized=m.normalized OR s.normalized=substr(m.normalized,instr(m.normalized,'@')+1)
      WHERE m.contact_id=c.id AND m.kind='email') suppressed,
    (SELECT id FROM email_drafts WHERE (contact_id=c.id OR contact_id IN (SELECT id FROM contacts WHERE merged_into=c.id))
       AND state<>'draft' ORDER BY updated_at DESC,rowid DESC LIMIT 1) latest_general_draft_id,
    (SELECT id FROM email_drafts d WHERE (d.contact_id=c.id OR d.contact_id IN (SELECT id FROM contacts WHERE merged_into=c.id))
       AND d.state<>'draft' AND CASE WHEN EXISTS(SELECT 1 FROM email_outbox_jobs j WHERE j.draft_id=d.id AND j.revision=d.revision)
         THEN (SELECT coalesce(j.business_purpose,nullif(j.purpose,'legacy_unclassified')) FROM email_outbox_jobs j
           WHERE j.draft_id=d.id AND j.revision=d.revision) ELSE d.business_purpose END
         IN ('first_outreach','outreach_followup') ORDER BY d.updated_at DESC,d.rowid DESC LIMIT 1) latest_outreach_draft_id,
    (SELECT e.id FROM email_messages e WHERE e.contact_id=c.id ORDER BY e.submitted_at DESC,e.id DESC LIMIT 1) latest_message_id,
    (SELECT e.id FROM email_messages e JOIN email_outbox_jobs j ON j.id=e.outbox_id
       WHERE e.contact_id=c.id AND coalesce(j.business_purpose,nullif(j.purpose,'legacy_unclassified')) IN ('first_outreach','outreach_followup')
       ORDER BY e.submitted_at DESC,e.id DESC LIMIT 1) latest_outreach_message_id,
    (SELECT max(i.received_at) FROM inbox_messages i WHERE i.contact_id=c.id
       AND i.message_role='correspondence' AND i.match_state IN ('thread','manual')) last_reply_at,
    (SELECT count(*) FROM email_messages e JOIN email_outbox_jobs j ON j.id=e.outbox_id
       WHERE e.contact_id=c.id AND coalesce(j.business_purpose,nullif(j.purpose,'legacy_unclassified')) IN ('first_outreach','outreach_followup')) outreach_count,
    EXISTS(SELECT 1 FROM email_messages e JOIN email_outbox_jobs j ON j.id=e.outbox_id
       WHERE e.contact_id=c.id AND coalesce(j.business_purpose,nullif(j.purpose,'legacy_unclassified')) IS NULL) has_unclassified
  FROM contacts c
), matched AS (
  SELECT f.*,
    (SELECT max(i.received_at) FROM inbox_messages i JOIN email_messages e
       ON e.contact_id=i.contact_id AND e.account_id=i.account_id AND i.received_at>=e.submitted_at
       JOIN email_outbox_jobs j ON j.id=e.outbox_id
       WHERE i.contact_id=f.contact_id AND i.message_role='correspondence' AND i.match_state IN ('thread','manual')
         AND coalesce(j.business_purpose,nullif(j.purpose,'legacy_unclassified')) IN ('first_outreach','outreach_followup')
         AND (i.reply_to_sent_id=e.id OR i.thread_id=coalesce(e.conversation_id,'sent:'||e.id))) outreach_last_reply_at,
    EXISTS(SELECT 1 FROM inbox_messages i WHERE i.contact_id=f.contact_id AND i.message_role='correspondence'
       AND i.match_state IN ('thread','manual') AND EXISTS(SELECT 1 FROM email_messages e JOIN email_outbox_jobs j ON j.id=e.outbox_id
         WHERE e.contact_id=i.contact_id AND e.account_id=i.account_id AND i.received_at>=e.submitted_at
           AND coalesce(j.business_purpose,nullif(j.purpose,'legacy_unclassified')) IN ('first_outreach','outreach_followup'))
       AND NOT EXISTS(SELECT 1 FROM email_messages e
         WHERE e.contact_id=i.contact_id AND e.account_id=i.account_id AND i.received_at>=e.submitted_at
           AND (i.reply_to_sent_id=e.id OR i.thread_id=coalesce(e.conversation_id,'sent:'||e.id)))) has_unmatched_reply
  FROM facts f
)
SELECT f.contact_id,
  CASE WHEN f.suppressed THEN 'do_not_contact'
    WHEN d.state='delivery_unknown' THEN 'delivery_unknown'
    WHEN d.state='failed' THEN 'failed'
    WHEN d.state IN ('pending_approval','approved','queued','sending') THEN 'pending'
    WHEN oe.id IS NOT NULL AND EXISTS(SELECT 1 FROM mail_delivery_events b WHERE b.outbox_id=oe.outbox_id AND b.action='failed') THEN 'bounced'
    WHEN f.outreach_last_reply_at IS NOT NULL THEN 'replied'
    WHEN f.has_unmatched_reply THEN 'reply_link_pending'
    WHEN oe.id IS NOT NULL AND ia.account_id IS NOT NULL AND s.outcome='ok' AND s.last_sync>oe.submitted_at THEN 'sent_no_reply_seen'
    WHEN oe.id IS NOT NULL THEN 'sent_reply_pending_sync'
    WHEN f.has_unclassified THEN 'history_unclassified'
    ELSE 'not_started' END mail_status,
  e.submitted_at last_sent_at,f.last_reply_at,f.outreach_count,oe.subject recent_subject,
  coalesce(oe.conversation_id,'sent:'||oe.id) thread_id,s.outcome sync_outcome,s.last_sync sync_at,
  oe.submitted_at outreach_last_sent_at,f.outreach_last_reply_at,f.has_unclassified,f.has_unmatched_reply
  ,CASE WHEN gd.state='delivery_unknown' THEN 'delivery_unknown' WHEN gd.state='failed' THEN 'failed'
    WHEN e.id IS NOT NULL AND EXISTS(SELECT 1 FROM mail_delivery_events b WHERE b.outbox_id=e.outbox_id AND b.action='failed') THEN 'bounced'
    ELSE 'ok' END general_mail_status
FROM matched f LEFT JOIN email_drafts d ON d.id=f.latest_outreach_draft_id
LEFT JOIN email_drafts gd ON gd.id=f.latest_general_draft_id
LEFT JOIN email_messages e ON e.id=f.latest_message_id
LEFT JOIN email_messages oe ON oe.id=f.latest_outreach_message_id
LEFT JOIN imap_accounts ia ON ia.account_id=oe.account_id
LEFT JOIN imap_sync_state s ON s.account_id=oe.account_id AND s.folder='INBOX';
