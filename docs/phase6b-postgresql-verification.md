# Phase 6B — PostgreSQL verification

Phase 6A checkpoint: `a1d206ba941baf4c8887a7ea47de26a1e4bf542c`. The guarded runner used `backend/.env.test`, `NODE_ENV=test`, branch setting `ali_integration_test`, endpoint `ep-withered-rain-bi13x7sf`, and `medcodeai_test.public`. Pooled and direct catalogs agreed.

## Migration and preservation

Both prior migrations (`20261125000000_init`, `20261127000000_phase9b_security_hardening`) were complete with matching checksums. Prisma deployed only `20261223000000_validation_freshness`. Status reported up to date. Prisma Client 6.19.3 was regenerated.

| Check | Before | After deployment |
| --- | ---: | ---: |
| Schema state | `PRE_FRESHNESS` | `CURRENT` |
| Application / total tables | 26 / 27 | 27 / 28 |
| Completed / pending migrations | 2 / 1 | 3 / 0 |
| Custom constraints | 5 | 5 |
| Foreign keys | 31 | 34 |
| Public indexes including primary keys | 79 | 85 |

Integrity checks verified all three checksums, the validation run primary key, five new secondary indexes, three restrictive relationships, nullable result/risk run references, snapshot fields, timestamps, claim-edit date and modifier fields, user token version and nullable audit actor.

Before any integration test, counts and aggregate fingerprints of the original columns matched across all 26 existing tables. The new `validation_runs` table was empty. The three historical results and one risk received timestamps and retained null run references. The results have no snapshot hash, so billing still requires revalidation. No reseeding or reset was performed.

| Table | Before = after | Table | Before = after |
| --- | ---: | --- | ---: |
| `roles` | 4 | `users` | 37 |
| `audit_logs` | 344 | `patients` | 11 |
| `providers` | 7 | `encounters` | 18 |
| `medical_records` | 1 | `ai_analyses` | 1 |
| `coding_suggestions` | 2 | `suggestion_modifiers` | 1 |
| `icd10_codes` | 5 | `cpt_codes` | 5 |
| `hcpcs_codes` | 3 | `modifiers` | 3 |
| `payers` | 3 | `insurance_plans` | 6 |
| `payer_rules` | 3 | `rate_references` | 8 |
| `claim_edit_rules` | 3 | `validation_results` | 3 |
| `denial_risks` | 1 | `reports` | 0 |
| `claims` | 1 | `claim_status_history` | 0 |
| `chat_sessions` | 0 | `chat_messages` | 0 |

## Test scope

The suites use PostgreSQL, the Express router and direct service/constraint checks. External model transports are mocked. The in-process mock payer and a single-claim worker pass exercise claim transitions without contacting a payer or advancing unrelated receipts. Temporary users and business fixtures are tracked by their generated keys. Self-disable and demotion checks use a disposable administrator. Anonymous failed-login events have no fixture identifier, so tests check for new audit rows and leave those events intact.

## Results

`npm --prefix backend run test:integration` passed on the first run: **24 passed, 0 failed, 12 suites** in 412.293 seconds. Prisma logged expected rejections during negative and concurrency tests. No failed suites, retries, application fixes or further migrations were needed.

| Suite | Passed | Verified behavior |
| --- | ---: | --- |
| `authentication` | 3 | Registration, login, invalid and expired tokens |
| `users` | 2 | Approval, roles, profile, password changes, JWT revocation |
| `patients` | 1 | CRUD, access control, audit |
| `providers` | 1 | CRUD, unique NPI, dependent deletion |
| `encounters` | 2 | CRUD, lifecycle, validation prerequisites and history |
| `kan6` | 2 | Code libraries, payer rules, rates, validation |
| `kan7` | 2 | Persisted report, PDF export, competing claim submissions and status history |
| `phase6` | 2 | Chat ownership and retry; payer/plan creation, rate conflict, upload, coding, review, failed and fresh runs, stale rejection, dashboard and worker follow-up |
| `audit` | 1 | Security and business events, actor attribution and restricted access |
| `constraints` | 2 | Five custom constraints, uniqueness, foreign keys and security defaults |
| `transactions` | 2 | Atomic audit writes, rollback and rejected mutations |
| `concurrency` | 4 | Registration, NPI, password, administrator and encounter races |

**Authentication smoke:** Existing seeded admin and coder logins returned 200. The admin profile, user list, dashboard and audit log returned 200. Dashboard counts matched PostgreSQL and the audit response included the admin login. User listing returned 401 anonymously and 403 for the coder.

**Final checks:** The full mocked run passed once (319 tests, 32 suites, 112 API operations). Prisma validation passed with 27 models. Both database connections still reported `CURRENT`, no pending migrations and no discrepancies. All original row fingerprints matched. The only row-count change was `audit_logs` (344 → 355): nine successful seeded logins and two anonymous failed-login events intentionally retained. No synthetic business records, claim history, validation runs or temporary upload directories remained from this run.

**Limits:** Verification covers the approved isolated target. The branch name comes from test configuration; the endpoint, database and schema were checked directly. Live model providers, real payer traffic, other databases and the separate upgrade rehearsal were outside scope.
