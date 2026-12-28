use super::*;
use serde_json::{json, Value};

async fn send(pool: &SqlitePool, v: Value) -> Result<Value> {
    let cmd = serde_json::from_value(v).unwrap();
    Ok(serde_json::to_value(execute(pool, cmd, Actor::DESKTOP).await?).unwrap())
}
async fn fetch(pool: &SqlitePool, section: &str) -> Value {
    send(pool, json!({"action":"page","section":section}))
        .await
        .unwrap()
}
#[tokio::test]
async fn human_confirmation_history_and_recovery() {
    let dir = tempfile::tempdir().unwrap();
    let pool = crate::storage::open(dir.path(), dir.path()).await.unwrap();
    sqlx::query("INSERT INTO crm_company_profiles(id,name,details_json) VALUES('co','Fixture','{\"country_region\":\"DE\"}')").execute(&pool).await.unwrap();
    let epoch = fetch(&pool, "companies").await["epoch"].clone();
    let apply = |key: &str, revision: i64, change: Value| json!({"action":"apply","request_id":key,"expected_epoch":epoch,"expected_revision":revision,"change":change});
    let r = apply(
        "research-one",
        1,
        json!({"kind":"research","company_id":"co","observed_at":1234,"source":"catalog","statement":"Brand A","judgment":"","questions":"","facts":{"brand":"A","purchasing":"500","industry":"OEM"},"confirm":true}),
    );
    let receipt = send(&pool, r.clone()).await.unwrap();
    assert_eq!(send(&pool, r.clone()).await.unwrap(), receipt);
    let company = fetch(&pool, "companies").await;
    assert_eq!(company["rows"][0]["fields"]["brand"], "A");
    let mut updated = r.clone();
    updated["request_id"] = json!("research-two");
    updated["change"]["confirm"] = json!(false);
    updated["change"]["observed_at"] = json!(1280);
    updated["change"]["facts"]["brand"] = json!("A and B");
    assert!(matches!(
        send(&pool, updated.clone()).await,
        Err(Error::Conflict(_))
    ));
    updated["expected_revision"] = json!(2);
    let followup = send(&pool, updated).await.unwrap();
    assert_eq!(
        fetch(&pool, "research").await["rows"][0]["state"],
        "conflict"
    );
    let verify = apply(
        "verified-change",
        1,
        json!({"kind":"verify","research_id":followup["id"],"accept":true,"profile_revision":2,"reason":"checked"}),
    );
    send(&pool, verify).await.unwrap();
    assert_eq!(
        fetch(&pool, "companies").await["rows"][0]["fields"]["brand"],
        "A and B"
    );
    let get_batch = apply(
        "historical-fixture",
        0,
        json!({"kind":"batch","mode":"review","title":"target","country":"DE","industry":"OEM","channel":"","strategy":"","executor":"desktop","reason":"review cohort"}),
    );
    let b = send(&pool, get_batch).await.unwrap();
    assert_eq!(b["affected"], 1);
    let m = &fetch(&pool, "members").await["rows"][0];
    let progress = apply(
        "progress-demo",
        1,
        json!({"kind":"progress","member_id":m["id"],"business_version":m["fields"]["business_version"].as_str().unwrap().parse::<i64>().unwrap(),"state":"checked","note":"documented"}),
    );
    send(&pool, progress).await.unwrap();
    let attr = apply(
        "source-manual",
        0,
        json!({"kind":"attribution","company_id":"co","source":"Fair","reason":"checked","previous":""}),
    );
    send(&pool, attr).await.unwrap();
    let changed = apply(
        "source-correction",
        1,
        json!({"kind":"attribution","company_id":"co","source":"Platform","reason":"rechecked","previous":"Fair"}),
    );
    send(&pool, changed).await.unwrap();
    assert_eq!(
        fetch(&pool, "enterprise_sources").await["rows"][0]["detail"],
        "Platform"
    );
    let cap = |name: &str, value: &str| {
        apply(
            name,
            0,
            json!({"kind":"capability","product":"A","condition":"moq","value":value,"scope":"DE","basis":"factory","expires_at":4102444800i64}),
        )
    };
    for (key, value) in [("first-moq", "500"), ("second-moq", "100")] {
        let row = send(&pool, cap(key, value)).await.unwrap();
        send(
            &pool,
            apply(
                &format!("verify-{key}"),
                1,
                json!({"kind":"review","record_id":row["id"],"approve":true,"reason":"confirmed"}),
            ),
        )
        .await
        .unwrap();
    }
    let caps = fetch(&pool, "capabilities").await;
    assert_eq!(caps["rows"][0]["detail"], "100");
    assert_eq!(caps["rows"][1]["state"], "inactive");
    sqlx::query("UPDATE app_change_epoch SET epoch='restored'")
        .execute(&pool)
        .await
        .unwrap();
    assert!(matches!(
        send(&pool, r).await,
        Err(Error::Invalid("opportunity_epoch"))
    ));
    assert!(matches!(
        send(
            &pool,
            json!({"action":"receipt","request_id":"research-one"})
        )
        .await,
        Err(Error::NotFound)
    ));
    pool.close().await;
}
