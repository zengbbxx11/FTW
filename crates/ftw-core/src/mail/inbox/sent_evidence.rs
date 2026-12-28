//! Bounded, read-only IMAP inspection. Never infer a sender from prose or a tracking id.
use super::{discovery, sent, transport, Failure, MailService, Result};
use crate::crm::Actor;
use crate::mail::attachments;
use ftw_ipc::inbox::Result as Reply;
use futures_util::TryStreamExt;
use mail_parser::MessageParser;
use sha2::{Digest, Sha256};
use sqlx::{Row, SqlitePool};
use std::{
    collections::{HashMap, HashSet},
    time::Duration,
};

const WINDOW: usize = 256 * 1024;

pub(super) fn group(value: &str) -> Option<String> {
    (!value.is_empty()).then(|| format!("{:x}", Sha256::digest(value.as_bytes())))
}

pub(super) fn client(raw: &[u8]) -> (Option<String>, Option<String>) {
    let mut tracking = None;
    let mut web = false;
    for line in String::from_utf8_lossy(raw)
        .lines()
        .take_while(|l| !l.is_empty())
    {
        let Some((k, v)) = line.split_once(':') else {
            continue;
        };
        if k.eq_ignore_ascii_case("x-unipile-tracking-id") {
            tracking = group(v.trim())
        }
        if k.eq_ignore_ascii_case("x-mailer")
            && v.trim()
                .to_ascii_lowercase()
                .starts_with("hmail webmail server")
        {
            web = true
        }
    }
    let hint = match (tracking.is_some(), web) {
        (true, false) => Some("unipile".into()),
        (false, true) => Some("webmail".into()),
        _ => None,
    };
    (hint, tracking)
}

pub(super) async fn set_origin(
    pool: &SqlitePool,
    id: String,
    epoch: String,
    revision: i64,
    origin: String,
    note: String,
    actor: Actor<'_>,
) -> Result<Reply> {
    if !matches!(
        origin.as_str(),
        "unknown" | "manual" | "futern" | "agent" | "other"
    ) || note.trim().is_empty()
    {
        return Err(Failure::Code("mail_discovery_invalid"));
    }
    super::super::check_text(&note, 500)?;
    let mut db = pool.begin_with("BEGIN IMMEDIATE").await?;
    if !actor.manages_crm(&mut db).await? {
        return Err(Failure::Code("automation_denied"));
    }
    if discovery::epoch(&mut db).await? != epoch {
        return Err(Failure::Code("mail_discovery_changed"));
    }
    let n = sqlx::query(
        "UPDATE external_sent_messages SET origin=?,origin_note=?,origin_revision=origin_revision+1
        WHERE id=? AND origin_revision=? AND local_message_id IS NULL AND trusted
        AND (origin<>? OR origin_note<>?)",
    )
    .bind(&origin)
    .bind(note.trim())
    .bind(&id)
    .bind(revision)
    .bind(&origin)
    .bind(note.trim())
    .execute(&mut *db)
    .await?
    .rows_affected();
    if n != 1 {
        return Err(Failure::Code("mail_discovery_changed"));
    }
    super::super::audit_as(
        &mut db,
        actor.source,
        actor.id,
        "external_sent",
        &id,
        "classify_external_origin",
        actor.agent_run_id,
    )
    .await?;
    db.commit().await?;
    Ok(Reply::Saved { id })
}

struct Source {
    id: String,
    uid: u32,
    header: Vec<u8>,
}
struct Evidence {
    id: String,
    text_hash: String,
    marker: bool,
    preview: Option<String>,
    object: Option<String>,
    size: i64,
}

pub(super) fn extract(raw: &[u8], header: &[u8]) -> Result<(String, String, bool)> {
    if !raw.starts_with(header) {
        return Err(Failure::Code("imap_uid_changed"));
    }
    let mail = MessageParser::new()
        .max_parts(160)
        .parse(raw)
        .ok_or(Failure::Code("imap_download_incomplete"))?;
    let text = mail.body_text(0).unwrap_or_default().into_owned();
    let html = mail.body_html(0).unwrap_or_default().to_ascii_lowercase();
    let marker = html.contains(".futern.com/") || html.contains("://futern.com/");
    let digest = group(&text.split_whitespace().collect::<Vec<_>>().join(" ")).unwrap_or_default();
    Ok((text, digest, marker))
}

async fn fetch(
    session: &mut transport::Session,
    folder: &str,
    validity: u32,
    items: &[Source],
) -> Result<HashMap<u32, (Vec<u8>, usize, bool)>> {
    let selected = session
        .examine(folder)
        .await
        .map_err(|_| Failure::Code("imap_inbox_unavailable"))?;
    if selected.uid_validity != Some(validity) {
        return Err(Failure::Code("imap_uid_changed"));
    }
    let uids = items
        .iter()
        .map(|s| s.uid.to_string())
        .collect::<Vec<_>>()
        .join(",");
    let sizes: Vec<_> = session
        .uid_fetch(&uids, "(UID RFC822.SIZE)")
        .await
        .map_err(|_| Failure::Code("imap_fetch_failed"))?
        .try_collect()
        .await
        .map_err(|_| Failure::Code("imap_fetch_failed"))?;
    let mut expected = HashMap::new();
    for s in items {
        let size = sizes
            .iter()
            .find(|x| x.uid == Some(s.uid))
            .and_then(|x| x.size)
            .filter(|n| *n > 0)
            .ok_or(Failure::Code("imap_download_incomplete"))?;
        expected.insert(s.uid, size as usize);
    }
    let mut result = HashMap::new();
    for partial in [false, true] {
        let set = items
            .iter()
            .filter(|s| (expected[&s.uid] > WINDOW) == partial)
            .map(|s| s.uid.to_string())
            .collect::<Vec<_>>()
            .join(",");
        if set.is_empty() {
            continue;
        }
        let query = if partial {
            format!("(UID BODY.PEEK[]<0.{WINDOW}>)")
        } else {
            "(UID BODY.PEEK[])".to_owned()
        };
        let mut batch = session
            .uid_fetch(&set, &query)
            .await
            .map_err(|_| Failure::Code("imap_fetch_failed"))?;
        while let Some(row) = batch
            .try_next()
            .await
            .map_err(|_| Failure::Code("imap_fetch_failed"))?
        {
            let Some(uid) = row.uid else { continue };
            let Some(&size) = expected.get(&uid) else {
                continue;
            };
            if (size > WINDOW) != partial {
                continue;
            }
            let Some(data) = row.body() else { continue };
            if data.len() > WINDOW || data.is_empty() {
                return Err(Failure::Code("imap_download_limit"));
            }
            // Non-partial BODY[] is a complete IMAP literal. Some servers report a different
            // RFC822.SIZE for their stored copy. Never promote a ranged response to an original.
            result.insert(
                uid,
                (
                    data.to_vec(),
                    if partial { size } else { data.len() },
                    partial,
                ),
            );
        }
    }
    if result.len() != items.len() {
        return Err(Failure::Code("imap_download_incomplete"));
    }
    Ok(result)
}

impl MailService {
    pub(super) async fn load_sent_evidence(
        &self,
        account: &str,
        ids: Vec<String>,
        actor: Actor<'_>,
    ) -> Result<Reply> {
        if ids.is_empty() || ids.len() > 10 || ids.iter().collect::<HashSet<_>>().len() != ids.len()
        {
            return Err(Failure::Code("invalid_batch_size"));
        }
        let _guard = self
            .imap
            .try_lock()
            .map_err(|_| Failure::Code("imap_busy"))?;
        let args = serde_json::json!(ids).to_string();
        let rows=sqlx::query("SELECT e.id,e.raw_header,e.object_hash,e.object_size,s.folder,s.uid_validity,
        (SELECT max(l.uid) FROM external_sent_locations l WHERE l.sent_id=e.id AND l.folder=s.folder AND l.uid_validity=s.uid_validity) uid,
        p.sent_id IS NOT NULL ready FROM external_sent_messages e JOIN imap_sent_settings s ON e.account_id=s.account_id
        LEFT JOIN external_sent_evidence p ON p.sent_id=e.id
        WHERE e.account_id=? AND e.local_message_id IS NULL AND e.id IN (SELECT value FROM json_each(?))")
        .bind(account).bind(&args).fetch_all(&self.pool).await?;
        if rows.len() != ids.len() {
            return Err(Failure::Code("mail_not_found"));
        }
        let folder = rows[0].get::<&str, _>("folder");
        let validity = rows[0].get::<u32, _>("uid_validity");
        let mut pending = Vec::new();
        let mut results = Vec::new();
        for r in &rows {
            if r.get::<bool, _>("ready") {
                continue;
            }
            let id = r.get::<String, _>("id");
            let header = r.get::<Vec<u8>, _>("raw_header");
            if let Some(hash) = r.get::<Option<String>, _>("object_hash") {
                let size = r.get::<i64, _>("object_size");
                let raw = attachments::read_object(self.objects()?, &hash, size as usize)
                    .await
                    .map_err(attachments::file_error)?;
                let (_, text_hash, marker) = extract(&raw, &header)?;
                results.push(Evidence {
                    id,
                    text_hash,
                    marker,
                    preview: None,
                    object: None,
                    size,
                });
            } else {
                let uid = r
                    .get::<Option<u32>, _>("uid")
                    .ok_or(Failure::Code("imap_uid_changed"))?;
                pending.push(Source { id, uid, header });
            }
        }
        if !pending.is_empty() {
            let settings = self.settings(account).await?;
            let mut data = tokio::time::timeout(Duration::from_secs(22), async {
                let mut session = transport::connect(&settings).await?;
                let data = fetch(&mut session, folder, validity, &pending).await;
                let _ = tokio::time::timeout(Duration::from_secs(1), session.logout()).await;
                data
            })
            .await
            .map_err(|_| Failure::Code("imap_timeout"))??;
            for s in pending {
                let (raw, size, partial) = data
                    .remove(&s.uid)
                    .ok_or(Failure::Code("imap_uid_changed"))?;
                let (text, text_hash, marker) = extract(&raw, &s.header)?;
                let object = if partial {
                    None
                } else {
                    Some(
                        attachments::store(self.objects()?, &raw)
                            .await
                            .map_err(attachments::file_error)?,
                    )
                };
                results.push(Evidence {
                    id: s.id,
                    text_hash,
                    marker,
                    object,
                    preview: partial.then_some(text),
                    size: size as i64,
                });
            }
        }
        let mut db = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        if !actor.manages_crm(&mut db).await? {
            return Err(Failure::Code("automation_denied"));
        }
        for e in results {
            if let Some(hash) = e.object {
                sqlx::query("UPDATE external_sent_messages SET object_hash=?,object_size=? WHERE id=? AND object_hash IS NULL")
                .bind(hash).bind(e.size).bind(&e.id).execute(&mut *db).await?;
            }
            sqlx::query("INSERT INTO external_sent_evidence(sent_id,preview,text_hash,futern_marker,size) VALUES (?,?,?,?,?)")
            .bind(&e.id).bind(e.preview).bind(e.text_hash).bind(e.marker).bind(e.size).execute(&mut *db).await?;
            super::super::audit_as(
                &mut db,
                actor.source,
                actor.id,
                "external_sent",
                &e.id,
                "load_sent_evidence",
                actor.agent_run_id,
            )
            .await?;
        }
        let rows = sqlx::query(&format!(
            "{} WHERE e.id IN (SELECT value FROM json_each(?)) ORDER BY e.id",
            sent::SUMMARY
        ))
        .bind(args)
        .fetch_all(&mut *db)
        .await?;
        let rows = sent::records(&mut db, rows).await?;
        db.commit().await?;
        Ok(Reply::ExternalSentRows {
            rows,
            has_more: false,
        })
    }
}

#[test]
fn markers_are_hints_and_missing_headers_are_not_matches() {
    let h = b"X-Unipile-Tracking-ID: test\r\nSubject: check\r\nContent-Type: text/html\r\n\r\n";
    let body = [h.as_slice(), b"<a href='https://track.futern.com/a'>Hi</a>"].concat();
    assert_eq!(client(h).0.as_deref(), Some("unipile"));
    assert_ne!(client(h).1.as_deref(), Some("test"));
    assert!(extract(&body, h).unwrap().2);
    assert!(extract(&body, b"Subject: altered").is_err());
    assert_eq!(
        client(b"X-Mailer: HMail Webmail Server V1\r\n\r\n")
            .0
            .as_deref(),
        Some("webmail")
    );
    assert_eq!(client(b"Subject: Futern\r\n\r\n"), (None, None));
}
