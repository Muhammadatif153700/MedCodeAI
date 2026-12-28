# MedCodeAI
AI-Powered Medical Coding and Claim Validation System

## Hosted academic demo

Open the [Render workspace](https://medcodeai-frontend.onrender.com/login) and sign in with an approved demo account. Use synthetic data only. The [Express API health check](https://medcodeai-backend.onrender.com/api/v1/health) and [FastAPI model readiness check](https://medcodeai-ml.onrender.com/ready) are public; inference requires a server credential.

The hosted stack uses three Docker web services, Render Key Value, and a dedicated Neon database. Nginx routes requests to two Express processes, and medical uploads are stored in Neon. Claim follow-up uses the simulator and is polled manually. When a Free service has been idle, allow it to wake up before running the demo. See the [Render runbook and acceptance results](docs/phase14-deployment-report.md) for Blueprint setup, model provisioning, evidence, and known limitations.

## Frontend

The shared Next.js workspace is in `frontend/`. See the [frontend development guide](docs/frontend-development-guide.md) for local startup, authentication, shared components and module ownership. Use the [API contract](docs/frontend-api-contract.md) when building feature screens.

## Frontend team quick start

Use **synthetic data only**. Start with the [Windows setup guide](docs/frontend-team-setup.md), [API contract](docs/frontend-api-contract.md) and [acceptance walkthrough](docs/final-fullstack-verification.md). The API exposes 117 operations; Swagger covers a subset. CRUD, auth, dashboard and reference screens run without Python or a Groq key.

```powershell
git clone --branch dev https://github.com/Muhammadatif153700/MedCodeAI.git
Set-Location MedCodeAI
.\scripts\setup-backend.ps1
# Configure backend/.env and provision your personal Neon branch per the guide.
.\scripts\setup-backend.ps1 -CheckOnly
node backend/scripts/start-dev.js
```

For pre-merge verification use the local integration checkout. The setup script never migrates or seeds. The server checks `http://127.0.0.1:5000/api/v1/health` and `/api/v1/health/db`. Press Enter to stop. See the guide for opt-in `--ml` and `--groq` flags, model approval and synthetic fixtures.

In a second terminal, run `npm ci` and `npm run dev` from `frontend/`, then open `http://localhost:3000`. The single-instance environment template explicitly sets `REDIS_MODE=disabled`. For local Redis, start a loopback Redis service and set `REDIS_MODE=optional` and `REDIS_URL` in `backend/.env` before starting the API.

## Load-balanced local setup

With Docker Compose v2, configure the **same approved synthetic-data Neon database** and JWT settings in the git-ignored `backend/.env`. Include `http://localhost:3000` in `CORS_ORIGINS`. From the repository root:

```powershell
docker compose up --build
docker compose ps
```

Open `http://localhost:3000` for the workspace. The browser calls Nginx at `http://localhost:8088/api/v1`, and Nginx distributes traffic across two private Express instances. Both share Redis, Neon PostgreSQL, and the `medical-records` volume. Compose starts no claim polling worker. Stop the stack with `docker compose down` to retain its volumes. Leave ports 3000 and 8088 available or use the [Windows verification setup](docs/required-technologies-verification.md#windows-verification-without-docker) with separate ports.

See the [Phase 11 technology verification](docs/required-technologies-verification.md) for environment variables, local Redis without Docker, evidence, and live demonstration steps.

See [final application acceptance](docs/final-requirements-compliance.md) for the live workflow, Deliverable 2 and ticket traceability, and remaining deployment requirements.
See [submission preparation](docs/submission-preparation.md) for the final gap classifications and exact archive manifests.

## Backend command reference

1. Navigate to the backend directory:
   ```bash
   cd backend
   ```
2. Install dependencies:
   ```bash
    npm ci
   ```
3. Create a local environment file from the template:
   ```bash
    if (!(Test-Path .env)) { Copy-Item .env.example .env }
   ```
    *(On macOS/Linux: `cp -n .env.example .env`.)* Complete the personal database and JWT settings first.
4. Start the development server from `backend`:
   ```bash
    node scripts/start-dev.js
   ```
   Standard mode uses the general environment directly. It omits the personal target preflight:
   ```bash
   npm start
   ```
5. Verify endpoints:
   - Application liveness: `GET http://localhost:5000/api/v1/health`
   - Database readiness: `GET http://localhost:5000/api/v1/health/db`
6. Prisma & Neon PostgreSQL commands (individual reference only; review the personal branch and pending migrations before any write):
   ```bash
   npm run prisma:validate       # Validate prisma/schema.prisma
   npm run prisma:generate       # Generate Prisma Client
   npm run prisma:migrate:deploy # Apply committed migrations to your Neon dev branch
   npm run prisma:migrate:status # Check migration status
   npm run db:seed               # Run idempotent synthetic development seed
   npm run db:verify             # Run read-only SELECT 1 check on pooled & direct URLs
   ```
7. Guarded isolated test database commands for authorized maintainers only. Skip these during team setup (`backend/.env.test`, see [docs/integration-testing-guide.md](./docs/integration-testing-guide.md)):
   ```bash
   npm run test:db:verify         # Read-only pooled/direct catalog comparison; report pending migrations
   npm run test:db:migrate:deploy # Deploy migrations to isolated test DB
   npm run test:db:migrate:status # Check migration status on isolated test DB
   npm run test:db:seed           # Run idempotent seed on isolated test DB
   npm run test:db:integrity      # Require 27 app tables, 4 migrations, 5 custom constraints and validation-run schema
   npm run test:db:upgrade        # Verify existing-data upgrade on medcodeai_upgrade_test (.env.upgrade.test)
   ```
8. API Documentation & Postman (`Phase 9E`):
   - Swagger UI (dev/test): `http://localhost:5000/api-docs` (`GET /api-docs/openapi.json`)
   - OpenAPI 3.0.3 spec: `backend/docs/openapi.yaml` (`npm run docs:validate`)
   - Registered HTTP operations: **117** under `/api/v1`. OpenAPI documents a subset.
   - [Chat, dashboard, automatic follow-up and audit contracts](./docs/phase5-api.md): role permissions, response examples and configuration. The development mock-payer worker runs separately and is disabled by default. Dashboard risk counts require the Phase 3 validation schema.
   - Postman Collection & Env: `postman/MedCodeAI-KAN4.postman_collection.json`, `postman/MedCodeAI-Local.postman_environment.json`, `postman/MedCodeAI-KAN7.postman_collection.json`
   - Demonstration, CI & Teammate Guides: [docs/kan4-demonstration-guide.md](./docs/kan4-demonstration-guide.md), [docs/kan4-api-quick-reference.md](./docs/kan4-api-quick-reference.md), [docs/kan6-api-contract.md](./docs/kan6-api-contract.md), [docs/kan7-handover.md](./docs/kan7-handover.md), [docs/ci-cd-guide.md](./docs/ci-cd-guide.md), [docs/team-integration-checklist.md](./docs/team-integration-checklist.md), [docs/kan4-final-verification-report.md](./docs/kan4-final-verification-report.md), [docs/kan4-final-handover.md](./docs/kan4-final-handover.md), [docs/kan6-compatibility-repair.md](./docs/kan6-compatibility-repair.md), [docs/dependency-security-remediation.md](./docs/dependency-security-remediation.md), [docs/validation-freshness-review.md](./docs/validation-freshness-review.md)
9. Run automated tests:
   ```bash
   npm test                 # Run mocked unit test suites
   npm run test:coverage    # Run mocked unit tests with coverage
   npm run test:integration # Run 13 guarded PostgreSQL suites against .env.test (writes synthetic fixtures)
   npm run test:newman      # Run Newman Postman collection against isolated .env.test server
   ```

> **Note:** Phase 9B security & lifecycle hardening is complete locally (see [docs/phase9b-migration-guide.md](./docs/phase9b-migration-guide.md) and [docs/encounter-lifecycle-contract.md](./docs/encounter-lifecycle-contract.md)). **KAN-6 Reference Management (`KAN-32`..`KAN-39`):** Payer, insurance plan, payer rule, claim-edit rule, ICD-10, CPT/HCPCS, modifier and rate-reference management APIs are implemented under `/api/v1/payers` using strict Zod schemas, RBAC, shared response/error envelopes, atomic transactions with audit logging, duplicate/FK/dependency protection and validation-evidence invalidation through snapshot hashing; see [docs/kan6-api-contract.md](./docs/kan6-api-contract.md). No schema migration or OpenAPI expansion was required. **Integration Status:** The KAN-7 claims and reports routers are mounted in the production app before the generic encounters router, and the KAN-7 workflow test uses the production router. **Security Notice:** `KAN-6` routes (`/payers/*`, `/validation/*`) are protected by the shared JWT authentication and RBAC middleware; the previous `F-03` unauthenticated warning is resolved. All medical data used in this project must be synthetic or de-identified.
