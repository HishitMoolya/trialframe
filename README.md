# Trialframe

[![Checks](https://github.com/HishitMoolya/trialframe/actions/workflows/checks.yml/badge.svg)](https://github.com/HishitMoolya/trialframe/actions/workflows/checks.yml)

Trialframe compares two AI runs on the same prompts. In the [sample release review](#why-the-demo-blocks-a-release), the candidate passes **54 of 60 checks**, up from 44. One regression still blocks release because the assistant skips an identity check. Inspect the failed case in the browser or run the same Rust scoring engine in CI.

[Open the live dashboard](https://trialframe.onrender.com/) · [Real model replay](https://trialframe.onrender.com/#recorded) · [Live setup](#live-evaluations) · [Scoring](#evaluation-weights) · [Model weights](#model-weights) · [W&B](#weights--biases) · [Input format](#input-format) · [Run locally](#run-locally)

[![Trialframe comparing two versions of a support assistant. The candidate passes 90% of cases but fails a critical check.](docs/dashboard.png)](https://trialframe.onrender.com/)

## Where to start

| Question | Evidence |
| --- | --- |
| Why was the release blocked? | [Synthetic release review](#why-the-demo-blocks-a-release) |
| Can a correct answer contain an unsupported detail? | [Recorded answers](web/replay.json) and [grounding tests](tests/evidence.rs) |
| How do I gate a deployment? | [CLI exit codes](#use-the-release-checks-in-ci) and [passing example](examples/passing.json) |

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

## Evaluation weights

Select **Edit weights** to see how a change affects both runs before applying it. Try *Low latency* and *Quality first* on the same suite. A high weighted score cannot override a failed release gate. The [Rust implementation](src/weights.rs) is shared by the dashboard and CLI.

A suite can include the following optional top-level field. These are the defaults. The four values must be whole percentages adding up to 100.

```json
{
  "weights": { "quality": 60, "latency": 15, "cost": 10, "grounding": 15 }
}
```

| Component | Score out of 100 |
| --- | --- |
| Quality | Percentage of cases passing their reference grader |
| Latency | 100 × P95 budget / (P95 budget + observed P95) |
| Cost | 100 × cost budget / (cost budget + total cost) |
| Grounding | Percentage of comparable cases with no flagged numbers or judge-reported claims |

Cost and latency earn 50 at budget and 100 at zero usage. A positive measurement against a zero budget scores zero. The weighted score is the sum of each active component score times its weight divided by the sum of active weights.

The grounding denominator includes pairs with retrieval evidence or two judge reviews, excluding pairs where only one side was judged. A small denominator is weak evidence. If no pair qualifies, the remaining weights are rescaled. With only grounding enabled and no evidence, the score is unavailable. Compare runs under the same budgets, cases and review coverage. Use **Export report → Download suite with gates** to preserve the chosen weights and thresholds.

## Model weights

Select **Model weights** to inspect a local [safetensors](https://github.com/huggingface/safetensors) checkpoint or shard. The [reader](web/checkpoint.mjs) validates shapes, offsets and payload size. It lists stored element counts, data types and tensor shapes. Search by tensor name to preview values and compute the finite minimum, mean and maximum for the first 4,096 entries of an F16, BF16, F32 or F64 tensor.

Files stay on the device. The viewer reads a header of up to 16 MiB and a bounded sample of the selected tensor. Stored elements can include buffers or partial shards. A preview cannot establish model quality or identify all non-finite values. This tool inspects existing weights. Training, editing weights and loading arbitrary files for inference are outside its scope.

For an installed Ollama model, enter the model ID and click **Read Ollama metadata**. The browser sends only the ID to the loopback server. The metadata includes family, parameter count, file format and quantization. To try this without a local server, expand **Example model sizes** for [two recorded models](web/models.json) from a [real Ollama run](https://github.com/HishitMoolya/trialframe/actions/runs/50594302721).

## Weights & Biases

**Track runs · W&B** keeps up to 20 snapshots in memory until you reload or clear history. **Download W&B metrics** exports numeric summaries, release decisions, gates and weights for the current comparison. Export a previous snapshot from the same panel.

The optional [Python bridge](integrations/log_wandb.py) logs one paired evaluation as one W&B run. It accepts the tracking export, a full evaluation report or a native CLI report. It allows only selected numeric metrics and configuration fields. It excludes case IDs, labels, prompts, raw answers, passages, judge explanations and checkpoint files.

From the repository root with Python 3.11+ in a virtual environment, place the exported file alongside `Cargo.toml` and run the following commands.

```sh
python -m pip install -r integrations/requirements.txt
python integrations/log_wandb.py trialframe-tracking.json --preview
python integrations/log_wandb.py trialframe-tracking.json --name policy-v2
```

The preview prints the payload. The next command writes an offline SDK run under `wandb/`. You can also pipe the Rust CLI directly into the bridge.

```sh
cargo run --locked -- web/replay.json | python integrations/log_wandb.py - --name replay
```

For optional cloud tracking, sign in locally, select your own project and explicitly enable network logging. Review your project visibility before sharing any metrics.

```sh
wandb login
python integrations/log_wandb.py trialframe-tracking.json --online --project trialframe --name policy-v2
```

Use `--entity` for a specific workspace. The SDK handles authentication outside the dashboard. Its normal account and run metadata can accompany online runs. The bridge disables code capture, Git inspection, console capture and system statistics. In W&B, compare `baseline/weighted_score`, `candidate/weighted_score`, `evaluation/delta` and `release_passed` across runs.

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

Imports are processed locally. Model runs require confirmation before sending selected content to an inference endpoint. Model metadata lookups send only a model ID to Ollama. Optional online tracking runs separately through the Python bridge. Reloading clears the comparison. **Export report** offers two downloads. The evaluation report omits prompts, passages, answers, judge reasons and claim text but includes labels, case IDs and scores. The suite export includes original content and current gates so you can reproduce the comparison in CI. Review either file before sharing it.

[GitHub Actions](.github/workflows/checks.yml) runs Rust formatting, Clippy, unit and integration tests, checks native and WebAssembly reports for equality, and exercises the dashboard in Chrome. The [browser tests](tests/browser.py) also check that importing a file makes no network requests.

To reproduce the optional CPU smoke test, install the two Ollama models above, then run `node tests/ollama.mjs` with Node.js 22 or newer. Score the result with `cargo run --locked -- ollama.local.json`. Model versions, output and timings can vary.

To host a copy, build with `sh scripts/build.sh && node tests/wasm.mjs` and publish `dist/` as a static site. The host needs rustup and Node.js at build time.
