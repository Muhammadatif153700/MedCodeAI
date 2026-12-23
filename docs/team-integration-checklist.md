# MedCodeAI — Team Integration Checklist (`KAN-4` -> `dev`)

## 1. Pre-Merge Database & Environment Checklist
- [ ] Run `cd backend && npm run prisma:migrate:deploy` and `npm run prisma:generate` on your own Neon dev branch to apply `20261127000000_phase9b_security_hardening` (`users.token_version`, nullable `audit_logs.user_id`).
- [ ] Ensure `backend/.env` has `JWT_SECRET` >= 32 characters (enforced at startup by `env.js` and `server.js`).
- [ ] Never commit `.env`, `.env.test`, or `.env.upgrade.test` (all ignored by `.gitignore`).

## 2. Shared Imports & Contracts
- **Auth & RBAC:** `const { authenticate } = require('../../middleware/auth.middleware');` and `const { authorize } = require('../../middleware/rbac.middleware');`
- **Audit Logging:** `const { AuditService, AUDIT_ACTIONS, AUDIT_ENTITIES } = require('../audit');`
- **Encounter Lifecycle:** `const { startCoding, markValidated, markClaimSubmitted, closeEncounter } = require('../encounters');`

## 2a. Production Route Registration (Verified)
- [x] `KAN-7` claims and reports routers are mounted in `backend/src/routes/index.js` before the generic `/encounters` router, with no duplicate prefixes.
- [x] The application registers **103** HTTP operations under `/api/v1` (33 shared/KAN-4, 11 KAN-5, 47 KAN-6 including the 45 payer/reference-management operations from `KAN-32`..`KAN-39` and 2 validation operations, 12 KAN-7). OpenAPI remains scoped to the 32 verified KAN-4 operations and was not expanded.
- [x] `KAN-32`..`KAN-39` reference-management APIs under `/payers/*` enforce strict Zod bodies/queries, `ADMIN`-only mutations, role-gated reads, shared `sendSuccess`/`ApiError` envelopes, safe Prisma error mapping, atomic Serializable transactions with in-transaction audit logs, duplicate/FK/dependency checks and reference-protected code/modifier deletion; see [docs/kan6-api-contract.md](./kan6-api-contract.md).
- [x] Payer-rule and claim-edit-rule mutations invalidate prior validation evidence deterministically through the existing `snapshotHash` freshness gate (no schema change or migration required).
- [x] The test-only `jest.mock('../../src/routes', ...)` wrapper has been removed from `backend/tests/kan7/workflow.test.js`.
- [x] `KAN-6` `/payers/*` and `/validation/*` routes are protected by JWT authentication and RBAC; do not reintroduce unauthenticated variants.
- [x] Route registration, RBAC and reachability regression coverage lives in `backend/tests/kan7/routeRegistration.test.js`.

## 3. Teammate Responsibilities & Merge Workflow
- **Atif (`KAN-6`):** Compatibility repairs for `origin/dev` (`1756fd4`, `d59e986`), mid-flight coding-snapshot protection, and `KAN-32`..`KAN-39` reference-management APIs are implemented on `feature/final-backend-integration` (see [docs/kan6-compatibility-repair.md](./kan6-compatibility-repair.md), [docs/kan6-api-contract.md](./kan6-api-contract.md), [docs/database-contracts.md](./database-contracts.md), and [docs/validation-freshness-review.md](./validation-freshness-review.md)). Please review the diff, configure `ML_API_URL` when testing the live Python ML service, and confirm the proposed `validation_results` `run_id`/`created_at`/`coding_snapshot_hash` migration for Milestone 3+. The new management routes are mocked-tested in `backend/tests/kan6Management.test.js`; real-PostgreSQL integration tests were not run in this phase (no DB writes/migrations approved).
- **Farhan (`KAN-5`) & Haseeb (`KAN-7`):** Pass `{ tx }` into `startCoding()` / `markClaimSubmitted()` inside your Prisma transactions.
- **Frontend Team:** Consume `/api/v1/*` with `Authorization: Bearer <jwt>`; see `http://localhost:5000/api-docs` and `docs/kan4-api-quick-reference.md`. Never connect frontend directly to PostgreSQL.
