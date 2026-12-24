# Database-backed ML verification — Phase 6C Part 5

**Follow-up:** [Phase 6D](phase6d-live.md) covers live Groq, local PDF extraction and the current demonstration commands. Provider availability and PDF notes below describe the Part 5 baseline.

Part 4 checkpoint: `e0f1bdd14edff3d9f49c42a216321627cb139ba0`. The only approved database for these utilities is `medcodeai_test.public` on `ep-withered-rain-bi13x7sf`. The shared guard parses `backend/.env.test` directly, checks the pooled/direct pair, TLS, test database name and explicit endpoint allowlist. The demonstration scripts also require that exact endpoint and matching current schema reports from both connections.

## Migration and catalog

The preflight found three valid applied migrations and one pending migration. Only `20261223010000_validation_ml_evidence` was deployed. Its single statement adds nullable JSONB `validation_runs.ml_evidence` without a default. Prisma Client 6.19.3 was regenerated. Both connection paths reported four valid migration checksums, no pending entries, 27 application tables, 34 foreign keys, 85 indexes and all five custom constraints. Before catalog changes, counts and fingerprints of all original rows matched across all 27 tables.

The catalog importer reads the distinct identifier sets in the 44 project cases. It checks the SHA-256 of the four sorted sets against the reviewed set before connecting. Following the fixture pattern in `kan5-db-smoke.js`, it uses upserts with empty updates, restricted to missing codes, in one serializable transaction. Descriptions are generic `[SYNTHETIC DEMO]` labels. It verifies original rows and uniqueness before commit. No reference descriptions, notes, case-to-code associations, expected answers, rates or payer policy are imported from the cases.

| Family | Existing rows | Required | Initially matching | Inserted | Second pass inserted | Final matches | Total rows |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| ICD-10 | 5 | 21 | 0 | 21 | 0 | 21 | 26 |
| CPT | 5 | 9 | 0 | 9 | 0 | 9 | 14 |
| HCPCS | 3 | 4 | 0 | 4 | 0 | 4 | 7 |
| Modifiers | 3 | 2 | 0 | 2 | 0 | 2 | 5 |

Coverage is 36/36 for this project set. [Full identifier inventory](phase6c-express-ml.md#read-only-medical-reference-comparison). These entries support academic demonstrations. The models were trained on fictional identifiers; recognition by the code library does not establish learned semantics or clinical validity.

## Reproduction

From the repository root in PowerShell, with the approved test credentials and installed dependencies:

```powershell
npm.cmd --prefix backend run test:db:integrity
node backend/scripts/phase6c-catalog.js
```

The catalog command defaults to inspection. The following commands perform writes on the isolated test database. Run sequentially and only under authorization. No migration or reseeding is needed on the already verified target.

```powershell
node backend/scripts/phase6c-catalog.js --apply
npm.cmd --prefix backend run test:integration
node backend/scripts/phase6c-smoke.js
npm.cmd --prefix backend run test:db:integrity
npm.cmd --prefix backend test
```

The Jest integration suite mocks model HTTP. Its separate smoke harness starts a loopback Express listener and the existing Uvicorn application on port 8000, which must be free. It uses a process-only random bearer token and the approved Part 3 manifest pins. The Python child receives no database or external provider credentials. The coding provider transport is intercepted in-process with an independent synthetic example. Structured parsing, evidence checks, code and modifier lookups, application authorization, transactions, audit writes and the FastAPI requests run normally.

The harness uses disposable actors and records, checks the stored evidence, exercises authorized review when required, and requests a PDF. The mock payer's reserved `MOCK-REJECT` test input exercises rejection and follow-up independently of model output. A second reviewed encounter is validated after the Python server has shut down. Temporary uploads and tracked test fixtures are removed; the demonstration catalog remains.

## Verified results

| Check | Result |
| --- | --- |
| Guarded PostgreSQL suite | 28/28 passed across 13 suites in 469.741 s, including evidence persistence, role checks, mandatory rule precedence, stale and concurrent changes, audit rollback and unavailable predictions |
| Final mocked backend regression | 338/338 passed across 33 suites in a single 72.702 s run |
| Coding and review | The mocked provider transport returned I10, 73562 with RT, and E0135; library lookup, reviewer approval and persistence succeeded |
| Live inference | Deterministic PASSED. `synthetic-compatibility-v1` flagged `CODE_COMPATIBILITY`, `MISSING_MODIFIER`, `RATE_COVERAGE`. `synthetic-denial_risk-v1` returned 0.1846563208021386, MEDIUM, with `RATE_COVERAGE` as its factor. The record existed and rates were incomplete. |
| Review | Coder acknowledgment returned 403. Authorized billing acknowledgment retained the original risk evidence and advanced the encounter to VALIDATED. |
| Report and claim | Three reviewed codes, 5,205-byte PDF, EXPORTED status, mock receipt and CLAIM_SUBMITTED encounter. Claim history: DRAFT → VALIDATED → READY → SUBMITTED → IN_PROCESS → REJECTED. Follow-up date, queue, dashboard and audit checks passed. |
| Offline encounter | After Uvicorn shutdown: RULE_ONLY, risk UNAVAILABLE (`SERVICE_UNAVAILABLE`), no probability or risk band. Encounter stayed in CODING_IN_PROGRESS. |
| Cleanup | 44 temporary actor audit events checked during the smoke test. Both servers stopped. All original row fingerprints matched; only the 36 catalog entries and 9 new login audits (7 successes, 2 failures) remained above baseline. Final pooled/direct schema integrity passed. |

These are academic workflow checks. The risk model was not retrained. The compatibility warnings do not establish that a modifier is medically required or that a code is inappropriate. The simulated rejection was intentional. The Python service implementation was unchanged, so its unit suite was not rerun.

## Preparing a separate live Groq check

No external AI request is part of the database or ML verification. The local environment inspection found no configured Groq credential. The medical coding adapter accepts the OpenAI-compatible Groq endpoint. It reads `MEDCODE_LLM_API_KEY` first and otherwise `OPENAI_API_KEY`; `GROQ_API_KEY` alone is unused. Use a dedicated Groq credential, never a database password, application JWT or internal ML token.

For a separately authorized benchmark, use a private PowerShell session from the repository root. The following `evaluate` command sends the 20 synthetic test notes to Groq. It requires an available model, sufficient quota and an outbound HTTPS connection.

```powershell
$env:MEDCODE_LLM_PROVIDER = 'openai'
$env:MEDCODE_LLM_URL = 'https://api.groq.com/openai/v1/chat/completions'
$env:MEDCODE_LLM_MODEL = 'openai/gpt-oss-120b'
$env:MEDCODE_EVAL_DELAY_MS = '30000'
$key = Read-Host 'Groq key' -AsSecureString
try {
  $env:MEDCODE_LLM_API_KEY = [System.Net.NetworkCredential]::new('', $key).Password
  if (!$env:MEDCODE_LLM_API_KEY) { throw 'Missing Groq credential' }
  node backend/scripts/kan5-dataset.js evaluate
} finally {
  Remove-Item Env:MEDCODE_LLM_API_KEY -ErrorAction SilentlyContinue
  $key.Dispose()
}
```

`openai/gpt-oss-20b` is the other configured strict-schema option. The CLI's offline `verify` mode validates 24 training cases and 20 held-out cases. `evaluate` disables local fallback; passing requires more than 80% exact case matches with verbatim evidence and zero request errors. It does not measure FastAPI performance.

TXT analysis accepts nonempty UTF-8 text up to 40,000 characters. The strict Groq adapter can use numbered source excerpts for shorter notes. Uploads accept TXT or PDF up to 10 MiB. PDF analysis checks the PDF signature and passes file data to the selected provider. Gemini uses inline PDF data; the OpenAI-compatible path uses a file part; Ollama rejects PDFs. Direct Groq PDF input remains unverified. There is no local PDF text extraction or OCR in this path. Generated report PDFs are a separate capability.
