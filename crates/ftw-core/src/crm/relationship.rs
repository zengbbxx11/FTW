use super::{audit, contacts, Actor, Error, Result};
use ftw_ipc::{
    crm::{BusinessRelationship, Result as Reply, Source},
    views::CellTarget,
};
use sqlx::{SqliteConnection, SqlitePool};
use std::collections::HashSet;

pub(crate) async fn confirmed(
    db: &mut SqliteConnection,
    contact_id: &str,
) -> std::result::Result<bool, sqlx::Error> {
    Ok(sqlx::query_scalar::<_, bool>(
        "SELECT confirmed FROM contact_business_relationships WHERE contact_id=?",
    )
    .bind(contact_id)
    .fetch_optional(db)
    .await?
    .unwrap_or(false))
}

pub(super) async fn describe(
    db: &mut SqliteConnection,
    contact_id: &str,
) -> Result<BusinessRelationship> {
    let row: Option<(bool, Option<String>)> = sqlx::query_as(
        "SELECT confirmed,activity_id FROM contact_business_relationships WHERE contact_id=?",
    )
    .bind(contact_id)
    .fetch_optional(&mut *db)
    .await?;
    let (is_confirmed, source) = match row {
        Some((true, Some(_))) => (true, "human_activity"),
        Some((true, None)) => (true, "human_confirmed"),
        Some((false, _)) => (false, "revoked"),
        None => (false, "unconfirmed"),
    };
    Ok(BusinessRelationship {
        confirmed: is_confirmed,
        source: source.into(),
    })
}

pub(super) async fn set(
    pool: &SqlitePool,
    actor: Actor<'_>,
    targets: Vec<CellTarget>,
    confirmed: bool,
) -> Result<Reply> {
    if !matches!(actor.source, Source::Manual) {
        return Err(Error::ReadOnly);
    }
    if targets.is_empty() || targets.len() > 100 {
        return Err(Error::Invalid("relationship_targets"));
    }
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    let mut seen = HashSet::new();
    for target in &targets {
        if !seen.insert(&target.id) {
            return Err(Error::Invalid("relationship_targets"));
        }
        contacts::check_revision(&mut tx, &target.id, target.revision, Some(&target.epoch)).await?;
        let active: bool =
            sqlx::query_scalar("SELECT archived_at IS NULL FROM contacts WHERE id=?")
                .bind(&target.id)
                .fetch_one(&mut *tx)
                .await?;
        if !active {
            return Err(Error::ReadOnly);
        }
        write(&mut tx, actor, &target.id, confirmed).await?;
    }
    tx.commit().await?;
    Ok(Reply::CellsUpdated {
        count: targets.len(),
    })
}

pub(super) async fn write(
    db: &mut SqliteConnection,
    actor: Actor<'_>,
    contact_id: &str,
    confirmed: bool,
) -> Result<()> {
    sqlx::query("INSERT INTO contact_business_relationships(contact_id,confirmed,confirmed_by,activity_id) VALUES(?,?,?,NULL)
        ON CONFLICT(contact_id) DO UPDATE SET confirmed=excluded.confirmed,confirmed_by=excluded.confirmed_by,
        confirmed_at=unixepoch(),activity_id=NULL,revision=contact_business_relationships.revision+1")
        .bind(contact_id).bind(confirmed).bind(actor.id).execute(&mut *db).await?;
    sqlx::query("UPDATE contacts SET record_revision=record_revision+1,updated_at=unixepoch(),updated_by=? WHERE id=?")
        .bind(actor.id).bind(contact_id).execute(&mut *db).await?;
    audit(
        db,
        actor,
        "business_relationship",
        contact_id,
        if confirmed { "confirm" } else { "revoke" },
    )
    .await
}

pub(super) async fn record_human_activity(
    db: &mut SqliteConnection,
    actor: Actor<'_>,
    contact_id: &str,
    activity_id: &str,
    event_type: &str,
    occurred_at: i64,
    counts_as_contact: Option<bool>,
) -> Result<()> {
    if matches!(actor.source, Source::Manual)
        && matches!(event_type, "call" | "chat" | "meeting")
        && counts_as_contact != Some(false)
    {
        let inserted = sqlx::query("INSERT INTO contact_business_relationships(contact_id,confirmed,confirmed_by,activity_id)
          SELECT ?,1,?,? WHERE ?<=unixepoch() ON CONFLICT(contact_id) DO NOTHING")
            .bind(contact_id).bind(actor.id).bind(activity_id).bind(occurred_at).execute(&mut *db).await?.rows_affected();
        if inserted > 0 {
            sqlx::query("UPDATE contacts SET record_revision=record_revision+1,updated_at=unixepoch(),updated_by=? WHERE id=?")
                .bind(actor.id).bind(contact_id).execute(&mut *db).await?;
            audit(
                db,
                actor,
                "business_relationship",
                contact_id,
                "confirm_from_activity",
            )
            .await?;
        }
    }
    Ok(())
}
