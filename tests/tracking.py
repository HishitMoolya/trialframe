"""Exercise the optional SDK in offline mode with no provider credentials."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile

script = Path("integrations/log_wandb.py").resolve()
report = json.loads(Path(sys.argv[1]).read_text())
report["candidate_name"] = "private text"
report["rows"][0]["id"] = "private text"
report["weights"]["unused"] = "private text"
source = json.dumps(report)
cmd = [sys.executable, str(script), "-"]
preview = subprocess.check_output(cmd + ["--preview"], input=source, text=True)
assert "private text" not in preview
assert json.loads(preview)["metrics"]["candidate/weighted_score"] == report["weighted"]["candidate"]["score"]
with tempfile.TemporaryDirectory() as folder:
    subprocess.run(cmd, input=source, text=True, cwd=folder, check=True, timeout=90)
    files = list(Path(folder).glob("wandb/offline-run-*/*.wandb"))
    assert len(files) == 1 and files[0].stat().st_size > 0
    assert b"private text" not in files[0].read_bytes()
report["candidate"]["pass_pct"] = "private text"
assert subprocess.run(cmd + ["--preview"], input=json.dumps(report), text=True, capture_output=True).returncode != 0
