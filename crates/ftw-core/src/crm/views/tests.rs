use super::*;
use crate::crm::{cells, contacts};
use ftw_ipc::{
    crm::{ContactInput, ContactQuery, ContactRow},
    views::{CellTarget, Column, Filter, Layout, Logic, Operator},
};
use serde_json::json;

const AGENT: Actor<'_> = Actor {
    source: Source::Agent,
    id: "view-test",
    agent_run_id: None,
};

#[tokio::test]
async fn custom_view_deletion_preserves_customers_and_notifies_both_clients() {
    let dir = tempfile::tempdir().unwrap();
    let pool = crate::storage::open(dir.path(), dir.path()).await.unwrap();
    let contact = add(&pool, "Kept customer", "法国", "contacted").await;
    let Reply::Saved { id } = save(
        &pool,
        AGENT,
        ViewInput {
            id: None,
            expected_revision: None,
            name: "Disposable view".into(),
            hidden: false,
            is_default: false,
            config: Config::default(),
        },
    )
    .await
    .unwrap() else {
        panic!("save")
    };
    let counter: i64 =
        sqlx::query_scalar("SELECT revision FROM app_change_counters WHERE domain='crm_views'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert!(matches!(
        delete(&pool, AGENT, &id, 2).await,
        Err(Error::Conflict(1))
    ));
    assert!(matches!(
        delete(&pool, Actor::DESKTOP, "worklist", 2).await,
        Err(Error::Invalid("view_choose_default"))
    ));
    assert!(matches!(
        delete(&pool, Actor::DESKTOP, "all", 2).await,
        Err(Error::Invalid("view_builtin_delete"))
    ));
    assert!(matches!(
        delete(&pool, Actor::DESKTOP, "priority", 1).await,
        Err(Error::Invalid("view_builtin_delete"))
    ));
    delete(&pool, AGENT, &id, 1).await.unwrap();
    let next: i64 =
        sqlx::query_scalar("SELECT revision FROM app_change_counters WHERE domain='crm_views'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(next, counter + 1);
    assert_eq!(rows(&pool, ContactQuery::default()).await[0].id, contact);
    let audited: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM audit_logs WHERE entity_id=? AND operation='delete'",
    )
    .bind(id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(audited, 1);
    pool.close().await;
}

#[tokio::test]
async fn in_progress_quick_filter_matches_global_statistics() {
    let dir = tempfile::tempdir().unwrap();
    let pool = crate::storage::open(dir.path(), dir.path()).await.unwrap();
    for stage in [
        "prospect",
        "contacted",
        "replied",
        "requirements",
        "quote_sample",
        "sample_in_progress",
        "negotiation",
        "won",
        "paused",
        "excluded",
    ] {
        add(&pool, stage, "", stage).await;
    }
    let matching = rows(
        &pool,
        ContactQuery {
            quick_view: "in_progress".into(),
            ..Default::default()
        },
    )
    .await;
    let Reply::CustomerStats { in_progress, .. } = contacts::stats(&pool).await.unwrap() else {
        panic!("stats")
    };
    assert_eq!(matching.len() as i64, in_progress);
    assert_eq!(matching.len(), 6);
    pool.close().await;
}

#[tokio::test]
async fn worklist_uses_shared_full_database_rules_and_real_reply_changes() {
    use std::collections::HashSet;

    let dir = tempfile::tempdir().unwrap();
    let pool = crate::storage::open(dir.path(), dir.path()).await.unwrap();
    let cold = add(&pool, "Sent without reply", "", "contacted").await;
    let automatic = add(&pool, "Automatic reply", "", "prospect").await;
    let pending = add(&pool, "Unconfirmed reply", "", "prospect").await;
    let priority_paused = add(&pool, "Priority paused", "", "paused").await;
    let priority_excluded = add(&pool, "Priority excluded", "", "excluded").await;
    let paused_sample = add(&pool, "Paused sample", "", "paused").await;
    let sample = add(&pool, "Legacy sample", "", "prospect").await;
    let sample_failed = add(&pool, "Sample failed", "", "prospect").await;
    let not_sent = add(&pool, "Sample not sent", "", "prospect").await;
    let archived = add(&pool, "Archived priority", "", "won").await;
    let expected_progress = add(&pool, "Reply stage", "", "replied").await;
    sqlx::query("UPDATE contacts SET customer_level='重点客户', is_priority=1 WHERE id IN (?,?,?)")
        .bind(&priority_paused)
        .bind(&priority_excluded)
        .bind(&archived)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("UPDATE contacts SET sample_status='样品评估中' WHERE id IN (?,?)")
        .bind(&sample)
        .bind(&paused_sample)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("UPDATE contacts SET sample_status='failed' WHERE id=?")
        .bind(&sample_failed)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("UPDATE contacts SET sample_status='not_sent' WHERE id=?")
        .bind(&not_sent)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("UPDATE contacts SET archived_at=unixepoch() WHERE id=?")
        .bind(&archived)
        .execute(&pool)
        .await
        .unwrap();

    sqlx::raw_sql("INSERT INTO local_secrets VALUES('worklist-acct',X'00');
        INSERT INTO email_accounts(id,display_name,email_address,smtp_host,smtp_port,smtp_security,smtp_username,secret_ref)
        VALUES('worklist-acct','Fixture','sender@example.test','smtp.example.test',465,'tls','sender','worklist-acct');")
        .execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO email_drafts(id,contact_id,account_id,recipient,subject,body_text,attachments_json,state,source)
        VALUES('worklist-draft',?,'worklist-acct','buyer@example.test','Fixture','Fixture','[]','smtp_accepted','manual')")
        .bind(&cold).execute(&pool).await.unwrap();
    sqlx::raw_sql("INSERT INTO email_approvals(id,draft_id,revision,content_sha256,approved_by_user,expires_at)
        VALUES('worklist-approval','worklist-draft',1,'fixture','test',2000000000);
        INSERT INTO email_outbox_jobs(id,draft_id,approval_id,revision,message_id_header,state)
        VALUES('worklist-job','worklist-draft','worklist-approval',1,'<worklist-job@example.test>','smtp_accepted');")
        .execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO email_messages(id,contact_id,account_id,outbox_id,message_id_header,from_address,to_address,subject,body_text,submitted_at)
        VALUES('worklist-sent',?,'worklist-acct','worklist-job','<worklist-message@example.test>','sender@example.test','buyer@example.test','Fixture','Fixture',1700000000)")
        .bind(&cold).execute(&pool).await.unwrap();
    sqlx::raw_sql(
        "INSERT INTO imap_sync_state(account_id,folder,uid_validity,last_uid,last_sync,outcome)
        VALUES('worklist-acct','INBOX',1,1,1700000100,'ok');",
    )
    .execute(&pool)
    .await
    .unwrap();
    for (id, contact, role, state) in [
        ("auto", &automatic, "automatic", "thread"),
        ("pending", &pending, "correspondence", "pending"),
    ] {
        sqlx::query("INSERT INTO inbox_messages(id,account_id,contact_id,thread_id,message_id_header,raw_sha256,sender,subject,body_text,attachment_names,received_at,raw,kind,message_role,match_state)
            VALUES(?,'worklist-acct',?,'fixture',?,?, 'buyer@example.test','Fixture','Fixture','[]',1700000200,X'00','message',?,?)")
            .bind(id).bind(contact).bind(id).bind(id).bind(role).bind(state)
            .execute(&pool).await.unwrap();
    }
    let mut expected: HashSet<String> = [
        priority_paused,
        priority_excluded,
        sample,
        sample_failed,
        expected_progress,
    ]
    .into_iter()
    .collect();
    for number in 0..22 {
        expected.insert(add(&pool, &format!("Won {number:02}"), "", "won").await);
    }

    assert_eq!(worklist_ids(&pool, Actor::DESKTOP).await, expected);
    assert_eq!(worklist_ids(&pool, AGENT).await, expected);
    assert_eq!(
        rows(
            &pool,
            ContactQuery {
                keyword: "Sent without reply".into(),
                ..Default::default()
            }
        )
        .await[0]
            .id,
        cold
    );
    let before: i64 =
        sqlx::query_scalar("SELECT revision FROM app_change_counters WHERE domain='mail'")
            .fetch_one(&pool)
            .await
            .unwrap();
    sqlx::query("UPDATE inbox_messages SET match_state='manual' WHERE id='pending'")
        .execute(&pool)
        .await
        .unwrap();
    let after: i64 =
        sqlx::query_scalar("SELECT revision FROM app_change_counters WHERE domain='mail'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert!(after > before);
    sqlx::query("INSERT INTO email_drafts(id,contact_id,account_id,recipient,subject,body_text,attachments_json,state,source)
        VALUES('later-failure',?,'worklist-acct','buyer@example.test','Fixture','Fixture','[]','failed','manual')")
        .bind(&pending).execute(&pool).await.unwrap();
    let replied = rows(
        &pool,
        ContactQuery {
            keyword: "Unconfirmed reply".into(),
            ..Default::default()
        },
    )
    .await;
    assert_eq!(replied[0].mail_outreach.status, "not_started");
    let general_status: String = sqlx::query_scalar(
        "SELECT general_mail_status FROM mail_contact_outreach WHERE contact_id=?",
    )
    .bind(&pending)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(
        general_status, "failed",
        "a non-outreach failure remains visible to general mail checks"
    );
    assert!(replied[0].mail_outreach.last_reply_at.is_some());
    expected.insert(pending);
    assert_eq!(worklist_ids(&pool, Actor::DESKTOP).await, expected);
    let mut saved_ids = HashSet::new();
    let mut offset = 0;
    loop {
        let Reply::Contacts { rows, has_more } =
            query_saved(&pool, AGENT, "worklist", offset).await.unwrap()
        else {
            panic!("saved view")
        };
        saved_ids.extend(rows.into_iter().map(|row| row.id));
        if !has_more {
            break;
        }
        offset += 20;
    }
    assert_eq!(saved_ids, expected);
    pool.close().await;
}

async fn worklist_ids(pool: &SqlitePool, actor: Actor<'_>) -> std::collections::HashSet<String> {
    let mut ids = std::collections::HashSet::new();
    let mut offset = 0;
    loop {
        let query = ContactQuery {
            quick_view: "worklist".into(),
            page_size: Some(20),
            offset,
            ..Default::default()
        };
        let Reply::Contacts { rows, has_more } = contacts::list(pool, query, actor).await.unwrap()
        else {
            panic!("contacts")
        };
        ids.extend(rows.into_iter().map(|row| row.id));
        if !has_more {
            break;
        }
        offset += 20;
    }
    ids
}

#[tokio::test]
async fn worklist_migration_preserves_user_views_and_default_choices() {
    use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};

    for custom_default in [false, true] {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path().join("data");
        std::fs::create_dir(&data).unwrap();
        let options = SqliteConnectOptions::new()
            .filename(data.join("workbench.db"))
            .create_if_missing(true);
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(options)
            .await
            .unwrap();
        let mut previous = sqlx::migrate!("./migrations");
        previous
            .migrations
            .to_mut()
            .retain(|migration| migration.version <= 29);
        previous.run(&pool).await.unwrap();
        let contact = add(&pool, "Existing customer", "法国", "won").await;
        let old_config = r#"{"query":{"sort":"name"},"layout":"table","density":"compact","columns":[{"field":"name","width":251,"hidden":false,"label":"联系人"}]}"#;
        sqlx::query("UPDATE crm_views SET config_json=? WHERE id='all'")
            .bind(old_config)
            .execute(&pool)
            .await
            .unwrap();
        if custom_default {
            sqlx::raw_sql("UPDATE crm_views SET is_default=0 WHERE id='all';
                UPDATE crm_views SET is_default=1 WHERE id='priority';
                INSERT INTO crm_views(id,name,position,config_json) VALUES('custom-worklist','客户工作清单',500,'{}');")
                .execute(&pool).await.unwrap();
        }
        pool.close().await;
        let pool = crate::storage::open(&data, dir.path()).await.unwrap();
        assert_eq!(crate::storage::schema_version(&pool).await.unwrap(), 39);
        let Reply::Views { views } = list(&pool, AGENT, false).await.unwrap() else {
            panic!("views")
        };
        let worklist = views.iter().find(|view| view.id == "worklist").unwrap();
        assert_eq!(worklist.config.query.quick_view, "worklist");
        assert_eq!(worklist.is_default, !custom_default);
        assert_eq!(views.iter().filter(|view| view.is_default).count(), 1);
        if custom_default {
            assert!(views
                .iter()
                .any(|view| view.id == "priority" && view.is_default));
            assert!(views
                .iter()
                .any(|view| view.id == "custom-worklist" && view.name == "客户工作清单"));
            assert_ne!(worklist.name, "客户工作清单");
        } else {
            assert_eq!(worklist.name, "客户工作清单");
        }
        let retained: String =
            sqlx::query_scalar("SELECT config_json FROM crm_views WHERE id='all'")
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(retained, old_config);
        assert_eq!(rows(&pool, ContactQuery::default()).await[0].id, contact);
        assert!(std::fs::read_dir(dir.path().join("backups"))
            .unwrap()
            .any(|entry| entry
                .unwrap()
                .path()
                .extension()
                .is_some_and(|extension| extension == "db")));
        pool.close().await;
    }
}

async fn add(pool: &SqlitePool, name: &str, country: &str, stage: &str) -> String {
    let mut tx = pool.begin().await.unwrap();
    let Reply::Saved { id } = contacts::save(
        &mut tx,
        None,
        ContactInput {
            display_name: name.into(),
            country_region: country.into(),
            stage: stage.into(),
            ..Default::default()
        },
        false,
        Actor::DESKTOP,
    )
    .await
    .unwrap() else {
        panic!("contact was not saved")
    };
    tx.commit().await.unwrap();
    id
}

async fn rows(pool: &SqlitePool, query: ContactQuery) -> Vec<ContactRow> {
    let Reply::Contacts { rows, .. } = contacts::list(pool, query, AGENT).await.unwrap() else {
        panic!("expected customer rows")
    };
    rows
}

fn rule(field: &str, operator: Operator, value: serde_json::Value) -> Filter {
    Filter::Rule {
        field: field.into(),
        operator,
        value: Some(value),
    }
}

#[tokio::test]
async fn customer_source_columns_are_shared_and_filterable() {
    let dir = tempfile::tempdir().unwrap();
    let pool = crate::storage::open(dir.path(), dir.path()).await.unwrap();
    let first = add(&pool, "Fair customer", "法国", "contacted").await;
    let second = add(&pool, "Custom customer", "法国", "contacted").await;
    sqlx::query(
        "UPDATE contacts SET customer_source=?,customer_type=?,first_contact_channel=? WHERE id=?",
    )
    .bind("canton_fair")
    .bind("distributor")
    .bind("微信")
    .bind(&first)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "UPDATE contacts SET customer_source=?,customer_type=?,first_contact_channel=? WHERE id=?",
    )
    .bind("老客户介绍")
    .bind("设计工作室")
    .bind("电话")
    .bind(&second)
    .execute(&pool)
    .await
    .unwrap();

    for actor in [Actor::DESKTOP, AGENT] {
        let Reply::Contacts { rows, .. } = contacts::list(&pool, ContactQuery::default(), actor)
            .await
            .unwrap()
        else {
            panic!("expected customer rows")
        };
        let customer = rows.iter().find(|row| row.id == first).unwrap();
        assert_eq!(
            (
                &*customer.customer_source,
                &*customer.customer_type,
                &*customer.first_contact_channel
            ),
            ("canton_fair", "distributor", "微信")
        );
        for (field, value, expected) in [
            ("customer_source", "广交会", &first),
            ("customer_type", "分销商", &first),
            ("customer_source", "老客户介绍", &second),
            ("first_contact_channel", "电话", &second),
        ] {
            let query = ContactQuery {
                filter: Some(rule(field, Operator::Eq, json!(value))),
                ..Default::default()
            };
            let Reply::Contacts { rows, .. } = contacts::list(&pool, query, actor).await.unwrap()
            else {
                panic!("expected filtered customer rows")
            };
            assert_eq!(rows.len(), 1);
            assert_eq!(&rows[0].id, expected);
        }
    }
    let Reply::Saved { .. } = save(
        &pool,
        Actor::DESKTOP,
        ViewInput {
            id: None,
            expected_revision: None,
            name: "Customer fields".into(),
            hidden: false,
            is_default: false,
            config: Config {
                columns: [
                    "name",
                    "customer_source",
                    "customer_type",
                    "first_contact_channel",
                ]
                .into_iter()
                .map(|field| Column {
                    field: field.into(),
                    label: None,
                    width: 136,
                    hidden: false,
                })
                .collect(),
                query: ContactQuery {
                    order: vec![ftw_ipc::views::Order {
                        field: "first_contact_channel".into(),
                        descending: false,
                    }],
                    ..Default::default()
                },
                ..Default::default()
            },
        },
    )
    .await
    .unwrap() else {
        panic!("view was not saved")
    };
    pool.close().await;
}

#[tokio::test]
async fn ai_customer_source_migration_preserves_customers_and_aliases() {
    use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};

    let dir = tempfile::tempdir().unwrap();
    let data = dir.path().join("data");
    std::fs::create_dir(&data).unwrap();
    let options = SqliteConnectOptions::new()
        .filename(data.join("workbench.db"))
        .create_if_missing(true);
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await
        .unwrap();
    let mut previous = sqlx::migrate!("./migrations");
    previous
        .migrations
        .to_mut()
        .retain(|migration| migration.version <= 33);
    previous.run(&pool).await.unwrap();
    let ai = add(&pool, "AI discovery", "法国", "prospect").await;
    let alibaba = add(&pool, "Alibaba sample", "法国", "won").await;
    let original = add(&pool, "Untouched custom source", "法国", "contacted").await;
    for (id, source) in [
        (&ai, "Agent 调查"),
        (&alibaba, "alibaba"),
        (&original, "决策人名单调研"),
    ] {
        sqlx::query("UPDATE contacts SET customer_source=? WHERE id=?")
            .bind(source)
            .bind(id)
            .execute(&pool)
            .await
            .unwrap();
    }
    let before: Vec<(String, String)> =
        sqlx::query_as("SELECT id,customer_source FROM contacts ORDER BY id")
            .fetch_all(&pool)
            .await
            .unwrap();
    pool.close().await;

    let pool = crate::storage::open(&data, dir.path()).await.unwrap();
    assert_eq!(crate::storage::schema_version(&pool).await.unwrap(), 39);
    let after: Vec<(String, String)> =
        sqlx::query_as("SELECT id,customer_source FROM contacts ORDER BY id")
            .fetch_all(&pool)
            .await
            .unwrap();
    assert_eq!(before, after);
    let label: String = sqlx::query_scalar("SELECT label FROM crm_state_options WHERE field='customer_source' AND code='agent_research'")
        .fetch_one(&pool).await.unwrap();
    assert_eq!(label, "AI 寻客");
    for value in ["AI 寻客", "Agent 调查", "agent_research"] {
        let result = rows(
            &pool,
            ContactQuery {
                source: value.into(),
                ..Default::default()
            },
        )
        .await;
        assert_eq!(result.len(), 1);
        assert_eq!(result[0].id, ai);
        let advanced = rows(
            &pool,
            ContactQuery {
                filter: Some(rule("customer_source", Operator::Eq, json!(value))),
                ..Default::default()
            },
        )
        .await;
        assert_eq!(advanced.len(), 1);
        assert_eq!(advanced[0].id, ai);
    }
    let Reply::Contact { record } = contacts::get(&pool, &original).await.unwrap() else {
        panic!("missing contact")
    };
    let mut input = record.input;
    input.customer_source = "agent_research".into();
    let mut tx = pool.begin().await.unwrap();
    contacts::save(&mut tx, Some(original.clone()), input, false, AGENT)
        .await
        .unwrap();
    tx.commit().await.unwrap();
    let Reply::ContactHistory { rows, .. } = crate::crm::history::list(&pool, &original, 0)
        .await
        .unwrap()
    else {
        panic!("missing contact history")
    };
    let change = rows[0]
        .fields
        .iter()
        .find(|field| field.field == "customer_source")
        .unwrap();
    assert_eq!(change.before, json!("决策人名单调研"));
    assert_eq!(change.after, json!("agent_research"));
    assert_eq!(rows[0].actor_id, AGENT.id);

    let Reply::Contact { record } = contacts::get(&pool, &original).await.unwrap() else {
        panic!("missing contact")
    };
    let mut input = record.input;
    input.customer_type = "retailer".into();
    input.first_contact_channel = "email".into();
    input.stage = "replied".into();
    let mut tx = pool.begin().await.unwrap();
    contacts::save(
        &mut tx,
        Some(original.clone()),
        input,
        false,
        Actor::DESKTOP,
    )
    .await
    .unwrap();
    tx.commit().await.unwrap();
    let Reply::ContactHistory { rows, .. } = crate::crm::history::list(&pool, &original, 0)
        .await
        .unwrap()
    else {
        panic!("missing contact history")
    };
    assert_eq!(rows[0].actor_id, Actor::DESKTOP.id);
    for field in ["customer_type", "first_contact_channel", "stage"] {
        assert!(rows[0].fields.iter().any(|change| change.field == field));
    }
    assert!(std::fs::read_dir(dir.path().join("backups"))
        .unwrap()
        .next()
        .is_some());
    pool.close().await;
}

#[tokio::test]
async fn view_persists_and_board_uses_the_same_filters() {
    let dir = tempfile::tempdir().unwrap();
    let pool = crate::storage::open(dir.path(), dir.path()).await.unwrap();
    let accepted = add(&pool, "Alpine Camera", "德国", "won").await;
    let contacted = add(&pool, "Berlin Camera", "德国", "contacted").await;
    add(&pool, "Other Camera", "法国", "contacted").await;
    let query = ContactQuery {
        filter: Some(Filter::Group {
            logic: Logic::And,
            children: vec![
                rule("country", Operator::Eq, json!("德国")),
                Filter::Group {
                    logic: Logic::Or,
                    children: vec![
                        rule("stage", Operator::Eq, json!("won")),
                        rule("stage", Operator::Eq, json!("contacted")),
                    ],
                },
            ],
        }),
        offset: 20,
        ..Default::default()
    };
    let Reply::Saved { id } = save(
        &pool,
        Actor::DESKTOP,
        ViewInput {
            id: None,
            expected_revision: None,
            name: "德国客户".into(),
            hidden: false,
            is_default: true,
            config: Config {
                columns: vec![Column {
                    field: "name".into(),
                    width: 251,
                    hidden: false,
                    label: Some("联系人".into()),
                }],
                query,
                layout: Layout::Board,
                group_field: Some("stage".into()),
                ..Default::default()
            },
        },
    )
    .await
    .unwrap() else {
        panic!("view was not saved")
    };
    pool.close().await;
    let pool = crate::storage::open(dir.path(), dir.path()).await.unwrap();
    let Reply::Views { views } = list(&pool, AGENT, false).await.unwrap() else {
        panic!("missing views")
    };
    assert_eq!(views.iter().filter(|view| view.is_default).count(), 1);
    let view = views.iter().find(|view| view.id == id).unwrap();
    assert!(view.is_default);
    assert_eq!(view.config.query.offset, 0);
    assert_eq!(view.config.columns[0].width, 251);
    assert!(matches!(view.config.layout, Layout::Board));
    assert!(matches!(
        archive(&pool, Actor::DESKTOP, &id, view.revision, true).await,
        Err(Error::Invalid("view_choose_default"))
    ));
    let query = view.config.query.clone();
    let table = rows(&pool, query.clone()).await;
    assert_eq!(table.len(), 2);
    for (stage, id) in [("won", accepted), ("contacted", contacted)] {
        let group = ContactQuery {
            group: Some(("stage".into(), Some(stage.into()))),
            ..query.clone()
        };
        let board = rows(&pool, group).await;
        assert_eq!(board.len(), 1);
        assert_eq!(board[0].id, id);
        assert!(table.iter().any(|row| row.id == board[0].id));
    }
    let injection = ContactQuery {
        filter: Some(rule("name", Operator::Contains, json!("%' OR 1=1 --"))),
        ..Default::default()
    };
    assert!(rows(&pool, injection).await.is_empty());
    pool.close().await;
}

#[tokio::test]
async fn stale_bulk_edit_rolls_back_every_customer() {
    let dir = tempfile::tempdir().unwrap();
    let pool = crate::storage::open(dir.path(), dir.path()).await.unwrap();
    add(&pool, "Cell One", "", "contacted").await;
    add(&pool, "Cell Two", "", "contacted").await;
    let selected = rows(&pool, ContactQuery::default()).await;
    let targets = |stale: bool| {
        selected
            .iter()
            .enumerate()
            .map(|(i, row)| CellTarget {
                id: row.id.clone(),
                revision: row.record_revision + i64::from(i == 1 && stale),
                epoch: row.data_epoch.clone(),
            })
            .collect()
    };
    assert!(matches!(
        cells::update(&pool, Actor::DESKTOP, targets(true), "stage", "won").await,
        Err(Error::Conflict(_))
    ));
    assert!(rows(&pool, ContactQuery::default())
        .await
        .iter()
        .all(|row| row.stage == "contacted"));
    assert!(matches!(
        cells::update(&pool, Actor::DESKTOP, targets(false), "stage", "won")
            .await
            .unwrap(),
        Reply::CellsUpdated { count: 2 }
    ));
    assert!(rows(&pool, ContactQuery::default())
        .await
        .iter()
        .all(|row| row.stage == "won"));
    pool.close().await;
}
