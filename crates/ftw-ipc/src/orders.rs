use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// Amounts and quantities are decimal strings so that money never goes through a float.
#[derive(Debug, Clone, Default, PartialEq, Deserialize, Serialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct Item {
    pub id: Option<String>,
    pub model: String,
    pub quantity: Option<String>,
    pub unit_price: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize, Serialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct OrderInput {
    pub id: Option<String>,
    pub expected_revision: Option<i64>,
    pub expected_epoch: Option<String>,
    pub contact_id: String,
    /// sample or bulk
    pub kind: String,
    pub title: String,
    #[schemars(
        description = "For sample: unknown, not_sent, planned, in_progress, in_transit, evaluating, passed, complete, failed. For bulk: inquiry, discussing, confirmed, production, quality, shipping, completed, cancelled."
    )]
    pub status: String,
    pub test_status: String,
    pub feedback: String,
    pub currency: String,
    /// None uses the sum of the complete item list.
    pub total_override: Option<String>,
    pub paid_amount: Option<String>,
    pub payment_status: String,
    pub production_status: String,
    pub quality_status: String,
    pub notes: String,
    pub items: Vec<Item>,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize, Serialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct BatchItem {
    pub item_id: String,
    pub quantity: String,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize, Serialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct BatchInput {
    pub id: Option<String>,
    pub order_id: String,
    pub expected_order_revision: i64,
    pub expected_epoch: String,
    pub reference: String,
    #[schemars(description = "unknown, planned, in_transit, delivered, exception, or cancelled")]
    pub status: String,
    pub shipped_at: Option<i64>,
    pub carrier: String,
    pub tracking_number: String,
    pub notes: String,
    pub items: Vec<BatchItem>,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub enum Command {
    List {
        contact_id: String,
        include_archived: bool,
    },
    CompanyDirectory {
        anchor_id: String,
        offset: u32,
        #[serde(default)]
        kind: Option<String>,
    },
    Get {
        id: String,
    },
    Save {
        input: OrderInput,
    },
    SetArchived {
        id: String,
        expected_revision: i64,
        expected_epoch: String,
        archived: bool,
    },
    SaveBatch {
        input: BatchInput,
    },
    SetLink {
        id: String,
        expected_revision: i64,
        expected_epoch: String,
        link_type: String,
        target_id: String,
        linked: bool,
    },
    ImportLegacySamples {
        contact_id: String,
    },
    MigrationReport,
}

impl Command {
    pub fn is_read(&self) -> bool {
        matches!(
            self,
            Self::List { .. }
                | Self::CompanyDirectory { .. }
                | Self::Get { .. }
                | Self::MigrationReport
        )
    }
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Result {
    List {
        orders: Vec<Order>,
        unassigned_sample_activities: i64,
    },
    Directory {
        rows: Vec<DirectoryRow>,
        has_more: bool,
    },
    Order {
        order: Box<Order>,
    },
    Saved {
        id: String,
        revision: i64,
    },
    MigrationReport {
        report: serde_json::Value,
    },
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
pub struct DirectoryRow {
    pub id: String,
    pub contact_id: String,
    pub contact_name: String,
    pub kind: String,
    pub title: String,
    pub status: String,
    pub updated_at: i64,
    pub batch_count: i64,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
pub struct Order {
    pub input: OrderInput,
    pub revision: i64,
    pub epoch: String,
    pub archived_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
    pub calculated_total: Option<String>,
    pub effective_total: Option<String>,
    pub latest_activity_at: Option<i64>,
    pub latest_activity_summary: Option<String>,
    pub batches: Vec<Batch>,
    pub activity_ids: Vec<String>,
    pub document_ids: Vec<String>,
    pub legacy_import: bool,
}

#[derive(Debug, Deserialize, Serialize, JsonSchema)]
pub struct Batch {
    pub input: BatchInput,
    pub revision: i64,
    pub created_at: i64,
    pub updated_at: i64,
}
