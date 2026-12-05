import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("worker", ROOT / "worker" / "index.py")
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)


class WorkerTests(unittest.TestCase):
    def test_sample_cbom_summary(self):
        sample = ROOT / "qubitac.com" / "2026-03-17_17-58-19"
        cbom = json.loads((sample / "cbom" / "crypto-bom.json").read_text())
        stats = json.loads((sample / "reports" / "scan_stats.json").read_text())
        report = worker.summarize(cbom, stats)
        self.assertEqual(report["score"], 0)
        self.assertEqual(report["security_score"], 61)
        self.assertEqual(report["https"]["count"], 2)
        self.assertGreater(len(report["issues"]), 0)

    def test_public_dns_filter(self):
        records = '\n'.join([
            json.dumps({"host": "safe.example.org", "a": ["8.8.8.8"]}),
            json.dumps({"host": "private.example.org", "a": ["10.0.0.1"]}),
            json.dumps({"host": "mixed.example.org", "a": ["8.8.8.8", "127.0.0.1"]})
        ])
        result = subprocess.run([sys.executable, str(ROOT / "worker" / "public_dns.py")],
                                input=records, capture_output=True, text=True, check=True)
        self.assertEqual(result.stdout.strip(), "safe.example.org")


if __name__ == "__main__":
    unittest.main()
