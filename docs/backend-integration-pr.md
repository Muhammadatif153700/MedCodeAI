# Integrate coding, validation, ML risk and claims workflows for frontend development

**Base:** `dev` · **Head:** `feature/final-backend-integration`

## Summary

This branch connects the existing backend modules into an authenticated synthetic encounter workflow and gives frontend developers a reproducible Windows setup. It includes:

- Shared routes for claims and reports, role-specific dashboards, grounded chat, audit events and an opt-in mock-payer follow-up worker.
- Payer, plan, rule, claim-edit, code, modifier and rate management. Reimbursement exposes missing rates and partial totals.
- Coding review, deterministic validation snapshots and stale-evidence checks before reporting and billing. Authorized acknowledgment preserves exact prediction values and cannot override mandatory failures.
- A private FastAPI service for synthetic compatibility and denial-risk predictions. Approved manifests, a shared process-only credential and explicit unavailable states support local development.
- Groq TXT and text-based PDF analysis, bounded PDF parsing, evidence filtering, and narrowly scoped transient request retries. Benchmark requests retain a single attempt.
- [Team setup](frontend-team-setup.md), a [112-operation contract](frontend-api-contract.md) checked against the router, and guarded PostgreSQL verification tools.

## Database and rollout

Relative to `dev`, review the existing `20261223000000_validation_freshness` and `20261223010000_validation_ml_evidence` migrations. Check migration status on a personal synthetic development branch before deploying pending files. Legacy evidence may require revalidation. Installation and startup never apply migrations, seed data or import references. Model binaries, generated training data and credentials stay local.

## Verification

- Clean Windows clone: locked backend install, schema validation, Prisma Client generation, pinned Python dependency checks and offline configuration checks.
- 367 mocked tests across 36 suites; existing 32-operation OpenAPI document validated. The full frontend contract has independent route coverage.
- Guarded PostgreSQL: 28/28 tests across 13 suites in one run after an earlier workflow timeout. All 527 pre-run row fingerprints matched; only 18 login audit events were added across both attempts. Pooled and direct catalogs matched with four valid migrations and no pending changes.
- Express and guarded database health returned HTTP 200. FastAPI loaded both approved models and responded to authenticated inference. [Live workflow and benchmark evidence](phase6d-live.md).

## Review considerations

The project uses synthetic data, simulated payer responses and incomplete rate coverage. The historical Groq benchmark was 17/20; the latest was 16/20 exact and code-only, with two coding mismatches and two unavailable responses. It missed the strict threshold of over 80% with zero errors. No scoring changes or live rerun were made in the handover phase.

Please review the two migrations, role boundaries, validation freshness, fallback UI states and team setup. This PR does not include a frontend or production deployment.
