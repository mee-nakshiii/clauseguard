# ClauseGuard — Secure Legacy Enterprise Java Integration Architecture

> **Architecture Status Notice:** This document specifies a **proposed production integration design** for connecting ClauseGuard to hypothetical on-premises legacy Java enterprise systems. No live legacy Java server, SOAP endpoint, site-to-site VPN, or enterprise procurement connector has been implemented in this hackathon MVP, and all API payloads below use fictional data.

---

## 1. Integration Objectives & Anti-Corruption Boundary

Large enterprises adopting ClauseGuard typically retain existing on-premises Java systems:
1. **On-Premises Java Procurement System** (e.g., Spring Boot / Java EE REST services) managing vendor master records, cost centers, and purchase order approvals.
2. **On-Premises Java Contract Archive** (REST or legacy SOAP/XML document management gateway) storing historical signed PDFs and legacy contract references.

**Architectural Principle:** ClauseGuard's public-facing REST BFF (`services/bff`) **never** opens a direct JDBC/ODBC database connection to on-premises databases and **never** imports legacy database schemas into `@clauseguard/domain`. Instead, a dedicated **Legacy Integration Adapter (`services/legacy-adapter`, proposed)** operates inside private VPC subnets over an encrypted hybrid tunnel as an **anti-corruption layer (ACL)**:

> Diagram: [09-secure-legacy-java-integration.mmd](diagrams/09-secure-legacy-java-integration.mmd) *(PROPOSED)*

---

## 2. System of Record & Data Ownership Boundaries

| Data Domain | Authoritative Owner | ClauseGuard Behavior | Sync Direction |
| --- | --- | --- | --- |
| **Vendor Master Data** (ERP vendor ID, legal entity, status) | **Legacy Java Procurement** | Stored as synchronized read-only master fields mapped via `legacy_vendor_id` | Legacy → ClauseGuard (incremental sync) |
| **Historical Contract PDFs & Legacy Metadata** | **Legacy Java Contract Archive** | Copied via validated `%PDF-` stream into encrypted ClauseGuard S3/storage and extracted into MongoDB | Legacy → ClauseGuard (initial backfill + delta sync) |
| **New Contract Lifecycle Metadata, Clause Checklists & AI Suggestions** | **ClauseGuard** | Created, validated, and versioned inside ClauseGuard PostgreSQL & MongoDB | ClauseGuard authoritative |
| **Human Review & Department Approval Decisions** | **ClauseGuard** (`Legal`, `Finance`, `Department Owner`) | Recorded via strict RBAC + `approval_requests`; AI never auto-approves | ClauseGuard → Legacy (async status callback) |
| **60/30/15-Day Cancellation Deadlines & Alerts** | **ClauseGuard** (`event-worker`) | Computed and deduplicated in PostgreSQL `renewal_deadlines` & `notifications` | ClauseGuard authoritative |
| **Personal ClauseLens Consumer Workspace** | **ClauseGuard (Consumer Isolated)** | **Zero** connectivity or visibility to/from any legacy enterprise integration | Strictly isolated (`ownerUserId`) |

---

## 3. Protocol Support (REST/JSON & SOAP/XML Compatibility)

- **Primary Protocol — REST/JSON:** Consumes paginated JSON endpoints over TLS/mTLS (`application/json`).
- **Legacy Protocol — SOAP/XML Compatibility:** For older Java EE / JAX-WS endpoints exposing WSDL contracts (e.g., `ContractArchiveService`), the Legacy Integration Adapter hosts an isolated SOAP client module that:
  - Validates XML payloads strictly against pinned XSD schemas (XML External Entity / XXE parsing disabled).
  - Extracts MTOM or base64-encoded PDF attachments up to ClauseGuard's `MAX_PDF_SIZE_MB` (`15 MB`) cap.
  - Translates SOAP envelopes into canonical `@clauseguard/domain` TypeScript DTOs before publishing internal events or calling internal BFF ingestion endpoints.

---

## 4. Hypothetical Legacy Java API Contracts (Fictional Data)

All examples below use strictly fictional identifiers (`VND-8841`, `CNT-2026-019`) and illustrate the contract between the Java systems and ClauseGuard's Anti-Corruption Layer.

### 4.1 List Vendors (`GET /api/vendors`)
Supports cursor or timestamp-based incremental polling (`updatedSince`, `cursor`, `limit`).

```http
GET /api/vendors?updatedSince=2026-12-01T00:00:00Z&limit=50 HTTP/1.1
Host: procurement-gw.internal.example.local
Authorization: Bearer <oauth2-client-credentials-token>
Accept: application/json
```

**Sample Response (`200 OK`):**
```json
{
  "items": [
    {
      "vendorId": "VND-8841",
      "legalName": "Northwind Analytics Inc.",
      "category": "SaaS / Analytics",
      "primaryContactEmail": "billing@northwind-demo.invalid",
      "status": "ACTIVE",
      "costCenter": "ENG-410",
      "updatedAt": "2026-12-10T14:22:10Z"
    }
  ],
  "nextCursor": "eyJ0cyI6IjIwMjYtMTItMTBUMTQ6MjI6MTBaIiwiaWQiOiJWTkQtODg0MSJ9",
  "hasMore": false
}
```

### 4.2 Get Single Vendor (`GET /api/vendors/{vendorId}`)

```http
GET /api/vendors/VND-8841 HTTP/1.1
Host: procurement-gw.internal.example.local
Authorization: Bearer <oauth2-client-credentials-token>
```

**Sample Response (`200 OK`):**
```json
{
  "vendorId": "VND-8841",
  "legalName": "Northwind Analytics Inc.",
  "category": "SaaS / Analytics",
  "primaryContactEmail": "billing@northwind-demo.invalid",
  "taxClassification": "CORP",
  "status": "ACTIVE",
  "updatedAt": "2026-12-10T14:22:10Z"
}
```

### 4.3 List Historical Contracts (`GET /api/contracts`)

```http
GET /api/contracts?updatedSince=2026-12-01T00:00:00Z&limit=25 HTTP/1.1
Host: contract-archive.internal.example.local
Authorization: Bearer <oauth2-client-credentials-token>
```

**Sample Response (`200 OK`):**
```json
{
  "items": [
    {
      "contractId": "CNT-2026-019",
      "vendorId": "VND-8841",
      "title": "Northwind Software Vendor Agreement (Legacy Ref)",
      "departmentCode": "ENG",
      "annualAmount": 48000,
      "currencyCode": "USD",
      "billingFrequency": "ANNUAL",
      "effectiveDate": "2026-01-15",
      "expirationDate": "2027-01-14",
      "autoRenewFlag": "Y",
      "noticeDays": 60,
      "documentSha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      "updatedAt": "2026-12-05T09:15:00Z"
    }
  ],
  "nextCursor": null,
  "hasMore": false
}
```

### 4.4 Get Contract Metadata (`GET /api/contracts/{contractId}`)

```http
GET /api/contracts/CNT-2026-019 HTTP/1.1
Host: contract-archive.internal.example.local
Authorization: Bearer <oauth2-client-credentials-token>
```

**Sample Response (`200 OK`):** Same single-item JSON payload shown in `items[0]` above plus `archiveLocationKey` and `lifecycleState: "EXECUTED"`.

### 4.5 Retrieve Protected Contract PDF (`GET /api/contracts/{contractId}/document`)

```http
GET /api/contracts/CNT-2026-019/document HTTP/1.1
Host: contract-archive.internal.example.local
Authorization: Bearer <oauth2-client-credentials-token>
Accept: application/pdf
```

**Sample Response (`200 OK`):**
```http
HTTP/1.1 200 OK
Content-Type: application/pdf
Content-Length: 42819
X-Document-Sha256: e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855

%PDF-1.4 ... <binary PDF stream>
```
*(Adapter verifies `%PDF-` signature, max 15 MB size limit, and SHA-256 digest before storing in encrypted ClauseGuard storage and queueing page extraction; legacy PDF content is treated strictly as untrusted input by `@clauseguard/ai-core`.)*

### 4.6 Synchronize Approved Contract Status Back (`POST /api/contracts/{contractId}/status`)
Emitted **only** after an authorized human reviewer approves or rejects a workflow inside ClauseGuard (`contract.approval.decided` event on RabbitMQ) — **never** triggered by AI output.

```http
POST /api/contracts/CNT-2026-019/status HTTP/1.1
Host: procurement-gw.internal.example.local
Authorization: Bearer <oauth2-client-credentials-token>
Content-Type: application/json
Idempotency-Key: c9d2a1b4-8b9f-4c72-a11d-2c8a31f4e019

{
  "clauseGuardContractId": "5e9b2f10-7c4d-4d62-9b14-1a22b33c44d5",
  "clauseGuardStatus": "ACTIVE",
  "approvalOutcome": "APPROVED",
  "approvedByRoles": ["LEGAL_REVIEWER", "FINANCE_REVIEWER", "DEPARTMENT_OWNER"],
  "cancellationNoticeDeadline": "2026-11-15",
  "decidedAt": "2026-12-13T05:10:00Z"
}
```

**Sample Response (`200 OK` / `202 Accepted`):**
```json
{
  "contractId": "CNT-2026-019",
  "acknowledged": true,
  "procurementStatus": "APPROVED_ACTIVE",
  "idempotencyKey": "c9d2a1b4-8b9f-4c72-a11d-2c8a31f4e019",
  "recordedAt": "2026-12-13T05:10:01Z"
}
```

---

## 5. Synchronization, Mapping, Resilience & Fault Isolation

### Identifier Mapping & Field Normalization
- **External Mapping Table (Proposed PostgreSQL `legacy_external_mappings`):** Maps `(organization_id, source_system, entity_type, legacy_id)` uniquely to `clauseguard_entity_id` (`UUID`), alongside `last_synced_at`, `source_updated_at`, and `content_sha256`.
- **Validation & Normalization:** Incoming legacy payloads pass strict **Zod** schemas inside `services/legacy-adapter`:
  - `autoRenewFlag: "Y" | "N"` → boolean `autoRenew`
  - `departmentCode: "ENG"` → canonical `"Engineering"`
  - `billingFrequency` + `annualAmount` → verified against `@clauseguard/domain` `calculateAnnualizedValue()` and `computeContractDeadlines()`
  - Malformed records are rejected cleanly with structured Pino logs and placed into an error review queue without aborting the entire sync batch.

### Incremental Sync, Idempotency & Duplicate Prevention
- **Polling & Watermarks:** Scheduled incremental sync queries `?updatedSince={lastSuccessfulWatermark}&cursor={nextCursor}` using a slight overlap window (`-5 minutes`) to catch clock skew.
- **Duplicate Detection & No-Op Skipping:** Each inbound record computes a SHA-256 content fingerprint; unchanged records skip PostgreSQL/MongoDB writes and avoid unnecessary `unpdf`/AI runs or RabbitMQ churn.
- **Outbound Idempotency:** Every status write back includes a deterministic `Idempotency-Key` tied to `(contractId, approvalDecisionTimestamp)` so safe retries never duplicate ledger entries in Java Procurement.

### Retries, Circuit Breaker, DLQ & Reconciliation
1. **Exponential Backoff Retries:** Transient HTTP `502`/`503`/`504` or VPN timeouts retry up to 3–5 times with jitter (`1s, 2s, 4s, 8s`). HTTP `400`/`422` schema mismatches do **not** retry indefinitely and route straight to operator review.
2. **Circuit Breaker:** If legacy Java endpoints fail `>= 5` consecutive batches or `> 50%` within 60 seconds, the adapter opens its circuit for `60s`, preserving worker threads while ClauseGuard's core SaaS continues running unaffected.
3. **Dead-Letter Queue (`clauseguard.legacy-sync.dlq`):** Exhausted sync events move to a durable RabbitMQ DLQ with `correlationId` and `legacyId` metadata for replay after on-prem maintenance.
4. **Nightly Reconciliation Job:** Compares active record counts and `content_sha256` digests between `/api/contracts` summaries and `legacy_external_mappings` to catch any missed delta updates.
5. **Auditability:** All imported contracts, PDFs, and outbound status syncs write immutable `audit_events` rows (`actorRole: 'LEGACY_SYNC_ADAPTER'`, `workspaceScope: 'ENTERPRISE'`, `correlationId`).

### Legacy Outage Behavior (Graceful Degradation)
If the on-premises Java systems or hybrid VPN go offline for hours:
- **Zero Impact on Core ClauseGuard Workflows:** Enterprise users continue viewing contracts, uploading new PDFs, running Gemini AI analyses, completing human approvals, receiving 60/30/15-day cancellation reminders, and using ClauseLens normally because ClauseGuard owns its own authoritative PostgreSQL/MongoDB/S3 state.
- **Buffered Catch-Up:** Inbound sync resumes seamlessly from the saved `updatedSince` watermark once connectivity returns; outbound `APPROVED` callbacks drain from RabbitMQ without data loss.

---

## 6. Secure Hybrid Connectivity Controls (Proposed Production)

> None of the hybrid enterprise controls below are active in the local MVP environment.

| Security Control | Proposed Production Implementation |
| --- | --- |
| **Network Transport** | Dedicated **AWS Site-to-Site IPsec VPN** or **AWS Direct Connect** terminating inside a private transit VPC subnet; **no** public internet exposure of legacy Java APIs |
| **TLS & Mutual Authentication** | Mandatory **TLS 1.3** end-to-end plus **mutual TLS (mTLS)** using short-lived client certificates issued by the enterprise private CA |
| **Service Authentication & Least Privilege** | **OAuth 2.0 `client_credentials`** flow issuing short-lived (`5–15 min`) JWTs restricted strictly to read scopes (`vendors:read`, `contracts:read`, `documents:read`) and narrow status write (`contract-status:write`); dedicated non-human service identity in Java Procurement |
| **Secret Management & Rotation** | OAuth client secrets and mTLS private keys stored in **AWS Secrets Manager** with automated 30–90 day rotation; zero credentials in source control or environment templates |
| **IP Allowlisting & Segmentation** | Legacy on-prem reverse proxy allows connections solely from the ClauseGuard NAT/VPC static CIDR block; security groups restrict `services/legacy-adapter` outbound rules solely to the on-prem API ports |
| **Encryption at Rest & Data Minimization** | S3 `SSE-KMS` and RDS/Atlas disk encryption; adapter strips unneeded HR/banking ERP fields before writing to ClauseGuard, keeping only contract lifecycle attributes |
| **Tenant & Workspace Isolation** | Each legacy integration profile binds strictly to a single `organizationId`; personal ClauseLens data is technically unreachable by the enterprise adapter |
| **Untrusted Document Defense** | Imported PDFs undergo `%PDF-` signature validation, 15 MB size limit, `unpdf` extraction, and prompt-injection delimiters (`<<<BEGIN_UNTRUSTED_DOCUMENT_TEXT>>>`) before any LLM inspection |
