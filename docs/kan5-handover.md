# KAN-5 — Medical Records & AI Coding

Implemented on `feature/kan-5-medical-records-ai-coding` and intended for PR into `dev`.

## Configuration
Run `npm ci`, `npm run prisma:generate`, and `npm test` inside `backend`.
Use a separate non-production Neon PostgreSQL branch. Populate `DATABASE_URL`,
`DIRECT_URL`, and `JWT_SECRET` in `backend/.env`, never commit them.
Optionally configure `MEDICAL_UPLOAD_DIR` (defaults to `backend/storage/medical-records`).
Configure `MEDCODE_LLM_API_KEY` or `OPENAI_API_KEY` to enable coding analysis.
Default OpenAI-compatible Chat Completions URL is `https://api.openai.com/v1/chat/completions`;
you can override `MEDCODE_LLM_URL` and `MEDCODE_LLM_MODEL`.

## HTTP APIs (under /api/v1)
All endpoints require JWT and an APPROVED active user.
- `POST /records`: JSON `{encounterId,fileName,mimeType,contentBase64}`; PDF and UTF-8 TXT up to 10 MiB. CODER/ADMIN.
- `GET /records?page=1&limit=20&encounterId=&status=&from=&to=`: pagination and filters.
- `GET /records/:id`: metadata, without storage path.
- `GET /records/:id/download`: download attachment without exposing storage path.
- `PATCH /records/:id`: reassign an unprocessed record to another OPEN encounter.
- `DELETE /records/:id`: ADMIN only, with audit trail.
- `POST /coding/records/:id/analyze`: CODER/ADMIN; processes UTF-8 TXT or PDF using an external OpenAI-compatible multimodal LLM.
- `GET /coding/records/:id/analyses`: history with clinical extraction and coding suggestions.
- `GET /coding/suggestions?recordId=&analysisId=&encounterId=&codeType=&reviewStatus=&page=&limit=`: suggestions.
- `PATCH /coding/suggestions/:id/review`: REVIEWER/ADMIN. Body `{status:"ACCEPTED"|"REJECTED"|"EDITED",comment?,code?,units?}`.
- `PATCH /coding/suggestions/:id/modifiers/:modifierCode/review`: REVIEWER/ADMIN. Body `{status:"ACCEPTED"|"REJECTED"}`.

## Security and coding guarantees
- The LLM is advisory only. It cannot auto-approve codes.
- Suggested ICD-10-CM, CPT, HCPCS and modifiers are only inserted if present in the local code reference tables. Every suggestion must cite an exact supporting substring from the supplied clinical note.
- Treat AI outputs as untrusted and require independent human review. Code descriptions come from the database rather than the LLM.
- Only synthetic or de-identified notes should be uploaded to third-party LLMs. This is NOT a HIPAA-certified production implementation.
- File storage is local to the backend instance: configure persistent private storage in production; use backups and avoid multi-instance deployments without shared storage.
- No uploaded medical notes or LLM credentials are logged.
- A model timeout, transport failure or malformed response returns a standard API error and marks the record / run FAILED so it can be retried.
- PDFs are sent to the external multimodal model as PDF file inputs, so no local PDF text parser is required. The provider/model must support PDF file inputs. This path is covered by a mocked test but **live PDF analysis is not yet verified**. For PDF-derived supporting text, unlike TXT, the backend cannot independently check the exact quoted evidence against the source; reviewers must inspect the PDF and citations before accepting codes.
- End-to-end Neon DB tests and live external LLM tests require safe, separately supplied test credentials; CI mocks do not establish those production integrations.

## Jira mapping
KAN-21 upload, KAN-22 management, KAN-23 filtering, KAN-24 external LLM, KAN-25 extraction,
KAN-26 ICD-10-CM, KAN-27 CPT/HCPCS, KAN-28 modifier hints, KAN-29 suggestion management,
KAN-30 reviewer approval, KAN-31 error handling.

All 11 tickets remain subject to end-to-end verification; do not mark as Done solely because code was pushed.
## Refinement and verification (2026-12-18)

Scope: only KAN-21–31; existing schema, auth/RBAC, audit, encounter lifecycle,
payer and claim modules are reused. A successful analysis may not be rerun to
create duplicate suggestions; failed runs remain retryable. Combined filters
are preserved, stale modifiers are rejected on code edit, and record
reassignment/deletion use status-guarded updates.

### Reproducible local database verification
A disposable loopback PostgreSQL instance named `medcodeai_kan5_test` (not Neon
or production) was created. Both existing migrations applied; the HTTP smoke
script passed 13 checks with actual Prisma persistence and a simulated LLM
transport, covering upload, download, reassignment, delete, search, RBAC,
clinical extraction, three code families, modifier review, retries and audit.
No teammate database guard was modified. To rerun, create an empty local
PostgreSQL database with that name, set DATABASE_URL and DIRECT_URL to it,
NODE_ENV=test, a test JWT_SECRET of at least 32 characters, and run:
```
cd backend
npm ci
npm run prisma:generate
npm run prisma:migrate:deploy
node scripts/kan5-db-smoke.js
npm test
```
The script refuses non-loopback or differently named databases, generates
synthetic users/patient/encounters and cleans up its records and files.
The database is for disposable tests only; reference codes and roles may
remain in it. Do not use real patient data.

### Dataset and model checks
`backend/data/kan5/cases.jsonl` contains 24 synthetic training cases and 20
held-out test cases, including uncertain outpatient diagnoses, procedures not
performed, laterality, and prompt injection. Labels are preliminary,
author-created, not certified-coder-reviewed. Some notes intentionally contain
only a procedure; the set is not representative clinical ground truth.
`policies.json` is a source-linked, paraphrased research manifest: FY2027
ICD-10-CM, CMS Medicare PTP, Medicaid NCCI/MUE, quarterly HCPCS, UHC and Aetna.
It does not contain full edit tables or licensed CPT descriptors. Payer
adjudication and effective-date reference imports remain with KAN-6 owners.
The coding prompt incorporates conservative guidance, but never decides
coverage, NCCI bypass or reimbursement.

```
node scripts/kan5-dataset.js verify
node scripts/kan5-dataset.js export /path/to/new/train.jsonl
# Only when authorized credentials and provider credits are available:
node scripts/kan5-dataset.js evaluate
```
Evaluate the baseline before training, then use the provider's supported
supervised fine-tuning workflow with the exported training JSONL only. Once
the fine-tuned model is available, set MEDCODE_LLM_MODEL to its model ID and
repeat the same evaluation. Never train on the held-out cases. Save the results
with the model ID, dataset revision, and metric. The strict case-level metric
matches all code types, codes, units and modifiers, including no-code cases,
and checks exact supporting text. Extra, missing and failed cases count as
incorrect; >80% means at least 17 of 20, zero transport errors. It measures
raw model suggestions, not clinical extraction accuracy, production
performance, or claim acceptance. A larger independently reviewed holdout
is needed before any clinical deployment. This run had no provider key:
live evaluation stopped with LLM_NOT_CONFIGURED; no fine-tuning job or
accuracy was obtained. Live PDF support also remains unverified.

### Free-tier Gemini + optional CPU-only inference
For Windows with 8 GB RAM and no dedicated GPU, use an eligible free-tier
Gemini model as primary and optionally Qwen2.5 3B via Ollama for TXT fallback.
No paid billing is required for eligible free-tier usage or local inference.
Model quality and CPU throughput are not guaranteed; use synthetic records only.
Google may use free-tier inputs for product improvement; never send real PHI.

Use the GitHub feature branch, then install dependencies in backend.
Edit the ignored backend/.env (not .env.example), without sharing API keys:
```dotenv
MEDCODE_LLM_PROVIDER=gemini
MEDCODE_LLM_API_KEY=<your local Gemini API key>
MEDCODE_LLM_MODEL=<exact free-tier model ID shown in AI Studio>
# Optional: install Ollama and run ollama pull qwen2.5:3b first
MEDCODE_LLM_FALLBACK_MODEL=qwen2.5:3b
```
The native Gemini REST API supports text and inline PDF. When Gemini responds
with quota/rate-limit, timeout or service-unavailable, the optional local
fallback processes TXT, one inference at a time. PDF failures stay retryable;
the local text-only model cannot accept PDF. This does not rotate credentials,
increase Google quota or enable billing. For quota limits use AI Studio's
usage dashboard; do not bypass provider limits. If no local model is available,
leave the fallback variable empty and retry after provider quota resets.

For local-only mode set MEDCODE_LLM_PROVIDER=ollama,
MEDCODE_LLM_MODEL=qwen2.5:3b and leave MEDCODE_LLM_API_KEY empty. Ollama runs
on loopback port 11434; no external credential is sent.
Download Ollama from https://ollama.com/download/windows.
Run `ollama pull qwen2.5:3b` and keep the app running.

Baseline evaluation loads backend/.env and disables automatic fallback to avoid
mixing metrics from different models:
```
node scripts/kan5-dataset.js verify
node scripts/kan5-dataset.js evaluate
```
If provider quota is reached, the evaluation stops and reports incomplete
instead of claiming a score. Fine-tuning requires a separate open-weight
model training run (e.g. Colab with available GPU), not the Gemini free API.
Do not assume the 3B model exceeds 80%; benchmark it on the same holdout.

### Local baseline and JSON-schema transport
User-run Qwen2.5 3B baseline on 20 held-out cases: 2 exact matches (10%),
14 response-schema failures, four other mismatches. This is a real reported
baseline, not a clinical validation. The local client now uses native Ollama
/api/chat with a constrained JSON schema, nonstreaming output, and temperature
zero; strict validation and the existing exact-match evaluation are unchanged.
Re-run on the same cases to measure the transport change. This is a development
retest, not an independent post-tuning clinical validation. No post-change live
accuracy is claimed until the user runs it.

### Follow-up baseline and Colab fine-tuning pilot
After the structured JSON update, the user's Qwen2.5 3B Ollama run returned
20/20 valid responses but only 1/20 exact matches (5%). This confirms output
shape improved, not coding accuracy. Do not repeat the same unchanged run.
Open `backend/notebooks/kan5_qlora.ipynb` in Colab, select T4 GPU and run all
cells; it fine-tunes the Qwen2.5 3B Instruct base using QLoRA, saves the adapter
and measures matching baseline and tuned Hugging Face inference. Training only
uses the 24 training records. The held-out cases are not used in gradient
updates; they are a development benchmark, not independent clinical validation.
The notebook is syntax-checked but GPU execution and accuracy are unverified.
The exported PEFT adapter is not yet a verified Ollama deployment artifact.

Colab run diagnosis (user-uploaded notebook): Tesla T4 and the 24/20 dataset
loaded successfully. Model loading failed because bitsandbytes 0.45.5 lacked
the CUDA 13 binary (undefined NF4 quantization symbol). The notebook now pins
bitsandbytes 0.51.0, tests the GPU NF4 kernel before loading weights, falls
back to standard FP16 LoRA if unavailable, and uses native AdamW for the small
adapter. Method is logged in reports. No training or evaluation succeeded in
the uploaded run; the corrected notebook still requires GPU execution.
