use super::{audit, contacts, new_id, validation, Actor, Error, Result};
use ftw_ipc::crm::{LevelOption, LevelOptionsCommand, Result as Reply};
use sqlx::{SqliteConnection, SqlitePool};
use std::collections::{HashMap, HashSet};

pub(super) async fn validate(
    db: &mut SqliteConnection,
    value: &str,
    previous: Option<&str>,
) -> Result<()> {
    if value.trim().is_empty() {
        return Ok(());
    }
    let code = contacts::canonical_state(db, "customer_level", value).await?;
    if let Some(previous) = previous {
        if code == contacts::canonical_state(db, "customer_level", previous).await? {
            return Ok(());
        }
    }
    let enabled: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM crm_state_options WHERE field='customer_level' AND code=? AND NOT archived)")
        .bind(code).fetch_one(db).await?;
    if !enabled {
        return Err(Error::Invalid("customer_level_unavailable"));
    }
    Ok(())
}

async fn read(db: &mut SqliteConnection) -> Result<(Vec<LevelOption>, i64, String)> {
    let rows: Vec<(String, String, bool)> = sqlx::query_as("SELECT code,label,archived FROM crm_state_options WHERE field='customer_level' ORDER BY position,code")
        .fetch_all(&mut *db).await?;
    let (revision, epoch) = sqlx::query_as("SELECT revision,(SELECT epoch FROM app_change_epoch WHERE singleton=1) FROM crm_level_configuration WHERE singleton=1")
        .fetch_one(&mut *db).await?;
    Ok((
        rows.into_iter()
            .map(|(code, label, archived)| LevelOption {
                code: Some(code),
                label,
                archived,
            })
            .collect(),
        revision,
        epoch,
    ))
}

pub(super) async fn execute(
    pool: &SqlitePool,
    actor: Actor<'_>,
    command: LevelOptionsCommand,
) -> Result<Reply> {
    let mut tx = if matches!(&command, LevelOptionsCommand::List) {
        pool.begin().await?
    } else {
        pool.begin_with("BEGIN IMMEDIATE").await?
    };
    let (existing, revision, epoch) = read(&mut tx).await?;
    match command {
        LevelOptionsCommand::List => {
            tx.commit().await?;
            Ok(Reply::CustomerLevelOptions {
                options: existing,
                revision,
                epoch,
            })
        }
        LevelOptionsCommand::Save {
            expected_revision,
            expected_epoch,
            mut options,
        } => {
            if revision != expected_revision || epoch != expected_epoch {
                return Err(Error::Conflict(revision));
            }
            if options.is_empty() || options.len() > 36 {
                return Err(Error::Invalid("level_options"));
            }
            let before =
                serde_json::to_string(&existing).map_err(|_| Error::Invalid("level_options"))?;
            let originals: HashMap<String, String> = existing
                .iter()
                .map(|item| (item.code.clone().unwrap_or_default(), item.label.clone()))
                .collect();
            let mut seen = HashSet::new();
            let mut labels = HashSet::new();
            for item in &mut options {
                validation::text(&mut item.label, "level_option_label", 80, true)?;
                if !labels.insert(item.label.to_lowercase()) {
                    return Err(Error::Invalid("level_option_duplicate"));
                }
                if let Some(code) = &item.code {
                    if !originals.contains_key(code) || !seen.insert(code.clone()) {
                        return Err(Error::Invalid("level_option_id"));
                    }
                } else {
                    item.code = Some(format!("level_{}", new_id()));
                }
                let code = item
                    .code
                    .as_deref()
                    .ok_or(Error::Invalid("level_option_id"))?;
                let alias_owner: Option<String> = sqlx::query_scalar("SELECT code FROM crm_state_aliases WHERE field='customer_level' AND alias=? COLLATE NOCASE")
                    .bind(&item.label).fetch_optional(&mut *tx).await?;
                if alias_owner.is_some_and(|owner| owner != code) {
                    return Err(Error::Invalid("level_option_duplicate"));
                }
            }
            if seen.len() != originals.len() {
                return Err(Error::Invalid("level_option_archive_required"));
            }
            for (position, item) in options.iter().enumerate() {
                let code = item
                    .code
                    .as_deref()
                    .ok_or(Error::Invalid("level_option_id"))?;
                sqlx::query("INSERT INTO crm_state_options(field,code,label,position,archived) VALUES('customer_level',?,?,?,?) ON CONFLICT(field,code) DO UPDATE SET label=excluded.label,position=excluded.position,archived=excluded.archived")
                    .bind(code).bind(&item.label).bind(position as i64).bind(item.archived).execute(&mut *tx).await?;
                for alias in [code, item.label.as_str()] {
                    sqlx::query("INSERT OR IGNORE INTO crm_state_aliases(field,alias,code) VALUES('customer_level',?,?)")
                        .bind(alias).bind(code).execute(&mut *tx).await?;
                }
            }
            let next = revision + 1;
            let after =
                serde_json::to_string(&options).map_err(|_| Error::Invalid("level_options"))?;
            sqlx::query("UPDATE crm_level_configuration SET revision=? WHERE singleton=1")
                .bind(next)
                .execute(&mut *tx)
                .await?;
            sqlx::query("INSERT INTO crm_level_history(revision,actor_id,source,before_json,after_json) VALUES(?,?,?,?,?)")
                .bind(next).bind(actor.id).bind(actor.source.as_str()).bind(before).bind(after).execute(&mut *tx).await?;
            audit(&mut tx, actor, "customer_level_options", "levels", "save").await?;
            tx.commit().await?;
            Ok(Reply::CustomerLevelOptions {
                options,
                revision: next,
                epoch,
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::crm::{cells, priority};
    use ftw_ipc::{
        crm::{ContactInput, ContactQuery, Source},
        views::CellTarget,
    };

    const AGENT: Actor<'static> = Actor {
        source: Source::Agent,
        id: "fixture-agent",
        agent_run_id: None,
    };

    async fn create(pool: &SqlitePool, name: &str, level: &str, stage: &str) -> String {
        let mut tx = pool.begin().await.unwrap();
        let reply = contacts::save(
            &mut tx,
            None,
            ContactInput {
                display_name: name.into(),
                customer_level: level.into(),
                stage: stage.into(),
                ..Default::default()
            },
            true,
            Actor::DESKTOP,
        )
        .await
        .unwrap();
        tx.commit().await.unwrap();
        let Reply::Saved { id } = reply else {
            panic!("customer")
        };
        id
    }

    async fn target(pool: &SqlitePool, id: &str) -> CellTarget {
        let Reply::Contact { record } = contacts::get(pool, id).await.unwrap() else {
            panic!("contact")
        };
        CellTarget {
            id: id.into(),
            revision: record.record_revision,
            epoch: record.data_epoch,
        }
    }

    #[tokio::test]
    async fn human_priority_is_independent_of_levels_and_shared_queries() {
        let dir = tempfile::tempdir().unwrap();
        let pool = crate::storage::open(dir.path(), dir.path()).await.unwrap();
        let a = create(&pool, "A customer", "A", "paused").await;
        let c = create(&pool, "C customer", "C", "paused").await;
        let Reply::CustomerStats {
            priority: count, ..
        } = contacts::stats(&pool).await.unwrap()
        else {
            panic!("stats")
        };
        assert_eq!(count, 0);
        let query = ContactQuery {
            quick_view: "priority".into(),
            ..Default::default()
        };
        let Reply::Contacts { rows, .. } =
            contacts::list(&pool, query.clone(), AGENT).await.unwrap()
        else {
            panic!("list")
        };
        assert!(rows.is_empty());
        let c_target = target(&pool, &c).await;
        assert!(matches!(
            priority::set(
                &pool,
                AGENT,
                vec![CellTarget {
                    id: c_target.id.clone(),
                    revision: c_target.revision,
                    epoch: c_target.epoch.clone()
                }],
                true
            )
            .await,
            Err(Error::ReadOnly)
        ));
        assert!(matches!(
            cells::update_scope(
                &pool,
                AGENT,
                ContactQuery::default(),
                "irrelevant",
                "priority",
                "1".into()
            )
            .await,
            Err(Error::ReadOnly)
        ));
        priority::set(&pool, Actor::DESKTOP, vec![c_target], true)
            .await
            .unwrap();
        let Reply::Contacts { rows, .. } = contacts::list(&pool, query, AGENT).await.unwrap()
        else {
            panic!("list")
        };
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].id, c);
        assert!(rows[0].is_priority);
        assert_eq!(rows[0].customer_level, "C");
        let Reply::Contacts { rows, .. } = contacts::list(
            &pool,
            ContactQuery {
                quick_view: "worklist".into(),
                ..Default::default()
            },
            AGENT,
        )
        .await
        .unwrap() else {
            panic!("worklist")
        };
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].id, c);
        let Reply::Contacts { rows, .. } = contacts::list(
            &pool,
            ContactQuery {
                level: "A".into(),
                ..Default::default()
            },
            AGENT,
        )
        .await
        .unwrap() else {
            panic!("level")
        };
        assert_eq!(rows[0].id, a);
        cells::update(&pool, AGENT, vec![target(&pool, &c).await], "level", "S")
            .await
            .unwrap();
        let Reply::Contact { record } = contacts::get(&pool, &c).await.unwrap() else {
            panic!("contact")
        };
        assert_eq!(record.input.customer_level, "S");
        assert!(record.is_priority);
        assert!(matches!(
            super::super::merge::merge(
                &pool,
                AGENT,
                target(&pool, &a).await,
                target(&pool, &c).await
            )
            .await,
            Err(Error::Invalid("priority_manual_merge_required"))
        ));
        super::super::merge::merge(
            &pool,
            Actor::DESKTOP,
            target(&pool, &a).await,
            target(&pool, &c).await,
        )
        .await
        .unwrap();
        let Reply::Contact { record } = contacts::get(&pool, &a).await.unwrap() else {
            panic!("merged contact")
        };
        assert!(record.is_priority);
        pool.close().await;
    }

    #[tokio::test]
    async fn bulk_priority_requires_human_and_rechecks_matching_snapshot() {
        let dir = tempfile::tempdir().unwrap();
        let pool = crate::storage::open(dir.path(), dir.path()).await.unwrap();
        let first = create(&pool, "First", "A", "paused").await;
        let second = create(&pool, "Second", "A", "paused").await;
        let filter = ContactQuery {
            level: "A".into(),
            ..Default::default()
        };
        let Reply::BulkContacts { count, fingerprint } =
            cells::scope(&pool, Actor::DESKTOP, filter.clone())
                .await
                .unwrap()
        else {
            panic!("scope")
        };
        assert_eq!(count, 2);
        assert!(matches!(
            cells::update_scope(
                &pool,
                AGENT,
                filter.clone(),
                &fingerprint,
                "priority",
                "1".into()
            )
            .await,
            Err(Error::ReadOnly)
        ));
        assert!(matches!(
            cells::update_scope(
                &pool,
                Actor::DESKTOP,
                filter.clone(),
                &fingerprint,
                "priority",
                "1".into()
            )
            .await
            .unwrap(),
            Reply::CellsUpdated { count: 2 }
        ));
        assert!(matches!(
            cells::update_scope(
                &pool,
                Actor::DESKTOP,
                filter,
                &fingerprint,
                "priority",
                "0".into()
            )
            .await,
            Err(Error::Invalid("bulk_scope_changed"))
        ));
        priority::set(
            &pool,
            Actor::DESKTOP,
            vec![target(&pool, &first).await, target(&pool, &second).await],
            false,
        )
        .await
        .unwrap();
        let count: i64 = sqlx::query_scalar("SELECT count(*) FROM contacts WHERE is_priority")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(count, 0);
        pool.close().await;
    }

    #[tokio::test]
    async fn levels_can_be_managed_by_agent_without_losing_archived_or_unknown_values() {
        let dir = tempfile::tempdir().unwrap();
        let pool = crate::storage::open(dir.path(), dir.path()).await.unwrap();
        let b = create(&pool, "B customer", "B", "prospect").await;
        let other = create(&pool, "Other customer", "A", "prospect").await;
        let Reply::CustomerLevelOptions {
            mut options,
            revision,
            epoch,
        } = execute(&pool, AGENT, LevelOptionsCommand::List)
            .await
            .unwrap()
        else {
            panic!("levels")
        };
        assert_eq!(
            options.iter().map(|o| o.label.as_str()).collect::<Vec<_>>(),
            ["S", "A", "B", "C", "D"]
        );
        options
            .iter_mut()
            .find(|o| o.code.as_deref() == Some("B"))
            .unwrap()
            .archived = true;
        options
            .iter_mut()
            .find(|o| o.code.as_deref() == Some("A"))
            .unwrap()
            .label = "Preferred".into();
        options.push(LevelOption {
            code: None,
            label: "E".into(),
            archived: false,
        });
        let Reply::CustomerLevelOptions {
            options,
            revision: next,
            ..
        } = execute(
            &pool,
            AGENT,
            LevelOptionsCommand::Save {
                expected_revision: revision,
                expected_epoch: epoch.clone(),
                options,
            },
        )
        .await
        .unwrap()
        else {
            panic!("save")
        };
        assert_eq!(next, revision + 1);
        let e = options
            .iter()
            .find(|o| o.label == "E")
            .unwrap()
            .code
            .as_ref()
            .unwrap();
        assert!(matches!(
            execute(
                &pool,
                AGENT,
                LevelOptionsCommand::Save {
                    expected_revision: revision,
                    expected_epoch: epoch,
                    options: vec![]
                }
            )
            .await,
            Err(Error::Conflict(_))
        ));
        assert!(matches!(
            cells::update(
                &pool,
                AGENT,
                vec![target(&pool, &other).await],
                "level",
                "B"
            )
            .await,
            Err(Error::Invalid("customer_level_unavailable"))
        ));
        assert!(matches!(
            cells::update(
                &pool,
                AGENT,
                vec![target(&pool, &other).await],
                "level",
                "unconfigured"
            )
            .await,
            Err(Error::Invalid("customer_level_unavailable"))
        ));
        cells::update(&pool, AGENT, vec![target(&pool, &other).await], "level", e)
            .await
            .unwrap();
        let Reply::Contact { record } = contacts::get(&pool, &b).await.unwrap() else {
            panic!("contact")
        };
        let mut input = record.input;
        input.notes = "edit unrelated field".into();
        let mut tx = pool.begin().await.unwrap();
        contacts::save(&mut tx, Some(b.clone()), input, true, Actor::DESKTOP)
            .await
            .unwrap();
        tx.commit().await.unwrap();
        let Reply::Contacts { rows, .. } = contacts::list(
            &pool,
            ContactQuery {
                level: "B".into(),
                ..Default::default()
            },
            AGENT,
        )
        .await
        .unwrap() else {
            panic!("archived filter")
        };
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].id, b);
        let source: String =
            sqlx::query_scalar("SELECT source FROM crm_level_history WHERE revision=?")
                .bind(next)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(source, "agent");
        pool.close().await;
    }

    #[tokio::test]
    async fn upgrade_preserves_legacy_levels_and_does_not_invent_human_priority() {
        use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path().join("data");
        std::fs::create_dir(&data).unwrap();
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(
                SqliteConnectOptions::new()
                    .filename(data.join("workbench.db"))
                    .create_if_missing(true),
            )
            .await
            .unwrap();
        let mut old = sqlx::migrate!("./migrations");
        old.migrations.to_mut().retain(|m| m.version <= 38);
        old.run(&pool).await.unwrap();
        sqlx::query("INSERT INTO contacts(id,display_name,company_name,country_region,customer_type,customer_source,customer_level,stage,first_contact_channel,primary_language,main_need,sample_status,bulk_order_status,website_url,website_domain,alibaba_buyer_id,notes,source,created_by,updated_by) VALUES('legacy','Legacy','','','','','重点客户','paused','','','','','','','','','','agent','agent','agent')")
            .execute(&pool).await.unwrap();
        pool.close().await;
        let pool = crate::storage::open(&data, dir.path()).await.unwrap();
        assert_eq!(crate::storage::schema_version(&pool).await.unwrap(), 39);
        let Reply::Contact { record } = contacts::get(&pool, "legacy").await.unwrap() else {
            panic!("legacy")
        };
        assert_eq!(record.input.customer_level, "重点客户");
        assert!(!record.is_priority);
        let Reply::Contacts { rows, .. } = contacts::list(
            &pool,
            ContactQuery {
                level: "A".into(),
                ..Default::default()
            },
            Actor::DESKTOP,
        )
        .await
        .unwrap() else {
            panic!("level")
        };
        assert_eq!(rows.len(), 1);
        let Reply::Contacts { rows, .. } = contacts::list(
            &pool,
            ContactQuery {
                filter: Some(ftw_ipc::views::Filter::Rule {
                    field: "level".into(),
                    operator: ftw_ipc::views::Operator::Eq,
                    value: Some(serde_json::json!("重点客户")),
                }),
                ..Default::default()
            },
            Actor::DESKTOP,
        )
        .await
        .unwrap() else {
            panic!("legacy level view")
        };
        assert_eq!(rows.len(), 1);
        let Reply::Contacts { rows, .. } = contacts::list(
            &pool,
            ContactQuery {
                quick_view: "priority".into(),
                ..Default::default()
            },
            Actor::DESKTOP,
        )
        .await
        .unwrap() else {
            panic!("priority")
        };
        assert!(rows.is_empty());
        pool.close().await;
    }
}
