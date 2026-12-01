-- Preserve the effects of the stage migration so that an existing workspace can
-- explain what changed after its pre-migration backup has been made.
CREATE TABLE crm_migration_reports (
    version INTEGER PRIMARY KEY,
    report_json TEXT NOT NULL CHECK(json_valid(report_json)),
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TEMP TABLE stage_view_paths (view_id TEXT NOT NULL, path TEXT NOT NULL);
INSERT INTO stage_view_paths(view_id, path)
SELECT id, '$.query.stage' FROM crm_views
WHERE json_extract(config_json, '$.query.stage') = 'sample_in_progress';
INSERT INTO stage_view_paths(view_id, path)
SELECT v.id, j.fullkey || '.value' FROM crm_views v, json_tree(v.config_json, '$.query.filter') j
WHERE j.type = 'object' AND json_extract(j.value, '$.type') = 'rule'
  AND json_extract(j.value, '$.field') = 'stage'
  AND json_extract(j.value, '$.value') = 'sample_in_progress';

INSERT INTO crm_migration_reports(version, report_json)
SELECT 31, json_object(
    'stage_contacts', (SELECT count(*) FROM contacts WHERE stage='sample_in_progress'),
    'sample_fallbacks', (SELECT count(*) FROM contacts c WHERE c.stage='sample_in_progress'
       AND trim(c.sample_status)=''),
    'affected_views', json(coalesce((SELECT json_group_array(json_object('id',id,'name',name))
       FROM crm_views WHERE id IN (SELECT view_id FROM stage_view_paths)), '[]')),
    'unassigned_sample_activities', (SELECT count(*) FROM activities WHERE event_type='sample'),
    'notice', '旧样品推进阶段已并入报价跟进；受影响视图的匹配范围可能扩大。历史样品记录尚未自动归入单据。'
);

UPDATE contacts SET sample_status=coalesce((SELECT nullif(trim(a.sample_progress),'') FROM activities a
    WHERE a.contact_id=contacts.id AND a.event_type='sample' AND trim(a.sample_progress)<>''
    ORDER BY a.occurred_at DESC,a.id DESC LIMIT 1),'in_progress'), updated_by='system',
    updated_at=unixepoch(), record_revision=record_revision+1
WHERE stage='sample_in_progress' AND trim(sample_status)='';
UPDATE contacts SET stage='quote_sample', updated_by='system',
    updated_at=unixepoch(), record_revision=record_revision+1
WHERE stage='sample_in_progress';

WITH RECURSIVE paths AS (
  SELECT view_id,path,row_number() OVER (PARTITION BY view_id ORDER BY path) AS n
  FROM stage_view_paths
), rewritten(view_id, n, body) AS (
  SELECT id, 0, config_json FROM crm_views WHERE id IN (SELECT view_id FROM paths)
  UNION ALL
  SELECT r.view_id,p.n,json_set(r.body,p.path,'quote_sample')
  FROM rewritten r JOIN paths p ON p.view_id=r.view_id AND p.n=r.n+1
)
UPDATE crm_views SET config_json=(SELECT body FROM rewritten r WHERE r.view_id=crm_views.id ORDER BY n DESC LIMIT 1),
  revision=revision+1 WHERE id IN (SELECT view_id FROM stage_view_paths);
DROP TABLE stage_view_paths;

INSERT INTO crm_state_options(field,code,label,position) VALUES
  ('stage','prospect','待开发',0), ('stage','contacted','已联系',1),
  ('stage','replied','已回复',2), ('stage','requirements','需求沟通',3),
  ('stage','quote_sample','报价跟进',4), ('stage','negotiation','商务谈判',5),
  ('stage','won','已成交',6), ('stage','lost','客户流失',7),
  ('stage','paused','暂停',8), ('stage','excluded','不开发',9);
INSERT INTO crm_state_aliases(field,alias,code) VALUES ('stage','sample_in_progress','quote_sample');

DROP VIEW crm_contact_dates;
CREATE VIEW crm_contact_dates AS
WITH communication AS (
    SELECT c.id, c.first_contact_at, c.last_contact_at,
      (SELECT MIN(a.occurred_at) FROM activities a WHERE a.contact_id=c.id AND
        ((a.event_type<>'email_received' AND coalesce(a.counts_as_contact,a.event_type IN ('call','meeting','chat','sample','email_sent')))
         OR (a.event_type='email_received' AND EXISTS(SELECT 1 FROM inbox_messages m
           WHERE m.id=a.related_message_id AND m.kind IN ('message','large_message')
             AND m.message_role='correspondence' AND m.match_state IN ('thread','manual'))))) observed_first,
      (SELECT MAX(a.occurred_at) FROM activities a WHERE a.contact_id=c.id AND
        ((a.event_type<>'email_received' AND coalesce(a.counts_as_contact,a.event_type IN ('call','meeting','chat','sample','email_sent')))
         OR (a.event_type='email_received' AND EXISTS(SELECT 1 FROM inbox_messages m
           WHERE m.id=a.related_message_id AND m.kind IN ('message','large_message')
             AND m.message_role='correspondence' AND m.match_state IN ('thread','manual'))))) observed_last
    FROM contacts c
)
SELECT id, observed_first, observed_last,
  (SELECT MIN(value) FROM (SELECT first_contact_at value UNION ALL SELECT last_contact_at UNION ALL SELECT observed_first)) effective_first,
  (SELECT MAX(value) FROM (SELECT first_contact_at value UNION ALL SELECT last_contact_at UNION ALL SELECT observed_last)) effective_last
FROM communication;

CREATE TABLE crm_orders (
    id TEXT PRIMARY KEY NOT NULL,
    contact_id TEXT NOT NULL REFERENCES contacts(id),
    kind TEXT NOT NULL CHECK(kind IN ('sample','bulk')),
    title TEXT NOT NULL,
    status TEXT NOT NULL,
    test_status TEXT NOT NULL DEFAULT '', feedback TEXT NOT NULL DEFAULT '',
    currency TEXT NOT NULL DEFAULT '', total_override TEXT, paid_amount TEXT,
    payment_status TEXT NOT NULL DEFAULT '', production_status TEXT NOT NULL DEFAULT '',
    quality_status TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 1, archived_at INTEGER,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()), updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
    created_by TEXT NOT NULL, updated_by TEXT NOT NULL,
    legacy_import INTEGER NOT NULL DEFAULT 0 CHECK(legacy_import IN (0,1))
);
CREATE INDEX crm_orders_contact ON crm_orders(contact_id,kind,archived_at,updated_at DESC);
CREATE INDEX crm_legacy_order ON crm_orders(contact_id) WHERE legacy_import=1;
CREATE TABLE crm_order_migration_issues (
    order_id TEXT NOT NULL REFERENCES crm_orders(id), code TEXT NOT NULL, detail TEXT NOT NULL
);
CREATE TABLE crm_order_items (
    id TEXT PRIMARY KEY NOT NULL, order_id TEXT NOT NULL REFERENCES crm_orders(id),
    model TEXT NOT NULL, quantity TEXT, unit_price TEXT, position INTEGER NOT NULL
);
CREATE INDEX crm_order_items_order ON crm_order_items(order_id,position);
CREATE TABLE crm_order_batches (
    id TEXT PRIMARY KEY NOT NULL, order_id TEXT NOT NULL REFERENCES crm_orders(id),
    reference TEXT NOT NULL DEFAULT '', status TEXT NOT NULL, shipped_at INTEGER, carrier TEXT NOT NULL DEFAULT '',
    tracking_number TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch()), created_by TEXT NOT NULL, updated_by TEXT NOT NULL
);
CREATE INDEX crm_order_batches_order ON crm_order_batches(order_id,updated_at DESC);
CREATE TABLE crm_order_batch_items (
    batch_id TEXT NOT NULL REFERENCES crm_order_batches(id) ON DELETE CASCADE,
    item_id TEXT NOT NULL REFERENCES crm_order_items(id), quantity TEXT NOT NULL,
    PRIMARY KEY(batch_id,item_id)
);
CREATE TABLE crm_order_activities (
    order_id TEXT NOT NULL REFERENCES crm_orders(id), activity_id TEXT NOT NULL REFERENCES activities(id),
    PRIMARY KEY(order_id,activity_id)
);
CREATE TABLE crm_order_documents (
    order_id TEXT NOT NULL REFERENCES crm_orders(id), document_id TEXT NOT NULL REFERENCES customer_documents(id),
    PRIMARY KEY(order_id,document_id)
);
INSERT INTO app_change_counters(domain) VALUES ('orders');
CREATE TRIGGER notify_orders_insert AFTER INSERT ON crm_orders BEGIN
 UPDATE app_change_counters SET revision=revision+1 WHERE domain='orders'; END;
CREATE TRIGGER notify_orders_update AFTER UPDATE ON crm_orders BEGIN
 UPDATE app_change_counters SET revision=revision+1 WHERE domain='orders'; END;
CREATE TRIGGER notify_order_batches_insert AFTER INSERT ON crm_order_batches BEGIN
 UPDATE app_change_counters SET revision=revision+1 WHERE domain='orders'; END;
CREATE TRIGGER notify_order_batches_update AFTER UPDATE ON crm_order_batches BEGIN
 UPDATE app_change_counters SET revision=revision+1 WHERE domain='orders'; END;
