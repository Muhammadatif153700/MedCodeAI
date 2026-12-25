# MedCodeAI internal inference contract, v1

The current models are for **synthetic academic scenarios only**. Express owns user authentication, roles, reference membership, deterministic rules, persistence, audit events, validation freshness and all claim decisions. Python has no database or external LLM connection. See the [model card](../ml-service/MODEL_CARD.md) and [PowerShell setup, training and verification commands](../ml-service/README.md).

## HTTP surface

| Method and path | Authentication | Response |
| --- | --- | --- |
| `GET /health` | None | 200: `{"status":"ok","version":"0.1.0"}` |
| `GET /ready` | None | 200 when both models and authentication are available; otherwise 503 with the same readiness shape |
| `POST /v1/validate` | Service bearer token | Compatibility findings, or `503 MODEL_NOT_READY` without a compatible trusted predictor |
| `POST /v1/denial-risk` | Service bearer token | Risk estimate and factors, or `503 MODEL_NOT_READY` without a compatible trusted predictor |

`/docs` and `/openapi.json` expose the interactive documentation and schema. Both POSTs use `Content-Type: application/json` and `Authorization: Bearer <service token>`. Use a dedicated random internal token distinct from any Express user JWT, provider key or database credential. Supply it to both services through their environments. Do not send it from the browser. Keep traffic on loopback; require authenticated encrypted transport and network controls for any future remote deployment.

Example readiness with authentication configured and no artifacts:

```json
{
  "ready": false,
  "auth_configured": true,
  "compatibility": {"state": "missing", "model_version": null},
  "denial_risk": {"state": "missing", "model_version": null}
}
```

`missing` means a file is absent; `untrusted` indicates a failed trust or integrity check; `incompatible` indicates a kind, schema, feature, runtime or interface mismatch; `invalid` indicates malformed metadata or a load failure. Only `loaded` has a model version. Each inference route depends on its own model, even when overall readiness is false.

## Request for both POSTs

```json
{
  "schema_version": "1.0",
  "place_of_service": "11",
  "diagnoses": ["SYN-ICD-001"],
  "procedures": [
    {"code_type": "CPT", "code": "SYN-CPT-001", "units": 1, "modifiers": ["SM1"]},
    {"code_type": "HCPCS", "code": "SYN-HCPCS-001", "units": 2, "modifiers": []}
  ],
  "plan_auth_required": false,
  "review_complete": true,
  "has_medical_record": true,
  "rates_complete": null
}
```

Express must construct a new object from the reviewed snapshot. Never forward the snapshot itself, caller-supplied notes, document bytes, identifiers, names, contact details, authorization numbers, credentials, rule JSON, claim outcomes or history. Extra fields at every level are rejected. No string-to-number or string-to-boolean conversion is performed.

| Field | Validation and Express source |
| --- | --- |
| `schema_version` | Required literal `"1.0"`; independent of service and model versions. |
| `place_of_service` | Two ASCII digits from `current.encounter.placeOfService`. The encounter API allows broader strings. An unsupported value must be reconciled before calling inference; do not invent a default. |
| `diagnoses` | Required array, 0–100 ICD-10-CM identifiers from `current.approvedItems` with `codeType=ICD10`. Uppercase letter, digit, alphanumeric, optionally a dot and 1–4 alphanumerics (dot may be omitted), or synthetic `SYN-ICD-###`. |
| `procedures` | Required array, 0–100 approved lines; retain repeats for duplicate-service analysis. At least one reviewed diagnosis or procedure overall. |
| `procedures[].code_type`, `code` | Required `CPT` (four digits followed by a digit or F/T/U/M) or `HCPCS` (uppercase letter and four digits). Synthetic `SYN-CPT-###` and `SYN-HCPCS-###` require the matching type. `###` means three digits. These are format checks; reference validity belongs to Express. |
| `procedures[].units`, `modifiers` | Required integer 1–100 and array of 0–4 distinct approved modifiers (two uppercase alphanumeric characters or `SM` followed by a digit). |
| `plan_auth_required` | Required boolean from `current.encounter.plan.authRequired`. This describes the plan; applicable additional authorization rules stay in Express. It says nothing about whether authorization was obtained. |
| `review_complete` | Required boolean `!current.pendingReview`. Only accepted/edited items and modifiers are projected. A false value never authorizes billing. |
| `has_medical_record` | Optional boolean or null. Requires an additional existence check for the encounter's `MedicalRecord` rows. Presence alone does not prove documentation adequacy. |
| `rates_complete` | Optional boolean or null. Derive from a nonempty reimbursement estimate with all lines matched and no missing/ambiguous rates. Leave null if uncomputed or no billable items. |

Optional fields default to null (unknown). Respect the bounds without truncating. If the optional signals influence inference, check their freshness separately: the current snapshot hash does not cover rates or record presence. Reuse `validation.snapshot.js`, `validation.rules.js` and `validation.reimbursement.js` in Express. Do not send patient, provider, plan, encounter or claim IDs to correlate requests.

## Responses

The current authenticated response to a valid request on **either route** without its model is HTTP 503:

```json
{"code":"MODEL_NOT_READY","message":"Required model is unavailable."}
```

The following HTTP 200 examples come from the locally trained models on held-out synthetic row 4 (zero-based, seed 60203), a different scenario from the sample request above. It has place `23`, diagnoses `SYN-ICD-308` and `SYN-ICD-402`, one unit of `SYN-CPT-303` with `SM1` and `SM2`, completed review, record and rates present, and no plan authorization requirement.

`/v1/validate`:

```json
{
  "schema_version": "1.0",
  "model_version": "synthetic-compatibility-v2",
  "findings": [{
    "issue_type": "MODIFIER_COMBINATION",
    "severity": "WARNING",
    "explanation": "The modifier combination may be inconsistent.",
    "recommended_action": "Verify approved modifiers against each service and applicable edits."
  }]
}
```

`/v1/denial-risk`:

```json
{
  "schema_version": "1.0",
  "model_version": "synthetic-denial_risk-v2",
  "denial_probability": 0.14730734182574193,
  "risk_level": "MEDIUM",
  "contributing_factors": ["MODIFIER_COMBINATION"],
  "recommended_actions": ["Verify approved modifiers against each service and applicable edits."]
}
```

Model versions come from pinned metadata. Compatibility permits 0–32 findings, severity `INFO`, `WARNING` or `ERROR`. The synthetic classifier emits up to eight `WARNING` findings. Risk returns a finite probability in [0,1] and up to eight distinct factors with corresponding actions. For `synthetic-denial_risk-v2`, `LOW` is below 0.13, `MEDIUM` is 0.13 to below 0.25, and `HIGH` starts at 0.25. The adapter reports up to three positive feature sensitivities; these may differ from compatibility findings. The service renders fixed advisory explanations/actions for predicted issue codes only:

`CODE_COMPATIBILITY`, `MISSING_MODIFIER`, `MODIFIER_COMBINATION`, `UNUSUAL_UNITS`, `DUPLICATE_SERVICE`, `AUTHORIZATION`, `DOCUMENTATION`, `RATE_COVERAGE`.

All controlled inference errors use `{code, message}` without raw inputs, stack traces, model payloads or file paths:

| HTTP | Code | Meaning |
| --- | --- | --- |
| 401 | `UNAUTHORIZED` | Missing, duplicate or incorrect bearer credentials |
| 422 | `INVALID_REQUEST` | Invalid JSON or input schema |
| 503 | `AUTH_NOT_CONFIGURED` | Inference disabled until a service token is supplied |
| 503 | `MODEL_NOT_READY` | Requested model unavailable |
| 500 | `INFERENCE_FAILED` | Predictor execution failed |
| 500 | `INVALID_MODEL_RESPONSE` | Predictor output violated its contract |

## Express integration — UC-20 and UC-21

Use `POST /api/v1/validation/process-encounter` with the normal Express user JWT and `{"encounterId":10}`. Existing `ADMIN`, `CODER` and `BILLING_SPECIALIST` access remains. Legacy `rawText` is stripped. An optional `placeOfService` must match the saved value during validation; a mismatch returns 409. The API reads approved items, record existence and the current estimate itself. Client-supplied predictions, review states and patient data never become inference features.

The successful Express envelope includes the following `data` fields:

| Field | Meaning |
| --- | --- |
| `validation.runId`, `snapshotHash`, `overallStatus`, `modelVersion`, `results` | Existing deterministic decision, version and scoped results. `FAILED` always wins. |
| `validation.mode` | `RULES_AND_ML` or `RULE_ONLY` for the compatibility step. |
| `denialRisks` | Existing deterministic risks; each has `source: "DETERMINISTIC"`. A deterministic LOW conveys no model estimate. |
| `mlSuggestions`, `mlDenialRisk` | Independent objects with `status: "AVAILABLE"` plus the corresponding v1 response above, or `{"status":"UNAVAILABLE","reason":"..."}`. The legacy code-generation arrays are retired. |
| `warnings` | `RULE_ONLY`, `RISK_UNAVAILABLE` and/or `ML_REVIEW_REQUIRED`. Display them even when HTTP is 200. |
| `reviewRequired`, `reviewed` | ML review state, independent of required code review, mandatory edits and billing prerequisites. |
| `financialEstimate`, `encounterStatus`, `lifecycleUpdated` | Existing estimate and encounter transition information. |

Failures distinguish `NOT_CONFIGURED`, `UNSUPPORTED_INPUT`, `AUTH_FAILED`, `INVALID_REQUEST`, `TIMEOUT`, `MODEL_NOT_READY`, `INVALID_RESPONSE` and `SERVICE_UNAVAILABLE`. Unsupported reviewed codes or missing required structured features trigger a local fallback without sending partial inputs. Explicit authentication failures concern the private service; Express authentication and authorization errors still reject the public request. Database and audit errors propagate.

1. **UC-20:** Call `/v1/validate` outside a transaction. Recheck latest run, encounter status, canonical hash and both optional indicators in a serializable transaction. Save the existing deterministic results and risks, versioned compatibility evidence, `PENDING` risk state and audits. The deterministic model version and canonical snapshot remain unchanged.
2. **UC-21:** After commit, call `/v1/denial-risk` independently, even if compatibility failed. A second serializable transaction verifies the latest run ID, hash, status, indicators and prior evidence before a conditional update. Store either the genuine prediction or an explicit failure without a probability or level. Audit this change atomically. A stale response yields `409 CONCURRENT_MODIFICATION`; the earlier validation survives. A pending run cannot authorize billing. Repeat the ordinary request to create a new run following interruption, staleness or service recovery.
3. **Review policy:** Any compatibility finding, unavailable model or risk above LOW requires an explicit human decision. After inspecting the findings, a billing specialist or administrator may acknowledge the latest run via the same POST with `{"encounterId":10,"reviewRunId":123}`. This records the reviewer and a `ML_EVIDENCE_REVIEWED` audit without changing the predictions. It cannot bypass failed rules, deterministic HIGH risk, pending coding, incomplete inference, stale evidence or the existing claim confirmation workflow. Unavailable predictions remain unavailable after acknowledgment. Revalidation supersedes this decision. The models cannot reject or submit claims.
4. **Persistence prerequisite:** [Migration](../backend/prisma/migrations/20261223010000_validation_ml_evidence/migration.sql) adds one nullable JSONB field, `ValidationRun.mlEvidence`. Version 1 stores mode, optional indicators, typed responses/statuses and reviewer ID. Historical null rows retain previous freshness behavior. Gates recheck record presence and rate completeness for integrated runs. Applied only to the [guarded test database](phase6c-postgresql-ml.md). See [Windows startup and verification](./phase6c-express-ml.md).
