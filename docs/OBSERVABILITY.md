# ClauseGuard — Observability, Structured Logging, Metrics & Alerting

> **Verification Scope:** All logging, metrics, Prometheus target scrapes, Grafana provisioning, and alert firing/recovery were verified locally against running BFF, CDC worker, Event worker, Docker Compose core infrastructure, and the lightweight observability stack on Windows 11 + Docker Desktop. Remote CI run `#3` (`c936786`) passed `Code Quality`, `Automated Unit & Integration Tests`, `Build Verification`, and `Semgrep SAST`; full remote `security_scanning` completion awaits re-running GitHub Actions after remediating the 2 heuristic Gitleaks documentation false positives.

---

## 1. Observability Architecture

ClauseGuard pairs three lightweight, self-hosted observability containers defined in [docker-compose.observability.yml](../docker-compose.observability.yml) with instrumentation across the REST BFF (`services/bff`) and both background workers (`services/cdc-worker` and `services/event-worker`):

| Component | Endpoint / UI | Host Port | Role |
| --- | --- | --- | --- |
| **ClauseGuard BFF** | `/health`, `/ready`, `/metrics`, `/metrics/prometheus` | `4000` (`0.0.0.0`) | HTTP latency/throughput, auth rejections, Redis cache hits/misses, PDF upload outcomes, AI outcomes/retries/fallbacks, RabbitMQ publish counts |
| **MongoDB CDC Worker** | `/health`, `/metrics`, `/metrics/prometheus` | `9101` (`0.0.0.0`) | Change Stream events observed, RabbitMQ publish outcomes, duplicate token skips, MongoDB/RabbitMQ connectivity & heartbeat |
| **RabbitMQ Event Worker** | `/health`, `/metrics`, `/metrics/prometheus` | `9102` (`0.0.0.0`) | Events consumed (`cdc`, `contract`), duplicates prevented (`processed_events`), 60/30/15-day reminder runs & triggers, reminder failures, Postgres/Redis/RabbitMQ connectivity |
| **Prometheus (`v2.55.1`)** | `http://127.0.0.1:9090` | `9090` (`127.0.0.1`) | Scrapes `host.docker.internal:4000`, `:9101`, `:9102` every `10s`; evaluates 7 operational alert rules |
| **Alertmanager (`v0.27.0`)** | `http://127.0.0.1:9093` | `9093` (`127.0.0.1`) | Receives firing alerts from Prometheus into the `local-ops-ui` receiver |
| **Grafana OSS (`11.4.0`)** | `http://127.0.0.1:3000` | `3000` (`127.0.0.1`) | Pre-provisioned Prometheus datasource (`clauseguard-prometheus`) and `ClauseGuard Operations` dashboard (`clauseguard-ops`) |

### Security & Resource Boundaries
- Prometheus, Alertmanager, and Grafana bind strictly to `127.0.0.1` on the host.
- Anonymous Grafana sign-up/access is disabled; local development credentials come from `.env` / defaults (`admin` / `clauseguard_grafana_dev_password` — **development-only, change for any shared environment**).
- Container resource caps (`256m` Prometheus, `96m` Alertmanager, `256m` Grafana) keep total footprint lightweight for a 16 GB RAM laptop.
- Metric labels use strictly low-cardinality dimensions (`method`, normalized Express `route`, `status_class`, `workspace`, `collection`, `operation`, `deadline_type`). User IDs, document IDs, raw URLs, and contract text are never placed in metric labels.

---

## 2. Structured Logging & Correlation Propagation

All three backend Node.js services emit Pino JSON logs with ISO-8601 timestamps, string severity levels (`level`), and explicit `service` identifiers (`clauseguard-bff`, `clauseguard-cdc-worker`, `clauseguard-event-worker`):

- **Request ID (`X-Request-Id`):** Assigned/propagated per HTTP request in [requestId.ts](../services/bff/src/middleware/requestId.ts) and attached to every `pino-http` access log, error log, and PostgreSQL `audit_events.request_id`.
- **Async Correlation IDs:**
  - BFF-emitted RabbitMQ events (`contract.created`, `contract.document.uploaded`, `contract.approval.requested`, `contract.approval.decided`) carry `req.requestId` in both the JSON payload (`correlationId`) and AMQP `correlationId` / `messageId` properties ([rabbitmq/client.ts](../services/bff/src/db/rabbitmq/client.ts)).
  - MongoDB Change Streams CDC events set `correlationId = contractId || documentId` in payload metadata and AMQP properties ([cdc-worker/src/index.ts](../services/cdc-worker/src/index.ts)).
  - Event worker extracts `correlationId`, logs `eventType`, `eventId`, `correlationId`, `durationMs`, and `status` (`success | duplicate | retry | failure`), and preserves `correlationId` across retries, DLQ routing, and `deadline.reminder.triggered` events.
- **Redaction Policy:** Sensitive paths (`req.headers.authorization`, `req.headers.cookie`, `*.password`, `*.passwordHash`, `*.token`, `*.jwt`, `*.apiKey`, `*.secret`, `*.prompt`, `*.documentText`, `*.extractedText`, `*.rawText`, `*.originalText`, `*.excerpt`, `*.pages`) are redacted to `[REDACTED]`.

---

## 3. Operational Metrics Catalog (Implemented vs. Future)

### Actually Implemented & Collected Metrics

**BFF (`/metrics/prometheus`; JSON snapshot preserved at `/metrics`):**
- `clauseguard_service_up{service="bff"}`
- `clauseguard_process_uptime_seconds{service="bff"}`
- `clauseguard_http_requests_total{method,route,status_class}`
- `clauseguard_http_request_duration_seconds_{bucket,sum,count}{method,route}`
- `clauseguard_http_errors_total{status_class,status_code}`
- `clauseguard_auth_failures_total{reason}` (`invalid_credentials`, `missing_token`, `invalid_token`, `user_not_found`, `forbidden_role`, `forbidden_org`, `forbidden_ownership`)
- `clauseguard_redis_cache_requests_total{cache,outcome}` (`dashboard_summary`, `upcoming_deadlines`, `hit` / `miss`)
- `clauseguard_pdf_uploads_total{workspace,outcome}` (`enterprise` / `clauselens`, `extracted` / `scanned_or_failed` / `rejected`)
- `clauseguard_ai_requests_total{workspace,operation,origin,outcome}` (`LIVE_AI`, `FALLBACK_DETERMINISTIC`, `ERROR`)
- `clauseguard_ai_retries_total{provider,reason}` & `clauseguard_ai_fallbacks_total{from_model,to_model}`
- `clauseguard_rabbitmq_events_published_total{source="bff",outcome}`

**CDC Worker (`:9101/metrics/prometheus`):**
- `clauseguard_service_up{service="cdc-worker"}`, `clauseguard_process_uptime_seconds{service="cdc-worker"}`
- `clauseguard_worker_connectivity_status{service="cdc-worker",dependency="mongodb"|"rabbitmq"}`
- `clauseguard_worker_last_heartbeat_timestamp_seconds{service="cdc-worker"}`
- `clauseguard_cdc_changes_observed_total{collection,operation}`
- `clauseguard_cdc_events_published_total{collection,outcome}`
- `clauseguard_cdc_duplicates_skipped_total`, `clauseguard_cdc_stream_errors_total`

**Event Worker (`:9102/metrics/prometheus`):**
- `clauseguard_service_up{service="event-worker"}`, `clauseguard_process_uptime_seconds{service="event-worker"}`
- `clauseguard_worker_connectivity_status{service="event-worker",dependency="postgres"|"redis"|"rabbitmq"}`
- `clauseguard_worker_last_heartbeat_timestamp_seconds{service="event-worker"}`
- `clauseguard_event_worker_consumed_total{routing_prefix,outcome}` (`cdc` / `contract` / `other`, `success` / `duplicate` / `retry` / `dlq`)
- `clauseguard_event_worker_duplicates_prevented_total`
- `clauseguard_renewal_reminders_runs_total{outcome}`
- `clauseguard_renewal_reminders_generated_total{deadline_type,overdue}`
- `clauseguard_renewal_reminders_failures_total`

### Proposed Future Metrics (Not Implemented in MVP)
- Database connection pool saturation & slow-query duration histograms (`pg`, `mongodb` driver pools).
- RabbitMQ queue depth / unacked message count via `rabbitmq_exporter`.
- Distributed OpenTelemetry trace spans across BFF → RabbitMQ → Worker → Gemini API.

---

## 4. Operational Alert Rules vs. Business Renewal Reminders

ClauseGuard separates **infrastructure health alerts** from **business contract deadline notifications**:

- **Business Renewal Reminders (`services/event-worker/src/reminders.ts`):** Scheduled 60/30/15-day cancellation notice and expiry reminders persisted in PostgreSQL `notifications` and `audit_events` for Legal, Finance, and Department Owner reviewers (`dedup_key` idempotency).
- **Operational Infrastructure Alerts (`infra/observability/prometheus/alerts.yml`):** Evaluated every `10s` by Prometheus and routed to Alertmanager `local-ops-ui`:
  1. `ClauseGuardBffUnavailable` (`up{job="clauseguard-bff"} == 0` for `20s`, `critical`)
  2. `ClauseGuardCdcWorkerUnavailable` (`up == 0` or `mongodb`/`rabbitmq` connectivity `== 0` for `20s`, `critical`)
  3. `ClauseGuardEventWorkerUnavailable` (`up == 0` or `postgres`/`rabbitmq` connectivity `== 0` for `20s`, `critical`)
  4. `ClauseGuardElevatedHttp5xxRate` (`5xx / total > 5%` with `>= 3` 5xx errors in `2m` for `30s`, `warning`)
  5. `ClauseGuardEventProcessingFailures` (RabbitMQ retry/DLQ or CDC publish failures `>= 1` in `5m` for `30s`, `warning`)
  6. `ClauseGuardRenewalReminderFailures` (`clauseguard_renewal_reminders_failures_total` increase `>= 1` in `5m` for `15s`, `critical`)
  7. `ClauseGuardRepeatedAiFailures` (`>= 3` AI failures in `5m` for `30s`, `warning`)

> **External Delivery Disclosure:** Alertmanager routes alerts to the local Alertmanager UI (`http://127.0.0.1:9093`) only. External SMTP email, Slack, SMS, or PagerDuty webhook integrations are intentionally **not** configured for this local hackathon MVP.

---

## 5. Business Analytics & Audit Trail Verification

- **Enterprise Dashboard (`GET /api/v1/dashboard/summary`):** Verified against PostgreSQL & Redis (`X-Cache: MISS -> HIT`) returning active contract count, annualized vendor spend, 30/60-day notice deadlines, 90-day renewals, pending approvals, and department spend breakdown (`Engineering`, `Security`). Strictly tenant-scoped by `organizationId` — personal ClauseLens documents are never aggregated into enterprise analytics or org `audit_events`.
- **Audit Trail (`GET /api/v1/audit-events`):** Verified recording lifecycle actions (`USER_LOGIN`, `CONTRACT_CREATED`, `CONTRACT_PDF_UPLOADED`, `CONTRACT_AI_ANALYZED`, `CHECKLIST_ITEM_UPDATED`, `APPROVAL_REQUESTED`, `APPROVAL_APPROVED`, `DEADLINE_REMINDER_TRIGGERED`) with actor role, workspace scope, and `request_id`.

---

## 6. Startup, Shutdown & Validation Commands (PowerShell)

```powershell
# Start lightweight observability stack (requires core infra & host BFF/workers running)
npm run obs:up

# Check observability container status
npm run obs:ps

# Validate Prometheus config, alert rules, and Alertmanager config
docker run --rm --entrypoint promtool -v "${PWD}/infra/observability/prometheus:/etc/prometheus:ro" prom/prometheus:v2.55.1 check config /etc/prometheus/prometheus.yml
docker run --rm --entrypoint promtool -v "${PWD}/infra/observability/prometheus:/etc/prometheus:ro" prom/prometheus:v2.55.1 check rules /etc/prometheus/alerts.yml
docker run --rm --entrypoint amtool -v "${PWD}/infra/observability/alertmanager:/etc/alertmanager:ro" prom/alertmanager:v0.27.0 check-config /etc/alertmanager/alertmanager.yml

# Stop observability stack without affecting core DB containers or volumes
npm run obs:down
```

---

## 7. Verification Evidence & Screenshots

Captured locally during Milestone 6 verification under `docs/evidence/observability/`:
- `01-prometheus-targets.png` — All 4 targets (`clauseguard-bff`, `clauseguard-cdc-worker`, `clauseguard-event-worker`, `prometheus`) reporting `UP`.
- `02-prometheus-alerts-healthy.png` — All 7 operational rules loaded cleanly (`Inactive (7)`).
- `03-grafana-operations-dashboard.png` — Provisioned `ClauseGuard Operations` dashboard showing live BFF throughput/latency, Redis `75.0%` hit ratio, live Gemini enterprise analysis (`LIVE_AI`), MongoDB CDC `clause_analyses.insert` observation, RabbitMQ `cdc` consumption, and `7` successful reminder evaluations.
- `04-prometheus-alert-firing.png` — Controlled reversible alert test (`ClauseGuardCdcWorkerUnavailable` transitioning to `FIRING` after pausing `:9101` beyond `20s`).
- `05-alertmanager-firing.png` — Firing alert received in Alertmanager `local-ops-ui` before immediately restoring the CDC worker and confirming auto-resolution.
