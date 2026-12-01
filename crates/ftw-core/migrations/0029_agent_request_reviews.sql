CREATE TABLE agent_request_reviews (
    operation TEXT NOT NULL,
    request_id TEXT NOT NULL,
    disposition TEXT NOT NULL CHECK(disposition IN ('linked','closed','pending')),
    contact_id TEXT REFERENCES contacts(id),
    note TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 1,
    actor_id TEXT NOT NULL,
    source TEXT NOT NULL,
    updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
    PRIMARY KEY(operation,request_id),
    FOREIGN KEY(operation,request_id) REFERENCES agent_requests(operation,request_id)
);
CREATE TRIGGER notify_request_review_insert AFTER INSERT ON agent_request_reviews BEGIN
    UPDATE app_change_counters SET revision=revision+1 WHERE domain='audit';
END;
CREATE TRIGGER notify_request_review_update AFTER UPDATE ON agent_request_reviews BEGIN
    UPDATE app_change_counters SET revision=revision+1 WHERE domain='audit';
END;
