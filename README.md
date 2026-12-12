# ClauseGuard

AI-assisted vendor contract lifecycle management (**Enterprise Contract Management**, primary workspace) and accessible legal document understanding (**ClauseLens — Understand Before You Sign**, consumer-facing subsection).

> **Current Status (Milestone 2 Implemented):**
> - **Implemented:** Monorepo shared packages (`@clauseguard/domain`, `@clauseguard/api-client`, `@clauseguard/ai-core`), Docker Compose local stack (PostgreSQL 16, MongoDB 7 replica set `rs0`, Redis 7, RabbitMQ 3.13), PostgreSQL migrations, idempotent development seed script, and the Express + TypeScript BFF (`services/bff` on port `4000`) with JWT auth, RBAC, protected PDF upload & page-aware extraction (`unpdf`), renewal/cancellation notice calculations, Redis-cached dashboard & deadline queries, human approval workflows, notifications, audit trail, and strict ClauseLens personal document ownership isolation.
> - **Pending (Milestones 3–6):** Full AI ClauseLens analysis/Malayalam Q&A, MongoDB Change Streams CDC worker, RabbitMQ reminder consumer, Vite Module Federation web MFEs, Expo mobile app, and GitHub Actions CI.

## Quick Start (Backend & Infrastructure)

1. Copy `.env.example` to `.env`:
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
4. Build shared packages, run PostgreSQL migrations, and seed development data:
   ```powershell
   npm run bff:migrate
   npm run bff:seed
   ```
5. Start the REST BFF (port `4000`):
   ```powershell
   npm run bff:dev
   ```
6. Run typechecks and automated tests:
   ```powershell
   npm run typecheck
   npm run test
   ```

## Development-Only Demo Accounts

Created by `npm run bff:seed` (refuses to run when `NODE_ENV=production`). All demo accounts share the development-only password `DemoPassword123!`:

| Email | Role | Scope |
| --- | --- | --- |
| `admin@acme-demo.local` | `ADMIN` | Acme Global Demo Corp (SEED) |
| `legal@acme-demo.local` | `LEGAL_REVIEWER` | Acme Global Demo Corp (SEED) |
| `finance@acme-demo.local` | `FINANCE_REVIEWER` | Acme Global Demo Corp (SEED) |
| `owner.engineering@acme-demo.local` | `DEPARTMENT_OWNER` | Acme Global Demo Corp (SEED) |
| `consumer@clauseguard-demo.local` | `CONSUMER` | Personal ClauseLens only |

## PowerShell Verification Snippets

```powershell
# Health & readiness
Invoke-RestMethod http://localhost:4000/health
Invoke-RestMethod http://localhost:4000/ready

# Login & query Redis-cached dashboard summary
$login = Invoke-RestMethod -Method Post http://localhost:4000/api/v1/auth/login `
  -ContentType "application/json" `
  -Body '{"email":"admin@acme-demo.local","password":"DemoPassword123!"}'
$headers = @{ Authorization = "Bearer $($login.token)" }
Invoke-RestMethod http://localhost:4000/api/v1/dashboard/summary -Headers $headers
Invoke-RestMethod "http://localhost:4000/api/v1/deadlines/upcoming?days=90" -Headers $headers
```

## Documentation

- [System Architecture Blueprint](docs/ARCHITECTURE.md)
- [BFF REST API Contracts](docs/API_CONTRACTS.md)
- [MVP Implementation Plan](docs/IMPLEMENTATION_PLAN.md)
- [Hackathon Evaluation Matrix](docs/EVALUATION_MATRIX.md)
- [Project Instructions & Safety Rules](AGENTS.md)
