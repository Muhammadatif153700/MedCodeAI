"""Selection criteria and aggregate-only reports for the synthetic experiment."""

import json
from pathlib import Path

import numpy as np
from sklearn.metrics import (
    accuracy_score, auc, average_precision_score, brier_score_loss, confusion_matrix,
    f1_score, precision_recall_curve, roc_auc_score,
)

from app.config import ROOT
from app.models.predictors import LABELS

REPORT = ROOT / "reports" / "evaluation.json"


def binary(y, probabilities, threshold):
    pred = probabilities >= threshold
    matrix = confusion_matrix(y, pred, labels=[0, 1])
    tn, fp, fn, tp = map(int, matrix.ravel())
    both = len(np.unique(y)) == 2
    precision, recall, _ = precision_recall_curve(y, probabilities) if both else (None, None, None)
    return {
        "support": tp + fn, "confusion_matrix": matrix.tolist(),
        "accuracy": (tp + tn) / len(y),
        "precision": tp / (tp + fp) if tp + fp else None,
        "recall": tp / (tp + fn) if tp + fn else None,
        "f1": 2 * tp / (2 * tp + fp + fn) if 2 * tp + fp + fn else None,
        "roc_auc": roc_auc_score(y, probabilities) if both else None,
        "pr_auc": auc(recall, precision) if both else None,
        "average_precision": average_precision_score(y, probabilities) if both else None,
        "brier": brier_score_loss(y, probabilities),
    }


def compatibility(y, probabilities, cuts):
    predicted = probabilities >= cuts
    return {
        "subset_accuracy": accuracy_score(y, predicted),
        "micro_f1": f1_score(y, predicted, average="micro", zero_division=np.nan),
        "macro_f1": f1_score(y, predicted, average="macro", zero_division=np.nan),
        "labels": {
            name: binary(y[:, i], probabilities[:, i], cuts[i]) for i, name in enumerate(LABELS)
        },
    }


def grid(y, scores, beta):
    """F-beta on a prespecified validation grid. Ties choose the lower cutoff."""
    thresholds = np.arange(1, 100) / 100
    positive = scores[:, None] >= thresholds
    hits = (y[:, None] * positive).sum(axis=0)
    f = (1 + beta**2) * hits / np.maximum(1, beta**2 * y.sum() + positive.sum(axis=0))
    return thresholds, f, positive.mean(axis=0)


def label_cuts(y, scores):
    cuts = []
    for truth, column in zip(y.T, scores.T, strict=True):
        thresholds, f1, _ = grid(truth, column, 1)
        cuts.append(thresholds[f1.argmax()])
    return np.array(cuts)


def risk_cuts(y, scores):
    thresholds, f1, above = grid(y, scores, 1)
    _, f2, _ = grid(y, scores, 2)
    # Jointly maximize screening recall-weighted F2 and high-band F1, subject
    # to each band containing at least 5% of validation examples.
    allowed = ((above[:, None] <= 0.95) & (above[None, :] >= 0.05)
               & (above[:, None] - above[None, :] >= 0.05))
    if not allowed.any():
        raise ValueError("Insufficient validation score variation for three risk bands")
    objective = np.where(allowed, f2[:, None] + f1[None, :], -1)
    lo, hi = np.unravel_index(objective.argmax(), objective.shape)
    return float(thresholds[lo]), float(thresholds[hi])


def display(x):
    return "undefined" if x is None else f"{x:.4f}"


def markdown(report):
    data = report["data"]
    lines = [
        "# Synthetic academic evaluation — v1", "",
        "Generated claims only. These results measure reproduction of a simulator. "
        "They establish no clinical or payer performance and are separate from LLM coding evaluations.",
        "", f"Seed: {report['seed']}. Dataset SHA-256: `{report['dataset_sha256']}`.",
        f"Training and selection: {report['training_seconds']:.3f} s. "
        f"Encoded columns: {report['encoded_columns']}.",
        "", "| Split | Rows | Families | Denied | Approved | Record unknown | Rates unknown |",
        "|---|---:|---:|---:|---:|---:|---:|",
    ]
    for name, d in data.items():
        lines.append(f"| {name} | {d['rows']} | {d['groups']} | {d['denied']} | {d['approved']} | "
                     f"{d['unknown']['has_medical_record']} | {d['unknown']['rates_complete']} |")
    lines += [
        "", "Zero duplicate normalized requests and zero overlapping families across splits. "
        "Unknown includes omitted and explicit null. See JSON for counts by field and label.",
        "", "## Validation comparison", "",
        "| Estimator | Exact set accuracy | Micro F1 | Macro F1 | Risk Brier | ROC-AUC | AP |",
        "|---|---:|---:|---:|---:|---:|---:|",
    ]
    for name, row in report["validation"].items():
        comp, risk = row["compatibility"], row["denial_risk"]
        values = [comp["subset_accuracy"], comp["micro_f1"], comp["macro_f1"],
                  risk["brier"], risk["roc_auc"], risk["average_precision"]]
        lines.append(f"| {name} | " + " | ".join(map(display, values)) + " |")
    lo, hi = report["risk_cuts"]
    lines += [
        "", f"Selected compatibility: **{report['selected']['compatibility']}** by macro F1. "
        f"Selected risk: **{report['selected']['denial_risk']}** by lowest Brier score. "
        f"MEDIUM starts at {lo:.2f}; HIGH starts at {hi:.2f}.",
        "", "## Final held-out evaluation", "",
        "| Task | Support | Accuracy | Precision | Recall | F1 | ROC-AUC | PR-AUC | AP |",
        "|---|---:|---:|---:|---:|---:|---:|---:|---:|",
    ]
    comp, risk = report["test"]["compatibility"], report["test"]["denial_risk"]
    for label, row in {**comp["labels"], "Simulated denial": risk}.items():
        fields = ("accuracy", "precision", "recall", "f1", "roc_auc", "pr_auc", "average_precision")
        lines.append(f"| {label} | {row['support']} | " + " | ".join(display(row[k]) for k in fields) + " |")
    lines += [
        "", f"Compatibility: exact set accuracy {comp['subset_accuracy']:.4f}, "
        f"micro F1 {comp['micro_f1']:.4f}, macro F1 {comp['macro_f1']:.4f}.",
        "", f"Risk: Brier {risk['brier']:.4f}; HIGH vs other bands matrix "
        f"`{risk['confusion_matrix']}` (rows actual, columns predicted; negative first).",
        "", "PR-AUC uses trapezoids; AP is average precision. Undefined metrics are null in JSON. "
        "The prior baseline uses a 0.5 decision cutoff; precision is undefined when no positives are predicted.",
        "", "Mean single-request inference including feature extraction and adapter output: "
        + ", ".join(f"{k} {v:.3f} ms" for k, v in report["mean_inference_ms"].items()) + ".",
        "", "See [model card](../MODEL_CARD.md) and [full aggregate results](evaluation.json).",
    ]
    return "\n".join(lines) + "\n"


def save(report, path: Path = REPORT):
    path.write_text(json.dumps(report, indent=2, allow_nan=False) + "\n", encoding="utf-8", newline="\n")
    path.with_suffix(".md").write_text(markdown(report), encoding="utf-8", newline="\n")


if __name__ == "__main__":
    print(markdown(json.loads(REPORT.read_bytes())))
