//! Mail-specific MCP request adapters. Business rules stay in Core and shared IPC types.
use schemars::JsonSchema;
use serde::Deserialize;

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(super) struct BusinessPurposeInput {
    pub(super) job_id: String,
    pub(super) expected_revision: i64,
    pub(super) purpose: Option<String>,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(super) struct MailTaskPage {
    pub(super) task_id: String,
    pub(super) agent_id: Option<String>,
    #[serde(default)]
    pub(super) offset: u32,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(super) struct AttachmentPage {
    pub(super) source: ftw_ipc::agent::MailAttachmentSource,
    pub(super) message_id: String,
    pub(super) index: u16,
    #[serde(default)]
    pub(super) offset: u32,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(super) struct ReplySuggestion {
    pub(super) message_id: String,
    pub(super) contact_id: String,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(super) struct MailJobUpdate {
    pub(super) job_id: String,
    pub(super) action: ftw_ipc::data::MailJobAction,
    /// Required for archive/unarchive. Use handling_revision, not the draft revision.
    pub(super) expected_revision: Option<i64>,
    /// Required for archive/unarchive. Use data_epoch from the same record.
    pub(super) expected_epoch: Option<String>,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(super) struct InboxBodyInput {
    pub(super) message_id: String,
    #[serde(default)]
    pub(super) offset: u32,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(super) struct DraftAssets {
    pub(super) draft_id: String,
    pub(super) revision: i64,
    pub(super) asset_ids: Vec<String>,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(super) struct OutreachCheck {
    pub(super) recipient: String,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(super) struct AuthorizedDraft {
    pub(super) draft_id: String,
    pub(super) revision: i64,
    #[schemars(
        description = "first_outreach, outreach_followup, quote_communication, sample_communication, or other_business"
    )]
    pub(super) purpose: String,
    pub(super) task_id: String,
    pub(super) request_id: String,
}

#[derive(Default, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub(super) struct DraftQuery {
    pub(super) contact_id: Option<String>,
    pub(super) offset: u32,
    pub(super) folder: Option<ftw_ipc::mail::DraftFolder>,
    pub(super) keyword: Option<String>,
}
