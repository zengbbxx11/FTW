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
    async fn schema_53_keeps_sample_orders_and_existing_internal_plans() {
        let pool = SqlitePoolOptions::new().max_connections(1)
            .connect("sqlite::memory:").await.unwrap();
        let old = Migrator {
            migrations: Cow::Owned(MIGRATOR.iter().filter(|m| m.version <= 52).cloned().collect()),
            ..Migrator::DEFAULT
        };
        old.run(&pool).await.unwrap();
        let result = crate::crm::dispatch(&pool, crm::Command::SaveContact {
            id: None, allow_duplicate: false,
            input: Box::new(ContactInput { display_name: "Sample buyer".into(), ..Default::default() })
        }, crate::crm::Actor::DESKTOP).await;
        let Response::Crm { data } = result else { panic!("{result:?}") };
        let crm::Result::Saved { id } = *data else { panic!("contact") };
        sqlx::query("INSERT INTO crm_orders(id,contact_id,kind,title,status,payment_status,created_by,updated_by)
            VALUES ('paid',?1,'sample','Test A','in_transit','paid','manual','manual'),
                   ('other',?1,'sample','Test B','evaluating','','manual','manual')")
            .bind(id).execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO ops_followups(subject,target,revision,target_version,waiting,observation,next_action,review_on)
            VALUES ('order','other',1,1,'customer','In testing','Read feedback','2020-02-01')")
            .execute(&pool).await.unwrap();
        let snapshot = "SELECT json_array(o.id,o.title,o.status,o.payment_status,o.revision,h.revision,
            h.waiting,h.observation,h.next_action,h.review_on,h.recorded)
            FROM crm_orders o LEFT JOIN ops_followups h ON h.target=o.id ORDER BY o.id";
        let before: Vec<String> = sqlx::query_scalar(snapshot).fetch_all(&pool).await.unwrap();
        MIGRATOR.run(&pool).await.unwrap();
        assert_eq!(before, sqlx::query_scalar::<_, String>(snapshot).fetch_all(&pool).await.unwrap());
        let trial: (String, String, i64) = sqlx::query_as("SELECT product,queue_state,num_paid
            FROM ops_trial_queue WHERE id='paid'").fetch_one(&pool).await.unwrap();
        assert_eq!(trial, ("Test A".into(), "verify_link".into(), 1));
        let due: (String, String) = sqlx::query_as("SELECT review_status,waiting FROM ops_tracking
            WHERE target='other'").fetch_one(&pool).await.unwrap();
        assert_eq!(due, ("overdue".into(), "customer".into()));
        assert_eq!(sqlx::query_scalar::<_, i64>("SELECT count(*) FROM ops_daily WHERE state='task'
            AND json_extract(fields,'$.target')='other'").fetch_one(&pool).await.unwrap(), 1);
        assert!(sqlx::query("PRAGMA foreign_key_check").fetch_all(&pool).await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn schema_42_preserves_agent_policy_and_change_notifications() {
        let pool = SqlitePoolOptions::new().max_connections(1)
            .connect("sqlite::memory:").await.unwrap();
        let old = Migrator {
            migrations: Cow::Owned(MIGRATOR.iter().filter(|m| m.version <= 41).cloned().collect()),
            ..Migrator::DEFAULT
        };
        old.run(&pool).await.unwrap();
        sqlx::query(
            r#"UPDATE mail_agent_policy SET mode='automatic', revision=8, accounts_json='["acct"]',
               purposes_json='["first_outreach"]', daily_limit=17, task_limit=4,
               interval_seconds=120, ledger_required=1 WHERE id=1"#,
        ).execute(&pool).await.unwrap();
        let policy = "SELECT json_array(id,mode,revision,accounts_json,purposes_json,daily_limit,
                      task_limit,interval_seconds,ledger_required) FROM mail_agent_policy";
        let before: String = sqlx::query_scalar(policy).fetch_one(&pool).await.unwrap();
        let counter = "SELECT revision FROM app_change_counters WHERE domain='mail_agent_policy'";
        let revision: i64 = sqlx::query_scalar(counter).fetch_one(&pool).await.unwrap();
        MIGRATOR.run(&pool).await.unwrap();
        assert_eq!(sqlx::query_scalar::<_, String>(policy).fetch_one(&pool).await.unwrap(), before);
        for (limit, valid) in [(0, false), (1, true), (100, true), (101, false)] {
            let update = sqlx::query("UPDATE mail_agent_policy SET daily_limit=?")
                .bind(limit).execute(&pool).await;
            assert_eq!(update.is_ok(), valid, "daily_limit={limit}");
        }
        assert_eq!(sqlx::query_scalar::<_, i64>(counter).fetch_one(&pool).await.unwrap(), revision + 2);
    }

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
        assert_eq!(schema_version(&upgraded).await.unwrap(), 56);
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


#[cfg(test)]
#[tokio::test]
async fn schema_42_reopens_without_inventing_opportunities() {
    use std::borrow::Cow;
    let dir = tempfile::tempdir().unwrap();
    let path=dir.path().join("workbench.db");
    let options=sqlx::sqlite::SqliteConnectOptions::new().filename(&path).create_if_missing(true);
    let pool=SqlitePool::connect_with(options).await.unwrap();
    let old = Migrator { migrations: Cow::Owned(MIGRATOR.iter().filter(|m| m.version <= 42).cloned().collect()), ..Migrator::DEFAULT };
    old.run(&pool).await.unwrap();
    pool.close().await;
    for _ in 0..2 {
      let upgraded=open(dir.path(),dir.path()).await.unwrap();
      assert_eq!(schema_version(&upgraded).await.unwrap(),56);
      assert_eq!(sqlx::query_scalar::<_,i64>("SELECT count(*) FROM crm_opportunities").fetch_one(&upgraded).await.unwrap(),0);
      upgraded.close().await;
    }
}
