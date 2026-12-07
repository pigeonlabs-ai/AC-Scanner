"""Select in scope host candidates before public service checks."""
import re
import sys

domain = sys.argv[1].lower()
limit = int(sys.argv[2])
names = {domain}
for line in sys.stdin:
    host = line.strip().lower().rstrip(".")
    if host != domain and not host.endswith("." + domain):
        continue
    if len(host) > 253 or any(not re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label)
                             for label in host.split(".")):
        continue
    names.add(host)

preferred = {"www", "app", "api", "auth", "login", "portal", "sso", "mail", "vpn", "ssh"}


def rank(host):
    if host == domain:
        return (-1, 0, host)
    labels = host[:-(len(domain) + 1)].split(".")
    return (0 if labels[0] in preferred else 1, len(labels), host)


for host in sorted(names, key=rank)[:limit]:
    print(host)
