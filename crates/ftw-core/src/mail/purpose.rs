use super::{audit_as, policy, Failure, MailService, Reply, Result};
use crate::crm::Actor;
use ftw_ipc::crm::Source;
use sqlx::Row;

impl MailService {
    pub(super) async fn set_business_purpose(
        &self,
        job_id: &str,
        expected: i64,
        purpose: Option<String>,
        actor: Actor<'_>,
    ) -> Result<Reply> {
        if purpose
            .as_deref()
            .is_some_and(|value| !policy::PURPOSES.contains(&value))
        {
            return Err(Failure::Code("invalid_template_purpose"));
        }
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        let row = sqlx::query("SELECT business_purpose_revision,business_purpose_source,business_purpose,state FROM email_outbox_jobs WHERE id=?")
            .bind(job_id).fetch_optional(&mut *tx).await?.ok_or(Failure::Code("mail_not_found"))?;
        if matches!(row.get::<&str,_>("state"), "queued" | "sending") {
            return Err(Failure::Code("mail_revision_conflict"));
        }
        let revision: i64 = row.get("business_purpose_revision");
        if revision != expected {
            return Err(Failure::Code("mail_revision_conflict"));
        }
        let source: Option<String> = row.get("business_purpose_source");
        let current: Option<String> = row.get("business_purpose");
        if matches!(actor.source, Source::Agent) && source.as_deref() == Some("manual") {
            if current == purpose {
                return Ok(Reply::Saved { id: job_id.to_owned() });
            }
            if !actor.manages_crm(&mut tx).await? {
                return Err(Failure::Code("mail_purpose_human_confirmed"));
            }
        }
        sqlx::query("UPDATE email_outbox_jobs SET business_purpose=?,business_purpose_source=?,business_purpose_revision=business_purpose_revision+1 WHERE id=?")
            .bind(&purpose).bind(actor.source.as_str()).bind(job_id).execute(&mut *tx).await?;
        audit_as(
            &mut tx,
            actor.source,
            actor.id,
            "email_outbox",
            job_id,
            "classify_business_purpose",
            actor.agent_run_id,
        )
        .await?;
        tx.commit().await?;
        Ok(Reply::Saved {
            id: job_id.to_owned(),
        })
    }
}
