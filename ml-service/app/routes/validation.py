from fastapi import APIRouter

from app.dependencies import Registry, infer
from app.schemas import ReviewedClaim, ValidationResponse
from app.services.validation_service import validation_response

router = APIRouter()


@router.post("/validate")
def validate_claim(claim: ReviewedClaim, registry: Registry) -> ValidationResponse:
    return infer(registry, "compatibility", claim, validation_response)
