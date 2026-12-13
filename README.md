# ClauseGuard

AI-assisted vendor contract lifecycle management (**Enterprise Contract Management**, primary workspace) and accessible legal document understanding (**ClauseLens — Understand Before You Sign**, consumer-facing subsection).

> **Current Status (Milestone 7 Complete — Operational MVP + Full Architecture & Presentation Package):**
> - **Implemented:**
>   - Monorepo shared packages (`@clauseguard/domain`, `@clauseguard/api-client` with web and React Native adapters, `@clauseguard/ai-core` with bounded retries and verified Gemini fallback chain `gemini-3.5-flash-lite` -> `gemini-3.1-flash-lite`, `gemini-3.5-flash`).
>   - Docker Compose infrastructure (PostgreSQL 16, MongoDB 7 replica set `rs0`, Redis 7, RabbitMQ 3.13).
>   - Dedicated Express + TypeScript REST BFF (`services/bff` on `0.0.0.0:4000`), MongoDB Change Streams CDC worker (`services/cdc-worker`), and RabbitMQ async event/reminder worker (`services/event-worker`).
>   - Genuine Vite + `@module-federation/vite` Web Application (`apps/web-shell` on `:5173`) dynamically loading 4 independently built remote microfrontends:
>     - `apps/mfe-contract-vault` (`:5174/assets/remoteEntry.js`)
>     - `apps/mfe-review-approval` (`:5175/assets/remoteEntry.js`)
>     - `apps/mfe-renewal-alerts` (`:5176/assets/remoteEntry.js`)
>     - `apps/mfe-clauselens` (`:5177/assets/remoteEntry.js`)
>   - Cross-platform React Native + Expo SDK 58 Mobile Application (`apps/mobile`, `:8081`) using a single codebase for Android, iOS, and Expo web, sharing `@clauseguard/domain` and `@clauseguard/api-client` (with separate native mobile UI from the federated web MFEs).
>   - Automated code quality & security pipeline: ESLint 10 (`eslint.config.mjs`), Semgrep custom SAST rules (`.semgrep.yml`), Gitleaks config (`.gitleaks.toml`), `npm run security:audit`, and GitHub Actions workflow (`.github/workflows/ci.yml`).
>   - Operational observability stack (`docker-compose.observability.yml`): Prometheus (`v2.55.1`), Alertmanager (`v0.27.0`), Grafana OSS (`11.4.0`), Prometheus metrics on BFF (`/metrics/prometheus`), CDC worker (`:9101`), and Event worker (`:9102`), correlation IDs across async RabbitMQ/CDC pipelines, 7 operational alert rules, and auto-provisioned `ClauseGuard Operations` dashboard.
>   - Three fictional multi-page demo PDFs in `demo/pdfs/` and a dev-only test-artifact cleanup script (`npm run db:cleanup-tests:dry-run`).
> - **Proposed Architecture Designs (Not Deployed):** Production AWS deployment, peak-hour capacity model, and multi-region DR ([docs/DEPLOYMENT_SCALING.md](docs/DEPLOYMENT_SCALING.md)); secure hybrid legacy Java integration ([docs/LEGACY_JAVA_INTEGRATION.md](docs/LEGACY_JAVA_INTEGRATION.md)); 10 vector SVG + editable Mermaid diagrams ([docs/diagrams/](docs/diagrams/)); and presentation handoff ([docs/PRESENTATION_HANDOFF.md](docs/PRESENTATION_HANDOFF.md)).

## Ports

| Service / App | Port | URL |
| --- | --- | --- |
| `apps/web-shell` (Host Shell) | `5173` | `http://localhost:5173` |
| `apps/mfe-contract-vault` (MFE Remote) | `5174` | `http://localhost:5174/assets/remoteEntry.js` |
| `apps/mfe-review-approval` (MFE Remote) | `5175` | `http://localhost:5175/assets/remoteEntry.js` |
| `apps/mfe-renewal-alerts` (MFE Remote) | `5176` | `http://localhost:5176/assets/remoteEntry.js` |
| `apps/mfe-clauselens` (MFE Remote) | `5177` | `http://localhost:5177/assets/remoteEntry.js` |
| `apps/mobile` (Expo Metro / Web) | `8081` | `http://localhost:8081` |
| `services/bff` (REST BFF) | `4000` | `http://localhost:4000` |
| `services/cdc-worker` (Health & Metrics) | `9101` | `http://localhost:9101/metrics/prometheus` |
| `services/event-worker` (Health & Metrics) | `9102` | `http://localhost:9102/metrics/prometheus` |
| Prometheus (Local Observability) | `9090` | `http://127.0.0.1:9090` |
| Alertmanager (Local Observability) | `9093` | `http://127.0.0.1:9093` |
| Grafana (Local Dashboards) | `3000` | `http://127.0.0.1:3000` |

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
8. Start the lightweight observability stack (`docker-compose.observability.yml`) and verify monitoring UIs:
   ```powershell
   npm run obs:up
   npm run obs:ps
   ```
   - Prometheus Targets & Alerts: `http://127.0.0.1:9090`
   - Alertmanager UI: `http://127.0.0.1:9093`
   - Grafana (`ClauseGuard Operations` dashboard, dev creds `admin` / `clauseguard_grafana_dev_password`): `http://127.0.0.1:3000`
9. Run code quality, typechecks, security checks, and automated tests:
   ```powershell
   npm run lint
   npm run typecheck
   npm run security:audit
   npm run test
   ```

## Mobile Application (`apps/mobile` — React Native + Expo)

`apps/mobile` is a single Expo SDK 58 codebase targeting Android, iOS, and Expo web. It shares TypeScript domain models, validation schemas, date calculations, and REST client logic with the web application via `@clauseguard/domain` and `@clauseguard/api-client`, while keeping native mobile UI modules separate from the federated web microfrontends.

### Launch Mobile Web / Metro Dev Server (Windows PowerShell)
```powershell
# Start Metro & Expo Web on port 8081 (laptop browser)
$env:EXPO_NO_TELEMETRY='1'; npm run mobile:web

# Start interactive Expo Dev Server (Expo Go QR code + Android/iOS/Web targets)
$env:EXPO_NO_TELEMETRY='1'; npm run mobile:start

# Connect a physical Android/iOS phone on the same Wi-Fi LAN (replace with your laptop IPv4):
$env:EXPO_PUBLIC_API_BASE_URL='http://192.168.2.139:4000'; $env:EXPO_NO_TELEMETRY='1'; npm run mobile:start

# Build static Expo Web and Android/iOS JS production bundles:
$env:EXPO_NO_TELEMETRY='1'; npm run mobile:export:web
$env:EXPO_NO_TELEMETRY='1'; npm run mobile:export:bundles
```

- **Device Networking Notes:**
  - `services/bff` listens on `0.0.0.0:4000` (`BFF_HOST` in `.env.example`) and allows local development LAN/localhost origins when `NODE_ENV=development`.
  - **Physical devices** cannot reach `localhost` on your laptop; either let `apps/mobile/src/config/api.ts` infer the Metro LAN host automatically, set `EXPO_PUBLIC_API_BASE_URL=http://<laptop-LAN-IP>:4000`, or adjust the URL inside the mobile Login screen's **BFF Connection** panel.
  - **Android Emulator** defaults to `http://10.0.2.2:4000`.
  - **Verified vs. Pending:** Expo dependency check (`expo-doctor`), TypeScript check, Expo Web export + live Chrome mobile-viewport E2E, and Android/iOS Hermes `.hbc` bundle exports have been verified; interactive physical phone or native Android/iOS emulator testing requires Expo Go / a local device runtime.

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
- [Security Controls, Automated Code Review & CI Pipeline](docs/SECURITY_AND_CI.md)
- [Observability, Logging, Metrics & Operational Alerts](docs/OBSERVABILITY.md)
- [Production Cloud Deployment, Autoscaling & Disaster Recovery (Proposed)](docs/DEPLOYMENT_SCALING.md)
- [Secure Legacy Java Integration Architecture (Proposed)](docs/LEGACY_JAVA_INTEGRATION.md)
- [Editable Mermaid & Vector SVG Architecture Diagrams](docs/diagrams/)
- [Hackathon Presentation Handoff](docs/PRESENTATION_HANDOFF.md)
- [Project Instructions & Safety Rules](AGENTS.md)
