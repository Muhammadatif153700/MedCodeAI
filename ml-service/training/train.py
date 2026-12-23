"""Fit on train, select and freeze on validation, score once on held-out families."""

import json
from hashlib import sha256
from importlib.metadata import version
from time import perf_counter

import joblib
import numpy as np
from sklearn.dummy import DummyClassifier
from sklearn.ensemble import RandomForestClassifier
from sklearn.feature_extraction import DictVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.multioutput import MultiOutputClassifier
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import MaxAbsScaler
from threadpoolctl import threadpool_limits

from app.config import ROOT
from app.models.predictors import (
    LABELS, CompatibilityPredictor, RiskPredictor, extract, positive_probabilities,
)
from app.models.registry import Manifest, TrainingEvidence
from app.schemas import FEATURES, ReviewedClaim
from training import evaluate
from training.generate import DATA, SEED, SPLITS, family, generate, serialize

KINDS = ("compatibility", "denial_risk")
VERSIONS = {kind: f"synthetic-{kind}-v1" for kind in KINDS}


def projection(row):
    return ReviewedClaim.model_validate(row["claim"]).model_dump(exclude={"schema_version"})


def check_splits(rows):
    groups, families, requests = {}, {}, set()
    for row in rows:
        split, group = row["split"], row["group"]
        claim = projection(row)
        signature = family(claim)
        if (split not in SPLITS or groups.setdefault(group, (signature, split)) != (signature, split)
                or families.setdefault(signature, group) != group):
            raise ValueError("Scenario family overlap or invalid split")
        key = json.dumps(claim, sort_keys=True)
        if key in requests:
            raise ValueError("Duplicate normalized request")
        requests.add(key)
    return {split: [row for row in rows if row["split"] == split] for split in SPLITS}


def describe(rows):
    optional = ("has_medical_record", "rates_complete")
    denied = sum(r["denied"] for r in rows)
    return {
        "rows": len(rows), "groups": len({r["group"] for r in rows}),
        "denied": denied, "approved": len(rows) - denied,
        "issues": {key: sum(key in r["issues"] for r in rows) for key in LABELS},
        "unknown": {k: sum(r["claim"].get(k) is None for r in rows) for k in optional},
        "omitted": {k: sum(k not in r["claim"] for r in rows) for k in optional},
    }


def arrays(rows):
    x = [extract(projection(row)) for row in rows]
    labels = np.array([[int(k in r["issues"]) for k in LABELS] for r in rows])
    return x, {"compatibility": labels, "denial_risk": np.array([r["denied"] for r in rows])}


def pipeline(name, kind):
    if name == "forest":
        model = RandomForestClassifier(
            n_estimators=80, max_depth=14, min_samples_leaf=4, max_features=0.4,
            random_state=SEED, n_jobs=1,
        )
    elif name == "logistic":
        model = LogisticRegression(C=0.5, solver="liblinear", max_iter=400, random_state=SEED)
        if kind == "compatibility":
            model = MultiOutputClassifier(model, n_jobs=1)
    elif name == "dummy":
        model = DummyClassifier(strategy="prior")
    else:
        raise ValueError("Unknown estimator")
    return make_pipeline(DictVectorizer(), MaxAbsScaler(), model)


def select(training, validation):
    x, y = arrays(training)
    vx, vy = arrays(validation)
    best = {kind: -np.inf for kind in KINDS}
    winners, selected, comparison = {}, {}, {}
    for name in ("dummy", "logistic", "forest"):
        comparison[name] = {}
        for kind in KINDS:
            started = perf_counter()
            fitted = pipeline(name, kind).fit(x, y[kind])
            elapsed = perf_counter() - started
            scores = positive_probabilities(fitted, vx)
            if kind == "compatibility":
                cuts = (np.full(len(LABELS), 0.5) if name == "dummy"
                        else evaluate.label_cuts(vy[kind], scores))
                metrics = evaluate.compatibility(vy[kind], scores, cuts)
                quality = metrics["macro_f1"]
                candidate = CompatibilityPredictor(fitted, cuts)
            else:
                low, high = (0.5, 0.5) if name == "dummy" else evaluate.risk_cuts(vy[kind], scores)
                metrics = evaluate.binary(vy[kind], scores, high)
                quality = -metrics["brier"]
                mean = np.asarray(fitted[:-1].transform(x).mean(axis=0)).ravel()
                candidate = RiskPredictor(fitted, low, high, mean)
            comparison[name][kind] = {**metrics, "fit_seconds": elapsed}
            if quality > best[kind]:
                best[kind], winners[kind], selected[kind] = quality, candidate, name
    if "dummy" in selected.values():
        raise ValueError("A candidate did not improve on the prior baseline; review before release")
    return winners, selected, comparison


def final_evaluation(models, rows):
    x, y = arrays(rows)
    comp, risk = (models[k] for k in KINDS)
    cp = positive_probabilities(comp.pipeline, x)
    rp = positive_probabilities(risk.pipeline, x)
    results = {
        "compatibility": evaluate.compatibility(y["compatibility"], cp, comp.thresholds),
        "denial_risk": evaluate.binary(y["denial_risk"], rp, risk.high_cut),
    }
    bands = np.digitize(rp, [risk.low_cut, risk.high_cut])
    results["bands"] = {
        name: {"rows": int((bands == i).sum()), "denied": int(y["denial_risk"][bands == i].sum())}
        for i, name in enumerate(("LOW", "MEDIUM", "HIGH"))
    }
    # Check actual adapters against batch evaluation while timing fixed, unfiltered examples.
    inputs = [projection(r) for r in rows[:100]]
    timings = {}
    for kind, predictor in models.items():
        start = perf_counter()
        outputs = [predictor.predict_one(features) for features in inputs]
        timings[kind] = 1000 * (perf_counter() - start) / len(inputs)
        if kind == "compatibility":
            actual = [[label in {s["issue_type"] for s in o["findings"]} for label in LABELS] for o in outputs]
            np.testing.assert_array_equal(actual, cp[:len(inputs)] >= comp.thresholds)
        else:
            np.testing.assert_allclose([o["denial_probability"] for o in outputs], rp[:len(inputs)])
    return results, timings


def export(directory, models, report, report_path):
    pins = {}
    for kind, predictor in models.items():
        binary = directory / f"{kind}.joblib"
        joblib.dump(predictor, binary, compress=3)
        manifest = Manifest(
            kind=kind, model_version=VERSIONS[kind], feature_schema_version="1.0",
            expected_features=list(FEATURES), sklearn_version=version("scikit-learn"),
            artifact_sha256=sha256(binary.read_bytes()).hexdigest(), provenance="local-training",
            training=TrainingEvidence(
                seed=SEED, dataset_sha256=report["dataset_sha256"], algorithm=report["selected"][kind],
                evaluation_reference="reports/evaluation.json",
                evaluation_sha256=sha256(report_path.read_bytes()).hexdigest(),
            ),
        )
        raw = (manifest.model_dump_json(indent=2) + "\n").encode()
        (directory / f"{kind}.json").write_bytes(raw)
        pins[kind] = sha256(raw).hexdigest()
    return pins


def main():
    raw = DATA.read_bytes()
    if raw != serialize(generate()):
        raise ValueError("Input differs from this version's reproducible synthetic dataset")
    splits = check_splits([json.loads(line) for line in raw.splitlines()])
    with threadpool_limits(limits=1):
        started = perf_counter()
        models, selected, comparison = select(splits["train"], splits["validation"])
        duration = perf_counter() - started
        test, timings = final_evaluation(models, splits["test"])
    comp, risk = (models[k] for k in KINDS)
    all_rows = [row for rows in splits.values() for row in rows]
    unique_inputs = {json.dumps(projection(r), sort_keys=True) for r in all_rows}
    families = [{family(row["claim"]) for row in rows} for rows in splits.values()]
    report = {
        "scope": "Synthetic academic simulation only; no clinical or payer validation",
        "seed": SEED, "dataset_sha256": sha256(raw).hexdigest(), "sklearn": version("scikit-learn"),
        "model_versions": VERSIONS, "data": {k: describe(v) for k, v in splits.items()},
        "duplicates": len(all_rows) - len(unique_inputs),
        "overlapping_families": sum(map(len, families)) - len(set.union(*families)),
        "feature_order": list(FEATURES), "encoded_columns": len(comp.pipeline[0].vocabulary_),
        "selected": selected, "label_thresholds": dict(zip(LABELS, comp.thresholds.tolist(), strict=True)),
        "risk_cuts": [risk.low_cut, risk.high_cut], "training_seconds": duration,
        "validation": comparison, "test": test, "mean_inference_ms": timings,
    }
    evaluate.save(report)
    pins = export(ROOT / "artifacts", models, report, evaluate.REPORT)
    print(evaluate.markdown(report))
    print("Review the local build before approving these manifest SHA-256 values:")
    for kind, pin in pins.items():
        print(f"{kind}: {pin}")


if __name__ == "__main__":
    main()
