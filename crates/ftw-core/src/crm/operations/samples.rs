use super::*;

pub(super) async fn date(
    db: &mut Db,
    rev: i64,
    manager: bool,
    order: String,
    order_revision: i64,
    day: Option<String>,
    basis: String,
) -> Result<Saved> {
    required(&basis)?;
    let row = one(
        db,
        "SELECT revision,date_revision,settlement,contact_archived FROM sample_sales WHERE id=?",
        &order,
    )
    .await?;
    version(rev, row.get(1))?;
    version(order_revision, row.get(0))?;
    if row.get::<&str, _>(2) != "paid" || row.get::<Option<i64>, _>(3).is_some() {
        return invalid();
    }
    if rev > 0 || day.is_none() {
        require_manager(manager)?;
    }
    if let Some(ref d) = day {
        if d.len()!=10 || !sqlx::query_scalar::<_,bool>("SELECT coalesce(?1=date(?1,'+0 days') AND ?1 BETWEEN '1900-01-01' AND date('now','localtime'),0)").bind(d).fetch_one(&mut *db).await?{return Err(Error::Invalid("sample_date"))}
    }
    sqlx::query("INSERT INTO sample_payment_dates(order_id,revision,paid_on,basis) VALUES(?,?,?,?) ON CONFLICT(order_id) DO UPDATE SET revision=excluded.revision,paid_on=excluded.paid_on,basis=excluded.basis").bind(&order).bind(rev+1).bind(&day).bind(&basis).execute(&mut *db).await?;
    sqlx::query("UPDATE app_change_counters SET revision=revision+1 WHERE domain='opportunities'")
        .execute(db)
        .await?;
    Ok((
        order,
        rev + 1,
        1,
        "sample_date",
        format!("{} · {}", day.as_deref().unwrap_or("待核实"), basis),
    ))
}

pub(super) enum Scope<'a> {
    All,
    Companies(&'a [&'a String]),
    Decisions(&'a [String]),
}
pub(super) struct Sale {
    entry: Entry,
    customer: String,
    currency: String,
    gross: Option<i128>,
    cash: Option<i128>,
    days: Option<i64>,
    follow: bool,
    dated: bool,
}
impl Sale {
    pub(super) fn decision(&self) -> &str {
        &self.entry.opportunity_id
    }
}
fn total(row: &SqliteRow) -> Result<Option<i128>> {
    if let Some(n) = row.get::<Option<String>, _>("total_override") {
        return Ok(Some(units(&n)?));
    }
    let lines: Vec<(Option<String>, Option<String>)> =
        serde_json::from_str(row.get("items")).map_err(|_| Error::Invalid("sample_items"))?;
    if lines.is_empty() {
        return Ok(None);
    }
    let mut sum = 0i128;
    for (q, p) in lines {
        let (Some(q), Some(p)) = (q, p) else {
            return Ok(None);
        };
        sum += super::super::orders::decimal(&q, "quantity")?
            * super::super::orders::decimal(&p, "price")?;
    }
    Ok(Some(sum))
}

pub(super) async fn load(db: &mut Db, f: &Filter, scope: Scope<'_>) -> Result<Vec<Sale>> {
    let (predicate, ids) = match scope {
        Scope::All => ("1", "[]".into()),
        Scope::Companies(ids) => (
            "s.company_id IN (SELECT value FROM json_each(?1))",
            json(&ids)?,
        ),
        Scope::Decisions(ids) => (
            "s.opportunity_id IN (SELECT value FROM json_each(?1))",
            json(&ids)?,
        ),
    };
    let sql=format!("WITH records AS (
    SELECT s.*,q.queue_state trial_state,q.review_status,q.review_on,q.waiting,q.phase,
      q.id review_order,q.contact_id review_owner,coalesce(p.name,s.display_name) customer,coalesce(nullif(p.country,''),s.country_region) country,
      coalesce(p.industry,'') industry,
      (SELECT group_concat(model,' / ') FROM crm_order_items WHERE order_id=s.id) models,
      (SELECT json_group_array(json_array(quantity,unit_price)) FROM crm_order_items WHERE order_id=s.id) items,
      unixepoch(s.paid_on,'utc') paid_at,
      CASE WHEN s.stage='won' AND s.won_at<=coalesce(?8,unixepoch()) THEN
      cast(julianday(date(s.won_at,'unixepoch','localtime'))-julianday(s.paid_on) AS INTEGER) END days,
      coalesce(s.settlement='paid' AND s.paid_on<=date('now','localtime','-30 days') AND s.contact_archived IS NULL
        AND s.stage NOT IN ('won','lost','paused') AND NOT s.archived
        AND EXISTS(SELECT 1 FROM contacts c WHERE c.id=s.contact_id AND c.merged_into IS NULL AND c.stage NOT IN ('paused','lost','excluded'))
        AND NOT EXISTS(SELECT 1 FROM ops_trial_checks t WHERE t.opportunity_id=s.opportunity_id)
        AND NOT EXISTS(SELECT 1 FROM crm_opportunities o WHERE o.id=s.opportunity_id AND o.next_due IS NOT NULL)
        AND NOT EXISTS(SELECT 1 FROM crm_contact_dates a WHERE a.id=s.contact_id AND a.effective_last>unixepoch()-2592000)
        AND NOT EXISTS(SELECT 1 FROM opportunity_review r WHERE r.id=s.opportunity_id),0) follow
    FROM sample_sales s LEFT JOIN ops_companies p ON p.id=s.company_id
    LEFT JOIN ops_trial_queue q ON s.settlement='paid' AND
       (q.opportunity_id=s.opportunity_id OR (s.opportunity_id IS NULL AND q.id=s.id))
    WHERE {predicate} AND (?13='' OR s.contact_id=?13)
    AND (?2='' OR s.company_id=?2) AND (?3='' OR s.opportunity_id=?3)
    AND (?4='' OR s.channel=?4) AND (?5='' OR EXISTS(SELECT 1 FROM ops_work w WHERE w.batch_id=?5 AND (w.company_id=s.company_id OR w.contact_id=s.contact_id)))
    AND (?6='' OR EXISTS(SELECT 1 FROM crm_order_items WHERE order_id=s.id AND model=?6)))
    SELECT * FROM records WHERE (?7 IS NULL OR paid_at>=?7) AND (?8 IS NULL OR paid_at<=?8)
    AND (?9='' OR country=?9) AND (?10='' OR industry=?10)
    AND (?11='' OR instr(lower(customer||' '||display_name||' '||title||' '||coalesce(models,'')||' '||id),lower(?11))>0)
    AND (?12='' OR settlement=?12 OR (?12='follow' AND follow) OR (?12='undated' AND settlement='paid' AND paid_on IS NULL))
    ORDER BY follow DESC,paid_on DESC,updated_at DESC,id");
    let rows = sqlx::query(&sql)
        .bind(ids)
        .bind(&f.company_id)
        .bind(&f.opportunity_id)
        .bind(&f.source)
        .bind(&f.batch_id)
        .bind(&f.product)
        .bind(f.since)
        .bind(f.through)
        .bind(&f.country)
        .bind(&f.industry)
        .bind(&f.keyword)
        .bind(&f.state)
        .bind(&f.contact_id)
        .fetch_all(db)
        .await?;
    let mut out = Vec::new();
    for r in rows {
        let company: String = r.get::<Option<String>, _>("company_id").unwrap_or_default();
        let contact: String = r.get("contact_id");
        let customer = if company.is_empty() {
            format!("person/{contact}")
        } else {
            format!("company/{company}")
        };
        let state: String = r.get("settlement");
        let currency = r.get::<String, _>("currency").trim().to_uppercase();
        let gross = total(&r)?;
        let cash = r
            .get::<Option<String>, _>("paid_amount")
            .as_deref()
            .map(units)
            .transpose()?;
        let day = r.get::<Option<String>, _>("paid_on");
        let days = r.get::<Option<i64>, _>("days").filter(|n| *n >= 0);
        let follow = r.get("follow");
        let opportunity = r
            .get::<Option<String>, _>("opportunity_id")
            .unwrap_or_default();
        let mut fields = Fields::from([
            ("sample_contact".into(), contact),
            (
                "order_revision".into(),
                r.get::<i64, _>("revision").to_string(),
            ),
            (
                "product".into(),
                r.get::<Option<String>, _>("models").unwrap_or_default(),
            ),
            ("source".into(), r.get("channel")),
            ("country".into(), r.get("country")),
            (
                "sample_total".into(),
                gross.map_or_else(|| "待登记".into(), |v| format!("{} {}", currency, money(v))),
            ),
            (
                "sample_received".into(),
                cash.map_or_else(|| "未登记".into(), |v| format!("{} {}", currency, money(v))),
            ),
        ]);
        if currency.is_empty() && (gross.is_some() || cash.is_some()) {
            fields.insert("currency_gap".into(), "请核对币种".into());
        }
        if state == "paid" {
            for key in ["trial_state", "review_status", "review_on", "waiting", "phase", "review_order", "review_owner"] {
                if let Some(value) = r.get::<Option<String>, _>(key) {
                    fields.insert(key.into(), value);
                }
            }
            fields.insert(
                "paid_on".into(),
                day.clone().unwrap_or_else(|| "待核实".into()),
            );
            if let Some(n) = days {
                fields.insert("conversion_days".into(), format!("{n} 天"));
            }
            if follow {
                fields.insert(
                    "sample_review".into(),
                    "付款已满 30 天，近 30 天未记录联系，先核实进展".into(),
                );
            }
        }
        if opportunity.is_empty() {
            fields.insert(
                "sample_link".into(),
                if r.get::<i64, _>("link_count") > 0 {
                    "归属待核对"
                } else {
                    "未关联商机"
                }
                .into(),
            );
        }
        let entry = Entry {
            id: r.get("id"),
            revision: r.get("date_revision"),
            title: r.get("customer"),
            state,
            at: r.get::<Option<i64>, _>("paid_at").unwrap_or_default(),
            company_id: company,
            opportunity_id: opportunity,
            detail: r.get("title"),
            basis: r.get::<Option<String>, _>("basis").unwrap_or_default(),
            fields,
        };
        out.push(Sale {
            entry,
            customer,
            currency,
            gross,
            cash,
            days,
            follow,
            dated: day.is_some(),
        })
    }
    Ok(out)
}

pub(super) fn summary<'a>(sales: impl Iterator<Item = &'a Sale>) -> SampleSummary {
    let mut s = SampleSummary::default();
    let mut buyers = HashSet::new();
    let mut reviews = HashSet::new();
    let mut gross = BTreeMap::<String, i128>::new();
    let mut cash = BTreeMap::<String, i128>::new();
    let mut projects = BTreeMap::<&str, Option<i64>>::new();
    for sale in sales {
        match sale.entry.state.as_str() {
            "paid" => s.orders += 1,
            "free" => {
                s.free += 1;
                continue;
            }
            "refunded" => {
                s.refunded += 1;
                continue;
            }
            _ => {
                s.unverified += 1;
                continue;
            }
        }
        buyers.insert(&sale.customer);
        if let Some(status) = sale.entry.fields.get("review_status") {
            if reviews.insert(sale.decision()) {
                s.due_reviews += i64::from(matches!(status.as_str(), "today" | "overdue"));
                s.overdue_reviews += i64::from(status == "overdue");
                s.scheduled_reviews += i64::from(status == "scheduled");
            }
        }
        s.dated += i64::from(sale.dated);
        s.follow_up += i64::from(sale.follow);
        s.review_after_30_days = s.follow_up;
        if sale.entry.opportunity_id.is_empty() {
            s.unattributed += 1
        } else if sale.dated {
            let v = projects.entry(&sale.entry.opportunity_id).or_default();
            *v = (*v).max(sale.days);
        }
        if sale.currency.is_empty() || sale.gross.is_none() || sale.cash.is_none() {
            s.gaps += 1
        }
        if !sale.currency.is_empty() {
            if let Some(v) = sale.gross {
                *gross.entry(sale.currency.clone()).or_default() += v;
            }
            if let Some(v) = sale.cash {
                *cash.entry(sale.currency.clone()).or_default() += v;
            }
        }
    }
    s.customers = buyers.len() as i64;
    s.projects = projects.len() as i64;
    for days in projects.values().flatten() {
        s.converted += 1;
        s.days_total += days;
    }
    s.amounts = gross.into_iter().map(|(k, v)| (k, money(v))).collect();
    s.receipts = cash.into_iter().map(|(k, v)| (k, money(v))).collect();
    s
}

pub(super) fn grouped<'a>(
    sales: &'a [Sale],
    key: impl Fn(&'a Entry) -> &'a str,
) -> BTreeMap<String, SampleSummary> {
    let mut groups = BTreeMap::<String, Vec<&Sale>>::new();
    for sale in sales {
        groups
            .entry(key(&sale.entry).to_owned())
            .or_default()
            .push(sale);
    }
    groups
        .into_iter()
        .map(|(k, v)| (k, summary(v.into_iter())))
        .collect()
}
pub(super) fn enrich(row: &mut Entry, s: &SampleSummary) -> Result<()> {
    row.fields
        .insert("paid_samples".into(), s.orders.to_string());
    row.fields
        .insert("sample_amounts".into(), json(&s.amounts)?);
    row.fields
        .insert("sample_receipts".into(), json(&s.receipts)?);
    Ok(())
}
pub(in crate::crm) async fn for_decision(db: &mut Db, id: &str) -> Result<SampleSummary> {
    let sales = load(db, &Filter::default(), Scope::Decisions(&[id.to_string()])).await?;
    Ok(summary(sales.iter()))
}
pub(super) async fn page(db: &mut Db, f: Filter, offset: u32, epoch: String) -> Result<Reply> {
    let sales = load(db, &f, Scope::All).await?;
    let mut stats = Stats {
        sample_sales: summary(sales.iter()),
        since: f.since,
        through: f.through,
        ..Stats::default()
    };
    for (k, v) in grouped(&sales, |e| &e.fields["source"]) {
        stats.groups.insert(
            k,
            Breakdown {
                sample_sales: v,
                ..Breakdown::default()
            },
        );
    }
    Ok(Reply::Page {
        total: sales.len() as i64,
        rows: sales
            .into_iter()
            .skip(offset as usize)
            .take(20)
            .map(|v| v.entry)
            .collect(),
        epoch,
        stats: Some(stats),
    })
}
