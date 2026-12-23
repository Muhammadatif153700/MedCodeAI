# MedCodeAI
AI-Powered Medical Coding and Claim Validation System

## Backend Setup (Phase 1)

1. Navigate to the backend directory:
   ```bash
   cd backend
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Create a local environment file from the template:
   ```bash
   copy .env.example .env
   ```
   *(On macOS/Linux: `cp .env.example .env`)*
4. Start the development server:
   ```bash
   npm run dev
   ```
   Or start in standard mode:
   ```bash
   npm start
   ```
5. Verify endpoints:
   - Application liveness: `GET http://localhost:5000/api/v1/health`
   - Database readiness: `GET http://localhost:5000/api/v1/health/db`
6. Prisma & Neon PostgreSQL commands:
   ```bash
   npm run prisma:validate       # Validate prisma/schema.prisma
   npm run prisma:generate       # Generate Prisma Client
   npm run prisma:migrate:deploy # Apply committed migrations to your Neon dev branch
   npm run prisma:migrate:status # Check migration status
   npm run db:seed               # Run idempotent synthetic development seed
   npm run db:verify             # Run read-only SELECT 1 check on pooled & direct URLs
   ```
7. Guarded isolated test database commands (`backend/.env.test`, see [docs/integration-testing-guide.md](./docs/integration-testing-guide.md)):
   ```bash
   npm run test:db:verify         # Read-only pooled/direct catalog comparison; report pending migrations
   npm run test:db:migrate:deploy # Deploy migrations to isolated test DB
   npm run test:db:migrate:status # Check migration status on isolated test DB
   npm run test:db:seed           # Run idempotent seed on isolated test DB
   npm run test:db:integrity      # Require 27 app tables, 3 migrations, 5 custom constraints and validation-run schema
   npm run test:db:upgrade        # Verify existing-data upgrade on medcodeai_upgrade_test (.env.upgrade.test)
   ```
8. API Documentation & Postman (`Phase 9E`):
   - Swagger UI (dev/test): `http://localhost:5000/api-docs` (`GET /api-docs/openapi.json`)
   - OpenAPI 3.0.3 spec: `backend/docs/openapi.yaml` (`npm run docs:validate`)
   - Registered HTTP operations: **112** under `/api/v1` (33 shared/KAN-4, 11 KAN-5, 47 KAN-6, 13 claims/reports, 5 chat, 3 dashboard). OpenAPI remains scoped to the 32 verified KAN-4 operations.
   - [Chat, dashboard, automatic follow-up and audit contracts](./docs/phase5-api.md): role permissions, response examples and configuration. The development mock-payer worker runs separately and is disabled by default. Dashboard risk counts require the Phase 3 validation schema.
   - Postman Collection & Env: `postman/MedCodeAI-KAN4.postman_collection.json`, `postman/MedCodeAI-Local.postman_environment.json`, `postman/MedCodeAI-KAN7.postman_collection.json`
   - Demonstration, CI & Teammate Guides: [docs/kan4-demonstration-guide.md](./docs/kan4-demonstration-guide.md), [docs/kan4-api-quick-reference.md](./docs/kan4-api-quick-reference.md), [docs/kan6-api-contract.md](./docs/kan6-api-contract.md), [docs/kan7-handover.md](./docs/kan7-handover.md), [docs/ci-cd-guide.md](./docs/ci-cd-guide.md), [docs/team-integration-checklist.md](./docs/team-integration-checklist.md), [docs/kan4-final-verification-report.md](./docs/kan4-final-verification-report.md), [docs/kan4-final-handover.md](./docs/kan4-final-handover.md), [docs/kan6-compatibility-repair.md](./docs/kan6-compatibility-repair.md), [docs/dependency-security-remediation.md](./docs/dependency-security-remediation.md), [docs/validation-freshness-review.md](./docs/validation-freshness-review.md)
9. Run automated tests:
   ```bash
   npm test                 # Run mocked unit test suites (32 suites)
   npm run test:coverage    # Run mocked unit tests with coverage
   npm run test:integration # Run 12 guarded PostgreSQL suites against .env.test (writes synthetic fixtures)
   npm run test:newman      # Run Newman Postman collection against isolated .env.test server
   ```

> **Note:** Phase 9B security & lifecycle hardening is complete locally (see [docs/phase9b-migration-guide.md](./docs/phase9b-migration-guide.md) and [docs/encounter-lifecycle-contract.md](./docs/encounter-lifecycle-contract.md)). **KAN-6 Reference Management (`KAN-32`..`KAN-39`):** Payer, insurance plan, payer rule, claim-edit rule, ICD-10, CPT/HCPCS, modifier and rate-reference management APIs are implemented under `/api/v1/payers` using strict Zod schemas, RBAC, shared response/error envelopes, atomic transactions with audit logging, duplicate/FK/dependency protection and validation-evidence invalidation through snapshot hashing; see [docs/kan6-api-contract.md](./docs/kan6-api-contract.md). No schema migration or OpenAPI expansion was required. **Integration Status:** The KAN-7 claims and reports routers are mounted in the production app before the generic encounters router, and the KAN-7 workflow test uses the production router. **Security Notice:** `KAN-6` routes (`/payers/*`, `/validation/*`) are protected by the shared JWT authentication and RBAC middleware; the previous `F-03` unauthenticated warning is resolved. All medical data used in this project must be synthetic or de-identified.
