use super::{audit, new_id, orders, Actor, Error, Result};
use ftw_ipc::opportunities::*;
use sha2::{Digest, Sha256};
use sqlx::{sqlite::SqliteRow, Row, SqliteConnection, SqlitePool};
use std::collections::{BTreeMap, HashSet};

const STATES: &[&str] = &[
    "pending",
    "inquiry",
    "quoted",
    "testing",
    "negotiating",
    "won",
    "lost",
    "paused",
];
fn invalid<T>() -> Result<T> {
    Err(Error::Invalid("opportunity"))
}
fn decode(row: &SqliteRow) -> Result<Input> {
    serde_json::from_str(row.get("input")).map_err(|_| Error::Invalid("opportunity_record"))
}
fn source(r: SqliteRow) -> Source {
    Source {
        time_basis: if r.get::<&str, _>("kind") == "order" {
            "order_updated"
        } else {
            "activity_occurred"
        }.to_owned(),
        kind: r.get("kind"),
        id: r.get("id"),
        contact_id: r.get("contact_id"),
        title: r.get("title"),
        revision: r.get("revision"),
        category: r.get("category"),
        status: r.get("status"),
        occurred_at: r.get("occurred_at"),
    }
}
async fn origins(db: &mut SqliteConnection, id: &str) -> Result<Vec<Source>> {
    Ok(sqlx::query("SELECT s.* FROM opportunity_links l JOIN opportunity_sources s ON s.id=l.target AND s.kind=l.kind
 JOIN opportunity_members m ON m.contact_id=s.contact_id AND m.opportunity_id=l.opportunity_id WHERE l.opportunity_id=?")
 .bind(id).map(source).fetch_all(db).await?)
}
pub(super) async fn execute(pool: &SqlitePool, cmd: Command, actor: Actor<'_>) -> Result<Reply> {
    let mut tx = pool
        .begin_with(if cmd.request_id().is_some() {
            "BEGIN IMMEDIATE"
        } else {
            "BEGIN"
        })
        .await?;
    let db = &mut *tx;
    let epoch: String = sqlx::query_scalar("SELECT epoch FROM app_change_epoch WHERE singleton=1")
        .fetch_one(&mut *db)
        .await?;
    let reply = match cmd {
        Command::Receipt { request_id } => {
            let (id,revision)=sqlx::query_as("SELECT opportunity_id,revision FROM opportunity_history WHERE actor=? AND request_id=? AND epoch=?").bind(actor.id).bind(request_id).bind(&epoch).fetch_optional(db).await?.ok_or(Error::NotFound)?;
            Reply::Saved {
                id,
                revision,
                epoch,
            }
        }
        Command::List { filter, offset } => list(db, filter, offset, epoch).await?,
        Command::Today { through, offset } => today(db, through, offset).await?,
        Command::Candidates {
            company_id,
            contact_id,
            keyword,
            offset,
        } => {
            let mut rows=sqlx::query("SELECT c.id,c.display_name,c.company_name FROM contacts c LEFT JOIN crm_company_memberships m ON m.contact_id=c.id WHERE c.archived_at IS NULL AND c.merged_into IS NULL AND (?1='' OR m.company_id=?1) AND (?2='' OR m.company_id=(SELECT company_id FROM crm_company_memberships WHERE contact_id=?2)) AND instr(lower(c.display_name||' '||c.company_name),lower(?3))>0 ORDER BY c.display_name,c.id LIMIT 21 OFFSET ?4").bind(company_id).bind(contact_id).bind(keyword).bind(offset).map(|r:SqliteRow|Member{id:r.get(0),name:format!("{}  {}",r.get::<String,_>(1),r.get::<String,_>(2))}).fetch_all(db).await?;
            let has_more = rows.len() > 20;
            rows.truncate(20);
            Reply::Candidates { rows, has_more }
        }
        Command::Sources {
            contact_id,
            keyword,
            mail_id,
            offset,
        } => {
            let activity = if let Some(mail) = mail_id {
                let sql = format!(
                    "{} a.contact_id=? AND a.source='system' AND mail_target_id=? LIMIT 1",
                    super::timeline::ACTIVITY_SELECT
                );
                Some(
                    sqlx::query(&sql)
                        .bind(&contact_id)
                        .bind(mail)
                        .fetch_optional(&mut *db)
                        .await?
                        .ok_or(Error::Invalid("source_missing"))?
                        .get::<String, _>("id"),
                )
            } else {
                None
            };
            let mut rows=sqlx::query("SELECT * FROM opportunity_sources WHERE contact_id=?1 AND (?2 IS NULL OR (kind='activity' AND id=?2)) AND status<>'archived' AND instr(lower(title),lower(?3))>0 ORDER BY occurred_at DESC,kind,id LIMIT 21 OFFSET ?4")
 .bind(contact_id).bind(activity).bind(keyword).bind(offset).map(source).fetch_all(db).await?;
            let has_more = rows.len() > 20;
            rows.truncate(20);
            Reply::Sources { rows, has_more }
        }
        Command::Get { id } => {
            let row = current(db, &id).await?;
            let input = decode(&row)?;
            let members=sqlx::query("SELECT c.id,c.display_name FROM opportunity_members m JOIN contacts c ON c.id=m.contact_id WHERE opportunity_id=? ORDER BY c.display_name,c.id")
 .bind(&id).map(|r:SqliteRow|Member{id:r.get(0),name:r.get(1)}).fetch_all(&mut *db).await?;
            let sources = origins(db, &id).await?;
            let mut review: bool = row.get("review");
            let totals = amounts(db, &input, &id, false).await?;
            review |= totals.unallocated > 0;
            let enterprise_source = sqlx::query_scalar("SELECT p.first_source FROM ops_companies p JOIN opportunity_ownership v ON p.id=v.owner_id WHERE v.id=?").bind(&id).fetch_optional(&mut *db).await?;
            let sample_sales = super::operations::samples::for_decision(db, &id).await?;
            Reply::Record {
                sample_sales,
                enterprise_source,
                id,
                revision: row.get("revision"),
                epoch,
                input: Box::new(input),
                members,
                sources,
                review,
                amounts: totals.amounts,
                orders: totals.orders,
                unallocated: totals.unallocated,
                remaining: totals.remaining,
            }
        }
        Command::History { id, offset } => {
            current(db, &id).await?;
            let events=sqlx::query("SELECT * FROM opportunity_history WHERE opportunity_id=? ORDER BY revision DESC LIMIT 11 OFFSET ?")
 .bind(id).bind(offset).fetch_all(db).await?;
            let mut rows = Vec::new();
            let has_more = events.len() > 10;
            for r in events.iter().take(10) {
                let snapshot = decode(r)?;
                rows.push(Event {
                    revision: r.get("revision"),
                    at: r.get("at"),
                    source: r.get("source"),
                    status: snapshot.status.clone(),
                    note: snapshot.progress.clone(),
                    snapshot,
                });
            }
            Reply::History { rows, has_more }
        }
        Command::Save {
            request_id,
            id,
            expected_epoch,
            expected_revision,
            mut input,
        } => {
            if expected_epoch != epoch {
                return Err(Error::Invalid("opportunity_epoch"));
            }
            check_id(&request_id)?;
            let raw = serde_json::to_vec(&(&id, expected_revision, &input))
                .map_err(|_| Error::Invalid("input"))?;
            if raw.len() > 60000 {
                return Err(Error::Invalid("opportunity_size"));
            }
            let digest = format!("{:x}", Sha256::digest(raw));
            let receipt = sqlx::query(
                "SELECT opportunity_id,revision,epoch,digest
                FROM opportunity_history WHERE actor=? AND request_id=?",
            )
            .bind(actor.id)
            .bind(&request_id)
            .fetch_optional(&mut *db)
            .await?;
            if let Some(r) = receipt {
                if r.get::<String, _>("epoch") != epoch || r.get::<String, _>("digest") != digest {
                    return Err(Error::Invalid("request_id_reused"));
                }
                Reply::Saved {
                    id: r.get(0),
                    revision: r.get(1),
                    epoch,
                }
            } else {
                let (id, revision) = match id {
                    Some(id) => {
                        let r = current(db, &id).await?;
                        let rev: i64 = r.get("revision");
                        if expected_revision != Some(rev) {
                            return Err(Error::Conflict(rev));
                        }
                        let old = decode(&r)?;
                        if old.contact_id != input.contact_id {
                            return Err(Error::Invalid("opportunity_owner"));
                        }
                        if old.status != "pending" && input.status == "pending" {
                            return Err(Error::Invalid("pending_evidence"));
                        }
                        if !old.enterprise_source.is_empty()
                            && old.enterprise_source != input.enterprise_source
                        {
                            return Err(Error::Invalid("enterprise_attribution"));
                        }
                        if old.source != input.source && (!old.source.is_empty() || sqlx::query_scalar::<_,bool>("SELECT EXISTS(SELECT 1 FROM ops_attribution WHERE opportunity_id=?)").bind(&id).fetch_one(&mut *db).await?) { return Err(Error::Invalid("attribution_reason")); }
                        if old.status == "won"
                            && input.status != "won"
                            && input.reason.trim().is_empty()
                        {
                            return Err(Error::Invalid("correction_reason"));
                        }
                        if old
                            .commitments
                            .iter()
                            .any(|c| !input.commitments.iter().any(|n| n.id == c.id))
                        {
                            return Err(Error::Invalid("commitment_removed"));
                        }
                        (id, rev + 1)
                    }
                    None if expected_revision.is_none() => (new_id(), 1),
                    None => return invalid(),
                };
                validate(&mut input)?;
                save(db, &id, revision, &input).await?;
                sqlx::query("INSERT INTO opportunity_history(opportunity_id,revision,actor,source,request_id,epoch,digest,input)
                    SELECT id,revision,?,?,?,?,?,input FROM crm_opportunities WHERE id=?")
                    .bind(actor.id).bind(actor.source.as_str()).bind(request_id)
                    .bind(&epoch).bind(digest).bind(&id).execute(&mut *db).await?;
                audit(
                    db,
                    actor,
                    "opportunity",
                    &id,
                    if revision == 1 { "create" } else { "update" },
                )
                .await?;
                sqlx::query("UPDATE app_change_counters SET revision=revision+1 WHERE domain='opportunities'").execute(db).await?;
                Reply::Saved {
                    id,
                    revision,
                    epoch,
                }
            }
        }
    };
    tx.commit().await?;
    Ok(reply)
}
async fn current(db: &mut SqliteConnection, id: &str) -> Result<SqliteRow> {
    let row = sqlx::query(
        "SELECT o.*,v.blocked,EXISTS(SELECT 1 FROM opportunity_review WHERE id=o.id) review
 FROM crm_opportunities o JOIN opportunity_ownership v USING(id) WHERE o.id=?",
    )
    .bind(id)
    .fetch_optional(db)
    .await?
    .ok_or(Error::NotFound)?;
    if row.get::<bool, _>("blocked") {
        return Err(Error::Invalid("opportunity_membership"));
    }
    Ok(row)
}
pub(super) fn check_id(id: &str) -> Result<()> {
    if !(8..=120).contains(&id.len())
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_:".contains(&b))
    {
        return Err(Error::Invalid("request_id"));
    }
    Ok(())
}
fn validate(i: &mut Input) -> Result<()> {
    i.product = i.product.trim().to_owned();
    i.need = i.need.trim().to_owned();
    i.title = i.title.trim().to_owned();
    if i.title.is_empty() {
        i.title = i.need.chars().take(60).collect()
    }
    if i.need.is_empty()
        || i.title.chars().count() > 160
        || i.evidence.trim().is_empty()
        || !STATES.contains(&i.status.as_str())
        || !(1..=253402300799).contains(&i.occurred_at)
        || i.participants.len() > 30
        || i.links.len() > 100
        || i.commitments.len() > 100
    {
        return invalid();
    }
    if i.status == "pending"
        && (!i.commitments.is_empty()
            || i.links.iter().any(|l| l.kind == "order")
            || i.previous_id.is_some())
    {
        return Err(Error::Invalid("pending_evidence"));
    }
    if i.status == "paused" && i.reason.trim().is_empty() && i.resume_when.trim().is_empty() {
        return Err(Error::Invalid("pause_reason"));
    }
    if i.status == "won" {
        if i.decision_basis.trim().is_empty()
            || !i
                .won_at
                .is_some_and(|t| t >= i.occurred_at && t <= 253402300799)
        {
            return Err(Error::Invalid("decision_basis"));
        }
    } else if i.won_at.is_some() {
        return Err(Error::Invalid("won_at"));
    }
    let mut seen = HashSet::new();
    for c in &i.commitments {
        check_id(&c.id)?;
        if !seen.insert(&c.id)
            || !matches!(c.party.as_str(), "us" | "customer")
            || !matches!(c.state.as_str(), "open" | "done" | "cancelled")
            || c.text.trim().is_empty()
            || c.basis.trim().is_empty()
            || c.due_at.is_some_and(|t| {
                !(1..=253402300799).contains(&t) || (!c.date_only && c.zone.trim().is_empty())
            })
        {
            return Err(Error::Invalid("commitment"));
        }
        if i.archived && c.state == "open" {
            return Err(Error::Invalid("open_commitment"));
        }
    }
    Ok(())
}
async fn save(db: &mut SqliteConnection, id: &str, revision: i64, i: &Input) -> Result<()> {
    let mut members = HashSet::new();
    let mut company = None;
    for m in std::iter::once(&i.contact_id).chain(&i.participants) {
        let owner:Option<String>=sqlx::query_scalar("SELECT m.company_id FROM contacts c LEFT JOIN crm_company_memberships m ON m.contact_id=c.id WHERE c.id=? AND c.archived_at IS NULL AND c.merged_into IS NULL").bind(m).fetch_optional(&mut *db).await?.ok_or(Error::ReadOnly)?;
        if !members.is_empty() && (owner.is_none() || owner != company) || !members.insert(m) {
            return Err(Error::Invalid("opportunity_membership"));
        }
        company = owner;
    }
    if let Some(prev) = &i.previous_id {
        let previous = decode(&current(db, prev).await?)?;
        if prev == id
            || !members.contains(&previous.contact_id)
                && !previous.participants.iter().any(|x| members.contains(x))
        {
            return Err(Error::Invalid("previous_id"));
        }
        if sqlx::query_scalar::<_,bool>("WITH RECURSIVE path(n) AS (SELECT ? UNION SELECT json_extract(input,'$.previous_id') FROM crm_opportunities JOIN path ON id=n) SELECT EXISTS(SELECT 1 FROM path WHERE n=?)").bind(prev).bind(id).fetch_one(&mut *db).await?{return Err(Error::Invalid("previous_id"))}
    }
    let mut seen = HashSet::new();
    for l in &i.links {
        if !seen.insert((&l.kind, &l.id)) || l.kind != "order" && l.allocation.is_some() {
            return Err(Error::Invalid("duplicate_link"));
        }
        let s = sqlx::query("SELECT * FROM opportunity_sources WHERE kind=? AND id=?")
            .bind(&l.kind)
            .bind(&l.id)
            .map(source)
            .fetch_optional(&mut *db)
            .await?
            .ok_or(Error::Invalid("source_missing"))?;
        if !members.contains(&s.contact_id) || s.revision != l.revision || s.status == "archived" {
            return Err(Error::Invalid("source_changed"));
        }
        if revision == 1 && sqlx::query_scalar::<_,bool>("SELECT EXISTS(SELECT 1 FROM opportunity_links l JOIN crm_opportunities o ON o.id=l.opportunity_id WHERE l.kind=? AND l.target=? AND NOT (o.status='pending' AND o.archived) AND lower(json_extract(o.input,'$.need'))=lower(?) AND lower(json_extract(o.input,'$.product'))=lower(?))")
 .bind(&l.kind).bind(&l.id).bind(&i.need).bind(&i.product).fetch_one(&mut *db).await?{return Err(Error::Invalid("duplicate_opportunity"))}
    }
    amounts(db, i, id, true).await?;
    let input = serde_json::to_string(i).map_err(|_| Error::Invalid("input"))?;
    let due = i
        .commitments
        .iter()
        .filter(|c| c.state == "open")
        .filter_map(|c| c.due_at)
        .min();
    sqlx::query("INSERT INTO crm_opportunities(id,contact_id,company_id,revision,input,next_due) VALUES(?,?,?,?,?,?)
 ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,company_id=excluded.company_id,input=excluded.input,updated_at=unixepoch(),next_due=excluded.next_due")
 .bind(id).bind(&i.contact_id).bind(company).bind(revision).bind(input).bind(due).execute(&mut *db).await?;
    sqlx::query("DELETE FROM opportunity_members WHERE opportunity_id=?")
        .bind(id)
        .execute(&mut *db)
        .await?;
    for m in members {
        sqlx::query("INSERT INTO opportunity_members VALUES(?,?)")
            .bind(id)
            .bind(m)
            .execute(&mut *db)
            .await?;
    }
    sqlx::query("DELETE FROM opportunity_links WHERE opportunity_id=?")
        .bind(id)
        .execute(&mut *db)
        .await?;
    for l in &i.links {
        sqlx::query("INSERT INTO opportunity_links VALUES(?,?,?,?,?)")
            .bind(id)
            .bind(&l.kind)
            .bind(&l.id)
            .bind(l.revision)
            .bind(&l.allocation)
            .execute(&mut *db)
            .await?;
    }
    Ok(())
}
async fn list(db: &mut SqliteConnection, f: Filter, offset: u32, epoch: String) -> Result<Reply> {
    if f.link_id.is_empty()!=f.link_kind.is_empty() || !matches!(f.link_kind.as_str(),""|"activity"|"order") {return Err(Error::Invalid("opportunity_link_filter"))}
    let condition = match f.status.as_str() {
        "active" | "" => "o.archived=0 AND o.status NOT IN ('won','lost','paused','pending')",
        "archived" => "o.archived=1",
        "all" => "1",
        "paid_sample" => {
            "NOT o.archived AND o.id IN (SELECT opportunity_id FROM sample_sales WHERE settlement='paid')"
        }
        "review" => "NOT o.archived AND r.id IS NOT NULL",
        s if STATES.contains(&s) => "o.status=?1 AND o.archived=0",
        _ => return invalid(),
    };
    let from=format!("FROM crm_opportunities o JOIN opportunity_ownership v USING(id) LEFT JOIN opportunity_review r ON r.id=o.id
 LEFT JOIN (SELECT opportunity_id,count(*) n FROM sample_sales WHERE settlement='paid' GROUP BY opportunity_id) paid ON paid.opportunity_id=o.id
 WHERE v.blocked=0 AND ({condition}) AND (?2='' OR o.id IN (SELECT opportunity_id FROM opportunity_members WHERE contact_id=?2))
 AND (?3='' OR v.owner_id=?3)
 AND (?4='' OR instr(lower(json_extract(o.input,'$.title')||' '||json_extract(o.input,'$.product')||' '||json_extract(o.input,'$.need')||' '||v.company||' '||v.contact_name),lower(?4))>0 OR EXISTS(SELECT 1 FROM opportunity_members mm JOIN contacts cc ON cc.id=mm.contact_id WHERE mm.opportunity_id=o.id AND instr(lower(cc.display_name),lower(?4))>0))
 AND (?5='' OR instr(lower(json_extract(o.input,'$.source')),lower(?5))>0)
 AND (?6 IS NULL OR o.next_due<=?6)
 AND (?7='' OR o.id IN (SELECT opportunity_id FROM opportunity_links WHERE target=?7 AND kind=?8))");
    let count = format!("SELECT count(*) {from}");
    let select=format!("SELECT o.id,o.revision,o.contact_id,o.status,o.archived,o.updated_at,o.next_due,v.contact_name,v.company,r.id IS NOT NULL review,
 coalesce(paid.n,0) paid_samples,
 json_extract(o.input,'$.title') title,json_extract(o.input,'$.product') product,json_extract(o.input,'$.source') source,substr(json_extract(o.input,'$.next_step'),1,200) next_step {from}
 ORDER BY o.next_due IS NULL,o.next_due,o.updated_at DESC,o.id LIMIT 20 OFFSET ?9");
    let query = |sql| {
        sqlx::query(sql)
            .bind(&f.status)
            .bind(&f.contact_id)
            .bind(&f.company_id)
            .bind(&f.keyword)
            .bind(&f.source)
            .bind(f.due_before)
            .bind(&f.link_id)
            .bind(&f.link_kind)
    };
    let total = query(&count).fetch_one(&mut *db).await?.get(0);
    let rows = query(&select)
        .bind(offset)
        .map(|r: SqliteRow| Summary {
            id: r.get("id"),
            title: r.get("title"),
            revision: r.get("revision"),
            product: r.get("product"),
            contact_id: r.get("contact_id"),
            contact_name: r.get("contact_name"),
            company: r.get("company"),
            status: r.get("status"),
            source: r.get("source"),
            next_step: r.get("next_step"),
            next_due: r.get("next_due"),
            archived: r.get("archived"),
            updated_at: r.get("updated_at"),
            paid_samples: r.get("paid_samples"),
            review: r.get("review"),
        })
        .fetch_all(db)
        .await?;
    Ok(Reply::List { rows, total, epoch })
}
async fn today(db: &mut SqliteConnection, through: i64, offset: u32) -> Result<Reply> {
    let records=sqlx::query("WITH tasks AS (
 SELECT o.id,json_extract(input,'$.title') title,json_extract(j.value,'$.text') item,json_extract(j.value,'$.party') party,
 json_extract(j.value,'$.due_at') due,json_extract(j.value,'$.date_only') date_only,0 review,j.key pos
 FROM crm_opportunities o JOIN opportunity_ownership v USING(id),json_each(input,'$.commitments') j
 WHERE v.blocked=0 AND o.next_due<=?1 AND json_extract(j.value,'$.state')='open' AND json_extract(j.value,'$.due_at')<=?1
 UNION ALL SELECT o.id,CASE WHEN blocked THEN '公司归属待核对' ELSE json_extract(input,'$.title') END,
 CASE WHEN blocked THEN '请核对联系人合并或公司变更' WHEN o.status='pending' THEN '请核对是否存在独立采购需求' ELSE '请复核原件版本或订单状态' END,'',NULL,0,1,0
 FROM crm_opportunities o JOIN opportunity_ownership USING(id) LEFT JOIN opportunity_review r USING(id) WHERE NOT o.archived AND (blocked OR r.id IS NOT NULL))
 SELECT *,count(*) OVER() total FROM tasks ORDER BY review,due,id,pos LIMIT 20 OFFSET ?2").bind(through).bind(offset).fetch_all(db).await?;
    let total = records.first().map_or(0, |r| r.get("total"));
    let rows = records
        .into_iter()
        .map(|r| Task {
            id: r.get("id"),
            title: r.get("title"),
            item: r.get("item"),
            party: r.get("party"),
            due_at: r.get("due"),
            date_only: r.get("date_only"),
            review: r.get("review"),
        })
        .collect();
    Ok(Reply::Today { rows, total })
}

#[derive(Default)]
struct Totals {
    amounts: BTreeMap<String, String>,
    orders: usize,
    unallocated: usize,
    remaining: BTreeMap<String, String>,
}
pub(super) fn units(s: &str) -> Result<i128> {
    let (w, f) = s.split_once('.').unwrap_or((s, ""));
    if w.is_empty()
        || w.len() > 27
        || f.len() > 8
        || !w.bytes().chain(f.bytes()).all(|b| b.is_ascii_digit())
    {
        return Err(Error::Invalid("allocation"));
    }
    format!("{w}{f:0<8}")
        .parse()
        .map_err(|_| Error::Invalid("allocation"))
}
pub(super) fn money(x: i128) -> String {
    format!("{}.{:08}", x / 100000000, x % 100000000)
        .trim_end_matches('0')
        .trim_end_matches('.')
        .to_owned()
}
async fn amounts(
    db: &mut SqliteConnection,
    input: &Input,
    id: &str,
    writing: bool,
) -> Result<Totals> {
    let mut totals = Totals::default();
    let ids: Vec<_> = input
        .links
        .iter()
        .filter(|l| l.kind == "order")
        .map(|l| l.id.clone())
        .collect();
    if ids.is_empty() {
        return Ok(totals);
    }
    let records = orders::load_many(db, &ids).await?;
    let others:Vec<(String,Option<String>)>=sqlx::query_as("SELECT target,allocation FROM opportunity_links WHERE kind='order' AND opportunity_id<>? AND target IN (SELECT value FROM json_each(?))")
 .bind(id).bind(serde_json::to_string(&ids).map_err(|_|Error::Invalid("orders"))?).fetch_all(db).await?;
    let mut sums = BTreeMap::<String, i128>::new();
    for order in records {
        let key = order.input.id.as_deref().ok_or(Error::NotFound)?;
        let link = input
            .links
            .iter()
            .find(|l| l.kind == "order" && l.id == key)
            .ok_or(Error::NotFound)?;
        let currency = order.input.currency.trim().to_uppercase();
        let valid = order.archived_at.is_none()
            && order.input.kind == "bulk"
            && matches!(
                order.input.status.as_str(),
                "confirmed" | "production" | "quality" | "shipping" | "completed"
            );
        if !valid || currency.is_empty() || order.effective_total.is_none() {
            if writing && link.allocation.is_some() {
                return Err(Error::Invalid("allocation"));
            }
            if valid {
                totals.unallocated += 1
            }
            continue;
        }
        totals.orders += 1;
        let total = units(order.effective_total.as_deref().unwrap())?;
        let mut shared = false;
        let mut used: i128 = 0;
        for (_, share) in others.iter().filter(|(k, _)| k == key) {
            shared = true;
            if let Some(s) = share {
                used = used.saturating_add(units(s)?)
            }
        }
        let own = match &link.allocation {
            Some(s) => units(s)?,
            None if !shared => total,
            None => 0,
        };
        if used.saturating_add(own) > total {
            if writing {
                return Err(Error::Invalid("allocation"));
            }
            totals.unallocated += 1;
            continue;
        }
        if used + own < total {
            totals.unallocated += 1;
            totals
                .remaining
                .insert(key.to_owned(), money(total - used - own));
        }
        if own > 0 || !shared {
            *sums.entry(currency).or_default() += own;
        }
    }
    totals.amounts = sums.into_iter().map(|(k, v)| (k, money(v))).collect();
    Ok(totals)
}

// Contact merge already moved activities and orders in this transaction.
// Keep the old link revisions so the next reader can see what changed.
pub(super) async fn merge_members(
    db: &mut SqliteConnection,
    actor: Actor<'_>,
    primary: &str,
    secondary: &str,
    epoch: &str,
) -> Result<()> {
    let rows=sqlx::query("SELECT o.id,o.input FROM opportunity_members m JOIN crm_opportunities o ON o.id=m.opportunity_id WHERE m.contact_id=?")
 .bind(secondary).fetch_all(&mut *db).await?;
    for row in rows {
        let id: String = row.get("id");
        let mut i = decode(&row)?;
        if i.contact_id == secondary {
            i.contact_id = primary.to_owned();
        }
        let mut seen = HashSet::from([i.contact_id.clone()]);
        i.participants.retain_mut(|m| {
            if m == secondary {
                *m = primary.to_owned();
            }
            seen.insert(m.clone())
        });
        let input = serde_json::to_string(&i).map_err(|_| Error::Invalid("opportunity_record"))?;
        sqlx::query("UPDATE crm_opportunities SET input=?,contact_id=?,revision=revision+1,updated_at=unixepoch() WHERE id=?")
 .bind(&input).bind(&i.contact_id).bind(&id).execute(&mut *db).await?;
        sqlx::query("INSERT OR IGNORE INTO opportunity_members VALUES(?,?)")
            .bind(&id)
            .bind(primary)
            .execute(&mut *db)
            .await?;
        sqlx::query("DELETE FROM opportunity_members WHERE opportunity_id=? AND contact_id=?")
            .bind(&id)
            .bind(secondary)
            .execute(&mut *db)
            .await?;
        if sqlx::query_scalar::<_, bool>("SELECT blocked FROM opportunity_ownership WHERE id=?")
            .bind(&id)
            .fetch_one(&mut *db)
            .await?
        {
            return Err(Error::Invalid("opportunity_membership"));
        }
        sqlx::query("INSERT INTO opportunity_history(opportunity_id,revision,actor,source,request_id,epoch,digest,input)
 SELECT id,revision,?,?,?,?,?,input FROM crm_opportunities WHERE id=?")
 .bind(actor.id).bind(actor.source.as_str()).bind(format!("merge.{}",new_id())).bind(epoch).bind(format!("{:x}",Sha256::digest(input))).bind(&id).execute(&mut *db).await?;
        audit(db, actor, "opportunity", &id, "merge_member").await?;
    }
    Ok(())
}
