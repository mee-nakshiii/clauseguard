# ClauseGuard — BFF REST API Contracts

Base URL (local development): `http://localhost:4000`

All `/api/v1/*` endpoints (except `/auth/register`, `/auth/login`, `/health`, `/ready`, `/metrics`) require `Authorization: Bearer <jwt>`.
Enterprise endpoints additionally require organization membership (`x-organization-id: <uuid>` when belonging to multiple organizations; inferred automatically when belonging to a single organization).

---

## 1. Operational Endpoints

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/health` | Public | Process liveness check |
| `GET` | `/ready` | Public | Dependency readiness (`postgres`, `mongodb` `rs0`, `redis`, `rabbitmq`) |
| `GET` | `/metrics` | Public | Operational request, cache hit/miss, and event counters |

---

## 2. Authentication

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| `POST` | `/api/v1/auth/register` | Public | Registers a `CONSUMER` account only; rejects privileged roles (`403`) |
| `POST` | `/api/v1/auth/login` | Public | Returns `{ token, user }` with organization memberships |
| `GET` | `/api/v1/auth/me` | Bearer | Returns authenticated user profile and memberships |

---

## 3. Enterprise Contract Management (`/api/v1`)

### Vendors
- `POST /api/v1/vendors` — Create vendor (`name`, `category`, `contactEmail?`, `status?`, `notes?`)
- `GET /api/v1/vendors` — List organization vendors
- `GET /api/v1/vendors/:id` — Get vendor details
- `PATCH /api/v1/vendors/:id` — Update vendor

### Contracts & Protected PDF Documents
- `POST /api/v1/contracts` — Create contract; computes `annualizedValue`, `cancellationNoticeDeadline` (`expiryDate - noticePeriodDays`), and `60/30/15-day` `renewal_deadlines`
- `GET /api/v1/contracts?status=&department=&search=` — List/filter contracts
- `GET /api/v1/contracts/:id` — Get contract details
- `PATCH /api/v1/contracts/:id` — Update contract; recalculates deadlines & invalidates Redis cache
- `POST /api/v1/contracts/:id/document` — Protected PDF upload (`multipart/form-data`, field `file`), validates `%PDF-` signature & size, extracts page text via `unpdf` into MongoDB `extracted_documents`, publishes `contract.document.uploaded` to RabbitMQ
- `GET /api/v1/contracts/:id/document` — Authorized PDF binary download
- `GET /api/v1/contracts/:id/document/pages` — Extracted page-by-page text from MongoDB
- `POST /api/v1/contracts/:id/analyze` — Runs AI document intelligence on extracted pages (`createSuggestedChecklists?: boolean`), verifies citations against page text, stores analysis in MongoDB `clause_analyses` (observed by CDC worker). Returns `422 UNSUPPORTED_SCANNED_PDF` if PDF has no extractable text. Never auto-approves or mutates authoritative contract dates/values.
- `GET /api/v1/contracts/:id/analysis` — Retrieves latest enterprise AI analysis from MongoDB

### Deadlines & Dashboard (Redis-Cached)
- `GET /api/v1/deadlines/upcoming?days=90` — Upcoming renewal & notice deadlines (`X-Cache: HIT|MISS`)
- `GET /api/v1/dashboard/summary` — Active contracts, annualized spend, 30/60d notice deadlines, 90d renewals, pending approvals, spend by department (`X-Cache: HIT|MISS`)

### Clause Checklists & Human Approval Workflows
- `GET /api/v1/contracts/:id/checklists` — List contract clause checklist items
- `POST /api/v1/contracts/:id/checklists` — Add checklist item (`LEGAL_REVIEWER` | `FINANCE_REVIEWER` | `DEPARTMENT_OWNER`)
- `PATCH /api/v1/checklists/:checklistId` — Update checklist review status & notes
- `GET /api/v1/contracts/:id/approvals` — List approval requests for contract
- `POST /api/v1/contracts/:id/approvals` — Request human department approval & notify reviewers
- `GET /api/v1/contracts/:id/comments` — List persisted MongoDB `review_data` comments for contract
- `POST /api/v1/contracts/:id/comments` — Add human review comment (`comment`, optional `pageNumber`, `clauseRef`) and record audit event
- `GET /api/v1/approvals/pending` — List pending organization approvals
- `POST /api/v1/approvals/:approvalId/decision` — Record human `APPROVED` / `REJECTED` decision; strictly requires matching `requiredRole`

### Notifications & Audit Trail
- `GET /api/v1/notifications` — List current user's notifications
- `PATCH /api/v1/notifications/:id/read` — Mark notification as read
- `GET /api/v1/audit-events` — List organization audit trail events

---

## 4. ClauseLens — Understand Before You Sign (Consumer Personal Scope)

All ClauseLens endpoints strictly enforce `ownerUserId === req.authUser.id` (`403` for any other consumer or enterprise admin):

- `POST /api/v1/clauselens/documents` — Upload/create personal ClauseLens document (`multipart/form-data` with optional `file` PDF + `title`, `documentType`); performs page-aware `unpdf` extraction
- `GET /api/v1/clauselens/documents` — List only the authenticated user's personal documents
- `GET /api/v1/clauselens/documents/:id` — Retrieve personal document, extracted pages, latest analysis, and Q&A history
- `GET /api/v1/clauselens/documents/:id/document` — Authorized PDF binary download for owner only
- `POST /api/v1/clauselens/documents/:id/analyze` — Analyze consequential clauses (`{ language: "en" | "ml" }`); returns must-know summary, before-you-sign checklist, verified excerpts/page numbers, plain-language + relatable examples + conditional what-if scenarios + questions + uncertainty + legal disclaimer. Returns `422 UNSUPPORTED_SCANNED_PDF` on scanned PDFs without extractable text.
- `GET /api/v1/clauselens/documents/:id/analysis` — Retrieve stored ClauseLens analysis
- `POST /api/v1/clauselens/documents/:id/ask` — Document-specific Q&A (`{ question, language: "en" | "ml" }`) grounded in extracted pages with verified citations & uncertainty note

> **Not yet implemented (planned M4–M5):** Vite Module Federation web UIs, Expo mobile UI, GitHub Actions CI, and separate scaling/legacy Java architecture docs.
