"""Probe selected TLS endpoints concurrently within the existing per-host timeout."""

import json
import os
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
import signal
import subprocess
import sys
import tempfile


def probe(target, scanner, timeout):
    with tempfile.TemporaryDirectory(prefix="pqc-tls-") as directory:
        target_file = Path(directory) / "target.txt"
        target_file.write_text(target + "\n")
        process = subprocess.Popen(
            ["python3", scanner, "scan", str(target_file), "/dev/stdout"],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
            start_new_session=True, env={**os.environ, "SCAN_TIMEOUT": str(timeout)},
        )
        try:
            output, error = process.communicate(timeout=timeout)
        except subprocess.TimeoutExpired:
            os.killpg(process.pid, signal.SIGKILL)
            process.communicate()
            return target, 124, "", ""
        return target, process.returncode, output, error


def scan(targets, scanner, output, timeouts, timeout, workers):
    results = {"success": 0, "timeout": 0, "failed": 0}
    with ThreadPoolExecutor(max_workers=workers) as executor, \
            open(output, "w") as out_file, open(timeouts, "w") as timeout_file:
        futures = [executor.submit(probe, target, scanner, timeout) for target in targets]
        for future in as_completed(futures):
            target, code, data, error = future.result()
            if code == 0:
                out_file.write(data)
                out_file.flush()
                results["success"] += 1
            elif code == 124:
                timeout_file.write(target + "\n")
                timeout_file.flush()
                results["timeout"] += 1
            else:
                print(f"TLS probe failed for {target}: {error.strip()[:200]}", file=sys.stderr)
                results["failed"] += 1
    return results


def main():
    if len(sys.argv) != 7:
        raise SystemExit("usage: parallel_tls.py targets scanner output timeouts timeout workers")
    targets_file, scanner, output, timeouts, timeout, workers = sys.argv[1:]
    targets = [line.strip() for line in Path(targets_file).read_text().splitlines() if line.strip()]
    if not targets or not Path(scanner).is_file():
        raise SystemExit("TLS targets or scanner missing")
    timeout = int(timeout)
    workers = max(1, min(int(workers), 16))
    if timeout < 1:
        raise SystemExit("TLS timeout must be positive")
    print(json.dumps(scan(targets, scanner, output, timeouts, timeout, workers)))


if __name__ == "__main__":
    main()
