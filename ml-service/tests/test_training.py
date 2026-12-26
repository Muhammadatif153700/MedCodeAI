import json
import secrets
from copy import deepcopy
from hashlib import sha256

import numpy as np
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.config import Settings
from app.main import create_app
from app.models.predictors import (
    LABELS, CompatibilityPredictor, RiskPredictor, extract, positive_probabilities,
)
from app.models.registry import Manifest, ModelRegistry
from app.schemas import FEATURES, RiskResponse, ValidationResponse
from training.evaluate import binary, label_cuts, risk_cuts
from training.generate import SEED, family, generate, serialize
from training.train import KINDS, VERSIONS, arrays, check_splits, export, pipeline, projection


def test_seed_and_family_isolation():
    rows = list(generate(100))
    assert serialize(rows) == serialize(generate(100))
    assert serialize(rows) != serialize(generate(100, SEED + 1))
    splits = check_splits(rows)
    assert [len(v) for v in splits.values()] == [280, 60, 60]
    families = [{family(r["claim"]) for r in split} for split in splits.values()]
    assert len(set.union(*families)) == sum(map(len, families)) == 100
    assert all(set(row["issues"]) <= set(LABELS) and row["denied"] in (0, 1) for row in rows)


def test_duplicate_and_related_leakage_fail_closed():
    row = next(generate(10))
    with pytest.raises(ValueError, match="Duplicate"):
        check_splits([row, row])
    variant = deepcopy(row)
    variant.update(group=999, split="test")
    variant["claim"]["review_complete"] = not row["claim"]["review_complete"]
    variant["claim"]["procedures"] *= 2
    with pytest.raises(ValueError, match="overlap"):
        check_splits([row, variant])


def test_projection_and_unknown_are_independent_of_labels():
    row = next(generate(10))
    changed = row | {"issues": list(LABELS), "denied": 1 - row["denied"], "group": -1, "split": "test"}
    assert tuple(projection(row)) == FEATURES
    x, _ = arrays([changed])
    assert x == [extract(projection(row))]
    assert not set(x[0]).intersection({"issues", "denied", "split", "group", *LABELS})
    for key in ("issues", "denied", "history", "rawText", "patient_id", "model_prediction"):
        with pytest.raises(ValidationError):
            extract(projection(row) | {key: 1})
    missing = projection(row) | {"rates_complete": None, "has_medical_record": None}
    assert extract(missing)["rates"] != extract(missing | {"rates_complete": False})["rates"]


def test_input_only_interaction_features(claim):
    mixed = claim | {
        "place_of_service": "22", "diagnoses": ["SYN-ICD-101"], "plan_auth_required": True,
        "procedures": [
            {"code_type": "CPT", "code": "SYN-CPT-103", "units": 1, "modifiers": []},
            {"code_type": "HCPCS", "code": "SYN-HCPCS-204", "units": 4, "modifiers": ["SM1", "SM2"]},
            {"code_type": "CPT", "code": "SYN-CPT-303", "units": 6, "modifiers": ["SM1"]},
        ],
    }
    features = extract(projection({"claim": mixed}))
    assert features["group_match_count"] == 1 and features["group_mismatch_count"] == 2
    assert features["group_mismatch_any"] == 1 and features["unmodified_sensitive_count"] == 1
    assert features["hcpcs_units_over_3"] == 1 and features["cpt_units_over_5"] == 1
    assert features["sm_combo_lines"] == 1 and features["auth_applicable"] == 1


def test_order_and_duplicate_handling(claim):
    features = projection({"claim": claim})
    assert extract(features) == extract(features | {"procedures": features["procedures"][::-1]})
    repeated = extract(features | {"procedures": features["procedures"] * 2})
    assert repeated["repeated_lines"] == 2 and repeated["units_total"] == 6


def test_undefined_metrics_and_constant_scores():
    result = binary(np.array([0, 1]), np.array([0.2, 0.2]), 0.5)
    assert result["precision"] is None and result["recall"] == 0
    with pytest.raises(ValueError):
        risk_cuts(np.array([0, 1]), np.array([0.2, 0.2]))


@pytest.fixture(scope="module")
def trained(tmp_path_factory):
    # Fresh, small real fits keep CI independent of any private checkout artifacts.
    directory = tmp_path_factory.mktemp("local-build")
    splits = check_splits(list(generate(180)))
    x, y = arrays(splits["train"])
    vx, vy = arrays(splits["validation"])
    trained_models = {}
    for kind in KINDS:
        fitted = pipeline("logistic", kind).fit(x, y[kind])
        scores = positive_probabilities(fitted, vx)
        if kind == "compatibility":
            model = CompatibilityPredictor(fitted, label_cuts(vy[kind], scores))
        else:
            mean = np.asarray(fitted[:-1].transform(x).mean(axis=0)).ravel()
            model = RiskPredictor(fitted, *risk_cuts(vy[kind], scores), mean)
        trained_models[kind] = model
    report = {
        "selected": dict.fromkeys(KINDS, "logistic"),
        "dataset_sha256": sha256(serialize(generate(180))).hexdigest(),
    }
    report_path = directory / "evaluation.json"
    report_path.write_text(json.dumps(report))
    pins = export(directory, trained_models, report, report_path)
    settings = Settings(model_dir=directory, compatibility_pin=pins["compatibility"],
                        denial_risk_pin=pins["denial_risk"], token=secrets.token_urlsafe())
    return settings, trained_models, splits["test"]


def test_registry_and_predictions_survive_export(trained):
    settings, models, held_out = trained
    registry = ModelRegistry(settings)
    for kind in KINDS:
        manifest = Manifest.model_validate_json((settings.model_dir / f"{kind}.json").read_bytes())
        assert manifest.training.seed == SEED and manifest.training.algorithm == "logistic"
        assert manifest.training.evaluation_sha256 == sha256(
            (settings.model_dir / "evaluation.json").read_bytes()
        ).hexdigest()
        assert manifest.model_version == VERSIONS[kind] and tuple(manifest.expected_features) == FEATURES
        slot = registry.get(kind)
        assert slot.status.state == "loaded"
        for row in held_out[::10]:
            features = projection(row)
            assert slot.predictor.predict_one(features) == models[kind].predict_one(features)


def test_real_http_contract_and_unseen_categories(trained):
    settings, models, held_out = trained
    unseen = held_out[0]["claim"] | {
        "place_of_service": "99", "diagnoses": ["SYN-ICD-999"],
        "procedures": [{"code_type": "CPT", "code": "SYN-CPT-999", "units": 2, "modifiers": ["ZZ"]}],
    }
    for model in models.values():
        assert "dx:SYN-ICD-999" not in model.pipeline[0].vocabulary_
    with TestClient(create_app(settings)) as client:
        assert client.get("/ready").status_code == 200
        assert client.post("/v1/validate", json=unseen).status_code == 401
        client.headers["Authorization"] = f"Bearer {settings.token.get_secret_value()}"
        assert client.post("/v1/denial-risk", json=unseen | {"denied": 1}).status_code == 422
        observed = set()
        for claim in [unseen, *(row["claim"] for row in held_out[::8])]:
            validation = ValidationResponse.model_validate(client.post("/v1/validate", json=claim).json())
            risk = RiskResponse.model_validate(client.post("/v1/denial-risk", json=claim).json())
            assert validation.model_version == VERSIONS["compatibility"]
            assert risk.model_version == VERSIONS["denial_risk"]
            assert 0 <= risk.denial_probability <= 1
            observed.add(risk.denial_probability)
        assert len(observed) > 1
