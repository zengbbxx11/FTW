INSERT INTO app_change_counters(domain) VALUES('opportunities');

CREATE TABLE crm_opportunities(
 id TEXT PRIMARY KEY NOT NULL,
 contact_id TEXT NOT NULL REFERENCES contacts(id),
 company_id TEXT,
 revision INTEGER NOT NULL,
 updated_at INTEGER NOT NULL DEFAULT(unixepoch()),
 input TEXT NOT NULL CHECK(json_valid(input)),
 status TEXT GENERATED ALWAYS AS (json_extract(input,'$.status')) STORED,
 archived INTEGER GENERATED ALWAYS AS (json_extract(input,'$.archived')) STORED,
 next_due INTEGER
);
CREATE INDEX opportunity_queue ON crm_opportunities(archived,status,next_due,updated_at DESC,id);
CREATE INDEX opportunity_company ON crm_opportunities(company_id);
CREATE TABLE opportunity_members(
 opportunity_id TEXT NOT NULL REFERENCES crm_opportunities(id),
 contact_id TEXT NOT NULL REFERENCES contacts(id),
 PRIMARY KEY(opportunity_id,contact_id)
);
CREATE INDEX opportunity_by_member ON opportunity_members(contact_id,opportunity_id);
CREATE TABLE opportunity_links(
 opportunity_id TEXT NOT NULL REFERENCES crm_opportunities(id),
 kind TEXT NOT NULL, target TEXT NOT NULL, revision INTEGER NOT NULL, allocation TEXT,
 PRIMARY KEY(opportunity_id,kind,target)
);
CREATE INDEX opportunity_by_origin ON opportunity_links(kind,target,opportunity_id);
CREATE TABLE opportunity_history(
 opportunity_id TEXT NOT NULL REFERENCES crm_opportunities(id),
 revision INTEGER NOT NULL, at INTEGER NOT NULL DEFAULT(unixepoch()),
 actor TEXT NOT NULL, source TEXT NOT NULL, request_id TEXT NOT NULL,
 epoch TEXT NOT NULL, digest TEXT NOT NULL, input TEXT NOT NULL CHECK(json_valid(input)),
 PRIMARY KEY(opportunity_id,revision), UNIQUE(actor,request_id)
);
CREATE VIEW opportunity_activities AS
 SELECT * FROM activities a WHERE a.source<>'system' OR a.event_type<>'email_received'
 OR EXISTS(SELECT 1 FROM inbox_messages i WHERE i.id=a.related_message_id AND i.contact_id=a.contact_id
 AND i.message_role='correspondence' AND i.non_customer=0 AND i.match_state IN ('thread','manual'));
CREATE VIEW opportunity_sources AS
 SELECT 'activity' kind,id,record_revision revision,contact_id,
 CASE WHEN followup_category='FTW:quote:v1' THEN 'quote' ELSE event_type END category,
 substr(summary,1,250) title,occurred_at,'' status FROM opportunity_activities
 UNION ALL
 SELECT 'order',id,revision,contact_id,kind,title,updated_at,
 CASE WHEN archived_at IS NULL THEN status ELSE 'archived' END FROM crm_orders;
CREATE VIEW opportunity_ownership AS
 SELECT o.id,coalesce(p.name,c.company_name) company,m.company_id owner_id,c.display_name contact_name,
 (c.merged_into IS NOT NULL OR (o.company_id IS NOT NULL AND o.company_id IS NOT m.company_id)
 OR EXISTS(SELECT 1 FROM opportunity_members om JOIN contacts other ON other.id=om.contact_id
 LEFT JOIN crm_company_memberships mc ON mc.contact_id=om.contact_id
 WHERE om.opportunity_id=o.id AND om.contact_id<>o.contact_id AND
 (other.merged_into IS NOT NULL OR mc.company_id IS NULL OR mc.company_id IS NOT m.company_id))) blocked
 FROM crm_opportunities o JOIN contacts c ON c.id=o.contact_id
 LEFT JOIN crm_company_memberships m ON m.contact_id=c.id
 LEFT JOIN crm_company_profiles p ON p.id=m.company_id;
CREATE VIEW opportunity_review AS
 SELECT DISTINCT l.opportunity_id id FROM opportunity_links l
 LEFT JOIN opportunity_activities a ON l.kind='activity' AND a.id=l.target
 LEFT JOIN crm_orders b ON l.kind='order' AND b.id=l.target
 WHERE l.revision IS NOT coalesce(a.record_revision,b.revision)
 OR b.archived_at IS NOT NULL OR b.status='cancelled'
 OR (b.kind='bulk' AND b.status IN ('confirmed','production','quality','shipping','completed') AND
 (trim(b.currency)='' OR (b.total_override IS NULL AND
 (NOT EXISTS(SELECT 1 FROM crm_order_items WHERE order_id=b.id) OR EXISTS(SELECT 1 FROM crm_order_items WHERE order_id=b.id AND (quantity IS NULL OR unit_price IS NULL))))
 OR (l.allocation IS NULL AND EXISTS(SELECT 1 FROM opportunity_links other WHERE other.kind='order' AND other.target=b.id AND other.opportunity_id<>l.opportunity_id))))
 OR NOT EXISTS(SELECT 1 FROM opportunity_members om WHERE om.opportunity_id=l.opportunity_id
 AND om.contact_id=coalesce(a.contact_id,b.contact_id));
CREATE TRIGGER opportunities_inbox_UPDATE AFTER UPDATE OF contact_id,non_customer,message_role,match_state ON inbox_messages
WHEN EXISTS(SELECT 1 FROM opportunity_members WHERE contact_id IN (OLD.contact_id,NEW.contact_id))
BEGIN UPDATE app_change_counters SET revision=revision+1 WHERE domain='opportunities'; END;
CREATE TRIGGER opportunities_crm_orders_UPDATE AFTER UPDATE ON crm_orders
WHEN EXISTS(SELECT 1 FROM opportunity_links WHERE kind='order' AND target=NEW.id)
BEGIN UPDATE app_change_counters SET revision=revision+1 WHERE domain='opportunities'; END;
CREATE TRIGGER opportunities_activities_UPDATE AFTER UPDATE ON activities
WHEN EXISTS(SELECT 1 FROM opportunity_links WHERE kind='activity' AND target=NEW.id)
BEGIN UPDATE app_change_counters SET revision=revision+1 WHERE domain='opportunities'; END;
CREATE TRIGGER opportunities_activities_DELETE AFTER DELETE ON activities
WHEN EXISTS(SELECT 1 FROM opportunity_links WHERE kind='activity' AND target=OLD.id)
BEGIN UPDATE app_change_counters SET revision=revision+1 WHERE domain='opportunities'; END;
CREATE TRIGGER opportunities_contacts_UPDATE AFTER UPDATE ON contacts
WHEN EXISTS(SELECT 1 FROM opportunity_members WHERE contact_id=NEW.id)
BEGIN UPDATE app_change_counters SET revision=revision+1 WHERE domain='opportunities'; END;
CREATE TRIGGER opportunities_crm_company_memberships_INSERT AFTER INSERT ON crm_company_memberships
WHEN EXISTS(SELECT 1 FROM opportunity_members WHERE contact_id=NEW.contact_id)
BEGIN UPDATE app_change_counters SET revision=revision+1 WHERE domain='opportunities'; END;
CREATE TRIGGER opportunities_crm_company_memberships_DELETE AFTER DELETE ON crm_company_memberships
WHEN EXISTS(SELECT 1 FROM opportunity_members WHERE contact_id=OLD.contact_id)
BEGIN UPDATE app_change_counters SET revision=revision+1 WHERE domain='opportunities'; END;
CREATE TRIGGER opportunities_crm_company_memberships_UPDATE AFTER UPDATE ON crm_company_memberships
WHEN EXISTS(SELECT 1 FROM opportunity_members WHERE contact_id=NEW.contact_id)
BEGIN UPDATE app_change_counters SET revision=revision+1 WHERE domain='opportunities'; END;
CREATE TRIGGER opportunities_crm_company_profiles_UPDATE AFTER UPDATE ON crm_company_profiles
WHEN EXISTS(SELECT 1 FROM crm_company_memberships WHERE company_id=NEW.id)
BEGIN UPDATE app_change_counters SET revision=revision+1 WHERE domain='opportunities'; END;
