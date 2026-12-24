import json
from hashlib import sha256
from importlib.metadata import version
from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.models.registry import ModelRegistry
from app.schemas import FEATURES


def write_fixture(settings, **changes):
    binary = b"test-only placeholder"
    metadata = {
        "kind": "compatibility", "model_version": "unit-test-v1", "feature_schema_version": "1.0",
        "expected_features": list(FEATURES), "sklearn_version": version("scikit-learn"),
        "artifact_sha256": sha256(binary).hexdigest(), "provenance": "local-training",
    }
    raw = json.dumps(metadata | changes).encode()
    (settings.model_dir / "compatibility.json").write_bytes(raw)
    (settings.model_dir / "compatibility.joblib").write_bytes(binary)
    return settings.model_copy(update={"compatibility_pin": sha256(raw).hexdigest()})


@pytest.fixture
def loader(monkeypatch):
    mock = Mock()
    monkeypatch.setattr("app.models.registry.joblib.load", mock)
    return mock


@pytest.mark.parametrize("changes", [
    {"feature_schema_version": "2.0"}, {"kind": "denial_risk"},
    {"expected_features": list(reversed(FEATURES))}, {"sklearn_version": "0.0.0"},
])
def test_incompatible_metadata(settings, loader, changes):
    slot = ModelRegistry(write_fixture(settings, **changes)).get("compatibility")
    assert slot.status.state == "incompatible" and slot.predictor is None
    loader.assert_not_called()


@pytest.mark.parametrize("changes", [
    {"provenance": "remote"}, {"model_version": ""}, {"artifact_sha256": "invalid"},
    {"filename": "../unapproved.joblib"},
])
def test_invalid_metadata(settings, loader, changes):
    registry = ModelRegistry(write_fixture(settings, **changes))
    assert registry.get("compatibility").status.state == "invalid"
    loader.assert_not_called()


def test_unpinned_and_tampered_files_never_deserialized(settings, loader):
    pinned = write_fixture(settings)
    assert ModelRegistry(settings).get("compatibility").status.state == "untrusted"
    (settings.model_dir / "compatibility.joblib").write_bytes(b"changed")
    assert ModelRegistry(pinned).get("compatibility").status.state == "untrusted"
    pinned = write_fixture(settings)
    manifest = settings.model_dir / "compatibility.json"
    manifest.write_bytes(manifest.read_bytes() + b"\n")
    assert ModelRegistry(pinned).get("compatibility").status.state == "untrusted"
    manifest.unlink()
    assert ModelRegistry(pinned).get("compatibility").status.state == "missing"
    loader.assert_not_called()


def test_corrupt_artifact_and_incompatible_interface(settings, loader):
    pinned = write_fixture(settings)
    loader.return_value = object()
    assert ModelRegistry(pinned).get("compatibility").status.state == "incompatible"
    loader.side_effect = RuntimeError("internal loader error")
    assert ModelRegistry(pinned).get("compatibility").status.state == "invalid"


def test_independent_model_availability(settings, loader, claim):
    pinned = write_fixture(settings)
    loader.return_value.predict_one.return_value = {"findings": []}
    with TestClient(create_app(pinned)) as client:
        client.headers["Authorization"] = f"Bearer {pinned.token.get_secret_value()}"
        ready = client.get("/ready")
        assert ready.status_code == 503
        assert ready.json()["compatibility"] == {"state": "loaded", "model_version": "unit-test-v1"}
        assert ready.json()["denial_risk"]["state"] == "missing"
        assert client.post("/v1/validate", json=claim).status_code == 200
        assert client.post("/v1/denial-risk", json=claim).json()["code"] == "MODEL_NOT_READY"
    loader.assert_called_once()
