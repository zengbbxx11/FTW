use super::*;
use ftw_ipc::operations::Breakdown;

#[derive(Default)]
struct Money {
    sums: BTreeMap<String, i128>,
    remaining: BTreeMap<String, i128>,
    missing: i64,
}
fn render(values: BTreeMap<String, i128>) -> Fields {
    values
        .into_iter()
        .map(|(key, val)| (key, money(val)))
        .collect()
}
// One row per link, including links outside the selection so a partial cohort
// never inherits another opportunity's share of a joint order.
pub(super) async fn totals(
    db: &mut Db,
    selected: &[(String, String)],
) -> Result<BTreeMap<String, Stats>> {
    if selected.is_empty() {
        return Ok(BTreeMap::new());
    }
    let groups: BTreeMap<_, _> = selected.iter().cloned().collect();
    let ids = groups.keys().collect::<Vec<_>>();
    let links=sqlx::query("SELECT l.target,l.opportunity_id,l.allocation,o.currency,o.total_override
 FROM opportunity_links l JOIN crm_orders o ON o.id=l.target
 WHERE l.kind='order' AND o.kind='bulk' AND o.archived_at IS NULL
 AND o.status IN ('confirmed','production','quality','shipping','completed')
 AND l.target IN (SELECT target FROM opportunity_links WHERE kind='order' AND opportunity_id IN (SELECT value FROM json_each(?)))
 ORDER BY l.target,l.opportunity_id").bind(json(&ids)?).fetch_all(&mut *db).await?;
    summarize(db, links, &groups).await
}

// An existing customer may have orders that predate opportunity tracking.
// Their contribution belongs to the company, without inventing attribution.
pub(super) async fn company_totals(
    db: &mut Db,
    ids: &[&String],
) -> Result<BTreeMap<String, Stats>> {
    let links = sqlx::query(
        "SELECT o.id target,m.company_id opportunity_id,NULL allocation,o.currency,o.total_override
 FROM crm_orders o JOIN crm_company_memberships m ON m.contact_id=o.contact_id
 WHERE m.company_id IN (SELECT value FROM json_each(?)) AND o.kind='bulk' AND o.archived_at IS NULL
 AND o.status IN ('confirmed','production','quality','shipping','completed')",
    )
    .bind(json(&ids)?)
    .fetch_all(&mut *db)
    .await?;
    let groups = ids
        .iter()
        .map(|id| (id.to_string(), id.to_string()))
        .collect();
    summarize(db, links, &groups).await
}

async fn summarize(
    db: &mut Db,
    links: Vec<SqliteRow>,
    groups: &BTreeMap<String, String>,
) -> Result<BTreeMap<String, Stats>> {
    let mut out = BTreeMap::<String, Money>::new();
    let mut orders: BTreeMap<String, Vec<_>> = BTreeMap::new();
    for l in links {
        orders.entry(l.get("target")).or_default().push(l);
    }
    let keys: Vec<_> = orders.keys().collect();
    let items:Vec<(String,Option<String>,Option<String>)>=sqlx::query_as("SELECT order_id,quantity,unit_price FROM crm_order_items WHERE order_id IN (SELECT value FROM json_each(?))").bind(json(&keys)?).fetch_all(db).await?;
    let mut calculated = BTreeMap::new();
    for (order, q, p) in items {
        let sum = calculated.entry(order).or_insert(Some(0i128));
        *sum = match (q, p, *sum) {
            (Some(q), Some(p), Some(n)) => Some(
                n + super::super::orders::decimal(&q, "quantity")?
                    * super::super::orders::decimal(&p, "price")?,
            ),
            _ => None,
        };
    }
    for (id, rows) in orders {
        let currency = rows[0].get::<String, _>("currency").trim().to_uppercase();
        let total = match rows[0].get::<Option<String>, _>("total_override") {
            Some(s) => Some(units(&s)?),
            None => calculated.remove(&id).flatten(),
        };
        let mut used = 0i128;
        let mut portions = BTreeMap::<String, i128>::new();
        for r in &rows {
            let part = match r.get::<Option<String>, _>("allocation") {
                Some(s) => units(&s)?,
                None if rows.len() == 1 => total.unwrap_or_default(),
                None => 0,
            };
            used = used.saturating_add(part);
            if let Some(k) = groups.get(r.get::<&str, _>("opportunity_id")) {
                *portions.entry(k.clone()).or_default() += part;
            }
        }
        for (key, part) in portions {
            let bucket = out.entry(key).or_default();
            if let Some(gross) = total.filter(|n| *n >= used && !currency.is_empty()) {
                if part > 0 || rows.len() == 1 {
                    *bucket.sums.entry(currency.clone()).or_default() += part;
                }
                if used < gross {
                    *bucket.remaining.entry(currency.clone()).or_default() += gross - used;
                    bucket.missing += 1;
                }
            } else {
                bucket.missing += 1;
            }
        }
    }
    Ok(out
        .into_iter()
        .map(|(k, v)| {
            (
                k,
                Stats {
                    amounts: render(v.sums),
                    unallocated: render(v.remaining),
                    missing_amounts: v.missing,
                    ..Stats::default()
                },
            )
        })
        .collect())
}
pub(super) async fn report(
    db: &mut Db,
    s: Section,
    f: Filter,
    offset: u32,
    epoch: String,
) -> Result<Reply> {
    let enterprise = s == Section::EnterpriseSources;
    let through = f.through.unwrap_or(
        sqlx::query_scalar("SELECT unixepoch()")
            .fetch_one(&mut *db)
            .await?,
    );
    let mut stats = Stats {
        since: f.since,
        through: Some(through),
        ..Stats::default()
    };
    let source = if enterprise {
        "p.report_source"
    } else {
        "d.channel"
    };
    let scope = if enterprise {
        "p.id IS NOT NULL"
    } else {
        "d.occurred BETWEEN coalesce(?4,0) AND ?5"
    };
    let join = if enterprise {
        "ops_report_companies p LEFT JOIN ops_decisions d ON d.company_id=p.id AND d.occurred BETWEEN coalesce(?4,0) AND ?5"
    } else {
        "ops_decisions d LEFT JOIN ops_report_companies p ON p.id=d.company_id"
    };
    let sql=format!("WITH cohort AS (
 SELECT p.id company,coalesce(p.name,'未归属公司') name,p.country,p.industry,p.report_source first_source,p.recorded,p.suggested,p.source_revision first_rev,p.observed,
 d.id decision,d.title,d.channel,d.source_revision op_rev,d.status,d.occurred,d.won_at,
 CASE WHEN d.status='won' AND d.won_at<=?5 THEN 1 ELSE 0 END success,
 CASE WHEN d.status='lost' OR (d.status='won' AND d.won_at<=?5) THEN 0 ELSE 1 END unresolved,
 CASE WHEN d.status='won' AND d.won_at<=?5 AND NOT EXISTS(SELECT 1 FROM opportunity_links l JOIN crm_orders o ON o.id=l.target WHERE l.kind='order' AND l.opportunity_id=d.id AND o.kind='bulk' AND o.archived_at IS NULL AND o.status IN ('confirmed','production','quality','shipping','completed')) THEN 1 ELSE 0 END without_order,
 {source} attribution
 FROM {join}
 WHERE (?1='' OR p.id=?1) AND (?2='' OR p.country=?2) AND (?3='' OR p.industry=?3)
 AND (?6='' OR EXISTS(SELECT 1 FROM ops_work m WHERE (m.company_id=p.id OR (p.id IS NULL AND m.contact_id=d.contact_id)) AND m.batch_id=?6))
 AND (?7='' OR {source}=?7) AND {scope}
 AND (?8='' OR instr(lower(coalesce(p.name,'')||' '||coalesce(d.title,'')||' '||coalesce({source},'')),lower(?8))>0)
 AND (?9='' OR d.id=?9))");
    let aggregate=format!("{sql} SELECT company,decision,attribution,success,unresolved,without_order FROM cohort ORDER BY company,decision");
    let select = if enterprise {
        "SELECT company,first_rev,name,CASE WHEN max(success) THEN 'won' WHEN max(unresolved) THEN 'unknown' ELSE 'lost' END,
 max(coalesce(occurred,observed)),company,NULL,first_source,industry,
 json_object('country',country,'recorded_source',recorded,'suggested_source',suggested,'opportunities',count(decision),'won',sum(success),'without_order',sum(without_order),'unknown',CASE WHEN max(success) THEN 0 ELSE max(unresolved) END) FROM cohort GROUP BY company ORDER BY name,company"
    } else {
        "SELECT decision,op_rev,title,CASE WHEN success THEN 'won' WHEN unresolved THEN 'unknown' ELSE 'lost' END,occurred,company,decision,channel,name,
 json_object('country',country,'industry',industry,'first_source',first_source,'without_order',without_order) FROM cohort ORDER BY occurred DESC,decision"
    };
    let details = format!("{sql} {select} LIMIT 20 OFFSET ?10");
    let query = |q| {
        sqlx::query(q)
            .bind(&f.company_id)
            .bind(&f.country)
            .bind(&f.industry)
            .bind(f.since)
            .bind(through)
            .bind(&f.batch_id)
            .bind(&f.source)
            .bind(&f.keyword)
            .bind(&f.opportunity_id)
    };
    let records = query(&aggregate).fetch_all(&mut *db).await?;
    let mut unique = BTreeMap::<String, (String, bool, bool)>::new();
    let mut companies = HashSet::new();
    let mut converted = HashSet::new();
    let data = query(&details).bind(offset).fetch_all(&mut *db).await?;
    let detail_ids: HashSet<String> = data.iter().map(|r| r.get(0)).collect();
    let mut by_detail = Vec::new();
    let mut groups = Vec::new();
    for r in records {
        let c: String = r.get::<Option<String>, _>(0).unwrap_or_default();
        let d: Option<String> = r.get(1);
        let key: String = r.get(2); // The empty source remains a visible group.
        let won: bool = r.get(3);
        let unresolved: bool = r.get(4);
        stats.without_order += r.get::<i64, _>(5);
        if !c.is_empty() {
            companies.insert(c.clone());
        }
        if won {
            if !c.is_empty() {
                converted.insert(c.clone());
            }
            stats.won += 1;
        }
        let id = if enterprise {
            c
        } else {
            d.clone().unwrap_or_default()
        };
        if detail_ids.contains(&id) {
            if let Some(ref decision) = d {
                by_detail.push((decision.clone(), id.clone()));
            }
        }
        let item = unique.entry(id).or_insert((key.clone(), false, false));
        item.1 |= won;
        item.2 |= unresolved;
        if let Some(d) = d {
            groups.push((d, key));
        }
    }
    stats.companies = companies.len() as i64;
    stats.converted = converted.len() as i64;
    stats.opportunities = groups.len() as i64;
    for (k, won, unknown) in unique.values() {
        let group = stats
            .groups
            .entry(k.clone())
            .or_insert_with(Breakdown::default);
        group.samples += 1;
        group.won += i64::from(*won);
        if *unknown && !*won {
            group.unknown += 1;
            stats.unknown += 1;
        }
    }
    let selected: Vec<_> = groups.iter().map(|(d, _)| d.clone()).collect();
    let sales = samples::load(
        db,
        &Filter {
            through: f.through,
            ..Filter::default()
        },
        samples::Scope::Decisions(&selected),
    )
    .await?;
    stats.sample_sales = samples::summary(sales.iter());
    let detail_sales = if enterprise {
        samples::grouped(&sales, |e| &e.company_id)
    } else {
        samples::grouped(&sales, |e| &e.opportunity_id)
    };
    let keys: BTreeMap<_, _> = groups.iter().cloned().collect();
    let mut per_channel = BTreeMap::new();
    for sale in &sales {
        if let Some(key) = keys.get(sale.decision()) {
            per_channel
                .entry(key.clone())
                .or_insert_with(Vec::new)
                .push(sale);
        }
    }
    for (key, records) in per_channel {
        stats.groups.entry(key).or_default().sample_sales = samples::summary(records.into_iter());
    }
    let by_source = totals(db, &groups).await?;
    for (k, t) in by_source {
        stats.groups.entry(k).or_default().amounts = t.amounts
    }

    for row in &mut groups {
        row.1.clear()
    }
    if let Some(t) = totals(db, &groups).await?.remove("") {
        stats.amounts = t.amounts;
        stats.missing_amounts = t.missing_amounts;
        stats.unallocated = t.unallocated;
    }
    if !f.batch_id.is_empty() {
        let counts=sqlx::query("SELECT count(*) FILTER(WHERE m.state<>'checked' OR m.checked_version<>m.business_version), count(*) FILTER(WHERE m.company_id IS NULL) FROM ops_work m LEFT JOIN ops_companies p ON p.id=m.company_id LEFT JOIN contacts c ON c.id=m.contact_id WHERE m.batch_id=?1 AND (?2='' OR p.id=?2) AND (?3='' OR coalesce(p.country,c.country_region)=?3) AND (?4='' OR p.industry=?4)").bind(&f.batch_id).bind(&f.company_id).bind(&f.country).bind(&f.industry).fetch_one(&mut *db).await?;
        stats.uncovered = counts.get(0);
        stats.unassigned = counts.get(1);
    } else if f.company_id.is_empty() && f.country.is_empty() && f.industry.is_empty() {
        stats.unassigned=sqlx::query_scalar("SELECT count(*) FROM ops_decisions WHERE company_id IS NULL AND occurred BETWEEN coalesce(?,0) AND ? AND (?3='' OR id=?3) AND (?4='' OR channel=?4)").bind(f.since).bind(through).bind(&f.opportunity_id).bind(&f.source).fetch_one(&mut *db).await?;
    }
    let mut detail_totals = totals(db, &by_detail).await?;
    let mut rows: Vec<_> = data.iter().map(pages::entry).collect::<Result<_>>()?;
    for row in &mut rows {
        if let Some(s) = detail_sales.get(&row.id) {
            samples::enrich(row, s)?;
        }
        if let Some(t) = detail_totals.remove(&row.id) {
            row.fields.insert("amounts".into(), json(&t.amounts)?);
            row.fields
                .insert("missing_amounts".into(), t.missing_amounts.to_string());
        }
    }
    Ok(Reply::Page {
        rows,
        total: unique.len() as i64,
        stats: Some(stats),
        epoch,
    })
}
