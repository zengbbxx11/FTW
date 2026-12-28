use super::*;
use serde_json::{json, Value};

pub(super) async fn briefs(db: &mut Db, query: BriefQuery, epoch: String) -> Result<Reply> {
    let ids = &query.contact_ids;
    if query.invalid_field() || query.fields.len() > 64
        || query.sections.len() > 6
        || !(1..=20).contains(&ids.len())
        || ids.iter().collect::<HashSet<_>>().len() != ids.len()
        || ids.iter().any(|id| id.trim().is_empty() || id.len() > 128)
        || query.known_versions.keys().any(|id| !ids.contains(id))
    {
        return invalid();
    }
    let selected = |s| query.sections.is_empty() || query.sections.contains(&s);
    let mut rows = Vec::with_capacity(ids.len());
    // Read every section from the same transaction. Hash only the requested projection.
    let data=sqlx::query("WITH wanted AS (SELECT key,value FROM json_each(?1)),
        plans AS MATERIALIZED (SELECT t.*,w.value viewer FROM ops_tracking t JOIN wanted w ON w.value=t.contact_id OR EXISTS(SELECT 1 FROM opportunity_members z WHERE z.opportunity_id=t.opportunity_id AND z.contact_id=w.value)
          WHERE (subject<>'contact' OR revision>0) AND ?2),
        active AS (
        SELECT m.contact_id member,o.*,row_number() OVER(PARTITION BY m.contact_id ORDER BY o.next_due IS NULL,o.next_due,o.updated_at DESC,o.id) pos,
        count(*) OVER(PARTITION BY m.contact_id) n FROM opportunity_members m JOIN crm_opportunities o ON o.id=m.opportunity_id
        JOIN opportunity_ownership v ON v.id=o.id JOIN wanted w ON w.value=m.contact_id
        WHERE NOT v.blocked AND NOT o.archived AND o.status NOT IN ('pending','paused','won','lost'))
        SELECT w.value target,p.id,
        json_object('number',p.search_id,'channel',m.channel,'first_contact_channel',m.first_contact_channel,
        'market_warning',m.market_warning,'company_linked',m.company_id IS NOT NULL,
        'latest_contact',json((SELECT json_object('id',a.id,'at',a.occurred_at,'summary',substr(a.summary,1,240),'source',a.source)
          FROM opportunity_activities a WHERE a.contact_id=p.id AND a.is_contact ORDER BY a.occurred_at DESC,a.id DESC LIMIT 1)),
        'next_review',(SELECT min(review_on) FROM plans WHERE viewer=p.id AND action_state IN ('scheduled','check_due')),
        'subjects',(SELECT json_group_array(json_object('subject',subject,'owner_contact_id',contact_id,'target',target,'target_version',target_version,
          'revision',revision,'type',kind,'status',status,'product',product,'shipping',shipping,'settlement',settlement,
          'opportunity_id',opportunity_id,'decision_revision',decision_revision,'feedback',substr(feedback,1,240),'waiting',waiting,
          'action_state',action_state,'review_status',review_status,'phase',phase,'paid_samples',num_paid,'first_paid',first_paid,'observation',substr(observation,1,240),
          'review_on',review_on,'next_action',substr(recommended,1,260)))
          FROM (SELECT * FROM plans WHERE viewer=p.id ORDER BY CASE action_state WHEN 'verify_link' THEN 0 WHEN 'check_due' THEN 1 WHEN 'scheduled' THEN 2 ELSE 3 END,review_on,target LIMIT 6)),
        'changes',(SELECT json_group_array(json_object('decision',opportunity_id,'type',kind,'target',target,'linked',linked_version,'current',current_version,'reason',reason))
        FROM (SELECT l.* FROM ops_link_changes l JOIN opportunity_members u USING(opportunity_id)
        JOIN crm_opportunities d ON d.id=l.opportunity_id JOIN opportunity_ownership v ON v.id=d.id
        WHERE u.contact_id=p.id AND NOT v.blocked AND NOT d.archived ORDER BY l.opportunity_id,l.target LIMIT 6))) current,

        json_object('name',p.display_name,'stage',p.stage,'company_id',p.company_id,'company',p.company_name,
        'country',p.country_region,'manual_star',c.is_priority,'level',c.customer_level,'tier',p.tier,'revision',c.record_revision,
        'need',substr(c.main_need,1,300),'need_truncated',length(c.main_need)>300) profile,
        json_object('paid_samples',p.paid,'payment_unverified',p.unclear,
        'confirmed_bulk_orders',(SELECT count(*) FROM crm_orders r WHERE r.contact_id=p.id AND r.archived_at IS NULL AND r.kind='bulk' AND r.status IN ('confirmed','production','quality','shipping','completed')),
        'won_decisions',(SELECT count(*) FROM ops_decisions d JOIN opportunity_members m ON m.opportunity_id=d.id WHERE m.contact_id=p.id AND d.status='won'),
        'active_decisions',coalesce(o.n,0),'focus_id',o.id,'revision',o.revision,'title',json_extract(o.input,'$.title'),'progress',substr(json_extract(o.input,'$.progress'),1,240),
        'next_step',substr(json_extract(o.input,'$.next_step'),1,240),'next_due',o.next_due,
        'commitments',(SELECT json_group_array(json_object('party',json_extract(j.value,'$.party'),'due_at',json_extract(j.value,'$.due_at'),'text',substr(json_extract(j.value,'$.text'),1,180))) FROM
         (SELECT value FROM json_each(o.input,'$.commitments') WHERE json_extract(value,'$.state')='open' ORDER BY json_extract(value,'$.due_at') IS NULL,json_extract(value,'$.due_at'),key LIMIT 3) j),
        'open_commitment_count',(SELECT count(*) FROM json_each(o.input,'$.commitments') WHERE json_extract(value,'$.state')='open')) sales,
        json_object('last_contact_at',dates.effective_last,'latest_record',json((SELECT json_object('id',a.id,'summary',substr(a.summary,1,180),'source',a.source,'counts_as_contact',a.is_contact,'occurred_at',a.occurred_at) FROM opportunity_activities a WHERE a.contact_id=p.id ORDER BY a.occurred_at DESC,a.id DESC LIMIT 1))) activity,
        json_object('outreach',mail.mail_status,'general',CASE WHEN m.invalid_address AND mail.general_mail_status='ok' THEN 'invalid_address' ELSE mail.general_mail_status END,
        'invalid_address',m.invalid_address,'stale_inbox',m.stale_inbox,
        'last_inbox_sync',(SELECT min(s.last_sync) FROM email_messages e LEFT JOIN imap_sync_state s ON e.account_id=s.account_id AND s.folder='INBOX' WHERE e.contact_id=p.id),
        'address_issue',(SELECT reason FROM ops_address_issues i WHERE i.contact_id=p.id),
        'address_evidence',(SELECT group_concat(DISTINCT evidence) FROM ops_invalid_addresses i WHERE i.contact_id=p.id),'sync_outcome',mail.sync_outcome,'sync_at',mail.sync_at,'unmatched',mail.has_unmatched_reply,'unclassified',mail.has_unclassified) mail,
        json_object('review_count',(SELECT count(*) FROM opportunity_review v JOIN opportunity_members m ON v.id=m.opportunity_id JOIN crm_opportunities d ON d.id=v.id WHERE m.contact_id=p.id AND NOT d.archived),
        'due_reviews',(SELECT count(*) FROM plans WHERE viewer=p.id AND action_state='check_due'),
        'overdue_reviews',(SELECT count(*) FROM plans WHERE viewer=p.id AND review_status='overdue'),
        'scheduled_reviews',(SELECT count(*) FROM plans WHERE viewer=p.id AND action_state='scheduled'),
        'trials',(SELECT json_group_array(json_object('order_id',id,'owner_contact_id',contact_id,'product',product,'opportunity_id',opportunity_id,
        'paid_samples',num_paid,'first_paid',first_paid,'review_status',review_status,
        'previous_plan',CASE WHEN queue_state IN ('verify_link','plan_needed') AND check_revision IS NOT NULL
          THEN json_object('phase',last_phase,'waiting',last_waiting,'review_on',last_review,'next_action',substr(last_action,1,180)) END,'state',queue_state,'decision_revision',decision_revision,'check_revision',coalesce(check_revision,0),'phase',phase,'waiting',waiting,'review_on',review_on,'next_action',CASE WHEN queue_state='verify_link' THEN '先核对原件变化，原计划暂不执行' WHEN queue_state='plan_needed' AND check_revision IS NOT NULL THEN '商机已有更新，核对后重新登记跟进计划' ELSE substr(next_action,1,180) END,'feedback',substr(feedback,1,180))) FROM
        (SELECT * FROM ops_trial_queue t WHERE t.contact_id=p.id OR EXISTS(SELECT 1 FROM opportunity_members m WHERE m.opportunity_id=t.opportunity_id AND m.contact_id=p.id) ORDER BY CASE queue_state WHEN 'check_due' THEN 0 WHEN 'verify_link' THEN 1 WHEN 'plan_needed' THEN 2 ELSE 3 END,review_on IS NULL,review_on,id LIMIT 6) tr),
        'assignments',(SELECT json_group_array(json_object('id',id,'revision',revision,'title',title,'state',state,'owner',owner,'subject_kind',subject_kind,'subject_id',subject_id,'unresolved',substr(unresolved,1,180),'next_action',substr(next_action,1,180))) FROM
        (SELECT * FROM ops_assignments WHERE state<>'done' AND ((subject_kind='contact' AND subject_id=p.id) OR (subject_kind='opportunity' AND EXISTS(
         SELECT 1 FROM opportunity_members m JOIN opportunity_ownership v ON v.id=m.opportunity_id WHERE NOT v.blocked AND m.contact_id=p.id AND m.opportunity_id=ops_assignments.subject_id))
         OR (subject_kind='company' AND subject_id=p.company_id)) ORDER BY (state='available') DESC,updated DESC,id LIMIT 6))) work
        FROM wanted w LEFT JOIN ops_priorities p ON p.id=w.value LEFT JOIN contacts c ON c.id=p.id
        LEFT JOIN ops_market m ON m.id=p.id LEFT JOIN active o ON o.member=p.id AND o.pos=1 LEFT JOIN crm_contact_dates dates ON dates.id=p.id
        LEFT JOIN mail_contact_outreach mail ON mail.contact_id=p.id ORDER BY w.key")
        .bind(super::json(ids)?).bind(selected(BriefSection::Current) || selected(BriefSection::Work)).fetch_all(db).await?;
    for row in data {
        let contact_id: String = row.get("target");
        if row.get::<Option<String>, _>("id").is_none() {
            rows.push(Brief {
                contact_id,
                version: String::new(),
                status: "not_found_or_inactive".into(),
                facts: None,
            });
            continue;
        }
        let mut facts = json!({});
        for (name, section) in [
            ("profile", BriefSection::Profile),
            ("sales", BriefSection::Sales),
            ("activity", BriefSection::Activity),
            ("mail", BriefSection::Mail),
            ("work", BriefSection::Work),
            ("current",BriefSection::Current),
        ] {
            if selected(section) {
                let mut content: Value = serde_json::from_str(row.get(name))
                    .map_err(|_| Error::Invalid("brief_record"))?;
                if section == BriefSection::Work || section==BriefSection::Current {
                    for k in if section==BriefSection::Work {["trials", "assignments"]} else {["subjects","changes"]} {
                        if let Some(arr) = content[k].as_array_mut() {
                            let more = arr.len() > 5;
                            arr.truncate(5);
                            content[format!("{k}_has_more")] = json!(more);
                        }
                    }
                }
                facts[name] = content;
            }
        }
        if !query.fields.is_empty() {
            let mut projection = json!({});
            for path in &query.fields {
                let (section, key) = path.split_once('.').ok_or(Error::Invalid("brief_field"))?;
                let value = facts[section]
                    .get(key)
                    .ok_or(Error::Invalid("brief_field"))?;
                projection[section][key] = value.clone();
                let qualifier = match key {
                    "subjects"=>Some("subjects_has_more"),"changes"=>Some("changes_has_more"),
                    "trials" => Some("trials_has_more"),
                    "assignments" => Some("assignments_has_more"),
                    "commitments" => Some("open_commitment_count"),
                    "need" => Some("need_truncated"),
                    _ => None,
                };
                if let Some(q) = qualifier {
                    projection[section][q] = facts[section][q].clone()
                }
            }
            facts = projection;
        }
        let version = format!(
            "{:x}",
            Sha256::digest(super::json(&(&epoch, &contact_id, &facts))?)
        );
        let same = query.known_versions.get(&contact_id) == Some(&version);
        rows.push(Brief {
            contact_id,
            version,
            status: if same { "unchanged" } else { "current" }.into(),
            facts: (!same).then_some(facts),
        });
    }
    Ok(Reply::Briefs { rows, epoch })
}

pub(super) async fn coordinate(
    db: &mut Db,
    change: Change,
    rev: i64,
    client: &str,
    manual: bool,
) -> Result<Saved> {
    use Coordination::*;
    let Change::Coordinate {
        id,
        subject_kind,
        subject_id,
        title,
        action,
        completed,
        unresolved,
        next_action,
    } = change
    else {
        return invalid();
    };
    let label = if manual { "FTW" } else { client.trim() };
    required(label)?;
    required(&title)?;
    required(&subject_id)?;
    if !manual && label.eq_ignore_ascii_case("FTW")
        || label.chars().any(char::is_control)
        || title.len() > 240
        || [&completed, &unresolved, &next_action]
            .iter()
            .any(|s| s.len() > 2000)
    {
        return invalid();
    }
    let (kind,lookup)=match subject_kind{
        Subject::Contact=>("contact","SELECT id FROM contacts WHERE id=? AND archived_at IS NULL AND merged_into IS NULL"),
        Subject::Company=>("company","SELECT id FROM crm_company_profiles WHERE id=?"),
        Subject::Opportunity=>("opportunity","SELECT o.id FROM crm_opportunities o JOIN opportunity_ownership v USING(id) WHERE o.id=? AND NOT v.blocked AND NOT o.archived"),
        Subject::Batch=>("batch","SELECT id FROM ops_batches WHERE id=?"),
    };
    let target = if action == Start {
        if id.is_some() || rev != 0 {
            return invalid();
        }
        one(db, lookup, &subject_id).await?;
        if sqlx::query_scalar::<_,bool>("SELECT EXISTS(SELECT 1 FROM ops_assignments WHERE subject_kind=? AND subject_id=? AND lower(trim(title))=lower(trim(?)) AND state<>'done')").bind(kind).bind(&subject_id).bind(&title).fetch_one(&mut *db).await?{return Err(Error::Invalid("assignment_in_progress"))}
        new_id()
    } else {
        let id = id.ok_or(Error::Invalid("assignment_id"))?;
        let old = one(db, "SELECT * FROM ops_assignments WHERE id=?", &id).await?;
        version(rev, old.get("revision"))?;
        let state = old.get::<&str, _>("state");
        if old.get::<&str, _>("subject_kind") != kind
            || old.get::<&str, _>("subject_id") != subject_id
            || old.get::<&str, _>("title") != title
            || state == "done"
            || action == Claim && state != "available"
            || action != Claim && state != "working"
        {
            return invalid();
        }
        if !manual && action != Claim && old.get::<&str, _>("owner") != label {
            return Err(Error::Invalid("assignment_owner"));
        }
        if action == Claim {
            one(db, lookup, &subject_id).await?;
            if old.get::<&str, _>("completed") != completed
                || old.get::<&str, _>("unresolved") != unresolved
                || old.get::<&str, _>("next_action") != next_action
            {
                return Err(Error::Invalid("preserve_handoff"));
            }
        }
        if action == Progress
            && old.get::<&str, _>("completed") == completed
            && old.get::<&str, _>("unresolved") == unresolved
            && old.get::<&str, _>("next_action") == next_action
        {
            return Err(Error::Invalid("assignment_unchanged"));
        }
        id
    };
    let state = match action {
        Finish => {
            required(&completed)?;
            if !next_action.is_empty() || !unresolved.is_empty() {
                return invalid();
            }
            "done"
        }
        Release => "available",
        _ => "working",
    };
    if action != Finish {
        required(&next_action)?
    }
    sqlx::query("INSERT INTO ops_assignments(id,subject_kind,subject_id,title,owner,state,completed,unresolved,next_action,revision)
    VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET owner=excluded.owner,state=excluded.state,completed=excluded.completed,unresolved=excluded.unresolved,next_action=excluded.next_action,revision=excluded.revision,updated=unixepoch()")
    .bind(&target).bind(kind).bind(&subject_id).bind(&title).bind(label).bind(state).bind(&completed).bind(&unresolved).bind(&next_action).bind(rev+1).execute(&mut *db).await?;
    sqlx::query("INSERT INTO ops_assignment_history SELECT id,revision,owner,state,completed,unresolved,next_action FROM ops_assignments WHERE id=?").bind(&target).execute(db).await?;
    Ok((target, rev + 1, 1, "coordinate", title))
}
