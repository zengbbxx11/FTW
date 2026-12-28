use super::quote;
use super::{audit, id_or_new, page, validation, Actor, Error, Result, PAGE_SIZE};
use ftw_ipc::crm::{Activity, ActivityInput, Result as Reply, SampleActivity};
use futures_util::TryStreamExt;
use sqlx::{sqlite::SqliteRow, QueryBuilder, Row, SqlitePool};

// Resolve only verified same-customer records by primary key. Do not load mail bodies.
pub(super) const ACTIVITY_SELECT: &str = "SELECT a.*, c.display_name AS contact_name,
    CASE WHEN a.source='system' AND a.event_type='email_received' THEN
        (SELECT i.id FROM inbox_messages i WHERE i.id=a.related_message_id AND i.contact_id=a.contact_id
         AND i.message_role='correspondence' AND i.non_customer=0 AND i.match_state IN ('thread','manual'))
    WHEN a.source='system' AND a.event_type='email_sent' THEN
        (SELECT d.id FROM email_messages m JOIN email_outbox_jobs j ON j.id=m.outbox_id
         JOIN email_drafts d ON d.id=j.draft_id
         WHERE m.id=a.related_message_id AND m.contact_id=a.contact_id AND d.contact_id=a.contact_id)
    END AS mail_target_id
    FROM crm_business_activities a JOIN contacts c ON c.id=a.contact_id WHERE ";

pub async fn list(
    pool: &SqlitePool,
    contact: Option<String>,
    event_type: &str,
    offset: u32,
    keyword: Option<String>,
    source: Option<String>,
) -> Result<Reply> {
    let mut query = QueryBuilder::new(ACTIVITY_SELECT);
    query.push("1=1");
    if let Some(contact) = contact {
        query.push(" AND a.contact_id=").push_bind(contact);
    }
    let quotes = event_type == "quote_record";
    if quotes {
        query.push(" AND a.event_type='note' AND a.source IN ('manual','agent') AND a.followup_category=").push_bind(quote::CATEGORY);
    } else if !event_type.is_empty() {
        query.push(" AND a.event_type=").push_bind(event_type);
    }
    if let Some(source) = source {
        if !matches!(source.as_str(), "manual" | "agent" | "system") {
            return Err(Error::Invalid("activity_source"));
        }
        query.push(" AND a.source=").push_bind(source);
    }
    if let Some(keyword) = keyword
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        if keyword.len() > 600 {
            return Err(Error::Invalid("keyword"));
        }
        query
            .push(" AND (instr(lower(c.display_name),lower(")
            .push_bind(keyword)
            .push("))>0 OR instr(lower(a.summary),lower(")
            .push_bind(keyword)
            .push("))>0 OR instr(lower(a.details),lower(")
            .push_bind(keyword)
            .push("))>0 OR instr(lower(a.customer_feedback),lower(")
            .push_bind(keyword)
            .push("))>0 OR instr(lower(a.sample_model),lower(")
            .push_bind(keyword)
            .push("))>0 OR instr(lower(a.sample_batch_ref),lower(")
            .push_bind(keyword)
            .push("))>0)");
    }
    if quotes {
        // Skip damaged legacy payloads before counting the requested page.
        query.push(" ORDER BY a.occurred_at DESC,a.created_at DESC,(SELECT x.rowid FROM activities x WHERE x.id=a.id) DESC");
        let mut stream = query.build().fetch(pool);
        let mut skip = offset;
        let mut rows = Vec::with_capacity(PAGE_SIZE + 1);
        while let Some(row) = stream.try_next().await? {
            if !quote::valid(row.get("details")) {
                continue;
            }
            if skip > 0 {
                skip -= 1;
                continue;
            }
            rows.push(activity(row));
            if rows.len() > PAGE_SIZE {
                break;
            }
        }
        let (rows, has_more) = page(rows);
        return Ok(Reply::Activities { rows, has_more });
    }
    query
        .push(" ORDER BY a.occurred_at DESC,a.id LIMIT ")
        .push_bind((PAGE_SIZE + 1) as i64)
        .push(" OFFSET ")
        .push_bind(i64::from(offset));
    let rows = query.build().map(activity).fetch_all(pool).await?;
    let (rows, has_more) = page(rows);
    Ok(Reply::Activities { rows, has_more })
}

// A customer deep link opens the same page as the unfiltered timeline. Resolve
// rank and page in one read transaction so simultaneous edits cannot split them.
pub async fn locate(pool: &SqlitePool, contact: &str, id: &str) -> Result<Reply> {
    let mut tx = pool.begin().await?;
    let rank: Option<i64> = sqlx::query_scalar(
        "SELECT (SELECT count(*) FROM crm_business_activities a
            WHERE a.contact_id=t.contact_id AND (a.occurred_at>t.occurred_at
               OR (a.occurred_at=t.occurred_at AND a.id<t.id)))
         FROM crm_business_activities t WHERE t.contact_id=? AND t.id=?",
    )
    .bind(contact)
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some(rank) = rank else {
        return Ok(Reply::ActivityPage { rows: vec![], has_more: false, offset: 0 });
    };
    let offset = (rank / PAGE_SIZE as i64) * PAGE_SIZE as i64;
    let rows = QueryBuilder::new(ACTIVITY_SELECT)
        .push("a.contact_id=")
        .push_bind(contact)
        .push(" ORDER BY a.occurred_at DESC,a.id LIMIT ")
        .push_bind((PAGE_SIZE + 1) as i64)
        .push(" OFFSET ")
        .push_bind(offset)
        .build()
        .map(activity)
        .fetch_all(&mut *tx)
        .await?;
    tx.commit().await?;
    let (rows, has_more) = page(rows);
    Ok(Reply::ActivityPage { rows, has_more, offset: offset as u32 })
}

pub async fn get(pool: &SqlitePool, id: &str) -> Result<Reply> {
    let record = QueryBuilder::new(ACTIVITY_SELECT)
        .push("a.id=")
        .push_bind(id)
        .build()
        .map(activity)
        .fetch_optional(pool)
        .await?
        .ok_or(Error::NotFound)?;
    Ok(Reply::Activities {
        rows: vec![record],
        has_more: false,
    })
}

fn activity(row: SqliteRow) -> Activity {
    Activity {
        mail_target_id: row.get("mail_target_id"),
        id: row.get("id"),
        revision: row.get("record_revision"),
        contact_id: row.get("contact_id"),
        contact_name: row.get("contact_name"),
        event_type: row.get("event_type"),
        occurred_at: row.get("occurred_at"),
        summary: row.get("summary"),
        details: row.get("details"),
        channel: row.get("channel"),
        followup_category: row.get("followup_category"),
        customer_feedback: row.get("customer_feedback"),
        counts_as_contact: Some(row.get("is_contact")),
        contact_basis: match (row.get::<&str,_>("event_type"),row.get::<Option<bool>,_>("counts_as_contact")) {
            ("email_received",_)=>"inbox_verification",("email_sent",None)=>"system_mail",(_,None)=>"legacy_rule",(_,Some(true))=>"communication",_=>"internal"
        }.into(),
        source: row.get("source"),
        sample: {
            let model: String = row.get("sample_model");
            let quantity: Option<u32> = row.get("sample_quantity");
            let batch_ref: String = row.get("sample_batch_ref");
            let progress: String = row.get("sample_progress");
            if model.is_empty() && quantity.is_none() && batch_ref.is_empty() && progress.is_empty()
            {
                None
            } else {
                Some(SampleActivity {
                    model,
                    quantity,
                    batch_ref: (!batch_ref.is_empty()).then_some(batch_ref),
                    progress: (!progress.is_empty()).then_some(progress),
                })
            }
        },
    }
}

pub async fn save(
    pool: &SqlitePool,
    id: Option<String>,
    input: ActivityInput,
    actor: Actor<'_>,
) -> Result<Reply> {
    save_guarded(pool, id, input, actor, None).await
}

pub(super) async fn save_guarded(
    pool: &SqlitePool,
    id: Option<String>,
    mut input: ActivityInput,
    actor: Actor<'_>,
    expected_revision: Option<i64>,
) -> Result<Reply> {
    quote::prepare(&mut input)?;
    validation::activity(&mut input)?;
    let (id, inserting) = id_or_new(id)?;
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    let archived: Option<i64> = sqlx::query_scalar("SELECT archived_at FROM contacts WHERE id=?")
        .bind(&input.contact_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(Error::NotFound)?;
    if archived.is_some() {
        return Err(Error::ReadOnly);
    }

    if !inserting {
        let (owner, source, revision, category): (String, String, i64, String) = sqlx::query_as(
            "SELECT contact_id,source,record_revision,followup_category FROM activities WHERE id=?",
        )
        .bind(&id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(Error::NotFound)?;
        if owner != input.contact_id || source == "system" {
            return Err(Error::ReadOnly);
        }
        if (category == quote::CATEGORY) != (input.followup_category == quote::CATEGORY)
            || (category == quote::CATEGORY && expected_revision.is_none())
        {
            return Err(Error::Invalid("quote_edit"));
        }
        if expected_revision.is_some_and(|expected| expected != revision) {
            return Err(Error::Conflict(revision));
        }
    }
    if actor.source.as_str() == "agent" && feedback_is_status(&input.customer_feedback) {
        return Err(Error::Invalid("customer_feedback"));
    }
    let has_sample = input.sample.is_some();
    let relationship_activity = (
        input.contact_id.clone(),
        input.event_type.clone(),
        input.occurred_at,
    );
    let sample = input.sample.unwrap_or_default();
    let change = sqlx::query(
        "INSERT INTO activities(id,contact_id,event_type,occurred_at,summary,details,source,actor_id,agent_run_id,channel,followup_category,customer_feedback,counts_as_contact,sample_model,sample_quantity,sample_batch_ref,sample_progress)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,COALESCE(?16,''),COALESCE(?17,''))
         ON CONFLICT(id) DO UPDATE SET event_type=excluded.event_type,occurred_at=excluded.occurred_at,
           summary=excluded.summary, details=excluded.details,channel=excluded.channel, followup_category=excluded.followup_category,
           customer_feedback=excluded.customer_feedback, counts_as_contact=COALESCE(excluded.counts_as_contact,activities.counts_as_contact),
           sample_model=CASE WHEN excluded.event_type<>'sample' OR ?18 THEN excluded.sample_model ELSE activities.sample_model END,
           sample_quantity=CASE WHEN excluded.event_type<>'sample' OR ?18 THEN excluded.sample_quantity ELSE activities.sample_quantity END,
           sample_batch_ref=CASE WHEN excluded.event_type<>'sample' THEN '' ELSE COALESCE(?16,activities.sample_batch_ref) END,
           sample_progress=CASE WHEN excluded.event_type<>'sample' THEN '' ELSE COALESCE(?17,activities.sample_progress) END,
           updated_at=unixepoch(),record_revision=activities.record_revision+1
         WHERE (activities.event_type,activities.occurred_at,activities.summary,activities.details,
           activities.channel,activities.followup_category,activities.customer_feedback,activities.counts_as_contact)
         IS NOT (excluded.event_type,excluded.occurred_at,excluded.summary,excluded.details,excluded.channel,
           excluded.followup_category,excluded.customer_feedback,coalesce(excluded.counts_as_contact,activities.counts_as_contact))
         OR ((excluded.event_type<>'sample' OR ?18) AND
           (activities.sample_model,activities.sample_quantity) IS NOT (excluded.sample_model,excluded.sample_quantity))
         OR activities.sample_batch_ref IS NOT CASE WHEN excluded.event_type<>'sample' THEN '' ELSE coalesce(?16,activities.sample_batch_ref) END
         OR activities.sample_progress IS NOT CASE WHEN excluded.event_type<>'sample' THEN '' ELSE coalesce(?17,activities.sample_progress) END",
    ).bind(&id).bind(input.contact_id).bind(input.event_type).bind(input.occurred_at)
        .bind(input.summary).bind(input.details).bind(actor.source.as_str()).bind(actor.id)
        .bind(actor.agent_run_id)
    .bind(input.channel)
    .bind(input.followup_category)
    .bind(input.customer_feedback).bind(input.counts_as_contact)
    .bind(sample.model).bind(sample.quantity).bind(sample.batch_ref).bind(sample.progress).bind(has_sample).execute(&mut *tx).await?;
    if change.rows_affected() == 0 {
        tx.commit().await?;
        if actor.source.as_str()=="agent" {
            if let Some(revision)=expected_revision { return Ok(Reply::NoChange{id,revision}); }
        }
        return Ok(Reply::Saved { id });
    }
    let counts_as_contact: Option<bool> =
        sqlx::query_scalar("SELECT counts_as_contact FROM activities WHERE id=?")
            .bind(&id)
            .fetch_one(&mut *tx)
            .await?;
    super::relationship::record_human_activity(
        &mut tx,
        actor,
        &relationship_activity.0,
        &id,
        &relationship_activity.1,
        relationship_activity.2,
        counts_as_contact,
    )
    .await?;
    audit(
        &mut tx,
        actor,
        "activity",
        &id,
        if inserting { "create" } else { "update" },
    )
    .await?;
    tx.commit().await?;
    Ok(Reply::Saved { id })
}

fn feedback_is_status(value: &str) -> bool {
    let value = value.trim_end_matches(['。', '.', '！', '!']).trim();
    let opening = value.split(['；', ';', '。', '\n']).next().unwrap_or("").trim();
    matches!(opening, "无新增客户反馈" | "无新增反馈" | "客户暂无新回复" | "暂无客户反馈")
        || matches!(value, "无回复" | "暂未回复" | "客户未回复" | "客户暂未回复" | "客户尚未回复"
            | "暂无回复" | "等待客户回复" | "平台显示未读" | "已读未回" | "未读")
        || value.eq_ignore_ascii_case("no response")
        || value.eq_ignore_ascii_case("no reply")
}

#[test]
fn only_unambiguous_status_placeholders_are_rejected() {
    for text in ["无回复", "无新增客户反馈；我方已发资料", "No reply.", "客户暂无新回复；已催促"] {
        assert!(feedback_is_status(text));
    }
    for text in ["", "客户称货代尚未回复", "客户要求提供报价", "客户反馈设备无回复。"] {
        assert!(!feedback_is_status(text));
    }
}
