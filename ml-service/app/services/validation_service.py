from app.schemas import CompatibilityPrediction, Finding, ValidationResponse
from app.services.explanations import GUIDANCE


def validation_response(raw: object, version: str) -> ValidationResponse:
    prediction = CompatibilityPrediction.model_validate(raw)
    return ValidationResponse(
        schema_version="1.0",
        model_version=version,
        findings=[
            Finding(
                **signal.model_dump(),
                explanation=GUIDANCE[signal.issue_type][0],
                recommended_action=GUIDANCE[signal.issue_type][1],
            )
            for signal in prediction.findings
        ],
    )
