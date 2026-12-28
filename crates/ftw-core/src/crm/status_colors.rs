use super::{is_hex_color, Actor, Error, Result};
#[cfg(test)]
use ftw_ipc::crm::Source;
use ftw_ipc::crm::Result as Reply;
use sqlx::{SqliteConnection, SqlitePool};
use std::collections::BTreeMap;

type Colors = BTreeMap<String, String>;

async fn read(db: &mut SqliteConnection) -> Result<Colors> {
    let value: Option<String> =
        sqlx::query_scalar("SELECT value FROM app_settings WHERE key='crm_status_colors'")
            .fetch_optional(db)
            .await?;
    value
        .map(|v| serde_json::from_str(&v))
        .transpose()
        .map_err(|_| Error::Invalid("status_colors"))
        .map(Option::unwrap_or_default)
}

async fn validate(db: &mut SqliteConnection, key: &str, color: Option<&str>) -> Result<()> {
    let (field, code) = key.split_once('.').ok_or(Error::Invalid("status_colors"))?;
    let catalog_field = match field {
        "stage" => "stage",
        "sample" => "sample_status",
        "level" => "customer_level",
        _ => return Err(Error::Invalid("status_colors")),
    };
    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM crm_state_options WHERE field=? AND code=?)",
    )
    .bind(catalog_field)
    .bind(code)
    .fetch_one(db)
    .await?;
    if !(exists || (field == "sample" && code == "unknown")) {
        return Err(Error::Invalid("status_colors"));
    }
    if let Some(color) = color {
        if !(is_hex_color(color)
            || [
                "gray", "blue", "teal", "green", "amber", "orange", "purple", "rose",
            ]
            .contains(&color))
        {
            return Err(Error::Invalid("status_colors"));
        }
    }
    Ok(())
}

async fn write(db: &mut SqliteConnection, colors: &Colors) -> Result<()> {
    let value = serde_json::to_string(colors).map_err(|_| Error::Invalid("status_colors"))?;
    sqlx::query("INSERT INTO app_settings(key,value) VALUES('crm_status_colors',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')")
        .bind(value).execute(&mut *db).await?;
    sqlx::query("UPDATE app_change_counters SET revision=revision+1 WHERE domain='configuration'")
        .execute(&mut *db)
        .await?;
    Ok(())
}

pub(super) async fn get(pool: &SqlitePool) -> Result<Reply> {
    let mut db = pool.acquire().await?;
    Ok(Reply::StatusColors {
        colors: read(&mut db).await?,
    })
}

pub(super) async fn save(pool: &SqlitePool, actor: Actor<'_>, colors: Colors) -> Result<Reply> {
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    if !actor.manages_crm(&mut tx).await? { return Err(Error::ReadOnly); }
    for (key, color) in &colors {
        validate(&mut tx, key, Some(color)).await?;
    }
    write(&mut tx, &colors).await?;
    super::audit(&mut tx, actor, "crm_status_colors", "global", "update").await?;
    tx.commit().await?;
    Ok(Reply::StatusColors { colors })
}

pub(super) async fn update(
    pool: &SqlitePool,
    actor: Actor<'_>,
    key: String,
    color: Option<String>,
) -> Result<Reply> {
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    if !actor.manages_crm(&mut tx).await? { return Err(Error::ReadOnly); }
    validate(&mut tx, &key, color.as_deref()).await?;
    let mut colors = read(&mut tx).await?;
    if let Some(color) = color {
        colors.insert(key, color);
    } else {
        colors.remove(&key);
    }
    write(&mut tx, &colors).await?;
    super::audit(&mut tx, actor, "crm_status_colors", "global", "update").await?;
    tx.commit().await?;
    Ok(Reply::StatusColors { colors })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn individual_updates_merge_atomically_and_preserve_old_api() {
        let dir = tempfile::tempdir().unwrap();
        let pool = crate::storage::open(dir.path(), dir.path()).await.unwrap();
        let initial = BTreeMap::from([("stage.replied".into(), "teal".into())]);
        save(&pool, Actor::DESKTOP, initial).await.unwrap();
        let (a, b) = tokio::join!(
            update(
                &pool,
                Actor::DESKTOP,
                "level.A".into(),
                Some("#123456".into())
            ),
            update(
                &pool,
                Actor::DESKTOP,
                "level.B".into(),
                Some("#abcdef".into())
            )
        );
        a.unwrap();
        b.unwrap();
        let Reply::StatusColors { colors } = get(&pool).await.unwrap() else {
            panic!("colors")
        };
        assert_eq!(colors.get("level.A").map(String::as_str), Some("#123456"));
        assert_eq!(colors.get("level.B").map(String::as_str), Some("#abcdef"));
        assert_eq!(
            colors.get("stage.replied").map(String::as_str),
            Some("teal")
        );
        update(&pool, Actor::DESKTOP, "level.A".into(), None)
            .await
            .unwrap();
        let Reply::StatusColors { colors } = get(&pool).await.unwrap() else {
            panic!("colors")
        };
        assert!(!colors.contains_key("level.A"));
        assert!(colors.contains_key("level.B"));
        assert!(matches!(
            update(&pool, Actor::DESKTOP, "level.B".into(), Some("#bad".into())).await,
            Err(Error::Invalid("status_colors"))
        ));
        let agent = Actor {
            source: Source::Agent,
            id: "test-agent",
            agent_run_id: None,
        };
        assert!(matches!(
            update(&pool, agent, "level.B".into(), None).await,
            Err(Error::ReadOnly)
        ));
        save(&pool, Actor::DESKTOP, BTreeMap::new()).await.unwrap();
        assert!(
            matches!(get(&pool).await.unwrap(), Reply::StatusColors { colors } if colors.is_empty())
        );
        pool.close().await;
    }
}
