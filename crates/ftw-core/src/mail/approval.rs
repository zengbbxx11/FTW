use super::{
    asset_info, attachment_info, audit, check_recipient, check_suppression, new_id, snapshot,
    Failure, MailService, Reply, Result, Snapshot,
};
use ftw_ipc::crm::Source;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    MessageBoxW, IDNO, IDYES, MB_DEFBUTTON2, MB_ICONWARNING, MB_SETFOREGROUND, MB_TOPMOST, MB_YESNO,
};

impl MailService {
    pub(super) async fn open_approval(&self, id: String) -> Result<Reply> {
        let guard = self
            .prompt
            .clone()
            .try_lock_owned()
            .map_err(|_| Failure::Code("approval_already_open"))?;
        let mut db = self.pool.acquire().await?;
        let (reviewed, revision, state) = snapshot(&mut db, &id).await?;
        if !matches!(state.as_str(), "pending_approval" | "approved") {
            return Err(Failure::Code("approval_required"));
        }
        super::templates::ensure_resolved(&reviewed.subject, &reviewed.body)?;
        check_recipient(&mut db, &reviewed.contact_id, &reviewed.recipient).await?;
        check_suppression(&mut db, &reviewed.recipient).await?;
        let digest = reviewed.digest()?;
        let description = prompt_text(&reviewed, revision)?;
        let attempt_id = new_id();
        sqlx::query("INSERT INTO email_approval_attempts(id,draft_id,revision,state) VALUES (?,?,?,'waiting')")
            .bind(&attempt_id).bind(&id).bind(revision).execute(&mut *db).await?;
        drop(db);

        let service = self.clone();
        let requested = id.clone();
        let attempt = attempt_id.clone();
        tokio::spawn(async move {
            let _guard = guard;
            let decision = tokio::task::spawn_blocking(move || confirm(&description))
                .await
                .unwrap_or(Confirmation::WindowFailure);
            service
                .complete_attempt(&requested, revision, &digest, &attempt, decision)
                .await;
        });
        Ok(Reply::ApprovalOpened { id, attempt_id })
    }

    async fn complete_attempt(
        &self,
        id: &str,
        revision: i64,
        digest: &str,
        attempt: &str,
        decision: Confirmation,
    ) {
        let (state, reason) = match decision {
            Confirmation::Accepted => match self
                .record_approval(id, revision, digest, Some(attempt))
                .await
            {
                Ok(()) => return,
                Err(error) => ("failed", Some(error.code())),
            },
            Confirmation::Cancelled => ("cancelled", None),
            Confirmation::WindowFailure => ("failed", Some("approval_window_failed")),
        };
        if let Err(error) = finish_attempt(&self.pool, attempt, state, reason).await {
            eprintln!("FTW could not persist approval result: {}", error.code());
        }
    }

    pub(super) async fn approve_reviewed(
        &self, id: String, expected: ftw_ipc::mail::DraftVersion, digest: &str,
    ) -> Result<Reply> {
        let _guard = self.prompt.try_lock().map_err(|_| Failure::Code("approval_already_open"))?;
        self.persist_approval(&id, expected.revision, digest, None, Some(&expected.data_epoch)).await?;
        Ok(Reply::Saved { id })
    }

    async fn record_approval(
        &self,
        id: &str,
        revision: i64,
        digest: &str,
        attempt: Option<&str>,
    ) -> Result<()> {
        self.persist_approval(id, revision, digest, attempt, None).await
    }

    async fn persist_approval(
        &self, id: &str, revision: i64, digest: &str, attempt: Option<&str>, epoch: Option<&str>,
    ) -> Result<()> {
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        if let Some(epoch) = epoch {
            let current: String = sqlx::query_scalar("SELECT epoch FROM app_change_epoch WHERE singleton=1")
                .fetch_one(&mut *tx).await?;
            if epoch != current { return Err(Failure::Code("mail_revision_conflict")); }
        }
        let (current, current_revision, state) = snapshot(&mut tx, id).await?;
        if current_revision != revision
            || current.digest()? != digest
            || !matches!(state.as_str(), "pending_approval" | "approved")
        {
            return Err(Failure::Code("approval_snapshot_changed"));
        }
        super::templates::ensure_resolved(&current.subject, &current.body)?;
        check_recipient(&mut tx, &current.contact_id, &current.recipient).await?;
        check_suppression(&mut tx, &current.recipient).await?;
        if epoch.is_some() && state == "approved" && sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS(SELECT 1 FROM email_approvals WHERE draft_id=? AND revision=? AND content_sha256=? AND expires_at>unixepoch())"
        ).bind(id).bind(revision).bind(digest).fetch_one(&mut *tx).await? {
            return Ok(());
        }
        let method = if epoch.is_some() { "workbench-review" } else { "windows-confirmation" };
        sqlx::query("INSERT INTO email_approvals(id,draft_id,revision,content_sha256,approved_by_user,expires_at)
            VALUES (?,?,?,?,?,unixepoch()+1800)
            ON CONFLICT(draft_id,revision) DO UPDATE SET content_sha256=excluded.content_sha256,approved_by_user=excluded.approved_by_user,
                approved_at=unixepoch(),expires_at=excluded.expires_at")
            .bind(new_id()).bind(id).bind(revision).bind(digest).bind(method).execute(&mut *tx).await?;
        sqlx::query("UPDATE email_drafts SET state='approved',updated_at=unixepoch() WHERE id=?")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        audit(&mut tx, Source::Manual, "email_draft", id, "approve").await?;
        if let Some(attempt) = attempt {
            finish_attempt(&mut *tx, attempt, "approved", None).await?;
        }
        tx.commit().await?;
        Ok(())
    }

    pub(super) async fn enqueue(&self, id: &str, actor: crate::crm::Actor<'_>) -> Result<Reply> {
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        let (draft, revision, state) = snapshot(&mut tx, id).await?;
        if let Some((job_id, state)) = sqlx::query_as::<_, (String, String)>(
            "SELECT id,state FROM email_outbox_jobs WHERE draft_id=? AND revision=?",
        )
        .bind(id)
        .bind(revision)
        .fetch_optional(&mut *tx)
        .await?
        {
            return Ok(Reply::Queued {
                id: id.to_owned(),
                job_id,
                state,
            });
        }
        if state != "approved" {
            return Err(Failure::Code("approval_required"));
        }
        super::templates::ensure_resolved(&draft.subject, &draft.body)?;
        let (approval, digest): (String, String) = sqlx::query_as(
            "SELECT id,content_sha256 FROM email_approvals WHERE draft_id=? AND revision=? AND expires_at>unixepoch()",
        ).bind(id).bind(revision).fetch_optional(&mut *tx).await?.ok_or(Failure::Code("approval_expired"))?;
        if draft.digest()? != digest {
            return Err(Failure::Code("approval_snapshot_changed"));
        }
        check_recipient(&mut tx, &draft.contact_id, &draft.recipient).await?;
        check_suppression(&mut tx, &draft.recipient).await?;
        let purpose: Option<String> = sqlx::query_scalar("SELECT business_purpose FROM email_drafts WHERE id=?")
            .bind(id).fetch_one(&mut *tx).await?;
        super::authorized::check_external_outreach(&mut tx,&draft,purpose.as_deref()).await?;
        self.check_queue_quota(&mut tx, &draft.account_id, None).await?;
        let job_id = new_id();
        let message_id = format!("<{job_id}@ftw.local>");
        sqlx::query("INSERT INTO email_outbox_jobs(id,draft_id,approval_id,revision,message_id_header,state,queued_source,business_purpose,business_purpose_source)
          SELECT ?,?,?,?,?,'queued',?,business_purpose,business_purpose_source FROM email_drafts WHERE id=?")
            .bind(&job_id).bind(id).bind(approval).bind(revision).bind(message_id).bind(actor.source.as_str()).bind(id).execute(&mut *tx).await?;
        sqlx::query("UPDATE email_drafts SET state='queued', updated_at=unixepoch() WHERE id=?")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        super::audit_as(
            &mut tx,
            actor.source,
            actor.id,
            "email_draft",
            id,
            "enqueue",
            None,
        )
        .await?;
        tx.commit().await?;
        Ok(Reply::Queued {
            id: id.to_owned(),
            job_id,
            state: "queued".into(),
        })
    }
}

fn prompt_text(draft: &Snapshot, revision: i64) -> Result<String> {
    let mut files = draft
        .attachments
        .iter()
        .map(attachment_info)
        .collect::<Result<Vec<_>>>()?;
    files.extend(draft.assets.iter().map(asset_info));
    let names = files
        .iter()
        .map(|file| format!("{} ({} 字节)", file.filename, file.size))
        .collect::<Vec<_>>()
        .join("、");
    let excerpt: String = draft.body.chars().take(550).collect();
    Ok(format!(
        "请先在 FTW 邮件中心核对这封草稿的完整正文和附件。批准后，工作台或 Agent 可以发送这个固定版本。\n\n发件人：{}\n收件人：{}\n主题：{}\n草稿修订：{}\n附件：{}\n\n正文预览：\n{}{}\n\n批准发送此版本？",
        draft.sender, draft.recipient, draft.subject, revision, if names.is_empty() { "无" } else { &names },
        excerpt, if excerpt.len() < draft.body.len() { "\n…" } else { "" },
    ))
}

async fn finish_attempt<'e>(
    db: impl sqlx::Executor<'e, Database = sqlx::Sqlite>,
    id: &str,
    state: &str,
    outcome: Option<&str>,
) -> Result<()> {
    sqlx::query("UPDATE email_approval_attempts SET state=?,outcome=?,finished_at=unixepoch() WHERE id=? AND state='waiting'")
        .bind(state).bind(outcome).bind(id).execute(db).await?;
    Ok(())
}

enum Confirmation {
    Accepted,
    Cancelled,
    WindowFailure,
}

fn confirm(description: &str) -> Confirmation {
    let title: Vec<_> = "FTW 工作台 · 人工邮件审批"
        .encode_utf16()
        .chain(Some(0))
        .collect();
    let text: Vec<_> = description.encode_utf16().chain(Some(0)).collect();
    // This call runs on a blocking thread and both buffers outlive the native dialog.
    let choice = unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            text.as_ptr(),
            title.as_ptr(),
            MB_YESNO | MB_DEFBUTTON2 | MB_ICONWARNING | MB_SETFOREGROUND | MB_TOPMOST,
        )
    };
    match choice {
        IDYES => Confirmation::Accepted,
        IDNO => Confirmation::Cancelled,
        _ => Confirmation::WindowFailure,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mail::smtp;
    use base64::{engine::general_purpose::STANDARD, Engine};
    use ftw_ipc::{
        crm::{self, ContactInput, Method},
        mail::{AgentCommand, Attachment},
        Response,
    };
    use lettre::{AsyncSmtpTransport, Tokio1Executor};
    use std::time::Duration;
    use tokio::{
        io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
        net::TcpListener,
    };

    async fn setup() -> (tempfile::TempDir, MailService, String) {
        let directory = tempfile::tempdir().unwrap();
        let pool = crate::storage::open(directory.path(), directory.path())
            .await
            .unwrap();
        let result = crate::crm::dispatch(
            &pool,
            crm::Command::SaveContact {
                id: None,
                input: Box::new(ContactInput {
                    display_name: "SMTP fixture".into(),
                    methods: vec![Method {
                        id: None,
                        kind: "email".into(),
                        value: "receiver@example.test".into(),
                        label: String::new(),
                        is_primary: true,
                        is_verified: true,
                    }],
                    ..Default::default()
                }),
                allow_duplicate: false,
            },
            crate::crm::Actor::DESKTOP,
        )
        .await;
        let Response::Crm { data } = result else {
            panic!("{result:?}")
        };
        let crm::Result::Saved { id } = *data else {
            panic!("{data:?}")
        };

        sqlx::query("INSERT INTO local_secrets(id,protected) VALUES ('acct',X'00')")
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO email_accounts(id,display_name,email_address,smtp_host,smtp_port,smtp_security,smtp_username,secret_ref)
            VALUES ('acct','Fixture','sender@example.test','smtp.example.test',465,'tls','sender','acct')")
            .execute(&pool).await.unwrap();
        let service = MailService::new(pool).await.unwrap();
        (directory, service, id)
    }

    const PDF_ATTACHMENT: &[u8] = b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\nattachment fixture\n%%EOF\n";

    #[tokio::test]
    async fn exports_outbound_attachment_without_overwriting_files() {
        use ftw_ipc::mail::{Command, DraftInput};

        let (directory, service, contact_id) = setup().await;
        let bytes = PDF_ATTACHMENT;
        let response = service
            .desktop(
                Command::SaveDraft {
                    id: None,
                    input: DraftInput {
                        business_purpose: None,
                        contact_id,
                        account_id: "acct".into(),
                        recipient: "receiver@example.test".into(),
                        subject: "Attachment fixture".into(),
                        body: "Test content".into(),
                        attachments: vec![Attachment {
                            filename: "fixture.pdf".into(),
                            content_base64: STANDARD.encode(bytes),
                        }],
                        replace_attachments: false,
                    },
                },
                0,
            )
            .await;
        let Response::Mail { data } = response else {
            panic!("{response:?}")
        };
        let Reply::Saved { id } = *data else {
            panic!("{data:?}")
        };
        let path = directory.path().join("exported.pdf");
        let command = || Command::ExportOutboundAttachment {
            id: id.clone(),
            index: 0,
            destination: path.to_str().unwrap().into(),
        };
        let first = service.desktop(command(), 0).await;
        assert!(matches!(first, Response::Mail { data } if matches!(*data, Reply::Saved { .. })));
        assert_eq!(std::fs::read(&path).unwrap(), bytes);
        std::fs::write(&path, b"existing content").unwrap();
        let duplicate = service.desktop(command(), 0).await;
        assert!(
            matches!(duplicate, Response::Error { code, .. } if code == "attachment_destination_unavailable")
        );
        assert_eq!(std::fs::read(path).unwrap(), b"existing content");
    }

    async fn fixture_agent(service: &MailService) -> String {
        let token = format!("{:064x}", uuid::Uuid::new_v4().as_u128());
        service
            .register_agent("Fixture".into(), &token)
            .await
            .unwrap();
        token
    }

    #[tokio::test]
    async fn business_relationship_is_human_controlled_and_preserves_send_guards() {
        let (directory, service, contact) = setup().await;
        let service = service.with_send_ledger(directory.path()).await;
        let draft = new_draft(&service, contact.clone()).await;
        let submission = |request: &str| AgentCommand::SendAuthorized {
            token: ftw_ipc::mail::Secret(String::new()), id: draft.clone(), revision: 1,
            purpose: "other_business".into(), task_id: "business-fixture".into(), request_id: request.into(),
        };
        assert!(matches!(service.local_agent_session(submission("not-authorized")).await,
            Response::Error { code, .. } if code == "agent_policy_not_authorized"));
        let Reply::AgentMailSettings { mut policy, .. } = service.policy_settings().await.unwrap() else { panic!("policy") };
        policy.mode = "automatic".into(); policy.accounts = vec!["acct".into()];
        policy.purposes = vec!["other_business".into(), "first_outreach".into()];
        service.change_policy(policy, Some(vec![ftw_ipc::agent::LOCAL_AGENT_ID.into()]), vec![]).await.unwrap();
        let activity = || crm::Command::SaveActivity { id: None, input: crm::ActivityInput {
            contact_id: contact.clone(), event_type: "chat".into(), occurred_at: 1_700_000_000,
            summary: "Conversation".into(), ..Default::default()
        }};
        let agent = crate::crm::Actor { source: Source::Agent, id: "fixture-agent", agent_run_id: None };
        assert!(matches!(crate::crm::dispatch(&service.pool, activity(), agent).await, Response::Crm { .. }));
        assert!(matches!(service.local_agent_session(submission("no-human-evidence")).await,
            Response::Error { code, .. } if code == "outreach_requires_history"));
        assert!(matches!(crate::crm::dispatch(&service.pool, activity(), crate::crm::Actor::DESKTOP).await, Response::Crm { .. }));
        let context = service.local_collaborate(ftw_ipc::agent::Collaboration::CustomerDevelopmentOverview { contact_id: contact.clone() }).await;
        assert!(matches!(context, Response::Crm { data } if matches!(data.as_ref(), crm::Result::DevelopmentOverview { record }
            if record.business_relationship.confirmed && record.agent_send_access.as_ref().is_some_and(|access|
                access.authorized && access.accounts == ["acct"] && access.purposes.contains(&"other_business".to_owned())))));
        let reply = service.local_agent_session(submission("confirmed")).await;
        assert!(matches!(reply, Response::Mail { data } if matches!(*data, Reply::Queued { .. })));
        let check = service.outreach_check("receiver@example.test").await.unwrap();
        assert!(matches!(check, Reply::OutreachCheck { allowed_for_first_outreach: false, .. }));
        let crm::Result::Contact { record } = crate::crm::contacts::get(&service.pool, &contact).await.unwrap() else { panic!("contact") };
        let target = || ftw_ipc::views::CellTarget { id: contact.clone(), revision: record.record_revision, epoch: record.data_epoch.clone() };
        let deny = crate::crm::dispatch(&service.pool, crm::Command::SetBusinessRelationship { targets: vec![target()], confirmed: false }, agent).await;
        assert!(matches!(deny, Response::Error { code, .. } if code == "crm_read_only"));
        assert!(matches!(crate::crm::dispatch(&service.pool, crm::Command::SetBusinessRelationship { targets: vec![target()], confirmed: false }, crate::crm::Actor::DESKTOP).await, Response::Crm { .. }));
        assert!(matches!(crate::crm::dispatch(&service.pool, activity(), crate::crm::Actor::DESKTOP).await, Response::Crm { .. }));
        let state: bool = sqlx::query_scalar("SELECT confirmed FROM contact_business_relationships WHERE contact_id=?")
            .bind(&contact).fetch_one(&service.pool).await.unwrap();
        assert!(!state, "revocation must not be undone by a later follow-up");
    }

    #[tokio::test]
    async fn mail_outreach_uses_classified_messages_and_confirmed_threads() {
        let (_directory, service, contact) = setup().await;
        async fn status(pool: &sqlx::SqlitePool, id: &str) -> (String, i64, bool) {
            sqlx::query_as("SELECT mail_status,outreach_count,has_unclassified FROM mail_contact_outreach WHERE contact_id=?")
                .bind(id).fetch_one(pool).await.unwrap()
        }
        assert_eq!(status(&service.pool, &contact).await, ("not_started".into(), 0, false));
        sqlx::query("INSERT INTO email_drafts(id,contact_id,account_id,recipient,subject,body_text,attachments_json,state,source)
          VALUES('legacy-draft',?,'acct','receiver@example.test','Business','fixture','[]','smtp_accepted','manual')")
            .bind(&contact).execute(&service.pool).await.unwrap();
        sqlx::raw_sql("INSERT INTO email_approvals(id,draft_id,revision,content_sha256,approved_by_user,expires_at) VALUES('legacy-approval','legacy-draft',1,'fixture','fixture',2000000000);
          INSERT INTO email_outbox_jobs(id,draft_id,approval_id,revision,message_id_header,state) VALUES('legacy-job','legacy-draft','legacy-approval',1,'<legacy@example.test>','smtp_accepted');")
            .execute(&service.pool).await.unwrap();
        sqlx::query("INSERT INTO email_messages(id,contact_id,account_id,outbox_id,message_id_header,from_address,to_address,subject,body_text,submitted_at)
          VALUES('legacy-message',?,'acct','legacy-job','<legacy@example.test>','sender@example.test','receiver@example.test','Business','fixture',1700000000)")
            .bind(&contact).execute(&service.pool).await.unwrap();
        assert_eq!(status(&service.pool, &contact).await, ("history_unclassified".into(), 0, true));
        service.set_business_purpose("legacy-job", 0, Some("other_business".into()), crate::crm::Actor::DESKTOP).await.unwrap();
        assert_eq!(status(&service.pool, &contact).await, ("not_started".into(), 0, false));
        let agent = crate::crm::Actor { source: Source::Agent, id: "fixture-agent", agent_run_id: None };
        assert!(matches!(service.set_business_purpose("legacy-job", 1, Some("other_business".into()), agent).await, Ok(Reply::Saved { .. })));
        assert!(matches!(service.set_business_purpose("legacy-job", 1, Some("first_outreach".into()), agent).await,
            Err(super::super::Failure::Code("mail_purpose_human_confirmed"))));
        assert!(matches!(service.set_business_purpose("legacy-job", 0, Some("first_outreach".into()), crate::crm::Actor::DESKTOP).await,
            Err(super::super::Failure::Code("mail_revision_conflict"))));
        let original: String = sqlx::query_scalar("SELECT purpose FROM email_outbox_jobs WHERE id='legacy-job'").fetch_one(&service.pool).await.unwrap();
        assert_eq!(original, "legacy_unclassified");
        service.set_business_purpose("legacy-job", 1, Some("first_outreach".into()), crate::crm::Actor::DESKTOP).await.unwrap();
        assert_eq!(status(&service.pool, &contact).await, ("sent_reply_pending_sync".into(), 1, false));
        sqlx::raw_sql("INSERT INTO local_secrets VALUES('imap-secret',X'00');
          INSERT INTO imap_accounts(account_id,host,port,username,secret_ref) VALUES('acct','imap.example.test',993,'fixture','imap-secret');
          INSERT INTO imap_sync_state(account_id,folder,uid_validity,last_uid,last_sync,outcome) VALUES('acct','INBOX',1,1,1700001000,'ok');")
            .execute(&service.pool).await.unwrap();
        assert_eq!(status(&service.pool, &contact).await.0, "sent_no_reply_seen");
        sqlx::query("INSERT INTO inbox_messages(id,account_id,contact_id,thread_id,message_id_header,raw_sha256,sender,subject,body_text,attachment_names,received_at,raw,kind,message_role,match_state)
          VALUES('reply','acct',?,'other-thread','<reply@example.test>','hash','receiver@example.test','Reply','','[]',1700000200,X'00','message','correspondence','contact')")
            .bind(&contact).execute(&service.pool).await.unwrap();
        assert_eq!(status(&service.pool, &contact).await.0, "reply_link_pending");
        sqlx::query("UPDATE inbox_messages SET non_customer=1 WHERE id='reply'").execute(&service.pool).await.unwrap();
        assert_eq!(status(&service.pool, &contact).await.0, "sent_no_reply_seen");
        sqlx::query("UPDATE inbox_messages SET non_customer=0,match_state='manual',reply_to_sent_id='legacy-message' WHERE id='reply'").execute(&service.pool).await.unwrap();
        assert_eq!(status(&service.pool, &contact).await.0, "replied");
        sqlx::query("INSERT INTO email_drafts(id,contact_id,account_id,recipient,subject,body_text,attachments_json,state,source)
          VALUES('later-draft',?,'acct','receiver@example.test','Later','fixture','[]','smtp_accepted','manual')")
            .bind(&contact).execute(&service.pool).await.unwrap();
        sqlx::raw_sql("INSERT INTO email_approvals(id,draft_id,revision,content_sha256,approved_by_user,expires_at) VALUES('later-approval','later-draft',1,'fixture','fixture',2000000000);
          INSERT INTO email_outbox_jobs(id,draft_id,approval_id,revision,message_id_header,state,business_purpose) VALUES('later-job','later-draft','later-approval',1,'<later@example.test>','smtp_accepted','other_business');")
            .execute(&service.pool).await.unwrap();
        sqlx::query("INSERT INTO email_messages(id,contact_id,account_id,outbox_id,message_id_header,from_address,to_address,subject,body_text,submitted_at,conversation_id)
          VALUES('later-message',?,'acct','later-job','<later@example.test>','sender@example.test','receiver@example.test','Later','fixture',1700000300,'sent:legacy-message')")
            .bind(&contact).execute(&service.pool).await.unwrap();
        assert!(matches!(service.reply_purpose_suggestion("reply").await.unwrap(),
            Reply::PurposeSuggestion { purpose: Some(purpose) } if purpose == "outreach_followup"));
        sqlx::raw_sql("INSERT INTO local_secrets VALUES('acct2',X'00'),('imap-secret2',X'00');
          INSERT INTO email_accounts(id,display_name,email_address,smtp_host,smtp_port,smtp_security,smtp_username,secret_ref)
            VALUES('acct2','Fixture 2','sender2@example.test','smtp.example.test',465,'tls','sender2','acct2');
          INSERT INTO imap_accounts(account_id,host,port,username,secret_ref) VALUES('acct2','imap.example.test',993,'fixture','imap-secret2');
          INSERT INTO imap_sync_state(account_id,folder,uid_validity,last_uid,last_sync,outcome) VALUES('acct2','INBOX',1,1,1700002000,'ok');")
            .execute(&service.pool).await.unwrap();
        sqlx::raw_sql("UPDATE email_drafts SET account_id='acct2' WHERE id='later-draft'; UPDATE email_messages SET account_id='acct2' WHERE id='later-message';")
            .execute(&service.pool).await.unwrap();
        let crm::Result::Contact { record } = crate::crm::contacts::get(&service.pool, &contact).await.unwrap() else { panic!("contact") };
        assert_eq!(record.mail_outreach.last_sent_at, Some(1700000300));
        assert_eq!(record.mail_outreach.sync_at, Some(1700002000));
        assert_eq!(record.mail_outreach.outreach_last_sent_at, Some(1700000000));
        assert_eq!(record.mail_outreach.outreach_sync_at, Some(1700001000));
    }

    async fn new_draft(service: &MailService, contact_id: String) -> String {
        let token = fixture_agent(service).await;
        let result = service
            .agent_session(
                &token,
                AgentCommand::CreateDraft {
                    business_purpose: None,
                    request_id: None,
                    contact_id,
                    account_id: "acct".into(),
                    recipient: "receiver@example.test".into(),
                    subject: "Approved test email".into(),
                    body: "Fixture body".into(),
                },
            )
            .await;
        let Response::Mail { data } = result else {
            panic!("{result:?}")
        };
        let Reply::Saved { id } = *data else {
            panic!("{data:?}")
        };
        id
    }

    #[tokio::test]
    async fn local_agent_still_requires_user_send_authorization() {
        let (directory, service, contact) = setup().await;
        let service = service.with_send_ledger(directory.path()).await;
        let draft = new_draft(&service, contact).await;
        let submission = || AgentCommand::SendAuthorized {
            token: ftw_ipc::mail::Secret(String::new()),
            id: draft.clone(),
            revision: 1,
            purpose: "first_outreach".into(),
            task_id: "local-fixture".into(),
            request_id: "local-fixture-request".into(),
        };
        assert!(matches!(service.local_agent_session(submission()).await,
            Response::Error { code, .. } if code == "agent_policy_not_authorized"));

        let Reply::AgentMailSettings { mut policy, .. } = service.policy_settings().await.unwrap()
        else {
            panic!("agent settings unavailable");
        };
        policy.mode = "automatic".into();
        policy.accounts = vec!["acct".into()];
        policy.purposes = vec!["first_outreach".into()];
        service
            .change_policy(policy, Some(vec![ftw_ipc::agent::LOCAL_AGENT_ID.into()]), vec![])
            .await
            .unwrap();
        assert!(matches!(service.local_agent_session(submission()).await,
            Response::Mail { data } if matches!(*data, Reply::Queued { .. })));
    }

    async fn submit_review(service: &MailService, draft: &str) -> (i64, String) {
        service
            .request_approval(draft, None, super::super::agent_actor())
            .await
            .unwrap();
        let mut connection = service.pool.acquire().await.unwrap();
        let (snapshot, revision, _) = snapshot(&mut connection, draft).await.unwrap();
        (revision, snapshot.digest().unwrap())
    }

    #[tokio::test]
    async fn retention_imports_wait_for_the_write_transaction() {
        use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};

        let (directory, service, contact) = setup().await;
        let data = directory.path().join("data");
        std::fs::create_dir_all(&data).unwrap();
        let service = service.with_send_ledger(&data).await;
        let options = SqliteConnectOptions::new()
            .filename(directory.path().join("workbench.db"))
            .foreign_keys(true)
            .busy_timeout(Duration::from_millis(100));
        let other_pool = SqlitePoolOptions::new().max_connections(1)
            .connect_with(options).await.unwrap();
        let mut other = service.clone();
        other.pool = other_pool;
        let object_root = service.objects().unwrap();
        let asset_bytes = b"%PDF-1.4\nconcurrent asset\n%%EOF\n";
        let document_bytes = b"%PDF-1.4\nconcurrent document\n%%EOF\n";
        let asset_path = directory.path().join("asset.pdf");
        let document_path = directory.path().join("document.pdf");
        std::fs::write(&asset_path, asset_bytes).unwrap();
        std::fs::write(&document_path, document_bytes).unwrap();
        let asset = asset_path.to_str().unwrap().to_owned();
        let document = document_path.to_str().unwrap().to_owned();
        let asset_hash = super::super::attachments::hash(asset_bytes);
        let document_hash = super::super::attachments::hash(document_bytes);

        // A separate connection holds the same lock used by retention.
        let tx = service.pool.begin_with("BEGIN IMMEDIATE").await.unwrap();
        assert!(other.import_assets(vec![asset.clone()]).await.is_err());
        assert!(other.import_customer_documents(&contact, vec![document.clone()]).await.is_err());
        assert!(!object_root.join(&asset_hash).exists());
        assert!(!object_root.join(&document_hash).exists());
        tx.rollback().await.unwrap();

        other.import_assets(vec![asset]).await.unwrap();
        other.import_customer_documents(&contact, vec![document]).await.unwrap();
        assert_eq!(super::super::attachments::read_object(object_root, &asset_hash, asset_bytes.len()).await.unwrap(), asset_bytes);
        assert_eq!(super::super::attachments::read_object(object_root, &document_hash, document_bytes.len()).await.unwrap(), document_bytes);
    }

    #[tokio::test]
    async fn retention_preserves_objects_shared_with_documents_and_external_mail() {
        let (directory, service, contact) = setup().await;
        let data = directory.path().join("data");
        std::fs::create_dir_all(&data).unwrap();
        let service = service.with_send_ledger(&data).await;
        let draft = new_draft(&service, contact.clone()).await;
        let pool = &service.pool;
        let object_root = service.objects().unwrap();
        let files: [(&str, &[u8]); 4] = [
            ("only", b"%PDF-1.4\nexclusive\n%%EOF\n"),
            ("document", b"%PDF-1.4\ncustomer document\n%%EOF\n"),
            ("external", b"%PDF-1.4\nexternal mail\n%%EOF\n"),
            ("draft", b"%PDF-1.4\nshared draft\n%%EOF\n"),
        ];
        let mut hashes = Vec::new();
        for (id, bytes) in files {
            let hash = super::super::attachments::store(object_root, bytes).await.unwrap();
            sqlx::query("INSERT INTO mail_assets(id,filename,sha256,size,content_type) VALUES(?,?,?,?,?)")
                .bind(id).bind(format!("{id}.pdf")).bind(&hash).bind(bytes.len() as i64)
                .bind("application/pdf").execute(pool).await.unwrap();
            hashes.push(hash);
        }
        sqlx::query("UPDATE email_drafts SET state='smtp_accepted',asset_ids_json=? WHERE id=?")
            .bind(r#"["only","document","external","draft"]"#).bind(&draft).execute(pool).await.unwrap();
        sqlx::query("INSERT INTO email_drafts(id,contact_id,account_id,recipient,subject,body_text,attachments_json,source,asset_ids_json)
            VALUES('other-draft',?,'acct','receiver@example.test','Fixture','body','[]','manual','[\"draft\"]')")
            .bind(&contact).execute(pool).await.unwrap();
        sqlx::query("INSERT INTO customer_documents(id,contact_id,filename,content_type,sha256,size) VALUES('doc',?,'doc.pdf','application/pdf',?,?)")
            .bind(&contact).bind(&hashes[1]).bind(files[1].1.len() as i64).execute(pool).await.unwrap();
        sqlx::query("INSERT INTO external_sent_messages(id,account_id,header_id,header_hash,sender,subject,sent_at,raw_header,trusted,object_hash,object_size)
            VALUES('ext','acct','<external@example.test>','fixture-hash','sender@example.test','Fixture',1,X'00',1,?,?)")
            .bind(&hashes[2]).bind(files[2].1.len() as i64).execute(pool).await.unwrap();
        sqlx::query("INSERT INTO email_approvals(id,draft_id,revision,content_sha256,approved_by_user,expires_at) VALUES('ap',?,1,'hash','user',1)")
            .bind(&draft).execute(pool).await.unwrap();
        sqlx::query("INSERT INTO email_outbox_jobs(id,draft_id,approval_id,revision,message_id_header,state,business_purpose)
            VALUES('job',?,'ap',1,'<fixture@example.test>','smtp_accepted','first_outreach')")
            .bind(&draft).execute(pool).await.unwrap();
        sqlx::query("INSERT INTO email_messages(id,contact_id,account_id,outbox_id,message_id_header,from_address,to_address,subject,body_text,submitted_at)
            VALUES('sent',?,'acct','job','<fixture@example.test>','sender@example.test','receiver@example.test','fixture','body',unixepoch()-15552001)")
            .bind(&contact).execute(pool).await.unwrap();
        sqlx::raw_sql("INSERT INTO imap_sync_state(account_id,folder,uid_validity,last_uid,last_sync,outcome)
            VALUES('acct','INBOX',1,1,unixepoch(),'ok'); UPDATE workbench_automation SET organize=1;")
            .execute(pool).await.unwrap();

        service.organize().await.unwrap();
        assert_eq!(sqlx::query_scalar::<_, i64>("SELECT count(*) FROM mail_retention").fetch_one(pool).await.unwrap(), 1);
        assert!(!object_root.join(&hashes[0]).exists());
        for index in 1..files.len() {
            assert_eq!(super::super::attachments::read_object(object_root, &hashes[index], files[index].1.len()).await.unwrap(), files[index].1);
        }
    }

    #[tokio::test]
    async fn autonomy_retention_only_cleans_after_backup() {
        let (directory, service, contact) = setup().await;
        let data=directory.path().join("data");
        std::fs::create_dir_all(&data).unwrap();
        let service=service.with_send_ledger(&data).await;
        let draft=new_draft(&service,contact.clone()).await;
        let pool=&service.pool;
        sqlx::query("UPDATE email_drafts SET state='smtp_accepted'").execute(pool).await.unwrap();
        sqlx::query("INSERT INTO email_approvals(id,draft_id,revision,content_sha256,approved_by_user,expires_at) VALUES('ap',?,1,'hash','user',1)").bind(&draft).execute(pool).await.unwrap();
        sqlx::query("INSERT INTO email_outbox_jobs(id,draft_id,approval_id,revision,message_id_header,state,business_purpose)
         VALUES('job',?,'ap',1,'<fixture@example.test>','smtp_accepted','first_outreach')").bind(&draft).execute(pool).await.unwrap();
        sqlx::query("INSERT INTO email_messages(id,contact_id,account_id,outbox_id,message_id_header,from_address,to_address,subject,body_text,submitted_at)
          VALUES('sent',?,'acct','job','<fixture@example.test>','sender@example.test','receiver@example.test','fixture','body',unixepoch()-2592000)").bind(&contact).execute(pool).await.unwrap();
        sqlx::raw_sql("INSERT INTO imap_sync_state(account_id,folder,uid_validity,last_uid,last_sync,outcome) VALUES('acct','INBOX',1,1,unixepoch(),'ok');
            UPDATE workbench_automation SET organize=1;").execute(pool).await.unwrap();
        service.organize().await.unwrap();
        assert_eq!(sqlx::query_scalar::<_,i64>("SELECT count(*) FROM customer_rest WHERE sleeping").fetch_one(pool).await.unwrap(),1);
        assert_eq!(sqlx::query_scalar::<_,String>("SELECT body_text FROM email_messages").fetch_one(pool).await.unwrap(),"body");
        sqlx::raw_sql("UPDATE email_messages SET submitted_at=unixepoch()-15552000; UPDATE workbench_automation SET last_run=NULL; UPDATE contacts SET is_priority=1").execute(pool).await.unwrap();
        service.organize().await.unwrap();
        assert_eq!(sqlx::query_scalar::<_,i64>("SELECT count(*) FROM mail_retention").fetch_one(pool).await.unwrap(),0);
        sqlx::raw_sql("UPDATE workbench_automation SET last_run=NULL; UPDATE contacts SET is_priority=0").execute(pool).await.unwrap();
        service.organize().await.unwrap();
        assert_eq!(sqlx::query_scalar::<_,String>("SELECT body_text FROM email_messages").fetch_one(pool).await.unwrap(),"");
        assert_eq!(sqlx::query_scalar::<_,String>("SELECT body_text FROM email_drafts").fetch_one(pool).await.unwrap(),"");
    }

    #[tokio::test]
    async fn rejected_draft_requires_new_human_approval_even_after_agent_edit_and_recycle() {
        use ftw_ipc::{agent::Collaboration, mail::{DraftFolder, DraftInput, Secret}};

        let (directory, service, contact) = setup().await;
        let service = service.with_send_ledger(directory.path()).await;
        let draft = new_draft(&service, contact.clone()).await;
        let (old_revision, old_digest) = submit_review(&service, &draft).await;
        let epoch: String = sqlx::query_scalar("SELECT epoch FROM app_change_epoch WHERE singleton=1")
            .fetch_one(&service.pool).await.unwrap();
        assert!(matches!(service.reject_draft(&draft, old_revision, &epoch, "revise", super::super::agent_actor()).await,
            Err(Failure::Code("mail_read_only"))));
        assert!(matches!(service.reject_draft(&draft, old_revision, "old-epoch", "revise", crate::crm::Actor::DESKTOP).await,
            Err(Failure::Code("mail_revision_conflict"))));
        service.reject_draft(&draft, old_revision, &epoch, "revise", crate::crm::Actor::DESKTOP).await.unwrap();
        // A repeated delivery is harmless, and the old approval snapshot cannot be approved.
        service.reject_draft(&draft, old_revision, &epoch, "revise", crate::crm::Actor::DESKTOP).await.unwrap();
        assert!(matches!(service.record_approval(&draft, old_revision, &old_digest, None).await,
            Err(Failure::Code("approval_snapshot_changed"))));
        let Reply::Draft { record } = service.get(&draft).await.unwrap() else { panic!("draft") };
        assert_eq!(record.rejection_reason.as_deref(), Some("revise"));
        assert!(record.row.manual_review_required);
        assert_eq!(record.rejected_revision, Some(old_revision));
        assert_eq!(record.recent_events[0].operation, "reject");
        assert_eq!(record.recent_events[0].source, "manual");
        let returned_revision = record.row.revision;
        for (revision, data_epoch) in [(old_revision, epoch.clone()), (returned_revision, "stale".into())] {
            let seen = ftw_ipc::mail::DraftVersion { revision, data_epoch };
            assert!(matches!(service.request_approval(&draft, Some(seen), crate::crm::Actor::DESKTOP).await,
                Err(Failure::Code("mail_revision_conflict"))));
        }
        let Reply::Drafts { rows, .. } = service.drafts(None, 0, Some(DraftFolder::Returned), None).await.unwrap() else { panic!("returned") };
        assert_eq!(rows.len(), 1);

        let Reply::AgentMailSettings { mut policy, .. } = service.policy_settings().await.unwrap() else { panic!("policy") };
        policy.mode = "automatic".into();
        policy.accounts = vec!["acct".into()];
        policy.purposes = vec!["first_outreach".into()];
        service.change_policy(policy, Some(vec![ftw_ipc::agent::LOCAL_AGENT_ID.into()]), vec![]).await.unwrap();
        let send = |revision, request: &str| AgentCommand::SendAuthorized {
            token: Secret(String::new()), id: draft.clone(), revision, purpose: "first_outreach".into(),
            task_id: "fixture".into(), request_id: request.into(),
        };
        assert!(matches!(service.local_agent_session(send(returned_revision, "rejected-send")).await,
            Response::Error { code, .. } if code == "mail_human_review_required"));
        let edit = Collaboration::EditDraft { id: draft.clone(), expected_revision: returned_revision, input: DraftInput {
            contact_id: contact, account_id: "acct".into(), recipient: "receiver@example.test".into(),
            subject: "Revised".into(), body: "Revised body".into(), business_purpose: None,
            attachments: vec![], replace_attachments: false,
        }};
        assert!(matches!(service.local_collaborate(edit).await, Response::Mail { .. }));
        let edited_revision = returned_revision + 1;
        assert!(matches!(service.local_agent_session(send(edited_revision, "edited-send")).await,
            Response::Error { code, .. } if code == "mail_human_review_required"));
        sqlx::query("UPDATE workbench_automation SET autonomous=1").execute(&service.pool).await.unwrap();
        let mut db=service.pool.acquire().await.unwrap();
        assert!(super::super::automation::edited_return(&mut db,ftw_ipc::agent::LOCAL_AGENT_ID,&draft).await.unwrap());
        assert!(!super::super::automation::edited_return(&mut db,"other",&draft).await.unwrap());
        drop(db);
        sqlx::query("UPDATE workbench_automation SET autonomous=0").execute(&service.pool).await.unwrap();
        let trash = || Collaboration::SetDraftTrashed { request_id: "fixture-trash".into(), id: draft.clone(),
            expected_revision: edited_revision, expected_epoch: epoch.clone(), trashed: true };
        assert!(matches!(service.local_collaborate(trash()).await, Response::Mail { .. }));
        let Reply::Drafts { rows, .. } = service.drafts(None, 0, Some(DraftFolder::Drafts), None).await.unwrap() else { panic!("drafts") };
        assert!(rows.is_empty());
        let Reply::Drafts { rows, .. } = service.drafts(None, 0, Some(DraftFolder::Trash), None).await.unwrap() else { panic!("trash") };
        assert_eq!(rows.len(), 1);
        assert!(matches!(service.local_agent_session(send(edited_revision + 1, "trashed-send")).await,
            Response::Error { code, .. } if code == "mail_not_found"));
        assert!(matches!(service.local_collaborate(Collaboration::SetDraftTrashed { request_id: "fixture-restore".into(), id: draft.clone(),
            expected_revision: edited_revision + 1, expected_epoch: epoch.clone(), trashed: false }).await, Response::Mail { .. }));
        assert!(matches!(service.local_collaborate(trash()).await, Response::Mail { .. }));
        let Reply::Draft { record } = service.get(&draft).await.unwrap() else { panic!("restored") };
        assert!(record.row.trashed_at.is_none() && record.row.manual_review_required);
        assert_eq!(record.rejected_revision, Some(old_revision));
        let actions: Vec<_> = record.recent_events.iter().map(|e| e.operation.as_str()).collect();
        assert_eq!(actions, ["restore", "trash", "edit", "reject", "request_approval", "create"]);
        assert_eq!(record.recent_events[2].source, "agent");
        assert!(matches!(service.local_agent_session(send(record.row.revision, "restored-send")).await,
            Response::Error { code, .. } if code == "mail_human_review_required"));

        let seen = ftw_ipc::mail::DraftVersion { revision: record.row.revision, data_epoch: epoch };
        service.request_approval(&draft, Some(seen), crate::crm::Actor::DESKTOP).await.unwrap();
        let (revision, digest) = submit_review(&service, &draft).await;
        service.record_approval(&draft, revision, &digest, None).await.unwrap();
        service.enqueue(&draft, crate::crm::Actor::DESKTOP).await.unwrap();
        let (port, fake) = fake_server(false).await;
        service.send_next_with(|_| Ok(test_transport(port))).await.unwrap();
        let wire = tokio::time::timeout(Duration::from_secs(4), fake).await.unwrap().unwrap();
        assert!(wire.contains("Revised body") && !wire.contains("Fixture body"));
        let decisions: i64 = sqlx::query_scalar("SELECT count(*) FROM email_draft_decisions WHERE draft_id=?")
            .bind(&draft).fetch_one(&service.pool).await.unwrap();
        assert_eq!(decisions, 3);
    }

    #[tokio::test]
    async fn draft_cannot_be_rejected_or_trashed_during_an_open_human_review() {
        let (_directory, service, contact) = setup().await;
        let draft = new_draft(&service, contact).await;
        let (revision, _) = submit_review(&service, &draft).await;
        let epoch: String = sqlx::query_scalar("SELECT epoch FROM app_change_epoch WHERE singleton=1")
            .fetch_one(&service.pool).await.unwrap();
        sqlx::query("INSERT INTO email_approval_attempts(id,draft_id,revision,state) VALUES ('fixture',?,?,'waiting')")
            .bind(&draft).bind(revision).execute(&service.pool).await.unwrap();
        let prompt = service.prompt.clone().lock_owned().await;
        assert!(matches!(service.reject_draft(&draft, revision, &epoch, "", crate::crm::Actor::DESKTOP).await,
            Err(Failure::Code("approval_already_open"))));
        assert!(matches!(service.set_draft_trashed(&draft, revision, &epoch, true, crate::crm::Actor::DESKTOP).await,
            Err(Failure::Code("approval_already_open"))));
        drop(prompt);
        service.set_draft_trashed(&draft, revision, &epoch, true, crate::crm::Actor::DESKTOP).await.unwrap();
        let state: String = sqlx::query_scalar("SELECT state FROM email_approval_attempts WHERE id='fixture'")
            .fetch_one(&service.pool).await.unwrap();
        assert_eq!(state, "interrupted");
    }

    #[tokio::test]
    async fn agent_approval_immutability_and_idempotent_smtp_submission() {
        let (_directory, service, contact) = setup().await;
        let draft = new_draft(&service, contact.clone()).await;
        assert!(matches!(
            service.agent_session(&fixture_agent(&service).await, AgentCommand::SendApproved { id: draft.clone() }).await,
            Response::Error { code, .. } if code == "approval_required"
        ));
        let (old_revision, old_digest) = submit_review(&service, &draft).await;
        service
            .record_approval(&draft, old_revision, &old_digest, None)
            .await
            .unwrap();
        service
            .save(
                Some(draft.clone()),
                ftw_ipc::mail::DraftInput {
                    business_purpose: None,
                    contact_id: contact,
                    account_id: "acct".into(),
                    recipient: "receiver@example.test".into(),
                    subject: "Approved test email".into(),
                    body: "Approved final text".into(),
                    attachments: vec![Attachment {
                        filename: "fixture.pdf".into(),
                        content_base64: STANDARD.encode(PDF_ATTACHMENT),
                    }],
                    replace_attachments: true,
                },
                Source::Manual,
            )
            .await
            .unwrap();
        let (revision, digest) = submit_review(&service, &draft).await;
        assert!(matches!(
            service
                .record_approval(&draft, old_revision, &old_digest, None)
                .await,
            Err(Failure::Code("approval_snapshot_changed"))
        ));
        service
            .record_approval(&draft, revision, &digest, None)
            .await
            .unwrap();
        let queued = service
            .enqueue(&draft, super::super::agent_actor())
            .await
            .unwrap();
        let retried = service
            .enqueue(&draft, super::super::agent_actor())
            .await
            .unwrap();
        assert!(
            matches!((queued, retried), (Reply::Queued {job_id: a,..}, Reply::Queued {job_id:b,..}) if a==b)
        );

        let (port, fake) = fake_server(false).await;
        service
            .send_next_with(|_| Ok(test_transport(port)))
            .await
            .unwrap();
        let wire = tokio::time::timeout(Duration::from_secs(4), fake)
            .await
            .unwrap()
            .unwrap();
        assert!(wire.contains("Approved final text") && !wire.contains("Fixture body"));
        let message = mail_parser::MessageParser::new()
            .parse(wire.as_bytes())
            .unwrap();
        let attachment = message.attachments().next().unwrap();
        assert_eq!(attachment.attachment_name(), Some("fixture.pdf"));
        assert_eq!(attachment.decoded().as_ref(), PDF_ATTACHMENT);
        service
            .send_next_with(|_| panic!("the same approved draft would be sent twice"))
            .await
            .unwrap();
        let (status, attempts): (String, i64) =
            sqlx::query_as("SELECT state,attempt_count FROM email_outbox_jobs")
                .fetch_one(&service.pool)
                .await
                .unwrap();
        assert_eq!((status.as_str(), attempts), ("smtp_accepted", 1));
        let entries: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM activities WHERE event_type='email_sent'")
                .fetch_one(&service.pool)
                .await
                .unwrap();
        assert_eq!(entries, 1);
        service.pool.close().await;
    }

    #[tokio::test]
    async fn agent_reply_preserves_headers_and_customer_conversation() {
        use ftw_ipc::{
            agent::Collaboration,
            inbox,
            mail::{Command, ReplyDraftInput, Secret},
        };

        let (directory, service, contact) = setup().await;
        let service = service.with_send_ledger(directory.path()).await;
        let original = new_draft(&service, contact.clone()).await;
        let (revision, hash) = submit_review(&service, &original).await;
        service
            .record_approval(&original, revision, &hash, None)
            .await
            .unwrap();
        service
            .enqueue(&original, crate::crm::Actor::DESKTOP)
            .await
            .unwrap();
        let (port, smtp) = fake_server(false).await;
        service
            .send_next_with(|_| Ok(test_transport(port)))
            .await
            .unwrap();
        smtp.await.unwrap();
        let (original_id, original_header): (String, String) =
            sqlx::query_as("SELECT id,message_id_header FROM email_messages")
                .fetch_one(&service.pool)
                .await
                .unwrap();
        let thread = format!("sent:{original_id}");
        sqlx::query("INSERT INTO inbox_messages(id,account_id,contact_id,thread_id,message_id_header,raw_sha256,sender,subject,
                       body_text,attachment_names,received_at,raw,kind,message_role,match_state,reply_to_sent_id)
                     VALUES('inbound','acct',?,?, 'customer-reply@example.test','fixture','receiver@example.test','Re: Quote','Request','[]',unixepoch(),X'00','message','correspondence','thread',?)")
            .bind(&contact).bind(&thread).bind(&original_id).execute(&service.pool).await.unwrap();

        let token = uuid::Uuid::new_v4().simple().to_string().repeat(2);
        let Response::Mail { data } = service
            .desktop(
                Command::RegisterMailAgent {
                    name: "Reply fixture".into(),
                    token: Secret(token.clone()),
                },
                0,
            )
            .await
        else {
            panic!("registration")
        };
        let Reply::Saved { id: agent } = *data else {
            panic!("registration result")
        };
        let request = || Collaboration::CreateReplyDraft {
            request_id: "reply-fixture-1".into(),
            input: ReplyDraftInput {
                business_purpose: None,
                inbox_message_id: "inbound".into(),
                subject: None,
                body: "Confirmed, here are the next steps.".into(),
            },
        };
        let Response::Mail { data } = service.collaborate(&token, request()).await else {
            panic!("reply draft")
        };
        let Reply::Saved { id } = *data else {
            panic!("draft result")
        };
        assert!(matches!(service.collaborate(&token, request()).await,
            Response::Mail { data } if matches!(data.as_ref(), Reply::Saved { id: saved } if saved==&id)));
        let Reply::Draft { record } = service.get(&id).await.unwrap() else {
            panic!("saved reply")
        };
        assert_eq!(record.reply_to_inbox_id.as_deref(), Some("inbound"));
        assert_eq!(record.thread_id.as_deref(), Some(thread.as_str()));
        assert_eq!(record.row.subject, "Re: Quote");
        assert_eq!(record.row.recipient, "receiver@example.test");

        sqlx::query(
            "UPDATE mail_agent_policy SET mode='automatic',accounts_json='[\"acct\"]',
                      purposes_json='[\"first_outreach\",\"outreach_followup\"]' WHERE id=1",
        )
        .execute(&service.pool)
        .await
        .unwrap();
        sqlx::query("UPDATE mail_agent_clients SET automatic=1 WHERE id=?")
            .bind(agent)
            .execute(&service.pool)
            .await
            .unwrap();
        let send = |purpose: &str, request_id: &str| AgentCommand::SendAuthorized {
            token: Secret(token.clone()),
            id: id.clone(),
            revision: 1,
            purpose: purpose.into(),
            task_id: "reply-fixture-task".into(),
            request_id: request_id.into(),
        };
        assert!(
            matches!(service.agent_session(&token, send("first_outreach", "reply-wrong-purpose")).await,
            Response::Error { code, .. } if code=="mail_reply_purpose_invalid")
        );
        let response = service
            .agent_session(&token, send("outreach_followup", "reply-send-1"))
            .await;
        assert!(
            matches!(&response, Response::Mail { data } if matches!(**data, Reply::Queued { .. })),
            "{response:?}"
        );
        let (port, smtp) = fake_server(false).await;
        service
            .send_next_with(|_| Ok(test_transport(port)))
            .await
            .unwrap();
        let raw = tokio::time::timeout(Duration::from_secs(4), smtp)
            .await
            .unwrap()
            .unwrap();
        assert!(
            raw.contains("In-Reply-To: <customer-reply@example.test>"),
            "{raw}"
        );
        assert!(
            raw.replace("\r\n ", " ").contains(&format!(
                "References: {original_header} <customer-reply@example.test>"
            )),
            "{raw}"
        );
        let response = service
            .inbox(inbox::Command::Thread {
                id: thread.clone(),
                offset: 0,
            })
            .await;
        assert!(
            matches!(response, Response::Inbox { data } if matches!(data.as_ref(), inbox::Result::Thread { messages, .. }
            if messages.len()==3 && messages.iter().any(|message| !message.row.received && message.body.contains("Confirmed"))))
        );
        let Reply::Draft { record } = service.get(&id).await.unwrap() else {
            panic!("submitted reply")
        };
        assert_eq!(record.row.state, "smtp_accepted");
        assert!(
            !record.has_reply,
            "the parent inbound is not a reply to the new outbound"
        );
        service.pool.close().await;
    }

    #[tokio::test]
    async fn authorized_agent_and_desktop_sends_share_history_with_distinct_sources() {
        use ftw_ipc::{
            agent::Collaboration,
            data,
            mail::{Command, Secret},
        };

        let (directory, service, contact_id) = setup().await;
        let service = service.with_send_ledger(directory.path()).await;
        let token = format!(
            "{}{}",
            uuid::Uuid::new_v4().simple(),
            uuid::Uuid::new_v4().simple()
        );
        let client = service
            .desktop(
                Command::RegisterMailAgent {
                    name: "Loopback agent".into(),
                    token: Secret(token.clone()),
                },
                0,
            )
            .await;
        let Response::Mail { data } = client else {
            panic!("fixture registration failed")
        };
        let Reply::Saved { id: agent_id } = *data else {
            panic!("fixture registration result")
        };
        // Seed the result of workstation authorization without prompting Windows or contacting an external server.
        let mut tx = service.pool.begin().await.unwrap();
        sqlx::query(
            "UPDATE mail_agent_policy SET mode='automatic',accounts_json='[\"acct\"]',
            purposes_json='[\"first_outreach\"]' WHERE id=1",
        )
        .execute(&mut *tx)
        .await
        .unwrap();
        sqlx::query("UPDATE mail_agent_clients SET automatic=1 WHERE id=?")
            .bind(&agent_id)
            .execute(&mut *tx)
            .await
            .unwrap();
        tx.commit().await.unwrap();

        let first = new_draft(&service, contact_id.clone()).await;
        // Explicit standing authorization can submit a pending draft without a prompt.
        submit_review(&service, &first).await;
        let submit = |id: &str, request: &str| AgentCommand::SendAuthorized {
            token: Secret(token.clone()),
            id: id.to_owned(),
            revision: 1,
            purpose: "first_outreach".into(),
            task_id: "fixture-agent-task".into(),
            request_id: request.to_owned(),
        };
        let (queued, retried) = tokio::join!(
            service.agent_session(&token, submit(&first, "fixture-send-1")),
            service.agent_session(&token, submit(&first, "fixture-send-1")),
        );
        let job_id = |result: Response| match result {
            Response::Mail { data } => match *data {
                Reply::Queued { job_id, .. } => job_id,
                other => panic!("expected queue result, received {other:?}"),
            },
            other => panic!("queue failed: {other:?}"),
        };
        assert_eq!(job_id(queued), job_id(retried));
        let duplicate = new_draft(&service, contact_id.clone()).await;
        assert!(
            matches!(service.agent_session(&token, submit(&duplicate, "fixture-send-2")).await,
            Response::Error { code, .. } if code == "outreach_already_recorded")
        );

        let (port, server) = fake_server(false).await;
        service
            .send_next_with(|_| Ok(test_transport(port)))
            .await
            .unwrap();
        tokio::time::timeout(Duration::from_secs(4), server)
            .await
            .unwrap()
            .unwrap();
        let desktop = service.desktop(Command::GetDraft { id: first.clone() }, 0).await;
        assert!(
            matches!(desktop, Response::Mail { data } if matches!(data.as_ref(), Reply::Draft { record }
            if record.row.state == "smtp_accepted" && record.thread_id.is_some()))
        );
        let task = service
            .collaborate(
                &token,
                Collaboration::MailTask {
                    agent_id: None,
                    task_id: "fixture-agent-task".into(),
                    offset: 0,
                },
            )
            .await;
        assert!(
            matches!(task, Response::Data { data } if matches!(data.as_ref(), data::Result::AgentRunMail { rows, .. }
            if rows.len() == 1 && rows[0].state == "smtp_accepted"))
        );

        let draft = service
            .save(
                None,
                ftw_ipc::mail::DraftInput {
                    business_purpose: None,
                    contact_id: contact_id.clone(),
                    account_id: "acct".into(),
                    recipient: "receiver@example.test".into(),
                    subject: "Human follow-up fixture".into(),
                    body: "Follow-up after the first submission.".into(),
                    attachments: Vec::new(),
                    replace_attachments: false,
                },
                Source::Manual,
            )
            .await
            .unwrap();
        let Reply::Saved { id: manual } = draft else {
            panic!("desktop draft")
        };
        service
            .request_approval(&manual, None, crate::crm::Actor::DESKTOP)
            .await
            .unwrap();
        let (snapshot, revision, _) = {
            let mut db = service.pool.acquire().await.unwrap();
            super::snapshot(&mut db, &manual).await.unwrap()
        };
        service
            .record_approval(&manual, revision, &snapshot.digest().unwrap(), None)
            .await
            .unwrap();
        let queued = service
            .desktop(Command::SendApproved { id: manual.clone() }, 0)
            .await;
        assert!(matches!(queued, Response::Mail { data } if matches!(*data, Reply::Queued { .. })));
        let (port, server) = fake_server(false).await;
        service
            .send_next_with(|_| Ok(test_transport(port)))
            .await
            .unwrap();
        tokio::time::timeout(Duration::from_secs(4), server)
            .await
            .unwrap()
            .unwrap();
        let agent_view = service
            .agent_session(&token, AgentCommand::GetDraft { id: manual.clone() })
            .await;
        assert!(
            matches!(agent_view, Response::Mail { data } if matches!(data.as_ref(), Reply::Draft { record }
            if record.row.state == "smtp_accepted" && record.thread_id.is_some()))
        );
        let sources: Vec<String> = sqlx::query_scalar("SELECT queued_source FROM email_outbox_jobs WHERE state='smtp_accepted' ORDER BY queued_source")
            .fetch_all(&service.pool).await.unwrap();
        assert_eq!(sources, ["agent", "manual"]);
        let timeline = crate::crm::dispatch(
            &service.pool,
            crm::Command::ListActivities {
                contact_id: Some(contact_id),
                event_type: "email_sent".into(),
                offset: 0,
                keyword: None,
                source: None,
            },
            crate::crm::Actor::DESKTOP,
        )
        .await;
        assert!(
            matches!(timeline, Response::Crm { data } if matches!(data.as_ref(), crm::Result::Activities { rows, .. } if rows.len() == 2
                && [&first, &manual].iter().all(|id| rows.iter().any(|row| row.mail_target_id.as_ref() == Some(*id)))))
        );
        service.pool.close().await;
    }

    #[tokio::test]
    async fn reviewed_approval_checks_window_epoch_and_snapshot_and_never_sends() {
        use ftw_ipc::mail::{Command, DraftVersion};
        let (_directory, service, contact) = setup().await;
        let draft = new_draft(&service, contact).await;
        let (revision, digest) = submit_review(&service, &draft).await;
        let Reply::Draft { record } = service.get(&draft).await.unwrap() else { panic!("draft") };
        assert_eq!(record.review_digest.as_ref(), Some(&digest));
        let epoch = record.row.data_epoch;
        let approve = |epoch: &str, digest: &str| Command::ApproveReviewed {
            id: draft.clone(), digest: digest.into(),
            expected: DraftVersion { revision, data_epoch: epoch.into() },
        };
        for (owner, epoch, hash, expected) in [
            (0, epoch.as_str(), digest.as_str(), "mail_workbench_required"),
            (1, "stale", &digest, "mail_revision_conflict"),
            (1, &epoch, "wrong", "approval_snapshot_changed"),
        ] {
            assert!(matches!(service.desktop(approve(epoch, hash), owner).await,
                Response::Error { code, .. } if code == expected));
        }
        for _ in 0..2 {
            assert!(matches!(service.desktop(approve(&epoch, &digest), 1).await,
                Response::Mail { data } if matches!(*data, Reply::Saved { .. })));
        }
        let counts: (i64, i64, i64) = sqlx::query_as(
            "SELECT (SELECT count(*) FROM audit_logs WHERE operation='approve'),
            (SELECT count(*) FROM email_outbox_jobs),(SELECT count(*) FROM email_approval_attempts)"
        ).fetch_one(&service.pool).await.unwrap();
        assert_eq!(counts, (1, 0, 0));
    }

    #[tokio::test]
    async fn cancelling_an_unattempted_job_reopens_its_draft_without_smtp() {
        use ftw_ipc::data::{MailJobAction, Result as DataReply};
        let (_directory, service, contact) = setup().await;
        let draft = new_draft(&service, contact).await;
        let (revision, digest) = submit_review(&service, &draft).await;
        service
            .record_approval(&draft, revision, &digest, None)
            .await
            .unwrap();
        let Reply::Queued { job_id, .. } = service
            .enqueue(&draft, super::super::agent_actor())
            .await
            .unwrap()
        else {
            panic!("expected queued fixture");
        };
        let peer = crate::crm::Actor {
            source: Source::Agent,
            id: "peer-fixture",
            agent_run_id: None,
        };
        for actor in [peer, crate::crm::Actor::DESKTOP] {
            let stopped = service
                .update_mail_job(actor, &job_id, MailJobAction::Cancel, None, None)
                .await
                .unwrap();
            assert!(
                matches!(stopped, DataReply::MailJobUpdated { draft_revision, state, .. }
                if draft_revision == revision + 1 && state == "cancelled")
            );
        }
        assert_eq!(
            sqlx::query_scalar::<_, String>(
                "SELECT actor_id FROM audit_logs WHERE entity_id=? AND operation='cancel_mail_job'"
            )
            .bind(&job_id)
            .fetch_one(&service.pool)
            .await
            .unwrap(),
            "peer-fixture"
        );
        service
            .send_next_with(|_| panic!("cancelled job must not reach SMTP"))
            .await
            .unwrap();
        let details = service.get(&draft).await.unwrap();
        assert!(
            matches!(details, Reply::Draft { record } if record.row.state == "draft" && record.row.revision == revision + 1)
        );
        assert!(matches!(
            service
                .update_mail_job(crate::crm::Actor::DESKTOP, &job_id, MailJobAction::Reopen, None, None)
                .await,
            Err("mail_job_action_unavailable")
        ));
        service.pool.close().await;
    }

    #[tokio::test]
    async fn smtp_acceptance_unknown_is_persisted_without_retry() {
        let (_directory, service, contact) = setup().await;
        let draft = new_draft(&service, contact).await;
        let (revision, digest) = submit_review(&service, &draft).await;
        service
            .record_approval(&draft, revision, &digest, None)
            .await
            .unwrap();
        service
            .enqueue(&draft, super::super::agent_actor())
            .await
            .unwrap();
        let (port, fake) = fake_server(true).await;
        service
            .send_next_with(|_| Ok(test_transport(port)))
            .await
            .unwrap();
        assert!(fake.await.unwrap().contains("Fixture body"));
        let ended = MailService::new(service.pool.clone()).await.unwrap();
        assert!(
            matches!(ended.enqueue(&draft, super::super::agent_actor()).await.unwrap(),
            Reply::Queued {state,..} if state == "delivery_unknown")
        );
        ended
            .send_next_with(|_| panic!("unknown result cannot be retried"))
            .await
            .unwrap();
        let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM email_messages")
            .fetch_one(&service.pool)
            .await
            .unwrap();
        assert_eq!(count, 0);
        service.pool.close().await;
    }

    #[tokio::test]
    async fn suppressing_a_queued_recipient_prevents_network_submission() {
        let (_directory, service, contact) = setup().await;
        let draft = new_draft(&service, contact).await;
        let (revision, digest) = submit_review(&service, &draft).await;
        service
            .record_approval(&draft, revision, &digest, None)
            .await
            .unwrap();
        service
            .enqueue(&draft, super::super::agent_actor())
            .await
            .unwrap();
        sqlx::query("INSERT INTO suppression_list(normalized) VALUES ('example.test')")
            .execute(&service.pool)
            .await
            .unwrap();
        service
            .send_next_with(|_| panic!("suppression must occur before SMTP transport"))
            .await
            .unwrap();
        let outcome: String = sqlx::query_scalar("SELECT outcome FROM email_outbox_jobs")
            .fetch_one(&service.pool)
            .await
            .unwrap();
        assert_eq!(outcome, "recipient_suppressed");
        service.pool.close().await;
    }

    #[tokio::test]
    async fn new_external_history_is_rechecked_before_both_send_modes() {
        for (automatic, business) in [(false,false),(true,false),(false,true),(true,true)] {
            let (directory, service, contact) = setup().await;
            let service = service.with_send_ledger(directory.path()).await;
            let draft = new_draft(&service, contact).await;
            if automatic {
                let Reply::AgentMailSettings { mut policy, .. } = service.policy_settings().await.unwrap() else { panic!() };
                policy.mode = "automatic".into();
                policy.accounts = vec!["acct".into()];
                policy.purposes = vec!["first_outreach".into()];
                service.change_policy(policy, Some(vec![ftw_ipc::agent::LOCAL_AGENT_ID.into()]), vec![]).await.unwrap();
                let result = service.local_agent_session(AgentCommand::SendAuthorized {
                    token: ftw_ipc::mail::Secret(String::new()), id: draft.clone(), revision: 1,
                    purpose: "first_outreach".into(), task_id: "fixture".into(), request_id: "guard".into(),
                }).await;
                assert!(matches!(result, Response::Mail { .. }), "{result:?}");
            } else {
                let (revision, digest) = submit_review(&service, &draft).await;
                service.record_approval(&draft, revision, &digest, None).await.unwrap();
                service.enqueue(&draft, super::super::agent_actor()).await.unwrap();
            }
            sqlx::raw_sql("INSERT INTO external_sent_messages(id,account_id,header_id,header_hash,sender,subject,sent_at,raw_header,trusted)
                VALUES('external','acct','external@test','hash','sender@example.test','Fixture',1700000000,X'00',1);
                INSERT INTO external_sent_recipients(sent_id,recipient) VALUES('external','receiver@example.test');")
                .execute(&service.pool).await.unwrap();
            if business {
                sqlx::query("UPDATE external_sent_recipients SET purpose='business' WHERE sent_id='external'")
                    .execute(&service.pool).await.unwrap();
            }
            service.send_next_with(|_| panic!("external evidence must be checked before SMTP")).await.unwrap();
            let outcome: String = sqlx::query_scalar("SELECT outcome FROM email_outbox_jobs WHERE draft_id=?")
                .bind(&draft).fetch_one(&service.pool).await.unwrap();
            assert_eq!(outcome, if business { "outreach_external_business" } else { "outreach_external_review_required" });
            service.pool.close().await;
        }
    }

    #[tokio::test]
    async fn unresolved_templates_are_blocked_before_review_and_smtp() {
        let (_directory, service, contact) = setup().await;
        let id = new_draft(&service, contact).await;
        sqlx::query("UPDATE email_drafts SET body_text='Hello {{contact_name}}' WHERE id=?")
            .bind(&id)
            .execute(&service.pool)
            .await
            .unwrap();
        assert!(matches!(
            service
                .request_approval(&id, None, crate::crm::Actor::DESKTOP)
                .await,
            Err(Failure::Code("mail_unresolved_template"))
        ));

        // An already queued draft can predate this validation. Keep its historical snapshot intact.
        let mut db = service.pool.acquire().await.unwrap();
        let (draft, revision, _) = snapshot(&mut db, &id).await.unwrap();
        let approval = new_id();
        sqlx::query("INSERT INTO email_approvals(id,draft_id,revision,content_sha256,approved_by_user,expires_at) VALUES (?,?,?,?,'fixture',unixepoch()+1800)")
            .bind(&approval).bind(&id).bind(revision).bind(draft.digest().unwrap()).execute(&mut *db).await.unwrap();
        sqlx::query("INSERT INTO email_outbox_jobs(id,draft_id,approval_id,revision,message_id_header,state) VALUES ('template-queued',?,?,?,'<fixture@ftw.local>','queued')")
            .bind(&id).bind(&approval).bind(revision).execute(&mut *db).await.unwrap();
        sqlx::query("UPDATE email_drafts SET state='queued' WHERE id=?")
            .bind(&id)
            .execute(&mut *db)
            .await
            .unwrap();
        drop(db);
        service
            .send_next_with(|_| panic!("unresolved templates must be blocked before SMTP"))
            .await
            .unwrap();
        let outcome: String =
            sqlx::query_scalar("SELECT outcome FROM email_outbox_jobs WHERE id='template-queued'")
                .fetch_one(&service.pool)
                .await
                .unwrap();
        assert_eq!(outcome, "mail_unresolved_template");
        service.pool.close().await;
    }

    #[tokio::test]
    async fn quota_edits_are_atomic_and_pending_jobs_reserve_capacity() {
        use ftw_ipc::{agent::LOCAL_AGENT_ID, mail::{AccountLimitChange, Command}};
        let (directory, service, contact) = setup().await;
        let service = service.with_send_ledger(directory.path()).await;
        let draft = new_draft(&service, contact.clone()).await;
        let approved = new_draft(&service, contact.clone()).await;
        sqlx::query("INSERT INTO contact_methods(id,contact_id,kind,value,normalized,label,is_primary,is_verified,position)
            VALUES ('other',?,'email','other@example.test','other@example.test','',0,1,1)")
            .bind(contact).execute(&service.pool).await.unwrap();
        sqlx::query("UPDATE email_drafts SET recipient='other@example.test' WHERE id=?")
            .bind(&approved).execute(&service.pool).await.unwrap();
        let (revision, digest) = submit_review(&service, &approved).await;
        service.record_approval(&approved, revision, &digest, None).await.unwrap();
        let settings = || async {
            let Reply::AgentMailSettings { policy, quotas, .. } = service.policy_settings().await.unwrap()
            else { panic!("settings") };
            (policy, quotas.into_iter().next().unwrap())
        };
        let limits = |expected_limit, daily_limit| vec![AccountLimitChange {
            id: "acct".into(), expected_limit, daily_limit,
        }];
        let grants = || Some(vec![LOCAL_AGENT_ID.to_owned()]);
        let (mut policy, _) = settings().await;
        policy.mode = "automatic".into();
        policy.accounts = vec!["acct".into()];
        policy.purposes = vec!["first_outreach".into()];
        policy.daily_limit = 50;
        service.change_policy(policy, grants(), limits(30, 1)).await.unwrap();
        service.enqueue(&approved, super::super::agent_actor()).await.unwrap();
        let submission = || AgentCommand::SendAuthorized {
            token: ftw_ipc::mail::Secret(String::new()), id: draft.clone(), revision: 1,
            purpose: "first_outreach".into(), task_id: "quota-task".into(), request_id: "quota-send".into(),
        };
        let (mut policy, quota) = settings().await;
        assert_eq!((quota.account_queued, quota.agent_queued, quota.remaining), (1, 0, 0));
        assert_eq!(quota.next_release_at, None);
        let context = service.agent_context(LOCAL_AGENT_ID).await.unwrap();
        assert_eq!(context["sender_accounts"][0]["quota"]["remaining"], 0);
        assert!(matches!(service.local_agent_session(submission()).await,
            Response::Error { code, .. } if code == "smtp_daily_limit"));
        assert_eq!(sqlx::query_scalar::<_, i64>("SELECT count(*) FROM email_outbox_jobs")
            .fetch_one(&service.pool).await.unwrap(), 1);
        let revision = policy.revision;
        policy.daily_limit = 90;
        let mut stale = limits(1, 100);
        stale.push(AccountLimitChange { id: "removed".into(), expected_limit: 30, daily_limit: 100 });
        assert!(matches!(service.change_policy(policy, grants(), stale).await,
            Err(Failure::Code("account_limit_changed"))));
        let (policy, quota) = settings().await;
        assert_eq!((policy.daily_limit, quota.account_limit), (50, 1));
        service.change_policy(policy, grants(), limits(1, 2)).await.unwrap();
        let command: Command = serde_json::from_value(serde_json::json!({
            "action":"set_account_preferences","id":"acct","signature":"new signature"
        })).unwrap();
        assert!(matches!(service.desktop(command, 0).await, Response::Mail { .. }));
        let (policy, quota) = settings().await;
        assert_eq!((policy.revision, quota.account_limit, quota.remaining), (revision, 2, 1));
        for _ in 0..2 {
            assert!(matches!(service.local_agent_session(submission()).await,
                Response::Mail { data } if matches!(*data, Reply::Queued { .. })));
        }
        let (_, quota) = settings().await;
        assert_eq!((quota.account_queued, quota.agent_queued, quota.remaining), (2, 1, 0));
    }

    #[tokio::test]
    async fn agent_daily_limit_accepts_100_and_stops_the_next_attempt() {
        use sha2::Digest;

        let (directory, service, contact_id) = setup().await;
        let service = service.with_send_ledger(directory.path()).await;
        let id = new_draft(&service, contact_id).await;
        let mut db = service.pool.acquire().await.unwrap();
        let (draft, _, _) = snapshot(&mut db, &id).await.unwrap();
        let mut policy = crate::mail::policy::current(&mut db).await.unwrap();
        assert_eq!(policy.daily_limit, 30);

        policy.mode = "automatic".into();
        policy.accounts = vec!["acct".into()];
        policy.purposes = vec!["first_outreach".into()];
        for limit in [0, 101] {
            policy.daily_limit = limit;
            assert!(matches!(
                crate::mail::policy::validate(&mut db, &policy, policy.revision).await,
                Err(Failure::Code("agent_policy_invalid"))
            ));
        }
        drop(db);
        policy.daily_limit = 100;
        let grants = vec![ftw_ipc::agent::LOCAL_AGENT_ID.to_owned()];
        service.change_policy(policy, Some(grants), vec![]).await.unwrap();
        let mut db = service.pool.acquire().await.unwrap();
        let saved = crate::mail::policy::current(&mut db).await.unwrap();
        assert_eq!(saved.daily_limit, 100);
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT daily_limit FROM email_accounts WHERE id='acct'")
                .fetch_one(&mut *db).await.unwrap(),
            30
        );
        drop(db);

        let ledger = service.ledger.as_ref().unwrap();
        let history = sqlx::sqlite::SqlitePoolOptions::new()
            .connect_with(sqlx::sqlite::SqliteConnectOptions::new()
                .filename(directory.path().join("agent-send-safety.sqlite")))
            .await.unwrap();
        sqlx::query(
            "WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<100)
             INSERT INTO sends(job_id,recipient,sender,task,attempted_at)
             SELECT i,randomblob(32),?,i,unixepoch()-i*864 FROM n",
        )
        .bind(sha2::Sha256::digest(draft.sender.as_bytes()).to_vec())
        .execute(&history).await.unwrap();
        // One record has aged out of the rolling window, leaving 99 attempts.
        ledger.reserve("last", &draft, "last", "first_outreach", &saved).await.unwrap();
        ledger.settle("last", "rejected").await.unwrap();
        assert!(matches!(
            ledger.reserve("next", &draft, "next", "first_outreach", &saved).await,
            Err(Failure::Code("agent_daily_limit"))
        ));
        history.close().await;
    }

    #[tokio::test]
    async fn daily_limit_counts_unconfirmed_attempts_before_smtp_submission() {
        let (_directory, service, contact) = setup().await;
        sqlx::query("UPDATE email_accounts SET daily_limit=1 WHERE id='acct'")
            .execute(&service.pool)
            .await
            .unwrap();
        let first = new_draft(&service, contact.clone()).await;
        let (revision, digest) = submit_review(&service, &first).await;
        service
            .record_approval(&first, revision, &digest, None)
            .await
            .unwrap();
        service
            .enqueue(&first, super::super::agent_actor())
            .await
            .unwrap();
        let (port, server) = fake_server(true).await;
        service
            .send_next_with(|_| Ok(test_transport(port)))
            .await
            .unwrap();
        server.await.unwrap();

        let second = new_draft(&service, contact).await;
        let (revision, digest) = submit_review(&service, &second).await;
        service
            .record_approval(&second, revision, &digest, None)
            .await
            .unwrap();
        assert!(matches!(
            service.enqueue(&second, super::super::agent_actor()).await,
            Err(Failure::Code("smtp_daily_limit"))
        ));
        let Reply::AgentMailSettings { quotas, .. } = service.policy_settings().await.unwrap()
        else { panic!("settings") };
        assert_eq!(quotas[0].account_remaining, 0);
        assert_eq!(quotas[0].account_queued, 0);
        assert!(quotas[0].account_next_release_at.is_some());
        // A limit can also be lowered after enqueue. Keep the SMTP preflight check.
        sqlx::query("UPDATE email_accounts SET daily_limit=2 WHERE id='acct'")
            .execute(&service.pool).await.unwrap();
        service.enqueue(&second, super::super::agent_actor()).await.unwrap();
        sqlx::query("UPDATE email_accounts SET daily_limit=1 WHERE id='acct'")
            .execute(&service.pool).await.unwrap();
        service
            .send_next_with(|_| panic!("account limit must be checked before connecting"))
            .await
            .unwrap();
        let outcome: String =
            sqlx::query_scalar("SELECT outcome FROM email_outbox_jobs WHERE draft_id=?")
                .bind(second)
                .fetch_one(&service.pool)
                .await
                .unwrap();
        assert_eq!(outcome, "smtp_daily_limit");
        service.pool.close().await;
    }

    #[tokio::test]
    async fn restore_requires_new_approval_and_never_replays_a_queued_job() {
        let (directory, service, contact) = setup().await;
        let approved = new_draft(&service, contact.clone()).await;
        let queued = new_draft(&service, contact).await;
        for draft in [&approved, &queued] {
            let (revision, digest) = submit_review(&service, draft).await;
            service
                .record_approval(draft, revision, &digest, None)
                .await
                .unwrap();
        }
        service
            .enqueue(&queued, super::super::agent_actor())
            .await
            .unwrap();
        let backup = crate::storage::backup::create(&service.pool, directory.path(), "manual")
            .await
            .unwrap();
        service
            .restore(
                directory.path(),
                backup.file_name().unwrap().to_str().unwrap(),
            )
            .await
            .unwrap();

        assert!(matches!(
            service
                .enqueue(&approved, super::super::agent_actor())
                .await,
            Err(Failure::Code("approval_required"))
        ));
        service
            .send_next_with(|_| panic!("a restored job must not be submitted"))
            .await
            .unwrap();
        let job: (String, String) =
            sqlx::query_as("SELECT state,outcome FROM email_outbox_jobs WHERE draft_id=?")
                .bind(queued)
                .fetch_one(&service.pool)
                .await
                .unwrap();
        assert_eq!(
            job,
            ("delivery_unknown".into(), "restored_without_resend".into())
        );
        service.pool.close().await;
    }

    #[tokio::test]
    async fn review_receipts_distinguish_cancelled_failure_approved_and_expired() {
        let (_dir, service, contact) = setup().await;
        let draft = new_draft(&service, contact).await;
        let (revision, digest) = submit_review(&service, &draft).await;
        for (key, decision, expected) in [
            ("cancel", Confirmation::Cancelled, "cancelled"),
            ("window-failed", Confirmation::WindowFailure, "failed"),
            ("changed", Confirmation::Accepted, "failed"),
            ("approved", Confirmation::Accepted, "approved"),
        ] {
            sqlx::query("INSERT INTO email_approval_attempts(id,draft_id,revision,state) VALUES(?,?,?,'waiting')")
                .bind(key).bind(&draft).bind(revision).execute(&service.pool).await.unwrap();
            let checked_digest = if key == "changed" {
                "obsolete"
            } else {
                &digest
            };
            service
                .complete_attempt(&draft, revision, checked_digest, key, decision)
                .await;
            let Reply::Draft { record } = service.get(&draft).await.unwrap() else {
                panic!("draft receipt")
            };
            let receipt = record.approval_attempt.unwrap();
            assert_eq!(receipt.id, key);
            assert_eq!(receipt.state, expected);
            if key == "changed" {
                assert_eq!(
                    receipt.outcome.as_deref(),
                    Some("approval_snapshot_changed")
                );
            }
        }
        let before = crate::storage::changes(&service.pool).await.unwrap();
        assert_eq!(before.domains["mail_expiration"], 0);
        sqlx::query("UPDATE email_approvals SET expires_at=0 WHERE draft_id=?")
            .bind(&draft)
            .execute(&service.pool)
            .await
            .unwrap();
        let after = crate::storage::changes(&service.pool).await.unwrap();
        assert_eq!(after.domains["mail_expiration"], 1);
        let Reply::Drafts { rows, .. } = service.pending(0).await.unwrap() else {
            panic!("pending approvals")
        };
        assert_eq!(rows.len(), 1);
        assert!(rows[0].approval_expired);
        assert!(matches!(
            service.enqueue(&draft, super::super::agent_actor()).await,
            Err(Failure::Code("approval_expired"))
        ));
        service.pool.close().await;
    }

    fn test_transport(port: u16) -> AsyncSmtpTransport<Tokio1Executor> {
        AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous("127.0.0.1")
            .port(port)
            .timeout(Some(Duration::from_secs(3)))
            .build()
    }

    async fn fake_server(drop_after_data: bool) -> (u16, tokio::task::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = tokio::spawn(async move {
            let (stream, _) = listener.accept().await.unwrap();
            let mut stream = BufReader::new(stream);
            stream
                .get_mut()
                .write_all(b"220 fixture.example SMTP\r\n")
                .await
                .unwrap();
            let mut body = String::new();
            let mut in_data = false;
            let mut line = String::new();
            while stream.read_line(&mut line).await.unwrap() > 0 {
                let reply = if in_data {
                    if line == ".\r\n" {
                        if drop_after_data {
                            break;
                        }
                        in_data = false;
                        "250 accepted\r\n"
                    } else {
                        body.push_str(&line);
                        line.clear();
                        continue;
                    }
                } else if line == "DATA\r\n" {
                    in_data = true;
                    "354 continue\r\n"
                } else if line == "QUIT\r\n" {
                    stream.get_mut().write_all(b"221 bye\r\n").await.unwrap();
                    break;
                } else {
                    "250 ok\r\n"
                };
                stream.get_mut().write_all(reply.as_bytes()).await.unwrap();
                line.clear();
            }
            body
        });
        (port, server)
    }

    #[test]
    fn mime_contains_approved_attachment_bytes() {
        let snapshot = Snapshot {
            contact_id: "id".into(),
            account_id: "acct".into(),
            sender: "sender@example.test".into(),
            recipient: "receiver@example.test".into(),
            subject: "Attachment review".into(),
            body: "Review body".into(),
            assets: vec![],
            reply: None,
            attachments: vec![ftw_ipc::mail::Attachment {
                filename: "example.txt".into(),
                content_base64: "Ym9keQ==".into(),
            }],
        };
        let rendered = smtp::message(&snapshot, "<test@ftw.local>".into(), Vec::new()).unwrap();
        let mime = String::from_utf8(rendered.formatted()).unwrap();
        assert!(
            mime.contains("example.txt")
                && (mime.contains("\r\nbody\r\n") || mime.contains("Ym9keQ=="))
        );
        let mut edited = snapshot;
        let previous = edited.digest().unwrap();
        edited.attachments[0].content_base64 = "YWJj".into();
        assert_ne!(previous, edited.digest().unwrap());
    }
}
