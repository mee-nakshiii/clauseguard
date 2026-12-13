# ClauseGuard — Production Cloud Deployment, Peak-Hour Scaling & Disaster Recovery Architecture

> **Architecture Status Notice:** ClauseGuard's core application, federated web MFEs, Expo mobile codebase, local Docker Compose persistence/messaging stack, CI security gates, and local Prometheus/Grafana/Alertmanager monitoring are **implemented and locally verified**. The AWS production topology, capacity calculations, and multi-region failover procedures in this document are **proposed reference designs** — no cloud infrastructure has been provisioned and no production load tests or multi-region failover drills have been executed.

---

## 1. Current Implemented Architecture Baseline (Verified Locally)

Before introducing cloud scaling components, this table distinguishes what exists and is verified today versus what remains proposed for production:

| Layer | Implemented Component | Verification Status | Production Adaptation Required |
| --- | --- | --- | --- |
| **Web Frontend** | `apps/web-shell` (`:5173`) + 4 independent Vite + `@module-federation/vite` remotes (`mfe-contract-vault` `:5174`, `mfe-review-approval` `:5175`, `mfe-renewal-alerts` `:5176`, `mfe-clauselens` `:5177`) | **Implemented & Verified** (independent builds + live Chrome CDP runtime loading) | Host static assets on Amazon S3 behind CloudFront + WAF with cache policies tailored to `remoteEntry.js` |
| **Mobile App** | `apps/mobile` (Expo SDK 58 / React Native single codebase for Android, iOS, Web) | **Implemented & Bundle/Web Verified** (`typecheck`, `expo-doctor`, Web E2E, `.hbc` bundles; **not** tested on physical Android/iOS hardware) | Distribute via TestFlight / App Store & Google Play Console; point `EXPO_PUBLIC_API_BASE_URL` to production ALB/CloudFront domain |
| **Shared Packages** | `@clauseguard/domain`, `@clauseguard/api-client`, `@clauseguard/ai-core` | **Implemented & Unit-Tested** (`npm test`, `typecheck`) | Published internally via workspace build in CI artifacts |
| **REST BFF** | `services/bff` (Node.js 22 + Express 5 + TypeScript) | **Implemented & Integration-Tested** (incl. RBAC, ownership isolation, `/ready`, `/metrics/prometheus`) | Deploy stateless ECS Fargate replicas behind ALB; switch rate limiter to Redis store & PDF storage to S3 |
| **SQL Persistence** | PostgreSQL 16 (`001_init.sql`, `002_events_and_reminders.sql`) | **Implemented & Verified** | Migrate to Amazon RDS PostgreSQL Multi-AZ + RDS Proxy / PgBouncer |
| **NoSQL & Genuine CDC** | MongoDB 7 replica set (`rs0`) + `services/cdc-worker` using `db.watch()` Change Streams + `cdc_checkpoints` | **Implemented & Integration-Tested** (live insert → RabbitMQ) | Migrate to MongoDB Atlas M30+ replica set; run `cdc-worker` as active-passive singleton with lease lock |
| **Cache** | Redis 7 (`dashboard/summary` & `deadlines/upcoming` 60s TTL + `SCAN` invalidation) | **Implemented & Tested** (`X-Cache: MISS -> HIT`) | Migrate to Amazon ElastiCache Redis Multi-AZ with TLS & AUTH |
| **Messaging & Reminders** | RabbitMQ 3.13 (`clauseguard.events`) + `services/event-worker` (`processed_events` idempotency, retries/DLQ, 60/30/15d reminders) | **Implemented & Tested** | Migrate to Amazon MQ for RabbitMQ; scale stateless consumers horizontally |
| **AI Provider** | `@google/genai` (`gemini-3.5-flash-lite` + fallback chain `gemini-3.1-flash-lite`, `gemini-3.5-flash`), untrusted input block, citation verification | **Implemented & Live-Tested** | Offload heavy document analyses from synchronous BFF HTTP requests to async worker jobs with circuit breaker |
| **PDF Storage** | Protected local filesystem (`./storage/pdfs/{enterprise,clauselens}/{uuid}.pdf`) | **Implemented Locally** | **Must move to encrypted Amazon S3 (`SSE-KMS`) before scaling BFF > 1 replica** |
| **CI & Security** | `.github/workflows/ci.yml` (ESLint 10, TS, tests, Semgrep, Gitleaks, `npm audit`) | **Configured & Locally Verified** (remote GitHub Actions run unconfirmed) | Add OIDC-based staging/prod deploy stages after merge to `main` |
| **Observability** | Pino JSON logs (`X-Request-Id` + correlation IDs), Prometheus, Alertmanager, Grafana (`ClauseGuard Operations`) | **Implemented & Locally Verified** (4 `UP` targets, live firing/recovery alert test) | Forward logs to CloudWatch/Loki; host Prometheus/Grafana in private ops VPC/EC2 or Managed Service |

---

## 2. Proposed Production Cloud Architecture (AWS Reference Topology)

> Diagram: [07-cloud-deployment-autoscaling.mmd](diagrams/07-cloud-deployment-autoscaling.mmd) *(PROPOSED)*

### Edge, Ingress & Static Frontend Hosting
- **Amazon Route 53:** Authoritative DNS with alias records to CloudFront (`app.clauseguard.example.com`, `mfe-*.clauseguard.example.com`, `api.clauseguard.example.com`) and active health checks for multi-region DR failover.
- **AWS WAF + ACM + Amazon CloudFront:** Terminates TLS 1.3 at the edge, applies OWASP core rule sets + rate-based IP protections against credential stuffing and upload floods, and caches frontend static assets globally.
- **Amazon S3 (5 Separate Prefixes / Buckets):** Hosts `apps/web-shell` and each of the 4 independent remote microfrontend builds (`mfe-contract-vault`, `mfe-review-approval`, `mfe-renewal-alerts`, `mfe-clauselens`) privately via Origin Access Control (OAC).

### Stateless Compute & Asynchronous Workers (Private App Subnets)
- **Application Load Balancer (ALB):** Internal/edge-verified HTTPS termination (`X-Forwarded-For`, `X-Request-Id` preservation) routing `/api/v1/*`, `/health`, and `/ready` to ECS Fargate targets via HTTP health checks on `/ready`.
- **Amazon ECS on AWS Fargate — `clauseguard-bff`:** Runs stateless Node.js 22 BFF containers across multiple Availability Zones (`desired >= 2`, `max = 12`). Because Fargate isolates container tasks with no shared local disk, local storage is eliminated.
- **Amazon ECS on AWS Fargate — `clauseguard-event-worker`:** Horizontally scalable RabbitMQ consumers (`1–6` tasks). Safe to run multiple replicas concurrently because idempotency uses PostgreSQL `INSERT ... ON CONFLICT (event_id) DO NOTHING` (`processed_events`) and reminder evaluation locks due rows using `FOR UPDATE OF d SKIP LOCKED` + `notifications.dedup_key`.
- **Amazon ECS on AWS Fargate — `clauseguard-cdc-worker`:** Runs as an **active-passive singleton** (`desired = 1`, `2` standby warm or `1` with lease lock in Redis/MongoDB) watching MongoDB Change Streams. Running multiple active readers against the same Change Stream without partitioning would duplicate change observations before downstream idempotency deduplicates them.

### Managed Stateful Data Tier (Private Isolated Data Subnets)
- **Amazon RDS for PostgreSQL 16 (Multi-AZ + RDS Proxy):** Synchronous standby replica across AZs for automated in-region AZ failover. RDS Proxy pools bursty Fargate BFF and Event Worker connections.
- **MongoDB Atlas (Dedicated M30+ 3-Node Replica Set via AWS PrivateLink):** Preserves native **MongoDB Change Streams** (`db.watch()`) used by `cdc-worker` — choosing Atlas over DocumentDB avoids subtle Change Stream resume-token incompatibilities.
- **Amazon ElastiCache for Redis 7 (Multi-AZ Replication Group):** Stores tenant-scoped dashboard and deadline caches with TLS in transit and Redis AUTH. Enables replacing the BFF's in-memory `express-rate-limit` store with `rate-limit-redis` when scaling beyond 1 BFF replica.
- **Amazon MQ for RabbitMQ (Active/Standby or Cluster Deployment):** Managed AMQP 0-9-1 broker hosting durable topic exchange `clauseguard.events`, `clauseguard.event-worker.queue`, and `clauseguard.event-worker.dlq`.
- **Amazon S3 Encrypted Document Bucket (`SSE-KMS`):** Private bucket (`Block Public Access = ON`) storing enterprise and ClauseLens PDFs under workspace-segregated prefixes (`enterprise/{orgId}/{uuid}.pdf`, `clauselens/{ownerUserId}/{uuid}.pdf`).
- **AWS Secrets Manager:** Injects `JWT_SECRET`, `GEMINI_API_KEY`, DB/broker credentials, and KMS key ARNs into ECS task definitions with automated rotation schedules.

### Mandatory Refactoring Before Horizontal BFF Scaling
Today, [pdfStorage.ts](../services/bff/src/services/pdfStorage.ts) writes uploaded PDFs to local disk (`config.PDF_STORAGE_DIR`). If two BFF containers run behind an ALB:
1. A PDF uploaded to `BFF-Replica-A` would return `404 PDF_NOT_FOUND` when downloaded from `BFF-Replica-B`.
2. Compensating cleanup on MongoDB/PostgreSQL rollback could fail across container restarts.

**Required Production Change:** Introduce an object-storage adapter interface (`PdfBlobStore`) backed by AWS SDK `S3Client` (`PutObject`, `GetObject` stream, `DeleteObject`) with `SSE-KMS` encryption before setting ECS `desiredCount > 1`. Preserve the current `%PDF-` magic-byte check, 15 MB size limit, and BFF-proxied authorization check (`GET /api/v1/contracts/:id/document`, `GET /api/v1/clauselens/documents/:id/document`) or short-lived pre-signed URLs strictly scoped after ownership validation.

### Independent Microfrontend Deployment, Versioning & Rollback
- Each remote MFE owns its own S3 path (`https://cdn.clauseguard.example.com/vault/`, `/review/`, `/alerts/`, `/lens/`). Updating `mfe-contract-vault` does **not** require rebuilding `web-shell` or the other 3 remotes.
- **Cache-Control Strategy:**
  - `remoteEntry.js` and `mf-manifest.json`: `Cache-Control: public, max-age=60, must-revalidate` (ensures browsers pick up new remote module pointers promptly).
  - Content-hashed JS/CSS chunks (`/assets/*.js`): `Cache-Control: public, max-age=31536000, immutable`.
- **Shared Contract Compatibility:** `@clauseguard/domain` and `@clauseguard/api-client` follow additive, backwards-compatible JSON schema evolution (`zod` optional fields) across BFF and MFEs. `web-shell` wraps each federated remote in a React ErrorBoundary + Suspense boundary (`apps/web-shell`), isolating UI crashes if an individual remote fails to load.
- **Instant Rollback:** S3 Bucket Versioning keeps prior `remoteEntry.js` versions; rolling back an incompatible remote restores the prior `remoteEntry.js` pointer and invalidates `/vault/remoteEntry.js` in CloudFront in under 60 seconds.

### Mobile Application Distribution (Separate from Web MFEs)
`apps/mobile` (`Expo SDK 58`) is **not** hosted on the S3 MFE buckets:
- Native binaries (`.ipa` / `.aab`) are compiled cleanly via **EAS Build** in CI and distributed through **Apple App Store / TestFlight** and **Google Play Console (Internal -> Beta -> Production tracks)**.
- Mobile API calls target `https://api.clauseguard.example.com` directly (`EXPO_PUBLIC_API_BASE_URL`), bypassing CloudFront static S3 origins.
- Native runtime changes (Expo SDK upgrades, `expo-document-picker`, `expo-secure-store`) require store review; JS-only bug fixes matching the native binary runtime fingerprint can ship via staged EAS Update rollouts.

### Private Networking & Operational Observability in Cloud
- **VPC Isolation:** Public subnets contain only NAT Gateways and the ALB. ECS Fargate BFF/worker tasks sit in private application subnets; RDS, Atlas PrivateLink endpoints, ElastiCache, and Amazon MQ sit in isolated data subnets with inbound rules restricted strictly to the app subnet Security Groups.
- **Centralized Logging & Monitoring:** ECS `awslogs` driver ships Pino JSON logs (`service`, `requestId`, `correlationId`, redacted secrets/documents) to CloudWatch Logs / Grafana Loki. An internal Prometheus server (in a private ops subnet) scrapes ECS Service Discovery endpoints for BFF (`:4000/metrics/prometheus`), CDC Worker (`:9101`), and Event Worker (`:9102`), feeding Grafana dashboards and Alertmanager notifications (PagerDuty/Slack/Opsgenie configured in production).

### Staged CI/CD Rollout & Rollback
1. Existing [ci.yml](../.github/workflows/ci.yml) runs `code_quality`, `automated_tests`, `security_scanning`, and `build_verification` on PRs and pushes to `main`.
2. Proposed CD extension pushes signed container images (`bff`, `cdc-worker`, `event-worker`) to Amazon ECR and syncs static builds to S3.
3. Deploys automatically to **Staging**, runs smoke + migration verification (`bff:migrate`), and requires manual approval / automated canary health check (5% → 25% → 100% ALB target weights; ECS deployment circuit breaker rolls back automatically if `/ready` fails or 5xx alerts fire).

---

## 3. Peak-Hour Autoscaling & Capacity Planning (Illustrative Model)

> **Benchmark Disclaimer:** Every RPS throughput limit, CPU headroom factor, and replica count below is an **illustrative planning assumption** derived from ClauseGuard's workload profile — **not** measured load-test benchmark output. Production limits must be verified via controlled load tests (e.g., k6) against RDS, MongoDB Atlas, and Gemini API quotas prior to launch.

### Workload Assumptions

| Dimension | Normal Business Hours | Peak Business Hours | Quarter-End Burst |
| --- | --- | --- | --- |
| Enterprise Organizations | `250` tenants | `250` tenants | `250` tenants |
| Registered Users (`12,500` enterprise + `15,000` ClauseLens) | `27,500` total | `27,500` total | `27,500` total |
| Concurrent Active Users | `400` | `1,800` | `3,000` |
| Avg API Requests / Active User / Min | `6 req/min` (`0.1 RPS/user`) | `6 req/min` (`0.1 RPS/user`) | `6 req/min` (`0.1 RPS/user`) |
| **Estimated HTTP API Throughput** | **`40 RPS`** | **`180 RPS`** | **`300 RPS`** |
| Protected PDF Uploads (avg `1.5 MB`) | `4 PDFs/min` | `24 PDFs/min` | `40 PDFs/min` |
| AI Analyses & ClauseLens Q&A Calls | `6 calls/min` | `35 calls/min` | `60 calls/min` |
| Scheduled 60/30/15d Reminder Sweeps | Background `60s` / daily cron | Up to `300` notifications/sweep | Up to `600` notifications/sweep |

### Per-Replica Capacity Formula & Worked Example

- **Illustrative BFF Task Spec (`1 vCPU / 2 GB RAM` ECS Fargate):** Assumes **`50 RPS`** sustainable throughput per replica for mixed REST/cache/DB traffic (assuming long-running AI calls are offloaded to workers in production rather than blocking HTTP slots for 15–45s).
- **Safety Headroom Factor:** **`70%`** target utilization (`30%` headroom for GC pauses, traffic jitter, and rolling deploys):
  $$\text{Effective RPS per Replica} = 50 \times 0.70 = 35\text{ RPS}$$
- **Replica Count Formula:**
  $$\text{Replicas} = \max\left(2,\; \left\lceil \frac{\text{Target RPS}}{35} \right\rceil\right)$$
  *(Minimum `2` replicas enforced for Multi-AZ high availability.)*

| Traffic Tier | Target RPS | Exact Formula | Calculated BFF Replicas | Effective Buffered Capacity |
| --- | --- | --- | --- | --- |
| **Normal** | `40 RPS` | `ceil(40 / 35) = 2` | **`2` replicas** | `70 RPS` (buffered) / `100 RPS` ceiling |
| **Peak** | `180 RPS` | `ceil(180 / 35) = 6` | **`6` replicas** | `210 RPS` (buffered) / `300 RPS` ceiling |
| **Burst** | `300 RPS` | `ceil(300 / 35) = 9` | **`9` replicas** | `315 RPS` (buffered) / `450 RPS` ceiling |
| **Configured Max** | `<= 420 RPS` | ECS Auto Scaling `maxCapacity` | **`12` replicas** | **`420 RPS` buffered / `600 RPS` theoretical ceiling** |

### Bottleneck Analysis & Scaling Strategy

| Subsystem | Bottleneck Risk at Scale | Mitigation Strategy |
| --- | --- | --- |
| **PostgreSQL** | Exhaustion of `max_connections` when Fargate scales `6–12` BFF + `6` worker tasks (`pool max` per task) | **Horizontal/Pooling:** Deploy **RDS Proxy** in front of RDS PostgreSQL; **Vertical:** scale RDS instance tier (`2 -> 8 vCPU`) when CPU > `70%` |
| **MongoDB** | Concurrent `extracted_documents` multi-page JSON writes + `clause_analyses` queries | Compound indexes (`organizationId + contractId`, `ownerUserId + createdAt`); Atlas M30→M50 vertical tiering or read secondaries for read-heavy analysis fetches |
| **Redis** | Cache stampede when `60s` TTL expires or cache invalidation runs on active tenants | Singleflight/jittered TTLs (`60s +/- 10s`); `SCAN`-based key cleanup stays bounded by per-org key count (`dashboard` + `deadlines:{days}`) |
| **RabbitMQ** | Unacked message backlog during contract batch imports or renewal bursts | Horizontally autoscale `event-worker` replicas (`prefetch=10`), keep `contract.*` and `cdc.*` fast-path separated from slow AI jobs |
| **PDF Extraction (`unpdf`)** | CPU/memory spikes parsing 50+ page PDFs inside BFF request loop | Enforce 15 MB upload cap; move `unpdf` + AI extraction into async worker queue (`202 Accepted`) with bounded worker concurrency (`p-limit`) |
| **Gemini API Quotas & Latency** | Rate limits (`429`) and transient load (`503`) under `35–60 calls/min` bursts | Existing bounded exponential-backoff retries + fallback chain (`gemini-3.5-flash-lite` -> `3.1-flash-lite` -> `3.5-flash`); add **proposed** Redis circuit breaker & token-bucket rate queue |
| **Object Storage (S3)** | BFF memory buffering (`multer.memoryStorage()`) on concurrent 15 MB uploads | Stream PDF uploads/downloads or issue short-lived S3 pre-signed PUT/GET URLs after BFF authorization |

### Horizontal vs. Vertical Scaling & Proposed Production Resilience
- **Horizontal Scaling:** Applied to stateless `bff` (`2–12` tasks) and `event-worker` (`1–6` tasks), plus CloudFront/S3 static edge capacity.
- **Vertical Scaling:** Applied to primary stateful stores (RDS PostgreSQL CPU/RAM/IOPS, MongoDB Atlas tier, ElastiCache node size) before introducing sharding complexity.
- **Autoscaling Signals:**
  - BFF Target Tracking: ECS CPU utilization `> 65%`, ALB `RequestCountPerTarget > 2,000 req/min`, or `ALB TargetResponseTime p95 > 400ms`.
  - Event Worker Target Tracking: RabbitMQ `clauseguard.event-worker.queue` ready message depth `> 50` per worker or oldest unacked message age `> 30s`.
- **Proposed Production Hardening (Not Yet Implemented in MVP):**
  1. **Async AI Processing Pipeline:** `POST .../analyze` enqueues a `document.analysis.requested` RabbitMQ job (`202 Accepted`) so HTTP BFF threads do not wait 5–45s on external LLM responses.
  2. **Distributed Rate Limiting:** Swap in-memory `express-rate-limit` for `rate-limit-redis` so `300/min` and `60/min` limits hold accurately across `2–12` BFF tasks.
  3. **Circuit Breaker & Backpressure:** Open circuit for `30s` on repeated Gemini `503`/`429` errors so queued jobs pause smoothly without exhausting BFF worker pools.

---

## 4. Multi-Region High Availability & Disaster Recovery

> Diagram: [08-multi-region-ha-dr.mmd](diagrams/08-multi-region-ha-dr.mmd) *(PROPOSED)*

ClauseGuard proposes an **Active Primary Region (`us-east-1`) + Warm-Standby Region (`us-west-2`)** architecture. Within each region, compute and databases span multiple Availability Zones (Multi-AZ).

### Explicit Recovery Objectives (Targets, Not Verified Guarantees)

| Objective | Illustrative Target | Underlying Mechanism | Honest Caveat |
| --- | --- | --- | --- |
| **RTO (Recovery Time Objective)** | **`<= 15 minutes`** | Route 53 failover + controlled DB promotion + ECS standby scale-up + warm static assets | Dependent on human or automated DNS TTL (`60s`), RDS cross-region promotion time, and DNS propagation |
| **RPO — PostgreSQL & MongoDB** | **`<= 60 seconds`** *(up to `5 min` under severe partition)* | Asynchronous RDS Read Replica replication + MongoDB Atlas cross-region analytics/electable secondary | Cross-region DB replication is **asynchronous**; committed writes in the last seconds prior to sudden primary loss can be lost |
| **RPO — S3 Contract PDFs** | **`<= 15 minutes`** | Amazon S3 Cross-Region Replication (CRR) with `Replication Time Control (RTC)` optional for `<15 min` SLA | Unreplicated latest PDFs require user re-upload or legacy archive re-sync if primary region storage is permanently lost |

### Component-by-Component Continuity Strategy
- **Multi-AZ vs. Multi-Region:** Normal single-AZ hardware failures are absorbed automatically inside `us-east-1` with near-zero downtime (RDS Multi-AZ synchronous standby, Atlas 3-node AZ quorum, ElastiCache Multi-AZ). Regional failover activates **only** on total primary-region outage.
- **PostgreSQL & Split-Brain Prevention:** `us-west-2` runs an asynchronous RDS Read Replica (read-only until promoted). Before promoting standby to writable primary, operator runbook/automation **fences** `us-east-1` (`bff` scaled to `0` or SG write block + Route 53 weights shifted `0/100`) to prevent dual-primary split-brain writes.
- **MongoDB Atlas & Change Stream Checkpoint Recovery:** Atlas spans `us-east-1` (2 electable nodes) + `us-west-2` (2 electable nodes + 1 tie-breaker/arbitration setup across regions or dedicated primary-preferred topology). Wait: when `cdc-worker` fails over to `us-west-2`, it reads `cdc_checkpoints` (`resumeToken`). If the saved `resumeToken` was invalidated (`ChangeStreamHistoryLost`) or preceded the failover gap, `cdc-worker` clears the stale token and triggers a **bounded timestamp reconciliation scan** over documents with `updatedAt >= checkpoint.updatedAt - 10 minutes`, re-emitting safe metadata events without losing downstream sync.
- **S3 PDFs:** S3 CRR replicates encrypted objects and KMS metadata to `us-west-2` using region-local KMS replica keys.
- **Redis Caches:** Redis in `us-west-2` stays independent (cold at minimal tier during standby). No cross-region cache replication is required — `dashboard/summary` and `deadlines/upcoming` rebuild seamlessly on first miss from promoted PostgreSQL.
- **RabbitMQ & Idempotent Replay:** `us-west-2` runs a pre-provisioned Amazon MQ broker with `clauseguard.events` topology already declared (mirrored exchanges/queues across regions are **not** zero-loss). After regional failover, `event-worker` reconciles any missed events during the RPO window via PostgreSQL deadline sweeps (`evaluateRenewalReminders()` automatically catches overdue `UPCOMING` deadlines via `due_date <= CURRENT_DATE`!) and MongoDB `updatedAt` sweeps. Existing `processed_events` (`ON CONFLICT DO NOTHING`) and `notifications.dedup_key` guarantee replayed events never create duplicate alerts.
- **Leader Election / Worker Activation:** `cdc-worker` and `event-worker` in `us-west-2` remain scaled at `0` tasks during normal operation (warm-standby), and acquire a lease lock in PostgreSQL/Redis (`service_leases`) on activation so standby and recovering primary workers cannot double-process.

### Step-by-Step Regional Failover Sequence
1. **Detect & Verify:** Route 53 external health check on `https://api-east.clauseguard.example.com/ready` fails consecutively for `60s`; on-call engineer confirms genuine primary-region degradation (avoiding false failover on transient BFF deploy).
2. **Fence Primary Writes:** Drain/revoke write ingress in `us-east-1` (scale ECS `bff`, `cdc-worker`, `event-worker` to `0` if API control plane is reachable, or drop ALB ingress) to eliminate split-brain risk.
3. **Promote Data Tier in `us-west-2`:** Promote RDS PostgreSQL cross-region Read Replica to standalone writable primary; verify MongoDB Atlas election completes in `us-west-2`.
4. **Update Secrets / Endpoints & Scale Compute:** Verify `us-west-2` Secrets Manager points ECS task definitions to the promoted RDS endpoint, scale `bff` (`2–6` tasks), `event-worker` (`2` tasks), and `cdc-worker` (`1` task) in `us-west-2`.
5. **Flip DNS & Verify:** Route 53 shifts `api.clauseguard.example.com` and S3 CloudFront origins to `us-west-2` (`TTL 60s`). Verify `/ready` returns `200`.
6. **Post-Failover Reconciliation:** Run one timestamp-bounded reconciliation scan (`cdc_checkpoints` + `renewal_deadlines` missed window sweep) and verify zero orphaned contracts via compensating audit query.
7. **Backup & Restore Drills:** Automated daily RDS snapshots + MongoDB continuous snapshots copied cross-region; restore procedures tested **quarterly** in an isolated sandbox VPC to measure actual RTO/RPO rather than assuming targets.
