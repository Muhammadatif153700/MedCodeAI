import secrets
from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.config import Settings
from app.dependencies import get_registry
from app.main import create_app
from app.models.registry import Slot
from app.schemas import FEATURES, ModelStatus

ENDPOINTS = ["/v1/validate", "/v1/denial-risk"]


def test_health_and_missing_models(client):
    health = client.get("/health")
    assert health.status_code == 200
    assert health.json()["status"] == "ok" and health.json()["version"]
    ready = client.get("/ready")
    assert ready.status_code == 503
    assert ready.json() == {
        "ready": False, "auth_configured": True,
        "compatibility": {"state": "missing", "model_version": None},
        "denial_risk": {"state": "missing", "model_version": None},
    }
    spec = client.get("/openapi.json").json()
    for path in ENDPOINTS:
        assert spec["paths"][path]["post"]["security"] == [{"HTTPBearer": []}]


@pytest.mark.parametrize("path", ENDPOINTS)
def test_model_not_ready(client, claim, path):
    response = client.post(path, json=claim)
    assert response.status_code == 503
    assert response.json()["code"] == "MODEL_NOT_READY"
    assert "denial_probability" not in response.text
    assert "findings" not in response.text


@pytest.mark.parametrize("path", ENDPOINTS)
def test_authorization(client, claim, path):
    del client.headers["Authorization"]
    for headers in ({}, {"Authorization": "Basic invalid"},
                    {"Authorization": f"Bearer {secrets.token_urlsafe(32)}"}):
        response = client.post(path, json=claim, headers=headers)
        assert response.status_code == 401
        assert response.json()["code"] == "UNAUTHORIZED"
        assert response.headers["www-authenticate"] == "Bearer"


def test_disabled_without_service_secret(tmp_path, claim):
    with TestClient(create_app(Settings(model_dir=tmp_path))) as http:
        assert http.get("/health").status_code == 200
        assert http.get("/ready").json()["auth_configured"] is False
        response = http.post("/v1/validate", json=claim)
        assert response.status_code == 503
        assert response.json()["code"] == "AUTH_NOT_CONFIGURED"


def test_configuration(monkeypatch, tmp_path):
    secret = secrets.token_urlsafe(32)
    for k, v in {
        "ML_SERVICE_HOST": "127.0.0.1", "ML_SERVICE_PORT": "8123",
        "ML_LOG_LEVEL": "warning", "ML_MODEL_DIR": str(tmp_path), "ML_SERVICE_TOKEN": secret,
    }.items():
        monkeypatch.setenv(k, v)
    config = Settings.from_env()
    assert config.port == 8123 and config.log_level == "warning" and config.model_dir == tmp_path
    assert secret not in repr(config)
    monkeypatch.setenv("ML_SERVICE_TOKEN", "short")
    with pytest.raises(ValidationError):
        Settings.from_env()


@pytest.mark.parametrize("key", [
    "schema_version", "diagnoses", "procedures", "place_of_service",
    "plan_auth_required", "review_complete",
])
def test_missing_required_fields(client, claim, key):
    del claim[key]
    assert client.post("/v1/validate", json=claim).status_code == 422


@pytest.mark.parametrize("patch", [
    {"units": x} for x in (0, -1, 101, "1", True, 1.5)
] + [
    {"code_type": "ICD10"}, {"code": "A1234"}, {"code": "1234"},
    {"modifiers": [""]}, {"modifiers": ["R!"]}, {"modifiers": ["RT", "RT"]},
    {"modifiers": ["AA", "BB", "CC", "DD", "EE"]}, {"modifiers": ["XX-12345"]},
    {"modifiers": None}, {"reviewer_id": 1},
])
def test_invalid_procedure(client, claim, patch):
    claim["procedures"][0].update(patch)
    assert client.post("/v1/validate", json=claim).status_code == 422


@pytest.mark.parametrize("patch", [
    {"schema_version": "2.0"}, {"place_of_service": "A1"}, {"place_of_service": 11},
    {"diagnoses": ["invalid"]}, {"diagnoses": [], "procedures": []},
    {"review_complete": 1}, {"plan_auth_required": "false"}, {"rates_complete": 0},
])
def test_invalid_claim(client, claim, patch):
    assert client.post("/v1/denial-risk", json=claim | patch).status_code == 422


@pytest.mark.parametrize("key", [
    "patient_name", "email", "member_id", "rawText", "authorization_number", "patient_id",
    "database_url", "claim_status", "history", "unknown",
])
def test_sensitive_input_never_echoed(client, claim, key, caplog):
    marker = secrets.token_hex(16)
    response = client.post("/v1/validate", json=claim | {key: marker})
    assert response.status_code == 422 and response.json()["code"] == "INVALID_REQUEST"
    assert marker not in response.text + caplog.text
    assert key not in response.text


@pytest.fixture
def models(client):
    predictors = {name: Mock() for name in ("compatibility", "denial_risk")}
    registry = Mock()
    registry.get.side_effect = lambda kind: Slot(
        ModelStatus(state="loaded", model_version=f"{kind}-test"), predictors[kind]
    )
    client.app.dependency_overrides[get_registry] = lambda: registry
    return predictors


def test_compatibility_response_and_projection(client, claim, models):
    predictor = models["compatibility"]
    predictor.predict_one.return_value = {
        "findings": [{"issue_type": "UNUSUAL_UNITS", "severity": "WARNING"}]
    }
    del claim["has_medical_record"]
    assert client.get("/ready").status_code == 200
    response = client.post("/v1/validate", json=claim)
    assert response.status_code == 200
    data = response.json()
    assert data["model_version"] == "compatibility-test" and data["schema_version"] == "1.0"
    finding, = data["findings"]
    assert finding["issue_type"] == "UNUSUAL_UNITS" and finding["severity"] == "WARNING"
    assert finding["explanation"] and finding["recommended_action"]
    features, = predictor.predict_one.call_args.args
    assert tuple(features) == FEATURES
    assert features["procedures"] == claim["procedures"] and features["has_medical_record"] is None
    models["denial_risk"].predict_one.assert_not_called()


def test_risk_response(client, claim, models):
    result = {"denial_probability": 0.28, "risk_level": "MEDIUM", "contributing_factors": ["AUTHORIZATION"]}
    models["denial_risk"].predict_one.return_value = result
    claim["diagnoses"] = ["E11.9"]
    claim["procedures"] = [
        {"code_type": "CPT", "code": "99213", "modifiers": ["25"], "units": 1},
        {"code_type": "HCPCS", "code": "E0135", "modifiers": [], "units": 1},
    ]
    response = client.post("/v1/denial-risk", json=claim)
    assert response.status_code == 200
    data = response.json()
    assert data["model_version"] == "denial_risk-test" and data["schema_version"] == "1.0"
    assert all(data[key] == value for key, value in result.items())
    assert len(data["recommended_actions"]) == 1
    models["compatibility"].predict_one.assert_not_called()


@pytest.mark.parametrize("value", [-0.01, 1.01, float("nan"), float("inf"), "0.5", True])
def test_invalid_probability(client, claim, models, value):
    models["denial_risk"].predict_one.return_value = {
        "denial_probability": value, "risk_level": "LOW", "contributing_factors": [],
    }
    response = client.post("/v1/denial-risk", json=claim)
    assert response.status_code == 500
    assert response.json()["code"] == "INVALID_MODEL_RESPONSE"


@pytest.mark.parametrize("output", [
    None, {"findings": [], "auto_approved": True},
    {"findings": [{"issue_type": "UNKNOWN", "severity": "WARNING"}]},
    {"findings": [{"issue_type": "DOCUMENTATION", "severity": "APPROVED"}]},
])
def test_reject_malformed_findings(client, claim, models, output):
    models["compatibility"].predict_one.return_value = output
    response = client.post("/v1/validate", json=claim)
    assert response.status_code == 500 and response.json()["code"] == "INVALID_MODEL_RESPONSE"


def test_inference_failure_is_sanitized(client, claim, models, caplog):
    marker = secrets.token_hex(16)
    models["denial_risk"].predict_one.side_effect = RuntimeError(marker)
    response = client.post("/v1/denial-risk", json=claim)
    assert response.status_code == 500 and response.json()["code"] == "INFERENCE_FAILED"
    assert marker not in response.text + caplog.text
