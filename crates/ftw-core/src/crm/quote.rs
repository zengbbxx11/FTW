use super::{Error, Result};
use ftw_ipc::crm::ActivityInput;
use serde::Deserialize;

pub(super) const CATEGORY: &str = "FTW:quote:v1";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Line {
    model: String,
    #[serde(default)]
    quantity: String,
    #[serde(default)]
    unit_price: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Quote {
    currency: String,
    items: Vec<Line>,
    #[serde(default)]
    terms: String,
    #[serde(default)]
    freight: String,
    #[serde(default)]
    total: String,
    #[serde(default, rename = "remarks")]
    _remarks: String,
}

fn decimal(value: &str) -> bool {
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    value.is_empty()
        || value
            .split_once('.')
            .map_or_else(|| digits(value), |(a, b)| digits(a) && digits(b))
}

fn parse(details: &str) -> Option<Quote> {
    if details.len() > 4000 {
        return None;
    }
    let q: Quote = serde_json::from_str(details).ok()?;
    if q.items.is_empty()
        || q.currency.trim().is_empty()
        || !decimal(&q.freight)
        || !decimal(&q.total)
        || q.items
            .iter()
            .any(|i| i.model.trim().is_empty() || !decimal(&i.quantity) || !decimal(&i.unit_price))
    {
        return None;
    }
    Some(q)
}

pub(super) fn valid(details: &str) -> bool {
    parse(details).is_some()
}

pub(super) fn prepare(input: &mut ActivityInput) -> Result<()> {
    if input.followup_category.trim() != CATEGORY {
        return Ok(());
    }
    if input.event_type != "note"
        || input.sample.is_some()
        || !input.channel.is_empty()
        || !input.customer_feedback.is_empty()
    {
        return Err(Error::Invalid("quote_record"));
    }
    if input.details.len() > 4000 {
        return Err(Error::Invalid("quote_size"));
    }
    let q = parse(&input.details).ok_or(Error::Invalid("quote_record"))?;
    let first = &q.items[0];
    let mut parts = vec![
        "报价".to_owned(),
        first.model.trim().chars().take(50).collect(),
    ];
    if q.items.len() > 1 {
        parts.push(format!("共 {} 个型号", q.items.len()));
    }
    for value in [&q.terms, &q.currency] {
        if !value.trim().is_empty() {
            parts.push(value.trim().chars().take(20).collect());
        }
    }
    if !q.total.is_empty() && q.total.len() <= 60 {
        parts.push(format!("总价 {}", q.total));
    } else if q.items.len() == 1 && !first.unit_price.is_empty() && first.unit_price.len() <= 60 {
        parts.push(format!("单价 {}", first.unit_price));
    }
    input.summary = parts.join(" · ");
    input.counts_as_contact = Some(false);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::crm::{dispatch, timeline, Actor};
    use ftw_ipc::{
        crm::{Command, ContactInput, Result as Reply},
        Response,
    };

    #[tokio::test]
    async fn quotes_share_one_activity_and_filter_before_paging() {
        let directory = tempfile::tempdir().unwrap();
        let pool = crate::storage::open(directory.path(), directory.path())
            .await
            .unwrap();
        let mut ids = vec![];
        for name in ["Quote A", "Quote B"] {
            let Response::Crm { data } = dispatch(
                &pool,
                Command::SaveContact {
                    id: None,
                    input: Box::new(ContactInput {
                        display_name: name.into(),
                        ..Default::default()
                    }),
                    allow_duplicate: false,
                },
                Actor::DESKTOP,
            )
            .await
            else {
                panic!()
            };
            let Reply::Saved { id } = *data else { panic!() };
            ids.push(id);
        }
        let input = |customer: usize| ActivityInput {
            contact_id: ids[customer].clone(),
            event_type: "note".into(),
            occurred_at: 1700000000,
            followup_category: CATEGORY.into(),
            counts_as_contact: Some(true),
            details:
                r#"{"currency":"USD","items":[{"model":"A","unit_price":"3.2100"},{"model":"B"}]}"#
                    .into(),
            ..Default::default()
        };
        let mut saved = vec![];
        for customer in [0, 1, 0] {
            let Reply::Saved { id } = timeline::save(&pool, None, input(customer), Actor::DESKTOP)
                .await
                .unwrap()
            else {
                panic!()
            };
            saved.push(id);
        }
        sqlx::query("UPDATE activities SET created_at=1700000000")
            .execute(&pool)
            .await
            .unwrap();
        let Reply::Activities { rows, .. } =
            timeline::list(&pool, Some(ids[0].clone()), "", 0, None, None)
                .await
                .unwrap()
        else {
            panic!()
        };
        assert_eq!(rows.len(), 2);
        assert!(rows
            .iter()
            .all(|a| a.counts_as_contact == Some(false) && saved.contains(&a.id)));
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT count(*) FROM activities")
                .fetch_one(&pool)
                .await
                .unwrap(),
            3
        );
        for i in 0..24 {
            sqlx::query("INSERT INTO activities(id,contact_id,event_type,occurred_at,summary,details,source,actor_id,followup_category)
                VALUES (?,?,?,1800000000,'报价沟通','old','manual','fixture',?)")
                .bind(format!("legacy-{i}")).bind(&ids[0]).bind(if i==0 {"email_sent"} else {"note"})
                .bind(if i==1 {CATEGORY} else {"报价沟通"}).execute(&pool).await.unwrap();
        }
        for (customer, expected) in [(0, vec![&saved[2], &saved[0]]), (1, vec![&saved[1]])] {
            let Reply::Activities { rows, has_more } = timeline::list(
                &pool,
                Some(ids[customer].clone()),
                "quote_record",
                0,
                None,
                None,
            )
            .await
            .unwrap() else {
                panic!()
            };
            assert!(!has_more);
            assert_eq!(rows.iter().map(|a| &a.id).collect::<Vec<_>>(), expected);
        }
        let mut correction = input(0);
        correction.details = correction.details.replace("3.2100", "4.50");
        let rev = rows.iter().find(|a| a.id == saved[0]).unwrap().revision;
        timeline::save_guarded(
            &pool,
            Some(saved[0].clone()),
            correction,
            Actor::DESKTOP,
            Some(rev),
        )
        .await
        .unwrap();
        assert!(matches!(
            timeline::save_guarded(
                &pool,
                Some(saved[0].clone()),
                input(0),
                Actor::DESKTOP,
                Some(rev)
            )
            .await,
            Err(Error::Conflict(_))
        ));
        let mut stripped = input(0);
        stripped.followup_category.clear();
        stripped.summary = "ordinary".into();
        assert!(timeline::save_guarded(
            &pool,
            Some(saved[0].clone()),
            stripped,
            Actor::DESKTOP,
            Some(rev + 1)
        )
        .await
        .is_err());
        for bad in [
            "{}".to_owned(),
            input(0).details.replace("3.2100", "-1"),
            "价".repeat(1400),
        ] {
            let mut invalid = input(0);
            invalid.details = bad;
            assert!(timeline::save(&pool, None, invalid, Actor::DESKTOP)
                .await
                .is_err());
        }
        sqlx::query("UPDATE contacts SET archived_at=unixepoch() WHERE id=?")
            .bind(&ids[0])
            .execute(&pool)
            .await
            .unwrap();
        assert!(matches!(
            timeline::save(&pool, None, input(0), Actor::DESKTOP).await,
            Err(Error::ReadOnly)
        ));
        pool.close().await;
    }
}
