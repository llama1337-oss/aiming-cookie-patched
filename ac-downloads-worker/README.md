# ac-downloads-worker · AC Download Count Statistics (Cloudflare Worker in front + R2 + D1)

Front-end counter for `dl.aimingcookie.com`. **Went live 2026-09-18**: before this, the installer was served directly from the R2 custom domain with no counting anywhere in the chain,
so historical download counts cannot be backfilled (CF free plan zone analytics are empty + R2 has no per-object counts + the landing page has no analytics; all confirmed by actual testing).
Diandian signed off: do real server-side counting (option ②) first; app-side first-launch install-count reporting (option ③) will be wired in after the account system goes live.

```
User / updater GET https://dl.aimingcookie.com/<file>
  → zone route dl.aimingcookie.com/* (Worker in front, ahead of origin and edge cache)
  → Worker ac-downloads: streams from R2 bucket aiming-cookie-downloads (supports Range resumable downloads)
  → logs one row in D1 database ac-downloads.download_events (GET is logged, HEAD is not; a logging failure does not affect the download)
```

## Counting Criteria

| kind | Meaning | Counts as a "download"? |
|---|---|---|
| `installer` | `*-setup.exe` installer | ✅ Yes |
| `update_check` | `latest.json` update-check polling | ❌ Counted separately |
| `sig` | `.sig` signature files (updater companion) | ❌ Counted separately |
| `other` | Other objects | ❌ Counted separately |

- Resumable/segmented downloads log one row per segment (`has_range=1`); **primary criterion = `has_range=0`**.
- The version number is parsed from the filename (compatible with both historical namings `Aiming.Cookie_0.1.10` and `Aiming_Cookie_1.2.2`).
- Country (`request.cf.country`) and the first 200 characters of the UA are also stored, to help filter out crawlers/scripts.

## Queries

```bash
# Totals per kind (primary criterion)
npx wrangler d1 execute ac-downloads --remote --command \
  "SELECT kind, COUNT(*) n FROM download_events WHERE has_range=0 GROUP BY kind"

# Installer downloads by version
npx wrangler d1 execute ac-downloads --remote --command \
  "SELECT version, COUNT(*) n FROM download_events WHERE kind='installer' AND has_range=0 GROUP BY version ORDER BY version"

# Daily for the last 7 days
npx wrangler d1 execute ac-downloads --remote --command \
  "SELECT date(created_at/1000,'unixepoch') d, COUNT(*) n FROM download_events \
   WHERE kind='installer' AND has_range=0 AND created_at > (strftime('%s','now')-7*86400)*1000 GROUP BY d"
```

## Operations

- Deploy: `npx wrangler deploy` (wrangler.toml is ready, including the route declaration; deploying via MCP/dashboard also works)
- Verify: response header `X-AC-Downloads: worker` = the request went through this Worker
- **Rollback**: zone `aimingcookie.com` → Workers Routes → delete `dl.aimingcookie.com/*`,
  traffic immediately falls back to the original R2 custom domain (kept untouched), taking effect within seconds
- Zero changes to client/landing page: URL, bytes, ETag, Last-Modified and resumable downloads are identical to direct R2
  (2026-09-18 acceptance: full 150MB download sha256 byte-for-byte identical to pre-migration `b0ae1126…`)
- Known trade-off: with the Worker in front, the original edge cache HITs are given up (CF caches .exe by default), and every download goes back to the WNAM bucket;
  R2 egress is free, read operation usage is under 0.1% of the free quota, and there is no perceptible speed difference
