# MedCodeAI inference service

Independent FastAPI service for an **academic synthetic simulation** of claim compatibility and denial risk. The [model card](MODEL_CARD.md) describes the trained models and limitations. The repository includes source and [aggregate evaluation evidence](reports/evaluation.md); datasets and binaries stay local. Python uses no database or external AI provider. See the [v1 HTTP contract and Express integration plan](../docs/ml-service-contract.md).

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

## Generate, train and evaluate

Run from `ml-service` in the pinned environment. Skip this block to use the already trained local release. A rebuild replaces the local data, evaluation and artifacts. Keep the training output for independent approval.

```powershell
$python = '.\.venv\Scripts\python.exe'
& $python -m training.generate
if ($LASTEXITCODE) { throw 'Generation failed' }
& $python -m training.train
if ($LASTEXITCODE) { throw 'Training or evaluation failed' }
& $python -m training.evaluate
```

`generate` creates 10,000 [simulated scenarios](data/README.md). `train` verifies exact reproduction and split independence, fits both tasks, selects by validation performance, evaluates frozen winners on held-out families, then writes `reports/evaluation.json`, `reports/evaluation.md` and four files in `artifacts/`. `evaluate` displays that report without rescoring. Timings vary; the report digest is part of each manifest, so a new build requires new pins. The seed, examples and split membership are deterministic.

## Approve the local release and verify by HTTP

Review the training code, metrics and locally produced files before approving. Joblib can execute code. Use **only** manifest SHA-256 values captured from the trusted training run. Never approve a download or accept a hash solely because it is beside a file. See the [trust procedure](artifacts/README.md).

For the original Part 3 build only, the independently recorded manifest hashes are:

```powershell
$env:ML_COMPATIBILITY_MANIFEST_SHA256 = 'd089923d7437d388a62992d66c5f02439ac155a9782e49d48297d6d2c403196f'
$env:ML_DENIAL_RISK_MANIFEST_SHA256 = '8f95883b0707ad2a48d9c3195f03aafe252d547834894bd9e113186831280dfc'
```

For a new build, use these commands **instead** and paste the corresponding trusted `training.train` output:

```powershell
$env:ML_COMPATIBILITY_MANIFEST_SHA256 = Read-Host 'Approved compatibility manifest SHA-256'
$env:ML_DENIAL_RISK_MANIFEST_SHA256 = Read-Host 'Approved denial_risk manifest SHA-256'
```

In the same shell, verify the pins, create a temporary service credential without displaying it, and run the live HTTP checks. Use an unoccupied loopback port. This command starts and stops its own Uvicorn servers, including an isolated missing/corrupt-artifact check. It requires the matching generated dataset and evaluation report.

```powershell
$python = '.\.venv\Scripts\python.exe'
$env:ML_SERVICE_HOST = '127.0.0.1'
$env:ML_SERVICE_PORT = '8000'
$env:ML_MODEL_DIR = (Resolve-Path .\artifacts).Path
if ((Get-FileHash .\artifacts\compatibility.json).Hash -ne $env:ML_COMPATIBILITY_MANIFEST_SHA256) { throw 'Compatibility manifest mismatch' }
if ((Get-FileHash .\artifacts\denial_risk.json).Hash -ne $env:ML_DENIAL_RISK_MANIFEST_SHA256) { throw 'Risk manifest mismatch' }
$env:ML_SERVICE_TOKEN = (& $python -c "import secrets; print(secrets.token_urlsafe(48))")
& $python -m training.verify
if ($LASTEXITCODE) { throw 'HTTP verification failed' }
```

## Start locally for later Express integration

Keep the approved process settings from the previous block. For a future Express client, inject the same dedicated token privately into both processes. Do not share the model pins or artifact directory with the browser.

```powershell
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
| `ML_COMPATIBILITY_MANIFEST_SHA256`, `ML_DENIAL_RISK_MANIFEST_SHA256` | Unset; required independently to trust the corresponding model |

The built-in launcher disables access logging and proxy headers. Do not put tokens in URLs or log request bodies. Keep this internal service off public networks.

## Manual endpoint checks

In a second PowerShell window with the same securely injected service token (or use `training.verify` above for one-shell testing):

```powershell
curl.exe -i http://127.0.0.1:8000/health
curl.exe -i http://127.0.0.1:8000/ready
Start-Process 'http://127.0.0.1:8000/docs'
$headers = @{Authorization = "Bearer $env:ML_SERVICE_TOKEN"}
$body = @{
  schema_version='1.0'; place_of_service='11'; diagnoses=@('SYN-ICD-101')
  procedures=@(@{code_type='CPT'; code='SYN-CPT-103'; units=1; modifiers=@()})
  plan_auth_required=$false; review_complete=$true
  has_medical_record=$true; rates_complete=$true
} | ConvertTo-Json -Depth 5
foreach ($path in 'validate','denial-risk') {
  Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:8000/v1/$path" -Headers $headers -ContentType 'application/json' -Body $body
}
```

`/health` should return 200. `/ready` returns 200 with both trusted predictors and authentication configured, or 503 on a fresh checkout. OpenAPI JSON is at `/openapi.json`. Valid authenticated requests return `503 MODEL_NOT_READY` if their own slot is unavailable. Express still uses `{text}` and cannot consume this structured contract by changing its URL alone. Preserve mandatory validation failures, UC-20 visible rule-only mode and UC-21 independent risk failure handling during future integration.
