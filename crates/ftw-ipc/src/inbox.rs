use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Deserialize, Serialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct HandlingTarget {
    pub id: String,
    pub expected_revision: i64,
}

#[derive(Debug, Clone, Copy, Default, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum InboxFilter {
    #[default]
    All,
    Review,
    Unassociated,
    NonCustomer,
    Discovery,
}

/// Shared list parameters used by MCP; empty values retain the original inbox defaults.
#[derive(Debug, Default, Deserialize, Serialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct InboxQuery {
    pub contact_id: Option<String>,
    pub account_id: Option<String>,
    pub keyword: Option<String>,
    pub offset: u32,
    pub filter: InboxFilter,
    pub after: Option<i64>,
    pub include_linked: bool,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub enum Command {
    ListSentFolders {
        account_id: String,
    },
    ConfigureSent {
        account_id: String,
        folder: String,
        history_days: u16,
    },
    SyncSent {
        account_id: String,
    },
    SentStatus {
        account_id: Option<String>,
    },
    ListExternalSent {
        account_id: String,
        offset: u32,
    },
    ExternalSentDetail {
        id: String,
    },
    LoadSentEvidence {
        account_id: String,
        ids: Vec<String>,
    },
    SetExternalOrigin {
        id: String,
        epoch: String,
        revision: i64,
        origin: String,
        note: String,
    },
    StartExternalDownload { id: String },
    DownloadExternalSent {
        id: String,
    },
    ReadExternalSentBody {
        id: String,
        offset: u32,
    },
    ExportExternalSent {
        id: String,
        destination: String,
    },
    SetExternalPurpose {
        target: ExternalTarget,
        purpose: ExternalPurpose,
        contact_id: Option<String>,
        #[serde(default)]
        conflict_resolution: Option<String>,
    },
    DiscoveryDetail {
        id: String,
    },
    ResolveDiscovery {
        target: DiscoveryTarget,
        resolution: DiscoveryResolution,
    },
    DownloadFull {
        id: String,
    },
    ReadBody {
        id: String,
        offset: u32,
    },
    SaveAttachment {
        id: String,
        index: u16,
        destination: String,
    },
    Accounts,
    ReplyUpdates {
        after: Option<i64>,
    },
    Configure {
        account_id: String,
        host: String,
        port: u16,
        username: String,
        password: crate::mail::Secret,
    },
    Test {
        account_id: String,
    },
    Sync {
        account_id: String,
    },
    List {
        account_id: Option<String>,
        contact_id: Option<String>,
        unmatched: bool,
        offset: u32,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        keyword: Option<String>,
        #[serde(default)]
        filter: InboxFilter,
    },
    Classify {
        targets: Vec<HandlingTarget>,
        non_customer: bool,
    },
    Get {
        id: String,
    },
    ReviewCandidates {
        id: String,
    },
    ReviewLink {
        id: String,
        contact_id: String,
        expected_contact: Option<String>,
        expected_match: String,
        expected_handling_revision: Option<i64>,
    },
    Thread {
        id: String,
        offset: u32,
    },
    Link {
        id: String,
        contact_id: String,
        expected_handling_revision: Option<i64>,
    },
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub enum AgentCommand {
    DiscoveryDetail {
        id: String,
    },
    DiscoveryQueue {
        account_id: Option<String>,
        offset: u32,
        after: Option<i64>,
        #[serde(default)]
        contact_id: Option<String>,
        #[serde(default)]
        keyword: Option<String>,
        #[serde(default)]
        include_linked: bool,
    },
    SyncSent {
        account_id: String,
    },
    SentStatus {
        account_id: Option<String>,
    },
    SubmitDiscovery {
        input: Box<DiscoverySubmission>,
    },
    SyncStatus {
        account_id: Option<String>,
    },
    DownloadFull {
        id: String,
    },
    ReadBody {
        id: String,
        offset: u32,
    },
    Sync {
        account_id: String,
    },
    List {
        contact_id: Option<String>,
        offset: u32,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        account_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        keyword: Option<String>,
        #[serde(default)]
        filter: InboxFilter,
    },
    Thread {
        id: String,
        offset: u32,
    },
}

#[derive(Debug, Deserialize, Serialize)]
pub struct Account {
    pub account_id: String,
    pub display_name: String,
    pub email_address: String,
    pub host: Option<String>,
    pub port: Option<u16>,
    pub username: Option<String>,
    pub last_sync: Option<i64>,
    pub outcome: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct Row {
    pub id: String,
    pub account_id: String,
    pub contact_id: Option<String>,
    pub contact_name: Option<String>,
    pub thread_id: String,
    pub sender: String,
    pub subject: String,
    pub received_at: i64,
    pub kind: String,
    pub received: bool,
    #[serde(default)]
    pub message_role: String,
    #[serde(default)]
    pub match_state: String,
    #[serde(default)]
    pub body_complete: bool,
    #[serde(default)]
    pub download_outcome: Option<String>,
    #[serde(default)]
    pub non_customer: bool,
    #[serde(default)]
    pub handling_revision: i64,
    #[serde(default, skip_serializing_if = "is_false")]
    pub discovery_pending: bool,
}

fn is_false(value: &bool) -> bool { !*value }

#[derive(Debug, Deserialize, Serialize)]
pub struct ReviewCandidate {
    pub id: String,
    pub name: String,
    pub company: String,
    pub country: String,
    pub exact_sender: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub suggested_by: Vec<String>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct Message {
    #[serde(flatten)]
    pub row: Row,
    pub body: String,
    pub attachments: Vec<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Result {
    SentFolders {
        rows: Vec<SentFolder>,
    },
    SentStatus {
        rows: Vec<SentStatus>,
    },
    DownloadStarted { id: String },
    ExternalSentRows {
        rows: Vec<ExternalSent>,
        has_more: bool,
    },
    ExternalSent {
        record: Box<ExternalSent>,
    },
    DiscoveryQueue {
        rows: Vec<Row>,
        next_offset: Option<u32>,
        next_cursor: Option<i64>,
        epoch: String,
    },
    DiscoveryRecord {
        record: Box<DiscoveryRecord>,
    },
    DiscoverySaved {
        id: String,
        contact_id: Option<String>,
        lead_id: Option<String>,
    },
    DiscoveryDuplicates {
        matches: Vec<crate::crm::Duplicate>,
    },
    ReplyUpdates {
        cursor: i64,
        count: i64,
    },
    SyncStatus {
        rows: Vec<SyncStatus>,
    },
    Body {
        text: String,
        next_offset: Option<u32>,
    },
    Accounts {
        rows: Vec<Account>,
    },
    Rows {
        rows: Vec<Row>,
        has_more: bool,
    },
    ReviewCandidates {
        rows: Vec<ReviewCandidate>,
    },
    Message {
        record: Box<Message>,
    },
    Thread {
        messages: Vec<Message>,
        has_more: bool,
    },
    Saved {
        id: String,
    },
    SyncStarted {
        account_id: String,
    },
    ConnectionVerified,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct SyncStatus {
    pub account_id: String,
    pub configured: bool,
    pub last_sync: Option<i64>,
    pub outcome: Option<String>,
    pub complete: bool,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum DiscoveryClassification {
    BusinessReply,
    OrdinaryReply,
    Declined,
    Unsubscribe,
    Automatic,
    Bounce,
}

impl DiscoveryClassification {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::BusinessReply => "business_reply",
            Self::OrdinaryReply => "ordinary_reply",
            Self::Declined => "declined",
            Self::Unsubscribe => "unsubscribe",
            Self::Automatic => "automatic",
            Self::Bounce => "bounce",
        }
    }

    pub fn is_contact(self) -> bool {
        matches!(
            self,
            Self::BusinessReply | Self::OrdinaryReply | Self::Declined
        )
    }
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct DiscoveryTarget {
    pub message_id: String,
    pub epoch: String,
    pub handling_revision: i64,
    pub revision: i64,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct DiscoverySubmission {
    pub request_id: String,
    pub target: DiscoveryTarget,
    pub classification: DiscoveryClassification,
    pub note: String,
    pub contact_id: Option<String>,
    pub candidate: Option<crate::crm::LeadInput>,
    pub external_sent_id: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(tag = "decision", rename_all = "snake_case", deny_unknown_fields)]
pub enum DiscoveryResolution {
    ConfirmBounce {
        job_id: String,
        note: String,
    },
    Confirm {
        classification: DiscoveryClassification,
        note: String,
        contact_id: Option<String>,
        contact: Option<Box<crate::crm::ContactInput>>,
        #[serde(default)]
        fields: Vec<crate::fields::Entry>,
        #[serde(default)]
        confirmed_relationship: bool,
        external_sent_id: Option<String>,
    },
    Reject {
        note: String,
    },
    Reopen,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct BounceCandidate {
    pub job_id: String,
    pub contact_id: String,
    pub recipient: String,
    pub subject: String,
    pub submitted_at: i64,
    pub status: String,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct DiscoveryRecord {
    #[serde(default)]
    pub bounce_candidate: Option<BounceCandidate>,
    pub target: DiscoveryTarget,
    pub state: Option<String>,
    pub classification: Option<String>,
    pub note: String,
    pub contact_id: Option<String>,
    pub lead_id: Option<String>,
    pub external_sent_id: Option<String>,
    pub sent: Vec<ExternalSent>,
    pub contacts: Vec<ReviewCandidate>,
    pub proposed: Option<crate::crm::LeadInput>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct SentFolder {
    pub name: String,
    pub recommended: bool,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct SentStatus {
    #[serde(default)] pub indexed: i64,
    #[serde(default)] pub ftw_copies: i64,
    #[serde(default)] pub external: i64,
    #[serde(default)] pub duplicate_copies: i64,
    #[serde(default)] pub pending_recipients: i64,
    pub account_id: String,
    pub folder: String,
    pub history_days: u16,
    pub coverage_start: i64,
    pub last_sync: Option<i64>,
    pub outcome: Option<String>,
    pub complete: bool,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct ExternalTarget {
    pub id: String,
    pub recipient: String,
    pub revision: i64,
    pub epoch: String,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ExternalPurpose {
    Unknown,
    Outreach,
    Business,
}

impl ExternalPurpose {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Unknown => "unknown",
            Self::Outreach => "outreach",
            Self::Business => "business",
        }
    }
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
pub struct ExternalSent {
    #[serde(default)] pub origin: String,
    #[serde(default)] pub origin_note: String,
    #[serde(default)] pub origin_revision: i64,
    #[serde(default)] pub client_hint: Option<String>,
    #[serde(default)] pub message_group: Option<String>,
    #[serde(default)] pub tracking_group: Option<String>,
    #[serde(default)] pub text_hash: Option<String>,
    #[serde(default)] pub preview_only: bool,
    #[serde(default)] pub futern_marker: bool,
    #[serde(default)] pub message_size: Option<i64>,
    pub id: String,
    pub account_id: String,
    pub sender: String,
    pub subject: String,
    pub sent_at: i64,
    #[serde(default)]
    pub internal_date: i64,
    #[serde(default)]
    pub sent_at_source: String,
    pub original_saved: bool,
    #[serde(default)]
    pub download_status: Option<String>,
    pub trusted: bool,
    pub conflict: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reference_match: Option<bool>,
    pub local_message_id: Option<String>,
    pub recipients: Vec<ExternalRecipient>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
pub struct ExternalRecipient {
    pub address: String,
    pub purpose: String,
    pub contact_id: Option<String>,
    pub revision: i64,
    #[serde(default)]
    pub conflict_reviewed: bool,
    #[serde(default)]
    pub is_duplicate: bool,
}
