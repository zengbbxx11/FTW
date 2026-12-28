mod accounts;
mod automation;
mod retention;
mod agent_context;
mod approval;
pub(crate) mod attachments;
mod authorized;
mod collaboration;
mod credentials;
pub(crate) mod file_workspace;
mod inbox;
mod templates;
pub(crate) use inbox::NEEDS_REVIEW as INBOX_NEEDS_REVIEW;
mod ledger;
mod policy;
mod quota;
mod purpose;
mod reply_drafts;
mod review;
mod smtp;
pub(crate) mod tasks;
mod worker;

use base64::{engine::general_purpose::STANDARD, Engine};
use ftw_ipc::{
    crm::Source,
    mail::{self, AgentCommand, Command, DraftInput, Result as Reply},
    Response,
};
use serde_json::json;
use sha2::{Digest, Sha256};
use sqlx::{sqlite::SqliteRow, FromRow, QueryBuilder, Row, SqliteConnection, SqlitePool};
use std::{sync::Arc, time::Duration};
use tokio::sync::Mutex;
use uuid::Uuid;

type Result<T> = std::result::Result<T, Failure>;

#[derive(Debug)]
enum Failure {
    Crm(crate::crm::Error),
    Code(&'static str),
    Database(sqlx::Error),
}

impl From<sqlx::Error> for Failure {
    fn from(error: sqlx::Error) -> Self {
        Self::Database(error)
    }
}

impl Failure {
    fn code(&self) -> &'static str {
        match self {
            Self::Code(code) => code,
            Self::Crm(_) => "crm_error",
            Self::Database(error) => {
                // Only the database category is exposed across IPC.
                let _ = error;
                "database_unavailable"
            }
        }
    }
}

#[derive(FromRow)]
struct AccountRow {
    email_address: String,
    smtp_host: String,
    smtp_port: i64,
    smtp_security: String,
    smtp_username: String,
    protected: Vec<u8>,
    daily_limit: i64,
}

#[derive(serde::Serialize)]
struct Snapshot {
    contact_id: String,
    account_id: String,
    sender: String,
    recipient: String,
    subject: String,
    body: String,
    attachments: Vec<mail::Attachment>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    assets: Vec<mail::Asset>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reply: Option<reply_drafts::Context>,
}

impl Snapshot {
    fn digest(&self) -> Result<String> {
        let encoded =
            serde_json::to_vec(self).map_err(|_| Failure::Code("smtp_message_invalid"))?;
        Ok(format!("{:x}", Sha256::digest(encoded)))
    }
}

#[derive(Clone)]
pub struct MailService {
    pool: SqlitePool,
    diagnostics: Option<ftw_ipc::diagnostics::Log>,
    ledger: Option<ledger::Ledger>,
    workspace: Option<std::path::PathBuf>,
    object_root: Option<std::path::PathBuf>,
    prompt: Arc<Mutex<()>>,
    imap: Arc<Mutex<()>>,
    sent_download: Arc<Mutex<Option<(String, String)>>>,
    delivery: Arc<Mutex<()>>,
}

impl MailService {
    pub async fn new(pool: SqlitePool) -> std::result::Result<Self, sqlx::Error> {
        let mut tx = pool.begin().await?;
        sqlx::query("UPDATE mail_agent_reviews SET state='failed',outcome='approval_interrupted' WHERE state='waiting'")
            .execute(&mut *tx).await?;
        sqlx::query("UPDATE email_approval_attempts SET state='interrupted',outcome='approval_interrupted',finished_at=unixepoch() WHERE state='waiting'").execute(&mut *tx).await?;
        sqlx::query("UPDATE email_drafts SET state='delivery_unknown', updated_at=unixepoch() WHERE state='sending'")
            .execute(&mut *tx).await?;
        sqlx::query("UPDATE email_outbox_jobs SET state='delivery_unknown', outcome='interrupted_during_submission' WHERE state='sending'")
            .execute(&mut *tx).await?;
        sqlx::query("UPDATE inbox_messages SET download_outcome='approval_interrupted' WHERE download_outcome='running'")
            .execute(&mut *tx).await?;
        sqlx::query("UPDATE imap_sent_settings SET outcome='interrupted' WHERE outcome='running'").execute(&mut *tx).await?;
        sqlx::query("UPDATE imap_sync_state SET outcome='interrupted' WHERE outcome='running'")
            .execute(&mut *tx)
            .await?;
        policy::ensure_local_agent(&mut tx).await?;
        tx.commit().await?;
        Ok(Self {
            pool,
            diagnostics: None,
            ledger: None,
            workspace: None, object_root: None,
            prompt: Arc::new(Mutex::new(())),
            imap: Arc::new(Mutex::new(())),
            sent_download: Arc::new(Mutex::new(None)),
            delivery: Arc::new(Mutex::new(())),
        })
    }

    pub fn with_diagnostics(mut self, log: ftw_ipc::diagnostics::Log) -> Self {
        self.diagnostics = Some(log);
        self
    }

    fn diagnostic_event(&self, operation: &str, code: &str, job_id: Option<&str>) {
        if let Some(log) = &self.diagnostics {
            log.mail_result(operation, code, job_id);
        }
    }

    fn diagnostic_task_event(
        &self,
        operation: &str,
        code: &str,
        job_id: Option<&str>,
        task_id: Option<&str>,
    ) {
        if let Some(log) = &self.diagnostics {
            log.mail_task_result(operation, code, job_id, task_id);
        }
    }

    pub async fn with_send_ledger(mut self, data: &std::path::Path) -> Self {
        self.workspace = data.parent().map(std::path::Path::to_owned);
        self.object_root = Some(data.join("mail-objects"));
        let path = data.join("agent-send-safety.sqlite");
        let required = sqlx::query_scalar::<_, bool>(
            "SELECT ledger_required FROM mail_agent_policy WHERE id=1",
        )
        .fetch_one(&self.pool)
        .await;
        if matches!(required, Ok(false)) || path.is_file() {
            self.ledger = ledger::Ledger::open(&path).await.ok();
        }
        self
    }

    pub async fn restore(
        &self,
        root: &std::path::Path,
        filename: &str,
    ) -> std::result::Result<String, &'static str> {
        let _approval = self.prompt.try_lock().map_err(|_| "backup_mail_busy")?;
        let _sync = self.imap.try_lock().map_err(|_| "backup_mail_busy")?;
        let _delivery = self.delivery.try_lock().map_err(|_| "backup_mail_busy")?;
        crate::storage::backup::restore(&self.pool, root, filename)
            .await
            .map_err(|_| "backup_restore_failed")
    }

    pub fn approval_in_progress(&self) -> bool {
        self.prompt.try_lock().is_err()
    }

    pub fn try_pause_for_update(&self) -> Option<Vec<tokio::sync::OwnedMutexGuard<()>>> {
        let approval = self.prompt.clone().try_lock_owned().ok()?;
        let sync = self.imap.clone().try_lock_owned().ok()?;
        let delivery = self.delivery.clone().try_lock_owned().ok()?;
        Some(vec![approval, sync, delivery])
    }

    pub fn start_worker(&self) -> tokio::task::JoinHandle<()> {
        let service = self.clone();
        tokio::spawn(async move {
            let mut tick = tokio::time::interval(Duration::from_millis(450));
            tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            let mut last_error = None;
            let mut upkeep = tokio::time::Instant::now();
            loop {
                tick.tick().await;
                if upkeep <= tokio::time::Instant::now() {
                    upkeep = tokio::time::Instant::now()+Duration::from_secs(30);
                    if let Err(e)=Box::pin(service.organize()).await {
                        let _=sqlx::query("UPDATE workbench_automation SET last_error=?,organize=0 WHERE id=1").bind(e.code()).execute(&service.pool).await;
                    }
                }
                let Ok(_delivery) = service.delivery.try_lock() else {
                    continue;
                };
                // A failed final write leaves a durable 'sending' row for recovery on restart.
                let error = service.send_next().await.err().map(|error| error.code());
                if error != last_error {
                    if let Some(code) = error {
                        service.diagnostic_event("smtp_worker", code, None);
                    }
                    last_error = error;
                }
            }
        })
    }

    pub async fn desktop(&self, command: Command, owner: isize) -> Response {
        response(self.desktop_call(command, owner).await)
    }

    pub async fn agent_session(&self, token: &str, command: AgentCommand) -> Response {
        self.agent_session_as(policy::AgentIdentity::Token(token), command)
            .await
    }

    pub async fn local_agent_session(&self, command: AgentCommand) -> Response {
        self.agent_session_as(policy::AgentIdentity::Local, command)
            .await
    }

    async fn agent_session_as(
        &self,
        identity: policy::AgentIdentity<'_>,
        command: AgentCommand,
    ) -> Response {
        if let AgentCommand::Automation { input } = command {
            if !matches!(identity,policy::AgentIdentity::Local) {return response(Err(Failure::Code("agent_not_authorized")))}
            let request = input.request_id.clone();
            return MANAGEMENT_REQUEST.scope(request, async {
                response(Box::pin(self.automation(input, true)).await)
            }).await;
        }
        let actor_id = match self.identity_actor(identity).await {
            Ok(id) => id,
            Err(error) => return response(Err(error)),
        };
        let result = match command {
            AgentCommand::Automation { .. } => unreachable!(),
            AgentCommand::ListTemplates { purpose, offset } => {
                templates::list(&self.pool, &purpose, offset, false).await
            }
            AgentCommand::RenderTemplate { id, contact_id } => {
                templates::render_saved(&self.pool, &id, &contact_id).await
            }
            AgentCommand::ListCustomers { query } => {
                return self
                    .collaborate_crm_as(
                        identity,
                        ftw_ipc::agent::Command::QueryCustomers { query: *query },
                    )
                    .await
            }
            AgentCommand::GetCustomer { id } => {
                return self
                    .collaborate_crm_as(identity, ftw_ipc::agent::Command::GetCustomer { id })
                    .await
            }
            AgentCommand::ListAssets { .. } => self.list_assets(true).await,
            AgentCommand::AttachDraftAssets {
                token: _,
                id,
                revision,
                asset_ids,
            } => {
                self.attach_agent_assets(identity, &id, revision, &asset_ids)
                    .await
            }
            AgentCommand::CheckOutreach { recipient } => self.outreach_check(&recipient).await,
            AgentCommand::ListAccounts => self.accounts(false).await,
            AgentCommand::ListDrafts {
                contact_id,
                offset,
                folder,
                keyword,
            } => self.drafts(contact_id, offset, folder, keyword).await,
            AgentCommand::GetDraft { id } => self.get(&id).await,
            AgentCommand::ListPending { offset } => self.pending(offset).await,
            AgentCommand::CreateDraft {
                request_id,
                contact_id,
                account_id,
                recipient,
                subject,
                body,
                business_purpose,
            } => {
                let input = DraftInput {
                    contact_id,
                    account_id,
                    recipient,
                    subject,
                    body,
                    business_purpose,
                    attachments: Vec::new(),
                    replace_attachments: false,
                };
                let caller = Some(actor_id.as_str());
                let actor = crate::crm::Actor {
                    source: Source::Agent,
                    id: &actor_id,
                    agent_run_id: request_id.as_deref(),
                };
                if let Some(request) = request_id.as_deref() {
                    if let Err(reply) = crate::agent::claim_for(
                        &self.pool,
                        "create_email_draft",
                        request,
                        &input,
                        caller,
                    )
                    .await
                    {
                        return reply;
                    }
                    let result = self.create_agent_draft(input, actor).await;
                    return crate::agent::finish_for(
                        &self.pool,
                        "create_email_draft",
                        request,
                        response(result),
                        caller,
                    )
                    .await;
                }
                self.create_agent_draft(input, actor).await
            }
            AgentCommand::SendAuthorized {
                token: _,
                id,
                revision,
                purpose,
                task_id,
                request_id,
            } => {
                self.enqueue_authorized(authorized::Submission {
                    identity,
                    id,
                    revision,
                    purpose,
                    task: task_id,
                    request: request_id,
                })
                .await
            }
            AgentCommand::RequestApproval { id } => {
                if let Err(error) = self.agent_manual_allowed().await {
                    return response(Err(error));
                }
                self.request_approval(
                    &id,
                    None,
                    crate::crm::Actor {
                        source: Source::Agent,
                        id: &actor_id,
                        agent_run_id: None,
                    },
                )
                .await
            }
            AgentCommand::SendApproved { id } => {
                if let Err(error) = self.agent_manual_allowed().await {
                    return response(Err(error));
                }
                self.enqueue(
                    &id,
                    crate::crm::Actor {
                        source: Source::Agent,
                        id: &actor_id,
                        agent_run_id: None,
                    },
                )
                .await
            }
        };
        response(result)
    }

    async fn create_agent_draft(
        &self,
        mut input: DraftInput,
        actor: crate::crm::Actor<'_>,
    ) -> Result<Reply> {
        if input.account_id.is_empty() {
            input.account_id = sqlx::query_scalar(
                "SELECT id FROM email_accounts WHERE archived_at IS NULL AND
                 (id=(SELECT value FROM app_settings WHERE key='default_sender_id')
                  OR (SELECT count(*) FROM email_accounts WHERE archived_at IS NULL)=1)",
            )
            .fetch_optional(&self.pool)
            .await?
            .ok_or(Failure::Code("mail_sender_required"))?;
        }
        if input.recipient.is_empty() {
            input.recipient = sqlx::query_scalar(
                "SELECT value FROM contact_methods WHERE contact_id=?1 AND kind='email' AND
                 (is_primary OR (SELECT count(*) FROM contact_methods WHERE contact_id=?1 AND kind='email')=1)",
            ).bind(&input.contact_id).fetch_optional(&self.pool).await?.ok_or(Failure::Code("mail_recipient_required"))?;
        }
        self.save_with_assets(None, input, actor, None, None).await
    }

    async fn agent_manual_allowed(&self) -> Result<()> {
        let mode: String = sqlx::query_scalar("SELECT mode FROM mail_agent_policy WHERE id=1")
            .fetch_one(&self.pool)
            .await?;
        if mode == "disabled" {
            Err(Failure::Code("agent_send_disabled"))
        } else {
            Ok(())
        }
    }

    async fn desktop_call(&self, command: Command, owner: isize) -> Result<Reply> {
        match command {
            Command::ListTemplates {
                purpose,
                offset,
                archived,
            } => templates::list(&self.pool, &purpose, offset, archived).await,
            Command::GetTemplate { id } => templates::find(&self.pool, &id)
                .await
                .map(|record| Reply::Template { record }),
            Command::SaveTemplate {
                id,
                expected_revision,
                input,
            } => templates::mutate(
                &self.pool,
                crate::crm::Actor::DESKTOP,
                mail::TemplateChange::Save {
                    id,
                    expected_revision,
                    input,
                },
            )
            .await
            .map(|(id, _)| Reply::Saved { id }),
            Command::SetTemplateArchive {
                id,
                expected_revision,
                archived,
            } => templates::mutate(
                &self.pool,
                crate::crm::Actor::DESKTOP,
                mail::TemplateChange::Archive {
                    id,
                    expected_revision,
                    archived,
                },
            )
            .await
            .map(|(id, _)| Reply::Saved { id }),
            Command::RenderTemplate { id, contact_id } => {
                templates::render_saved(&self.pool, &id, &contact_id).await
            }
            Command::PreviewTemplate { input, contact_id } => {
                templates::render(&self.pool, input, &contact_id).await
            }
            Command::ImportCustomerDocuments { contact_id, paths } => {
                self.import_customer_documents(&contact_id, paths).await
            }
            Command::ExportCustomerDocument { id, destination } => {
                self.export_customer_document(&id, &destination).await
            }
            Command::PreviewCustomerImage { id, offset } => {
                self.preview_customer_image(&id, offset).await
            }
            Command::ExportOutboundAttachment {
                id,
                index,
                destination,
            } => {
                self.export_outbound_attachment(&id, index, &destination)
                    .await
            }
            Command::ImportAssets { paths } => self.import_assets(paths).await,
            Command::ListAssets => self.list_assets(false).await,
            Command::PrepareDraftAssets { id, revision } => {
                self.prepare_draft_assets(&id, revision).await
            }
            Command::CustomerDocumentAsset {
                contact_id,
                document_id,
            } => {
                self.customer_document_asset(&contact_id, &document_id, false)
                    .await
            }
            Command::SaveDraftWithAssets {
                id,
                input,
                asset_ids,
            } => {
                self.save_with_assets(id, input, crate::crm::Actor::DESKTOP, Some(asset_ids), None)
                    .await
            }
            Command::SetAssetAccess { id, allowed } => {
                if allowed {
                    self.authorize_asset(id).await
                } else {
                    self.disable_asset_access(id).await
                }
            }
            Command::Automation {input} => Box::pin(self.automation(input,false)).await,
            Command::AgentMailSettings => self.policy_settings().await,
            Command::ListSuppression { offset } => self.suppressions(offset).await,
            Command::SetAgentMailPolicy { policy, agent_ids, account_limits } => {
                self.change_policy(policy, agent_ids, account_limits).await
            }
            Command::CancelMailPolicyReview { id } => self.cancel_policy_review(id).await,
            Command::RegisterMailAgent { name, token } => self.register_agent(name, &token.0).await,
            Command::RevokeMailAgent { id } => self.revoke_mail_agent(id).await,
            Command::SetAgentPaused { id, paused } => self.set_agent_paused(id, paused).await,
            Command::ListAccounts => self.accounts(true).await,
            Command::SaveAccount {
                name,
                email,
                host,
                port,
                security,
                username,
                password,
            } => {
                check_text(&name, 180)?;
                check_text(&username, 320)?;
                let email = email_address(&email)?;
                let host = hostname(&host)?;
                if port == 0 || !matches!(security.as_str(), "tls" | "starttls") {
                    return Err(Failure::Code("smtp_configuration_invalid"));
                }
                let protected = protect_password(&password.0)?;
                let id = new_id();
                let mut tx = self.pool.begin().await?;
                sqlx::query("INSERT INTO local_secrets(id, protected) VALUES (?,?)")
                    .bind(&id)
                    .bind(protected)
                    .execute(&mut *tx)
                    .await?;
                sqlx::query("INSERT INTO email_accounts(id,display_name,email_address,smtp_host,smtp_port,smtp_security,smtp_username,secret_ref) VALUES (?,?,?,?,?,?,?,?)")
                    .bind(&id).bind(name.trim()).bind(email).bind(host).bind(i64::from(port)).bind(security)
                    .bind(username.trim()).bind(&id).execute(&mut *tx).await?;
                audit(&mut tx, Source::Manual, "email_account", &id, "create").await?;
                tx.commit().await?;
                Ok(Reply::Saved { id })
            }
            Command::UpdateAccount { input } => self.update_account(input).await,
            Command::DeleteAccount { id } => self.delete_account(id).await,
            Command::SetDefaultSender { id } => self.set_default_sender(id).await,
            Command::ReplacePassword { id, password } => {
                let protected = protect_password(&password.0)?;
                let mut tx = self.pool.begin().await?;
                let change = sqlx::query("UPDATE local_secrets SET protected=? WHERE id=(SELECT secret_ref FROM email_accounts WHERE id=? AND archived_at IS NULL)")
                    .bind(protected).bind(&id).execute(&mut *tx).await?;
                if change.rows_affected() != 1 {
                    return Err(Failure::Code("mail_not_found"));
                }
                audit(
                    &mut tx,
                    Source::Manual,
                    "email_account",
                    &id,
                    "replace_password",
                )
                .await?;
                tx.commit().await?;
                Ok(Reply::Saved { id })
            }
            Command::SetAccountPreferences {
                id,
                daily_limit,
                signature,
            } => {
                if daily_limit.is_some_and(|limit| !(1..=500).contains(&limit))
                    || signature.len() > 2_000
                    || signature.contains('\0')
                {
                    return Err(Failure::Code("invalid_account_preferences"));
                }
                let mut tx = self.pool.begin().await?;
                let result =
                    sqlx::query("UPDATE email_accounts SET daily_limit=coalesce(?,daily_limit),signature=? WHERE id=? AND archived_at IS NULL")
                        .bind(daily_limit)
                        .bind(signature.trim())
                        .bind(&id)
                        .execute(&mut *tx)
                        .await?;
                if result.rows_affected() != 1 {
                    return Err(Failure::Code("mail_not_found"));
                }
                audit(
                    &mut tx,
                    Source::Manual,
                    "email_account",
                    &id,
                    "set_preferences",
                )
                .await?;
                tx.commit().await?;
                Ok(Reply::Saved { id })
            }
            Command::TestAccount { id } => {
                let mut db = self.pool.acquire().await?;
                let account = account(&mut db, &id).await?;
                drop(db);
                let transport = smtp::transport(&account)?;
                match tokio::time::timeout(Duration::from_secs(7), transport.test_connection())
                    .await
                {
                    Ok(Ok(true)) => Ok(Reply::ConnectionVerified),
                    _ => Err(Failure::Code("smtp_connection_failed")),
                }
            }
            Command::ListDrafts {
                contact_id,
                offset,
                folder,
                keyword,
            } => self.drafts(contact_id, offset, folder, keyword).await,
            Command::QueueSummary { contact_id } => self.queue_summary(contact_id).await,
            Command::FileWorkspace {
                contact_id,
                exact_filename,
                keyword,
                direction,
                offset,
                document_id,
            } => {
                file_workspace::list(
                    &self.pool,
                    contact_id,
                    &keyword,
                    &direction,
                    offset,
                    document_id,
                    exact_filename,
                )
                .await
            }
            Command::GetDraft { id } => self.get(&id).await,
            Command::ReplyPurposeSuggestion { inbox_message_id } => self.reply_purpose_suggestion(&inbox_message_id).await,
            Command::SetBusinessPurpose { job_id, expected_revision, purpose } =>
                self.set_business_purpose(&job_id, expected_revision, purpose, crate::crm::Actor::DESKTOP).await,
            Command::SaveDraft { id, input } => self.save(id, input, Source::Manual).await,
            Command::CreateReplyDraft { input, asset_ids } => {
                self.create_reply_draft(input, crate::crm::Actor::DESKTOP, Some(asset_ids))
                    .await
            }
            Command::UpdateDraft {
                id,
                expected_revision,
                input,
                asset_ids,
            } => {
                self.save_with_assets(
                    Some(id),
                    input,
                    crate::crm::Actor::DESKTOP,
                    asset_ids,
                    Some(expected_revision),
                )
                .await
            }
            Command::RequestApproval { id, expected } => {
                self.request_approval(&id, expected, crate::crm::Actor::DESKTOP).await
            }
            Command::ApproveReviewed { id, expected, digest } => {
                if owner == 0 { return Err(Failure::Code("mail_workbench_required")); }
                self.approve_reviewed(id, expected, &digest).await
            }
            Command::OpenApproval { id } => self.open_approval(id).await,
            Command::RejectDraft { id, expected_revision, expected_epoch, reason } => self.reject_draft(&id, expected_revision, &expected_epoch, &reason, crate::crm::Actor::DESKTOP).await,
            Command::SetDraftTrashed { id, expected_revision, expected_epoch, trashed } => self.set_draft_trashed(&id, expected_revision, &expected_epoch, trashed, crate::crm::Actor::DESKTOP).await,
            Command::SendApproved { id } => self.enqueue(&id, crate::crm::Actor::DESKTOP).await,
            Command::SetSuppression { target, blocked } => {
                let normalized = if target.contains('@') {
                    email_address(&target)?.to_ascii_lowercase()
                } else {
                    hostname(&target)?
                };
                if !blocked {
                    return self.unblock_address(normalized).await;
                }
                let mut tx = self.pool.begin().await?;
                block_address(&mut tx, &normalized).await?;
                tx.commit().await?;
                Ok(Reply::Saved { id: normalized })
            }
        }
    }

    async fn accounts(&self, desktop: bool) -> Result<Reply> {
        let rows = sqlx::query("SELECT id,display_name,email_address,smtp_host,smtp_port,smtp_security,smtp_username,daily_limit,signature,
            EXISTS(SELECT 1 FROM app_settings s WHERE s.key='default_sender_id' AND s.value=email_accounts.id) is_default
            FROM email_accounts WHERE archived_at IS NULL ORDER BY display_name,id")
            .map(|r: SqliteRow| mail::Account {
                id: r.get("id"), name: r.get("display_name"), email: r.get("email_address"),
                host: desktop.then(|| r.get("smtp_host")),
                port: desktop.then(|| r.get::<i64,_>("smtp_port") as u16),
                security: desktop.then(|| r.get("smtp_security")),
                username: desktop.then(|| r.get("smtp_username")),
                daily_limit: desktop.then(|| r.get::<i64,_>("daily_limit") as u16),
                signature: desktop.then(|| r.get("signature")),
                is_default: desktop.then(|| r.get("is_default")),
            }).fetch_all(&self.pool).await?;
        Ok(Reply::Accounts { rows })
    }

    async fn drafts(
        &self,
        contact: Option<String>,
        offset: u32,
        folder: Option<ftw_ipc::mail::DraftFolder>,
        keyword: Option<String>,
    ) -> Result<Reply> {
        use ftw_ipc::mail::DraftFolder;
        let mut query = QueryBuilder::new("SELECT * FROM mail_drafts_delivery d WHERE 1=1");
        if matches!(folder.as_ref(), Some(DraftFolder::Trash)) {
            query.push(" AND trashed_at IS NOT NULL");
        } else {
            query.push(" AND trashed_at IS NULL");
        }
        if contact.is_none() && !matches!(folder, Some(DraftFolder::Unclassified)) { query.push(" AND (d.state<>'smtp_accepted' OR NOT EXISTS(SELECT 1 FROM customer_rest r WHERE r.contact_id=d.contact_id AND r.sleeping AND coalesce((SELECT coalesce(j.business_purpose,j.purpose) FROM email_outbox_jobs j WHERE j.draft_id=d.id AND j.revision=d.revision),d.business_purpose) IN ('first_outreach','outreach_followup')))"); }
        if let Some(contact) = contact.as_deref() {
            query
                .push(" AND (contact_id=")
                .push_bind(contact)
                .push(" OR contact_id IN (SELECT id FROM contacts WHERE merged_into=")
                .push_bind(contact)
                .push("))");
        }
        if let Some(folder) = folder {
            query.push(" AND ").push(match folder {
                DraftFolder::Drafts => "state IN ('draft','pending_approval','approved')",
                DraftFolder::Returned => "state='draft' AND manual_review_required=1",
                DraftFolder::Trash => "state='draft'",
                DraftFolder::Submissions => "state IN ('queued','sending','smtp_accepted','failed','delivery_unknown')",
                DraftFolder::Accepted => "state='smtp_accepted'",
                DraftFolder::Queue => "state IN ('queued','sending')",
                DraftFolder::Failed => "state='failed' AND handled_at IS NULL",
                DraftFolder::Unknown => "state='delivery_unknown'",
                DraftFolder::Bounced => "bounced AND handled_at IS NULL",
                DraftFolder::Handled => "handled_at IS NOT NULL",
                DraftFolder::Unclassified => "state='smtp_accepted' AND effective_business_purpose IS NULL AND EXISTS(SELECT 1 FROM email_messages e WHERE e.outbox_id=d.job_id)",
            });
        }
        if let Some(keyword) = keyword
            .as_deref()
            .map(str::trim)
            .filter(|text| !text.is_empty())
        {
            check_text(keyword, 320)?;
            query
                .push(" AND (instr(lower(subject),lower(")
                .push_bind(keyword)
                .push("))>0 OR instr(lower(recipient),lower(")
                .push_bind(keyword)
                .push("))>0)");
        }
        query
            .push(" ORDER BY updated_at DESC,rowid DESC LIMIT 21 OFFSET ")
            .push_bind(i64::from(offset));
        let mut rows = query.build().map(draft_row).fetch_all(&self.pool).await?;
        let has_more = rows.len() > 20;
        rows.truncate(20);
        Ok(Reply::Drafts { rows, has_more })
    }

    async fn queue_summary(&self, contact: Option<String>) -> Result<Reply> {
        let (queue, accepted, failed, unknown) = sqlx::query_as(
            "SELECT COUNT(*) FILTER (WHERE state IN ('queued','sending')),
                    COUNT(*) FILTER (WHERE state='smtp_accepted'),
                    COUNT(*) FILTER (WHERE state='failed' AND NOT EXISTS(
                        SELECT 1 FROM email_outbox_jobs j WHERE j.draft_id=email_drafts.id
                        AND j.revision=email_drafts.revision AND j.handled_at IS NOT NULL)),
                    COUNT(*) FILTER (WHERE state='delivery_unknown')
             FROM email_drafts WHERE (?1 IS NULL OR contact_id=?1 OR contact_id IN
                (SELECT id FROM contacts WHERE merged_into=?1))",
        )
        .bind(contact)
        .fetch_one(&self.pool)
        .await?;
        Ok(Reply::QueueSummary {
            queue,
            accepted,
            failed,
            unknown,
        })
    }

    async fn pending(&self, offset: u32) -> Result<Reply> {
        let mut rows = sqlx::query(
            "SELECT * FROM mail_drafts_delivery WHERE trashed_at IS NULL AND (state='pending_approval' OR approval_expired)
            ORDER BY updated_at DESC,rowid DESC LIMIT 21 OFFSET ?",
        )
        .bind(i64::from(offset))
        .map(draft_row)
        .fetch_all(&self.pool)
        .await?;
        let has_more = rows.len() > 20;
        rows.truncate(20);
        Ok(Reply::Drafts { rows, has_more })
    }

    async fn get(&self, id: &str) -> Result<Reply> {
        let row = sqlx::query(
            "SELECT d.*,(SELECT strftime('%Y-%m-%d',cleaned_at,'unixepoch','localtime') FROM mail_retention WHERE draft_id=d.id) cleaned_on,COALESCE((SELECT e.from_address FROM email_messages e JOIN email_outbox_jobs o ON o.id=e.outbox_id WHERE o.draft_id=d.id),a.email_address) email_address,a.archived_at IS NULL account_active,(SELECT expires_at FROM email_approvals WHERE draft_id=d.id AND revision=d.revision) expires_at,
             r.reason rejection_reason, r.created_at rejected_at, r.revision rejected_revision,
             (SELECT json_group_array(json_object('operation',operation,'source',source,'created_at',created_at))
              FROM (SELECT operation,source,created_at FROM audit_logs
                    WHERE entity='email_draft' AND entity_id=d.id
                    AND operation IN ('create','edit','attach_assets','request_approval','reject','approve','trash','restore','enqueue')
                    ORDER BY created_at DESC,rowid DESC LIMIT 6)) recent_events,
             (SELECT outcome FROM email_outbox_jobs WHERE draft_id=d.id AND revision=d.revision) outcome,
             COALESCE((SELECT COALESCE(e.conversation_id,'sent:' || e.id) FROM email_messages e JOIN email_outbox_jobs o ON o.id=e.outbox_id WHERE o.draft_id=d.id),json_extract(d.reply_context_json,'$.thread_id')) thread_id,
             json_extract(d.reply_context_json,'$.inbox_id') reply_to_inbox_id,
             EXISTS(SELECT 1 FROM email_messages e JOIN email_outbox_jobs o ON o.id=e.outbox_id
                 JOIN inbox_messages i ON i.reply_to_sent_id=e.id OR (i.reply_to_sent_id IS NULL AND i.thread_id='sent:' || e.id)
                 WHERE o.draft_id=d.id AND i.account_id=e.account_id AND i.contact_id=e.contact_id AND i.message_role='correspondence' AND i.match_state IN ('thread','manual')) has_reply
             FROM mail_drafts_delivery d JOIN email_accounts a ON d.account_id=a.id
             LEFT JOIN email_draft_decisions r ON r.rowid=(
                SELECT rowid FROM email_draft_decisions WHERE draft_id=d.id AND operation='reject' ORDER BY rowid DESC LIMIT 1)
             WHERE d.id=?",
        ).bind(id).fetch_optional(&self.pool).await?.ok_or(Failure::Code("mail_not_found"))?;
        let local_files = attachments(&row)?;
        let mut attachments = local_files
            .iter()
            .map(attachment_info)
            .collect::<Result<Vec<_>>>()?;
        let ids = attachments::ids(&row)?;
        let mut db = self.pool.acquire().await?;
        let assets = attachments::select(&mut db, &ids, false).await?;
        drop(db);
        attachments.extend(assets.iter().map(asset_info));
        // Bind approval to exactly the content returned to the reading pane.
        let review_digest = if matches!(row.get::<&str, _>("state"), "pending_approval" | "approved")
            && row.get::<bool, _>("account_active") && row.get::<Option<String>, _>("cleaned_on").is_none()
        {
            Some(Snapshot {
                contact_id: row.get("contact_id"), account_id: row.get("account_id"),
                sender: row.get("email_address"), recipient: row.get("recipient"),
                subject: row.get("subject"), body: row.get("body_text"),
                attachments: local_files, assets,
                reply: reply_drafts::decode(row.get("reply_context_json"))?,
            }.digest()?)
        } else { None };
        let approval_attempt = sqlx::query("SELECT id,revision,state,outcome FROM email_approval_attempts WHERE draft_id=? ORDER BY rowid DESC LIMIT 1")
            .bind(id).map(|r: SqliteRow| mail::ApprovalAttempt { id:r.get("id"), revision:r.get("revision"), state:r.get("state"), outcome:r.get("outcome") })
            .fetch_optional(&self.pool).await?;
        let approval_attempt = approval_attempt.map(|mut attempt| {
            if attempt.state == "waiting" && !self.approval_in_progress() {
                attempt.state = "interrupted".into();
                attempt.outcome = Some("approval_interrupted".into());
            }
            attempt
        });
        let record = mail::Draft {
            review_digest,
            approval_attempt,
            rejected_revision: row.get("rejected_revision"),
            recent_events: serde_json::from_str(row.get("recent_events"))
                .map_err(|_| Failure::Code("invalid_mail_field"))?,
            rejection_reason: row.get("rejection_reason"),
            rejected_at: row.get("rejected_at"),
            account_active: row.get("account_active"),
            sender: row.get("email_address"),
            body: row.get::<Option<String>,_>("cleaned_on").map(|date|format!("本地开发信正文已于 {date} 清理")).unwrap_or_else(||row.get("body_text")),
            attachments,
            expires_at: row.get("expires_at"),
            thread_id: row.get("thread_id"),
            reply_to_inbox_id: row.get("reply_to_inbox_id"),
            has_reply: row.get("has_reply"),
            outcome: row.get("outcome"),
            row: draft_row(row),
        };
        Ok(Reply::Draft {
            record: Box::new(record),
        })
    }

    async fn save(&self, id: Option<String>, input: DraftInput, source: Source) -> Result<Reply> {
        let actor = if matches!(source, Source::Manual) {
            crate::crm::Actor::DESKTOP
        } else {
            agent_actor()
        };
        self.save_with_assets(id, input, actor, None, None).await
    }

    async fn save_with_assets(
        &self,
        id: Option<String>,
        input: DraftInput,
        actor: crate::crm::Actor<'_>,
        asset_ids: Option<Vec<String>>,
        expected_revision: Option<i64>,
    ) -> Result<Reply> {
        self.persist_draft(id, input, actor, asset_ids, expected_revision, None)
            .await
    }

    async fn persist_draft(
        &self,
        id: Option<String>,
        mut input: DraftInput,
        actor: crate::crm::Actor<'_>,
        asset_ids: Option<Vec<String>>,
        expected_revision: Option<i64>,
        reply_target: Option<&str>,
    ) -> Result<Reply> {
        let updating = id.is_some();
        let id = id.unwrap_or_else(new_id);
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        if let Some(expected) = expected_revision {
            let (revision, state): (i64, String) =
                sqlx::query_as("SELECT revision,state FROM email_drafts WHERE id=?")
                    .bind(&id)
                    .fetch_optional(&mut *tx)
                    .await?
                    .ok_or(Failure::Code("mail_not_found"))?;
            if expected != revision {
                return Err(Failure::Code("mail_revision_conflict"));
            }
            if matches!(actor.source, Source::Agent) && state != "draft" {
                return Err(Failure::Code("mail_read_only"));
            }
        }
        let context = if let Some(inbox_id) = reply_target {
            let (source, context) = reply_drafts::resolve(&mut tx, inbox_id).await?;
            input.contact_id = source.contact_id;
            input.account_id = source.account_id;
            input.recipient = source.sender;
            if input.subject.trim().is_empty() {
                input.subject = reply_drafts::subject(&source.subject);
            }
            Some(context)
        } else if updating {
            let encoded = sqlx::query_scalar::<_, Option<String>>(
                "SELECT reply_context_json FROM email_drafts WHERE id=?",
            )
            .bind(&id)
            .fetch_optional(&mut *tx)
            .await?
            .flatten();
            reply_drafts::decode(encoded)?
        } else {
            None
        };
        input.recipient = email_address(&input.recipient)?;
        if let Some(purpose) = input.business_purpose.as_deref() {
            if !purpose.is_empty() && !policy::PURPOSES.contains(&purpose) {
                return Err(Failure::Code("invalid_template_purpose"));
            }
            if updating && matches!(actor.source, Source::Agent) {
                let (source, current): (Option<String>, Option<String>) = sqlx::query_as(
                    "SELECT business_purpose_source,business_purpose FROM email_drafts WHERE id=?")
                    .bind(&id).fetch_one(&mut *tx).await?;
                if source.as_deref() == Some("manual") && current.as_deref() != Some(purpose)
                    && !(expected_revision.is_some() && actor.manages_crm(&mut tx).await?)
                {
                    return Err(Failure::Code("mail_purpose_human_confirmed"));
                }
            }
        }
        check_message(input.subject.trim(), &input.body)?;
        validate_attachments(&input.attachments)?;
        if updating {
            if let Some(context) = &context {
                reply_drafts::validate(
                    &mut tx,
                    context,
                    &input.contact_id,
                    &input.account_id,
                    &input.recipient,
                )
                .await?;
            }
        }
        check_recipient(&mut tx, &input.contact_id, &input.recipient).await?;
        let exists: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM email_accounts WHERE id=? AND archived_at IS NULL)",
        )
        .bind(&input.account_id)
        .fetch_one(&mut *tx)
        .await?;
        if !exists {
            return Err(Failure::Code("mail_not_found"));
        }
        let replace =
            asset_ids.is_some() || input.replace_attachments || !input.attachments.is_empty();
        let ids = asset_ids.unwrap_or_default();
        if !ids.is_empty() && !input.attachments.is_empty() {
            return Err(Failure::Code("invalid_attachments"));
        }
        let assets = attachments::select(&mut tx, &ids, false).await?;
        for asset in &assets {
            attachments::read_asset(self.objects()?, asset).await?;
        }
        let encoded = json!(input.attachments).to_string();
        let encoded_ids = json!(ids).to_string();
        let affected = if updating {
            sqlx::query("UPDATE email_drafts SET contact_id=?,account_id=?,recipient=?,subject=?,body_text=?,attachments_json=CASE WHEN ? THEN ? ELSE attachments_json END,
                asset_ids_json=CASE WHEN ? THEN ? ELSE asset_ids_json END,
                business_purpose=CASE WHEN ? IS NULL THEN business_purpose ELSE nullif(?,'') END,
                business_purpose_source=CASE WHEN ? IS NULL THEN business_purpose_source
                  WHEN business_purpose_source='manual' AND business_purpose IS nullif(?,'') THEN business_purpose_source ELSE ? END,
                revision=revision+1,state='draft',updated_at=unixepoch() WHERE id=? AND trashed_at IS NULL AND state IN ('draft','pending_approval','approved')")
                .bind(input.contact_id).bind(input.account_id).bind(input.recipient).bind(input.subject.trim()).bind(input.body)
                .bind(replace).bind(encoded).bind(replace).bind(encoded_ids)
                .bind(&input.business_purpose).bind(&input.business_purpose).bind(&input.business_purpose).bind(&input.business_purpose).bind(actor.source.as_str())
                .bind(&id).execute(&mut *tx).await?.rows_affected()
        } else {
            let context = context
                .as_ref()
                .map(serde_json::to_string)
                .transpose()
                .map_err(|_| Failure::Code("mail_reply_context_changed"))?;
            sqlx::query("INSERT INTO email_drafts(id,contact_id,account_id,recipient,subject,body_text,attachments_json,source,asset_ids_json,reply_context_json,business_purpose,business_purpose_source) VALUES (?,?,?,?,?,?,?,?,?,?,nullif(?,''),?)")
                .bind(&id).bind(input.contact_id).bind(input.account_id).bind(input.recipient).bind(input.subject.trim()).bind(input.body)
                .bind(encoded).bind(actor.source.as_str()).bind(encoded_ids).bind(context).bind(&input.business_purpose)
                .bind(input.business_purpose.as_ref().map(|_| actor.source.as_str())).execute(&mut *tx).await?.rows_affected()
        };
        if affected != 1 {
            return Err(Failure::Code("mail_read_only"));
        }
        audit_as(
            &mut tx,
            actor.source,
            actor.id,
            "email_draft",
            &id,
            if updating { "edit" } else { "create" },
            actor.agent_run_id,
        )
        .await?;
        tx.commit().await?;
        Ok(Reply::Saved { id })
    }

    async fn request_approval(
        &self,
        id: &str,
        expected: Option<mail::DraftVersion>,
        actor: crate::crm::Actor<'_>,
    ) -> Result<Reply> {
        let mut tx = self.pool.begin().await?;
        let (state, subject, body, revision, epoch): (String, String, String, i64, String) = sqlx::query_as(
            "SELECT d.state,d.subject,d.body_text,d.revision,(SELECT epoch FROM app_change_epoch WHERE singleton=1) FROM email_drafts d JOIN email_accounts a ON a.id=d.account_id WHERE d.id=? AND d.trashed_at IS NULL AND a.archived_at IS NULL")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or(Failure::Code("mail_not_found"))?;
        if expected.is_some_and(|seen| seen.revision != revision || seen.data_epoch != epoch) {
            return Err(Failure::Code("mail_revision_conflict"));
        }
        if matches!(state.as_str(), "draft" | "pending_approval" | "approved") {
            templates::ensure_resolved(&subject, &body)?;
        }
        match state.as_str() {
            "draft" => {
                sqlx::query("UPDATE email_drafts SET state='pending_approval',updated_at=unixepoch() WHERE id=?")
                    .bind(id).execute(&mut *tx).await?;
                audit_as(
                    &mut tx,
                    actor.source,
                    actor.id,
                    "email_draft",
                    id,
                    "request_approval",
                    None,
                )
                .await?;
            }
            "pending_approval" | "approved" => {}
            _ => return Err(Failure::Code("mail_read_only")),
        }
        tx.commit().await?;
        Ok(Reply::Saved { id: id.to_owned() })
    }
}

fn agent_actor() -> crate::crm::Actor<'static> {
    crate::crm::Actor {
        source: Source::Agent,
        id: "mcp",
        agent_run_id: None,
    }
}

fn response(result: Result<Reply>) -> Response {
    match result {
        Err(Failure::Crm(error)) => crate::crm::response(Err(error)),
        Ok(data) => Response::Mail {
            data: Box::new(data),
        },
        Err(error) => Response::Error {
            code: error.code().into(),
            detail: None,
        },
    }
}

fn new_id() -> String {
    Uuid::new_v4().to_string()
}

// Only scoped to an authenticated local MCP management call, never to desktop
// requests or spawned background work. Reused account/policy helpers audit here.
tokio::task_local! {
    static MANAGEMENT_REQUEST: Option<String>;
}

async fn audit(
    db: &mut SqliteConnection,
    source: Source,
    entity: &str,
    id: &str,
    action: &str,
) -> Result<()> {
    if let Ok(request) = MANAGEMENT_REQUEST.try_with(Clone::clone) {
        return audit_as(db, Source::Agent, ftw_ipc::agent::LOCAL_AGENT_ID, entity,
                        id, action, request.as_deref()).await;
    }
    let actor = match source {
        Source::Manual => "desktop-user",
        Source::Agent => "mcp",
    };
    audit_as(db, source, actor, entity, id, action, None).await
}

async fn audit_as(
    db: &mut SqliteConnection,
    source: Source,
    actor: &str,
    entity: &str,
    id: &str,
    action: &str,
    task_id: Option<&str>,
) -> Result<()> {
    sqlx::query("INSERT INTO audit_logs(id,actor_id,source,entity,entity_id,operation,task_id) VALUES (?,?,?,?,?,?,?)")
        .bind(new_id()).bind(actor).bind(source.as_str()).bind(entity).bind(id).bind(action)
        .bind(task_id)
        .execute(db).await?;
    Ok(())
}

fn check_text(value: &str, max: usize) -> Result<()> {
    if value.trim().is_empty() || value.len() > max || value.chars().any(char::is_control) {
        return Err(Failure::Code("invalid_mail_field"));
    }
    Ok(())
}

fn check_message(subject: &str, body: &str) -> Result<()> {
    check_text(subject, 360)?;
    if body.trim().is_empty() || body.len() > 12_000 || body.contains('\0') {
        return Err(Failure::Code("invalid_mail_body"));
    }
    Ok(())
}

fn email_address(value: &str) -> Result<String> {
    check_text(value, 254)?;
    let address: lettre::Address = value
        .trim()
        .parse()
        .map_err(|_| Failure::Code("invalid_mail_address"))?;
    Ok(address.to_string())
}

fn hostname(value: &str) -> Result<String> {
    check_text(value, 253)?;
    match url::Host::parse(value.trim()) {
        Ok(url::Host::Domain(host))
            if host
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'.')
                && host.contains('.') =>
        {
            Ok(host.trim_end_matches('.').to_ascii_lowercase())
        }
        _ => Err(Failure::Code("invalid_smtp_host_or_domain")),
    }
}

fn protect_password(password: &str) -> Result<Vec<u8>> {
    if password.is_empty() || password.len() > 4096 || password.contains('\0') {
        return Err(Failure::Code("invalid_mail_password"));
    }
    credentials::protect(password).map_err(|_| Failure::Code("credential_unavailable"))
}

fn draft_row(row: SqliteRow) -> mail::DraftRow {
    mail::DraftRow {
        handled_at: row.get("handled_at"),
        handling_revision: row.get("handling_revision"),
        bounced: row.get("bounced"),
        bounce_message_id: row.get("bounce_message_id"),
        bounce_status: row.get("bounce_status"),
        bounce_reason: row.get("bounce_reason"),
        bounce_origin: row.get("bounce_origin"),
        submission_source: row.get("submission_source"),
        data_epoch: row.get("data_epoch"),
        trashed_at: row.get("trashed_at"),
        manual_review_required: row.get("manual_review_required"),
        approval_expired: row.get("approval_expired"),
        purpose: row.get("purpose"),
        business_purpose: row.get("effective_business_purpose"),
        business_purpose_revision: row.get("business_purpose_revision"),
        business_purpose_source: row.get("effective_purpose_source"),
        job_id: row.get("job_id"),
        task_id: row.get("task_id"),
        agent_name: row.get("agent_name"),
        id: row.get("id"),
        contact_id: row.get("contact_id"),
        account_id: row.get("account_id"),
        recipient: row.get("recipient"),
        subject: row.get("subject"),
        state: row.get("state"),
        revision: row.get("revision"),
        source: row.get("source"),
        updated_at: row.get("updated_at"),
    }
}

fn attachments(row: &SqliteRow) -> Result<Vec<mail::Attachment>> {
    serde_json::from_str(row.get("attachments_json"))
        .map_err(|_| Failure::Code("invalid_attachments"))
}

fn attachment_bytes(attachment: &mail::Attachment) -> Result<Vec<u8>> {
    STANDARD
        .decode(&attachment.content_base64)
        .map_err(|_| Failure::Code("invalid_attachments"))
}

fn attachment_info(attachment: &mail::Attachment) -> Result<mail::AttachmentInfo> {
    let bytes = attachment_bytes(attachment)?;
    Ok(mail::AttachmentInfo {
        asset_id: None,
        filename: attachment.filename.clone(),
        size: bytes.len(),
        sha256: format!("{:x}", Sha256::digest(bytes)),
    })
}

fn asset_info(asset: &mail::Asset) -> mail::AttachmentInfo {
    mail::AttachmentInfo {
        asset_id: Some(asset.id.clone()),
        filename: asset.filename.clone(),
        size: asset.size as usize,
        sha256: asset.sha256.clone(),
    }
}

fn validate_attachments(attachments: &[mail::Attachment]) -> Result<()> {
    let mut total = 0;
    if attachments.len() > 4 {
        return Err(Failure::Code("attachment_limit"));
    }
    for attachment in attachments {
        check_text(&attachment.filename, 180)?;
        if attachment.filename.contains(['/', '\\']) {
            return Err(Failure::Code("invalid_attachments"));
        }
        total += attachment_bytes(attachment)?.len();
        if total > 384 * 1024 {
            return Err(Failure::Code("attachment_limit"));
        }
    }
    Ok(())
}

async fn snapshot(db: &mut SqliteConnection, id: &str) -> Result<(Snapshot, i64, String)> {
    let row = sqlx::query("SELECT d.*,a.email_address FROM email_drafts d JOIN email_accounts a ON d.account_id=a.id WHERE d.id=? AND d.trashed_at IS NULL AND a.archived_at IS NULL")
        .bind(id).fetch_optional(&mut *db).await?.ok_or(Failure::Code("mail_not_found"))?;
    let reply = reply_drafts::decode(row.get("reply_context_json"))?;
    if let Some(context) = &reply {
        reply_drafts::validate(
            db,
            context,
            row.get("contact_id"),
            row.get("account_id"),
            row.get("recipient"),
        )
        .await?;
    }
    Ok((
        Snapshot {
            contact_id: row.get("contact_id"),
            account_id: row.get("account_id"),
            sender: row.get("email_address"),
            recipient: row.get("recipient"),
            subject: row.get("subject"),
            body: row.get("body_text"),
            attachments: attachments(&row)?,
            assets: attachments::select(db, &attachments::ids(&row)?, false).await?,
            reply,
        },
        row.get("revision"),
        row.get("state"),
    ))
}

async fn check_recipient(db: &mut SqliteConnection, contact: &str, recipient: &str) -> Result<()> {
    let normalized = recipient.to_ascii_lowercase();
    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(
        SELECT 1 FROM contacts c JOIN contact_methods m ON m.contact_id=c.id
        WHERE c.id=? AND c.archived_at IS NULL AND m.kind='email' AND m.normalized=?
    )",
    )
    .bind(contact)
    .bind(&normalized)
    .fetch_one(&mut *db)
    .await?;
    if !exists {
        return Err(Failure::Code("recipient_not_on_contact"));
    }
    Ok(())
}

async fn block_address(db: &mut SqliteConnection, normalized: &str) -> Result<()> {
    sqlx::query("INSERT OR IGNORE INTO suppression_list(normalized) VALUES (?)")
        .bind(normalized).execute(&mut *db).await?;
    audit(db, Source::Manual, "suppression", normalized, "block").await
}

async fn check_suppression(db: &mut SqliteConnection, recipient: &str) -> Result<()> {
    let normalized = recipient.to_ascii_lowercase();
    let domain = normalized
        .split_once('@')
        .map(|(_, domain)| domain)
        .ok_or(Failure::Code("invalid_mail_address"))?;
    let suppressed: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM suppression_list WHERE normalized IN (?,?))",
    )
    .bind(&normalized)
    .bind(domain)
    .fetch_one(&mut *db)
    .await?;
    if suppressed {
        return Err(Failure::Code("recipient_suppressed"));
    }
    if sqlx::query_scalar::<_,bool>("SELECT EXISTS(SELECT 1 FROM ops_invalid_addresses WHERE normalized=?)").bind(&normalized).fetch_one(db).await? {
        return Err(Failure::Code("recipient_invalid_address"));
    }
    Ok(())
}

async fn account(db: &mut SqliteConnection, id: &str) -> Result<AccountRow> {
    sqlx::query_as(
        "SELECT a.email_address,a.smtp_host,a.smtp_port,a.smtp_security,a.smtp_username,s.protected,a.daily_limit
        FROM email_accounts a JOIN local_secrets s ON s.id=a.secret_ref WHERE a.id=? AND a.archived_at IS NULL",
    )
    .bind(id)
    .fetch_optional(db)
    .await?
    .ok_or(Failure::Code("mail_not_found"))
}
