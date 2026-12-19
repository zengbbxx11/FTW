use super::{Command, Failure, MailService, Reply, Result};
use crate::storage::backup;
use ftw_ipc::{agent::LOCAL_AGENT_ID, mail::Automation};
use serde_json::{json, Value};
use sqlx::{Row, SqliteConnection};

const DENIED: Failure = Failure::Code("automation_denied");
const CONFLICT: Failure = Failure::Code("automation_conflict");
const INVALID: Failure = Failure::Code("automation_invalid");

pub(super) async fn edited_return(
    db: &mut SqliteConnection,
    agent: &str,
    id: &str,
) -> Result<bool> {
    if agent != LOCAL_AGENT_ID {
        return Ok(false);
    }
    Ok(sqlx::query_scalar("SELECT autonomous AND EXISTS(SELECT 1 FROM audit_logs e
        WHERE e.entity='email_draft' AND e.entity_id=? AND e.operation='edit' AND e.rowid>(
        SELECT max(rowid) FROM audit_logs WHERE entity='email_draft' AND entity_id=e.entity_id AND operation='reject'))
        FROM workbench_automation").bind(id).fetch_one(db).await?)
}

fn reply(value: Value) -> Reply {
    Reply::Automation { value }
}
fn encoded(data: impl serde::Serialize) -> Result<Reply> {
    serde_json::to_value(data).map(reply).map_err(|_| INVALID)
}

impl MailService {
    pub(super) async fn automation(&self, input: Automation, agent: bool) -> Result<Reply> {
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        super::policy::ensure_local_agent(&mut tx).await?;
        let (enabled,organize,revision,paused,last_run,error):(bool,bool,i64,bool,Option<i64>,Option<String>)=
            sqlx::query_as("SELECT autonomous,organize,workbench_automation.revision,paused OR revoked,last_run,last_error FROM workbench_automation,mail_agent_clients WHERE mail_agent_clients.id=?")
            .bind(LOCAL_AGENT_ID).fetch_one(&mut *tx).await?;
        let op = input.operation.as_str();
        if op == "status" {
            tx.commit().await?;
            if agent && (!enabled || paused) {
                return Ok(reply(json!({"autonomous":enabled,"paused":paused})));
            }
            let (rest,cleaned,bytes):(i64,i64,i64)=sqlx::query_as("SELECT (SELECT count(*) FROM customer_rest WHERE sleeping),count(*),coalesce(sum(body_bytes),0) FROM mail_retention").fetch_one(&self.pool).await?;
            return Ok(reply(
                json!({"autonomous":enabled,"paused":paused,"organize":organize,"revision":revision,"last_run":last_run,"error":error,"sleeping":rest,"cleaned":cleaned,"body_bytes":bytes}),
            ));
        }
        if agent && (!enabled || (paused && op != "resume")) {
            return Err(DENIED);
        }
        let subject = input.subject.as_deref().unwrap_or_default();
        let root = self.workspace.as_deref().ok_or(INVALID)?;
        match op {
            "sleeping" => {
                let rows=sqlx::query("SELECT r.*,c.display_name,(SELECT count(*) FROM inbox_messages i WHERE i.contact_id=c.id AND i.rowid>r.reviewed_row) pending
                   FROM customer_rest r JOIN contacts c ON r.contact_id=c.id WHERE r.sleeping AND (?1='' OR c.id=?1)
                   AND c.archived_at IS NULL ORDER BY pending DESC,r.since DESC,c.id LIMIT 50 OFFSET ?2")
                   .bind(subject).bind(input.offset.unwrap_or_default()).fetch_all(&mut *tx).await?;
                return Ok(reply(Value::Array(rows.into_iter().map(|r|json!({"id":r.get::<String,_>("contact_id"),"name":r.get::<String,_>("display_name"),
                    "revision":r.get::<i64,_>("revision"),"since":r.get::<i64,_>("since"),"reason":r.get::<String,_>("reason"),"pending":r.get::<i64,_>("pending")})).collect())));
            }
            "policy" => {
                tx.commit().await?;
                return self.policy_settings().await;
            }
            "backups" => return encoded(backup::list(root).map_err(|_| INVALID)?),
            _ => {}
        }
        let reason = input.reason.as_deref().unwrap_or("").trim();
        if agent
            && (reason.is_empty()
                || reason.len() > 800
                || input
                    .request_id
                    .as_deref()
                    .is_none_or(|k| k.trim().is_empty() || k.len() > 96))
        {
            return Err(INVALID);
        }
        let logged=sqlx::query("INSERT OR IGNORE INTO automation_history(source,operation,subject,reason,request_id) VALUES(?,?,?,?,?)")
            .bind(if agent{"agent"}else{"manual"}).bind(op).bind(subject).bind(reason).bind(input.request_id.as_deref()).execute(&mut *tx).await?;
        if logged.rows_affected() != 1 {
            return Err(Failure::Code("automation_request_seen"));
        }
        match op {
            "autonomous" | "organize" => {
                if input.expected_revision != Some(revision) {
                    return Err(CONFLICT);
                }
                let value = input.enabled.ok_or(INVALID)?;
                if op == "autonomous" {
                    if agent {
                        return Err(DENIED);
                    }
                    let mut policy = super::policy::current(&mut tx).await?;
                    if value {
                        if self.ledger.is_none() {
                            return Err(Failure::Code("agent_send_history_unavailable"));
                        }
                        if policy.mode != "automatic" {
                            policy.accounts=sqlx::query_scalar("SELECT id FROM email_accounts WHERE archived_at IS NULL ORDER BY id").fetch_all(&mut *tx).await?;
                            policy.purposes = super::policy::PURPOSES
                                .iter()
                                .map(|s| s.to_string())
                                .collect();
                        }
                        if !policy.accounts.is_empty() {
                            policy.mode = "automatic".into();
                        }
                    } else {
                        policy.mode = "manual".into();
                    }
                    super::policy::validate(&mut tx, &policy, policy.revision).await?;
                    super::policy::apply_policy(&mut tx, &policy, &[LOCAL_AGENT_ID.to_owned()])
                        .await?;
                    sqlx::query("UPDATE workbench_automation SET autonomous=?,revision=revision+1")
                        .bind(value)
                        .execute(&mut *tx)
                        .await?;
                } else {
                    sqlx::query("UPDATE workbench_automation SET organize=?,last_error=NULL,last_run=NULL,revision=revision+1").bind(value).execute(&mut *tx).await?;
                }
                tx.commit().await?;
                return Ok(reply(json!({"saved":true})));
            }
            "wake" | "keep" => {
                let result=sqlx::query("UPDATE customer_rest SET sleeping=?,reason=?,revision=revision+1,
                    reviewed_row=coalesce((SELECT max(rowid) FROM inbox_messages WHERE contact_id=?3),0)
                    WHERE contact_id=?3 AND revision=?4 AND sleeping AND EXISTS(SELECT 1 FROM contacts WHERE id=?3 AND archived_at IS NULL)")
                    .bind(op=="keep").bind(reason).bind(subject).bind(input.expected_revision).execute(&mut *tx).await?;
                if result.rows_affected() != 1 {
                    return Err(CONFLICT);
                }
                tx.commit().await?;
                return Ok(reply(json!({"saved":true})));
            }
            _ => tx.commit().await?,
        }
        match op {
            "pause" | "resume" => {
                self.set_agent_paused(LOCAL_AGENT_ID.into(), op == "pause")
                    .await
            }
            "backup" => {
                let file = backup::create_manual(&self.pool, root)
                    .await
                    .map_err(|_| Failure::Code("backup_create_failed"))?;
                Ok(reply(
                    json!({"filename":file.file_name().and_then(|s|s.to_str())}),
                ))
            }
            "restore" => {
                if !backup::list(root)
                    .map_err(|_| INVALID)?
                    .iter()
                    .any(|b| b.filename == subject)
                {
                    return Err(INVALID);
                }
                if sqlx::query_scalar::<_,bool>("SELECT EXISTS(SELECT 1 FROM email_outbox_jobs WHERE state IN ('sending','queued','delivery_unknown'))").fetch_one(&self.pool).await?{return Err(Failure::Code("backup_mail_busy"))}
                let result = self.restore(root, subject).await.map_err(Failure::Code)?;
                Ok(reply(json!({"restored":result})))
            }
            "discovery" if agent => {
                #[derive(serde::Deserialize)]
                struct Decision {
                    target: ftw_ipc::inbox::DiscoveryTarget,
                    resolution: ftw_ipc::inbox::DiscoveryResolution,
                }
                let d: Decision =
                    serde_json::from_value(input.command.ok_or(INVALID)?).map_err(|_| INVALID)?;
                encoded(
                    Box::pin(super::inbox::discovery::resolve_as(
                        &self.pool,
                        d.target,
                        d.resolution,
                        crate::crm::Actor {
                            source: ftw_ipc::crm::Source::Agent,
                            id: LOCAL_AGENT_ID,
                            agent_run_id: None,
                        },
                    ))
                    .await?,
                )
            }
            "crm" if agent => {
                use ftw_ipc::crm::Command as C;
                let c: C =
                    serde_json::from_value(input.command.ok_or(INVALID)?).map_err(|_| INVALID)?;
                if !matches!(c, C::ListAgentChanges { .. } | C::ResolveAgentChange { .. }) {
                    return Err(DENIED);
                }
                encoded(
                    Box::pin(crate::crm::dispatch(
                        &self.pool,
                        c,
                        crate::crm::Actor {
                            source: ftw_ipc::crm::Source::Agent,
                            id: LOCAL_AGENT_ID,
                            agent_run_id: None,
                        },
                    ))
                    .await,
                )
            }
            "inbox" if agent => {
                use ftw_ipc::inbox::Command as C;
                let c: C =
                    serde_json::from_value(input.command.ok_or(INVALID)?).map_err(|_| INVALID)?;
                if !matches!(
                    c,
                    C::Configure { .. }
                        | C::Test { .. }
                        | C::ConfigureSent { .. }
                        | C::ListSentFolders { .. }
                        | C::SetExternalPurpose { .. }
                        | C::ReviewLink { .. }
                        | C::Classify { .. }
                ) {
                    return Err(DENIED);
                }
                encoded(Box::pin(self.inbox(c)).await)
            }
            "mail" if agent => {
                let command: Command =
                    serde_json::from_value(input.command.ok_or(INVALID)?).map_err(|_| INVALID)?;
                match command {
                    Command::SetAgentMailPolicy { .. }
                    | Command::SetSuppression { .. }
                    | Command::ListSuppression { .. }
                    | Command::SetAssetAccess { .. }
                    | Command::ListAccounts
                    | Command::SaveAccount { .. }
                    | Command::UpdateAccount { .. }
                    | Command::DeleteAccount { .. }
                    | Command::ReplacePassword { .. }
                    | Command::SetAccountPreferences { .. }
                    | Command::SetDefaultSender { .. }
                    | Command::TestAccount { .. } => Box::pin(self.desktop_call(command, 0)).await,
                    _ => Err(DENIED),
                }
            }
            _ => Err(INVALID),
        }
    }
}
