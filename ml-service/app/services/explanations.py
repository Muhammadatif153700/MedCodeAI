"""Reviewed advisory text, selected only for signals returned by a model."""

from app.schemas import Issue

GUIDANCE: dict[Issue, tuple[str, str]] = {
    "CODE_COMPATIBILITY": (
        "The diagnosis and service combination warrants review.",
        "Check the reviewed codes against the documentation and applicable policy.",
    ),
    "MISSING_MODIFIER": (
        "A service may need a documented modifier.",
        "Check modifier requirements and the supporting record before editing.",
    ),
    "MODIFIER_COMBINATION": (
        "The modifier combination may be inconsistent.",
        "Verify approved modifiers against each service and applicable edits.",
    ),
    "UNUSUAL_UNITS": (
        "The number of units is unusual for the reviewed services.",
        "Compare the billed units with the service definition and record.",
    ),
    "DUPLICATE_SERVICE": (
        "Services may overlap.",
        "Review repeated lines and documentation of distinct services.",
    ),
    "AUTHORIZATION": (
        "Authorization requirements may affect this claim.",
        "Confirm the plan requirements and any authorization evidence.",
    ),
    "DOCUMENTATION": (
        "Documentation or coding review may be incomplete.",
        "Review the record and outstanding coding decisions.",
    ),
    "RATE_COVERAGE": (
        "The reimbursement reference may be incomplete.",
        "Check applicable rates, service date and geography.",
    ),
}
