"""Importable adapters shared by offline evaluation and registry-backed inference."""

from collections import Counter
from dataclasses import dataclass
from typing import get_args

import numpy as np
from sklearn.pipeline import Pipeline

from app.schemas import Issue, ReviewedClaim

LABELS = get_args(Issue)


def extract(features: dict) -> dict:
    """Only the v1 projection is accepted. Split, group and targets never enter here."""
    claim = ReviewedClaim(schema_version="1.0", **features)
    lines = claim.procedures
    counts = Counter()
    dx_groups = {dx[-3] if dx.startswith("SYN-") else dx[:3] for dx in claim.diagnoses}
    for dx in claim.diagnoses:
        counts[f"dx:{dx}"] += 1
        counts[f"dx_group:{dx[-3] if dx.startswith('SYN-') else dx[:3]}"] += 1
    service_groups = []
    for line in lines:
        code = line.code
        group = code[-3] if code.startswith("SYN-") else code[:2]
        service_groups.append(group)
        counts[f"service:{code}"] += 1
        counts[f"service_group:{group}"] += 1
        counts[f"type:{line.code_type}"] += 1
        if not line.modifiers:
            counts[f"unmodified:{code}"] += 1
        else:
            counts["pattern:" + "+".join(sorted(line.modifiers))] += 1
        for mod in line.modifiers:
            counts[f"modifier:{mod}"] += 1

    units = [p.units for p in lines]
    identities = {(p.code, tuple(sorted(p.modifiers))) for p in lines}
    mismatched = sum(group not in dx_groups for group in service_groups)
    return {
        **counts,
        "place": claim.place_of_service,
        "diagnoses": len(claim.diagnoses),
        "lines": len(lines),
        "distinct_services": len({p.code for p in lines}),
        "repeated_lines": len(lines) - len(identities),
        "units_total": sum(units),
        "units_mean": sum(units) / max(1, len(lines)),
        "units_max": max(units, default=0),
        "units_cpt": max((p.units for p in lines if p.code_type == "CPT"), default=0),
        "units_hcpcs": max((p.units for p in lines if p.code_type == "HCPCS"), default=0),
        "unmodified": sum(not p.modifiers for p in lines),
        "modifier_count": sum(len(p.modifiers) for p in lines),
        "authorization": int(claim.plan_auth_required),
        "review": int(claim.review_complete),
        "record": str(claim.has_medical_record),
        "rates": str(claim.rates_complete),
        # Input-only interactions. Each is computed from reviewed fields, never labels.
        "group_mismatch_count": mismatched,
        "group_mismatch_any": int(mismatched > 0),
        "group_match_count": len(lines) - mismatched,
        "unmodified_sensitive_count": sum(
            not p.modifiers and p.code.startswith("SYN-") and p.code[-1] in "34" for p in lines
        ),
        "cpt_units_over_5": sum(p.code_type == "CPT" and p.units > 5 for p in lines),
        "hcpcs_units_over_3": sum(p.code_type == "HCPCS" and p.units > 3 for p in lines),
        "sm_combo_lines": sum({"SM1", "SM2"} <= set(p.modifiers) for p in lines),
        "auth_applicable": int(claim.plan_auth_required and (
            claim.place_of_service == "22" or any(p.code_type == "HCPCS" for p in lines)
        )),
    }


def positive_probabilities(pipeline, rows):
    probabilities = pipeline.predict_proba(rows)
    if isinstance(probabilities, list):
        return np.column_stack([p[:, 1] for p in probabilities])
    return probabilities[:, 1]


@dataclass
class CompatibilityPredictor:
    pipeline: Pipeline
    thresholds: np.ndarray

    def predict_one(self, features: dict) -> dict:
        scores = positive_probabilities(self.pipeline, [extract(features)])[0]
        return {"findings": [
            {"issue_type": label, "severity": "WARNING"}
            for label, active in zip(LABELS, scores >= self.thresholds, strict=True) if active
        ]}


# Sensitivity groups are defined by input columns, never by generated targets.
GROUPS = {
    "CODE_COMPATIBILITY": (
        "dx:", "dx_group:", "service:", "service_group:", "type:", "diagnoses",
        "group_match", "group_mismatch",
    ),
    "MISSING_MODIFIER": ("unmodified",),
    "MODIFIER_COMBINATION": ("modifier:", "modifier_count", "pattern:", "sm_combo"),
    "UNUSUAL_UNITS": ("units_", "cpt_units_over_", "hcpcs_units_over_"),
    "DUPLICATE_SERVICE": ("repeated_lines",),
    "AUTHORIZATION": ("authorization", "auth_applicable"),
    "DOCUMENTATION": ("record", "review"),
    "RATE_COVERAGE": ("rates",),
}


@dataclass
class RiskPredictor:
    pipeline: Pipeline
    low_cut: float
    high_cut: float
    training_mean: np.ndarray

    def predict_one(self, features: dict) -> dict:
        # Compare the observed row to one mean substitution per feature group.
        encoded = self.pipeline[:-1].transform([extract(features)]).toarray()
        batch = np.repeat(encoded, len(GROUPS) + 1, axis=0)
        names = self.pipeline[0].get_feature_names_out()
        for i, prefixes in enumerate(GROUPS.values(), 1):
            mask = [name.startswith(prefixes) for name in names]
            batch[i, mask] = self.training_mean[mask]
        scores = self.pipeline[-1].predict_proba(batch)[:, 1]
        probability = float(scores[0])
        changes = list(zip(GROUPS, probability - scores[1:], strict=True))
        changes.sort(key=lambda pair: -pair[1])
        return {
            "denial_probability": probability,
            "risk_level": "HIGH" if probability >= self.high_cut else
                          "MEDIUM" if probability >= self.low_cut else "LOW",
            "contributing_factors": [key for key, change in changes if change >= 0.02][:3],
        }
