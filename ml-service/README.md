# MedCodeAI inference service

Independent FastAPI foundation for reviewed claim compatibility and denial-risk inference. No trained models, training datasets, database clients or external AI calls are included. The existing Express application is unchanged. Read the [v1 HTTP contract and integration plan](../docs/ml-service-contract.md) for request and response examples.

## Windows PowerShell setup

Use native Windows x64 CPython 3.14 (tested: 3.14.7). From the repository root:

```powershell
Set-Location .\ml-service
py -0p
py -3.14 -m venv .venv
$python = '.\.venv\Scripts\python.exe'
& $python -m pip install --only-binary=:all: -r requirements.txt
& $python -m pip check
& $python -m pytest -q
```

For an existing environment, skip creation and reuse its interpreter. Activation and global Python package changes are unnecessary. `requirements.txt` pins the tested runtime, test and transitive dependencies.

## Start locally

Run from `ml-service` in PowerShell. This example creates a temporary token in the shell environment without printing it. For future Express integration, inject the same dedicated token privately into both processes.

```powershell
$python = '.\.venv\Scripts\python.exe'
$env:ML_SERVICE_TOKEN = (& $python -c "import secrets; print(secrets.token_urlsafe(48))")
& $python -m app.main
```

Stop with Ctrl+C. Remove the temporary environment setting with `Remove-Item Env:ML_SERVICE_TOKEN`. The service reads process environment variables at launch. `.env.example` is a reference; `.env` files are not loaded automatically.

| Setting | Default / behavior |
| --- | --- |
| `ML_SERVICE_HOST` | `127.0.0.1`; use a loopback IP for development |
| `ML_SERVICE_PORT` | `8000` (1–65535) |
| `ML_MODEL_DIR` | `artifacts`, relative to this service or an absolute local path |
| `ML_SERVICE_TOKEN` | No default. Missing disables inference. Use 32–512 printable ASCII characters without spaces, generated randomly. |
| `ML_LOG_LEVEL` | `info`; also `debug`, `warning`, `error`, `critical` |
| `ML_COMPATIBILITY_MANIFEST_SHA256`, `ML_DENIAL_RISK_MANIFEST_SHA256` | Unset; required independently to trust the corresponding future model |

The built-in launcher disables access logging and proxy headers. Do not put tokens in URLs or log request bodies. Keep this internal service off public networks.

## Verify

In a second PowerShell window:

```powershell
curl.exe -i http://127.0.0.1:8000/health
curl.exe -i http://127.0.0.1:8000/ready
Start-Process 'http://127.0.0.1:8000/docs'
```

`/health` should return 200. `/ready` should return **503** with both model states `missing` on a new checkout. OpenAPI JSON is at `/openapi.json`. Authenticated, valid requests to `/v1/validate` and `/v1/denial-risk` return `503 MODEL_NOT_READY` until their respective models are trusted and loaded. Tests inject doubles only inside Pytest.

## Future workflow

1. Agree on pre-submission features and labels. Prepare an approved, reproducible academic dataset using the [data guidance](data/README.md).
2. Train a Logistic Regression baseline and compare Random Forest with grouped holdouts, preprocessing fitted only on training data, per-label evaluation and calibration checks. Record limitations in [reports](reports/README.md).
3. Review and export predictors, including thresholds, following the [artifact trust procedure](artifacts/README.md). Restart and verify each slot independently.
4. Integrate Express separately. The old `{text}` client is incompatible with v1. Preserve deterministic failures, show a visible UC-20 rule-only mode during outages and preserve validated runs if UC-21 risk inference fails.
