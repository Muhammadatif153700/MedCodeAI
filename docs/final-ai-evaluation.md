# Phase 10 — Final AI evaluation and targeted model improvement

> **Historical record (v2 classifiers).** The v2 classifier scores, pins and thresholds below are preserved as the Phase 10 evaluation record. The simulator's Bayes ceiling under v2 was about 0.77 on the held-out split, so denial-risk accuracy stayed below 0.80 and below the majority baseline. The repository's local Phase 16 build now uses v3 models (the hosted deployment was not updated by that change); see [Phase 16 — AI model accuracy](phase16-ai-accuracy.md), [the model card](../ml-service/MODEL_CARD.md) and the current [evaluation report](../ml-service/reports/evaluation.md).

Date: 2026-12-25. Branch: `feature/final-ai-evaluation` (from integrated `origin/dev` at `5bbca88`). Scope: evaluation and targeted improvement only; no application redesign, workflow-gate change, Jira update, push, merge, deploy or archive.

## 1. Acceptance requirements and metric distinctions

What the repository actually specifies:

- **Groq coding benchmark (KAN-5 / Phase 6D):** strict case-level exact match on code, code type, units and sorted modifiers, plus every `supportingText` must occur verbatim in the input note. The documented acceptance target is **accuracy > 0.8** (at least 17/20) **and zero request errors** on the 20 held-out synthetic cases. The 44 cases (24 train + 20 held-out) are author-created synthetic notes with preliminary labels that have **not** been certified-coder reviewed. This metric is raw suggestion agreement, not clinical extraction accuracy, production accuracy or claim acceptance.
- **Synthetic compatibility and denial-risk classifiers:** no numeric acceptance threshold for these classifiers was found in repository documentation. Jira was not accessed or modified, so any unavailable ticket-level criteria are unknown. Prior v1 metrics in `ml-service/reports/evaluation.{json,md}` and `MODEL_CARD.md` are documented evaluation evidence, not a stated pass/fail gate.
- Metrics are kept separate:
  - **exact-set (subset) accuracy:** all eight issue labels match for a scenario;
  - **micro / macro F1:** aggregated across label decisions / unweighted mean of per-label F1;
  - **per-label precision, recall, F1:** for each compatibility issue and for the binary HIGH-versus-other denial band;
  - **denial-risk accuracy:** threshold-dependent binary accuracy at the selected HIGH cutoff; reported alongside the majority-class baseline, the 0.5 probability-cutoff reference, and threshold-free **Brier score, ROC-AUC, trapezoidal PR-AUC and average precision (AP)**;
  - **coding benchmark accuracy:** strict case-exact match across code families, codes, units, modifiers and verbatim evidence; provider availability/error rate is reported separately from model mismatches.

## 2. Model and evaluation inventory

| Location | Role / version |
| --- | --- |
| `ml-service/training/generate.py` | Deterministic synthetic simulator, seed `60203`: 10,000 rows in 2,500 families, 70/15/15 family split, 4 variants per family. Generates `data/scenarios.jsonl` (local, ignored). |
| `ml-service/training/train.py` | Verifies exact data reproduction and family separation; fits dummy, logistic regression (`C=0.5`, liblinear) and 80-tree random forest on train; selects on validation; scores frozen winners once on held-out families; exports report and artifacts. Versions changed from v1 to v2. |
| `ml-service/training/evaluate.py` | Metric implementations, validation threshold grids, markdown/JSON report writer. Only report title changed to v2. |
| `ml-service/training/verify.py` | Loopback HTTP verification with independently supplied manifest pins. |
| `ml-service/app/models/predictors.py` | Shared `extract` feature builder, `CompatibilityPredictor`, `RiskPredictor` and sensitivity groups. Updated with input-only interaction features in v2. |
| `ml-service/app/models/registry.py`, `app/schemas.py`, `app/main.py` | Manifest/pin validation, joblib loading and FastAPI contracts; unchanged. |
| `ml-service/data/scenarios.jsonl` | Local ignored synthetic dataset; SHA-256 `5de96ed730e4aeaa7b3dd2fbd0f6ad6a03cf72da24f8d7729642ed6fc31f9e3c` (identical before and after Phase 10). |
| `ml-service/artifacts/` | Local ignored predictors and manifests. v2 files produced by the final training run; v1 checkpoint retained outside the repo. |
| `ml-service/reports/evaluation.json`, `.md` | Committed aggregate evidence. v2 replaced the v1 report; v1 report snapshot retained in the temporary baseline checkpoint. |
| `ml-service/MODEL_CARD.md`, `README.md`, `docs/ml-service-contract.md` | Updated for v2 versions, thresholds, pins, examples and limitations. |
| `backend/data/kan5/cases.jsonl` | Groq coding corpus: 24 train, 20 held-out synthetic cases; SHA-256 `8e422240be39eaf7524aa61371aac39ec48449117ab867d5e9db6330887711a5`; unchanged from `HEAD`. |
| `backend/src/modules/coding/llm.service.js` | Groq/LLM prompt and transport. Added general radiology/equipment guidance based only on training examples; classified transient availability failures for bounded evaluation retry. |
| `backend/scripts/kan5-dataset.js` | Dataset verification, strict scoring and serial console evaluation. Added first-attempt/final reporting and at most one retry for transient availability failures; `verify()` and `score()` semantics unchanged. |
| `backend/scripts/phase6d-live.js`, `phase6d-groq.js` | Private guarded benchmark launcher; 30-second pacing delay; credentials are not logged. |
| `backend/scripts/phase6c-smoke.js` | Default model manifest pins/version assertions refreshed to the approved v2 build. |
| `backend/tests/finalEvaluation.test.js` | New tests for transient classification, first-attempt/final accounting, bounded retry, and stop-on-quota behaviour. |
| `ml-service/tests/test_training.py` | Added input-only interaction feature regression test. |

### Baseline checkpoint

Before any edits, the working v1 artifacts were copied to `C:\Users\Ali\AppData\Local\Temp\opencode\phase10\baseline-artifacts`. Hashes matched the committed manifests and pre-Phase-10 report:

- `synthetic-compatibility-v1`: manifest SHA-256 `d089923d7437d388a62992d66c5f02439ac155a9782e49d48297d6d2c403196f`; joblib `ca7cc416515d792b1659c0a0903232e7147b920053459d3d58ba8a78e2dff265`.
- `synthetic-denial_risk-v1`: manifest SHA-256 `8f95883b0707ad2a48d9c3195f03aafe252d547834894bd9e113186831280dfc`; joblib `e5a0b7aefefb19eee375f38582c4e4f64d0e3a19578e88f029bc7e047ab75179`.
- Prior report JSON SHA-256 `81e6a17de5be7ab6884409a273a3ac83708efab9b5f912ae18599e4b59f3e185`; saved as `baseline-evaluation.json` beside the checkpoint.
- Prior thresholds: compatibility `CODE_COMPATIBILITY 0.25`, `MISSING_MODIFIER 0.42`, `MODIFIER_COMBINATION 0.08`, `UNUSUAL_UNITS 0.34`, `DUPLICATE_SERVICE 0.02`, `AUTHORIZATION 0.61`, `DOCUMENTATION 0.02`, `RATE_COVERAGE 0.01`; risk LOW `<0.16`, MEDIUM `0.16–<0.20`, HIGH `>=0.20`.

## 3. Data and split separation

The simulator is unchanged. `generate.py` creates 2,500 unique diagnosis/procedure families, sorts and shuffles them deterministically, and assigns 1,750 families to train (7,000 rows), 375 to validation (1,500 rows) and 375 to test (1,500 rows). Four report variants per family vary units, modifiers, repeats, place and administrative flags while sharing the family. `train.py` checked that normalized requests are unique (`duplicates = 0`) and families do not overlap across splits (`overlapping_families = 0`). Individual codes recur across splits by design. Split counts: train 1,798 denied / 5,202 approved; validation 411/1,089; test 375/1,125. Optional record/rate fields include omitted and explicit-null cases (test: 268 unknown record, 255 unknown rate). Test features were never read for feature or threshold selection: the validation-only ablation below reads only train and validation rows; the held-out split was scored once after the v2 candidate was fixed.

## 4. Prior (v1) classifier results

All figures are on the fixed synthetic dataset. Rows are actual, columns predicted; negative class first.

| Task / split | Exact-set accuracy | Micro F1 | Macro F1 | Key binary/risk metrics |
| --- | ---: | ---: | ---: | --- |
| Compatibility, validation (logistic) | 0.4487 | 0.8639 | 0.9332 | `CODE_COMPATIBILITY` precision 0.3685, recall 0.8740, F1 0.5184; thresholds prefer 0.25/0.42/0.08/0.34/0.02/0.61/0.02/0.01 |
| Compatibility, held-out test | 0.4880 | 0.8729 | 0.9409 | `CODE_COMPATIBILITY` precision 0.4250, recall 0.8397, F1 0.5643 |
| Denial risk, validation | — | — | — | Brier 0.1757, ROC-AUC 0.7173, AP 0.4853; HIGH-cutoff accuracy 0.5993, precision 0.3874, recall 0.7956, F1 0.5211; cuts 0.16/0.20 |
| Denial risk, held-out test | — | — | — | Brier 0.1657, ROC-AUC 0.7214, PR-AUC 0.4610, AP 0.4628; HIGH-cutoff accuracy 0.6120, precision 0.3714, recall 0.7973, F1 0.5068; confusion `[[619, 506], [76, 299]]` |

Prior held-out compatibility confusion matrices (`[[TN, FP], [FN, TP]]`):

| Label | Support | v1 confusion |
| --- | ---: | --- |
| `CODE_COMPATIBILITY` | 580 | `[[261, 659], [93, 487]]` |
| `MISSING_MODIFIER` | 384 | `[[1116, 0], [8, 376]]` |
| `MODIFIER_COMBINATION` | 164 | `[[1336, 0], [0, 164]]` |
| `UNUSUAL_UNITS` | 303 | `[[1184, 13], [2, 301]]` |
| `DUPLICATE_SERVICE` | 241 | `[[1259, 0], [0, 241]]` |
| `AUTHORIZATION` | 399 | `[[1100, 1], [1, 398]]` |
| `DOCUMENTATION` | 447 | `[[1053, 0], [0, 447]]` |
| `RATE_COVERAGE` | 255 | `[[1245, 0], [0, 255]]` |

Diagnosis of v1: 768/1,500 held-out rows had at least one label disagreement. Label-level errors were dominated by 659 `CODE_COMPATIBILITY` false positives and 93 false negatives; other errors were 13/2 `UNUSUAL_UNITS`, 8 `MISSING_MODIFIER` false negatives, and 1/1 `AUTHORIZATION`. Additive code/group counts gave the linear model no representation of the diagnosis-group/service-group interaction. For risk, v1 HIGH-cutoff accuracy was 0.6120, below the 0.7500 majority-class baseline, while Brier and ROC-AUC showed moderate ranking information.

## 5. Targeted changes and validation-only selection

Prediction input contract, split, preprocessing, estimators, seeds, thresholds grid and scoring were preserved. `extract` gained eight input-only interaction counts/flags computed from reviewed fields (never split, group, labels or outcomes): diagnosis/service group mismatches and matches; unmodified synthetic services ending in 3 or 4; CPT units > 5; HCPCS units > 3; lines carrying both SM1 and SM2; and authorization applicability (plan authorization required and place 22 or any HCPCS line). Risk sensitivity group prefixes were extended so these inputs map to their corresponding advisory factors; `record`/`rates` prefixes were corrected to match the actual encoded feature names. `train.py` model versions advanced to `synthetic-compatibility-v2` and `synthetic-denial_risk-v2`; no estimator or threshold-selection rule changed.

Validation-only feature ablation (logistic, `C=0.5`; no test rows read):

| Feature set | Compatibility exact / micro / macro | `CODE_COMPATIBILITY` P / R | Validation cuts | Risk Brier / ROC-AUC / AP | Risk HIGH acc / P / R / F1 | Risk cuts |
| --- | --- | --- | --- | --- | --- | --- |
| v1 baseline (no interactions) | 0.4487 / 0.8639 / 0.9332 | 0.3685 / 0.8740 | 0.25, 0.42, 0.08, 0.34, 0.02, 0.61, 0.02, 0.01 | 0.1757 / 0.7173 / 0.4853 | 0.5993 / 0.3874 / 0.7956 / 0.5211 | 0.16 / 0.20 |
| Group-interaction features only | 0.9773 / 0.9939 / 0.9936 | 1.0000 / 1.0000 | 0.35, 0.42, 0.08, 0.38, 0.02, 0.59, 0.02, 0.01 | 0.1763 / 0.7206 / 0.4820 | 0.6507 / 0.4173 / 0.6934 / 0.5210 | 0.17 / 0.23 |
| All interaction features (selected v2) | 1.0000 / 1.0000 / 1.0000 | 1.0000 / 1.0000 | 0.36, 0.11, 0.05, 0.37, 0.02, 0.06, 0.02, 0.01 | 0.1729 / 0.7330 / 0.5027 | 0.6833 / 0.4463 / 0.6472 / 0.5283 | 0.13 / 0.25 |

Selection followed the existing rules: logistic won compatibility on validation macro F1 (1.0000 vs forest 0.9978; forest exact-set 0.9913; dummy 0.1233) and risk on validation Brier (0.1729 vs forest 0.1793, prior 0.1992). The expanded validation feature set was selected over the group-only variant. The held-out test set was scored once after that choice.

**Interpretation caveat:** the simulator's compatibility labels are deterministic functions of reviewed fields, and these interaction features encode those teaching conditions; the 100% compatibility score is a simulator-specific ceiling demonstrating reconstruction of simulator rules, not clinical reasoning. Risk retains an independent Gaussian outcome shock, so its metrics are not perfect. Full methodology and simulator mechanics are in `ml-service/data/README.md` and `MODEL_CARD.md`.

## 6. Final (v2) classifier results

Validation table including all three candidates (logistic selected for both tasks):

| Estimator | Compatibility exact / micro / macro | Risk Brier / ROC-AUC / AP |
| --- | --- | --- |
| dummy (class prior) | 0.1233 / 0.0000 / 0.0000 | 0.1992 / 0.5000 / 0.2740 |
| logistic (selected) | 1.0000 / 1.0000 / 1.0000 | 0.1729 / 0.7330 / 0.5027 |
| forest | 0.9913 / 0.9976 / 0.9978 | 0.1793 / 0.7071 / 0.4542 |

Held-out v2 results (1,500 rows, 375 unseen families):

| Task | Support | Accuracy | Precision | Recall | F1 | ROC-AUC | PR-AUC | AP |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `CODE_COMPATIBILITY` | 580 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 |
| `MISSING_MODIFIER` | 384 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 |
| `MODIFIER_COMBINATION` | 164 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 |
| `UNUSUAL_UNITS` | 303 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 |
| `DUPLICATE_SERVICE` | 241 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 |
| `AUTHORIZATION` | 399 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 |
| `DOCUMENTATION` | 447 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 |
| `RATE_COVERAGE` | 255 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 |
| Simulated denial (HIGH cutoff 0.25) | 375 | 0.6573 | 0.3919 | 0.6720 | 0.4951 | 0.7360 | 0.5018 | 0.5031 |

v2 held-out compatibility exact-set accuracy, micro F1 and macro F1 were all **1.0000** (v1: 0.4880 / 0.8729 / 0.9409); every label had zero off-diagonal confusion counts:

| Label | Support | v2 confusion |
| --- | ---: | --- |
| `CODE_COMPATIBILITY` | 580 | `[[920, 0], [0, 580]]` |
| `MISSING_MODIFIER` | 384 | `[[1116, 0], [0, 384]]` |
| `MODIFIER_COMBINATION` | 164 | `[[1336, 0], [0, 164]]` |
| `UNUSUAL_UNITS` | 303 | `[[1197, 0], [0, 303]]` |
| `DUPLICATE_SERVICE` | 241 | `[[1259, 0], [0, 241]]` |
| `AUTHORIZATION` | 399 | `[[1101, 0], [0, 399]]` |
| `DOCUMENTATION` | 447 | `[[1053, 0], [0, 447]]` |
| `RATE_COVERAGE` | 255 | `[[1245, 0], [0, 255]]` |

v2 denial-risk held-out comparison:

| Metric | v1 | v2 | Note |
| --- | ---: | ---: | --- |
| Brier score | 0.1657 | **0.1606** | Lower is better; same at any probability cutoff |
| ROC-AUC | 0.7214 | **0.7360** | Threshold-free ranking |
| PR-AUC (trapezoid) | 0.4610 | **0.5018** | Positive-class precision/recall |
| Average precision | 0.4628 | **0.5031** | Positive-class ranking |
| HIGH-cutoff accuracy | 0.6120 | **0.6573** | Still below 0.7500 majority baseline |
| HIGH precision | 0.3714 | **0.3919** | Positive predictive value |
| HIGH recall | 0.7973 | 0.6720 | Lower |
| HIGH F1 | 0.5068 | 0.4951 | Slightly lower |
| HIGH confusion (`[[TN,FP],[FN,TP]]`) | `[[619, 506], [76, 299]]` | `[[734, 391], [123, 252]]` | 375 actual denied, 1,125 approved |
| LOW / MEDIUM / HIGH rows (denied) | 501 (49) / 194 (27) / 805 (299) | 387 (30) / 470 (93) / 643 (252) | v2 cuts 0.13 / 0.25 |
| Accuracy at probability cutoff 0.5 | 0.7620 | 0.7707 | Same Brier; reference only |

Validation v2 risk metrics were accuracy 0.6833, precision 0.4463, recall 0.6472, F1 0.5283, Brier 0.1729, ROC-AUC 0.7330, AP 0.5027; bands were LOW 393 (34 denied), MEDIUM 511 (111), HIGH 596 (266). V2 improved Brier, ROC-AUC and average precision and slightly improved precision/accuracy, but reduced recall and F1 at the HIGH operating cutoff. Most HIGH-band examples were not denied. No calibration model was fitted. Risk thresholds are simulator-specific and were chosen by validation F2/F1 joint selection, not to maximize raw accuracy.

## 7. Groq coding benchmark

### Data, scoring and prior documented result

- Dataset: `backend/data/kan5/cases.jsonl`, 24 train + 20 held-out cases; `node backend/scripts/kan5-dataset.js verify` returned `{ train: 24, test: 20, valid: true }`. SHA-256 unchanged from `HEAD`: `8e422240be39eaf7524aa61371aac39ec48449117ab867d5e9db6330887711a5`. Expected answers, notes, split assignment and case counts were not edited; no held-out case was added to prompts or training.
- Model/provider: Groq `openai/gpt-oss-120b`, endpoint `https://api.groq.com/openai/v1/chat/completions`, temperature 0, strict indexed JSON schema, source excerpts resolved back to verbatim quote; private credential supplied only through ignored `backend/.env.groq` and not logged.
- Scoring: sorted `[kind, code, units, sorted modifiers]` equality across `icd10`, `cpt`, `hcpcs` and every `supportingText` present verbatim in the raw note. Pass requires accuracy > 0.8 and zero final request errors.
- Prior documented run (historical, preserved in `docs/phase6d-live.md`; raw logs are not present in the repository): `openai/gpt-oss-120b` scored 16/20 strict and 16/20 code-only (80%), including two `LLM_UNAVAILABLE` errors (`test-15`, `test-20`), so it did not meet the strict >80% and zero-error target. `test-14` predicted CPT `73563`/`LT` instead of `73562`/`LT` (three views); `test-17` predicted HCPCS `E0140` instead of `E0143` (wheeled walker). Farhan's reported historical 17/20 was a separate handover result without preserved logs and was not treated as the official score. Prior evaluation used a single attempt per case and did not retry.

### Predeclared bounded retry policy

Before the live run, the evaluation tooling was changed to define a bounded policy:

- Each case's first attempt calls `analyze(note, {allowFallback:false, retry:false})` exactly once.
- Only a clearly transient provider availability failure permits **one** retry: HTTP 502/503/504 classified as transient (`LLM_UNAVAILABLE` with upstream 503 or transport `EAI_AGAIN`/`UND_ERR_CONNECT_TIMEOUT`/`ECONNREFUSED`; `LLM_UPSTREAM_ERROR` with upstream 502 or 504) and no provider `Retry-After`. The retry waits the configured evaluation pacing delay (30 seconds for Groq) and again uses a single attempt.
- No retry for prediction mismatches, quota/rate limit (`429`), configuration/request rejection (`4xx`), timeouts, malformed/schema-invalid output, ambiguous socket failures, or any case where the first attempt returned a scored response.
- Quota/config rejections still stop the benchmark as incomplete. Retried case logs include `retryUsed` and the `firstAttempt` failure; the summary reports first-attempt and final counts separately.
- New mocked tests in `backend/tests/finalEvaluation.test.js` cover transient classification, recovery on one retry, persistent failure after one retry, and immediate stop on quota. Existing transport retry tests still pass.

This policy is general-purpose reliability handling, not case-specific tuning. Both first-attempt and final outcomes are reported below; failures are preserved.

### Final live benchmark result (single run)

Command: `node scripts/phase6d-live.js benchmark` from `backend`, with `verify` then `evaluate --details`; provider `openai/gpt-oss-120b`; 30-second pacing delay; private Groq credential/configuration guard passed. The raw log is saved outside the repository at `C:\Users\Ali\AppData\Local\Temp\opencode\phase10\groq-benchmark-final.log` (the prior run's raw logs were not preserved in the repository).

| Measure | First attempt | Final (after bounded retry) |
| --- | ---: | ---: |
| Correct cases (strict exact match) | 17/20 | **17/20** |
| Code-only matches (code/type/units/modifiers; excludes evidence check) | 17/20 | **17/20** |
| Evaluation accuracy | 0.85 | **0.85** |
| Evaluated cases | 20 | 20 |
| Request errors (`errors`) | 0 | **0** |
| Retries / recovered | 0 | 0 |
| Pass (`accuracy > 0.8 && errors === 0`) | — | **true** |

The final held-out score is **17/20 strict (85%), 17/20 code-only, zero request errors**, meeting the documented `>0.8` and zero-error acceptance target. No retry was used; first-attempt and final counts are identical. This is one predeclared run on the unchanged held-out set, not a best-of or selected rerun.

Per-case outcome: `test-01` through `test-14` matched (14 cases), `test-15` mismatched, `test-16` matched, `test-17` mismatched, `test-18` and `test-19` matched, `test-20` mismatched. Correct cases include `test-14`, which now matches CPT `73562`/`LT`/1 unit (prior documented run predicted `73563`/`LT`).

| Case | Expected | Predicted | Finding |
| --- | --- | --- | --- |
| `test-15` | CPT `73610`, units 1, modifiers `["RT"]`, verbatim evidence | CPT `73620`, units 1, modifiers `["RT"]`, supporting text present | Wrong code (view-count descriptor); previously `LLM_UNAVAILABLE` |
| `test-17` | HCPCS `E0143`, units 1, no modifiers, verbatim evidence | HCPCS `E0140`, units 1, no modifiers, supporting text present | Wrong equipment descriptor (wheeled walker vs non-wheeled); same mismatch as prior run |
| `test-20` | No codes (`icd10: []`, `cpt: []`, `hcpcs: []`), no suggestions | ICD-10 `Z87.891`, units 1, no modifiers, supporting text present | Extra diagnosis on a history-only note where no active coding was expected; previously `LLM_UNAVAILABLE` |

All three mismatches had no `unsupportedEvidence`: their quoted `supportingText` was verbatim in the note, but the selected code/content failed the strict exact-set target. The prior run had two mismatches (`test-14`, `test-17`) and two transport errors (`test-15`, `test-20`); the new run converted those two transport errors into scored responses (one match, one mismatch), fixed `test-14`, kept `test-17` wrong, and had no transport errors. Provider availability/error rate was **0/20** in this run versus 2/20 documented previously; test-15/test-17/test-20 still fail strict coding agreement, so the result remains far from clinical-grade coding and is based on 20 synthetic cases with non-certified labels.

## 8. Verification and integration

- `ml-service`: `pytest -q` passed **79 tests** (including the new interaction-feature test). Python environment: 3.14.7 virtual environment with scikit-learn `1.10.0`; dataset reproduction and split checks passed inside training.
- Classifier artifact verification: `python -m training.verify` with the approved v2 pins passed `/health`, `/ready` (both models loaded), 401/422 contract checks, ordinary/edge/held-out predictions, and corrupt/missing-model 503 checks.
- Express integration (real FastAPI loopback, in-memory Prisma): `ml-http-smoke.js` passed four modes:
  - `online`: HTTP 200, `RULES_AND_ML`, `MODIFIER_COMBINATION`, `synthetic-denial_risk-v2`, probability `0.14730734182574193`, `MEDIUM`, factor `MODIFIER_COMBINATION`;
  - `unauthorized`: HTTP 200, `RULE_ONLY`, `AUTH_FAILED`, risk `UNAVAILABLE`;
  - `offline`: HTTP 200, `RULE_ONLY`, `SERVICE_UNAVAILABLE`;
  - `risk-missing`: FastAPI `/ready` 503 with compatibility loaded and risk missing; Express returned compatibility findings and risk `UNAVAILABLE`/`MODEL_NOT_READY`.
- Backend mocked suites directly relevant to the changed paths: `finalEvaluation.test.js`, `kan5Dataset.test.js`, `kan5Llm.test.js`, `teamHandover.test.js`, `phase6dGroq.test.js` (32 tests), plus `phase3Validation.test.js`, `kan6Compatibility.test.js`, `kan5.test.js`, `routesIntegration.test.js` (44 tests): **76 tests passed** across 9 suites.
- No workflow gates, deterministic rules, validation freshness checks, Express request/response contract shapes, FastAPI schemas, frontend code or database migrations were changed. Express still owns billing decisions and freshness; compatibility/risk outputs remain advisory; model version strings are dynamic and no frontend code hard-codes v1 or the prior risk probability.

## 9. Artifacts, hashes and reproducibility

Final v2 local build (artifacts are ignored and kept locally; committed report pins are below):

- Dataset SHA-256: `5de96ed730e4aeaa7b3dd2fbd0f6ad6a03cf72da24f8d7729642ed6fc31f9e3c`.
- Evaluation JSON SHA-256: `c01cc8d0b6d65bd8f154a1403755be8a8f92aecef7ab7a9df64ed8d5db076c30`.
- Compatibility v2: manifest pin `2884c9aa0b57a127cc16f46df0f574043cb6f9f4fe24d59abb2b94492a245107`; joblib SHA-256 `2ddc9fb3bf6f39c2751047bdb754cd8c1995fc5e20e1c734768ecb2457803395`; sklearn `1.10.0`.
- Denial-risk v2: manifest pin `0b8d9b8ee601f991cf7956d51d63dfc515c64cc7d37d51bc75e382c1c2c090fb`; joblib SHA-256 `bc88b7dc49a13e4588611a41b0d414ad9ec2958a1e7208a76113e60adb8c096f`; sklearn `1.10.0`.
- Both manifests record seed `60203`, dataset SHA-256 and evaluation JSON SHA-256; `training.verify` confirmed these digests and pins.

Reproduce from `ml-service` in the pinned environment:

```powershell
.\.venv\Scripts\python.exe -m training.generate
.\.venv\Scripts\python.exe -m training.train
.\.venv\Scripts\python.exe -m training.evaluate
```

`training.train` verifies exact dataset reproduction, rejects split/duplicate leakage, fits/selects on train/validation, and writes `reports/evaluation.{json,md}` plus local artifacts. Model coefficients, data, splits, thresholds and aggregate metrics are deterministic; wall-clock timings are included in the report/manifests, so manifest SHA-256 values depend on the trusted local run and must be approved from that run's output. The Groq benchmark is launched from `backend` with `node scripts/phase6d-live.js benchmark` after private provider configuration is verified; do not repeat the live run to select a better score. Baseline v1 artifacts remain recoverable at the temporary checkpoint path above with verified hashes; no baseline binary was committed or removed from the local history.

## 10. Limitations

- **No clinical or payer validity.** Both classifiers and the coding corpus are synthetic academic simulations. Compatibility v2 achieves perfect agreement with deterministic simulator rules; this demonstrates simulator reconstruction, not real coding accuracy, generalization to real claims, payer policy compliance or denial prediction. The interaction features were designed around simulator-defined conditions and would not transfer unchanged to real data.
- **Risk calibration and threshold trade-off.** Brier 0.1606 and ROC-AUC 0.7360 are moderate on synthetic data; HIGH-band accuracy (0.6573) is below the 0.7500 majority-class baseline, recall dropped from 0.7973 to 0.6720, and F1 was slightly lower than v1. No calibration model, external validation, subgroup analysis or real outcomes exist.
- **Groq benchmark scope.** Only 20 held-out synthetic notes, author-created labels not reviewed by a certified coder, one strict run, and a small dataset with procedure-only/equipment-only stress cases. Strict safety/evidence scoring means a single wording/code/modifier difference fails a case. Provider output can vary between calls; the bounded retry policy can change the final score relative to a single-attempt run, so first-attempt and final outcomes are reported separately.
- **No Jira access.** Ticket-level acceptance criteria or status beyond repository documentation could not be verified; Jira was not modified.
- **Timing and artifacts.** Inference timings are local single-process measurements without HTTP overhead. Local model binaries remain ignored; only source, reports and documentation are committed.

## 11. Submission readiness

- Phase 10 work is complete on `feature/final-ai-evaluation` and ready for user review. All intended changes are committed locally only; nothing was pushed, merged, deployed, archived or sent to Jira.
- Acceptance status: the Groq coding benchmark now meets the documented strict target on the unchanged held-out set: **17/20 (0.85), zero errors**, first-attempt and final identical, no retries used. The classifier artifacts and reports were refreshed to v2, validated only with train/validation for selection, scored once on held-out families, pinned and integration-checked. The repository states no numeric gate for the synthetic classifiers; v2 improves compatibility and threshold-free risk metrics, with the risk trade-offs and synthetic limitations above documented explicitly.
- Before external use or submission as clinical software, the user should review the synthetic-only limitations and local artifact pins, retain the v1 checkpoint if rollback is desired, and decide whether to push/open a PR or update Jira. Those actions were intentionally left to the user/approver; the work stops at this focused local evaluation phase.
