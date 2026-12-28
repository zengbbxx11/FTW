use ftw_ipc::{Health, PipeEndpoint, Response, StorageMode, CORE_ALREADY_RUNNING};
use sqlx::{sqlite::SqliteConnectOptions, Connection, SqliteConnection};
use std::{
    fs,
    path::Path,
    process::{Child, Command, Stdio},
    time::Duration,
};
use tempfile::{tempdir, Builder};
use tokio::time::{sleep, timeout, Instant};

const CORE: &str = env!("CARGO_BIN_EXE_ftw-core");

struct CoreProcess(Child);

impl CoreProcess {
    fn start(root: &Path) -> Self {
        Self(
            Command::new(CORE)
                .args(["serve", "--dev-root"])
                .arg(root)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .spawn()
                .expect("launch independent Core"),
        )
    }

    async fn ready(&mut self, root: &Path) -> Health {
        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            assert!(
                self.0.try_wait().unwrap().is_none(),
                "Core exited before readiness"
            );
            let data = root.join("data");
            if let Ok(pipe) = PipeEndpoint::for_data_directory(&data) {
                if let Ok(Ok(Response::Ready { health })) =
                    timeout(Duration::from_secs(1), pipe.health()).await
                {
                    return health;
                }
            }
            assert!(Instant::now() < deadline, "Core did not report readiness");
            sleep(Duration::from_millis(50)).await;
        }
    }
}

impl Drop for CoreProcess {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

async fn open_database(data: &Path) -> SqliteConnection {
    let options = SqliteConnectOptions::new()
        .filename(data.join("workbench.db"))
        .create_if_missing(true);
    SqliteConnection::connect_with(&options).await.unwrap()
}

#[tokio::test]
async fn desktop_autonomy_switch_is_live_and_local_only() {
    use ftw_ipc::{agent::{Collaboration, LOCAL_AGENT_ID}, mail, Operation};
    use serde_json::json;
    use sha2::{Digest, Sha256};

    let dir = tempdir().unwrap();
    let root = dir.path();
    let mut core = CoreProcess::start(root);
    core.ready(root).await;
    let data = root.join("data");
    let pipe = PipeEndpoint::for_data_directory(&data).unwrap();
    let mut db = open_database(&data).await;
    let token = format!("{:064x}", uuid::Uuid::new_v4().as_u128());
    sqlx::query("INSERT INTO mail_agent_clients(id,name,token_digest) VALUES ('fixture','Separate Agent',?)")
        .bind(Sha256::digest(token.as_bytes()).to_vec()).execute(&mut db).await.unwrap();
    db.close().await.unwrap();
    let registered = Operation::AgentCollaboration {
        token: mail::Secret(token), command: Box::new(Collaboration::Context),
    };
    let local = Operation::LocalAgentCollaboration(Box::new(Collaboration::Context));
    let desktop = |value| Operation::Mail(Box::new(mail::Command::Automation {
        input: serde_json::from_value(value).unwrap(),
    }));
    let read_colors = Operation::Agent(Box::new(mail::AgentCommand::Automation {
        input: serde_json::from_value(json!({"operation":"crm","command":{"action":"get_status_colors"}})).unwrap(),
    }));
    assert!(matches!(pipe.request(&read_colors).await.unwrap(),
        Response::Error { code, .. } if code == "automation_denied"));
    for enabled in [true, false] {
        let status = desktop(json!({"operation":"status"}));
        let Response::Mail { data } = pipe.request(&status).await.unwrap() else {panic!()};
        let mail::Result::Automation {value} = *data else {panic!()};
        let switch = desktop(json!({"operation":"autonomous", "enabled":enabled,
            "expected_revision":value["revision"]}));
        let reply = pipe.request(&switch).await.unwrap();
        assert!(matches!(reply, Response::Mail {..}), "{reply:?}");
        assert!(matches!(pipe.request(&switch).await.unwrap(),
            Response::Error {code,..} if code=="automation_conflict"));
        assert!(matches!(pipe.request(&local).await.unwrap(),
            Response::AgentData {data} if data["agent"]["crm_permissions"]["correct_attribution"] == enabled));
        assert!(matches!(pipe.request(&registered).await.unwrap(),
            Response::AgentData {data} if data["agent"]["autonomous"] == false));
        assert_eq!(matches!(pipe.request(&read_colors).await.unwrap(), Response::Mail {..}),enabled);
        if enabled {
            for paused in [true, false] {
                let change = Operation::Mail(Box::new(mail::Command::SetAgentPaused {
                    id: LOCAL_AGENT_ID.into(), paused,
                }));
                assert!(matches!(pipe.request(&change).await.unwrap(), Response::Mail {..}));
                assert_eq!(matches!(pipe.request(&read_colors).await.unwrap(), Response::Mail {..}), !paused);
            }
        }
    }
}

#[tokio::test]
async fn upgrading_mail_business_context_preserves_views_and_human_evidence() {
    let directory = tempdir().unwrap();
    let root = directory.path();
    let data = root.join("data");
    fs::create_dir(&data).unwrap();
    let mut database = open_database(&data).await;
    let mut previous = sqlx::migrate!("./migrations");
    previous
        .migrations
        .to_mut()
        .retain(|migration| migration.version <= 31);
    previous.run(&mut database).await.unwrap();
    for id in ["human", "edited", "agent"] {
        sqlx::query("INSERT INTO contacts(id,display_name,company_name,country_region,customer_type,customer_source,customer_level,stage,
          first_contact_channel,primary_language,main_need,sample_status,bulk_order_status,website_url,website_domain,alibaba_buyer_id,notes,source,created_by,updated_by)
          VALUES(?,?,'','','','','','prospect','','','','','','','','','','manual','desktop-user','desktop-user')")
            .bind(id).bind(id).execute(&mut database).await.unwrap();
        sqlx::query("INSERT INTO activities(id,contact_id,event_type,occurred_at,summary,details,source,actor_id)
          VALUES(?,?,'chat',1700000000,'Fixture','','manual','desktop-user')")
            .bind(format!("activity-{id}")).bind(id).execute(&mut database).await.unwrap();
        sqlx::query("INSERT INTO audit_logs(id,actor_id,source,entity,entity_id,operation) VALUES(?,'desktop-user','manual','activity',?,'create')")
            .bind(format!("audit-{id}")).bind(format!("activity-{id}")).execute(&mut database).await.unwrap();
    }
    sqlx::query("INSERT INTO audit_logs(id,actor_id,source,entity,entity_id,operation) VALUES('agent-edit','agent','agent','activity','activity-edited','update')")
        .execute(&mut database).await.unwrap();
    sqlx::query("UPDATE activities SET source='agent' WHERE id='activity-agent'")
        .execute(&mut database)
        .await
        .unwrap();
    let layout = r#"{"columns":[{"field":"name","width":244,"hidden":false},{"field":"mail_status","width":155,"hidden":false}],"density":"compact"}"#;
    sqlx::query("UPDATE crm_views SET config_json=? WHERE id IN ('all','worklist')")
        .bind(layout)
        .execute(&mut database)
        .await
        .unwrap();
    sqlx::query("INSERT INTO crm_views(id,name,position,config_json) VALUES('custom-fixture','Custom fixture',999,?)")
        .bind(layout).execute(&mut database).await.unwrap();
    database.close().await.unwrap();
    let mut core = CoreProcess::start(root);
    assert_eq!(core.ready(root).await.schema_version, 56);
    let mut upgraded = open_database(&data).await;
    let eligible: Vec<String> = sqlx::query_scalar(
        "SELECT contact_id FROM contact_business_relationships WHERE confirmed ORDER BY contact_id",
    )
    .fetch_all(&mut upgraded)
    .await
    .unwrap();
    assert_eq!(eligible, ["human"]);
    for id in ["all", "worklist", "custom-fixture"] {
        let value: String = sqlx::query_scalar("SELECT config_json FROM crm_views WHERE id=?")
            .bind(id)
            .fetch_one(&mut upgraded)
            .await
            .unwrap();
        let parsed: serde_json::Value = serde_json::from_str(&value).unwrap();
        assert_eq!(parsed["columns"][0]["width"], 244);
        assert_eq!(parsed["density"], "compact");
        assert_eq!(parsed["columns"][1]["hidden"], id != "custom-fixture");
    }
    assert!(fs::read_dir(root.join("backups"))
        .unwrap()
        .any(|entry| entry
            .unwrap()
            .path()
            .extension()
            .is_some_and(|ext| ext == "db")));
}

#[tokio::test]
async fn upgrading_schema_36_closes_only_finished_mail_candidates() {
    let directory = tempdir().unwrap();
    let root = directory.path();
    let data = root.join("data");
    fs::create_dir(&data).unwrap();
    let mut database = open_database(&data).await;
    let mut previous = sqlx::migrate!("./migrations");
    previous
        .migrations
        .to_mut()
        .retain(|migration| migration.version <= 36);
    previous.run(&mut database).await.unwrap();
    sqlx::raw_sql("INSERT INTO local_secrets(id,protected) VALUES('acct',X'00');
      INSERT INTO email_accounts(id,display_name,email_address,smtp_host,smtp_port,smtp_security,smtp_username,secret_ref)
        VALUES('acct','Fixture','sender@example.test','smtp.example.test',465,'tls','sender','acct');
      INSERT INTO lead_candidates(id,display_name,company_name,country_region,email,email_normalized,website_url,website_domain,business_summary,source_urls_json,research_notes,source,mail_discovery)
        VALUES('finished','Finished','','','finished@example.test','finished@example.test','','','','[]','','agent',1),
              ('open','Open','','','open@example.test','open@example.test','','','','[]','','agent',1);
      INSERT INTO inbox_messages(id,account_id,thread_id,message_id_header,raw_sha256,sender,subject,body_text,attachment_names,received_at,raw,kind,message_role,match_state)
        VALUES('done','acct','inbox:done','done','done-hash','finished@example.test','Finished','','[]',1700000000,X'00','message','correspondence','pending'),
              ('waiting','acct','inbox:waiting','waiting','waiting-hash','open@example.test','Open','','[]',1700000001,X'00','message','correspondence','pending');
      INSERT INTO inbox_discoveries(message_id,classification,state,note,lead_id) VALUES
        ('done','business_reply','confirmed','Human decision','finished'),
        ('waiting','business_reply','pending','Needs review','open');")
        .execute(&mut database).await.unwrap();
    database.close().await.unwrap();

    let mut core = CoreProcess::start(root);
    assert_eq!(core.ready(root).await.schema_version, 56);
    let mut upgraded = open_database(&data).await;
    let rows: Vec<(String, i64)> =
        sqlx::query_as("SELECT id,mail_discovery_closed FROM lead_candidates ORDER BY id")
            .fetch_all(&mut upgraded)
            .await
            .unwrap();
    assert_eq!(rows, [("finished".into(), 1), ("open".into(), 0)]);
    let audit: i64 = sqlx::query_scalar("SELECT count(*) FROM audit_logs WHERE entity_id='finished' AND operation='close_resolved_mail_discovery'")
        .fetch_one(&mut upgraded).await.unwrap();
    assert_eq!(audit, 1);
    let notes: Vec<String> =
        sqlx::query_scalar("SELECT note FROM inbox_discoveries ORDER BY message_id")
            .fetch_all(&mut upgraded)
            .await
            .unwrap();
    assert_eq!(notes, ["Human decision", "Needs review"]);
    assert!(fs::read_dir(root.join("backups"))
        .unwrap()
        .any(|entry| entry
            .unwrap()
            .path()
            .extension()
            .is_some_and(|ext| ext == "db")));
}

#[tokio::test]
async fn upgrading_preserves_agent_identity_and_allows_pause_and_resume() {
    use ftw_ipc::{agent::Collaboration, mail};
    use sha2::{Digest, Sha256};

    let directory = tempdir().unwrap();
    let root = directory.path();
    let data = root.join("data");
    fs::create_dir(&data).unwrap();
    let mut database = open_database(&data).await;
    let mut previous = sqlx::migrate!("./migrations");
    previous
        .migrations
        .to_mut()
        .retain(|migration| migration.version <= 26);
    previous.run(&mut database).await.unwrap();
    let token = format!("{:064x}", uuid::Uuid::new_v4().as_u128());
    sqlx::query("INSERT INTO mail_agent_clients(id,name,token_digest,automatic) VALUES ('fixture','Existing Agent',?,1)")
        .bind(Sha256::digest(token.as_bytes()).to_vec()).execute(&mut database).await.unwrap();
    database.close().await.unwrap();

    let mut core = CoreProcess::start(root);
    assert_eq!(core.ready(root).await.schema_version, 56);
    assert!(fs::read_dir(root.join("backups")).unwrap().any(|entry| {
        entry
            .unwrap()
            .file_name()
            .to_string_lossy()
            .ends_with(".db")
    }));
    let pipe = PipeEndpoint::for_data_directory(&data).unwrap();
    let context = Operation::AgentCollaboration {
        token: mail::Secret(token),
        command: Box::new(Collaboration::Context),
    };
    assert!(
        matches!(pipe.request(&context).await.unwrap(), Response::AgentData { data }
        if data["agent"]["id"] == "fixture")
    );
    let settings = pipe
        .request(&Operation::Mail(Box::new(mail::Command::AgentMailSettings)))
        .await
        .unwrap();
    assert!(
        matches!(settings, Response::Mail {data} if matches!(data.as_ref(),
        mail::Result::AgentMailSettings { agents, .. } if agents[0].automatic && agents[0].last_seen_at.is_some()))
    );
    for paused in [true, false] {
        let command = mail::Command::SetAgentPaused {
            id: "fixture".into(),
            paused,
        };
        assert!(matches!(
            pipe.request(&Operation::Mail(Box::new(command)))
                .await
                .unwrap(),
            Response::Mail { .. }
        ));
        let response = pipe.request(&context).await.unwrap();
        if paused {
            assert!(matches!(response, Response::Error {code,..} if code == "mail_agent_paused"));
            assert!(matches!(
                pipe.request(&Operation::AgentCrm(Box::new(
                    ftw_ipc::agent::Command::Fields
                )))
                .await
                .unwrap(),
                Response::Crm { .. }
            ));
        } else {
            assert!(matches!(response, Response::AgentData { .. }));
        }
    }
}

#[tokio::test]
async fn only_one_core_opens_a_profile_and_settings_survive_restart() {
    let directory = Builder::new().prefix("FTW 验收 ").tempdir().unwrap();
    let root = directory.path();
    let mut first = CoreProcess::start(root);
    let health = first.ready(root).await;
    assert_eq!(health.process_id, first.0.id());
    assert_eq!(health.schema_version, 56);
    assert!(matches!(health.storage_mode, StorageMode::Development));
    assert!(health.data_root.contains("FTW 验收 "));

    let duplicate = Command::new(CORE)
        .args(["serve", "--dev-root"])
        .arg(root)
        .output()
        .unwrap();
    assert_eq!(duplicate.status.code(), Some(CORE_ALREADY_RUNNING));
    let cli = Command::new(CORE)
        .args(["health", "--dev-root"])
        .arg(root)
        .output()
        .unwrap();
    assert!(
        cli.status.success(),
        "{}",
        String::from_utf8_lossy(&cli.stderr)
    );
    let health_from_cli: Health = serde_json::from_slice(&cli.stdout).unwrap();
    assert_eq!(health_from_cli.process_id, health.process_id);
    assert!(!fs::read_to_string(root.join("logs/core.log"))
        .unwrap()
        .is_empty());
    drop(first);

    let data = root.join("data");
    let mut database = open_database(&data).await;
    sqlx::query("INSERT INTO app_settings(key, value) VALUES ('test-setting', 'retained')")
        .execute(&mut database)
        .await
        .unwrap();
    database.close().await.unwrap();

    let mut restarted = CoreProcess::start(root);
    assert_eq!(restarted.ready(root).await.schema_version, 56);
    drop(restarted);

    let mut database = open_database(&data).await;
    let value: String =
        sqlx::query_scalar("SELECT value FROM app_settings WHERE key = 'test-setting'")
            .fetch_one(&mut database)
            .await
            .unwrap();
    assert_eq!(value, "retained");
    database.close().await.unwrap();
}

#[tokio::test]
async fn failed_migration_preserves_existing_data_and_does_not_listen() {
    let directory = tempdir().unwrap();
    let root = directory.path();
    let data = root.join("data");
    fs::create_dir(&data).unwrap();
    let mut database = open_database(&data).await;
    sqlx::query("CREATE TABLE app_settings (existing TEXT NOT NULL)")
        .execute(&mut database)
        .await
        .unwrap();
    sqlx::query("INSERT INTO app_settings(existing) VALUES ('keep me')")
        .execute(&mut database)
        .await
        .unwrap();
    database.close().await.unwrap();

    let outcome = Command::new(CORE)
        .args(["serve", "--dev-root"])
        .arg(root)
        .output()
        .unwrap();
    assert!(!outcome.status.success());
    assert!(String::from_utf8_lossy(&outcome.stderr).contains("migration_failed"));
    let pipe = PipeEndpoint::for_data_directory(&data).unwrap();
    assert!(matches!(
        pipe.health().await,
        Err(ftw_ipc::PipeOpenError::Absent)
    ));

    let mut database = open_database(&data).await;
    let row: String = sqlx::query_scalar("SELECT existing FROM app_settings")
        .fetch_one(&mut database)
        .await
        .unwrap();
    assert_eq!(row, "keep me");
    database.close().await.unwrap();
}

#[test]
fn core_rejects_a_read_only_lock_location() {
    let directory = tempdir().unwrap();
    let data = directory.path().join("data");
    fs::create_dir(&data).unwrap();
    let lock = data.join("core.lock");
    fs::write(&lock, "").unwrap();
    let original_permissions = fs::metadata(&lock).unwrap().permissions();
    let mut read_only = original_permissions.clone();
    read_only.set_readonly(true);
    fs::set_permissions(&lock, read_only).unwrap();

    let result = Command::new(CORE)
        .args(["serve", "--dev-root"])
        .arg(directory.path())
        .output();
    fs::set_permissions(&lock, original_permissions).unwrap();
    let outcome = result.unwrap();

    assert!(!outcome.status.success());
    assert!(String::from_utf8_lossy(&outcome.stderr).contains("data_unavailable"));
    assert!(!data.join("workbench.db").exists());
}

use ftw_ipc::{crm, Operation};

#[tokio::test]
async fn local_mcp_works_without_registration_or_token() {
    use ftw_ipc::mail;
    use serde_json::{json, Value};
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

    async fn send(
        input: &mut tokio::process::ChildStdin,
        output: &mut tokio::io::Lines<BufReader<tokio::process::ChildStdout>>,
        message: Value,
    ) -> Value {
        input
            .write_all(format!("{message}\n").as_bytes())
            .await
            .unwrap();
        let line = timeout(Duration::from_secs(10), output.next_line())
            .await
            .unwrap()
            .unwrap()
            .unwrap();
        serde_json::from_str(&line).unwrap()
    }

    let directory = tempdir().unwrap();
    let root = directory.path();
    let mut core = CoreProcess::start(root);
    core.ready(root).await;
    let pipe = PipeEndpoint::for_data_directory(&root.join("data")).unwrap();
    let id = ftw_ipc::agent::LOCAL_AGENT_ID.to_owned();

    let mcp = Path::new(CORE).with_file_name("ftw-mcp.exe");
    let mut child = tokio::process::Command::new(mcp)
        .args(["--dev-root"])
        .arg(root)
        .env("FTW_AGENT_TOKEN", "${FTW_AGENT_TOKEN}")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .unwrap();
    let mut input = child.stdin.take().unwrap();
    let mut output = BufReader::new(child.stdout.take().unwrap()).lines();
    let init = send(&mut input, &mut output, json!({"jsonrpc":"2.0","id":1,"method":"initialize",
        "params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"local-fixture","version":"1"}}})).await;
    assert!(init.get("result").is_some());
    input
        .write_all(b"{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}\n")
        .await
        .unwrap();
    let request = |id| {
        json!({"jsonrpc":"2.0","id":id,"method":"tools/call",
        "params":{"name":"get_workbench_context","arguments":{}}})
    };
    let connected = send(&mut input, &mut output, request(2)).await;
    assert_ne!(connected["result"]["isError"], true);
    let context: Value =
        serde_json::from_str(connected["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(context["agent"]["id"], id);

    let customers = send(
        &mut input,
        &mut output,
        json!({"jsonrpc":"2.0","id":5,"method":"tools/call",
        "params":{"name":"list_customers","arguments":{}}}),
    )
    .await;
    assert_ne!(customers["result"]["isError"], true);
    let rows: Value =
        serde_json::from_str(customers["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(rows["kind"], "contacts");

    let mut restarted = tokio::process::Command::new(Path::new(CORE).with_file_name("ftw-mcp.exe"))
        .args(["--dev-root"])
        .arg(root)
        .env_remove("FTW_AGENT_TOKEN")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .unwrap();
    let mut restarted_input = restarted.stdin.take().unwrap();
    let mut restarted_output = BufReader::new(restarted.stdout.take().unwrap()).lines();
    let init = send(&mut restarted_input, &mut restarted_output,
        json!({"jsonrpc":"2.0","id":6,"method":"initialize",
            "params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"restart-fixture","version":"1"}}})).await;
    assert!(init.get("result").is_some());
    restarted_input
        .write_all(b"{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}\n")
        .await
        .unwrap();
    let after_restart = send(&mut restarted_input, &mut restarted_output, request(7)).await;
    assert_ne!(after_restart["result"]["isError"], true);
    restarted.kill().await.unwrap();

    let paused = pipe
        .request(&Operation::Mail(Box::new(mail::Command::SetAgentPaused {
            id,
            paused: true,
        })))
        .await
        .unwrap();
    assert!(matches!(paused, Response::Mail { .. }));
    let denied = send(&mut input, &mut output, request(4)).await;
    assert_eq!(
        denied["result"]["structuredContent"]["code"],
        "mail_agent_paused"
    );
    child.kill().await.unwrap();
}

async fn crm_call(pipe: &PipeEndpoint, command: crm::Command) -> Response {
    timeout(
        Duration::from_secs(5),
        pipe.request(&Operation::Crm(Box::new(command))),
    )
    .await
    .expect("Core response deadline")
    .expect("CRM pipe exchange")
}

async fn crm_ok(pipe: &PipeEndpoint, command: crm::Command) -> crm::Result {
    match crm_call(pipe, command).await {
        Response::Crm { data } => *data,
        response => panic!("expected CRM result, received {response:?}"),
    }
}

#[tokio::test]
async fn document_filename_matching_precedes_pagination() {
    use ftw_ipc::mail;
    let profile = tempdir().unwrap();
    let root = profile.path();
    let mut core = CoreProcess::start(root);
    core.ready(root).await;
    let pipe = PipeEndpoint::for_data_directory(&root.join("data")).unwrap();
    let customer = saved(
        crm_ok(
            &pipe,
            crm::Command::SaveContact {
                id: None,
                input: contact("Carton.pdf", "carton@example.test"),
                allow_duplicate: false,
            },
        )
        .await,
    );
    let filename = "Carton.pdf";
    for i in 0..22 {
        let path = root.join(if i == 21 { "old-Carton.pdf" } else { filename });
        fs::write(&path, format!("%PDF-1.4\n% isolated {i}\n")).unwrap();
        let response = pipe
            .request(&Operation::Mail(Box::new(mail::Command::ImportCustomerDocuments {
                contact_id: customer.clone(),
                paths: vec![path.to_string_lossy().into_owned()],
            })))
            .await
            .unwrap();
        assert!(matches!(response, Response::Mail { data } if matches!(*data, mail::Result::ImportedDocuments { count: 1 })));
    }
    for (keyword, exact, offset, expected, more) in [
        (filename, true, 0, 20, true),
        (filename, true, 20, 1, false),
        ("carton.pdf", true, 0, 0, false),
        ("Carton", true, 0, 0, false),
        ("carton", false, 20, 2, false),
    ] {
        let mut payload = serde_json::json!({
            "action": "file_workspace", "contact_id": customer,
            "direction": "document", "keyword": keyword, "offset": offset
        });
        if exact {
            payload["exact_filename"] = true.into();
        }
        let request = serde_json::from_value(payload).unwrap();
        let response = pipe.request(&Operation::Mail(Box::new(request))).await.unwrap();
        let Response::Mail { data } = response else { panic!("file workspace") };
        let mail::Result::FileWorkspace { rows, has_more } = *data else { panic!("file rows") };
        assert_eq!((rows.len(), has_more), (expected, more));
        assert!(!exact || rows.iter().all(|r| r.filename == filename));
    }
}

#[tokio::test]
async fn independent_customer_documents_remain_downloadable_after_backup_restore() {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use ftw_ipc::{agent, data, mail};
    let profile = tempdir().unwrap();
    let root = profile.path();
    let mut core = CoreProcess::start(root);
    core.ready(root).await;
    let pipe = PipeEndpoint::for_data_directory(&root.join("data")).unwrap();
    let contact = saved(
        crm_ok(
            &pipe,
            crm::Command::SaveContact {
                id: None,
                input: contact("Document fixture", "documents@example.test"),
                allow_duplicate: false,
            },
        )
        .await,
    );
    let content = b"%PDF-1.4\n% isolated test document\n";
    let source = root.join("test catalogue.pdf");
    std::fs::write(&source, content).unwrap();
    for count in [1, 0] {
        let response = pipe
            .request(&Operation::Mail(Box::new(
                mail::Command::ImportCustomerDocuments {
                    contact_id: contact.clone(),
                    paths: vec![source.to_string_lossy().into_owned()],
                },
            )))
            .await
            .unwrap();
        assert!(
            matches!(response, Response::Mail { data } if matches!(*data, mail::Result::ImportedDocuments { count: n } if n == count))
        );
    }
    let response = pipe
        .request(&Operation::Mail(Box::new(mail::Command::FileWorkspace {
            exact_filename: false,
            document_id: None,
            contact_id: Some(contact.clone()),
            keyword: "catalogue".into(),
            direction: "document".into(),
            offset: 0,
        })))
        .await
        .unwrap();
    let Response::Mail { data } = response else {
        panic!("file workspace")
    };
    let mail::Result::FileWorkspace { rows, .. } = *data else {
        panic!("file workspace rows")
    };
    assert_eq!(rows.len(), 1);
    let file = &rows[0];
    assert_eq!(file.size, Some(content.len() as u32));
    assert_eq!(file.source.as_deref(), Some("manual"));

    let token = format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    let sender = pipe
        .request(&Operation::Mail(Box::new(
            mail::Command::RegisterMailAgent {
                name: "File collaboration fixture".into(),
                token: mail::Secret(token.clone()),
            },
        )))
        .await
        .unwrap();
    assert!(
        matches!(sender, Response::Mail { data } if matches!(*data, mail::Result::Saved { .. }))
    );
    let collaborate = |command| Operation::AgentCollaboration {
        token: mail::Secret(token.clone()),
        command: Box::new(command),
    };
    let read = pipe
        .request(&collaborate(agent::Collaboration::ReadDocument {
            id: file.document_id.clone().unwrap(),
            offset: 0,
        }))
        .await
        .unwrap();
    assert!(
        matches!(read, Response::Mail { data } if matches!(data.as_ref(), mail::Result::DocumentChunk {
        content_base64, next_offset: None, .. } if STANDARD.decode(content_base64).unwrap() == content))
    );

    let agent_content = b"%PDF-1.4\n% Agent catalogue\n";
    let upload = pipe
        .request(&collaborate(agent::Collaboration::UploadDocument {
            contact_id: contact,
            filename: "agent catalogue.pdf".into(),
            content_base64: STANDARD.encode(agent_content),
        }))
        .await
        .unwrap();
    let Response::Mail { data } = upload else {
        panic!("agent document upload")
    };
    let mail::Result::Saved {
        id: customer_document_id,
    } = *data
    else {
        panic!("upload result")
    };
    let agent_destination = root.join("exported agent catalogue.pdf");
    let exported = pipe
        .request(&Operation::Mail(Box::new(
            mail::Command::ExportCustomerDocument {
                id: customer_document_id,
                destination: agent_destination.to_string_lossy().into_owned(),
            },
        )))
        .await
        .unwrap();
    assert!(
        matches!(exported, Response::Mail { data } if matches!(*data, mail::Result::Saved { .. }))
    );
    assert_eq!(std::fs::read(agent_destination).unwrap(), agent_content);

    let library = pipe
        .request(&Operation::Mail(Box::new(mail::Command::ListAssets)))
        .await
        .unwrap();
    assert!(
        matches!(library, Response::Mail { data } if matches!(data.as_ref(), mail::Result::Assets { rows } if rows.is_empty()))
    );
    let response = pipe
        .request(&Operation::Data(Box::new(data::Command::CreateBackup)))
        .await
        .unwrap();
    let Response::Data { data } = response else {
        panic!("backup")
    };
    let data::Result::File { path } = *data else {
        panic!("backup file")
    };
    let filename = Path::new(&path)
        .file_name()
        .unwrap()
        .to_string_lossy()
        .into_owned();
    std::fs::remove_file(
        root.join("data/mail-objects")
            .join(file.sha256.as_ref().unwrap()),
    )
    .unwrap();
    let restore = pipe
        .request(&Operation::Data(Box::new(data::Command::Restore {
            filename,
        })))
        .await
        .unwrap();
    assert!(
        matches!(restore, Response::Data { data } if matches!(*data, data::Result::Restored { .. }))
    );
    let destination = root.join("exported document.pdf");
    let export = || {
        Operation::Mail(Box::new(mail::Command::ExportCustomerDocument {
            id: file.document_id.clone().unwrap(),
            destination: destination.to_string_lossy().into_owned(),
        }))
    };
    let exported = pipe.request(&export()).await.unwrap();
    assert!(
        matches!(exported, Response::Mail { data } if matches!(*data, mail::Result::Saved { .. }))
    );
    assert_eq!(std::fs::read(&destination).unwrap(), content);
    let duplicate = pipe.request(&export()).await.unwrap();
    assert!(
        matches!(duplicate, Response::Error { code, .. } if code == "attachment_destination_unavailable")
    );
    assert_eq!(std::fs::read(&destination).unwrap(), content);
}

fn saved(result: crm::Result) -> String {
    match result {
        crm::Result::Saved { id } => id,
        other => panic!("expected saved record, received {other:?}"),
    }
}

fn contact(display_name: &str, email: &str) -> Box<crm::ContactInput> {
    Box::new(crm::ContactInput {
        display_name: display_name.into(),
        company_name: "FTW Test Company".into(),
        country_region: "中国".into(),
        customer_level: "A".into(),
        customer_type: "经销商".into(),
        customer_source: "手动录入".into(),
        stage: "requirements".into(),
        methods: vec![crm::Method {
            id: None,
            kind: "email".into(),
            value: email.into(),
            label: "工作".into(),
            is_primary: true,
            is_verified: false,
        }],
        interests: vec![crm::Interest {
            id: None,
            product_text: "BK05".into(),
            intent_quantity: Some(500),
            quantity_is_estimate: true,
            requirement: "样品".into(),
        }],
        ..Default::default()
    })
}

#[tokio::test]
async fn customer_timeline_locates_a_page_with_tied_times_without_leaking_other_contacts() {
    let directory = tempdir().unwrap();
    let root = directory.path();
    let mut core = CoreProcess::start(root);
    core.ready(root).await;
    let pipe = PipeEndpoint::for_data_directory(&root.join("data")).unwrap();
    let contact_id = saved(crm_ok(&pipe, crm::Command::SaveContact {
        id: None, input: contact("Timeline", "timeline@example.test"), allow_duplicate: false,
    }).await);
    let mut ids = Vec::new();
    for index in 0..43 {
        let key = saved(crm_ok(&pipe, crm::Command::SaveActivity {
            id: None,
            input: crm::ActivityInput {
                contact_id: contact_id.clone(), event_type: "chat".into(),
                occurred_at: 1_760_000_000 + index % 3, summary: format!("Timeline {index}"),
                ..Default::default()
            },
        }).await);
        ids.push((std::cmp::Reverse(index % 3), key));
    }
    ids.sort();
    for (index, offset, size, more) in [(0,0,20,true), (23,20,20,true), (42,40,3,false)] {
        let result = crm_ok(&pipe, crm::Command::LocateActivity {
            contact_id: contact_id.clone(), id: ids[index].1.clone(),
        }).await;
        let crm::Result::ActivityPage { rows, has_more, offset: start } = result else { panic!("page") };
        assert_eq!((start as usize, rows.len(), has_more), (offset, size, more));
        assert_eq!(rows[index - offset].id, ids[index].1);
    }
    let other = crm_ok(&pipe, crm::Command::LocateActivity {
        contact_id: "other".into(), id: ids[0].1.clone(),
    }).await;
    assert!(matches!(other, crm::Result::ActivityPage { rows, .. } if rows.is_empty()));
}

#[tokio::test]
async fn crm_contacts_timeline_search_and_archive_survive_restart() {
    let directory = tempdir().unwrap();
    let root = directory.path();
    let mut first = CoreProcess::start(root);
    first.ready(root).await;
    let pipe = PipeEndpoint::for_data_directory(&root.join("data")).unwrap();
    let id = saved(
        crm_ok(
            &pipe,
            crm::Command::SaveContact {
                id: None,
                input: contact("深圳采购联系人", "Used@Example.com"),
                allow_duplicate: false,
            },
        )
        .await,
    );

    let result = crm_ok(
        &pipe,
        crm::Command::SaveContact {
            id: None,
            input: contact("重复客户", "used@example.COM"),
            allow_duplicate: false,
        },
    )
    .await;
    assert!(
        matches!(result, crm::Result::Duplicates { ref matches } if matches[0].id == id && matches[0].reason == "email")
    );

    let second_id = saved(
        crm_ok(
            &pipe,
            crm::Command::SaveContact {
                id: None,
                input: contact("同公司第二联系人", "second@example.com"),
                allow_duplicate: true,
            },
        )
        .await,
    );
    assert_ne!(id, second_id);

    for keyword in ["深圳", "深圳采", "BK05", "used@example.com"] {
        let result = crm_ok(
            &pipe,
            crm::Command::ListContacts {
                query: crm::ContactQuery {
                    keyword: keyword.into(),
                    country: "中国".into(),
                    stage: "requirements".into(),
                    level: "A".into(),
                    customer_type: "经销商".into(),
                    source: "手动录入".into(),
                    ..Default::default()
                },
            },
        )
        .await;
        let crm::Result::Contacts { rows, .. } = result else {
            panic!("expected customer list")
        };
        assert!(!rows.is_empty());
        assert!(rows.iter().any(|row| row.id == id));
    }

    let result = crm_ok(&pipe, crm::Command::GetContact { id: id.clone() }).await;
    let crm::Result::Contact { mut record } = result else {
        panic!("expected customer")
    };
    assert_eq!(record.input.methods[0].value, "Used@Example.com");
    let channel_id = record.input.methods[0].id.clone();
    record.input.customer_level = "B".into();
    record.input.methods.push(crm::Method {
        id: None,
        kind: "whatsapp".into(),
        value: "+0012345".into(),
        label: String::new(),
        is_primary: true,
        is_verified: false,
    });
    saved(
        crm_ok(
            &pipe,
            crm::Command::SaveContact {
                id: Some(id.clone()),
                input: Box::new(record.input),
                allow_duplicate: true,
            },
        )
        .await,
    );

    let activity_id = saved(
        crm_ok(
            &pipe,
            crm::Command::SaveActivity {
                id: None,
                input: crm::ActivityInput {
                    counts_as_contact: None,
                    contact_id: id.clone(),
                    event_type: "call".into(),
                    occurred_at: 1_760_000_000,
                    summary: "讨论样品".into(),
                    details: "确认采购意向".into(),
                    ..Default::default()
                },
            },
        )
        .await,
    );
    saved(
        crm_ok(
            &pipe,
            crm::Command::SaveActivity {
                id: Some(activity_id.clone()),
                input: crm::ActivityInput {
                    counts_as_contact: None,
                    contact_id: id.clone(),
                    event_type: "call".into(),
                    occurred_at: 1_760_000_100,
                    summary: "更新样品跟进".into(),
                    details: "保留历史记录".into(),
                    ..Default::default()
                },
            },
        )
        .await,
    );
    saved(
        crm_ok(
            &pipe,
            crm::Command::SetArchived {
                id: id.clone(),
                archived: true,
            },
        )
        .await,
    );

    drop(first);
    let mut restarted = CoreProcess::start(root);
    restarted.ready(root).await;

    let result = crm_ok(
        &pipe,
        crm::Command::ListContacts {
            query: crm::ContactQuery::default(),
        },
    )
    .await;
    assert!(
        matches!(result, crm::Result::Contacts { rows, .. } if rows.len() == 1 && rows[0].id == second_id)
    );
    let result = crm_ok(&pipe, crm::Command::GetContact { id: id.clone() }).await;
    let crm::Result::Contact { record } = result else {
        panic!("expected archived customer")
    };
    assert!(record.archived_at.is_some());
    assert_eq!(record.input.customer_level, "B");
    assert_eq!(record.input.methods[0].id, channel_id);
    assert_eq!(record.input.methods[1].value, "+0012345");
    assert_eq!(record.observed_last_contact_at, Some(1_760_000_100));
    let result = crm_ok(
        &pipe,
        crm::Command::ListActivities {
            keyword: None,
            source: None,
            contact_id: Some(id.clone()),
            event_type: "call".into(),
            offset: 0,
        },
    )
    .await;
    assert!(matches!(result, crm::Result::Activities { rows, .. }
        if rows.len() == 1 && rows[0].id == activity_id && rows[0].source == "manual"));

    saved(
        crm_ok(
            &pipe,
            crm::Command::SetArchived {
                id: id.clone(),
                archived: false,
            },
        )
        .await,
    );
    drop(restarted);
    let mut database = open_database(&root.join("data")).await;
    let audit_operations: Vec<(String, String)> =
        sqlx::query_as("SELECT entity,operation FROM audit_logs WHERE entity_id=? ORDER BY rowid")
            .bind(&id)
            .fetch_all(&mut database)
            .await
            .unwrap();
    assert_eq!(
        audit_operations,
        [
            ("contact".into(), "create".into()),
            ("contact".into(), "update".into()),
            (
                "business_relationship".into(),
                "confirm_from_activity".into()
            ),
            ("contact".into(), "archive".into()),
            ("contact".into(), "restore".into()),
        ]
    );
    database.close().await.unwrap();
}

#[tokio::test]
async fn candidate_review_deduplication_and_promotion_use_one_core_transaction() {
    let directory = tempdir().unwrap();
    let mut core = CoreProcess::start(directory.path());
    core.ready(directory.path()).await;
    let pipe = PipeEndpoint::for_data_directory(&directory.path().join("data")).unwrap();
    let lead = saved(
        crm_ok(
            &pipe,
            crm::Command::SaveLead {
                id: None,
                allow_duplicate: false,
                expected: None,
                input: Box::new(crm::LeadInput {
                    display_name: "Potential buyer".into(),
                    email: "Buyer@Example.com".into(),
                    website_url: "https://www.example.com/profile".into(),
                    source_urls: vec!["https://example.com/about".into()],
                    business_summary: "unverified statement".into(),
                    research_notes: "unverified notes".into(),
                    confidence: Some(66),
                    ..Default::default()
                }),
            },
        )
        .await,
    );
    let result = crm_ok(
        &pipe,
        crm::Command::SaveLead {
            id: None,
            allow_duplicate: false,
            expected: None,
            input: Box::new(crm::LeadInput {
                display_name: "Same website".into(),
                website_url: "https://example.com/sales".into(),
                ..Default::default()
            }),
        },
    )
    .await;
    let related = saved(result);
    assert_ne!(related, lead);
    let details = crm_ok(&pipe, crm::Command::GetLead { id: related }).await;
    assert!(matches!(details, crm::Result::Lead { duplicates, .. }
        if duplicates.iter().any(|item| item.id == lead && item.reason == "domain")));
    let same_email = crm_ok(
        &pipe,
        crm::Command::SaveLead {
            id: None,
            allow_duplicate: false,
            expected: None,
            input: Box::new(crm::LeadInput {
                display_name: "Same email".into(),
                email: "buyer@example.com".into(),
                ..Default::default()
            }),
        },
    )
    .await;
    assert!(matches!(same_email, crm::Result::Duplicates { matches }
        if matches.iter().any(|item| item.id == lead && item.reason == "email")));

    saved(
        crm_ok(
            &pipe,
            crm::Command::SetLeadReview {
                id: lead.clone(),
                rejected: true,
                expected: None,
            },
        )
        .await,
    );
    let rejected = crm_call(
        &pipe,
        crm::Command::PromoteLead {
            id: lead.clone(),
            allow_duplicate: false,
            expected: None,
        },
    )
    .await;
    assert!(matches!(rejected, Response::Error { code, .. } if code == "crm_read_only"));
    saved(
        crm_ok(
            &pipe,
            crm::Command::SetLeadReview {
                id: lead.clone(),
                rejected: false,
                expected: None,
            },
        )
        .await,
    );

    let id = saved(
        crm_ok(
            &pipe,
            crm::Command::PromoteLead {
                id: lead.clone(),
                allow_duplicate: false,
                expected: None,
            },
        )
        .await,
    );
    let duplicate_call = saved(
        crm_ok(
            &pipe,
            crm::Command::PromoteLead {
                id: lead.clone(),
                allow_duplicate: false,
                expected: None,
            },
        )
        .await,
    );
    assert_eq!(id, duplicate_call);
    let result = crm_ok(&pipe, crm::Command::GetContact { id: id.clone() }).await;
    let crm::Result::Contact { record } = result else {
        panic!("expected promoted contact")
    };
    assert!(record.input.notes.is_empty() && record.input.main_need.is_empty());
    assert!(!record.input.methods[0].is_verified);
    let result = crm_ok(&pipe, crm::Command::GetLead { id: lead }).await;
    let crm::Result::Lead { record, .. } = result else {
        panic!("expected candidate")
    };
    assert_eq!(record.promoted_contact_id, Some(id));
    assert_eq!(record.input.source_urls, ["https://example.com/about"]);
}

#[tokio::test]
async fn upgrading_m0_takes_a_readable_snapshot_before_changing_schema() {
    use sqlx::migrate::Migrate;

    let directory = tempdir().unwrap();
    let root = directory.path();
    let data = root.join("data");
    fs::create_dir(&data).unwrap();
    let migrations = sqlx::migrate!("./migrations");
    let mut original = open_database(&data).await;
    original.ensure_migrations_table().await.unwrap();
    original
        .apply(migrations.iter().next().unwrap())
        .await
        .unwrap();
    sqlx::query("INSERT INTO app_settings(key,value) VALUES ('existing','keep this')")
        .execute(&mut original)
        .await
        .unwrap();
    original.close().await.unwrap();

    let mut core = CoreProcess::start(root);
    assert_eq!(core.ready(root).await.schema_version, 56);
    let snapshot = fs::read_dir(root.join("backups"))
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .find(|path| path.extension().is_some_and(|extension| extension == "db"))
        .unwrap();
    let mut backup = SqliteConnection::connect_with(
        &SqliteConnectOptions::new()
            .filename(snapshot)
            .read_only(true),
    )
    .await
    .unwrap();
    let retained: String =
        sqlx::query_scalar("SELECT value FROM app_settings WHERE key='existing'")
            .fetch_one(&mut backup)
            .await
            .unwrap();
    let version: i64 = sqlx::query_scalar("SELECT MAX(version) FROM _sqlx_migrations")
        .fetch_one(&mut backup)
        .await
        .unwrap();
    let integrity: String = sqlx::query_scalar("PRAGMA integrity_check")
        .fetch_one(&mut backup)
        .await
        .unwrap();
    assert_eq!(
        (retained.as_str(), version, integrity.as_str()),
        ("keep this", 1, "ok")
    );
    backup.close().await.unwrap();
}

async fn register_fixture_agent(pipe: &PipeEndpoint, name: &str) -> String {
    let token =
        uuid::Uuid::new_v4().simple().to_string() + &uuid::Uuid::new_v4().simple().to_string();
    let response = pipe
        .request(&Operation::Mail(Box::new(
            ftw_ipc::mail::Command::RegisterMailAgent {
                name: name.into(),
                token: ftw_ipc::mail::Secret(token.clone()),
            },
        )))
        .await
        .unwrap();
    assert!(
        matches!(response, Response::Mail { data } if matches!(*data, ftw_ipc::mail::Result::Saved { .. }))
    );
    token
}

async fn revisions(pipe: &PipeEndpoint) -> ftw_ipc::ChangeVersions {
    let Response::Changes { versions } = pipe.request(&Operation::Changes).await.unwrap() else {
        panic!("expected Core change versions")
    };
    versions
}

#[tokio::test]
async fn agent_detail_review_preserves_a_quantity_confirmed_after_the_proposal() {
    use ftw_ipc::agent::{Command, ContactDetailSuggestion, Evidence, EvidenceKind};

    let dir = tempdir().unwrap();
    let mut core = CoreProcess::start(dir.path());
    core.ready(dir.path()).await;
    let pipe = PipeEndpoint::for_data_directory(&dir.path().join("data")).unwrap();
    let agent_token = register_fixture_agent(&pipe, "Shared fixture").await;
    let mut input = contact("Confirmed product details", "details@example.test");
    input.interests = vec![crm::Interest {
        id: None,
        product_text: "Pilot camera".into(),
        requirement: "User confirmed test criteria".into(),
        intent_quantity: None,
        quantity_is_estimate: false,
    }];
    let id = saved(
        crm_ok(
            &pipe,
            crm::Command::SaveContact {
                id: None,
                input,
                allow_duplicate: false,
            },
        )
        .await,
    );
    let crm::Result::Contact { mut record } =
        crm_ok(&pipe, crm::Command::GetContact { id: id.clone() }).await
    else {
        panic!("expected customer")
    };
    let result = pipe
        .request(&Operation::RegisteredAgentCrm {
            token: ftw_ipc::mail::Secret(agent_token.clone()),
            command: Box::new(Command::SuggestCustomerDetail {
                request_id: "detail-conflict-test".into(),
                id: id.clone(),
                expected_revision: record.record_revision,
                expected_epoch: record.data_epoch.clone(),
                detail: ContactDetailSuggestion::ProductInterest {
                    product_text: "pilot camera".into(),
                    intent_quantity: Some(20),
                    quantity_is_estimate: true,
                    requirement: String::new(),
                },
                evidence: Evidence {
                    kind: EvidenceKind::Inferred,
                    url: Some("https://example.test/catalog".into()),
                    note: None,
                },
            }),
        })
        .await
        .unwrap();
    assert!(
        matches!(result, Response::Crm { data } if matches!(*data, crm::Result::AgentReviewPending { count: 1, .. }))
    );

    let result = pipe
        .request(&Operation::RegisteredAgentCrm {
            token: ftw_ipc::mail::Secret(agent_token.clone()),
            command: Box::new(Command::SuggestCustomerDetail {
                request_id: "detail-correction-conflict".into(),
                id: id.clone(),
                expected_revision: record.record_revision,
                expected_epoch: record.data_epoch.clone(),
                detail: ContactDetailSuggestion::CorrectProductInterest {
                    interest_id: record.input.interests[0].id.clone().unwrap(),
                    intent_quantity: Some(21),
                    quantity_is_estimate: Some(false),
                    requirement: None,
                },
                evidence: Evidence {
                    kind: EvidenceKind::Inferred,
                    url: None,
                    note: None,
                },
            }),
        })
        .await
        .unwrap();
    assert!(
        matches!(result, Response::Crm { data } if matches!(*data, crm::Result::AgentReviewPending { count: 1, .. }))
    );

    record.input.interests[0].intent_quantity = Some(72);
    saved(
        crm_ok(
            &pipe,
            crm::Command::SaveContactChecked {
                id: id.clone(),
                input: Box::new(record.input),
                allow_duplicate: false,
                expected_revision: record.record_revision,
                expected_epoch: Some(record.data_epoch),
            },
        )
        .await,
    );
    let crm::Result::AgentChanges {
        rows, conflicts, ..
    } = crm_ok(
        &pipe,
        crm::Command::ListAgentChanges {
            offset: 0,
            pending: false,
            scope: Some("conflict".into()),
        },
    )
    .await
    else {
        panic!("expected pending change")
    };
    assert_eq!(conflicts, 2);
    assert_eq!(rows.len(), 2);
    for row in rows {
        assert!(row.current_value.contains("\"intent_quantity\":72"));
        assert_eq!(row.evidence_kind.as_deref(), Some("inferred"));
        let result = crm_call(
            &pipe,
            crm::Command::ResolveAgentChange {
                id: row.id,
                accept: true,
            },
        )
        .await;
        assert!(
            matches!(result, Response::Error { detail, .. } if detail.as_deref() == Some("agent_change_superseded"))
        );
    }
    let crm::Result::Contact { record } = crm_ok(&pipe, crm::Command::GetContact { id }).await
    else {
        panic!("expected customer")
    };
    assert_eq!(record.input.interests[0].intent_quantity, Some(72));
    assert_eq!(
        record.input.interests[0].requirement,
        "User confirmed test criteria"
    );
}

#[tokio::test]
async fn agent_write_refreshes_customer_data_and_rejects_stale_desktop_save() {
    let dir = tempdir().unwrap();
    let mut core = CoreProcess::start(dir.path());
    core.ready(dir.path()).await;
    let pipe = PipeEndpoint::for_data_directory(&dir.path().join("data")).unwrap();
    let agent_token = register_fixture_agent(&pipe, "Shared fixture").await;
    let initial = revisions(&pipe).await;
    let mut input = contact("Shared CRM fixture", "shared@example.test");
    input.first_contact_at = Some(1_700_000_000);
    input.last_contact_at = Some(1_720_000_000);
    input.customer_level = "A | 展会".into();
    input.sample_status = "未寄样".into();
    let Response::Crm { data } = pipe
        .request(&Operation::RegisteredAgentCrm {
            token: ftw_ipc::mail::Secret(agent_token.clone()),
            command: Box::new(ftw_ipc::agent::Command::CreateCustomer {
                request_id: "r1-create".into(),
                input,
            }),
        })
        .await
        .unwrap()
    else {
        panic!("Agent create");
    };
    let id = saved(*data);
    let version = revisions(&pipe).await;
    assert_eq!(version.epoch, initial.epoch);
    assert!(version.domains["contacts"] > initial.domains["contacts"]);
    assert_eq!(version.domains["mail"], initial.domains["mail"]);
    let crm::Result::Contact { record: before } =
        crm_ok(&pipe, crm::Command::GetContact { id: id.clone() }).await
    else {
        panic!("customer snapshot");
    };
    assert_eq!(before.input.sample_status, "未寄样");

    let query = crm::ContactQuery {
        quick_view: "sample".into(),
        ..Default::default()
    };
    assert!(
        matches!(crm_ok(&pipe, crm::Command::ListContacts { query }).await,
        crm::Result::Contacts { rows, .. } if rows.is_empty())
    );
    let response = pipe
        .request(&Operation::RegisteredAgentCrm {
            token: ftw_ipc::mail::Secret(agent_token.clone()),
            command: Box::new(ftw_ipc::agent::Command::UpdateCustomer {
                request_id: "r1-update".into(),
                id: id.clone(),
                expected_revision: Some(before.record_revision),
                expected_epoch: Some(before.data_epoch.clone()),
                patch: Box::new(ftw_ipc::agent::ContactPatch {
                    sample_status: Some("样品运输中".into()),
                    ..Default::default()
                }),
            }),
        })
        .await
        .unwrap();
    assert!(
        matches!(response, Response::Crm { data } if matches!(*data, crm::Result::Saved { .. }))
    );
    let response = crm_call(
        &pipe,
        crm::Command::SaveContactChecked {
            id: id.clone(),
            input: Box::new(before.input),
            allow_duplicate: false,
            expected_revision: before.record_revision,
            expected_epoch: Some(before.data_epoch),
        },
    )
    .await;
    assert!(matches!(response, Response::Error { code, .. } if code == "crm_revision_conflict"));
    assert!(revisions(&pipe).await.domains["contacts"] > version.domains["contacts"]);

    for (event_type, occurred_at, counts_as_contact) in [
        ("call", 1_730_000_000, None),
        ("note", 1_750_000_000, None),
        ("note", 1_740_000_000, Some(true)),
    ] {
        saved(
            crm_ok(
                &pipe,
                crm::Command::SaveActivity {
                    id: None,
                    input: crm::ActivityInput {
                        contact_id: id.clone(),
                        event_type: event_type.into(),
                        occurred_at,
                        counts_as_contact,
                        summary: "Fixture".into(),
                        ..Default::default()
                    },
                },
            )
            .await,
        );
    }
    let after_activity = revisions(&pipe).await;
    assert!(after_activity.domains["activity"] > version.domains["activity"]);
    let crm::Result::Contact { record } =
        crm_ok(&pipe, crm::Command::GetContact { id: id.clone() }).await
    else {
        panic!("customer snapshot");
    };
    assert_eq!(record.effective_first_contact_at, Some(1_700_000_000));
    assert_eq!(record.effective_last_contact_at, Some(1_740_000_000));
    assert_eq!(record.input.last_contact_at, Some(1_720_000_000));
    assert_eq!(record.input.customer_level, "A | 展会");

    assert!(!record.is_priority);
    assert!(matches!(
        crm_ok(
            &pipe,
            crm::Command::SetCustomerPriority {
                targets: vec![ftw_ipc::views::CellTarget {
                    id: id.clone(),
                    revision: record.record_revision,
                    epoch: record.data_epoch.clone()
                }],
                priority: true,
            }
        )
        .await,
        crm::Result::CellsUpdated { count: 1 }
    ));

    for quick_view in ["priority", "sample"] {
        let query = crm::ContactQuery {
            quick_view: quick_view.into(),
            level: "A".into(),
            sample_status: "in_transit".into(),
            ..Default::default()
        };
        assert!(
            matches!(crm_ok(&pipe, crm::Command::ListContacts { query }).await,
            crm::Result::Contacts { rows, .. } if rows.len() == 1 && rows[0].last_contact_at == record.effective_last_contact_at)
        );
    }
    let result = pipe
        .request(&Operation::RegisteredAgentCrm {
            token: ftw_ipc::mail::Secret(agent_token.clone()),
            command: Box::new(ftw_ipc::agent::Command::AddActivity {
                request_id: "structured-sample-test".into(),
                input: crm::ActivityInput {
                    contact_id: id.clone(),
                    event_type: "sample".into(),
                    occurred_at: 1_760_000_000,
                    summary: "样品寄出".into(),
                    sample: Some(crm::SampleActivity {
                        model: "DC226".into(),
                        quantity: Some(2),
                        batch_ref: Some("CAM-A".into()),
                        progress: Some("in_transit".into()),
                    }),
                    ..Default::default()
                },
            }),
        })
        .await
        .unwrap();
    let Response::Crm { data } = result else {
        panic!("agent sample result")
    };
    let activity = saved(*data);
    saved(
        crm_ok(
            &pipe,
            crm::Command::SaveActivity {
                id: Some(activity),
                input: crm::ActivityInput {
                    contact_id: id.clone(),
                    event_type: "sample".into(),
                    occurred_at: 1_760_000_000,
                    summary: "样品已寄出".into(),
                    ..Default::default()
                },
            },
        )
        .await,
    );
    let result = crm_ok(
        &pipe,
        crm::Command::SampleWorkspace {
            keyword: "DC226".into(),
            status: "in_transit".into(),
            offset: 0,
            by_batch: false,
        },
    )
    .await;
    assert!(
        matches!(result, crm::Result::SampleWorkspace { rows, counts, .. }
        if rows.len() == 1 && rows[0].contact_id == id && rows[0].quantity == Some(2)
           && rows[0].summary == "样品已寄出" && counts == [("in_transit".into(), 1)])
    );
}
