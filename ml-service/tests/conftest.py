import secrets

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app


@pytest.fixture
def settings(tmp_path):
    return Settings(model_dir=tmp_path, token=secrets.token_urlsafe(32))


@pytest.fixture
def client(settings):
    with TestClient(create_app(settings)) as http:
        http.headers["Authorization"] = f"Bearer {settings.token.get_secret_value()}"
        yield http


@pytest.fixture
def claim():
    return {
        "schema_version": "1.0",
        "place_of_service": "11",
        "diagnoses": ["SYN-ICD-001"],
        "procedures": [
            {"code_type": "CPT", "code": "SYN-CPT-001", "units": 1, "modifiers": ["SM1"]},
            {"code_type": "HCPCS", "code": "SYN-HCPCS-001", "units": 2, "modifiers": []},
        ],
        "plan_auth_required": False,
        "review_complete": True,
        "has_medical_record": True,
        "rates_complete": None,
    }
