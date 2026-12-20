//! Independent utility scores. A high score never overrides a release blocker.
use crate::{Gates, Row, Summary};
use serde::{Deserialize, Serialize};

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Weights {
    pub quality: u8,
    pub latency: u8,
    pub cost: u8,
    pub grounding: u8,
}

impl Default for Weights {
    fn default() -> Self {
        Self {
            quality: 60,
            latency: 15,
            cost: 10,
            grounding: 15,
        }
    }
}

#[derive(Serialize)]
pub struct Utility {
    pub quality: f64,
    pub latency: f64,
    pub cost: f64,
    pub grounding: Option<f64>,
    pub score: Option<f64>,
}

#[derive(Serialize)]
pub struct Comparison {
    pub eligible: usize,
    pub active_weight: u16,
    pub baseline: Utility,
    pub candidate: Utility,
}

// Fifty at budget. Zero spend or latency earns full credit even with a zero budget.
fn efficiency(value: f64, budget: f64) -> f64 {
    if value == 0. {
        100.
    } else {
        100. * (budget / (budget + value))
    }
}

pub fn compare(
    weights: &Weights,
    gates: &Gates,
    rows: &[Row],
    baseline: &Summary,
    candidate: &Summary,
) -> Result<Comparison, String> {
    let w = weights;
    let main = u16::from(w.quality) + u16::from(w.latency) + u16::from(w.cost);
    if main + u16::from(w.grounding) != 100 {
        return Err("Evaluation weights must sum to 100.".into());
    }
    let (mut eligible, mut clean_a, mut clean_b) = (0usize, 0usize, 0usize);
    for row in rows {
        let a = &row.baseline.evidence;
        let b = &row.candidate.evidence;
        // Compare only pairs with the same available checks.
        if a.judge_score.is_some() != b.judge_score.is_some()
            || (a.retrieval.is_none() && a.judge_score.is_none())
        {
            continue;
        }
        eligible += 1;
        clean_a += usize::from(!a.flagged());
        clean_b += usize::from(!b.flagged());
    }
    let active_weight = if eligible == 0 { main } else { 100 };
    let utility = |run: &Summary, clean: usize| {
        let quality = run.pass_pct;
        let latency = efficiency(run.p95_ms.into(), gates.max_p95_ms.into());
        let cost = efficiency(run.total_usd, gates.max_cost_usd);
        let grounding = (eligible > 0).then(|| 100. * clean as f64 / eligible as f64);
        let sum = quality * f64::from(w.quality)
            + latency * f64::from(w.latency)
            + cost * f64::from(w.cost)
            + grounding.unwrap_or_default() * f64::from(w.grounding);
        Utility {
            quality,
            latency,
            cost,
            grounding,
            score: (active_weight > 0).then(|| sum / f64::from(active_weight)),
        }
    };
    Ok(Comparison {
        eligible,
        active_weight,
        baseline: utility(baseline, clean_a),
        candidate: utility(candidate, clean_b),
    })
}
