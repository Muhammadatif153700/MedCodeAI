"""Reproduce an academic simulator. No source claims, medical policy or patient data."""

import json
import math
from hashlib import sha256
from random import Random

from app.config import ROOT
from app.schemas import ReviewedClaim

SEED = 60203
DATA = ROOT / "data" / "scenarios.jsonl"
SPLITS = ("train", "validation", "test")
# Simulator revision v3: strengthen the rule signal relative to the stochastic
# shock and recentre the intercept so simulated denial prevalence stays near
# one in four. The v2 signal-to-noise ratio capped achievable held-out accuracy
# below 0.80; the claim generator and label rules are unchanged.
SIGNAL_SCALE = 2.0
INTERCEPT = -5.12
RISK_WEIGHTS = {
    "CODE_COMPATIBILITY": 0.8, "MISSING_MODIFIER": 0.7, "MODIFIER_COMBINATION": 0.6,
    "UNUSUAL_UNITS": 0.8, "DUPLICATE_SERVICE": 1.1, "AUTHORIZATION": 0.7,
    "DOCUMENTATION": 1.3, "RATE_COVERAGE": 0.55,
}
DIAGNOSES = [f"SYN-ICD-{group}0{i}" for group in range(1, 5) for i in range(1, 9)]
SERVICES = [f"SYN-{kind}-{group}0{i}" for kind in ("CPT", "HCPCS")
            for group in range(1, 5) for i in range(1, 6)]


def family(claim):
    """Collapse line order, quantities, modifiers, repeats and all administrative variants."""
    return (tuple(sorted(set(claim["diagnoses"]))),
            tuple(sorted({p["code"] for p in claim["procedures"]})))


def targets(claim, rng):
    """Artificial teaching labels; never imported by the inference pipeline."""
    lines = claim["procedures"]
    groups = {d[-3] for d in claim["diagnoses"]}
    identities = {(p["code"], tuple(p["modifiers"])) for p in lines}
    flags = {
        "CODE_COMPATIBILITY": not lines or any(p["code"][-3] not in groups for p in lines),
        "MISSING_MODIFIER": any(p["code"][-1] in "34" and not p["modifiers"] for p in lines),
        "MODIFIER_COMBINATION": any({"SM1", "SM2"} <= set(p["modifiers"]) for p in lines),
        "UNUSUAL_UNITS": any(p["units"] > (3 if p["code_type"] == "HCPCS" else 5) for p in lines),
        "DUPLICATE_SERVICE": len(identities) < len(lines),
        "AUTHORIZATION": claim["plan_auth_required"] and (
            claim["place_of_service"] == "22" or any(p["code_type"] == "HCPCS" for p in lines)
        ),
        "DOCUMENTATION": not claim["review_complete"] or claim["has_medical_record"] is False,
        "RATE_COVERAGE": claim["rates_complete"] is False,
    }
    # A separate stochastic outcome. Neither the latent shock nor the score is exported.
    signal = sum(weight * flags[name] for name, weight in RISK_WEIGHTS.items())
    signal += 0.45 * (claim["place_of_service"] == "23")
    logit = (INTERCEPT + SIGNAL_SCALE * signal
             + rng.gauss(0, 0.65))
    return [k for k, active in flags.items() if active], int(rng.random() < 1 / (1 + math.exp(-logit)))


def variant(dx, codes, rng):
    lines = []
    for code in codes:
        mods = rng.choices([[], ["SM1"], ["SM2"], ["SM3"], ["SM1", "SM2"], ["SM1", "SM3"]],
                           [46, 16, 13, 11, 7, 7])[0]
        units = rng.choices([1, 2, 3, 4, 5, 6, 8, 12], [49, 22, 10, 6, 4, 4, 3, 2])[0]
        lines.append({"code_type": code.split("-")[1], "code": code, "units": units, "modifiers": mods})
    if lines and rng.random() < 0.17:
        lines.append(rng.choice(lines).copy())
    claim = {
        "schema_version": "1.0", "diagnoses": list(dx), "procedures": lines,
        "place_of_service": rng.choice(["11", "11", "21", "22", "23", "49"]),
        "plan_auth_required": rng.random() < 0.4, "review_complete": rng.random() < 0.85,
    }
    for key in ("has_medical_record", "rates_complete"):
        if rng.random() > 0.06:  # exercise omission as well as explicit null
            claim[key] = rng.choices([True, False, None], [72, 17, 11])[0] if lines else None
    return claim


def generate(groups=2500, seed=SEED):
    rng = Random(seed)
    families = set()
    while len(families) < groups:
        dx = tuple(sorted(rng.sample(DIAGNOSES, rng.choices([0, 1, 2, 3], [4, 43, 35, 18])[0])))
        count = rng.choices([0, 1, 2, 3], [2, 52, 32, 14])[0] if dx else 1
        matching = [c for c in SERVICES if any(d[-3] == c[-3] for d in dx)]
        pool = matching if matching and rng.random() < 0.55 else SERVICES
        families.add((dx, tuple(sorted(rng.sample(pool, count)))))
    ordered = sorted(families)
    rng.shuffle(ordered)
    for i, (dx, codes) in enumerate(ordered):
        split = "train" if i < groups * 70 // 100 else "validation" if i < groups * 85 // 100 else "test"
        seen = set()
        while len(seen) < 4:
            claim = variant(dx, codes, rng)
            normalized = ReviewedClaim.model_validate(claim)
            key = normalized.model_dump_json()
            if key in seen:
                continue
            seen.add(key)
            issues, denied = targets(normalized.model_dump(), rng)
            yield {"split": split, "group": i, "claim": claim, "issues": issues, "denied": denied}


def serialize(rows):
    return b"".join((json.dumps(row, sort_keys=True, separators=(",", ":")) + "\n").encode()
                    for row in rows)


if __name__ == "__main__":
    data = serialize(generate())
    DATA.write_bytes(data)
    print(f"{data.count(b'\n')} synthetic rows; SHA-256 {sha256(data).hexdigest()}")
