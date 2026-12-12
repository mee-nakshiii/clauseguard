# ClauseGuard

AI-assisted vendor contract lifecycle management (**Enterprise Contract Management**, primary workspace) and accessible legal document understanding (**ClauseLens — Understand Before You Sign**, consumer-facing subsection).

> **Current Status (Milestone 4A.1 Implemented & Browser-Verified):**
> - **Implemented:**
>   - Monorepo shared packages (`@clauseguard/domain`, `@clauseguard/api-client`, `@clauseguard/ai-core` with bounded retries and verified Gemini fallback chain `gemini-3.5-flash-lite` -> `gemini-3.1-flash-lite`, `gemini-3.5-flash`).
>   - Docker Compose infrastructure (PostgreSQL 16, MongoDB 7 replica set `rs0`, Redis 7, RabbitMQ 3.13).
>   - Dedicated Express + TypeScript REST BFF (`services/bff` on port `4000`), MongoDB Change Streams CDC worker (`services/cdc-worker`), and RabbitMQ async event/reminder worker (`services/event-worker`).
>   - Genuine Vite + `@module-federation/vite` Web Application (`apps/web-shell` on `:5173`) dynamically loading 4 independently built remote microfrontends:
>     - `apps/mfe-contract-vault` (`:5174/assets/remoteEntry.js`)
>     - `apps/mfe-review-approval` (`:5175/assets/remoteEntry.js`)
>     - `apps/mfe-renewal-alerts` (`:5176/assets/remoteEntry.js`)
>     - `apps/mfe-clauselens` (`:5177/assets/remoteEntry.js`)
>   - Three fictional multi-page demo PDFs in `demo/pdfs/` and a dev-only test-artifact cleanup script (`npm run db:cleanup-tests:dry-run`).
> - **Pending (Milestones 4B–5):** React Native + Expo mobile app (`apps/mobile`), GitHub Actions CI, and separate deployment scaling / legacy Java API integration docs.

## Ports

| Service / App | Port | URL |
| --- | --- | --- |
| `apps/web-shell` (Host Shell) | `5173` | `http://localhost:5173` |
| `apps/mfe-contract-vault` (MFE Remote) | `5174` | `http://localhost:5174/assets/remoteEntry.js` |
| `apps/mfe-review-approval` (MFE Remote) | `5175` | `http://localhost:5175/assets/remoteEntry.js` |
| `apps/mfe-renewal-alerts` (MFE Remote) | `5176` | `http://localhost:5176/assets/remoteEntry.js` |
| `apps/mfe-clauselens` (MFE Remote) | `5177` | `http://localhost:5177/assets/remoteEntry.js` |
| `services/bff` (REST BFF) | `4000` | `http://localhost:4000` |

## Quick Start (Full Web Stack + Backend)

1. Copy `.env.example` to `.env` (optional `GEMINI_API_KEY` for live Gemini AI; verified model: `gemini-3.5-flash-lite`):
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
4. Build services, run PostgreSQL migrations, and seed development data:
   ```powershell
   npm run build:services
   npm run bff:migrate
   npm run bff:seed
   ```
5. Start the REST BFF (port `4000`) and optional workers (in separate terminals):
   ```powershell
   npm run bff:dev
   npm run cdc:dev
   npm run worker:dev
   ```
6. Start the web shell and all four federated microfrontends together:
   ```powershell
   # Development mode (HMR across shell + 4 remotes):
   npm run web:dev

   # Or production preview mode (builds first if needed):
   npm run web:build
   npm run web:preview
   ```
7. Open `http://localhost:5173` in your browser.
8. Run typechecks and automated tests:
   ```powershell
   npm run typecheck
   npm run test
   ```

## Demo Documents (`demo/pdfs/`)

Generated via `npm run demo:pdfs`:
- `demo/pdfs/01-northwind-software-vendor-agreement.pdf`
- `demo/pdfs/02-contoso-cloud-services-agreement.pdf`
- `demo/pdfs/03-kaveri-demo-bank-loan-agreement.pdf`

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
