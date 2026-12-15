# ac-logs-worker · AC diagnostics bundle intake (Cloudflare Worker + R2 + D1)

The intake endpoint for `logs.aimingcookie.com`. **Replaces `ac_logs_server.py` on the Los Angeles machine as of 2026-09-13**
(signed off by Diandian: log uploads don't need to occupy the server — the "CF rate limit" he was worried about is actually a quota specific to KV, 1000 writes/day;
this usage goes through R2 [1 million writes/month] + Worker [100,000 requests/day], with usage under 0.1%).

```
AC desktop "Upload diagnostics bundle"
  → POST https://logs.aimingcookie.com/upload (header X-AC-Token)
  → CF edge rate-limiting rule (20 requests/10 seconds/IP, free tier)
  → Worker ac-logs: token → 10MB → schema validation → D1 dedup (hash) → 10 per hour per IP → 200MB/day
  → R2 bucket ac-logs (bundles/<date>/<id>.json, auto-deleted by 14-day lifecycle) + D1 ledger uploads table
```

## Retrieving bundles / troubleshooting

```bash
# List recent bundles (newest first)
npx wrangler r2 object get ac-logs/bundles/<date>/<id>.json --file <id>.json
# Or the dashboard: R2 → ac-logs → bundles/<date>/
# Ledger (who, when, how large, which version, IP):
npx wrangler d1 execute ac-logs --command "SELECT * FROM uploads ORDER BY created_at DESC LIMIT 20"
# Worker live logs: dashboard Workers → ac-logs → Logs
```

Users reporting issues only need to provide the ID; ID format `YYYYMMDD-HHMMSS-<hash8>` (Beijing time).

## Client contract (do not break)

- `POST /upload`, header `X-AC-Token`, body = diagnostics bundle JSON (**camelCase keys**; validates that `schemaVersion` exists, reads `appVersion` — the 0913 real-machine acceptance test caught two versions with wrong field names: neither schema nor schema_version is correct)
- Success `200 {"id":"...","bytes":n}`; duplicate `200 {"id":"original ID","duplicate":true}`
- Rate limited `429` (Retry-After); daily quota `503`; wrong token `403`; invalid bundle body `400`; oversized `413`
- Client implementation: `webapp/frontend/lib/desktop.ts` `uploadDesktopCaptureDiagnostics`

## Operations

- Deploy: `npx wrangler deploy` (wrangler.toml is ready; token is in the dashboard/`wrangler secret put AC_LOGS_TOKEN`)
- Change rate limit: zone aimingcookie.com → rate-limiting rules (20 requests/10s/IP block)
- Rollback: the server version (`../ac-logs-server/`) is kept as a retired backup; see internal docs for rollback steps.
