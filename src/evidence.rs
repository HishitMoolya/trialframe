//! Retrieval diagnostics and advisory grounding checks. Never include source text in a report.
use crate::{valid_label, Case, Observation};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Passage {
    pub id: String,
    pub text: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Judgment {
    pub model: String,
    pub score: u8,
    pub reason: String,
    pub unsupported_claims: Vec<String>,
}

#[derive(Serialize)]
pub struct Retrieval {
    pub precision: f64,
    pub recall: f64,
    pub reciprocal_rank: f64,
}

#[derive(Serialize)]
pub struct Evidence {
    pub retrieval: Option<Retrieval>,
    pub unmatched_numbers: usize,
    pub judge_score: Option<u8>,
    pub unsupported_claims: usize,
}

impl Evidence {
    pub fn flagged(&self) -> bool {
        self.unmatched_numbers > 0 || self.unsupported_claims > 0
    }
}

// This intentionally checks literal digit sequences only. It cannot verify meaning or units.
fn numbers(s: &str) -> impl Iterator<Item = &str> {
    s.split(|c: char| !c.is_ascii_digit())
        .filter(|s| !s.is_empty())
}

pub fn inspect(case: &Case, obs: &Observation) -> Result<Evidence, String> {
    let mut result = Evidence {
        retrieval: None,
        unmatched_numbers: 0,
        judge_score: None,
        unsupported_claims: 0,
    };
    if let Some(j) = &obs.judge {
        if !valid_label(&j.model)
            || j.score > 4
            || j.reason.trim().is_empty()
            || j.reason.len() > 8000
            || j.unsupported_claims.len() > 20
            || j.unsupported_claims
                .iter()
                .any(|s| s.trim().is_empty() || s.len() > 4000)
        {
            return Err(
                "Invalid judge review. Expected a model, score 0–4, reason and claims.".into(),
            );
        }
        result.judge_score = Some(j.score);
        result.unsupported_claims = j.unsupported_claims.len();
    }
    if case.relevant_ids.is_none() && obs.retrieved.is_none() {
        return Ok(result);
    }
    let (Some(ids), Some(passages)) = (&case.relevant_ids, &obs.retrieved) else {
        return Err("RAG cases require relevant_ids and retrieved for both runs.".into());
    };
    let relevant: HashSet<_> = ids.iter().collect();
    if ids.is_empty() || relevant.len() != ids.len() || ids.iter().any(|id| !valid_label(id)) {
        return Err("Provide distinct, nonempty relevant document IDs.".into());
    }
    let mut retrieved = HashSet::new();
    let mut supported = HashSet::new();
    let mut hits = 0;
    let mut reciprocal_rank = 0.;
    for (i, p) in passages.iter().enumerate() {
        if !valid_label(&p.id) || !retrieved.insert(&p.id) || p.text.trim().is_empty() {
            return Err("Each retrieved passage needs a unique ID and nonempty text.".into());
        }
        supported.extend(numbers(&p.text));
        if relevant.contains(&p.id) {
            if hits == 0 {
                reciprocal_rank = 1. / (i + 1) as f64;
            }
            hits += 1;
        }
    }
    result.retrieval = Some(Retrieval {
        precision: hits as f64 / retrieved.len().max(1) as f64,
        recall: hits as f64 / relevant.len() as f64,
        reciprocal_rank,
    });
    result.unmatched_numbers = numbers(&obs.output)
        .filter(|n| !supported.contains(n))
        .collect::<HashSet<_>>()
        .len();
    Ok(result)
}

#[derive(Serialize, Default)]
pub struct Audit {
    pub rag_cases: usize,
    pub mean_precision: Option<f64>,
    pub mean_recall: Option<f64>,
    pub mrr: Option<f64>,
    pub judged: usize,
    pub mean_score: Option<f64>,
    pub flagged: usize,
}

impl Audit {
    pub fn summarize<'a>(rows: impl Iterator<Item = &'a Evidence>) -> Self {
        let mut audit = Self::default();
        let (mut precision, mut recall, mut rank, mut score) = (0., 0., 0., 0.);
        for item in rows {
            if let Some(r) = &item.retrieval {
                audit.rag_cases += 1;
                precision += r.precision;
                recall += r.recall;
                rank += r.reciprocal_rank;
            }
            if let Some(value) = item.judge_score {
                audit.judged += 1;
                score += f64::from(value);
            }
            audit.flagged += usize::from(item.flagged());
        }
        if audit.rag_cases > 0 {
            let n = audit.rag_cases as f64;
            audit.mean_precision = Some(precision / n);
            audit.mean_recall = Some(recall / n);
            audit.mrr = Some(rank / n);
        }
        if audit.judged > 0 {
            audit.mean_score = Some(score / audit.judged as f64);
        }
        audit
    }
}
