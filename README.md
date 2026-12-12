# ClauseGuard

AI-assisted vendor contract lifecycle management (**Enterprise Contract Management**, primary workspace) and accessible legal document understanding (**ClauseLens — Understand Before You Sign**, consumer-facing subsection).

> **Current Status (Milestone 1):** Architecture blueprint, implementation plan, npm workspaces monorepo skeleton, and local Docker Compose infrastructure (PostgreSQL, MongoDB `rs0` replica set, Redis, RabbitMQ) with health checks are established. Application services and UI screens will be implemented in subsequent milestones.

## Repository Structure

```text
clauseguard/
├── apps/
│   ├── web-shell/             # Vite + Module Federation host application
│   ├── mfe-contract-vault/    # Web MFE: Enterprise contract upload, vault & search
│   ├── mfe-review-approval/   # Web MFE: Clause checklists & Legal/Finance/Owner approvals
│   ├── mfe-renewal-alerts/    # Web MFE: Renewals, 60/30/15-day notices & spend alerts
│   ├── mfe-clauselens/        # Web MFE: Consumer ClauseLens subsection
│   └── mobile/                # React Native + Expo cross-platform app
├── services/
│   ├── bff/                   # Node.js + Express + TypeScript REST BFF
│   ├── cdc-worker/            # MongoDB Change Streams -> RabbitMQ CDC publisher
│   └── event-worker/          # RabbitMQ consumer (PDF extraction, AI, reminders)
├── packages/
│   ├── domain/                # Shared TS domain models, RBAC roles & validation
│   ├── api-client/            # Shared typed REST client
│   └── ai-core/               # Provider-independent AI abstraction + Gemini adapter
├── infra/
│   └── scripts/               # Infrastructure health check & helper scripts
└── docs/
    ├── ARCHITECTURE.md
    ├── IMPLEMENTATION_PLAN.md
    └── EVALUATION_MATRIX.md
```

## Prerequisites

- **Node.js** >= 22.x and **npm** >= 10.x
- **Docker** & **Docker Compose** (resource limits tuned for a 16 GB RAM Windows 11 laptop; ~1.25 GB total cap across containers)

## Quick Start (Infrastructure — Milestone 1)

1. Copy `.env.example` to `.env` (no real secrets required for local infra defaults):
   ```powershell
   Copy-Item .env.example .env
   ```
2. Start local infrastructure (PostgreSQL, MongoDB replica set `rs0`, Redis, RabbitMQ):
   ```powershell
   npm run infra:up
   ```
   *(Uses `docker-compose up -d --wait` under the hood.)*
3. Verify all services and MongoDB replica set `PRIMARY` status:
   ```powershell
   npm run infra:health
   ```
4. Stop infrastructure when done:
   ```powershell
   npm run infra:down
   ```

## Documentation

- [System Architecture Blueprint](docs/ARCHITECTURE.md)
- [MVP Implementation Plan](docs/IMPLEMENTATION_PLAN.md)
- [Hackathon Evaluation Matrix](docs/EVALUATION_MATRIX.md)
- [Project Instructions & Safety Rules](AGENTS.md)
