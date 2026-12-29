# Synthetic academic evaluation — v3

Generated claims only. These results measure reproduction of a simulator. They establish no clinical or payer performance and are separate from LLM coding evaluations.

Seed: 60203. Dataset SHA-256: `689428293042d6de5d09c3599e49ebb6572070769b0b39f1eb828ce2ddd6a6a7`.
Training and selection: 60.450 s. Encoded columns: 162.

| Split | Rows | Families | Denied | Approved | Record unknown | Rates unknown |
|---|---:|---:|---:|---:|---:|---:|
| train | 7000 | 1750 | 1763 | 5237 | 1303 | 1250 |
| validation | 1500 | 375 | 404 | 1096 | 255 | 243 |
| test | 1500 | 375 | 376 | 1124 | 268 | 255 |

Zero duplicate normalized requests and zero overlapping families across splits. Unknown includes omitted and explicit null. See JSON for counts by field and label.

## Validation comparison

| Estimator | Exact set accuracy | Micro F1 | Macro F1 | Risk Brier | ROC-AUC | AP |
|---|---:|---:|---:|---:|---:|---:|
| dummy | 0.1233 | 0.0000 | 0.0000 | 0.1971 | 0.5000 | 0.2693 |
| logistic | 1.0000 | 1.0000 | 1.0000 | 0.1322 | 0.8550 | 0.6806 |
| forest | 0.9913 | 0.9976 | 0.9978 | 0.1406 | 0.8362 | 0.6417 |

Selected compatibility: **logistic** by macro F1. Selected risk: **logistic** by lowest Brier score. MEDIUM starts at 0.13; HIGH starts at 0.30.

## Final held-out evaluation

| Task | Support | Accuracy | Precision | Recall | F1 | ROC-AUC | PR-AUC | AP |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| CODE_COMPATIBILITY | 580 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 |
| MISSING_MODIFIER | 384 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 |
| MODIFIER_COMBINATION | 164 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 |
| UNUSUAL_UNITS | 303 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 |
| DUPLICATE_SERVICE | 241 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 |
| AUTHORIZATION | 399 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 |
| DOCUMENTATION | 447 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 |
| RATE_COVERAGE | 255 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 |
| Simulated denial | 376 | 0.8107 | 0.5991 | 0.7394 | 0.6619 | 0.8665 | 0.7117 | 0.7122 |

Compatibility: exact set accuracy 1.0000, micro F1 1.0000, macro F1 1.0000.

Risk: Brier 0.1197; HIGH vs other bands matrix `[[938, 186], [98, 278]]` (rows actual, columns predicted; negative first).

PR-AUC uses trapezoids; AP is average precision. Undefined metrics are null in JSON. The prior baseline uses a 0.5 decision cutoff; precision is undefined when no positives are predicted.

Mean single-request inference including feature extraction and adapter output: compatibility 9.824 ms, denial_risk 4.820 ms.

See [model card](../MODEL_CARD.md) and [full aggregate results](evaluation.json).
