# ClauseGuard — MVP Implementation Plan

This plan prioritizes delivering a **working end-to-end hackathon MVP** today across the Enterprise Contract Management workspace (primary) and the ClauseLens consumer subsection (secondary), with strict adherence to [AGENTS.md](../AGENTS.md).

---

## Milestone 1: Architecture Foundation and Infrastructure *(Current)*
- **Goal:** Establish monorepo, architecture/evaluation docs, Docker Compose local stack, reliable MongoDB replica set (`rs0`), and verified infrastructure health checks.
- **Key Outputs:** `docs/ARCHITECTURE.md`, `docs/IMPLEMENTATION_PLAN.md`, `docs/EVALUATION_MATRIX.md`, npm workspaces skeleton, `docker-compose.yml`, `.env.example`, `README.md`, healthy running Postgres/MongoDB(`rs0`)/Redis/RabbitMQ.

## Milestone 2: Shared Core Packages & Database Schemas
- **Goal:** Implement shared TypeScript domain types, validation, API client, AI abstraction (`@google/genai` + deterministic safe fallback/mock for offline tests), and PostgreSQL + MongoDB schema/migrations + seed data.
- **Key Outputs:**
  - `packages/domain`: Enterprise & ClauseLens models, RBAC roles (`LEGAL`, `FINANCE`, `DEPARTMENT_OWNER`, `CONSUMER`), Zod/runtime validators.
  - `packages/ai-core`: Provider-independent `AiAnalyzer` interface, Gemini implementation, prompt-injection isolation, citation validation, English + Malayalam ClauseLens prompt templates.
  - `packages/api-client`: Typed REST client shared by web MFEs and Expo mobile.
  - `services/bff` DB bootstrap: PostgreSQL SQL migrations + idempotent seed script (clearly labeled demo org, vendors, contracts).

## Milestone 3: Dedicated BFF, Auth/RBAC & Enterprise Contract Core
- **Goal:** Working REST BFF with JWT auth, RBAC, protected PDF upload/extraction (`unpdf`), PostgreSQL + MongoDB persistence, Redis caching, Pino logging, `/health`, and `/metrics`.
- **Key Outputs:**
  - Auth endpoints & middleware (`enterprise` vs `clauselens` tenant/ownership isolation).
  - Enterprise endpoints: Vendors, Contract Vault upload & page-aware PDF extraction, Renewal & 60/30/15-day cancellation deadlines, Department approval workflow (`Legal`, `Finance`, `Department Owner`) + audit trail, Spend & dashboard analytics (Redis-cached).

## Milestone 4: ClauseLens Pipeline, CDC Worker & RabbitMQ Event Worker
- **Goal:** Complete ClauseLens consumer endpoints and wire asynchronous RabbitMQ + genuine MongoDB Change Streams CDC.
- **Key Outputs:**
  - ClauseLens endpoints: Personal document upload, plain-language + English/Malayalam clause analysis, what-if scenarios, pre-signing questions, grounded Q&A with clause/page citations.
  - `services/cdc-worker`: Watches MongoDB `rs0` Change Streams on `extracted_documents` / `clause_analyses`, stores resume tokens, and publishes change events to RabbitMQ.
  - `services/event-worker`: Consumes RabbitMQ jobs for async PDF/AI enrichment and 60/30/15-day renewal reminder generation + dashboard cache invalidation.

## Milestone 5: Web Microfrontends (Vite + Module Federation) & Expo Mobile App
- **Goal:** Deliver functional UI across the federated web workspace and the React Native + Expo mobile app, wired end-to-end to the BFF.
- **Key Outputs:**
  - Independently built & served Vite remotes (`mfe-contract-vault`, `mfe-review-approval`, `mfe-renewal-alerts`, `mfe-clauselens`) loaded into `apps/web-shell` via `@module-federation/vite`.
  - `apps/mobile`: Expo app consuming `packages/domain` and `packages/api-client` for core enterprise contract browsing/approvals/alerts and ClauseLens access.
  - All views enforce loading, empty, success, and error states plus AI legal-review disclaimers.

## Milestone 6: Testing, CI/CD & Architecture Documentation Completion
- **Goal:** Verify end-to-end flows, automated tests, GitHub Actions quality/security pipeline, and complete remaining required architecture documentation.
- **Key Outputs:**
  - Unit & integration tests (RBAC/ownership isolation, PDF page extraction, AI safety guardrails, CDC/RabbitMQ flow).
  - `.github/workflows/ci.yml` (typecheck, lint, tests, dependency/secret audit).
  - Supporting docs: API contracts, database design, security model, AI pipeline, deployment scaling design, legacy enterprise Java API integration design.
