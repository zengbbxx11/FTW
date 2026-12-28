use super::{attachments, Failure, MailService, Result};
use crate::storage::backup;
use sqlx::Row;

impl MailService {
    pub(super) async fn organize(&self) -> Result<()> {
        let due:Option<(i64,Option<String>)>=sqlx::query_as("SELECT revision,backup FROM workbench_automation WHERE organize AND coalesce(last_run,0)<unixepoch()-86400")
            .fetch_optional(&self.pool).await?;
        let Some((revision, prior)) = due else {
            return Ok(());
        };
        let Some(_guards) = self.try_pause_for_update() else {
            return Ok(());
        };
        let root = self
            .workspace
            .as_deref()
            .ok_or(Failure::Code("workspace_unavailable"))?;
        if prior.is_none() {
            let failed = || Failure::Code("backup_create_failed");
            let path = backup::create(&self.pool, root, "before-retention")
                .await
                .map_err(|_| failed())?;
            let name = path
                .file_name()
                .and_then(|s| s.to_str())
                .ok_or_else(failed)?;
            backup::inspect(root, name).await.map_err(|_| failed())?;
            sqlx::query("UPDATE workbench_automation SET backup=? WHERE revision=? AND organize")
                .bind(name)
                .bind(revision)
                .execute(&self.pool)
                .await?;
        }
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        if !sqlx::query_scalar::<_, bool>(
            "SELECT organize AND revision=? AND backup IS NOT NULL FROM workbench_automation",
        )
        .bind(revision)
        .fetch_one(&mut *tx)
        .await?
        {
            return Ok(());
        }
        sqlx::query(
            "INSERT INTO customer_rest(contact_id,last_outreach)
            SELECT contact_id,last_outreach FROM outreach_only o WHERE NOT EXISTS(SELECT 1 FROM opportunity_members om WHERE om.contact_id=o.contact_id)
            ON CONFLICT(contact_id) DO UPDATE SET last_outreach=excluded.last_outreach,
            since=unixepoch(),sleeping=1,reason='no_reply',revision=revision+1
            WHERE customer_rest.last_outreach<excluded.last_outreach",
        )
        .execute(&mut *tx)
        .await?;
        let rows=sqlx::query("SELECT d.id,e.id message_id,d.asset_ids_json,length(cast(e.body_text AS blob)) bytes
            FROM outreach_only o JOIN customer_rest r ON r.contact_id=o.contact_id AND r.sleeping
            JOIN email_messages e ON e.contact_id=o.contact_id JOIN email_outbox_jobs j ON j.id=e.outbox_id
            JOIN email_drafts d ON d.id=j.draft_id AND d.revision=j.revision AND d.contact_id=e.contact_id
            WHERE NOT EXISTS(SELECT 1 FROM opportunity_members om WHERE om.contact_id=o.contact_id) AND o.last_outreach<=unixepoch()-15552000 AND d.state='smtp_accepted'
            AND NOT EXISTS(SELECT 1 FROM mail_retention t WHERE t.draft_id=d.id)
            ORDER BY e.submitted_at,e.id LIMIT 50").fetch_all(&mut *tx).await?;
        for row in &rows {
            let id: String = row.get("id");
            let message: String = row.get("message_id");
            let assets: String = row.get("asset_ids_json");
            sqlx::query("INSERT INTO mail_retention(draft_id,message_id,body_bytes) VALUES(?,?,?)")
                .bind(&id)
                .bind(&message)
                .bind(row.get::<i64, _>("bytes"))
                .execute(&mut *tx)
                .await?;
            sqlx::query("UPDATE email_messages SET body_text='' WHERE id=?")
                .bind(message)
                .execute(&mut *tx)
                .await?;
            sqlx::query("UPDATE email_drafts SET body_text='',asset_ids_json='[]',attachments_json='[]' WHERE id=?")
                .bind(id).execute(&mut *tx).await?;
            sqlx::query("INSERT OR IGNORE INTO retired_objects SELECT sha256,size FROM mail_assets WHERE id IN (SELECT value FROM json_each(?))")
                .bind(&assets).execute(&mut *tx).await?;
            sqlx::query("DELETE FROM mail_assets WHERE agent_allowed=0 AND id IN (SELECT value FROM json_each(?))
                AND NOT EXISTS(SELECT 1 FROM email_drafts d,json_each(d.asset_ids_json) a WHERE a.value=mail_assets.id)")
                .bind(assets).execute(&mut *tx).await?;
        }
        tx.commit().await?;
        // Only remove immutable objects after the referencing transaction has committed.
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        if !sqlx::query_scalar::<_, bool>(
            "SELECT organize AND revision=? FROM workbench_automation",
        )
        .bind(revision)
        .fetch_one(&mut *tx)
        .await?
        {
            return Ok(());
        }
        let objects: Vec<(String, i64)> =
            sqlx::query_as("SELECT sha256,size FROM retired_objects LIMIT 50")
                .fetch_all(&mut *tx)
                .await?;
        for (sha, size) in &objects {
            let used:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM mail_assets WHERE sha256=?1 UNION ALL SELECT 1 FROM customer_documents WHERE sha256=?1 UNION ALL SELECT 1 FROM inbox_messages WHERE full_sha256=?1 UNION ALL SELECT 1 FROM external_sent_messages WHERE object_hash=?1)")
                .bind(sha).fetch_one(&mut *tx).await?;
            if !used {
                let root = self.objects()?;
                let path = attachments::object_path(root, sha)
                    .await
                    .map_err(attachments::file_error)?;
                match attachments::read_object(root, sha, *size as usize).await {
                    Ok(_) => tokio::fs::remove_file(path)
                        .await
                        .map_err(attachments::file_error)?,
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                    Err(e) => return Err(attachments::file_error(e)),
                }
            }
            sqlx::query("DELETE FROM retired_objects WHERE sha256=?")
                .bind(sha)
                .execute(&mut *tx)
                .await?;
        }
        if rows.len() < 50 && objects.len() < 50 {
            sqlx::query("UPDATE workbench_automation SET last_run=unixepoch(),last_error=NULL WHERE revision=?").bind(revision).execute(&mut *tx).await?;
        }
        tx.commit().await?;
        Ok(())
    }
}
