from app.schemas import RiskPrediction, RiskResponse
from app.services.explanations import GUIDANCE


def risk_response(raw: object, version: str) -> RiskResponse:
    prediction = RiskPrediction.model_validate(raw)
    return RiskResponse(
        schema_version="1.0",
        model_version=version,
        **prediction.model_dump(),
        recommended_actions=[GUIDANCE[issue][1] for issue in prediction.contributing_factors],
    )
