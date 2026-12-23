from fastapi import APIRouter, Request, Response

from app import __version__
from app.dependencies import Registry
from app.schemas import Health, Readiness

router = APIRouter()


@router.get("/health")
def health() -> Health:
    return Health(status="ok", version=__version__)


@router.get("/ready", responses={503: {"model": Readiness}})
def ready(request: Request, response: Response, registry: Registry) -> Readiness:
    compatibility = registry.get("compatibility").status
    risk = registry.get("denial_risk").status
    configured = request.app.state.settings.token is not None
    available = configured and compatibility.state == risk.state == "loaded"
    if not available:
        response.status_code = 503
    return Readiness(
        ready=available, auth_configured=configured, compatibility=compatibility, denial_risk=risk
    )
