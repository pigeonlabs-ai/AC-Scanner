"""Poll Supabase for queued scans and run the original AC Scanner outside Vercel."""
import json
import os
from pathlib import Path
import ipaddress
import re
import queue
import shutil
import signal
import socket
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone

ROOT = Path(__file__).resolve().parent.parent
DB_URL = os.environ.get("SUPABASE_URL", "").rstrip("/")
DB_KEY = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
RESEND_KEY = os.environ.get("RESEND_API_KEY", "")
NOTIFICATION_FROM = os.environ.get("SCAN_NOTIFICATION_FROM", "")
TIMEOUT = int(os.environ.get("SCAN_TIMEOUT_MS", "600000")) / 1000
STEPS = ("Validating target", "Discovering hosts", "Resolving DNS", "Checking web services",
         "Checking TLS cryptography", "Checking SSH cryptography", "Preparing report")
STEP_MARKER = re.compile(r"\[([1-6])/6\]")


class LeaseLost(Exception):
    """Another worker owns this scan attempt."""


def db(path, method="GET", payload=None, prefer=None):
    headers = {"apikey": DB_KEY, "Authorization": f"Bearer {DB_KEY}", "Content-Type": "application/json"}
    if prefer:
        headers["Prefer"] = prefer
    body = None if payload is None else json.dumps(payload).encode()
    request = urllib.request.Request(f"{DB_URL}/rest/v1/{path}", data=body, method=method, headers=headers)
    with urllib.request.urlopen(request, timeout=20) as response:
        raw = response.read()
        return json.loads(raw) if raw else None


def scan_path(row):
    path = f"scans?id=eq.{row['id']}"
    if row.get("claim_token"):
        path += f"&status=eq.running&claim_token=eq.{row['claim_token']}"
    return path


def update_scan(row, payload):
    if row.get("claim_token"):
        result = db(scan_path(row) + "&select=id", "PATCH", payload, "return=representation")
        if not result:
            raise LeaseLost(f"Scan {row['id']} claim expired")
    else:
        legacy_payload = {key: value for key, value in payload.items()
                          if key not in ("claim_token", "heartbeat_at")}
        db(scan_path(row), "PATCH", legacy_payload)


def save_progress(row, step):
    try:
        update_scan(row, {"heartbeat_at": time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()),
                          "progress": {
            "step": step, "total": 6, "label": STEPS[step],
            "updated_at": time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())}})
    except LeaseLost:
        raise
    except Exception as error:
        print(f"scan {row['id']} progress update failed: {error}", flush=True)


def summarize(cbom, stats, discovered_hosts=None, resolved_hosts=None, unconfirmed_web=None):
    assets = cbom.get("assets") or []
    https = [a for a in assets if a.get("tls_enabled") and not a.get("ssh_banner")]
    ssh = [a for a in assets if a.get("ssh_banner") or a.get("ssh_version")]
    assessed_https = [a for a in https if any(isinstance((a.get("key_exchange") or {}).get(key), bool)
                     for key in ("pqc_safe", "pqc_hybrid"))]
    assessed_ssh = [a for a in ssh if isinstance((a.get("key_exchange") or {}).get("pqc_safe_count"), int)]
    hybrid = [a for a in assessed_https if (a.get("key_exchange") or {}).get("pqc_safe") or (a.get("key_exchange") or {}).get("pqc_hybrid")]
    safe_ssh = [a for a in assessed_ssh if (a.get("key_exchange") or {}).get("pqc_safe_count", 0) > 0]
    assessed = len(assessed_https) + len(assessed_ssh)
    safe = len(hybrid) + len(safe_ssh)
    components = (cbom.get("scoring") or {}).get("components") or {}
    readiness = round(safe / assessed * 100) if assessed else None
    discovered = set(discovered_hosts or [])
    resolved = set(resolved_hosts or [])
    discovered.update((a.get("asset") or {}).get("host") or a.get("_host") for a in assets)
    discovered.discard(None)
    target = (stats.get("scan_info") or {}).get("domain")
    if target:
        discovered.add(target)
    if resolved_hosts is None:
        resolved = set(discovered)
    by_host = {}
    unconfirmed_by_host = {}
    for endpoint in unconfirmed_web or []:
        host, separator, port = endpoint.rpartition(":")
        if separator and port.isdigit():
            unconfirmed_by_host[host] = unconfirmed_by_host.get(host, 0) + 1
    for host in discovered:
        records = [a for a in assets if ((a.get("asset") or {}).get("host") or a.get("_host")) == host]
        crypto = [a for a in records if a in assessed_https or a in assessed_ssh]
        pqc = sum(a in hybrid or a in safe_ssh for a in crypto)
        by_host[host] = {
            "host": host,
            "resolved": host in resolved,
            "services": len(records),
            "assessed": len(crypto),
            "pqc_safe": pqc,
            "score": round(pqc / len(crypto) * 100) if crypto else None,
        }
        if unconfirmed_web is not None:
            by_host[host]["unconfirmed_web"] = unconfirmed_by_host.get(host, 0)
    hosts = [by_host[host] for host in sorted(by_host, key=lambda h: (h != target, h))]
    scan_ports = (stats.get("scan_info") or {}).get("scan_ports", "")
    ports = []
    for token in str(scan_ports).split(","):
        if not token.strip().isdigit():
            continue
        port = int(token.strip())
        if not 1 <= port <= 65535 or any(item["port"] == port for item in ports):
            continue
        records = [a for a in assets if int((a.get("asset") or {}).get("port") or a.get("_port") or 0) == port]
        observed = {((a.get("asset") or {}).get("host") or a.get("_host")) for a in records
                    if a.get("probe_status") not in ("filtered", "closed", "timeout", "error", "unreachable", "no_ssh_banner")}
        observed.discard(None)
        ports.append({"port": port, "protocol": "SSH" if port in (22, 2222) else "WEB",
                      "resolved_hosts": len(resolved), "observed_hosts": len(observed),
                      "assessed_hosts": len({((a.get("asset") or {}).get("host") or a.get("_host")) for a in records if a in assessed_https or a in assessed_ssh})})
    ports.sort(key=lambda item: item["port"])
    issues = []
    for a in assessed_https:
        host = (a.get("asset") or {}).get("host") or a.get("_host")
        if not ((a.get("key_exchange") or {}).get("pqc_safe") or (a.get("key_exchange") or {}).get("pqc_hybrid")):
            issues.append({"title": "Classical TLS key exchange", "detail": f"{host} has no observed hybrid PQC key exchange."})
    for a in https:
        host = (a.get("asset") or {}).get("host") or a.get("_host")
        cert = a.get("certificate") or {}
        if cert.get("has_issues"):
            issues.append({"title": "Certificate needs attention", "detail": f"{host} has a certificate issue."})
    if assessed_ssh and not safe_ssh:
        issues.append({"title": "SSH migration opportunity", "detail": "No observed SSH endpoint uses PQC-safe key exchange."})
    if not assets:
        issues.append({"title": "No services observed", "detail": "The scanner could not assess exposed services for this target."})
    report = {
        "readiness_score": readiness,
        "score": readiness,
        "score_safe": safe,
        "score_assessed": assessed,
        "security_score": (cbom.get("scoring") or {}).get("health_score") if https or ssh else None,
        "https": {"count": len(https), "assessed": len(assessed_https), "hybrid": len(hybrid), "score": components.get("tls", {}).get("score")},
        "ssh": {"count": len(ssh), "assessed": len(assessed_ssh), "pqc_safe": len(safe_ssh), "score": components.get("ssh", {}).get("score")},
        "certificates": {"score": components.get("cert", {}).get("score")},
        "assets": len(assets),
        "observed_services": sum(port["observed_hosts"] for port in ports),
        "subdomains": (stats.get("statistics") or {}).get("subdomains", 0),
        "hosts": hosts,
        "ports": ports,
        "issues": issues[:8],
        "method": "Observed public PQC key exchange score: assessed HTTPS and SSH endpoints with PQC safe key exchange divided by all assessed HTTPS and SSH endpoints. Classical TLS and certificate health earn no PQC credit. Unassessed services, digital signatures, and private systems are outside the score.",
        "generated_at": cbom.get("generated_at")
    }
    if unconfirmed_web is not None:
        report["unconfirmed_web"] = len(unconfirmed_web)
        report["unconfirmed_ssh"] = sum(
            a.get("probe_status") == "timeout" and
            int((a.get("asset") or {}).get("port") or a.get("_port") or 0) in (22, 2222)
            for a in assets)
    return report


def validate_target(target):
    if not re.fullmatch(r"[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?", target) or "." not in target:
        raise ValueError("Invalid scan target")
    addresses = socket.getaddrinfo(target, None, type=socket.SOCK_STREAM)
    if not addresses or any(not ipaddress.ip_address(item[4][0]).is_global for item in addresses):
        raise ValueError("Target does not resolve exclusively to public addresses")


def run_scan(row):
    target = row["target"]
    save_progress(row, 0)
    validate_target(target)
    with tempfile.TemporaryDirectory(prefix="pqc-scan-") as directory:
        work = Path(directory)
        for name in ("scan.sh", "openssl_scanner.py", "ssh_scanner.py", "pqc_cbom.py",
                     "public_dns.py", "parallel_tls.py", "select_hosts.py"):
            source = ROOT / "worker" / name if name in ("public_dns.py", "parallel_tls.py", "select_hosts.py") else ROOT / name
            shutil.copy2(source, work / name)
        command = ["bash", str(work / "scan.sh"), target, "--web", "--ssh"]
        child_env = {key: value for key, value in os.environ.items() if not key.startswith("SUPABASE_")}
        env = {**child_env, "PUBLIC_ONLY": "1", "MAX_HOSTS": "100", "SKIP_VERSION_CHECK": "1",
               "SCRIPT_DIR": str(work), "SUBFINDER_TIMEOUT": "120", "PARALLEL_TLS_WORKERS": "12",
               "SSH_SCAN_WORKERS": "12", "SSH_CONNECT_TIMEOUT": "3",
               "SSH_PRIORITY_HOSTS": f"{target},www.{target}", "HTTPX_TIMEOUT": "3",
               "HTTPX_PRIORITY_TIMEOUT": "10"}
        stage_started = time.monotonic()
        process = subprocess.Popen(command, cwd=work, env=env, stdout=subprocess.PIPE,
                                   stderr=subprocess.STDOUT, start_new_session=True, text=True, errors="replace")
        stages = queue.Queue()
        tail = []

        def read_output():
            for line in process.stdout:
                tail.append(line)
                if len(tail) > 80:
                    del tail[:40]
                marker = STEP_MARKER.search(line)
                if marker:
                    stages.put((int(marker.group(1)), time.monotonic()))

        reader = threading.Thread(target=read_output, daemon=True)
        reader.start()
        deadline = time.monotonic() + TIMEOUT
        step = 0
        stage_seconds = {}
        last_update = time.monotonic()
        try:
            while process.poll() is None or not stages.empty():
                if time.monotonic() >= deadline:
                    raise subprocess.TimeoutExpired(command, TIMEOUT)
                try:
                    next_step, next_started = stages.get(timeout=1)
                except queue.Empty:
                    next_step, next_started = step, None
                if next_step > step or time.monotonic() - last_update >= 15:
                    if next_step > step and next_started is not None:
                        stage_seconds[STEPS[step]] = round(next_started - stage_started, 1)
                        stage_started = next_started
                    step = max(step, next_step)
                    save_progress(row, step)
                    last_update = time.monotonic()
            reader.join(timeout=2)
            stage_seconds[STEPS[step]] = round(time.monotonic() - stage_started, 1)
        except LeaseLost:
            os.killpg(process.pid, signal.SIGKILL)
            process.wait()
            raise
        except subprocess.TimeoutExpired:
            os.killpg(process.pid, signal.SIGKILL)
            process.wait()
            print(f"scan {row['id']} timed out tail={''.join(tail)[-1200:]}", flush=True)
            raise RuntimeError("Scan exceeded its time limit")
        print(f"scan {row['id']} exit={process.returncode} tail={''.join(tail)[-1000:]}", flush=True)
        if process.returncode:
            raise RuntimeError("Scanner failed; check worker logs")
        candidates = list((work / target).glob("*/cbom/crypto-bom.json"))
        if not candidates:
            raise RuntimeError("Scanner produced no CBOM")
        cbom_path = max(candidates, key=lambda p: p.stat().st_mtime)
        cbom = json.loads(cbom_path.read_text())
        stats_path = cbom_path.parent.parent / "reports" / "scan_stats.json"
        stats = json.loads(stats_path.read_text()) if stats_path.exists() else {}
        stats["stage_seconds"] = stage_seconds
        print(f"scan {row['id']} stage_seconds={json.dumps(stage_seconds)}", flush=True)
        output_dir = cbom_path.parent.parent
        discovered_path = output_dir / "raw" / "subdomains.txt"
        resolved_path = output_dir / "live" / "domains.txt"
        unconfirmed_path = output_dir / "services" / "http_unconfirmed.txt"
        discovered_hosts = discovered_path.read_text().splitlines() if discovered_path.exists() else []
        resolved_hosts = resolved_path.read_text().splitlines() if resolved_path.exists() else []
        unconfirmed_web = unconfirmed_path.read_text().splitlines() if unconfirmed_path.exists() else []
        return summarize(cbom, stats, discovered_hosts, resolved_hosts, unconfirmed_web), cbom, stats


def send_scan_notification(notification, scan):
    link = f"https://pqc.pigeonlabs.ai/?scan={notification['scan_id']}"
    completed = scan["status"] == "completed"
    subject = (f"Your scan for {scan['target']} is ready" if completed
               else f"Your scan for {scan['target']} could not finish")
    message = (f"Your Pigeon Labs scan for {scan['target']} is ready.\n\nView your results: {link}\n\n"
               if completed else
               f"Your Pigeon Labs scan for {scan['target']} could not finish.\n\nView the status and try again: {link}\n\n")
    message += "You received this email because someone requested an update for this scan."
    payload = json.dumps({"from": NOTIFICATION_FROM, "to": [notification["email"]],
                          "subject": subject, "text": message}).encode()
    request = urllib.request.Request(
        "https://api.resend.com/emails", data=payload, method="POST",
        headers={"Authorization": f"Bearer {RESEND_KEY}", "Content-Type": "application/json",
                 "User-Agent": "PigeonLabsPQCScanner/1.0", "Accept": "application/json",
                 "Idempotency-Key": f"scan-notification/{notification['id']}"})
    with urllib.request.urlopen(request, timeout=15) as response:
        return json.loads(response.read())


def notification_http_error(error):
    try:
        body = error.read(2048).decode("utf-8", errors="replace")
    except OSError:
        body = ""
    try:
        message = json.loads(body).get("message", "")
    except (ValueError, AttributeError):
        message = ""
    if message:
        return f"HTTP {error.code}: {str(message)[:300]}"
    cloudflare_code = re.search(r"error code:\s*(1\d{3})", body, re.IGNORECASE)
    if cloudflare_code:
        return f"HTTP {error.code}: Cloudflare {cloudflare_code.group(1)}"
    content_type = error.headers.get("Content-Type", "unknown") if error.headers else "unknown"
    return f"HTTP {error.code}: non-JSON response ({content_type[:60]})"


def process_notification():
    if not RESEND_KEY or not NOTIFICATION_FROM:
        return False
    rows = db("rpc/claim_scan_notification", "POST", {}) or []
    if not rows:
        return False
    notification = rows[0]
    path = (f"scan_notifications?id=eq.{notification['id']}&status=eq.sending"
            f"&claim_token=eq.{notification['claim_token']}&select=id")
    try:
        scans = db(f"scans?id=eq.{notification['scan_id']}&select=target,status") or []
        if not scans or scans[0]["status"] not in ("completed", "failed"):
            raise RuntimeError("Scan is not ready for notification")
        sent = send_scan_notification(notification, scans[0])
        if not sent.get("id"):
            raise RuntimeError("Email provider did not confirm delivery request")
        result = db(path, "PATCH", {"status": "sent", "claim_token": None,
                    "sent_at": datetime.now(timezone.utc).isoformat(), "error": None},
                    "return=representation")
        if not result:
            print(f"notification {notification['id']} claim expired after send", flush=True)
        else:
            print(f"notification {notification['id']} accepted by email provider", flush=True)
    except Exception as error:
        if isinstance(error, urllib.error.HTTPError):
            detail = notification_http_error(error)
        else:
            detail = str(error)[:300]
        print(f"notification {notification['id']} failed: {detail}", flush=True)
        attempts = notification["attempts"]
        retry_at = datetime.now(timezone.utc) + timedelta(minutes=2 ** attempts)
        try:
            db(path, "PATCH", {"status": "failed" if attempts >= 3 else "pending",
                "claim_token": None, "next_attempt_at": retry_at.isoformat(),
                "error": detail[:300]}, "return=representation")
        except Exception as save_error:
            print(f"notification {notification['id']} state update failed: {save_error}", flush=True)
    return True


def main():
    if not DB_URL or not DB_KEY:
        raise SystemExit("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY")
    if not RESEND_KEY or not NOTIFICATION_FROM:
        print("Scan email notifications are disabled until RESEND_API_KEY and SCAN_NOTIFICATION_FROM are set", flush=True)
    while True:
        try:
            if process_notification():
                continue
            rows = db("rpc/claim_scan", "POST", {}) or []
            if not rows:
                time.sleep(5)
                continue
            row = rows[0]
            print(f"scan {row['id']} started target={row['target']}", flush=True)
            try:
                report, cbom, stats = run_scan(row)
                update_scan(row, {"status": "completed", "claim_token": None, "report": report,
                    "raw_cbom": cbom, "raw_stats": stats,
                    "finished_at": time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())})
            except LeaseLost as error:
                print(f"scan {row['id']} abandoned: {error}", flush=True)
            except Exception as error:
                print(f"scan {row['id']} failed: {error}", flush=True)
                try:
                    update_scan(row, {"status": "failed", "claim_token": None,
                        "error": str(error)[:300],
                        "finished_at": time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())})
                except LeaseLost:
                    print(f"scan {row['id']} failure ignored after claim expired", flush=True)
        except Exception as error:
            print(f"worker error: {error}", flush=True)
            time.sleep(10)


if __name__ == "__main__":
    main()
