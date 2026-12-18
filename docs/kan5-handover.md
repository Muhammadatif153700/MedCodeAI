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
