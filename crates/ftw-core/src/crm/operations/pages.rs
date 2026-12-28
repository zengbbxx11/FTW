use super::*;
fn select(s: Section) -> &'static str {
    match s{
 Section::Tracking=>"SELECT subject||'/'||target,revision,'#'||search_id||' · '||display_name||CASE WHEN subject='contact' THEN '' ELSE ' · '||topic END,action_state,recorded,company_id,opportunity_id,
 recommended,observation,json_object('subject',subject,'target',target,'plan_recorded',revision>0,'target_version',target_version,'person',contact_id,
 'country',country_region,'product',product,'stage_code',status,'settlement',settlement,'shipping',shipping,'feedback',CASE WHEN kind='sample' THEN feedback END,'progress',CASE WHEN kind='decision' THEN feedback END,
 'waiting',waiting,'phase',phase,'review_on',review_on,'review_status',review_status,'paid_samples',num_paid,'first_paid',first_paid,'decision_revision',decision_revision,'queue_state',queue_state,'conflict',conflict,
 'previous_plan',CASE WHEN action_state IN ('verify_link','plan_needed') THEN coalesce(previous_trial_action,nullif(planned,'')) END)
 FROM ops_tracking WHERE (?1='' OR contact_id=?1 OR EXISTS(SELECT 1 FROM opportunity_members m WHERE m.contact_id=?1 AND m.opportunity_id=ops_tracking.opportunity_id))
 AND (subject<>'contact' OR revision>0 OR ?1<>'')",
 Section::Health=>"WITH checked AS MATERIALIZED (SELECT m.*,a.reason address_issue,a.status delivery_status,
 (SELECT count(*) FROM email_messages e JOIN email_outbox_jobs j ON j.id=e.outbox_id WHERE e.contact_id=m.id AND coalesce(j.business_purpose,nullif(j.purpose,'legacy_unclassified')) IS NULL) unclassified_count
 FROM ops_market m LEFT JOIN ops_address_issues a ON m.invalid_address AND a.contact_id=m.id WHERE ?1='' OR m.id=?1),
 payments AS (SELECT contact_id,count(*) sample_count,CASE WHEN count(*)=1 THEN min(id) END sample_order,
 CASE WHEN count(*)=1 THEN min(title) END sample_title FROM sample_sales WHERE settlement='unverified' GROUP BY contact_id),
 issues AS (SELECT id,'market' reason,market_warning note FROM checked WHERE market_warning<>''
 UNION ALL SELECT id,'address',CASE address_issue
 WHEN 'mailbox_full' THEN '邮箱已满，暂缓发信。不能据此判定地址无效'
 WHEN 'recipient_not_found' THEN '收件方报告找不到该收件人，需核实地址'
 WHEN 'address_rejected' THEN '收件方拒收该地址，具体原因待核实'
 WHEN 'invalid_label' THEN '当前地址有无效标记，请核实原始依据'
 ELSE '邮箱异常，请逐个核对退信和地址标记' END FROM checked WHERE invalid_address
 UNION ALL SELECT id,'unlinked',CASE WHEN trim(company_name)='' THEN '未登记企业主体，保留独立联系人' ELSE '有公司名称，尚未关联企业档案' END FROM checked WHERE company_id IS NULL
 UNION ALL SELECT id,'unclassified',unclassified_count||' 封历史邮件用途待分类，请核对原件和此前往来' FROM checked WHERE unclassified_count>0
 UNION ALL SELECT id,'sync_gap','收件同步存在缺口，未核实最新回复' FROM checked WHERE stale_inbox
 UNION ALL SELECT m.id,'source','原企业来源为 '||x.recorded||'，当前联系人来源为 '||x.suggested||'。原始归因保留，待核实后纳入渠道统计' FROM checked m JOIN ops_source_conflicts x ON x.company_id=m.company_id
 UNION ALL SELECT contact_id,'payment',coalesce(nullif(sample_title,''),sample_count||' 张样品单')||' · 收款待核实，订单金额不能代替实收' FROM payments
 UNION ALL SELECT DISTINCT contact_id,'changed','商机原件或跟进计划已变化，请查跟进复盘' FROM ops_tracking WHERE action_state='verify_link')
 SELECT m.id||'/'||reason,m.record_revision,'#'||search_id||' · '||display_name,reason,0,company_id,NULL,note,company_name,
 json_object('person',m.id,'country',country,'channel_group',channel,'first_channel',first_contact_channel,'source_original',raw_source,
 'address_issue',CASE WHEN reason='address' THEN address_issue END,'delivery_status',CASE WHEN reason='address' THEN delivery_status END,
 'unclassified_count',CASE WHEN reason='unclassified' THEN unclassified_count END,'sample_count',p.sample_count,'sample_order',p.sample_order)
 FROM issues JOIN checked m USING(id) LEFT JOIN payments p ON reason='payment' AND p.contact_id=m.id",
 Section::Channels=>"SELECT json_array(channel,country),0,channel||' · '||coalesce(nullif(country,''),'国家待核实'),'channel',0,NULL,NULL,
 '按在用联系人统计；来源归类保留调查原文，国家疑点须先核实','',
 json_object('country',country,'people',count(*),'linked',count(m.company_id),'enterprises',count(DISTINCT m.company_id),
 'market_issues',sum(market_warning<>''),'blocked_email',sum(invalid_address),'paid_people',sum(p.paid>0),'bulk_people',sum(tier='P0'),
 'responded',sum(o.last_reply_at IS NOT NULL),'unsynced',sum(stale_inbox))
 FROM ops_market m JOIN ops_priorities p USING(id) JOIN mail_contact_outreach o ON o.contact_id=m.id WHERE ?1='' GROUP BY channel,country",
 Section::Cohorts=>"WITH scoped AS (
 SELECT b.id,m.contact_id FROM ops_batches b JOIN ops_members m ON b.id=m.batch_id WHERE m.contact_id IS NOT NULL
 UNION SELECT m.batch_id,c.contact_id FROM ops_members m JOIN crm_company_memberships c ON c.company_id=m.company_id)
 SELECT b.id,b.revision,b.title,b.mode,b.created,NULL,NULL,b.channel,b.strategy,
 json_object('country',b.country,'industry',b.industry,'people',count(p.id),'linked',count(p.company_id),'enterprises',count(DISTINCT p.company_id),
 'paid_people',count(*) FILTER(WHERE p.paid>0),'bulk_people',count(*) FILTER(WHERE p.tier='P0'),
 'responded',count(o.last_reply_at),'blocked_email',coalesce(sum(m.invalid_address),0),'market_issues',coalesce(sum(m.market_warning<>''),0))
 FROM ops_batches b LEFT JOIN scoped s ON b.id=s.id LEFT JOIN ops_priorities p ON p.id=s.contact_id
 LEFT JOIN ops_market m ON m.id=p.id LEFT JOIN mail_contact_outreach o ON o.contact_id=p.id
 WHERE ?1='' OR b.id=?1 GROUP BY b.id
 UNION ALL SELECT 'sent/'||date(first_at,'unixepoch','localtime'),0,date(first_at,'unixepoch','localtime')||' · 首次发信','sent_day',min(first_at),NULL,NULL,
 '按本机首封发信日归组，含用途待分邮件','不代替正式开发批次',
 json_object('people',count(*),'linked',count(m.company_id),'enterprises',count(DISTINCT m.company_id),
 'paid_people',sum(p.paid>0),'bulk_people',sum(p.tier='P0'),'responded',count(o.last_reply_at),
 'blocked_email',sum(m.invalid_address),'market_issues',sum(m.market_warning<>''),'unsynced',sum(m.stale_inbox))
 FROM (SELECT contact_id,min(submitted_at) first_at FROM email_messages GROUP BY contact_id) e
 JOIN ops_priorities p ON p.id=e.contact_id JOIN ops_market m ON m.id=p.id
 JOIN mail_contact_outreach o ON o.contact_id=p.id WHERE ?1='' GROUP BY date(first_at,'unixepoch','localtime')",
 Section::Agenda=>"SELECT id,revision,title,state,at,company_id,opportunity_id,detail,basis,
 CASE WHEN state='task' AND json_extract(fields,'$.origin') IN ('tracking','conversions')
 THEN json_set(fields,'$.date_only',1,'$.review_status',CASE WHEN json_extract(fields,'$.review_on')<date('now','localtime') THEN 'overdue' ELSE 'today' END)
 ELSE fields END FROM ops_daily WHERE (?1='' OR json_extract(fields,'$.person')=?1 OR EXISTS(SELECT 1 FROM opportunity_members m WHERE m.contact_id=?1 AND m.opportunity_id=ops_daily.opportunity_id)
 OR EXISTS(SELECT 1 FROM ops_sync_gaps g WHERE g.account_id=json_extract(fields,'$.account_id') AND g.contact_id=?1)
 OR (opportunity_id IS NULL AND json_extract(fields,'$.person') IS NULL AND EXISTS(SELECT 1 FROM crm_company_memberships m WHERE m.contact_id=?1 AND m.company_id=ops_daily.company_id)))",
 Section::Assignments=>"SELECT a.id,a.revision,a.title,a.state,a.updated,
 CASE a.subject_kind WHEN 'company' THEN a.subject_id WHEN 'contact' THEN cm.company_id WHEN 'opportunity' THEN v.owner_id END,
 CASE WHEN a.subject_kind='opportunity' THEN a.subject_id END,a.completed,a.unresolved,
 json_object('subject_kind',a.subject_kind,'subject_id',a.subject_id,'owner',a.owner,'next_action',a.next_action,
 'person',CASE WHEN a.subject_kind='contact' THEN a.subject_id END,'subject_name',coalesce(c.display_name,p.name,b.title,json_extract(o.input,'$.title')))
 FROM ops_assignments a LEFT JOIN contacts c ON a.subject_kind='contact' AND c.id=a.subject_id
 LEFT JOIN crm_company_memberships cm ON cm.contact_id=c.id
 LEFT JOIN crm_company_profiles p ON a.subject_kind='company' AND p.id=a.subject_id
 LEFT JOIN ops_batches b ON a.subject_kind='batch' AND b.id=a.subject_id
 LEFT JOIN opportunity_ownership v ON a.subject_kind='opportunity' AND v.id=a.subject_id AND NOT v.blocked
 LEFT JOIN crm_opportunities o ON o.id=v.id
 WHERE (?1='' OR c.id=?1
    OR EXISTS(SELECT 1 FROM crm_company_memberships m WHERE m.contact_id=?1 AND m.company_id=p.id)
    OR EXISTS(SELECT 1 FROM opportunity_members m WHERE m.contact_id=?1 AND m.opportunity_id=v.id))
 AND (?12='' OR b.id=?12)",
 Section::Priorities=>"WITH planned AS (
 SELECT v.id viewer,t.contact_id,t.recommended,t.action_state,t.review_on,t.review_status,t.waiting,t.target,t.product,t.phase,
 count(t.queue_state) OVER(PARTITION BY v.id) active_trials,
 row_number() OVER(PARTITION BY v.id ORDER BY CASE t.action_state WHEN 'verify_link' THEN 0 WHEN 'check_due' THEN 1 WHEN 'plan_needed' THEN 2 WHEN 'scheduled' THEN 3 ELSE 4 END,t.review_on,t.target) pos
 FROM ops_tracking t JOIN contacts v ON v.id IN (
   SELECT t.contact_id UNION ALL SELECT m.contact_id FROM opportunity_members m WHERE m.opportunity_id=t.opportunity_id)
 WHERE t.action_state IN ('verify_link','check_due','scheduled','plan_needed','commitment') AND (?1='' OR v.id=?1))
 SELECT id,record_revision,'#'||search_id||' · '||display_name,tier,0,company_id,NULL,
 CASE tier WHEN 'P0' THEN '有批量成交或已确认批量订单' WHEN 'P1' THEN '已有付费样品成交' WHEN 'P2' THEN '已有样品记录，收款待核实'
 WHEN 'P3' THEN '已有需求、报价或试样线索' ELSE '暂无更高优先级的业务依据' END,
 CASE WHEN stage IN ('paused','lost','excluded') THEN '已暂停、流失或不开发，仅供内部核查'
 WHEN action_state IN ('verify_link','commitment','plan_needed') THEN recommended
 WHEN action_state='check_due' THEN '复查已到期 · '||recommended
 WHEN action_state='scheduled' THEN review_on||' 内部复查 · '||recommended
 WHEN tier='P0' THEN '核实履约进展、补货周期及复购需求'
 WHEN tier='P1' THEN '有付费样品历史，当前无在跟的转批量项目'
 WHEN tier='P2' THEN '核实是否收费、实际收款与签收情况'
 WHEN tier='P3' THEN '确认规格、预算及采购时间' ELSE '先核实业务匹配度与往来记录' END,
 json_object('person',id,'company',company_name,'country',country_region,'paid_samples',paid,'active_trials',coalesce(active_trials,0),'unclear',unclear,'phase',phase,'action_state',action_state,'review_on',review_on,'review_status',review_status,'waiting',waiting,'target',target,'product',product,'owner_contact_id',contact_id)
 FROM ops_priorities LEFT JOIN planned ON viewer=id AND pos=1 WHERE (?1='' OR id=?1)",
 Section::Conversions=>"SELECT coalesce(opportunity_id,id),coalesce(check_revision,0),'#'||search_id||' · '||display_name,
 queue_state,coalesce(recorded,0),company_id,opportunity_id,
 CASE WHEN queue_state='verify_link' THEN coalesce((SELECT group_concat(reason,'；') FROM ops_link_changes WHERE opportunity_id=p.opportunity_id),'先核对样品与商机归属及原单版本')
 WHEN queue_state='plan_needed' AND check_revision IS NOT NULL THEN '商机已有更新，核对后重新登记跟进计划'
 ELSE coalesce(nullif(next_action,''),nullif(next_step,''),CASE shipment
 WHEN 'in_transit' THEN '先核对物流和最近沟通，不以旧状态认定尚未收货' WHEN 'failed' THEN '记录问题、改样要求与复测条件'
 WHEN 'passed' THEN '核对批量数量、交期和采购条件' ELSE '核实测试反馈和下一步采购安排' END) END,
 coalesce(observation,''),
 json_object('person',contact_id,'company',company_name,'country',country_region,'sample_order',id,'order_revision',revision,
 'product',product,
 'source',channel,'paid_samples',num_paid,'first_paid',first_paid,'progress',progress,'trial_feedback',feedback,
 'phase',phase,'waiting',waiting,'review_status',review_status,'stage_code',shipment,
 'previous_plan',CASE WHEN queue_state IN ('plan_needed','verify_link') THEN last_action END,
 'review_on',review_on,'shipping',(SELECT group_concat(status,' / ') FROM crm_order_batches b WHERE b.order_id=p.id AND b.status<>'cancelled'),'next_due',next_due,'decision_revision',decision_revision,'next_step',CASE WHEN queue_state<>'verify_link' THEN next_step END)
 FROM ops_trial_queue p WHERE (?1='' OR p.contact_id=?1 OR EXISTS(SELECT 1 FROM opportunity_members m WHERE m.opportunity_id=p.opportunity_id AND m.contact_id=?1))",
 Section::Today=>"SELECT 'today',0,'经营提醒','today',0,NULL,NULL,'','',
 json_object('trial_due',(SELECT count(*) FROM ops_trial_queue WHERE queue_state='check_due'),'trial_open',(SELECT count(*) FROM ops_trial_queue WHERE queue_state IN ('plan_needed','verify_link')),'suggestions',count(*) FILTER(WHERE category='suggestion'),'exceptions',count(*) FILTER(WHERE category='exception' AND id NOT LIKE 'risk/%/01')+(SELECT count(DISTINCT account_id) FROM ops_sync_gaps),
 'task_scope','tasks 仅计建议转入的任务，今日工作总数看 agenda_tasks','agenda_tasks',(SELECT count(*) FROM ops_daily WHERE state='task'),'agenda_exceptions',(SELECT count(*) FROM ops_daily WHERE state='exception'),
 'agenda_suggestions',(SELECT count(*) FROM ops_daily WHERE state='suggestion'),
 'tasks',(SELECT count(*) FROM ops_responses r WHERE decision='task' AND due_at<=CAST(?1 AS INTEGER) AND (r.opportunity_id IS NULL OR EXISTS(SELECT 1 FROM ops_decisions d WHERE d.id=r.opportunity_id AND d.company_id=r.company_id)))) FROM ops_signals",
 Section::Companies=>"SELECT p.id,p.revision,p.name title,'company' state,p.observed at,p.id company_id,NULL opportunity_id,
 p.industry detail,p.country basis,json_patch(p.facts,json_object('industry',p.industry,'first_source',p.report_source,'recorded_source',p.recorded,'suggested_source',p.suggested,'country',p.country,'source_revision',p.source_revision,
 'people',(SELECT count(*) FROM crm_company_memberships m WHERE m.company_id=p.id))) fields FROM ops_report_companies p",
 Section::Research=>"SELECT r.id,r.revision,p.name title,r.state,r.observed at,r.company_id,d.id opportunity_id,
 r.statement detail,r.source basis,json_object('profile_revision',p.revision,'current_facts',p.facts,'changes',r.diff,'facts',r.facts,'judgment',r.judgment,'questions',r.questions,'author',r.author,'note',r.note,'created',r.created) fields
 FROM ops_research r JOIN ops_companies p ON p.id=r.company_id LEFT JOIN ops_decisions d ON d.id=r.opportunity_id AND d.company_id=r.company_id",
 Section::Batches=>"SELECT b.id,b.revision,b.title,b.state,b.created at,NULL company_id,NULL opportunity_id,b.strategy detail,b.reason basis,
 json_object('mode',b.mode,'country',b.country,'industry',b.industry,'channel',b.channel,'executor',b.executor,'note',b.note,'since',b.since,'through',b.through,
 'total',count(m.id),'pending',count(m.id) FILTER(WHERE m.state='pending' AND (m.checked_version=m.business_version OR m.checked_version IS NULL)),'checked',count(m.id) FILTER(WHERE m.state='checked' AND m.checked_version=m.business_version),
 'skipped',count(m.id) FILTER(WHERE m.state='skipped' AND m.checked_version=m.business_version),'review',count(m.id) FILTER(WHERE m.state='review' AND m.checked_version=m.business_version),
 'changed',count(m.id) FILTER(WHERE m.checked_version<>m.business_version)) fields
 FROM ops_batches b LEFT JOIN ops_work m ON m.batch_id=b.id GROUP BY b.id",
 Section::Members=>"SELECT m.id,m.revision,coalesce(p.name,c.display_name) title,
 CASE WHEN m.checked_version<>m.business_version THEN 'changed' ELSE m.state END state,m.updated at,m.company_id,NULL opportunity_id,
 m.note detail,b.title basis,json_object('batch_id',b.id,'contact_id',m.contact_id,'business_version',m.business_version,'previous_state',m.state,'batch_state',b.state,
 'communication',coalesce(nullif(c.first_contact_channel,''),(SELECT group_concat(DISTINCT nullif(t.first_contact_channel,'')) FROM contacts t JOIN crm_company_memberships cm ON cm.contact_id=t.id WHERE cm.company_id=m.company_id))) fields
 FROM ops_work m JOIN ops_batches b ON b.id=m.batch_id LEFT JOIN crm_company_profiles p ON p.id=m.company_id LEFT JOIN contacts c ON c.id=m.contact_id WHERE (?1='' OR b.id=?1)",
 Section::Signals=>"SELECT s.id,s.revision,s.title,s.category state,s.at,s.company_id,s.opportunity_id,s.detail,s.basis,json_object('company',p.name) fields
 FROM ops_signals s JOIN crm_company_profiles p ON p.id=s.company_id WHERE s.id NOT LIKE 'risk/%/01'
 UNION ALL SELECT id,revision,title,state,at,company_id,opportunity_id,detail,basis,fields FROM ops_daily WHERE json_extract(fields,'$.origin')='sync_gap'",
 Section::Tasks=>"SELECT r.id,r.revision,r.title,r.decision state,coalesce(r.due_at,r.updated) at,r.company_id,r.opportunity_id,
 r.reason detail,p.name basis,json_object('updated',r.updated) fields FROM ops_responses r JOIN crm_company_profiles p ON p.id=r.company_id
 WHERE (r.opportunity_id IS NULL OR EXISTS(SELECT 1 FROM ops_decisions d WHERE d.id=r.opportunity_id AND d.company_id=r.company_id))
 AND (?1='' OR r.decision=?1)",
 Section::Cases=>"SELECT d.id,d.revision,d.title,d.status state,coalesce(d.won_at,d.occurred) at,d.company_id,d.id opportunity_id,
 json_extract(d.input,'$.need') detail,coalesce(nullif(json_extract(d.input,'$.decision_basis'),''),json_extract(d.input,'$.reason')) basis,
 json_object('company',(SELECT name FROM crm_company_profiles WHERE id=d.company_id),'product',d.product,'quantity',json_extract(d.input,'$.quantity'),'source',d.channel,'evidence',json_extract(d.input,'$.evidence'),
 'blocker_revision',coalesce(b.revision,0),'blocker_basis',b.basis,'scope',b.scope,'condition',b.condition,'required',b.required) fields
 FROM ops_decisions d LEFT JOIN ops_blockers b ON b.opportunity_id=d.id WHERE d.status IN ('won','lost','paused')",
 Section::Blockers=>"SELECT d.id,b.revision,d.title,CASE WHEN b.op_revision<>d.revision THEN 'changed' ELSE d.status END,b.updated,d.company_id,d.id,b.required,b.basis,
 json_object('product',d.product,'scope',b.scope,'condition',b.condition,'opportunity_revision',d.revision) FROM ops_blockers b JOIN ops_decisions d ON d.id=b.opportunity_id",
 Section::Capabilities|Section::Lessons=>"SELECT k.id,k.revision,k.product title,
 CASE WHEN k.state='confirmed' AND k.expires<unixepoch() THEN 'expired' ELSE k.state END state,k.updated at,d.company_id,k.opportunity_id,
 k.value detail,k.basis,json_object('product',k.product,'condition',k.condition,'scope',k.scope,'expires',k.expires,'reason',k.reason) fields
 FROM ops_knowledge k LEFT JOIN ops_decisions d ON d.id=k.opportunity_id WHERE k.kind=?1 AND (k.opportunity_id IS NULL OR d.id IS NOT NULL)",
 Section::Patterns=>"SELECT product,0,product,'observed',max(updated_at),NULL,NULL,'同产品历史结果，仅供核查','',
 json_object('product',product,'won',sum(status='won'),'lost',sum(status='lost'),'total',count(*))
 FROM ops_decisions WHERE product<>'' AND status IN ('won','lost') AND (?1='' OR company_id=?1) GROUP BY product",
 Section::Handoff=>"SELECT j.id,j.revision,j.action,j.origin,j.at,coalesce(p.id,r.company_id,m.company_id,d.company_id,t.company_id,ac.company_id,ap.id),d.id,j.note,j.client,
 json_object('target',j.target,'affected',j.affected,'request_id',j.request_id,'batch_id',coalesce(m.batch_id,b.id,ab.id),'owner',h.owner,'work_state',h.state,'completed',h.completed,'unresolved',h.unresolved,'next_action',h.next_action,'subject_kind',a.subject_kind,'subject_id',a.subject_id)
 FROM ops_journal j LEFT JOIN ops_assignments a ON a.id=j.target AND j.action='coordinate'
 LEFT JOIN ops_assignment_history h ON h.id=a.id AND h.revision=j.revision
 LEFT JOIN crm_company_memberships ac ON a.subject_kind='contact' AND ac.contact_id=a.subject_id
 LEFT JOIN ops_batches ab ON a.subject_kind='batch' AND ab.id=a.subject_id
 LEFT JOIN crm_company_profiles ap ON a.subject_kind='company' AND ap.id=a.subject_id
 LEFT JOIN ops_research r ON r.id=j.target LEFT JOIN crm_company_profiles p ON p.id=j.target
 LEFT JOIN ops_members m ON m.id=j.target LEFT JOIN ops_batches b ON b.id=j.target LEFT JOIN ops_knowledge k ON k.id=j.target
 LEFT JOIN ops_responses t ON t.id=j.target LEFT JOIN sample_sales ss ON ss.id=j.target AND j.action='sample_date' LEFT JOIN ops_decisions d ON d.id=coalesce(ss.opportunity_id,k.opportunity_id,t.opportunity_id,r.opportunity_id,CASE WHEN a.subject_kind='opportunity' THEN a.subject_id END,j.target)
 AND (r.company_id IS NULL OR r.company_id=d.company_id) AND (t.company_id IS NULL OR t.company_id=d.company_id)
 WHERE (?1='' OR b.id=?1 OR m.batch_id=?1 OR ab.id=?1)
 UNION ALL SELECT h.opportunity_id||'/'||h.revision,h.revision,'opportunity',h.source,h.at,v.owner_id,v.id,
 json_extract(h.input,'$.title'),json_extract(h.input,'$.progress'),json_object('target',v.id,'request_id',h.request_id) FROM opportunity_history h JOIN opportunity_ownership v ON v.id=h.opportunity_id WHERE NOT v.blocked AND ?1='' AND NOT EXISTS(SELECT 1 FROM opportunity_history prev WHERE prev.opportunity_id=h.opportunity_id AND prev.revision=h.revision-1 AND prev.input=h.input)",
 Section::Value=>"SELECT p.id,p.revision,p.name,'value',p.observed,p.id,NULL,
 coalesce(json_extract(p.facts,'$.cooperation'),''),coalesce(json_extract(p.facts,'$.purchasing'),''),
 json_object('industry',p.industry,'country',p.country,'potential',json_extract(p.facts,'$.cooperation'),
 'opportunities',count(d.id),'won',count(d.id) FILTER(WHERE d.status='won'),'lost',count(d.id) FILTER(WHERE d.status='lost'),
 'last_win',max(d.won_at),'replies',(SELECT count(*) FROM inbox_messages i JOIN crm_company_memberships m ON m.contact_id=i.contact_id
 WHERE m.company_id=p.id AND i.kind IN ('message','large_message') AND i.message_role='correspondence' AND i.non_customer=0 AND i.match_state IN ('thread','manual')
 AND NOT EXISTS(SELECT 1 FROM inbox_discoveries x WHERE x.message_id=i.id AND x.state='confirmed' AND x.classification IN ('automatic','bounce','unsubscribe'))),
 'quotes',(SELECT count(*) FROM activities a JOIN crm_company_memberships m ON m.contact_id=a.contact_id WHERE m.company_id=p.id AND a.followup_category='FTW:quote:v1'),
 'samples',(SELECT count(*) FROM crm_orders o JOIN crm_company_memberships m ON m.contact_id=o.contact_id WHERE m.company_id=p.id AND o.kind='sample' AND o.archived_at IS NULL),
 'feedback',(SELECT count(*) FROM crm_orders o JOIN crm_company_memberships m ON m.contact_id=o.contact_id WHERE m.company_id=p.id AND o.kind='sample' AND o.archived_at IS NULL AND trim(o.feedback)<>''),
 'orders',(SELECT count(*) FROM crm_orders o JOIN crm_company_memberships m ON m.contact_id=o.contact_id WHERE m.company_id=p.id AND o.kind='bulk' AND o.archived_at IS NULL AND o.status IN ('confirmed','production','quality','shipping','completed')),
 'next_due',(SELECT min(o.next_due) FROM crm_opportunities o JOIN opportunity_ownership v ON v.id=o.id WHERE v.owner_id=p.id AND NOT v.blocked AND NOT o.archived AND o.status NOT IN ('pending','paused','won','lost'))) \n FROM ops_companies p LEFT JOIN ops_decisions d ON d.company_id=p.id GROUP BY p.id",
 Section::SampleSales|Section::EnterpriseSources|Section::OpportunitySources=>unreachable!()
 }
}
pub(super) fn entry(r: &SqliteRow) -> Result<Entry> {
    let data: serde_json::Value =
        serde_json::from_str(r.get(9)).map_err(|_| Error::Invalid("operations_record"))?;
    let mut fields = Fields::new();
    if let Some(obj) = data.as_object() {
        for (k, v) in obj {
            if !v.is_null() {
                fields.insert(
                    k.clone(),
                    v.as_str()
                        .map(str::to_owned)
                        .unwrap_or_else(|| v.to_string()),
                );
            }
        }
    }
    Ok(Entry {
        id: r.get(0),
        revision: r.get(1),
        title: r.get(2),
        state: r.get(3),
        at: r.get(4),
        company_id: r.get::<Option<String>, _>(5).unwrap_or_default(),
        opportunity_id: r.get::<Option<String>, _>(6).unwrap_or_default(),
        detail: r.get(7),
        basis: r.get(8),
        fields,
    })
}
pub(super) async fn read(
    db: &mut Db,
    s: Section,
    f: Filter,
    offset: u32,
    epoch: String,
) -> Result<Reply> {
    if s.invalid_filter(&f).is_some() {
        return invalid();
    }
    if matches!(s,Section::SampleSales|Section::EnterpriseSources|Section::OpportunitySources) {
        let mut reply=if s==Section::SampleSales {samples::page(db,f,offset,epoch).await?}else{analysis::report(db,s,f,offset,epoch).await?};
        if let Reply::Page{stats:Some(stats),..}=&mut reply {
            let (people,linked,market,unlinked_paid):(i64,i64,i64,i64)=sqlx::query_as("SELECT count(*),count(company_id),count(*) FILTER(WHERE market_warning<>''),(SELECT count(*) FROM sample_sales WHERE settlement='paid' AND company_id IS NULL AND contact_archived IS NULL) FROM ops_market").fetch_one(db).await?;
            stats.global_coverage=Fields::from([("active_contacts".into(),people.to_string()),("linked_contacts".into(),linked.to_string()),("market_review".into(),market.to_string()),("paid_orders_without_company".into(),unlinked_paid.to_string())]);
        }
        return Ok(reply)
    }
    let end = match (s, f.through) {
        (Section::Today, None) => sqlx::query_scalar::<_, i64>("SELECT unixepoch('now','localtime','start of day','+1 day','utc')-1").fetch_one(&mut *db).await?,
        (_, end) => end.unwrap_or(i64::MAX),
    }.to_string();
    let first = match s {
        Section::Tracking | Section::Health | Section::Agenda | Section::Assignments | Section::Priorities | Section::Conversions => &f.contact_id,
        Section::Today => end.as_str(),
        Section::Cohorts | Section::Members | Section::Handoff => f.batch_id.as_str(),
        Section::Tasks => f.state.as_str(),
        Section::Capabilities => "capability",
        Section::Lessons => "lesson",
        Section::Patterns => &f.company_id,
        _ => "",
    };
    let order = match s {
        Section::Tracking => "CASE state WHEN 'check_due' THEN 0 WHEN 'verify_link' THEN 1 WHEN 'payment_check' THEN 2 WHEN 'testing_open' THEN 3 WHEN 'scheduled' THEN 4 ELSE 5 END,json_extract(fields,'$.review_on'),title,id",
        Section::Agenda => "CASE state WHEN 'exception' THEN 0 WHEN 'task' THEN 1 WHEN 'mail' THEN 2 ELSE 3 END,at,id",
        Section::Assignments => "(state='done'),at DESC,id",
        Section::Handoff => "at DESC,revision DESC,id",
        Section::Priorities => "state,title,id",
        Section::Conversions => "CASE state WHEN 'check_due' THEN 0 WHEN 'verify_link' THEN 1 WHEN 'plan_needed' THEN 2 ELSE 3 END,min(coalesce(json_extract(fields,'$.review_on'),'9999-12-31'),coalesce(date(json_extract(fields,'$.next_due'),'unixepoch','localtime'),'9999-12-31')),id",
        Section::Tasks => "at,id",
        Section::Members => "CASE state WHEN 'pending' THEN 0 WHEN 'changed' THEN 1 ELSE 2 END,id",
        Section::Lessons | Section::Capabilities => "(state='confirmed') DESC,at DESC,id",
        Section::Signals => "(state='exception') DESC,at DESC,id",
        _ => "at DESC,id",
    };
    let q=format!("WITH items(id,revision,title,state,at,company_id,opportunity_id,detail,basis,fields) AS ({})
 SELECT *,count(*) OVER() FROM items WHERE (?2='' OR company_id=?2 OR
 (json_extract(fields,'$.origin')='sync_gap' AND EXISTS(SELECT 1 FROM ops_sync_gaps g
 JOIN crm_company_memberships m ON m.contact_id=g.contact_id
 WHERE g.account_id=json_extract(items.fields,'$.account_id') AND m.company_id=?2 AND (?1='' OR m.contact_id=?1)))) AND (?3='' OR state=?3)
 AND (?4='' OR instr(lower(title||' '||detail||' '||basis||' '||fields||' '||id),lower(?4))>0)
 AND (?5='' OR opportunity_id=?5) AND (?6 IS NULL OR at>=?6) AND (?7 IS NULL OR at<=?7)
 AND (?8='' OR json_extract(fields,'$.country')=?8) AND (?9='' OR json_extract(fields,'$.industry')=?9)
 AND (?11='' OR json_extract(fields,'$.product')=?11)
 ORDER BY {order} LIMIT 20 OFFSET ?10",select(s));
    let data = sqlx::query(&q)
        .bind(first)
        .bind(if s == Section::Patterns {
            ""
        } else {
            &f.company_id
        })
        .bind(&f.state)
        .bind(&f.keyword)
        .bind(&f.opportunity_id)
        .bind(f.since)
        .bind(if s == Section::Today { None } else { f.through })
        .bind(&f.country)
        .bind(&f.industry)
        .bind(offset)
        .bind(&f.product);
    let data=if s==Section::Assignments {data.bind(&f.batch_id)} else {data};
    let data=data.fetch_all(&mut *db)
        .await?;
    if data.is_empty() && offset>0 {
        let mut first=Box::pin(read(db,s,f,0,epoch)).await?;
        if let Reply::Page{rows,..}=&mut first {rows.clear()}
        return Ok(first);
    }
    let total = data.first().map_or(0, |r| r.get(10));
    let mut rows: Vec<Entry> = data.iter().map(entry).collect::<Result<_>>()?;
    if s == Section::Value {
        let ids: Vec<_> = rows.iter().map(|e| &e.id).collect();
        let sales = samples::load(db, &Filter::default(), samples::Scope::Companies(&ids)).await?;
        let customers = samples::grouped(&sales, |e| &e.company_id);
        let mut amounts = analysis::company_totals(db, &ids).await?;
        for e in &mut rows {
            if let Some(s) = customers.get(&e.id) {
                samples::enrich(e, s)?;
            }
            if let Some(t) = amounts.remove(&e.id) {
                e.fields.insert("amounts".into(), json(&t.amounts)?);
                e.fields
                    .insert("missing_amounts".into(), t.missing_amounts.to_string());
            }
        }
    }
    Ok(Reply::Page {
        rows,
        total,
        stats: None,
        epoch,
    })
}
