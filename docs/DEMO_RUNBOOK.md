# ClauseGuard — Live Demonstration & Recovery Runbook

> **Audience:** Presenters and screen-recording operators running the ClauseGuard hackathon demonstration locally on Windows 11 + Docker Desktop. All seed records, organizations, vendors, contracts, and credentials listed here are **fictional development-only test fixtures**.

---

## 1. Required Environment Variables (Non-Secret Reference)

Copy `.env.example` to `.env` before first launch. Never commit `.env` or expose real secret values during screen recording:

| Variable | Purpose | Local Dev Reference (Non-Secret) |
| --- | --- | --- |
| `NODE_ENV` | Controls dev LAN CORS & dev seed allowances | `development` |
| `BFF_HOST` / `BFF_PORT` | REST BFF network binding | `0.0.0.0` / `4000` |
| `JWT_SECRET` / `JWT_EXPIRES_IN` | HS256 auth signing secret & expiry | *(Local dev secret >= 32 chars)* / `8h` |
| `PDF_STORAGE_DIR` / `MAX_PDF_SIZE_MB` | Protected PDF storage directory & limit | `./storage/pdfs` / `15` |
| `DATABASE_URL` | PostgreSQL 16 connection string | Local Docker Compose `clauseguard` DB (`:5432`) |
| `MONGODB_URI` / `MONGO_DB` | MongoDB 7 `rs0` replica set connection | Local Docker `rs0` (`:27017`) |
| `REDIS_URL` | Redis 7 cache connection | Local Docker Redis (`:6379`) |
| `RABBITMQ_URL` | RabbitMQ 3.13 AMQP broker URL | Local Docker `clauseguard` vhost (`:5672`) |
| `AI_PROVIDER` | Active LLM provider adapter | `gemini` |
| `GEMINI_API_KEY` | External Gemini API key (keep private; blank falls back deterministically) | *(Configured locally in untracked `.env`)* |
| `GEMINI_MODEL` / `GEMINI_FALLBACK_MODELS` | Verified Gemini model & fallback chain | `gemini-3.5-flash-lite` / `gemini-3.1-flash-lite,gemini-3.5-flash` |
| `CDC_METRICS_PORT` / `EVENT_WORKER_METRICS_PORT` | Prometheus HTTP worker endpoints | `9101` / `9102` |
| `GRAFANA_ADMIN_USER` / `GRAFANA_ADMIN_PASSWORD` | Local Grafana dev credentials | `admin` / *(Set in `.env` or `.env.example` dev default)* |

---

## 2. Exact Startup Commands (Windows PowerShell)

Check already running containers/processes before starting new ones to avoid duplicate workers or port conflicts:

```powershell
# 1. Start core infrastructure (PostgreSQL, MongoDB rs0, Redis, RabbitMQ) & verify health
npm run infra:up
npm run infra:health

# 2. Start optional observability stack (Prometheus, Alertmanager, Grafana)
npm run obs:up
npm run obs:ps

# 3. Build backend packages/services, apply migrations & seed dev data (idempotent)
npm run build:services
npm run bff:migrate
npm run bff:seed

# 4. Start backend services (run each in its own terminal, or reuse already-running daemons)
npm run bff:dev        # REST BFF on 0.0.0.0:4000
npm run cdc:dev        # MongoDB Change Streams CDC worker on :9101
npm run worker:dev     # RabbitMQ Event & 60/30/15d Reminder worker on :9102

# 5. Start Federated Web Application (Shell + 4 Remotes)
npm run web:build
npm run web:preview    # Shell :5173 + Remotes :5174–:5177

# 6. Start Cross-Platform Expo Web (in a separate terminal)
$env:EXPO_NO_TELEMETRY='1'; npm run mobile:web   # Expo Web :8081
```

---

## 3. Local URLs & Development Demo Accounts

### Application & Infrastructure URLs
- **Web Application (Federated Shell):** `http://localhost:5173`
  - Remote MFEs: `:5174` (Contract Vault), `:5175` (Review & Approval), `:5176` (Renewal Alerts), `:5177` (ClauseLens)
- **Cross-Platform Mobile (Expo Web):** `http://localhost:8081`
- **REST BFF Health & Metrics:** `http://127.0.0.1:4000/ready` | `http://127.0.0.1:4000/metrics/prometheus`
- **Worker Health & Metrics:** `http://127.0.0.1:9101/health` (CDC) | `http://127.0.0.1:9102/health` (Event Worker)
- **Grafana (`ClauseGuard Operations`):** `http://127.0.0.1:3000`
- **Prometheus Targets & Alerts:** `http://127.0.0.1:9090`
- **Alertmanager UI:** `http://127.0.0.1:9093`
- **RabbitMQ Management:** `http://localhost:15672`

### Development-Only Demo Accounts
All accounts share password **`DemoPassword123!`** (`NODE_ENV=development` only):
- `admin@acme-demo.local` (`ADMIN` — Full enterprise workspace & dashboard)
- `legal@acme-demo.local` (`LEGAL_REVIEWER` — Legal approval decisions)
- `finance@acme-demo.local` (`FINANCE_REVIEWER` — Finance approval decisions)
- `owner.engineering@acme-demo.local` (`DEPARTMENT_OWNER` — Engineering department reviews)
- `consumer@clauseguard-demo.local` (`CONSUMER` — Isolated ClauseLens consumer subsection only)

### Recommended Fictional Sample Documents (`demo/pdfs/`)
1. `01-northwind-software-vendor-agreement.pdf` — Software license demonstrating auto-renewal and 60-day cancellation notice cutoffs.
2. `02-contoso-cloud-services-agreement.pdf` — Cloud MSA illustrating privacy, liability limits, and multi-role checklists.
3. `03-kaveri-demo-bank-loan-agreement.pdf` — Consumer secured bank loan illustrating property collateral, variable interest resets, and prepayment fees.

---

## 4. Recommended Live Demonstration Sequence

1. **Architecture Framing (20s):** Briefly explain ClauseGuard's two strictly isolated workspaces: **Enterprise CLM** (primary product) and **ClauseLens** ("Understand Before You Sign", secondary consumer subsection).
2. **Enterprise Overview & True MFEs (`http://localhost:5173`):**
   - Sign in as `admin@acme-demo.local`.
   - Show live Overview metrics (active contracts, annualized spend, 30/60-day notice deadlines vs. 90-day renewals, pending approvals, department spend).
   - *(Optional)* Briefly toggle **System Diagnostics** to show the 4 independently served Vite Module Federation remote URLs (`:5174`–`:5177`), then collapse it cleanly.
3. **Contract Vault & Split-Pane AI Intelligence:**
   - Open `Contract Vault`, filter/search, and click `Open` on **`Northwind AI Verification Contract`** (or a seeded contract with PDF).
   - Show the **Original Document** (`Extracted Pages` / `PDF Viewer`) alongside **Authoritative Contract Record** and **Clause Analysis** findings, verified page citations, suggested metadata (*requiring human confirmation*), and legal disclaimer.
4. **Role-Enforced Human Approvals & Renewal Alerts:**
   - Open `Review & Approvals` showing **`Enterprise Telemetry & BI Subscription (Seed)`** pending `FINANCE_REVIEWER` and `LEGAL_REVIEWER` approvals.
   - Sign out, sign in as `legal@acme-demo.local` or `finance@acme-demo.local` to show role-matched human decision + audit recording.
   - Open `Renewal Center` showing cancellation notice cutoffs visually distinct from contract expiry dates, 60/30/15-day reminders, and in-app notifications; open `Vendors & Spend`.
5. **ClauseLens Consumer Experience (`consumer@clauseguard-demo.local`):**
   - Sign out and sign in as `consumer@clauseguard-demo.local` — point out that enterprise navigation (`Overview`, `Contract Vault`, etc.) is hidden/blocked.
   - Select **`Kaveri Demo Bank Loan Agreement`** (or click **Try Sample**).
   - Walk through **What You Need to Know Before Signing**, **Before-You-Sign Checklist**, high-impact obligations (collateral, variable interest, prepayment fee), labeled **Hypothetical Examples**, **What-If Scenarios**, expandable **Original Evidence**, switch to **Malayalam (`മലയാളം`)**, and ask a pre-signing question in **Ask About This Document**.
6. **Cross-Platform Mobile (`http://localhost:8081` at mobile width):**
   - Show `apps/mobile` (`Expo SDK 58`) hitting the exact same BFF for Enterprise Dashboard, Contract Vault, Approvals, Renewals, and ClauseLens.
7. **Live Architecture & Observability (`:3000`, `:9090`):**
   - Open Grafana `ClauseGuard Operations` dashboard (`:3000`) to confirm live request throughput, p50/p95 latency, Redis `75%+` cache hit ratio, `LIVE_AI` completions, MongoDB Change Streams CDC observations (`:9101`), RabbitMQ Event Worker consumption (`:9102`), and 7 operational alerts.

---

## 5. Architecture Talking Points (Concise Live Summary)

> *"ClauseGuard separates web and mobile cleanly: web uses Vite Module Federation across four independently built remotes into `web-shell`, while our Expo mobile codebase shares TypeScript domain rules and our REST API client. All clients speak through a stateless Express BFF to PostgreSQL (relational workflows, RBAC, deadlines, audits), MongoDB Replica Set `rs0` (extracted pages & AI JSON), and Redis (tenant-scoped caching). Real database mutations in MongoDB stream via genuine Change Streams (`cdc-worker`) into RabbitMQ, where `event-worker` enforces PostgreSQL idempotency and duplicate-safe 60/30/15-day reminders—all monitored live via Pino JSON logs, Prometheus, Alertmanager, and Grafana."*

---

## 6. Recovery Steps for Unavailable Services or Gemini Failures

- **Infrastructure Unhealthy:** Run `npm run infra:up; npm run infra:health`. Verify Docker Desktop is running before starting services.
- **BFF `:4000` Down / Port Conflict:** Check existing Node processes (`Get-NetTCPConnection -LocalPort 4000`), terminate stale instances cleanly, run `npm run bff:dev`.
- **CDC / Event Worker Unresponsive:** Confirm `:9101/health` and `:9102/health`. Restart cleanly with `npm run cdc:dev` or `npm run worker:dev` (saved `cdc_checkpoints` and `processed_events` resume automatically without duplicates).
- **Gemini `503` High Demand or `429` Quota Error:** ClauseGuard automatically retries transient errors with exponential backoff and tries configured fallback models (`gemini-3.1-flash-lite`, `gemini-3.5-flash`). If all models fail temporarily, the UI displays a human-readable retry banner **and preserves any previously completed English or Malayalam analysis** on screen — click **Retry** after 10–15 seconds. If `GEMINI_API_KEY` is blank, the system explicitly labels output as `FALLBACK_DETERMINISTIC`.
- **Observability Stack Down:** Run `npm run obs:up` and confirm targets at `http://127.0.0.1:9090/targets`.
