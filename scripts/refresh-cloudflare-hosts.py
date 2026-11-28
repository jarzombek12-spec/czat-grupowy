#!/usr/bin/env python3
"""Pobiera prawdziwe adresy brzegowe Cloudflare (DoH) do pliku w formacie /etc/hosts.

Na tej maszynie systemowe DNS zwraca 198.18.0.1, które nie obsługuje
protokołu tunelu (port 7844). cloudflared trzeba uruchomić z tym plikiem
podmontowanym jako /etc/hosts.
"""
import json, os, sys, urllib.request

def main():
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(
        os.path.dirname(__file__), "..", "run", "hosts.cloudflare"
    )
    proxies = []
    # Lokalny proxy wyjściowy środowiska (jeśli nasłuchuje).
    proxies.append("http://127.0.0.1:8791")
    proxies.append(None)  # połączenie bezpośrednie (przez ewentualny intercept HTTPS)
    names = [
        "region1.v2.argotunnel.com",
        "region2.v2.argotunnel.com",
        "api.cloudflare.com",
    ]
    ips = {}
    last_err = None
    for proxy in proxies:
        try:
            handlers = [urllib.request.ProxyHandler({"https": proxy, "http": proxy})] if proxy else []
            opener = urllib.request.build_opener(*handlers)
            got = {}
            for name in names:
                req = urllib.request.Request(
                    f"https://cloudflare-dns.com/dns-query?name={name}&type=A",
                    headers={"accept": "application/dns-json"},
                )
                with opener.open(req, timeout=10) as r:
                    data = json.load(r)
                found = [a["data"] for a in data.get("Answer", []) if a.get("type") == 1]
                if found:
                    got[name] = found[0]
            ips = got
            if "region1.v2.argotunnel.com" in ips and "region2.v2.argotunnel.com" in ips:
                break
        except Exception as e:
            last_err = e
            continue
    if "region1.v2.argotunnel.com" not in ips or "region2.v2.argotunnel.com" not in ips:
        print(f"DoH nie powiodło się: {last_err}", file=sys.stderr)
        return 2
    os.makedirs(os.path.dirname(os.path.abspath(out)) or ".", exist_ok=True)
    lines = ["127.0.0.1 localhost", "::1 localhost ip6-localhost ip6-loopback"]
    for name in names:
        if name in ips:
            lines.append(f"{ips[name]} {name}")
    with open(out, "w") as f:
        f.write("\n".join(lines) + "\n")
    print("hosts:", ", ".join(f"{k}={v}" for k, v in ips.items()))
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
