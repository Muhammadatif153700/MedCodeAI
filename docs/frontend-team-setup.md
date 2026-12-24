# Start the MedCodeAI backend on Windows

Use synthetic records on your own development database. [API contract and team handoffs](frontend-api-contract.md) · [ML service](../ml-service/README.md) · [Guarded demonstrations](phase6d-live.md).

| Goal | Required |
|---|---|
| Install, inspect routes, run mocked tests | Git, Windows PowerShell 5.1 or PowerShell 7, Node.js 24.x and npm 11+ |
| Auth, CRUD, dashboard, references, records, reports and claims UI | Above plus personal Neon database, JWT configuration and approved users. Billing actions require eligible data |
| Compatibility and denial-risk predictions | Add Windows x64 CPython 3.14 with `py` launcher, pinned dependencies and two approved local models |
| Live coding and assisted chat | Add private Groq settings and quota. Python is independent |

Tested toolchain: Node 24.19.0, npm 11.17.0, CPython 3.14.7. Use a fresh PowerShell window. Never set server secrets in frontend environment variables or source control.

## 1. Clone and install

After the feature branch is published, use these commands. After merge substitute `dev` for the branch in the clone command. Create your own topic branch; choose a unique name for your ticket.

```powershell
git clone --branch feature/final-backend-integration https://github.com/Muhammadatif153700/MedCodeAI.git
Set-Location MedCodeAI
git switch -c feature/kan-63-ui
.\scripts\setup-backend.ps1
```

For an existing checkout with a clean working tree, use `git fetch origin`, then `git switch -c feature/kan-63-ui origin/feature/final-backend-integration` instead of cloning. If local policy blocks scripts, review the file and use `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup-backend.ps1` for this process only.

`backend/src` contains Express, `backend/prisma` the schema, migration history and seed, `backend/tests` the regressions, `ml-service` the independent Python service and training pipeline, `scripts` setup tools, `docs` contracts and `postman` example requests. Commands below run from the repository root.

Setup runs `npm.cmd --prefix backend ci`, validates the Prisma schema, generates Prisma Client and copies missing private templates. It leaves existing private files in place. An incomplete-configuration warning is expected on a fresh clone. `-CheckOnly` skips installs, template creation and client generation; it fails on missing configuration. Neither mode connects to a database. To run the mocked suite alone:

```powershell
npm.cmd --prefix backend test -- --silent
```

## 2. Configure your personal Neon branch

In the team's approved **development** Neon project, create a branch with a unique personal name from a synthetic-only baseline, or use a new empty development project. Use a dedicated role and database on that branch. Check the selected project, branch and database in Neon before copying the **pooled** and **direct** connection strings into `backend/.env`. Do not use a production snapshot, another developer's branch, `ali_dev`, `medcodeai_test` or an upgrade test database. Treat the private files as secrets:

```powershell
git check-ignore -v backend/.env backend/.env.groq ml-service/.env
git ls-files -- backend/.env backend/.env.groq ml-service/.env
```

Expect three ignore matches and no tracked paths. Stop if that differs. Edit files locally. Do not paste credentials into shell commands, screenshots, tickets or commits.

| `backend/.env` key | Purpose |
|---|---|
| `NODE_ENV`, `PORT` | `development`, `5000` by default |
| `DEV_NEON_ENDPOINT` | Personal `ep-...` endpoint ID, excluding `-pooler` and the domain. Verify it independently against the console |
| `DATABASE_URL`, `DIRECT_URL` | Pooled host with `-pooler` for Express, direct host for Prisma migrations. Same database and endpoint; require `sslmode=require`, public schema. Keep URL-encoded credentials |
| `JWT_SECRET` | Unique random private secret ≥32 characters from a password manager. Keep separate from provider and ML credentials |
| `JWT_EXPIRES_IN`, `JWT_ISSUER`, `JWT_AUDIENCE` | Defaults `1h`, `medcodeai-api`, `medcodeai-client` |
| `CORS_ORIGINS` | Comma-separated exact UI origins, e.g. `http://localhost:3000,http://localhost:5173,http://127.0.0.1:5173`. Include scheme and port, no path or trailing slash |
| `AUTH_RATE_LIMIT_WINDOW_MS`, `AUTH_RATE_LIMIT_MAX` | Login/registration limits; defaults 900000 ms and 20 |
| `MEDICAL_UPLOAD_DIR` | Optional private local directory; default `backend/storage/medical-records`. Files are local to the server |
| `CHAT_RATE_LIMIT_MAX`, `CHAT_LLM_TIMEOUT_MS`, `ML_API_TIMEOUT_MS` | Chat writes per minute (20), chat deadline (30000 ms), each ML request deadline (10000 ms) |
| `CLAIM_WORKER_ENABLED`, `CLAIM_WORKER_USER_ID`, `CLAIM_WORKER_INTERVAL_MS` | Separate mock-payer worker. Team launcher keeps it off. Use explicit claim polling |

Run `.\scripts\setup-backend.ps1 -CheckOnly`. This verifies configuration and matching targets locally. It cannot prove ownership or connectivity. Prisma CLI and seed read the ordinary environment independently. Stop if shell variables could override your file:

```powershell
if ($env:DATABASE_URL -or $env:DIRECT_URL -or $env:NODE_ENV -or $env:CONFIRM_DEV_SEED) { throw 'Use a fresh shell without database or seed overrides' }
node backend/scripts/start-dev.js --check
if ($LASTEXITCODE) { throw 'Check personal development settings' }
npm.cmd --prefix backend run prisma:migrate:status
```

### Provision only a new or behind personal database

Read status first. Pending migrations can return a nonzero status. If only the repository's known migrations are pending and you verified the target, apply those committed files once. Stop on failed migrations, drift, an unknown schema or a connection error. Avoid reset, `db push` and creating migrations for frontend work.

```powershell
npm.cmd --prefix backend run prisma:migrate:deploy
if ($LASTEXITCODE) { throw 'Migration failed; stop here' }
npm.cmd --prefix backend run prisma:migrate:status
npm.cmd --prefix backend run db:verify -- --full
```

Expect four migrations and 27 application tables. Skip deployment when current. To populate a fresh personal database, set `SEED_TARGET_BRANCH` to your branch name, `SEED_APPROVED_ENDPOINTS` to only its endpoint ID and `CONFIRM_DEV_SEED=true` in `backend/.env`. Set distinct private `SEED_ADMIN_PASSWORD`, `SEED_STAFF_PASSWORD` and `SEED_PENDING_PASSWORD` (at least eight characters each). Run `npm.cmd --prefix backend run db:seed` once after checking your target. Clear the confirmation immediately. Existing users keep their original passwords. Skip seeding a prepared database.

The seed provides synthetic placeholder codes, payers, plans and workflow fixtures. Seeded analysis rows are display fixtures; upload a new synthetic file to test download or analysis. To exercise live coding on a personal branch, an ADMIN can add missing demo identifiers using `POST /payers/icd10`, `/payers/cpt`, `/payers/hcpcs` and `/payers/modifiers` with `{code,description}` and clearly synthetic descriptions. Check for existing codes first. To list the reviewed identifiers offline in that order:

```powershell
node -e "console.log(require('./backend/scripts/phase6c-catalog').identifiers(require('fs').readFileSync('backend/data/kan5/cases.jsonl','utf8')))"
```

The guarded `phase6c-catalog.js --apply` targets a specific shared test database and is **out of scope for team setup**. Keep test launchers, `.env.test` and `test:integration` separate. No bulk catalog or seed command runs during installation or startup.

## 3. Start Express and sign in

```powershell
node backend/scripts/start-dev.js
```

Wait for `Ready`. From another terminal:

```powershell
$api = 'http://127.0.0.1:5000/api/v1'
Invoke-RestMethod "$api/health"
Invoke-RestMethod "$api/health/db"
```

Use `$api` as the UI base URL. Login via `POST /auth/login` with JSON `{email,password}` and read `data.token` and `data.user.role`. Use `Authorization: Bearer <token>` on protected requests. Keep tokens in memory, clear on logout/401 and sign in again after a password change. Registering creates a pending account requiring admin approval and role assignment. The synthetic seed provides:

| Login | Role and typical work |
|---|---|
| `admin.demo@medcodeai.local` | ADMIN: user approval, references, audits, coding, review, acknowledgment |
| `coder1.demo@medcodeai.local` | CODER: core entities, upload, analysis, validation, reports |
| `reviewer1.demo@medcodeai.local` | REVIEWER: view records, decide suggestions/modifiers, read reports |
| `billing1.demo@medcodeai.local` | BILLING_SPECIALIST: validation acknowledgment, reimbursement, claims, follow-up, PDF |

Admin uses the admin password; approved staff use the staff password. All four can access chat and dashboard. See the [role matrix by operation](frontend-api-contract.md). Use Enter to close Express and any managed Python service.

## 4. Optional AI services

**Local FastAPI:** run `.\scripts\setup-backend.ps1 -WithML` to create or reuse `ml-service/.venv`, install the pinned wheels and check installed versions. If both trained models are absent and you explicitly intend to build them locally, use the following instead:

```powershell
.\scripts\setup-backend.ps1 -ReproduceModels
```

This runs the existing `training.generate`, `training.train` and `training.evaluate` pipeline inside an isolated build under `.venv`. It copies only the four new release files to `ml-service/artifacts`, preserves existing releases and stops on partial releases. Keep the build directory's evaluation reports and independently captured training output for review. No pins are approved automatically.

Review the training source, provenance, metrics and original training output using the [trust procedure](../ml-service/artifacts/README.md). Joblib loading can execute code. Never trust a downloaded model or a hash supplied beside it. In `ml-service/.env` set `ML_COMPATIBILITY_MANIFEST_SHA256` and `ML_DENIAL_RISK_MANIFEST_SHA256` to the approved lowercase manifest hashes from that exact run. New builds require new approval. Then:

```powershell
.\scripts\setup-backend.ps1 -WithML -CheckOnly
node backend/scripts/start-dev.js --ml
# In a second PowerShell window:
Invoke-RestMethod http://127.0.0.1:8000/ready
```

The launcher verifies both pins and artifact digests before starting FastAPI on loopback. It generates a temporary `ML_SERVICE_TOKEN` shared only by Express and Python and sets `ML_API_URL` to `http://127.0.0.1:8000`. Leave static tokens blank. Never call inference directly from the browser. Without `--ml`, validation uses deterministic checks, `RULE_ONLY` and explicit `UNAVAILABLE` evidence. Human review and all mandatory gates still apply.

**Groq:** edit only the ignored `backend/.env.groq`. Set `MEDCODE_LLM_PROVIDER=openai`, `MEDCODE_LLM_URL=https://api.groq.com/openai/v1/chat/completions`, `MEDCODE_LLM_MODEL=openai/gpt-oss-120b` and your own `MEDCODE_LLM_API_KEY`. The launcher loads these only with `--groq`. Choose one command:

```powershell
node backend/scripts/start-dev.js --groq
node backend/scripts/start-dev.js --ml --groq
```

Requests consume provider quota. Only send synthetic notes. Without Groq the coding endpoint returns `503 LLM_NOT_CONFIGURED`; chat can return a local clarification or a persisted retryable fallback. Do not render a missing prediction as zero risk. The [live results](phase6d-live.md) include the observed benchmark limitations.

## Troubleshooting

| Symptom | Check |
|---|---|
| npm/Prisma file lock | Stop local Node processes using this checkout before `npm ci`. Use Node 24, `npm.cmd`, and the committed lockfile |
| Missing wheels or `py` | Install native x64 Python 3.14 with launcher, check `py -0p`; CRUD needs no Python |
| Missing configuration | Fill only your ignored files. `-CheckOnly` lists missing keys. Check URL pair, approved personal endpoint and JWT length |
| P1001, P2024 or 503 database health | Check Neon compute, network, TLS and pooled/direct selection. On a cold branch consider `connect_timeout=55` and `pool_timeout=65` in both private URLs. Retry startup after wake-up |
| CORS or port conflict | Match the UI origin exactly, restart Express after changes, free port 8000 or change Express `PORT` and the UI base together |
| 401/403 | Reauthenticate, verify approval, activity and current role; the admin role cannot submit claims |
| 409 stale evidence | Refresh the encounter and latest review; validate again after edits, then request a fresh claim preview |
| 429 or unavailable AI | Respect cooldown, verify local pins and `/ready`, or omit the optional flags for ordinary development |
