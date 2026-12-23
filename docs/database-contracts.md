# MedCodeAI — Database Integration Contracts

> **Status (Phase 4):** Initial migration (`20261125000000_init`) and synthetic seed data are deployed to `ali_dev` with Prisma Client `v6.19.3`. Teammates should apply committed migrations to their own Neon dev branches via `npm run prisma:migrate:deploy`. See [team-handover.md](./team-handover.md).

---

## 1. Shared Prisma Client Import Path

All backend modules must import the shared singleton from:

```js
const { prisma } = require('../../config/prisma');
```

Never instantiate `new PrismaClient()` inside controllers, services, or routes.

---

## 2. Exact Prisma Client Model Accessors

| Module Owner | Prisma Accessor (`prisma.<name>`) | Key Fields & Foreign Keys |
| :--- | :--- | :--- |
| **KAN-4 (Ali)** | `prisma.role`, `prisma.user`, `prisma.auditLog`, `prisma.patient`, `prisma.provider`, `prisma.encounter` | `User(email, roleId, isActive, accountStatus)`, `AuditLog(userId, action, entity, entityId)`, `Encounter(patientId, providerId, payerId, planId, encounterDate, placeOfService, status)` |
| **KAN-5 (Farhan)** | `prisma.medicalRecord`, `prisma.aiAnalysis`, `prisma.codingSuggestion`, `prisma.suggestionModifier` | `MedicalRecord(encounterId, uploadedBy, filePath, fileType, status, createdAt)`, `AiAnalysis(recordId, runBy, extractedJson, modelName, status)`, `CodingSuggestion(analysisId, codeType, icd10Code, cptCode, hcpcsCode, units, reviewStatus, reviewedBy, reviewComment)`, `SuggestionModifier(suggestionId, modifierCode, reviewStatus)` |
| **KAN-6 (Atif)** | `prisma.payer`, `prisma.insurancePlan`, `prisma.payerRule`, `prisma.rateReference`, `prisma.claimEditRule`, `prisma.icd10Code`, `prisma.cptCode`, `prisma.hcpcsCode`, `prisma.modifier`, `prisma.validationRun`, `prisma.validationResult`, `prisma.denialRisk` | `Payer(name unique, contact?)`, `InsurancePlan(payerId, name, authRequired)` + `@@unique([payerId, name])`, `PayerRule(payerId, planId?, ruleType, ruleJson, effectiveDate)`, `RateReference(payerId, code, placeOfService, geoArea, rate, effectiveDate)`, `ClaimEditRule(ruleType, codeA, codeB, action, effectiveDate?, endDate?, modifierCode?)`, `ValidationRun(encounterId, snapshotHash, snapshotJson, overallStatus, modelVersion, createdAt)`, `ValidationResult(encounterId, runId?, codingSnapshotHash?, ruleType, status, message, modelVersion, createdAt)`, `DenialRisk(encounterId, runId?, issue, riskLevel, recommendedAction, createdAt)`. CRUD rules/dependencies are documented below. |
| **KAN-7 (Haseeb)** | `prisma.report`, `prisma.claim`, `prisma.claimStatusHistory` | `Report(encounterId, generatedBy, contentJson, status)`, `Claim(encounterId, submittedBy?, formDataJson, status, submittedAt?, externalRef?)`, `ClaimStatusHistory(claimId, status, note?, followUpDate?, changedAt)` |
| **Open Decision** | `prisma.chatSession`, `prisma.chatMessage` | `ChatSession(userId, createdAt)`, `ChatMessage(sessionId, sender, content, createdAt)` |

---

## 3. Shared Enum Values

All modules must use these exact Prisma enum strings:

* **`AccountApprovalStatus`:** `PENDING`, `APPROVED`, `REJECTED`
* **`EncounterStatus`:** `OPEN`, `CODING_IN_PROGRESS`, `VALIDATED`, `CLAIM_SUBMITTED`, `CLOSED`
* **`MedicalRecordStatus`:** `UPLOADED`, `ANALYZING`, `ANALYZED`, `FAILED`
* **`AiAnalysisStatus`:** `ANALYZING`, `ANALYZED`, `FAILED`
* **`CodeType`:** `ICD10`, `CPT`, `HCPCS`
* **`ReviewStatus`:** `SUGGESTED`, `ACCEPTED`, `EDITED`, `REJECTED`
* **`ValidationStatus`:** `PASSED`, `WARNING`, `FAILED`
* **`RiskLevel`:** `LOW`, `MEDIUM`, `HIGH`
* **`ReportStatus`:** `GENERATED`, `EXPORTED`
* **`ClaimStatus`:** `DRAFT`, `VALIDATED`, `READY`, `SUBMITTED`, `IN_PROCESS`, `PENDING_INFO`, `REJECTED`, `CORRECTED`, `RESUBMITTED`, `ACCEPTED`, `PAID`, `DENIED`, `APPEALED`, `CLOSED`
* **`ChatSender`:** `USER`, `ASSISTANT`

---

## 4. Cross-Module Dependencies & Example Queries

* **KAN-4 → All:** Provides `User` (auth/RBAC), `Encounter`, `Patient`, `Provider`, and `AuditLog`.
* **KAN-5 → KAN-6:** `CodingSuggestion` rows with `reviewStatus: 'ACCEPTED'` or `'EDITED'` feed `ValidationResult` & `DenialRisk`.
* **KAN-6 → KAN-4/5/7:** `Payer` and `InsurancePlan` are required FKs on `Encounter`; the latest `ValidationRun` (matched by `snapshotHash` to the current encounter/coding/rules snapshot) plus its scoped `ValidationResult` & `DenialRisk` rows gate `markValidated()`, claim-form/report generation, and `Claim` submission (`SEQ-6`). Legacy rows with `runId = null` are ignored and require revalidation. See [validation-freshness-review.md](./validation-freshness-review.md).

### KAN-6 Reference Management Contracts (`KAN-32`..`KAN-39`, No Schema Change)

All management writes live in `backend/src/modules/payers/payers.service.js`, use the shared `{ prisma }` singleton, strict Zod schemas from `payers.schemas.js`, and `prisma.$transaction(fn, { isolationLevel: 'Serializable' })` with `AuditService.log(..., { tx })` inside the transaction.

| Model / Table | Management Constraints Enforced in Service |
| :--- | :--- |
| `Payer` / `payers` | `name` unique (service pre-check + `P2002` mapping -> `409 PAYER_NAME_CONFLICT`); `contact` nullable. Delete blocked while referenced by `InsurancePlan`, `Encounter`, `PayerRule`, or `RateReference` (`409 PAYER_IN_USE`). |
| `InsurancePlan` / `insurance_plans` | `@@unique([payerId, name])` mapped to `409 PLAN_NAME_CONFLICT`; `payerId` must exist (`404 PAYER_NOT_FOUND`) and is immutable on update; delete blocked while referenced by `Encounter` or `PayerRule` (`409 PLAN_IN_USE`). |
| `PayerRule` / `payer_rules` | `payerId` must exist; optional `planId` must exist and match `payerId` (`400 PAYER_PLAN_MISMATCH`); `ruleType`/`ruleJson` validated against the evaluator's supported structures (`PRIOR_AUTH`, `NON_PRODUCTION_SYNTHETIC_POLICY`). `ruleJson` stored as JSON; `effectiveDate` normalized to a UTC day date. |
| `ClaimEditRule` / `claim_edit_rules` | `action` normalized uppercase and limited to `WARN`/`WARNING`/`FLAG`/`DENY`/`ERROR`/`REQUIRE_MODIFIER`; `codeA` (and `codeB` where required) must reference existing `CptCode`/`HcpcsCode`; `modifierCode` only for `REQUIRE_MODIFIER` and must reference existing `Modifier`; optional date window validated (`endDate >= effectiveDate`). Because `codeB` is non-null in the schema, omitted `codeB` for `REQUIRE_MODIFIER` is normalized to `""` (no migration). Duplicate tuple check is service-enforced (`409 CLAIM_EDIT_RULE_CONFLICT`) and runs in the Serializable transaction. |
| `Icd10Code`, `CptCode`, `HcpcsCode`, `Modifier` | String primary-key `code`; create/read/update/delete normalize `code` (trim + uppercase). Updates change `description` only. Deletes are reference-protected: ICD-10 (`CodingSuggestion.icd10Code`, `ClaimEditRule.codeA/codeB`), CPT/HCPCS (`CodingSuggestion` code column, `ClaimEditRule.codeA/codeB`, `RateReference.code`), Modifiers (`SuggestionModifier.modifierCode`, `ClaimEditRule.modifierCode`) -> `409 CODE_IN_USE` / `MODIFIER_IN_USE`. Audit uses `CODE_LIBRARY_UPDATED` with `entityId: null` because `audit_logs.entity_id` is `Int?`. |
| `RateReference` / `rate_references` | `payerId` must exist; `code` must reference existing `CptCode`/`HcpcsCode` (optional `codeType` input is a validation hint only and is not persisted); `rate` validated as non-negative decimal with at most 2 decimal places and stored via Prisma `Decimal(10,2)` as a normalized string; `effectiveDate` normalized to UTC day. The schema has indexes but **no unique constraint** on `(payerId, code, placeOfService, geoArea, effectiveDate)`, so duplicate prevention is enforced inside the Serializable transaction (`409 RATE_CONFLICT`). Different effective dates are allowed as rate versions. |

**Validation evidence invalidation:** no rows are mutated in validation tables on rule changes. `validation.snapshot.js` includes the encounter payer/plan, applicable payer rules and claim-edit rules in `snapshotHash`; therefore `getValidationFreshness()` marks the latest `ValidationRun` as `STALE` whenever an applicable payer rule or claim-edit rule is created, updated, or deleted (and when the encounter/payer/plan snapshot changes). Inapplicable/future rules do not alter the hash.

**Error/transaction mapping:** `P2002` unique conflicts, `P2003` FK/dependency conflicts and `P2025` missing records map to safe `ApiError` responses (`409`/`404`); unknown Prisma errors map to `500 DB_ERROR` without raw SQL/Prisma text; `P2034` serialization conflicts map to `409 CONCURRENT_MODIFICATION`; an audit write failure inside the transaction propagates as `500 AUDIT_LOG_FAILED` and rolls back the mutation.

**Migration note:** No Prisma schema or migration changes were made for `KAN-32`..`KAN-39`. The existing migrations remain untouched.

### Farhan (`KAN-5`) — Fetch Accepted/Suggested Codes for an Analysis
```js
const suggestions = await prisma.codingSuggestion.findMany({
  where: { analysisId, reviewStatus: { in: ['ACCEPTED', 'EDITED'] } },
  include: { icd10: true, cpt: true, hcpcs: true, modifiers: { include: { modifier: true } } },
});
```

### Atif (`KAN-6`) — Load Payer Rules & Rate Reference
```js
const rules = await prisma.payerRule.findMany({
  where: { payerId, OR: [{ planId }, { planId: null }] },
});
const rate = await prisma.rateReference.findFirst({
  where: { payerId, code, placeOfService, geoArea, effectiveDate: { lte: encounterDate } },
  orderBy: { effectiveDate: 'desc' },
});
```

### Haseeb (`KAN-7`) — Auto-fill Claim from Encounter & Validation
```js
const encounter = await prisma.encounter.findUnique({
  where: { id: encounterId },
  include: { patient: true, provider: true, payer: true, plan: true, validationResults: true },
});
```

---

## 5. Migration Ownership & Safe Development Practices

* **Schema Owner (`KAN-4`):** Only Ali modifies `schema.prisma` and runs `npx prisma migrate dev` on `ali_dev`.
* **Teammates (`KAN-5`, `KAN-6`, `KAN-7`):** Pull migrations from `dev` and run `npx prisma migrate deploy` on their own Neon dev branch.
* **Safety Rules:** Never run migrations or tests against `production`; use strictly synthetic/de-identified data; never commit `.env` or credentials.

---

## 6. Shared Integration Interface Contracts (Implemented vs. Planned)

### Implemented Today
* **Shared Prisma Client (`backend/src/config/prisma.js`):**
  `const { prisma, checkDatabaseHealth, disconnectPrisma } = require('../../config/prisma');`
* **Core Medical Entity Lookups (`KAN-17`, `KAN-18`, `KAN-19`):**
  * `const { getEncounterById, startCoding, markValidated, markClaimSubmitted, closeEncounter } = require('../encounters');` — Safe encounter lookup and transaction-safe lifecycle transitions. See [encounter-lifecycle-contract.md](./encounter-lifecycle-contract.md).
  * `const { getPatientById } = require('../patients');` — Returns `Patient` or throws `404 PATIENT_NOT_FOUND`.
  * `const { getProviderById } = require('../providers');` — Returns `Provider` or throws `404 PROVIDER_NOT_FOUND`.
  * See [medical-entities-api.md](./medical-entities-api.md) for all endpoints and lifecycle rules.
* **Authentication & RBAC Middleware (`KAN-13`, `KAN-14`):**
  * `const { authenticate } = require('../../middleware/auth.middleware');` — Verifies Bearer `HS256` JWT, reloads active/approved user & role from PostgreSQL (fail-closed), attaches `req.user = { id, name, email, roleId, role, accountStatus }`.
  * `const { authorize } = require('../../middleware/rbac.middleware');` — Deny-by-default role check (`authorize(ROLES.CODER, ROLES.ADMIN)`).
  * See [authentication-rbac.md](./authentication-rbac.md) for endpoints, `req.user`, role matrix, and teammate examples.
* **Shared Audit Logging Service (`backend/src/modules/audit/index.js` — `KAN-20`):**
  `const { AuditService, AUDIT_ACTIONS, AUDIT_ENTITIES } = require('../audit');`
  * `await AuditService.log({ userId, action, entity, entityId, ipAddress }, { tx, bestEffort })` — Validates inputs with strict Zod schema, supports `prisma.$transaction` via `options.tx`, and propagates failures inside transactions and for critical actions.
  * `await AuditService.list({ page, limit, userId, action, entity, startDate, endDate })` — Paginated retrieval exposed at `GET /api/v1/audit-logs` (`ADMIN` only).
* **Validation Middleware (`backend/src/middleware/validate.middleware.js`):**
  `validate({ body, query, params })` using Zod schemas.
* **Response & Error Utilities (`backend/src/utils/`):**
  `sendSuccess(res, statusCode, data, meta)`, `new ApiError(statusCode, code, message, details)`, `asyncHandler(fn)`.

### Planned Interfaces (Upcoming KAN-4 Phases — Not Implemented Yet)
* **User Management & Profile (`KAN-15`, `KAN-16`)** and **Patients / Providers / Encounters CRUD (`KAN-17`–`KAN-19`)**.
* **Audit Logging Service (`backend/src/modules/audit/audit.service.js` — `KAN-20`):** *(Implemented above)*
  * Signature: `await AuditService.log({ userId, action, entity, entityId = null, ipAddress = null })`
  * Output: Persists an `AuditLog` row in PostgreSQL.
* **Accepted/Edited Coding Suggestion Retrieval (Shared Query Contract):**
  * Signature: `getApprovedSuggestionsByEncounter(encounterId)`
  * Query: `prisma.codingSuggestion.findMany({ where: { analysis: { record: { encounterId } }, reviewStatus: { in: ['ACCEPTED', 'EDITED'] } }, include: { icd10: true, cpt: true, hcpcs: true, modifiers: { include: { modifier: true } } } })`
* **Encounter Access (`backend/src/modules/encounters/encounter.service.js` — `KAN-19`):**
  * Signature: `await getEncounterById(encounterId)`
  * Output: Returns `Encounter` with `patient`, `provider`, `payer`, `plan`, or throws `404 ENCOUNTER_NOT_FOUND`.
