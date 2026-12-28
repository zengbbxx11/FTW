use super::{
    audit, new_id,
    opportunities::{check_id, money, units},
    Actor, Error, Result,
};
use ftw_ipc::operations::*;
use sha2::{Digest, Sha256};
use sqlx::{sqlite::SqliteRow, Row, SqliteConnection, SqlitePool};
use std::collections::{BTreeMap, HashSet};
mod analysis;
mod pages;
mod workspace;
pub(super) mod samples;
#[cfg(test)]
mod tests;
type Db = SqliteConnection;
type Saved = (String, i64, i64, &'static str, String);
fn invalid<T>() -> Result<T> {
    Err(Error::Invalid("operations_input"))
}
fn required(s: &str) -> Result<()> {
    if s.trim().is_empty() {
        return invalid();
    }
    Ok(())
}
fn version(expected: i64, actual: i64) -> Result<()> {
    if expected != actual {
        return Err(Error::Conflict(actual));
    }
    Ok(())
}
fn require_manager(manager: bool) -> Result<()> {
    if !manager {
        return Err(Error::ReadOnly);
    }
    Ok(())
}
fn fields(data: &str) -> Result<Fields> {
    serde_json::from_str(data).map_err(|_| Error::Invalid("operations_record"))
}
fn json<T: serde::Serialize>(v: &T) -> Result<String> {
    serde_json::to_string(v).map_err(|_| Error::Invalid("operations_input"))
}
async fn one(db: &mut Db, sql: &str, id: &str) -> Result<SqliteRow> {
    sqlx::query(sql)
        .bind(id)
        .fetch_optional(db)
        .await?
        .ok_or(Error::NotFound)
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
        Command::Briefs { query } => Box::pin(workspace::briefs(db,query,epoch)).await?,
        Command::Page {
            section,
            filter,
            offset,
        } => pages::read(db, section, filter, offset, epoch).await?,
        Command::Receipt { request_id } => {
            let (id,revision,affected)=sqlx::query_as("SELECT target,revision,affected FROM ops_journal WHERE actor=? AND epoch=? AND request_id=?").bind(actor.id).bind(&epoch).bind(request_id).fetch_optional(db).await?.ok_or(Error::NotFound)?;
            Reply::Saved {
                id,
                revision,
                affected,
                epoch,
            }
        }
        Command::Apply {
            request_id,
            expected_epoch,
            expected_revision,
            client,
            change,
        } => {
            check_id(&request_id)?;
            if epoch != expected_epoch {
                return Err(Error::Invalid("opportunity_epoch"));
            }
            let payload = json(&(expected_revision, &change, &client))?;
            if payload.len() > 60000 || client.len() > 120 {
                return invalid();
            }
            let digest = format!("{:x}", Sha256::digest(payload));
            let old = sqlx::query("SELECT * FROM ops_journal WHERE actor=? AND request_id=?")
                .bind(actor.id)
                .bind(&request_id)
                .fetch_optional(&mut *db)
                .await?;
            if let Some(r) = old {
                if r.get::<String, _>("epoch") != epoch || r.get::<String, _>("digest") != digest {
                    return Err(Error::Invalid("request_id_reused"));
                }
                Reply::Saved {
                    id: r.get("target"),
                    revision: r.get("revision"),
                    affected: r.get("affected"),
                    epoch,
                }
            } else {
                let (id, revision, affected, action, note) =
                    if matches!(*change,Change::Coordinate{..}) {Box::pin(workspace::coordinate(db,*change,expected_revision,&client,actor.source.as_str()=="manual")).await?} else {Box::pin(apply(db, *change, expected_revision, actor)).await?};
                sqlx::query("INSERT INTO ops_journal(id,actor,origin,client,request_id,epoch,digest,action,target,revision,affected,note) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
 .bind(new_id()).bind(actor.id).bind(actor.source.as_str()).bind(client).bind(request_id).bind(&epoch).bind(digest).bind(action).bind(&id).bind(revision).bind(affected).bind(note).execute(&mut *db).await?;
                audit(db, actor, "operations", &id, action).await?;
                sqlx::query(
                    "UPDATE app_change_counters SET revision=revision+1 WHERE domain='operations'",
                )
                .execute(db)
                .await?;
                Reply::Saved {
                    id,
                    revision,
                    affected,
                    epoch,
                }
            }
        }
    };
    tx.commit().await?;
    Ok(reply)
}
async fn confirm(db: &mut Db, company: &str, at: i64, id: &str, patch: &str) -> Result<()> {
    let result=sqlx::query("INSERT INTO ops_profiles VALUES(?,?,?,?) ON CONFLICT(company_id) DO UPDATE SET facts=json_patch(facts,excluded.facts),last_observed=excluded.last_observed,research_id=excluded.research_id WHERE excluded.last_observed>=last_observed")
 .bind(company).bind(patch).bind(at).bind(id).execute(&mut *db).await?;
    if result.rows_affected() == 0 {
        return Err(Error::Invalid("older_research"));
    }
    sqlx::query("UPDATE crm_company_profiles SET revision=revision+1 WHERE id=?")
        .bind(company)
        .execute(db)
        .await?;
    Ok(())
}
fn condition_valid(kind: &str, value: &str) -> Result<()> {
    required(value)?;
    match kind {
        "moq" | "lead_time" if value.parse::<u32>().is_ok_and(|x| x > 0) => Ok(()),
        "custom" | "certification" | "range" => Ok(()),
        _ => Err(Error::Invalid("condition_value")),
    }
}
async fn apply(db: &mut Db, change: Change, rev: i64, actor: Actor<'_>) -> Result<Saved> {
    let manager = actor.manages_crm(db).await?;
    let now: i64 = sqlx::query_scalar("SELECT unixepoch()")
        .fetch_one(&mut *db)
        .await?;
    let id = new_id();
    match change {
        Change::Coordinate{..} => invalid(),
        Change::Track {subject,target,target_version,waiting,observation,next_action,review_on} => {
            required(&observation)?;
            if !matches!(waiting.as_str(),"us"|"customer"|"logistics"|"technical"|"internal"|"date"|"paused"|"resolved") || observation.len()>2000 || next_action.len()>2000 {return invalid()}
            if matches!(waiting.as_str(),"resolved"|"paused") {
                if !review_on.is_empty() || !next_action.is_empty() {return invalid()}
            } else {
                required(&next_action)?;
                if review_on.len()!=10 || !sqlx::query_scalar::<_,bool>("SELECT coalesce(?1=date(?1,'+0 days') AND ?1>=date('now','localtime'),0)").bind(&review_on).fetch_one(&mut *db).await? {return invalid()}
            }
            let old=sqlx::query("SELECT * FROM ops_tracking WHERE subject=? AND target=? AND queue_state IS NULL AND NOT conflict AND NOT (coalesce(settlement,'')='paid' AND action_state='resolved' AND waiting<>'resolved')").bind(&subject).bind(&target).fetch_optional(&mut *db).await?.ok_or(Error::Invalid("tracking_subject"))?;
            version(rev,old.get("revision"))?;
            version(target_version,old.get("target_version"))?;
            if old.get::<i64,_>("changed")==0 && old.get::<&str,_>("waiting")==waiting && old.get::<&str,_>("observation")==observation && old.get::<&str,_>("planned")==next_action && old.get::<&str,_>("review_on")==review_on {return Err(Error::Invalid("tracking_unchanged"))}
            sqlx::query("INSERT INTO ops_followups(subject,target,revision,target_version,waiting,observation,next_action,review_on) VALUES(?,?,?,?,?,?,?,?)")
                .bind(subject).bind(&target).bind(rev+1).bind(target_version).bind(&waiting).bind(&observation).bind(&next_action).bind(&review_on).execute(db).await?;
            Ok((target,rev+1,1,"track",format!("{observation} · {review_on} {next_action}")))
        }
        Change::TrialCheck { opportunity_id, opportunity_revision, waiting, phase, observation, next_action, review_on } => {
            required(&observation)?;
            required(&next_action)?;
            let label = match phase.as_str() {
                "receipt" => "核实签收",
                "testing" => "测试反馈",
                "blocker" => "解决障碍",
                "terms" => "批量条件",
                _ => return invalid(),
            };
            if review_on.len()!=10 || !sqlx::query_scalar::<_,bool>(
                "SELECT coalesce(?1=date(?1,'+0 days') AND ?1>=date('now','localtime'),0)"
            ).bind(&review_on).fetch_one(&mut *db).await? {return invalid()}
            let row = one(db, "SELECT decision_revision,coalesce(check_revision,0) FROM ops_trial_queue WHERE opportunity_id=? AND queue_state<>'verify_link'", &opportunity_id).await?;
            version(opportunity_revision,row.get(0))?;
            version(rev,row.get(1))?;
            let waiting=waiting.as_deref().unwrap_or("us");
            if !matches!(waiting,"us"|"customer"|"logistics"|"technical"|"internal"|"date"){return invalid()}
            if sqlx::query_scalar::<_,bool>("SELECT EXISTS(SELECT 1 FROM ops_trial_checks WHERE opportunity_id=? AND revision=? AND phase=? AND observation=? AND next_action=? AND review_on=? AND waiting=? AND decision_version=?)").bind(&opportunity_id).bind(rev).bind(&phase).bind(&observation).bind(&next_action).bind(&review_on).bind(waiting).bind(opportunity_revision).fetch_one(&mut *db).await? {return Err(Error::Invalid("tracking_unchanged"))}
            sqlx::query("INSERT INTO ops_trial_checks(opportunity_id,revision,phase,observation,next_action,review_on,waiting,decision_version) VALUES(?,?,?,?,?,?,?,?)")
                .bind(&opportunity_id).bind(rev+1).bind(phase).bind(&observation).bind(&next_action).bind(&review_on).bind(waiting).bind(opportunity_revision).execute(db).await?;
            Ok((opportunity_id,rev+1,1,"trial_check",format!("{label} · {observation} · {review_on} 复查 · {next_action}")))
        }
        Change::SampleDate {
            order_id,
            order_revision,
            paid_on,
            basis,
        } => samples::date(db, rev, manager, order_id, order_revision, paid_on, basis).await,
        Change::Research {
            company_id,
            observed_at,
            source,
            statement,
            judgment,
            questions,
            mut facts,
            opportunity_id,
            confirm: approve,
        } => {
            required(&statement)?;
            if observed_at <= 0 || observed_at > now + 300 {
                return invalid();
            }
            let company = one(db, "SELECT * FROM ops_companies WHERE id=?", &company_id).await?;
            version(rev, company.get("revision"))?;
            if let Some(ref opp) = opportunity_id {
                if one(
                    db,
                    "SELECT coalesce(company_id,'') FROM ops_decisions WHERE id=?",
                    opp,
                )
                .await?
                .get::<String, _>(0)
                    != company_id
                {
                    return Err(Error::Invalid("opportunity_membership"));
                }
            }
            let base = fields(company.get("facts"))?;
            facts.retain(|_, v| {
                *v = v.trim().to_owned();
                !v.is_empty()
            });
            let mut diff = Fields::new();
            // A difference is always relative to the effective profile, including the formal industry.
            let mut conflict = false;
            for (key, v) in &facts {
                if !matches!(
                    key.as_str(),
                    "business"
                        | "products"
                        | "brand"
                        | "markets"
                        | "channels"
                        | "purchasing"
                        | "roles"
                        | "cooperation"
                        | "industry"
                ) {
                    return invalid();
                }
                let old = base.get(key).map_or("", |v| v.trim());
                if old != v {
                    conflict |= !old.is_empty();
                    diff.insert(key.clone(), format!("{old} → {v}"));
                }
            }
            let state = if approve {
                require_manager(manager)?;
                "confirmed"
            } else if conflict {
                "conflict"
            } else if diff.is_empty() && questions.trim().is_empty() {
                "unchanged"
            } else {
                "pending"
            };
            let patch = json(&facts)?;
            sqlx::query("INSERT INTO ops_research(id,company_id,opportunity_id,observed,source,statement,judgment,questions,facts,diff,state,author) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
 .bind(&id).bind(&company_id).bind(opportunity_id).bind(observed_at).bind(source).bind(&statement).bind(judgment).bind(questions).bind(&patch).bind(json(&diff)?).bind(state).bind(actor.source.as_str()).execute(&mut *db).await?;
            if approve {
                confirm(db, &company_id, observed_at, &id, &patch).await?;
            }
            Ok((id, 1, 1, "research", statement))
        }
        Change::Verify {
            research_id,
            profile_revision,
            accept,
            reason,
        } => {
            require_manager(manager)?;
            required(&reason)?;
            let r = one(db, "SELECT * FROM ops_research WHERE id=?", &research_id).await?;
            version(rev, r.get("revision"))?;
            if !matches!(r.get::<&str, _>("state"), "pending" | "conflict") {
                return Err(Error::ReadOnly);
            }
            if accept {
                let profile = one(
                    db,
                    "SELECT revision,facts FROM ops_companies WHERE id=?",
                    r.get("company_id"),
                )
                .await?;
                version(profile_revision, profile.get(0))?;
                let base = fields(profile.get("facts"))?;
                let patch = fields(r.get("facts"))?;
                let mut diff = Fields::new();
                for (key, value) in patch {
                    let old = base.get(&key).map_or("", |v| v.trim());
                    if old != value {
                        diff.insert(key, format!("{old} → {value}"));
                    }
                }
                sqlx::query("UPDATE ops_research SET diff=? WHERE id=?")
                    .bind(json(&diff)?)
                    .bind(&research_id)
                    .execute(&mut *db)
                    .await?;
                confirm(
                    db,
                    r.get("company_id"),
                    r.get("observed"),
                    &research_id,
                    r.get("facts"),
                )
                .await?;
            }
            sqlx::query("UPDATE ops_research SET state=?,note=?,revision=revision+1 WHERE id=?")
                .bind(if accept { "confirmed" } else { "rejected" })
                .bind(&reason)
                .bind(&research_id)
                .execute(db)
                .await?;
            Ok((research_id, rev + 1, 1, "verify", reason))
        }
        Change::Attribution {
            previous,
            company_id,
            opportunity_id,
            source,
            reason,
        } => {
            required(&reason)?;
            let (sql, key) = match (&company_id, &opportunity_id) {
                (Some(c), None) => (
                    "SELECT source_revision,first_source FROM ops_companies WHERE id=?",
                    c,
                ),
                (None, Some(o)) => (
                    "SELECT source_revision,channel FROM ops_decisions WHERE id=?",
                    o,
                ),
                _ => return invalid(),
            };
            let old = one(db, sql, key).await?;
            version(rev, old.get(0))?;
            if rev > 0 && !manager {
                return Err(Error::ReadOnly);
            }
            let prior = old.get::<String, _>(1);
            if !manager && !prior.is_empty() {
                return Err(Error::ReadOnly);
            }
            if previous != prior {
                return Err(Error::Invalid("attribution_changed"));
            }
            if let Some(opp) = &opportunity_id {
                sqlx::query("UPDATE crm_opportunities SET input=json_set(input,'$.source',?), revision=revision+1,updated_at=unixepoch() WHERE id=?").bind(source.trim()).bind(opp).execute(&mut *db).await?;
                sqlx::query("INSERT INTO opportunity_history(opportunity_id,revision,actor,source,request_id,epoch,digest,input) SELECT id,revision,?,?,?,(SELECT epoch FROM app_change_epoch WHERE singleton=1),?,input FROM crm_opportunities WHERE id=?")
                .bind(actor.id).bind(actor.source.as_str()).bind(format!("attribution.{id}")).bind(format!("{:x}",Sha256::digest(source.as_bytes()))).bind(opp).execute(&mut *db).await?;
                audit(db, actor, "opportunity", opp, "attribution").await?;
                sqlx::query("UPDATE app_change_counters SET revision=revision+1 WHERE domain='opportunities'").execute(&mut *db).await?;
            }
            let note = format!("{} → {} · {}", prior, source, reason);
            sqlx::query("INSERT INTO ops_attribution(id,company_id,opportunity_id,source,previous,reason,revision) VALUES(?,?,?,?,?,?,?)")
 .bind(id).bind(&company_id).bind(&opportunity_id).bind(source.trim()).bind(prior).bind(reason).bind(rev+1).execute(db).await?;
            Ok((key.clone(), rev + 1, 1, "attribution", note))
        }
        Change::Batch {
            mode,
            title,
            country,
            industry,
            channel,
            strategy,
            executor,
            reason,
            since,
            through,
            company_ids,
            contact_ids,
        } => {
            version(rev, 0)?;
            required(&title)?;
            required(&reason)?;
            if !matches!(mode.as_str(), "development" | "review")
                || since.zip(through).is_some_and(|(a, b)| a > b)
            {
                return invalid();
            }
            if mode == "review" {
                require_manager(manager)?;
                if company_ids.is_empty()
                    && contact_ids.is_empty()
                    && country.trim().is_empty()
                    && industry.trim().is_empty()
                    && since.is_none()
                    && through.is_none()
                {
                    return Err(Error::Invalid("review_scope"));
                }
            }
            sqlx::query("INSERT INTO ops_batches(id,mode,title,country,industry,channel,strategy,executor,reason,since,through) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
 .bind(&id).bind(&mode).bind(&title).bind(&country).bind(&industry).bind(channel).bind(strategy).bind(executor).bind(reason).bind(since).bind(through).execute(&mut *db).await?;
            let affected = if mode == "review" && company_ids.is_empty() && contact_ids.is_empty() {
                let n=sqlx::query("INSERT INTO ops_members(id,batch_id,company_id)
 SELECT lower(hex(randomblob(16))),?1,p.id FROM ops_companies p WHERE (?2='' OR p.country=?2) AND (?3='' OR p.industry=?3)
 AND ((?4 IS NULL AND ?5 IS NULL) OR EXISTS(SELECT 1 FROM crm_company_memberships m JOIN contacts c ON c.id=m.contact_id WHERE m.company_id=p.id AND c.created_at BETWEEN coalesce(?4,0) AND coalesce(?5,253402300799)))")
 .bind(&id).bind(&country).bind(&industry).bind(since).bind(through).execute(&mut *db).await?.rows_affected();
                let extra=sqlx::query("INSERT INTO ops_members(id,batch_id,contact_id) SELECT lower(hex(randomblob(16))),?1,c.id FROM contacts c
 WHERE c.merged_into IS NULL AND c.archived_at IS NULL AND NOT EXISTS(SELECT 1 FROM crm_company_memberships m WHERE m.contact_id=c.id) AND (?2='' OR c.country_region=?2) AND ?3='' AND c.created_at BETWEEN coalesce(?4,0) AND coalesce(?5,253402300799)")
 .bind(&id).bind(&country).bind(&industry).bind(since).bind(through).execute(db).await?.rows_affected();
                (n + extra) as i64
            } else {
                enroll(db, &id, company_ids, contact_ids).await?
            };
            Ok((id, 1, affected, "batch", title))
        }
        Change::Enroll {
            batch_id,
            company_ids,
            contact_ids,
        } => {
            let b = one(db, "SELECT * FROM ops_batches WHERE id=?", &batch_id).await?;
            version(rev, b.get("revision"))?;
            if b.get::<&str, _>("mode") == "review" {
                require_manager(manager)?
            }
            if b.get::<&str, _>("state") != "active" {
                return Err(Error::ReadOnly);
            }
            let n = enroll(db, &batch_id, company_ids, contact_ids).await?;
            sqlx::query("UPDATE ops_batches SET revision=revision+1 WHERE id=?")
                .bind(&batch_id)
                .execute(db)
                .await?;
            Ok((batch_id, rev + 1, n, "enroll", b.get("title")))
        }
        Change::BatchState {
            batch_id,
            state,
            note,
        } => {
            if !matches!(state.as_str(), "active" | "paused" | "complete") {
                return invalid();
            }
            let b = one(db, "SELECT * FROM ops_batches WHERE id=?", &batch_id).await?;
            version(rev, b.get("revision"))?;
            if state == "complete"
                && sqlx::query_scalar::<_, bool>(
                    "SELECT EXISTS(SELECT 1 FROM ops_work WHERE batch_id=? AND (state='pending' OR checked_version<>business_version))",
                )
                .bind(&batch_id)
                .fetch_one(&mut *db)
                .await?
            {
                return Err(Error::Invalid("unfinished_batch"));
            }
            sqlx::query("UPDATE ops_batches SET state=?,note=?,revision=revision+1 WHERE id=?")
                .bind(&state)
                .bind(&note)
                .bind(&batch_id)
                .execute(db)
                .await?;
            Ok((
                batch_id,
                rev + 1,
                1,
                "batch_state",
                format!("{state} · {note}"),
            ))
        }
        Change::Progress {
            member_id,
            state,
            note,
            business_version,
        } => {
            required(&note)?;
            if !matches!(state.as_str(), "checked" | "review" | "skipped" | "pending") {
                return invalid();
            }
            let r=one(db,"SELECT m.revision,b.state,m.business_version FROM ops_work m JOIN ops_batches b ON b.id=m.batch_id WHERE m.id=?",&member_id).await?;
            version(rev, r.get(0))?;
            version(business_version, r.get(2))?;
            if r.get::<&str, _>(1) != "active" {
                return Err(Error::ReadOnly);
            }
            sqlx::query("UPDATE ops_members SET state=?,note=?,checked_version=?,revision=revision+1,updated=unixepoch() WHERE id=?").bind(&state).bind(&note).bind(business_version).bind(&member_id).execute(db).await?;
            Ok((
                member_id,
                rev + 1,
                1,
                "progress",
                format!("{state} · {note}"),
            ))
        }

        Change::Respond {
            signal_id,
            decision,
            reason,
            due_at,
        } => {
            required(&reason)?;
            if matches!(decision.as_str(), "done" | "cancelled") {
                let r = one(
                    db,
                    "SELECT revision FROM ops_responses WHERE id=? AND decision='task'",
                    &signal_id,
                )
                .await?;
                version(rev, r.get(0))?;
                sqlx::query("UPDATE ops_responses SET decision=?,reason=?,revision=revision+1,updated=unixepoch() WHERE id=?").bind(&decision).bind(&reason).bind(&signal_id).execute(db).await?;
            } else {
                if !matches!(decision.as_str(), "later" | "ignored" | "task" | "handled")
                    || matches!(decision.as_str(), "later" | "task")
                        && !due_at.is_some_and(|t| t > now && t < 253402300799)
                {
                    return invalid();
                }
                let s = one(
                    db,
                    "SELECT * FROM ops_signals WHERE id=? AND category='suggestion'",
                    &signal_id,
                )
                .await?;
                version(rev, s.get("revision"))?;
                sqlx::query("INSERT INTO ops_responses(id,company_id,opportunity_id,title,decision,reason,due_at)
 VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET decision=excluded.decision,reason=excluded.reason,due_at=excluded.due_at,revision=revision+1,updated=unixepoch()")
 .bind(&signal_id).bind(s.get::<String,_>("company_id")).bind(s.get::<Option<String>,_>("opportunity_id")).bind(s.get::<String,_>("title")).bind(&decision).bind(&reason).bind(due_at).execute(db).await?;
            }
            Ok((
                signal_id,
                rev + 1,
                1,
                "respond",
                format!("{decision} · {reason}"),
            ))
        }
        Change::Blocker {
            opportunity_id,
            condition,
            scope,
            required: need,
            basis,
            opportunity_revision,
        } => {
            required(&basis)?;
            required(&scope)?;
            required(&need)?;
            if condition != "other" {
                condition_valid(&condition, &need)?;
            }
            let r=one(db,"SELECT d.revision,d.product,coalesce(b.revision,0) FROM ops_decisions d LEFT JOIN ops_blockers b ON b.opportunity_id=d.id WHERE d.id=? AND d.status IN ('lost','paused')",&opportunity_id).await?;
            version(rev, r.get(2))?;
            version(opportunity_revision, r.get(0))?;
            required(r.get("product"))?;
            sqlx::query("INSERT INTO ops_blockers(opportunity_id,condition,scope,required,basis,op_revision) VALUES(?,?,?,?,?,?)
 ON CONFLICT(opportunity_id) DO UPDATE SET condition=excluded.condition,scope=excluded.scope,required=excluded.required,basis=excluded.basis,op_revision=excluded.op_revision,revision=revision+1,updated=unixepoch()")
 .bind(&opportunity_id).bind(condition).bind(scope.trim()).bind(need).bind(&basis).bind(opportunity_revision).execute(db).await?;
            Ok((opportunity_id, rev + 1, 1, "blocker", basis))
        }
        Change::Capability {
            product,
            condition,
            scope,
            value,
            basis,
            expires_at,
        } => {
            version(rev, 0)?;
            required(&product)?;
            required(&scope)?;
            required(&basis)?;
            condition_valid(&condition, &value)?;
            if expires_at <= now || expires_at > 253402300799 {
                return invalid();
            }
            sqlx::query("INSERT INTO ops_knowledge(id,kind,product,condition,scope,value,basis,expires,state) VALUES(?,'capability',?,?,?,?,?,?,'proposed')")
 .bind(&id).bind(product.trim()).bind(&condition).bind(scope.trim()).bind(value.trim()).bind(basis).bind(expires_at).execute(db).await?;
            Ok((id, 1, 1, "capability", format!("{product} · {condition}")))
        }
        Change::Lesson {
            opportunity_id,
            method,
            scope,
            counterexample,
        } => {
            version(rev, 0)?;
            required(&method)?;
            required(&scope)?;
            let r = one(
                db,
                "SELECT product FROM ops_decisions WHERE id=? AND status IN ('won','lost')",
                &opportunity_id,
            )
            .await?;
            sqlx::query("INSERT INTO ops_knowledge(id,kind,product,condition,scope,value,basis,opportunity_id,state) VALUES(?,'lesson',?,'',?,?,?,?,'proposed')")
 .bind(&id).bind(r.get::<String,_>(0)).bind(&scope).bind(method).bind(counterexample).bind(opportunity_id).execute(db).await?;
            Ok((id, 1, 1, "lesson", scope))
        }
        Change::Review {
            record_id,
            approve,
            reason,
        } => {
            require_manager(manager)?;
            required(&reason)?;
            let r = one(db, "SELECT * FROM ops_knowledge WHERE id=?", &record_id).await?;
            version(rev, r.get("revision"))?;
            if approve && r.get::<&str, _>("state") != "proposed" {
                return Err(Error::ReadOnly);
            }
            if approve && r.get::<&str, _>("kind") == "lesson" && !sqlx::query_scalar::<_,bool>("SELECT EXISTS(SELECT 1 FROM ops_decisions WHERE id=? AND product=? AND status IN ('won','lost'))").bind(r.get::<String,_>("opportunity_id")).bind(r.get::<String,_>("product")).fetch_one(&mut *db).await? { return Err(Error::Invalid("lesson_changed")); }
            if approve && r.get::<&str, _>("kind") == "capability" {
                if r.get::<i64, _>("expires") <= now {
                    return Err(Error::Invalid("expired_capability"));
                }
                sqlx::query("UPDATE ops_knowledge SET state='inactive',revision=revision+1,reason='已有新确认条件',updated=unixepoch() WHERE kind='capability' AND state='confirmed' AND product=? AND condition=? AND scope=?")
 .bind(r.get::<String,_>("product")).bind(r.get::<String,_>("condition")).bind(r.get::<String,_>("scope")).execute(&mut *db).await?;
            }
            sqlx::query("UPDATE ops_knowledge SET state=?,revision=revision+1,updated=unixepoch(),reason=? WHERE id=?")
 .bind(if approve{"confirmed"}else{"inactive"}).bind(&reason).bind(&record_id).execute(db).await?;
            Ok((record_id, rev + 1, 1, "review", reason))
        }
    }
}
async fn enroll(
    db: &mut Db,
    batch: &str,
    companies: Vec<String>,
    contacts: Vec<String>,
) -> Result<i64> {
    if companies.len() + contacts.len() > 500 {
        return invalid();
    }
    let mut ids: HashSet<String> = companies.into_iter().collect();
    let mut changed = 0;
    for c in contacts {
        let company=one(db,"SELECT m.company_id FROM contacts c LEFT JOIN crm_company_memberships m ON m.contact_id=c.id WHERE c.id=? AND c.merged_into IS NULL AND c.archived_at IS NULL",&c).await?.get::<Option<String>,_>(0);
        if let Some(k) = company {
            ids.insert(k);
        } else {
            changed+=sqlx::query("INSERT INTO ops_members(id,batch_id,contact_id) VALUES(?,?,?) ON CONFLICT(batch_id,contact_id) DO NOTHING")
 .bind(new_id()).bind(batch).bind(c).execute(&mut *db).await?.rows_affected() as i64;
        }
    }
    for c in ids {
        one(db, "SELECT id FROM crm_company_profiles WHERE id=?", &c).await?;
        changed+=sqlx::query("INSERT INTO ops_members(id,batch_id,company_id) VALUES(?,?,?) ON CONFLICT(batch_id,company_id) DO NOTHING").bind(new_id()).bind(batch).bind(c).execute(&mut *db).await?.rows_affected() as i64;
    }
    Ok(changed)
}
