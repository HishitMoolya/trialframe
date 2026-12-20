//! Deterministic reference graders. No external API calls.
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Copy, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Metric {
    Exact,
    Contains,
    Json,
    TokenF1,
    Numeric,
}

fn normalize(text: &str) -> String {
    text.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

fn token_f1(reference: &str, output: &str) -> f64 {
    let mut counts = HashMap::new();
    let mut expected = 0;
    let mut observed = 0;
    let mut matches = 0;
    for word in reference.split_whitespace() {
        *counts.entry(word).or_insert(0usize) += 1;
        expected += 1;
    }
    for word in output.split_whitespace() {
        observed += 1;
        if let Some(count) = counts.get_mut(word) {
            if *count > 0 {
                *count -= 1;
                matches += 1;
            }
        }
    }
    if expected == 0 {
        return 0.0;
    }
    2.0 * matches as f64 / (expected + observed) as f64
}

fn number(value: &str) -> Option<f64> {
    value.trim().parse::<f64>().ok().filter(|x| x.is_finite())
}

pub fn grade(metric: Metric, reference: &str, output: &str, tolerance: f64) -> Result<f64, String> {
    let passed = match metric {
        Metric::Exact => normalize(reference) == normalize(output),
        Metric::Contains => normalize(output).contains(&normalize(reference)),
        Metric::TokenF1 => return Ok(token_f1(&normalize(reference), &normalize(output))),
        Metric::Json => {
            let target: serde_json::Value = serde_json::from_str(reference)
                .map_err(|_| "expected must be a valid JSON string for json grading")?;
            serde_json::from_str::<serde_json::Value>(output).is_ok_and(|v| v == target)
        }
        Metric::Numeric => {
            let target =
                number(reference).ok_or("expected must be a finite number for numeric grading")?;
            number(output).is_some_and(|v| (v - target).abs() <= tolerance)
        }
    };
    Ok(if passed { 1.0 } else { 0.0 })
}

/// Exact two-sided binomial test on discordant pairs, accumulated in log space.
pub fn paired_p(gains: usize, losses: usize) -> f64 {
    let n = gains + losses;
    if n == 0 {
        return 1.0;
    }
    let mut log_term = -(n as f64) * std::f64::consts::LN_2;
    let mut total = log_term.exp();
    for k in 1..=gains.min(losses) {
        log_term += ((n - k + 1) as f64 / k as f64).ln();
        total += log_term.exp();
    }
    (total * 2.0).min(1.0)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn token_overlap_is_a_multiset() {
        assert_eq!(grade(Metric::TokenF1, "a b", "a a", 0.).unwrap(), 0.5);
        assert_eq!(grade(Metric::TokenF1, "a b", "", 0.).unwrap(), 0.);
    }
    #[test]
    fn json_ignores_key_order_but_checks_types() {
        assert_eq!(
            grade(Metric::Json, r#"{"a":1,"b":2}"#, r#"{"b":2, "a":1}"#, 0.).unwrap(),
            1.
        );
        assert_eq!(grade(Metric::Json, "1", r#""1""#, 0.).unwrap(), 0.);
        assert_eq!(grade(Metric::Json, "{}", "not json", 0.).unwrap(), 0.);
        assert!(grade(Metric::Json, "?", "{}", 0.).is_err());
    }
    #[test]
    fn boundary_and_invalid_numbers() {
        assert_eq!(grade(Metric::Numeric, "4", "4.5", 0.5).unwrap(), 1.);
        assert_eq!(grade(Metric::Numeric, "4", "NaN", 0.5).unwrap(), 0.);
        assert!(grade(Metric::Numeric, "inf", "1", 0.).is_err());
    }
    #[test]
    fn literal_matchers() {
        assert_eq!(
            grade(Metric::Exact, "two words", " TWO   Words\n", 0.).unwrap(),
            1.
        );
        assert_eq!(
            grade(Metric::Contains, "RETRY", "Please retry later", 0.).unwrap(),
            1.
        );
    }
    #[test]
    fn exact_paired_probabilities() {
        assert_eq!(paired_p(0, 0), 1.);
        assert!((paired_p(0, 6) - 0.03125).abs() < 1e-12);
        assert!((paired_p(1000, 1000) - 1.).abs() < 1e-9);
        assert_eq!(paired_p(3, 8), paired_p(8, 3));
    }
}
