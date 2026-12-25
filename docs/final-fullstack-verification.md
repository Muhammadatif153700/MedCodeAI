# MedCodeAI · Phase 9 acceptance, December 25, 2026

**Scope:** synthetic academic demonstration. The payer and payment are simulated. No real claim, funds, patient data or clinical approval are involved. Browser automation operated the role-specific review and acknowledgment dialogs after checking the PDF excerpts, rule results and warnings. This is a software acceptance test, without an independent clinician sign-off.

## Integration baseline

Fetched `origin/dev` at `efdecd8` (includes PRs 11–13). Local `feature/final-fullstack-verification` also includes `6eaf21c` from open PR 14, one commit ahead of that baseline. The local tree contains all four contributions. Remote integration remains outstanding. No remote write, migration, reseed, model training, Jira update, deployment or ZIP creation. The pre-existing `.gitignore` edit is outside the commit.

Reviewed the [README](../README.md), [frontend guide and ownership](frontend-development-guide.md), [design system](frontend-design-system.md), [operation inventory](frontend-api-contract.md), [setup](frontend-team-setup.md), [entity notes](entities-users.md), [KAN-4 audit](kan4-compliance-audit.md), [coding handover](kan5-handover.md), [validation contract](kan6-api-contract.md), [claims handover](kan7-handover.md) and [backend integration notes](backend-integration-pr.md). Classifications below apply to the exercised workflows. They do not certify every CRUD permutation or exception path.

| Ticket | Classification | Live evidence |
|---|---|---|
| KAN-63 | Implemented/live-verified | Synthetic PDF upload, extraction, saved analysis and source excerpts |
| KAN-64 | Implemented/live-verified | Patient, provider, encounter, payer and plan selection |
| KAN-65 | Implemented/live-verified | Genuine coding, two reviewer decisions and separate RT approval |
| KAN-66 | Implemented/live-verified | Registration, admin search and approval, password error and profile update |
| KAN-67 | Implemented/live-verified | Four library lists plus creation of payer, plan, policy, claim edit and rate |
| KAN-68 | Implemented/live-verified | Deterministic checks, both classifiers, restored run, acknowledgment and two estimate cases |
| KAN-69 | Implemented/live-verified | Preview, preparation, submission, follow-up, correction, history and report export |
| KAN-70 | Implemented/live-verified | Four dashboard roles, chat and fallback, paginated admin audit |

## Reproduce the demonstration

Use a separate, approved synthetic development database. The IDs below identify the verification run and are temporary. Follow the setup guide for Node, locked npm dependencies, Prisma generation, pooled and direct database URLs, four current migrations, synthetic catalogs, staff accounts and private JWT configuration. Configure writable private upload storage and a matching CORS origin. Follow the [ML trust procedure](../ml-service/artifacts/README.md) for the Python environment, approved artifacts and independently verified manifest pins. Configure the ignored Groq provider file. Never put service credentials in `NEXT_PUBLIC_*`.

From the integration checkout, run `node backend/scripts/start-dev.js --ml --groq` and in another terminal set `$env:NEXT_PUBLIC_API_BASE_URL='http://127.0.0.1:5000/api/v1'` then `npm.cmd --prefix frontend run dev -- --hostname 127.0.0.1`. Open `http://127.0.0.1:3000`. Check Express health and DB readiness; FastAPI is private on loopback port 8000. Use separate browser sessions for each role. The verification harness used isolated storage, the guarded test target, pinned model launcher and manual polling with workers disabled.

1. Register a unique synthetic user. Admin → User administration → Pending requests → search and approve as Coder. Sign in as the new user. Create a synthetic patient with member ID, date of birth and gender, then a provider with unique ten-digit NPI. Create a visit for 2026-12-25, POS `11`, DemoHealth Alpha, Standard plan (payer/plan 1/1). Observed user 706, patient 114, provider 158, encounter **259**.
2. From the encounter upload a text-bearing PDF. The four pages in this run contained these lines, respectively:

   ```text
   Synthetic outpatient radiology record.
   Confirmed primary osteoarthritis of the right knee (ICD-10-CM M17.11).
   Completed procedure: CPT 73562-RT, right knee radiographs, three views.
   Performed and interpreted today, right side only, one unit.
   ```

   Record 126: 2,084 bytes, 241 extracted characters. Start analysis. Groq `openai/gpt-oss-120b` returned HTTP 200; analysis 77 persisted. Both supporting excerpts matched the extracted source. This explicit-code fixture tests integration; it cannot measure general coding accuracy.
3. Reviewer → Code review → record 126. Inspect evidence and units before accepting diagnosis 134 (`M17.11`), procedure 135 (`73562`) and modifier `RT` separately. Check the three saved decisions. For other outputs resolve every suggestion and modifier according to its source. Stop if documentation is insufficient.
4. Admin → review → validation. Run once. Run **59** passed the payer rule. Deterministic missing-rate risk was MEDIUM. FastAPI `synthetic-compatibility-v1` warned about compatibility and rate coverage. `synthetic-denial_risk-v1` returned 0.1409180882 (LOW), factor `RATE_COVERAGE`. The encounter remained `CODING_IN_PROGRESS`. Billing reopened the same run, checked the warnings against the documented diagnosis, side, procedure and missing rate, then acknowledged it. The server returned `VALIDATED`. Never override failed mandatory checks, pending reviews or stale evidence.
5. Calculate reimbursement. `73562` had no effective rate: null price, `MISSING_RATE` and `ESTIMATE_INCOMPLETE`. The returned `0.00` subtotal excludes unpriced lines. Separately, Admin created payer 10, plan 13, policy 17, rate 36 and future-dated claim edit 9. Billing priced two units at $45.50 each for that separate payer: **$91.00**. The main visit's pricing was unchanged.
6. Open Claims for the same visit. Preview codes, modifier, member, provider and validation. Enter simulator authorization `MOCK-REJECT`, prepare and confirm. Poll to rejection, check Dashboard and Follow-up, correct to `MOCK-CORRECTED`, confirm again and poll. Claim **28** stored 11 events: `DRAFT → VALIDATED → READY → SUBMITTED → IN_PROCESS → REJECTED → CORRECTED → RESUBMITTED → IN_PROCESS → ACCEPTED → PAID`. Receipts `MOCK-28-73` and `MOCK-28-77` came from the local simulator. Follow-up returned to zero. `PAID` does not establish a real reimbursement amount.
7. Generate report **7** and download the PDF. Parsed 4,851 bytes and 1,161 text characters; checked visit 259, M17.11, 73562 and RT. Report snapshots cover coding, validation and risk. Inspect payment history separately on the claim. Admin → Audit logs → Next → filter `CLAIM_SUBMITTED` and `CLAIM`: both submissions appeared for 28.
8. Coder → Chatbot → New → “What is ICD-10 code I10?” Session 8 received a genuine HTTP 200 `LLM_ASSISTED` response grounded in the synthetic catalog. Blocking only the outbound provider call for the next question produced `FALLBACK`. All four rows reloaded. The database stores sender/content; historical successful provider attribution is unavailable.

## Defects corrected

- Express 5 query getters discarded transformed booleans. Both user lists now parse their validated query before dispatch. Removed the client filter after PostgreSQL verification. Invalid strings are rejected; filtering precedes pagination.
- Replaced volatile validation state with authenticated, no-store `GET /validation/encounters/:id/latest`. It reads the most recent `ValidationRun` and compares the snapshot and current indicators. Missing/incomplete evidence is explicit. Stale evidence is historical. Review and billing remain server-controlled. No schema change or model call on read.
- Connected claim creation, source version, revision, confirmation, simulator states, correction, appeal and chronological history. Corrected report fields and reviewer controls, chat sender and retry handling, audit filters and dashboard statuses/actions. Preserved teal/beige themes and role navigation.

## Verification evidence

- Admin created, edited and deleted an isolated synthetic CPT entry (201/200/200). The final billing revisit confirmed claim history and opened and closed [print preview](phase9-screenshots/print.png) with a 4,851-byte PDF blob. The headless capture shows a dark viewer area, so inline page rendering and physical printing remain unverified. The downloaded file was independently parsed. An intermediate React key warning was corrected by using the returned code IDs. The final browser pass recorded zero console/page errors.

- `npm.cmd --prefix frontend run lint` passed with zero warnings. `npm.cmd --prefix frontend run build` completed (Next.js 16.5.3, 25/25 pages). Every navigation destination has a concrete route. The old fallback template and unused launcher still contain development text, with no active module assigned to them.
- A dedicated process issued a 12-second JWT. After expiry the next Reports request and session check returned 401 and the browser displayed sign-in. Earlier harness attempts selected a hidden duplicate profile label and attempted to change frozen runtime config. These were corrected by targeting the visible heading and configuring expiry before startup.
- [Reopening the conversation](phase9-screenshots/chat-reopen-mobile.png) preserved the fallback and Retry action. Retry received HTTP 200 from Groq and `LLM_ASSISTED` from Express; the session still had four rows. Retry recognition on reload depends on the server's fixed fallback wording and adjacent user/assistant pair.

- Chrome with actual Next.js, Express and guarded PostgreSQL. The active JWT was absent from local storage, session storage and browser-visible cookies. A hard reload required sign-in. A wrong current password returned `401 INVALID_CURRENT_PASSWORD`; the profile update and `/auth/me` still succeeded. A valid password change and admin role change each revoked the preceding JWT (`401`). Disabling the account denied access (`403`); reactivation permitted fresh login. Anonymous latest evidence returned 401, reviewer 403, and coder access to claims and audit 403. Reviewers had no report generation control.
- Admin dashboard showed pending approvals; billing showed follow-up; coder and reviewer saw neither privileged count. All four loaded summary, activity and status screens. The four library tabs returned 20, 14, 7 and 5 visible rows for ICD-10-CM, CPT, HCPCS and modifiers respectively. Payer, plan, policy, edit and rate tabs returned 3, 6, 3, 3 and 8 rows before supplemental creation.
- `npm.cmd --prefix backend test`: 374/374 passed in 36 suites (101.927 seconds). The subsequent Swagger-only npm invocation was interpreted as an ignore pattern and repeated 371 tests in 35 suites. All passed. Direct Jest `--runTestsByPath tests/swagger.test.js` then passed the three Swagger tests with the added path. `docs:validate` passed, 33 OpenAPI operations; the full inventory test covers 113 mounted operations. No Python implementation changes; no Python suite or model training.
- Guarded PostgreSQL Jest selections passed: `users.integration` boolean access (1 passed, 2 skipped); `phase6.integration` review, failed validation, revalidation, stale evidence, submission and scoped worker (1 passed, 1 skipped). The latter checked no-run, invalid ID, forbidden role, public fields, no-store, stale modifier inputs and fresh reviewed evidence. Migration status: CURRENT, four valid migrations, no pending, 27 application tables, 34 foreign keys, 85 indexes and five custom constraints. Node reported deprecated `fs.F_OK`; Prisma warned about future removal of package.json configuration.
- [Screenshot directory](phase9-screenshots/): [upload](phase9-screenshots/upload.png), [analysis](phase9-screenshots/coding.png), [review](phase9-screenshots/review.png), [validation](phase9-screenshots/validation.png), [risk](phase9-screenshots/risk.png), [missing price](phase9-screenshots/estimate.png), [matched price](phase9-screenshots/matched.png), [preview](phase9-screenshots/preview.png), [follow-up](phase9-screenshots/follow-up.png), [paid](phase9-screenshots/paid.png), [report](phase9-screenshots/report.png), [dashboard](phase9-screenshots/dashboard.png), [chat](phase9-screenshots/chat.png) and [audit](phase9-screenshots/audit.png). Desktop viewport 1440×1020; dark mobile 390×850. Sampled mobile screens measured 390 pixels document width. Wide data tables scroll inside focusable containers. Checked labels, keyboard dismissal and role-specific links. No formal WCAG or cross-browser certification. Images capture different points in the run, including before final spacing changes.

## Cleanup and handoff

Post-cleanup `npm.cmd --prefix backend run test:db:integrity` returned `CURRENT`, no pending migrations and no catalog problems. Local demonstration: ready with the limitations below. Submission: conditional on team integration, assessment of the missed benchmark and final packaging checks. Public production deployment: not ready.

The guarded `medcodeai_test` target passed direct and pooled catalog checks. A single serializable cleanup transaction verified fixture IDs and ownership, including the unique patient member ID, isolated payer and temporary account email prefix. Encounter 259 had exactly one validation run. Cleanup removed the tracked synthetic records, including the claim and its 11 events, report, chat and supplemental references. The isolated upload directory was empty afterward. To satisfy the restrictive user foreign key, 19 audit rows belonging exclusively to temporary actors 706–708 were removed (489 → 470). Existing staff audit history, including seeded-user login events, was retained.

Final counts: 11 patients, 7 providers, 18 encounters, 37 users, 1 medical record, 1 analysis, 2 suggestions, 1 modifier, 1 claim, 0 reports, 0 validation runs, 0 chat sessions, 3 payers, 6 plans and 8 rates. The 30 screenshots are synthetic evidence; the temporary IDs cannot be reopened after cleanup.

## Benchmarks and submission limits

Additional paths implemented but not exercised in this browser run include appeal/closure after denial, pending-information correction, every reference edit/delete permutation and multi-page suggestion sets. Some lookup controls request only the first 100 options. Downloads and print preview depend on browser PDF support. Demo acceptance covers the synthetic workflow described above.

The [prior live evaluation](phase6d-live.md) records historical Groq 17/20 and latest 16/20 (80%, two mismatches and two unavailable). **The strict greater-than-80% and zero-error target remains unmet.** No benchmark rerun or retraining. The [model card](../ml-service/MODEL_CARD.md) reports held-out synthetic compatibility micro/macro F1 0.8729/0.9409, exact agreement 0.4880; risk ROC-AUC 0.7214, Brier 0.1657 and HIGH F1 0.5068. No external validation.

For submission include reviewed source, manifests and lockfiles, Prisma schema/migrations, synthetic seed and example configurations, tests, setup scripts, Postman collections, ML source, model card and evaluation reports, documentation and sanitized screenshots. Supply approved model artifacts separately under the trust procedure. Exclude `.git`, local env files and tokens, dependencies, virtual environments, build outputs, caches, logs, uploads, database dumps, raw provider responses, temporary harnesses and generated PDFs. Verify the final archive on a clean host after integration approval.

Public deployment still requires hosted TLS origins, restricted database and upload access, secret management, private authenticated inference, approved model provisioning, backups, logging/retention review and environment smoke tests. Real payer connectivity, licensed production references, clinical validation and compliance sign-off are outside this demo.
