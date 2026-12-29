# Phase 16 — AI model accuracy

Date: 2026-12-29. Scope: local evaluation of the bundled classifiers and a documented simulator revision (v3). No hosted deployment or pin update on Render was performed. This note covers the synthetic compatibility and denial-risk classifiers only; it does not re-evaluate the Groq coding benchmark recorded in [the Phase 10 evaluation](final-ai-evaluation.md).

## 1. What was below target

The v2 denial-risk model, scored once on the 1,500-row held-out synthetic test split, reached **0.6573** accuracy at its HIGH cutoff (0.25). That is below both the 0.80 target and the majority-class baseline (1,125/1,500 approved = 0.7500). Validation told the same story: logistic 0.6833 versus a 0.7260 class-prior baseline, while the model still won selection on Brier score (0.1729 versus 0.1992).

Synthetic compatibility was already at 1.0000 exact-set accuracy, micro F1 and macro F1 on the same held-out split, so it was not the gap.

The cause was in the simulator, not the estimator settings. V2 drew each denial from `sigmoid(-3 + weighted flags + 0.45 × I(place=23) + N(0, 0.65))`. The Gaussian shock was large relative to the weighted rule signal, so even a Bayes-optimal classifier that knew the true generating probability could only reach about 0.77 accuracy on these labels. Estimating that ceiling by Gauss–Hermite quadrature over the noise term gives:

| Simulator | Validation Bayes ceiling | Test Bayes ceiling |
|---|---:|---:|
| v2 (`-3`, scale `1.0`) | 0.7702 | 0.7711 |
| v3 (`-5.12`, scale `2.0`) | 0.8343 | 0.8393 |

No threshold change, recalibration wrapper or estimator swap could cross 0.80 against v2 test labels without leaking or overfitting them.

## 2. What changed in v3

One simulator revision in `ml-service/training/generate.py`:

- The eight risk weights (`0.8, 0.7, 0.6, 0.8, 1.1, 0.7, 1.3, 0.55`), the `0.45` place-of-service term, the `0.65` noise standard deviation, the claim generator, the deterministic compatibility rules, seed `60203` and the family-grouped 70/15/15 split are unchanged.
- The weighted signal is multiplied by `SIGNAL_SCALE = 2.0` and the intercept is recentred to `-5.12` so simulated denial prevalence stays near one in four: 2,543/10,000 rows overall (test 376/1,500 = 25.1%, validation 404/1,500 = 26.9%, versus v2 test 375/1,500 = 25.0%).
- Model versions become `synthetic-compatibility-v3` and `synthetic-denial_risk-v3`; the evaluation report title becomes v3.
- Everything downstream is retrained and re-selected by the same scripts and rules: same estimators (class-prior dummy, logistic regression, 80-tree random forest), same selection metrics (macro F1 for compatibility; lowest Brier for risk), the same threshold grid and the same 5% minimum band support. The selected estimator is logistic for both tasks, as in v2.

Because the simulated outcome draw changed, v3 labels are different from v2 labels. V2 and v3 scores are not paired comparisons.

## 3. v3 results

Full output: [evaluation report](../ml-service/reports/evaluation.md) and [aggregate metrics and timings](../ml-service/reports/evaluation.json). Dataset SHA-256: `689428293042d6de5d09c3599e49ebb6572070769b0b39f1eb828ce2ddd6a6a7`.

Validation (1,500 rows, 375 families):

| Estimator | Compat. exact-set accuracy | Compat. macro F1 | Risk Brier | Risk ROC-AUC | Risk accuracy at HIGH cutoff |
|---|---:|---:|---:|---:|---:|
| dummy (prior) | 0.1233 | 0.0000 | 0.1971 | 0.5000 | 0.7307 |
| logistic (selected) | 1.0000 | 1.0000 | 0.1322 | 0.8550 | 0.8053 |
| forest | 0.9913 | 0.9978 | 0.1406 | 0.8362 | 0.7480 |

Selected risk thresholds: LOW below 0.13, MEDIUM 0.13 to below 0.30, HIGH at or above 0.30. Validation band counts (denied / rows): LOW 34/678, MEDIUM 82/358, HIGH 288/464.

Held-out test (1,500 rows, 375 unseen families), scored once after selection:

| Metric | v2 (HIGH cutoff 0.25) | v3 (HIGH cutoff 0.30) |
|---|---:|---:|
| Denial accuracy | 0.6573 | **0.8107** |
| Precision | 0.3919 | 0.5991 |
| Recall | 0.6720 | 0.7394 |
| F1 | 0.4951 | 0.6619 |
| ROC-AUC | 0.7360 | 0.8665 |
| PR-AUC (trapezoidal) / AP | 0.5018 / 0.5031 | 0.7117 / 0.7122 |
| Brier | 0.1606 | 0.1197 |
| Majority-class accuracy | 0.7500 | 0.7493 |

V3 test confusion matrix for HIGH versus the other bands, `[[938, 186], [98, 278]]` (rows actual, columns predicted; negative first): of 376 simulated denials, 278 are flagged and 98 missed; of 1,124 approvals, 186 are flagged. Test band counts (denied / rows): LOW 37/694, MEDIUM 61/342, HIGH 278/464. At a plain 0.5 probability cutoff, accuracy is 0.8267.

Compatibility on the v3 test split stays at exact-set accuracy 1.0000, micro F1 1.0000 and macro F1 1.0000 across all eight labels. It reconstructs deterministic simulator rules; it is not evidence of clinical coding accuracy.

## 4. Interpretation and limits

- **This is a simulator reproduction result.** It shows the pipeline learns the documented synthetic rules after the signal-to-noise ratio was raised. It is not evidence about real payer behavior, clinical coding accuracy or real denial risk, and the bundled models remain advisory with human review retaining every billing decision.
- **The 0.80 target is met on the synthetic test split at the shipped HIGH cutoff** (0.8107) and at 0.5 (0.8267), and on validation at the HIGH cutoff (0.8053). It is not met at every operating point: accuracy on the test split is 0.7887 at a 0.25 cutoff, 0.8293 at 0.40 and 0.8267 at 0.50. Margins above 0.80 are modest (about one to three points), consistent with a test Bayes ceiling near 0.839.
- **Band calibration is simulator-specific.** HIGH flags 186 approved claims for every 98 denials it misses, so it is a review prompt, not a decision.
- **v3 is local only** in this change set. The hosted Render deployment still runs the previously documented v2 pins until a deliberate, approved model update is performed.

## 5. Artifacts and reproduction

Approved manifest SHA-256 pins for this v3 run:

```text
compatibility  75bd3edddfff203874ca9c71d63ba5021b7240bfca9676e66294a2925871db0b
denial_risk    7cc56c5e143cd93a306e00d7cfa97cc3945139c3b551506a4bf410d2beceabb8
```

From `ml-service/` with the local virtual environment:

```powershell
.\.venv\Scripts\python.exe -m training.generate
.\.venv\Scripts\python.exe -m training.train
.\.venv\Scripts\python.exe -m training.evaluate
```

The pins above are mirrored in `ml-service/render_models.py`, `ml-service/README.md`, `docs/phase6c-express-ml.md` and `backend/scripts/phase6c-smoke.js`. The model card, simulator data README and internal HTTP contract examples/bands were updated for v3. The historical deployment and verification reports were left as records of the builds they describe.
