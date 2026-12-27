import os
from pathlib import Path
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, IPvAnyAddress, SecretStr, field_validator

ROOT = Path(__file__).resolve().parents[1]
Digest = Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]


class Settings(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, hide_input_in_errors=True, validate_default=True)

    host: IPvAnyAddress = "127.0.0.1"
    port: int = Field(default=8000, ge=1, le=65535)
    model_dir: Path = ROOT / "artifacts"
    token: SecretStr | None = None
    log_level: Literal["debug", "info", "warning", "error", "critical"] = "info"
    enable_docs: bool = True
    compatibility_pin: Digest | None = None
    denial_risk_pin: Digest | None = None

    @field_validator("token")
    @classmethod
    def check_token(cls, value: SecretStr | None) -> SecretStr | None:
        if value is not None:
            token = value.get_secret_value()
            if not (32 <= len(token) <= 512 and token.isascii() and token.isprintable()
                    and " " not in token):
                raise ValueError("Use a long, printable service token without spaces")
        return value

    @field_validator("model_dir")
    @classmethod
    def local_directory(cls, path: Path) -> Path:
        if str(path).startswith(("\\\\", "//")) or ".." in path.parts:
            raise ValueError("Use a local artifact directory")
        return path if path.is_absolute() else ROOT / path

    @classmethod
    def from_env(cls) -> "Settings":
        names = {
            "host": "ML_SERVICE_HOST",
            "port": "ML_SERVICE_PORT",
            "model_dir": "ML_MODEL_DIR",
            "token": "ML_SERVICE_TOKEN",
            "log_level": "ML_LOG_LEVEL",
            "enable_docs": "ML_ENABLE_DOCS",
            "compatibility_pin": "ML_COMPATIBILITY_MANIFEST_SHA256",
            "denial_risk_pin": "ML_DENIAL_RISK_MANIFEST_SHA256",
        }
        return cls.model_validate({
            field: os.environ[name] for field, name in names.items() if os.environ.get(name)
        })
