"""Print hosts whose DNS answers contain only globally routable IPs."""
import ipaddress
import json
import sys

hosts = set()
for line in sys.stdin:
    try:
        record = json.loads(line)
        addresses = (record.get("a") or []) + (record.get("aaaa") or [])
        if addresses and all(ipaddress.ip_address(ip).is_global for ip in addresses):
            hosts.add(record["host"])
    except (ValueError, KeyError, TypeError):
        continue
for host in sorted(hosts):
    print(host)
