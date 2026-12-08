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
       AND i.message_role='correspondence' AND i.match_state IN ('thread','manual')
       AND NOT EXISTS(SELECT 1 FROM inbox_discoveries d WHERE d.message_id=i.id AND d.state='confirmed' AND d.classification IN ('automatic','bounce','unsubscribe'))) last_reply_at,
    (SELECT max(i.received_at) FROM inbox_messages i JOIN inbox_discoveries d ON d.message_id=i.id
       WHERE d.contact_id=c.id AND i.contact_id=c.id AND d.state='confirmed' AND d.classification='business_reply') discovery_reply_at,
    (SELECT max(i.received_at) FROM inbox_messages i WHERE i.contact_id=c.id
       AND i.message_role='correspondence' AND i.match_state IN ('thread','manual')
       AND NOT EXISTS(SELECT 1 FROM inbox_discoveries d WHERE d.message_id=i.id AND d.state='confirmed' AND d.classification<>'business_reply')) worklist_reply_at,
    (SELECT max(coalesce(e.header_sent_at,e.sent_at)) FROM external_sent_recipients x JOIN external_sent_messages e ON e.id=x.sent_id
       WHERE x.contact_id=c.id AND x.purpose='outreach' AND e.trusted AND e.local_message_id IS NULL AND NOT x.is_duplicate AND (x.conflict_reviewed OR e.header_id='' OR NOT EXISTS(SELECT 1 FROM external_sent_messages other WHERE other.account_id=e.account_id AND other.header_id=e.header_id AND other.id<>e.id))) external_outreach_at,
    (SELECT count(*) FROM external_sent_recipients x JOIN external_sent_messages e ON e.id=x.sent_id
       WHERE x.contact_id=c.id AND x.purpose='outreach' AND e.trusted AND e.local_message_id IS NULL AND NOT x.is_duplicate AND (x.conflict_reviewed OR e.header_id='' OR NOT EXISTS(SELECT 1 FROM external_sent_messages other WHERE other.account_id=e.account_id AND other.header_id=e.header_id AND other.id<>e.id))) external_outreach_count,
    (SELECT max(coalesce(e.header_sent_at,e.sent_at)) FROM external_sent_recipients x JOIN external_sent_messages e ON e.id=x.sent_id
       WHERE x.contact_id=c.id AND x.purpose IN ('outreach','business') AND e.trusted AND e.local_message_id IS NULL AND NOT x.is_duplicate AND (x.conflict_reviewed OR e.header_id='' OR NOT EXISTS(SELECT 1 FROM external_sent_messages other WHERE other.account_id=e.account_id AND other.header_id=e.header_id AND other.id<>e.id))) external_any_sent_at,
    (SELECT e.account_id FROM external_sent_recipients x JOIN external_sent_messages e ON e.id=x.sent_id
       WHERE x.contact_id=c.id AND x.purpose='outreach' AND e.trusted AND e.local_message_id IS NULL AND NOT x.is_duplicate AND (x.conflict_reviewed OR e.header_id='' OR NOT EXISTS(SELECT 1 FROM external_sent_messages other WHERE other.account_id=e.account_id AND other.header_id=e.header_id AND other.id<>e.id))
       ORDER BY coalesce(e.header_sent_at,e.sent_at) DESC,e.id DESC LIMIT 1) external_outreach_account,
    (SELECT max(i.received_at) FROM inbox_discoveries d JOIN inbox_messages i ON i.id=d.message_id
       JOIN external_sent_messages e ON e.id=d.external_sent_id AND e.account_id=i.account_id AND coalesce(e.header_sent_at,e.sent_at)<=i.received_at
       JOIN external_sent_recipients x ON x.sent_id=e.id AND x.recipient=lower(i.sender)
       WHERE d.state='confirmed' AND d.classification='business_reply' AND d.contact_id=c.id AND i.contact_id=c.id
        AND x.contact_id=c.id AND x.purpose='outreach' AND e.trusted AND e.local_message_id IS NULL AND NOT x.is_duplicate AND (x.conflict_reviewed OR e.header_id='' OR NOT EXISTS(SELECT 1 FROM external_sent_messages other WHERE other.account_id=e.account_id AND other.header_id=e.header_id AND other.id<>e.id))) external_reply_at,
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
         AND NOT EXISTS(SELECT 1 FROM inbox_discoveries d WHERE d.message_id=i.id AND d.state='confirmed' AND d.classification<>'business_reply')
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
    WHEN f.outreach_last_reply_at IS NOT NULL OR f.external_reply_at IS NOT NULL THEN 'replied'
    WHEN f.discovery_reply_at IS NOT NULL THEN 'discovery_replied'
    WHEN f.has_unmatched_reply THEN 'reply_link_pending'
    WHEN f.external_outreach_at IS NOT NULL AND (oe.id IS NULL OR f.external_outreach_at>oe.submitted_at)
      AND ia.account_id IS NOT NULL AND s.outcome='ok' AND s.last_sync>f.external_outreach_at THEN 'sent_no_reply_seen'
    WHEN f.external_outreach_at IS NOT NULL AND (oe.id IS NULL OR f.external_outreach_at>oe.submitted_at) THEN 'external_sent'
    WHEN oe.id IS NOT NULL AND ia.account_id IS NOT NULL AND s.outcome='ok' AND s.last_sync>oe.submitted_at THEN 'sent_no_reply_seen'
    WHEN oe.id IS NOT NULL THEN 'sent_reply_pending_sync'
    WHEN f.external_outreach_at IS NOT NULL THEN 'external_sent'
    WHEN f.has_unclassified THEN 'history_unclassified'
    ELSE 'not_started' END mail_status,
  nullif(max(coalesce(e.submitted_at,0),coalesce(f.external_any_sent_at,0)),0) last_sent_at,f.last_reply_at,
  f.outreach_count+f.external_outreach_count outreach_count,
  CASE WHEN f.external_outreach_at IS NOT NULL AND (oe.id IS NULL OR f.external_outreach_at>oe.submitted_at)
    THEN (SELECT e2.subject FROM external_sent_recipients x2 JOIN external_sent_messages e2 ON e2.id=x2.sent_id
      WHERE x2.contact_id=f.contact_id AND x2.purpose='outreach' AND e2.trusted AND e2.local_message_id IS NULL AND NOT x2.is_duplicate AND (x2.conflict_reviewed OR e2.header_id='' OR NOT EXISTS(SELECT 1 FROM external_sent_messages other WHERE other.account_id=e2.account_id AND other.header_id=e2.header_id AND other.id<>e2.id))
      ORDER BY coalesce(e2.header_sent_at,e2.sent_at) DESC,e2.id DESC LIMIT 1)
    ELSE oe.subject END recent_subject,
  CASE WHEN f.external_outreach_at IS NOT NULL AND (oe.id IS NULL OR f.external_outreach_at>oe.submitted_at)
    THEN NULL ELSE coalesce(oe.conversation_id,'sent:'||oe.id) END thread_id,s.outcome sync_outcome,s.last_sync sync_at,
  nullif(max(coalesce(oe.submitted_at,0),coalesce(f.external_outreach_at,0)),0) outreach_last_sent_at,
  nullif(max(coalesce(f.outreach_last_reply_at,0),coalesce(f.external_reply_at,0)),0) outreach_last_reply_at,
  f.has_unclassified,f.has_unmatched_reply,f.worklist_reply_at
  ,CASE WHEN gd.state='delivery_unknown' THEN 'delivery_unknown' WHEN gd.state='failed' THEN 'failed'
    WHEN e.id IS NOT NULL AND EXISTS(SELECT 1 FROM mail_delivery_events b WHERE b.outbox_id=e.outbox_id AND b.action='failed') THEN 'bounced'
    ELSE 'ok' END general_mail_status
FROM matched f LEFT JOIN email_drafts d ON d.id=f.latest_outreach_draft_id
LEFT JOIN email_drafts gd ON gd.id=f.latest_general_draft_id
LEFT JOIN email_messages e ON e.id=f.latest_message_id
LEFT JOIN email_messages oe ON oe.id=f.latest_outreach_message_id
LEFT JOIN imap_accounts ia ON ia.account_id=CASE
  WHEN f.external_outreach_at IS NOT NULL AND (oe.id IS NULL OR f.external_outreach_at>oe.submitted_at)
  THEN f.external_outreach_account ELSE oe.account_id END
LEFT JOIN imap_sync_state s ON s.account_id=ia.account_id AND s.folder='INBOX';

DROP VIEW crm_contact_dates;
CREATE VIEW crm_contact_dates AS
WITH communication AS (
 SELECT c.id,c.first_contact_at,c.last_contact_at,
   (SELECT min(value) FROM (
     SELECT a.occurred_at value FROM activities a WHERE a.contact_id=c.id AND
       ((a.event_type<>'email_received' AND coalesce(a.counts_as_contact,a.event_type IN ('call','meeting','chat','sample','email_sent')))
       OR (a.event_type='email_received' AND EXISTS(SELECT 1 FROM inbox_messages m WHERE m.id=a.related_message_id
         AND m.kind IN ('message','large_message') AND m.message_role='correspondence' AND m.match_state IN ('thread','manual'))))
     UNION ALL SELECT coalesce(e.header_sent_at,e.sent_at) FROM external_sent_recipients x JOIN external_sent_messages e ON e.id=x.sent_id
       WHERE x.contact_id=c.id AND x.purpose IN ('outreach','business') AND e.trusted AND e.local_message_id IS NULL AND NOT x.is_duplicate AND (x.conflict_reviewed OR e.header_id='' OR NOT EXISTS(SELECT 1 FROM external_sent_messages other WHERE other.account_id=e.account_id AND other.header_id=e.header_id AND other.id<>e.id))
   )) observed_first,
   (SELECT max(value) FROM (
     SELECT a.occurred_at value FROM activities a WHERE a.contact_id=c.id AND
       ((a.event_type<>'email_received' AND coalesce(a.counts_as_contact,a.event_type IN ('call','meeting','chat','sample','email_sent')))
       OR (a.event_type='email_received' AND EXISTS(SELECT 1 FROM inbox_messages m WHERE m.id=a.related_message_id
         AND m.kind IN ('message','large_message') AND m.message_role='correspondence' AND m.match_state IN ('thread','manual'))))
     UNION ALL SELECT coalesce(e.header_sent_at,e.sent_at) FROM external_sent_recipients x JOIN external_sent_messages e ON e.id=x.sent_id
       WHERE x.contact_id=c.id AND x.purpose IN ('outreach','business') AND e.trusted AND e.local_message_id IS NULL AND NOT x.is_duplicate AND (x.conflict_reviewed OR e.header_id='' OR NOT EXISTS(SELECT 1 FROM external_sent_messages other WHERE other.account_id=e.account_id AND other.header_id=e.header_id AND other.id<>e.id))
   )) observed_last
 FROM contacts c
)
SELECT id,observed_first,observed_last,
 (SELECT min(value) FROM (SELECT first_contact_at value UNION ALL SELECT last_contact_at UNION ALL SELECT observed_first)) effective_first,
 (SELECT max(value) FROM (SELECT first_contact_at value UNION ALL SELECT last_contact_at UNION ALL SELECT observed_last)) effective_last
FROM communication;
