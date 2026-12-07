import importlib.util
import io
import json
from pathlib import Path
import subprocess
import sys
import unittest
import urllib.error
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("worker", ROOT / "worker" / "index.py")
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)
sample_spec = importlib.util.spec_from_file_location("sample_data", ROOT / "dev" / "sample_data.py")
sample_data = importlib.util.module_from_spec(sample_spec)
sample_spec.loader.exec_module(sample_data)


class WorkerTests(unittest.TestCase):
    def test_email_provider_rejection_records_its_reason(self):
        notification = {"id": "00000000-0000-0000-0000-000000000002",
                        "scan_id": "00000000-0000-0000-0000-000000000001",
                        "claim_token": "00000000-0000-0000-0000-000000000003",
                        "attempts": 1}
        error = urllib.error.HTTPError("https://api.resend.com/emails", 403, "Forbidden", {},
                                       io.BytesIO(b'{"message":"Sending domain is not verified"}'))
        with patch.object(worker, "RESEND_KEY", "test-key"), \
             patch.object(worker, "NOTIFICATION_FROM", "Pigeon Labs <scans@example.org>"), \
             patch.object(worker, "db", side_effect=[[notification], [{"target": "example.org", "status": "completed"}], [{"id": notification["id"]}]]) as database, \
             patch.object(worker, "send_scan_notification", side_effect=error):
            self.assertTrue(worker.process_notification())
        self.assertIn("Sending domain is not verified", database.call_args.args[2]["error"])

    def test_scan_notification_sends_result_link_once_per_request(self):
        notification = {"id": "00000000-0000-0000-0000-000000000002",
                        "scan_id": "00000000-0000-0000-0000-000000000001",
                        "email": "person@example.com"}
        class Response:
            def __enter__(self):
                return self
            def __exit__(self, *_):
                return False
            def read(self):
                return b'{"id":"sent"}'

        with patch.object(worker, "RESEND_KEY", "test-key"), \
             patch.object(worker, "NOTIFICATION_FROM", "Pigeon Labs <scans@pigeonlabs.ai>"), \
             patch.object(worker.urllib.request, "urlopen", return_value=Response()) as urlopen:
            result = worker.send_scan_notification(notification, {"target": "example.com", "status": "completed"})
        request = urlopen.call_args.args[0]
        payload = json.loads(request.data)
        self.assertEqual(result["id"], "sent")
        self.assertEqual(payload["to"], ["person@example.com"])
        self.assertIn("?scan=00000000-0000-0000-0000-000000000001", payload["text"])
        self.assertEqual(request.headers["Idempotency-key"], "scan-notification/00000000-0000-0000-0000-000000000002")
        self.assertEqual(request.headers["User-agent"], "PigeonLabsPQCScanner/1.0")

    def test_cloudflare_rejection_is_identified_without_logging_html(self):
        error = urllib.error.HTTPError("https://api.resend.com/emails", 403, "Forbidden",
                                       {"Content-Type": "text/html"},
                                       io.BytesIO(b"<html>Access denied. error code: 1010</html>"))
        self.assertEqual(worker.notification_http_error(error), "HTTP 403: Cloudflare 1010")

    def test_illustrative_sample_summary(self):
        cbom, stats, hosts = sample_data.sample_input()
        report = worker.summarize(cbom, stats, hosts, hosts)
        self.assertEqual(report["readiness_score"], 0)
        self.assertEqual(report["score"], 0)
        self.assertIsNone(report["security_score"])
        self.assertEqual(report["https"]["count"], 2)
        self.assertEqual(report["https"]["assessed"], 2)
        self.assertEqual(report["score_assessed"], 2)
        self.assertEqual(report["observed_services"], 4)
        self.assertEqual(len(report["ports"]), 5)
        self.assertGreater(len(report["issues"]), 0)
        self.assertEqual(report, json.loads((ROOT / "public" / "sample-report.json").read_text())["report"])

    def test_score_counts_only_assessed_services_and_includes_ssh(self):
        stats = {"scan_info": {"domain": "scan.example.org", "scan_ports": "22,80,443"}}
        tls = {"asset": {"host": "scan.example.org", "port": 443}, "tls_enabled": True,
               "probe_status": "success", "key_exchange": {"pqc_hybrid": True}}
        ssh = {"asset": {"host": "ssh.scan.example.org", "port": 22}, "ssh_banner": "SSH-2.0",
               "probe_status": "success", "key_exchange": {"pqc_safe_count": 1}}
        filtered = {"asset": {"host": "scan.example.org", "port": 22},
                    "probe_status": "filtered", "key_exchange": {"pqc_safe_count": 0}}
        scoring = {"components": {"tls": {"score": 100}, "cert": {"score": 100},
                                  "ssh": {"score": 100}}}
        report = worker.summarize({"assets": [tls, ssh, filtered], "scoring": scoring}, stats,
                                  ["scan.example.org", "ssh.scan.example.org", "missing.scan.example.org"],
                                  ["scan.example.org", "ssh.scan.example.org"])
        self.assertEqual(report["score"], 100)
        self.assertEqual(report["readiness_score"], 100)
        self.assertEqual(report["score_assessed"], 2)
        self.assertEqual(report["ssh"]["pqc_safe"], 1)
        self.assertEqual(report["ports"][0]["observed_hosts"], 1)
        missing = next(host for host in report["hosts"] if host["host"] == "missing.scan.example.org")
        self.assertIsNone(missing["score"])
        self.assertFalse(missing["resolved"])

        no_ssh = worker.summarize({"assets": [tls, filtered], "scoring": scoring}, stats)
        self.assertEqual(no_ssh["score"], 100)
        self.assertEqual(no_ssh["readiness_score"], 100)
        self.assertEqual(no_ssh["score_assessed"], 1)

        classical = worker.summarize({"assets": [{**tls, "key_exchange": {"pqc_hybrid": False}}],
                                      "scoring": scoring}, stats)
        self.assertEqual(classical["readiness_score"], 0)
        unknown_hygiene = worker.summarize({"assets": [tls]}, stats)
        self.assertEqual(unknown_hygiene["readiness_score"], 100)

        partial = worker.summarize({"assets": [tls, {**tls, "asset": {"host": "other.example.org", "port": 443},
                                               "key_exchange": {"pqc_hybrid": False}}]}, stats)
        self.assertEqual(partial["readiness_score"], 50)

        unknown = worker.summarize({"assets": [tls, {**tls, "asset": {"host": "unknown.example.org", "port": 443},
                                               "key_exchange": {}}]}, stats)
        self.assertEqual(unknown["readiness_score"], 100)
        self.assertEqual(unknown["score_assessed"], 1)
        self.assertEqual(unknown["https"]["count"], 2)
        self.assertEqual(unknown["https"]["assessed"], 1)
        unassessed = worker.summarize({"assets": [{**tls, "key_exchange": {}}]}, stats)
        self.assertIsNone(unassessed["readiness_score"])

    def test_unanswered_ports_are_unconfirmed_and_do_not_affect_score(self):
        tls = {"asset": {"host": "example.org", "port": 443}, "tls_enabled": True,
               "probe_status": "success", "key_exchange": {"pqc_hybrid": True}}
        unanswered_ssh = {"asset": {"host": "example.org", "port": 22},
                          "probe_status": "timeout", "key_exchange": {"pqc_safe_count": 0}}
        report = worker.summarize({"assets": [tls, unanswered_ssh]},
                                  {"scan_info": {"domain": "example.org", "scan_ports": "22,443"}},
                                  ["example.org"], ["example.org"], ["example.org:8443"])
        self.assertEqual(report["readiness_score"], 100)
        self.assertEqual(report["score_assessed"], 1)
        self.assertEqual(report["observed_services"], 1)
        self.assertEqual(report["unconfirmed_web"], 1)
        self.assertEqual(report["unconfirmed_ssh"], 1)
        self.assertEqual(report["hosts"][0]["unconfirmed_web"], 1)

    def test_public_dns_filter(self):
        records = '\n'.join([
            json.dumps({"host": "safe.example.org", "a": ["8.8.8.8"]}),
            json.dumps({"host": "private.example.org", "a": ["10.0.0.1"]}),
            json.dumps({"host": "mixed.example.org", "a": ["8.8.8.8", "127.0.0.1"]}),
            json.dumps({"host": "other.example.net", "a": ["8.8.8.8"]}),
            json.dumps({"host": "bad.example.org\nother.example.org", "a": ["8.8.8.8"]})
        ])
        result = subprocess.run([sys.executable, str(ROOT / "worker" / "public_dns.py"), "example.org"],
                                input=records, capture_output=True, text=True, check=True)
        self.assertEqual(result.stdout.strip(), "safe.example.org")

    def test_host_selection_prioritizes_services_and_rejects_other_domains(self):
        names = '\n'.join([f"152-130-1-{n}.tic.va.gov" for n in range(120)] +
                          ["www.va.gov", "api.va.gov", "va.gov", "outside.example.net"])
        result = subprocess.run([sys.executable, str(ROOT / "worker" / "select_hosts.py"), "va.gov", "5"],
                                input=names, capture_output=True, text=True, check=True)
        selected = result.stdout.splitlines()
        self.assertEqual(selected[:3], ["va.gov", "api.va.gov", "www.va.gov"])
        self.assertEqual(len(selected), 5)
        self.assertNotIn("outside.example.net", selected)

    def test_scan_stage_marker(self):
        self.assertEqual(worker.STEP_MARKER.search("\x1b[1;37m[4/6] TLS/Crypto Analysis").group(1), "4")

    def test_expired_claim_cannot_write_result(self):
        row = {"id": "00000000-0000-0000-0000-000000000001",
               "claim_token": "00000000-0000-0000-0000-000000000002"}
        with patch.object(worker, "db", return_value=[]) as database:
            with self.assertRaises(worker.LeaseLost):
                worker.update_scan(row, {"status": "completed"})
        path = database.call_args.args[0]
        self.assertIn("claim_token=eq.", path)
        self.assertIn("status=eq.running", path)
        self.assertEqual(database.call_args.args[3], "return=representation")

    def test_worker_remains_compatible_before_lease_migration(self):
        row = {"id": "00000000-0000-0000-0000-000000000001"}
        with patch.object(worker, "db") as database:
            worker.update_scan(row, {"status": "completed", "claim_token": None, "heartbeat_at": "now"})
        self.assertEqual(database.call_args.args[2], {"status": "completed"})


if __name__ == "__main__":
    unittest.main()
