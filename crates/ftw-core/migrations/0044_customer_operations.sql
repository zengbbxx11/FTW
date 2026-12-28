INSERT INTO app_change_counters(domain) VALUES('operations');
CREATE TABLE ops_journal(
 id TEXT PRIMARY KEY, actor TEXT NOT NULL, origin TEXT NOT NULL, client TEXT NOT NULL, request_id TEXT NOT NULL,
 epoch TEXT NOT NULL,digest TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL,
 revision INTEGER NOT NULL, affected INTEGER NOT NULL, note TEXT NOT NULL, at INTEGER NOT NULL DEFAULT(unixepoch()),
 UNIQUE(actor,request_id)
);
CREATE INDEX ops_handoff ON ops_journal(at DESC,id);
CREATE INDEX ops_target ON ops_journal(target,revision);
CREATE TABLE ops_research(
 id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES crm_company_profiles(id),
 opportunity_id TEXT REFERENCES crm_opportunities(id), observed INTEGER NOT NULL,
 source TEXT NOT NULL,statement TEXT NOT NULL,judgment TEXT NOT NULL,questions TEXT NOT NULL,
 facts TEXT NOT NULL CHECK(json_valid(facts)),diff TEXT NOT NULL, state TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1,
 note TEXT NOT NULL DEFAULT '',author TEXT NOT NULL, created INTEGER NOT NULL DEFAULT(unixepoch())
);
CREATE INDEX research_company_date ON ops_research(company_id,observed DESC,id);
CREATE TABLE ops_profiles(company_id TEXT PRIMARY KEY REFERENCES crm_company_profiles(id),
 facts TEXT NOT NULL, last_observed INTEGER NOT NULL, research_id TEXT NOT NULL REFERENCES ops_research(id));
CREATE TABLE ops_attribution(
 id TEXT PRIMARY KEY,company_id TEXT REFERENCES crm_company_profiles(id),opportunity_id TEXT REFERENCES crm_opportunities(id),
 source TEXT NOT NULL,previous TEXT NOT NULL,reason TEXT NOT NULL,revision INTEGER NOT NULL,at INTEGER NOT NULL DEFAULT(unixepoch()),
 CHECK ((company_id IS NULL)<>(opportunity_id IS NULL))
);
CREATE UNIQUE INDEX ops_first ON ops_attribution(company_id,revision);
CREATE UNIQUE INDEX ops_channel ON ops_attribution(opportunity_id,revision);
CREATE TABLE ops_batches(
 id TEXT PRIMARY KEY, mode TEXT NOT NULL,title TEXT NOT NULL,country TEXT NOT NULL,industry TEXT NOT NULL,
 channel TEXT NOT NULL,strategy TEXT NOT NULL,executor TEXT NOT NULL,reason TEXT NOT NULL,
 since INTEGER,through INTEGER,state TEXT NOT NULL DEFAULT 'active',note TEXT NOT NULL DEFAULT '',
 revision INTEGER NOT NULL DEFAULT 1,created INTEGER NOT NULL DEFAULT(unixepoch())
);
CREATE TABLE ops_members(
 id TEXT PRIMARY KEY,batch_id TEXT NOT NULL REFERENCES ops_batches(id),company_id TEXT REFERENCES crm_company_profiles(id),
 contact_id TEXT REFERENCES contacts(id),state TEXT NOT NULL DEFAULT 'pending',note TEXT NOT NULL DEFAULT '',
 revision INTEGER NOT NULL DEFAULT 1,updated INTEGER NOT NULL DEFAULT(unixepoch()),checked_version INTEGER,
 CHECK ((company_id IS NULL)<>(contact_id IS NULL)),UNIQUE(batch_id,company_id), UNIQUE(batch_id,contact_id)
);
CREATE INDEX ops_queue ON ops_members(batch_id,state,id);
CREATE INDEX ops_members_company ON ops_members(company_id,batch_id);
CREATE TABLE ops_responses(
 id TEXT PRIMARY KEY, company_id TEXT NOT NULL,opportunity_id TEXT,title TEXT NOT NULL,decision TEXT NOT NULL,
 reason TEXT NOT NULL,due_at INTEGER,revision INTEGER NOT NULL DEFAULT 1,updated INTEGER NOT NULL DEFAULT(unixepoch())
);
CREATE INDEX ops_tasks ON ops_responses(decision,due_at);
CREATE TABLE ops_blockers(
 opportunity_id TEXT PRIMARY KEY REFERENCES crm_opportunities(id),condition TEXT NOT NULL,scope TEXT NOT NULL,
 required TEXT NOT NULL,basis TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1,op_revision INTEGER NOT NULL,
 updated INTEGER NOT NULL DEFAULT(unixepoch())
);
CREATE TABLE ops_knowledge(
 id TEXT PRIMARY KEY,kind TEXT NOT NULL,product TEXT NOT NULL,condition TEXT NOT NULL,scope TEXT NOT NULL,
 value TEXT NOT NULL,basis TEXT NOT NULL,expires INTEGER,opportunity_id TEXT REFERENCES crm_opportunities(id),
 state TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1,reason TEXT NOT NULL DEFAULT '',updated INTEGER NOT NULL DEFAULT(unixepoch())
);
CREATE INDEX ops_conditions ON ops_knowledge(kind,state,product,condition,scope);

CREATE VIEW ops_decisions AS
 SELECT o.id,o.contact_id,v.owner_id company_id,o.revision,o.input,o.status,o.archived,o.updated_at,
 json_extract(o.input,'$.title') title,json_extract(o.input,'$.product') product,
 json_extract(o.input,'$.occurred_at') occurred,json_extract(o.input,'$.won_at') won_at,
 coalesce((SELECT source FROM ops_attribution a WHERE a.opportunity_id=o.id ORDER BY revision DESC LIMIT 1),json_extract(o.input,'$.source')) channel,
 coalesce((SELECT max(revision) FROM ops_attribution a WHERE a.opportunity_id=o.id),0) source_revision
 FROM crm_opportunities o JOIN opportunity_ownership v ON v.id=o.id WHERE NOT v.blocked;
CREATE VIEW ops_companies AS
 SELECT p.id,p.name,coalesce(json_extract(p.details_json,'$.country_region'),'') country,
 coalesce(json_extract(f.facts,'$.industry'),json_extract(p.details_json,'$.company_type'),'') industry,
 json_patch(json_object('business',coalesce(json_extract(p.details_json,'$.description'),''),
 'products',coalesce(json_extract(p.details_json,'$.main_products'),''),'brand',coalesce(json_extract(p.details_json,'$.brand'),''),
 'markets',coalesce(json_extract(p.details_json,'$.markets'),''),'channels',coalesce(json_extract(p.details_json,'$.sales_channels'),''),
 'cooperation',coalesce(json_extract(p.details_json,'$.cooperation'),'')),coalesce(f.facts,'{}')) facts,
 coalesce(f.last_observed,0) observed,p.revision,
 coalesce((SELECT source FROM ops_attribution a WHERE a.company_id=p.id ORDER BY revision DESC LIMIT 1),
 (SELECT CASE WHEN count(DISTINCT trim(json_extract(o.input,'$.enterprise_source')))=1 THEN max(trim(json_extract(o.input,'$.enterprise_source'))) END
 FROM crm_opportunities o JOIN opportunity_ownership v ON v.id=o.id WHERE v.owner_id=p.id AND NOT v.blocked AND trim(json_extract(o.input,'$.enterprise_source'))<>''),'') first_source,
 coalesce((SELECT max(revision) FROM ops_attribution a WHERE a.company_id=p.id),0) source_revision
 FROM crm_company_profiles p LEFT JOIN ops_profiles f ON f.company_id=p.id;
CREATE VIEW ops_contact_flags AS
 SELECT m.company_id,
 max(EXISTS(SELECT 1 FROM contact_methods a JOIN suppression_list s ON s.normalized=a.normalized OR s.normalized=substr(a.normalized,instr(a.normalized,'@')+1) WHERE a.contact_id=m.contact_id AND a.kind='email')
 OR EXISTS(SELECT 1 FROM inbox_discoveries i WHERE i.contact_id=m.contact_id AND i.classification='unsubscribe' AND i.state='confirmed')) suppressed,
 max(EXISTS(SELECT 1 FROM email_drafts d WHERE d.contact_id=m.contact_id AND d.state='delivery_unknown')) uncertain,
 max(EXISTS(SELECT 1 FROM email_messages e LEFT JOIN imap_sync_state s ON s.account_id=e.account_id AND s.folder='INBOX'
 WHERE e.contact_id=m.contact_id AND (coalesce(s.outcome,'')<>'ok' OR coalesce(s.last_sync,0)<max(e.submitted_at,unixepoch()-86400)))) gap
 FROM crm_company_memberships m JOIN contacts c ON c.id=m.contact_id WHERE c.archived_at IS NULL GROUP BY m.company_id;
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
 CASE WHEN instr(r.diff,'brand')>0 THEN '品牌有变化，调查是否需要 OEM 服务。' ELSE '核对企业变化对合作的影响。' END,r.diff
 FROM ops_research r JOIN ops_profiles f ON r.id=f.research_id WHERE r.state='confirmed' AND r.diff<>'{}'
 UNION ALL
 SELECT 'sample/'||o.id||'/'||o.revision||'/'||d.id,d.company_id,d.id,o.updated_at,'样品反馈','核对测试反馈和下一步。',substr(o.feedback,1,240)
 FROM crm_orders o JOIN opportunity_links l ON l.kind='order' AND l.target=o.id AND l.revision=o.revision JOIN ops_decisions d ON d.id=l.opportunity_id
 WHERE o.kind='sample' AND trim(o.feedback)<>'' AND o.archived_at IS NULL AND d.status NOT IN ('won','lost') AND NOT d.archived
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
 AND NOT EXISTS(SELECT 1 FROM ops_research r WHERE r.company_id=s.company_id AND r.state='conflict')
 AND NOT EXISTS(SELECT 1 FROM ops_decisions d WHERE d.company_id=s.company_id AND EXISTS(
 SELECT 1 FROM json_each(d.input,'$.commitments') j WHERE json_extract(j.value,'$.state')='open' AND json_extract(j.value,'$.due_at')>unixepoch()))
 AND NOT EXISTS(SELECT 1 FROM opportunity_review v WHERE v.id=s.opportunity_id)
 UNION ALL
 SELECT 'risk/'||company_id||'/'||uncertain||gap,company_id,NULL,0,'邮件待核对',
 CASE WHEN uncertain THEN '发送结果未知，禁止盲目重发。' ELSE '收件同步有缺口，不能认定客户没有回复。' END,'','exception' FROM ops_contact_flags WHERE uncertain OR gap
 UNION ALL
 SELECT 'conflict/'||id,company_id,opportunity_id,observed,'调查有冲突','请核对最新调查与已确认资料。',questions,'exception' FROM ops_research WHERE state='conflict'
 )
 SELECT raw.*,coalesce(r.revision,0) revision FROM raw LEFT JOIN ops_responses r ON r.id=raw.id
 WHERE category='exception' OR r.id IS NULL OR (r.decision='later' AND r.due_at<=unixepoch());

CREATE TABLE ops_versions(company_id TEXT PRIMARY KEY,version INTEGER NOT NULL);
CREATE TRIGGER refresh_ops_domains AFTER UPDATE ON app_change_counters
 WHEN NEW.domain IN ('contacts','orders','opportunities','mail','activity')
 BEGIN UPDATE app_change_counters SET revision=revision+1 WHERE domain='operations'; END;
CREATE TRIGGER ops_version_crm_opportunities_INSERT AFTER INSERT ON crm_opportunities
 BEGIN INSERT INTO ops_versions SELECT company_id,1 FROM crm_company_memberships WHERE contact_id=NEW.contact_id ON CONFLICT(company_id) DO UPDATE SET version=version+1; END;
CREATE TRIGGER ops_version_crm_opportunities_UPDATE AFTER UPDATE ON crm_opportunities
 BEGIN INSERT INTO ops_versions SELECT company_id,1 FROM crm_company_memberships WHERE contact_id=NEW.contact_id ON CONFLICT(company_id) DO UPDATE SET version=version+1; END;
CREATE TRIGGER ops_version_crm_company_memberships_INSERT AFTER INSERT ON crm_company_memberships
 BEGIN INSERT INTO ops_versions SELECT company_id,1 FROM crm_company_memberships WHERE contact_id=NEW.contact_id ON CONFLICT(company_id) DO UPDATE SET version=version+1; END;
CREATE TRIGGER ops_version_crm_company_memberships_DELETE AFTER DELETE ON crm_company_memberships
 BEGIN INSERT INTO ops_versions SELECT OLD.company_id,1 WHERE 1 ON CONFLICT(company_id) DO UPDATE SET version=version+1; END;
CREATE TRIGGER ops_version_crm_company_memberships_UPDATE AFTER UPDATE ON crm_company_memberships
 BEGIN INSERT INTO ops_versions SELECT company_id,1 FROM crm_company_memberships WHERE contact_id=NEW.contact_id ON CONFLICT(company_id) DO UPDATE SET version=version+1; END;
CREATE TRIGGER ops_version_crm_company_profiles_UPDATE AFTER UPDATE ON crm_company_profiles
 BEGIN INSERT INTO ops_versions SELECT NEW.id,1 WHERE 1 ON CONFLICT(company_id) DO UPDATE SET version=version+1; END;
CREATE TRIGGER ops_version_contacts_UPDATE AFTER UPDATE ON contacts
 BEGIN INSERT INTO ops_versions SELECT company_id,1 FROM crm_company_memberships WHERE contact_id=NEW.id ON CONFLICT(company_id) DO UPDATE SET version=version+1; END;
CREATE TRIGGER ops_version_activities_INSERT AFTER INSERT ON activities
 BEGIN INSERT INTO ops_versions SELECT company_id,1 FROM crm_company_memberships WHERE contact_id=NEW.contact_id ON CONFLICT(company_id) DO UPDATE SET version=version+1; END;
CREATE TRIGGER ops_version_activities_UPDATE AFTER UPDATE ON activities
 BEGIN INSERT INTO ops_versions SELECT company_id,1 FROM crm_company_memberships WHERE contact_id=NEW.contact_id ON CONFLICT(company_id) DO UPDATE SET version=version+1; END;
CREATE TRIGGER ops_version_crm_orders_UPDATE AFTER UPDATE ON crm_orders
 BEGIN INSERT INTO ops_versions SELECT company_id,1 FROM crm_company_memberships WHERE contact_id=NEW.contact_id ON CONFLICT(company_id) DO UPDATE SET version=version+1; END;
CREATE TRIGGER ops_version_crm_orders_INSERT AFTER INSERT ON crm_orders
 BEGIN INSERT INTO ops_versions SELECT company_id,1 FROM crm_company_memberships WHERE contact_id=NEW.contact_id ON CONFLICT(company_id) DO UPDATE SET version=version+1; END;
CREATE TRIGGER ops_version_ops_research_INSERT AFTER INSERT ON ops_research
 BEGIN INSERT INTO ops_versions SELECT NEW.company_id,1 WHERE 1 ON CONFLICT(company_id) DO UPDATE SET version=version+1; END;
CREATE TRIGGER ops_version_ops_research_UPDATE AFTER UPDATE ON ops_research
 BEGIN INSERT INTO ops_versions SELECT NEW.company_id,1 WHERE 1 ON CONFLICT(company_id) DO UPDATE SET version=version+1; END;

CREATE VIEW ops_work AS SELECT m.*,coalesce(v.version,c.record_revision,0) business_version FROM ops_members m LEFT JOIN ops_versions v ON v.company_id=m.company_id LEFT JOIN contacts c ON c.id=m.contact_id;
