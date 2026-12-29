"""Package or unpack the approved Render model secret without deserializing Joblib."""

import base64
import json
import os
import sys
from hashlib import sha256
from pathlib import Path
from tempfile import mkdtemp

PINS = {
    "compatibility": "75bd3edddfff203874ca9c71d63ba5021b7240bfca9676e66294a2925871db0b",
    "denial_risk": "7cc56c5e143cd93a306e00d7cfa97cc3945139c3b551506a4bf410d2beceabb8",
}
NAMES = {f"{kind}.{suffix}" for kind in PINS for suffix in ("json", "joblib")}


def verify(files):
    if files.keys() != NAMES:
        raise ValueError("Expected exactly the four approved model files")
    for kind, pin in PINS.items():
        manifest = files[f"{kind}.json"]
        if sha256(manifest).hexdigest() != pin:
            raise ValueError(f"Unapproved {kind} manifest")
        if sha256(files[f"{kind}.joblib"]).hexdigest() != json.loads(manifest)["artifact_sha256"]:
            raise ValueError(f"Unapproved {kind} artifact")


def pack(destination):
    directory = Path(__file__).resolve().with_name("artifacts")
    files = {name: (directory / name).read_bytes() for name in sorted(NAMES)}
    verify(files)
    destination.write_text(
        json.dumps({name: base64.b64encode(data).decode("ascii") for name, data in files.items()}),
        encoding="utf-8",
    )


def serve():
    secret = Path("/etc/secrets/medcodeai-models.json")
    with secret.open("rb") as file:
        raw = file.read(64 * 1024 + 1)
    if len(raw) > 64 * 1024:
        raise ValueError("Model secret exceeds the expected size")
    files = {name: base64.b64decode(data, validate=True) for name, data in json.loads(raw).items()}
    verify(files)
    directory = Path(mkdtemp(prefix="medcodeai-models-"))
    for name, data in files.items():
        (directory / name).write_bytes(data)
    os.environ.update(
        ML_MODEL_DIR=str(directory),
        ML_SERVICE_HOST="0.0.0.0",
        ML_SERVICE_PORT=os.environ.get("PORT", "10000"),
        ML_COMPATIBILITY_MANIFEST_SHA256=PINS["compatibility"],
        ML_DENIAL_RISK_MANIFEST_SHA256=PINS["denial_risk"],
        ML_ENABLE_DOCS="false",
    )
    if not os.environ.get("ML_SERVICE_TOKEN"):
        raise ValueError("ML_SERVICE_TOKEN is required")
    os.execv(sys.executable, [sys.executable, "-m", "app.main"])


if __name__ == "__main__":
    try:
        if len(sys.argv) == 3 and sys.argv[1] == "pack":
            pack(Path(sys.argv[2]))
            print("Verified and packaged four approved model files.")
        elif len(sys.argv) == 1:
            serve()
        else:
            raise SystemExit("Usage: render_models.py [pack OUTPUT_PATH]")
    except (OSError, ValueError, TypeError, AttributeError, KeyError):
        raise SystemExit("Could not provision the approved models. Check the secret file and token.") from None
