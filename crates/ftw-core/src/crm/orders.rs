use super::{audit, id_or_new, new_id, validation, Actor, Error, Result};
use ftw_ipc::orders::{
    Batch, BatchInput, BatchItem, Command, Item, Order, OrderInput, Result as Reply,
};
use sqlx::{Row, SqliteConnection, SqlitePool};
use std::collections::{BTreeMap, HashMap, HashSet};

pub async fn execute(pool: &SqlitePool, command: Command, actor: Actor<'_>) -> Result<Reply> {
    match command {
        Command::List {
            contact_id,
            include_archived,
        } => list(pool, &contact_id, include_archived).await,
        Command::CompanyDirectory { anchor_id, offset, kind } => {
            let kind = kind.as_deref().unwrap_or("");
            if !matches!(kind, "" | "sample" | "bulk") {
                return Err(Error::Invalid("order_kind"));
            }
            let mut rows = sqlx::query(&format!("SELECT ord.id,ord.contact_id,contact.display_name,ord.kind,ord.title,ord.status,ord.updated_at,
                (SELECT count(*) FROM crm_order_batches b WHERE b.order_id=ord.id) batch_count
                FROM crm_orders ord JOIN contacts contact ON contact.id=ord.contact_id
                WHERE ord.archived_at IS NULL AND ord.contact_id IN (SELECT c.id {}) AND (?='' OR ord.kind=?) ORDER BY ord.updated_at DESC,ord.id LIMIT 21 OFFSET ?", super::company::MEMBERS))
                .bind(anchor_id).bind(kind).bind(kind).bind(i64::from(offset)).map(|r: sqlx::sqlite::SqliteRow| ftw_ipc::orders::DirectoryRow {
                    id: r.get("id"), contact_id: r.get("contact_id"), contact_name: r.get("display_name"),
                    kind: r.get("kind"), title: r.get("title"), status: r.get("status"),
                    updated_at: r.get("updated_at"), batch_count: r.get("batch_count"),
                }).fetch_all(pool).await?;
            let has_more = rows.len() > 20;
            rows.truncate(20);
            Ok(Reply::Directory { rows, has_more })
        }
        Command::Get { id } => {
            let mut db = pool.acquire().await?;
            Ok(Reply::Order {
                order: Box::new(load(&mut db, &id).await?),
            })
        }
        Command::Save { input } => save(pool, input, actor).await,
        Command::SetArchived {
            id,
            expected_revision,
            expected_epoch,
            archived,
        } => {
            archive(
                pool,
                &id,
                expected_revision,
                &expected_epoch,
                archived,
                actor,
            )
            .await
        }
        Command::SaveBatch { input } => save_batch(pool, input, actor).await,
        Command::SetLink {
            id,
            expected_revision,
            expected_epoch,
            link_type,
            target_id,
            linked,
        } => {
            link(
                pool,
                &id,
                expected_revision,
                &expected_epoch,
                &link_type,
                &target_id,
                linked,
                actor,
            )
            .await
        }
        Command::ImportLegacySamples { contact_id } => {
            import_legacy(pool, &contact_id, actor).await
        }
        Command::MigrationReport => {
            let body: String = sqlx::query_scalar(
                "SELECT report_json FROM crm_migration_reports WHERE version=31",
            )
            .fetch_one(pool)
            .await?;
            let mut report: serde_json::Value =
                serde_json::from_str(&body).map_err(|_| Error::Invalid("migration_report"))?;
            let count: i64 =
                sqlx::query_scalar("SELECT count(*) FROM crm_orders WHERE legacy_import=1")
                    .fetch_one(pool)
                    .await?;
            let unassigned: i64 = sqlx::query_scalar("SELECT count(*) FROM activities a WHERE a.event_type='sample' AND NOT EXISTS(SELECT 1 FROM crm_order_activities l WHERE l.activity_id=a.id)").fetch_one(pool).await?;
            let issues: Vec<serde_json::Value> = sqlx::query("SELECT i.order_id,o.contact_id,c.display_name,i.code,i.detail FROM crm_order_migration_issues i JOIN crm_orders o ON o.id=i.order_id JOIN contacts c ON c.id=o.contact_id ORDER BY c.display_name,i.code,i.detail")
                .map(|r: sqlx::sqlite::SqliteRow| serde_json::json!({"order_id": r.get::<String,_>("order_id"),
                    "contact_id": r.get::<String,_>("contact_id"), "contact_name": r.get::<String,_>("display_name"),
                    "code": r.get::<String,_>("code"), "detail": r.get::<String,_>("detail")})).fetch_all(pool).await?;
            report["legacy_orders_created"] = count.into();
            report["unassigned_sample_activities"] = unassigned.into();
            report["issues"] =
                serde_json::to_value(issues).map_err(|_| Error::Invalid("migration_report"))?;
            Ok(Reply::MigrationReport { report })
        }
    }
}

async fn list(pool: &SqlitePool, contact: &str, include_archived: bool) -> Result<Reply> {
    let mut db = pool.acquire().await?;
    let exists: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM contacts WHERE id=?)")
        .bind(contact)
        .fetch_one(&mut *db)
        .await?;
    if !exists {
        return Err(Error::NotFound);
    }
    let ids: Vec<String> = sqlx::query_scalar("SELECT id FROM crm_orders WHERE contact_id=? AND (? OR archived_at IS NULL) ORDER BY updated_at DESC,id")
        .bind(contact).bind(include_archived).fetch_all(&mut *db).await?;
    let orders = load_many(&mut db, &ids).await?;
    let unassigned_sample_activities = sqlx::query_scalar("SELECT count(*) FROM activities a WHERE a.contact_id=? AND a.event_type='sample' AND NOT EXISTS(SELECT 1 FROM crm_order_activities l WHERE l.activity_id=a.id)")
        .bind(contact).fetch_one(&mut *db).await?;
    Ok(Reply::List {
        orders,
        unassigned_sample_activities,
    })
}

async fn load(db: &mut SqliteConnection, id: &str) -> Result<Order> {
    load_many(db, &[id.to_owned()]).await?.pop().ok_or(Error::NotFound)
}

pub(super) async fn load_many(db: &mut SqliteConnection, ids: &[String]) -> Result<Vec<Order>> {
    if ids.is_empty() { return Ok(Vec::new()); }
    let selected = serde_json::json!(ids).to_string();
    let epoch: String = sqlx::query_scalar("SELECT epoch FROM app_change_epoch WHERE singleton=1").fetch_one(&mut *db).await?;
    let records = sqlx::query("SELECT o.* FROM json_each(?) ids JOIN crm_orders o ON o.id=ids.value ORDER BY ids.key")
        .bind(&selected).fetch_all(&mut *db).await?;
    let mut items_by_order = BTreeMap::<String, Vec<Item>>::new();
    let rows = sqlx::query("SELECT * FROM crm_order_items WHERE order_id IN (SELECT value FROM json_each(?)) ORDER BY order_id,position,id")
        .bind(&selected).fetch_all(&mut *db).await?;
    for row in rows {
        items_by_order.entry(row.get("order_id")).or_default().push(Item {
            id: Some(row.get("id")), model: row.get("model"), quantity: row.get("quantity"), unit_price: row.get("unit_price"),
        });
    }
    let mut batches_by_order = BTreeMap::<String, Vec<_>>::new();
    let rows = sqlx::query("SELECT * FROM crm_order_batches WHERE order_id IN (SELECT value FROM json_each(?)) ORDER BY order_id,created_at DESC,id")
        .bind(&selected).fetch_all(&mut *db).await?;
    for row in rows { batches_by_order.entry(row.get("order_id")).or_default().push(row); }
    let mut allocations_by_batch = BTreeMap::<String, Vec<BatchItem>>::new();
    let rows = sqlx::query("SELECT i.* FROM crm_order_batches b JOIN crm_order_batch_items i ON i.batch_id=b.id
        WHERE b.order_id IN (SELECT value FROM json_each(?)) ORDER BY i.batch_id,i.item_id")
        .bind(&selected).fetch_all(&mut *db).await?;
    for row in rows {
        allocations_by_batch.entry(row.get("batch_id")).or_default().push(BatchItem { item_id:row.get("item_id"), quantity:row.get("quantity") });
    }
    let mut activity_ids_by_order = BTreeMap::<String, Vec<String>>::new();
    let mut documents_by_order = BTreeMap::<String, Vec<String>>::new();
    let rows = sqlx::query("SELECT order_id,activity_id id,1 is_activity FROM crm_order_activities WHERE order_id IN (SELECT value FROM json_each(?1))
        UNION ALL SELECT order_id,document_id,0 FROM crm_order_documents WHERE order_id IN (SELECT value FROM json_each(?1)) ORDER BY order_id,id")
        .bind(&selected).fetch_all(&mut *db).await?;
    for row in rows {
        let links = if row.get::<bool,_>("is_activity") { &mut activity_ids_by_order } else { &mut documents_by_order };
        links.entry(row.get("order_id")).or_default().push(row.get("id"));
    }
    let rows = sqlx::query("SELECT order_id,occurred_at,summary FROM (
        SELECT l.order_id,a.occurred_at,a.summary,row_number() OVER(PARTITION BY l.order_id ORDER BY a.occurred_at DESC,a.id DESC) rank
        FROM crm_order_activities l JOIN opportunity_activities a ON a.id=l.activity_id WHERE l.order_id IN (SELECT value FROM json_each(?))
    ) WHERE rank=1").bind(&selected).fetch_all(&mut *db).await?;
    let mut latest_by_order: HashMap<String,(i64,String)> = rows.into_iter()
        .map(|r|(r.get("order_id"),(r.get("occurred_at"),r.get("summary")))).collect();
    let mut orders = Vec::with_capacity(records.len());
    for r in records {
        let id: String = r.get("id");
        let revision = r.get("revision");
        let items = items_by_order.remove(&id).unwrap_or_default();
    let calculated_total = total(&items)?;
    let legacy_import: bool = r.get("legacy_import");
    let stored_notes: String = r.get("notes");
    let notes = if legacy_import && stored_notes == "由既有客户样品资料整理；原始跟进记录仍然保留。"
    {
        String::new()
    } else if legacy_import
        && stored_notes.starts_with("由既有客户样品资料整理；原始跟进仍保留。旧样品进度为“")
        && stored_notes.ends_with("”，请核对。")
    {
        let original = stored_notes
            .trim_start_matches("由既有客户样品资料整理；原始跟进仍保留。旧样品进度为“")
            .trim_end_matches("”，请核对。");
        format!("原样品进度：{original}（待核对）")
    } else {
        stored_notes
    };
    let input = OrderInput {
        id: Some(id.clone()),
        expected_revision: Some(revision),
        expected_epoch: Some(epoch.clone()),
        contact_id: r.get("contact_id"),
        kind: r.get("kind"),
        title: r.get("title"),
        status: r.get("status"),
        test_status: r.get("test_status"),
        feedback: r.get("feedback"),
        currency: r.get("currency"),
        total_override: r.get("total_override"),
        paid_amount: r.get("paid_amount"),
        payment_status: r.get("payment_status"),
        production_status: r.get("production_status"),
        quality_status: r.get("quality_status"),
        notes,
        items,
    };
    let effective_total = input
        .total_override
        .clone()
        .or_else(|| calculated_total.clone());

        let batch_rows = batches_by_order.remove(&id).unwrap_or_default();
        let mut batches = Vec::with_capacity(batch_rows.len());
        for b in batch_rows {
            let batch_id: String = b.get("id");
            let allocations = allocations_by_batch.remove(&batch_id).unwrap_or_default();
        batches.push(Batch {
            input: BatchInput {
                id: Some(batch_id),
                order_id: id.clone(),
                expected_order_revision: revision,
                expected_epoch: epoch.clone(),
                reference: b.get("reference"),
                status: b.get("status"),
                shipped_at: b.get("shipped_at"),
                carrier: b.get("carrier"),
                tracking_number: b.get("tracking_number"),
                notes: {
                    let notes: String = b.get("notes");
                    if legacy_import && notes == "来自历史样品批次，未记录的信息留空。"
                    {
                        String::new()
                    } else {
                        notes
                    }
                },
                items: allocations,
            },
            revision: b.get("revision"),
            created_at: b.get("created_at"),
            updated_at: b.get("updated_at"),
        });
    }

        let activity_ids = activity_ids_by_order.remove(&id).unwrap_or_default();
        let document_ids = documents_by_order.remove(&id).unwrap_or_default();
        let latest = latest_by_order.remove(&id);
    let (latest_activity_at, latest_activity_summary) =
        latest.map_or((None, None), |(at, summary)| (Some(at), Some(summary)));
    orders.push(Order {
        input,
        revision,
        epoch: epoch.clone(),
        archived_at: r.get("archived_at"),
        created_at: r.get("created_at"),
        updated_at: r.get("updated_at"),
        calculated_total,
        effective_total,
        latest_activity_at,
        latest_activity_summary,
        batches,
        activity_ids,
        document_ids,
        legacy_import,
    })
    }
    Ok(orders)
}

async fn check(
    db: &mut SqliteConnection,
    id: &str,
    expected: i64,
    expected_epoch: &str,
    writable: bool,
) -> Result<(String, String)> {
    let row = sqlx::query("SELECT o.contact_id,o.kind,o.revision,o.archived_at,c.archived_at contact_archived_at,(SELECT epoch FROM app_change_epoch WHERE singleton=1) epoch FROM crm_orders o JOIN contacts c ON c.id=o.contact_id WHERE o.id=?")
        .bind(id)
        .fetch_optional(db)
        .await?
        .ok_or(Error::NotFound)?;
    let revision = row.get("revision");
    if revision != expected || row.get::<String, _>("epoch") != expected_epoch {
        return Err(Error::Conflict(revision));
    }
    if row.get::<Option<i64>, _>("contact_archived_at").is_some() {
        return Err(Error::ReadOnly);
    }
    if writable && row.get::<Option<i64>, _>("archived_at").is_some() {
        return Err(Error::ReadOnly);
    }
    Ok((row.get("contact_id"), row.get("kind")))
}

async fn save(pool: &SqlitePool, mut input: OrderInput, actor: Actor<'_>) -> Result<Reply> {
    validation::choice(&input.kind, "order_kind", &["sample", "bulk"])?;
    let status_options = if input.kind == "sample" {
        &SAMPLE_STATES[..]
    } else {
        &BULK_STATES[..]
    };
    validation::choice(&input.status, "order_status", status_options)?;
    for (text, name, max, required) in [
        (&mut input.title, "order_title", 300, true),
        (&mut input.test_status, "test_status", 300, false),
        (&mut input.feedback, "feedback", 4000, false),
        (&mut input.currency, "currency", 12, false),
        (&mut input.payment_status, "payment_status", 300, false),
        (
            &mut input.production_status,
            "production_status",
            300,
            false,
        ),
        (&mut input.quality_status, "quality_status", 300, false),
        (&mut input.notes, "order_notes", 4000, false),
    ] {
        validation::text(text, name, max, required)?;
    }
    if let Some(amount) = &input.total_override {
        decimal(amount, "total_override")?;
    }
    if let Some(amount) = &input.paid_amount {
        decimal(amount, "paid_amount")?;
    }
    let (id, inserting) = id_or_new(input.id.clone())?;
    let mut ids = HashSet::new();
    for item in &mut input.items {
        validation::text(&mut item.model, "item_model", 300, true)?;
        if let Some(quantity) = &item.quantity {
            decimal(quantity, "item_quantity")?;
        }
        if let Some(price) = &item.unit_price {
            decimal(price, "item_unit_price")?;
        }
        let item_id = item.id.get_or_insert_with(new_id);
        if !ids.insert(item_id.clone()) {
            return Err(Error::Invalid("item_id"));
        }
    }
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    if inserting {
        let available: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM contacts WHERE id=? AND archived_at IS NULL)",
        )
        .bind(&input.contact_id)
        .fetch_one(&mut *tx)
        .await?;
        if !available {
            return Err(Error::Invalid("order_contact"));
        }
        sqlx::query("INSERT INTO crm_orders(id,contact_id,kind,title,status,test_status,feedback,currency,total_override,paid_amount,payment_status,production_status,quality_status,notes,created_by,updated_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
            .bind(&id).bind(&input.contact_id).bind(&input.kind).bind(&input.title).bind(&input.status)
            .bind(&input.test_status).bind(&input.feedback).bind(&input.currency).bind(&input.total_override)
            .bind(&input.paid_amount).bind(&input.payment_status).bind(&input.production_status).bind(&input.quality_status)
            .bind(&input.notes).bind(actor.id).bind(actor.id).execute(&mut *tx).await?;
    } else {
        let expected = input
            .expected_revision
            .ok_or(Error::Invalid("order_revision"))?;
        let epoch = input
            .expected_epoch
            .as_deref()
            .ok_or(Error::Invalid("order_epoch"))?;
        let (contact, kind) = check(&mut tx, &id, expected, epoch, true).await?;
        if contact != input.contact_id || kind != input.kind {
            return Err(Error::Invalid("order_identity"));
        }
        if load(&mut tx, &id).await?.input == input {
            tx.commit().await?;
            return Ok(Reply::Saved { id, revision: expected });
        }
        sqlx::query("UPDATE crm_orders SET title=?,status=?,test_status=?,feedback=?,currency=?,total_override=?,paid_amount=?,payment_status=?,production_status=?,quality_status=?,notes=?,revision=revision+1,updated_at=unixepoch(),updated_by=? WHERE id=?")
            .bind(&input.title).bind(&input.status).bind(&input.test_status).bind(&input.feedback).bind(&input.currency)
            .bind(&input.total_override).bind(&input.paid_amount).bind(&input.payment_status).bind(&input.production_status)
            .bind(&input.quality_status).bind(&input.notes).bind(actor.id).bind(&id).execute(&mut *tx).await?;
    }
    let id_json = serde_json::to_string(&ids).map_err(|_| Error::Invalid("item_id"))?;
    let in_use: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM crm_order_items i JOIN crm_order_batch_items bi ON bi.item_id=i.id WHERE i.order_id=? AND i.id NOT IN (SELECT value FROM json_each(?)))")
        .bind(&id).bind(&id_json).fetch_one(&mut *tx).await?;
    if in_use {
        return Err(Error::Invalid("order_item_has_batches"));
    }
    sqlx::query("DELETE FROM crm_order_items WHERE order_id=? AND id NOT IN (SELECT value FROM json_each(?))")
        .bind(&id).bind(&id_json).execute(&mut *tx).await?;
    for (position, item) in input.items.iter().enumerate() {
        let item_id = item.id.as_deref().ok_or(Error::Invalid("item_id"))?;
        let result = sqlx::query("INSERT INTO crm_order_items(id,order_id,model,quantity,unit_price,position) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET model=excluded.model,quantity=excluded.quantity,unit_price=excluded.unit_price,position=excluded.position WHERE order_id=excluded.order_id")
            .bind(item_id).bind(&id).bind(&item.model).bind(&item.quantity).bind(&item.unit_price).bind(position as i64).execute(&mut *tx).await?;
        if result.rows_affected() != 1 {
            return Err(Error::Invalid("item_id"));
        }
    }
    audit(
        &mut tx,
        actor,
        "order",
        &id,
        if inserting { "create" } else { "update" },
    )
    .await?;
    let revision = if inserting {
        1
    } else {
        input.expected_revision.unwrap_or_default() + 1
    };
    tx.commit().await?;
    Ok(Reply::Saved { id, revision })
}

pub(super) const SAMPLE_STATES: &[&str] = &[
    "unknown",
    "not_sent",
    "planned",
    "in_progress",
    "in_transit",
    "evaluating",
    "passed",
    "complete",
    "failed",
];
const BULK_STATES: &[&str] = &[
    "inquiry",
    "discussing",
    "confirmed",
    "production",
    "quality",
    "shipping",
    "completed",
    "cancelled",
];
const BATCH_STATES: &[&str] = &[
    "unknown",
    "planned",
    "in_transit",
    "delivered",
    "exception",
    "cancelled",
];

async fn archive(
    pool: &SqlitePool,
    id: &str,
    expected: i64,
    epoch: &str,
    archived: bool,
    actor: Actor<'_>,
) -> Result<Reply> {
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    check(&mut tx, id, expected, epoch, false).await?;
    let result = sqlx::query("UPDATE crm_orders SET archived_at=CASE WHEN ? THEN coalesce(archived_at,unixepoch()) ELSE NULL END,revision=revision+1,updated_at=unixepoch(),updated_by=? WHERE id=? AND (archived_at IS NOT NULL)<>?")
        .bind(archived).bind(actor.id).bind(id).bind(archived).execute(&mut *tx).await?;
    if result.rows_affected() == 0 {
        tx.commit().await?;
        return Ok(Reply::Saved {id:id.into(), revision:expected});
    }
    audit(
        &mut tx,
        actor,
        "order",
        id,
        if archived { "archive" } else { "restore" },
    )
    .await?;
    tx.commit().await?;
    Ok(Reply::Saved {
        id: id.into(),
        revision: expected + 1,
    })
}

async fn save_batch(pool: &SqlitePool, mut input: BatchInput, actor: Actor<'_>) -> Result<Reply> {
    validation::choice(&input.status, "batch_status", BATCH_STATES)?;
    for (text, field, max) in [
        (&mut input.reference, "batch_reference", 300),
        (&mut input.carrier, "batch_carrier", 300),
        (&mut input.tracking_number, "batch_tracking", 300),
        (&mut input.notes, "batch_notes", 4000),
    ] {
        validation::text(text, field, max, false)?;
    }
    if let Some(time) = input.shipped_at {
        validation::timestamp(time, "batch_shipped_at")?;
    }
    let mut seen = HashSet::new();
    for item in &input.items {
        if !seen.insert(&item.item_id) || decimal(&item.quantity, "batch_quantity")? == 0 {
            return Err(Error::Invalid("batch_quantity"));
        }
    }
    let (id, inserting) = id_or_new(input.id.clone())?;
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    check(
        &mut tx,
        &input.order_id,
        input.expected_order_revision,
        &input.expected_epoch,
        true,
    )
    .await?;
    if inserting {
        sqlx::query("INSERT INTO crm_order_batches(id,order_id,reference,status,shipped_at,carrier,tracking_number,notes,created_by,updated_by) VALUES(?,?,?,?,?,?,?,?,?,?)")
            .bind(&id).bind(&input.order_id).bind(&input.reference).bind(&input.status).bind(input.shipped_at).bind(&input.carrier)
            .bind(&input.tracking_number).bind(&input.notes).bind(actor.id).bind(actor.id).execute(&mut *tx).await?;
    } else {
        input.items.sort_by(|a,b| a.item_id.cmp(&b.item_id));
        if load(&mut tx, &input.order_id).await?.batches.iter().any(|b| b.input == input) {
            tx.commit().await?;
            return Ok(Reply::Saved { id, revision: input.expected_order_revision });
        }
        let result = sqlx::query("UPDATE crm_order_batches SET reference=?,status=?,shipped_at=?,carrier=?,tracking_number=?,notes=?,revision=revision+1,updated_at=unixepoch(),updated_by=? WHERE id=? AND order_id=?")
            .bind(&input.reference).bind(&input.status).bind(input.shipped_at).bind(&input.carrier).bind(&input.tracking_number).bind(&input.notes)
            .bind(actor.id).bind(&id).bind(&input.order_id).execute(&mut *tx).await?;
        if result.rows_affected() != 1 {
            return Err(Error::NotFound);
        }
        sqlx::query("DELETE FROM crm_order_batch_items WHERE batch_id=?")
            .bind(&id)
            .execute(&mut *tx)
            .await?;
    }
    for item in input.items {
        let belongs: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM crm_order_items WHERE id=? AND order_id=?)",
        )
        .bind(&item.item_id)
        .bind(&input.order_id)
        .fetch_one(&mut *tx)
        .await?;
        if !belongs {
            return Err(Error::Invalid("batch_item"));
        }
        sqlx::query("INSERT INTO crm_order_batch_items(batch_id,item_id,quantity) VALUES(?,?,?)")
            .bind(&id)
            .bind(item.item_id)
            .bind(item.quantity)
            .execute(&mut *tx)
            .await?;
    }
    touch(&mut tx, &input.order_id, actor).await?;
    audit(
        &mut tx,
        actor,
        "order_batch",
        &id,
        if inserting { "create" } else { "update" },
    )
    .await?;
    tx.commit().await?;
    Ok(Reply::Saved {
        id,
        revision: input.expected_order_revision + 1,
    })
}

async fn touch(db: &mut SqliteConnection, id: &str, actor: Actor<'_>) -> Result<()> {
    sqlx::query(
        "UPDATE crm_orders SET revision=revision+1,updated_at=unixepoch(),updated_by=? WHERE id=?",
    )
    .bind(actor.id)
    .bind(id)
    .execute(db)
    .await?;
    Ok(())
}

async fn link(
    pool: &SqlitePool,
    id: &str,
    expected: i64,
    epoch: &str,
    kind: &str,
    target: &str,
    linked: bool,
    actor: Actor<'_>,
) -> Result<Reply> {
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    let (contact, _) = check(&mut tx, id, expected, epoch, true).await?;
    let (table, column, parent) = match kind {
        "activity" => ("crm_order_activities", "activity_id", "activities"),
        "document" => ("crm_order_documents", "document_id", "customer_documents"),
        _ => return Err(Error::Invalid("order_link_type")),
    };
    let belongs: bool = sqlx::query_scalar(&format!("SELECT EXISTS(SELECT 1 FROM {parent} WHERE id=? AND (contact_id=? OR contact_id IN (SELECT id FROM contacts WHERE merged_into=?)))"))
        .bind(target).bind(&contact).bind(&contact).fetch_one(&mut *tx).await?;
    if !belongs {
        return Err(Error::Invalid("order_link_target"));
    }
    let result = if linked {
        sqlx::query(&format!(
            "INSERT OR IGNORE INTO {table}(order_id,{column}) VALUES(?,?)"
        ))
        .bind(id)
        .bind(target)
        .execute(&mut *tx)
        .await?
    } else {
        sqlx::query(&format!(
            "DELETE FROM {table} WHERE order_id=? AND {column}=?"
        ))
        .bind(id)
        .bind(target)
        .execute(&mut *tx)
        .await?
    };
    if result.rows_affected() == 0 {
        tx.commit().await?;
        return Ok(Reply::Saved {id:id.into(), revision:expected});
    }
    touch(&mut tx, id, actor).await?;
    audit(
        &mut tx,
        actor,
        "order",
        id,
        if linked { "link" } else { "unlink" },
    )
    .await?;
    tx.commit().await?;
    Ok(Reply::Saved {
        id: id.into(),
        revision: expected + 1,
    })
}

async fn import_legacy(pool: &SqlitePool, contact: &str, actor: Actor<'_>) -> Result<Reply> {
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    let existing: Option<(String, i64)> = sqlx::query_as(
        "SELECT id,revision FROM crm_orders WHERE contact_id=? AND legacy_import=1 LIMIT 1",
    )
    .bind(contact)
    .fetch_optional(&mut *tx)
    .await?;
    if let Some((id, revision)) = existing {
        return Ok(Reply::Saved { id, revision });
    }
    let row = sqlx::query("SELECT c.sample_status,coalesce((SELECT code FROM crm_state_aliases WHERE field='sample_status' AND alias=trim(c.sample_status)),c.sample_status) canonical FROM contacts c WHERE c.id=? AND c.archived_at IS NULL")
        .bind(contact).fetch_optional(&mut *tx).await?.ok_or(Error::NotFound)?;
    let activities: Vec<(String, String, Option<i64>, String, String)> = sqlx::query_as("SELECT id,coalesce(sample_model,''),sample_quantity,sample_batch_ref,sample_progress FROM activities WHERE contact_id=? AND event_type='sample' ORDER BY occurred_at,id")
        .bind(contact).fetch_all(&mut *tx).await?;
    let canonical: String = row.get("canonical");
    if activities.is_empty()
        && (canonical.is_empty() || canonical == "none" || canonical == "not_sent")
    {
        return Err(Error::Invalid("no_legacy_sample_data"));
    }
    let status = if SAMPLE_STATES.contains(&canonical.as_str()) {
        canonical.as_str()
    } else if canonical.trim().is_empty() {
        "in_progress"
    } else {
        "unknown"
    };
    let id = new_id();
    let old_status: String = row.get("sample_status");
    let note = if status == "unknown" {
        format!("原样品进度：{}（待核对）", old_status.trim())
    } else {
        String::new()
    };
    sqlx::query("INSERT INTO crm_orders(id,contact_id,kind,title,status,notes,created_by,updated_by,legacy_import) VALUES(?,?,'sample','历史样品资料',?,?,?,?,1)")
        .bind(&id).bind(contact).bind(status).bind(note).bind(actor.id).bind(actor.id).execute(&mut *tx).await?;
    if status == "unknown" {
        sqlx::query("INSERT INTO crm_order_migration_issues(order_id,code,detail) VALUES(?,'unknown_sample_status',?)")
            .bind(&id).bind(format!("旧样品进度“{}”无法自动对应，请核对原客户资料。", old_status.trim())).execute(&mut *tx).await?;
    }
    let mut models = HashMap::new();
    for (activity, model, quantity, _, _) in &activities {
        sqlx::query("INSERT INTO crm_order_activities(order_id,activity_id) VALUES(?,?)")
            .bind(&id)
            .bind(activity)
            .execute(&mut *tx)
            .await?;
        if !model.trim().is_empty() && !models.contains_key(model.trim()) {
            let same: Vec<_> = activities
                .iter()
                .filter(|(_, m, _, _, _)| m.trim() == model.trim())
                .collect();
            let amount = if same.len() == 1 {
                quantity.map(|q| q.to_string())
            } else {
                None
            };
            if same.len() > 1 && same.iter().any(|(_, _, q, _, _)| q.is_some()) {
                sqlx::query("INSERT INTO crm_order_migration_issues(order_id,code,detail) VALUES(?,'ambiguous_quantity',?)")
                    .bind(&id).bind(format!("{} 的历史数量来自多条跟进，需核对；原记录均已保留。", model.trim())).execute(&mut *tx).await?;
            }
            let item_id = new_id();
            sqlx::query("INSERT INTO crm_order_items(id,order_id,model,quantity,position) VALUES(?,?,?,?,?)")
                .bind(&item_id).bind(&id).bind(model.trim()).bind(amount).bind(models.len() as i64).execute(&mut *tx).await?;
            models.insert(model.trim().to_owned(), item_id);
        }
    }
    let mut groups: BTreeMap<String, Vec<&(String, String, Option<i64>, String, String)>> =
        BTreeMap::new();
    for row in &activities {
        if !row.3.trim().is_empty() {
            groups
                .entry(row.3.trim().to_lowercase())
                .or_default()
                .push(row);
        }
    }
    for group in groups.values() {
        let reference = group[0].3.trim();
        let progress = group
            .iter()
            .rev()
            .map(|r| r.4.trim())
            .find(|s| !s.is_empty())
            .unwrap_or("");
        let state = match progress {
            "planned" => "planned",
            "in_transit" => "in_transit",
            _ => "unknown",
        };
        let batch = new_id();
        sqlx::query("INSERT INTO crm_order_batches(id,order_id,reference,status,notes,created_by,updated_by) VALUES(?,?,?,?,'来自历史样品批次，未记录的信息留空。',?,?)")
            .bind(&batch).bind(&id).bind(reference).bind(state).bind(actor.id).bind(actor.id).execute(&mut *tx).await?;
        for (model, item_id) in &models {
            let quantities: HashSet<i64> = group
                .iter()
                .filter(|r| r.1.trim() == model)
                .filter_map(|r| r.2)
                .collect();
            if quantities.len() == 1 {
                sqlx::query(
                    "INSERT INTO crm_order_batch_items(batch_id,item_id,quantity) VALUES(?,?,?)",
                )
                .bind(&batch)
                .bind(item_id)
                .bind(quantities.iter().next().unwrap().to_string())
                .execute(&mut *tx)
                .await?;
            } else if quantities.len() > 1 {
                sqlx::query("INSERT INTO crm_order_migration_issues(order_id,code,detail) VALUES(?,'ambiguous_batch_quantity',?)")
                    .bind(&id).bind(format!("批次 {reference} 的型号 {model} 有不同历史数量，请核对原记录。"))
                    .execute(&mut *tx).await?;
            }
        }
    }
    audit(&mut tx, actor, "order", &id, "import_legacy_samples").await?;
    tx.commit().await?;
    Ok(Reply::Saved { id, revision: 1 })
}

// Four decimal places per input, eight in the exact product; no binary floats.
pub(super) fn decimal(value: &str, field: &'static str) -> Result<i128> {
    let (whole, fraction) = value.split_once('.').unwrap_or((value, ""));
    if whole.is_empty()
        || whole.len() > 12
        || fraction.len() > 4
        || !whole.bytes().all(|b| b.is_ascii_digit())
        || !fraction.bytes().all(|b| b.is_ascii_digit())
    {
        return Err(Error::Invalid(field));
    }
    let whole: i128 = whole.parse().map_err(|_| Error::Invalid(field))?;
    let fraction: i128 = if fraction.is_empty() {
        0
    } else {
        fraction
            .parse::<i128>()
            .map_err(|_| Error::Invalid(field))?
            * 10_i128.pow((4 - fraction.len()) as u32)
    };
    Ok(whole * 10_000 + fraction)
}

fn total(items: &[Item]) -> Result<Option<String>> {
    if items.is_empty() {
        return Ok(None);
    }
    let mut sum = 0_i128;
    for item in items {
        let (Some(q), Some(p)) = (&item.quantity, &item.unit_price) else {
            return Ok(None);
        };
        sum += decimal(q, "item_quantity")? * decimal(p, "item_unit_price")?;
    }
    let fraction = format!("{:08}", sum % 100_000_000);
    let fraction = fraction.trim_end_matches('0');
    Ok(Some(if fraction.is_empty() {
        (sum / 100_000_000).to_string()
    } else {
        format!("{}.{fraction}", sum / 100_000_000)
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use ftw_ipc::crm::{ContactInput, ContactQuery, Result as CrmReply};
    use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};

    #[tokio::test]
    async fn quick_progress_keeps_other_orders_batches_and_user_notes() {
        let directory = tempfile::tempdir().unwrap();
        let pool = crate::storage::open(directory.path(), directory.path())
            .await
            .unwrap();
        let mut tx = pool.begin().await.unwrap();
        let CrmReply::Saved { id: contact } = super::super::contacts::save(
            &mut tx,
            None,
            ContactInput {
                display_name: "Sample fixture".into(),
                ..Default::default()
            },
            false,
            Actor::DESKTOP,
        )
        .await
        .unwrap() else {
            panic!("contact")
        };
        tx.commit().await.unwrap();
        let CrmReply::Contact { record } =
            super::super::contacts::get(&pool, &contact).await.unwrap()
        else {
            panic!("contact")
        };
        super::super::cells::update(
            &pool,
            Actor::DESKTOP,
            vec![ftw_ipc::views::CellTarget {
                id: contact.clone(),
                revision: record.record_revision,
                epoch: record.data_epoch,
            }],
            "sample",
            "planned",
        )
        .await
        .unwrap();
        let CrmReply::Contact { record } =
            super::super::contacts::get(&pool, &contact).await.unwrap()
        else {
            panic!("contact")
        };
        assert_eq!(record.input.sample_status, "planned");
        let make_order = |title: &str| OrderInput {
            contact_id: contact.clone(),
            kind: "sample".into(),
            title: title.into(),
            status: "planned".into(),
            ..Default::default()
        };
        let Reply::Saved {
            id: first,
            revision,
        } = save(&pool, make_order("first"), Actor::DESKTOP)
            .await
            .unwrap()
        else {
            panic!("first")
        };
        let Reply::Saved { id: second, .. } = save(&pool, make_order("second"), Actor::DESKTOP)
            .await
            .unwrap()
        else {
            panic!("second")
        };
        let Reply::Order { order } =
            execute(&pool, Command::Get { id: first.clone() }, Actor::DESKTOP)
                .await
                .unwrap()
        else {
            panic!("order")
        };
        let epoch = order.epoch.clone();
        let Reply::Saved { revision, .. } = save_batch(
            &pool,
            BatchInput {
                order_id: first.clone(),
                expected_order_revision: revision,
                expected_epoch: epoch.clone(),
                status: "planned".into(),
                reference: "one".into(),
                ..Default::default()
            },
            Actor::DESKTOP,
        )
        .await
        .unwrap() else {
            panic!("batch")
        };
        save_batch(
            &pool,
            BatchInput {
                order_id: first.clone(),
                expected_order_revision: revision,
                expected_epoch: epoch.clone(),
                status: "in_transit".into(),
                reference: "two".into(),
                ..Default::default()
            },
            Actor::DESKTOP,
        )
        .await
        .unwrap();
        let Reply::Order { order } =
            execute(&pool, Command::Get { id: first.clone() }, Actor::DESKTOP)
                .await
                .unwrap()
        else {
            panic!("order")
        };
        let mut update = order.input;
        update.status = "evaluating".into();
        save(&pool, update, Actor::DESKTOP).await.unwrap();
        let Reply::Order { order } =
            execute(&pool, Command::Get { id: first.clone() }, Actor::DESKTOP)
                .await
                .unwrap()
        else {
            panic!("order")
        };
        assert_eq!(
            order
                .batches
                .iter()
                .find(|b| b.input.reference == "one")
                .unwrap()
                .input
                .status,
            "planned"
        );
        assert_eq!(
            order
                .batches
                .iter()
                .find(|b| b.input.reference == "two")
                .unwrap()
                .input
                .status,
            "in_transit"
        );
        let mut batch = order
            .batches
            .iter()
            .find(|b| b.input.reference == "one")
            .unwrap()
            .input
            .clone();
        batch.status = "delivered".into();
        save_batch(&pool, batch.clone(), Actor::DESKTOP)
            .await
            .unwrap();
        assert!(matches!(
            save_batch(&pool, batch, Actor::DESKTOP).await,
            Err(Error::Conflict(_))
        ));
        let Reply::Order { order } =
            execute(&pool, Command::Get { id: first.clone() }, Actor::DESKTOP)
                .await
                .unwrap()
        else {
            panic!("order")
        };
        assert_eq!(order.input.status, "evaluating");
        assert_eq!(
            order
                .batches
                .iter()
                .find(|b| b.input.reference == "two")
                .unwrap()
                .input
                .status,
            "in_transit"
        );
        let Reply::Order { order } = execute(&pool, Command::Get { id: second }, Actor::DESKTOP)
            .await
            .unwrap()
        else {
            panic!("second")
        };
        assert_eq!(order.input.status, "planned");
        let generated = "由既有客户样品资料整理；原始跟进记录仍然保留。";
        sqlx::query("UPDATE crm_orders SET legacy_import=1,notes=? WHERE id=?")
            .bind(generated)
            .bind(&first)
            .execute(&pool)
            .await
            .unwrap();
        let Reply::Order { order } =
            execute(&pool, Command::Get { id: first.clone() }, Actor::DESKTOP)
                .await
                .unwrap()
        else {
            panic!("order")
        };
        assert!(order.input.notes.is_empty());
        let raw: String = sqlx::query_scalar("SELECT notes FROM crm_orders WHERE id=?")
            .bind(&first)
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(raw, generated);
        sqlx::query("UPDATE crm_orders SET notes=? WHERE id=?")
            .bind("客户希望下周测试")
            .bind(&first)
            .execute(&pool)
            .await
            .unwrap();
        let Reply::Order { order } = execute(&pool, Command::Get { id: first }, Actor::DESKTOP)
            .await
            .unwrap()
        else {
            panic!("order")
        };
        assert_eq!(order.input.notes, "客户希望下周测试");
    }

    #[tokio::test]
    async fn status_colors_persist_and_only_desktop_can_change_them() {
        use ftw_ipc::crm::{Command as CrmCommand, Source};
        let directory = tempfile::tempdir().unwrap();
        let pool = crate::storage::open(directory.path(), directory.path())
            .await
            .unwrap();
        let colors = std::collections::BTreeMap::from([
            ("stage.replied".to_owned(), "teal".to_owned()),
            ("sample.planned".to_owned(), "#12aBcD".to_owned()),
            ("sample.unknown".to_owned(), "purple".to_owned()),
            ("level.B".to_owned(), "#dbeafe".to_owned()),
        ]);
        super::super::execute(
            &pool,
            CrmCommand::SaveStatusColors {
                colors: colors.clone(),
            },
            Actor::DESKTOP,
        )
        .await
        .unwrap();
        let CrmReply::StatusColors { colors: saved } =
            super::super::execute(&pool, CrmCommand::GetStatusColors, Actor::DESKTOP)
                .await
                .unwrap()
        else {
            panic!("colors")
        };
        assert_eq!(saved, colors);
        assert!(matches!(
            super::super::execute(
                &pool,
                CrmCommand::SaveStatusColors {
                    colors: std::collections::BTreeMap::from([(
                        "stage.replied".to_owned(),
                        "#xyzxyz".to_owned()
                    )]),
                },
                Actor::DESKTOP,
            )
            .await,
            Err(Error::Invalid("status_colors"))
        ));
        let agent = Actor {
            source: Source::Agent,
            id: "fixture",
            agent_run_id: None,
        };
        assert!(matches!(
            super::super::execute(
                &pool,
                CrmCommand::SaveStatusColors {
                    colors: Default::default()
                },
                agent
            )
            .await,
            Err(Error::ReadOnly)
        ));
        pool.close().await;
        let pool = crate::storage::open(directory.path(), directory.path())
            .await
            .unwrap();
        let CrmReply::StatusColors { colors: saved } =
            super::super::execute(&pool, CrmCommand::GetStatusColors, Actor::DESKTOP)
                .await
                .unwrap()
        else {
            panic!("colors")
        };
        assert_eq!(saved, colors);
        super::super::execute(
            &pool,
            CrmCommand::SaveStatusColors {
                colors: Default::default(),
            },
            Actor::DESKTOP,
        )
        .await
        .unwrap();
        let CrmReply::StatusColors { colors: reset } =
            super::super::execute(&pool, CrmCommand::GetStatusColors, Actor::DESKTOP)
                .await
                .unwrap()
        else {
            panic!("colors")
        };
        assert!(reset.is_empty());
    }

    #[tokio::test]
    async fn migrates_stages_and_nested_view_rules_without_changing_other_text() {
        let directory = tempfile::tempdir().unwrap();
        let data = directory.path().join("data");
        std::fs::create_dir(&data).unwrap();
        let options = SqliteConnectOptions::new()
            .filename(data.join("workbench.db"))
            .create_if_missing(true);
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(options)
            .await
            .unwrap();
        let mut previous = sqlx::migrate!("./migrations");
        previous
            .migrations
            .to_mut()
            .retain(|migration| migration.version <= 30);
        previous.run(&pool).await.unwrap();
        let mut tx = pool.begin().await.unwrap();
        let CrmReply::Saved { id } = super::super::contacts::save(
            &mut tx,
            None,
            ContactInput {
                display_name: "Isolated customer".into(),
                ..Default::default()
            },
            false,
            Actor::DESKTOP,
        )
        .await
        .unwrap() else {
            panic!("contact")
        };
        tx.commit().await.unwrap();
        sqlx::query("UPDATE contacts SET stage='sample_in_progress' WHERE id=?")
            .bind(&id)
            .execute(&pool)
            .await
            .unwrap();
        let config = r#"{"query":{"stage":"sample_in_progress","filter":{"type":"group","logic":"or","children":[{"type":"rule","field":"stage","operator":"eq","value":"sample_in_progress"},{"type":"rule","field":"name","operator":"eq","value":"sample_in_progress"}]}},"columns":[]}"#;
        sqlx::query("UPDATE crm_views SET config_json=? WHERE id='all'")
            .bind(config)
            .execute(&pool)
            .await
            .unwrap();
        pool.close().await;
        let pool = crate::storage::open(&data, directory.path()).await.unwrap();
        let (stage, sample): (String, String) =
            sqlx::query_as("SELECT stage,sample_status FROM contacts WHERE id=?")
                .bind(id)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(
            (stage.as_str(), sample.as_str()),
            ("quote_sample", "in_progress")
        );
        let body: String = sqlx::query_scalar("SELECT config_json FROM crm_views WHERE id='all'")
            .fetch_one(&pool)
            .await
            .unwrap();
        let value: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(value["query"]["stage"], "quote_sample");
        assert_eq!(
            value["query"]["filter"]["children"][0]["value"],
            "quote_sample"
        );
        assert_eq!(
            value["query"]["filter"]["children"][1]["value"],
            "sample_in_progress"
        );
        let Reply::MigrationReport { report } =
            execute(&pool, Command::MigrationReport, Actor::DESKTOP)
                .await
                .unwrap()
        else {
            panic!("report")
        };
        assert_eq!(report["stage_contacts"], 1);
        assert_eq!(report["affected_views"][0]["id"], "all");
        assert!(std::fs::read_dir(directory.path().join("backups"))
            .unwrap()
            .any(|entry| entry.unwrap().path().extension().is_some_and(|e| e == "db")));
    }

    #[tokio::test]
    async fn independent_orders_batches_and_exact_total_share_the_customer_filter() {
        let directory = tempfile::tempdir().unwrap();
        let pool = crate::storage::open(directory.path(), directory.path())
            .await
            .unwrap();
        let mut tx = pool.begin().await.unwrap();
        let CrmReply::Saved { id: contact } = super::super::contacts::save(
            &mut tx,
            None,
            ContactInput {
                display_name: "Isolated sample customer".into(),
                sample_status: "planned".into(),
                ..Default::default()
            },
            false,
            Actor::DESKTOP,
        )
        .await
        .unwrap() else {
            panic!("contact")
        };
        tx.commit().await.unwrap();
        let sample = OrderInput {
            contact_id: contact.clone(),
            kind: "sample".into(),
            title: "Sample 1".into(),
            status: "evaluating".into(),
            items: vec![
                Item {
                    model: "Model A".into(),
                    quantity: Some("3".into()),
                    unit_price: Some("0.1".into()),
                    ..Default::default()
                },
                Item {
                    model: "Model B".into(),
                    quantity: Some("2".into()),
                    unit_price: Some("1.25".into()),
                    ..Default::default()
                },
            ],
            ..Default::default()
        };
        let Reply::Saved { id, revision } = save(&pool, sample, Actor::DESKTOP).await.unwrap()
        else {
            panic!("save")
        };
        let Reply::Order { order } =
            execute(&pool, Command::Get { id: id.clone() }, Actor::DESKTOP)
                .await
                .unwrap()
        else {
            panic!("order")
        };
        assert_eq!(order.calculated_total.as_deref(), Some("2.8"));
        let item_id = order.input.items[0].id.clone().unwrap();
        let second_item_id = order.input.items[1].id.clone().unwrap();
        let epoch = order.epoch.clone();
        let Reply::Saved { revision, .. } = save_batch(
            &pool,
            BatchInput {
                order_id: id.clone(),
                expected_order_revision: revision,
                expected_epoch: epoch.clone(),
                status: "in_transit".into(),
                items: vec![BatchItem {
                    item_id,
                    quantity: "1".into(),
                }],
                ..Default::default()
            },
            Actor::DESKTOP,
        )
        .await
        .unwrap() else {
            panic!("batch")
        };
        let Reply::Saved { revision, .. } = save_batch(
            &pool,
            BatchInput {
                order_id: id.clone(),
                expected_order_revision: revision,
                expected_epoch: epoch.clone(),
                status: "delivered".into(),
                items: vec![BatchItem {
                    item_id: second_item_id,
                    quantity: "2".into(),
                }],
                ..Default::default()
            },
            Actor::DESKTOP,
        )
        .await
        .unwrap() else {
            panic!("second batch")
        };
        let Reply::Order { order } =
            execute(&pool, Command::Get { id: id.clone() }, Actor::DESKTOP)
                .await
                .unwrap()
        else {
            panic!("batches")
        };
        assert_eq!(order.batches.len(), 2);
        assert!(order.batches.iter().any(|b| b.input.status == "in_transit"));
        assert!(order.batches.iter().any(|b| b.input.status == "delivered"));
        assert!(matches!(
            save_batch(
                &pool,
                BatchInput {
                    order_id: id.clone(),
                    expected_order_revision: revision - 1,
                    expected_epoch: epoch.clone(),
                    status: "delivered".into(),
                    ..Default::default()
                },
                Actor::DESKTOP
            )
            .await,
            Err(Error::Conflict(_))
        ));
        let CrmReply::Contacts { rows, .. } = super::super::contacts::list(
            &pool,
            ContactQuery {
                quick_view: "sample".into(),
                ..Default::default()
            },
            Actor::DESKTOP,
        )
        .await
        .unwrap() else {
            panic!("rows")
        };
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].id, contact);
        let CrmReply::Contacts { rows, .. } = super::super::contacts::list(
            &pool,
            ContactQuery {
                sample_status: "in_transit".into(),
                ..Default::default()
            },
            Actor::DESKTOP,
        )
        .await
        .unwrap() else {
            panic!("filtered")
        };
        assert_eq!(rows.len(), 1);
        let CrmReply::Contacts { rows, .. } = super::super::contacts::list(
            &pool,
            ContactQuery {
                filter: Some(ftw_ipc::views::Filter::Rule {
                    field: "sample".into(),
                    operator: ftw_ipc::views::Operator::Eq,
                    value: Some(serde_json::json!("in_transit")),
                }),
                ..Default::default()
            },
            Actor::DESKTOP,
        )
        .await
        .unwrap() else {
            panic!("advanced filter")
        };
        assert_eq!(rows.len(), 1);
        let mut completed = order.input;
        completed.status = "failed".into();
        let Reply::Saved { revision, .. } = save(&pool, completed, Actor::DESKTOP).await.unwrap()
        else {
            panic!("complete sample")
        };
        let CrmReply::Contacts { rows, .. } = super::super::contacts::list(
            &pool,
            ContactQuery {
                quick_view: "sample".into(),
                ..Default::default()
            },
            Actor::DESKTOP,
        )
        .await
        .unwrap() else {
            panic!("completed filter")
        };
        assert!(
            rows.is_empty(),
            "a failed sample must not look ongoing because of an older shipment"
        );
        archive(&pool, &id, revision, &epoch, true, Actor::DESKTOP)
            .await
            .unwrap();
        let CrmReply::Contacts { rows, .. } = super::super::contacts::list(
            &pool,
            ContactQuery {
                quick_view: "sample".into(),
                ..Default::default()
            },
            Actor::DESKTOP,
        )
        .await
        .unwrap() else {
            panic!("archived filter")
        };
        assert!(
            rows.is_empty(),
            "archiving the only formal sample must not resurrect the legacy status"
        );
        let CrmReply::DevelopmentOverview { record } =
            super::super::contacts::development_overview(&pool, &contact)
                .await
                .unwrap()
        else {
            panic!("overview")
        };
        assert_eq!(record.sample_status, "archived");
    }

    #[tokio::test]
    async fn pending_or_automatic_mail_does_not_change_contact_dates() {
        let directory = tempfile::tempdir().unwrap();
        let pool = crate::storage::open(directory.path(), directory.path())
            .await
            .unwrap();
        let mut tx = pool.begin().await.unwrap();
        let CrmReply::Saved { id: contact } = super::super::contacts::save(
            &mut tx,
            None,
            ContactInput {
                display_name: "Isolated mail customer".into(),
                ..Default::default()
            },
            false,
            Actor::DESKTOP,
        )
        .await
        .unwrap() else {
            panic!("contact")
        };
        tx.commit().await.unwrap();
        sqlx::raw_sql("INSERT INTO local_secrets VALUES('isolated-mail',X'00');
          INSERT INTO email_accounts(id,display_name,email_address,smtp_host,smtp_port,smtp_security,smtp_username,secret_ref)
          VALUES('isolated-mail','Fixture','sender@example.test','smtp.example.test',465,'tls','sender','isolated-mail');")
          .execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO inbox_messages(id,account_id,contact_id,thread_id,message_id_header,raw_sha256,sender,subject,body_text,attachment_names,received_at,raw,kind,message_role,match_state)
          VALUES('isolated-message','isolated-mail',?,'thread','header','hash','buyer@example.test','Fixture','','[]',1700000200,X'00','message','correspondence','pending')")
          .bind(&contact).execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO activities(id,contact_id,event_type,occurred_at,summary,details,related_message_id,source,actor_id,counts_as_contact)
          VALUES('isolated-activity',?,'email_received',1700000200,'reply','','isolated-message','system','test',1)")
          .bind(&contact).execute(&pool).await.unwrap();
        let date: Option<i64> =
            sqlx::query_scalar("SELECT effective_last FROM crm_contact_dates WHERE id=?")
                .bind(&contact)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(date, None);
        async fn target(pool: &SqlitePool) -> Option<String> {
            let CrmReply::Activities { mut rows, .. } =
                super::super::timeline::get(pool, "isolated-activity").await.unwrap()
            else {
                panic!("missing activity")
            };
            rows.pop().unwrap().mail_target_id
        }
        assert_eq!(target(&pool).await, None);
        sqlx::query("UPDATE inbox_messages SET match_state='manual' WHERE id='isolated-message'")
            .execute(&pool)
            .await
            .unwrap();
        let date: Option<i64> =
            sqlx::query_scalar("SELECT effective_last FROM crm_contact_dates WHERE id=?")
                .bind(&contact)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(date, Some(1700000200));
        assert_eq!(target(&pool).await.as_deref(), Some("isolated-message"));
        sqlx::query(
            "UPDATE inbox_messages SET message_role='automatic' WHERE id='isolated-message'",
        )
        .execute(&pool)
        .await
        .unwrap();
        let date: Option<i64> =
            sqlx::query_scalar("SELECT effective_last FROM crm_contact_dates WHERE id=?")
                .bind(&contact)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(date, None);
        assert_eq!(target(&pool).await, None);
        sqlx::query("UPDATE inbox_messages SET message_role='correspondence',contact_id=NULL WHERE id='isolated-message'")
            .execute(&pool).await.unwrap();
        assert_eq!(target(&pool).await, None);
    }

    #[tokio::test]
    async fn legacy_import_preserves_recorded_batches_and_agent_reads_desktop_orders() {
        let directory = tempfile::tempdir().unwrap();
        let pool = crate::storage::open(directory.path(), directory.path())
            .await
            .unwrap();
        let mut tx = pool.begin().await.unwrap();
        let CrmReply::Saved { id: contact } = super::super::contacts::save(
            &mut tx,
            None,
            ContactInput {
                display_name: "Isolated legacy customer".into(),
                sample_status: "evaluating".into(),
                ..Default::default()
            },
            false,
            Actor::DESKTOP,
        )
        .await
        .unwrap() else {
            panic!("contact")
        };
        tx.commit().await.unwrap();
        for (id, reference, model, quantity) in [
            ("legacy-a", "First shipment", "A", 2),
            ("legacy-b", "Second shipment", "B", 3),
            ("legacy-c", "", "C", 4),
        ] {
            sqlx::query("INSERT INTO activities(id,contact_id,event_type,occurred_at,summary,details,source,actor_id,sample_batch_ref,sample_model,sample_quantity)
              VALUES(?,?,'sample',1700000200,'fixture','','manual','test',?,?,?)")
              .bind(id).bind(&contact).bind(reference).bind(model).bind(quantity).execute(&pool).await.unwrap();
        }
        let Reply::Saved { id, .. } = import_legacy(&pool, &contact, Actor::DESKTOP)
            .await
            .unwrap()
        else {
            panic!("import")
        };
        let Reply::Order { order } =
            execute(&pool, Command::Get { id: id.clone() }, Actor::DESKTOP)
                .await
                .unwrap()
        else {
            panic!("order")
        };
        assert_eq!(order.activity_ids.len(), 3);
        assert_eq!(order.input.items.len(), 3);
        assert_eq!(order.batches.len(), 2);
        assert!(order
            .batches
            .iter()
            .all(|batch| batch.input.shipped_at.is_none() && batch.input.status == "unknown"));
        let Reply::Saved { id: retried, .. } = import_legacy(&pool, &contact, Actor::DESKTOP)
            .await
            .unwrap()
        else {
            panic!("retry")
        };
        assert_eq!(id, retried);
        let response = crate::agent::crm_call(
            &pool,
            ftw_ipc::agent::Command::Orders {
                command: Box::new(Command::List {
                    contact_id: contact.clone(),
                    include_archived: false,
                }),
                request_id: None,
            },
            Some("fixture-agent"),
        )
        .await;
        let ftw_ipc::Response::Crm { data } = response else {
            panic!("agent list")
        };
        let CrmReply::Orders { data } = *data else {
            panic!("agent orders")
        };
        let Reply::List {
            orders,
            unassigned_sample_activities,
        } = *data
        else {
            panic!("agent list data")
        };
        assert_eq!(orders.len(), 1);
        assert_eq!(unassigned_sample_activities, 0);
        assert_eq!(orders[0].input.id.as_deref(), Some(id.as_str()));
    }

    #[tokio::test]
    async fn agent_writes_and_retry_are_shared_with_desktop_and_guard_legacy_status() {
        let directory = tempfile::tempdir().unwrap();
        let pool = crate::storage::open(directory.path(), directory.path())
            .await
            .unwrap();
        let mut tx = pool.begin().await.unwrap();
        let CrmReply::Saved { id: contact } = super::super::contacts::save(
            &mut tx,
            None,
            ContactInput {
                display_name: "Shared customer".into(),
                sample_status: "planned".into(),
                ..Default::default()
            },
            false,
            Actor::DESKTOP,
        )
        .await
        .unwrap() else {
            panic!("contact")
        };
        tx.commit().await.unwrap();
        let input = OrderInput {
            contact_id: contact.clone(),
            kind: "sample".into(),
            title: "Shared order".into(),
            status: "evaluating".into(),
            ..Default::default()
        };
        let call = || ftw_ipc::agent::Command::Orders {
            command: Box::new(Command::Save {
                input: input.clone(),
            }),
            request_id: Some("test-request-001".into()),
        };
        let first = crate::agent::crm_call(&pool, call(), Some("fixture-agent")).await;
        let second = crate::agent::crm_call(&pool, call(), Some("fixture-agent")).await;
        assert_eq!(
            serde_json::to_string(&first).unwrap(),
            serde_json::to_string(&second).unwrap()
        );
        let Reply::List { orders, .. } = list(&pool, &contact, false).await.unwrap() else {
            panic!("list")
        };
        assert_eq!(orders.len(), 1);
        assert_eq!(orders[0].input.title, "Shared order");
        let mut tx = pool.begin().await.unwrap();
        let mut current = super::super::contacts::record_on(&mut tx, &contact)
            .await
            .unwrap()
            .input;
        current.notes = "Other information remains editable".into();
        super::super::contacts::save(
            &mut tx,
            Some(contact.clone()),
            current,
            true,
            Actor::DESKTOP,
        )
        .await
        .unwrap();
        tx.commit().await.unwrap();
        let mut tx = pool.begin().await.unwrap();
        let mut current = super::super::contacts::record_on(&mut tx, &contact)
            .await
            .unwrap()
            .input;
        current.sample_status = "passed".into();
        assert!(matches!(
            super::super::contacts::save(
                &mut tx,
                Some(contact.clone()),
                current,
                true,
                Actor::DESKTOP
            )
            .await,
            Err(Error::Invalid("order_status_is_summary"))
        ));
        tx.rollback().await.unwrap();
        let note: String = sqlx::query_scalar("SELECT notes FROM contacts WHERE id=?")
            .bind(&contact)
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(note, "Other information remains editable");
    }

    #[tokio::test]
    async fn unknown_legacy_progress_is_retained_for_review() {
        let directory = tempfile::tempdir().unwrap();
        let pool = crate::storage::open(directory.path(), directory.path())
            .await
            .unwrap();
        let mut tx = pool.begin().await.unwrap();
        let CrmReply::Saved { id: contact } = super::super::contacts::save(
            &mut tx,
            None,
            ContactInput {
                display_name: "Custom historical status".into(),
                sample_status: "Custom status from old records".into(),
                ..Default::default()
            },
            false,
            Actor::DESKTOP,
        )
        .await
        .unwrap() else {
            panic!("contact")
        };
        tx.commit().await.unwrap();
        let Reply::Saved { id, .. } = import_legacy(&pool, &contact, Actor::DESKTOP)
            .await
            .unwrap()
        else {
            panic!("import")
        };
        let Reply::Order { order } = execute(&pool, Command::Get { id }, Actor::DESKTOP)
            .await
            .unwrap()
        else {
            panic!("order")
        };
        assert_eq!(order.input.status, "unknown");
        assert!(order.input.notes.contains("Custom status from old records"));
        let Reply::MigrationReport { report } =
            execute(&pool, Command::MigrationReport, Actor::DESKTOP)
                .await
                .unwrap()
        else {
            panic!("report")
        };
        assert_eq!(report["issues"].as_array().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn company_directory_includes_orders_from_other_company_contacts() {
        let directory = tempfile::tempdir().unwrap();
        let pool = crate::storage::open(directory.path(), directory.path())
            .await
            .unwrap();
        let mut tx = pool.begin().await.unwrap();
        let mut ids = Vec::new();
        for name in ["Company contact one", "Company contact two"] {
            let CrmReply::Saved { id } = super::super::contacts::save(
                &mut tx,
                None,
                ContactInput {
                    display_name: name.into(),
                    company_name: "Fixture Company".into(),
                    country_region: "Fixture Country".into(),
                    ..Default::default()
                },
                true,
                Actor::DESKTOP,
            )
            .await
            .unwrap() else {
                panic!("contact")
            };
            ids.push(id);
        }
        tx.commit().await.unwrap();
        save(
            &pool,
            OrderInput {
                contact_id: ids[1].clone(),
                kind: "bulk".into(),
                title: "Fixture bulk".into(),
                status: "confirmed".into(),
                ..Default::default()
            },
            Actor::DESKTOP,
        )
        .await
        .unwrap();
        let Reply::Directory { rows, .. } = execute(
            &pool,
            Command::CompanyDirectory {
                anchor_id: ids[0].clone(),
                offset: 0,
                kind: None,
            },
            Actor::DESKTOP,
        )
        .await
        .unwrap() else {
            panic!("directory")
        };
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].contact_id, ids[1]);
        for index in 0..22 {
            save(&pool, OrderInput { contact_id: ids[1].clone(), kind: "sample".into(),
                title: format!("Fixture sample {index}"), status: "planned".into(), ..Default::default() }, Actor::DESKTOP).await.unwrap();
        }
        let Reply::Directory { rows, has_more } = execute(&pool, Command::CompanyDirectory {
            anchor_id: ids[0].clone(), offset: 0, kind: Some("sample".into()),
        }, Actor::DESKTOP).await.unwrap() else { panic!("sample directory") };
        assert_eq!((rows.len(), has_more), (20, true));
        assert!(rows.iter().all(|row| row.kind == "sample"));
        let Reply::Directory { rows, has_more } = execute(&pool, Command::CompanyDirectory {
            anchor_id: ids[0].clone(), offset: 20, kind: Some("sample".into()),
        }, Actor::DESKTOP).await.unwrap() else { panic!("sample second page") };
        assert_eq!((rows.len(), has_more), (2, false));
        let Reply::Directory { rows, has_more } = execute(&pool, Command::CompanyDirectory {
            anchor_id: ids[0].clone(), offset: 0, kind: Some("bulk".into()),
        }, Actor::DESKTOP).await.unwrap() else { panic!("bulk directory") };
        assert_eq!((rows.len(), has_more), (1, false));
        assert_eq!(rows[0].kind, "bulk");
    }
}
