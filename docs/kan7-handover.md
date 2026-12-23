# KAN-7 • Claims and reports

**Milestone 3 backend · Abdul Haseeb · UC-23 through UC-27**

The two Express routers are mounted in the shared application at `/api/v1`, before the generic `/encounters` router. The KAN-7 workflow test runs against the production router instead of a route mock. The payer is an in-process simulator. Use synthetic data throughout.

## Try the demo without a database

From the repository root, use Node 24 and the existing lockfile.

```sh
cd backend
npm ci
npm run prisma:generate
npm test -- --runTestsByPath tests/kan7/workflow.test.js
```

The last command exercises JWT verification, role checks, Zod, the shared encounter transition and audit code using mocked Prisma calls. It also runs the [Postman collection](../postman/MedCodeAI-KAN7.postman_collection.json) through Newman against the app on an ephemeral loopback port. The collection generates a report, downloads its PDF, prepares and edits a claim, confirms submission and checks the status history through payment. It runs 13 requests and 39 assertions. The test closes the listener afterwards.

## Integration status

The routers are mounted in `backend/src/routes/index.js` **before** the existing `router.use('/encounters', encounterRoutes)` line. Both routers define full paths relative to `/api/v1` and apply authorization to individual routes. Mounting them first avoids a second authentication lookup on the encounter paths.

```js
router.use(claimRoutes);
router.use(reportRoutes);
```

The production application registers **66** API operations under `/api/v1`, including all 12 KAN-7 claims/reports operations. The former test-only `jest.mock('../../src/routes', ...)` wrapper has been removed from `backend/tests/kan7/workflow.test.js`; `backend/tests/kan7/routeRegistration.test.js` covers route registration, RBAC, reachability and shadowing. No changes to Prisma, migrations, middleware, shared OpenAPI, environment files or npm dependencies are included.

| Dependency | Required input |
| --- | --- |
| KAN-4 | Approved user and JWT, encounter and related patient, provider, payer and plan. The shared service moves the encounter from VALIDATED to CLAIM_SUBMITTED in the first submission transaction. |
| KAN-5 | At least one ACCEPTED or EDITED code. Review all suggested codes and their modifiers before preparing a claim. Rejected items stay out of the form. |
| KAN-6 | Stored validation results, risk assessment, payer policies and service-date rates. The first submission requires a VALIDATED encounter. |
| KAN-7 | Writes only reports, claims, claim status history and the shared service calls for audits and the encounter transition. |

## HTTP contract

Prefix all paths with `/api/v1`. Use a bearer JWT. The usual response is `{ success, data, meta? }`. Report export returns a PDF. List queries take optional `encounterId`, `page` (default 1) and `limit` (default 20, maximum 100).

### Reports

Admins, coders and billing specialists can generate, view and export. Reviewers can list and view only.

| Method and path | Behaviour |
| --- | --- |
| POST /encounters/:id/reports | Save a snapshot and return `data.report` with HTTP 201. The encounter must have validation rows and be VALIDATED, CLAIM_SUBMITTED or CLOSED. |
| GET /reports | Return paginated report IDs, encounter IDs, generator IDs and status. |
| GET /reports/:id | Return the stored snapshot. Subsequent encounter changes do not rewrite it. |
| GET /reports/:id/export | Download the PDF or use `?print=true` to open inline. Successful rendering precedes the EXPORTED update and audit. |

The report includes the patient ID, provider, plan, reviewed codes, modifiers, units, validation results, payer rules effective by the service date, risks, actions and rate references. Rates are grouped by code and geographic area because the encounter has no area field. They are estimates. The dependency-free renderer uses built-in Helvetica, displays characters outside its supported Latin range as Unicode code points and limits an export to 100 pages.

### Claims

Only BILLING_SPECIALIST can call these eight endpoints. Always use the current server-returned `revision` and `sourceVersion`, not a hand-built form.

| Method and path | Behaviour |
| --- | --- |
| GET /encounters/:id/claim-form | Read-only preview with `data.form`, `data.sourceVersion` and `data.missingFields`. |
| POST /encounters/:id/claims | Send `sourceVersion` and optional `authorizationNumber` and `billingNote`. Creates a claim (201) or prepares an existing draft (200). Returns `data.claim` in READY. |
| PATCH /claims/:id | Send `revision`, `sourceVersion` and billing edits. Use the same endpoint to correct a rejection or answer a request for information. |
| POST /claims/:id/submit | Send `{"revision":3,"confirmed":true}` with the actual revision. Returns a mock receipt for READY or CORRECTED. A gateway error leaves the prior state intact for retry. |
| GET /claims | Status table. Optional `status` and `needsFollowUp=true` or `false` filters. Form contents are omitted. |
| GET /claims/:id | Details, latest revision and chronological `statusHistory`. The saved hash is in `data.claim.formDataJson.sourceVersion`. |
| POST /claims/:id/poll | Check one active claim against the simulator. Send an empty body. |
| POST /claims/:id/appeal | Send the current `revision` and a nonempty `reason` for a DENIED claim while its encounter is still CLAIM_SUBMITTED. |

The server rebuilds clinical and identity fields. It rejects missing mandatory fields, pending review, failed checks, high denial risk, a stale snapshot or a stale claim revision. An edit to reviewed codes on an existing claim requires a newer validation row. The shared schema cannot prove which codes an earlier validation covered. Historical failures can still block billing. See [validation freshness](validation-freshness-review.md).

The initial version supports one claim per encounter and corrections on that same claim. It uses serializable transactions, conditional updates, a new history record for each revision and atomic audit writes. A mock receipt derives from the claim ID and reviewed revision. A real external gateway would need its own durable retry and reconciliation design.

## Mock payer scenarios

The normal path is DRAFT → VALIDATED → READY → SUBMITTED → IN_PROCESS → ACCEPTED → PAID. Each poll advances one step. Clients cannot submit a status directly.

| Synthetic input | Result and next action |
| --- | --- |
| Plan requires authorization and number is missing | PENDING_INFO. Supply the number with PATCH to return to IN_PROCESS. |
| Authorization number `MOCK-REJECT` | REJECTED. Supply a different number, then confirm the CORRECTED claim to reach RESUBMITTED. |
| Authorization number `MOCK-DENY` | DENIED. Polling stops. An explicit appeal enters APPEALED and the next poll closes the claim. |

PENDING_INFO and REJECTED set `needsFollowUp` and a date two UTC calendar days later. The billing queue displays the flag. No emails are sent. PAID, DENIED and CLOSED stop automatic polling.

For a scheduled demo on your own configured development branch, run one worker from `backend` with the numeric ID of a dedicated active approved billing user. Use `node src/modules/claims/claim.worker.js <billingUserId>` for a pass every minute or append `--once` for one pass. The worker checks the account each pass and uses its ID in the audit log. It only selects active claims with mock receipts. It never starts when the app imports the routes.

## Verification before merging

- Run `npm test` or `npm run test:coverage`. These commands exclude Neon integration tests.
- Follow the [isolated test guide](integration-testing-guide.md) on a separately approved disposable Neon test branch. Keep credentials private. The guarded commands are `npm run test:integration` and `npm run test:newman`. The latter runs the existing KAN-4 collection. The two new database tests check report persistence and competing submissions.
- The KAN-7 collection can be run with a local `billingToken`, `baseUrl` ending in `/api/v1` and a fresh validated synthetic `encounterId`. The generic seed alone includes unreviewed suggestions. Complete review and validation first. Pause the scheduled worker during manual polling.
- Keep the PR in draft until the team reviews the route registration, test evidence and assumptions. No automatic merge.
