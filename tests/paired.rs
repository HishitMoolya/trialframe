use serde_json::{json, Value};
use trialframe::{score_json, Report};

fn suite() -> Value {
    json!({"name":"Test","baseline":"A","candidate":"B","cases":[
        {"id":"1","category":"QA","prompt":"2 + 2","expected":"4","metric":"numeric","critical":true,
        "baseline":{"output":"4","latency_ms":120,"cost_usd":0.1},"candidate":{"output":"3","latency_ms":100,"cost_usd":0.2}},
        {"id":"2","category":"QA","prompt":"3 + 3","expected":"6","metric":"numeric",
        "baseline":{"output":"4","latency_ms":150,"cost_usd":0.2},"candidate":{"output":"6","latency_ms":98,"cost_usd":0.1}}
    ]})
}

fn score(value: &Value) -> Result<Report, String> {
    score_json(value.to_string().as_bytes())
}

#[test]
fn tied_averages_can_mask_a_critical_regression() {
    let report = score(&suite()).unwrap();
    assert_eq!(report.gains, 1);
    assert_eq!(report.regressions, 1);
    assert_eq!(report.baseline.pass_pct, report.candidate.pass_pct);
    assert_eq!(report.categories["QA"].total, 2);
    assert_eq!(report.candidate.total_usd, 0.3);
    assert!(report.blockers.contains(&"Critical case failed"));
}
#[test]
fn duplicate_ids_and_missing_pairs_are_invalid() {
    let mut input = suite();
    input["cases"][0]["id"] = json!("2");
    assert!(score(&input).err().unwrap().contains("Duplicate"));
    input["cases"][0]["candidate"] = Value::Null;
    assert!(score(&input).is_err());
}
#[test]
fn invalid_thresholds_and_costs_are_rejected() {
    let mut input = suite();
    input["cases"][0]["threshold"] = json!(0.7);
    assert!(score(&input).is_err());
    input["cases"][0]["threshold"] = Value::Null;
    input["cases"][0]["candidate"]["cost_usd"] = json!(-0.1);
    assert!(score(&input).is_err());
}
#[test]
fn inclusive_gates() {
    let mut input = suite();
    input["gates"] = json!({"min_pass_pct":50,"max_cost_usd":0.3,"max_p95_ms":100,
                            "max_regressions":1,"block_critical":false});
    assert!(score(&input).unwrap().blockers.is_empty());
    input["gates"] = json!({"min_pass_pct":51,"max_cost_usd":0.29,"max_p95_ms":99,
                            "max_regressions":0,"block_critical":true});
    assert_eq!(score(&input).unwrap().blockers.len(), 5);
}
#[test]
fn nearest_rank_p95() {
    let mut input = suite();
    input["cases"] = Value::Array(
        (1..=20)
            .map(|i| {
                let mut row = suite()["cases"][0].clone();
                row["id"] = json!(i.to_string());
                row["candidate"]["latency_ms"] = json!(i);
                row
            })
            .collect(),
    );
    assert_eq!(score(&input).unwrap().candidate.p95_ms, 19);
}
#[test]
fn input_limits() {
    let mut input = suite();
    input["cases"] = json!([]);
    assert!(score(&input).is_err());
    assert!(score_json(&vec![0; trialframe::MAX_BYTES + 1]).is_err());
}
