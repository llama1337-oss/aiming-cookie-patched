# affiliate-links — model → purchase link microservice

Cloudflare Worker: takes a mouse brand/model as input and returns purchase links from Taobao Union (material search; results come with promotional short links)
and Pinduoduo Duoduoke (search + link conversion). All affiliate keys are stored in Worker Secrets; the client only receives short links.
For commission attribution and account information, see the internal operations docs. Shared by AC coach and mousedle (in the future).

## API

- `GET /health` → `{ok, tb, pdd, kv}` (booleans; keys are never echoed back)
- `POST /links`, header `x-ac-token`, body:

```json
{ "items": [ { "brand": "Logitech", "model": "G Pro X Superlight 2", "variant": "SE" } ] }
```

- Returns: `{ "results": [ { "q", "taobao": {title, price, sales, url} | {miss, reason}, "pdd": same shape } ] }`
- `GET /debug?q=...` (same token): returns the raw Taobao response structure, for troubleshooting product selection issues.
- At most 6 items per request; taobao hits are cached for 7 days, misses for 24h (KV, key prefix v2:).

## Product selection rules (worker.js)

Accessory-word filtering (the bare Chinese character for "cable" must not be used, since "wireless mouse" in Chinese contains it and would all be caught) → category/title must contain the Chinese word for "mouse" →
two-tier title matching (strict = all model keywords hit; relaxed = more than half hit and the brand matches) → sort by `annual_vol` sales volume.
Model words support Chinese colloquial-name mapping (viper → "Du Kui" (Viper), gpw → "Gou Pi Wang" (GPW), etc.; see `MODEL_CN`).

## Deployment

```bash
cd affiliate-worker
npx wrangler deploy        # custom domain affiliate.example.invalid (workers.dev is disabled; unreachable from mainland China)
```

Secrets (wrangler secret put <NAME>): `TB_APP_KEY` `TB_APP_SECRET` `TB_ADZONE_ID`
`PDD_CLIENT_ID` `PDD_CLIENT_SECRET` `PDD_PID` `AC_SHARED_TOKEN`.
Credentials are stored locally by the maintainer and are not distributed with the repository.

## Smoke test

```bash
curl -q -X POST https://affiliate.example.invalid/links \
  -H "Content-Type: application/json" -H "x-ac-token: <token>" \
  -d '{"items":[{"brand":"Logitech","model":"G304"}]}'
```

## Known limitations (2026-09-11)

- JD.com: the link conversion API only supports website/APP promotion slots (requires ICP filing); Bilibili media slots cannot be converted — not included in this service;
  the AC side continues to use the static direct links from marketplace-mapping as the last-resort fallback (accuracy unverified; blocked by anti-scraping, so batch verification is impossible).
