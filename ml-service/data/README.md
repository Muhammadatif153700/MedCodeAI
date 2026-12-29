# Synthetic academic scenarios

`python -m training.generate` produces the ignored `scenarios.jsonl` locally with seed 60203. All identifiers are fictional; there are no patient records or external inputs. These teaching assumptions are unrelated to real coding or payer policies.

Each row contains `group`, `split`, a v1 `claim`, `issues` and binary `denied`. Only `claim` enters preprocessing. Four randomized variants share one base family: the unordered diagnosis set and unique procedure-code set. Family membership ignores repeats, modifiers, units, place and administrative indicators. The 2,500 unique families are sorted, shuffled and split 70/15/15 before variants are drawn. Normalized duplicates are discarded within a family. Split checks reject reused families, inconsistent group IDs and repeated requests. Shared individual codes across splits are intentional.

### Artificial compatibility labels

| Signal | Simulator condition |
| --- | --- |
| `CODE_COMPATIBILITY` | No service, or a service whose first synthetic suffix digit has no corresponding diagnosis group |
| `MISSING_MODIFIER` | Service suffix ends in 3 or 4 without a modifier |
| `MODIFIER_COMBINATION` | SM1 and SM2 on one line |
| `UNUSUAL_UNITS` | More than 5 CPT or 3 HCPCS units on a line |
| `DUPLICATE_SERVICE` | Repeated procedure and modifier set |
| `AUTHORIZATION` | Plan requires authorization and either place 22 or an HCPCS line; this is a review prompt, never proof of missing authorization |
| `DOCUMENTATION` | Review incomplete or explicit record absence |
| `RATE_COVERAGE` | Rates explicitly incomplete |

Missing and null optional fields map to unknown. They are not assumed false. In the application, reviewed coding usually implies a record exists; explicit absence is an academic stress case. Real reference membership and effective policy checks stay in Express.

### Separate simulated outcome

Draw a Bernoulli outcome with probability `sigmoid(-5.12 + 2.0 × (weighted flags + 0.45 × I(place=23)) + noise)`. Weights, in table order, are `0.8, 0.7, 0.6, 0.8, 1.1, 0.7, 1.3, 0.55`. Noise is an independent normal draw with mean zero and standard deviation 0.65. The random shock and generating probability are discarded. The denial estimator receives neither the flags nor the random draws. This creates a stochastic synthetic outcome, not a payer decision. The separate KAN-5 coding corpus has no adjudication labels and is excluded.

**Version history.** v1 and v2 used `sigmoid(-3 + weighted flags + 0.45 × I(place=23) + noise)`. Under v2 the simulator's irreducible uncertainty (its Bayes error) kept held-out denial accuracy below 0.80 even before model error, so a majority-class baseline outperformed the model. The v3 revision doubles the weighted signal and recentres the intercept only to restore the roughly 25% denial prevalence; the claim generator, label rules, seed and split procedure are otherwise unchanged. v3 results are not comparable with v2 results and remain a simulator reproduction exercise, not clinical or payer evidence.
