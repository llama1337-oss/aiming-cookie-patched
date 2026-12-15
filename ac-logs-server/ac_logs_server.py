#!/usr/bin/env python3
"""Aiming Cookie diagnostic log receiving service (deployed on the Los Angeles machine at /opt/ac-logs).

Listens only on 127.0.0.1:8787; the public entry point is Cloudflare Tunnel (logs.aimingcookie.com).
Zero third-party dependencies (Python 3.12 stdlib); kept resident by the systemd unit ac-logs.service.

Four layers of anti-abuse (completed 2026-09-13, Diandian's call; numbers leave >=100x headroom over real usage):
  1. Idempotent dedup: if the sha256 of identical byte content hits one of the last 1000 entries → return the original ID, no duplicate write to disk;
  2. Per-IP rate limit: sliding window of 10 requests/hour (CF-Connecting-IP); excess gets 429 + Retry-After;
  3. Global daily quota: 200MB per day (Beijing time); excess gets 503, auto-recovers next day; circuit breaker at 1GB total in incoming;
     old packages older than 14 days are auto-cleaned (at startup + once a day);
  4. CF edge rate limiting (a separate layer, configured in the Cloudflare dashboard/API, not in this file).

Environment variables (/opt/ac-logs/ac-logs.env):
  AC_LOGS_TOKEN          Upload token; the client request header X-AC-Token must match (required)
  AC_LOGS_NOTIFY_WEBHOOK Notification hook (reserved, empty by default). When non-empty, POSTs a JSON summary for each package received.
"""

import hashlib
import json
import os
import threading
import time
import urllib.request
import secrets
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

LISTEN = ("127.0.0.1", 8787)
INCOMING_DIR = "/opt/ac-logs/incoming"
MAX_BODY = 10 * 1024 * 1024
RATE_LIMIT = 10
RATE_WINDOW = 3600.0
DAILY_BYTE_CAP = 200 * 1024 * 1024
TOTAL_BYTE_CAP = 1024 * 1024 * 1024
PRUNE_AFTER = 14 * 86400
DEDUP_KEEP = 1000
TOKEN = os.environ.get("AC_LOGS_TOKEN", "")
NOTIFY_WEBHOOK_URL = os.environ.get("AC_LOGS_NOTIFY_WEBHOOK", "")

CORS_HEADERS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-AC-Token",
    "Access-Control-Max-Age": "86400",
}

_lock = threading.Lock()
_ip_hits: dict[str, deque[float]] = {}
_dedup: dict[str, tuple[str, float]] = {}
_daily_bytes = 0
_daily_key = ""


def beijing_day(now: float | None = None) -> str:
    return time.strftime("%Y%m%d", time.gmtime((now or time.time()) + 8 * 3600))


def dir_size(path: str) -> int:
    total = 0
    for name in os.listdir(path):
        try:
            total += os.path.getsize(os.path.join(path, name))
        except OSError:
            pass
    return total


def prune_old() -> None:
    cutoff = time.time() - PRUNE_AFTER
    try:
        for name in os.listdir(INCOMING_DIR):
            full = os.path.join(INCOMING_DIR, name)
            try:
                if os.path.getmtime(full) < cutoff:
                    os.remove(full)
            except OSError:
                pass
    except OSError:
        pass


def prune_loop() -> None:
    while True:
        time.sleep(6 * 3600)
        prune_old()


def rate_limit_hit(ip: str) -> bool:
    """True = this request is rate-limited. Sliding-window counter; stale timestamps outside the window are cleared along the way."""
    now = time.monotonic()
    hits = _ip_hits.setdefault(ip, deque())
    while hits and now - hits[0] >= RATE_WINDOW:
        hits.popleft()
    if len(hits) >= RATE_LIMIT:
        return True
    hits.append(now)
    return False


def notify_async(summary: dict) -> None:
    """Reserved notification hook: if the webhook is set, POST the summary in a thread; failures are only logged and do not affect the upload."""
    if not NOTIFY_WEBHOOK_URL:
        return

    def _post():
        try:
            req = urllib.request.Request(
                NOTIFY_WEBHOOK_URL,
                data=json.dumps(summary, ensure_ascii=False).encode("utf-8"),
                headers={"Content-Type": "application/json"},
            )
            urllib.request.urlopen(req, timeout=5)
        except Exception as exc:
            print(f"[notify] failed: {exc}", flush=True)

    threading.Thread(target=_post, daemon=True).start()


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def _cors(self):
        for key, value in CORS_HEADERS.items():
            self.send_header(key, value)

    def _reply(self, status: int, payload: dict | str, extra_headers=None,
               content_type="application/json"):
        body = payload if isinstance(payload, bytes) else (
            json.dumps(payload, ensure_ascii=False).encode("utf-8")
            if content_type == "application/json" else str(payload).encode("utf-8")
        )
        self.send_response(status)
        self._cors()
        if status >= 400:
            self.close_connection = True
            self.send_header("Connection", "close")
        for key, value in (extra_headers or {}).items():
            self.send_header(key, value)
        self.send_header("Content-Type", f"{content_type}; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        if self.path == "/healthz":
            self._reply(200, "ok", content_type="text/plain")
        else:
            self._reply(404, {"error": "not found"})

    def do_POST(self):
        global _daily_bytes, _daily_key
        if self.path != "/upload":
            self._reply(404, {"error": "not found"})
            return
        if not TOKEN or self.headers.get("X-AC-Token", "") != TOKEN:
            self._reply(403, {"error": "forbidden"})
            return

        ip = self.headers.get("CF-Connecting-IP", "unknown")
        with _lock:
            limited = rate_limit_hit(ip)
        if limited:
            retry_after = 600
            print(f"[ratelimit] ip={ip}", flush=True)
            self._reply(429, {"error": "rate limited", "retry_after": retry_after},
                        extra_headers={"Retry-After": str(retry_after)})
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if length <= 0 or length > MAX_BODY:
            self._reply(413, {"error": "invalid or oversized body"})
            return
        body = self.rfile.read(length)
        digest = hashlib.sha256(body).hexdigest()

        today = beijing_day()
        with _lock:
            if _daily_key != today:
                _daily_key = today
                _daily_bytes = 0
            hit = _dedup.get(digest)
            if hit is not None:
                hit_id = hit[0]
                _dedup[digest] = (hit_id, time.time())
                print(f"[dedup] ip={ip} id={hit_id}", flush=True)
                duplicate = True
            else:
                duplicate = False

        if duplicate:
            self._reply(200, {"id": hit_id, "duplicate": True})
            notify_async({"id": hit_id, "duplicate": True})
            return

        if _daily_bytes + length > DAILY_BYTE_CAP:
            print(f"[quota] daily cap hit ({_daily_bytes} bytes today)", flush=True)
            self._reply(503, {"error": "daily quota exceeded, try tomorrow"})
            return
        if dir_size(INCOMING_DIR) + length > TOTAL_BYTE_CAP:
            print("[quota] total cap hit, needs manual cleanup", flush=True)
            self._reply(503, {"error": "storage full, contact support"})
            return

        try:
            bundle = json.loads(body.decode("utf-8"))
            if not isinstance(bundle, dict) or not ("schemaVersion" in bundle or "schema" in bundle):
                raise ValueError("missing schemaVersion")
            app_version = str(bundle.get("app_version", "unknown"))
        except Exception:
            self._reply(400, {"error": "body must be a capture diagnostics bundle JSON"})
            return

        stem = beijing_day() + "-" + time.strftime("%H%M%S") + "-" + secrets.token_hex(4)
        final_path = os.path.join(INCOMING_DIR, stem + ".json")
        tmp_path = final_path + ".tmp"
        with open(tmp_path, "wb") as fh:
            fh.write(body)
        os.replace(tmp_path, final_path)

        with _lock:
            _daily_bytes += length
            _dedup[digest] = (stem, time.time())
            if len(_dedup) > DEDUP_KEEP:
                for key in sorted(_dedup, key=lambda k: _dedup[k][1])[: len(_dedup) - DEDUP_KEEP]:
                    del _dedup[key]
        os.chmod(final_path, 0o600)
        print(f"[upload] id={stem} bytes={len(body)} app={app_version} ip={ip}", flush=True)
        notify_async({"id": stem, "bytes": len(body), "app_version": app_version})
        self._reply(200, {"id": stem, "bytes": len(body)})

    def log_message(self, fmt, *args):
        pass


def main():
    if not TOKEN:
        raise SystemExit("AC_LOGS_TOKEN is not set")
    os.makedirs(INCOMING_DIR, exist_ok=True)
    global _daily_bytes, _daily_key
    _daily_key = beijing_day()
    prune_old()
    _daily_bytes = 0
    for name in os.listdir(INCOMING_DIR):
        full_path = os.path.join(INCOMING_DIR, name)
        try:
            if beijing_day(os.path.getmtime(full_path)) == _daily_key:
                _daily_bytes += os.path.getsize(full_path)
        except OSError:
            pass
    threading.Thread(target=prune_loop, daemon=True).start()
    server = ThreadingHTTPServer(LISTEN, Handler)
    print(
        f"[ac-logs] listening on {LISTEN[0]}:{LISTEN[1]} "
        f"(rate {RATE_LIMIT}/h/ip, daily {DAILY_BYTE_CAP // (1024 * 1024)}MB, "
        f"start_bytes={_daily_bytes})",
        flush=True,
    )
    server.serve_forever()


if __name__ == "__main__":
    main()
