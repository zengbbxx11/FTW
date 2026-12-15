pub(crate) mod backup;

use crate::CoreError;
use sqlx::{
    migrate::Migrator,
    sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous},
    SqlitePool,
};
use std::{path::Path, time::Duration};

pub(crate) static MIGRATOR: Migrator = sqlx::migrate!("./migrations");

pub async fn open(data: &Path, root: &Path) -> Result<SqlitePool, CoreError> {
    let filename = data.join("workbench.db");
    let existing = filename
        .try_exists()
        .map_err(|error| CoreError::Io("data_unavailable", error))?;
    let options = SqliteConnectOptions::new()
        .filename(filename)
        .create_if_missing(true)
        .foreign_keys(true)
        .journal_mode(SqliteJournalMode::Wal)
        .synchronous(SqliteSynchronous::Full)
        .busy_timeout(Duration::from_secs(5));
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await?;
    let migration = async {
        if let Some(latest) = MIGRATOR.iter().last().filter(|_| existing) {
            backup::before_migration(&pool, root, latest.version).await?;
        }
        MIGRATOR.run(&pool).await?;
        Ok::<_, CoreError>(())
    }
    .await;
    if let Err(error) = migration {
        pool.close().await;
        return Err(error);
    }
    Ok(pool)
}

pub async fn schema_version(pool: &SqlitePool) -> Result<i64, sqlx::Error> {
    sqlx::query_scalar("SELECT COALESCE(MAX(version), 0) FROM _sqlx_migrations WHERE success = 1")
        .fetch_one(pool)
        .await
}

pub async fn changes(pool: &SqlitePool) -> Result<ftw_ipc::ChangeVersions, sqlx::Error> {
    let mut tx = pool.begin().await?;
    let epoch = sqlx::query_scalar("SELECT epoch FROM app_change_epoch WHERE singleton=1")
        .fetch_one(&mut *tx)
        .await?;
    let mut domains: std::collections::BTreeMap<String, i64> =
        sqlx::query_as("SELECT domain,revision FROM app_change_counters")
            .fetch_all(&mut *tx)
            .await?
            .into_iter()
            .collect();
    let expired = sqlx::query_scalar(
        "SELECT COUNT(*) FROM mail_drafts_review WHERE state='approved' AND approval_expired",
    )
    .fetch_one(&mut *tx)
    .await?;
    domains.insert("mail_expiration".to_owned(), expired);
    tx.commit().await?;
    Ok(ftw_ipc::ChangeVersions { epoch, domains })
}

#[cfg(test)]
mod migration_tests {
    use super::*;
    use ftw_ipc::{crm::{self, ContactInput, Method}, Response};
    use std::borrow::Cow;

    #[tokio::test]
    async fn populated_schema_39_upgrades_with_backup_and_preserves_contact_methods() {
        let dir = tempfile::tempdir().unwrap();
        let options = SqliteConnectOptions::new().filename(dir.path().join("workbench.db"))
            .create_if_missing(true).foreign_keys(true);
        let pool = SqlitePoolOptions::new().max_connections(1).connect_with(options).await.unwrap();
        let old = Migrator { migrations: Cow::Owned(MIGRATOR.iter().filter(|m| m.version <= 39).cloned().collect()),
            ..Migrator::DEFAULT };
        old.run(&pool).await.unwrap();
        let methods = [("email", "old@example.test"), ("phone", "+123"), ("whatsapp", "+456"), ("other", "legacy profile")]
            .into_iter().map(|(kind, value)| Method { id: None, kind: kind.into(), value: value.into(),
                label: "saved".into(), is_primary: true, is_verified: false }).collect();
        let result = crate::crm::dispatch(&pool, crm::Command::SaveContact { id: None, allow_duplicate: false,
            input: Box::new(ContactInput { display_name: "Legacy contact".into(), methods, ..Default::default() }) },
            crate::crm::Actor::DESKTOP).await;
        let Response::Crm { data } = result else { panic!("{result:?}") };
        let crm::Result::Saved { id } = *data else { panic!("contact") };
        let before: Vec<(String, String, String, String, i64)> = sqlx::query_as(
            "SELECT id,kind,value,label,position FROM contact_methods WHERE contact_id=? ORDER BY position")
            .bind(&id).fetch_all(&pool).await.unwrap();
        sqlx::query("INSERT INTO app_settings(key,value) VALUES ('fixture-layout','preserved')")
            .execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO local_secrets(id,protected) VALUES ('fixture',X'00')").execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO email_accounts(id,display_name,email_address,smtp_host,smtp_port,smtp_security,smtp_username,secret_ref) VALUES ('fixture','Fixture','sender@example.test','smtp.example.test',465,'tls','sender','fixture')")
            .execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO email_drafts(id,contact_id,account_id,recipient,subject,body_text,attachments_json,state,source) VALUES ('draft',?,'fixture','old@example.test','Legacy draft','body','[]','pending_approval','agent')")
            .bind(&id).execute(&pool).await.unwrap();
        pool.close().await;

        let upgraded = open(dir.path(), dir.path()).await.unwrap();
        assert_eq!(schema_version(&upgraded).await.unwrap(), 40);
        let after: Vec<(String, String, String, String, i64)> = sqlx::query_as(
            "SELECT id,kind,value,label,position FROM contact_methods WHERE contact_id=? ORDER BY position")
            .bind(&id).fetch_all(&upgraded).await.unwrap();
        assert_eq!(before, after);
        let draft: (String, String, i64, Option<i64>) = sqlx::query_as("SELECT subject,state,manual_review_required,trashed_at FROM mail_drafts_review WHERE id='draft'")
            .fetch_one(&upgraded).await.unwrap();
        assert_eq!(draft, ("Legacy draft".into(), "pending_approval".into(), 0, None));
        let setting: String = sqlx::query_scalar("SELECT value FROM app_settings WHERE key='fixture-layout'")
            .fetch_one(&upgraded).await.unwrap();
        assert_eq!(setting, "preserved");
        assert!(sqlx::query("PRAGMA foreign_key_check").fetch_all(&upgraded).await.unwrap().is_empty());
        sqlx::query("INSERT INTO contact_methods(id,contact_id,kind,value,normalized,label,is_primary,is_verified,position) VALUES ('linkedin',?,'linkedin','profile','profile','',1,0,4)")
            .bind(&id).execute(&upgraded).await.unwrap();
        let backups = std::fs::read_dir(dir.path().join("backups")).unwrap().collect::<Result<Vec<_>, _>>().unwrap()
            .into_iter().filter(|entry| entry.path().extension().is_some_and(|ext| ext == "db")).collect::<Vec<_>>();
        assert_eq!(backups.len(), 1);
        let original = SqlitePoolOptions::new().max_connections(1).connect_with(
            SqliteConnectOptions::new().filename(backups[0].path()).read_only(true)).await.unwrap();
        assert_eq!(schema_version(&original).await.unwrap(), 39);
        let original_methods: i64 = sqlx::query_scalar("SELECT count(*) FROM contact_methods WHERE contact_id=?")
            .bind(&id).fetch_one(&original).await.unwrap();
        assert_eq!(original_methods, 4);
    }
}
