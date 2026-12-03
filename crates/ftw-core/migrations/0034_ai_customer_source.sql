UPDATE crm_state_options
SET label = 'AI 寻客'
WHERE field = 'customer_source' AND code = 'agent_research';

INSERT INTO crm_state_aliases(field, alias, code)
VALUES ('customer_source', 'ai 寻客', 'agent_research');

-- Keep the existing history behavior and include the customer origin/channel fields.
DROP TRIGGER contact_revision_history_update;
CREATE TRIGGER contact_revision_history_update AFTER UPDATE ON contacts
WHEN NEW.record_revision > OLD.record_revision AND (
    NEW.display_name IS NOT OLD.display_name
    OR NEW.company_name IS NOT OLD.company_name
    OR NEW.country_region IS NOT OLD.country_region
    OR NEW.customer_type IS NOT OLD.customer_type
    OR NEW.customer_source IS NOT OLD.customer_source
    OR NEW.first_contact_channel IS NOT OLD.first_contact_channel
    OR NEW.stage IS NOT OLD.stage
    OR NEW.customer_level IS NOT OLD.customer_level
    OR NEW.primary_language IS NOT OLD.primary_language
    OR NEW.main_need IS NOT OLD.main_need
    OR NEW.sample_status IS NOT OLD.sample_status
    OR NEW.notes IS NOT OLD.notes
    OR NEW.archived_at IS NOT OLD.archived_at
)
BEGIN
    INSERT INTO contact_revision_history(contact_id,revision,actor_id,occurred_at,before_json,after_json)
    VALUES (NEW.id, NEW.record_revision, NEW.updated_by, unixepoch(),
        json_object('display_name', OLD.display_name,
            'company_name', OLD.company_name,
            'country_region', OLD.country_region,
            'customer_type', OLD.customer_type,
            'customer_source', OLD.customer_source,
            'first_contact_channel', OLD.first_contact_channel,
            'stage', OLD.stage,
            'customer_level', OLD.customer_level,
            'primary_language', OLD.primary_language,
            'main_need', OLD.main_need,
            'sample_status', OLD.sample_status,
            'notes', OLD.notes,
            'archived_at', OLD.archived_at),
        json_object('display_name', NEW.display_name,
            'company_name', NEW.company_name,
            'country_region', NEW.country_region,
            'customer_type', NEW.customer_type,
            'customer_source', NEW.customer_source,
            'first_contact_channel', NEW.first_contact_channel,
            'stage', NEW.stage,
            'customer_level', NEW.customer_level,
            'primary_language', NEW.primary_language,
            'main_need', NEW.main_need,
            'sample_status', NEW.sample_status,
            'notes', NEW.notes,
            'archived_at', NEW.archived_at));
END;
