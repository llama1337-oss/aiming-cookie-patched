# Aiming Cookie Deployment Candidate Research (2026-07-10 Snapshot)

> **Status**: Historical candidate options and time-sensitive research; this is not an approved implementation plan, nor a source of truth for product, architecture, compliance or current operational state. Vendors, pricing, policies, platform capabilities and code entry points must be re-verified before any actual deployment.
>
> Created on 2026-07-10 to record the candidate options and research evidence at that time. The PRD now only freezes the product constraint of "compliant offshore deployment + pre-release review" and no longer specifies vendors; the Hong Kong VPS, Cloudflare, GitHub Releases, pricing and network routes in this document are all candidate references.
>
> Before use, first read `docs/PRD.md` and `docs/ARCHITECTURE.md`, then re-verify regulations, vendors, pricing, regional availability and data obligations. Without approval from a new active plan, the checklists in this document must not be treated as current deployment instructions.
>
> ⚠️ The SQLite / Postgres / VPS deployment descriptions in this document correspond to the old Web service architecture and were deprecated with the 2026-08-13 architecture rewrite — the current product is a local desktop app that stores data in JSON files (see [`ARCHITECTURE.md`](ARCHITECTURE.md) §4); this document serves only as historical research reference.

## 0. Information Sources and Reliability

The pricing/policy data in this document was obtained via `gemini-grounding-search` (Antigravity OAuth path, gemini-2.5-flash) on 2026-07-10. Each entry is marked with a reliability level:

- ✅ = backed by search sources (grounding triggered)
- ⚠️ = grounding not triggered or based on general knowledge; **verify in real time before ordering/configuring**

> Tool note: from mainland China IPs, gemini grounding intermittently returns `User location is not supported` (400), related to VPN fluctuations — if an entire batch of queries fails, wait a few minutes or switch nodes and retry. Overview/policy-style queries rarely trigger search; they need to be broken down into "specific plans/product names/numbers" to return sources.

---

## 1. Compliance and Hosting Boundaries (Re-verify Before Deployment)

**Research conclusion as of 2026-07-10** (referencing vendor materials from huaweicloud.com / aliyun.com / alibabacloud.com, etc. at the time): Offshore hosting such as Hong Kong and hosting within mainland China are subject to different ICP filing requirements, and CDN nodes, domain resolution and the actual form of service also affect obligations. This conclusion is not a continuously valid legal opinion.

Candidate checklist; actual conclusions must be reconfirmed before launch based on the latest regulations and the target form of service:

- [ ] Verify the ICP filing, licensing and data obligations corresponding to the backend hosting region
- [ ] Verify the ICP filing obligations corresponding to domain resolution, hosting region and the way target users are served
- [ ] Verify CDN node regions, ICP filing requirements and terms of service
- [ ] Verify object storage, public-network origin fetch and cross-border data obligations
- [ ] Choose DNS, certificate and domain vendors based on compliance and availability at release time
- [ ] The landing hosting option must be reconfirmed based on actual nodes, domains and regulatory requirements

**Compliance addendum**: Offshore hosting does not mean unregulated. Obligations regarding content, personal information, cross-border data, payments and users' locations must be confirmed through appropriate legal/compliance channels before launch.

---

## 2. Domain Candidate Research

Registrar comparison ✅ (sources: cloudflare.com / porkbun.com / namesilo.com):

| Registrar | .com first year/renewal | WHOIS privacy | Notes |
|---|---|---|---|
| **Cloudflare Registrar** | **$10.44/year** | Free | Registry cost price, **no markup**, transparent renewal; recommended |
| **Porkbun** | $10.99/year | Free | Friendly interface, low price |
| NameSilo | $17.29/year ($11.05 after $50 prepayment) | Free | Retail is on the expensive side |

**Candidate judgment at the time**: Cloudflare Registrar leans toward low cost and one-stop management; Porkbun leans toward decoupling the registrar from DNS. This judgment is not a current recommendation; before registering, re-verify pricing, regional availability, transfer-in restrictions and target TLD support.

**Historical option path**: Register `.com` → point the domain's NS to Cloudflare → manage DNS in Cloudflare. Execute only after a new active plan explicitly selects this option.

---

## 3. Hong Kong VPS Selection

Comparison of five vendors ✅ (prices are promotional reference ranges; **before ordering, the official website's real-time quote prevails**):

| Provider | Representative plan | Specs | Bandwidth / route | Traffic | Price | Mainland latency |
|---|---|---|---|---|---|---|
| **Tencent Cloud Lighthouse** Hong Kong | 2-core 2G | 2C2G | 3-30Mbps, CN2 optimized | 300GB-4TB | ~30-70 CNY/month | 15-45ms |
| **Tencent Cloud Lighthouse** Hong Kong | 2-core 4G | 2C4G | ~30Mbps | 1.5-2TB | ~80-150 CNY/month | 15-45ms |
| **Alibaba Cloud Simple Application Server** Hong Kong | 2-core 2G | 2C2G | **200Mbps** BGP optimized | Unlimited traffic | Promo 38-68 CNY/year; regular ~25 CNY/month | — |
| **Alibaba Cloud Simple Application Server** Hong Kong | 2-core 4G | 2C4G | 200Mbps | Unlimited traffic | Promo 188-199 CNY/year | — |
| BandwagonHost | HK CN2 GIA | 2C2G/40GB SSD | **1Gbps CN2 GIA direct to all three carriers** | 500GB | **$89.99/month / $899.99/year** | 30-50ms |
| DMIT | Premium MINI | 2C2G/60GB | 1Gbps CN2 GIA | 1.5TB | $119.9/month | ~15ms |
| DMIT | Eyeball EB.STARTER | 1C2G/40GB | 2Gbps CMI | 2TB | $59.9/month | — |
| GigsGigs | HK-K1 | 1C512M/20GB | 50Mbps PCCW direct | 300GB | $8.8/month | — |
| GigsGigs | HK-V1 | 1C512M/10GB | 10Mbps CN2 GIA | 60GB | $22/month | — |

**Decision dimensions**: route quality (CN2 GIA > CN2 GT > regular BGP/international) → mainland latency → bandwidth → traffic → price.

**Candidate tiers recorded at the time** (need re-evaluation):
- **v1 low traffic, hassle-free**: **Tencent Cloud or Alibaba Cloud lightweight server in Hong Kong** (¥25-70/month tier, Chinese-friendly console, CN2/BGP optimization is sufficient for an API backend, extremely low promotional prices). Alibaba Cloud's 200Mbps unlimited traffic offers outstanding value.
- **Pursuing ultimate mainland quality**: **BandwagonHost HK CN2 GIA** ($75/month on average, GIA 1Gbps across all three carriers, the industry ceiling) or **DMIT Premium** (~15ms, best reputation, but expensive).
- **Extreme budget / hobby use**: GigsGigs HK-K1 ($8.8/month), but the specs are too low (512M) and can barely run FastAPI+SQLite.

**If re-selecting a Hong Kong VPS, before purchasing**: ping each vendor's **Looking Glass / speed-test IP** locally (from a mainland network). A **reasonable range from Hong Kong to the mainland is 20-50ms**; if it is consistently >80ms or packet loss is severe, it is not a genuine CN2 GIA direct connection — choose with caution.

> ⚠️ The v1 backend only runs "authentication + LLM proxy + data" (CV has moved to the local sidecar, see PRD §9), so the load is very light; 2-core 2G is enough to start, upgrade if insufficient. Lightweight servers generally do not support downgrading at any time, so just buy according to current needs.

---

## 4. Cloudflare Candidate Configuration (Historical Option)

### 4.1 landing → Cloudflare Pages ✅
Free tier (sources: cloudflare.com): 500 builds/month, 1 concurrent build, 20-minute build timeout, 100 custom domains, **unlimited requests and bandwidth** for static assets. Next.js deployment requires `output: 'export'` static export (together with `@cloudflare/next-on-pages`).

> Note: the webapp frontend is Next.js 16, but the landing (marketing website) is a standalone static site and can be fully statically exported to Pages. **The product itself is a desktop app** and does not go through Pages.

### 4.2 Mainland Access Optimization ⚠️ (approach based on general practice, grounding not triggered)
Cloudflare's default smart routing often detours mainland traffic to congested international nodes. Optimization approach ("preferred IP"):

1. Use `XIU2/CloudflareSpeedTest` or `Better Cloudflare IP` to find the Cloudflare edge IPs with the lowest latency and lowest packet loss on the local three carriers (China Telecom/China Unicom/China Mobile).
2. Use Cloudflare **SaaS (custom hostnames)** to route back to the preferred IPs (SaaS is free but requires activation with an international credit card/PayPal; usually no charge is made).
3. In DNS (DNSPod/Alibaba Cloud DNS, etc., which support per-route resolution), configure **per-carrier resolution** so that each of the three carriers points to its own preferred IP.

**Timeliness**: Preferred IPs change and need to be updated periodically with a DDNS script.

**Candidate recommendations for Aiming Cookie at the time** (not the currently approved option):
- landing (Pages) can go through Cloudflare + preferred IP.
- **The backend API connects directly to the VPS IP, not through the Cloudflare proxy** (DNS only resolves an A record to the VPS, with the orange cloud turned off) — the VPS itself is on a Hong Kong CN2 GIA route, so a direct connection has the lowest latency and avoids Cloudflare's occasional interference/origin-fetch detours in the mainland. Routing LLM streaming responses through a Cloudflare reverse proxy may also add latency.

---

## 5. Backend Deployment Candidate Form (Hong Kong VPS · FastAPI)

The following records the deployment form envisioned as of 2026-07-10. Actual deployment must first verify service boundaries against the current code, tests and `docs/ARCHITECTURE.md`, then have a new active plan freeze the entry points, storage, identity and rollback plan.

- **Processes**: `docker-compose` (FastAPI + optional Postgres) + systemd auto-start on boot
- **Reverse proxy**: nginx + Let's Encrypt (certbot) HTTPS
- **DB**: SQLite (sufficient for v1 on a single machine) → upgrade to Postgres in phase B
- **Secrets**: LLM API keys etc. go through environment variables / `.env`, never into the code repository
- **Suggested directory structure**: `/opt/aiming-cookie/{docker-compose.yml, .env, data/}`

### 5.1 Liveness, Readiness and Preview Identity (Internal Technical Preview)

| Endpoint / variable | Purpose |
|---|---|
| `GET /healthz` | **Liveness probe**: returns 200 `{"ok":true}` as long as the process can respond; for load balancer / systemd lightweight checks. |
| `GET /readyz` | **Readiness probe**: DB is connectable, and when `COACH_SIDECAR_URL` is configured the sidecar `/healthz` is reachable → 200; any failure → 503. |
| `TRUST_PROXY_USER=1` | **Preview/production identity**: only trusts `X-Forwarded-User` or `Remote-User` injected by the reverse proxy, and **ignores** client-supplied `X-User-Id`. A trusted reverse proxy such as VPN/SSO/nginx must sit in front. |
| `COACH_SIDECAR_URL` | Base URL of the resident Pi coach sidecar (default `http://127.0.0.1:8765`). |

**Local preview recommendation at the time**: on the same machine as the API, use `./scripts/dev-up.sh` to bring up the sidecar + API together (see `webapp/README.md`).

**Coach sidecar startup** (loopback on the same machine as the API):

```bash
./scripts/run-coach-sidecar.sh
# Optional: COACH_SIDECAR_PORT=8765 COACH_SIDECAR_HOST=127.0.0.1
```

API environment example: `COACH_SIDECAR_URL=http://127.0.0.1:8765` in `.env`; once this URL is configured, `/readyz` treats sidecar health as a readiness condition. Set this variable to empty when not using the sidecar.

**nginx preview identity example** (illustrative; adjust `auth_request` / headers according to the actual SSO):

```nginx
proxy_set_header X-Forwarded-User $remote_user;
# On the application side, TRUST_PROXY_USER=1
```

Local development defaults to `TRUST_PROXY_USER=0`, and `X-User-Id: dev` can still be used.

**Browser acceptance skeleton** (optional, for CI / pre-release): `webapp/tests/test_browser_smoke.py`; requires `pip install playwright && playwright install chromium`.


---

## 6. CI/CD Candidate Options (2026-07-10 Research)

| Artifact | Option | Key points |
|---|---|---|
| landing | **Cloudflare Pages official Git integration** | Bind the GitHub repository in the Dashboard → git push triggers automatic builds. No workflow to maintain; native support for preview deployments |
| Backend API | **GitHub Actions → GHCR → SSH** | Build the image and push to GHCR → `appleboy/ssh-action` logs into the VPS → `docker-compose pull && up -d` |
| Desktop installer | **GitHub Actions build → GitHub Releases** | Historical candidate; the release channel, signing and platform matrix must be frozen by a new active plan |

**If the above approach is adopted, the following security baseline must still be met**:
- SSH private key, `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` must all be stored in **GitHub Secrets**
- All third-party Actions must be **pinned to a specific commit SHA** (do not pin `@main`/`@v2`) to prevent supply-chain attacks
- Generate the SSH key with `ssh-keygen -m PEM -t rsa -b 4096`

The research at the time concluded that the GitHub Actions free quota might be sufficient for early use; actual quotas, billing and repository policies must be re-verified before enabling.

---

## 7. Historical Cost Snapshot (Monthly)

| Item | Option | Monthly Cost |
|---|---|---|
| VPS | Tencent Cloud/Alibaba Cloud Lightweight Hong Kong 2-core | ~¥25-70 |
| (or) | BandwagonHost HK CN2 GIA | ~$75 (¥540) |
| Domain | .com (Cloudflare Registrar) | ~¥6 ($10.44/year amortized) |
| landing | Cloudflare Pages | Free |
| Desktop package distribution | GitHub Releases | Free |
| CI/CD | GitHub Actions | Free (private repo 2000 minutes/month) |
| LLM | DeepSeek default (per token) | Usage-based |

**2026-07-10 rough estimate**: the domestic lightweight route is about ¥30-80/month, and the higher line-quality option is about ¥550/month. This estimate is no longer backed by the PRD and must not be used for current budget or procurement decisions.

---

## 8. Review Checklist If Re-approved

> This section retains a historical outline of steps and does not represent a recommended order. Only after a new active plan specifies the owner, environment, rollback, verification and vendors can the corresponding items be turned into executable tasks.

1. [ ] **Domain**: register a `.com` via Cloudflare Registrar (or Porkbun)
2. [ ] **VPS**: order a Tencent Cloud/Alibaba Cloud Lightweight Hong Kong 2-core 2G (starter); use Looking Glass to verify mainland latency <50ms
3. [ ] **DNS**: domain NS → Cloudflare; A record points to the VPS IP (backend with orange cloud off, direct connection)
4. [ ] **Backend**: run FastAPI + SQLite via docker-compose on the VPS; nginx + certbot HTTPS
5. [ ] **landing**: bind Cloudflare Pages to the repository, auto-deploy on git push
6. [ ] **Verify mainland access**: test latency and availability of the backend API + landing locally with ping/curl
7. [ ] (Optional) **Cloudflare preferred IP**: route landing through preferred IPs for speed
8. [ ] (Phase B) Upgrade DB to Postgres, move history to the cloud, billing

---

## 9. Historical Open Options (Require Re-evaluation)

1. **Hosting region and vendor**: first re-form candidates based on the latest compliance, target users, latency, reliability and cost; do not carry over the conclusions of this document.
2. **Domain and DNS vendor**: re-verify pricing, regional availability, account security and decoupling needs.
3. **CDN and mainland access strategy**: reselect based on real network tests at release time and compliance boundaries; do not adopt preferred IPs by default.
4. **Desktop packaging and distribution**: release channels, signing, notarization, installer and update mechanism must be frozen through a new active plan; historical research is in `docs/archive/legacy/desktop-packaging-research.md`.

---

## Related

- Product and compliance direction anchor: `docs/PRD.md`
- Architecture premises: `docs/ARCHITECTURE.md` (Desktop, Local Runtime and Cloud boundaries)
- Desktop packaging historical research: `docs/archive/legacy/desktop-packaging-research.md` (for traceability only; selection must go through a new spike)
