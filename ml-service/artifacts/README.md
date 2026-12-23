# Trusted local model artifacts

This directory ships empty of models. Each slot uses **fixed** filenames:

| Slot | Manifest | Joblib file | Independent deployment pin |
| --- | --- | --- | --- |
| Compatibility | `compatibility.json` | `compatibility.joblib` | `ML_COMPATIBILITY_MANIFEST_SHA256` |
| Denial risk | `denial_risk.json` | `denial_risk.joblib` | `ML_DENIAL_RISK_MANIFEST_SHA256` |

Joblib deserialization can execute code. Only approve files produced by a reviewed local training pipeline. Restrict write access to the directory, its parents, runtime dependencies and deployment configuration. Never load downloaded, user-supplied or unreviewed artifacts. Hashes establish identity with the approved bytes; they cannot prove training quality or provenance. The two pins must come independently from the trusted build/review process. Never derive pins automatically from the runtime directory.

## Release procedure

1. Evaluate and approve a trained predictor and its preprocessing pipeline in the pinned environment. Export a stable importable adapter with `predict_one(features: dict) -> dict` using Joblib. A bare scikit-learn estimator is insufficient. The adapter owns preprocessing, inference, attribution and evaluated thresholds.
2. Create a UTF-8 JSON manifest with exactly these fields:

   - `kind`: `compatibility` or `denial_risk`, matching the slot.
   - `model_version`: 1–64 ASCII letters, digits, dots, underscores or hyphens, starting alphanumeric.
   - `feature_schema_version`: `"1.0"`.
   - `expected_features`: `["place_of_service","diagnoses","procedures","plan_auth_required","review_complete","has_medical_record","rates_complete"]` in this order.
   - `sklearn_version`: exact installed scikit-learn version.
   - `artifact_sha256`: lowercase SHA-256 hex of the exact Joblib bytes.
   - `provenance`: `"local-training"`.
   - `training`: Part 3 builds include the fixed seed, `dataset_sha256`, selected `algorithm`, `evaluation_reference` and `evaluation_sha256`. Older v1 manifests can omit this provenance extension. It never replaces the independent pins.

3. Record SHA-256 of the final manifest bytes during approval. Deploy the files and set the corresponding independent pin. Restart to load; the service never fetches models or watches the directory.
4. Verify `/ready`, then run synthetic acceptance checks. The registry verifies metadata, digest, deserialization and callable interface. Output validation occurs per request. Availability does not establish model accuracy.

`features` contains the validated request without `schema_version`; optional missing features are `None`. Compatibility adapters return `findings` with `issue_type` and `severity`. Risk adapters return `denial_probability`, `risk_level` and `contributing_factors`. Version, human explanations and actions are supplied by the service. See the [contract](../../docs/ml-service-contract.md).
