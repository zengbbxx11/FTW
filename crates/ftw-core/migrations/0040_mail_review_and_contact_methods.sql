-- Preserve contact identities and dependent views while expanding the allowed channel kinds.
PRAGMA legacy_alter_table = ON;
CREATE TABLE contact_methods_v40 (
    id TEXT PRIMARY KEY NOT NULL, contact_id TEXT NOT NULL REFERENCES contacts(id),
    kind TEXT NOT NULL CHECK(kind IN ('email','phone','whatsapp','wechat','linkedin','other')),
    value TEXT NOT NULL, normalized TEXT NOT NULL, label TEXT NOT NULL,
    is_primary INTEGER NOT NULL CHECK(is_primary IN (0,1)),
    is_verified INTEGER NOT NULL CHECK(is_verified IN (0,1)), position INTEGER NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()), updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
    UNIQUE(contact_id, kind, normalized)
);
INSERT INTO contact_methods_v40 SELECT * FROM contact_methods;
DROP TABLE contact_methods;
ALTER TABLE contact_methods_v40 RENAME TO contact_methods;
PRAGMA legacy_alter_table = OFF;
CREATE INDEX contact_methods_email ON contact_methods(normalized, contact_id) WHERE kind = 'email';
CREATE INDEX contact_methods_contact ON contact_methods(contact_id, position);
CREATE TRIGGER notify_contact_methods_insert AFTER INSERT ON contact_methods BEGIN
    UPDATE app_change_counters SET revision=revision+1 WHERE domain='contacts';
END;
CREATE TRIGGER notify_contact_methods_update AFTER UPDATE ON contact_methods BEGIN
    UPDATE app_change_counters SET revision=revision+1 WHERE domain='contacts';
END;
CREATE TRIGGER notify_contact_methods_delete AFTER DELETE ON contact_methods BEGIN
    UPDATE app_change_counters SET revision=revision+1 WHERE domain='contacts';
END;

ALTER TABLE email_drafts ADD COLUMN trashed_at INTEGER;
ALTER TABLE email_drafts ADD COLUMN manual_review_required INTEGER NOT NULL DEFAULT 0
    CHECK(manual_review_required IN (0,1));
CREATE TABLE email_draft_decisions (
    id TEXT PRIMARY KEY NOT NULL,
    draft_id TEXT NOT NULL REFERENCES email_drafts(id),
    revision INTEGER NOT NULL,
    operation TEXT NOT NULL CHECK(operation IN ('reject','trash','restore')),
    reason TEXT NOT NULL DEFAULT '',
    actor_id TEXT NOT NULL,
    source TEXT NOT NULL CHECK(source IN ('manual','agent')),
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    UNIQUE(draft_id,revision,operation)
);
CREATE INDEX email_draft_decisions_recent ON email_draft_decisions(draft_id,created_at DESC);

DROP VIEW mail_drafts_review;
CREATE VIEW mail_drafts_review AS SELECT d.rowid,d.*,
    (d.state='approved' AND NOT EXISTS(SELECT 1 FROM email_approvals a WHERE a.draft_id=d.id
        AND a.revision=d.revision AND a.expires_at>unixepoch())) approval_expired,
    coalesce(j.purpose,'legacy_unclassified') purpose,j.id job_id,j.task_id,a.name agent_name,
    CASE WHEN j.id IS NULL THEN d.business_purpose ELSE coalesce(j.business_purpose,nullif(j.purpose,'legacy_unclassified')) END effective_business_purpose,
    coalesce(j.business_purpose_revision,0) business_purpose_revision,
    coalesce(j.business_purpose_source,d.business_purpose_source) effective_purpose_source,
    (SELECT epoch FROM app_change_epoch WHERE singleton=1) data_epoch
FROM email_drafts d LEFT JOIN email_outbox_jobs j ON j.draft_id=d.id AND j.revision=d.revision
LEFT JOIN mail_agent_clients a ON a.id=j.agent_id;
