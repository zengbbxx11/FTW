CREATE TABLE workbench_automation (
 id INTEGER PRIMARY KEY CHECK(id=1), autonomous INTEGER NOT NULL DEFAULT 0,
 organize INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 1,
 backup TEXT, last_run INTEGER, last_error TEXT
);
INSERT INTO workbench_automation(id) VALUES(1);
CREATE TABLE customer_rest (
 contact_id TEXT PRIMARY KEY REFERENCES contacts(id) ON DELETE CASCADE,
 since INTEGER NOT NULL DEFAULT(unixepoch()), last_outreach INTEGER NOT NULL,
 sleeping INTEGER NOT NULL DEFAULT 1, reason TEXT NOT NULL DEFAULT 'no_reply',
 reviewed_row INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE mail_retention (
 draft_id TEXT PRIMARY KEY REFERENCES email_drafts(id), cleaned_at INTEGER NOT NULL DEFAULT(unixepoch()),
 message_id TEXT NOT NULL UNIQUE, body_bytes INTEGER NOT NULL
);
CREATE TABLE retired_objects (sha256 TEXT PRIMARY KEY, size INTEGER NOT NULL);
CREATE TABLE automation_history (
 id INTEGER PRIMARY KEY, source TEXT NOT NULL, operation TEXT NOT NULL, subject TEXT,
 reason TEXT, created_at INTEGER NOT NULL DEFAULT(unixepoch()), request_id TEXT UNIQUE
);
CREATE TRIGGER rest_changed AFTER UPDATE ON customer_rest BEGIN
 UPDATE app_change_counters SET revision=revision+1 WHERE domain IN ('contacts','mail');
END;
CREATE TRIGGER rest_created AFTER INSERT ON customer_rest BEGIN
 UPDATE app_change_counters SET revision=revision+1 WHERE domain IN ('contacts','mail');
END;
CREATE VIEW outreach_only AS
SELECT c.id contact_id,max(e.submitted_at) last_outreach
FROM contacts c JOIN email_messages e ON e.contact_id=c.id
JOIN email_outbox_jobs j ON e.outbox_id=j.id
LEFT JOIN imap_sync_state s ON s.account_id=e.account_id AND s.folder='INBOX'
WHERE c.archived_at IS NULL AND c.merged_into IS NULL AND c.is_priority=0
 AND NOT EXISTS(SELECT 1 FROM contacts m WHERE m.merged_into=c.id)
 AND NOT EXISTS(SELECT 1 FROM crm_orders o WHERE o.contact_id=c.id)
 AND NOT EXISTS(SELECT 1 FROM contact_business_relationships r WHERE r.contact_id=c.id AND r.confirmed)
 AND NOT EXISTS(SELECT 1 FROM activities a WHERE a.contact_id=c.id AND
   (a.followup_category='FTW:quote:v1' OR a.event_type IN ('sample','call','meeting','chat','email_received')
    OR (a.event_type<>'email_sent' AND a.counts_as_contact)))
 AND NOT EXISTS(SELECT 1 FROM external_sent_recipients x JOIN external_sent_messages m ON m.id=x.sent_id
   WHERE x.contact_id=c.id AND m.local_message_id IS NULL)
 AND NOT EXISTS(SELECT 1 FROM email_drafts d WHERE d.contact_id=c.id AND d.state IN ('queued','sending','delivery_unknown','pending_approval','approved'))
 AND NOT EXISTS(SELECT 1 FROM inbox_link_suggestions l WHERE l.contact_id=c.id)
 AND NOT EXISTS(SELECT 1 FROM inbox_discoveries di WHERE di.suggested_contact_id=c.id OR di.contact_id=c.id)
 AND NOT EXISTS(SELECT 1 FROM inbox_messages i WHERE i.contact_id=c.id OR
   lower(i.sender) IN (SELECT lower(to_address) FROM email_messages WHERE contact_id=c.id)
   OR lower(i.sender) IN (SELECT normalized FROM contact_methods WHERE contact_id=c.id AND kind='email'))
GROUP BY c.id
HAVING min(coalesce(j.business_purpose,j.purpose,'') IN ('first_outreach','outreach_followup')
 AND j.state='smtp_accepted' AND coalesce(s.outcome,'')='ok'
 AND coalesce(s.last_sync,0)>=max(e.submitted_at,unixepoch()-86400))=1
 AND max(e.submitted_at)<=unixepoch()-2592000;

CREATE TRIGGER inbox_rest_revision AFTER INSERT ON inbox_messages WHEN NEW.contact_id IS NOT NULL BEGIN
 UPDATE customer_rest SET revision=revision+1 WHERE contact_id=NEW.contact_id AND sleeping;
END;
CREATE TRIGGER inbox_rest_link AFTER UPDATE OF contact_id ON inbox_messages WHEN NEW.contact_id IS NOT OLD.contact_id BEGIN
 UPDATE customer_rest SET revision=revision+1,reviewed_row=0 WHERE contact_id=NEW.contact_id AND sleeping;
END;
