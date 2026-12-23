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
  "model_version": "synthetic-compatibility-v1",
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
  "model_version": "synthetic-denial_risk-v1",
  "denial_probability": 0.14379008719629646,
  "risk_level": "LOW",
  "contributing_factors": ["MODIFIER_COMBINATION"],
  "recommended_actions": ["Verify approved modifiers against each service and applicable edits."]
}
```

Model versions come from pinned metadata. Compatibility permits 0–32 findings, severity `INFO`, `WARNING` or `ERROR`. The synthetic classifier emits up to eight `WARNING` findings. Risk returns a finite probability in [0,1] and up to eight distinct factors with corresponding actions. For `synthetic-denial_risk-v1`, `LOW` is below 0.16, `MEDIUM` is 0.16 to below 0.20, and `HIGH` starts at 0.20. The adapter reports up to three positive feature sensitivities; these may differ from compatibility findings. The service renders fixed advisory explanations/actions for predicted issue codes only:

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

## Future Express integration (separate approval)

The current `validation.service.js` posts `{text}` to `ML_API_URL` and expects `cpt_codes` and `icd10_codes`. Changing the URL alone cannot integrate these endpoints. No legacy `/predict` shim is provided. Keep the public Express route, replace the internal client with two typed calls, bound timeouts, validate responses and disable redirects. Keep model calls outside database transactions.

1. **UC-20:** Project reviewed preflight inputs. On model unavailability, timeout or a classified inference failure, run deterministic validation, persist and return an explicit `RULE_ONLY` mode, reason and visible warning. Do not silently mask authorization failures, malformed requests, database errors or stale snapshots. Recheck the current snapshot and status inside the existing serializable transaction before persistence.
2. **Mandatory rules:** Payer, date, code-pair, modifier and unit rules remain authoritative. ML cannot clear a failed rule, pending review, high-risk block or stale evidence. Keep deterministic risk findings and audit events. An empty prediction cannot approve a claim.
3. **UC-21:** Commit validation and deterministic findings before the independent risk call. On failure preserve the run, mark risk inference unavailable, omit probability and allow a controlled retry. Never substitute a low-risk score. On success recheck latest run ID, snapshot hash and other inference inputs before attaching results; discard late or superseded results. Decide explicitly how pending/unavailable risk affects `markValidated` and billing before enabling integration.
4. Review any required storage changes separately. Retain existing encounter transitions, reviewed-form checks, audit ownership and submission decisions in Express. The Python service cannot change claim state.
