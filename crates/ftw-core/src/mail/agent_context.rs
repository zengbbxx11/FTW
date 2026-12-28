use super::{response, Failure, MailService, Result};
use crate::storage;
use ftw_ipc::{
    agent::{Command, DefinitionKind},
    Response,
};
use serde_json::{json, Value};
use sqlx::Row;

async fn crm_manager(db: &mut sqlx::SqliteConnection, id: &str) -> std::result::Result<bool, sqlx::Error> {
    crate::crm::Actor {
        source: ftw_ipc::crm::Source::Agent,
        id,
        agent_run_id: None,
    }.manages_crm(db).await
}

fn scoped_version(base: String, manager: bool) -> String {
    if manager { format!("{base}:manager") } else { base }
}

impl MailService {
    pub(super) async fn agent_send_access(&self, id: &str) -> Result<ftw_ipc::crm::AgentSendAccess> {
        let mut db = self.pool.acquire().await?;
        let automatic: bool = sqlx::query_scalar("SELECT automatic FROM mail_agent_clients WHERE id=? AND NOT paused AND NOT revoked")
            .bind(id).fetch_optional(&mut *db).await?.unwrap_or(false);
        let policy = super::policy::current(&mut db).await?;
        let active: Vec<String> = sqlx::query_scalar("SELECT id FROM email_accounts WHERE archived_at IS NULL")
            .fetch_all(&mut *db).await?;
        let accounts = policy.accounts.iter().filter(|id| active.contains(id)).cloned().collect();
        Ok(ftw_ipc::crm::AgentSendAccess {
            authorized: policy.mode == "automatic" && automatic && self.ledger.is_some(),
            mode: policy.mode, accounts, purposes: policy.purposes,
        })
    }
    pub(super) async fn agent_context(&self, id: &str) -> Result<Value> {
        let versions = storage::changes(&self.pool).await?;
        let schema_version = storage::schema_version(&self.pool).await?;
        let mut db = self.pool.acquire().await?;
        let (name, automatic): (String, bool) =
            sqlx::query_as("SELECT name,automatic FROM mail_agent_clients WHERE id=?")
                .bind(id)
                .fetch_one(&mut *db)
                .await?;
        let policy = super::policy::current(&mut db).await?;
        let quotas = self.send_quotas(&mut db, policy.daily_limit, None).await?;
        let accounts = sqlx::query(
            "SELECT id,display_name,email_address FROM email_accounts WHERE archived_at IS NULL ORDER BY display_name,id",
        ).map(|row: sqlx::sqlite::SqliteRow| {
            let id: String = row.get("id");
            let authorized = policy.mode == "automatic" && automatic && self.ledger.is_some() && policy.accounts.contains(&id);
            let quota = quotas.iter().find(|quota| authorized && quota.account_id == id);
            json!({"id": id, "name": row.get::<String, _>("display_name"),
                "email": row.get::<String, _>("email_address"),
                "authorized": authorized, "quota": quota})
        }).fetch_all(&mut *db).await?;
        let manager = crm_manager(&mut db, id).await?;
        Ok(json!({
            "kind": "workbench_context", "connected": true, "status": "ready",
            "version": env!("CARGO_PKG_VERSION"), "schema_version": schema_version,
            "agent": {"id": id, "name": name, "autonomous": manager,
                "crm_permissions": {
                    "correct_attribution":manager, "correct_sample_date":manager,
                    "verify_research":manager,"review_knowledge":manager,"review_batches":manager,
                    "manage_priority":manager,"manage_fields_views":manager,
                    "review_customer_changes":manager, "reopen_rejected_leads":manager,
                    "resolve_mail_discovery":manager, "manage_external_sent":manager,
                    "manage_status_colors":manager, "correct_mail_classification":manager,
                    "mail_policy_enforced":true, "impersonate_human":false
                }},
            "modules": ["crm", "mail", "files", "reports", "tasks", "audit","opportunities","orders","operations","coordination"],
            "changes":versions,
            "definitions": {"fields": scoped_version(DefinitionKind::Fields.version(&versions), manager),
                "states": DefinitionKind::States.version(&versions), "views": scoped_version(DefinitionKind::Views.version(&versions), manager)},
            "sender_accounts": accounts,
            "send": {"mode": policy.mode,
                "guidance": "When explicitly asked to send within standing authorization use send_authorized_email directly, even for pending_approval. request_email_approval is for human review only.", "authorized": policy.mode == "automatic" && automatic && self.ledger.is_some(),
                "purposes": policy.purposes, "daily_limit": policy.daily_limit, "task_limit": policy.task_limit,
                "interval_seconds": policy.interval_seconds}
        }))
    }

    pub(super) async fn agent_definitions(
        &self,
        id: &str,
        kind: DefinitionKind,
        known_version: Option<String>,
    ) -> Response {
        let versions = match storage::changes(&self.pool).await {
            Ok(versions) => versions,
            Err(error) => return response(Err(error.into())),
        };
        let manager = match self.pool.acquire().await {
            Ok(mut db) => match crm_manager(&mut db, id).await {
                Ok(v) => v,
                Err(err) => return response(Err(err.into())),
            },
            Err(err) => return response(Err(err.into())),
        };
        let version = scoped_version(kind.version(&versions), manager && !matches!(kind, DefinitionKind::States));
        if known_version.as_deref() == Some(version.as_str()) {
            return agent_data(Ok(
                json!({"kind": "definitions", "version": version, "unchanged": true}),
            ));
        }
        let command = match kind {
            DefinitionKind::Fields => Command::Fields,
            DefinitionKind::States => Command::StateCatalog,
            DefinitionKind::Views => Command::Views,
        };
        match crate::agent::crm_call(&self.pool, command, Some(id)).await {
            Response::Crm { data } => agent_data(Ok(json!({
                "kind": "definitions", "version": version, "unchanged": false, "data": data
            }))),
            result => result,
        }
    }

    pub(super) async fn draft_statuses(&self, ids: Vec<String>) -> Result<Value> {
        if ids.is_empty() || ids.len() > 10 {
            return Err(Failure::Code("invalid_batch_size"));
        }
        let rows = sqlx::query(
            "SELECT requested.value id,d.revision,d.state,d.job_id,j.outcome,d.handled_at,d.handling_revision,d.data_epoch,d.trashed_at,d.manual_review_required,
                    d.effective_business_purpose,d.business_purpose_revision,d.effective_purpose_source,
                    d.bounced,d.bounce_message_id,d.bounce_status,d.bounce_reason,d.bounce_origin,d.submission_source
             FROM json_each(?) requested LEFT JOIN mail_drafts_delivery d ON d.id=requested.value
             LEFT JOIN email_outbox_jobs j ON j.id=d.job_id ORDER BY requested.key",
        ).bind(json!(ids).to_string()).map(|row: sqlx::sqlite::SqliteRow| {
            let id: String = row.get("id");
            let Some(state) = row.get::<Option<String>, _>("state") else {
                return json!({"id": id, "code": "mail_not_found", "retryable": false});
            };
            json!({"id": id, "state": state, "revision": row.get::<i64,_>("revision"),
                "handling_revision": row.get::<i64,_>("handling_revision"), "data_epoch": row.get::<String,_>("data_epoch"),
                "handled_at": row.get::<Option<i64>,_>("handled_at"),
                "trashed_at": row.get::<Option<i64>,_>("trashed_at"), "manual_review_required": row.get::<bool,_>("manual_review_required"),
                "job_id": row.get::<Option<String>,_>("job_id"), "outcome": row.get::<Option<String>,_>("outcome"),
                "business_purpose": row.get::<Option<String>,_>("effective_business_purpose"),
                "business_purpose_revision": row.get::<i64,_>("business_purpose_revision"),
                "business_purpose_source": row.get::<Option<String>,_>("effective_purpose_source"),
                "bounced": row.get::<bool,_>("bounced"),
                "bounce_message_id": row.get::<Option<String>,_>("bounce_message_id"),
                "bounce_status": row.get::<Option<String>,_>("bounce_status"),
                "bounce_reason": row.get::<Option<String>,_>("bounce_reason"),
                "bounce_origin": row.get::<Option<String>,_>("bounce_origin"),
                "submission_source": row.get::<Option<String>,_>("submission_source")})
        }).fetch_all(&self.pool).await?;
        Ok(json!({"kind": "draft_statuses", "rows": rows}))
    }
}

pub(super) fn agent_data(result: Result<Value>) -> Response {
    match result {
        Ok(data) => Response::AgentData { data },
        Err(error) => response(Err(error)),
    }
}
