from collections.abc import Callable
from secrets import compare_digest
from typing import Annotated

from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import ValidationError

from app.models.registry import ModelRegistry
from app.schemas import ModelKind, ReviewedClaim, ServiceError

bearer = HTTPBearer(auto_error=False)
ERRORS = {status: {"model": ServiceError} for status in (401, 422, 500, 503)}


class Failure(Exception):
    def __init__(self, status: int, error: ServiceError):
        self.status = status
        self.error = error


def authenticate(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
) -> None:
    token = request.app.state.settings.token
    if token is None:
        raise Failure(503, ServiceError(code="AUTH_NOT_CONFIGURED", message="Inference is disabled."))
    if (not credentials or len(request.headers.getlist("authorization")) != 1
            or not compare_digest(credentials.credentials.encode(), token.get_secret_value().encode())):
        raise Failure(401, ServiceError(code="UNAUTHORIZED", message="Service authentication required."))


def get_registry(request: Request) -> ModelRegistry:
    return request.app.state.registry


Registry = Annotated[ModelRegistry, Depends(get_registry)]


def infer[T](
    registry: ModelRegistry, kind: ModelKind, claim: ReviewedClaim, decode: Callable[[object, str], T]
) -> T:
    slot = registry.get(kind)
    if slot.status.state != "loaded" or not slot.status.model_version or slot.predictor is None:
        raise Failure(503, ServiceError(code="MODEL_NOT_READY", message="Required model is unavailable."))
    try:
        raw = slot.predictor.predict_one(claim.model_dump(exclude={"schema_version"}))
    except Exception:
        raise Failure(500, ServiceError(code="INFERENCE_FAILED", message="Inference failed.")) from None
    try:
        return decode(raw, slot.status.model_version)
    except ValidationError:
        raise Failure(500, ServiceError(
            code="INVALID_MODEL_RESPONSE", message="Model output failed validation."
        )) from None
