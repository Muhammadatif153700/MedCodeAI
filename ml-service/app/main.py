import uvicorn
from fastapi import Depends, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from app import __version__
from app.config import Settings
from app.dependencies import ERRORS, Failure, authenticate
from app.models.registry import ModelRegistry
from app.routes import health, risk, validation
from app.schemas import ServiceError


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings.from_env()
    api = FastAPI(
        title="MedCodeAI Inference", version=__version__, redoc_url=None,
        docs_url="/docs" if settings.enable_docs else None,
        openapi_url="/openapi.json" if settings.enable_docs else None,
    )
    api.state.settings = settings
    api.state.registry = ModelRegistry(api.state.settings)

    @api.exception_handler(Failure)
    async def controlled_error(_: Request, exc: Failure) -> JSONResponse:
        headers = {"WWW-Authenticate": "Bearer"} if exc.status == 401 else {}
        return JSONResponse(exc.error.model_dump(), status_code=exc.status, headers=headers)

    @api.exception_handler(RequestValidationError)
    async def invalid_request(_: Request, exc: RequestValidationError) -> JSONResponse:
        # FastAPI's default validation detail can echo private fields and values.
        error = ServiceError(code="INVALID_REQUEST", message="Invalid inference request.")
        return JSONResponse(error.model_dump(), status_code=422)

    api.include_router(health.router)
    for router in (validation.router, risk.router):
        api.include_router(router, prefix="/v1", dependencies=[Depends(authenticate)], responses=ERRORS)
    return api


app = create_app()

if __name__ == "__main__":
    config = app.state.settings
    uvicorn.run(
        app, host=str(config.host), port=config.port, log_level=config.log_level,
        access_log=False, proxy_headers=False, workers=1,
    )
