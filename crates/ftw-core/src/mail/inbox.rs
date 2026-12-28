pub(super) mod store;
pub(crate) use store::NEEDS_REVIEW;
#[cfg(test)]
mod tests;
#[cfg(test)]
mod discovery_tests;
mod transport;
pub(super) mod discovery;
mod sent;
mod sent_evidence;
mod bounce;
pub(super) use sent::external_history;

use super::{audit, check_text, hostname, new_id, protect_password, Failure, MailService, Result};
use ftw_ipc::{
    crm::Source,
    inbox::{self, AgentCommand, Command, Result as Reply},
    Response,
};
use sqlx::{FromRow, Row, SqlitePool};
use std::time::Duration;

const FOLDER: &str = "INBOX";

#[derive(FromRow)]
struct Settings {
    host: String,
    port: i64,
    username: String,
    protected: Vec<u8>,
}

impl MailService {
    pub(super) async fn classify_inbox_for_agent(
        &self,
        actor: crate::crm::Actor<'_>,
        request_id: String,
        targets: Vec<inbox::HandlingTarget>,
        non_customer: bool,
    ) -> Response {
        let operation = "classify_inbox_messages";
        if let Err(existing) = crate::agent::claim_for(
            &self.pool, operation, &request_id, &(&targets, non_customer), Some(actor.id),
        ).await {
            return existing;
        }
        let reply = response(store::classify(
            &self.pool,
            crate::crm::Actor { agent_run_id: Some(&request_id), ..actor },
            targets,
            non_customer,
        ).await);
        crate::agent::finish_for(&self.pool, operation, &request_id, reply, Some(actor.id)).await
    }

    pub(crate) fn start_reference_backfill(&self) -> tokio::task::JoinHandle<()> {
        let service = self.clone();
        tokio::spawn(async move {
            let mut references_done = false;
            let mut dates_done = false;
            loop {
                if !references_done {
                    match reference_backfill_batch(&service.pool).await {
                        Ok(more) => references_done = !more,
                        Err(error) => {
                            service.diagnostic_event("mail_reference_backfill", error.code(), None);
                            break;
                        }
                    }
                }
                if !dates_done {
                    match external_date_backfill_batch(&service.pool).await {
                        Ok(more) => dates_done = !more,
                        Err(error) => {
                            service.diagnostic_event("mail_date_backfill", error.code(), None);
                            break;
                        }
                    }
                }
                if references_done && dates_done { break; }
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
        })
    }

    pub async fn inbox(&self, command: Command) -> Response {
        response(self.inbox_as(command, crate::crm::Actor::DESKTOP).await)
    }

    pub(super) async fn inbox_as(&self, command: Command, actor: crate::crm::Actor<'_>) -> Result<Reply> {
        match command {
            Command::ListSentFolders { account_id } => self.sent_folders(&account_id).await,
            Command::ConfigureSent { account_id, folder, history_days } => self.configure_sent(&account_id, &folder, history_days).await,
            Command::SyncSent { account_id } => self.start_sent_sync(account_id).await,
            Command::SentStatus { account_id } => self.sent_status(account_id.as_deref()).await,
            Command::ListExternalSent { account_id, offset } => sent::list(&self.pool, &account_id, offset).await,
            Command::ExternalSentDetail { id } => {
                let mut detail = sent::detail(&self.pool, &id).await?;
                if let Reply::ExternalSent { record } = &mut detail {
                    if let Some((_, state)) = self.sent_download.lock().await.as_ref().filter(|(key, _)| key == &id) {
                        record.download_status = Some(state.clone());
                    }
                }
                Ok(detail)
            }
            Command::LoadSentEvidence { account_id, ids } => self.load_sent_evidence(&account_id, ids, actor).await,
            Command::SetExternalOrigin { id, epoch, revision, origin, note } =>
                sent_evidence::set_origin(&self.pool, id, epoch, revision, origin, note, actor).await,
            Command::StartExternalDownload { id } => self.start_external_download(id, actor).await,
            Command::DownloadExternalSent { id } => {
                let _guard = self.imap.try_lock().map_err(|_| Failure::Code("imap_busy"))?;
                self.download_external_sent(&id, actor, 8).await
            }
            Command::ReadExternalSentBody { id, offset } => self.external_sent_body(&id,offset).await,
            Command::ExportExternalSent { id, destination } => self.export_external_sent(&id,&destination).await,
            Command::SetExternalPurpose { target, purpose, contact_id, conflict_resolution } => sent::set_purpose(&self.pool,target,purpose,contact_id,conflict_resolution.as_deref()).await,
            Command::DiscoveryDetail { id } => discovery::detail(&self.pool,&id).await,
            Command::ResolveDiscovery { target, resolution } => Box::pin(discovery::resolve(&self.pool,target,resolution)).await,
            Command::DownloadFull { id } => self.download_full(id).await,
            Command::ReadBody { id, offset } => self.read_inbox_body(&id, offset).await,
            Command::SaveAttachment {
                id,
                index,
                destination,
            } => self.save_inbox_attachment(&id, index, &destination).await,
            Command::Accounts => self.imap_accounts().await,
            Command::ReplyUpdates { after } => self.reply_updates(after).await,
            Command::Configure {
                account_id,
                host,
                port,
                username,
                password,
            } => {
                self.configure_imap(account_id, host, port, username, password)
                    .await
            }
            Command::Test { account_id } => self.test_imap(&account_id).await,
            Command::Sync { account_id } => self.start_sync(account_id).await,
            Command::List {
                account_id,
                contact_id,
                unmatched,
                offset,
                keyword,
                filter,
            } => {
                if matches!(filter, inbox::InboxFilter::Discovery) {
                    discovery::queue(&self.pool, account_id.as_deref(),offset,None,contact_id.as_deref(),keyword.as_deref(),false).await
                } else {
                    store::list(&self.pool, account_id, contact_id, unmatched, offset, keyword, filter).await
                }
            }
            Command::ReviewCandidates { id } => store::review_candidates(&self.pool, &id).await,
            Command::Classify {
                targets,
                non_customer,
            } => {
                store::classify(
                    &self.pool,
                    actor,
                    targets,
                    non_customer,
                )
                .await
            }
            Command::ReviewLink {
                id,
                contact_id,
                expected_contact,
                expected_match,
                expected_handling_revision,
            } => {
                store::review_link(
                    &self.pool,
                    &id,
                    &contact_id,
                    expected_contact,
                    expected_match,
                    expected_handling_revision,
                    actor,
                )
                .await
            }
            Command::Get { id } => store::get(&self.pool, &id).await,
            Command::Thread { id, offset } => store::thread(&self.pool, &id, offset).await,
            Command::Link { id, contact_id, expected_handling_revision } => store::link_checked(&self.pool, &id, &contact_id, expected_handling_revision).await,
        }
    }

    async fn agent_inbox(&self, command: AgentCommand, actor: &str) -> Response {
        let result = match command {
            AgentCommand::DiscoveryDetail { id } => discovery::detail(&self.pool,&id).await,
            AgentCommand::DiscoveryQueue { account_id, offset, after, contact_id, keyword, include_linked } => discovery::queue(&self.pool,account_id.as_deref(),offset,after,contact_id.as_deref(),keyword.as_deref(),include_linked).await,
            AgentCommand::SubmitDiscovery { input } => {
                let identity = crate::crm::Actor { source: Source::Agent, id: actor, agent_run_id: None };
                Box::pin(discovery::submit(&self.pool,*input,identity)).await
            }
            AgentCommand::SyncSent { account_id } => self.start_sent_sync(account_id).await,
            AgentCommand::SentStatus { account_id } => self.sent_status(account_id.as_deref()).await,
            AgentCommand::SyncStatus { account_id } => {
                self.sync_status(account_id.as_deref()).await
            }
            AgentCommand::DownloadFull { id } => self.download_full(id).await,
            AgentCommand::ReadBody { id, offset } => self.read_inbox_body(&id, offset).await,
            AgentCommand::Sync { account_id } => self.start_sync(account_id).await,
            AgentCommand::List {
                contact_id,
                offset,
                account_id,
                keyword,
                filter,
            } => {
                if matches!(filter, inbox::InboxFilter::Discovery) {
                    discovery::queue(&self.pool, account_id.as_deref(),offset,None,contact_id.as_deref(),keyword.as_deref(),false).await
                } else {
                    store::list(&self.pool, account_id, contact_id, false, offset, keyword, filter).await
                }
            }
            AgentCommand::Thread { id, offset } => store::thread(&self.pool, &id, offset).await,
        };
        response(result)
    }

    pub async fn inbox_session(&self, token: &str, command: AgentCommand) -> Response {
        match self.session_actor(token).await {
            Ok(actor) => self.agent_inbox(command, &actor).await,
            Err(error) => response(Err(error)),
        }
    }

    pub async fn local_agent_inbox(&self, command: AgentCommand) -> Response {
        match self.identity_actor(super::policy::AgentIdentity::Local).await {
            Ok(actor) => self.agent_inbox(command, &actor).await,
            Err(error) => response(Err(error)),
        }
    }

    async fn configure_imap(
        &self,
        id: String,
        host: String,
        port: u16,
        username: String,
        password: ftw_ipc::mail::Secret,
    ) -> Result<Reply> {
        let _lock = self
            .imap
            .try_lock()
            .map_err(|_| Failure::Code("imap_busy"))?;
        check_text(&username, 320)?;
        let host = hostname(&host)?;
        if port == 0 {
            return Err(Failure::Code("imap_configuration_invalid"));
        }
        let protected = protect_password(&password.0)?;
        let mut tx = self.pool.begin().await?;
        let registered: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM email_accounts WHERE id=? AND archived_at IS NULL)",
        )
        .bind(&id)
        .fetch_one(&mut *tx)
        .await?;
        if !registered {
            return Err(Failure::Code("mail_not_found"));
        }
        let old: Option<(String, String, String)> =
            sqlx::query_as("SELECT secret_ref,host,username FROM imap_accounts WHERE account_id=?")
                .bind(&id)
                .fetch_optional(&mut *tx)
                .await?;
        let secret = old.as_ref().map_or_else(new_id, |row| row.0.clone());
        sqlx::query("INSERT INTO local_secrets(id,protected) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET protected=excluded.protected")
            .bind(&secret).bind(protected).execute(&mut *tx).await?;
        sqlx::query("INSERT INTO imap_accounts(account_id,host,port,username,secret_ref) VALUES (?,?,?,?,?)
          ON CONFLICT(account_id) DO UPDATE SET host=excluded.host,port=excluded.port,username=excluded.username,updated_at=unixepoch()")
            .bind(&id).bind(&host).bind(i64::from(port)).bind(username.trim()).bind(secret).execute(&mut *tx).await?;
        if old.is_some_and(|(_, previous_host, previous_username)| {
            previous_host != host || previous_username != username.trim()
        }) {
            sqlx::query("DELETE FROM imap_sync_state WHERE account_id=?")
                .bind(&id)
                .execute(&mut *tx)
                .await?;
            sqlx::query("DELETE FROM imap_sent_settings WHERE account_id=?")
                .bind(&id).execute(&mut *tx).await?;
            sqlx::query("DELETE FROM external_sent_locations WHERE sent_id IN (SELECT id FROM external_sent_messages WHERE account_id=?)")
                .bind(&id).execute(&mut *tx).await?;
            sqlx::query("DELETE FROM inbox_locations WHERE account_id=?")
                .bind(&id)
                .execute(&mut *tx)
                .await?;
        }
        audit(
            &mut tx,
            Source::Manual,
            "email_account",
            &id,
            "configure_imap",
        )
        .await?;
        tx.commit().await?;
        Ok(Reply::Saved { id })
    }

    async fn imap_accounts(&self) -> Result<Reply> {
        let rows = sqlx::query("SELECT a.id,a.display_name,a.email_address,i.host,i.port,i.username,s.last_sync,s.outcome
          FROM email_accounts a LEFT JOIN imap_accounts i ON i.account_id=a.id
          LEFT JOIN imap_sync_state s ON s.account_id=a.id AND s.folder='INBOX' WHERE a.archived_at IS NULL ORDER BY a.display_name,a.id")
            .map(|r: sqlx::sqlite::SqliteRow| inbox::Account {
                account_id: r.get("id"), display_name: r.get("display_name"), email_address: r.get("email_address"),
                host: r.get("host"), port: r.get::<Option<i64>, _>("port").map(|v| v as u16),
                username: r.get("username"), last_sync: r.get("last_sync"), outcome: r.get("outcome"),
            }).fetch_all(&self.pool).await?;
        Ok(Reply::Accounts { rows })
    }

    async fn reply_updates(&self, after: Option<i64>) -> Result<Reply> {
        let (cursor, count): (i64, i64) = sqlx::query_as(
            "SELECT COALESCE(MAX(a.rowid),0), COUNT(*) FILTER(WHERE ?1 IS NOT NULL AND a.rowid>?1
             AND a.event_type='email_received' AND i.message_role='correspondence'
             AND i.match_state IN ('thread','manual') AND (i.reply_to_sent_id IS NOT NULL OR EXISTS(
               SELECT 1 FROM email_messages e WHERE e.contact_id=i.contact_id AND e.account_id=i.account_id
               AND COALESCE(e.conversation_id,'sent:' || e.id)=i.thread_id)))
             FROM activities a LEFT JOIN inbox_messages i ON i.id=a.related_message_id",
        )
        .bind(after)
        .fetch_one(&self.pool)
        .await?;
        Ok(Reply::ReplyUpdates { cursor, count })
    }

    async fn sync_status(&self, account_id: Option<&str>) -> Result<Reply> {
        let rows = sqlx::query(
            "SELECT a.id,i.account_id IS NOT NULL configured,s.last_sync,s.outcome
             FROM email_accounts a LEFT JOIN imap_accounts i ON i.account_id=a.id
             LEFT JOIN imap_sync_state s ON s.account_id=a.id AND s.folder='INBOX'
             WHERE a.archived_at IS NULL AND (?1 IS NULL OR a.id=?1) ORDER BY a.display_name,a.id",
        )
        .bind(account_id)
        .map(|r: sqlx::sqlite::SqliteRow| {
            let configured: bool = r.get("configured");
            let outcome: Option<String> = r.get("outcome");
            let last_sync: Option<i64> = r.get("last_sync");
            inbox::SyncStatus {
                account_id: r.get("id"),
                configured,
                complete: configured && last_sync.is_some() && outcome.as_deref() == Some("ok"),
                last_sync,
                outcome,
            }
        })
        .fetch_all(&self.pool)
        .await?;
        Ok(Reply::SyncStatus { rows })
    }

    async fn settings(&self, id: &str) -> Result<Settings> {
        sqlx::query_as("SELECT i.host,i.port,i.username,s.protected FROM imap_accounts i JOIN local_secrets s ON s.id=i.secret_ref JOIN email_accounts a ON a.id=i.account_id WHERE i.account_id=? AND a.archived_at IS NULL")
            .bind(id).fetch_optional(&self.pool).await?.ok_or(Failure::Code("imap_not_configured"))
    }

    async fn test_imap(&self, id: &str) -> Result<Reply> {
        let settings = self.settings(id).await?;
        let outcome = tokio::time::timeout(Duration::from_secs(7), async {
            let mut session = transport::connect(&settings).await?;
            session
                .examine(FOLDER)
                .await
                .map_err(|_| Failure::Code("imap_inbox_unavailable"))?;
            Ok::<_, Failure>(Reply::ConnectionVerified)
        })
        .await;
        outcome.unwrap_or(Err(Failure::Code("imap_timeout")))
    }

    async fn download_full(&self, id: String) -> Result<Reply> {
        let guard = self
            .imap
            .clone()
            .try_lock_owned()
            .map_err(|_| Failure::Code("imap_busy"))?;
        let available: bool =
            sqlx::query_scalar("SELECT body_complete FROM inbox_messages WHERE id=?")
                .bind(&id)
                .fetch_optional(&self.pool)
                .await?
                .ok_or(Failure::Code("mail_not_found"))?;
        if available {
            return Ok(Reply::Saved { id });
        }
        let (account, validity, uid): (String, u32, u32) = sqlx::query_as(
            "SELECT l.account_id,l.uid_validity,l.uid FROM inbox_locations l JOIN imap_sync_state s
                ON s.account_id=l.account_id AND s.folder=l.folder AND s.uid_validity=l.uid_validity
             WHERE l.message_id=? AND l.folder='INBOX' ORDER BY l.uid DESC LIMIT 1",
        )
        .bind(&id)
        .fetch_optional(&self.pool)
        .await?
        .ok_or(Failure::Code("imap_uid_changed"))?;
        let settings = self.settings(&account).await?;
        let root = self.objects()?.to_owned();
        sqlx::query("UPDATE inbox_messages SET download_outcome='running' WHERE id=?")
            .bind(&id)
            .execute(&self.pool)
            .await?;
        let service = self.clone();
        let expected = id.clone();
        tokio::spawn(async move {
            let _guard = guard;
            let result = async {
                let raw = tokio::time::timeout(
                    Duration::from_secs(90),
                    transport::full_message(&settings, validity, uid),
                )
                .await
                .unwrap_or(Err(Failure::Code("imap_timeout")))?;
                store::complete(&service.pool, &root, &expected, &raw).await
            }
            .await;
            if let Err(error) = result {
                service.diagnostic_event("imap_download", error.code(), None);
                let _ = sqlx::query("UPDATE inbox_messages SET download_outcome=? WHERE id=?")
                    .bind(error.code())
                    .bind(expected)
                    .execute(&service.pool)
                    .await;
            }
        });
        Ok(Reply::Saved { id })
    }

    async fn read_inbox_body(&self, id: &str, offset: u32) -> Result<Reply> {
        let raw = store::full_bytes(&self.pool, self.objects()?, id).await?;
        store::body_page(&raw, offset)
    }

    async fn save_inbox_attachment(
        &self,
        id: &str,
        index: u16,
        destination: &str,
    ) -> Result<Reply> {
        let attachment = self.inbox_attachment_bytes(id, index).await?;
        super::attachments::write_new(destination, &attachment).await?;
        Ok(Reply::Saved { id: id.to_owned() })
    }

    pub(super) async fn inbox_attachment_bytes(&self, id: &str, index: u16) -> Result<Vec<u8>> {
        let raw = store::full_bytes(&self.pool, self.objects()?, id).await?;
        store::inbound_attachment(&raw, index)
    }

    pub(super) async fn suggest_reply_link(
        &self,
        actor: &str,
        id: &str,
        contact: &str,
    ) -> Result<Reply> {
        store::suggest_link(&self.pool, actor, id, contact).await
    }

    pub(super) async fn confirm_reply_link(
        &self,
        actor: crate::crm::Actor<'_>,
        id: &str,
        contact: &str,
        expected_contact: Option<String>,
        expected_match: String,
        expected_handling_revision: Option<i64>,
    ) -> Response {
        response(
            store::review_link(
                &self.pool,
                id,
                contact,
                expected_contact,
                expected_match,
                expected_handling_revision,
                actor,
            )
            .await,
        )
    }

    async fn start_sync(&self, account_id: String) -> Result<Reply> {
        let guard = self
            .imap
            .clone()
            .try_lock_owned()
            .map_err(|_| Failure::Code("imap_busy"))?;
        let settings = self.settings(&account_id).await?;
        let needed: bool = sqlx::query_scalar("SELECT NOT EXISTS(SELECT 1 FROM imap_sync_state WHERE account_id=? AND folder=? AND last_sync>=unixepoch()-3)")
            .bind(&account_id).bind(FOLDER).fetch_one(&self.pool).await?;
        if !needed {
            return Err(Failure::Code("imap_recent_sync"));
        }
        sqlx::query("INSERT INTO imap_sync_state(account_id,folder,uid_validity,last_uid,outcome) VALUES (?,?,0,0,'running')
            ON CONFLICT(account_id,folder) DO UPDATE SET outcome='running'")
            .bind(&account_id).bind(FOLDER).execute(&self.pool).await?;
        let service = self.clone();
        let id = account_id.clone();
        tokio::spawn(async move {
            let _guard = guard;
            let report = match tokio::time::timeout(
                Duration::from_secs(45),
                transport::synchronize(&service.pool, &id, &settings),
            )
            .await
            {
                Ok(Ok(true)) => "more_available",
                Ok(Ok(false)) => "ok",
                Ok(Err(ref error)) => error.code(),
                Err(_) => "imap_timeout",
            };
            let saved = sqlx::query("UPDATE imap_sync_state SET last_sync=unixepoch(),outcome=? WHERE account_id=? AND folder=?")
                .bind(report).bind(id).bind(FOLDER).execute(&service.pool).await;
            service.diagnostic_event("imap_sync", report, None);
            if saved.is_err() {
                service.diagnostic_event("imap_sync", "database_unavailable", None);
            }
        });
        Ok(Reply::SyncStarted { account_id })
    }
}

async fn reference_backfill_batch(pool: &SqlitePool) -> Result<bool> {
    let last: i64 = sqlx::query_scalar("SELECT last_rowid FROM inbox_reference_backfill WHERE singleton=1")
        .fetch_one(pool).await?;
    let rows: Vec<(i64, String, Vec<u8>)> = sqlx::query_as(
        "SELECT rowid,id,raw FROM inbox_messages WHERE rowid>? ORDER BY rowid LIMIT 16",
    ).bind(last).fetch_all(pool).await?;
    let Some(next) = rows.last().map(|row| row.0) else { return Ok(false) };
    let parsed: Vec<_> = rows.into_iter().map(|(_, id, raw)| (id, store::parse(&raw, true).reply_ids)).collect();
    let mut db = pool.begin_with("BEGIN IMMEDIATE").await?;
    for (id, refs) in &parsed {
        store::references(&mut db, id, refs).await?;
    }
    sqlx::query("UPDATE inbox_reference_backfill SET last_rowid=? WHERE singleton=1")
        .bind(next).execute(&mut *db).await?;
    let query = format!("SELECT EXISTS(SELECT 1 FROM inbox_messages i WHERE i.rowid>? AND i.rowid<=? AND {})", store::NEEDS_REVIEW);
    if sqlx::query_scalar::<_, bool>(&query).bind(last).bind(next).fetch_one(&mut *db).await? {
        sqlx::query("UPDATE app_change_counters SET revision=revision+1 WHERE domain='mail'")
            .execute(&mut *db).await?;
    }
    db.commit().await?;
    Ok(true)
}

async fn external_date_backfill_batch(pool: &SqlitePool) -> Result<bool> {
    let last: i64 = sqlx::query_scalar("SELECT last_rowid FROM external_date_backfill WHERE singleton=1")
        .fetch_one(pool).await?;
    let rows: Vec<(i64, String, Vec<u8>)> = sqlx::query_as(
        "SELECT rowid,id,raw_header FROM external_sent_messages WHERE rowid>? ORDER BY rowid LIMIT 16",
    ).bind(last).fetch_all(pool).await?;
    let Some(next) = rows.last().map(|row| row.0) else { return Ok(false) };
    let parsed: Vec<_> = rows.into_iter().filter_map(|(_, id, raw)| sent::header_date(&raw).map(|date| (id,date))).collect();
    let mut db = pool.begin_with("BEGIN IMMEDIATE").await?;
    let mut changed = false;
    for (id, date) in parsed {
        changed |= sqlx::query("UPDATE external_sent_messages SET header_sent_at=? WHERE id=? AND header_sent_at IS NULL")
            .bind(date).bind(id).execute(&mut *db).await?.rows_affected() > 0;
    }
    sqlx::query("UPDATE external_date_backfill SET last_rowid=? WHERE singleton=1")
        .bind(next).execute(&mut *db).await?;
    if changed {
        sqlx::query("UPDATE app_change_counters SET revision=revision+1 WHERE domain='mail'")
            .execute(&mut *db).await?;
    }
    db.commit().await?;
    Ok(true)
}

pub(super) fn response(result: Result<Reply>) -> Response {
    match result {
        Ok(data) => Response::Inbox {
            data: Box::new(data),
        },
        Err(error) => Response::Error {
            code: error.code().into(),
            detail: None,
        },
    }
}
