# MedCodeAI — KAN-6 API Inventory & Contract (`12 Mounted Operations`)

> **Scope Note:** `backend/docs/openapi.yaml` documents the **32 verified `KAN-4` operations**. This document inventories the **12 mounted `KAN-6` operations** (`10` under `/api/v1/payers` and `2` under `/api/v1/validation`). The combined backend exposes **68 mounted `/api/v1` operations** (KAN-4/5/6/7).

---

## 1. Mounted KAN-6 Endpoints

| Method & Path | Required Roles | Validation & Audit | Notes |
| :--- | :--- | :--- | :--- |
| `GET /api/v1/payers/icd10` | `ADMIN`, `CODER` | Auth + RBAC | Lists ICD-10 code catalog |
| `POST /api/v1/payers/icd10` | `ADMIN` | Zod (`code`, `description`) + atomic `CODE_LIBRARY_UPDATED` (`entityId: null`) | Returns `409` on duplicate `code` |
| `GET /api/v1/payers/cpt` | `ADMIN`, `CODER` | Auth + RBAC | Lists CPT code catalog |
| `POST /api/v1/payers/cpt` | `ADMIN` | Zod (`code`, `description`) + atomic `CODE_LIBRARY_UPDATED` (`entityId: null`) | Returns `409` on duplicate `code` |
| `GET /api/v1/payers/modifiers` | `ADMIN`, `CODER` | Auth + RBAC | Lists modifier catalog |
| `GET /api/v1/payers/rules/:payerId` | `ADMIN`, `BILLING_SPECIALIST` | Zod `:payerId` positive int | Lists rules for `payerId` |
| `POST /api/v1/payers/rules` | `ADMIN` | Zod (`payerId`, `planId?`, `ruleType`, `ruleJson`, `effectiveDate`) + atomic `PAYER_RULE_CREATED` | Persists payer rule |
| `GET /api/v1/payers/claim-edits` | `ADMIN`, `CODER`, `BILLING_SPECIALIST` | Auth + RBAC | Lists claim edit rules |
| `GET /api/v1/payers/rates` | `ADMIN`, `BILLING_SPECIALIST` | Auth + RBAC | Lists rate references |
| `POST /api/v1/payers/rates` | `ADMIN` | Zod (`payerId`, `code`, `placeOfService` len 2, `geoArea`, `rate >= 0`, `effectiveDate`) + atomic `RATE_REFERENCE_CREATED` | Enforces `rate_references_rate_non_negative` |
| `POST /api/v1/validation/process-encounter` | `ADMIN`, `CODER`, `BILLING_SPECIALIST` | Zod (`encounterId`, `rawText` min 5, `placeOfService?`) + atomic `CLAIM_VALIDATED` + `DENIAL_RISK_ASSESSED` + conditional `markValidated()` | Calls `ML_API_URL` outside DB tx (`503`/`502` if unavailable/invalid); preflight snapshot compared inside `Serializable` tx (`409 CONCURRENT_MODIFICATION` on mid-flight coding/encounter change); persists `ValidationRun` + scoped `ValidationResult`/`DenialRisk` |
| `POST /api/v1/validation/reimbursement-estimate` | `BILLING_SPECIALIST` | Zod (`payerId`, `planId?`, `placeOfService`, `serviceDate`, `geoArea?`, `items[]` with `code`, `codeType?`, `units?`) | Deterministic decimal-safe itemized estimate; selects latest effective rate on/before service date; when multiple geographies apply and `geoArea` is omitted, returns an explicit `AMBIGUOUS_GEOGRAPHY`/`ESTIMATE_INCOMPLETE` result instead of guessing; emits `MISSING_RATE` warnings |

---

## 2. Supported Deterministic Rule Structures

* **Payer rules:** `PRIOR_AUTH` (`{ required: boolean }` or `{ requiredForPlanNameContains: string[] }`), `NON_PRODUCTION_SYNTHETIC_POLICY` (`{ synthetic: true, note?: string, requiresAuthForPlusPlan: boolean }`), plus `InsurancePlan.authRequired`. Applicable rules with unsupported types, malformed JSON, extra keys, or missing `effectiveDate` fail closed (`FAILED`).
* **Claim-edit rules:** `PAIR` (both `codeA` and `codeB` present; same-code pair requires total units > 1 or multiple items), `REQUIRE_MODIFIER` (approved modifier on `codeA`; specific `modifierCode` or any approved modifier when null), optional `effectiveDate`/`endDate` windows. Actions `WARN`/`WARNING`/`FLAG` → `WARNING`; `DENY`/`ERROR` → `FAILED`; unsupported actions or invalid windows fail closed. Scoped to approved non-ICD10 procedure codes.
* **Denial risk:** Deterministic factors (missing diagnosis codes, unreviewed suggestions, prior-auth warning, missing reimbursement rates, failed validation checks) independent of ML output; persisted with `runId` and audited as `DENIAL_RISK_ASSESSED`.

---

## 3. Related Lifecycle Endpoint

* `PATCH /api/v1/encounters/:id/close` (`ADMIN`, `BILLING_SPECIALIST`) — delegates to `closeEncounter()`; records `ENCOUNTER_UPDATED` audit. See [encounter-lifecycle-contract.md](./encounter-lifecycle-contract.md).
