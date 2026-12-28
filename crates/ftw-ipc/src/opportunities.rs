use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub enum Command {
    List {
        #[serde(default)]
        filter: Filter,
        #[serde(default)]
        offset: u32,
    },
    Receipt {
        request_id: String,
    },
    Today {
        through: i64,
        #[serde(default)]
        offset: u32,
    },
    Candidates {
        company_id: String,
        contact_id: String,
        keyword: String,
        offset: u32,
    },
    Get {
        id: String,
    },
    /// Available original records for a confirmed participant.
    Sources {
        contact_id: String,
        #[serde(default)]
        keyword: String,
        mail_id: Option<String>,
        #[serde(default)]
        offset: u32,
    },
    History {
        id: String,
        #[serde(default)]
        offset: u32,
    },
    /// Complete replacement, including participants, promises and references.
    Save {
        request_id: String,
        id: Option<String>,
        expected_epoch: String,
        expected_revision: Option<i64>,
        input: Box<Input>,
    },
}
impl Command {
    pub fn request_id(&self) -> Option<&str> {
        match self {
            Self::Save { request_id, .. } => Some(request_id),
            _ => None,
        }
    }
}
#[derive(Debug, Default, Deserialize, Serialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct Filter {
    pub contact_id: String,
    pub company_id: String,
    pub keyword: String,
    pub source: String,
    /// active (default), all, archived, review, paid_sample, or an exact status.
    pub status: String,
    pub due_before: Option<i64>,
    pub link_kind: String,
    pub link_id: String,
}
#[derive(Debug, Clone, Default, Deserialize, Serialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Input {
    pub contact_id: String,
    pub title: String,
    pub need: String,
    pub product: String,
    /// pending (unverified, excluded from reports), inquiry, quoted, testing, negotiating, paused, won or lost
    pub status: String,
    pub evidence: String,
    pub occurred_at: i64,
    pub progress: String,
    pub next_step: String,
    pub reason: String,
    pub resume_when: String,
    pub enterprise_source: String,
    pub source: String,
    #[serde(default)]
    pub quantity: String,
    #[serde(default)]
    pub budget: String,
    pub previous_id: Option<String>,
    pub won_at: Option<i64>,
    pub decision_basis: String,
    pub archived: bool,
    /// Additional contacts with verified membership of the same formal company.
    pub participants: Vec<String>,
    pub links: Vec<Link>,
    pub commitments: Vec<Commitment>,
}
#[derive(Debug, Clone, Deserialize, Serialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Link {
    /// activity (including mail and quotes) or order (including samples)
    pub kind: String,
    pub id: String,
    pub revision: i64,
    pub scope: String,
    /// Explicit share of a confirmed bulk order total in its original currency.
    pub allocation: Option<String>,
}
#[derive(Debug, Clone, Deserialize, Serialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Commitment {
    pub id: String,
    pub party: String,
    pub text: String,
    pub basis: String,
    /// Unix seconds. Use local midnight for date-only commitments.
    pub due_at: Option<i64>,
    pub date_only: bool,
    pub zone: String,
    /// open, done, cancelled
    pub state: String,
    pub outcome: String,
}
#[derive(Debug, Deserialize, Serialize, JsonSchema)]
pub struct Task {
    pub id: String,
    pub title: String,
    pub item: String,
    pub party: String,
    pub due_at: Option<i64>,
    pub date_only: bool,
    pub review: bool,
}
#[derive(Debug, Deserialize, Serialize, JsonSchema)]
pub struct Source {
    /// activity_occurred or order_updated. An order update is not a business event.
    #[serde(default)]
    pub time_basis: String,
    pub kind: String,
    pub id: String,
    pub revision: i64,
    pub contact_id: String,
    pub category: String,
    pub title: String,
    pub occurred_at: i64,
    pub status: String,
}
#[derive(Debug, Deserialize, Serialize, JsonSchema)]
pub struct Summary {
    pub id: String,
    pub revision: i64,
    pub title: String,
    pub product: String,
    pub status: String,
    pub contact_id: String,
    pub contact_name: String,
    pub company: String,
    pub source: String,
    pub next_step: String,
    pub next_due: Option<i64>,
    pub archived: bool,
    pub review: bool,
    #[serde(default)]
    pub paid_samples: i64,
    pub updated_at: i64,
}
#[derive(Debug, Deserialize, Serialize, JsonSchema)]
pub struct Member {
    pub id: String,
    pub name: String,
}
#[derive(Debug, Deserialize, Serialize, JsonSchema)]
pub struct Event {
    pub snapshot: Input,
    pub revision: i64,
    pub at: i64,
    pub source: String,
    pub status: String,
    pub note: String,
}
#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Reply {
    Candidates {
        rows: Vec<Member>,
        has_more: bool,
    },
    Today {
        rows: Vec<Task>,
        total: i64,
    },
    List {
        rows: Vec<Summary>,
        total: i64,
        epoch: String,
    },
    Record {
        id: String,
        revision: i64,
        epoch: String,
        input: Box<Input>,
        /// Current confirmed company attribution. Input retains the original observation.
        #[serde(default)]
        sample_sales: crate::operations::SampleSummary,
        enterprise_source: Option<String>,
        members: Vec<Member>,
        sources: Vec<Source>,
        review: bool,
        amounts: BTreeMap<String, String>,
        orders: usize,
        unallocated: usize,
        remaining: BTreeMap<String, String>,
    },
    Sources {
        rows: Vec<Source>,
        has_more: bool,
    },
    History {
        rows: Vec<Event>,
        has_more: bool,
    },
    Saved {
        id: String,
        revision: i64,
        epoch: String,
    },
}
