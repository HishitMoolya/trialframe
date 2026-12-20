"""Log one paired evaluation to Weights & Biases without forwarding example content."""
import argparse
import json
import math
import os
import sys
from pathlib import Path


def number(value, name):
    if type(value) not in (float, int) or not math.isfinite(value):
        raise ValueError(f"Missing or invalid numeric field {name}")
    return value


def payload(report):
    """Copy only known numeric summaries. Never send source text or arbitrary labels."""
    if not isinstance(report, dict) or "weighted" not in report:
        raise ValueError("Export a current Trialframe evaluation report first.")
    metrics = {k: number(report[k], k) for k in (
        "total", "regressions", "gains", "critical_failures", "mcnemar_p"
    )}
    if not isinstance(report["blockers"], list):
        raise ValueError("Expected an array of release blockers.")
    metrics["release_passed"] = int(not report["blockers"])
    weighted = report["weighted"]
    for key in ("eligible", "active_weight"):
        metrics[f"evaluation/{key}"] = number(weighted[key], key)
    for side in ("baseline", "candidate"):
        run = report[side]
        for key in ("passed", "pass_pct", "p95_ms", "total_usd"):
            metrics[f"{side}/{key}"] = number(run[key], key)
        for key in ("mean_precision", "mean_recall", "mrr", "judged", "mean_score",
                    "flagged", "rag_cases"):
            if run["audit"][key] is not None:
                metrics[f"{side}/{key}"] = number(run["audit"][key], key)
        if weighted[side]["score"] is not None:
            metrics[f"{side}/weighted_score"] = number(weighted[side]["score"], "score")
    if "candidate/weighted_score" in metrics and "baseline/weighted_score" in metrics:
        metrics["evaluation/delta"] = metrics["candidate/weighted_score"] - metrics["baseline/weighted_score"]
    config = {f"weight_{k}": number(report["weights"][k], k)
              for k in ("quality", "latency", "cost", "grounding")}
    for key in ("min_pass_pct", "max_p95_ms", "max_cost_usd", "max_regressions", "min_judge_score"):
        if report["gates"][key] is not None:
            config[key] = number(report["gates"][key], key)
    for key in ("block_critical", "block_flags"):
        if type(report["gates"][key]) is not bool:
            raise ValueError(f"Invalid gate {key}")
        config[key] = report["gates"][key]
    if type(report.get("synthetic")) is bool:
        config["synthetic"] = report["synthetic"]
    return config, metrics


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("report", help="Trialframe report JSON or - for stdin")
    parser.add_argument("--project", default="trialframe")
    parser.add_argument("--entity")
    parser.add_argument("--name", help="Optional explicit run name")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--online", action="store_true", help="Send metrics to W&B using your own login")
    mode.add_argument("--preview", action="store_true", help="Print the allowlisted payload only")
    args = parser.parse_args()
    try:
        data = sys.stdin.read() if args.report == "-" else Path(args.report).read_text(encoding="utf-8")
        config, metrics = payload(json.loads(data))
    except (OSError, KeyError, ValueError, TypeError, OverflowError) as error:
        parser.error(f"Invalid evaluation report. {error}")
    if args.preview:
        print(json.dumps({"config": config, "metrics": metrics}, indent=2))
        return
    if not args.online:
        os.environ["WANDB_MODE"] = "offline"
    try:
        import wandb
    except ImportError:
        parser.error("Install the optional SDK with python -m pip install -r integrations/requirements.txt")
    settings = wandb.Settings(disable_git=True, disable_code=True, console="off",
                              x_disable_stats=True, x_disable_meta=True)
    with wandb.init(project=args.project, entity=args.entity, name=args.name, config=config,
                    job_type="evaluation", mode="online" if args.online else "offline",
                    save_code=False, settings=settings) as run:
        run.log(metrics)
        print("W&B run", run.id, "online" if args.online else "offline")


if __name__ == "__main__":
    main()
