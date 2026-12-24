# MedCodeAI — Validation Freshness, Completeness & Transaction Review (`Phase 3`)

## 1. Durable Validation Freshness Design
- **Snapshot Identity:** `validation.snapshot.js` builds a canonical, deterministic snapshot of the encounter (date, place of service, payer/plan), all coding suggestions (codes, units, review status, modifiers), applicable payer rules, and claim-edit rules, then hashes it with SHA-256 (`snapshotHash`). Workflow-managed `encounter.status` transitions (`CODING_IN_PROGRESS -> VALIDATED -> CLAIM_SUBMITTED`) are intentionally excluded from the fingerprint and enforced separately by lifecycle transitions. Ordering and `Date`/string input forms do not affect the hash.
- **Durable Run Identity:** Every validation creates a `ValidationRun` row (`encounterId`, `snapshotHash`, `snapshotJson`, `overallStatus`, `modelVersion = deterministic-v2.0`, `createdAt`). `ValidationResult` and `DenialRisk` rows carry `runId` and `codingSnapshotHash`; history is append-only and never overwritten.
- **Freshness States (`getValidationFreshness`):** Evaluates only the latest `ValidationRun` (`createdAt desc, id desc`):
  - `MISSING` — no run exists (legacy `ValidationResult`/`DenialRisk` rows with `runId = null` are ignored and require revalidation).
  - `STALE` — latest run's `snapshotHash` does not match the current snapshot (coding, payer, plan, encounter date/place, or rule changes).
  - `INCOMPLETE` — latest run has no scoped `ValidationResult` rows.
  - `FAILED` — latest run has `overallStatus = FAILED` or a `FAILED` result.
  - `HIGH_RISK` — latest run has a `HIGH` `DenialRisk`.
  - `FRESH` — latest run matches the current snapshot, is complete, and has no `FAILED`/`HIGH` blockers (`WARNING` is allowed for gating).
- **ML calls outside transactions:** `POST /api/v1/validation/process-encounter` projects reviewed features before compatibility inference. A changed snapshot, encounter status, latest run or optional indicator causes `409 CONCURRENT_MODIFICATION` before persistence. The second call follows the validation commit. Late risk responses cannot update superseded runs. Integrated runs also require completed inference and any applicable advisory review. See [the current contract](./ml-service-contract.md).
- **Lifecycle Gate:** `markValidated()` requires a fresh, complete, passing run matching the current snapshot (`409 VALIDATION_STALE` when stale, `400 VALIDATION_NOT_PASSED` for failed/high-risk/missing runs), plus ≥1 approved coding suggestion, 0 `SUGGESTED` suggestions, and no pending review.
- **Claims/Reports Gate:** `loadEncounter` in `claims/encounter-data.js` gates claim-form/report generation on freshness (`400 VALIDATION_REQUIRED`, `409 VALIDATION_STALE`, `400 CLAIM_VALIDATION_FAILED`, `400 REVIEW_REQUIRED`). Claim preparation/submission compares the stored form fingerprint (codes, modifiers, units, validation run) against freshly derived validated inputs, so a newer run ID alone never authorizes a materially different claim; tampered stored payloads are overwritten with validated data. Claim edits revalidate against the stored/current run identity; legacy null-run claims are allowed once the current snapshot is fresh.
- **Corrected Revalidation:** Fixing coding and re-running validation creates a new `ValidationRun` with a new hash; prior failed runs remain in history and no longer block gating.

## 2. Additive Forward-Only Migration (Authored, Not Applied)
- Migration: `backend/prisma/migrations/20261223000000_validation_freshness/migration.sql`.
- Adds nullable `effective_date`, `end_date`, `modifier_code` to `claim_edit_rules` (nulls mean always effective / no specific modifier for legacy rows).
- Creates `validation_runs` (FK to `encounters`, 3 indexes) and adds nullable `run_id`, `coding_snapshot_hash`, `created_at` to `validation_results` and `run_id`, `created_at` to `denial_risks` with indexes/FKs.
- No `DROP`/`TRUNCATE`; existing migrations untouched; legacy rows preserved and treated as requiring revalidation. Schema model/table count: **27** (was 26).

## 3. `SERIALIZABLE_TX.timeout` Assessment (`15000 ms` -> `30000 ms`)
- **Query Audit:** `countEncounterDependents` already runs 5 indexed `count()` queries in parallel via `Promise.all` (`@@index([encounterId])` on all 5 tables).
- **Root Cause of Timeout:** Remote Neon Singapore TLS latency spiked to `22.8s` during Newman `deleteEncounter` cleanup, exceeding Prisma's `15000 ms` timeout.
- **Conclusion:** Increasing `SERIALIZABLE_TX.timeout` to `30000 ms` (`maxWait: 10000`) is justified for remote Neon TLS while preserving full `Serializable` isolation and `P2034` conflict detection.
