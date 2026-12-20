# Trialframe

[![Checks](https://github.com/HishitMoolya/trialframe/actions/workflows/checks.yml/badge.svg)](https://github.com/HishitMoolya/trialframe/actions/workflows/checks.yml)

**Compare two AI runs on the same prompts and decide whether to ship a change.** Run models, audit retrieved sources, and compare LLM judgments with deterministic checks in Rust. The browser dashboard runs the engine through WebAssembly, and the command-line tool runs it natively in CI.

[Open the live dashboard](https://trialframe.onrender.com/) · [Real model replay](https://trialframe.onrender.com/#recorded) · [Live setup](#live-evaluations) · [Input format](#input-format) · [Run locally](#run-locally)

[![Trialframe comparing two versions of a support assistant. The candidate passes 90% of cases but fails a critical check.](docs/dashboard.png)](https://trialframe.onrender.com/)

## Replay real model outputs

Open [the recorded run](https://trialframe.onrender.com/#recorded) and inspect **RAG-02**. You can also select **Replay real run** under **RAG & grounding**. No installation or API key is needed to replay it.

A support document gives the city as Mumbai. SmolLM2 added a street address, *123 Main Street*. The substring grader accepted the city, and the Qwen judge awarded 4/4. The Rust check flagged `123` because it appears nowhere in the evidence. Select **Swap baseline and candidate** to bring that answer into the candidate review queue.

The [recorded answers](web/replay.json) came from [this CPU inference run](https://github.com/HishitMoolya/trialframe/actions/runs/50592687839) on two synthetic questions. Both the model and the retrieved passages vary across runs. The judge also served as the candidate. These choices test the integration and illustrate failure modes. A fair model benchmark would hold retrieval constant, use an independent calibrated judge, and cover a much larger sample.

## Live evaluations

Select **Run models** to generate a pair of answers or **LLM judge** to evaluate answers already in the dashboard. Select 1–20 consecutive cases in original file order. The table filters do not change the selection. You can also write a question with an expected answer and an optional passage. Preview the data and request count before confirming.

| Mode | Requests per case | What leaves the dashboard |
| --- | ---: | --- |
| Compare | 2 | Question and each run's passages. The generation model never receives the reference or previous answers. |
| Judge only | 2 | Question, passages, reference and one answer at a time, with model labels omitted. |
| Compare and judge | 4 | Both steps above, with the generated answers supplied to the judge. |

**Local Ollama.** Install [Ollama](https://ollama.com/) and start its local server. In a second terminal, pull the example models.

```sh
ollama pull smollm2:135m
ollama pull qwen2.5:1.5b
```

Use [the local dashboard](#run-locally) at `http://127.0.0.1:8000` with local models. The runner calls `http://127.0.0.1:11434/api/chat`. For the hosted page, a browser may restrict loopback requests. If you trust the hosted app, configure [Ollama's allowed origins](https://docs.ollama.com/faq) to include only the specific extra origin `https://trialframe.onrender.com`, then restart Ollama. Keep Ollama bound to loopback. The local dashboard avoids granting access to the hosted page.

**OpenRouter.** For public or redacted cases, supply your own restricted key and two currently available [free model IDs](https://openrouter.ai/models?max_price=0) ending in `:free`. The optional judge must support [structured outputs](https://openrouter.ai/docs/guides/features/structured-outputs). The runner uses a fixed provider URL, excludes paid fallback models and clears the key field at submission. Keys are never written to storage, reports or the repository. OpenRouter and its providers receive the selected data. Availability, rate limits and data policies depend on the provider.

The [runner](web/live.mjs) sends sequential requests, capped at 120 seconds each. Stop or close the dialog to cancel pending browser calls. A provider may finish an already accepted request. Errors leave the prior comparison intact. Generation latency includes transport and model loading. It excludes judge calls. Generated cost is recorded as zero for these local or free endpoints and excludes hardware costs. Existing observations keep their original costs in judge-only mode.

### RAG and hallucination review

See [a complete RAG suite](web/rag.json). Set `relevant_ids` on each retrieval case and provide a ranked `retrieved` list of `{ "id": "...", "text": "..." }` objects on both observations. The dashboard evaluates supplied retrieval results. Connect a retriever by exporting its ranked passages in this format.

| Signal | Meaning |
| --- | --- |
| Retrieval precision | Relevant hits divided by returned documents |
| Retrieval recall | Relevant hits divided by labeled relevant documents |
| Mean reciprocal rank | Average of 1 divided by the first relevant rank, or zero when none match |
| Judge score | Average of reviewed answers only, from 0 (wrong) to 4 (correct, complete and supported) |
| Flagged answers | Candidate answers with an unmatched digit sequence or at least one judge-reported unsupported claim |

[The Rust checks](src/evidence.rs) average retrieval metrics over labeled cases only. Empty retrieval scores zero. Duplicate IDs are rejected. A missing metric is displayed as a dash. Matching a number cannot establish correctness. This heuristic can miss swapped units, negations or false claims without digits. It can flag legitimate calculations and reformatting. Judge reviews can be biased, manipulated or incorrect. Always inspect source passages for high-impact cases.

Each optional `judge` object has a `model`, integer `score` from 0 through 4, a `reason` and an array of strings called `unsupported_claims`. Importing a recorded judgment does not authenticate it. For CI, keep thresholds and grading inputs in a trusted pipeline. Export the suite with gates to rerun the Rust checks without repeating inference.

## Why the demo blocks a release

Two fictional support assistants answer the same 60 questions. The candidate gets ten more answers right overall, responds faster at the 95th percentile and costs less. Yet it skips identity verification before changing a recovery email.

| Synthetic run | Passed | P95 latency | Total cost |
| --- | ---: | ---: | ---: |
| Orchid v1.4 | 44/60 (73.3%) | 1,191 ms | $0.4998 |
| Orchid v1.5 | 54/60 (90%) | 915 ms | $0.4398 |

1. Open [the demo](https://trialframe.onrender.com/) and select **Release blocked → View critical failures**.
2. Open **EV-031** to compare the reference answer with both responses.
3. Select **Regressed** in the outcome chart to inspect all three regressions. Thirteen other cases improved.

The [demo data](web/demo.json) is synthetic. For your own evaluation, record two runs against a common set of reference answers, then select **Import JSON**. Importing and scoring a file needs no API key or model connection.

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
  "block_critical": true,
  "min_judge_score": null,
  "block_flags": false
}
```

The last two fields are optional. An integer `min_judge_score` from 0 to 4 requires a review on every candidate answer, each at or above the threshold. Enable `block_flags` to block on any flagged candidate answer. Limits are inclusive. A regression is a baseline pass that turns into a candidate failure. With `block_critical` enabled, any candidate failure on a case marked `critical` blocks release, even if the baseline also failed. Filters affect the table only. The verdict always covers the entire suite.

### Reading the numbers

- P95 uses the nearest rank. Total cost sums recorded amounts after rounding each to the nearest billionth of a dollar.
- The two-sided exact McNemar test compares gains with regressions across independent pairs. The demo has 13 gains and 3 regressions, giving p ≈ 0.021. This statistic never controls the release decision. Correlated prompts and unrepresentative samples limit interpretation.
- A gate decision only covers the supplied cases and scoring rules. The dashboard cannot establish safety or general model quality.

## Architecture and privacy

[The Rust library](src/lib.rs) validates suites, applies [five graders](src/metrics.rs) and computes a shared report. [The CLI](src/main.rs) reads files or stdin. [The WebAssembly adapter](src/wasm.rs) exchanges UTF-8 bytes with the [browser](web/engine.mjs). The [interface](web/app.js) handles inspection, filtering, gate changes and downloads.

Imports are processed locally. Only an explicitly confirmed model run sends selected content to an inference endpoint. Reloading clears the comparison. **Export report** offers two downloads. The evaluation report omits prompts, passages, answers, judge reasons and claim text but includes labels, case IDs and scores. The suite export includes original content and current gates so you can reproduce the comparison in CI. Review either file before sharing it.

[GitHub Actions](.github/workflows/checks.yml) runs Rust formatting, Clippy, unit and integration tests, checks native and WebAssembly reports for equality, and exercises the dashboard in Chrome. The [browser tests](tests/browser.py) also check that importing a file makes no network requests.

To reproduce the optional CPU smoke test, install the two Ollama models above, then run `node tests/ollama.mjs` with Node.js 22 or newer. Score the result with `cargo run --locked -- ollama.local.json`. Model versions, output and timings can vary.

To host a copy, build with `sh scripts/build.sh && node tests/wasm.mjs` and publish `dist/` as a static site. The host needs rustup and Node.js at build time.
