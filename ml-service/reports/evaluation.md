# Synthetic academic evaluation — v2

Generated claims only. These results measure reproduction of a simulator. They establish no clinical or payer performance and are separate from LLM coding evaluations.

Seed: 60203. Dataset SHA-256: `5de96ed730e4aeaa7b3dd2fbd0f6ad6a03cf72da24f8d7729642ed6fc31f9e3c`.
Training and selection: 37.477 s. Encoded columns: 162.

| Split | Rows | Families | Denied | Approved | Record unknown | Rates unknown |
|---|---:|---:|---:|---:|---:|---:|
| train | 7000 | 1750 | 1798 | 5202 | 1303 | 1250 |
| validation | 1500 | 375 | 411 | 1089 | 255 | 243 |
| test | 1500 | 375 | 375 | 1125 | 268 | 255 |

Zero duplicate normalized requests and zero overlapping families across splits. Unknown includes omitted and explicit null. See JSON for counts by field and label.

## Validation comparison

| Estimator | Exact set accuracy | Micro F1 | Macro F1 | Risk Brier | ROC-AUC | AP |
|---|---:|---:|---:|---:|---:|---:|
| dummy | 0.1233 | 0.0000 | 0.0000 | 0.1992 | 0.5000 | 0.2740 |
| logistic | 1.0000 | 1.0000 | 1.0000 | 0.1729 | 0.7330 | 0.5027 |
| forest | 0.9913 | 0.9976 | 0.9978 | 0.1793 | 0.7071 | 0.4542 |

Selected compatibility: **logistic** by macro F1. Selected risk: **logistic** by lowest Brier score. MEDIUM starts at 0.13; HIGH starts at 0.25.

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
| Simulated denial | 375 | 0.6573 | 0.3919 | 0.6720 | 0.4951 | 0.7360 | 0.5018 | 0.5031 |

Compatibility: exact set accuracy 1.0000, micro F1 1.0000, macro F1 1.0000.

Risk: Brier 0.1606; HIGH vs other bands matrix `[[734, 391], [123, 252]]` (rows actual, columns predicted; negative first).

PR-AUC uses trapezoids; AP is average precision. Undefined metrics are null in JSON. The prior baseline uses a 0.5 decision cutoff; precision is undefined when no positives are predicted.

Mean single-request inference including feature extraction and adapter output: compatibility 4.965 ms, denial_risk 2.648 ms.

See [model card](../MODEL_CARD.md) and [full aggregate results](evaluation.json).
