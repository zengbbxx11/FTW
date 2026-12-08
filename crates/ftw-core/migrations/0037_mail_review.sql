-- Reference indexing is populated incrementally by Core, preserving existing mail.
CREATE TABLE inbox_reference_ids (
    message_id TEXT NOT NULL REFERENCES inbox_messages(id) ON DELETE CASCADE,
    header_id TEXT NOT NULL,
    PRIMARY KEY(message_id, header_id)
);
CREATE INDEX inbox_reference_lookup ON inbox_reference_ids(header_id, message_id);

CREATE TABLE inbox_reference_backfill (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1),
    last_rowid INTEGER NOT NULL DEFAULT 0
);
INSERT INTO inbox_reference_backfill(singleton) VALUES (1);

-- The IMAP INTERNALDATE is a storage date; preserve the sender's Date separately.
ALTER TABLE external_sent_messages ADD COLUMN header_sent_at INTEGER;
ALTER TABLE external_sent_recipients ADD COLUMN conflict_reviewed INTEGER NOT NULL DEFAULT 0
    CHECK(conflict_reviewed IN (0,1));
ALTER TABLE external_sent_recipients ADD COLUMN is_duplicate INTEGER NOT NULL DEFAULT 0
    CHECK(is_duplicate IN (0,1));
CREATE VIEW external_sent_reference_recipients AS
SELECT x.sent_id,x.recipient,
  (NOT EXISTS(SELECT 1 FROM external_sent_messages other WHERE other.account_id=e.account_id
      AND other.header_id=e.header_id AND e.header_id<>'' AND other.id<>e.id)
   OR (x.conflict_reviewed AND NOT EXISTS(SELECT 1 FROM external_sent_messages other
      JOIN external_sent_recipients ox ON ox.sent_id=other.id AND ox.recipient=x.recipient
      WHERE other.account_id=e.account_id AND other.header_id=e.header_id AND other.id<>e.id AND NOT ox.is_duplicate))) reference_unambiguous
FROM external_sent_recipients x JOIN external_sent_messages e ON e.id=x.sent_id WHERE NOT x.is_duplicate;
CREATE TABLE external_date_backfill (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1),
    last_rowid INTEGER NOT NULL DEFAULT 0
);
INSERT INTO external_date_backfill(singleton) VALUES (1);

ALTER TABLE lead_candidates ADD COLUMN mail_discovery_closed INTEGER NOT NULL DEFAULT 0
    CHECK(mail_discovery_closed IN (0,1));

-- A finished review with no remaining open reviews cannot still be actionable.
-- Keep the candidate and its original status; record why it was closed.
INSERT INTO audit_logs(id,actor_id,source,entity,entity_id,operation)
SELECT lower(hex(randomblob(16))),'migration-37','system','lead',l.id,'close_resolved_mail_discovery'
FROM lead_candidates l WHERE l.mail_discovery=1 AND l.review_status='pending'
  AND EXISTS(SELECT 1 FROM inbox_discoveries d WHERE d.lead_id=l.id AND d.state='confirmed')
  AND NOT EXISTS(SELECT 1 FROM inbox_discoveries d WHERE d.lead_id=l.id AND d.state IN ('pending','screened'));
UPDATE lead_candidates SET mail_discovery_closed=1,record_revision=record_revision+1,updated_at=unixepoch()
WHERE mail_discovery=1 AND review_status='pending'
  AND EXISTS(SELECT 1 FROM inbox_discoveries d WHERE d.lead_id=lead_candidates.id AND d.state='confirmed')
  AND NOT EXISTS(SELECT 1 FROM inbox_discoveries d WHERE d.lead_id=lead_candidates.id AND d.state IN ('pending','screened'));
