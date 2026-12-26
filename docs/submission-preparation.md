# Deliverables 3 and 4 — submission preparation

This is a release manifest and an approval checkpoint, not a submission. No archive was created. The application is ready for its documented synthetic demonstration. A backend-only submission must include the Express API and FastAPI source. The integrated submission adds Next.js. Assessors need either the separately approved v2 artifacts or the documented reproduction process to run live inference.

## Closure of the 21 Phase 12 entries

The first column preserves each originally open entry individually. Categories: **A** mandatory functionality gap; **B** verification or source-evidence gap; **C** deployment requirement; **D** documented academic or production limitation. The status in the last column is the Phase 13 disposition.

| Entry | Category | Final disposition |
|---|---|---|
| D1-PROPOSAL | B | **NOT VERIFIED.** Need the exact originally submitted **MedCodeAI Deliverable 1 Project Proposal (CS-301L Full Stack Web Development Lab, Fall 2026)** as a complete PDF or Word file. Include scope, the named 13 CRUD modules and operations, acceptance criteria, and any separately issued instructor corrections. The Deliverable 2 PDF and Master Brief are not substitutes. |
| D1-SCOPE | B | **PARTIAL.** The major workflows listed by the Master Brief passed. Exact CRUD coverage is unresolved pending the original proposal; do not invent new CRUD endpoints. |
| D2-ROLES | D | **PARTIAL.** Implemented role checks and menus were verified. Keep the existing approved permissions; reconcile the design-versus-implementation differences with the assessor. |
| D2-DEPLOY | C | **PARTIAL.** Windows balancing passed. Containers, hosted TLS, encrypted storage, backup/restore and private model provisioning remain open. |
| FR-03 / UC-03 | A | **PASS.** Explicit authenticated sign-out records `USER_LOGOUT`; the browser clears its session and Redux immediately. A copied bearer token still follows the existing JWT expiry and version checks. Automatic expiry and password-change cleanup do not record a user-initiated logout. |
| FR-05 / UC-05 | D | **PARTIAL.** Approved self-registration, role assignment and disabling are implemented. Do not add hard delete or bypass enrollment for this checkpoint. |
| FR-07 / UC-07 | D | **PARTIAL.** Coder and Admin upload are retained. Billing upload is listed in the design but prohibited today. |
| FR-09 / UC-09 | D | **PARTIAL.** Admin/Coder update only; Billing remains excluded. Existing record-state restrictions remain. |
| FR-10 / UC-10 | D | **PARTIAL.** Admin-only delete and dependency/lifecycle guards remain. No grant of write permissions to Billing or Coder. |
| FR-11 / UC-11 | A | **PASS.** The extraction contract and UI now include symptoms, services, durations and terminology. Older analyses still read correctly. A single synthetic Groq call populated all four groups. No OCR or general clinical accuracy is implied. |
| FR-15 / UC-15 | D | **PARTIAL.** Reviewer decisions work; Admin review also exists. Completed analyses retain their decision history rather than reopening rejected suggestions automatically. |
| FR-20 / UC-20 | D | **PARTIAL.** Validation, advisory ML and safety gates passed. Reviewer-specific validation access remains limited to saved reports. |
| FR-21 / UC-21 | D | **PARTIAL.** Denial-risk inference passed. Reviewer-specific access remains limited to saved reports; no new clinical data exposure. |
| FR-27 / UC-27 | C | **PARTIAL.** Scheduled polling is implemented in the opt-in worker and has scoped integration evidence. Phase 12 exercised manual polling; a continuously running worker was not deployed. Run one worker, never one per API replica. |
| NFR-02 | C | **PARTIAL.** HIPAA-aligned design controls were exercised on synthetic data; hosted encryption and compliance are unverified. |
| NFR-03 | B | **NOT VERIFIED.** Cache behavior passed; no representative page-load or non-AI latency study. |
| NFR-10 | D | **PARTIAL.** A synthetic JWT appeared in a previous harness log and was revoked; both backends rejected that token version. Private env files remain ignored. Do not include raw logs. |
| NFR-11 | C | **NOT VERIFIED.** No verified backup cadence, restore drill or recovery objectives. |
| NFR-12 | B | **PARTIAL.** Chrome was exercised; Edge, Firefox and Safari were not. |
| KAN-44–49 | B | **NOT VERIFIED.** Exercised related claims and reports, but exact issue boundaries and criteria require the Jira issue bodies or read-only export. |
| KAN-55 | B | **NOT VERIFIED.** Need the Jira title, description and acceptance criteria; no defensible repository mapping. |

## Exact archive manifests

Both manifests are allowlists of **tracked files at the approved local checkpoint**. `git ls-tree` expands the directory entries to exact file paths before packaging. Never ZIP the working directory. Archive contents retain repository-relative paths.

The Phase 13 listing was checked without creating an archive: **291 files** for Deliverable 3 and **387 files** for Deliverable 4. Neither list includes a blocked artifact path. The tracked-text check found no configured secrets or full JWT patterns. The only tracked JSONL dataset is the synthetic KAN-5 fixture. No clinical files, dumps, or screenshots are selected.

| Include in both Deliverable 3 and 4 | Purpose |
|---|---|
| Root `README.md`, `.gitignore`, `docker-compose.yml`, `scripts/setup-backend.ps1`, `.github/workflows/backend-ci.yml` | Setup, container/local infrastructure, and backend CI definition |
| `backend/src/`, `backend/prisma/`, `backend/scripts/`, `backend/tests/`, `backend/data/kan5/`, `backend/docs/openapi.yaml` | Express application, Prisma schema/migrations/synthetic seed, verification scripts, test fixtures, synthetic evaluation fixtures and API spec |
| `backend/package.json`, `backend/package-lock.json`, `backend/jest.config.js`, `backend/jest.integration.config.js`, `backend/Dockerfile`, `backend/.dockerignore`, `backend/.env.example`, `backend/.env.test.example`, `backend/.env.groq.example` | Node dependency lock, test and container configuration, and templates |
| `ml-service/app/`, `ml-service/training/`, `ml-service/requirements.txt`, `ml-service/.env.example`, `ml-service/README.md`, `ml-service/MODEL_CARD.md`, `ml-service/artifacts/README.md`, `ml-service/data/README.md`, `ml-service/reports/{README.md,evaluation.json,evaluation.md}` | FastAPI, pinned Python setup, reviewed reproduction source and aggregate evidence |
| `infra/nginx/{nginx.conf,nginx.local.conf}`, `postman/{MedCodeAI-KAN4.postman_collection.json,MedCodeAI-KAN7.postman_collection.json,MedCodeAI-Local.postman_environment.json}` | Nginx and API demonstrations using placeholders |
| All tracked `docs/**/*.md` (including `docs/*.md`) | Setup, API contracts, backend and full-stack verification, acceptance, requirements and this manifest. Linked optional screenshot folders remain in the repository and are not part of these ZIPs. |

**Deliverable 3:** exactly the common manifest. No `frontend/`. To use the backend-only Compose path, start the explicit services `docker compose up --build redis backend-1 backend-2 nginx`; the frontend service declared in the shared Compose file is only for Deliverable 4. On Windows, use the [verified Redis/Nginx instructions](required-technologies-verification.md#windows-verification-without-docker), or run the normal API directly on port 5000.

**Deliverable 4:** the same manifest plus all tracked `frontend/` files: `src/`, `scripts/redux-smoke.mjs`, `package.json`, `package-lock.json`, `.env.example`, `.gitignore`, `.dockerignore`, `Dockerfile`, `eslint.config.mjs`, `jsconfig.json` and `postcss.config.mjs`. It adds the role-based UI, Redux, and the normal Next.js entry point.

### Trusted ML release handoff

The source ZIPs contain **reproducible setup**, not generated model binaries. To reproduce the exact demonstrated runtime **without retraining**, provide the four files from the approved Phase 10 v2 build through the authorized artifact channel, outside the source ZIP:

- `ml-service/artifacts/compatibility.json` and `ml-service/artifacts/compatibility.joblib`
- `ml-service/artifacts/denial_risk.json` and `ml-service/artifacts/denial_risk.joblib`

Verify the two **independent Phase 10 pins** in [`ml-service/README.md`](../ml-service/README.md), then follow the [artifact trust procedure](../ml-service/artifacts/README.md), and confirm FastAPI `/ready`. Do not approve a model just because a digest was distributed with it. If the approved binaries cannot be transferred, the assessor can use the pinned reproduction instructions; regenerated artifacts require their own approval and pins. No model training was run during submission preparation.

The manifest pins and corresponding Joblib hashes of the existing local release were rechecked for this checkpoint. No model was copied into Git.

### Start an extracted source ZIP

Run `.\scripts\setup-backend.ps1 -WithML` from the extracted root. Configure a private approved Neon target and JWT settings in `backend/.env`; provision the trusted model files and private `ML_SERVICE_TOKEN` as documented above. Set the same token and matching `ML_API_URL` for Express. An extracted ZIP has no `.git`; `start-dev.js --groq` and the guarded Groq evaluation helper intentionally check Git ignore rules. For an extracted ZIP, set the provider fields in the private `backend/.env` using `backend/.env.groq.example` as reference and start with `npm.cmd --prefix backend start`. For Deliverable 4, also run `npm.cmd --prefix frontend ci` and `npm.cmd --prefix frontend run dev`, or use the documented two-instance demo with the correct frontend API URL and CORS origin.

Exclude real `.env*` (except the explicit `.example` templates), JWTs, passwords, API keys, `.git/`, `node_modules/`, `.venv/`, `.next/`, coverage, uploads/storage, logs, DB dumps, generated reports/datasets other than the tracked aggregate evidence, screenshots/PDFs, evaluation notebooks, and any real patient or provider records. Environment values and licensed/production references are not part of the classroom submission.

### PowerShell commands — run only after approval

From the repository root, choose the approved commit. This expands the target to a precise path list from that commit, including normally hidden example files without picking up local credentials. Run the listing before packaging. The archives go outside the repository.

```powershell
$ref = (git rev-parse HEAD).Trim() # Confirm this is the approved local checkpoint.
$common = @(
  '.github/workflows/backend-ci.yml', '.gitignore', 'README.md',
  'docker-compose.yml', 'scripts/setup-backend.ps1', 'infra/nginx', 'postman',
  'backend/src', 'backend/prisma', 'backend/scripts', 'backend/tests',
  'backend/data/kan5', 'backend/docs/openapi.yaml',
  'backend/package.json', 'backend/package-lock.json',
  'backend/jest.config.js', 'backend/jest.integration.config.js',
  'backend/Dockerfile', 'backend/.dockerignore', 'backend/.env.example',
  'backend/.env.test.example', 'backend/.env.groq.example',
  'ml-service/app', 'ml-service/training',
  'ml-service/requirements.txt', 'ml-service/.env.example',
  'ml-service/README.md', 'ml-service/MODEL_CARD.md',
  'ml-service/artifacts/README.md', 'ml-service/data/README.md',
  'ml-service/reports/README.md', 'ml-service/reports/evaluation.json',
  'ml-service/reports/evaluation.md'
)
$backendFiles = @(git ls-tree -r --name-only $ref -- @common)
$docFiles = @(git ls-tree -r --name-only $ref -- docs | Where-Object { $_ -like '*.md' })
$frontendFiles = @(git ls-tree -r --name-only $ref -- frontend)
$d3 = @($backendFiles + $docFiles | Sort-Object -Unique)
$d4 = @($d3 + $frontendFiles | Sort-Object -Unique)
$d3
$d4

# After reviewing both lists and obtaining approval:
$out = Join-Path $env:USERPROFILE 'Desktop'
git archive --format=zip "--output=$out\MedCodeAI-Deliverable-3.zip" `
  --prefix=MedCodeAI/ $ref -- @d3
if ($LASTEXITCODE -ne 0) { throw 'Deliverable 3 packaging failed' }
git archive --format=zip "--output=$out\MedCodeAI-Deliverable-4.zip" `
  --prefix=MedCodeAI/ $ref -- @d4
if ($LASTEXITCODE -ne 0) { throw 'Deliverable 4 packaging failed' }
```

Before handing either archive to the assessor, extract it into an empty directory, confirm the expected manifest and run the setup without relying on the original working tree. Docker validation stays pending. Public deployment additionally requires TLS, private authenticated inference/Redis, credential management, encrypted shared storage, backup/restore, observability and reviewed deployment of a single optional worker.
