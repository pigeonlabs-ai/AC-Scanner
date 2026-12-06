"""Illustrative UI data. These records are not measurements of Google."""


def sample_input():
    hosts = ["google.com", "www.google.com"]
    assets = []
    for host in hosts:
        assets.append({
            "asset": {"host": host, "port": 443},
            "tls_enabled": True,
            "probe_status": "success",
            "key_exchange": {"pqc_safe": False, "pqc_hybrid": False},
            "certificate": {"has_issues": False},
        })
        assets.append({
            "asset": {"host": host, "port": 80},
            "tls_enabled": False,
            "probe_status": "redirect",
        })
    cbom = {"assets": assets, "scoring": {"components": {
        "tls": {"score": 100}, "cert": {"score": 100}, "ssh": {"score": None},
    }}}
    stats = {"scan_info": {"domain": "google.com", "scan_ports": "80,443,8080,8443,9443"},
             "statistics": {"subdomains": len(hosts)}}
    return cbom, stats, hosts
