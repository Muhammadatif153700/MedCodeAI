from typing import Annotated, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, model_validator

SchemaVersion = Literal["1.0"]
ModelKind = Literal["compatibility", "denial_risk"]
ModelVersion = Annotated[str, Field(pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")]
Diagnosis = Annotated[str, Field(pattern=r"^(?:[A-Z][0-9][A-Z0-9](?:\.?[A-Z0-9]{1,4})?|SYN-ICD-[0-9]{3})$")]
Modifier = Annotated[str, Field(pattern=r"^(?:[A-Z0-9]{2}|SM[0-9])$")]
Issue = Literal[
    "CODE_COMPATIBILITY", "MISSING_MODIFIER", "MODIFIER_COMBINATION", "UNUSUAL_UNITS",
    "DUPLICATE_SERVICE", "AUTHORIZATION", "DOCUMENTATION", "RATE_COVERAGE",
]


class StrictModel(BaseModel):
    model_config = ConfigDict(
        extra="forbid", strict=True, allow_inf_nan=False, hide_input_in_errors=True,
        revalidate_instances="always",
    )


class Procedure(StrictModel):
    units: int = Field(ge=1, le=100)
    modifiers: list[Modifier] = Field(max_length=4)

    @model_validator(mode="after")
    def unique_modifiers(self) -> Self:
        if len(set(self.modifiers)) != len(self.modifiers):
            raise ValueError("Duplicate modifier")
        return self


class CPT(Procedure):
    code_type: Literal["CPT"]
    code: str = Field(pattern=r"^(?:[0-9]{4}[0-9FTUM]|SYN-CPT-[0-9]{3})$")


class HCPCS(Procedure):
    code_type: Literal["HCPCS"]
    code: str = Field(pattern=r"^(?:[A-Z][0-9]{4}|SYN-HCPCS-[0-9]{3})$")


class ReviewedClaim(StrictModel):
    schema_version: SchemaVersion
    place_of_service: str = Field(pattern=r"^[0-9]{2}$")
    diagnoses: list[Diagnosis] = Field(max_length=100)
    procedures: list[Annotated[CPT | HCPCS, Field(discriminator="code_type")]] = Field(max_length=100)
    plan_auth_required: bool
    review_complete: bool
    has_medical_record: bool | None = None
    rates_complete: bool | None = None

    @model_validator(mode="after")
    def reviewed_items(self) -> Self:
        if not self.diagnoses and not self.procedures:
            raise ValueError("At least one reviewed code is required")
        return self


FEATURES = tuple(name for name in ReviewedClaim.model_fields if name != "schema_version")


class IssueSignal(StrictModel):
    issue_type: Issue
    severity: Literal["INFO", "WARNING", "ERROR"]


class CompatibilityPrediction(StrictModel):
    findings: list[IssueSignal] = Field(max_length=32)


class Finding(IssueSignal):
    explanation: str = Field(min_length=1, max_length=300)
    recommended_action: str = Field(min_length=1, max_length=300)


class ValidationResponse(StrictModel):
    schema_version: SchemaVersion
    model_version: ModelVersion
    findings: list[Finding] = Field(max_length=32)


class RiskPrediction(StrictModel):
    denial_probability: float = Field(ge=0, le=1)
    risk_level: Literal["LOW", "MEDIUM", "HIGH"]
    contributing_factors: list[Issue] = Field(max_length=8)

    @model_validator(mode="after")
    def unique_factors(self) -> Self:
        if len(set(self.contributing_factors)) != len(self.contributing_factors):
            raise ValueError("Duplicate contributing factor")
        return self


class RiskResponse(RiskPrediction):
    schema_version: SchemaVersion
    model_version: ModelVersion
    recommended_actions: list[Annotated[str, Field(min_length=1, max_length=300)]] = Field(max_length=8)


class Health(StrictModel):
    status: Literal["ok"]
    version: str


class ModelStatus(StrictModel):
    state: Literal["missing", "untrusted", "incompatible", "invalid", "loaded"]
    model_version: ModelVersion | None = None


class Readiness(StrictModel):
    ready: bool
    auth_configured: bool
    compatibility: ModelStatus
    denial_risk: ModelStatus


class ServiceError(StrictModel):
    code: Literal[
        "UNAUTHORIZED", "AUTH_NOT_CONFIGURED", "INVALID_REQUEST",
        "MODEL_NOT_READY", "INVALID_MODEL_RESPONSE", "INFERENCE_FAILED",
    ]
    message: str
