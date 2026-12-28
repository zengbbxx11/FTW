use super::{discovery, transport, Failure, MailService, Result, Settings};
use ftw_ipc::{
    crm::Source,
    inbox::{
        ExternalPurpose, ExternalRecipient, ExternalSent, ExternalTarget, Result as Reply,
        SentFolder, SentStatus,
    },
};
use futures_util::{StreamExt, TryStreamExt};
use mail_parser::MessageParser;
use sha2::{Digest, Sha256};
use sqlx::{FromRow, Row, SqliteConnection, SqlitePool};
use std::{collections::BTreeSet, time::Duration};

const BATCH: usize = 25;
const HEADER_LIMIT: usize = 65536;

#[derive(FromRow)]
pub(super) struct Cursor {
    pub(super) folder: String,
    pub(super) coverage_start: i64,
    pub(super) uid_validity: i64,
    pub(super) last_uid: i64,
}

impl MailService {
    pub(super) async fn sent_folders(&self, account: &str) -> Result<Reply> {
        let settings = self.settings(account).await?;
        let folders = tokio::time::timeout(Duration::from_secs(12), async {
            let mut session = transport::connect(&settings).await?;
            let mut rows = Vec::new();
            {
                let mut names = session
                    .list(None, Some("*"))
                    .await
                    .map_err(|_| Failure::Code("imap_folder_list_failed"))?;
                while let Some(item) = names.next().await {
                    let item = item.map_err(|_| Failure::Code("imap_folder_list_failed"))?;
                    use async_imap::types::NameAttribute::{NoSelect, Sent};
                    if !item.attributes().contains(&NoSelect)
                        && !item.name().eq_ignore_ascii_case("INBOX")
                    {
                        let recommended = item.attributes().contains(&Sent)
                            || matches!(
                                item.name().to_ascii_lowercase().as_str(),
                                "sent" | "sent items" | "sent messages"
                            );
                        rows.push(SentFolder {
                            name: item.name().to_owned(),
                            recommended,
                        });
                    }
                    if rows.len() >= 250 {
                        break;
                    }
                }
            }
            let _ = tokio::time::timeout(Duration::from_secs(1), session.logout()).await;
            rows.sort_by(|a, b| b.recommended.cmp(&a.recommended).then(a.name.cmp(&b.name)));
            Ok(Reply::SentFolders { rows })
        })
        .await;
        folders.unwrap_or(Err(Failure::Code("imap_timeout")))
    }

    pub(super) async fn configure_sent(
        &self,
        account: &str,
        folder: &str,
        days: u16,
    ) -> Result<Reply> {
        super::super::check_text(folder, 512)?;
        if folder.trim().is_empty()
            || folder.eq_ignore_ascii_case("INBOX")
            || folder.chars().any(char::is_control)
            || !(1..=36500).contains(&days)
        {
            return Err(Failure::Code("imap_sent_configuration_invalid"));
        }
        let _guard = self
            .imap
            .try_lock()
            .map_err(|_| Failure::Code("imap_busy"))?;
        self.settings(account).await?;
        let mut db = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        sqlx::query("INSERT INTO imap_sent_settings(account_id,folder,history_days,coverage_start) VALUES (?,?,?,unixepoch(date('now'))-?*86400)
            ON CONFLICT(account_id) DO UPDATE SET folder=excluded.folder,history_days=excluded.history_days,
            coverage_start=CASE WHEN imap_sent_settings.folder<>excluded.folder OR excluded.history_days>imap_sent_settings.history_days
             THEN excluded.coverage_start ELSE imap_sent_settings.coverage_start END,
            last_uid=CASE WHEN imap_sent_settings.folder<>excluded.folder OR excluded.history_days>imap_sent_settings.history_days THEN 0 ELSE last_uid END,
            last_sync=CASE WHEN imap_sent_settings.folder<>excluded.folder OR excluded.history_days>imap_sent_settings.history_days THEN NULL ELSE last_sync END,
            outcome=CASE WHEN imap_sent_settings.folder<>excluded.folder OR excluded.history_days>imap_sent_settings.history_days THEN NULL ELSE outcome END")
            .bind(account).bind(folder).bind(i64::from(days)).bind(i64::from(days)).execute(&mut *db).await?;
        super::audit(
            &mut db,
            Source::Manual,
            "email_account",
            account,
            "configure_external_sent",
        )
        .await?;
        db.commit().await?;
        Ok(Reply::Saved {
            id: account.to_owned(),
        })
    }

    pub(super) async fn sent_status(&self, account: Option<&str>) -> Result<Reply> {
        let rows = sqlx::query(
            "SELECT s.*,
            (SELECT count(*) FROM external_sent_messages e WHERE e.account_id=s.account_id) indexed_total,
            (SELECT count(local_message_id) FROM external_sent_messages e WHERE e.account_id=s.account_id) ftw_copies,
            (SELECT count(*) FROM external_sent_messages e WHERE e.account_id=s.account_id AND e.local_message_id IS NULL
                AND EXISTS(SELECT 1 FROM external_sent_recipients r WHERE r.sent_id=e.id)
                AND NOT EXISTS(SELECT 1 FROM external_sent_recipients r WHERE r.sent_id=e.id AND NOT r.is_duplicate)) duplicate_copies,
            (SELECT count(*) FROM external_sent_messages e JOIN external_sent_recipients r ON r.sent_id=e.id
              WHERE e.account_id=s.account_id AND e.local_message_id IS NULL AND NOT r.is_duplicate AND
              (r.purpose='unknown' OR (NOT r.conflict_reviewed AND e.header_id<>'' AND EXISTS(
               SELECT 1 FROM external_sent_messages x WHERE x.account_id=e.account_id AND x.header_id=e.header_id AND x.id<>e.id)))) pending_recipients
            FROM imap_sent_settings s JOIN email_accounts a ON a.id=s.account_id
            WHERE a.archived_at IS NULL AND (?1 IS NULL OR s.account_id=?1) ORDER BY s.account_id",
        )
        .bind(account)
        .map(|r: sqlx::sqlite::SqliteRow| SentStatus {
            indexed: r.get("indexed_total"),
            ftw_copies: r.get("ftw_copies"),
            external: r.get::<i64,_>("indexed_total") - r.get::<i64,_>("ftw_copies"),
            duplicate_copies: r.get("duplicate_copies"),
            pending_recipients: r.get("pending_recipients"),
            account_id: r.get("account_id"),
            folder: r.get("folder"),
            history_days: r.get("history_days"),
            coverage_start: r.get("coverage_start"),
            last_sync: r.get("last_sync"),
            outcome: r.get("outcome"),
            complete: r.get::<Option<&str>, _>("outcome") == Some("ok"),
        })
        .fetch_all(&self.pool)
        .await?;
        Ok(Reply::SentStatus { rows })
    }

    pub(super) async fn start_sent_sync(&self, account_id: String) -> Result<Reply> {
        let guard = self
            .imap
            .clone()
            .try_lock_owned()
            .map_err(|_| Failure::Code("imap_busy"))?;
        let settings = self.settings(&account_id).await?;
        let cursor: Cursor = sqlx::query_as("SELECT folder,coverage_start,uid_validity,last_uid FROM imap_sent_settings WHERE account_id=?")
            .bind(&account_id).fetch_optional(&self.pool).await?.ok_or(Failure::Code("imap_sent_not_configured"))?;
        sqlx::query("UPDATE imap_sent_settings SET outcome='running' WHERE account_id=?")
            .bind(&account_id)
            .execute(&self.pool)
            .await?;
        let service = self.clone();
        let account = account_id.clone();
        tokio::spawn(async move {
            let _guard = guard;
            let result = tokio::time::timeout(
                Duration::from_secs(45),
                synchronize(&service.pool, &account, &settings, cursor),
            )
            .await;
            let outcome = match result {
                Ok(Ok(true)) => "more_available",
                Ok(Ok(false)) => "ok",
                Ok(Err(error)) => error.code(),
                Err(_) => "imap_timeout",
            };
            if sqlx::query(
                "UPDATE imap_sent_settings SET last_sync=unixepoch(),outcome=? WHERE account_id=?",
            )
            .bind(outcome)
            .bind(&account)
            .execute(&service.pool)
            .await
            .is_err()
            {
                service.diagnostic_event("imap_sent_sync", "database_unavailable", None);
            } else {
                service.diagnostic_event("imap_sent_sync", outcome, None);
            }
        });
        Ok(Reply::SyncStarted { account_id })
    }

    async fn external_original(&self, id: &str) -> Result<Vec<u8>> {
        let data: Option<(String, i64)> = sqlx::query_as("SELECT object_hash,object_size FROM external_sent_messages WHERE id=? AND object_hash IS NOT NULL")
            .bind(id).fetch_optional(&self.pool).await?;
        let (hash, size) = data.ok_or(Failure::Code("imap_body_not_loaded"))?;
        super::super::attachments::read_object(self.objects()?, &hash, size as usize)
            .await
            .map_err(super::super::attachments::file_error)
    }

    pub(super) async fn external_sent_body(&self, id: &str, offset: u32) -> Result<Reply> {
        if let Some(text) = sqlx::query_scalar::<_,String>("SELECT preview FROM external_sent_evidence p JOIN external_sent_messages e ON e.id=p.sent_id WHERE p.sent_id=? AND p.preview IS NOT NULL AND e.object_hash IS NULL")
            .bind(id).fetch_optional(&self.pool).await? {
            return super::store::text_page(&text, offset);
        }
        super::store::body_page(&self.external_original(id).await?, offset)
    }

    pub(super) async fn export_external_sent(&self, id: &str, destination: &str) -> Result<Reply> {
        super::super::attachments::write_new(destination, &self.external_original(id).await?)
            .await?;
        Ok(Reply::Saved { id: id.to_owned() })
    }

    pub(super) async fn start_external_download(&self, id: String, actor: crate::crm::Actor<'_>) -> Result<Reply> {
        let guard = self.imap.clone().try_lock_owned().map_err(|_| Failure::Code("imap_busy"))?;
        let saved: Option<bool> = sqlx::query_scalar("SELECT object_hash IS NOT NULL FROM external_sent_messages WHERE id=? AND local_message_id IS NULL")
            .bind(&id).fetch_optional(&self.pool).await?;
        if saved.ok_or(Failure::Code("mail_not_found"))? {
            return Ok(Reply::Saved { id });
        }
        let service = self.clone();
        let key = id.clone();
        let source = actor.source;
        let actor_id = actor.id.to_owned();
        let task = actor.agent_run_id.map(str::to_owned);
        *self.sent_download.lock().await = Some((id.clone(), "running".into()));
        tokio::spawn(async move {
            let _guard = guard;
            let actor = crate::crm::Actor { source, id: &actor_id, agent_run_id: task.as_deref() };
            let status = match service.download_external_sent(&key, actor, 120).await {
                Ok(_) => "ok",
                Err(err) => err.code(),
            };
            *service.sent_download.lock().await = Some((key, status.into()));
        });
        Ok(Reply::DownloadStarted { id })
    }

    pub(super) async fn download_external_sent(&self, id: &str, actor: crate::crm::Actor<'_>, seconds: u64) -> Result<Reply> {
        let origin: Option<(String, String, u32, u32, Vec<u8>)> = sqlx::query_as("SELECT e.account_id,l.folder,l.uid_validity,l.uid,e.raw_header
            FROM external_sent_messages e JOIN external_sent_locations l ON l.sent_id=e.id
            JOIN imap_sent_settings s ON s.account_id=e.account_id AND s.folder=l.folder AND s.uid_validity=l.uid_validity
            WHERE e.id=? ORDER BY l.uid DESC LIMIT 1").bind(id).fetch_optional(&self.pool).await?;
        let (account, folder, validity, uid, header) =
            origin.ok_or(Failure::Code("imap_uid_changed"))?;
        let settings = self.settings(&account).await?;
        let raw = tokio::time::timeout(
            Duration::from_secs(seconds),
            transport::full_message_in_folder(&settings, &folder, validity, uid),
        )
        .await
        .unwrap_or(Err(Failure::Code("imap_timeout")))?;
        let (_, digest, marker) = super::sent_evidence::extract(&raw, &header)?;
        let hash = super::super::attachments::store(self.objects()?, &raw)
            .await
            .map_err(super::super::attachments::file_error)?;
        let mut db = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        if !actor.manages_crm(&mut db).await? {
            return Err(Failure::Code("automation_denied"));
        }
        sqlx::query("UPDATE external_sent_messages SET object_hash=?,object_size=? WHERE id=?")
            .bind(hash)
            .bind(raw.len() as i64)
            .bind(id)
            .execute(&mut *db)
            .await?;
        sqlx::query("INSERT INTO external_sent_evidence(sent_id,preview,text_hash,futern_marker,size) VALUES(?,NULL,?,?,?)
            ON CONFLICT(sent_id) DO UPDATE SET preview=NULL,text_hash=excluded.text_hash,futern_marker=excluded.futern_marker,size=excluded.size")
            .bind(id).bind(digest).bind(marker).bind(raw.len() as i64).execute(&mut *db).await?;
        super::super::audit_as(&mut db, actor.source, actor.id, "external_sent", id, "save_original", actor.agent_run_id)
        .await?;
        db.commit().await?;
        Ok(Reply::Saved { id: id.to_owned() })
    }
}

async fn synchronize(
    pool: &SqlitePool,
    account: &str,
    settings: &Settings,
    cursor: Cursor,
) -> Result<bool> {
    let mut session = transport::connect(settings).await?;
    let result = collect(pool, account, &mut session, cursor).await;
    let _ = tokio::time::timeout(Duration::from_secs(2), session.logout()).await;
    result
}

pub(super) async fn collect<T>(
    pool: &SqlitePool,
    account: &str,
    session: &mut async_imap::Session<T>,
    cursor: Cursor,
) -> Result<bool>
where
    T: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + Send + std::fmt::Debug,
{
    let summary = session
        .examine(&cursor.folder)
        .await
        .map_err(|_| Failure::Code("imap_sent_unavailable"))?;
    let validity = summary
        .uid_validity
        .ok_or(Failure::Code("imap_missing_uidvalidity"))?;
    let last_uid = if cursor.uid_validity == i64::from(validity) {
        cursor.last_uid
    } else {
        0
    };
    let (day, month, year): (String,i64,String) = sqlx::query_as("SELECT strftime('%d',?1,'unixepoch'),cast(strftime('%m',?1,'unixepoch') AS integer),strftime('%Y',?1,'unixepoch')")
        .bind(cursor.coverage_start - 86400).fetch_one(pool).await?;
    let month = [
        "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
    ][(month - 1) as usize];
    let start = last_uid + 1;
    let mut ids: Vec<_> = session
        .uid_search(format!("UID {start}:* SINCE {day}-{month}-{year}"))
        .await
        .map_err(|_| Failure::Code("imap_search_failed"))?
        .into_iter()
        .filter(|uid| i64::from(*uid) >= start)
        .collect();
    ids.sort_unstable();
    let more = ids.len() > BATCH;
    ids.truncate(BATCH);
    let next = ids.last().copied().map(i64::from).unwrap_or(last_uid);
    let owner: String =
        sqlx::query_scalar("SELECT lower(email_address) FROM email_accounts WHERE id=?")
            .bind(account)
            .fetch_one(pool)
            .await?;
    let mut headers = Vec::new();
    if !ids.is_empty() {
        let seq = ids.iter().map(u32::to_string).collect::<Vec<_>>().join(",");
        let rows: Vec<_> = session
            .uid_fetch(
                seq,
                format!("(UID RFC822.SIZE INTERNALDATE BODY.PEEK[HEADER]<0.{HEADER_LIMIT}>)"),
            )
            .await
            .map_err(|_| Failure::Code("imap_fetch_failed"))?
            .try_collect()
            .await
            .map_err(|_| Failure::Code("imap_fetch_failed"))?;
        let mut seen = BTreeSet::new();
        for row in rows {
            let Some(uid) = row.uid.filter(|uid| ids.contains(uid)) else {
                continue;
            };
            let Some(date) = row.internal_date().map(|d| d.timestamp()) else {
                return Err(Failure::Code("imap_fetch_failed"));
            };
            if !seen.insert(uid) { continue; }
            if date < cursor.coverage_start {
                continue;
            }
            let header = row.header().ok_or(Failure::Code("imap_fetch_failed"))?;
            if header.len() > HEADER_LIMIT || row.size.is_none() {
                return Err(Failure::Code("imap_fetch_failed"));
            }
            let summary = parse(header, &owner).unwrap_or_else(|| Header {
                message_id: String::new(), sender: String::new(), subject: "无法解析的邮件信头".into(),
                trusted: false, recipients: BTreeSet::new(), header_sent_at: header_date(header),
            });
            headers.push((uid, date, header.to_vec(), summary));
        }
        if seen.len() != ids.len() { return Err(Failure::Code("imap_fetch_failed")); }
    }
    let mut db = pool.begin_with("BEGIN IMMEDIATE").await?;
    for (uid, date, raw, header) in headers {
        save_header(
            &mut db,
            account,
            &cursor.folder,
            validity,
            uid,
            date,
            &raw,
            header,
        )
        .await?;
    }
    sqlx::query(
        "UPDATE imap_sent_settings SET uid_validity=?,last_uid=? WHERE account_id=? AND folder=?",
    )
    .bind(i64::from(validity))
    .bind(next)
    .bind(account)
    .bind(cursor.folder)
    .execute(&mut *db)
    .await?;
    db.commit().await?;
    Ok(more)
}

pub(super) struct Header {
    message_id: String,
    sender: String,
    subject: String,
    trusted: bool,
    recipients: BTreeSet<String>,
    header_sent_at: Option<i64>,
}

pub(super) fn header_date(raw: &[u8]) -> Option<i64> {
    let date = MessageParser::new().max_parts(1).parse(raw)?.date()?.to_timestamp();
    (0..=253_402_300_799).contains(&date).then_some(date)
}

pub(super) fn parse(raw: &[u8], owner: &str) -> Option<Header> {
    let mail = MessageParser::new().max_parts(1).parse(raw)?;
    let sender = mail.from()?.first()?.address()?.to_ascii_lowercase();
    let trusted = sender == owner
        && raw.len() < HEADER_LIMIT
        && (raw.ends_with(b"\r\n\r\n") || raw.ends_with(b"\n\n"));
    let recipients = [mail.to(), mail.cc(), mail.bcc()]
        .into_iter()
        .flatten()
        .flat_map(|list| list.mailboxes())
        .filter_map(|address| address.address())
        .filter_map(|address| super::super::email_address(address).ok())
        .map(|address| address.to_ascii_lowercase())
        .filter(|address| address != owner)
        .take(100)
        .collect();
    Some(Header {
        message_id: mail
            .message_id()
            .filter(|id| id.len() <= 512)
            .unwrap_or_default()
            .to_owned(),
        subject: mail
            .subject()
            .unwrap_or("（无主题）")
            .chars()
            .take(500)
            .collect(),
        sender,
        trusted,
        recipients,
        header_sent_at: mail.date().map(|date| date.to_timestamp()).filter(|date| (0..=253_402_300_799).contains(date)),
    })
}

pub(super) async fn save_header(
    db: &mut SqliteConnection,
    account: &str,
    folder: &str,
    validity: u32,
    uid: u32,
    at: i64,
    raw: &[u8],
    header: Header,
) -> Result<()> {
    let hash = format!("{:x}", Sha256::digest(raw));
    let local: Option<String> = if header.trusted
        && header.recipients.len() == 1
        && !header.message_id.is_empty()
    {
        sqlx::query_scalar("SELECT id FROM email_messages WHERE account_id=? AND message_id_header=? AND lower(from_address)=? AND lower(to_address)=?")
            .bind(account).bind(format!("<{}>",header.message_id)).bind(&header.sender).bind(header.recipients.first())
            .fetch_optional(&mut *db).await?
    } else {
        None
    };
    let id: String = sqlx::query_scalar("INSERT INTO external_sent_messages(id,account_id,header_id,header_hash,sender,subject,sent_at,raw_header,trusted,local_message_id,header_sent_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(account_id,header_hash) DO UPDATE SET local_message_id=coalesce(external_sent_messages.local_message_id,excluded.local_message_id),header_sent_at=coalesce(external_sent_messages.header_sent_at,excluded.header_sent_at) RETURNING id")
        .bind(super::new_id()).bind(account).bind(header.message_id).bind(hash).bind(header.sender).bind(header.subject)
        .bind(at).bind(raw).bind(header.trusted).bind(local).bind(header.header_sent_at).fetch_one(&mut *db).await?;
    sqlx::query("INSERT OR IGNORE INTO external_sent_locations VALUES (?,?,?,?)")
        .bind(&id)
        .bind(folder)
        .bind(i64::from(validity))
        .bind(i64::from(uid))
        .execute(&mut *db)
        .await?;
    for recipient in header.recipients {
        sqlx::query(
            "INSERT OR IGNORE INTO external_sent_recipients(sent_id,recipient) VALUES (?,?)",
        )
        .bind(&id)
        .bind(recipient)
        .execute(&mut *db)
        .await?;
    }
    Ok(())
}

pub(super) const SUMMARY: &str = "SELECT e.*,p.text_hash,p.futern_marker,p.size message_size,
    (p.preview IS NOT NULL AND e.object_hash IS NULL) preview_only,EXISTS(SELECT 1 FROM external_sent_messages other WHERE other.account_id=e.account_id AND other.header_id=e.header_id
    AND e.header_id<>'' AND other.id<>e.id) conflict FROM external_sent_messages e LEFT JOIN external_sent_evidence p ON p.sent_id=e.id";

pub(super) async fn records(
    db: &mut SqliteConnection,
    rows: Vec<sqlx::sqlite::SqliteRow>,
) -> Result<Vec<ExternalSent>> {
    let ids = rows
        .iter()
        .map(|r| r.get::<String, _>("id"))
        .collect::<Vec<_>>();
    let mut recipients = std::collections::HashMap::<String, Vec<ExternalRecipient>>::new();
    let rows_by_address = sqlx::query("SELECT * FROM external_sent_recipients WHERE sent_id IN (SELECT value FROM json_each(?)) ORDER BY recipient")
        .bind(serde_json::json!(ids).to_string()).fetch_all(&mut *db).await?;
    for row in rows_by_address {
        recipients
            .entry(row.get("sent_id"))
            .or_default()
            .push(ExternalRecipient {
                address: row.get("recipient"),
                purpose: row.get("purpose"),
                contact_id: row.get("contact_id"),
                revision: row.get("revision"),
                conflict_reviewed: row.get("conflict_reviewed"),
                is_duplicate: row.get("is_duplicate"),
            });
    }
    Ok(rows
        .into_iter()
        .map(|row| {
            let id: String = row.get("id");
            let (client_hint, tracking_group) = super::sent_evidence::client(row.get("raw_header"));
            ExternalSent {
                client_hint, tracking_group,
                message_group: super::sent_evidence::group(row.get("header_id")),
                origin: row.get("origin"),
                origin_note: row.get("origin_note"),
                origin_revision: row.get("origin_revision"),
                text_hash: row.get("text_hash"),
                message_size: row.get("message_size"),
                preview_only: row.get("preview_only"),
                futern_marker: row.get::<Option<bool>,_>("futern_marker").unwrap_or(false),
                recipients: recipients.remove(&id).unwrap_or_default(),
                id,
                account_id: row.get("account_id"),
                sender: row.get("sender"),
                subject: row.get("subject"),
                sent_at: row.get::<Option<i64>, _>("header_sent_at").unwrap_or_else(|| row.get("sent_at")),
                internal_date: row.get("sent_at"),
                sent_at_source: if row.get::<Option<i64>, _>("header_sent_at").is_some() { "header" } else { "imap" }.into(),
                trusted: row.get("trusted"),
                conflict: row.get("conflict"),
                reference_match: row
                    .try_get::<bool, _>("reference_match")
                    .ok(),
                local_message_id: row.get("local_message_id"),
                download_status: None,
                original_saved: row.get::<Option<String>, _>("object_hash").is_some(),
            }
        })
        .collect())
}

pub(super) async fn list(pool: &SqlitePool, account: &str, offset: u32) -> Result<Reply> {
    let mut db = pool.begin().await?;
    let mut rows = sqlx::query(&format!("{SUMMARY} WHERE e.account_id=? AND e.local_message_id IS NULL ORDER BY coalesce(e.header_sent_at,e.sent_at) DESC,e.id LIMIT 21 OFFSET ?"))
        .bind(account).bind(i64::from(offset)).fetch_all(&mut *db).await?;
    let has_more = rows.len() > 20;
    rows.truncate(20);
    Ok(Reply::ExternalSentRows {
        rows: records(&mut db, rows).await?,
        has_more,
    })
}

pub(super) async fn detail(pool: &SqlitePool, id: &str) -> Result<Reply> {
    let mut db = pool.begin().await?;
    let row = sqlx::query(&format!("{SUMMARY} WHERE e.id=?"))
        .bind(id)
        .fetch_optional(&mut *db)
        .await?
        .ok_or(Failure::Code("mail_not_found"))?;
    let mut rows = records(&mut db, vec![row]).await?;
    Ok(Reply::ExternalSent {
        record: Box::new(rows.remove(0)),
    })
}

pub(super) async fn candidates(
    db: &mut SqliteConnection,
    account: &str,
    sender: &str,
    refs: &[String],
    selected: Option<&str>,
    received_at: i64,
) -> Result<Vec<ExternalSent>> {
    let projection = SUMMARY.replacen(" conflict FROM", " conflict,(e.header_id<>'' AND e.trusted AND coalesce(e.header_sent_at,e.sent_at)<=?5 AND e.header_id IN (SELECT value FROM json_each(?3)) AND EXISTS(SELECT 1 FROM external_sent_reference_recipients r WHERE r.sent_id=e.id AND r.recipient=?2 AND r.reference_unambiguous)) reference_match FROM",1);
    let rows = sqlx::query(&format!("{projection}
        WHERE e.account_id=?1 AND e.local_message_id IS NULL AND EXISTS(SELECT 1 FROM external_sent_recipients r WHERE r.sent_id=e.id AND r.recipient=?2 AND NOT r.is_duplicate)
        ORDER BY e.id IS ?4 DESC,reference_match DESC,coalesce(e.header_sent_at,e.sent_at) DESC,e.id LIMIT 8"))
        .bind(account).bind(sender).bind(serde_json::json!(refs).to_string()).bind(selected).bind(received_at).fetch_all(&mut *db).await?;
    records(db, rows).await
}

pub(super) async fn validate_evidence(
    db: &mut SqliteConnection,
    id: &str,
    account: &str,
    sender: &str,
) -> Result<()> {
    let ok: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM external_sent_messages e JOIN external_sent_recipients r ON r.sent_id=e.id
        WHERE e.id=? AND e.account_id=? AND r.recipient=? AND NOT r.is_duplicate AND e.local_message_id IS NULL)")
        .bind(id).bind(account).bind(sender).fetch_one(db).await?;
    if !ok {
        return Err(Failure::Code("mail_external_evidence_invalid"));
    }
    Ok(())
}

pub(super) async fn set_purpose(
    pool: &SqlitePool,
    target: ExternalTarget,
    purpose: ExternalPurpose,
    contact: Option<String>,
    conflict_resolution: Option<&str>,
) -> Result<Reply> {
    let mut db = pool.begin_with("BEGIN IMMEDIATE").await?;
    if discovery::epoch(&mut db).await? != target.epoch {
        return Err(Failure::Code("mail_discovery_changed"));
    }
    if let Some(contact) = &contact {
        let allowed: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM contact_methods m JOIN contacts c ON c.id=m.contact_id
            WHERE c.id=? AND c.archived_at IS NULL AND c.merged_into IS NULL AND m.kind='email' AND m.normalized=?)")
            .bind(contact).bind(&target.recipient).fetch_one(&mut *db).await?;
        if !allowed {
            return Err(Failure::Code("recipient_not_on_contact"));
        }
    }
    let (reviewed, duplicate) = match conflict_resolution {
        None => (None, None),
        Some("unresolved") => (Some(false), Some(false)),
        Some("unique") => (Some(true), Some(false)),
        Some("duplicate") => (Some(true), Some(true)),
        _ => return Err(Failure::Code("mail_discovery_invalid")),
    };
    if reviewed == Some(true) {
        let conflict: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM external_sent_messages e JOIN external_sent_messages other
            ON other.account_id=e.account_id AND other.header_id=e.header_id AND other.id<>e.id
            WHERE e.id=? AND e.header_id<>'')").bind(&target.id).fetch_one(&mut *db).await?;
        if !conflict { return Err(Failure::Code("mail_discovery_invalid")); }
    }
    // Never allow excluding the last copy or an unrelated recipient from first-contact checks.
    if duplicate == Some(true) {
        let primary: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM external_sent_messages e
            JOIN external_sent_messages x ON x.account_id=e.account_id AND x.header_id=e.header_id AND x.id<>e.id
            JOIN external_sent_recipients r ON r.sent_id=x.id AND r.recipient=? AND NOT r.is_duplicate
            WHERE e.id=? AND x.trusted AND x.local_message_id IS NULL AND r.conflict_reviewed)")
            .bind(&target.recipient).bind(&target.id).fetch_one(&mut *db).await?;
        if !primary { return Err(Failure::Code("mail_duplicate_primary_required")); }
    }
    let updated = sqlx::query("UPDATE external_sent_recipients SET purpose=?,contact_id=?,conflict_reviewed=coalesce(?,conflict_reviewed),is_duplicate=coalesce(?,is_duplicate),revision=revision+1 WHERE sent_id=? AND recipient=? AND revision=?
        AND EXISTS(SELECT 1 FROM external_sent_messages e WHERE e.id=sent_id AND e.local_message_id IS NULL)")
        .bind(purpose.as_str()).bind(contact).bind(reviewed).bind(duplicate).bind(&target.id).bind(target.recipient).bind(target.revision).execute(&mut *db).await?.rows_affected();
    if updated != 1 {
        return Err(Failure::Code("mail_discovery_changed"));
    }
    super::audit(
        &mut db,
        Source::Manual,
        "external_sent",
        &target.id,
        "classify_external_sent",
    )
    .await?;
    db.commit().await?;
    Ok(Reply::Saved { id: target.id })
}

pub(in crate::mail) async fn external_history(
    db: &mut SqliteConnection,
    recipient: &str,
    contact: &str,
    account: &str,
) -> Result<(bool, bool, bool, bool)> {
    Ok(sqlx::query_as(
        "WITH history AS (SELECT r.*,e.account_id,
          EXISTS(SELECT 1 FROM external_sent_messages other WHERE other.account_id=e.account_id AND other.header_id=e.header_id
            AND e.header_id<>'' AND other.id<>e.id) conflict
         FROM external_sent_recipients r JOIN external_sent_messages e ON e.id=r.sent_id
         WHERE r.recipient=?1 AND e.trusted AND e.local_message_id IS NULL AND NOT r.is_duplicate)
        SELECT coalesce(max(purpose='unknown' OR (conflict AND NOT conflict_reviewed)),0),
          coalesce(max(purpose='outreach' AND (NOT conflict OR conflict_reviewed)),0),
          coalesce(max(purpose='outreach' AND (NOT conflict OR conflict_reviewed) AND contact_id=?2 AND account_id=?3),0),
          coalesce(max(purpose='business' AND (NOT conflict OR conflict_reviewed)),0)
        FROM history",
    )
    .bind(recipient)
    .bind(contact)
    .bind(account)
    .fetch_one(db)
    .await?)
}
