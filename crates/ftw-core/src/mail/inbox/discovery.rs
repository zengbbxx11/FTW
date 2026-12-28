use super::{sent, store, Failure, Result};
use crate::crm::{self, Actor};
use ftw_ipc::{
    crm::{Result as CrmReply, Source},
    inbox::{
        DiscoveryRecord, DiscoveryResolution, DiscoverySubmission, DiscoveryTarget, Result as Reply,
    },
};
use sha2::{Digest, Sha256};
use sqlx::{FromRow, Row, SqliteConnection, SqlitePool};

#[derive(FromRow)]
struct Case {
    revision: i64,
    state: String,
    classification: String,
    note: String,
    suggested_contact_id: Option<String>,
    contact_id: Option<String>,
    lead_id: Option<String>,
    external_sent_id: Option<String>,
    proposal_json: Option<String>,
}

#[derive(FromRow)]
struct Incoming {
    account_id: String,
    received_at: i64,
    sender: String,
    message_role: String,
    handling_revision: i64,
    contact_id: Option<String>,
    match_state: String,
    non_customer: bool,
}

async fn incoming(db: &mut SqliteConnection, id: &str) -> Result<Incoming> {
    sqlx::query_as("SELECT account_id,received_at,lower(sender) sender,message_role,handling_revision,contact_id,match_state,non_customer FROM inbox_messages WHERE id=?")
        .bind(id).fetch_optional(db).await?.ok_or(Failure::Code("mail_not_found"))
}

async fn case(db: &mut SqliteConnection, id: &str) -> Result<Option<Case>> {
    Ok(sqlx::query_as("SELECT revision,state,classification,note,suggested_contact_id,contact_id,lead_id,external_sent_id,proposal_json
        FROM inbox_discoveries WHERE message_id=?").bind(id).fetch_optional(db).await?)
}

pub(super) async fn epoch(db: &mut SqliteConnection) -> Result<String> {
    Ok(
        sqlx::query_scalar("SELECT epoch FROM app_change_epoch WHERE singleton=1")
            .fetch_one(db)
            .await?,
    )
}

async fn checked(
    db: &mut SqliteConnection,
    target: &DiscoveryTarget,
) -> Result<(Incoming, Option<Case>)> {
    let mail = incoming(db, &target.message_id).await?;
    let current = case(db, &target.message_id).await?;
    if epoch(db).await? != target.epoch
        || mail.handling_revision != target.handling_revision
        || current.as_ref().map_or(0, |item| item.revision) != target.revision
    {
        return Err(Failure::Code("mail_discovery_changed"));
    }
    Ok((mail, current))
}

pub(super) async fn detail(pool: &SqlitePool, id: &str) -> Result<Reply> {
    let mut db = pool.begin().await?;
    let mail = incoming(&mut db, id).await?;
    let current = case(&mut db, id).await?;
    let raw: Vec<u8> = sqlx::query_scalar("SELECT raw FROM inbox_messages WHERE id=?")
        .bind(id)
        .fetch_one(&mut *db)
        .await?;
    let bounce_candidate = super::bounce::candidate(&mut db, id).await?;
    let refs = store::parse(&raw, true).reply_ids;
    let sent = sent::candidates(
        &mut db,
        &mail.account_id,
        &mail.sender,
        &refs,
        current.as_ref().and_then(|c| c.external_sent_id.as_deref()),
        mail.received_at,
    )
    .await?;
    let proposed = current
        .as_ref()
        .and_then(|c| c.proposal_json.as_deref())
        .map(serde_json::from_str)
        .transpose()
        .map_err(|_| Failure::Code("mail_discovery_invalid"))?;
    let target = DiscoveryTarget {
        message_id: id.to_owned(),
        epoch: epoch(&mut db).await?,
        handling_revision: mail.handling_revision,
        revision: current.as_ref().map_or(0, |c| c.revision),
    };
    db.commit().await?;
    let Reply::ReviewCandidates { rows: contacts } = store::review_candidates(pool, id).await?
    else {
        unreachable!()
    };
    let record = DiscoveryRecord {
        bounce_candidate,
        target,
        proposed,
        contacts,
        sent,
        state: current.as_ref().map(|c| c.state.clone()),
        classification: current.as_ref().map(|c| c.classification.clone()),
        note: current.as_ref().map(|c| c.note.clone()).unwrap_or_default(),
        contact_id: current
            .as_ref()
            .and_then(|c| {
                c.contact_id
                    .clone()
                    .or_else(|| c.suggested_contact_id.clone())
            })
            .or(mail.contact_id),
        lead_id: current.as_ref().and_then(|c| c.lead_id.clone()),
        external_sent_id: current.and_then(|c| c.external_sent_id),
    };
    Ok(Reply::DiscoveryRecord {
        record: Box::new(record),
    })
}

pub(super) async fn submit(
    pool: &SqlitePool,
    mut input: DiscoverySubmission,
    actor: Actor<'_>,
) -> Result<Reply> {
    super::super::check_text(&input.request_id, 160)?;
    if input.request_id.trim().is_empty() {
        return Err(Failure::Code("invalid_request_id"));
    }
    if !input.note.trim().is_empty() {
        super::super::check_text(&input.note, 4000)?;
    }
    let encoded =
        serde_json::to_vec(&input).map_err(|_| Failure::Code("mail_discovery_invalid"))?;
    let fingerprint = format!("{:x}", Sha256::digest(encoded));
    let mut db = pool.begin_with("BEGIN IMMEDIATE").await?;
    let old: Option<(String, String)> = sqlx::query_as("SELECT fingerprint,result_json FROM inbox_discovery_requests WHERE actor_id=? AND request_id=?")
        .bind(actor.id).bind(&input.request_id).fetch_optional(&mut *db).await?;
    if let Some((prior, result)) = old {
        if prior != fingerprint {
            return Err(Failure::Code("request_id_conflict"));
        }
        return serde_json::from_str(&result).map_err(|_| Failure::Code("mail_discovery_invalid"));
    }
    let (mail, current) = checked(&mut db, &input.target).await?;
    if mail.non_customer
        || mail.message_role != "correspondence"
        || current
            .as_ref()
            .is_some_and(|item| !matches!(item.state.as_str(), "pending" | "screened"))
    {
        return Err(Failure::Code("mail_discovery_read_only"));
    }
    if input.contact_id.is_some() && input.candidate.is_some()
        || input.candidate.is_some() && !input.classification.is_contact()
    {
        return Err(Failure::Code("mail_discovery_invalid"));
    }
    if let Some(id) = &input.external_sent_id {
        sent::validate_evidence(&mut db, id, &mail.account_id, &mail.sender).await?;
    }
    if let Some(contact) = &input.contact_id {
        active_contact(&mut db, contact).await?;
    }
    let mut lead_id = current.as_ref().and_then(|item| item.lead_id.clone());
    let mut suggested = input.contact_id;
    let mut proposal = current.and_then(|item| item.proposal_json);
    if let Some(mut candidate) = input.candidate.take() {
        // The sending address anchors deduplication; other addresses can be added during review.
        candidate.email = mail.sender.clone();
        let (domain, normalized) = crm::validation::lead(&mut candidate).map_err(crm_error)?;
        let matches = crm::duplicates::find(
            &mut db,
            crm::duplicates::Criteria {
                emails: &[&normalized],
                domain: &domain,
                company: &candidate.company_name,
                country: &candidate.country_region,
                contact_id: "",
                lead_id: None,
            },
        )
        .await
        .map_err(crm_error)?;
        let exact: Vec<_> = matches
            .iter()
            .filter(|row| row.reason == "email" && row.entity == "contact")
            .collect();
        if exact.len() == 1 {
            suggested = Some(exact[0].id.clone());
        }
        if exact.is_empty() && lead_id.is_none() {
            lead_id = sqlx::query_scalar("SELECT id FROM lead_candidates WHERE email_normalized=? AND review_status='pending' AND mail_discovery_closed=0 ORDER BY mail_discovery DESC,updated_at DESC,id LIMIT 1")
                .bind(&normalized).fetch_optional(&mut *db).await?;
            if lead_id.is_none() {
                let id = super::new_id();
                // Exact active contacts and pending candidates were checked above. A previously
                // rejected candidate must not prevent a new message from being reviewed.
                let saved = crm::leads::write(&mut db, id.clone(), true, candidate.clone(), true, actor)
                    .await.map_err(crm_error)?;
                if !matches!(saved, CrmReply::LeadUpdated { id: ref saved_id, .. } if saved_id == &id) {
                    return Err(Failure::Code("mail_discovery_invalid"));
                }
                let marked = sqlx::query("UPDATE lead_candidates SET mail_discovery=1 WHERE id=?")
                    .bind(&id)
                    .execute(&mut *db)
                    .await?
                    .rows_affected();
                if marked == 1 {
                    lead_id = Some(id);
                }
            }
        }
        proposal = Some(
            serde_json::to_string(&candidate)
                .map_err(|_| Failure::Code("mail_discovery_invalid"))?,
        );
    }
    let id = input.target.message_id;
    let next_state = if input.classification.as_str() == "ordinary_reply"
        && suggested.is_none()
        && lead_id.is_none()
        && input.external_sent_id.is_none()
        && proposal.is_none()
        && mail.contact_id.is_none()
    {
        "screened"
    } else {
        "pending"
    };
    sqlx::query("INSERT INTO inbox_discoveries(message_id,classification,state,note,suggested_contact_id,lead_id,external_sent_id,proposal_json,proposed_by)
         VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(message_id) DO UPDATE SET classification=excluded.classification,state=excluded.state,
         note=excluded.note,suggested_contact_id=excluded.suggested_contact_id,lead_id=excluded.lead_id,
         external_sent_id=excluded.external_sent_id,proposal_json=excluded.proposal_json,proposed_by=excluded.proposed_by,
         revision=inbox_discoveries.revision+1,updated_at=unixepoch()")
        .bind(&id).bind(input.classification.as_str()).bind(next_state).bind(input.note).bind(&suggested).bind(&lead_id)
        .bind(input.external_sent_id).bind(proposal).bind(actor.id).execute(&mut *db).await?;
    let result = Reply::DiscoverySaved {
        id: id.clone(),
        contact_id: suggested,
        lead_id,
    };
    let result_json =
        serde_json::to_string(&result).map_err(|_| Failure::Code("mail_discovery_invalid"))?;
    sqlx::query("INSERT INTO inbox_discovery_requests VALUES (?,?,?,?)")
        .bind(actor.id)
        .bind(&input.request_id)
        .bind(fingerprint)
        .bind(result_json)
        .execute(&mut *db)
        .await?;
    record_event(
        &mut db,
        &id,
        actor,
        "submit_mail_discovery",
        Some(&input.request_id),
    )
    .await?;
    db.commit().await?;
    Ok(result)
}

pub(super) async fn resolve(
    pool: &SqlitePool,
    target: DiscoveryTarget,
    resolution: DiscoveryResolution,
) -> Result<Reply> {
    resolve_as(pool,target,resolution,Actor::DESKTOP).await
}
pub(crate) async fn resolve_as(pool:&SqlitePool,target:DiscoveryTarget,resolution:DiscoveryResolution,actor:Actor<'_>)->Result<Reply>{
    let mut db = pool.begin_with("BEGIN IMMEDIATE").await?;
    if !actor.manages_crm(&mut db).await? {
        return Err(Failure::Code("automation_denied"));
    }
    let (mail, current) = checked(&mut db, &target).await?;
    let id = target.message_id;
    let mut lead_id = current.as_ref().and_then(|item| item.lead_id.clone());
    if matches!(resolution, DiscoveryResolution::Reopen) {
        let prior = current.ok_or(Failure::Code("mail_discovery_invalid"))?;
        if !matches!(prior.state.as_str(), "confirmed" | "rejected") || mail.non_customer {
            return Err(Failure::Code("mail_discovery_read_only"));
        }
        let unlinked = super::bounce::reopen(&mut db, &id).await?;
        sqlx::query("UPDATE inbox_discoveries SET contact_id=CASE WHEN ? THEN NULL ELSE contact_id END,state='pending',reviewed_by=NULL,revision=revision+1,updated_at=unixepoch() WHERE message_id=?")
            .bind(unlinked).bind(&id).execute(&mut *db).await?;
        if let Some(lead) = lead_id.clone() {
            let replacement: Option<String> = sqlx::query_scalar("SELECT other.id FROM lead_candidates old JOIN lead_candidates other
                ON old.email_normalized<>'' AND other.email_normalized=old.email_normalized AND other.id<>old.id
                WHERE old.id=? AND old.mail_discovery=1 AND other.review_status='pending' AND other.mail_discovery_closed=0
                ORDER BY other.mail_discovery DESC,other.updated_at DESC,other.id LIMIT 1")
                .bind(&lead).fetch_optional(&mut *db).await?;
            if let Some(replacement) = replacement {
                sqlx::query("UPDATE inbox_discoveries SET lead_id=? WHERE message_id=?")
                    .bind(&replacement).bind(&id).execute(&mut *db).await?;
                lead_id = Some(replacement);
            } else {
                let n = sqlx::query("UPDATE lead_candidates SET review_status='pending',mail_discovery_closed=0,record_revision=record_revision+1,updated_at=unixepoch()
                    WHERE id=? AND mail_discovery=1 AND promoted_contact_id IS NULL AND (mail_discovery_closed=1 OR review_status='rejected')")
                    .bind(&lead).execute(&mut *db).await?.rows_affected();
                if n > 0 {
                    super::audit(&mut db, actor.source, "lead", &lead, "reopen").await?;
                }
            }
        }
        record_event(&mut db, &id, actor, "reopen_mail_discovery", None).await?;
        db.commit().await?;
        return Ok(Reply::DiscoverySaved { id, contact_id: prior.contact_id.filter(|_| !unlinked), lead_id });
    }
    if current
        .as_ref()
        .is_some_and(|item| !matches!(item.state.as_str(), "pending" | "screened"))
        || mail.non_customer
    {
        return Err(Failure::Code("mail_discovery_read_only"));
    }
    let (state, classification, note, linked, evidence) = match resolution {
        DiscoveryResolution::ConfirmBounce { job_id, note } => {
            if note.trim().is_empty() {
                return Err(Failure::Code("mail_discovery_invalid"));
            }
            super::super::check_text(&note, 4000)?;
            let contact = super::bounce::confirm(&mut db, &id, &job_id).await?;
            ("confirmed", "bounce".to_owned(), note, Some(contact), None)
        }
        DiscoveryResolution::Reject { note } => {
            let current = current.ok_or(Failure::Code("mail_discovery_invalid"))?;
            if !note.trim().is_empty() {
                super::super::check_text(&note, 4000)?;
            }
            (
                "rejected",
                current.classification,
                note,
                None,
                current.external_sent_id,
            )
        }
        DiscoveryResolution::Confirm {
            classification,
            note,
            contact_id,
            contact,
            fields,
            confirmed_relationship,
            external_sent_id,
        } => {
            if !note.trim().is_empty() {
                super::super::check_text(&note, 4000)?;
            }
            if contact.is_some() && contact_id.is_some()
                || contact.is_some() && !classification.is_contact()
                || (mail.message_role == "automatic" && classification.as_str() != "automatic")
                || (mail.message_role == "delivery_report" && classification.as_str() != "bounce")
                || mail.message_role == "unparsed"
            {
                return Err(Failure::Code("mail_discovery_invalid"));
            }
            if let Some(sent_id) = &external_sent_id {
                sent::validate_evidence(&mut db, sent_id, &mail.account_id, &mail.sender).await?;
            }
            let linked = if let Some(mut input) = contact {
                if !input.methods.iter().any(|method| {
                    method.kind == "email" && method.value.trim().eq_ignore_ascii_case(&mail.sender)
                }) {
                    return Err(Failure::Code("mail_discovery_sender_required"));
                }
                if input.customer_source.trim().is_empty() {
                    input.customer_source = "邮件发现".into();
                }
                if input.first_contact_channel.trim().is_empty() {
                    input.first_contact_channel = "邮件".into();
                }
                match crm::create_contact(
                    &mut db,
                    *input,
                    false,
                    fields,
                    None,
                    confirmed_relationship,
                    actor,
                    Some(&mail.sender),
                )
                .await
                .map_err(crm_error)?
                {
                    CrmReply::Saved { id } => Some(id),
                    CrmReply::Duplicates { matches } => {
                        return Ok(Reply::DiscoveryDuplicates { matches })
                    }
                    _ => return Err(Failure::Code("mail_discovery_invalid")),
                }
            } else {
                contact_id.or_else(|| (mail.match_state != "contact").then_some(mail.contact_id).flatten())
            };
            if let Some(contact) = &linked {
                active_contact(&mut db, contact).await?;
                store::apply_link(&mut db, &id, contact, actor, classification.is_contact())
                    .await?;
                if let Some(sent) = external_sent_id
                    .as_deref()
                    .filter(|_| classification.is_contact())
                {
                    sqlx::query("UPDATE external_sent_recipients SET contact_id=?,revision=revision+1
                        WHERE sent_id=? AND recipient=? AND contact_id IS NULL AND NOT is_duplicate
                        AND EXISTS(SELECT 1 FROM contact_methods WHERE contact_id=? AND normalized=? AND kind='email')")
                        .bind(contact).bind(sent).bind(&mail.sender).bind(contact).bind(&mail.sender).execute(&mut *db).await?;
                }
                if !classification.is_contact() {
                    sqlx::query("DELETE FROM activities WHERE related_message_id=? AND event_type='email_received' AND source='system'")
                        .bind(&id).execute(&mut *db).await?;
                }
            }
            if classification.as_str() == "unsubscribe" {
                let address = super::super::email_address(&mail.sender)?.to_ascii_lowercase();
                super::super::block_address(&mut db, &address).await?;
            }
            (
                "confirmed",
                classification.as_str().to_owned(),
                note,
                linked,
                external_sent_id,
            )
        }
        DiscoveryResolution::Reopen => unreachable!(),
    };
    sqlx::query("INSERT INTO inbox_discoveries(message_id,classification,state,note,contact_id,external_sent_id,reviewed_by)
        VALUES (?,?,?,?,?,?,?) ON CONFLICT(message_id) DO UPDATE SET classification=excluded.classification,
        state=excluded.state,note=excluded.note,contact_id=excluded.contact_id,external_sent_id=excluded.external_sent_id,
        reviewed_by=excluded.reviewed_by,revision=inbox_discoveries.revision+1,updated_at=unixepoch()")
        .bind(&id).bind(&classification).bind(state).bind(note).bind(&linked).bind(evidence).bind(actor.id).execute(&mut *db).await?;
    if let Some(lead) = &lead_id {
        if let Some(contact) = linked.as_deref().filter(|_| state == "confirmed" && matches!(classification.as_str(), "business_reply" | "ordinary_reply" | "declined")) {
            let n = sqlx::query("UPDATE lead_candidates SET review_status='promoted',promoted_contact_id=?,record_revision=record_revision+1,updated_at=unixepoch()
                WHERE id=? AND mail_discovery=1 AND review_status='pending' AND NOT EXISTS(SELECT 1 FROM lead_candidates WHERE promoted_contact_id=?)")
                .bind(contact).bind(lead).bind(contact).execute(&mut *db).await?.rows_affected();
            if n > 0 {
                super::audit(&mut db, actor.source, "lead", lead, "promote").await?;
            } else {
                close_lead(&mut db, lead, actor.source).await?;
            }
        } else if state == "rejected" {
            let n = sqlx::query("UPDATE lead_candidates SET review_status='rejected',record_revision=record_revision+1,updated_at=unixepoch()
                WHERE id=? AND mail_discovery=1 AND review_status='pending'
                AND NOT EXISTS(SELECT 1 FROM inbox_discoveries WHERE lead_id=? AND state='pending')")
                .bind(lead).bind(lead).execute(&mut *db).await?.rows_affected();
            if n > 0 {
                super::audit(&mut db, actor.source, "lead", lead, "reject").await?;
            }
        } else if state == "confirmed" {
            close_lead(&mut db, lead, actor.source).await?;
        }
    }
    if state == "rejected" {
        lead_id = None;
    }
    record_event(
        &mut db,
        &id,
        actor,
        if state == "confirmed" {
            "confirm_mail_discovery"
        } else {
            "reject_mail_discovery"
        },
        None,
    )
    .await?;
    db.commit().await?;
    Ok(Reply::DiscoverySaved {
        id,
        contact_id: linked,
        lead_id,
    })
}

async fn close_lead(db: &mut SqliteConnection, lead: &str, source: Source) -> Result<()> {
    let n = sqlx::query("UPDATE lead_candidates SET mail_discovery_closed=1,record_revision=record_revision+1,updated_at=unixepoch()
        WHERE id=? AND mail_discovery=1 AND review_status='pending' AND mail_discovery_closed=0
        AND NOT EXISTS(SELECT 1 FROM inbox_discoveries WHERE lead_id=? AND state='pending')")
        .bind(lead).bind(lead).execute(&mut *db).await?.rows_affected();
    if n > 0 {
        super::audit(db, source, "lead", lead, "close_mail_discovery").await?;
    }
    Ok(())
}

async fn active_contact(db: &mut SqliteConnection, id: &str) -> Result<()> {
    let ok: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM contacts WHERE id=? AND archived_at IS NULL AND merged_into IS NULL)")
        .bind(id).fetch_one(db).await?;
    if !ok {
        return Err(Failure::Code("crm_not_found"));
    }
    Ok(())
}

fn crm_error(error: crm::Error) -> Failure {
    match error {
        crm::Error::Database(error) => Failure::Database(error),
        crm::Error::NotFound => Failure::Code("crm_not_found"),
        crm::Error::ReadOnly => Failure::Code("crm_read_only"),
        crm::Error::Conflict(_) => Failure::Code("crm_revision_conflict"),
        crm::Error::Invalid(_) => Failure::Code("crm_invalid_field"),
    }
}

pub(super) async fn queue(
    pool: &SqlitePool,
    account: Option<&str>,
    offset: u32,
    after: Option<i64>,
    contact: Option<&str>,
    keyword: Option<&str>,
    include_linked: bool,
) -> Result<Reply> {
    if let Some(keyword) = keyword { super::super::check_text(keyword, 320)?; }
    // Existing small offsets still work. Returned opaque offsets encode a rowid cursor,
    // so processing earlier rows cannot shift subsequent pages.
    const CURSOR_FLAG: u32 = 1 << 31;
    let cursor = after.or_else(|| (offset & CURSOR_FLAG != 0).then_some(i64::from(offset & !CURSOR_FLAG)));
    let legacy_offset = if cursor.is_some() { 0 } else { offset };
    let mut db = pool.begin().await?;
    let query = format!("SELECT i.rowid discovery_cursor,{} WHERE i.message_role='correspondence' AND i.non_customer=0
       AND (?1 IS NULL OR i.account_id=?1) AND i.rowid>coalesce(?2,0)
       AND NOT EXISTS(SELECT 1 FROM inbox_discoveries d WHERE d.message_id=i.id)
       AND (?4 IS NULL OR i.contact_id=?4)
       AND (?5 IS NULL OR instr(lower(i.subject || ' ' || i.sender),lower(?5))>0)
       AND (?6 OR i.match_state NOT IN ('thread','manual'))
       ORDER BY i.rowid LIMIT 21 OFFSET ?3", store::RECEIVE_ROW.trim_start_matches("SELECT "));
    let mut rows = sqlx::query(&query)
        .bind(account)
        .bind(cursor)
        .bind(i64::from(legacy_offset))
        .bind(contact)
        .bind(keyword.filter(|value| !value.trim().is_empty()))
        .bind(include_linked)
        .map(|r| (r.get::<i64, _>("discovery_cursor"), store::row(r)))
        .fetch_all(&mut *db)
        .await?;
    let has_more = rows.len() > 20;
    rows.truncate(20);
    let next_cursor = rows.last().map(|(id, _)| *id);
    let rows = rows.into_iter().map(|(_, row)| row).collect::<Vec<_>>();
    let next_offset = next_cursor.and_then(|value| u32::try_from(value).ok())
        .filter(|value| *value < CURSOR_FLAG).filter(|_| has_more).map(|value| value | CURSOR_FLAG);
    let stamp = epoch(&mut db).await?;
    db.commit().await?;
    Ok(Reply::DiscoveryQueue {
        rows,
        next_offset,
        next_cursor,
        epoch: stamp,
    })
}

async fn record_event(
    db: &mut SqliteConnection,
    id: &str,
    actor: Actor<'_>,
    operation: &str,
    request: Option<&str>,
) -> Result<()> {
    sqlx::query("INSERT INTO inbox_discovery_events(message_id,actor_id,operation,snapshot)
        SELECT message_id,?, ?,json_object('classification',classification,'state',state,'note',note,'contact_id',contact_id,
        'suggested_contact_id',suggested_contact_id,'lead_id',lead_id,'external_sent_id',external_sent_id,'proposal',json(proposal_json),
        'bounce_job',(SELECT outbox_id FROM mail_delivery_events WHERE inbox_id=message_id AND review_thread_id IS NOT NULL))
        FROM inbox_discoveries WHERE message_id=?")
        .bind(actor.id).bind(operation).bind(id).execute(&mut *db).await?;
    super::super::audit_as(
        db,
        actor.source,
        actor.id,
        "inbox_message",
        id,
        operation,
        request,
    )
    .await
}
