# ClauseGuard

AI-assisted vendor contract lifecycle management (**Enterprise Contract Management**, primary workspace) and accessible legal document understanding (**ClauseLens — Understand Before You Sign**, consumer-facing subsection).

> **Current Status (Milestone 3 Implemented):**
> - **Implemented:**
>   - Monorepo shared packages (`@clauseguard/domain`, `@clauseguard/api-client`, `@clauseguard/ai-core` with live Gemini `@google/genai` integration + structured schemas + citation verification + deterministic fallback when unconfigured).
>   - Docker Compose infrastructure (PostgreSQL 16, MongoDB 7 replica set `rs0`, Redis 7, RabbitMQ 3.13).
>   - Dedicated Express + TypeScript REST BFF (`services/bff` on port `4000`) covering auth/RBAC, enterprise vendor/contract/deadline/checklist/approval/dashboard/notification/audit APIs, Enterprise AI contract analysis, and ClauseLens personal PDF upload, English/Malayalam plain-language analysis, and grounded Q&A.
>   - Genuine MongoDB Change Streams CDC worker (`services/cdc-worker`) watching `rs0` and publishing metadata-only change events to RabbitMQ with resume-token persistence.
>   - RabbitMQ async event & 60/30/15-day reminder worker (`services/event-worker`) with PostgreSQL idempotency (`processed_events`), duplicate-safe reminder notifications (`dedup_key`), overdue/missed-window handling, and a dev-only immediate reminder trigger command.
>   - Three fictional multi-page demo PDFs in `demo/pdfs/`.
> - **Pending (Milestones 4–5):** Vite + Module Federation web UIs (`apps/web-shell` + 4 remotes), Expo mobile app (`apps/mobile`), GitHub Actions CI, and separate scaling/legacy Java architecture design docs.

## Quick Start (Backend, Workers & Infrastructure)

1. Copy `.env.example` to `.env` (and optionally set `GEMINI_API_KEY` for live Gemini AI; default verified model is `gemini-3.5-flash-lite`):
   ```powershell
   Copy-Item .env.example .env
   ```
2. Install workspace dependencies:
   ```powershell
   npm install
   ```
3. Start local infrastructure and verify health:
   ```powershell
   npm run infra:up
   npm run infra:health
   ```
4. Build shared packages/services, run PostgreSQL migrations, and seed development data:
   ```powershell
   npm run build:services
   npm run bff:migrate
   npm run bff:seed
   ```
5. Start the REST BFF (port `4000`), CDC worker, and Event/Reminder worker (in separate terminals):
   ```powershell
   npm run bff:dev
   npm run cdc:dev
   npm run worker:dev
   ```
6. Trigger 60/30/15-day renewal reminders immediately (development-only demonstration):
   ```powershell
   npm run reminders:trigger
   ```
7. Run typechecks and all automated unit + integration tests:
   ```powershell
   npm run typecheck
   npm run test
   ```

## Demo Documents

Generated via `npm run demo:pdfs` under `demo/pdfs/` (fictional, page-numbered PDFs compatible with `unpdf`):
- `demo/pdfs/01-northwind-software-vendor-agreement.pdf` (auto-renewal & 45-day cancellation notice)
- `demo/pdfs/02-contoso-cloud-services-agreement.pdf` (liability cap, data privacy & SLA review)
- `demo/pdfs/03-kaveri-demo-bank-loan-agreement.pdf` (collateral lien, interest reset & consumer fees for ClauseLens)

## Development-Only Demo Accounts

Created by `npm run bff:seed` (blocked when `NODE_ENV=production`). Password: `DemoPassword123!`

| Email | Role | Scope |
| --- | --- | --- |
| `admin@acme-demo.local` | `ADMIN` | Acme Global Demo Corp (SEED) |
| `legal@acme-demo.local` | `LEGAL_REVIEWER` | Acme Global Demo Corp (SEED) |
| `finance@acme-demo.local` | `FINANCE_REVIEWER` | Acme Global Demo Corp (SEED) |
| `owner.engineering@acme-demo.local` | `DEPARTMENT_OWNER` | Acme Global Demo Corp (SEED) |
| `consumer@clauseguard-demo.local` | `CONSUMER` | Personal ClauseLens only |

## Documentation

- [System Architecture Blueprint](docs/ARCHITECTURE.md)
- [BFF REST API Contracts](docs/API_CONTRACTS.md)
- [MVP Implementation Plan](docs/IMPLEMENTATION_PLAN.md)
- [Hackathon Evaluation Matrix](docs/EVALUATION_MATRIX.md)
- [Project Instructions & Safety Rules](AGENTS.md)
