//! One scorer for the native command line and the browser.
pub mod evidence;
mod metrics;
#[cfg(target_arch = "wasm32")]
mod wasm;
pub mod weights;

pub use metrics::Metric;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};

pub const MAX_BYTES: usize = 5 * 1024 * 1024;
pub const MAX_CASES: usize = 5000;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Dataset {
    pub name: String,
    pub baseline: String,
    pub candidate: String,
    pub cases: Vec<Case>,
    #[serde(default)]
    pub weights: weights::Weights,
    #[serde(default)]
    pub gates: Gates,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Gates {
    pub min_pass_pct: f64,
    pub max_p95_ms: u32,
    pub max_cost_usd: f64,
    pub max_regressions: usize,
    pub block_critical: bool,
    #[serde(default)]
    pub min_judge_score: Option<u8>,
    #[serde(default)]
    pub block_flags: bool,
}

impl Default for Gates {
    fn default() -> Self {
        Self {
            min_pass_pct: 85.,
            max_p95_ms: 1200,
            max_cost_usd: 1.,
            max_regressions: 3,
            block_critical: true,
            min_judge_score: None,
            block_flags: false,
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Case {
    pub id: String,
    pub category: String,
    pub prompt: String,
    pub metric: Metric,
    pub expected: String,
    pub baseline: Observation,
    pub candidate: Observation,
    #[serde(default)]
    pub critical: bool,
    #[serde(default)]
    pub threshold: Option<f64>,
    #[serde(default)]
    pub tolerance: Option<f64>,
    pub relevant_ids: Option<Vec<String>>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Observation {
    pub output: String,
    pub retrieved: Option<Vec<evidence::Passage>>,
    pub judge: Option<evidence::Judgment>,
    pub latency_ms: u32,
    pub cost_usd: f64,
}

#[derive(Serialize)]
pub struct Verdict {
    pub evidence: evidence::Evidence,
    pub score: f64,
    pub passed: bool,
}

#[derive(Serialize)]
pub struct Row {
    pub id: String,
    pub baseline: Verdict,
    pub candidate: Verdict,
    pub change: &'static str,
    pub threshold: f64,
}

#[derive(Serialize, Default)]
pub struct Slice {
    pub total: usize,
    pub baseline_passed: usize,
    pub candidate_passed: usize,
}

#[derive(Serialize)]
pub struct Summary {
    pub audit: evidence::Audit,
    pub passed: usize,
    pub pass_pct: f64,
    pub p95_ms: u32,
    pub total_usd: f64,
}

#[derive(Serialize)]
pub struct Report {
    pub weights: weights::Weights,
    pub weighted: weights::Comparison,
    pub total: usize,
    pub baseline: Summary,
    pub candidate: Summary,
    pub gains: usize,
    pub regressions: usize,
    pub critical_failures: usize,
    pub mcnemar_p: f64,
    pub categories: BTreeMap<String, Slice>,
    pub gates: Gates,
    pub blockers: Vec<&'static str>,
    pub rows: Vec<Row>,
}

fn valid_label(s: &str) -> bool {
    !s.trim().is_empty() && s.len() <= 120 && s.trim() == s && !s.chars().any(char::is_control)
}

fn verdict(case: &Case, obs: &Observation, threshold: f64) -> Result<Verdict, String> {
    if !(0.0..=1_000_000.).contains(&obs.cost_usd) {
        return Err("cost_usd must be between 0 and 1000000".to_string());
    }
    let score = metrics::grade(
        case.metric,
        &case.expected,
        &obs.output,
        case.tolerance.unwrap_or(0.),
    )?;
    Ok(Verdict {
        evidence: evidence::inspect(case, obs)?,
        score,
        passed: score >= threshold,
    })
}

fn summarize(data: &Dataset, rows: &[Row], candidate: bool) -> Summary {
    let mut latency = Vec::with_capacity(rows.len());
    let mut passed = 0;
    let mut cost = 0u64;
    for (case, row) in data.cases.iter().zip(rows) {
        let (obs, verdict) = if candidate {
            (&case.candidate, &row.candidate)
        } else {
            (&case.baseline, &row.baseline)
        };
        passed += usize::from(verdict.passed);
        latency.push(obs.latency_ms);
        cost += (obs.cost_usd * 1e9).round() as u64;
    }
    latency.sort_unstable();
    let audit = evidence::Audit::summarize(rows.iter().map(|row| {
        if candidate {
            &row.candidate.evidence
        } else {
            &row.baseline.evidence
        }
    }));
    Summary {
        audit,
        passed,
        pass_pct: 100.0 * passed as f64 / rows.len() as f64,
        p95_ms: latency[(95 * rows.len()).div_ceil(100) - 1],
        total_usd: cost as f64 / 1e9,
    }
}

pub fn evaluate(data: &Dataset) -> Result<Report, String> {
    if data.cases.is_empty() || data.cases.len() > MAX_CASES {
        return Err(format!("Provide between 1 and {MAX_CASES} paired cases."));
    }
    if ![&data.name, &data.baseline, &data.candidate]
        .iter()
        .all(|s| valid_label(s))
        || data.baseline == data.candidate
    {
        return Err("Provide a suite name and distinct run names (1–120 bytes, trimmed).".into());
    }
    let g = &data.gates;
    if !(0.0..=100.).contains(&g.min_pass_pct) || !g.max_cost_usd.is_finite() || g.max_cost_usd < 0.
    {
        return Err("Invalid pass rate or cost limit.".into());
    }
    if g.min_judge_score.is_some_and(|n| n > 4) {
        return Err("Minimum judge score must be 0–4.".into());
    }
    let mut ids = HashSet::new();
    let mut categories = BTreeMap::<String, Slice>::new();
    let mut rows = Vec::new();
    let (mut gains, mut regressions, mut critical_failures) = (0, 0, 0);
    for (n, c) in data.cases.iter().enumerate() {
        if !valid_label(&c.id)
            || !valid_label(&c.category)
            || c.prompt.trim().is_empty()
            || c.expected.trim().is_empty()
        {
            return Err(format!("Case {} needs id, category, prompt and expected. Labels must be trimmed and at most 120 bytes.",n+1));
        }
        if !ids.insert(&c.id) {
            return Err(format!("Duplicate case ID: {}", c.id));
        }
        if c.tolerance.is_some() && !matches!(c.metric, Metric::Numeric)
            || c.tolerance.is_some_and(|n| !n.is_finite() || n < 0.)
        {
            return Err(format!(
                "{}: tolerance requires numeric grading and a nonnegative value",
                c.id
            ));
        }
        let threshold = c
            .threshold
            .unwrap_or(if matches!(c.metric, Metric::TokenF1) {
                0.8
            } else {
                1.
            });
        if !(threshold > 0. && threshold <= 1.)
            || (c.threshold.is_some() && !matches!(c.metric, Metric::TokenF1))
        {
            return Err(format!(
                "{}: threshold is for token_f1 only and must be in (0,1]",
                c.id
            ));
        }
        let baseline =
            verdict(c, &c.baseline, threshold).map_err(|e| format!("{} baseline: {e}", c.id))?;
        let candidate =
            verdict(c, &c.candidate, threshold).map_err(|e| format!("{} candidate: {e}", c.id))?;
        let change = match (baseline.passed, candidate.passed) {
            (true, false) => {
                regressions += 1;
                "regression"
            }
            (false, true) => {
                gains += 1;
                "improved"
            }
            (true, true) => "stable_pass",
            _ => "stable_fail",
        };
        if c.critical && !candidate.passed {
            critical_failures += 1;
        }
        let slice = categories.entry(c.category.clone()).or_default();
        slice.total += 1;
        slice.baseline_passed += usize::from(baseline.passed);
        slice.candidate_passed += usize::from(candidate.passed);
        rows.push(Row {
            id: c.id.clone(),
            baseline,
            candidate,
            change,
            threshold,
        });
    }
    let baseline = summarize(data, &rows, false);
    let candidate = summarize(data, &rows, true);
    let mut blockers = Vec::new();
    if candidate.pass_pct < g.min_pass_pct {
        blockers.push("Pass rate below floor");
    }
    if candidate.p95_ms > g.max_p95_ms {
        blockers.push("P95 latency over budget");
    }
    if candidate.total_usd > g.max_cost_usd {
        blockers.push("Cost over budget");
    }
    if regressions > g.max_regressions {
        blockers.push("Too many regressions");
    }
    if g.block_critical && critical_failures > 0 {
        blockers.push("Critical case failed");
    }
    if let Some(min) = g.min_judge_score {
        if candidate.audit.judged != rows.len() {
            blockers.push("Incomplete judge coverage");
        }
        if rows.iter().any(|r| {
            r.candidate
                .evidence
                .judge_score
                .is_some_and(|score| score < min)
        }) {
            blockers.push("Judge score below floor");
        }
    }
    if g.block_flags && candidate.audit.flagged > 0 {
        blockers.push("Review flagged answers");
    }
    Ok(Report {
        weights: data.weights.clone(),
        weighted: weights::compare(&data.weights, g, &rows, &baseline, &candidate)?,
        total: rows.len(),
        baseline,
        candidate,
        gains,
        regressions,
        critical_failures,
        mcnemar_p: metrics::paired_p(gains, regressions),
        categories,
        gates: g.clone(),
        blockers,
        rows,
    })
}

pub fn score_json(bytes: &[u8]) -> Result<Report, String> {
    if bytes.len() > MAX_BYTES {
        return Err("File exceeds 5 MiB.".into());
    }
    let dataset = serde_json::from_slice(bytes).map_err(|e| e.to_string())?;
    evaluate(&dataset)
}
