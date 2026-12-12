# ClauseGuard — System Architecture Blueprint

> **Status Legend:** Every section below distinguishes **Implemented (Milestone 1)**, **Planned (MVP Milestones 2–6)**, and **Documented Design Only** (deployment scaling & legacy Java API integration).

---

## 1. Product Scope & Workspace Boundaries

ClauseGuard provides two strictly isolated workspaces:

1. **Enterprise Contract Management (Primary Product):**
   - Vendor contract upload, protected PDF storage, and page-aware text/metadata extraction.
   - Vendor directory, contract vault, search, and spend analytics.
   - Renewal and cancellation-notice deadline tracking with automated **60 / 30 / 15-day** reminder scheduling.
   - Clause review checklists, risk identification, department-based approval workflows (**Legal**, **Finance**, **Department Owner**), and audit trails.
2. **ClauseLens — Understand Before You Sign (Secondary Consumer Subsection):**
   - Helps individuals interpret legal/financial documents before signing: plain-language explanations, obligations/consequences, high-impact clause flags (penalties, fees, collateral, restrictions, termination, auto-renewal), relatable real-life examples, conditional what-if scenarios, pre-signing questions, and interactive Q&A.
   - Grounded in extracted document pages with clause and page-number citations; supports English and Malayalam explanations where feasible.
   - **Isolation Rule:** ClauseLens personal documents and analyses are strictly segregated from enterprise organization tenants via ownership checks and workspace scoping.

---

## 2. High-Level System Architecture

```mermaid
flowchart LR
  subgraph Web["Web Microfrontends (Vite + @module-federation/vite)"]
    Shell["apps/web-shell (Host)"]
    Vault["mfe-contract-vault"]
    Review["mfe-review-approval"]
    Alerts["mfe-renewal-alerts"]
    Lens["mfe-clauselens"]
    Shell --> Vault
    Shell --> Review
    Shell --> Alerts
    Shell --> Lens
  end

  Mobile["apps/mobile (React Native + Expo: iOS/Android/Web fallback)"]

  subgraph Shared["Shared Packages"]
    Domain["packages/domain"]
    ApiClient["packages/api-client"]
    AiCore["packages/ai-core"]
  end

  BFF["services/bff (Node.js + Express + TS REST BFF)"]

  subgraph Data["Local Infrastructure (Docker Compose - Milestone 1 Implemented)"]
    PG[("PostgreSQL 16\nUsers, Orgs, Vendors,\nContracts, Workflows, Deadlines")]
    Mongo[("MongoDB 7 (Replica Set rs0)\nExtracted Pages, Clauses,\nAI Analyses, Review Notes")]
    Redis[("Redis 7\nRenewals & Dashboard Cache")]
    RMQ[("RabbitMQ 3.13\nAsync Jobs & Notifications")]
  end

  CDC["services/cdc-worker\n(MongoDB Change Streams -> RabbitMQ)"]
  Worker["services/event-worker\n(PDF Extraction, AI, 60/30/15d Reminders)"]
  Storage["Protected Local PDF Storage"]
  Gemini["External Gemini API (@google/genai)"]

  Web --> BFF
  Mobile --> BFF
  Web -.-> Domain
  Web -.-> ApiClient
  Mobile -.-> Domain
  Mobile -.-> ApiClient

  BFF --> PG
  BFF --> Mongo
  BFF --> Redis
  BFF --> RMQ
  BFF --> Storage
  BFF --> AiCore

  Mongo -- "Oplog Change Streams (Genuine CDC)" --> CDC
  CDC -- "Domain Events" --> RMQ
  RMQ --> Worker
  Worker --> PG
  Worker --> Mongo
  Worker --> Redis
  Worker --> Storage
  Worker --> AiCore
  AiCore --> Gemini
```

---

## 3. Monorepo & Compatibility Decisions

Verified package compatibility (checked against npm registry prior to installation):

| Layer | Technology | Version / Compatibility Notes |
| --- | --- | --- |
| Monorepo | npm workspaces (`Node >= 22.17.1`, `npm >= 10.9.2`) | Unified TypeScript workspace graph |
| Language | TypeScript (`~5.9.3`) | Pinned to 5.9.x to avoid TS 7.0 `baseUrl`/API breaks with Expo, `tsx`, and ESLint |
| Web MFEs | Vite (`^8.4.2`) + `@vitejs/plugin-react` (`^6.3.1`) + `@module-federation/vite` (`^1.26.0`) | Genuine independently built/served host + 4 remote bundles; `react`/`react-dom` configured as singletons |
| Mobile | React Native + Expo (`~58.1.3`) + React (`19.3.x`) + `react-native-web` (`~0.21.4`) | Modular cross-platform client sharing `packages/domain` & `packages/api-client`; **not** misrepresented as independent MFEs |
| BFF & Workers | Node.js + Express (`^5.3.0`) + TypeScript (`tsx` `^4.23.15`) + Pino | Dedicated REST BFF, Change Streams CDC worker, async event worker |
| AI & PDF | `@google/genai` (`^3.9.0`) behind provider interface + `unpdf` (`^3.0.0`) | Page-aware PDF extraction (`mergePages: false`) and provider-swappable LLM boundary |
| Infrastructure | PostgreSQL 16, MongoDB 7 (`rs0`), Redis 7, RabbitMQ 3.13 | Containerized via Docker Compose with resource limits tuned for 16 GB Windows 11 host |

---

## 4. Microfrontend vs. Mobile Boundary

- **Web (`apps/web-shell` + 4 remotes):** Each microfrontend (`mfe-contract-vault`, `mfe-review-approval`, `mfe-renewal-alerts`, `mfe-clauselens`) has its own `package.json`, `vite.config.ts`, `remoteEntry.js` / `mf-manifest.json`, and independent build/preview target, federated at runtime into `apps/web-shell`.
- **Native Mobile (`apps/mobile`):** Built with Expo (Android, iOS, and optional Expo web build). Mobile screens are organized into clean feature modules consuming `packages/domain` and `packages/api-client`, **not** described as independently deployed microfrontends.

---

## 5. Persistence, Caching, Messaging & Genuine CDC

- **PostgreSQL (Relational Source of Truth):** `users`, `organizations`, `memberships` (roles: `LEGAL`, `FINANCE`, `DEPARTMENT_OWNER`, `CONSUMER`), `vendors`, `contracts`, `approval_workflows`, `approval_steps`, `renewal_deadlines` (60/30/15-day tracking), `audit_logs`.
- **MongoDB Replica Set `rs0` (Document Store):** `extracted_documents` (per-page text array & metadata), `clause_analyses` (Enterprise risk checklists & ClauseLens plain-language/Malayalam analyses), `review_comments`, `clauselens_qa_threads`.
- **Redis (Cache):** Caches upcoming renewal feeds and enterprise spend/status dashboard aggregates with explicit TTL and invalidation on contract/workflow updates.
- **RabbitMQ (Async Messaging):** Handles asynchronous document extraction/AI jobs (`document.uploaded`) and notification dispatches (`deadline.reminder.due`, `approval.updated`).
- **Genuine Database CDC (`services/cdc-worker`):** Connects to MongoDB `rs0` via **MongoDB Change Streams** (`collection.watch()` with resume token persistence), observing database-level inserts/updates to `extracted_documents` and `clause_analyses` and publishing corresponding integration events to RabbitMQ. Application-emitted events from the BFF are explicitly distinguished from this database CDC pipeline.

---

## 6. Security, AI Safety & Observability

- **Authentication & Authorization:** JWT bearer tokens carrying `userId`, `workspaceScope` (`enterprise` | `clauselens`), `organizationId`, and `role`. Every BFF route enforces authentication, RBAC (`Legal`, `Finance`, `Department Owner` for enterprise actions; strict `ownerUserId` check for ClauseLens personal documents).
- **Protected Storage:** Uploaded PDFs are stored outside public static directories under UUID-keyed paths with MIME/size validation and authenticated download/stream endpoints.
- **AI & Legal Safety:**
  - Uploaded PDF text is wrapped as **untrusted data** with explicit prompt-injection resistance instructions.
  - AI responses must preserve original meaning, separate actual terms from hypothetical what-if examples, cite `pageNumber` and supporting snippet, surface uncertainty, and include human-review disclaimers.
  - AI never transitions contract approval status (`APPROVED` requires explicit authorized human action).
- **Observability:** Pino JSON structured logging with redaction of `authorization`, cookies, tokens, and document/clause bodies; `/health` (liveness/readiness checking Postgres, Mongo, Redis, RabbitMQ) and `/metrics` endpoints in the BFF.

---

## 7. Implementation Status & Separate Design Documents

- **Implemented in Milestone 1:** Monorepo workspace scaffolding, TypeScript base configuration, `.env.example`, Docker Compose stack (`postgres`, `mongodb` replica set `rs0`, `mongo-init`, `redis`, `rabbitmq`), infrastructure health checks, and baseline documentation.
- **Planned (Milestones 2–6):** Shared packages, BFF REST API & auth, PDF extraction & Gemini AI pipeline, CDC & event workers, Vite Module Federation web apps, Expo mobile app, tests, and GitHub Actions CI/CD.
- **Documented Separately (Architecture Designs):** Horizontal deployment scaling (`docs/DEPLOYMENT_SCALING.md`) and legacy enterprise Java API integration (`docs/LEGACY_JAVA_INTEGRATION.md`).
