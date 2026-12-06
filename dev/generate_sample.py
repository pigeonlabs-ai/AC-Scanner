"""Regenerate the clearly illustrative website report."""
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from dev.sample_data import sample_input
from worker.index import summarize

cbom, stats, hosts = sample_input()
report = summarize(cbom, stats, hosts, hosts)
payload = {"target": "google.com", "report": report, "sample": True, "illustrative": True}
(ROOT / "public" / "sample-report.json").write_text(json.dumps(payload, indent=2) + "\n")
