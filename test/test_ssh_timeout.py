import importlib.util
from pathlib import Path
import socket
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("ssh_scanner", ROOT / "ssh_scanner.py")
ssh_scanner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ssh_scanner)


class SSHTimeoutTests(unittest.TestCase):
    def test_unresponsive_port_is_not_reported_closed(self):
        with patch.object(socket, "create_connection", side_effect=socket.timeout):
            self.assertEqual(ssh_scanner.check_port_tcp("example.org", 22, 3), "timeout")

    def test_priority_host_gets_longer_second_attempt(self):
        with patch.object(ssh_scanner, "SSH_PRIORITY_HOSTS", {"example.org"}), \
             patch.object(ssh_scanner, "SSH_CONNECT_TIMEOUT", 3), \
             patch.object(ssh_scanner, "SCAN_TIMEOUT", 10), \
             patch.object(ssh_scanner, "check_port_tcp", side_effect=["timeout", "closed"]) as check:
            result = ssh_scanner.scan_host("example.org", 22)
        self.assertEqual(result["probe_status"], "closed")
        self.assertEqual(check.call_count, 2)
        self.assertEqual(check.call_args.args, ("example.org", 22, 10))

    def test_other_host_stays_unconfirmed_after_short_attempt(self):
        with patch.object(ssh_scanner, "SSH_PRIORITY_HOSTS", {"example.org"}), \
             patch.object(ssh_scanner, "check_port_tcp", return_value="timeout") as check:
            result = ssh_scanner.scan_host("other.example.org", 22)
        self.assertEqual(result["probe_status"], "timeout")
        check.assert_called_once()


if __name__ == "__main__":
    unittest.main()
