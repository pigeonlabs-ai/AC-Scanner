import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parent.parent


class ParallelTLSTests(unittest.TestCase):
    def test_scan_keeps_results_and_records_timeouts(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            targets = base / "targets.txt"
            scanner = base / "scanner.py"
            output = base / "results.jsonl"
            timeouts = base / "timeouts.txt"
            targets.write_text("first.example.org:443\nslow.example.org:443\nfailed.example.org:443\nlast.example.org:443\n")
            scanner.write_text(
                "import json, pathlib, sys, time\n"
                "host = pathlib.Path(sys.argv[2]).read_text().strip()\n"
                "if host.startswith('slow'): time.sleep(2)\n"
                "if host.startswith('failed'): sys.exit(2)\n"
                "print(json.dumps({'host': host}))\n"
            )
            result = subprocess.run(
                [sys.executable, str(ROOT / "worker" / "parallel_tls.py"), str(targets),
                 str(scanner), str(output), str(timeouts), "1", "4"],
                capture_output=True, text=True, check=True, timeout=8,
            )
            self.assertEqual(json.loads(result.stdout), {"success": 2, "timeout": 1, "failed": 1}, result.stderr)
            found = {json.loads(line)["host"] for line in output.read_text().splitlines()}
            self.assertEqual(found, {"first.example.org:443", "last.example.org:443"})
            self.assertEqual(timeouts.read_text(), "slow.example.org:443\n")


if __name__ == "__main__":
    unittest.main()
