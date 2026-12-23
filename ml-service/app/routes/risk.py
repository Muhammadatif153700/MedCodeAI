from fastapi import APIRouter

from app.dependencies import Registry, infer
from app.schemas import ReviewedClaim, RiskResponse
from app.services.risk_service import risk_response

router = APIRouter()


@router.post("/denial-risk")
def denial_risk(claim: ReviewedClaim, registry: Registry) -> RiskResponse:
    return infer(registry, "denial_risk", claim, risk_response)
