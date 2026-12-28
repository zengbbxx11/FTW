-- Keep the original batch progress and audit targets even if two members
-- are subsequently confirmed to be the same company or merged contact.
ALTER TABLE ops_members ADD COLUMN folded_into TEXT REFERENCES ops_members(id);
CREATE INDEX ops_member_contact ON ops_members(contact_id) WHERE contact_id IS NOT NULL;
CREATE TABLE ops_contact_versions(contact_id TEXT PRIMARY KEY,version INTEGER NOT NULL);
DROP VIEW ops_work;
CREATE VIEW ops_work AS
 SELECT m.*,coalesce(v.version,c.record_revision,0)+coalesce(cv.version,0) business_version
 FROM ops_members m LEFT JOIN ops_versions v ON v.company_id=m.company_id
 LEFT JOIN contacts c ON c.id=m.contact_id LEFT JOIN ops_contact_versions cv ON cv.contact_id=m.contact_id
 WHERE m.folded_into IS NULL;

CREATE VIEW ops_identity_change AS SELECT NULL old_id,NULL company,NULL person WHERE 0;
CREATE TRIGGER ops_fold_members INSTEAD OF INSERT ON ops_identity_change
BEGIN
 UPDATE ops_members SET folded_into=(
   SELECT target.id FROM ops_members target WHERE target.batch_id=ops_members.batch_id
   AND (target.company_id=NEW.company OR target.contact_id=NEW.person) AND target.folded_into IS NULL
 ) WHERE contact_id=NEW.old_id AND folded_into IS NULL;
 UPDATE ops_members SET revision=revision+1,updated=unixepoch(),checked_version=-1
 WHERE id IN (SELECT folded_into FROM ops_members WHERE contact_id=NEW.old_id);
 UPDATE ops_members SET company_id=NEW.company,contact_id=NEW.person,
   revision=revision+1,updated=unixepoch(),checked_version=-1
 WHERE contact_id=NEW.old_id AND folded_into IS NULL;
END;
INSERT INTO ops_identity_change
 SELECT DISTINCT m.contact_id,cm.company_id,CASE WHEN cm.company_id IS NULL THEN c.merged_into END
 FROM ops_members m JOIN contacts c ON c.id=m.contact_id
 LEFT JOIN crm_company_memberships cm ON cm.contact_id=coalesce(c.merged_into,c.id)
 WHERE cm.company_id IS NOT NULL OR c.merged_into IS NOT NULL;
CREATE TRIGGER ops_new_company AFTER INSERT ON crm_company_memberships
BEGIN INSERT INTO ops_identity_change VALUES(NEW.contact_id,NEW.company_id,NULL); END;
CREATE TRIGGER ops_changed_company AFTER UPDATE OF company_id ON crm_company_memberships
WHEN OLD.company_id<>NEW.company_id
BEGIN
 INSERT INTO ops_versions VALUES(OLD.company_id,1) ON CONFLICT(company_id) DO UPDATE SET version=version+1;
 INSERT INTO ops_identity_change VALUES(NEW.contact_id,NEW.company_id,NULL);
END;
CREATE TRIGGER ops_merge_contact AFTER UPDATE OF merged_into ON contacts
WHEN NEW.merged_into IS NOT NULL AND OLD.merged_into IS NOT NEW.merged_into
BEGIN
 INSERT INTO ops_identity_change
 SELECT NEW.id,company_id,CASE WHEN company_id IS NULL THEN NEW.merged_into END
 FROM (SELECT (SELECT company_id FROM crm_company_memberships WHERE contact_id=NEW.merged_into) company_id);
END;
CREATE TRIGGER ops_first_changed AFTER INSERT ON ops_attribution WHEN NEW.company_id IS NOT NULL
BEGIN
 INSERT INTO ops_versions VALUES(NEW.company_id,1) ON CONFLICT(company_id) DO UPDATE SET version=version+1;
 UPDATE app_change_counters SET revision=revision+1 WHERE domain='opportunities';
END;
CREATE TRIGGER ops_refresh_profile AFTER UPDATE ON ops_profiles
BEGIN UPDATE app_change_counters SET revision=revision+1 WHERE domain='contacts'; END;
CREATE TRIGGER ops_create_profile AFTER INSERT ON ops_profiles
BEGIN UPDATE app_change_counters SET revision=revision+1 WHERE domain='contacts'; END;

CREATE TRIGGER ops_context_crm_opportunities_INSERT AFTER INSERT ON crm_opportunities
WHEN NEW.contact_id IS NOT NULL
BEGIN
 INSERT INTO ops_contact_versions SELECT NEW.contact_id,1
 WHERE EXISTS(SELECT 1 FROM ops_members WHERE contact_id=NEW.contact_id AND folded_into IS NULL)
 ON CONFLICT(contact_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER ops_context_crm_opportunities_UPDATE AFTER UPDATE ON crm_opportunities
WHEN NEW.contact_id IS NOT NULL
BEGIN
 INSERT INTO ops_contact_versions SELECT NEW.contact_id,1
 WHERE EXISTS(SELECT 1 FROM ops_members WHERE contact_id=NEW.contact_id AND folded_into IS NULL)
 ON CONFLICT(contact_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER ops_context_crm_opportunities_DELETE AFTER DELETE ON crm_opportunities
WHEN OLD.contact_id IS NOT NULL
BEGIN
 INSERT INTO ops_contact_versions SELECT OLD.contact_id,1
 WHERE EXISTS(SELECT 1 FROM ops_members WHERE contact_id=OLD.contact_id AND folded_into IS NULL)
 ON CONFLICT(contact_id) DO UPDATE SET version=version+1;
 INSERT INTO ops_versions SELECT company_id,1 FROM crm_company_memberships WHERE contact_id=OLD.contact_id
 ON CONFLICT(company_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER ops_context_activities_INSERT AFTER INSERT ON activities
WHEN NEW.contact_id IS NOT NULL
BEGIN
 INSERT INTO ops_contact_versions SELECT NEW.contact_id,1
 WHERE EXISTS(SELECT 1 FROM ops_members WHERE contact_id=NEW.contact_id AND folded_into IS NULL)
 ON CONFLICT(contact_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER ops_context_activities_UPDATE AFTER UPDATE ON activities
WHEN NEW.contact_id IS NOT NULL
BEGIN
 INSERT INTO ops_contact_versions SELECT NEW.contact_id,1
 WHERE EXISTS(SELECT 1 FROM ops_members WHERE contact_id=NEW.contact_id AND folded_into IS NULL)
 ON CONFLICT(contact_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER ops_context_activities_DELETE AFTER DELETE ON activities
WHEN OLD.contact_id IS NOT NULL
BEGIN
 INSERT INTO ops_contact_versions SELECT OLD.contact_id,1
 WHERE EXISTS(SELECT 1 FROM ops_members WHERE contact_id=OLD.contact_id AND folded_into IS NULL)
 ON CONFLICT(contact_id) DO UPDATE SET version=version+1;
 INSERT INTO ops_versions SELECT company_id,1 FROM crm_company_memberships WHERE contact_id=OLD.contact_id
 ON CONFLICT(company_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER ops_context_crm_orders_INSERT AFTER INSERT ON crm_orders
WHEN NEW.contact_id IS NOT NULL
BEGIN
 INSERT INTO ops_contact_versions SELECT NEW.contact_id,1
 WHERE EXISTS(SELECT 1 FROM ops_members WHERE contact_id=NEW.contact_id AND folded_into IS NULL)
 ON CONFLICT(contact_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER ops_context_crm_orders_UPDATE AFTER UPDATE ON crm_orders
WHEN NEW.contact_id IS NOT NULL
BEGIN
 INSERT INTO ops_contact_versions SELECT NEW.contact_id,1
 WHERE EXISTS(SELECT 1 FROM ops_members WHERE contact_id=NEW.contact_id AND folded_into IS NULL)
 ON CONFLICT(contact_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER ops_context_crm_orders_DELETE AFTER DELETE ON crm_orders
WHEN OLD.contact_id IS NOT NULL
BEGIN
 INSERT INTO ops_contact_versions SELECT OLD.contact_id,1
 WHERE EXISTS(SELECT 1 FROM ops_members WHERE contact_id=OLD.contact_id AND folded_into IS NULL)
 ON CONFLICT(contact_id) DO UPDATE SET version=version+1;
 INSERT INTO ops_versions SELECT company_id,1 FROM crm_company_memberships WHERE contact_id=OLD.contact_id
 ON CONFLICT(company_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER ops_context_inbox_messages_INSERT AFTER INSERT ON inbox_messages
WHEN NEW.contact_id IS NOT NULL
BEGIN
 INSERT INTO ops_contact_versions SELECT NEW.contact_id,1
 WHERE EXISTS(SELECT 1 FROM ops_members WHERE contact_id=NEW.contact_id AND folded_into IS NULL)
 ON CONFLICT(contact_id) DO UPDATE SET version=version+1;
 INSERT INTO ops_versions SELECT company_id,1 FROM crm_company_memberships WHERE contact_id=NEW.contact_id
 ON CONFLICT(company_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER ops_context_inbox_messages_UPDATE AFTER UPDATE ON inbox_messages
WHEN NEW.contact_id IS NOT NULL
BEGIN
 INSERT INTO ops_contact_versions SELECT NEW.contact_id,1
 WHERE EXISTS(SELECT 1 FROM ops_members WHERE contact_id=NEW.contact_id AND folded_into IS NULL)
 ON CONFLICT(contact_id) DO UPDATE SET version=version+1;
 INSERT INTO ops_versions SELECT company_id,1 FROM crm_company_memberships WHERE contact_id=NEW.contact_id
 ON CONFLICT(company_id) DO UPDATE SET version=version+1;
END;
CREATE TRIGGER ops_context_inbox_messages_DELETE AFTER DELETE ON inbox_messages
WHEN OLD.contact_id IS NOT NULL
BEGIN
 INSERT INTO ops_contact_versions SELECT OLD.contact_id,1
 WHERE EXISTS(SELECT 1 FROM ops_members WHERE contact_id=OLD.contact_id AND folded_into IS NULL)
 ON CONFLICT(contact_id) DO UPDATE SET version=version+1;
 INSERT INTO ops_versions SELECT company_id,1 FROM crm_company_memberships WHERE contact_id=OLD.contact_id
 ON CONFLICT(company_id) DO UPDATE SET version=version+1;
END;

DROP VIEW ops_signals;
DROP VIEW ops_signal_candidates;
DROP VIEW ops_companies;
DROP VIEW ops_decisions;
DROP VIEW opportunity_review;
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
 AND om.contact_id=coalesce(a.contact_id,b.contact_id)) UNION SELECT id FROM crm_opportunities WHERE status='pending' AND NOT archived;
CREATE TABLE ops_feedback(order_id TEXT PRIMARY KEY,marker INTEGER NOT NULL);
INSERT INTO ops_feedback SELECT id,revision FROM crm_orders WHERE kind='sample';
CREATE TRIGGER ops_sample_feedback AFTER UPDATE OF feedback ON crm_orders
WHEN NEW.kind='sample' AND trim(NEW.feedback)<>trim(OLD.feedback)
BEGIN INSERT INTO ops_feedback VALUES(NEW.id,NEW.revision) ON CONFLICT(order_id) DO UPDATE SET marker=marker+1; END;
CREATE INDEX ops_research_state ON ops_research(company_id,state,observed);
CREATE VIEW ops_decisions AS
 SELECT o.id,o.contact_id,v.owner_id company_id,o.revision,o.input,o.status,o.archived,o.updated_at,
 json_extract(o.input,'$.title') title,json_extract(o.input,'$.product') product,
 json_extract(o.input,'$.occurred_at') occurred,json_extract(o.input,'$.won_at') won_at,
 coalesce((SELECT source FROM ops_attribution a WHERE a.opportunity_id=o.id ORDER BY revision DESC LIMIT 1),json_extract(o.input,'$.source')) channel,
 coalesce((SELECT max(revision) FROM ops_attribution a WHERE a.opportunity_id=o.id),0) source_revision
 FROM crm_opportunities o JOIN opportunity_ownership v ON v.id=o.id WHERE NOT v.blocked AND o.status<>'pending';
CREATE VIEW ops_companies AS
 SELECT p.id,p.name,coalesce(json_extract(p.details_json,'$.country_region'),'') country,
 coalesce(json_extract(f.facts,'$.industry'),json_extract(p.details_json,'$.company_type'),'') industry,
 json_patch(json_object('industry',coalesce(json_extract(p.details_json,'$.company_type'),''),'business',coalesce(json_extract(p.details_json,'$.description'),''),
 'products',coalesce(json_extract(p.details_json,'$.main_products'),''),'brand',coalesce(json_extract(p.details_json,'$.brand'),''),
 'markets',coalesce(json_extract(p.details_json,'$.markets'),''),'channels',coalesce(json_extract(p.details_json,'$.sales_channels'),''),
 'cooperation',coalesce(json_extract(p.details_json,'$.cooperation'),'')),coalesce(f.facts,'{}')) facts,
 coalesce(f.last_observed,0) observed,p.revision,
 coalesce((SELECT source FROM ops_attribution a WHERE a.company_id=p.id ORDER BY revision DESC LIMIT 1),
 (SELECT CASE WHEN count(DISTINCT trim(json_extract(o.input,'$.enterprise_source')))=1 THEN max(trim(json_extract(o.input,'$.enterprise_source'))) END
 FROM crm_opportunities o JOIN opportunity_ownership v ON v.id=o.id WHERE v.owner_id=p.id AND NOT v.blocked AND o.status<>'pending' AND trim(json_extract(o.input,'$.enterprise_source'))<>''),'') first_source,
 coalesce((SELECT max(revision) FROM ops_attribution a WHERE a.company_id=p.id),0) source_revision
 FROM crm_company_profiles p LEFT JOIN ops_profiles f ON f.company_id=p.id;

CREATE VIEW ops_signal_candidates AS
 WITH wins AS (
 SELECT id,company_id,product,won_at,row_number() OVER(PARTITION BY company_id,product ORDER BY won_at DESC,id) n
 FROM ops_decisions WHERE status='won' AND company_id IS NOT NULL AND product<>''
 ), cycles AS (
 SELECT company_id,product,max(CASE WHEN n=1 THEN id END) id,max(won_at) recent,
 max(CASE WHEN n=2 THEN won_at END) prior,min(won_at) oldest FROM wins WHERE n<=3 GROUP BY company_id,product HAVING count(*)=3)
 SELECT 'repeat/'||id||'/'||recent id,company_id,id opportunity_id,recent at,'复购调查' title,
 '同一产品已有三次成交，近两次间隔接近。核对本期采购安排。' detail,product basis FROM cycles
 WHERE prior>oldest AND recent>prior AND abs((recent-prior)-(prior-oldest))<=(prior-oldest)*0.25
 AND unixepoch()>=recent+(recent-oldest)*0.4
 UNION ALL
 SELECT 'research/'||r.id,r.company_id,r.opportunity_id,r.observed,'企业变化',
 CASE WHEN json_type(r.diff,'$.brand') IS NOT NULL THEN '品牌有变化，调查是否需要 OEM 服务。' ELSE '核对企业变化对合作的影响。' END,r.diff
 FROM ops_research r WHERE r.state='confirmed' AND r.diff<>'{}' AND NOT EXISTS(SELECT 1 FROM ops_research later WHERE later.company_id=r.company_id AND later.state='confirmed' AND later.diff<>'{}' AND (later.observed,later.rowid)>(r.observed,r.rowid))
 UNION ALL
 SELECT 'sample/'||o.id||'/'||coalesce((SELECT marker FROM ops_feedback WHERE order_id=o.id),0)||'/'||d.id,d.company_id,d.id,o.updated_at,'样品反馈','核对测试反馈和下一步。',substr(o.feedback,1,240)
 FROM crm_orders o JOIN opportunity_links l ON l.kind='order' AND l.target=o.id AND l.revision=o.revision JOIN ops_decisions d ON d.id=l.opportunity_id
 WHERE o.kind='sample' AND trim(o.feedback)<>'' AND o.archived_at IS NULL AND o.status<>'cancelled' AND d.status NOT IN ('won','lost') AND NOT d.archived
 UNION ALL
 SELECT 'condition/'||k.id||'/'||b.opportunity_id||'/'||b.revision,d.company_id,d.id,k.updated,'经营条件变化',
 '核对原需求与现行条件，重新确认后再沟通。',k.product||' · '||b.scope||' · '||b.required||' → '||k.value
 FROM ops_blockers b JOIN ops_decisions d ON d.id=b.opportunity_id AND d.revision=b.op_revision
 JOIN ops_knowledge k ON k.product=d.product AND k.scope=b.scope AND k.condition=b.condition
 WHERE k.kind='capability' AND k.state='confirmed' AND k.expires>=unixepoch() AND d.status IN ('lost','paused')
 AND CASE b.condition WHEN 'moq' THEN CAST(b.required AS INTEGER)>=CAST(k.value AS INTEGER)
 WHEN 'lead_time' THEN CAST(b.required AS INTEGER)>=CAST(k.value AS INTEGER) ELSE lower(b.required)=lower(k.value) END;
CREATE VIEW ops_signals AS
 WITH raw AS (
 SELECT s.*,'suggestion' category FROM ops_signal_candidates s
 JOIN ops_contact_flags g ON g.company_id=s.company_id
 WHERE NOT (g.suppressed OR g.gap OR g.uncertain)
 AND (s.opportunity_id IS NULL OR EXISTS(SELECT 1 FROM ops_decisions v WHERE v.id=s.opportunity_id AND v.company_id=s.company_id))
 AND NOT EXISTS(SELECT 1 FROM ops_research r WHERE r.company_id=s.company_id AND r.state='conflict')
 AND NOT EXISTS(SELECT 1 FROM ops_decisions d WHERE d.company_id=s.company_id AND EXISTS(
 SELECT 1 FROM json_each(d.input,'$.commitments') j WHERE json_extract(j.value,'$.state')='open' AND json_extract(j.value,'$.due_at')>unixepoch()))
 AND NOT EXISTS(SELECT 1 FROM opportunity_review v WHERE v.id=s.opportunity_id)
 UNION ALL
 SELECT 'risk/'||company_id||'/'||uncertain||gap,company_id,NULL,0,'邮件待核对',
 CASE WHEN uncertain THEN '发送结果未知，禁止盲目重发。' ELSE '收件同步有缺口，不能认定客户没有回复。' END,'','exception' FROM ops_contact_flags WHERE uncertain OR gap
 UNION ALL
 SELECT 'conflict/'||id,company_id,CASE WHEN EXISTS(SELECT 1 FROM ops_decisions v WHERE v.id=ops_research.opportunity_id AND v.company_id=ops_research.company_id) THEN opportunity_id END,observed,'调查有冲突','请核对最新调查与已确认资料。',questions,'exception' FROM ops_research WHERE state='conflict'
 )
 SELECT raw.*,coalesce(r.revision,0) revision FROM raw LEFT JOIN ops_responses r ON r.id=raw.id
 WHERE category='exception' OR r.id IS NULL OR (r.decision='later' AND r.due_at<=unixepoch());

-- Correcting attribution or completing a promise does not change a recorded buying constraint.
CREATE TRIGGER ops_keep_blocker AFTER UPDATE ON crm_opportunities
WHEN OLD.status=NEW.status AND json_extract(OLD.input,'$.product','$.quantity','$.need','$.reason','$.resume_when','$.evidence')
 IS json_extract(NEW.input,'$.product','$.quantity','$.need','$.reason','$.resume_when','$.evidence')
BEGIN UPDATE ops_blockers SET op_revision=NEW.revision WHERE opportunity_id=NEW.id AND op_revision=OLD.revision; END;
CREATE TRIGGER ops_recheck_lesson AFTER UPDATE ON crm_opportunities
WHEN OLD.status<>NEW.status OR json_extract(OLD.input,'$.product','$.need','$.reason','$.decision_basis')
 IS NOT json_extract(NEW.input,'$.product','$.need','$.reason','$.decision_basis')
BEGIN UPDATE ops_knowledge SET state='proposed',revision=revision+1,reason='原案例已更正，请重新核对',updated=unixepoch()
 WHERE kind='lesson' AND opportunity_id=NEW.id AND state<>'inactive'; END;
