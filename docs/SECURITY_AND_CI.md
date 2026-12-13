# ClauseGuard — Security Controls, Automated Code Review & CI Pipeline

This document details ClauseGuard's Milestone 5 automated code quality checks, static/secret/dependency security scans, targeted security hardening, and GitHub Actions CI configuration.

> **Verification Boundary:** ClauseGuard's automated quality and security checks have been verified **locally** on Windows 11 + Docker Desktop. Remote GitHub Actions runs on `ubuntu-latest` produced:
> - **Runs #1 (`6733b08`) & #2 (`931c6c2`):** `Automated Unit & Integration Tests` **PASSED**, `Security Scans` **PASSED**, `Code Quality` **FAILED** (`.gitignore` excluded `apps/mobile/src/storage/tokenStorage.ts`), `Build Verification` **SKIPPED**.
> - **Run #3 (`c936786`):** `Code Quality` **PASSED**, `Automated Unit & Integration Tests` **PASSED**, `Build Verification` **PASSED**, `Semgrep SAST` **PASSED**, `Security report artifact upload` **PASSED**, `Gitleaks` **FAILED** (`2` heuristic `generic-api-key` false positives in historical commit `c936786:docs/LEGACY_JAVA_INTEGRATION.md` lines `167` & `185`), and `npm audit` was **SKIPPED** following Gitleaks failure.
>
> Locally, the fictional `Idempotency-Key` UUID in `docs/LEGACY_JAVA_INTEGRATION.md` was replaced with `example-idempotency-key-001`, `.gitleaksignore` records fingerprint-scoped exceptions for those 2 historical documentation lines, and `.github/workflows/ci.yml` sets `if: ${{ !cancelled() }}` on Gitleaks and `npm audit` so all 3 security scanners execute and report independently while still failing the job if any check fails. A complete passing remote CI run will only be claimed after the next commit/push succeeds. The application has **not** undergone external penetration testing or formal production certification.

---

## 1. GitHub Actions CI Pipeline (`.github/workflows/ci.yml`)

- **Triggers:** `push` (`main`), `pull_request` (`main`), and `workflow_dispatch`.
- **Permissions & Runner Runtimes:** Top-level `permissions: { contents: read }` (least privilege); uses `actions/checkout@v7`, `actions/setup-node@v7`, and `actions/upload-artifact@v7` (`node24` action wrapper runtime, eliminating Node.js 20 deprecation warnings) while building/testing ClauseGuard on **Node.js 22**.
- **Jobs:**
  1. **`code_quality`:** Runs `npm ci`, `npm run build:packages`, `npm run lint` (`eslint .`), and `npm run typecheck` across all 12 npm workspaces (`domain`, `api-client`, `ai-core`, `bff`, `cdc-worker`, `event-worker`, `web-shell`, 4 MFEs, `mobile`).
  2. **`automated_tests`:** Starts disposable Postgres, MongoDB replica set (`rs0` via `mongo-init`), Redis, and RabbitMQ containers via `docker compose up -d --wait`, runs `npm run infra:health`, `npm run bff:migrate`, and `npm test` (using ephemeral CI-only secrets and `GEMINI_API_KEY=''` so deterministic fallback & unit/integration suites run without live paid API keys), tears down containers with `docker compose down -v`, and uploads `ci-test-output.log`.
  3. **`security_scanning`:** Checks out full Git history (`fetch-depth: 0`) and executes:
     - **Semgrep SAST** (`semgrep/semgrep:latest` with `--metrics=off --config .semgrep.yml --config p/typescript --config p/react --config p/secrets --error`)
     - **Gitleaks Secret Scan** (`zricethezav/gitleaks:latest` against source and full Git commit history using `.gitleaks.toml` + `.gitleaksignore` with `--redact` and `if: ${{ !cancelled() }}`)
     - **npm Dependency Audit** (`if: ${{ !cancelled() }}`; generates `npm-audit-report.json` artifact and enforces `npm run security:audit` gate failing on `high` or `critical` vulnerabilities even if another scanner failed)
     - Uploads `semgrep-report.json`, `gitleaks-report.json`, and `npm-audit-report.json` even when checks fail (`if: always()`), without blanket `continue-on-error`.
  4. **`build_verification`:** Dependent on `code_quality`; verifies `npm run build:services`, `npm run web:build`, `npm run mobile:export:web`, and `npm run mobile:export:bundles` (Android & iOS `.hbc` bundles).

---

## 2. Automated Quality & Security Tools

### ESLint (`eslint.config.mjs`)
- ESLint 10 flat configuration with `@eslint/js`, `typescript-eslint`, `eslint-plugin-react-hooks`, and `globals`.
- Enforces `no-unused-vars` (`^_` prefix allowed), `no-debugger`, `no-eval`, `no-implied-eval`, `no-new-func`, `eqeqeq`, `prefer-const`, `react-hooks/rules-of-hooks`, `react-hooks/exhaustive-deps`, `react-hooks/purity`, and `no-console` warnings on client/package/route modules.
- Excludes generated outputs (`**/dist/**`, `**/.expo/**`, `**/.mf/**`, `**/.vite/**`, `storage/**`, `demo/pdfs/**`).

### Semgrep SAST (`.semgrep.yml`)
Custom first-party SAST rules covering:
- Parameterized SQL enforcement (`clauseguard-no-sql-string-concat`)
- Command execution restrictions (`clauseguard-no-exec-shell`, `clauseguard-no-eval-or-new-function`)
- React XSS prevention (`clauseguard-no-dangerously-set-innerhtml`)
- Cryptography & JWT checks (`clauseguard-no-weak-hash-in-services`, `clauseguard-no-jwt-ignore-expiration`)
- Hardcoded key & sensitive log guards (`clauseguard-no-hardcoded-google-api-key`, `clauseguard-no-sensitive-doc-logging`)

### Gitleaks (`.gitleaks.toml`)
- Uses Gitleaks default ruleset (`useDefault = true`) across source and Git commit history with `--redact`.
- Narrowly scoped allowlist in `.gitleaks.toml` covers only explicit development placeholders from `.env.example`, `seed.ts` (`DemoPassword123!`), and unit/integration test fixtures (`test-only-jwt-secret-32chars`, `test-gemini-key-unused`). Untracked `.env` files are excluded via `.gitignore`.
- Fingerprint-scoped exceptions in `.gitleaksignore` address only two verified heuristic false positives in historical commit `c936786c093962abe579bb468e34e3e1d237e43d` (`docs/LEGACY_JAVA_INTEGRATION.md` lines `167` & `185`, fictional `Idempotency-Key` UUID example replaced in the working tree by `example-idempotency-key-001`).

### Dependency Audit (`npm audit`)
- Gate policy (`npm run security:audit`): `npm audit --audit-level=high` fails builds on **high** or **critical** vulnerabilities while reporting moderate/low advisories transparently.

---

## 3. Application Security Controls & Development vs. Production Boundary

| Control | Implementation | Notes / Hardening |
| --- | --- | --- |
| Password Hashing | `scrypt` with 16-byte random salt & `crypto.timingSafeEqual` | `services/bff/src/services/password.ts` |
| JWT Auth | HMAC-SHA256 (`HS256`) pinned in `signAuthToken` & `jwt.verify`, configurable expiry (`8h`) | Algorithm pinning added in M5 (`auth.ts`) |
| RBAC & Isolation | Enterprise tenant header/membership checks (`x-organization-id`), role gates on approvals, strict `ownerUserId` checks on ClauseLens | Consumer registration rejects non-`CONSUMER` roles (`403`) |
| SQL Injection | Static `$1, $2...` parameterized PostgreSQL queries | Dynamic `WHERE` string assembly in `contractRouter.get('/')` replaced with static nullable parameters in M5 |
| PDF Uploads & Downloads | Multer 15 MB limit, `%PDF-` magic-byte check, UUID storage keys, path-traversal guard (`resolveSafeStoragePath`), CRLF/quote-sanitized `Content-Disposition` | Stored outside public static directories |
| HTTP & Rate Limiting | Helmet security headers, `/api` rate limit (`300/min`), `/auth` limiter (`60/min`) | `services/bff/src/app.ts` & `auth.routes.ts` |
| AI Prompt Boundaries | `buildUntrustedDocumentBlock` delimiters, Zod output validation, citation verification against page text, non-auto-approval | Live keys read solely from environment config |
| Error & Log Redaction | Pino redaction on `authorization`, `cookie`, `password`, `token`, `jwt`, `pages`, `documentText`, `extractedText`; opaque 500 JSON responses | Stack traces never returned in HTTP errors |
| **Dev vs. Production Config** | `services/bff/src/config.ts` & `seed.ts` | `NODE_ENV=production` refuses startup if `JWT_SECRET` contains `dev-only` or if `DATABASE_URL`, `MONGODB_URI`, `REDIS_URL`, or `RABBITMQ_URL` retain `_dev_password` defaults; `seedDevelopmentDatabase()` refuses production execution; LAN/localhost CORS auto-allowance applies **only** when `NODE_ENV === 'development'`. |

---

## 4. Exact Local Verification Commands (Windows PowerShell)

```powershell
# 1. ESLint across all 12 workspaces
npm run lint

# 2. Build packages/services & run TypeScript verification across all 12 workspaces
npm run build:services
npm run typecheck

# 3. Unit & integration tests (requires running Docker Compose infrastructure)
npm run infra:health
npm run test --workspace=@clauseguard/domain --workspace=@clauseguard/ai-core
npm run test --workspace=@clauseguard/bff

# 4. Dependency vulnerability audit (high/critical gate + summary)
npm run security:audit
npm audit

# 5. Gitleaks secret scan (Git history + first-party directories via Docker)
docker run --rm -v "${PWD}:/repo" zricethezav/gitleaks:latest detect --source=/repo --config=/repo/.gitleaks.toml --redact --no-banner

# 6. Offline Semgrep custom SAST rules on first-party source directories via Docker
docker run --rm `
  -v "${PWD}/.semgrep.yml:/scan/.semgrep.yml:ro" `
  -v "${PWD}/services/bff/src:/scan/services/bff/src:ro" `
  -v "${PWD}/services/cdc-worker/src:/scan/services/cdc-worker/src:ro" `
  -v "${PWD}/services/event-worker/src:/scan/services/event-worker/src:ro" `
  -v "${PWD}/packages/domain/src:/scan/packages/domain/src:ro" `
  -v "${PWD}/packages/api-client/src:/scan/packages/api-client/src:ro" `
  -v "${PWD}/packages/ai-core/src:/scan/packages/ai-core/src:ro" `
  -v "${PWD}/apps/web-shell/src:/scan/apps/web-shell/src:ro" `
  -v "${PWD}/apps/mfe-contract-vault/src:/scan/apps/mfe-contract-vault/src:ro" `
  -v "${PWD}/apps/mfe-review-approval/src:/scan/apps/mfe-review-approval/src:ro" `
  -v "${PWD}/apps/mfe-renewal-alerts/src:/scan/apps/mfe-renewal-alerts/src:ro" `
  -v "${PWD}/apps/mfe-clauselens/src:/scan/apps/mfe-clauselens/src:ro" `
  -v "${PWD}/apps/mobile/src:/scan/apps/mobile/src:ro" `
  -v "${PWD}/infra/scripts:/scan/infra/scripts:ro" `
  semgrep/semgrep:latest semgrep scan --metrics=off --disable-version-check --no-git-ignore -j 1 --config /scan/.semgrep.yml --error /scan
```

---

## 5. Observed Scan Results & Known Findings

- **ESLint (`npm run lint`):** `0` errors, `0` warnings across all 12 workspaces after resolving 1 dead variable (`cacheStatus`), 1 lazy `useState` `Date.now()` initializer (`mfe-contract-vault`), 1 dead initializer (`contractTitle` in `approval.routes.ts`), and narrowly annotating Express `namespace Express` augmentations.
- **Semgrep (`.semgrep.yml` on 78 target files / 8 rules):** Flagged `1` dynamic SQL `WHERE ${conditions.join(' AND ')}` construction in `services/bff/src/routes/contract.routes.ts`; refactored to static nullable parameters (`$2::text IS NULL OR ...`). Re-scan result: **`0` findings**. *(Note: Remote Semgrep registry packs `p/typescript`, `p/react`, `p/secrets` are configured for GitHub-hosted CI runners where external registry fetch is unconstrained; local Docker verification ran the offline `.semgrep.yml` ruleset.)*
- **Gitleaks:** Local post-remediation scans report **`0` leaks** across `11` Git commits (`1.86 MB`) with `.gitleaks.toml` + `.gitleaksignore`, and **`0` leaks** across all `182` tracked/stageable first-party files (`880.14 KB`). Local untracked `.env` holds the developer's local config (excluded from Git tracking). *(Remote run `#3` at `c936786` prior to this fix flagged 2 `generic-api-key` false positives on fictional `Idempotency-Key` documentation lines `167` and `185` of `docs/LEGACY_JAVA_INTEGRATION.md`, now remediated.)*
- **Dependency Audit (`npm audit`):** `0` critical, `0` high, `0` low, **`3` moderate** (`minimatch` ReDoS/`escape()` advisory inside `@expo/fingerprint` -> transitive under `expo@58.1.3`). Automatic fix (`npm audit fix --force`) proposes downgrading `expo` to `52.0.49` (breaking Expo SDK 58), so it was **not** applied; CLI build-time fingerprinting has no runtime exposure in the BFF or mobile client.
