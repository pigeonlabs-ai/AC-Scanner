"""Print hosts whose DNS answers contain only globally routable IPs."""
import ipaddress
import json
import re
import sys

domain = sys.argv[1].lower()
hosts = set()
for line in sys.stdin:
    try:
        record = json.loads(line)
        addresses = (record.get("a") or []) + (record.get("aaaa") or [])
        if not isinstance(record["host"], str):
            continue
        host = record["host"].lower().rstrip(".")
        in_scope = host == domain or host.endswith("." + domain)
        valid = len(host) <= 253 and all(re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label)
                                               for label in host.split("."))
        if in_scope and valid and addresses and all(ipaddress.ip_address(ip).is_global for ip in addresses):
            hosts.add(host)
    except (ValueError, KeyError, TypeError):
        continue
for host in sorted(hosts):
    print(host)
