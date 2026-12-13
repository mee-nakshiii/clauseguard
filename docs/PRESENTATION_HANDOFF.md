# ClauseGuard — Hackathon Presentation Handoff

> **Purpose:** Factual source-of-truth briefing for building the final ClauseGuard architecture & product presentation deck. All numbers, screenshots, file paths, and status boundaries below reflect actual verified workspace state as of Milestone 7.

---

## 1. Problem Statement & Solution

### The Dual Contract Comprehension & Lifecycle Gap
1. **Enterprises lose track of vendor obligations:** Organizations scatter signed vendor agreements across folders and emails, missing **cancellation notice deadlines** (`expiry_date - notice_period_days`) before auto-renewal locks them in, lacking unified department/Legal/Finance approval trails, and struggling to map risks back to verified contract pages.
2. **Individuals sign personal agreements blind:** Ordinary people facing bank loans, leases, or service contracts cannot parse legal jargon—overlooking property collateral clauses, variable interest resets, prepayment penalties, and broad personal data sharing.

### The ClauseGuard Solution
ClauseGuard solves both problems in one platform while maintaining strict tenant and privacy boundaries:
- **Primary Workspace — Enterprise Contract Management:** Contract vault, vendor spend analytics, automated distinction between cancellation notice deadlines and contract expiry dates, **60/30/15-day** scheduled reminders, split-pane PDF + live AI risk/checklist extraction with page-verified citations, and strictly human RBAC approvals (**Legal Reviewer**, **Finance Reviewer**, **Department Owner**).
- **Secondary Consumer Subsection — ClauseLens ("Understand Before You Sign"):** Strictly isolated personal space (`ownerUserId`) offering accessible English and Malayalam explanations, plain-language must-know summaries, relatable hypothetical examples, conditional what-if scenarios, pre-signing questions, and grounded document Q&A.

---

## 2. Core User Workflows

### Enterprise CLM Workflow
1. Authenticate as Enterprise Admin (`admin@acme-demo.local`) or Reviewer (`legal@`, `finance@`, `owner.engineering@acme-demo.local`).
2. Create vendor & contract → BFF stores authoritative relational metadata in PostgreSQL and calculates `cancellationNoticeDeadline` + `60/30/15-day` `renewal_deadlines`.
3. Upload PDF → `%PDF-` signature + 15 MB validation → `unpdf` extracts per-page text into MongoDB `extracted_documents` → compensates cleanly on storage failure.
4. Run Live AI Analysis → `@clauseguard/ai-core` wraps extracted pages as **untrusted data**, invokes Gemini (`gemini-3.5-flash-lite` with fallback chain), verifies verbatim citations against actual page text, stores suggestions in MongoDB `clause_analyses`, and **never** auto-approves.
5. **Genuine CDC → Async Pipeline:** MongoDB `rs0` Oplog triggers `services/cdc-worker` (`db.watch()`) → publishes metadata-only `cdc.*` events to RabbitMQ → `services/event-worker` enforces `processed_events` idempotency and invalidates Redis org caches.
6. Human reviewers approve/reject role-matched requests (`approval_requests`), triggering `audit_events`, notifications, and contract activation (`ACTIVE`).

### ClauseLens Consumer Workflow
1. Authenticate as Consumer (`consumer@clauseguard-demo.local`). Cross-user and enterprise-admin access returns `403 DOCUMENT_OWNERSHIP_FORBIDDEN`.
2. Choose **Try a Sample Document** (`03-kaveri-demo-bank-loan-agreement.pdf`) or upload a personal PDF. (Blank/scanned PDFs return honest `422 UNSUPPORTED_SCANNED_PDF` instead of hallucinating.)
3. Analyze in **English (`en`)** or **Malayalam (`ml`)** → highlights collateral, interest rate resets, penalties, and privacy risks, keeping hypothetical examples labeled separately from actual contractual text and preserving prior analyses if Gemini returns a transient error.
4. Ask follow-up questions grounded in page citations, always paired with a legal-information disclaimer.

---

## 3. Key Architectural Decisions

| Decision | Choice & Rationale |
| --- | --- |
| **True Web MFEs vs. Native Mobile Modules** | Web (`apps/web-shell` + 4 remotes) uses independent `@module-federation/vite` builds (`:5174`–`:5177`); `apps/mobile` uses a single Expo SDK 58 codebase sharing `@clauseguard/domain` and `@clauseguard/api-client` without misrepresenting mobile screens as MFEs. |
| **SQL + NoSQL + Redis Separation** | PostgreSQL (`11` tables) owns tenants, contracts, approvals, deadlines, notifications, and audit logs; MongoDB `rs0` owns variable page arrays and AI JSON payloads; Redis caches high-traffic org summaries (`60s` TTL) with tenant-scoped `SCAN` invalidation. |
| **Genuine DB CDC vs. App Events** | BFF emits direct app events (`contract.*`), while `services/cdc-worker` independently watches MongoDB Change Streams (`cdc_checkpoints` resume token) so DB changes emit `cdc.*` metadata without exposing document text. |
| **Provider-Independent AI Safety** | `@clauseguard/ai-core` abstracts `@google/genai`, enforces Zod output schemas, verifies page citations, separates `LIVE_AI` vs. `FALLBACK_DETERMINISTIC`, and enforces human confirmation. |

---

## 4. Official Evaluation Criteria & Product Scope Coverage

Full traceability with repository file paths, verification evidence, and limitations is maintained in [EVALUATION_MATRIX.md](EVALUATION_MATRIX.md):

**Ten Official Technical Evaluation Criteria:**
1. **Cross-Platform Application Development (`apps/mobile`)** — *Implemented & Web/Bundle Verified (M4B; physical device runtime unverified)*
2. **Microfrontend Architecture, Dedicated BFF & REST API (`AGENTS.md §4.2–4.3`)** — *Implemented & Live Runtime Verified (M4A.1)*
3. **Caching (`Redis 7`)** — *Implemented & Tested (M2–M3)*
4. **SQL & NoSQL Persistence (`PostgreSQL 16` + `MongoDB 7 rs0`)** — *Implemented & Tested (M2–M3)*
5. **Distributed Messaging & Event Streaming (`RabbitMQ` + `event-worker`)** — *Implemented & Tested (M3)*
6. **Change Data Capture (`services/cdc-worker` Change Streams)** — *Implemented & Tested (M3)*
7. **Automated Code Quality & Security Checks (`ESLint`, `Semgrep`, `Gitleaks`, `npm audit`, `ci.yml`)** — *Locally Verified; Remote CI Fixing (`#1`/`#2` passed tests & security scans, failed `code_quality` on gitignored `tokenStorage.ts`)*
8. **Logging, Analytics, Monitoring & Alerts (`Pino`, `Prometheus`, `Grafana`, `Alertmanager`)** — *Implemented & Locally Verified (M6)*
9. **Scalable Cloud Deployment & Multi-Region DR** — *Proposed Design Only (M7, Not Deployed)*
10. **Legacy On-Premises Java API Integration** — *Proposed Design Only (M7, Not Implemented)*

**Additional Product & Legal Safety Scope:**
- **Primary Product — Enterprise Contract Management** — *Web, Mobile Web & Backend Verified*
- **Secondary Subsection — ClauseLens (Consumer)** — *Web, Mobile Web & Backend Verified*
- **AI Guardrails, RBAC & Strict Data Isolation** — *Unit & Live Negative Tests Verified*

---

## 5. Verified Quality, Security & Observability Evidence

### Test, Lint & Build Results (Verified Locally & Remote CI Status)
- **Local Checks:**
  - `npm run lint` (ESLint 10): `0` errors, `0` warnings across all `12` workspaces.
  - `npm run typecheck`: `12/12` workspaces passed.
  - `npm test`: `14/14` passed (`6/6` BFF integration tests, `4/4` `ai-core` unit tests, `4/4` `domain` unit tests).
  - `npm run web:build`, `expo-doctor`, Expo Web production export (`npm run mobile:export:web`), and Android/iOS `.hbc` bundles passed locally.
- **Remote GitHub Actions History (`ci.yml`):**
  - Runs `#1` (`6733b08`) & `#2` (`931c6c2`): `Automated Unit & Integration Tests` **PASSED**, `Security Scans` **PASSED**, `Code Quality` **FAILED** (`.gitignore` excluded `tokenStorage.ts`), `Build Verification` **SKIPPED**.
  - Run `#3` (`c936786`): `Code Quality` **PASSED**, `Automated Unit & Integration Tests` **PASSED**, `Build Verification` **PASSED**, `Semgrep SAST` **PASSED**, `Gitleaks` **FAILED** (`2` heuristic `generic-api-key` false positives on fictional `Idempotency-Key` lines `167` & `185` in `docs/LEGACY_JAVA_INTEGRATION.md`), `npm audit` **SKIPPED**, artifact upload **PASSED**.
  - **Local Fixes Applied:** Replaced the doc UUID with `example-idempotency-key-001`, added fingerprint-scoped historical exemptions in `.gitleaksignore`, and ensured Gitleaks & `npm audit` both run (`if: ${{ !cancelled() }}`) without weakening failure gates. Full remote CI pass awaits re-run on the next push.

### Security Scan Results (Verified Locally)
- **Gitleaks (`.gitleaks.toml` + `.gitleaksignore`):** `0` leaks locally across `11` Git commits (`1.86 MB`) and all `182` tracked/stageable first-party files (`880.14 KB`) after remediating the 2 heuristic false positives from remote run `#3` (`c936786`).
- **Semgrep offline custom ruleset (`.semgrep.yml`, 8 rules / 78 files):** Remediated 1 dynamic SQL `WHERE` clause in `contract.routes.ts` → re-scan **`0` blocking findings**.
- **`npm audit --audit-level=high`:** `0` critical, `0` high, `0` low, **`3` moderate** transitive `minimatch` advisories (`@expo/fingerprint` -> `expo@58.1.3`; auto-fix would require breaking downgrade to Expo 52).

### Monitoring & Alert Failure/Recovery Results (Verified Locally)
- **Prometheus (`:9090`) & Grafana (`:3000`):** All `4` scrape targets `UP` (`bff :4000`, `cdc-worker :9101`, `event-worker :9102`, `prometheus :9090`); `ClauseGuard Operations` dashboard rendered real BFF throughput/latency, Redis `75.0%` hit ratio (`MISS -> HIT`), `LIVE_AI` completion, MongoDB CDC `clause_analyses.insert`, RabbitMQ event consumption, and `7` successful reminder runs.
- **Controlled Alert Test:** Paused `cdc-worker` (`:9101`) cleanly → `ClauseGuardCdcWorkerUnavailable` transitioned `inactive -> pending -> firing` at `30s`, appeared in Prometheus Alerts and Alertmanager `local-ops-ui`, and auto-resolved to `inactive` within `20s` after restarting `cdc-worker`.

---

## 6. Proposed Cloud Scaling & Legacy Integration Summary

### Illustrative AWS Capacity Model (`docs/DEPLOYMENT_SCALING.md`)
- **Assumptions (Illustrative, NOT Benchmarks):** `250` orgs, `27,500` registered users, `6 req/min` per active user, `1` Fargate BFF task (`1 vCPU / 2 GB`) = `50 RPS` ceiling × `70%` safety factor = **`35 RPS` effective/replica**.
- **Formula:** `ceil(Target_RPS / 35)` (min `2` for Multi-AZ):
  - Normal (`400` active → `40 RPS`): **`2` replicas**
  - Peak (`1,800` active → `180 RPS`): **`6` replicas**
  - Burst (`3,000` active → `300 RPS`): **`9` replicas** (`maxCapacity = 12` → `420 RPS` buffered / `600 RPS` ceiling)
- **Multi-Region DR (Illustrative Targets):** Active `us-east-1` + Warm-Standby `us-west-2`; target **RTO <= 15 min**, target **RPO <= 60s** DB (async replication, requires primary write fencing against split-brain), **<= 15 min** S3 CRR.

### Proposed Legacy Java Integration (`docs/LEGACY_JAVA_INTEGRATION.md`)
- Dedicated **Legacy Integration Adapter (Anti-Corruption Layer)** inside private VPC over **Site-to-Site VPN / Direct Connect + TLS 1.3 + mTLS + OAuth2 `client_credentials`**.
- Supports REST/JSON and SOAP/XML (XSD-validated), `legacy_external_mappings` table, cursor/`updatedSince` delta polling, SHA-256 no-op detection, `Idempotency-Key` outbound status callbacks after human approval, circuit breaker + RabbitMQ DLQ, and **zero** impact on core ClauseGuard SaaS during legacy outages.

---

## 7. Recommended Slide Deck Narrative & Live Demo Script

### Suggested 10-Slide Narrative
1. **Title & Problem:** Vendor auto-renewal lock-in + consumer contract confusion.
2. **Two Isolated Workspaces:** Enterprise CLM (primary) vs. ClauseLens (consumer isolation).
3. **Implemented Architecture & Tech Stack:** Diagram `01` (Federated MFEs, Expo Mobile, BFF, PG + Mongo `rs0` + Redis + RabbitMQ).
4. **Live Enterprise & ClauseLens Demo:** Split-pane contract analysis, human approvals, EN/ML ClauseLens. *(Run Live Demo)*
5. **Data, Caching & Genuine CDC:** Diagrams `03` & `04` (SQL/NoSQL recovery + Mongo Change Streams -> RabbitMQ -> 60/30/15d reminders).
6. **AI Safety & Legal Guardrails:** Untrusted document delimiters, citation verification, `LIVE_AI` provenance, human-only approval.
7. **Security Controls & CI Pipeline:** Diagram `05` (JWT/RBAC, ESLint, Semgrep, Gitleaks, `npm audit`, `ci.yml`).
8. **Observability & Live Alert Recovery:** Diagram `06` + Grafana/Prometheus/Alertmanager screenshots.
9. **Proposed Cloud Deployment, Scaling & Multi-Region DR:** Diagrams `07` & `08` + capacity calculations.
10. **Proposed Hybrid Legacy Java Integration & Honest Roadmap:** Diagram `09` + summary of limitations.

### Live Demo Sequence (All Local Services Already Running)
- **URLs:** Web App `http://localhost:5173` | Expo Web `http://localhost:8081` | Grafana `http://127.0.0.1:3000` | Prometheus `http://127.0.0.1:9090` | Alertmanager `http://127.0.0.1:9093` | RabbitMQ `http://localhost:15672`
- **Dev Password:** `DemoPassword123!` (Dev-only seed data)
1. **Web Shell + MFE Federation (`:5173`):** Login as `admin@acme-demo.local`, show Dashboard real metrics + collapsible System Diagnostics (MFE entry URLs + BFF health).
2. **Contract Vault (`mfe-contract-vault`):** Open a seeded contract with PDF → show split-pane viewer + live Gemini findings/page citations + human confirmation guard.
3. **Human Approval (`mfe-review-approval`):** Switch to `legal@acme-demo.local` and approve/reject a pending review item; inspect Renewal Center (`mfe-renewal-alerts`) showing notice deadlines distinct from expiry dates.
4. **ClauseLens (`mfe-clauselens`):** Logout → login as `consumer@clauseguard-demo.local` → **Try Sample** `Kaveri Demo Bank Loan Agreement` → switch English / Malayalam + ask a pre-signing question.
5. **Mobile Parity (`:8081`):** Show Expo web responsive view hitting the exact same BFF.
6. **Observability (`:3000` / `:9090`):** Refresh `ClauseGuard Operations` dashboard in Grafana to see live request, Redis, AI, CDC, and Event Worker counters increment immediately.

---

## 8. Visual Asset Inventory

### Editable Mermaid Sources & Vector SVGs (`docs/diagrams/`)
1. [01-implemented-system-architecture.svg](diagrams/01-implemented-system-architecture.svg) ([.mmd](diagrams/01-implemented-system-architecture.mmd)) — `[IMPLEMENTED]`
2. [02-microfrontend-bff-communication.svg](diagrams/02-microfrontend-bff-communication.svg) ([.mmd](diagrams/02-microfrontend-bff-communication.mmd)) — `[IMPLEMENTED]`
3. [03-data-architecture-sql-nosql-redis.svg](diagrams/03-data-architecture-sql-nosql-redis.svg) ([.mmd](diagrams/03-data-architecture-sql-nosql-redis.mmd)) — `[IMPLEMENTED]`
4. [04-cdc-rabbitmq-event-flow.svg](diagrams/04-cdc-rabbitmq-event-flow.svg) ([.mmd](diagrams/04-cdc-rabbitmq-event-flow.mmd)) — `[IMPLEMENTED]`
5. [05-ci-security-pipeline.svg](diagrams/05-ci-security-pipeline.svg) ([.mmd](diagrams/05-ci-security-pipeline.mmd)) — `[CONFIGURED / LOCALLY VERIFIED]`
6. [06-observability-monitoring-alerting.svg](diagrams/06-observability-monitoring-alerting.svg) ([.mmd](diagrams/06-observability-monitoring-alerting.mmd)) — `[IMPLEMENTED]`
7. [07-cloud-deployment-autoscaling.svg](diagrams/07-cloud-deployment-autoscaling.svg) ([.mmd](diagrams/07-cloud-deployment-autoscaling.mmd)) — `[PROPOSED]`
8. [08-multi-region-ha-dr.svg](diagrams/08-multi-region-ha-dr.svg) ([.mmd](diagrams/08-multi-region-ha-dr.mmd)) — `[PROPOSED]`
9. [09-secure-legacy-java-integration.svg](diagrams/09-secure-legacy-java-integration.svg) ([.mmd](diagrams/09-secure-legacy-java-integration.mmd)) — `[PROPOSED]`
10. [10-contract-lifecycle-sequence.svg](diagrams/10-contract-lifecycle-sequence.svg) ([.mmd](diagrams/10-contract-lifecycle-sequence.mmd)) — `[IMPLEMENTED]`

### Verified Runtime Screenshots (`docs/evidence/observability/`)
- [01-prometheus-targets.png](evidence/observability/01-prometheus-targets.png)
- [02-prometheus-alerts-healthy.png](evidence/observability/02-prometheus-alerts-healthy.png)
- [03-grafana-operations-dashboard.png](evidence/observability/03-grafana-operations-dashboard.png)
- [04-prometheus-alert-firing.png](evidence/observability/04-prometheus-alert-firing.png)
- [05-alertmanager-firing.png](evidence/observability/05-alertmanager-firing.png)

---

## 9. Honest Limitations

1. **AWS Cloud, Autoscaling & Multi-Region DR (`docs/DEPLOYMENT_SCALING.md`):** Theoretical architecture and illustrative capacity estimates only — not provisioned or load-tested.
2. **Legacy Java Integration (`docs/LEGACY_JAVA_INTEGRATION.md`):** Theoretical ACL design and fictional contracts only — no live Java server or VPN exists.
3. **Expo Mobile Hardware Runtime (`apps/mobile`):** Verified via TypeScript, `expo-doctor`, Hermes `.hbc` bundle export, and Expo Web chrome viewport testing; **not** verified on physical Android/iOS hardware.
4. **GitHub Actions Remote Execution (`.github/workflows/ci.yml`):** Run `#3` (`c936786`) passed `Code Quality`, `Automated Unit & Integration Tests`, `Build Verification`, and `Semgrep SAST`, but failed `Gitleaks` on 2 heuristic documentation false positives (`LEGACY_JAVA_INTEGRATION.md`) and skipped `npm audit`. Remediated locally; full remote CI pass awaits commit, push, and re-verification.
5. **Scanned PDF OCR & External Alert Paging:** Image-only PDFs return an explicit `422` without OCR; Alertmanager stops at the local UI rather than emailing/SMSing external pagers.
