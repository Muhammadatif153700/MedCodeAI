"""Exercise a reviewed local release over loopback HTTP. No automatic pin discovery."""

import asyncio
import json
import shutil
import socket
from contextlib import asynccontextmanager
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory

import httpx
import uvicorn

from app.main import app, create_app
from app.models.registry import Manifest
from app.schemas import ReviewedClaim, RiskResponse, ValidationResponse
from training.evaluate import REPORT
from training.generate import DATA

ROUTES = ("/v1/validate", "/v1/denial-risk")


@asynccontextmanager
async def running(api):
    started = asyncio.Event()

    class Server(uvicorn.Server):
        async def startup(self, sockets=None):
            await super().startup(sockets=sockets)
            started.set()

    server = Server(uvicorn.Config(api, access_log=False, proxy_headers=False, log_level="warning"))
    with socket.socket() as sock:
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        sock.bind(("127.0.0.1", api.state.settings.port))
        port = sock.getsockname()[1]
        task = asyncio.create_task(server.serve(sockets=[sock]))
        try:
            await asyncio.wait_for(started.wait(), 10)
            async with httpx.AsyncClient(base_url=f"http://127.0.0.1:{port}", trust_env=False) as client:
                yield client
        finally:
            server.should_exit = True
            await asyncio.wait_for(task, 10)


def samples():
    line = {"code_type": "CPT", "code": "SYN-CPT-101", "units": 1, "modifiers": ["SM1"]}
    base = {
        "schema_version": "1.0", "place_of_service": "11", "diagnoses": ["SYN-ICD-101"],
        "procedures": [line], "plan_auth_required": False, "review_complete": True,
        "has_medical_record": True, "rates_complete": True,
    }
    return {
        "ordinary": base,
        "multiple": base | {"procedures": [line, line | {"code_type": "HCPCS", "code": "SYN-HCPCS-205"}]},
        "missing modifier": base | {"procedures": [line | {"code": "SYN-CPT-103", "modifiers": []}]},
        "unusual units": base | {"procedures": [line | {"units": 12}]},
        "duplicate": base | {"procedures": [line, line]},
        "authorization": base | {"plan_auth_required": True, "place_of_service": "22"},
        "missing record": base | {"has_medical_record": False},
        "missing rates": base | {"rates_complete": False},
        "unknown": base | {"rates_complete": None, "has_medical_record": None},
        "unseen": base | {"diagnoses": ["SYN-ICD-999"], "procedures": [line | {"code": "SYN-CPT-999"}]},
    }


async def verify():
    settings = app.state.settings
    if not settings.token or not settings.compatibility_pin or not settings.denial_risk_pin:
        raise SystemExit("Supply a temporary token and both approved pins.")
    raw = DATA.read_bytes()
    cases = samples()
    rows = [json.loads(line) for line in raw.splitlines()]
    held_out = [r for r in rows if r["split"] == "test"]
    for i in (0, 4, 8):
        cases[f"held-out {i}"] = held_out[i]["claim"]
    auth = {"Authorization": "Bearer " + settings.token.get_secret_value()}
    async with running(app) as http:
        for path in ("/health", "/ready"):
            result = await http.get(path)
            print(path, result.status_code, result.json())
            assert result.status_code == 200
        for kind in ("compatibility", "denial_risk"):
            meta = Manifest.model_validate_json((settings.model_dir / f"{kind}.json").read_bytes())
            assert meta.training.dataset_sha256 == sha256(raw).hexdigest()
            assert meta.training.evaluation_sha256 == sha256(REPORT.read_bytes()).hexdigest()
        for path in ROUTES:
            assert (await http.post(path, json=cases["ordinary"])).status_code == 401
            invalid = cases["ordinary"] | {"rawText": "forbidden"}
            response = await http.post(path, headers=auth, json=invalid)
            assert response.status_code == 422 and "forbidden" not in response.text
        print("Both endpoints: no auth 401, unexpected field 422")
        for name, claim in cases.items():
            reviewed = ReviewedClaim.model_validate(claim)
            a, b = [await http.post(path, headers=auth, json=claim) for path in ROUTES]
            assert a.status_code == b.status_code == 200
            check = ValidationResponse.model_validate(a.json())
            risk = RiskResponse.model_validate(b.json())
            print(name, reviewed.place_of_service, len(reviewed.procedures), "lines",
                  [finding.issue_type for finding in check.findings],
                  round(risk.denial_probability, 5), risk.risk_level, risk.contributing_factors)

    # The approved files remain untouched. Exercise both failure modes on a separate port.
    with TemporaryDirectory() as work:
        directory = Path(work)
        shutil.copyfile(settings.model_dir / "compatibility.json", directory / "compatibility.json")
        (directory / "compatibility.joblib").write_bytes(b"corrupt")
        broken = create_app(settings.model_copy(update={"model_dir": directory, "port": 0}))
        async with running(broken) as http:
            ready = await http.get("/ready")
            assert ready.status_code == 503
            assert ready.json()["compatibility"]["state"] == "untrusted"
            assert ready.json()["denial_risk"]["state"] == "missing"
            for path in ROUTES:
                response = await http.post(path, json=cases["ordinary"], headers=auth)
                assert response.status_code == 503 and response.json()["code"] == "MODEL_NOT_READY"
    print("Corrupt and missing models blocked with 503. Both servers shut down.")


if __name__ == "__main__":
    asyncio.run(verify())
