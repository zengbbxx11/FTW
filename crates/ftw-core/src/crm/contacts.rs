use super::{audit, fields, id_or_new, new_id, query, validation, Actor, Error, Result};
use ftw_ipc::crm::{
    ArchiveFilter, Contact, ContactInput, ContactQuery, ContactRow, ContactSort,
    DevelopmentActivity, DevelopmentOverview, DevelopmentRelated, Interest, MailOutreach, Method,
    Result as Reply,
};
use sqlx::{sqlite::SqliteRow, QueryBuilder, Row, SqliteConnection, SqlitePool};
use std::collections::HashMap;

const GENERAL_SYNC_COLUMNS: &str =
    "(SELECT s.outcome FROM (
        SELECT account_id,submitted_at sent_at,id FROM email_messages WHERE contact_id=c.id
        UNION ALL SELECT e.account_id,coalesce(e.header_sent_at,e.sent_at),e.id
          FROM external_sent_recipients x JOIN external_sent_messages e ON e.id=x.sent_id
          WHERE x.contact_id=c.id AND x.purpose IN ('outreach','business') AND e.trusted AND e.local_message_id IS NULL AND NOT x.is_duplicate AND (x.conflict_reviewed OR e.header_id='' OR NOT EXISTS(SELECT 1 FROM external_sent_messages other WHERE other.account_id=e.account_id AND other.header_id=e.header_id AND other.id<>e.id))
    ) latest LEFT JOIN imap_sync_state s ON s.account_id=latest.account_id AND s.folder='INBOX'
    ORDER BY latest.sent_at DESC,latest.id DESC LIMIT 1) general_sync_outcome,
    (SELECT s.last_sync FROM (
        SELECT account_id,submitted_at sent_at,id FROM email_messages WHERE contact_id=c.id
        UNION ALL SELECT e.account_id,coalesce(e.header_sent_at,e.sent_at),e.id
          FROM external_sent_recipients x JOIN external_sent_messages e ON e.id=x.sent_id
          WHERE x.contact_id=c.id AND x.purpose IN ('outreach','business') AND e.trusted AND e.local_message_id IS NULL AND NOT x.is_duplicate AND (x.conflict_reviewed OR e.header_id='' OR NOT EXISTS(SELECT 1 FROM external_sent_messages other WHERE other.account_id=e.account_id AND other.header_id=e.header_id AND other.id<>e.id))
    ) latest LEFT JOIN imap_sync_state s ON s.account_id=latest.account_id AND s.folder='INBOX'
    ORDER BY latest.sent_at DESC,latest.id DESC LIMIT 1) general_sync_at,
    (SELECT reason FROM ops_address_issues v WHERE v.contact_id=c.id) address_issue,
    EXISTS(SELECT 1 FROM ops_invalid_addresses v WHERE v.contact_id=c.id) invalid_address,
    EXISTS(SELECT 1 FROM ops_sync_gaps s WHERE s.contact_id=c.id) stale_inbox";

fn priority_filter() -> String {
    "c.is_priority=1".to_owned()
}

fn sample_filter() -> String {
    format!("(EXISTS(SELECT 1 FROM crm_orders o WHERE o.contact_id=c.id AND o.kind='sample' AND o.archived_at IS NULL AND
      (o.status IN ('planned','in_progress','in_transit','evaluating') OR (o.status NOT IN ('passed','complete','failed') AND EXISTS(SELECT 1 FROM crm_order_batches b WHERE b.order_id=o.id AND b.status IN ('planned','in_transit')))))
      OR (NOT EXISTS(SELECT 1 FROM crm_orders o WHERE o.contact_id=c.id AND o.kind='sample')
          AND {} IN ('planned','in_progress','in_transit','evaluating')))" , state_sql("sample_status"))
}

fn worklist_filter() -> String {
    format!(
        "({} OR (c.stage NOT IN ('paused','lost','excluded') AND (
            c.stage IN ('replied','requirements','quote_sample','negotiation','won')
            OR EXISTS(SELECT 1 FROM crm_orders o WHERE o.contact_id=c.id AND o.kind='sample' AND o.archived_at IS NULL AND o.status<>'not_sent')
            OR (NOT EXISTS(SELECT 1 FROM crm_orders o WHERE o.contact_id=c.id AND o.kind='sample')
                AND {} IN ('planned','in_progress','in_transit','evaluating','passed','complete','failed'))
            OR outreach.worklist_reply_at IS NOT NULL
        )))",
        priority_filter(),
        state_sql("sample_status")
    )
}

const IN_PROGRESS_FILTER: &str =
    "c.stage IN ('contacted','replied','requirements','quote_sample','negotiation')";

pub async fn stats(pool: &SqlitePool) -> Result<Reply> {
    let row = sqlx::query(&format!(
        "SELECT COUNT(*) active,COUNT(*) FILTER(WHERE {}) priority, COUNT(*) FILTER(WHERE {}) sample,
        COUNT(*) FILTER(WHERE {IN_PROGRESS_FILTER}) in_progress,
        COUNT(*) FILTER(WHERE stage='won') won FROM contacts c WHERE archived_at IS NULL",
        priority_filter(), sample_filter()
    )).fetch_one(pool).await?;
    Ok(Reply::CustomerStats {
        active: row.get("active"),
        priority: row.get("priority"),
        sample: row.get("sample"),
        in_progress: row.get("in_progress"),
        won: row.get("won"),
    })
}

pub async fn list(pool: &SqlitePool, filters: ContactQuery, actor: Actor<'_>) -> Result<Reply> {
    query_contacts(pool, filters, actor, false).await
}

pub async fn preview(
    pool: &SqlitePool,
    mut filters: ContactQuery,
    actor: Actor<'_>,
) -> Result<Reply> {
    filters.offset = 0;
    filters.custom_columns.clear();
    query_contacts(pool, filters, actor, true).await
}

async fn query_contacts(
    pool: &SqlitePool,
    filters: ContactQuery,
    actor: Actor<'_>,
    preview: bool,
) -> Result<Reply> {
    let mut query = QueryBuilder::new(format!(
        "SELECT c.id, c.display_name, c.company_name, c.country_region, c.stage, c.customer_level, c.is_priority,
         c.customer_source, c.customer_type, c.first_contact_channel,
         {} sample_status,
         (SELECT count(*) FROM crm_orders o WHERE o.contact_id=c.id AND o.kind='sample') sample_order_count,
         c.archived_at, c.source, dates.effective_last, c.record_revision,
         (SELECT epoch FROM app_change_epoch) data_epoch,
         COALESCE((SELECT product_text FROM customer_interests i WHERE i.contact_id=c.id ORDER BY position LIMIT 1),'') primary_interest,
         (SELECT value FROM contact_methods WHERE contact_id = c.id AND kind = 'email'
            ORDER BY is_primary DESC, position LIMIT 1) AS email,
         (SELECT value FROM contact_methods WHERE contact_id = c.id AND kind = 'phone'
            ORDER BY is_primary DESC, position LIMIT 1) AS phone,
         (SELECT value FROM contact_methods WHERE contact_id = c.id AND kind = 'whatsapp'
            ORDER BY is_primary DESC, position LIMIT 1) AS whatsapp,
         (SELECT value FROM contact_methods WHERE contact_id = c.id AND kind = 'linkedin'
            ORDER BY is_primary DESC, position LIMIT 1) AS linkedin,
         outreach.*, {GENERAL_SYNC_COLUMNS}", display_state_sql("sample_status"),
    ));
    if preview {
        query.push(",COUNT(*) OVER() AS total_matches");
    }
    let page_size = if preview {
        5
    } else {
        query::page_size(&filters)?
    };
    let mut tx = pool.begin().await?;
    let catalog = append_match_conditions(&mut tx, actor, &filters, &mut query).await?;
    let order = match filters.sort {
        ContactSort::Updated => "c.updated_at DESC, c.rowid DESC, c.id",
        ContactSort::Name => "c.display_name COLLATE NOCASE, c.id",
        ContactSort::LastContact => "effective_last DESC, c.updated_at DESC, c.id",
    };
    query.push(" ORDER BY ");
    if let Some(catalog) = catalog.as_ref().filter(|_| !filters.order.is_empty()) {
        query::sorting(&mut query, &filters, catalog)?;
        query.push(",c.id");
    } else {
        query.push(order);
    }
    query
        .push(" LIMIT ")
        .push_bind(page_size + 1)
        .push(" OFFSET ")
        .push_bind(i64::from(filters.offset));
    let results = query.build().fetch_all(&mut *tx).await?;
    tx.commit().await?;
    let mut rows = results
        .iter()
        .take(page_size as usize)
        .map(|row| ContactRow {
            mail_outreach: outreach(row),
            id: row.get("id"),
            record_revision: row.get("record_revision"),
            data_epoch: row.get("data_epoch"),
            primary_interest: row.get("primary_interest"),
            custom_values: Vec::new(),
            display_name: row.get("display_name"),
            company_name: row.get("company_name"),
            country_region: row.get("country_region"),
            customer_source: row.get("customer_source"),
            customer_type: row.get("customer_type"),
            first_contact_channel: row.get("first_contact_channel"),
            stage: row.get("stage"),
            customer_level: row.get("customer_level"),
            is_priority: row.get("is_priority"),
            sample_status: row.get("sample_status"),
            sample_order_count: row.get("sample_order_count"),
            email: row.get("email"),
            phone: row.get("phone"),
            whatsapp: row.get("whatsapp"),
            linkedin: row.get("linkedin"),
            last_contact_at: row.get("effective_last"),
            archived_at: row.get("archived_at"),
            source: row.get("source"),
        })
        .collect::<Vec<_>>();
    if preview {
        return Ok(Reply::ContactPreview {
            rows,
            total: results.first().map_or(0, |row| row.get("total_matches")),
        });
    }
    let has_more = results.len() > page_size as usize;
    if !filters.custom_columns.is_empty() {
        let ids: Vec<_> = rows.iter().map(|row| row.id.clone()).collect();
        let mut values = fields::project(pool, actor, &ids, &filters.custom_columns).await?;
        for row in &mut rows {
            row.custom_values = values.remove(&row.id).unwrap_or_default();
        }
    }
    Ok(Reply::Contacts { rows, has_more })
}

pub(super) async fn matching_targets_query(
    db: &mut SqliteConnection,
    actor: Actor<'_>,
    mut filters: ContactQuery,
) -> Result<QueryBuilder<'static, sqlx::Sqlite>> {
    filters.custom_columns.clear();
    filters.order.clear();
    let mut query = QueryBuilder::new(
        "SELECT c.id,c.record_revision,(SELECT epoch FROM app_change_epoch WHERE singleton=1)",
    );
    append_match_conditions(db, actor, &filters, &mut query).await?;
    query.push(" AND c.archived_at IS NULL ORDER BY c.id");
    Ok(query)
}

async fn append_match_conditions(
    db: &mut SqliteConnection,
    actor: Actor<'_>,
    filters: &ContactQuery,
    query: &mut QueryBuilder<'_, sqlx::Sqlite>,
) -> Result<Option<query::Catalog>> {
    let stage=filters.stage.trim();
    if !stage.is_empty() && stage!="sample_in_progress" && !validation::STAGES.iter().any(|x|x.eq_ignore_ascii_case(stage)) {return Err(Error::Invalid("stage"))}
    let mut keyword = filters.keyword.clone();
    validation::text(&mut keyword, "keyword", 300, false)?;
    query.push(
        " FROM contacts c JOIN crm_contact_dates dates ON dates.id=c.id
         JOIN mail_contact_outreach outreach ON outreach.contact_id=c.id WHERE 1 = 1",
    );
    match filters.archive {
        ArchiveFilter::Active => {
            query.push(" AND c.archived_at IS NULL");
        }
        ArchiveFilter::Archived => {
            query.push(" AND c.archived_at IS NOT NULL");
        }
        ArchiveFilter::All => {}
    }
    if filters.quick_view=="sleeping" {
        query.push(" AND EXISTS(SELECT 1 FROM customer_rest r WHERE r.contact_id=c.id AND r.sleeping)");
    } else if keyword.is_empty() && matches!(filters.archive,ArchiveFilter::Active) {
        query.push(" AND NOT EXISTS(SELECT 1 FROM customer_rest r WHERE r.contact_id=c.id AND r.sleeping)");
    }
    match filters.quick_view.as_str() {
        "" | "sleeping" => {}
        "worklist" => {
            query.push(" AND ").push(worklist_filter());
        }
        "priority" => {
            query.push(" AND ").push(priority_filter());
        }
        "sample" => {
            query.push(" AND ").push(sample_filter());
        }
        "in_progress" => {
            query.push(" AND ").push(IN_PROGRESS_FILTER);
        }
        _ => return Err(Error::Invalid("quick_view")),
    }
    let extended = filters.filter.is_some()
        || !filters.order.is_empty()
        || !filters.custom_columns.is_empty()
        || filters.group.is_some();
    let catalog = if extended {
        Some(query::catalog_on(db, actor).await?)
    } else {
        None
    };
    if let Some(catalog) = &catalog {
        query::conditions(query, filters, catalog)?;
    }
    for (column, value) in [
        ("country_region", filters.country.as_str()),
        ("stage", filters.stage.as_str()),
    ] {
        if !value.trim().is_empty() {
            query
                .push(" AND c.")
                .push(column)
                .push(" = ")
                .push_bind(
                    if column == "stage" && value.trim() == "sample_in_progress" {
                        "quote_sample".to_owned()
                    } else {
                        value.trim().to_owned()
                    },
                )
                .push(" COLLATE NOCASE");
        }
    }
    for (field, value) in [
        ("customer_level", filters.level.as_str()),
        ("customer_type", filters.customer_type.as_str()),
        ("customer_source", filters.source.as_str()),
        ("sample_status", filters.sample_status.as_str()),
    ] {
        if !value.trim().is_empty() {
            let value = canonical_state(db, field, value).await?;
            // Keep archived choices and imported historical values searchable.
            if matches!(field, "customer_level" | "sample_status")
                && !(field == "sample_status" && super::orders::SAMPLE_STATES.iter().any(|s| s.eq_ignore_ascii_case(&value)))
            {
                let sql = format!("SELECT EXISTS(SELECT 1 FROM crm_state_options WHERE field=? AND code=? COLLATE NOCASE)
                    OR EXISTS(SELECT 1 FROM contacts WHERE {field}=? COLLATE NOCASE)");
                if !sqlx::query_scalar::<_, bool>(&sql).bind(field).bind(&value).bind(&value).fetch_one(&mut *db).await? {
                    return Err(Error::Invalid(if field=="sample_status" {"sample_status_filter"} else {"level_filter"}));
                }
            }
            query.push(" AND ");
            if field == "sample_status" {
                query.push("((EXISTS(SELECT 1 FROM crm_orders o WHERE o.contact_id=c.id AND o.kind='sample' AND o.archived_at IS NULL AND (o.status=")
                    .push_bind(value.clone()).push(" COLLATE NOCASE OR EXISTS(SELECT 1 FROM crm_order_batches b WHERE b.order_id=o.id AND b.status IN ('planned','in_transit') AND b.status=")
                    .push_bind(value.clone()).push(" COLLATE NOCASE)))) OR (NOT EXISTS(SELECT 1 FROM crm_orders o WHERE o.contact_id=c.id AND o.kind='sample') AND ")
                    .push(state_sql(field)).push("=").push_bind(value).push(" COLLATE NOCASE))");
            } else {
                query
                    .push(state_sql(field))
                    .push(" = ")
                    .push_bind(value)
                    .push(" COLLATE NOCASE");
            }
        }
    }
    if !keyword.is_empty() {
        if keyword.chars().count() >= 3 {
            let phrase = format!("\"{}\"", keyword.replace('"', "\"\""));
            query
                .push(
                    " AND c.rowid IN (SELECT rowid FROM contact_search WHERE contact_search MATCH ",
                )
                .push_bind(phrase)
                .push(")");
        } else {
            query.push(" AND c.rowid IN (SELECT rowid FROM contact_search WHERE instr(lower(searchable), lower(")
                .push_bind(keyword).push(")) > 0)");
        }
    }
    Ok(catalog)
}

fn outreach(row: &SqliteRow) -> MailOutreach {
    MailOutreach {
        address_issue: row.get("address_issue"),
        invalid_address: row.get("invalid_address"),
        stale_inbox: row.get("stale_inbox"),
        status: row.get("mail_status"),
        last_sent_at: row.get("last_sent_at"),
        last_reply_at: row.get("last_reply_at"),
        outreach_count: row.get("outreach_count"),
        recent_subject: row.get("recent_subject"),
        thread_id: row.get("thread_id"),
        sync_outcome: row.get("general_sync_outcome"),
        sync_at: row.get("general_sync_at"),
        outreach_last_sent_at: row.get("outreach_last_sent_at"),
        outreach_last_reply_at: row.get("outreach_last_reply_at"),
        outreach_sync_outcome: row.get("sync_outcome"),
        outreach_sync_at: row.get("sync_at"),
        has_unclassified: row.get("has_unclassified"),
        has_unmatched_reply: row.get("has_unmatched_reply"),
    }
}

pub async fn get(pool: &SqlitePool, id: &str) -> Result<Reply> {
    let mut tx = pool.begin().await?;
    let record = record_on(&mut tx, id).await?;
    tx.commit().await?;
    Ok(Reply::Contact {
        record: Box::new(record),
    })
}

pub async fn development_overview(pool: &SqlitePool, id: &str) -> Result<Reply> {
    let mut tx = pool.begin().await?;
    let contact = record_on(&mut tx, id).await?;
    let business_relationship = super::relationship::describe(&mut tx, id).await?;
    let sample_status: String = sqlx::query_scalar(&format!(
        "SELECT {} FROM contacts c WHERE c.id=?",
        display_state_sql("sample_status")
    ))
    .bind(id)
    .fetch_one(&mut *tx)
    .await?;
    let mut activities = sqlx::query(
        "SELECT id,event_type,source,is_contact,substr(summary,1,180) summary,occurred_at FROM opportunity_activities
         WHERE contact_id=? ORDER BY occurred_at DESC,id DESC LIMIT 6",
    )
    .bind(id)
    .map(|row: SqliteRow| DevelopmentActivity {
        source: row.get("source"),
        counts_as_contact: row.get("is_contact"),
        id: row.get("id"),
        event_type: row.get("event_type"),
        summary: row.get("summary"),
        occurred_at: row.get("occurred_at"),
    })
    .fetch_all(&mut *tx)
    .await?;
    let rows = sqlx::query(
        "SELECT c.id,c.display_name,c.company_name,dates.effective_last,o.mail_status,
          CASE WHEN owner.company_id IS NOT NULL AND member.company_id=owner.company_id THEN 'company_profile'
            WHEN anchor.company_name<>'' AND trim(c.company_name)=trim(anchor.company_name) COLLATE NOCASE THEN 'company_name'
            ELSE 'email_domain' END reason
         FROM contacts anchor JOIN contacts c ON c.id<>anchor.id AND c.archived_at IS NULL
         JOIN crm_contact_dates dates ON dates.id=c.id JOIN mail_contact_outreach o ON o.contact_id=c.id
         LEFT JOIN crm_company_memberships owner ON owner.contact_id=anchor.id
         LEFT JOIN crm_company_memberships member ON member.contact_id=c.id
         WHERE anchor.id=? AND (
           (owner.company_id IS NOT NULL AND member.company_id=owner.company_id)
           OR (anchor.company_name<>'' AND trim(c.company_name)=trim(anchor.company_name) COLLATE NOCASE)
           OR EXISTS(SELECT 1 FROM contact_methods a JOIN contact_methods b ON b.contact_id=c.id
             AND b.kind='email' AND instr(b.normalized,'@')>1
             WHERE a.contact_id=anchor.id AND a.kind='email' AND instr(a.normalized,'@')>1
             AND substr(a.normalized,instr(a.normalized,'@')+1)=substr(b.normalized,instr(b.normalized,'@')+1))
         ) ORDER BY c.display_name COLLATE NOCASE,c.id LIMIT 21",
    ).bind(id).map(|row: SqliteRow| DevelopmentRelated {
        id: row.get("id"), display_name: row.get("display_name"), company_name: row.get("company_name"),
        reason: row.get("reason"), last_contact_at: row.get("effective_last"), mail_status: row.get("mail_status"),
    }).fetch_all(&mut *tx).await?;
    let activities_has_more = activities.len() > 5;
    activities.truncate(5);
    let focus = sqlx::query(
        "SELECT o.id,json_extract(o.input,'$.title') title,o.next_due,
         substr(json_extract(o.input,'$.progress'),1,180) progress,count(*) OVER() total
         FROM opportunity_members m JOIN crm_opportunities o ON o.id=m.opportunity_id
         JOIN opportunity_ownership v ON v.id=o.id WHERE m.contact_id=? AND NOT v.blocked AND NOT o.archived
         AND o.status NOT IN ('pending','paused','won','lost')
         ORDER BY o.next_due IS NULL,o.next_due,o.updated_at DESC,o.id LIMIT 1",
    ).bind(id).fetch_optional(&mut *tx).await?;
    tx.commit().await?;
    let related_has_more = rows.len() > 20;
    let email = contact
        .input
        .methods
        .iter()
        .find(|method| method.kind == "email" && method.is_primary)
        .or_else(|| {
            contact
                .input
                .methods
                .iter()
                .find(|method| method.kind == "email")
        })
        .map(|method| method.value.clone());
    let main_need_truncated = contact.input.main_need.chars().count() > 300;
    let main_need = contact.input.main_need.chars().take(300).collect();
    let interests_has_more = contact.input.interests.len() > 3;
    let product_interests = contact
        .input
        .interests
        .iter()
        .take(3)
        .map(|interest| interest.product_text.clone())
        .collect();
    Ok(Reply::DevelopmentOverview {
        record: Box::new(DevelopmentOverview {
            open_opportunities: focus.as_ref().map_or(0, |r| r.get("total")),
            focus_opportunity_id: focus.as_ref().map(|r| r.get("id")),
            focus_opportunity_title: focus.as_ref().map(|r| r.get("title")),
            opportunity_progress: focus.as_ref().and_then(|r| r.get("progress")),
            next_commitment_at: focus.as_ref().and_then(|r| r.get("next_due")),
            activities_has_more,
            id: contact.id,
            record_revision: contact.record_revision,
            data_epoch: contact.data_epoch,
            display_name: contact.input.display_name,
            company_name: contact.input.company_name,
            country_region: contact.input.country_region,
            stage: contact.input.stage,
            customer_level: contact.input.customer_level,
            is_priority: contact.is_priority,
            sample_status,
            main_need,
            main_need_truncated,
            product_interests,
            interests_has_more,
            email,
            mail_outreach: contact.mail_outreach,
            business_relationship,
            agent_send_access: None,
            activities,
            related_contacts: rows.into_iter().take(20).collect(),
            related_has_more,
        }),
    })
}

pub(super) async fn record_on(db: &mut SqliteConnection, id: &str) -> Result<Contact> {
    let row = sqlx::query(&format!(
        "SELECT c.*,dates.observed_first,dates.observed_last,dates.effective_first,dates.effective_last,
                (SELECT count(*) FROM crm_orders o WHERE o.contact_id=c.id AND o.kind='sample') sample_order_count,
                (SELECT count(*) FROM crm_orders o WHERE o.contact_id=c.id AND o.kind='bulk') bulk_order_count,
                (SELECT epoch FROM app_change_epoch WHERE singleton=1) data_epoch, outreach.*, {GENERAL_SYNC_COLUMNS}
         FROM contacts c JOIN crm_contact_dates dates ON dates.id=c.id
         JOIN mail_contact_outreach outreach ON outreach.contact_id=c.id WHERE c.id=?",
    )).bind(id).fetch_optional(&mut *db).await?.ok_or(Error::NotFound)?;

    let methods = sqlx::query("SELECT * FROM contact_methods WHERE contact_id=? ORDER BY position")
        .bind(id)
        .map(|row: SqliteRow| Method {
            id: Some(row.get("id")),
            kind: row.get("kind"),
            value: row.get("value"),
            label: row.get("label"),
            is_primary: row.get("is_primary"),
            is_verified: row.get("is_verified"),
        })
        .fetch_all(&mut *db)
        .await?;
    let interests =
        sqlx::query("SELECT * FROM customer_interests WHERE contact_id=? ORDER BY position")
            .bind(id)
            .map(|row: SqliteRow| Interest {
                id: Some(row.get("id")),
                product_text: row.get("product_text"),
                intent_quantity: row.get("intent_quantity"),
                quantity_is_estimate: row.get("quantity_is_estimate"),
                requirement: row.get("requirement"),
            })
            .fetch_all(&mut *db)
            .await?;
    Ok(Contact {
        is_priority: row.get("is_priority"),
        sample_order_count: row.get("sample_order_count"),
        bulk_order_count: row.get("bulk_order_count"),
        id: row.get("id"),
        archived_at: row.get("archived_at"),
        merged_into: row.get("merged_into"),
        source: row.get("source"),
        record_revision: row.get("record_revision"),
        data_epoch: row.get("data_epoch"),
        effective_first_contact_at: row.get("effective_first"),
        effective_last_contact_at: row.get("effective_last"),
        updated_at: row.get("updated_at"),
        latest_thread_reply_at: row.get("last_reply_at"),
        mail_outreach: outreach(&row),
        observed_first_contact_at: row.get("observed_first"),
        observed_last_contact_at: row.get("observed_last"),
        input: ContactInput {
            display_name: row.get("display_name"),
            company_name: row.get("company_name"),
            country_region: row.get("country_region"),
            customer_type: row.get("customer_type"),
            customer_source: row.get("customer_source"),
            customer_level: row.get("customer_level"),
            stage: row.get("stage"),
            first_contact_channel: row.get("first_contact_channel"),
            primary_language: row.get("primary_language"),
            main_need: row.get("main_need"),
            sample_status: row.get("sample_status"),
            bulk_order_status: row.get("bulk_order_status"),
            first_contact_at: row.get("first_contact_at"),
            last_contact_at: row.get("last_contact_at"),
            website_url: row.get("website_url"),
            alibaba_buyer_id: row.get("alibaba_buyer_id"),
            notes: row.get("notes"),
            methods,
            interests,
        },
    })
}

pub(crate) async fn patch_profile(
    pool: &SqlitePool,
    target: ftw_ipc::views::CellTarget,
    patch: ftw_ipc::agent::ProfilePatch,
    actor: Actor<'_>,
) -> Result<Reply> {
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    let record = record_on(&mut tx, &target.id).await?;
    if record.record_revision != target.revision || record.data_epoch != target.epoch {
        return Err(Error::Conflict(record.record_revision));
    }
    let mut input = record.input;
    input.display_name = patch.display_name.unwrap_or(input.display_name);
    input.company_name = patch.company_name.unwrap_or(input.company_name);
    input.country_region = patch.country_region.unwrap_or(input.country_region);
    input.customer_type = patch.customer_type.unwrap_or(input.customer_type);
    input.customer_source = patch.customer_source.unwrap_or(input.customer_source);
    input.first_contact_channel = patch
        .first_contact_channel
        .unwrap_or(input.first_contact_channel);
    input.bulk_order_status = patch.bulk_order_status.unwrap_or(input.bulk_order_status);
    input.website_url = patch.website_url.unwrap_or(input.website_url);
    input.alibaba_buyer_id = patch.alibaba_buyer_id.unwrap_or(input.alibaba_buyer_id);
    if let Some(dates) = patch.dates {
        input.first_contact_at = dates.first_contact_at;
        input.last_contact_at = dates.last_contact_at;
    }
    input.methods = patch.methods.unwrap_or(input.methods);
    input.interests = patch.interests.unwrap_or(input.interests);
    let reply = save(&mut tx, Some(target.id), input, false, actor).await?;
    tx.commit().await?;
    Ok(reply)
}

pub async fn save(
    connection: &mut SqliteConnection,
    id: Option<String>,
    input: ContactInput,
    allow_duplicate: bool,
    actor: Actor<'_>,
) -> Result<Reply> {
    save_checked(connection, id, input, allow_duplicate, actor, None).await
}

// Only the version-checked discovery resolution may supply its own sender.
pub(super) async fn save_checked(
    connection: &mut SqliteConnection,
    id: Option<String>,
    mut input: ContactInput,
    allow_duplicate: bool,
    actor: Actor<'_>,
    reviewed_sender: Option<&str>,
) -> Result<Reply> {
    let (domain, normalized) = validation::contact(&mut input)?;
    let (id, inserting) = id_or_new(id)?;
    let previous_level: Option<String> = if inserting {
        None
    } else {
        sqlx::query_scalar("SELECT customer_level FROM contacts WHERE id=?")
            .bind(&id)
            .fetch_optional(&mut *connection)
            .await?
    };
    super::levels::validate(connection, &input.customer_level, previous_level.as_deref()).await?;
    if !inserting {
        let archived: Option<i64> =
            sqlx::query_scalar("SELECT archived_at FROM contacts WHERE id=?")
                .bind(&id)
                .fetch_optional(&mut *connection)
                .await?
                .ok_or(Error::NotFound)?;
        if archived.is_some() {
            return Err(Error::ReadOnly);
        }
        let (old_sample, old_bulk): (String, String) =
            sqlx::query_as("SELECT sample_status,bulk_order_status FROM contacts WHERE id=?")
                .bind(&id)
                .fetch_one(&mut *connection)
                .await?;
        for (kind, changed) in [
            ("sample", old_sample != input.sample_status),
            ("bulk", old_bulk != input.bulk_order_status),
        ] {
            if changed {
                let has_orders: bool = sqlx::query_scalar(
                    "SELECT EXISTS(SELECT 1 FROM crm_orders WHERE contact_id=? AND kind=?)",
                )
                .bind(&id)
                .bind(kind)
                .fetch_one(&mut *connection)
                .await?;
                if has_orders {
                    return Err(Error::Invalid("order_status_is_summary"));
                }
            }
        }
    }
    if matches!(actor.source, ftw_ipc::crm::Source::Agent) {
        for (method, value) in input
            .methods
            .iter()
            .zip(&normalized)
            .filter(|(method, _)| method.is_verified)
        {
            let previously_verified: bool = sqlx::query_scalar(
                "SELECT EXISTS(SELECT 1 FROM contact_methods WHERE contact_id=? AND id=? AND kind=? AND normalized=? AND is_verified)",
            )
            .bind(&id)
            .bind(&method.id)
            .bind(&method.kind)
            .bind(value)
            .fetch_one(&mut *connection)
            .await?;
            if !previously_verified {
                return Err(Error::Invalid("contact_method_verification_required"));
            }
        }
    }
    if inserting && matches!(actor.source, ftw_ipc::crm::Source::Agent) {
        let emails = input
            .methods
            .iter()
            .zip(&normalized)
            .filter(|(method, _)| method.kind == "email")
            .map(|(_, email)| email)
            .filter(|email| Some(email.as_str()) != reviewed_sender)
            .collect::<Vec<_>>();
        let pending: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM inbox_discoveries d
            JOIN inbox_messages i ON i.id=d.message_id WHERE d.state='pending' AND d.proposal_json IS NOT NULL
            AND lower(i.sender) IN (SELECT value FROM json_each(?)))")
            .bind(serde_json::json!(emails).to_string()).fetch_one(&mut *connection).await?;
        if pending {
            return Err(Error::Invalid("mail_discovery_human_review_required"));
        }
    }
    if !allow_duplicate {
        let emails: Vec<_> = input
            .methods
            .iter()
            .zip(&normalized)
            .filter(|(method, _)| method.kind == "email")
            .map(|(_, value)| value.as_str())
            .collect();
        let matches = super::duplicates::find(
            connection,
            super::duplicates::Criteria {
                emails: &emails,
                domain: &domain,
                company: &input.company_name,
                country: &input.country_region,
                contact_id: &id,
                lead_id: None,
            },
        )
        .await?;
        let matches: Vec<_> = matches
            .into_iter()
            .filter(|item| item.reason == "email")
            .collect();
        if !matches.is_empty() {
            return Ok(Reply::Duplicates { matches });
        }
    }

    let rowid: i64 = sqlx::query_scalar(
        "INSERT INTO contacts(id, display_name, company_name, country_region, customer_type, customer_source,
          customer_level, stage, first_contact_channel, primary_language, main_need, sample_status,
          bulk_order_status, first_contact_at, last_contact_at, website_url, website_domain, alibaba_buyer_id,
          notes, source, created_by, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET display_name=excluded.display_name, company_name=excluded.company_name,
          country_region=excluded.country_region, customer_type=excluded.customer_type,
          customer_source=excluded.customer_source, customer_level=excluded.customer_level,stage=excluded.stage,
          first_contact_channel=excluded.first_contact_channel, primary_language=excluded.primary_language,
          main_need=excluded.main_need, sample_status=excluded.sample_status, bulk_order_status=excluded.bulk_order_status,
          first_contact_at=excluded.first_contact_at,last_contact_at=excluded.last_contact_at,
          website_url=excluded.website_url,website_domain=excluded.website_domain,
          alibaba_buyer_id=excluded.alibaba_buyer_id,notes=excluded.notes,updated_by=excluded.updated_by,updated_at=unixepoch(),
          record_revision=contacts.record_revision+1
         RETURNING rowid",
    )
    .bind(&id).bind(&input.display_name).bind(&input.company_name).bind(&input.country_region)
    .bind(&input.customer_type).bind(&input.customer_source).bind(&input.customer_level).bind(&input.stage)
    .bind(&input.first_contact_channel).bind(&input.primary_language).bind(&input.main_need).bind(&input.sample_status)
    .bind(&input.bulk_order_status).bind(input.first_contact_at).bind(input.last_contact_at)
    .bind(&input.website_url).bind(&domain).bind(&input.alibaba_buyer_id).bind(&input.notes)
    .bind(actor.source.as_str()).bind(actor.id).bind(actor.id)
    .fetch_one(&mut *connection).await?;

    save_children(connection, &id, &input, &normalized).await?;
    if inserting {
        super::fields::apply_defaults(connection, &id, actor).await?;
    }
    let searchable = [
        input.display_name,
        input.company_name,
        input.country_region,
        input.website_url,
        input.alibaba_buyer_id,
        input.main_need,
        input.notes,
    ]
    .into_iter()
    .chain(input.methods.into_iter().map(|method| method.value))
    .chain(
        input
            .interests
            .into_iter()
            .map(|interest| interest.product_text),
    )
    .chain(normalized)
    .collect::<Vec<_>>()
    .join("\n");
    sqlx::query("DELETE FROM contact_search WHERE rowid=?")
        .bind(rowid)
        .execute(&mut *connection)
        .await?;
    sqlx::query("INSERT INTO contact_search(rowid, searchable) VALUES (?, ?)")
        .bind(rowid)
        .bind(searchable)
        .execute(&mut *connection)
        .await?;
    audit(
        connection,
        actor,
        "contact",
        &id,
        if inserting { "create" } else { "update" },
    )
    .await?;
    Ok(Reply::Saved { id })
}

async fn save_children(
    connection: &mut SqliteConnection,
    contact: &str,
    input: &ContactInput,
    normalized: &[String],
) -> Result<()> {
    let mut methods: HashMap<String, i64> =
        sqlx::query_as("SELECT id, created_at FROM contact_methods WHERE contact_id=?")
            .bind(contact)
            .fetch_all(&mut *connection)
            .await?
            .into_iter()
            .collect();
    let mut interests: HashMap<String, i64> =
        sqlx::query_as("SELECT id, created_at FROM customer_interests WHERE contact_id=?")
            .bind(contact)
            .fetch_all(&mut *connection)
            .await?
            .into_iter()
            .collect();
    sqlx::query("DELETE FROM contact_methods WHERE contact_id=?")
        .bind(contact)
        .execute(&mut *connection)
        .await?;
    sqlx::query("DELETE FROM customer_interests WHERE contact_id=?")
        .bind(contact)
        .execute(&mut *connection)
        .await?;
    for (position, (method, value)) in input.methods.iter().zip(normalized).enumerate() {
        let (id, created) = child_identity(&mut methods, method.id.as_deref())?;
        sqlx::query(
            "INSERT INTO contact_methods(id,contact_id,kind,value,normalized,label,is_primary,is_verified,position,created_at)
             VALUES (?,?,?,?,?,?,?,?,?,COALESCE(?,unixepoch()))",
        ).bind(id).bind(contact).bind(&method.kind).bind(&method.value).bind(value).bind(&method.label)
            .bind(method.is_primary).bind(method.is_verified).bind(position as i64).bind(created)
            .execute(&mut *connection).await?;
    }
    for (position, interest) in input.interests.iter().enumerate() {
        let (id, created) = child_identity(&mut interests, interest.id.as_deref())?;
        sqlx::query(
            "INSERT INTO customer_interests(id,contact_id,product_text,intent_quantity,quantity_is_estimate,requirement,position,created_at)
             VALUES (?,?,?,?,?,?,?,COALESCE(?,unixepoch()))",
        ).bind(id).bind(contact).bind(&interest.product_text).bind(interest.intent_quantity)
            .bind(interest.quantity_is_estimate).bind(&interest.requirement).bind(position as i64).bind(created)
            .execute(&mut *connection).await?;
    }
    Ok(())
}

fn child_identity(
    existing: &mut HashMap<String, i64>,
    id: Option<&str>,
) -> Result<(String, Option<i64>)> {
    match id {
        Some(id) => existing
            .remove(id)
            .map(|created| (id.to_owned(), Some(created)))
            .ok_or(Error::Invalid("child_id")),
        None => Ok((new_id(), None)),
    }
}

pub async fn archive(
    pool: &SqlitePool,
    id: String,
    archived: bool,
    actor: Actor<'_>,
) -> Result<Reply> {
    archive_contact(pool, id, archived, actor, None).await
}

pub(super) async fn archive_checked(
    pool: &SqlitePool,
    target: ftw_ipc::views::CellTarget,
    archived: bool,
    actor: Actor<'_>,
) -> Result<Reply> {
    archive_contact(
        pool,
        target.id,
        archived,
        actor,
        Some((target.revision, &target.epoch)),
    )
    .await
}

async fn archive_contact(
    pool: &SqlitePool,
    id: String,
    archived: bool,
    actor: Actor<'_>,
    expected: Option<(i64, &str)>,
) -> Result<Reply> {
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    if let Some((revision, epoch)) = expected {
        check_revision(&mut tx, &id, revision, Some(epoch)).await?;
    }
    let (current, merged): (Option<i64>, Option<String>) =
        sqlx::query_as("SELECT archived_at,merged_into FROM contacts WHERE id=?")
            .bind(&id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or(Error::NotFound)?;
    if !archived && merged.is_some() {
        return Err(Error::Invalid("contact_already_merged"));
    }
    if current.is_some() != archived {
        sqlx::query("UPDATE contacts SET archived_at=CASE WHEN ? THEN unixepoch() END, updated_at=unixepoch(), updated_by=?, record_revision=record_revision+1 WHERE id=?")
            .bind(archived).bind(actor.id).bind(&id).execute(&mut *tx).await?;
        audit(
            &mut tx,
            actor,
            "contact",
            &id,
            if archived { "archive" } else { "restore" },
        )
        .await?;
    }
    tx.commit().await?;
    Ok(Reply::Saved { id })
}

// Callers provide only field names defined in this module. User values are bound separately.
pub(super) fn state_sql(field: &str) -> String {
    let legacy = if field == "customer_level" {
        "CASE WHEN upper(substr(trim(c.customer_level),1,3))='A |' THEN 'A' ELSE c.customer_level END".to_owned()
    } else {
        format!("c.{field}")
    };
    format!("COALESCE((SELECT code FROM crm_state_aliases WHERE field='{field}' AND alias=trim(c.{field})), {legacy})")
}

pub(super) fn display_state_sql(field: &str) -> String {
    let kind = if field == "sample_status" {
        "sample"
    } else {
        "bulk"
    };
    format!("(CASE WHEN NOT EXISTS(SELECT 1 FROM crm_orders o WHERE o.contact_id=c.id AND o.kind='{kind}') THEN {}
      WHEN NOT EXISTS(SELECT 1 FROM crm_orders o WHERE o.contact_id=c.id AND o.kind='{kind}' AND o.archived_at IS NULL) THEN 'archived'
      WHEN (SELECT count(DISTINCT o.status) FROM crm_orders o WHERE o.contact_id=c.id AND o.kind='{kind}' AND o.archived_at IS NULL)=1
        THEN (SELECT min(o.status) FROM crm_orders o WHERE o.contact_id=c.id AND o.kind='{kind}' AND o.archived_at IS NULL)
      ELSE 'multiple' END)", state_sql(field))
}

pub(super) async fn canonical_state(
    db: &mut SqliteConnection,
    field: &str,
    value: &str,
) -> Result<String> {
    let value = value.trim();
    let alias: Option<String> =
        sqlx::query_scalar("SELECT code FROM crm_state_aliases WHERE field=? AND alias=?")
            .bind(field)
            .bind(value)
            .fetch_optional(db)
            .await?;
    if let Some(code) = alias {
        Ok(code)
    } else if field == "customer_level"
        && value
            .get(..3)
            .is_some_and(|prefix| prefix.eq_ignore_ascii_case("A |"))
    {
        Ok("A".into())
    } else {
        Ok(value.to_owned())
    }
}

pub async fn state_catalog(pool: &SqlitePool) -> Result<Reply> {
    let options = sqlx::query("SELECT o.field,o.code,o.label,o.archived,(SELECT json_group_array(a.alias)
           FROM crm_state_aliases a WHERE a.field=o.field AND a.code=o.code) aliases FROM crm_state_options o ORDER BY o.field,o.position")
        .try_map(|row: SqliteRow| Ok(ftw_ipc::crm::StateOption {
            field: row.get("field"), code: row.get("code"), label: row.get("label"),
            archived: row.get("archived"),
            aliases: serde_json::from_str(row.get("aliases")).map_err(|error| sqlx::Error::Decode(Box::new(error)))?,
        }))
        .fetch_all(pool).await?;
    Ok(Reply::StateCatalog { options })
}

pub async fn check_revision(
    db: &mut SqliteConnection,
    id: &str,
    expected: i64,
    expected_epoch: Option<&str>,
) -> Result<()> {
    let (current, epoch): (i64, String) = sqlx::query_as("SELECT record_revision,(SELECT epoch FROM app_change_epoch WHERE singleton=1) FROM contacts WHERE id=?")
        .bind(id).fetch_optional(db).await?.ok_or(Error::NotFound)?;
    if current == expected && expected_epoch.is_none_or(|expected| expected == epoch) {
        Ok(())
    } else {
        Err(Error::Conflict(current))
    }
}
