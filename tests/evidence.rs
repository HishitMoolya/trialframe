use serde_json::{json, Value};
use trialframe::{score_json, Report};

fn sample() -> Value {
    serde_json::from_str(include_str!("../web/rag.json")).unwrap()
}

fn evaluate(suite: &Value) -> Result<Report, String> {
    score_json(suite.to_string().as_bytes())
}

#[test]
fn ranking_and_literal_grounding_are_independent_of_exactness() {
    let r = evaluate(&sample()).unwrap();
    assert_eq!(r.baseline.audit.mean_recall, Some(0.5));
    assert_eq!(r.candidate.audit.mean_recall, Some(1.));
    assert_eq!(r.candidate.audit.mrr, Some(0.75));
    assert_eq!(r.candidate.audit.mean_precision, Some(0.75));
    assert_eq!(r.candidate.audit.flagged, 1);
    assert!(r.rows[1].candidate.passed);
    assert_eq!(r.rows[1].candidate.evidence.unmatched_numbers, 1);
    assert!(r.blockers.is_empty());
}

#[test]
fn empty_retrieval_and_duplicate_ids() {
    let mut s = sample();
    s["cases"][0]["candidate"]["retrieved"] = json!([]);
    let r = evaluate(&s).unwrap();
    assert_eq!(r.candidate.audit.flagged, 2);
    assert_eq!(r.candidate.audit.mean_precision, Some(0.25));
    s["cases"][1]["candidate"]["retrieved"][1]["id"] = json!("hours");
    assert!(evaluate(&s).is_err());
}

#[test]
fn incomplete_and_invalid_judgments_cannot_pass_a_required_gate() {
    let mut s = sample();
    s["gates"] = json!({"min_pass_pct":85,"max_p95_ms":1200,"max_cost_usd":1,
        "max_regressions":3,"block_critical":true,"min_judge_score":3,"block_flags":true});
    s["cases"][0]["candidate"]["judge"] = json!({"model":"J","score":2,
        "reason":"private explanation","unsupported_claims":["private claim"]});
    let report = evaluate(&s).unwrap();
    assert_eq!(report.candidate.audit.mean_score, Some(2.));
    assert_eq!(report.candidate.audit.flagged, 2);
    assert_eq!(report.blockers.len(), 3);
    assert!(!serde_json::to_string(&report).unwrap().contains("private"));
    s["cases"][0]["candidate"]["judge"]["score"] = json!(5);
    assert!(evaluate(&s).is_err());
}

#[test]
fn missing_context_is_not_zero_recall() {
    let mut s = sample();
    s["cases"][0]["candidate"]["retrieved"] = Value::Null;
    assert!(evaluate(&s).is_err());
    let plain = score_json(include_bytes!("../examples/passing.json")).unwrap();
    assert!(plain.candidate.audit.mrr.is_none());
    assert!(plain.candidate.audit.mean_score.is_none());
}

#[test]
fn recorded_replay_catches_a_street_number_despite_a_city_match() {
    let report = score_json(include_bytes!("../web/replay.json")).unwrap();
    let row = &report.rows[1];
    assert!(row.baseline.passed);
    assert_eq!(row.baseline.evidence.unmatched_numbers, 1);
    assert_eq!(row.candidate.evidence.unmatched_numbers, 0);
}
