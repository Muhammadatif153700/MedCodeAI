# MedCodeAI - KAN-6 API Inventory & Contract (`48 Mounted Operations`)

> **Scope:** `backend/docs/openapi.yaml` covers the 32 verified KAN-4 operations. This document inventories 48 KAN-6 operations: 45 under `/api/v1/payers` and 3 under `/api/v1/validation`. See the [team checklist](team-integration-checklist.md) for the combined inventory.

---

## 1. Authorization Matrix (`KAN-32`..`KAN-39`)

All `/payers/*` endpoints require `Authorization: Bearer <jwt>` and the shared `authenticate` + `authorize` middleware. Unauthenticated requests return `401 AUTHENTICATION_REQUIRED`; disallowed roles return `403 FORBIDDEN`.

| Resource family | Read roles | Mutation roles | Audit actions |
| :--- | :--- | :--- | :--- |
| Payers (`KAN-32`) | `ADMIN`, `CODER`, `BILLING_SPECIALIST` | `ADMIN` | `PAYER_CREATED`, `PAYER_UPDATED`, `PAYER_DELETED` |
| Insurance plans (`KAN-33`) | `ADMIN`, `CODER`, `BILLING_SPECIALIST` | `ADMIN` | `INSURANCE_PLAN_CREATED`, `INSURANCE_PLAN_UPDATED`, `INSURANCE_PLAN_DELETED` |
| Payer rules (`KAN-34`) | `ADMIN`, `BILLING_SPECIALIST` | `ADMIN` | `PAYER_RULE_CREATED`, `PAYER_RULE_UPDATED`, `PAYER_RULE_DELETED` |
| Claim edit rules (`KAN-35`) | `ADMIN`, `CODER`, `BILLING_SPECIALIST` | `ADMIN` | `CLAIM_EDIT_RULE_CREATED`, `CLAIM_EDIT_RULE_UPDATED`, `CLAIM_EDIT_RULE_DELETED` |
| ICD-10, CPT, HCPCS, Modifiers (`KAN-36`, `KAN-37`, `KAN-38`) | `ADMIN`, `CODER` | `ADMIN` | `CODE_LIBRARY_UPDATED` (`entity: CODE_LIBRARY`, `entityId: null` for all create/update/delete operations) |
| Rate references (`KAN-39`) | `ADMIN`, `BILLING_SPECIALIST` | `ADMIN` | `RATE_REFERENCE_CREATED`, `RATE_REFERENCE_UPDATED`, `RATE_REFERENCE_DELETED` |

All mutations run in a Prisma `Serializable` interactive transaction with the audit write inside the same transaction. Audit persistence failure rolls back the business change and returns `500 AUDIT_LOG_FAILED`; `P2034` serialization conflicts map to `409 CONCURRENT_MODIFICATION`.

---

## 2. Endpoint Inventory (45 Payers Operations)

### 2.1 Payers (`KAN-32`)

| Method & Path | Roles | Contract |
| :--- | :--- | :--- |
| `GET /api/v1/payers` | `ADMIN`, `CODER`, `BILLING_SPECIALIST` | Paginated list (`page`, `limit`, `search` over `name`/`contact`). Returns `{ success, data: Payer[], meta: { page, limit, total, totalPages } }`. |
| `POST /api/v1/payers` | `ADMIN` | Body `{ name: string(1..120), contact?: string(<=200) | null }` (strict). `201`. Duplicate name -> `409 PAYER_NAME_CONFLICT`. |
| `GET /api/v1/payers/:id` | `ADMIN`, `CODER`, `BILLING_SPECIALIST` | Positive integer `:id`. `404 PAYER_NOT_FOUND` when missing. |
| `PATCH /api/v1/payers/:id` | `ADMIN` | At least one of `name`, `contact` (strict; no extra fields). Duplicate name -> `409 PAYER_NAME_CONFLICT`. |
| `DELETE /api/v1/payers/:id` | `ADMIN` | Blocked with `409 PAYER_IN_USE` when referenced by insurance plans, encounters, payer rules, or rate references. Success returns `{ deleted: true, id }`. |

### 2.2 Insurance Plans (`KAN-33`)

| Method & Path | Roles | Contract |
| :--- | :--- | :--- |
| `GET /api/v1/payers/plans` | `ADMIN`, `CODER`, `BILLING_SPECIALIST` | Paginated list with optional `payerId`, `search` (name). |
| `POST /api/v1/payers/plans` | `ADMIN` | Body `{ payerId: positive int, name: string(1..120), authRequired?: boolean }` (defaults `false`). Payer must exist (`404 PAYER_NOT_FOUND`). Duplicate `(payerId, name)` -> `409 PLAN_NAME_CONFLICT`. `201`. |
| `GET /api/v1/payers/plans/:id` | `ADMIN`, `CODER`, `BILLING_SPECIALIST` | `404 INSURANCE_PLAN_NOT_FOUND` when missing. |
| `PATCH /api/v1/payers/plans/:id` | `ADMIN` | At least one of `name`, `authRequired`; `payerId` cannot be changed. Duplicate name for the same payer -> `409 PLAN_NAME_CONFLICT`. |
| `DELETE /api/v1/payers/plans/:id` | `ADMIN` | Blocked with `409 PLAN_IN_USE` when referenced by encounters or payer rules. Success returns `{ deleted: true, id }`. |

### 2.3 Payer Rules (`KAN-34`)

| Method & Path | Roles | Contract |
| :--- | :--- | :--- |
| `GET /api/v1/payers/rules` | `ADMIN`, `BILLING_SPECIALIST` | Paginated list with optional `payerId`, `planId`, `ruleType`, `search` (ruleType). Returns `data` + `meta`. |
| `GET /api/v1/payers/rules/:payerId` | `ADMIN`, `BILLING_SPECIALIST` | Legacy compatibility endpoint: returns the raw array of rules for the payer (no pagination metadata). |
| `POST /api/v1/payers/rules` | `ADMIN` | Body `{ payerId, planId?: positive int|null, ruleType, ruleJson: object, effectiveDate: date }` (strict). `201`. See rule validation below. |
| `PATCH /api/v1/payers/rules/:id` | `ADMIN` | At least one field; merged result is revalidated against the same payer/plan and rule-structure rules. |
| `DELETE /api/v1/payers/rules/:id` | `ADMIN` | Deletes the rule; success returns `{ deleted: true, id }`. |

Supported rule structures (validated by `validatePayerRuleConfig` in `validation.rules.js`):

* `PRIOR_AUTH`: exactly one of `{ required: boolean }` or `{ requiredForPlanNameContains: string[] }` (non-empty array of non-empty strings). Extra keys are rejected.
* `NON_PRODUCTION_SYNTHETIC_POLICY`: `{ synthetic: true, requiresAuthForPlusPlan: boolean, note?: string }`. Extra keys are rejected.
* Any other `ruleType` or malformed structure -> `400 INVALID_PAYER_RULE`.
* `planId` (when provided) must exist (`404 INSURANCE_PLAN_NOT_FOUND`) and belong to `payerId` (`400 PAYER_PLAN_MISMATCH`); `payerId` must exist (`404 PAYER_NOT_FOUND`).

### 2.4 Claim Edit Rules (`KAN-35`)

| Method & Path | Roles | Contract |
| :--- | :--- | :--- |
| `GET /api/v1/payers/claim-edits` | `ADMIN`, `CODER`, `BILLING_SPECIALIST` | With no query parameters, returns the legacy raw array. With any query parameter, returns a paginated result supporting `page`, `limit`, `search` (`ruleType`/`codeA`/`codeB`/`action`), and exact filters `codeA`, `codeB`, `action` (`codeA`/`codeB`/`action` are normalized to trimmed uppercase). |
| `POST /api/v1/payers/claim-edits` | `ADMIN` | Body `{ ruleType, codeA, codeB?, action, effectiveDate?: date|null, endDate?: date|null, modifierCode?: string|null }` (strict). `201`. |
| `GET /api/v1/payers/claim-edits/:id` | `ADMIN`, `CODER`, `BILLING_SPECIALIST` | `404 CLAIM_EDIT_RULE_NOT_FOUND` when missing. |
| `PATCH /api/v1/payers/claim-edits/:id` | `ADMIN` | At least one field; merged result is revalidated and checked for duplicates. |
| `DELETE /api/v1/payers/claim-edits/:id` | `ADMIN` | Success returns `{ deleted: true, id }`. |

Claim-edit validation rules:

* `action` is trimmed/uppercased and must be one of `WARN`, `WARNING`, `FLAG`, `DENY`, `ERROR`, `REQUIRE_MODIFIER`; otherwise `400 INVALID_CLAIM_EDIT_RULE`.
* `codeA` is normalized (trim + uppercase) and must exist in `cpt_codes` or `hcpcs_codes`; otherwise `400 INVALID_CODE_REFERENCE`.
* `codeB`: required for all actions except `REQUIRE_MODIFIER`, and must exist in `cpt_codes` or `hcpcs_codes`; for `REQUIRE_MODIFIER` it may be omitted/blank, or if supplied must exist. Normalized to `""` when omitted (matches the non-null `claim_edit_rules.code_b` column without schema changes).
* `modifierCode`: only allowed for `REQUIRE_MODIFIER` (`400 INVALID_CLAIM_EDIT_RULE` for other actions); when supplied it must exist in `modifiers` (`400 INVALID_MODIFIER_REFERENCE`). Normalized to `null` when blank/omitted.
* `effectiveDate`/`endDate` are normalized to UTC day start; if both are present, `endDate >= effectiveDate` (`400 INVALID_DATE_WINDOW`).
* Duplicate identical rule tuple (`ruleType`, `codeA`, `codeB`, `action`, `effectiveDate`, `endDate`, `modifierCode`) -> `409 CLAIM_EDIT_RULE_CONFLICT`.

### 2.5 Code Libraries (`KAN-36` ICD-10, `KAN-37` CPT/HCPCS, `KAN-38` Modifiers)

ICD-10 (`/payers/icd10`), CPT (`/payers/cpt`), HCPCS (`/payers/hcpcs`) and Modifiers (`/payers/modifiers`) each expose the same five operations:

| Method & Path (per library) | Roles | Contract |
| :--- | :--- | :--- |
| `GET /api/v1/payers/{icd10|cpt|hcpcs|modifiers}` | `ADMIN`, `CODER` | With no query parameters, returns the legacy raw array. With any query parameter, returns paginated results supporting `page`, `limit`, `search` over `code` and `description`. Ordered by `code` ascending when paginated. |
| `POST /api/v1/payers/{library}` | `ADMIN` | Body `{ code: string(1..64), description: string(1..500) }` (strict). `code` is normalized to trimmed uppercase. Duplicate -> `409 DUPLICATE_CODE`. `201`. |
| `GET /api/v1/payers/{library}/:code` | `ADMIN`, `CODER` | `:code` is normalized to trimmed uppercase. `404 CODE_NOT_FOUND` (or `MODIFIER_NOT_FOUND`) when missing. |
| `PATCH /api/v1/payers/{library}/:code` | `ADMIN` | Body `{ description: string(1..500) }` only; code identifiers are immutable. |
| `DELETE /api/v1/payers/{library}/:code` | `ADMIN` | Reference-protected deletion, see below. Success returns `{ deleted: true, code }`. |

Reference protection (`409` when any reference exists):

* ICD-10: `coding_suggestions.icd10_code`, `claim_edit_rules.code_a/code_b` -> `CODE_IN_USE`.
* CPT/HCPCS: `coding_suggestions.cpt_code` / `hcpcs_code`, `claim_edit_rules.code_a/code_b`, `rate_references.code` -> `CODE_IN_USE`.
* Modifiers: `suggestion_modifiers.modifier_code`, `claim_edit_rules.modifier_code` -> `MODIFIER_IN_USE`.

All code-library create/update/delete operations audit `CODE_LIBRARY_UPDATED` with `entity: CODE_LIBRARY` and `entityId: null` (legacy audit compatibility because code tables use string primary keys).

### 2.6 Rate References (`KAN-39`)

| Method & Path | Roles | Contract |
| :--- | :--- | :--- |
| `GET /api/v1/payers/rates` | `ADMIN`, `BILLING_SPECIALIST` | With no query parameters, returns the legacy raw array. With any query parameter, returns paginated results supporting `page`, `limit`, `search` (`code`/`geoArea`), and exact filters `payerId`, `code`, `placeOfService`, `geoArea`. |
| `POST /api/v1/payers/rates` | `ADMIN` | Body `{ payerId, code, codeType?: 'CPT'|'HCPCS', placeOfService: string(2), geoArea: string(1..32), rate: number|decimal string, effectiveDate: date }` (strict). `201`. |
| `GET /api/v1/payers/rates/:id` | `ADMIN`, `BILLING_SPECIALIST` | `404 RATE_REFERENCE_NOT_FOUND` when missing. |
| `PATCH /api/v1/payers/rates/:id` | `ADMIN` | At least one updatable field; merged result is revalidated for code/payer references and duplicate tuple conflict. |
| `DELETE /api/v1/payers/rates/:id` | `ADMIN` | Success returns `{ deleted: true, id }`. |

Rate validation rules:

* `payerId` must exist (`404 PAYER_NOT_FOUND`).
* `code` is normalized to trimmed uppercase and must exist in CPT/HCPCS. `codeType` is an optional reference-check hint (`CPT` checks only CPT, `HCPCS` checks only HCPCS); it is **not persisted** because `rate_references` has no `code_type` column. Missing/invalid reference -> `400 INVALID_CODE_REFERENCE`.
* `placeOfService` must be exactly 2 characters; `geoArea` 1..32 characters.
* `rate` must be a finite non-negative amount with at most 2 decimal places and `<= 99,999,999.99`; numbers and decimal strings are accepted. Stored as a normalized decimal string for the `Decimal(10,2)` column.
* `effectiveDate` is normalized to UTC day start and is required.
* A duplicate `(payerId, code, placeOfService, geoArea, effectiveDate)` tuple is rejected with `409 RATE_CONFLICT`. The schema has no unique constraint on this tuple, so the check is enforced inside the `Serializable` transaction. Different `effectiveDate` values are allowed for rate versioning; same-date availability for different geographies remains distinct and the reimbursement estimator never guesses when multiple geographies apply without an explicit `geoArea` (`AMBIGUOUS_GEOGRAPHY` / `ESTIMATE_INCOMPLETE`).

---

## 3. Pagination, Filtering & Legacy Compatibility

* Pagination defaults: `page=1`, `limit=20`; `limit` is capped at `100`. Invalid/extra query parameters -> `400 VALIDATION_ERROR`.
* New collection endpoints (`GET /payers`, `/payers/plans`, `/payers/rules`) always return `{ data: [...], meta: { page, limit, total, totalPages } }`.
* Existing collection endpoints (`GET /payers/claim-edits`, `/payers/rates`, `/payers/icd10`, `/payers/cpt`, `/payers/hcpcs`, `/payers/modifiers`) preserve their old raw-array response when called **without any query parameters**. Sending any query parameter switches to the paginated response with `meta`.
* `GET /payers/rules/:payerId` always returns a raw array for backward compatibility.
* Request bodies are strict Zod objects: unknown keys are rejected with `400 VALIDATION_ERROR`. Update bodies require at least one field.

---

## 4. Error Mapping & Transaction Semantics

| Condition | HTTP | Error code |
| :--- | :--- | :--- |
| Zod validation failure / invalid id / unknown body or query field | `400` | `VALIDATION_ERROR` (with `details`) |
| Payer/plan/rule/code/rate not found | `404` | Resource-specific `*_NOT_FOUND` |
| Unique conflict (payer/plan name) | `409` | `PAYER_NAME_CONFLICT` / `PLAN_NAME_CONFLICT` |
| Duplicate code / modifier | `409` | `DUPLICATE_CODE` / `MODIFIER_IN_USE` for protected delete |
| Delete blocked by references | `409` | `PAYER_IN_USE`, `PLAN_IN_USE`, `CODE_IN_USE`, `MODIFIER_IN_USE` |
| Claim-edit duplicate / unsupported rule / invalid code/modifier/date window | `409` / `400` | `CLAIM_EDIT_RULE_CONFLICT`, `INVALID_CLAIM_EDIT_RULE`, `INVALID_CODE_REFERENCE`, `INVALID_MODIFIER_REFERENCE`, `INVALID_DATE_WINDOW` |
| Payer rule unsupported/malformed / plan mismatch | `400` | `INVALID_PAYER_RULE`, `PAYER_PLAN_MISMATCH` |
| Rate duplicate tuple | `409` | `RATE_CONFLICT` |
| Serializable transaction conflict | `409` | `CONCURRENT_MODIFICATION` |
| Audit persistence failure (transaction rolled back) | `500` | `AUDIT_LOG_FAILED` |
| Unexpected/unmapped Prisma failure | `500` | `DB_ERROR` (safe message; no raw Prisma/SQL text) |

---

## 5. Validation Evidence Invalidation

No schema change or explicit migration is needed. The existing validation snapshot already includes the encounter's payer/plan, applicable payer rules, and claim-edit rules (`validation.snapshot.js`), and `snapshotHash` is stored on each `ValidationRun`. Therefore:

* Creating, updating, or deleting an applicable payer rule or claim-edit rule immediately changes the current snapshot hash, so the latest validation run becomes `STALE` via `getValidationFreshness()` and the encounter/claim workflow gates require revalidation. Inapplicable/future rules that do not apply to the encounter do not change its hash.
* Payer/plan updates likewise change the snapshot when the encounter's stored payer/plan data differs, and stale validation evidence is blocked with the existing `VALIDATION_STALE` / `STALE_FORM` style guards.
* No destructive updates are made to `validation_runs`, `validation_results`, or `denial_risks`; invalidation is derived deterministically from the hash comparison.

---

## 6. Related Lifecycle & Validation Endpoints

| Method & Path | Required Roles | Notes |
| :--- | :--- | :--- |
| `POST /api/v1/validation/process-encounter` | `ADMIN`, `CODER`, `BILLING_SPECIALIST` | `encounterId`, optional matching `placeOfService`. Legacy `rawText` ignored. Structured compatibility and risk calls outside transactions, explicit `RULE_ONLY` and `UNAVAILABLE` fallback, scoped deterministic rows, transactional audits and freshness checks. `reviewRunId` acknowledges advisory evidence for billing/admin only. See [UC-20/21](./ml-service-contract.md#express-integration--uc-20-and-uc-21). |
| `GET /api/v1/validation/encounters/:id/latest` | `ADMIN`, `CODER`, `BILLING_SPECIALIST` | Read the latest stored outcome and stale reason without running the models or updating the encounter. |
| `POST /api/v1/validation/reimbursement-estimate` | `BILLING_SPECIALIST` | Zod (`payerId`, `planId?`, `placeOfService`, `serviceDate`, `geoArea?`, `items[]` with `code`, `codeType?`, `units?`). Deterministic decimal-safe itemized estimate; selects latest effective rate on/before service date; when multiple geographies apply and `geoArea` is omitted, returns explicit `AMBIGUOUS_GEOGRAPHY` / `ESTIMATE_INCOMPLETE` instead of guessing; emits `MISSING_RATE` warnings. |
| `PATCH /api/v1/encounters/:id/close` | `ADMIN`, `BILLING_SPECIALIST` | Delegates to `closeEncounter()`; records `ENCOUNTER_UPDATED` audit. See [encounter-lifecycle-contract.md](./encounter-lifecycle-contract.md). |

---

## 7. Supported Deterministic Rule Structures (Evaluator Contract)

* **Payer rules:** `PRIOR_AUTH` (`{ required: boolean }` or `{ requiredForPlanNameContains: string[] }`), `NON_PRODUCTION_SYNTHETIC_POLICY` (`{ synthetic: true, note?: string, requiresAuthForPlusPlan: boolean }`), plus `InsurancePlan.authRequired`. Unsupported types, malformed JSON, extra keys, or missing `effectiveDate` fail closed (`FAILED`) in the evaluator; management APIs reject unsupported/malformed structures before persistence.
* **Claim-edit rules:** `PAIR` semantics (both `codeA` and `codeB` present; same-code pair requires total units > 1 or multiple items) and `REQUIRE_MODIFIER` (approved modifier on `codeA`; specific `modifierCode` or any approved modifier when null), optional `effectiveDate`/`endDate` windows. Actions `WARN`/`WARNING`/`FLAG` -> `WARNING`; `DENY`/`ERROR` -> `FAILED`; `REQUIRE_MODIFIER` -> `FAILED` until satisfied; unsupported actions or invalid windows fail closed. Scoped to approved non-ICD10 procedure codes.
* **Denial risk:** Deterministic factors (missing diagnosis codes, unreviewed suggestions, prior-auth warning, missing reimbursement rates, failed validation checks) independent of ML output; persisted with `runId` and audited as `DENIAL_RISK_ASSESSED`.
* **Guardrails:** No fabricated ICD-10/CPT/HCPCS/modifier data is introduced by management APIs or tests; all fixtures are synthetic. No database migration or schema change was required for `KAN-32`..`KAN-39`.
