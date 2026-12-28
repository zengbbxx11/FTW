use super::{ledger, Failure, MailService, Result};
use ftw_ipc::mail::SendQuota;
use sqlx::SqliteConnection;
use std::collections::HashMap;

const DAY: i64 = 86_400;

#[derive(Default)]
struct Window {
    attempts: Vec<i64>,
    queued: usize,
}

impl Window {
    fn record(&mut self, at: Option<i64>) {
        match at {
            Some(at) => self.attempts.push(at),
            None => self.queued += 1,
        }
    }

    // A reduced limit may require several attempts to expire before another slot opens.
    // Pending jobs reserve capacity but have no predictable expiry until submission.
    fn capacity(&mut self, limit: u16) -> (usize, Option<i64>) {
        let limit = usize::from(limit);
        let used = self.attempts.len() + self.queued;
        self.attempts.sort_unstable();
        let release = self
            .attempts
            .get(used.saturating_sub(limit))
            .map(|at| at + DAY);
        (limit.saturating_sub(used), release)
    }
}

impl MailService {
    pub(super) async fn send_quotas(
        &self,
        db: &mut SqliteConnection,
        agent_limit: u16,
        account_id: Option<&str>,
    ) -> Result<Vec<SendQuota>> {
        let since: i64 = sqlx::query_scalar("SELECT unixepoch()-?")
            .bind(DAY)
            .fetch_one(&mut *db)
            .await?;
        let accounts: Vec<(String, String, u16)> = sqlx::query_as(
            "SELECT id,email_address,daily_limit FROM email_accounts
             WHERE archived_at IS NULL AND (? IS NULL OR id=?) ORDER BY display_name,id",
        )
        .bind(account_id)
        .bind(account_id)
        .fetch_all(&mut *db)
        .await?;
        if accounts.is_empty() {
            return Ok(Vec::new());
        }
        let rows: Vec<(String, bool, Option<i64>)> = sqlx::query_as(
            "SELECT d.account_id,j.agent_id IS NOT NULL,j.last_attempt_at
             FROM email_outbox_jobs j JOIN email_drafts d ON d.id=j.draft_id
             WHERE (j.state='queued' OR j.last_attempt_at>?) AND (? IS NULL OR d.account_id=?)",
        )
        .bind(since)
        .bind(account_id)
        .bind(account_id)
        .fetch_all(&mut *db)
        .await?;
        let mut windows: HashMap<String, (Window, Window)> = HashMap::new();
        for (id, automatic, at) in rows {
            let (account, agent) = windows.entry(id).or_default();
            account.record(at);
            if automatic {
                agent.record(at);
            }
        }
        // The independent safety ledger can retain attempts missing after a restore.
        let mut history = match &self.ledger {
            Some(ledger) if agent_limit > 0 => {
                ledger
                    .recent_by_sender(since, account_id.map(|_| accounts[0].1.as_str()))
                    .await?
            }
            _ => HashMap::new(),
        };
        let mut quotas = Vec::with_capacity(accounts.len());
        for (id, address, account_limit) in accounts {
            let (mut account, mut agent) = windows.remove(&id).unwrap_or_default();
            let mut safety = Window {
                attempts: history
                    .remove(&ledger::address_key(&address))
                    .unwrap_or_default(),
                queued: agent.queued,
            };
            let (account_remaining, account_next_release_at) = account.capacity(account_limit);
            let (by_jobs, jobs_at) = agent.capacity(agent_limit);
            let (by_history, history_at) = safety.capacity(agent_limit);
            let agent_remaining = by_jobs.min(by_history);
            let agent_at = match by_jobs.cmp(&by_history) {
                std::cmp::Ordering::Less => jobs_at,
                std::cmp::Ordering::Greater => history_at,
                std::cmp::Ordering::Equal => jobs_at.max(history_at),
            };
            let next_release_at = match account_remaining.cmp(&agent_remaining) {
                std::cmp::Ordering::Less => account_next_release_at,
                std::cmp::Ordering::Greater => agent_at,
                std::cmp::Ordering::Equal => {
                    account_next_release_at.zip(agent_at).map(|(a, b)| a.max(b))
                }
            };
            quotas.push(SendQuota {
                account_id: id,
                account_limit,
                account_used: account.attempts.len(),
                account_queued: account.queued,
                account_remaining,
                account_next_release_at,
                agent_used: agent.attempts.len().max(safety.attempts.len()),
                agent_queued: agent.queued,
                agent_remaining,
                remaining: account_remaining.min(agent_remaining),
                next_release_at,
            });
        }
        Ok(quotas)
    }

    pub(super) async fn check_queue_quota(
        &self,
        db: &mut SqliteConnection,
        id: &str,
        agent_limit: Option<u16>,
    ) -> Result<()> {
        let quota = self
            .send_quotas(db, agent_limit.unwrap_or_default(), Some(id))
            .await?
            .pop()
            .ok_or(Failure::Code("mail_not_found"))?;
        if quota.account_remaining == 0 {
            return Err(Failure::Code("smtp_daily_limit"));
        }
        if agent_limit.is_some() && quota.agent_remaining == 0 {
            return Err(Failure::Code("agent_daily_limit"));
        }
        Ok(())
    }
}
