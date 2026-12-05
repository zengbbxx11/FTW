CREATE INDEX inbox_recent ON inbox_messages(received_at DESC,id);
CREATE INDEX inbox_account_recent ON inbox_messages(account_id,received_at DESC,id);

CREATE TABLE imap_sent_settings (
    account_id TEXT PRIMARY KEY NOT NULL REFERENCES email_accounts(id),
    folder TEXT NOT NULL,
    history_days INTEGER NOT NULL CHECK(history_days BETWEEN 1 AND 36500),
    coverage_start INTEGER NOT NULL,
    uid_validity INTEGER NOT NULL DEFAULT 0,
    last_uid INTEGER NOT NULL DEFAULT 0,
    last_sync INTEGER,
    outcome TEXT
);

CREATE TABLE external_sent_messages (
    id TEXT PRIMARY KEY NOT NULL,
    account_id TEXT NOT NULL REFERENCES email_accounts(id),
    header_id TEXT NOT NULL,
    header_hash TEXT NOT NULL,
    sender TEXT NOT NULL,
    subject TEXT NOT NULL,
    sent_at INTEGER NOT NULL,
    raw_header BLOB NOT NULL,
    trusted INTEGER NOT NULL CHECK(trusted IN (0,1)),
    local_message_id TEXT REFERENCES email_messages(id),
    object_hash TEXT,
    object_size INTEGER,
    UNIQUE(account_id,header_hash)
);
CREATE INDEX external_sent_header ON external_sent_messages(account_id,header_id);

CREATE TABLE external_sent_locations (
    sent_id TEXT NOT NULL REFERENCES external_sent_messages(id),
    folder TEXT NOT NULL,
    uid_validity INTEGER NOT NULL,
    uid INTEGER NOT NULL,
    PRIMARY KEY(sent_id,folder,uid_validity,uid)
);
CREATE INDEX external_sent_location ON external_sent_locations(folder,uid_validity,uid);

CREATE TABLE external_sent_recipients (
    sent_id TEXT NOT NULL REFERENCES external_sent_messages(id),
    recipient TEXT NOT NULL,
    purpose TEXT NOT NULL DEFAULT 'unknown' CHECK(purpose IN ('unknown','outreach','business')),
    contact_id TEXT REFERENCES contacts(id),
    revision INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY(sent_id,recipient)
);
CREATE INDEX external_sent_recipient ON external_sent_recipients(recipient,sent_id);
CREATE INDEX external_sent_contact ON external_sent_recipients(contact_id,sent_id) WHERE contact_id IS NOT NULL;

CREATE TABLE inbox_discoveries (
    message_id TEXT PRIMARY KEY NOT NULL REFERENCES inbox_messages(id),
    classification TEXT NOT NULL CHECK(classification IN ('business_reply','ordinary_reply','declined','unsubscribe','automatic','bounce')),
    state TEXT NOT NULL CHECK(state IN ('pending','screened','confirmed','rejected')),
    note TEXT NOT NULL,
    suggested_contact_id TEXT REFERENCES contacts(id),
    contact_id TEXT REFERENCES contacts(id),
    lead_id TEXT REFERENCES lead_candidates(id),
    external_sent_id TEXT REFERENCES external_sent_messages(id),
    revision INTEGER NOT NULL DEFAULT 1,
    proposal_json TEXT,
    proposed_by TEXT,
    reviewed_by TEXT,
    updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX inbox_discovery_state ON inbox_discoveries(state,message_id);
CREATE INDEX inbox_discovery_contact ON inbox_discoveries(contact_id,classification,state);
CREATE INDEX inbox_discovery_lead ON inbox_discoveries(lead_id);
CREATE TABLE inbox_discovery_requests (
    actor_id TEXT NOT NULL,
    request_id TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    result_json TEXT NOT NULL,
    PRIMARY KEY(actor_id,request_id)
);

CREATE TABLE inbox_discovery_events (
    id INTEGER PRIMARY KEY,
    message_id TEXT NOT NULL REFERENCES inbox_messages(id),
    actor_id TEXT NOT NULL,
    operation TEXT NOT NULL,
    snapshot TEXT NOT NULL CHECK(json_valid(snapshot)),
    occurred_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX inbox_discovery_event_message ON inbox_discovery_events(message_id,id DESC);

ALTER TABLE lead_candidates ADD COLUMN mail_discovery INTEGER NOT NULL DEFAULT 0 CHECK(mail_discovery IN (0,1));

CREATE TRIGGER discover_insert AFTER INSERT ON inbox_discoveries BEGIN
    UPDATE app_change_counters SET revision=revision+1 WHERE domain='mail';
END;
CREATE TRIGGER discover_update AFTER UPDATE ON inbox_discoveries BEGIN
    UPDATE app_change_counters SET revision=revision+1 WHERE domain='mail';
END;
CREATE TRIGGER sent_settings_insert AFTER INSERT ON imap_sent_settings BEGIN
    UPDATE app_change_counters SET revision=revision+1 WHERE domain='mail';
END;
CREATE TRIGGER sent_settings_update AFTER UPDATE ON imap_sent_settings BEGIN
    UPDATE app_change_counters SET revision=revision+1 WHERE domain='mail';
END;
CREATE TRIGGER sent_recipient_update AFTER UPDATE ON external_sent_recipients BEGIN
    UPDATE app_change_counters SET revision=revision+1 WHERE domain='mail';
END;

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
    (SELECT max(e.sent_at) FROM external_sent_recipients x JOIN external_sent_messages e ON e.id=x.sent_id
       WHERE x.contact_id=c.id AND x.purpose='outreach' AND e.trusted AND e.local_message_id IS NULL) external_outreach_at,
    (SELECT count(*) FROM external_sent_recipients x JOIN external_sent_messages e ON e.id=x.sent_id
       WHERE x.contact_id=c.id AND x.purpose='outreach' AND e.trusted AND e.local_message_id IS NULL) external_outreach_count,
    (SELECT max(i.received_at) FROM inbox_discoveries d JOIN inbox_messages i ON i.id=d.message_id
       JOIN external_sent_messages e ON e.id=d.external_sent_id AND e.account_id=i.account_id AND e.sent_at<=i.received_at
       JOIN external_sent_recipients x ON x.sent_id=e.id AND x.recipient=lower(i.sender)
       WHERE d.state='confirmed' AND d.classification='business_reply' AND d.contact_id=c.id AND i.contact_id=c.id
        AND x.contact_id=c.id AND x.purpose='outreach' AND e.trusted AND e.local_message_id IS NULL) external_reply_at,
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
    WHEN oe.id IS NOT NULL AND ia.account_id IS NOT NULL AND s.outcome='ok' AND s.last_sync>oe.submitted_at THEN 'sent_no_reply_seen'
    WHEN oe.id IS NOT NULL THEN 'sent_reply_pending_sync'
    WHEN f.external_outreach_at IS NOT NULL THEN 'external_sent'
    WHEN f.has_unclassified THEN 'history_unclassified'
    ELSE 'not_started' END mail_status,
  nullif(max(coalesce(e.submitted_at,0),coalesce(f.external_outreach_at,0)),0) last_sent_at,f.last_reply_at,
  f.outreach_count+f.external_outreach_count outreach_count,oe.subject recent_subject,
  coalesce(oe.conversation_id,'sent:'||oe.id) thread_id,s.outcome sync_outcome,s.last_sync sync_at,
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
LEFT JOIN imap_accounts ia ON ia.account_id=oe.account_id
LEFT JOIN imap_sync_state s ON s.account_id=oe.account_id AND s.folder='INBOX';

DROP VIEW crm_contact_dates;
CREATE VIEW crm_contact_dates AS
WITH communication AS (
 SELECT c.id,c.first_contact_at,c.last_contact_at,
   (SELECT min(value) FROM (
     SELECT a.occurred_at value FROM activities a WHERE a.contact_id=c.id AND
       ((a.event_type<>'email_received' AND coalesce(a.counts_as_contact,a.event_type IN ('call','meeting','chat','sample','email_sent')))
       OR (a.event_type='email_received' AND EXISTS(SELECT 1 FROM inbox_messages m WHERE m.id=a.related_message_id
         AND m.kind IN ('message','large_message') AND m.message_role='correspondence' AND m.match_state IN ('thread','manual'))))
     UNION ALL SELECT e.sent_at FROM external_sent_recipients x JOIN external_sent_messages e ON e.id=x.sent_id
       WHERE x.contact_id=c.id AND x.purpose IN ('outreach','business') AND e.trusted AND e.local_message_id IS NULL
   )) observed_first,
   (SELECT max(value) FROM (
     SELECT a.occurred_at value FROM activities a WHERE a.contact_id=c.id AND
       ((a.event_type<>'email_received' AND coalesce(a.counts_as_contact,a.event_type IN ('call','meeting','chat','sample','email_sent')))
       OR (a.event_type='email_received' AND EXISTS(SELECT 1 FROM inbox_messages m WHERE m.id=a.related_message_id
         AND m.kind IN ('message','large_message') AND m.message_role='correspondence' AND m.match_state IN ('thread','manual'))))
     UNION ALL SELECT e.sent_at FROM external_sent_recipients x JOIN external_sent_messages e ON e.id=x.sent_id
       WHERE x.contact_id=c.id AND x.purpose IN ('outreach','business') AND e.trusted AND e.local_message_id IS NULL
   )) observed_last
 FROM contacts c
)
SELECT id,observed_first,observed_last,
 (SELECT min(value) FROM (SELECT first_contact_at value UNION ALL SELECT last_contact_at UNION ALL SELECT observed_first)) effective_first,
 (SELECT max(value) FROM (SELECT first_contact_at value UNION ALL SELECT last_contact_at UNION ALL SELECT observed_last)) effective_last
FROM communication;
