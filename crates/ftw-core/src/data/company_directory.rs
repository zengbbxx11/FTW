use super::{Reply, Result};
use ftw_ipc::data::CompanyDirectoryRow;
use sqlx::{Row, SqlitePool};

const GROUPS: &str = "WITH members AS (
 SELECT c.id,coalesce(p.name,c.company_name) name,c.country_region,m.company_id,p.aliases_json,
   dates.effective_last,o.outreach_count
 FROM contacts c JOIN crm_contact_dates dates ON dates.id=c.id
 JOIN mail_contact_outreach o ON o.contact_id=c.id
 LEFT JOIN crm_company_memberships m ON m.contact_id=c.id
 LEFT JOIN crm_company_profiles p ON p.id=m.company_id
 WHERE c.archived_at IS NULL AND c.merged_into IS NULL AND coalesce(p.name,c.company_name)<>''
 ), grouped AS (
 SELECT min(id) anchor_id,company_id profile_id,name,group_concat(DISTINCT country_region) regions,
   count(*) contacts,count(*) FILTER(WHERE outreach_count>0) contacted,max(effective_last) last_contact_at,aliases_json
 FROM members GROUP BY company_id,
   CASE WHEN company_id IS NULL THEN lower(name) END,
   CASE WHEN company_id IS NULL THEN lower(country_region) END
 ), matched AS (
 SELECT * FROM grouped WHERE ?1='' OR instr(lower(name||' '||regions),lower(?1))>0
   OR EXISTS(SELECT 1 FROM json_each(aliases_json) WHERE instr(lower(value),lower(?1))>0)
 )";

pub(crate) async fn list(pool: &SqlitePool, keyword: &str, offset: u32) -> Result<Reply> {
    let keyword = keyword.trim();
    if keyword.chars().count() > 300 || keyword.contains('\0') {
        return Err("invalid_search_keyword");
    }
    let mut tx = pool.begin().await.map_err(|_| "database_unavailable")?;
    let total = sqlx::query_scalar(&format!("{GROUPS} SELECT count(*) FROM matched"))
        .bind(keyword)
        .fetch_one(&mut *tx)
        .await
        .map_err(|_| "database_unavailable")?;
    let records = sqlx::query(&format!(
        "{GROUPS} SELECT * FROM matched ORDER BY name COLLATE NOCASE,anchor_id LIMIT 21 OFFSET ?2"
    ))
    .bind(keyword)
    .bind(i64::from(offset))
    .fetch_all(&mut *tx)
    .await
    .map_err(|_| "database_unavailable")?;
    let mut rows: Vec<_> = records
        .into_iter()
        .map(|r| CompanyDirectoryRow {
            anchor_id: r.get("anchor_id"),
            profile_id: r.get("profile_id"),
            name: r.get("name"),
            regions: r.get("regions"),
            contacts: r.get("contacts"),
            contacted: r.get("contacted"),
            last_contact_at: r.get("last_contact_at"),
        })
        .collect();
    let has_more = rows.len() > 20;
    rows.truncate(20);
    tx.commit().await.map_err(|_| "database_unavailable")?;
    Ok(Reply::CompanyDirectory {
        rows,
        total,
        has_more,
    })
}
