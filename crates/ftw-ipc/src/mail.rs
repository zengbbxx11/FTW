use serde::{Deserialize, Serialize};
use std::fmt;

#[derive(Deserialize, Serialize)]
#[serde(transparent)]
pub struct Secret(pub String);

impl fmt::Debug for Secret {
    fn fmt(&self, output: &mut fmt::Formatter<'_>) -> fmt::Result {
        output.write_str("<redacted>")
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Attachment {
    pub filename: String,
    pub content_base64: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct DraftInput {
    pub contact_id: String,
    pub account_id: String,
    pub recipient: String,
    pub subject: String,
    pub body: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub business_purpose: Option<String>,
    #[serde(default)]
    pub attachments: Vec<Attachment>,
    #[serde(default)]
    pub replace_attachments: bool,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ReplyDraftInput {
    pub inbox_message_id: String,
    pub subject: Option<String>,
    pub body: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub business_purpose: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct TemplateInput {
    pub name: String,
    pub purpose: String,
    pub subject: String,
    pub body: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub enum TemplateChange {
    Save {
        id: Option<String>,
        expected_revision: Option<i64>,
        input: TemplateInput,
    },
    Archive {
        id: String,
        expected_revision: i64,
        archived: bool,
    },
}

#[derive(Debug, Deserialize, Serialize)]
pub struct Template {
    pub id: String,
    pub revision: i64,
    pub archived_at: Option<i64>,
    #[serde(flatten)]
    pub input: TemplateInput,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct AccountUpdate {
    pub id: String,
    pub name: String,
    pub email: String,
    pub host: String,
    pub port: u16,
    pub security: String,
    pub username: String,
    pub password: Option<Secret>,
}

#[derive(Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct AgentMailPolicy {
    pub revision: i64,
    pub mode: String,
    pub accounts: Vec<String>,
    pub purposes: Vec<String>,
    pub daily_limit: u16,
    pub task_limit: u16,
    pub interval_seconds: u16,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct AccountLimitChange {
    pub id: String,
    pub expected_limit: u16,
    pub daily_limit: u16,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct SendQuota {
    pub account_id: String,
    pub account_limit: u16,
    pub account_used: usize,
    pub account_queued: usize,
    pub account_remaining: usize,
    pub account_next_release_at: Option<i64>,
    pub agent_used: usize,
    pub agent_queued: usize,
    pub agent_remaining: usize,
    pub remaining: usize,
    pub next_release_at: Option<i64>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct RegisteredAgent {
    pub id: String,
    pub name: String,
    pub revoked: bool,
    #[serde(default)]
    pub automatic: bool,
    #[serde(default)]
    pub paused: bool,
    #[serde(default)]
    pub last_seen_at: Option<i64>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct PolicyReview {
    pub id: String,
    pub state: String,
    pub outcome: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum DraftFolder {
    Drafts,
    Returned,
    Trash,
    Submissions,
    Accepted,
    Queue,
    Failed,
    Unknown,
    Bounced,
    Handled,
    Unclassified,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub enum Command {
    Automation { input: Automation },
    AgentMailSettings,
    ListTemplates {
        purpose: String,
        offset: u32,
        archived: bool,
    },
    GetTemplate {
        id: String,
    },
    SaveTemplate {
        id: Option<String>,
        expected_revision: Option<i64>,
        input: TemplateInput,
    },
    SetTemplateArchive {
        id: String,
        expected_revision: i64,
        archived: bool,
    },
    RenderTemplate {
        id: String,
        contact_id: String,
    },
    PreviewTemplate {
        input: TemplateInput,
        contact_id: String,
    },
    ImportCustomerDocuments {
        contact_id: String,
        paths: Vec<String>,
    },
    ExportCustomerDocument {
        id: String,
        destination: String,
    },
    PreviewCustomerImage {
        id: String,
        offset: u32,
    },
    ExportOutboundAttachment {
        id: String,
        index: u16,
        destination: String,
    },
    ImportAssets {
        paths: Vec<String>,
    },
    ListAssets,
    PrepareDraftAssets {
        id: String,
        revision: i64,
    },
    CustomerDocumentAsset {
        contact_id: String,
        document_id: String,
    },
    ListSuppression {
        offset: u32,
    },
    SetAssetAccess {
        id: String,
        allowed: bool,
    },
    SaveDraftWithAssets {
        id: Option<String>,
        input: DraftInput,
        asset_ids: Vec<String>,
    },
    UpdateDraft {
        id: String,
        expected_revision: i64,
        input: DraftInput,
        asset_ids: Option<Vec<String>>,
    },
    SetAgentMailPolicy {
        policy: AgentMailPolicy,
        #[serde(default)]
        agent_ids: Option<Vec<String>>,
        #[serde(default)]
        account_limits: Vec<AccountLimitChange>,
    },
    CancelMailPolicyReview {
        id: String,
    },
    RegisterMailAgent {
        name: String,
        token: Secret,
    },
    RevokeMailAgent {
        id: String,
    },
    SetAgentPaused {
        id: String,
        paused: bool,
    },
    ListAccounts,
    SaveAccount {
        name: String,
        email: String,
        host: String,
        port: u16,
        security: String,
        username: String,
        password: Secret,
    },
    UpdateAccount {
        input: AccountUpdate,
    },
    DeleteAccount {
        id: String,
    },
    ReplacePassword {
        id: String,
        password: Secret,
    },
    SetAccountPreferences {
        id: String,
        daily_limit: Option<u16>,
        signature: String,
    },
    SetDefaultSender {
        id: String,
    },
    TestAccount {
        id: String,
    },
    ListDrafts {
        contact_id: Option<String>,
        offset: u32,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        folder: Option<DraftFolder>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        keyword: Option<String>,
    },
    QueueSummary {
        contact_id: Option<String>,
    },
    FileWorkspace {
        contact_id: Option<String>,
        #[serde(default)]
        exact_filename: bool,
        keyword: String,
        direction: String,
        offset: u32,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        document_id: Option<String>,
    },
    GetDraft {
        id: String,
    },
    ReplyPurposeSuggestion {
        inbox_message_id: String,
    },
    SetBusinessPurpose {
        job_id: String,
        expected_revision: i64,
        purpose: Option<String>,
    },
    SaveDraft {
        id: Option<String>,
        input: DraftInput,
    },
    CreateReplyDraft {
        input: ReplyDraftInput,
        #[serde(default)]
        asset_ids: Vec<String>,
    },
    RequestApproval {
        id: String,
        #[serde(default)]
        expected: Option<DraftVersion>,
    },
    ApproveReviewed {
        id: String,
        expected: DraftVersion,
        digest: String,
    },
    OpenApproval {
        id: String,
    },
    RejectDraft {
        id: String,
        expected_revision: i64,
        expected_epoch: String,
        reason: String,
    },
    SetDraftTrashed {
        id: String,
        expected_revision: i64,
        expected_epoch: String,
        trashed: bool,
    },
    SendApproved {
        id: String,
    },
    SetSuppression {
        target: String,
        blocked: bool,
    },
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub enum AgentCommand {
    Automation { input: Automation },
    ListTemplates {
        purpose: String,
        offset: u32,
    },
    RenderTemplate {
        id: String,
        contact_id: String,
    },
    ListAssets {
        token: Secret,
    },
    AttachDraftAssets {
        token: Secret,
        id: String,
        revision: i64,
        asset_ids: Vec<String>,
    },
    CheckOutreach {
        recipient: String,
    },
    SendAuthorized {
        token: Secret,
        id: String,
        revision: i64,
        purpose: String,
        task_id: String,
        request_id: String,
    },
    ListCustomers {
        query: Box<crate::crm::ContactQuery>,
    },
    GetCustomer {
        id: String,
    },
    ListAccounts,
    ListDrafts {
        contact_id: Option<String>,
        offset: u32,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        folder: Option<DraftFolder>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        keyword: Option<String>,
    },
    GetDraft {
        id: String,
    },
    ListPending {
        offset: u32,
    },
    CreateDraft {
        #[serde(default)]
        request_id: Option<String>,
        contact_id: String,
        account_id: String,
        recipient: String,
        subject: String,
        body: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        business_purpose: Option<String>,
    },
    RequestApproval {
        id: String,
    },
    SendApproved {
        id: String,
    },
}

#[derive(Debug, Deserialize, Serialize)]
pub struct Account {
    pub id: String,
    pub name: String,
    pub email: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub host: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub port: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub security: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub username: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub daily_limit: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub signature: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_default: Option<bool>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct CustomerMailFile {
    pub origin: String,
    pub message_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub document_id: Option<String>,
    pub index: u32,
    pub filename: String,
    pub content_type: Option<String>,
    pub size: Option<u32>,
    pub sha256: Option<String>,
    pub contact_id: String,
    pub contact_name: String,
    pub subject: String,
    pub occurred_at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_by: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_by_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct DraftRow {
    #[serde(default)]
    pub handled_at: Option<i64>,
    #[serde(default)]
    pub handling_revision: i64,
    #[serde(default)]
    pub bounced: bool,
    #[serde(default)]
    pub bounce_message_id: Option<String>,
    #[serde(default)]
    pub bounce_status: Option<String>,
    #[serde(default)]
    pub bounce_reason: Option<String>,
    #[serde(default)]
    pub bounce_origin: Option<String>,
    #[serde(default)]
    pub submission_source: Option<String>,
    #[serde(default)]
    pub data_epoch: String,
    #[serde(default)]
    pub trashed_at: Option<i64>,
    #[serde(default)]
    pub manual_review_required: bool,
    #[serde(default)]
    pub approval_expired: bool,
    #[serde(default)]
    pub purpose: String,
    #[serde(default)]
    pub business_purpose: Option<String>,
    #[serde(default)]
    pub business_purpose_revision: i64,
    #[serde(default)]
    pub business_purpose_source: Option<String>,
    #[serde(default)]
    pub job_id: Option<String>,
    #[serde(default)]
    pub task_id: Option<String>,
    #[serde(default)]
    pub agent_name: Option<String>,
    pub id: String,
    pub contact_id: String,
    pub account_id: String,
    pub recipient: String,
    pub subject: String,
    pub state: String,
    pub revision: i64,
    pub source: String,
    pub updated_at: i64,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct AttachmentInfo {
    #[serde(default)]
    pub asset_id: Option<String>,
    pub filename: String,
    pub size: usize,
    pub sha256: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Asset {
    pub id: String,
    pub filename: String,
    pub sha256: String,
    pub size: i64,
    pub content_type: String,
    pub agent_allowed: bool,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct ApprovalAttempt {
    pub id: String,
    pub revision: i64,
    pub state: String,
    pub outcome: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct DraftVersion {
    pub revision: i64,
    pub data_epoch: String,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct DraftEvent {
    pub operation: String,
    pub source: String,
    pub created_at: i64,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct Draft {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub review_digest: Option<String>,
    #[serde(default)]
    pub rejected_revision: Option<i64>,
    #[serde(default)]
    pub recent_events: Vec<DraftEvent>,
    pub approval_attempt: Option<ApprovalAttempt>,
    #[serde(default)]
    pub rejection_reason: Option<String>,
    #[serde(default)]
    pub rejected_at: Option<i64>,
    pub account_active: bool,
    #[serde(flatten)]
    pub row: DraftRow,
    pub sender: String,
    pub body: String,
    pub attachments: Vec<AttachmentInfo>,
    pub expires_at: Option<i64>,
    pub thread_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reply_to_inbox_id: Option<String>,
    pub has_reply: bool,
    pub outcome: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Result {
    Automation { value: serde_json::Value },
    PurposeSuggestion {
        purpose: Option<String>,
    },
    DocumentUploadProgress {
        upload_id: String,
        next_offset: u32,
        document_id: Option<String>,
    },
    DocumentChunk {
        id: String,
        content_base64: String,
        offset: u32,
        next_offset: Option<u32>,
        size: u32,
        sha256: String,
    },
    Templates {
        rows: Vec<Template>,
        has_more: bool,
    },
    Template {
        record: Template,
    },
    TemplateSaved {
        id: String,
        revision: i64,
    },
    RenderedTemplate {
        subject: String,
        body: String,
        missing: Vec<String>,
    },
    ImportedDocuments {
        count: usize,
    },
    Assets {
        rows: Vec<Asset>,
    },
    Suppression {
        rows: Vec<String>,
        has_more: bool,
    },
    OutreachCheck {
        allowed_for_first_outreach: bool,
        outcome: Option<String>,
        contact_ids: Vec<String>,
        same_domain_contact_ids: Vec<String>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        same_domain_contacts: Vec<crate::crm::DevelopmentRelated>,
    },
    AgentMailSettings {
        policy: AgentMailPolicy,
        #[serde(default)]
        quotas: Vec<SendQuota>,
        agents: Vec<RegisteredAgent>,
        review: Option<PolicyReview>,
        automatic_available: bool,
    },
    Accounts {
        rows: Vec<Account>,
    },
    Drafts {
        rows: Vec<DraftRow>,
        has_more: bool,
    },
    QueueSummary {
        queue: i64,
        accepted: i64,
        failed: i64,
        unknown: i64,
    },
    FileWorkspace {
        rows: Vec<CustomerMailFile>,
        has_more: bool,
    },
    Draft {
        record: Box<Draft>,
    },
    Saved {
        id: String,
    },
    ApprovalOpened {
        id: String,
        #[serde(default)]
        attempt_id: String,
    },
    Queued {
        id: String,
        job_id: String,
        state: String,
    },
    ConnectionVerified,
}

#[derive(Deserialize, Serialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Automation {
    pub operation: String,
    pub request_id: Option<String>,
    pub expected_revision: Option<i64>,
    pub subject: Option<String>,
    pub reason: Option<String>,
    pub enabled: Option<bool>,
    pub offset: Option<u32>,
    // WorkBuddy requires an object schema for each tool parameter.
    #[schemars(with = "Option<std::collections::BTreeMap<String, serde_json::Value>>")]
    pub command: Option<serde_json::Value>,
}
impl std::fmt::Debug for Automation {
    fn fmt(&self,f:&mut std::fmt::Formatter<'_>)->std::fmt::Result {f.write_str("Automation([redacted])")}
}
