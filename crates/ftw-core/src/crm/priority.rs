use super::{audit, contacts, Actor, Error, Result};
use ftw_ipc::{
    crm::{Result as Reply, Source},
    views::CellTarget,
};
use sqlx::{SqliteConnection, SqlitePool};
use std::collections::HashSet;

pub(super) fn require_manual(actor: Actor<'_>) -> Result<()> {
    if !matches!(actor.source, Source::Manual) {
        return Err(Error::ReadOnly);
    }
    Ok(())
}

pub(super) async fn set(
    pool: &SqlitePool,
    actor: Actor<'_>,
    targets: Vec<CellTarget>,
    priority: bool,
) -> Result<Reply> {
    require_manual(actor)?;
    if targets.is_empty() || targets.len() > 1000 {
        return Err(Error::Invalid("cell_targets"));
    }
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    let mut seen = HashSet::new();
    for target in &targets {
        if !seen.insert(&target.id) {
            return Err(Error::Invalid("cell_targets"));
        }
        contacts::check_revision(&mut tx, &target.id, target.revision, Some(&target.epoch)).await?;
        write(&mut tx, actor, &target.id, priority).await?;
    }
    tx.commit().await?;
    Ok(Reply::CellsUpdated {
        count: targets.len(),
    })
}

pub(super) async fn write(
    db: &mut SqliteConnection,
    actor: Actor<'_>,
    id: &str,
    priority: bool,
) -> Result<()> {
    require_manual(actor)?;
    let current: Option<(bool, Option<i64>)> =
        sqlx::query_as("SELECT is_priority,archived_at FROM contacts WHERE id=?")
            .bind(id)
            .fetch_optional(&mut *db)
            .await?;
    let (old, archived) = current.ok_or(Error::NotFound)?;
    if archived.is_some() {
        return Err(Error::ReadOnly);
    }
    if old != priority {
        sqlx::query("UPDATE contacts SET is_priority=?,updated_by=?,updated_at=unixepoch(),record_revision=record_revision+1 WHERE id=?")
            .bind(priority).bind(actor.id).bind(id).execute(&mut *db).await?;
        audit(
            db,
            actor,
            "customer_priority",
            id,
            if priority { "mark" } else { "unmark" },
        )
        .await?;
    }
    Ok(())
}
