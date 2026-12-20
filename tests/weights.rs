use serde_json::{json, Value};
use trialframe::score_json;

fn demo() -> Value {
    serde_json::from_str(include_str!("../web/demo.json")).unwrap()
}

#[test]
fn perfect_quality_weight_preserves_blockers() {
    let mut suite = demo();
    suite["weights"] = json!({"quality":100,"latency":0,"cost":0,"grounding":0});
    let report = score_json(suite.to_string().as_bytes()).unwrap();
    assert_eq!(report.weighted.candidate.score, Some(90.));
    assert_eq!(report.weighted.eligible, 10);
    assert!(report.blockers.contains(&"Critical case failed"));
}

#[test]
fn missing_grounding_is_never_counted_as_perfect() {
    let mut suite = demo();
    suite["cases"].as_array_mut().unwrap().truncate(1);
    let report = score_json(suite.to_string().as_bytes()).unwrap();
    assert_eq!(report.weighted.active_weight, 85);
    suite["weights"] = json!({"quality":0,"latency":0,"cost":0,"grounding":100});
    let report = score_json(suite.to_string().as_bytes()).unwrap();
    assert!(report.weighted.candidate.score.is_none());
}

#[test]
fn zero_budgets_and_invalid_weights() {
    let mut suite = demo();
    suite["gates"] = json!({"min_pass_pct":80,"max_p95_ms":0,"max_cost_usd":0,
        "max_regressions":3,"block_critical":true});
    suite["weights"] = json!({"quality":0,"latency":25,"cost":75,"grounding":0});
    let report = score_json(suite.to_string().as_bytes()).unwrap();
    assert_eq!(report.weighted.baseline.score, Some(0.));
    suite["weights"]["cost"] = json!(74);
    assert!(score_json(suite.to_string().as_bytes()).is_err());
}

#[test]
fn only_matched_review_coverage_counts() {
    let mut suite = demo();
    let review = json!({"score":4,"reason":"ok","model":"J","unsupported_claims":[]});
    suite["cases"][0]["candidate"]["judge"] = review.clone();
    suite["cases"][1]["baseline"]["judge"] = review.clone();
    suite["cases"][1]["candidate"]["judge"] = review;
    let report = score_json(suite.to_string().as_bytes()).unwrap();
    assert_eq!(report.weighted.eligible, 11);
}
