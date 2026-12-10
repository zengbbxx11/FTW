-- The old A level was not necessarily selected by a human; do not infer priority.
ALTER TABLE contacts ADD COLUMN is_priority INTEGER NOT NULL DEFAULT 0 CHECK(is_priority IN (0,1));
ALTER TABLE crm_state_options ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1));

CREATE TABLE crm_level_configuration (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1),
    revision INTEGER NOT NULL DEFAULT 1
);
INSERT INTO crm_level_configuration(singleton) VALUES(1);
CREATE TABLE crm_level_history (
    revision INTEGER PRIMARY KEY,
    actor_id TEXT NOT NULL,
    source TEXT NOT NULL,
    before_json TEXT NOT NULL,
    after_json TEXT NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

UPDATE crm_state_options SET label=code, position=CASE code WHEN 'A' THEN 1 WHEN 'B' THEN 2 ELSE 3 END
WHERE field='customer_level' AND code IN ('A','B','C');
INSERT INTO crm_state_options(field,code,label,position) VALUES
    ('customer_level','S','S',0), ('customer_level','D','D',4);
INSERT INTO crm_state_aliases(field,alias,code) VALUES
    ('customer_level','s','S'), ('customer_level','d','D'),
    ('customer_level','s级','S'), ('customer_level','d级','D');
