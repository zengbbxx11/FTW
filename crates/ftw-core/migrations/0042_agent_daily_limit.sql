-- Keep saved grants and policy revisions intact, including those referenced by queued mail.
CREATE TABLE mail_agent_policy_new (
    id INTEGER PRIMARY KEY CHECK (id=1),
    mode TEXT NOT NULL CHECK(mode IN ('manual','disabled','automatic')),
    revision INTEGER NOT NULL,
    accounts_json TEXT NOT NULL CHECK(json_valid(accounts_json)),
    purposes_json TEXT NOT NULL CHECK(json_valid(purposes_json)),
    daily_limit INTEGER NOT NULL CHECK(daily_limit BETWEEN 1 AND 100),
    task_limit INTEGER NOT NULL CHECK(task_limit BETWEEN 1 AND 20),
    interval_seconds INTEGER NOT NULL CHECK(interval_seconds BETWEEN 60 AND 3600),
    ledger_required INTEGER NOT NULL DEFAULT 0 CHECK(ledger_required IN (0,1))
);
INSERT INTO mail_agent_policy_new
SELECT id, mode, revision, accounts_json, purposes_json, daily_limit, task_limit, interval_seconds, ledger_required
FROM mail_agent_policy;
DROP TABLE mail_agent_policy;
ALTER TABLE mail_agent_policy_new RENAME TO mail_agent_policy;

CREATE TRIGGER notify_mail_agent_policy_update AFTER UPDATE ON mail_agent_policy BEGIN
    UPDATE app_change_counters SET revision=revision+1 WHERE domain='mail_agent_policy';
END;
