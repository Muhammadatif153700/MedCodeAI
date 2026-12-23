# Synthetic academic evaluation — v1

Generated claims only. These results measure reproduction of a simulator. They establish no clinical or payer performance and are separate from LLM coding evaluations.

Seed: 60203. Dataset SHA-256: `5de96ed730e4aeaa7b3dd2fbd0f6ad6a03cf72da24f8d7729642ed6fc31f9e3c`.
Training and selection: 24.165 s. Encoded columns: 154.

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
| logistic | 0.4487 | 0.8639 | 0.9332 | 0.1757 | 0.7173 | 0.4853 |
| forest | 0.5093 | 0.8576 | 0.9099 | 0.1773 | 0.7060 | 0.4770 |

Selected compatibility: **logistic** by macro F1. Selected risk: **logistic** by lowest Brier score. MEDIUM starts at 0.16; HIGH starts at 0.20.

## Final held-out evaluation

| Task | Support | Accuracy | Precision | Recall | F1 | ROC-AUC | PR-AUC | AP |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| CODE_COMPATIBILITY | 580 | 0.4987 | 0.4250 | 0.8397 | 0.5643 | 0.6291 | 0.5200 | 0.5211 |
| MISSING_MODIFIER | 384 | 0.9947 | 1.0000 | 0.9792 | 0.9895 | 0.9999 | 0.9996 | 0.9996 |
| MODIFIER_COMBINATION | 164 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 |
| UNUSUAL_UNITS | 303 | 0.9900 | 0.9586 | 0.9934 | 0.9757 | 0.9993 | 0.9970 | 0.9970 |
| DUPLICATE_SERVICE | 241 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 |
| AUTHORIZATION | 399 | 0.9987 | 0.9975 | 0.9975 | 0.9975 | 1.0000 | 0.9999 | 0.9999 |
| DOCUMENTATION | 447 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 |
| RATE_COVERAGE | 255 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 1.0000 |
| Simulated denial | 375 | 0.6120 | 0.3714 | 0.7973 | 0.5068 | 0.7214 | 0.4610 | 0.4628 |

Compatibility: exact set accuracy 0.4880, micro F1 0.8729, macro F1 0.9409.

Risk: Brier 0.1657; HIGH vs other bands matrix `[[619, 506], [76, 299]]` (rows actual, columns predicted; negative first).

PR-AUC uses trapezoids; AP is average precision. Undefined metrics are null in JSON. The prior baseline uses a 0.5 decision cutoff; precision is undefined when no positives are predicted.

Mean single-request inference including feature extraction and adapter output: compatibility 5.218 ms, denial_risk 2.465 ms.

See [model card](../MODEL_CARD.md) and [full aggregate results](evaluation.json).
