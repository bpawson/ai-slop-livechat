"""In-memory sliding-window rate limits (single process). Keyed by bucket + IP / email / user."""
from __future__ import annotations

import ipaddress
import threading
import time
from collections import defaultdict, deque

from fastapi import HTTPException, Request

from . import config

# bucket -> (max events, window seconds)
LIMITS = {
    "magic_ip": (5, 600),
    "magic_email": (3, 600),
    "verify_ip": (20, 600),
    "job_create_ip": (20, 3600),
    "job_create_user": (30, 86400),
    "generate_user": (40, 3600),
    "style_write_user": (30, 3600),
    "checkout_user": (10, 600),
    # each audio PUT is decoded by ffmpeg (CPU); a normal job needs n_segments + a few frame batches
    "upload_user": (600, 3600),
    "replay_user": (20, 3600),
}

_hits: dict[tuple[str, str], deque] = defaultdict(deque)
_lock = threading.Lock()
_calls = 0
SWEEP_EVERY = 2000
MAX_WINDOW = 86400

# Peers that may always tell us the client address: a reverse proxy on the same host (Caddy).
_TRUSTED_PEERS = ("127.0.0.1", "::1", "localhost")


def _ip(raw: str | None) -> str | None:
    try:
        return str(ipaddress.ip_address((raw or "").strip()))
    except ValueError:
        return None


def _in_trusted(ip: str, extra: tuple) -> bool:
    if ip in _TRUSTED_PEERS:
        return True
    try:
        addr = ipaddress.ip_address(ip)
    except ValueError:
        return False
    if addr.version == 6 and addr.ipv4_mapped:
        addr = addr.ipv4_mapped
    return addr.is_loopback or any(addr in net for net in extra)


def _peer_is_trusted(host: str | None) -> bool:
    if not host:
        return False
    s = config.get()
    if s.trust_proxy_headers == "railway" and not s.trusted_proxies:
        return True  # the Railway edge is the service's only public ingress; its peer address isn't fixed
    return _in_trusted(host, s.trusted_proxies)


def client_ip(request: Request) -> str:
    """The real client address. Mode = TRUST_PROXY_HEADERS (config._proxy_mode):

    - off: the TCP peer, nothing else.
    - xff (Caddy / nginx): X-Forwarded-For, read right to left, skipping our own proxies (loopback + TRUSTED_PROXIES);
      the first address that isn't one of ours is the client. Only honoured when the TCP peer itself is trusted:
      if the app port were exposed directly, a client could otherwise pick any IP per request and walk around every
      per-IP limit. Caddy *replaces* any client-sent X-Forwarded-For, so its single entry is the client.
    - railway: X-Real-IP, which Railway's edge sets to the connecting client's address on every request (clients
      can't set it). Railway's X-Forwarded-For handling is undocumented, so it is ignored. With TRUSTED_PROXIES set,
      the TCP peer must also be inside one of those ranges.
    (When uvicorn runs with --proxy-headers it may already have rewritten request.client; that peer isn't trusted,
    so it is used as-is.)
    """
    peer = request.client.host if request.client else None
    s = config.get()
    mode = s.trust_proxy_headers
    if mode == "off" or not _peer_is_trusted(peer):
        return peer or "unknown"
    if mode == "railway":
        return _ip(request.headers.get("x-real-ip")) or peer or "unknown"
    hops = [h for h in request.headers.get("x-forwarded-for", "").split(",") if h.strip()]
    for hop in reversed(hops):
        ip = _ip(hop)
        if ip is None:
            break  # garbage in the chain: stop trusting it
        if not _in_trusted(ip, s.trusted_proxies):
            return ip
    return peer or "unknown"


def ip_key(ip: str) -> str:
    """Rate-limit key for an address: IPv6 is grouped by /64 (one subscriber usually owns a whole /64,
    so per-address limits would be free to dodge)."""
    try:
        addr = ipaddress.ip_address(ip)
    except ValueError:
        return ip
    if addr.version == 6:
        if addr.ipv4_mapped:
            return str(addr.ipv4_mapped)
        return str(ipaddress.ip_network(f"{addr}/64", strict=False))
    return str(addr)


def _sweep(t: float) -> None:
    for key in [k for k, q in _hits.items() if not q or q[-1] <= t - LIMITS.get(k[0], (0, MAX_WINDOW))[1]]:
        del _hits[key]


def hit(bucket: str, key: str) -> None:
    """Record one event; raise 429 if the bucket is full."""
    global _calls
    limit, window = LIMITS[bucket]
    t = time.monotonic()
    with _lock:
        _calls += 1
        if _calls % SWEEP_EVERY == 0:  # forget idle keys so unique IPs / emails can't grow memory forever
            _sweep(t)
        q = _hits[(bucket, key)]
        while q and q[0] <= t - window:
            q.popleft()
        if len(q) >= limit:
            retry = int(q[0] + window - t) + 1
            raise HTTPException(429, "Too many requests, slow down.", headers={"Retry-After": str(retry)})
        q.append(t)


def hit_ip(bucket: str, request: Request, suffix: str = "") -> str:
    """hit() keyed on the caller's address (IPv6 /64). Returns the plain client IP."""
    ip = client_ip(request)
    hit(bucket, ip_key(ip) + suffix)
    return ip


def reset() -> None:
    global _calls
    with _lock:
        _hits.clear()
        _calls = 0
