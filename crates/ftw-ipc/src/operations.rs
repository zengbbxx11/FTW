use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub type Fields = BTreeMap<String, String>;

#[derive(Debug, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub enum Command {
    Briefs {
        query: BriefQuery,
    },
    Page {
        section: Section,
        #[serde(default)]
        filter: Filter,
        #[serde(default)]
        offset: u32,
    },
    Receipt {
        request_id: String,
    },
    Apply {
        request_id: String,
        expected_epoch: String,
        expected_revision: i64,
        #[serde(default)]
        client: String,
        change: Box<Change>,
    },
}
impl Command {
    pub fn request_id(&self) -> Option<&str> {
        if let Self::Apply { request_id, .. } = self {
            Some(request_id)
        } else {
            None
        }
    }
}
#[derive(Debug, Serialize, Deserialize, JsonSchema, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Section {
    Tracking,
    Health,
    Channels,
    Cohorts,
    Today,
    Agenda,
    Assignments,
    /// One row per sample order. contact_id filters the order owner, including contacts without a company.
    SampleSales,
    /// One row per active contact, state P0 through P4.
    Priorities,
    /// Active paid sample decisions and unassigned orders needing verification.
    Conversions,
    Companies,
    Research,
    Batches,
    Members,
    EnterpriseSources,
    OpportunitySources,
    Value,
    Signals,
    Tasks,
    Cases,
    Blockers,
    Capabilities,
    Lessons,
    Patterns,
    Handoff,
}
#[derive(Debug, Default, Serialize, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct Filter {
    /// Exact owner for sample_sales and priorities. Conversions and tracking include shared decisions.
    pub contact_id: String,
    pub company_id: String,
    pub batch_id: String,
    pub opportunity_id: String,
    pub keyword: String,
    /// Exact product or model for cases, patterns, blockers, lessons and capabilities.
    pub product: String,
    pub country: String,
    pub industry: String,
    pub source: String,
    pub state: String,
    /// Unix seconds, inclusive observation window.
    pub since: Option<i64>,
    pub through: Option<i64>,
}
#[derive(Debug, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Change {
    /// Internal plan. Copy subject, target, target_version and revision from tracking. Paid decisions use trial_check.
    Track {
        subject: String, target: String, target_version:i64,
        /// us, customer, logistics, technical, internal, date, paused, resolved
        waiting:String, observation:String, next_action:String, review_on:String,
    },
    /// Start with id omitted, revision 0. For subsequent actions preserve the subject and title.
    Coordinate {
        #[serde(default)]
        id: Option<String>,
        subject_kind: Subject,
        subject_id: String,
        title: String,
        action: Coordination,
        #[serde(default)]
        completed: String,
        #[serde(default)]
        unresolved: String,
        #[serde(default)]
        next_action: String,
    },
    /// Append an internal checkpoint for a paid sample decision. No customer commitment or message.
    TrialCheck {
        opportunity_id: String,
        /// Parse fields.decision_revision from conversions as an integer. The row revision is expected_revision.
        opportunity_revision: i64,
        /// Optional waiting party: us, customer, logistics, technical, internal or date.
        #[serde(default,skip_serializing_if="Option::is_none")]
        waiting:Option<String>,
        /// receipt, testing, blocker or terms
        phase: String,
        observation: String,
        next_action: String,
        /// Local YYYY-MM-DD, today or later
        review_on: String,
    },
    /// Record the verified local calendar day of an existing paid sample, without changing payment or bulk stage.
    SampleDate {
        order_id: String,
        order_revision: i64,
        paid_on: Option<String>,
        basis: String,
    },
    /// Partial observations. Keys: business, products, brand, markets, channels, purchasing, roles, cooperation, industry.
    Research {
        company_id: String,
        observed_at: i64,
        source: String,
        statement: String,
        judgment: String,
        questions: String,
        facts: Fields,
        opportunity_id: Option<String>,
        #[serde(default)]
        confirm: bool,
    },
    Verify {
        research_id: String,
        profile_revision: i64,
        accept: bool,
        reason: String,
    },
    /// Correct the enterprise or opportunity attribution. Supply exactly one target.
    Attribution {
        previous: String,
        company_id: Option<String>,
        opportunity_id: Option<String>,
        source: String,
        reason: String,
    },
    /// Mode development or review. Historical review must be initiated by the desktop.
    Batch {
        mode: String,
        title: String,
        country: String,
        industry: String,
        channel: String,
        strategy: String,
        executor: String,
        reason: String,
        since: Option<i64>,
        through: Option<i64>,
        #[serde(default)]
        company_ids: Vec<String>,
        #[serde(default)]
        contact_ids: Vec<String>,
    },
    Enroll {
        batch_id: String,
        company_ids: Vec<String>,
        #[serde(default)]
        contact_ids: Vec<String>,
    },
    BatchState {
        batch_id: String,
        state: String,
        note: String,
    },
    Progress {
        business_version: i64,
        member_id: String,
        state: String,
        note: String,
    },
    /// action handled, ignored, later, task, done, cancelled.
    Respond {
        signal_id: String,
        decision: String,
        reason: String,
        due_at: Option<i64>,
    },
    /// type moq, lead_time, custom, certification, range. Use numeric limits for moq or lead_time.
    Blocker {
        opportunity_revision: i64,
        opportunity_id: String,
        condition: String,
        scope: String,
        required: String,
        basis: String,
    },
    Capability {
        product: String,
        condition: String,
        scope: String,
        value: String,
        basis: String,
        expires_at: i64,
    },
    Lesson {
        opportunity_id: String,
        method: String,
        scope: String,
        counterexample: String,
    },
    Review {
        record_id: String,
        approve: bool,
        reason: String,
    },
}
#[derive(Debug, Default, Serialize, Deserialize, JsonSchema)]
pub struct Entry {
    pub id: String,
    pub revision: i64,
    pub title: String,
    pub state: String,
    pub at: i64,
    pub company_id: String,
    pub opportunity_id: String,
    pub detail: String,
    pub basis: String,
    pub fields: Fields,
}
#[derive(Debug, Default, Serialize, Deserialize, JsonSchema)]
pub struct SampleSummary {
    pub orders: i64,
    pub customers: i64,
    pub amounts: Fields,
    pub receipts: Fields,
    pub gaps: i64,
    pub dated: i64,
    pub converted: i64,
    pub projects: i64,
    pub days_total: i64,
    pub follow_up: i64,
    #[serde(default)] pub review_after_30_days:i64,
    /// Current internal reviews in the selected paid projects, once per decision.
    #[serde(default)]
    pub due_reviews: i64,
    #[serde(default)]
    pub overdue_reviews: i64,
    #[serde(default)]
    pub scheduled_reviews: i64,
    pub unverified: i64,
    pub free: i64,
    pub refunded: i64,
    pub unattributed: i64,
}
#[derive(Debug, Default, Serialize, Deserialize, JsonSchema)]
pub struct Breakdown {
    #[serde(default)]
    pub sample_sales: SampleSummary,
    pub samples: i64,
    pub won: i64,
    pub unknown: i64,
    pub amounts: Fields,
}
#[derive(Debug, Default, Serialize, Deserialize, JsonSchema)]
pub struct Stats {
    #[serde(default)]
    pub global_coverage:Fields,
    #[serde(default)]
    pub sample_sales: SampleSummary,
    pub groups: BTreeMap<String, Breakdown>,
    pub companies: i64,
    pub opportunities: i64,
    pub won: i64,
    pub converted: i64,
    pub unknown: i64,
    pub uncovered: i64,
    pub unassigned: i64,
    pub amounts: Fields,
    pub missing_amounts: i64,
    pub without_order: i64,
    pub unallocated: Fields,
    pub since: Option<i64>,
    pub through: Option<i64>,
}
#[derive(Debug, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Reply {
    Briefs {
        rows: Vec<Brief>,
        epoch: String,
    },
    Page {
        rows: Vec<Entry>,
        epoch: String,
        total: i64,
        stats: Option<Stats>,
    },
    Saved {
        id: String,
        revision: i64,
        epoch: String,
        affected: i64,
    },
}

#[derive(Debug, Serialize, Deserialize, JsonSchema, Clone, Copy)]
#[serde(rename_all = "snake_case")]
pub enum Subject {
    Contact,
    Company,
    Opportunity,
    Batch,
}
#[derive(Debug, Serialize, Deserialize, JsonSchema, Clone, Copy, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Coordination {
    Start,
    Progress,
    Release,
    Claim,
    Finish,
}
#[derive(Debug, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct BriefQuery {
    /// Up to 20 distinct active contact IDs, in desired response order.
    #[schemars(length(min = 1, max = 20))]
    pub contact_ids: Vec<String>,
    /// Limit data to selected sections. Omit for all.
    #[serde(default)]
    pub sections: Vec<BriefSection>,
    /// Optional section.field paths, e.g. profile.tier, sales.next_due. All paths must exist.
    #[serde(default)]
    pub fields: Vec<String>,
    /// Per contact version from a previous read of the same sections.
    #[serde(default)]
    pub known_versions: BTreeMap<String, String>,
}
#[derive(Debug, Serialize, Deserialize, JsonSchema, Clone, Copy, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum BriefSection {
    Profile,
    Sales,
    Activity,
    Mail,
    Work,
    Current,
}
impl BriefQuery {
    pub const FIELDS: &'static [(BriefSection, &'static str, &'static [&'static str])] = &[
        (
            BriefSection::Current,"current",&["number","channel","first_contact_channel","market_warning","company_linked","subjects","subjects_has_more","changes","changes_has_more","latest_contact","next_review"]
        ),
        (
            BriefSection::Profile,
            "profile",
            &[
                "name",
                "stage",
                "company_id",
                "company",
                "country",
                "manual_star",
                "level",
                "tier",
                "revision",
                "need",
                "need_truncated",
            ],
        ),
        (
            BriefSection::Sales,
            "sales",
            &[
                "paid_samples",
                "payment_unverified",
                "confirmed_bulk_orders",
                "won_decisions",
                "active_decisions",
                "focus_id",
                "revision",
                "title",
                "progress",
                "next_step",
                "next_due",
                "commitments",
                "open_commitment_count",
            ],
        ),
        (
            BriefSection::Activity,
            "activity",
            &["last_contact_at", "latest_record"],
        ),
        (
            BriefSection::Mail,
            "mail",
            &[
                "outreach",
                "general",
                "sync_outcome",
                "sync_at",
                "unmatched",
                "unclassified","invalid_address","stale_inbox","last_inbox_sync","address_evidence","address_issue",
            ],
        ),
        (
            BriefSection::Work,
            "work",
            &[
                "review_count",
                "due_reviews",
                "overdue_reviews",
                "scheduled_reviews",
                "trials",
                "trials_has_more",
                "assignments",
                "assignments_has_more",
            ],
        ),
    ];

    pub fn invalid_field(&self) -> bool {
        self.fields.iter().any(|path| {
            let Some((section, field)) = path.split_once('.') else {
                return true;
            };
            !Self::FIELDS.iter().any(|(s, name, fields)| {
                *name == section
                    && (self.sections.is_empty() || self.sections.contains(s))
                    && fields.contains(&field)
            })
        })
    }
}

#[derive(Debug, Serialize, Deserialize, JsonSchema)]
pub struct Brief {
    pub contact_id: String,
    pub version: String,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub facts: Option<serde_json::Value>,
}

impl Section {
    pub fn states(self) -> &'static [&'static str] {
        use Section::*;
        match self {
            Tracking => &["check_due","scheduled","verify_link","payment_check","testing_open","plan_needed","commitment","unplanned","paused","resolved"],
            Health => &["address","market","source","unlinked","unclassified","sync_gap","payment","changed"],
            Channels => &["channel"],
            Cohorts => &["development","review","sent_day"],
            Agenda => &["task", "exception", "suggestion", "mail"],
            Assignments => &["working", "available", "done"],
            Priorities => &["P0", "P1", "P2", "P3", "P4"],
            Conversions => &[
                "check_due",
                "verify_link",
                "scheduled",
                "commitment",
                "plan_needed",
            ],
            SampleSales => &[
                "paid",
                "unverified",
                "free",
                "refunded",
                "follow",
                "undated",
            ],
            Research => &["pending", "conflict", "confirmed", "unchanged", "rejected"],
            Batches => &["active", "paused", "complete"],
            Members => &["pending", "checked", "review", "skipped", "changed"],
            Signals => &["exception", "suggestion"],
            Tasks => &["task", "later", "ignored", "handled", "done", "cancelled"],
            Cases => &["won", "lost", "paused"],
            Blockers => &["won", "lost", "paused", "changed"],
            Lessons | Capabilities => &["confirmed", "proposed", "inactive", "expired"],
            Handoff => &["agent", "manual"],
            Companies => &["company"],
            Value => &["value"],
            Patterns => &["observed"],
            _ => &[],
        }
    }
    pub fn invalid_filter(self, f: &Filter) -> Option<&'static str> {
        use Section::*;
        if !f.state.is_empty() && !self.states().contains(&f.state.as_str()) {
            return Some("state");
        }
        if !f.contact_id.is_empty()
            && !matches!(self, Priorities | Conversions | Assignments | Agenda | Health | Tracking | SampleSales)
        {
            return Some("contact_id");
        }
        if !f.batch_id.is_empty()
            && !matches!(
                self,
                Members
                    | EnterpriseSources
                    | OpportunitySources
                    | Handoff
                    | Assignments
                    | Cohorts
                    | SampleSales
            )
        {
            return Some("batch_id");
        }
        if !f.source.is_empty()
            && !matches!(self, SampleSales | EnterpriseSources | OpportunitySources)
        {
            return Some("source");
        }
        if !f.product.is_empty()
            && !matches!(
                self,
                Cases | Blockers | Lessons | Capabilities | Patterns | SampleSales | Conversions | Tracking
            )
        {
            return Some("product");
        }
        if !f.country.is_empty()
            && !matches!(
                self,
                Companies | Tracking | Health | Channels | Cohorts
                    | Value
                    | Priorities
                    | Conversions
                    | Batches
                    | EnterpriseSources
                    | OpportunitySources
                    | SampleSales
            )
        {
            return Some("country");
        }
        if !f.industry.is_empty()
            && !matches!(
                self,
                Companies | Value | Batches | Cohorts | EnterpriseSources | OpportunitySources | SampleSales
            )
        {
            return Some("industry");
        }
        if !f.opportunity_id.is_empty()
            && matches!(
                self,
                Today | Companies | Value | Priorities | Batches | Members | Patterns | Health | Channels | Cohorts
            )
        {
            return Some("opportunity_id");
        }
        if !f.company_id.is_empty() && matches!(self, Today | Batches | Channels | Cohorts) {
            return Some("company_id");
        }
        if !f.keyword.is_empty() && self == Today {
            return Some("keyword");
        }
        if f.since.is_some() && self == Today
            || (f.since.is_some() || f.through.is_some()) && matches!(self, Priorities | Agenda | Channels | Health | Cohorts)
        {
            return Some("date");
        }
        if f.since.zip(f.through).is_some_and(|(a, b)| a > b) {
            return Some("since");
        }
        None
    }
}
