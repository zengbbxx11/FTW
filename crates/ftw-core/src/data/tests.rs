use super::*;
use ftw_ipc::data::{SearchCategory, SearchTarget};

#[tokio::test]
async fn contact_channels_round_trip_and_filter_across_desktop_and_agent() {
    use ftw_ipc::{crm::{ContactQuery, Result as CrmReply, Source}, views::{Filter, Operator, Order}};
    let dir = tempfile::tempdir().unwrap();
    let pool = crate::storage::open(dir.path(), dir.path()).await.unwrap();
    let csv = "客户名称,邮箱,电话,WhatsApp,领英\nExample,one@example.test,+12345,+67890,https://linkedin.example/in/one\nAnother,two@example.test,+22222,+33333,https://linkedin.example/in/two\n";
    let Reply::ImportReport { accepted, rejected, .. } = transfer::import(&pool, csv, true, "prospect").await.unwrap() else { panic!("import") };
    assert_eq!((accepted, rejected), (2, 0));
    let agent = crate::crm::Actor { source: Source::Agent, id: "fixture", agent_run_id: None };
    for (field, value) in [("phone", "+12345"), ("whatsapp", "+67890"), ("linkedin", "linkedin.example/in/one")] {
        let query = ContactQuery { filter: Some(Filter::Rule { field: field.into(), operator: Operator::Contains,
            value: Some(value.into()) }), order: vec![Order { field: field.into(), descending: false }], ..Default::default() };
        let CrmReply::Contacts { rows, .. } = crate::crm::contacts::list(&pool, query, agent).await.unwrap() else { panic!("list") };
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].phone.as_deref(), Some("+12345"));
        assert_eq!(rows[0].whatsapp.as_deref(), Some("+67890"));
        assert_eq!(rows[0].linkedin.as_deref(), Some("https://linkedin.example/in/one"));
        let CrmReply::Contact { record } = crate::crm::contacts::get(&pool, &rows[0].id).await.unwrap() else { panic!("contact") };
        assert!(record.input.methods.iter().any(|method| method.kind == field));
    }
    let Reply::File { path } = transfer::export_selected(&pool, dir.path(), ftw_ipc::crm::ArchiveFilter::Active,
        &["display_name".into(), "phone".into(), "whatsapp".into(), "linkedin".into()]).await.unwrap() else { panic!("export") };
    let exported = std::fs::read_to_string(path).unwrap();
    assert!(exported.contains("领英") && exported.contains("https://linkedin.example/in/one"));
    assert!(exported.contains("'+12345") && exported.contains("'+67890"));
    let copy_dir = tempfile::tempdir().unwrap();
    let copy = crate::storage::open(copy_dir.path(), copy_dir.path()).await.unwrap();
    let Reply::ImportReport { accepted, rejected, .. } = transfer::import(&copy, &exported, true, "prospect").await.unwrap() else { panic!("reimport") };
    assert_eq!((accepted, rejected), (2, 0));
    let methods: Vec<(String, String)> = sqlx::query_as("SELECT kind,value FROM contact_methods WHERE value IN ('+12345','+67890','https://linkedin.example/in/one') ORDER BY kind")
        .fetch_all(&copy).await.unwrap();
    assert_eq!(methods.len(), 3);
}

async fn parity1111_contact(
    pool: &SqlitePool,
    name: &str,
    company: &str,
    country: &str,
    email: &str,
) -> ftw_ipc::Response {
    use ftw_ipc::crm::{Command, ContactInput, Method};
    crate::crm::dispatch(
        pool,
        Command::SaveContact {
            id: None,
            allow_duplicate: false,
            input: Box::new(ContactInput {
                display_name: name.into(),
                company_name: company.into(),
                country_region: country.into(),
                website_url: "https://shared.example.test".into(),
                methods: if email.is_empty() {
                    vec![]
                } else {
                    vec![Method {
                        id: None,
                        kind: "email".into(),
                        value: email.into(),
                        label: String::new(),
                        is_primary: true,
                        is_verified: false,
                    }]
                },
                ..Default::default()
            }),
        },
        crate::crm::Actor::DESKTOP,
    )
    .await
}

#[tokio::test]
async fn parity1111_same_company_allows_distinct_contacts_but_same_email_requires_review() {
    let dir = tempfile::tempdir().unwrap();
    let pool = crate::storage::open(dir.path(), dir.path()).await.unwrap();
    for (name, email) in [("Alice", "alice@example.test"), ("Bob", "bob@example.test")] {
        let reply = parity1111_contact(&pool, name, "Shared Company", "DE", email).await;
        assert!(
            matches!(reply,ftw_ipc::Response::Crm { data } if matches!(*data,ftw_ipc::crm::Result::Saved { .. }))
        );
    }
    let reply =
        parity1111_contact(&pool, "Different name", "Other", "US", "alice@example.test").await;
    assert!(
        matches!(reply,ftw_ipc::Response::Crm { data } if matches!(&*data,ftw_ipc::crm::Result::Duplicates { matches } if matches.len()==1 && matches[0].reason=="email"))
    );
    pool.close().await;
}

#[tokio::test]
async fn parity1111_duplicate_review_is_versioned_shared_audited_and_preserves_response() {
    use ftw_ipc::{
        crm::Source,
        data::{AgentRunFilter, AgentRunRecord, AgentRunReviewInput, RunDisposition},
    };
    let dir = tempfile::tempdir().unwrap();
    let pool = crate::storage::open(dir.path(), dir.path()).await.unwrap();
    parity1111_contact(&pool, "Final Customer", "Company", "DE", "").await;
    let id: String = sqlx::query_scalar("SELECT id FROM contacts")
        .fetch_one(&pool)
        .await
        .unwrap();
    let body=serde_json::json!({"status":"crm","data":{"kind":"duplicates","matches":[{"id":id,"display_name":"Final Customer","entity":"contact","reason":"domain"}]}}).to_string();
    sqlx::query("INSERT INTO agent_requests(operation,request_id,actor_id,payload_sha256,response_json) VALUES('create_customer','.local-mcp.test-request-1111','local-mcp','fixture',?)")
        .bind(&body).execute(&pool).await.unwrap();
    let epoch = crate::storage::changes(&pool).await.unwrap().epoch;
    let input = |revision, disposition| AgentRunReviewInput {
        agent_id: "local-mcp".into(),
        operation: "create_customer".into(),
        request_id: "test-request-1111".into(),
        expected_revision: revision,
        expected_epoch: epoch.clone(),
        disposition,
        contact_id: Some(id.clone()),
        note: "Distinct colleague; already created".into(),
    };
    assert!(
        matches!(agent_runs::list(&pool,AgentRunFilter::Attention,"",0,None).await.unwrap(),Reply::AgentRuns { counts,.. } if counts.attention==1)
    );
    agent_runs::review(
        &pool,
        crate::crm::Actor::DESKTOP,
        input(0, RunDisposition::Linked),
    )
    .await
    .unwrap();
    assert_eq!(
        agent_runs::review(
            &pool,
            crate::crm::Actor::DESKTOP,
            input(0, RunDisposition::Closed)
        )
        .await
        .unwrap_err(),
        "agent_review_conflict"
    );
    let Reply::AgentRuns { counts, rows } =
        agent_runs::list(&pool, AgentRunFilter::Recorded, "", 0, None)
            .await
            .unwrap()
    else {
        panic!()
    };
    assert_eq!((counts.attention, counts.recorded), (0, 1));
    assert!(
        matches!(&rows[0].record,AgentRunRecord::Request { success:Some(false),requires_human:false,duplicates,review:Some(review),.. } if duplicates.len()==1 && review.contact_id.as_ref()==Some(&id))
    );
    let stored: String = sqlx::query_scalar("SELECT response_json FROM agent_requests")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(stored, body);
    agent_runs::review(
        &pool,
        crate::crm::Actor {
            source: Source::Agent,
            id: "local-mcp",
            agent_run_id: None,
        },
        input(1, RunDisposition::Pending),
    )
    .await
    .unwrap();
    let audits: i64 = sqlx::query_scalar(
        "SELECT count(DISTINCT source) FROM audit_logs WHERE entity='agent_request_review'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(audits, 2);
    pool.close().await;
    let pool = crate::storage::open(dir.path(), dir.path()).await.unwrap();
    assert!(
        matches!(agent_runs::list(&pool,AgentRunFilter::Attention,"",0,None).await.unwrap(),Reply::AgentRuns { counts,.. } if counts.attention==1)
    );
    let (first, second) = tokio::join!(
        agent_runs::review(
            &pool,
            crate::crm::Actor::DESKTOP,
            input(2, RunDisposition::Linked)
        ),
        agent_runs::review(
            &pool,
            crate::crm::Actor::DESKTOP,
            input(2, RunDisposition::Closed)
        )
    );
    assert!(matches!(
        (&first, &second),
        (Ok(_), Err("agent_review_conflict")) | (Err("agent_review_conflict"), Ok(_))
    ));
    pool.close().await;
}

#[tokio::test]
async fn parity1111_company_directory_groups_without_linking_and_paginates_all_companies() {
    let dir = tempfile::tempdir().unwrap();
    let pool = crate::storage::open(dir.path(), dir.path()).await.unwrap();
    for n in 0..23 {
        parity1111_contact(
            &pool,
            &format!("Person {n}"),
            &format!("Company {n:02}"),
            "DE",
            "",
        )
        .await;
    }
    parity1111_contact(&pool, "Colleague", "Company 00", "DE", "").await;
    let Reply::CompanyDirectory {
        rows,
        total,
        has_more,
        ..
    } = company_directory::list(&pool, "", 0).await.unwrap()
    else {
        panic!()
    };
    assert_eq!((rows.len(), total, has_more), (20, 23, true));
    assert_eq!(rows[0].contacts, 2);
    assert!(
        matches!(company_directory::list(&pool,"",20).await.unwrap(),Reply::CompanyDirectory { rows,total:23,has_more:false,.. } if rows.len()==3)
    );
    let memberships: i64 = sqlx::query_scalar("SELECT count(*) FROM crm_company_memberships")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(memberships, 0);
    let (id, revision): (String, i64) =
        sqlx::query_as("SELECT id,record_revision FROM contacts WHERE display_name='Person 0'")
            .fetch_one(&pool)
            .await
            .unwrap();
    let epoch = crate::storage::changes(&pool).await.unwrap().epoch;
    let response = crate::crm::dispatch(
        &pool,
        ftw_ipc::crm::Command::SaveCompanyProfile {
            anchor: ftw_ipc::views::CellTarget {
                id,
                revision,
                epoch,
            },
            profile: None,
            include_group: true,
            input: ftw_ipc::crm::CompanyProfileInput {
                name: "Unified Company".into(),
                website: String::new(),
                notes: String::new(),
                aliases: vec!["CompanyAlias1111".into()],
            },
        },
        crate::crm::Actor::DESKTOP,
    )
    .await;
    assert!(
        matches!(response,ftw_ipc::Response::Crm { data } if matches!(*data,ftw_ipc::crm::Result::Saved { .. }))
    );
    assert!(
        matches!(company_directory::list(&pool,"CompanyAlias1111",0).await.unwrap(),Reply::CompanyDirectory { rows,total:1,.. } if rows[0].contacts==2 && rows[0].profile_id.is_some())
    );
    pool.close().await;
}

#[tokio::test]
async fn analytics_needs_an_observed_correspondence_or_completed_sync() {
    let dir = tempfile::tempdir().unwrap();
    let pool = crate::storage::open(dir.path(), dir.path()).await.unwrap();
    transfer::import(
        &pool,
        "客户名称,邮箱\nSample,one@example.test\n",
        true,
        "prospect",
    )
    .await
    .unwrap();
    sqlx::raw_sql("INSERT INTO local_secrets(id,protected) VALUES('fixture',X''),('imap-fixture',X'');
        INSERT INTO email_accounts(id,display_name,email_address,smtp_host,smtp_port,smtp_security,smtp_username,secret_ref)
            VALUES('fixture','Sample','sample@example.test','smtp.example.test',465,'tls','sample','fixture');
        INSERT INTO imap_accounts(account_id,host,port,username,secret_ref) VALUES('fixture','imap.example.test',993,'sample','imap-fixture');
        INSERT INTO imap_sync_state(account_id,folder,uid_validity,last_uid,last_sync,outcome)
            VALUES('fixture','INBOX',1,1,unixepoch()-10,'ok');
        WITH ids(id) AS (VALUES('reply'),('auto'))
        INSERT INTO email_drafts(id,contact_id,account_id,recipient,subject,body_text,attachments_json,state,source)
            SELECT ids.id,c.id,'fixture','one@example.test',ids.id,'sample','[]','smtp_accepted','manual' FROM ids CROSS JOIN contacts c;
        INSERT INTO email_approvals(id,draft_id,revision,content_sha256,approved_by_user,expires_at)
            SELECT id,id,1,'fixture','manual',unixepoch() FROM email_drafts;
        INSERT INTO email_outbox_jobs(id,draft_id,approval_id,revision,message_id_header,state,purpose)
            SELECT id,id,id,1,id,'smtp_accepted','outreach_followup' FROM email_drafts;
        INSERT INTO email_messages(id,contact_id,account_id,outbox_id,message_id_header,from_address,to_address,subject,body_text,submitted_at)
            SELECT id,contact_id,'fixture',id,id,'sample@example.test','one@example.test',id,'sample',unixepoch()-300 FROM email_drafts;
        WITH responses(id,thread,role) AS (VALUES('one','sent:reply','correspondence'),('two','sent:reply','correspondence'),('three','sent:auto','automatic'))
        INSERT INTO inbox_messages(id,account_id,contact_id,thread_id,message_id_header,raw_sha256,sender,subject,body_text,attachment_names,received_at,raw,kind,message_role,match_state)
            SELECT ids.id,'fixture',c.id,ids.thread,ids.id,ids.id,'one@example.test','sample','sample','[]',unixepoch()-30,X'','message',ids.role,'thread'
            FROM responses ids CROSS JOIN contacts c;")
        .execute(&pool).await.unwrap();
    let report = analytics::report(&pool, 7, false).await.unwrap();
    assert_eq!(
        (
            report.totals.accepted,
            report.totals.replied,
            report.totals.waiting,
            report.totals.unsynced
        ),
        (2, 1, 1, 0)
    );
    assert_eq!(report.trend.iter().map(|day| day.replied).sum::<i64>(), 1);
    sqlx::query("UPDATE imap_sync_state SET outcome='more_available'")
        .execute(&pool)
        .await
        .unwrap();
    let report = analytics::report(&pool, 7, false).await.unwrap();
    assert_eq!(
        (
            report.totals.replied,
            report.totals.waiting,
            report.totals.unsynced
        ),
        (1, 0, 1)
    );
}

#[tokio::test]
async fn global_search_finds_cross_record_terms_and_counts_past_the_page() {
    let dir = tempfile::tempdir().unwrap();
    let pool = crate::storage::open(dir.path(), dir.path()).await.unwrap();
    let csv = "客户名称,邮箱\nOrchid Optics,optic@example.test\n";
    transfer::import(&pool, csv, true, "prospect")
        .await
        .unwrap();
    let contact: String = sqlx::query_scalar("SELECT id FROM contacts")
        .fetch_one(&pool)
        .await
        .unwrap();
    for index in 0..21 {
        sqlx::query("INSERT INTO activities(id,contact_id,event_type,occurred_at,summary,details,source,actor_id)
             VALUES(?,?,'note',?,'Orchid evaluation','Optics report','manual','test')")
            .bind(format!("note-{index}")).bind(&contact).bind(index).execute(&pool).await.unwrap();
    }
    sqlx::query(
        "INSERT INTO customer_documents(id,contact_id,filename,content_type,sha256,size)
         VALUES('report',?,'Orchid Optics.pdf','application/pdf',?,99)",
    )
    .bind(&contact)
    .bind("0".repeat(64))
    .execute(&pool)
    .await
    .unwrap();
    let Reply::Search { counts, rows } =
        search::search(&pool, "orchid Optics", SearchCategory::All, 0)
            .await
            .unwrap()
    else {
        panic!("search")
    };
    assert_eq!(
        (
            counts.all,
            counts.customer,
            counts.activity,
            counts.file,
            counts.mail
        ),
        (23, 1, 21, 1, 0)
    );
    assert_eq!(rows.len(), 20);
    assert!(matches!(&rows[0].target, SearchTarget::Customer { id } if id == &contact));
    assert!(
        matches!(&rows[1].target, SearchTarget::Document { id, contact_id } if id == "report" && contact_id == &contact)
    );
    let Reply::Search { counts, rows } =
        search::search(&pool, "orchid Optics", SearchCategory::Activity, 20)
            .await
            .unwrap()
    else {
        panic!("activity search")
    };
    assert_eq!((counts.all, rows.len()), (23, 1));
    let Reply::Search { counts, rows } = search::search(&pool, "%'", SearchCategory::All, 0)
        .await
        .unwrap()
    else {
        panic!("literal search")
    };
    assert_eq!(counts.all, 0);
    assert!(rows.is_empty());
}

#[tokio::test]
async fn preview_import_duplicate_filter_export_and_restore() {
    let dir = tempfile::tempdir().unwrap();
    let pool = crate::storage::open(dir.path(), dir.path()).await.unwrap();
    let sample = "客户名称,邮箱,国家/地区,样品进度\n示例客户,one@example.test,法国,样品运输中\n重复客户,one@example.test,法国,\n";
    let Reply::ImportReport {
        accepted,
        rejected,
        applied,
        mappings,
        ..
    } = transfer::import(&pool, sample, false, "won").await.unwrap()
    else {
        panic!("preview")
    };
    assert_eq!((accepted, rejected, applied), (1, 1, false));
    assert!(mappings
        .iter()
        .any(|mapping| mapping.source == "国家/地区" && mapping.field == "国家或地区"));
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM contacts")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(count, 0);
    let Reply::ImportReport {
        accepted, applied, ..
    } = transfer::import(&pool, sample, true, "won").await.unwrap()
    else {
        panic!("import")
    };
    assert_eq!((accepted, applied), (1, true));
    let Reply::File { path } = transfer::export(&pool, dir.path()).await.unwrap() else {
        panic!("export")
    };
    let exported = std::fs::read_to_string(path).unwrap();
    assert!(exported.contains("one@example.test") && !exported.contains("重复客户"));

    sqlx::query("UPDATE contacts SET archived_at=unixepoch()")
        .execute(&pool)
        .await
        .unwrap();
    let Reply::File { path } = transfer::export_selected(
        &pool,
        dir.path(),
        ftw_ipc::crm::ArchiveFilter::Archived,
        &["display_name".into()],
    )
    .await
    .unwrap() else {
        panic!("selected export")
    };
    assert_eq!(
        std::fs::read_to_string(path)
            .unwrap()
            .trim_start_matches('\u{feff}'),
        "客户名称\n示例客户\n"
    );
    sqlx::query("UPDATE contacts SET archived_at=NULL")
        .execute(&pool)
        .await
        .unwrap();

    let Reply::AuditWorkspace { rows, .. } =
        audit_workspace::list(&pool, 0, "manual", "contact", "示例客户", 7)
            .await
            .unwrap()
    else {
        panic!("audit workspace")
    };
    assert_eq!(rows.len(), 1);
    assert!(matches!(
        rows[0].target,
        Some(ftw_ipc::data::AuditTarget::Customer { .. })
    ));

    let epoch = crate::storage::changes(&pool).await.unwrap().epoch;
    let copy = backup::create_manual(&pool, dir.path()).await.unwrap();
    sqlx::query("UPDATE contacts SET display_name='changed'")
        .execute(&pool)
        .await
        .unwrap();
    let filename = copy.file_name().unwrap().to_str().unwrap();
    assert!(matches!(
        backup::inspect(dir.path(), filename).await.unwrap(),
        Reply::BackupInspection {
            customers: 1,
            mail_records: 0,
            ..
        }
    ));
    assert!(backup::inspect(dir.path(), "../workbench.db")
        .await
        .is_err());
    std::fs::write(
        dir.path().join("backups/workbench-invalid.db"),
        b"not SQLite",
    )
    .unwrap();
    assert!(backup::inspect(dir.path(), "workbench-invalid.db")
        .await
        .is_err());
    let safety = backup::restore(&pool, dir.path(), filename).await.unwrap();
    assert!(safety.contains("before-restore"));
    assert_ne!(crate::storage::changes(&pool).await.unwrap().epoch, epoch);
    let restored: (String, String) = sqlx::query_as("SELECT display_name,stage FROM contacts")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(restored, ("示例客户".into(), "won".into()));
    assert!(backup::restore(&pool, dir.path(), "../workbench.db")
        .await
        .is_err());
    pool.close().await;
}

#[tokio::test]
async fn csv_reports_unconfigured_level_and_does_not_infer_priority() {
    let dir = tempfile::tempdir().unwrap();
    let pool = crate::storage::open(dir.path(), dir.path()).await.unwrap();
    let csv = "客户名称,客户等级\nExisting grade,A\nUnknown grade,Unconfigured\n";
    let Reply::ImportReport {
        accepted,
        rejected,
        issues,
        ..
    } = transfer::import(&pool, csv, true, "prospect")
        .await
        .unwrap()
    else {
        panic!("import")
    };
    assert_eq!((accepted, rejected), (1, 1));
    assert!(issues[0].reason.contains("等级未配置"));
    let priority: bool =
        sqlx::query_scalar("SELECT is_priority FROM contacts WHERE display_name='Existing grade'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert!(!priority);
    pool.close().await;
}
