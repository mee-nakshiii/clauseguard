# ClauseGuard — MVP Implementation Plan

This plan prioritizes delivering a **working end-to-end hackathon MVP** today across the Enterprise Contract Management workspace (primary) and the ClauseLens consumer subsection (secondary), with strict adherence to [AGENTS.md](../AGENTS.md).

---

## Milestone 1: Architecture Foundation and Infrastructure *(Completed)*
- **Goal:** Establish monorepo, architecture/evaluation docs, Docker Compose local stack, reliable MongoDB replica set (`rs0`), and verified infrastructure health checks.
- **Key Outputs:** `docs/ARCHITECTURE.md`, `docs/IMPLEMENTATION_PLAN.md`, `docs/EVALUATION_MATRIX.md`, npm workspaces skeleton, `docker-compose.yml`, `.env.example`, `README.md`, healthy running Postgres/MongoDB(`rs0`)/Redis/RabbitMQ.

## Milestone 2: Shared Core Packages, Database Schemas, Auth & Enterprise Backend *(Completed)*
- **Goal:** Implement shared packages (`domain`, `api-client`, `ai-core`), PostgreSQL schema & migrations, MongoDB collections & indexes, idempotent development seed script, and the functional Express + TypeScript REST BFF.
- **Key Outputs:**
  - `packages/domain`, `packages/api-client`, `packages/ai-core` (provider-independent AI interface).
  - `services/bff`: PostgreSQL 10-table migrations (`001_init.sql`), MongoDB indexes, Redis caching with invalidation, RabbitMQ topic publishing, JWT + scrypt auth, RBAC + strict isolation, protected PDF upload/download & `unpdf` page extraction, vendor/contract/deadline/checklist/approval/dashboard/notification/audit endpoints, ClauseLens personal document ownership endpoints, Pino redaction, `/health`, `/ready`, `/metrics`, and automated unit + live integration tests.

## Milestone 3: AI Document Intelligence, ClauseLens Backend, CDC & Event Workers *(Completed)*
- **Goal:** Complete live Gemini AI (`gemini-3.5-flash-lite`) integration behind `@clauseguard/ai-core`, grounded Enterprise & ClauseLens (English + Malayalam + Q&A) endpoints, genuine MongoDB Change Streams CDC worker (`services/cdc-worker`), RabbitMQ consumer + 60/30/15-day reminder worker (`services/event-worker`), and 3 fictional demo PDFs (`demo/pdfs/`).

## Milestone 4A: Web Microfrontends (Vite + Module Federation) *(Completed)*
- **Goal:** Deliver functional enterprise and ClauseLens web experiences via `apps/web-shell` (`:5173`) and 4 independently built Vite Module Federation remotes (`mfe-contract-vault` `:5174`, `mfe-review-approval` `:5175`, `mfe-renewal-alerts` `:5176`, `mfe-clauselens` `:5177`).

## Milestone 4B: React Native + Expo Mobile Application *(Next)*
- **Goal:** Implement `apps/mobile` sharing `@clauseguard/domain` and `@clauseguard/api-client`.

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
