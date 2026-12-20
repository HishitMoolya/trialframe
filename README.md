# Trialframe

[![Checks](https://github.com/HishitMoolya/trialframe/actions/workflows/checks.yml/badge.svg)](https://github.com/HishitMoolya/trialframe/actions/workflows/checks.yml)

**Compare two AI runs on the same prompts and decide whether to ship a change.** Trialframe scores recorded outputs in Rust. The browser dashboard runs the engine through WebAssembly, and the command-line tool runs it natively in CI.

[Open the live dashboard](https://trialframe.onrender.com/) · [Try a small suite](examples/passing.json) · [Input format](#input-format) · [Run locally](#run-locally)

[![Trialframe comparing two versions of a support assistant. The candidate passes 90% of cases but fails a critical check.](docs/dashboard.png)](https://trialframe.onrender.com/)

## Why the demo blocks a release

Two fictional support assistants answer the same 60 questions. The candidate gets ten more answers right overall, responds faster at the 95th percentile and costs less. Yet it skips identity verification before changing a recovery email.

| Synthetic run | Passed | P95 latency | Total cost |
| --- | ---: | ---: | ---: |
| Orchid v1.4 | 44/60 (73.3%) | 1,191 ms | $0.4998 |
| Orchid v1.5 | 54/60 (90%) | 915 ms | $0.4398 |

1. Open [the demo](https://trialframe.onrender.com/) and select **Release blocked → View critical failures**.
2. Open **EV-031** to compare the reference answer with both responses.
3. Select **Regressed** in the outcome chart to inspect all three regressions. Thirteen other cases improved.

The [demo data](web/demo.json) is synthetic. For your own evaluation, record two runs against a common set of reference answers, then select **Import JSON**. Trialframe makes no model calls and needs no API keys.

## Run locally

Install stable Rust with Cargo and rustup. For the browser build, use a POSIX shell and a local HTTP server.

```sh
git clone https://github.com/HishitMoolya/trialframe.git
cd trialframe
cargo test --locked
cargo run --locked -- web/demo.json > report.json
sh scripts/build.sh
python3 -m http.server 8000 --directory dist --bind 127.0.0.1
```

Open [localhost on port 8000](http://127.0.0.1:8000). The build script installs the WebAssembly target, compiles the Rust library and copies the static assets to `dist/`.

### Use the release checks in CI

```sh
cargo build --release --locked
./target/release/trialframe examples/passing.json --check
./target/release/trialframe - --check < web/demo.json > report.json
```

The last command deliberately exits with **2**. The CLI writes a JSON report to stdout for every valid suite, including blocked releases. Exit **0** means scoring succeeded and any requested checks passed. Exit **1** indicates invalid input, usage or an I/O failure. Omit `--check` to score a suite without failing the build on a blocked release.

## Input format

Save this [minimal example](examples/passing.json) as UTF-8 JSON. Each case pairs one prompt and reference with two recorded observations. The ceiling is 5 MiB and 5,000 cases per file.

```json
{
  "name": "Order support",
  "baseline": "router-v1",
  "candidate": "router-v2",
  "cases": [
    {
      "id": "billing-01",
      "category": "Intent routing",
      "prompt": "I was charged twice for the same order.",
      "metric": "exact",
      "expected": "duplicate_charge",
      "critical": true,
      "baseline": { "output": "refund", "latency_ms": 340, "cost_usd": 0.003 },
      "candidate": { "output": "duplicate_charge", "latency_ms": 290, "cost_usd": 0.002 }
    }
  ]
}
```

Use distinct run names and unique case IDs. Names, IDs and categories must be trimmed, nonempty labels of up to 120 bytes. Supply `expected` and both `output` values as strings, even for numbers and JSON. Latencies are whole nonnegative milliseconds. Per-case cost is in USD from 0 to 1,000,000. Unknown fields are rejected.

| Metric | Pass condition |
| --- | --- |
| `exact` | Text matches after lowercasing and collapsing whitespace. |
| `contains` | The normalized output contains the normalized reference. |
| `json` | Parsed JSON values match. Object key order is ignored, array order and types matter. |
| `numeric` | Both values are finite numbers within an absolute `tolerance` of each other. Default 0. |
| `token_f1` | Word overlap F1 meets `threshold` in (0, 1]. Default 0.8. Repeated tokens count, punctuation stays attached. |

A malformed numeric or JSON reference invalidates the suite. A malformed model answer fails its case. Text overlap can miss negation and valid paraphrases. Review critical answers manually and use structured outputs for policy decisions where possible.

### Release gates

To override the defaults, include a complete top-level `gates` object. The default values are shown below.

```json
{
  "min_pass_pct": 85,
  "max_p95_ms": 1200,
  "max_cost_usd": 1,
  "max_regressions": 3,
  "block_critical": true
}
```

Limits are inclusive. A regression is a baseline pass that turns into a candidate failure. With `block_critical` enabled, any candidate failure on a case marked `critical` blocks release, even if the baseline also failed. Filters affect the table only. The verdict always covers the entire suite.

### Reading the numbers

- P95 uses the nearest rank. Total cost sums recorded amounts after rounding each to the nearest billionth of a dollar.
- The two-sided exact McNemar test compares gains with regressions across independent pairs. The demo has 13 gains and 3 regressions, giving p ≈ 0.021. This statistic never controls the release decision. Correlated prompts and unrepresentative samples limit interpretation.
- A gate decision only covers the supplied cases and scoring rules. The dashboard cannot establish safety or general model quality.

## Architecture and privacy

[The Rust library](src/lib.rs) validates suites, applies [five graders](src/metrics.rs) and computes a shared report. [The CLI](src/main.rs) reads files or stdin. [The WebAssembly adapter](src/wasm.rs) exchanges UTF-8 bytes with the [browser](web/engine.mjs). The [interface](web/app.js) handles inspection, filtering, gate changes and downloads.

Imported files stay in browser memory. Reloading clears the comparison. **Export report** offers two downloads. The evaluation report omits prompts and answers but includes labels, case IDs and scores. The suite export includes original content and current gates so you can reproduce the comparison in CI. Review either file before sharing it.

[GitHub Actions](.github/workflows/checks.yml) runs Rust formatting, Clippy, unit and integration tests, checks native and WebAssembly reports for equality, and exercises the dashboard in Chrome. The [browser tests](tests/browser.py) also check that importing a file makes no network requests.

To host a copy, build with `sh scripts/build.sh && node tests/wasm.mjs` and publish `dist/` as a static site. The host needs rustup and Node.js at build time.
