# Phase 6C Part 4 — Express and FastAPI

**Update:** [Part 5](phase6c-postgresql-ml.md) records the approved migration and 36-identifier catalog import on `medcodeai_test`. The pre-migration instructions and missing-code comparison below describe the Part 4 baseline.

Use synthetic encounters only. See the [public workflow and internal contract](ml-service-contract.md) and [model limitations](../ml-service/MODEL_CARD.md). The live HTTP check uses the actual local predictors and an in-memory Prisma substitute. It needs neither a running database nor a migration.

## Windows PowerShell: start FastAPI and share a temporary credential

From the repository root with the existing Python environment and the reviewed Part 3 release:

```powershell
$root = (Get-Location).Path
$ml = Join-Path $root 'ml-service'
$py = Join-Path $ml '.venv\Scripts\python.exe'
$env:ML_SERVICE_HOST = '127.0.0.1'
$env:ML_SERVICE_PORT = '8000'
$env:ML_MODEL_DIR = Join-Path $ml 'artifacts'
$env:ML_COMPATIBILITY_MANIFEST_SHA256 = '2884c9aa0b57a127cc16f46df0f574043cb6f9f4fe24d59abb2b94492a245107'
$env:ML_DENIAL_RISK_MANIFEST_SHA256 = '0b8d9b8ee601f991cf7956d51d63dfc515c64cc7d37d51bc75e382c1c2c090fb'
$env:ML_SERVICE_TOKEN = (& $py -c "import secrets; print(secrets.token_urlsafe(48))")
if ($LASTEXITCODE -or !$env:ML_SERVICE_TOKEN) { throw 'Temporary token generation failed' }
$env:ML_API_URL = 'http://127.0.0.1:8000'
$env:ML_API_TIMEOUT_MS = '10000'
Start-Process -FilePath $py -WorkingDirectory $ml -ArgumentList '-m','app.main'
Set-Location (Join-Path $root 'backend')
```

Wait for Uvicorn to report startup in the new console. Keep this original shell for Node. Both processes inherit the same random token; never paste it into chat, a URL, client-side code or a tracked file. A different local build requires separately approved hashes from its trusted training run. [Setup and approval](../ml-service/README.md).

`ML_API_URL` accepts a loopback HTTP or HTTPS origin; a legacy `/predict` suffix is accepted and replaced. Express sends only the two `/v1` requests, with a 500–60000 ms per-request timeout, redirects and proxies disabled. Never use the public user's JWT as the internal token. Keep FastAPI private. Readiness checks are for diagnostics: one missing model must not disable the other.

## Verify without database access

```powershell
Invoke-RestMethod "$env:ML_API_URL/ready"
node .\scripts\ml-http-smoke.js online
node .\scripts\ml-http-smoke.js unauthorized
```

The smoke script starts a temporary loopback Express server for each check and shuts it down. Its synthetic scenario matches held-out row 4. The `unauthorized` process changes only its own service token. To verify the outage path, stop FastAPI with Ctrl+C in its console and run:

```powershell
node .\scripts\ml-http-smoke.js offline
```

The `risk-missing` mode requires a separate Uvicorn launch with a **temporary** model directory containing only the approved compatibility manifest and binary. Keep both original pins. Never remove or edit the trusted artifacts.

### Observed HTTP behavior

| FastAPI condition | Express status | Compatibility | Risk |
| --- | --- | --- | --- |
| Both loaded, `/ready` 200 | 200 | `RULES_AND_ML`, `MODIFIER_COMBINATION` | 0.14730734182574193, MEDIUM; review modifier combination |
| Wrong service credential | 200 | `RULE_ONLY`, `AUTH_FAILED` | `UNAVAILABLE`, `AUTH_FAILED` |
| Risk files absent, `/ready` 503 | 200 | `RULES_AND_ML`, `MODIFIER_COMBINATION` | `UNAVAILABLE`, `MODEL_NOT_READY` |
| Server stopped | 200 | `RULE_ONLY`, `SERVICE_UNAVAILABLE` | `UNAVAILABLE`, `SERVICE_UNAVAILABLE` |

Each scenario retained deterministic validation and required human review. No database-backed persistence was exercised.

## Database-backed Express startup — after separate approval only

Review `20261223010000_validation_ml_evidence` first. It adds nullable `validation_runs.ml_evidence` JSONB. Existing migrations, ledger entries and snapshots remain untouched. The schema guard calls the three-migration state `PRE_ML`. **Do not run the write commands until authorized** for the isolated `medcodeai_test` target. Use `backend/.env.test` with its existing explicit endpoint allowlist and test credentials.

```powershell
# From backend, only after approval for migration and integration-test writes:
npm.cmd run test:db:verify
if ($LASTEXITCODE) { throw 'Guard failed' }
npm.cmd run test:db:migrate:deploy
if ($LASTEXITCODE) { throw 'Migration failed' }
npm.cmd run prisma:generate
if ($LASTEXITCODE) { throw 'Client generation failed' }
npm.cmd run test:db:integrity
if ($LASTEXITCODE) { throw 'Schema verification failed' }
npm.cmd run test:integration
```

With FastAPI running, in the original PowerShell session from the first block, start Express using only guarded database settings. The guard supplies `NODE_ENV=test` and disables the worker. Use a private development host; test mode disables rate limiting.

```powershell
node -e "require('./src/config/testDbGuard').loadAndVerifyTestEnv(); require('./src/server')"
```

Authenticate normally to Express and send `POST /api/v1/validation/process-encounter` with the reviewed synthetic encounter ID. That request writes validation evidence. Inspect `warnings`, `reviewRequired`, `mlSuggestions` and `mlDenialRisk` before any explicit human acknowledgment. Stop both consoles with Ctrl+C, then `Remove-Item Env:ML_SERVICE_TOKEN`.

## Read-only medical reference comparison

The existing test guard verified `backend/.env.test` and the database reported `current_database() = medcodeai_test` and `transaction_read_only = on`. Compared only catalog code columns with distinct identifiers and modifier arrays from the 44 `backend/data/kan5/cases.jsonl` rows.

| Family | Existing catalog size | Matches | Missing identifiers |
| --- | ---: | ---: | --- |
| ICD-10 | 5 | 0/21 | D50.9, E03.9, E11.42, E11.9, E55.9, E66.9, E78.2, G43.009, I10, J02.9, J06.9, J20.9, J45.909, K21.9, M17.11, N18.32, N30.00, R05.9, R30.0, R42, R50.9 |
| CPT | 5 | 0/9 | 36415, 71046, 73562, 73610, 80061, 83036, 84443, 85025, 93000 |
| HCPCS | 3 | 0/4 | E0100, E0135, E0143, K0001 |
| Modifier | 3 | 0/2 | LT, RT |

`backend/scripts/kan5-db-smoke.js` is a write-enabled local-only script for another database. It was inspected without executing it. It combines `train-01` (I10), `train-17` (73562 + RT) and `train-15` (E0135), using per-library upserts with empty updates. For a separate approved demo, reuse just those four identifiers and reviewed synthetic descriptions in a guarded, idempotent fixture. Preserve all existing rows, preview missing entries first and track only new fixture rows. Do not repoint the smoke script, seed full reference libraries or invent payer rates. The existing synthetic models have no learned semantics for these unseen codes.
