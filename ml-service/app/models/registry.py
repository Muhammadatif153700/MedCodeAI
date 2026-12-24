"""Load only operator-pinned, locally trained predictors at process startup."""

from dataclasses import dataclass
from hashlib import sha256
from importlib.metadata import version
from io import BytesIO
from pathlib import Path
from typing import Literal, Protocol

import joblib
from app.config import Digest, Settings
from app.schemas import FEATURES, ModelKind, ModelStatus, ModelVersion, StrictModel


class TrainingEvidence(StrictModel):
    seed: int
    dataset_sha256: Digest
    algorithm: Literal["logistic", "forest"]
    evaluation_reference: Literal["reports/evaluation.json"]
    evaluation_sha256: Digest


class Manifest(StrictModel):
    kind: ModelKind
    model_version: ModelVersion
    feature_schema_version: str
    expected_features: list[str]
    sklearn_version: str
    artifact_sha256: Digest
    provenance: Literal["local-training"]
    training: TrainingEvidence | None = None


class Predictor(Protocol):
    def predict_one(self, features: dict) -> dict: ...


@dataclass(frozen=True)
class Slot:
    status: ModelStatus
    predictor: Predictor | None = None


def _load(directory: Path, kind: ModelKind, pin: str | None) -> Slot:
    manifest = directory / f"{kind}.json"
    artifact = directory / f"{kind}.joblib"
    try:
        if any(p.is_symlink() or p.is_junction() for p in (directory, manifest, artifact)):
            return Slot(ModelStatus(state="untrusted"))
        if not manifest.is_file() or not artifact.is_file():
            return Slot(ModelStatus(state="missing"))
        if not pin or manifest.stat().st_size > 16384:
            return Slot(ModelStatus(state="untrusted"))
        raw = manifest.read_bytes()
        if sha256(raw).hexdigest() != pin:
            return Slot(ModelStatus(state="untrusted"))
        metadata = Manifest.model_validate_json(raw)
        if (metadata.kind != kind or metadata.feature_schema_version != "1.0"
                or tuple(metadata.expected_features) != FEATURES
                or metadata.sklearn_version != version("scikit-learn")):
            return Slot(ModelStatus(state="incompatible"))
        # Joblib is executable serialization. Never reopen a path after checking it.
        payload = artifact.read_bytes()
        if sha256(payload).hexdigest() != metadata.artifact_sha256:
            return Slot(ModelStatus(state="untrusted"))
        predictor = joblib.load(BytesIO(payload))
        if not callable(getattr(predictor, "predict_one", None)):
            return Slot(ModelStatus(state="incompatible"))
        return Slot(ModelStatus(state="loaded", model_version=metadata.model_version), predictor)
    except Exception:
        # Third-party deserializers can raise model-specific exceptions.
        return Slot(ModelStatus(state="invalid"))


class ModelRegistry:
    def __init__(self, settings: Settings):
        self._slots = {
            "compatibility": _load(settings.model_dir, "compatibility", settings.compatibility_pin),
            "denial_risk": _load(settings.model_dir, "denial_risk", settings.denial_risk_pin),
        }

    def get(self, kind: ModelKind) -> Slot:
        return self._slots[kind]
