# MedCodeAI synthetic classifiers v2

**Use:** academic demonstration of structured inference and human review. Both models learn from a fictional simulator. Neither is validated for clinical coding, payer decisions or real-world denial risk. These results are independent of the Groq coding benchmark.

## Data and features

Seed 60203 produces 10,000 fictional v1 requests. Four variants of each diagnosis/procedure family stay together: 1,750 families for fitting, 375 for selection and 375 for final evaluation. No normalized requests repeat. Individual codes can recur across splits. The [simulator specification](data/README.md) defines all eight compatibility flags and the noisy Bernoulli denial outcome. Simulated denial prevalence is 2,584/10,000. Neither estimator sees the labels as inputs.

The shared extractor uses place, code and group counts, line types, distinct and repeated procedures, units, modifier counts and patterns, plan authorization requirement, review status, record presence and rate completeness. It also computes input-only interactions: diagnosis/service group matches and mismatches, unmodified sensitive service count, type-specific high-unit counts, SM1+SM2 line count and authorization applicability. All are derived solely from reviewed request fields; split, group, targets and labels never enter. A training-only `DictVectorizer` and `MaxAbsScaler` produce 162 columns. Missing and null indicators share an unknown category. Unseen keys are ignored; aggregate counts and interactions still contribute. Handling an unseen code does not establish that its meaning was learned.

The interaction features were added in Phase 10 after validation error analysis showed that additive features could not represent diagnosis–procedure relationships. They are simulator-specific indicators: the simulator's compatibility labels are deterministic functions of reviewed fields, so learning these interactions reproduces the simulator's teaching rules rather than establishing clinical reasoning. On non-synthetic or rule-shifted inputs, performance is unknown.

## Training and selection

CPU training compared a class-prior dummy, logistic regression (liblinear, C=0.5) and an 80-tree random forest (depth 14, minimum leaf size 4). The estimators use one worker. Preprocessing and coefficients were frozen after fitting on 7,000 rows. Validation used the same predefined 1,500 separate rows. No test examples informed selection or thresholds; the held-out families were scored once after selection.

- **`synthetic-compatibility-v2`** uses eight binary logistic regressions. For each candidate, per-label cutoffs maximize validation F1 on a 0.01–0.99 grid. Logistic regression won on macro F1 (1.0000 vs forest 0.9978). Validation exact-set accuracy was 1.0000 (forest 0.9913, prior 0.1233). Thresholds are `CODE_COMPATIBILITY` 0.36, `MISSING_MODIFIER` 0.11, `MODIFIER_COMBINATION` 0.05, `UNUSUAL_UNITS` 0.37, `DUPLICATE_SERVICE` 0.02, `AUTHORIZATION` 0.06, `DOCUMENTATION` 0.02 and `RATE_COVERAGE` 0.01. Findings are advisory warnings.
- **`synthetic-denial_risk-v2`** uses a separate logistic regression selected by validation Brier score (0.1729 vs forest 0.1793 and prior 0.1992; validation ROC-AUC 0.7330, AP 0.5027). On the same grid, joint selection maximized F2 for MEDIUM-or-higher plus F1 for HIGH, requiring at least 5% of validation examples per band. LOW is below 0.13, MEDIUM starts at 0.13, HIGH at 0.25. These are simulator-specific thresholds. No separate calibration model was fitted; the simulator adds an independent Gaussian shock to the denial outcome, so some uncertainty is irreducible from the claim fields.

Risk factors summarize sensitivity: replace one encoded input group at a time by its training mean and report up to three groups whose replacement lowers probability by at least 0.02. These substitutions can create unrealistic combinations. They neither identify causes nor establish policy violations.

## Held-out results and failure modes

On 1,500 examples from 375 unseen families, compatibility micro F1 was 1.0000, macro F1 1.0000 and exact-set agreement 1.0000; every label had a perfect confusion matrix. Prior `synthetic-compatibility-v1` scored micro F1 0.8729, macro F1 0.9409 and exact-set 0.4880, dominated by 659 false-positive and 93 false-negative `CODE_COMPATIBILITY` decisions. The v2 result is a simulator-specific ceiling, not evidence of clinical or coding accuracy.

For simulated denials, the held-out v2 model had accuracy 0.6573 at the HIGH cutoff, precision 0.3919, recall 0.6720, F1 0.4951, ROC-AUC 0.7360, trapezoidal PR-AUC 0.5018, average precision 0.5031 and Brier score 0.1606 (prior v1: accuracy 0.6120, precision 0.3714, recall 0.7973, F1 0.5068, ROC-AUC 0.7214, AP 0.4628, Brier 0.1657). HIGH versus other bands had confusion matrix `[[734, 391], [123, 252]]` (rows actual, columns predicted; negative first). Observed simulated denials were 30/387 LOW, 93/470 MEDIUM and 252/643 HIGH. V2 improved Brier, ROC-AUC and AP but lowered recall and F1 at the HIGH cutoff; most HIGH examples were not denied. The majority-class accuracy was 0.7500, above the 0.6573 banded accuracy; at a 0.5 probability cutoff accuracy was 0.7707 with the same Brier score. No external validation or real-world calibration evidence exists.

See [metrics and timings](reports/evaluation.md) and [thresholds, confusion matrices and split counts](reports/evaluation.json). Timings are local measurements; adapter timings average the first 100 held-out inputs without HTTP overhead. The Phase 10 comparison against v1 is in [the final AI evaluation report](../docs/final-ai-evaluation.md).

## Human review and release

Use only locally trained, independently pinned artifacts. See [reproduction and approval](README.md). Review evidence and applicable rules for every finding. A human reviewer and Express retain all billing decisions. No prediction can clear a mandatory failure, replace missing documentation, prove authorization or allow submission. Do not infer LOW when a prediction is unavailable. Any wider use requires appropriate data governance, representative labeled outcomes, external evaluation and review of thresholds, calibration and subgroup errors.
