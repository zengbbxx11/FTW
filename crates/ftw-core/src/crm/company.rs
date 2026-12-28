use super::{audit, contacts, new_id, page, validation, Actor, Error, Result};
use ftw_ipc::{
    crm::{
        CompanyContact, CompanyDetails, CompanyFileSource, CompanyProfile, CompanyProfileInput,
        CompanyRelatedRecord, Result as Reply,
    },
    views::CellTarget,
};
use sqlx::{sqlite::SqliteRow, Row, SqliteConnection, SqlitePool};

pub(super) const MEMBERS: &str = "
    FROM contacts c JOIN contacts anchor ON anchor.id=?
    JOIN crm_contact_dates dates ON dates.id=c.id
    JOIN mail_contact_outreach o ON o.contact_id=c.id
    LEFT JOIN crm_company_memberships owner ON owner.contact_id=anchor.id
    LEFT JOIN crm_company_memberships member ON member.contact_id=c.id
    WHERE c.archived_at IS NULL AND (
      member.company_id=owner.company_id OR (owner.company_id IS NULL AND member.company_id IS NULL AND (
      (anchor.company_name<>'' AND anchor.country_region<>''
       AND c.company_name=anchor.company_name COLLATE NOCASE
       AND c.country_region=anchor.country_region COLLATE NOCASE)
      OR (c.id=anchor.id AND (anchor.company_name='' OR anchor.country_region=''))
    )))";

pub async fn list(pool: &SqlitePool, id: &str, offset: u32) -> Result<Reply> {
    let mut tx = pool.begin().await?;
    let associated = sqlx::query(
        "SELECT p.*,m.branch,(SELECT epoch FROM app_change_epoch WHERE singleton=1) epoch
         FROM crm_company_memberships m JOIN crm_company_profiles p ON p.id=m.company_id WHERE m.contact_id=?",
    ).bind(id).fetch_optional(&mut *tx).await?;
    let (profile, branch) = match associated {
        Some(row) => (Some(profile_row(&row)?), row.get("branch")),
        None => (None, String::new()),
    };
    let (total, contacted) = sqlx::query_as(&format!(
        "SELECT COUNT(*), COUNT(CASE WHEN o.outreach_count>0 THEN 1 END) {MEMBERS}"
    ))
    .bind(id)
    .fetch_one(&mut *tx)
    .await?;
    let rows = sqlx::query(&format!(
        "SELECT c.id,c.display_name,c.stage,c.country_region,COALESCE(member.branch,'') branch,o.mail_status,dates.effective_last,
            (SELECT value FROM contact_methods WHERE contact_id=c.id AND kind='email'
             ORDER BY is_primary DESC, position, id LIMIT 1) email
         {MEMBERS}
         ORDER BY c.display_name COLLATE NOCASE,c.id LIMIT 21 OFFSET ?"
    ))
    .bind(id)
    .bind(i64::from(offset))
    .map(|row: sqlx::sqlite::SqliteRow| CompanyContact {
        id: row.get("id"),
        display_name: row.get("display_name"),
        email: row.get("email"),
        stage: row.get("stage"),
        mail_status: row.get("mail_status"),
        last_contact_at: row.get("effective_last"),
        country_region: row.get("country_region"),
        branch: row.get("branch"),
    })
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    let (rows, has_more) = page(rows);
    Ok(Reply::CompanyContacts {
        rows,
        total,
        contacted,
        has_more,
        profile,
        branch,
    })
}

pub async fn associate(
    pool: &SqlitePool,
    actor: Actor<'_>,
    anchor: CellTarget,
    contact: CellTarget,
) -> Result<Reply> {
    if anchor.id == contact.id {
        return Err(Error::Invalid("company_contact"));
    }
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    let explicit: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM crm_company_memberships WHERE contact_id IN (?,?))",
    )
    .bind(&anchor.id)
    .bind(&contact.id)
    .fetch_one(&mut *tx)
    .await?;
    if explicit {
        return Err(Error::Invalid("company_profile_required"));
    }
    for target in [&anchor, &contact] {
        contacts::check_revision(&mut tx, &target.id, target.revision, Some(&target.epoch)).await?;
    }
    let company = contacts::record_on(&mut tx, &anchor.id).await?;
    let member = contacts::record_on(&mut tx, &contact.id).await?;
    if company.archived_at.is_some() || member.archived_at.is_some() {
        return Err(Error::ReadOnly);
    }
    if company.input.company_name.is_empty() || company.input.country_region.is_empty() {
        return Err(Error::Invalid("company_incomplete"));
    }
    let mut input = member.input;
    let mut changed = false;
    for (current, value) in [
        (&mut input.company_name, company.input.company_name),
        (&mut input.country_region, company.input.country_region),
    ] {
        if current.is_empty() {
            *current = value;
            changed = true;
        } else if !current.eq_ignore_ascii_case(&value) {
            return Err(Error::Invalid("company_identity_conflict"));
        }
    }
    let reply = if changed {
        contacts::save(&mut tx, Some(contact.id), input, true, actor).await?
    } else {
        Reply::Saved { id: contact.id }
    };
    tx.commit().await?;
    Ok(reply)
}

fn profile_row(row: &SqliteRow) -> Result<CompanyProfile> {
    Ok(CompanyProfile {
        id: row.get("id"),
        revision: row.get("revision"),
        epoch: row.get("epoch"),
        input: CompanyProfileInput {
            name: row.get("name"),
            website: row.get("website"),
            notes: row.get("notes"),
            aliases: serde_json::from_str(row.get("aliases_json"))
                .map_err(|error| sqlx::Error::Decode(Box::new(error)))?,
        },
    })
}

pub async fn find(pool: &SqlitePool, mut keyword: String) -> Result<Reply> {
    validation::text(&mut keyword, "keyword", 300, false)?;
    let rows = sqlx::query(
        "SELECT p.*,(SELECT epoch FROM app_change_epoch WHERE singleton=1) epoch FROM crm_company_profiles p
         WHERE ?1='' OR instr(lower(p.name),lower(?1))>0 OR EXISTS(
             SELECT 1 FROM json_each(p.aliases_json) a WHERE instr(lower(a.value),lower(?1))>0)
         ORDER BY p.name COLLATE NOCASE,p.id LIMIT 21",
    ).bind(keyword).fetch_all(pool).await?;
    let rows = rows.iter().map(profile_row).collect::<Result<Vec<_>>>()?;
    let (rows, has_more) = page(rows);
    Ok(Reply::CompanyProfiles { rows, has_more })
}

pub async fn get_profile(pool: &SqlitePool, id: &str) -> Result<Reply> {
    let row = sqlx::query(
        "SELECT p.*,(SELECT epoch FROM app_change_epoch WHERE singleton=1) epoch FROM crm_company_profiles p WHERE p.id=?",
    ).bind(id).fetch_optional(pool).await?.ok_or(Error::NotFound)?;
    let details = serde_json::from_str(row.get("details_json"))
        .map_err(|error| sqlx::Error::Decode(Box::new(error)))?;
    Ok(Reply::CompanyRecord {
        profile: profile_row(&row)?,
        details,
    })
}

pub async fn related_records(
    pool: &SqlitePool,
    actor: Actor<'_>,
    anchor: &str,
    category: &str,
    offset: u32,
) -> Result<Reply> {
    let statement = match category {
        "activities" => format!("SELECT a.id,a.contact_id,c.display_name contact_name,a.summary title,a.event_type category,a.occurred_at occurred_at
            FROM opportunity_activities a JOIN contacts c ON c.id=a.contact_id WHERE a.contact_id IN (SELECT c.id {MEMBERS})
            ORDER BY occurred_at DESC,a.id DESC LIMIT 21 OFFSET ?"),
        "documents" => format!("WITH files AS ({}) SELECT coalesce(f.document_id,f.message_id)||':'||f.origin||':'||f.file_index id,
            coalesce(f.document_id,f.message_id) source_id,f.file_index,
            c.id contact_id,c.display_name contact_name,f.filename title,f.origin category,coalesce(f.occurred_at,0) occurred_at
            FROM files f JOIN contacts original ON original.id=f.contact_id JOIN contacts c ON c.id=coalesce(original.merged_into,original.id)
            WHERE f.filename IS NOT NULL AND f.filename<>'' AND (f.origin='document' OR ? OR f.agent_allowed)
            AND c.id IN (SELECT c.id {MEMBERS}) ORDER BY occurred_at DESC,id DESC LIMIT 21 OFFSET ?", crate::mail::file_workspace::FILES_SQL),
        _ => return Err(Error::Invalid("company_record_category")),
    };
    let mut query = sqlx::query(&statement);
    if category == "documents" {
        query = query.bind(matches!(actor.source, ftw_ipc::crm::Source::Manual));
    }
    let rows = query
        .bind(anchor)
        .bind(i64::from(offset))
        .map(|row: SqliteRow| CompanyRelatedRecord {
            file_source: (category == "documents").then(|| CompanyFileSource {
                id: row.get("source_id"),
                index: row.get("file_index"),
            }),
            id: row.get("id"),
            contact_id: row.get("contact_id"),
            contact_name: row.get("contact_name"),
            title: row.get("title"),
            category: row.get("category"),
            occurred_at: row.get("occurred_at"),
        })
        .fetch_all(pool)
        .await?;
    let (rows, has_more) = page(rows);
    Ok(Reply::CompanyRecords { rows, has_more })
}

fn validate_profile(input: &mut CompanyProfileInput) -> Result<String> {
    validation::text(&mut input.name, "company_name", 300, true)?;
    validation::text(&mut input.website, "website_url", 1000, false)?;
    validation::website(&input.website, "website_url")?;
    validation::text(&mut input.notes, "notes", 4000, false)?;
    if input.aliases.len() > 20 {
        return Err(Error::Invalid("company_aliases"));
    }
    let mut names = std::collections::HashSet::new();
    names.insert(input.name.to_ascii_lowercase());
    for alias in &mut input.aliases {
        validation::text(alias, "company_aliases", 300, true)?;
        if !names.insert(alias.to_ascii_lowercase()) {
            return Err(Error::Invalid("company_aliases"));
        }
    }
    serde_json::to_string(&input.aliases).map_err(|_| Error::Invalid("company_aliases"))
}

fn validate_details(details: &mut CompanyDetails) -> Result<()> {
    for (value, field, limit) in [
        (&mut details.brand, "company_brand", 300),
        (&mut details.country_region, "country_region", 300),
        (&mut details.company_type, "customer_type", 300),
        (&mut details.description, "company_description", 4000),
        (&mut details.main_products, "company_products", 2000),
        (&mut details.sales_channels, "company_channels", 2000),
        (&mut details.markets, "company_markets", 2000),
        (&mut details.cooperation, "company_cooperation", 2000),
        (&mut details.research_url, "website_url", 1000),
    ] {
        validation::text(value, field, limit, false)?;
    }
    validation::website(&details.research_url, "website_url")?;
    if details.tags.len() > 20 {
        return Err(Error::Invalid("company_tags"));
    }
    let mut tags = std::collections::HashSet::new();
    for tag in &mut details.tags {
        validation::text(tag, "company_tags", 80, true)?;
        if !tags.insert(tag.to_lowercase()) {
            return Err(Error::Invalid("company_tags"));
        }
    }
    Ok(())
}

pub async fn save_record(
    pool: &SqlitePool,
    actor: Actor<'_>,
    profile: Option<CellTarget>,
    mut input: CompanyProfileInput,
    mut details: CompanyDetails,
) -> Result<Reply> {
    let aliases = validate_profile(&mut input)?;
    validate_details(&mut details)?;
    let details = serde_json::to_string(&details).map_err(|_| Error::Invalid("company_details"))?;
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    let id = if let Some(profile) = profile {
        check_profile(&mut tx, &profile).await?;
        sqlx::query("UPDATE crm_company_profiles SET name=?,website=?,notes=?,aliases_json=?,details_json=?,revision=revision+1 WHERE id=?")
            .bind(input.name).bind(input.website).bind(input.notes).bind(aliases).bind(details).bind(&profile.id)
            .execute(&mut *tx).await?;
        profile.id
    } else {
        let id = new_id();
        sqlx::query("INSERT INTO crm_company_profiles(id,name,website,notes,aliases_json,details_json) VALUES(?,?,?,?,?,?)")
            .bind(&id).bind(input.name).bind(input.website).bind(input.notes).bind(aliases).bind(details)
            .execute(&mut *tx).await?;
        id
    };
    audit(&mut tx, actor, "company", &id, "save_company_record").await?;
    tx.commit().await?;
    Ok(Reply::Saved { id })
}

pub async fn save_profile(
    pool: &SqlitePool,
    actor: Actor<'_>,
    anchor: CellTarget,
    profile: Option<CellTarget>,
    mut input: CompanyProfileInput,
    include_group: bool,
) -> Result<Reply> {
    let aliases = validate_profile(&mut input)?;
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    contacts::check_revision(&mut tx, &anchor.id, anchor.revision, Some(&anchor.epoch)).await?;
    let record = contacts::record_on(&mut tx, &anchor.id).await?;
    if record.archived_at.is_some() {
        return Err(Error::ReadOnly);
    }
    let linked = association(&mut tx, &anchor.id).await?;
    let id = if let Some(profile) = profile {
        check_profile(&mut tx, &profile).await?;
        if linked.as_deref() != Some(profile.id.as_str()) {
            return Err(Error::Invalid("company_membership_conflict"));
        }
        sqlx::query("UPDATE crm_company_profiles SET name=?,website=?,notes=?,aliases_json=?,revision=revision+1 WHERE id=?")
            .bind(input.name).bind(input.website).bind(input.notes).bind(aliases).bind(&profile.id).execute(&mut *tx).await?;
        profile.id
    } else {
        if linked.is_some() {
            return Err(Error::Invalid("company_membership_conflict"));
        }
        let id = new_id();
        sqlx::query("INSERT INTO crm_company_profiles(id,name,website,notes,aliases_json) VALUES(?,?,?,?,?)")
            .bind(&id).bind(input.name).bind(input.website).bind(input.notes).bind(aliases).execute(&mut *tx).await?;
        let mut members = vec![anchor.id.clone()];
        let source = &record.input;
        if include_group && !source.company_name.is_empty() && !source.country_region.is_empty() {
            members.extend(
                sqlx::query_scalar::<_, String>(
                    "SELECT c.id FROM contacts c WHERE c.archived_at IS NULL AND c.id<>?
                 AND c.company_name=? COLLATE NOCASE AND c.country_region=? COLLATE NOCASE
                 AND NOT EXISTS(SELECT 1 FROM crm_company_memberships m WHERE m.contact_id=c.id)",
                )
                .bind(&anchor.id)
                .bind(&source.company_name)
                .bind(&source.country_region)
                .fetch_all(&mut *tx)
                .await?,
            );
        }
        for member in members {
            apply_membership(&mut tx, actor, &member, Some(&id), "").await?;
        }
        id
    };
    audit(
        &mut tx,
        actor,
        "contact",
        &anchor.id,
        "save_company_profile",
    )
    .await?;
    tx.commit().await?;
    Ok(Reply::Saved { id })
}

pub async fn membership(
    pool: &SqlitePool,
    actor: Actor<'_>,
    contact: CellTarget,
    profile: Option<CellTarget>,
    branch: String,
) -> Result<Reply> {
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    contacts::check_revision(&mut tx, &contact.id, contact.revision, Some(&contact.epoch)).await?;
    set_membership(&mut tx, actor, &contact.id, profile, branch).await?;
    tx.commit().await?;
    Ok(Reply::Saved { id: contact.id })
}

pub(super) async fn set_membership(
    db: &mut SqliteConnection,
    actor: Actor<'_>,
    contact: &str,
    profile: Option<CellTarget>,
    mut branch: String,
) -> Result<()> {
    validation::text(&mut branch, "company_branch", 150, false)?;
    let active: bool = sqlx::query_scalar("SELECT archived_at IS NULL FROM contacts WHERE id=?")
        .bind(contact)
        .fetch_optional(&mut *db)
        .await?
        .ok_or(Error::NotFound)?;
    if !active {
        return Err(Error::ReadOnly);
    }
    if let Some(profile) = &profile {
        check_profile(db, profile).await?;
        if association(db, contact)
            .await?
            .is_some_and(|id| id != profile.id)
        {
            return Err(Error::Invalid("company_membership_conflict"));
        }
    }
    apply_membership(
        db,
        actor,
        contact,
        profile.as_ref().map(|value| value.id.as_str()),
        &branch,
    )
    .await
}

async fn association(db: &mut SqliteConnection, contact: &str) -> Result<Option<String>> {
    Ok(
        sqlx::query_scalar("SELECT company_id FROM crm_company_memberships WHERE contact_id=?")
            .bind(contact)
            .fetch_optional(db)
            .await?,
    )
}

async fn check_profile(db: &mut SqliteConnection, profile: &CellTarget) -> Result<()> {
    let (revision, epoch): (i64, String) = sqlx::query_as(
        "SELECT revision,(SELECT epoch FROM app_change_epoch WHERE singleton=1) FROM crm_company_profiles WHERE id=?",
    ).bind(&profile.id).fetch_optional(db).await?.ok_or(Error::NotFound)?;
    if revision == profile.revision && epoch == profile.epoch {
        Ok(())
    } else {
        Err(Error::Conflict(revision))
    }
}

async fn apply_membership(
    db: &mut SqliteConnection,
    actor: Actor<'_>,
    contact: &str,
    company: Option<&str>,
    branch: &str,
) -> Result<()> {
    let outcome = if let Some(company) = company {
        sqlx::query("INSERT INTO crm_company_memberships(contact_id,company_id,branch) VALUES(?,?,?)
            ON CONFLICT(contact_id) DO UPDATE SET branch=excluded.branch WHERE branch<>excluded.branch")
            .bind(contact).bind(company).bind(branch).execute(&mut *db).await?
    } else {
        sqlx::query("DELETE FROM crm_company_memberships WHERE contact_id=?")
            .bind(contact)
            .execute(&mut *db)
            .await?
    };
    if outcome.rows_affected() > 0 {
        sqlx::query("UPDATE contacts SET record_revision=record_revision+1,updated_at=unixepoch(),updated_by=? WHERE id=?")
            .bind(actor.id).bind(contact).execute(&mut *db).await?;
        audit(
            db,
            actor,
            "contact",
            contact,
            if company.is_some() {
                "set_company_membership"
            } else {
                "remove_company_membership"
            },
        )
        .await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use ftw_ipc::crm::{Contact, ContactInput, Method};

    async fn create(pool: &SqlitePool, name: &str, company: &str, country: &str) -> Contact {
        let mut tx = pool.begin().await.unwrap();
        let Reply::Saved { id } = contacts::save(
            &mut tx,
            None,
            ContactInput {
                display_name: name.into(),
                company_name: company.into(),
                country_region: country.into(),
                stage: "contacted".into(),
                methods: vec![Method {
                    id: None,
                    kind: "email".into(),
                    value: format!("{name}@sample.example.test"),
                    label: String::new(),
                    is_primary: true,
                    is_verified: false,
                }],
                ..Default::default()
            },
            true,
            Actor::DESKTOP,
        )
        .await
        .unwrap() else {
            panic!("contact not saved")
        };
        tx.commit().await.unwrap();
        let mut db = pool.acquire().await.unwrap();
        contacts::record_on(&mut db, &id).await.unwrap()
    }

    fn target(record: &Contact) -> CellTarget {
        CellTarget {
            id: record.id.clone(),
            epoch: record.data_epoch.clone(),
            revision: record.record_revision,
        }
    }

    #[tokio::test]
    async fn association_keeps_contact_identity_and_quality_distinguishes_coworkers() {
        let dir = tempfile::tempdir().unwrap();
        let pool = crate::storage::open(dir.path(), dir.path()).await.unwrap();
        let anchor = create(&pool, "Avery", "Sample Optics", "UK").await;
        let member = create(&pool, "Morgan", "sample optics", "").await;
        let other = create(&pool, "Taylor", "Sample Optics", "US").await;
        assert!(matches!(
            associate(&pool, Actor::DESKTOP, target(&anchor), target(&other)).await,
            Err(Error::Invalid("company_identity_conflict"))
        ));
        associate(&pool, Actor::DESKTOP, target(&anchor), target(&member))
            .await
            .unwrap();
        assert!(matches!(
            associate(&pool, Actor::DESKTOP, target(&anchor), target(&member)).await,
            Err(Error::Conflict(_))
        ));
        let Reply::CompanyContacts { rows, total, .. } = list(&pool, &anchor.id, 0).await.unwrap()
        else {
            panic!("company contacts unavailable")
        };
        assert_eq!(total, 2);
        assert_eq!(rows[1].id, member.id);
        assert_eq!(rows[1].stage, "contacted");
        assert_eq!(rows[1].email.as_deref(), Some("Morgan@sample.example.test"));
        let Reply::CustomerQuality { rows, .. } =
            super::super::quality::list(&pool, "duplicate", "", 0)
                .await
                .unwrap()
        else {
            panic!("quality check unavailable")
        };
        assert!(rows.is_empty());

        sqlx::query("UPDATE contact_methods SET value='legacy-invalid' WHERE contact_id=?")
            .bind(&member.id)
            .execute(&pool)
            .await
            .unwrap();
        let Reply::CustomerQuality {
            rows,
            active_customers,
            ..
        } = super::super::quality::list(&pool, "invalid_email", "sample OPTICS", 0)
            .await
            .unwrap()
        else {
            panic!("quality check unavailable")
        };
        assert_eq!(active_customers, 3);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].contact_id, member.id);

        let Reply::Saved { id } = save_profile(
            &pool,
            Actor::DESKTOP,
            target(&anchor),
            None,
            CompanyProfileInput {
                name: "Sample Optics International".into(),
                website: String::new(),
                notes: "Independent profile".into(),
                aliases: vec!["Legacy Optics".into()],
            },
            true,
        )
        .await
        .unwrap() else {
            panic!("company profile not saved")
        };
        let Reply::CompanyProfiles { mut rows, .. } =
            find(&pool, "legacy optics".into()).await.unwrap()
        else {
            panic!("company search unavailable")
        };
        let profile = rows.pop().unwrap();
        assert_eq!(profile.id, id);
        membership(
            &pool,
            Actor::DESKTOP,
            target(&other),
            Some(CellTarget {
                id: profile.id.clone(),
                revision: profile.revision,
                epoch: profile.epoch,
            }),
            "US office".into(),
        )
        .await
        .unwrap();
        let Reply::CompanyContacts {
            rows,
            total,
            profile: saved,
            ..
        } = list(&pool, &other.id, 0).await.unwrap()
        else {
            panic!("company contacts unavailable")
        };
        assert_eq!(total, 3);
        assert_eq!(saved.unwrap().input.notes, "Independent profile");
        let foreign = rows.iter().find(|row| row.id == other.id).unwrap();
        assert_eq!(
            (foreign.country_region.as_str(), foreign.branch.as_str()),
            ("US", "US office")
        );
        pool.close().await;
    }

    #[tokio::test]
    async fn standalone_company_and_related_business_are_shared_and_versioned() {
        use ftw_ipc::{
            crm::ActivityInput,
            data::Result as DataReply,
            orders::{Command as OrderCommand, OrderInput},
        };
        let dir = tempfile::tempdir().unwrap();
        let pool = crate::storage::open(dir.path(), dir.path()).await.unwrap();
        let agent = Actor {
            source: ftw_ipc::crm::Source::Agent,
            id: "fixture-agent",
            agent_run_id: None,
        };
        let input = || CompanyProfileInput {
            name: "Independent Company".into(),
            website: "https://company.example.test".into(),
            notes: "Research notes".into(),
            aliases: vec!["Independent Alias".into()],
        };
        let details = || CompanyDetails {
            brand: "Fixture Brand".into(),
            country_region: "FR".into(),
            company_type: "Distributor".into(),
            tags: vec!["Cameras".into()],
            favorite: true,
            ..Default::default()
        };
        let Reply::Saved { id } = save_record(&pool, agent, None, input(), details())
            .await
            .unwrap()
        else {
            panic!("save company")
        };
        let Reply::CompanyRecord {
            profile,
            details: saved,
        } = get_profile(&pool, &id).await.unwrap()
        else {
            panic!("company")
        };
        assert_eq!(saved.brand, "Fixture Brand");
        let company_target = CellTarget {
            id: id.clone(),
            revision: profile.revision,
            epoch: profile.epoch.clone(),
        };
        let DataReply::CompanyDirectory {
            rows, total, stats, ..
        } = crate::data::company_directory::list_filtered(
            &pool,
            "Fixture Brand",
            0,
            "favorite",
            "recent",
        )
        .await
        .unwrap()
        else {
            panic!("directory")
        };
        assert_eq!((total, stats.all, stats.favorite), (1, 1, 1));
        assert_eq!((rows[0].anchor_id.as_str(), rows[0].contacts), ("", 0));
        assert_eq!(rows[0].profile_id.as_deref(), Some(id.as_str()));

        let first = create(&pool, "Ada", "", "").await;
        let second = create(&pool, "Ben", "", "").await;
        for contact in [&first, &second] {
            membership(
                &pool,
                Actor::DESKTOP,
                target(contact),
                Some(CellTarget {
                    id: id.clone(),
                    revision: company_target.revision,
                    epoch: company_target.epoch.clone(),
                }),
                "".into(),
            )
            .await
            .unwrap();
        }
        for (contact, kind, status) in [
            (&first.id, "sample", "in_transit"),
            (&second.id, "bulk", "production"),
        ] {
            super::super::orders::execute(
                &pool,
                OrderCommand::Save {
                    input: OrderInput {
                        contact_id: contact.clone(),
                        kind: kind.into(),
                        title: "Test order".into(),
                        status: status.into(),
                        ..Default::default()
                    },
                },
                Actor::DESKTOP,
            )
            .await
            .unwrap();
        }
        super::super::timeline::save(
            &pool,
            None,
            ActivityInput {
                contact_id: first.id.clone(),
                event_type: "chat".into(),
                occurred_at: 1_700_000_000,
                summary: "Company follow-up".into(),
                ..Default::default()
            },
            Actor::DESKTOP,
        )
        .await
        .unwrap();
        sqlx::query("INSERT INTO customer_documents(id,contact_id,filename,content_type,sha256,size) VALUES('company-doc',?,'catalog.pdf','application/pdf','fixture',4)")
            .bind(&second.id).execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO local_secrets(id,protected) VALUES('test-secret',X'00')")
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO email_accounts(id,display_name,email_address,smtp_host,smtp_port,smtp_security,smtp_username,secret_ref) VALUES('test-account','Test','user@example.test','smtp.example.test',465,'tls','user','test-secret')").execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO mail_assets(id,filename,sha256,size,content_type,agent_allowed) VALUES('private-asset','private.pdf','private-hash',4,'application/pdf',0),('shared-asset','shared.pdf','shared-hash',4,'application/pdf',1)").execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO email_drafts(id,contact_id,account_id,recipient,subject,body_text,attachments_json,asset_ids_json,source) VALUES('test-draft',?,'test-account','user@example.test','Test','','[]','[\"private-asset\",\"shared-asset\"]','manual')")
            .bind(&second.id).execute(&pool).await.unwrap();
        let DataReply::CompanyDirectory {
            rows, total, stats, ..
        } = crate::data::company_directory::list_filtered(&pool, "", 0, "sample", "recent")
            .await
            .unwrap()
        else {
            panic!("directory")
        };
        assert_eq!((total, stats.sample, stats.bulk), (1, 1, 1));
        assert_eq!(
            (
                rows[0].contacts,
                rows[0].sample_orders,
                rows[0].sample_active,
                rows[0].bulk_orders,
                rows[0].bulk_active
            ),
            (2, 1, 1, 1, 1)
        );
        let DataReply::CompanyDirectoryItem { row: Some(current) } =
            crate::data::company_directory::item(&pool, Some(&id), None)
                .await
                .unwrap()
        else {
            panic!("company summary")
        };
        assert_eq!(
            (current.contacts, current.sample_orders, current.bulk_orders),
            (2, 1, 1)
        );
        assert_eq!(
            rows[0].recent_activity.as_deref(),
            Some("Company follow-up")
        );
        let Reply::CompanyRecords { rows, .. } =
            related_records(&pool, agent, &first.id, "activities", 0)
                .await
                .unwrap()
        else {
            panic!("activity")
        };
        assert_eq!(rows[0].title, "Company follow-up");
        assert!(rows[0].file_source.is_none());
        let Reply::CompanyRecords { rows, .. } =
            related_records(&pool, agent, &first.id, "documents", 0)
                .await
                .unwrap()
        else {
            panic!("documents")
        };
        let document = rows.iter().find(|row| row.title == "catalog.pdf").unwrap();
        let source = document.file_source.as_ref().unwrap();
        assert_eq!(document.id, "company-doc:document:0");
        assert_eq!((source.id.as_str(), source.index), ("company-doc", 0));
        let shared = rows.iter().find(|row| row.title == "shared.pdf").unwrap();
        let source = shared.file_source.as_ref().unwrap();
        // Filtering a private sibling must not renumber a visible attachment.
        assert_eq!(shared.id, "test-draft:outbound:1");
        assert_eq!((source.id.as_str(), source.index), ("test-draft", 1));
        assert!(!rows.iter().any(|row| row.title == "private.pdf"));
        let Reply::CompanyRecords { rows, .. } =
            related_records(&pool, Actor::DESKTOP, &first.id, "documents", 0)
                .await
                .unwrap()
        else {
            panic!("documents")
        };
        assert!(rows.iter().any(|row| row.title == "private.pdf"));

        let Reply::Contact { record } = contacts::get(&pool, &first.id).await.unwrap() else {
            panic!("contact")
        };
        save_profile(
            &pool,
            Actor::DESKTOP,
            target(&record),
            Some(CellTarget {
                id: id.clone(),
                revision: company_target.revision,
                epoch: company_target.epoch.clone(),
            }),
            input(),
            false,
        )
        .await
        .unwrap();
        let Reply::CompanyRecord { details: after, .. } = get_profile(&pool, &id).await.unwrap()
        else {
            panic!("company")
        };
        assert_eq!(after.brand, "Fixture Brand");
        assert!(matches!(
            save_record(&pool, agent, Some(company_target), input(), details()).await,
            Err(Error::Conflict(_))
        ));
        let sources: i64 = sqlx::query_scalar(
            "SELECT count(DISTINCT source) FROM audit_logs WHERE entity='company' AND entity_id=?",
        )
        .bind(id)
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(sources, 1);
    }

    #[tokio::test]
    async fn company_details_migration_preserves_existing_profile() {
        use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path().join("data");
        std::fs::create_dir(&data).unwrap();
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(
                SqliteConnectOptions::new()
                    .filename(data.join("workbench.db"))
                    .create_if_missing(true),
            )
            .await
            .unwrap();
        let mut old = sqlx::migrate!("./migrations");
        old.migrations
            .to_mut()
            .retain(|migration| migration.version <= 34);
        old.run(&pool).await.unwrap();
        sqlx::query("INSERT INTO crm_company_profiles(id,name,website,notes,aliases_json,revision) VALUES('legacy','Legacy company','https://legacy.example.test','Kept notes','[\"Old name\"]',3)")
            .execute(&pool).await.unwrap();
        pool.close().await;
        let pool = crate::storage::open(&data, dir.path()).await.unwrap();
        assert_eq!(crate::storage::schema_version(&pool).await.unwrap(), 56);
        let Reply::CompanyRecord { profile, details } = get_profile(&pool, "legacy").await.unwrap()
        else {
            panic!("profile")
        };
        assert_eq!(
            (
                profile.input.name.as_str(),
                profile.input.notes.as_str(),
                profile.revision
            ),
            ("Legacy company", "Kept notes", 3)
        );
        assert_eq!(profile.input.aliases, ["Old name"]);
        assert!(!details.favorite && details.tags.is_empty());
        assert!(std::fs::read_dir(dir.path().join("backups"))
            .unwrap()
            .next()
            .is_some());
    }

    #[tokio::test]
    async fn company_scope_and_search_apply_before_pagination() {
        use ftw_ipc::data::Result as DataReply;
        let dir = tempfile::tempdir().unwrap();
        let pool = crate::storage::open(dir.path(), dir.path()).await.unwrap();
        for index in 0..25 {
            save_record(
                &pool,
                Actor::DESKTOP,
                None,
                CompanyProfileInput {
                    name: format!("Fixture company {index:02}"),
                    website: String::new(),
                    notes: String::new(),
                    aliases: Vec::new(),
                },
                CompanyDetails {
                    favorite: index >= 2,
                    brand: format!("Brand {index:02}"),
                    country_region: if index >= 2 { "Germany" } else { "France" }.into(),
                    company_type: if index >= 2 { "Distributor" } else { "Retail" }.into(),
                    tags: vec![if index >= 2 { "Cameras" } else { "Other" }.into()],
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        }
        let DataReply::CompanyDirectory {
            rows,
            total,
            has_more,
            stats,
            ..
        } = crate::data::company_directory::list_filtered(&pool, "", 0, "favorite", "name")
            .await
            .unwrap()
        else {
            panic!("directory")
        };
        assert_eq!(
            (rows.len(), total, has_more, stats.all, stats.favorite),
            (20, 23, true, 25, 23)
        );
        let DataReply::CompanyDirectory {
            rows,
            total,
            has_more,
            ..
        } = crate::data::company_directory::list_filtered(&pool, "", 20, "favorite", "name")
            .await
            .unwrap()
        else {
            panic!("directory")
        };
        assert_eq!((rows.len(), total, has_more), (3, 23, false));
        let DataReply::CompanyDirectory { rows, total, .. } =
            crate::data::company_directory::list_filtered(&pool, "Brand 24", 0, "", "name")
                .await
                .unwrap()
        else {
            panic!("directory")
        };
        assert_eq!((rows[0].name.as_str(), total), ("Fixture company 24", 1));
        let filters = ftw_ipc::data::CompanyDirectoryFilters {
            country: "germany".into(), company_type: "Distributor".into(), tag: "Cameras".into(), include_facets: true,
        };
        let DataReply::CompanyDirectory { rows, total, has_more, stats, facets: Some(facets) } =
            crate::data::company_directory::list_with_filters(&pool, "", 0, "all", "name", &filters).await.unwrap()
        else { panic!("filtered directory") };
        assert_eq!((rows.len(), total, has_more, stats.all), (20, 23, true, 25));
        assert_eq!(facets.countries, ["France", "Germany"]);
        assert_eq!(facets.company_types, ["Distributor", "Retail"]);
        assert_eq!(facets.tags, ["Cameras", "Other"]);
        let DataReply::CompanyDirectory { rows, total, has_more, .. } =
            crate::data::company_directory::list_with_filters(&pool, "", 20, "all", "name", &filters).await.unwrap()
        else { panic!("second filtered page") };
        assert_eq!((rows.len(), total, has_more), (3, 23, false));
        let DataReply::CompanyDirectory { total, .. } = crate::data::company_directory::list_with_filters(
            &pool, "", 0, "all", "name", &ftw_ipc::data::CompanyDirectoryFilters { tag: "Other".into(), ..filters }
        ).await.unwrap() else { panic!("combined filter") };
        assert_eq!(total, 0);
    }
}
