-- Preserve the existing default unless it is the built-in all-customers view.
CREATE TEMP TABLE worklist_migration_state (was_all_default INTEGER NOT NULL);
INSERT INTO worklist_migration_state
SELECT EXISTS(SELECT 1 FROM crm_views WHERE id='all' AND is_default=1);

-- Existing user-defined views may already use the display name.
WITH RECURSIVE candidate(number, name) AS (
    SELECT 1, '客户工作清单'
    UNION ALL
    SELECT number+1, '客户工作清单 (' || (number+1) || ')'
    FROM candidate WHERE number<65
)
INSERT INTO crm_views(id,name,position,config_json)
SELECT 'worklist',candidate.name,
    (SELECT COALESCE(MIN(position),0)-1 FROM crm_views),
    '{"query":{"quick_view":"worklist","sort":"last_contact"}}'
FROM candidate
WHERE NOT EXISTS(SELECT 1 FROM crm_views v WHERE v.archived=0 AND v.name=candidate.name COLLATE NOCASE)
ORDER BY candidate.number LIMIT 1;

UPDATE crm_views SET is_default=0,revision=revision+1
WHERE id='all' AND is_default=1 AND (SELECT was_all_default FROM worklist_migration_state)=1;
UPDATE crm_views SET is_default=1,revision=revision+1
WHERE id='worklist' AND (SELECT was_all_default FROM worklist_migration_state)=1;
DROP TABLE worklist_migration_state;
