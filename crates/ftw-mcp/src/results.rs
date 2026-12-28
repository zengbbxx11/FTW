use super::*;
use serde_json::{json, Value};
use std::sync::Arc;

fn structured_data(name: &str) -> bool {
    matches!(
        name,
        "get_workbench_context"
            | "get_customer_briefs"
            | "get_today_work"
            | "list_shared_work"
            | "discover_workflows"
            | "coordinate_work"
            | "get_mail_task"
            | "get_email_statuses"
            | "manage_customer_operations"
            | "manage_opportunities"
            | "list_customer_orders"
            | "manage_customer_order"
            | "query_customers"
            | "list_customers"
            | "get_customer_state_catalog"
    ) || name.ends_with("_batch")
}

pub fn schema(name: &str) -> Arc<serde_json::Map<String, Value>> {
    let mut s = json!({"type":"object","required":["operation","status","success","version","requires_human","retryable"],
    "properties":{"operation":{"type":"string"},"status":{"type":"string"},"version":{"type":"integer"},
    "success":{"type":["boolean","null"]},"requires_human":{"type":"boolean"},"retryable":{"type":"boolean"},
    "code":{"type":"string"},"detail":{"type":"string"},"hint":{"type":"string"},"entity_id":{"type":"string"},"entity_version":{"type":"integer"},
    "job_id":{"type":"string"}}});
    let p = &mut s["properties"];
    if name.ends_with("_batch") || matches!(name, "get_email_statuses" | "get_customer_briefs") {
        p["summary"] = json!({"type":"object","properties":{"total":{"type":"integer"},"completed":{"type":"integer"},"failed":{"type":"integer"},"pending":{"type":"integer"},"unknown":{"type":"integer"}}});
    }
    if matches!(
        name,
        "get_customer_briefs"
            | "list_customers"
            | "query_customers"
            | "get_today_work"
            | "list_shared_work"
            | "manage_customer_operations"
            | "manage_opportunities"
    ) {
        p["invalid_filter"] = json!({"type":"object","properties":{"field":{"type":"string"}}});
    }
    if matches!(name, "get_email_statuses" | "get_mail_task") {
        p["delivery"] = json!({"type":"object","properties":{"scope":{"const":"returned_rows"},"delivery_unknown":{"type":"integer"},"handled":{"type":"integer"},"unresolved":{"type":"integer"},"bounced":{"type":"integer"},"smtp_accepted":{"type":"integer"},"active":{"type":"integer"},"failed":{"type":"integer"}}});
    }
    if structured_data(name) {
        let item = match name {
            "get_customer_briefs" => {
                json!({"type":"object","required":["contact_id","status","version"],"properties":{"contact_id":{"type":"string"},"status":{"enum":["current","unchanged","not_found_or_inactive"]},"version":{"type":"string"},"facts":{"type":"object"}}})
            }
            "list_shared_work" | "get_today_work" => {
                json!({"type":"object","required":["id","state","fields"],"properties":{"id":{"type":"string"},"state":{"type":"string"},"revision":{"type":"integer"},"fields":{"type":"object"},"resume_input":{"type":"object"}}})
            }
            _ => json!({"type":"object"}),
        };
        p["data"] = json!({"type":"object","properties":{"kind":{"type":"string"},"rows":{"type":"array","items":item}}});
    }
    if name.starts_with("manage_")
        || name.starts_with("list_")
        || matches!(name, "get_today_work" | "query_customers" | "get_mail_task")
    {
        p["returned"] = json!({"type":"integer"});
        p["has_more"] = json!({"type":"boolean"});
        p["total"] = json!({"type":"integer"});
        p["next_offset"] = json!({"type":"integer"});
    }
    Arc::new(s.as_object().unwrap().clone())
}

fn summarize(rows: &[Value]) -> Value {
    let (mut completed, mut failed, mut pending, mut unknown, mut human) = (0, 0, 0, 0, false);
    for r in rows {
        human |= r["requires_human"] == true;
        if r["code"].is_string() || r["status"] == "not_found_or_inactive" {
            if r["status"] == "unknown" {
                unknown += 1;
                human = true
            } else {
                failed += 1
            }
        } else if r["kind"] == "duplicates" {
            pending += 1;
            human = true
        } else if r["kind"] == "agent_review_pending"
            && !(r["change_ids"].as_array().is_some_and(Vec::is_empty) && r["count"] == 0) {
            pending += 1;
            human |= r["reviewable_by_agent"] != true
        } else {
            completed += 1
        }
    }
    let status = if unknown > 0 {
        "unknown"
    } else if completed == rows.len() {
        "completed"
    } else if failed == rows.len() {
        "failed"
    } else if completed == 0 && pending > 0 {
        "pending_review"
    } else {
        "partial_success"
    };
    json!({"status":status,"total":rows.len(),"completed":completed,"failed":failed,"pending":pending,"unknown":unknown,"requires_human":human})
}

// Status queries can succeed even when delivery did not. Never count SMTP acceptance as delivery.
fn mail_page(rows: &[Value]) -> Value {
    let mut counts = json!({"scope":"returned_rows","smtp_accepted":0,"active":0,"bounced":0,"failed":0,
        "handled":0,"unresolved":0,"delivery_unknown":0,"cancelled":0,"needs_review":0,"not_sent":0,"not_found":0});
    for row in rows {
        let key = match row["state"].as_str() {
            Some("delivery_unknown") => "delivery_unknown",
            _ if row["bounced"] == true => "bounced",
            Some("queued" | "sending") => "active",
            Some("smtp_accepted") => "smtp_accepted",
            Some("bounced") => "bounced",
            Some("failed") => "failed",
            Some("cancelled") => "cancelled",
            None if row["code"].is_string() => "not_found",
            Some("pending_approval") => "needs_review",
            _ if row["manual_review_required"] == true => "needs_review",
            _ => "not_sent",
        };
        if matches!(key, "failed" | "bounced") {
            let bucket = if row["handled_at"].is_number() { "handled" } else { "unresolved" };
            counts[bucket] = json!(counts[bucket].as_u64().unwrap() + 1);
        }
        counts[key] = json!(counts[key].as_u64().unwrap() + 1);
    }
    counts
}

fn continuation(data: &mut Value) {
    let epoch = data["epoch"].clone();
    if let Some(rows) = data["rows"].as_array_mut() {
        for row in rows.iter_mut().filter(|r| r["state"] != "done") {
            row["resume_input"] = json!({"expected_epoch":epoch,"expected_revision":row["revision"],
                "id":row["id"],"title":row["title"],"subject_kind":row["fields"]["subject_kind"],
                "subject_id":row["fields"]["subject_id"],"completed":row["detail"],
                "unresolved":row["basis"],"next_action":row["fields"]["next_action"]});
        }
    }
}

pub fn complete(name: &str, args: &serde_json::Map<String, Value>, result: &mut CallToolResult) {
    let Some(text) = result.content.first().and_then(ContentBlock::as_text) else {
        return;
    };
    let Ok(mut value) = serde_json::from_str::<Value>(&text.text) else {
        return;
    };
    let wrapped = matches!(
        value["kind"].as_str(),
        Some("operations" | "opportunities" | "orders")
    ) && value["data"].is_object();
    let data = if wrapped {
        &mut value["data"]
    } else {
        &mut value
    };
    let batch = matches!(
        data["kind"].as_str(),
        Some("batch" | "briefs" | "draft_statuses")
    );
    if batch {
        if let Some(rows) = data["rows"].as_array() {
            data["summary"] = summarize(rows)
        }
    }
    if let Some(label) = args.get("reported_client") {
        data["reported_client"] = label.clone()
    }
    if name == "get_today_work" {
        if let Some(rows) = data["rows"].as_array_mut() {
            for row in rows {
                row["time_basis"] = json!(if row["at"] == 0 {
                    "undated"
                } else if row["fields"]["review_status"].is_string() {
                    "review_on"
                } else if row["state"] == "mail" {
                    "received_at"
                } else {
                    "due_at"
                });
                row["source_tool"] = json!(match row["fields"]["origin"].as_str() {
                    Some("inbox") => "get_email_thread",
                    Some("sync_gap") => "get_mailbox_sync_status",
                    Some("commitment" | "opportunity_review") => "manage_opportunities",
                    _ => "manage_customer_operations",
                });
            }
        }
    }
    if name == "list_shared_work" {
        continuation(data)
    }
    let mut receipt = json!(Receipt::result(name, data));
    if matches!(name, "get_mail_task" | "get_email_statuses") {
        if let Some(rows) = data["rows"].as_array() {
            let mail = mail_page(rows);
            if mail["delivery_unknown"] != 0 {
                receipt["status"] = json!("delivery_unknown");
                receipt["code"] = json!("delivery_unknown");
                receipt["success"] = Value::Null;
                receipt["requires_human"] = json!(true);
            } else if mail["unresolved"] != 0 || mail["needs_review"] != 0 {
                receipt["requires_human"] = json!(true);
                if receipt["success"] == true {
                    receipt["status"] = json!("needs_review");
                    receipt["success"] = Value::Null;
                }
            } else if mail["active"] != 0 && receipt["success"] == true {
                receipt["status"] = json!("in_progress");
                receipt["success"] = Value::Null;
            }
            data["delivery"] = mail.clone();
            receipt["delivery"] = mail;
        }
    }
    if let Some(action) = args.get("action") {
        receipt["action"] = action.clone()
    }
    if data["kind"] == "no_change" {
        receipt["changed"] = json!(false)
    }
    if let Some(epoch) = data["epoch"].as_str() {
        receipt["epoch"] = json!(epoch)
    }
    if batch {
        receipt["summary"] = data["summary"].clone()
    }
    let cmd = args.get("command").unwrap_or(&Value::Null);
    if let Some(a) = cmd["action"].as_str() {
        receipt["action"] = json!(a)
    }
    if let Some(section) = cmd["section"].as_str() {
        receipt["section"] = json!(section)
    }
    if let Some(rows) = data["rows"].as_array() {
        let off = args
            .get("offset")
            .and_then(Value::as_u64)
            .or_else(|| cmd["offset"].as_u64())
            .unwrap_or(0);
        let end = off + rows.len() as u64;
        receipt["returned"] = json!(rows.len());
        if let Some(total) = data["total"].as_u64() {
            receipt["total"] = json!(total)
        }
        if let Some(more) = data["has_more"]
            .as_bool()
            .or_else(|| data["total"].as_u64().map(|n| end < n))
        {
            receipt["has_more"] = json!(more);
            if more && !rows.is_empty() {
                receipt["next_offset"] = json!(end)
            }
        }
    }
    if data["kind"] == "saved" {
        let expected = if name == "manage_customer_order" {
            cmd["input"]["expected_revision"]
                .as_i64()
                .or_else(|| cmd["input"]["expected_order_revision"].as_i64())
                .or_else(|| cmd["expected_revision"].as_i64())
        } else {
            None
        };
        if data["revision"]
            .as_i64()
            .is_some_and(|v| Some(v) == expected)
        {
            receipt["status"] = json!("no_change");
            receipt["changed"] = json!(false)
        }
        if data["affected"].is_number() {
            receipt["affected"] = data["affected"].clone()
        }
    }
    if receipt["changed"] == false {
        data["changed"] = json!(false);
    }
    if let Some(obj) = data.as_object_mut() {
        for k in ["returned", "has_more", "next_offset"] {
            if !receipt[k].is_null() {
                obj.entry(k).or_insert_with(|| receipt[k].clone());
            }
        }
    }
    if structured_data(name) {
        receipt["data"] = data.clone()
    }
    if batch || structured_data(name) || receipt["changed"] == false {
        result.content[0] = ContentBlock::text(value.to_string())
    }
    result.structured_content = Some(receipt)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pending_and_failed_without_completed_is_not_partial_success() {
        let totals = summarize(&[
            json!({"kind":"duplicates"}),
            json!({"code":"crm_revision_conflict"}),
        ]);
        assert_eq!(totals["status"], "pending_review");
        assert_eq!(totals["completed"], 0);
        assert_eq!(totals["failed"], 1);
        assert_eq!(totals["requires_human"], true);
    }

    #[test]
    fn mail_task_distinguishes_delivery_from_reading_jobs() {
        let mut result=CallToolResult::success(vec![ContentBlock::text(json!({"kind":"agent_run_mail",
            "has_more":true,"rows":[{"state":"delivery_unknown"},{"state":"smtp_accepted","bounced":true},
                {"state":"failed"},{"state":"sending"},{"state":"smtp_accepted"}]}).to_string())]);
        complete(
            "get_mail_task",
            json!({"offset":20}).as_object().unwrap(),
            &mut result,
        );
        let r = result.structured_content.unwrap();
        assert_eq!(r["next_offset"], 25);
        assert_eq!(r["status"], "delivery_unknown");
        assert_eq!(r["success"], Value::Null);
        assert_eq!(r["requires_human"], true);
        assert_eq!(r["retryable"], false);
        for key in [
            "delivery_unknown",
            "smtp_accepted",
            "active",
            "failed",
            "bounced",
        ] {
            assert_eq!(r["delivery"][key], 1);
        }
    }
}
