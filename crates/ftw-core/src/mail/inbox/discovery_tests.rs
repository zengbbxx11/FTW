use super::{discovery, sent, store, tests::fixture};
use crate::{
    crm::Actor,
    mail::{authorized, Failure, Snapshot},
};
use ftw_ipc::{
    crm::{self, ContactInput, LeadInput, Method, Source},
    inbox::{
        DiscoveryClassification as Class, DiscoveryResolution as Decision, DiscoverySubmission,
        DiscoveryTarget, ExternalPurpose, ExternalTarget, Result as Reply,
    },
    Response,
};
use sqlx::SqlitePool;

async fn incoming(pool: &SqlitePool, uid: u32, from: &str) -> String {
    let raw = format!("From: {from}\r\nTo: sender@example.test\r\nMessage-ID: <reply-{uid}@example.test>\r\nIn-Reply-To: <external@example.test>\r\nSubject: Test\r\n\r\nPlease send details.\r\n");
    store::save(
        pool,
        "acct",
        18,
        uid,
        raw.as_bytes(),
        Some(1700000500 + i64::from(uid)),
        false,
    )
    .await
    .unwrap();
    sqlx::query_scalar("SELECT id FROM inbox_messages WHERE message_id_header=?")
        .bind(format!("reply-{uid}@example.test"))
        .fetch_one(pool)
        .await
        .unwrap()
}

async fn target(pool: &SqlitePool, id: &str) -> DiscoveryTarget {
    let Reply::DiscoveryRecord { record } = discovery::detail(pool, id).await.unwrap() else {
        panic!()
    };
    record.target
}

fn new_contact(email: &str) -> Box<ContactInput> {
    Box::new(ContactInput {
        display_name: "New buyer".into(),
        company_name: "M3 test".into(),
        methods: vec![Method {
            id: None,
            kind: "email".into(),
            value: email.into(),
            label: String::new(),
            is_primary: true,
            is_verified: false,
        }],
        ..Default::default()
    })
}

#[tokio::test]
async fn human_review_is_atomic_and_scoped_to_mail_discovery() {
    let (_dir, pool, _) = fixture().await;
    let email = "new@example.test";
    let id = incoming(&pool, 1, email).await;
    let actor = Actor {
        source: Source::Agent,
        id: "fixture-agent",
        agent_run_id: None,
    };
    let input = || async {
        DiscoverySubmission {
            request_id: "same-request".into(),
            target: target(&pool, &id).await,
            classification: Class::BusinessReply,
            note: "Requested specs".into(),
            contact_id: None,
            candidate: Some(LeadInput {
                display_name: "New buyer".into(),
                ..Default::default()
            }),
            external_sent_id: None,
        }
    };
    let request = serde_json::to_vec(&input().await).unwrap();
    let Reply::DiscoverySaved {
        lead_id: Some(lead),
        ..
    } = discovery::submit(&pool, serde_json::from_slice(&request).unwrap(), actor)
        .await
        .unwrap()
    else {
        panic!()
    };
    let Reply::DiscoverySaved {
        lead_id: Some(replay),
        ..
    } = discovery::submit(&pool, serde_json::from_slice(&request).unwrap(), actor)
        .await
        .unwrap()
    else {
        panic!()
    };
    assert_eq!(lead, replay);
    let blocked = crate::crm::dispatch(
        &pool,
        crm::Command::PromoteLead {
            id: lead.clone(),
            allow_duplicate: true,
            expected: None,
        },
        actor,
    )
    .await;
    assert!(
        matches!(blocked,Response::Error { detail:Some(code),.. } if code=="mail_discovery_human_review_required")
    );
    let direct = crate::crm::dispatch(&pool,crm::Command::SaveContact { id:None,allow_duplicate:true,input:new_contact(email) },actor).await;
    assert!(matches!(direct,Response::Error { detail:Some(code),.. } if code=="mail_discovery_human_review_required"));
    sqlx::query("CREATE TRIGGER fixture_fail_link BEFORE UPDATE ON inbox_messages BEGIN SELECT RAISE(ABORT,'fixture'); END")
        .execute(&pool).await.unwrap();
    let decision = || Decision::Confirm {
        classification: Class::BusinessReply,
        note: "Human verified".into(),
        contact_id: None,
        contact: Some(new_contact(email)),
        fields: vec![],
        confirmed_relationship: false,
        external_sent_id: None,
    };
    assert!(
        discovery::resolve(&pool, target(&pool, &id).await, decision())
            .await
            .is_err()
    );
    let number: i64 = sqlx::query_scalar("SELECT count(*) FROM contacts")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(number, 1);
    sqlx::query("DROP TRIGGER fixture_fail_link")
        .execute(&pool)
        .await
        .unwrap();
    let Reply::DiscoverySaved {
        contact_id: Some(contact),
        ..
    } = discovery::resolve(&pool, target(&pool, &id).await, decision())
        .await
        .unwrap()
    else {
        panic!()
    };
    let row: (String,Option<i64>,i64) = sqlx::query_as("SELECT mail_status,worklist_reply_at,outreach_count FROM mail_contact_outreach WHERE contact_id=?")
        .bind(&contact).fetch_one(&pool).await.unwrap();
    assert_eq!(row, ("discovery_replied".into(), Some(1700000501), 0));
    let recorded: i64 =
        sqlx::query_scalar("SELECT count(*) FROM inbox_discovery_events WHERE message_id=?")
            .bind(&id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(recorded, 2);
    assert!(matches!(
        discovery::resolve(&pool, target(&pool, &id).await, decision()).await,
        Err(Failure::Code("mail_discovery_read_only"))
    ));
}

#[tokio::test]
async fn external_history_requires_review_and_matching_contact_account() {
    let (_dir, pool, contact) = fixture().await;
    let email = "external-buyer@example.test";
    let raw = b"From: sender@example.test\r\nTo: external-buyer@example.test\r\nMessage-ID: <external@example.test>\r\nSubject: Intro\r\n\r\n";
    let header = sent::parse(raw, "sender@example.test").unwrap();
    let mut db = pool.begin().await.unwrap();
    sent::save_header(&mut db, "acct", "Sent", 3, 1, 1700000040, raw, header)
        .await
        .unwrap();
    sent::save_header(
        &mut db,
        "acct",
        "Sent",
        4,
        7,
        1700000040,
        raw,
        sent::parse(raw, "sender@example.test").unwrap(),
    )
    .await
    .unwrap();
    db.commit().await.unwrap();
    let id: String = sqlx::query_scalar("SELECT id FROM external_sent_messages")
        .fetch_one(&pool)
        .await
        .unwrap();
    let message = incoming(&pool, 20, email).await;
    let Reply::DiscoveryRecord { record } = discovery::detail(&pool, &message).await.unwrap()
    else {
        panic!()
    };
    assert_eq!(record.sent[0].reference_match, Some(true));
    let draft = Snapshot {
        contact_id: contact.clone(),
        account_id: "acct".into(),
        sender: "sender@example.test".into(),
        recipient: email.into(),
        subject: "Fixture".into(),
        body: "Fixture".into(),
        attachments: vec![],
        assets: vec![],
        reply: None,
    };
    let mut db = pool.acquire().await.unwrap();
    assert!(matches!(
        authorized::check_external_outreach(&mut db, &draft, Some("first_outreach")).await,
        Err(Failure::Code("outreach_external_review_required"))
    ));
    drop(db);
    let mk_target = |revision| ExternalTarget {
        id: id.clone(),
        recipient: email.into(),
        revision,
        epoch: record.target.epoch.clone(),
    };
    sent::set_purpose(&pool, mk_target(1), ExternalPurpose::Business, None)
        .await
        .unwrap();
    let mut db = pool.acquire().await.unwrap();
    assert!(
        !authorized::check_external_outreach(&mut db, &draft, Some("first_outreach"))
            .await
            .unwrap()
    );
    drop(db);
    sent::set_purpose(&pool, mk_target(2), ExternalPurpose::Outreach, None)
        .await
        .unwrap();
    let Reply::DiscoverySaved {
        contact_id: Some(new),
        ..
    } = discovery::resolve(
        &pool,
        target(&pool, &message).await,
        Decision::Confirm {
            classification: Class::BusinessReply,
            note: String::new(),
            contact_id: None,
            contact: Some(new_contact(email)),
            fields: vec![],
            confirmed_relationship: false,
            external_sent_id: Some(id),
        },
    )
    .await
    .unwrap()
    else {
        panic!()
    };
    let summary: (String, i64) = sqlx::query_as(
        "SELECT mail_status,outreach_count FROM mail_contact_outreach WHERE contact_id=?",
    )
    .bind(&new)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(summary, ("replied".into(), 1));
    let mut db = pool.acquire().await.unwrap();
    assert!(matches!(
        authorized::check_external_outreach(&mut db, &draft, Some("first_outreach")).await,
        Err(Failure::Code("outreach_already_recorded"))
    ));
    assert!(
        !authorized::check_external_outreach(&mut db, &draft, Some("outreach_followup"))
            .await
            .unwrap()
    );
    let linked = Snapshot {
        contact_id: new,
        ..draft
    };
    assert!(
        authorized::check_external_outreach(&mut db, &linked, Some("outreach_followup"))
            .await
            .unwrap()
    );
}

#[tokio::test]
async fn ordinary_screening_and_unsubscribe_do_not_create_customer() {
    let (_dir, pool, _) = fixture().await;
    let address = "nobody@example.test";
    let id = incoming(&pool, 2, address).await;
    let actor = Actor {
        source: Source::Agent,
        id: "fixture-agent",
        agent_run_id: None,
    };
    discovery::submit(
        &pool,
        DiscoverySubmission {
            request_id: "screened".into(),
            target: target(&pool, &id).await,
            classification: Class::OrdinaryReply,
            note: "Personal reply".into(),
            contact_id: None,
            candidate: None,
            external_sent_id: None,
        },
        actor,
    )
    .await
    .unwrap();
    let Reply::DiscoveryQueue { rows, .. } = discovery::queue(&pool, None, 0, None).await.unwrap()
    else {
        panic!()
    };
    assert!(rows.is_empty());
    discovery::resolve(
        &pool,
        target(&pool, &id).await,
        Decision::Confirm {
            classification: Class::Unsubscribe,
            note: "Please remove".into(),
            contact_id: None,
            contact: None,
            fields: vec![],
            confirmed_relationship: false,
            external_sent_id: None,
        },
    )
    .await
    .unwrap();
    let suppressed: i64 =
        sqlx::query_scalar("SELECT count(*) FROM suppression_list WHERE normalized=?")
            .bind(address)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(suppressed, 1);
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM contacts")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(n, 1);
}

#[tokio::test]
async fn sent_sync_is_read_only_resumes_and_deduplicates_after_uid_reset() {
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
    let (_dir, pool, _) = fixture().await;
    sqlx::query("INSERT INTO imap_sent_settings(account_id,folder,history_days,coverage_start) VALUES ('acct','Sent',90,1700000000)")
        .execute(&pool).await.unwrap();
    let (client, server) = tokio::io::duplex(8192);
    let mock = tokio::spawn(async move {
        let mut server = BufReader::new(server);
        server
            .get_mut()
            .write_all(b"* OK fixture\r\n")
            .await
            .unwrap();
        let mut line = String::new();
        let mut round = 0;
        let mut fetches = 0;
        let header = b"From: sender@example.test\r\nTo: external@example.test\r\nMessage-ID: <external-sync@example.test>\r\nSubject: Test\r\n\r\n";
        while server.read_line(&mut line).await.unwrap() > 0 {
            let (tag, command) = line.split_once(' ').unwrap();
            if command.starts_with("EXAMINE") {
                round += 1;
                let validity = if round == 3 { 200 } else { 100 };
                server
                    .get_mut()
                    .write_all(
                        format!("* OK [UIDVALIDITY {validity}] reset\r\n* 2 EXISTS\r\n").as_bytes(),
                    )
                    .await
                    .unwrap();
            } else if command.starts_with("UID SEARCH") {
                assert!(command.contains("SINCE 13-Nov-2023"), "{command}");
                assert!(command.contains(if round == 2 { "UID 8:*" } else { "UID 1:*" }));
                server
                    .get_mut()
                    .write_all(if round == 2 {
                        b"* SEARCH 7\r\n"
                    } else {
                        b"* SEARCH 6 7\r\n"
                    })
                    .await
                    .unwrap();
            } else if command.starts_with("UID FETCH") {
                assert!(
                    command.contains("6,7") && command.contains("BODY.PEEK[HEADER]"),
                    "{command}"
                );
                fetches += 1;
                for (index, uid, date) in [
                    (1, 6, "13-Nov-2023 12:00:00 +0000"),
                    (2, 7, "15-Nov-2023 12:00:00 +0000"),
                ] {
                    let prefix = format!("* {index} FETCH (UID {uid} RFC822.SIZE {} INTERNALDATE \"{date}\" BODY[HEADER]<0> {{{}}}\r\n",header.len(),header.len());
                    server.get_mut().write_all(prefix.as_bytes()).await.unwrap();
                    server.get_mut().write_all(header).await.unwrap();
                    server.get_mut().write_all(b")\r\n").await.unwrap();
                }
            } else if command == "LOGOUT\r\n" {
                server
                    .get_mut()
                    .write_all(format!("* BYE done\r\n{tag} OK logout\r\n").as_bytes())
                    .await
                    .unwrap();
                break;
            } else {
                assert!(command.starts_with("LOGIN"));
            }
            server
                .get_mut()
                .write_all(format!("{tag} OK done\r\n").as_bytes())
                .await
                .unwrap();
            line.clear();
        }
        fetches
    });
    let mut client = async_imap::Client::new(client);
    client.read_response().await.unwrap();
    let mut session = client.login("fixture", "test-only").await.unwrap();
    for _ in 0..3 {
        let (validity, uid) = sqlx::query_as(
            "SELECT uid_validity,last_uid FROM imap_sent_settings WHERE account_id='acct'",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        let cursor = sent::Cursor {
            folder: "Sent".into(),
            coverage_start: 1700000000,
            uid_validity: validity,
            last_uid: uid,
        };
        assert!(!sent::collect(&pool, "acct", &mut session, cursor)
            .await
            .unwrap());
    }
    session.logout().await.unwrap();
    assert_eq!(mock.await.unwrap(), 2);
    let counts: (i64,i64) = sqlx::query_as("SELECT (SELECT count(*) FROM external_sent_messages),(SELECT count(*) FROM external_sent_locations)")
        .fetch_one(&pool).await.unwrap();
    assert_eq!(counts, (1, 2));
}
