# MedCodeAI synthetic classifiers v1

**Use:** academic demonstration of structured inference and human review. Both models learn from a fictional simulator. Neither is validated for clinical coding, payer decisions or real-world denial risk. These results are independent of Farhan's reported 17/20 LLM coding benchmark.

## Data and features

Seed 60203 produces 10,000 fictional v1 requests. Four variants of each diagnosis/procedure family stay together: 1,750 families for fitting, 375 for selection and 375 for final evaluation. No normalized requests repeat. Individual codes can recur across splits. The [simulator specification](data/README.md) defines all eight compatibility flags and the noisy Bernoulli denial outcome. Simulated denial prevalence is 2,584/10,000. Neither estimator sees the labels as inputs.

The shared extractor uses place, code and group counts, line types, distinct and repeated procedures, units, modifier counts and patterns, plan authorization requirement, review status, record presence and rate completeness. A training-only `DictVectorizer` and `MaxAbsScaler` produce 154 columns. Missing and null indicators share an unknown category. Unseen keys are ignored; aggregate counts still contribute. Handling an unseen code does not establish that its meaning was learned.

## Training and selection

CPU training compared a class-prior dummy, logistic regression (liblinear, C=0.5) and an 80-tree random forest (depth 14, minimum leaf size 4). The estimators use one worker. Preprocessing and coefficients were frozen after fitting on 7,000 rows. Validation used 1,500 separate rows. No test examples informed selection or thresholds.

- **`synthetic-compatibility-v1`** uses eight binary logistic regressions. For each candidate, per-label cutoffs maximize validation F1 on a 0.01–0.99 grid. Logistic regression won on macro F1 (0.9332 vs forest 0.9099), though the forest had higher exact-set accuracy (0.5093 vs 0.4487). Findings are advisory warnings.
- **`synthetic-denial_risk-v1`** uses a separate logistic regression selected by validation Brier score (0.1757 vs forest 0.1773 and prior 0.1992). On the same grid, joint selection maximized F2 for MEDIUM-or-higher plus F1 for HIGH, requiring at least 5% of validation examples per band. LOW is below 0.16, MEDIUM starts at 0.16, HIGH at 0.20. These are simulator-specific thresholds. No separate calibration model was fitted.

Risk factors summarize sensitivity: replace one encoded input group at a time by its training mean and report up to three groups whose replacement lowers probability by at least 0.02. These substitutions can create unrealistic combinations. They neither identify causes nor establish policy violations.

## Held-out results and failure modes

On 1,500 examples from unseen families, compatibility micro F1 was 0.8729, macro F1 0.9409 and exact agreement 0.4880. Simple synthetic indicators such as repeats and rate absence make several targets easy. `CODE_COMPATIBILITY` had precision 0.4250, recall 0.8397 and 659 false positives. Even the ordinary matching-code HTTP example triggered this warning. Additive features have limited ability to capture diagnosis–procedure interactions.

For simulated denials, ROC-AUC was 0.7214, trapezoidal PR-AUC 0.4610, average precision 0.4628 and Brier score 0.1657. HIGH versus other bands yielded precision 0.3714, recall 0.7973 and F1 0.5068. Observed simulated denials were 49/501 LOW, 27/194 MEDIUM and 299/805 HIGH. Most HIGH examples were not denied. No external validation or real-world calibration evidence exists.

See [metrics and timings](reports/evaluation.md) and [thresholds, confusion matrices and split counts](reports/evaluation.json). Timings are local measurements; adapter timings average the first 100 held-out inputs without HTTP overhead.

## Human review and release

Use only locally trained, independently pinned artifacts. See [reproduction and approval](README.md). Review evidence and applicable rules for every finding. A human reviewer and Express retain all billing decisions. No prediction can clear a mandatory failure, replace missing documentation, prove authorization or allow submission. Do not infer LOW when a prediction is unavailable. Any wider use requires appropriate data governance, representative labeled outcomes, external evaluation and review of thresholds, calibration and subgroup errors.
