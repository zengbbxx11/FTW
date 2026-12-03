use super::{Reply, Result};
use ftw_ipc::data::{CompanyDirectoryFacets, CompanyDirectoryFilters, CompanyDirectoryRow, CompanyDirectoryStats};
use sqlx::{sqlite::SqliteRow, Row, SqlitePool};

// Profiles without contacts and legacy name/region groups remain separate.
const GROUPS: &str = "WITH members AS (
 SELECT c.id,coalesce(p.name,c.company_name) name,c.country_region,m.company_id,
   dates.effective_last,o.outreach_count,
   CASE WHEN m.company_id IS NOT NULL THEN 'p:'||m.company_id
     WHEN trim(c.country_region)='' THEN 'c:'||c.id
     ELSE 'g:'||lower(c.company_name)||char(31)||lower(c.country_region) END group_key
 FROM contacts c JOIN crm_contact_dates dates ON dates.id=c.id
 JOIN mail_contact_outreach o ON o.contact_id=c.id
 LEFT JOIN crm_company_memberships m ON m.contact_id=c.id
 LEFT JOIN crm_company_profiles p ON p.id=m.company_id
 WHERE c.archived_at IS NULL AND c.merged_into IS NULL AND coalesce(p.name,c.company_name)<>''
), grouped AS (
 SELECT min(id) anchor_id,company_id profile_id,name,coalesce(group_concat(DISTINCT nullif(country_region,'')),'') regions,
   count(*) contacts,count(*) FILTER(WHERE outreach_count>0) contacted,max(effective_last) last_contact_at,group_key
 FROM members GROUP BY group_key
 UNION ALL
 SELECT '',p.id,p.name,'',0,0,NULL,'p:'||p.id FROM crm_company_profiles p
 WHERE NOT EXISTS(SELECT 1 FROM members m WHERE m.company_id=p.id)
), company_data AS (
 SELECT g.*,coalesce(p.website,'') website,coalesce(p.aliases_json,'[]') aliases_json,
   coalesce(p.details_json,'{}') details_json
 FROM grouped g LEFT JOIN crm_company_profiles p ON p.id=g.profile_id
), enriched AS (
 SELECT c.*,coalesce(json_extract(details_json,'$.favorite'),0) favorite,
   (SELECT count(*) FROM crm_orders o JOIN members m ON m.id=o.contact_id
     WHERE m.group_key=c.group_key AND o.archived_at IS NULL AND o.kind='sample') sample_orders,
   (SELECT count(*) FROM crm_orders o JOIN members m ON m.id=o.contact_id
     WHERE m.group_key=c.group_key AND o.archived_at IS NULL AND o.kind='sample'
       AND (o.status IN ('planned','in_progress','in_transit','evaluating') OR EXISTS
         (SELECT 1 FROM crm_order_batches b WHERE b.order_id=o.id AND b.status IN ('planned','in_transit')))) sample_active,
   (SELECT count(*) FROM crm_orders o JOIN members m ON m.id=o.contact_id
     WHERE m.group_key=c.group_key AND o.archived_at IS NULL AND o.kind='bulk') bulk_orders,
   (SELECT count(*) FROM crm_orders o JOIN members m ON m.id=o.contact_id
     WHERE m.group_key=c.group_key AND o.archived_at IS NULL AND o.kind='bulk'
       AND o.status IN ('inquiry','discussing','confirmed','production','quality','shipping')) bulk_active,
   (SELECT substr(a.summary,1,180) FROM activities a JOIN members m ON m.id=a.contact_id
     WHERE m.group_key=c.group_key ORDER BY a.occurred_at DESC,a.id DESC LIMIT 1) recent_activity,
   (SELECT a.occurred_at FROM activities a JOIN members m ON m.id=a.contact_id
     WHERE m.group_key=c.group_key ORDER BY a.occurred_at DESC,a.id DESC LIMIT 1) recent_activity_at
 FROM company_data c
), matched AS (
 SELECT * FROM enriched WHERE ?1='' OR instr(lower(name||' '||regions||' '||website||' '||details_json),lower(?1))>0
   OR EXISTS(SELECT 1 FROM json_each(aliases_json) WHERE instr(lower(value),lower(?1))>0)
)";

#[cfg(test)]
pub(crate) async fn list(pool: &SqlitePool, keyword: &str, offset: u32) -> Result<Reply> {
    list_filtered(pool, keyword, offset, "", "").await
}

#[cfg(test)]
pub(crate) async fn list_filtered(
    pool: &SqlitePool,
    keyword: &str,
    offset: u32,
    scope: &str,
    sort: &str,
) -> Result<Reply> {
    list_with_filters(pool, keyword, offset, scope, sort, &CompanyDirectoryFilters::default()).await
}

pub(crate) async fn list_with_filters(
    pool: &SqlitePool,
    keyword: &str,
    offset: u32,
    scope: &str,
    sort: &str,
    filters: &CompanyDirectoryFilters,
) -> Result<Reply> {
    let keyword = keyword.trim();
    if [keyword, &filters.country, &filters.company_type, &filters.tag].iter().any(|value| value.chars().count() > 300 || value.contains('\0')) {
        return Err("invalid_search_keyword");
    }
    let filter = match scope {
        "" | "all" => "1",
        "favorite" => "favorite<>0",
        "sample" => "sample_active>0",
        "bulk" => "bulk_active>0",
        _ => return Err("invalid_company_scope"),
    };
    let order = match sort {
        "" | "name" => "name COLLATE NOCASE,group_key",
        "recent" => {
            "max(coalesce(recent_activity_at,0),coalesce(last_contact_at,0)) DESC,name COLLATE NOCASE,group_key"
        }
        _ => return Err("invalid_company_sort"),
    };
    let mut tx = pool.begin().await.map_err(|_| "database_unavailable")?;
    let totals = sqlx::query(&format!("{GROUPS} SELECT count(*) all_count,
      count(*) FILTER(WHERE favorite<>0) favorite_count,count(*) FILTER(WHERE sample_active>0) sample_count,
      count(*) FILTER(WHERE bulk_active>0) bulk_count FROM enriched"))
        .bind(keyword).fetch_one(&mut *tx).await.map_err(|_| "database_unavailable")?;
    let stats = CompanyDirectoryStats {
        all: totals.get("all_count"),
        favorite: totals.get("favorite_count"),
        sample: totals.get("sample_count"),
        bulk: totals.get("bulk_count"),
    };
    let conditions = "(?2='' OR lower(trim(coalesce(nullif(json_extract(details_json,'$.country_region'),''),'')))=lower(trim(?2))
      OR (coalesce(nullif(json_extract(details_json,'$.country_region'),''),'')='' AND EXISTS
        (SELECT 1 FROM members m WHERE m.group_key=matched.group_key AND lower(trim(m.country_region))=lower(trim(?2)))))
      AND (?3='' OR lower(trim(coalesce(json_extract(details_json,'$.company_type'),'')))=lower(trim(?3)))
      AND (?4='' OR EXISTS(SELECT 1 FROM json_each(details_json,'$.tags') t WHERE lower(trim(t.value))=lower(trim(?4))))";
    let total = sqlx::query_scalar(&format!(
        "{GROUPS} SELECT count(*) FROM matched WHERE {filter} AND {conditions}"
    ))
    .bind(keyword)
    .bind(filters.country.trim())
    .bind(filters.company_type.trim())
    .bind(filters.tag.trim())
    .fetch_one(&mut *tx)
    .await
    .map_err(|_| "database_unavailable")?;
    let records = sqlx::query(&format!(
        "{GROUPS} SELECT * FROM matched WHERE {filter} AND {conditions} ORDER BY {order} LIMIT 21 OFFSET ?5"
    ))
    .bind(keyword)
    .bind(filters.country.trim())
    .bind(filters.company_type.trim())
    .bind(filters.tag.trim())
    .bind(i64::from(offset))
    .fetch_all(&mut *tx)
    .await
    .map_err(|_| "database_unavailable")?;
    let mut rows = records
        .into_iter()
        .map(map_row)
        .collect::<Result<Vec<_>>>()?;
    let has_more = rows.len() > 20;
    rows.truncate(20);
    let facets = if filters.include_facets {
        let records = sqlx::query(&format!("{GROUPS} SELECT category,value FROM (
          SELECT 'country' category,coalesce(nullif(trim(json_extract(e.details_json,'$.country_region')),''),nullif(trim(m.country_region),'')) value
            FROM enriched e LEFT JOIN members m ON m.group_key=e.group_key
          UNION SELECT 'type',nullif(trim(json_extract(details_json,'$.company_type')),'') FROM enriched
          UNION SELECT 'tag',nullif(trim(j.value),'') FROM enriched e,json_each(e.details_json,'$.tags') j
        ) WHERE value IS NOT NULL AND value<>'' ORDER BY category,value COLLATE NOCASE"))
          .bind("").fetch_all(&mut *tx).await.map_err(|_| "database_unavailable")?;
        let mut values = CompanyDirectoryFacets::default();
        for row in records {
            let value: String = row.get("value");
            match row.get::<&str, _>("category") {
                "country" => values.countries.push(value),
                "type" => values.company_types.push(value),
                "tag" => values.tags.push(value),
                _ => unreachable!(),
            }
        }
        Some(values)
    } else { None };
    tx.commit().await.map_err(|_| "database_unavailable")?;
    Ok(Reply::CompanyDirectory {
        rows,
        total,
        has_more,
        stats,
        facets,
    })
}

fn map_row(r: SqliteRow) -> Result<CompanyDirectoryRow> {
    let details: ftw_ipc::crm::CompanyDetails =
        serde_json::from_str(r.get("details_json")).map_err(|_| "database_unavailable")?;
    let regions: String = r.get("regions");
    Ok(CompanyDirectoryRow {
        anchor_id: r.get("anchor_id"),
        profile_id: r.get("profile_id"),
        name: r.get("name"),
        regions: if details.country_region.is_empty() {
            regions
        } else {
            details.country_region
        },
        contacts: r.get("contacts"),
        contacted: r.get("contacted"),
        last_contact_at: r.get("last_contact_at"),
        website: r.get("website"),
        brand: details.brand,
        company_type: details.company_type,
        description: details.description,
        tags: details.tags,
        favorite: details.favorite,
        sample_orders: r.get("sample_orders"),
        sample_active: r.get("sample_active"),
        bulk_orders: r.get("bulk_orders"),
        bulk_active: r.get("bulk_active"),
        recent_activity: r.get("recent_activity"),
        recent_activity_at: r.get("recent_activity_at"),
    })
}

pub(crate) async fn item(
    pool: &SqlitePool,
    profile_id: Option<&str>,
    anchor_id: Option<&str>,
) -> Result<Reply> {
    let (field, id) = match (profile_id, anchor_id) {
        (Some(id), None) if !id.is_empty() => ("profile_id", id),
        (None, Some(id)) if !id.is_empty() => ("anchor_id", id),
        _ => return Err("invalid_company_selector"),
    };
    let row = sqlx::query(&format!("{GROUPS} SELECT * FROM enriched WHERE {field}=?1"))
        .bind(id)
        .fetch_optional(pool)
        .await
        .map_err(|_| "database_unavailable")?;
    Ok(Reply::CompanyDirectoryItem {
        row: row.map(map_row).transpose()?,
    })
}
