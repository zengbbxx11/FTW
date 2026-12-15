use super::{audit_as, new_id, Failure, MailService, Reply, Result};
use crate::crm::Actor;
use ftw_ipc::crm::Source;
use sqlx::Row;

impl MailService {
    pub(super) async fn reject_draft(
        &self,
        id: &str,
        revision: i64,
        epoch: &str,
        reason: &str,
        actor: Actor<'_>,
    ) -> Result<Reply> {
        if !matches!(actor.source, Source::Manual) {
            return Err(Failure::Code("mail_read_only"));
        }
        let reason = reason.trim();
        if reason.len() > 2000 || reason.contains('\0') {
            return Err(Failure::Code("invalid_rejection_reason"));
        }
        self.draft_decision(id, revision, epoch, "reject", reason, actor)
            .await
    }

    pub(super) async fn set_draft_trashed(
        &self,
        id: &str,
        revision: i64,
        epoch: &str,
        trashed: bool,
        actor: Actor<'_>,
    ) -> Result<Reply> {
        self.draft_decision(
            id,
            revision,
            epoch,
            if trashed { "trash" } else { "restore" },
            "",
            actor,
        )
        .await
    }

    async fn draft_decision(
        &self,
        id: &str,
        revision: i64,
        epoch: &str,
        operation: &str,
        reason: &str,
        actor: Actor<'_>,
    ) -> Result<Reply> {
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        let current_epoch: String =
            sqlx::query_scalar("SELECT epoch FROM app_change_epoch WHERE singleton=1")
                .fetch_one(&mut *tx)
                .await?;
        if current_epoch != epoch {
            return Err(Failure::Code("mail_revision_conflict"));
        }
        let row = sqlx::query("SELECT state,revision,trashed_at FROM email_drafts WHERE id=?")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or(Failure::Code("mail_not_found"))?;
        let current: i64 = row.get("revision");
        if current != revision {
            let previous: Option<String> = sqlx::query_scalar("SELECT reason FROM email_draft_decisions WHERE draft_id=? AND revision=? AND operation=?")
                .bind(id).bind(revision).bind(operation).fetch_optional(&mut *tx).await?;
            return if previous.as_deref() == Some(reason) {
                Ok(Reply::Saved { id: id.to_owned() })
            } else {
                Err(Failure::Code("mail_revision_conflict"))
            };
        }
        let state: &str = row.get("state");
        let trashed: Option<i64> = row.get("trashed_at");
        let valid = match operation {
            "reject" => trashed.is_none() && matches!(state, "pending_approval" | "approved"),
            "trash" => {
                trashed.is_none() && matches!(state, "draft" | "pending_approval" | "approved")
            }
            "restore" => trashed.is_some() && state == "draft",
            _ => false,
        };
        if !valid {
            return Err(Failure::Code("mail_draft_action_unavailable"));
        }
        let waiting: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM email_approval_attempts WHERE draft_id=? AND revision=? AND state='waiting')")
            .bind(id).bind(revision).fetch_one(&mut *tx).await?;
        if waiting {
            if self.approval_in_progress() {
                return Err(Failure::Code("approval_already_open"));
            }
            // A finished or interrupted Windows prompt can no longer approve this revision.
            sqlx::query("UPDATE email_approval_attempts SET state='interrupted',outcome='approval_interrupted',finished_at=unixepoch() WHERE draft_id=? AND revision=? AND state='waiting'")
                .bind(id).bind(revision).execute(&mut *tx).await?;
        }
        sqlx::query("INSERT INTO email_draft_decisions(id,draft_id,revision,operation,reason,actor_id,source) VALUES(?,?,?,?,?,?,?)")
            .bind(new_id()).bind(id).bind(revision).bind(operation).bind(reason).bind(actor.id).bind(actor.source.as_str())
            .execute(&mut *tx).await?;
        sqlx::query("UPDATE email_drafts SET state='draft',revision=revision+1,updated_at=unixepoch(),
            trashed_at=CASE WHEN ?='trash' THEN unixepoch() WHEN ?='restore' THEN NULL ELSE trashed_at END,
            manual_review_required=CASE WHEN ?='reject' THEN 1 ELSE manual_review_required END WHERE id=?")
            .bind(operation).bind(operation).bind(operation).bind(id).execute(&mut *tx).await?;
        audit_as(
            &mut tx,
            actor.source,
            actor.id,
            "email_draft",
            id,
            operation,
            actor.agent_run_id,
        )
        .await?;
        tx.commit().await?;
        Ok(Reply::Saved { id: id.to_owned() })
    }
}
