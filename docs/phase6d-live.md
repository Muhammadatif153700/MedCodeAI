# Phase 6D — live synthetic backend verification

Verified on Windows with Node 24.19, Prisma 6.19.3, the existing Python environment and the two approved synthetic classifiers. Part 5 checkpoint: `c08903dc2592e9059fac603c06303e66954eaf80`. Use synthetic data only. External requests consume Groq quota. The demonstration uses the existing mock payer.

## Windows setup

Use PowerShell in the `MedCodeAI` repository root. Keep the existing dependencies, generated client, Python virtual environment, reviewed manifests and model artifacts. For a fresh checkout, provision the approved artifacts separately and install locked Node dependencies with `npm.cmd --prefix backend ci`. PDF extraction requires a Node release supported by PDF.js; use Node 24. Keep optional dependencies installed. No training, catalog import, migration or seed step is required on the verified target.

```powershell
git branch --show-current
git check-ignore -v backend/.env.test backend/.env.groq
git ls-files -- backend/.env.test backend/.env.groq
if (!(Test-Path backend/.env.test)) { Copy-Item backend/.env.test.example backend/.env.test }
if (!(Test-Path backend/.env.groq)) { Copy-Item backend/.env.groq.example backend/.env.groq }
```

Both private files must be ignored and absent from `git ls-files`. Populate missing values only in the private copies using a local editor. Keep the existing files if already configured.

1. **Neon:** `backend/.env.test` must contain `NODE_ENV=test`, `TEST_APPROVED_ENDPOINTS=ep-withered-rain-bi13x7sf`, `TEST_EXPECTED_DB_NAME=medcodeai_test`, a dedicated `JWT_SECRET` of at least 32 characters, and the matching pooled `DATABASE_URL` and direct `DIRECT_URL` from the approved Neon branch. Both must select `medcodeai_test.public` with `sslmode=require`. The full integration suite also needs the existing test seed passwords. Do not print the connection strings.
2. **Groq:** `backend/.env.groq` must contain `MEDCODE_LLM_PROVIDER=openai`, `MEDCODE_LLM_MODEL=openai/gpt-oss-120b`, `MEDCODE_LLM_URL=https://api.groq.com/openai/v1/chat/completions` and a private `MEDCODE_LLM_API_KEY`. The live loader checks Git and the exact provider settings before enabling requests. It ignores database, service and runtime overrides from the Groq file.
3. **Preflight:** check the four applied migration checksums, both connections, schema and presence of the approved local models. Stop if a check fails.

```powershell
node backend/scripts/phase6d-live.js integrity
if ($LASTEXITCODE) { throw 'Database guard or integrity check failed' }
node -e "require('./backend/scripts/phase6d-groq').settings(); console.log('Groq settings verified')"
if ($LASTEXITCODE) { throw 'Check private Groq configuration' }
Test-Path ml-service/.venv/Scripts/python.exe
Test-Path ml-service/artifacts/compatibility.json
Test-Path ml-service/artifacts/denial_risk.json
```

The `integrity` command performs read-only catalog checks without loading Groq. The live commands allow up to 55 seconds for connection establishment and 65 seconds to acquire a pooled connection when those options are unset. They revalidate the resulting URLs against the original test guard. These settings are process-local. Phase 7A applies the same defaults to guarded integrity, verification and integration runs.

## Automatic demonstration

Run these **sequentially**, with port 8000 free. Each command starts its own loopback Express instance. `txt` also starts the existing FastAPI app with the approved manifest pins and a random process-only bearer token. The harness verifies pooled and direct catalogs before creating temporary actors, authenticates through Express and cleans up its tracked fixtures and upload directory. Stop external testing on HTTP 429.

```powershell
node backend/scripts/phase6d-live.js txt
node backend/scripts/phase6d-live.js pdf
node backend/scripts/phase6d-live.js chat
```

The CLI observes genuine provider output and compares it with the stored suggestions, evidence, units and modifiers. Its scripted reviewer uses the normal reviewer endpoints with explicit synthetic addenda. These actions exercise the permissions and workflow; they provide no certified medical review. Provider output can vary between calls. A missing review example can cause an assertion to fail. Do not change the reference catalog or mandatory gates to satisfy it.

## Interactive startup: Express, FastAPI, Neon and Groq

With ports 5001 and 8000 free, the following single command runs both services, uses the guarded test database and loads the private Groq configuration. The Python child gets the shared service token and approved model pins. Database and provider secrets stay in Node. The worker for polling claims stays disabled. Press **Enter** to close both listeners. Interactive writes persist; prefer the automated checks for disposable data.

```powershell
node backend/scripts/phase6d-live.js serve
```

From a second PowerShell window:

```powershell
Invoke-RestMethod http://127.0.0.1:5001/api/v1/health
Invoke-RestMethod http://127.0.0.1:5001/api/v1/health/db
Invoke-RestMethod http://127.0.0.1:8000/ready
```

For isolated FastAPI diagnostics, stop `serve` first. Follow the [standalone Windows FastAPI commands and trusted pins](phase6c-express-ml.md#windows-powershell-start-fastapi-and-share-a-temporary-credential). The standard `npm start` loads the general backend environment. Use the guarded launcher for this demonstration.

Manual API order under `/api/v1`:

1. Authenticate approved actors at `POST /auth/login`; keep their bearer tokens private. Create a synthetic patient, provider and encounter with an existing matching payer/plan.
2. As coder upload base64 TXT or PDF to `POST /records` and analyze at `POST /coding/records/:id/analyze`. Inspect source evidence. As reviewer handle modifiers and suggestions through the [KAN-5 endpoints](kan5-handover.md#http-apis-under-apiv1).
3. Send `{encounterId}` to `POST /validation/process-encounter`. Review both model outputs. When required, a billing specialist or administrator acknowledges with `{encounterId, reviewRunId}`. Resolve any mandatory failures and repeat validation after input changes.
4. Generate `POST /encounters/:id/reports` and download `GET /reports/:id/export`. As billing specialist preview `GET /encounters/:id/claim-form`, use its `sourceVersion` at `POST /encounters/:id/claims`, then explicitly confirm `POST /claims/:id/submit` with the current revision. Poll only that synthetic claim. Inspect history, `/claims/follow-up`, `/dashboard/summary` and scoped audits.
5. Open `POST /chat/sessions`, then `POST /chat/sessions/:id/messages` with a synthetic reference question. Inspect `source` on the POST and history on GET.

## Live observations — 2026-12-24

| Area | Observed result |
| --- | --- |
| TXT | Genuine clinical extraction, source excerpts and PostgreSQL persistence. The knee example produced `73563`, absent from the demonstration library. The ankle example produced `M17.11`, `I10`, `E55.9`, `73610` with `RT`, and `E0135`; all five persisted and RT was reviewed. A later call for the same ankle text suggested `73615`, which the library filtered. No catalog changes were made. |
| Review | Accepted `M17.11` and `I10`. A synthetic reviewer addendum rejected `E55.9` and corrected the supplied walker from `E0135` to `E0143`. The completed claim used the three approved codes. |
| PDF | A 1,139-byte locally generated text PDF went through Express upload, local extraction and Groq's indexed text request. `I10` and `85025` both persisted with verbatim evidence. |
| Chat | An initial lookup returned a local clarification. The selection prompt now explains that the application renders the label locally and synthetic references are eligible. A real `LLM_ASSISTED` reply used the local `I10` fixture. An unsafe request stayed `LOCAL`; deliberately blocking the transport produced a retryable `FALLBACK`. Six messages persisted. Another user received 404 for both read and write. The outbound user payload contained only intent, family and indexed reference metadata. |
| Validation | Deterministic `PASSED`; compatibility flagged `CODE_COMPATIBILITY` and `RATE_COVERAGE`. The risk model returned `0.16533652528089715` (`MEDIUM`) with `RATE_COVERAGE`. A coder was denied acknowledgment; billing acknowledgment persisted the same risk and advanced the encounter. Rates remain incomplete. |
| Report and claim | 5,209-byte PDF; mock payer receipt; `DRAFT → VALIDATED → READY → SUBMITTED → IN_PROCESS → REJECTED`. `MOCK-REJECT` intentionally triggered follow-up. Queue, dashboard, history and 31 temporary audit events were checked. |

Prisma's JSON object write rounded `0.17289245271365053` to `0.1728924527136505` on an earlier attempt. A rollback-only diagnostic reproduced this. The fix binds JSON text as PostgreSQL JSONB for both the new evidence and previous-value comparison, preserving the serializable transaction, encounter ID, snapshot hash and audit checks.

PDF.js runs in a separate, credential-free Node process with restricted filesystem reads, no file writes, disabled fetch, no rendering or OCR, one active parser, a 10-second deadline, 128 MiB V8 old-space limit and sampled 256 MiB resident-memory check. Limits: 10 MiB input, 20 pages, 50,000 text items and 40,000 characters. Invalid structures, password/owner encryption, blank or image-only pages and over-limit input fail before Groq. Both types of encryption were checked with generated in-memory PDFs. Review the original for layout and text-layer errors. Gemini retains inline PDF input.

## Benchmark and regression

For a **separately authorized** fresh benchmark from `backend`:

```powershell
node scripts/phase6d-live.js benchmark
```

The launcher supplies just the private provider settings and a 30-second delay to `node scripts/kan5-dataset.js verify` and `node scripts/kan5-dataset.js evaluate --details`. It skips the default `.env`. On an interrupted run, keep the original log and use `--after=test-08` only if `test-08` was the last completed case. A resumed segment has no standalone passing score. Stop on quota exhaustion.

The dataset verified as 24 training and 20 held-out cases. The runner stopped after eight matches. The continuation completed the remaining twelve, eight matches. Both logs together contained all 20 distinct IDs in order. `openai/gpt-oss-120b` scored **16/20 strict and 16/20 code-only (80%)**, including two `LLM_UNAVAILABLE` errors. The threshold requires over 80% and zero errors. No retry was used to improve the score.

| Case | Expected | Observed |
| --- | --- | --- |
| test-14 | CPT 73562, LT, one unit | CPT 73563, LT, one unit |
| test-15 | Valid provider response | `LLM_UNAVAILABLE` |
| test-17 | HCPCS E0143, one unit | HCPCS E0140, one unit |
| test-20 | Valid provider response | `LLM_UNAVAILABLE` |

Farhan's reported historical Groq score was 17/20. His reported Qwen2.5-3B QLoRA score was 5%. These are separate handover results. No model training or benchmark-label changes were made.

**Phase 7A error review:** the two logs contain only `LLM_UNAVAILABLE`. The adapter assigned that code both to HTTP 503 and to fetch exceptions other than `AbortError`. It mapped explicit aborts to `LLM_TIMEOUT`, HTTP 429 to `LLM_RATE_LIMITED` and malformed predictions to `LLM_INVALID_RESPONSE`. The logs cannot distinguish a provider outage from a connection failure (including a transport timeout); there is no recorded quota rejection or confirmed application defect. Future evaluations log the numeric upstream status or a restricted transport category. Evaluation still uses one attempt per case. No live benchmark was repeated. Interactive Groq calls allow one extra attempt after one second within the original deadline for temporary DNS failure, refused connection, connect timeout or HTTP 502/503/504 without Retry-After. No automatic retry on a prediction, malformed response, quota response, explicit deadline or ambiguous socket failure.

**Phase 10 update (2026-12-25):** the historical log above is preserved unchanged. The benchmark tooling now reports first-attempt and final outcomes separately and permits at most one retry, after the configured pacing delay, only for transient provider availability failures (HTTP 502/503/504 without `Retry-After`, or a transient DNS/connect/refused transport failure). It still stops immediately on quota or configuration rejections and never retries timeouts, malformed output, ambiguous socket failures or prediction mismatches. The separately authorized re-evaluation and updated classifier evidence are recorded in [the final AI evaluation report](final-ai-evaluation.md).

The final mocked backend run passed 356/356 tests across 35 suites. The full PostgreSQL runner was interrupted during the encounter suite after the two affected suites passed (6 tests, including precision and acknowledgment). The previous Part 5 run passed all 28. Python was unchanged; its prior 78 passes were not rerun.

The interruption left three temporary actors and two encounters. A serializable cleanup transaction checked the creation window, actor roles, synthetic identifiers, record paths, analysis and review markers, failed validation and specific fixture audit IDs before removing just that fixture set. Counts returned to the Part 5 baseline across all application tables except one retained login audit. The final read-only check confirmed current matching schemas on both connections, four valid migrations, 27 application tables, 34 foreign keys and five custom constraints.
