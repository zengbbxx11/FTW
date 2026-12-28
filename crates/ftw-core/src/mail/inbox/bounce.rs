//! Some providers send a bilingual plain-text failure notice with no DSN part.
//! Never run this as an automatic classifier. Require a separate reviewed decision.
use super::{Failure, Result};
use ftw_ipc::inbox::BounceCandidate;
use sqlx::{Row, SqliteConnection};

struct Notice<'a> {
    from: &'a str,
    to: &'a str,
    subject: &'a str,
    status: &'a str,
}

fn notice(body: &str) -> Option<Notice<'_>> {
    let (mut from, mut to, mut subject, mut status) = (None, None, None, None);
    let mut rejected = None;
    for line in body.lines().map(str::trim) {
        if let Some((label, value)) = line.split_once([' ', '\t', ':', '：']) {
            let value = value.trim_start_matches([' ', '\t', ':', '：']);
            let field = match label.to_ascii_lowercase().as_str() {
                "from" | "发件人" => Some(&mut from),
                "to" | "收件人" => Some(&mut to),
                "subject" | "主题" => Some(&mut subject),
                _ => None,
            };
            if let Some(field) = field {
                if field.replace(value).is_some_and(|prior| prior != value) {
                    return None;
                }
                continue;
            }
        }
        let Some((_, diagnostic)) = line.split_once("smtp;") else {
            continue;
        };
        let mut words = diagnostic.split_whitespace();
        let code = words.next()?;
        let enhanced = words.next()?;
        let parts: Vec<_> = enhanced.split('.').collect();
        if code.len() != 3
            || !code.starts_with('5')
            || !code.bytes().all(|v| v.is_ascii_digit())
            || parts.len() != 3
            || parts[0] != "5"
            || !parts
                .iter()
                .all(|p| (1..=3).contains(&p.len()) && p.bytes().all(|v| v.is_ascii_digit()))
            || status
                .replace(enhanced)
                .is_some_and(|prior| prior != enhanced)
        {
            return None;
        }
        let address = words
            .next()?
            .trim_end_matches(':')
            .strip_prefix('<')?
            .strip_suffix('>')?;
        if rejected
            .replace(address)
            .is_some_and(|prior| prior != address)
        {
            return None;
        }
    }
    if !to?.eq_ignore_ascii_case(rejected?) || subject?.is_empty() {
        return None;
    }
    Some(Notice {
        from: from?,
        to: to?,
        subject: subject?,
        status: status?,
    })
}

pub(super) async fn candidate(
    db: &mut SqliteConnection,
    id: &str,
) -> Result<Option<BounceCandidate>> {
    let row=sqlx::query("SELECT body_text,account_id,received_at FROM inbox_messages i
        WHERE id=? AND kind='message' AND message_role='correspondence' AND match_state='pending'
        AND contact_id IS NULL AND reply_to_sent_id IS NULL AND body_complete AND NOT non_customer
        AND lower(substr(sender,1,instr(sender,'@')-1)) IN ('postmaster','mailer-daemon')
        AND (instr(subject,'系统退信') OR lower(subject) LIKE 'delivery status notification (failure)%'
            OR lower(subject) LIKE 'undelivered mail returned to sender%')
        AND NOT EXISTS (SELECT 1 FROM mail_delivery_events WHERE inbox_id=i.id)
        AND NOT EXISTS (SELECT 1 FROM inbox_link_suggestions WHERE message_id=i.id)
        AND NOT EXISTS (SELECT 1 FROM inbox_discoveries WHERE message_id=i.id AND
          (state NOT IN ('pending','screened') OR classification<>'bounce' OR lead_id IS NOT NULL
           OR external_sent_id IS NOT NULL OR contact_id IS NOT NULL OR suggested_contact_id IS NOT NULL))")
        .bind(id).fetch_optional(&mut *db).await?;
    let Some(row) = row else { return Ok(None) };
    let Some(report) = notice(row.get("body_text")) else {
        return Ok(None);
    };
    let received: i64 = row.get("received_at");
    let jobs = sqlx::query(
        "SELECT e.outbox_id,e.to_address,e.contact_id,e.submitted_at,c.archived_at,c.merged_into
        FROM email_messages e JOIN contacts c ON c.id=e.contact_id
        WHERE e.account_id=? AND lower(e.from_address)=lower(?) AND lower(e.to_address)=lower(?)
        AND e.subject=? AND e.submitted_at<=? LIMIT 2",
    )
    .bind(row.get::<&str, _>("account_id"))
    .bind(report.from)
    .bind(report.to)
    .bind(report.subject)
    .bind(received)
    .fetch_all(&mut *db)
    .await?;
    let [job] = jobs.as_slice() else {
        return Ok(None);
    };
    let submitted_at = job.get("submitted_at");
    if job.get::<Option<i64>, _>("archived_at").is_some()
        || job.get::<Option<String>, _>("merged_into").is_some()
        || received.saturating_sub(submitted_at) > 7 * 86400
    {
        return Ok(None);
    }
    Ok(Some(BounceCandidate {
        job_id: job.get("outbox_id"),
        contact_id: job.get("contact_id"),
        recipient: job.get("to_address"),
        subject: report.subject.into(),
        submitted_at,
        status: report.status.into(),
    }))
}

pub(super) async fn confirm(db: &mut SqliteConnection, id: &str, job: &str) -> Result<String> {
    let report = candidate(db, id)
        .await?
        .filter(|r| r.job_id == job)
        .ok_or(Failure::Code("mail_bounce_mismatch"))?;
    sqlx::query(
        "INSERT INTO mail_delivery_events(inbox_id,outbox_id,action,status,review_thread_id)
        SELECT id,?,'failed',?,thread_id FROM inbox_messages WHERE id=?",
    )
    .bind(job)
    .bind(report.status)
    .bind(id)
    .execute(&mut *db)
    .await?;
    sqlx::query("UPDATE inbox_messages SET kind='delivery_report',message_role='delivery_report',
        match_state='delivery',contact_id=?,handling_revision=handling_revision+1,
        thread_id=(SELECT coalesce(conversation_id,'sent:'||id) FROM email_messages WHERE outbox_id=?) WHERE id=?")
        .bind(&report.contact_id).bind(job).bind(id).execute(&mut *db).await?;
    Ok(report.contact_id)
}

pub(super) async fn reopen(db: &mut SqliteConnection, id: &str) -> Result<bool> {
    let Some(thread)=sqlx::query_scalar::<_,String>("DELETE FROM mail_delivery_events WHERE inbox_id=? AND review_thread_id IS NOT NULL RETURNING review_thread_id")
        .bind(id).fetch_optional(&mut *db).await? else {return Ok(false)};
    let changed=sqlx::query("UPDATE inbox_messages SET kind='message',message_role='correspondence',match_state='pending',
        contact_id=NULL,thread_id=?,handling_revision=handling_revision+1 WHERE id=? AND match_state='delivery' AND message_role='delivery_report'")
        .bind(thread).bind(id).execute(&mut *db).await?.rows_affected();
    if changed != 1 {
        return Err(Failure::Code("mail_discovery_changed"));
    }
    Ok(true)
}

#[test]
fn conflicting_or_partial_reports_are_not_evidence() {
    let text="From: me@example.org\nTo: recipient@example.org\nSubject: Test\nsmtp; 554 5.1.1 <recipient@example.org>: refused";
    assert_eq!(notice(text).unwrap().status, "5.1.1");
    for invalid in [
        text.replace("554", "450"),
        text.replace("5.1.1", "5.1.x"),
        text.replace("<recipient", "<other"),
        format!("{text}\nTo: other@example.org"),
        format!("{text}\nsmtp; 550 5.2.2 <recipient@example.org>"),
    ] {
        assert!(notice(&invalid).is_none());
    }
}
