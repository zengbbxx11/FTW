-- Pending customer matches must not be reported as no reply.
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
    EXISTS(SELECT 1 FROM inbox_messages i WHERE i.message_role='correspondence' AND NOT i.non_customer
       AND (i.contact_id=f.contact_id OR (i.contact_id IS NULL AND EXISTS(SELECT 1 FROM contact_methods m
         WHERE m.contact_id=f.contact_id AND m.kind='email' AND m.normalized=lower(i.sender))))
       AND i.match_state IN ('pending','contact','thread','manual') AND EXISTS(SELECT 1 FROM email_messages e JOIN email_outbox_jobs j ON j.id=e.outbox_id
         WHERE e.contact_id=f.contact_id AND e.account_id=i.account_id AND i.received_at>=e.submitted_at
           AND coalesce(j.business_purpose,nullif(j.purpose,'legacy_unclassified')) IN ('first_outreach','outreach_followup'))
       AND NOT EXISTS(SELECT 1 FROM email_messages e
         WHERE e.contact_id=f.contact_id AND e.account_id=i.account_id AND i.received_at>=e.submitted_at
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
