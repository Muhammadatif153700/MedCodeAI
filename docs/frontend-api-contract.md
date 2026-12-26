# Frontend API contract

**Base:** `http://127.0.0.1:5000/api/v1`. All paths below are relative to this URL. Use synthetic data only. The [mounted routers](../backend/src/routes/index.js) register **117 operations**: 54 GET, 27 POST, 23 PATCH, 13 DELETE. This excludes automatic HEAD/OPTIONS, the upload body parser, Swagger and the private Python API. [The contract test](../backend/tests/teamHandover.test.js) compares each method and path with Express. Inputs, permissions and result fields below come from the corresponding [modules](../backend/src/modules).

## Client conventions

- **Public** needs no token. Otherwise send `Authorization: Bearer <token>`. **A** ADMIN, **B** BILLING_SPECIALIST, **C** CODER, **R** REVIEWER; **All** includes all four. **Self** requires authentication without a separate role check. Use the server's role, never a client-supplied role. Administration does not confer billing-only actions.
- Send JSON. Body fields are required unless marked `?`; `partial` means at least one listed field. `—` means no payload. `Q:` lists optional URL parameters; `P` adds `page=1&limit=20` (limit 1–100). IDs are positive integers; encode code path segments. Use `YYYY-MM-DD` for dates and UTC ISO timestamps for instants. Send real booleans in JSON and `true`/`false` strings in queries. Omit unused fields.
- JSON success: `{success:true,data,meta?}`. Last column describes **data**. Default 200; 201 marked. `Page<T>` means `data` is an array with sibling `meta:{page,limit,total,totalPages}`. `Page*` returns the full array **without meta** if no query was supplied; send `?page=1` for pagination. Single payer/reference objects are direct; other modules often wrap a named object. Binary downloads return bytes. Check HTTP status before reading a Blob.
- Errors: `{success:false,error:{code,message,details?}}`. Validation details may be `[{location?,field,message}]`; claim missing fields can be strings. Handle 400 invalid payload or unmet prerequisite, 401 expired/invalid credentials, 403 account/role/CORS, 404 missing or unowned, 409 conflict (refresh), 413 PDF limit, 422 unsupported input, 429 throttling, 500/502/503 service failures. Respect rate limits; never blindly replay a write. Defaults: 300 API requests/15 min, 20 auth attempts/15 min, 20 chat writes/min per user. A browser may hide a disallowed CORS response.

## Health, authentication and profile

| Operation | Role | Input | Result |
|---|---|---|---|
| `GET /health` | Public | — | `{service,status:"ok"}` |
| `GET /health/db` | Public | — | `{database:"connected"}` or 503 |
| `GET /health/redis` | Public | — | `{redis:"connected"\|"disabled",mode}` or 503 |
| `GET /health/bloom` | Public | — | `{namespaces,redis}` filter metadata (counts, params, freshness) |
| `POST /auth/register` | Public | name, email, password | 201 `{user}` pending approval |
| `POST /auth/login` | Public | email, password | `{token,user}` |
| `POST /auth/logout` | Self | — | `{loggedOut:true}` after recording `USER_LOGOUT` for the authenticated actor |
| `GET /auth/me` | Self | — | `{user}` authenticated identity |
| `GET /profile` | Self | — | `{user}` profile |
| `PATCH /profile` | Self | partial name, email | `{user}` |
| `PATCH /profile/password` | Self | currentPassword, newPassword | `{passwordChanged:true}`; sign in again |

Name 2–100 characters, email ≤255. New passwords 8–72 characters, ≤72 UTF-8 bytes. Registration takes no role or approval fields. Sign-out clears the browser session even if the audit request fails. It does not revoke an already copied bearer token. There is no refresh endpoint.

## User administration

User filters: `P,search,role,roleId,accountStatus,isActive`. Status is `PENDING`, `APPROVED` or `REJECTED`. Profile/admin user fields include `id,name,email,roleId,role,isActive,accountStatus,createdAt`; role is a name or null. Auth identity can contain fewer fields.

| Operation | Role | Input | Result |
|---|---|---|---|
| `GET /users` | A | Q: user filters | `Page<User>` |
| `GET /users/pending` | A | Q: user filters | `Page<User>` pending |
| `GET /users/:id` | A | — | `{user}` |
| `GET /roles` | A | — | array of roles |
| `PATCH /users/:id/approve` | A | exactly one of role, roleId | `{user}` |
| `PATCH /users/:id/reject` | A | — | `{user}` |
| `PATCH /users/:id/role` | A | exactly one of role, roleId | `{user}` |
| `PATCH /users/:id/status` | A | isActive boolean | `{user}` |

## Patients

Patient fields: `name,dob,gender,memberId`. DOB cannot be future. Deletion of referenced entities can fail.

| Operation | Role | Input | Result |
|---|---|---|---|
| `POST /patients` | ABC | patient fields | 201 `{patient}` |
| `GET /patients` | ABC | Q: P,search,gender | `Page<Patient>` |
| `GET /patients/:id` | ABC | — | `{patient}` |
| `PATCH /patients/:id` | ABC | partial patient fields | `{patient}` |
| `DELETE /patients/:id` | ABC | — | `{deleted:true,patient}` |

## Providers

Provider fields: `name,npi,specialty`. Preserve `npi` as a ten-digit string, including leading zeros.

| Operation | Role | Input | Result |
|---|---|---|---|
| `POST /providers` | ABC | provider fields | 201 `{provider}` |
| `GET /providers` | ABC | Q: P,search,specialty | `Page<Provider>` |
| `GET /providers/:id` | ABC | — | `{provider}` |
| `PATCH /providers/:id` | ABC | partial provider fields | `{provider}` |
| `DELETE /providers/:id` | ABC | — | `{deleted:true,provider}` |

## Encounters

Fields: `patientId,providerId,payerId,planId,encounterDate,placeOfService`. Select a plan belonging to the payer. Use a two-digit place of service for inference and rates. Workflow: `OPEN → CODING_IN_PROGRESS → VALIDATED → CLAIM_SUBMITTED → CLOSED`. Metadata edits require OPEN without workflow dependents. Never PATCH status.

| Operation | Role | Input | Result |
|---|---|---|---|
| `POST /encounters` | ABC | encounter fields | 201 `{encounter}` |
| `GET /encounters` | ABC | Q: P,patientId,providerId,payerId,status,startDate,endDate | `Page<Encounter>` |
| `GET /encounters/:id` | ABC | — | `{encounter}` |
| `PATCH /encounters/:id` | ABC | partial encounter fields | `{encounter}` |
| `DELETE /encounters/:id` | ABC | no dependents | `{deleted:true,encounter}` |
| `PATCH /encounters/:id/close` | AB | — | `{encounter}`; submitted claims must all be paid, denied or closed. A can also close an empty OPEN encounter |

## Medical records

Upload raw base64 without a data URL prefix. Use `.txt` UTF-8 `text/plain` or `.pdf` `application/pdf`, 1 byte–10 MiB. Name ≤160 characters, no path. Upload to OPEN or CODING_IN_PROGRESS. Record JSON excludes `filePath`; bytes live on the uploading server.

| Operation | Role | Input | Result |
|---|---|---|---|
| `POST /records` | AC | encounterId,fileName,mimeType,contentBase64 | 201 `{record}` |
| `GET /records` | All | Q: P,encounterId,patientId,status,from,to (timestamps) | `Page<Record>` |
| `GET /records/:id` | All | — | `{record}` |
| `GET /records/:id/download` | ACR | — | TXT/PDF attachment |
| `PATCH /records/:id` | AC | encounterId | `{record}`; UPLOADED to OPEN only |
| `DELETE /records/:id` | A | — | `{deleted:true}`; UPLOADED/FAILED without analyses |

## Coding and reviewer workflow

| Operation | Role | Input | Result |
|---|---|---|---|
| `POST /coding/records/:id/analyze` | AC | — | 201 `{analysis}` |
| `GET /coding/records/:id/analyses` | All | — | `{analyses:[...]}` |
| `GET /coding/suggestions` | All | Q: P,analysisId,recordId,encounterId,reviewStatus,codeType | `Page<Suggestion>` |
| `PATCH /coding/suggestions/:id/review` | AR | status,comment?,code?,units? | `{suggestion}` |
| `PATCH /coding/suggestions/:id/modifiers/:modifierCode/review` | AR | status: ACCEPTED or REJECTED | `{modifier}` |

Analyze UPLOADED or FAILED records once; show ANALYZING, ANALYZED or FAILED. `503 LLM_NOT_CONFIGURED` indicates no provider. Groq expects text or text-layer PDF (≤20 pages, ≤40,000 characters). Analysis has `modelName,status,extractedJson,codingSuggestions`; failed runs can have empty extraction. Render persisted `codeType` (ICD10/CPT/HCPCS), corresponding `icd10Code/cptCode/hcpcsCode`, `description,supportingText,reason,units,modifiers,reviewStatus`. Catalog and evidence checks can leave an empty array.

Only SUGGESTED items in CODING_IN_PROGRESS can be decided. Use ACCEPTED, REJECTED or EDITED. EDITED requires an existing same-family `code` and allows `units` 1–100; it rejects prior modifiers. Decide pending modifiers for accepted parents. Rejected/edited parents lock modifier review.

## Payers and insurance plans

| Operation | Role | Input | Result |
|---|---|---|---|
| `GET /payers` | ABC | Q: P,search | `Page<Payer>` |
| `POST /payers` | A | name,contact? | 201 payer |
| `GET /payers/:id` | ABC | — | payer |
| `PATCH /payers/:id` | A | partial name,contact | payer |
| `DELETE /payers/:id` | A | — | `{deleted:true,id}` |
| `GET /payers/plans` | ABC | Q: P,search,payerId | `Page<Plan>` |
| `POST /payers/plans` | A | payerId,name,authRequired? boolean | 201 plan |
| `GET /payers/plans/:id` | ABC | — | plan |
| `PATCH /payers/plans/:id` | A | partial name,authRequired | plan |
| `DELETE /payers/plans/:id` | A | — | `{deleted:true,id}` |
| `GET /payers/rules` | AB | Q: P,search,payerId,planId,ruleType | `Page<Rule>` |
| `GET /payers/rules/:payerId` | AB | payer ID | array of that payer's rules |
| `POST /payers/rules` | A | payerId,planId?,ruleType,ruleJson,effectiveDate | 201 rule |
| `PATCH /payers/rules/:id` | A | rule ID; partial create fields | rule |
| `DELETE /payers/rules/:id` | A | rule ID | `{deleted:true,id}` |

`PRIOR_AUTH` takes `ruleJson` with exactly `required` (boolean) or `requiredForPlanNameContains` (nonempty string array). `NON_PRODUCTION_SYNTHETIC_POLICY` takes `{synthetic:true,requiresAuthForPlusPlan:boolean,note?:string}`. Null plan scopes a rule to the payer.

## Reference libraries

Code rows have `code,description`. Encode `:code` as a string. Rule, edit and rate changes can invalidate previously reviewed evidence.

| Operation | Role | Input | Result |
|---|---|---|---|
| `GET /payers/icd10` | AC | Q: P,search | Page* of codes |
| `POST /payers/icd10` | A | code,description | 201 code row |
| `GET /payers/icd10/:code` | AC | — | code row |
| `PATCH /payers/icd10/:code` | A | description | code row |
| `DELETE /payers/icd10/:code` | A | — | `{deleted:true,code}` |
| `GET /payers/cpt` | AC | Q: P,search | Page* of codes |
| `POST /payers/cpt` | A | code,description | 201 code row |
| `GET /payers/cpt/:code` | AC | — | code row |
| `PATCH /payers/cpt/:code` | A | description | code row |
| `DELETE /payers/cpt/:code` | A | — | `{deleted:true,code}` |
| `GET /payers/hcpcs` | AC | Q: P,search | Page* of codes |
| `POST /payers/hcpcs` | A | code,description | 201 code row |
| `GET /payers/hcpcs/:code` | AC | — | code row |
| `PATCH /payers/hcpcs/:code` | A | description | code row |
| `DELETE /payers/hcpcs/:code` | A | — | `{deleted:true,code}` |
| `GET /payers/modifiers` | AC | Q: P,search | Page* of codes |
| `POST /payers/modifiers` | A | code,description | 201 code row |
| `GET /payers/modifiers/:code` | AC | — | code row |
| `PATCH /payers/modifiers/:code` | A | description | code row |
| `DELETE /payers/modifiers/:code` | A | — | `{deleted:true,code}` |
| `POST /payers/bloom/refresh` | A | — | `{refreshed,namespaces}` shared Bloom snapshots rebuilt |
| `GET /payers/claim-edits` | ABC | Q: P,search,codeA,codeB,action | Page* of edits |
| `POST /payers/claim-edits` | A | ruleType,codeA,codeB?,action,effectiveDate?,endDate?,modifierCode? | 201 edit |
| `GET /payers/claim-edits/:id` | ABC | — | edit |
| `PATCH /payers/claim-edits/:id` | A | partial edit fields | edit |
| `DELETE /payers/claim-edits/:id` | A | — | `{deleted:true,id}` |
| `GET /payers/rates` | AB | Q: P,search,payerId,code,placeOfService,geoArea | Page* of rates |
| `POST /payers/rates` | A | payerId,code,codeType?,placeOfService,geoArea,rate,effectiveDate | 201 rate row |
| `GET /payers/rates/:id` | AB | — | rate row |
| `PATCH /payers/rates/:id` | A | partial rate fields | rate row |
| `DELETE /payers/rates/:id` | A | — | `{deleted:true,id}` |

Use existing CPT or HCPCS references. `WARN,WARNING,FLAG,DENY,ERROR` require codeB. Only `REQUIRE_MODIFIER` allows omitted codeB or a specific existing modifierCode. Rate `codeType` is CPT or HCPCS; use two-character placeOfService and nonnegative decimal rate (≤99,999,999.99, two decimal places).

## Validation and ML risk

| Operation | Role | Input | Result |
|---|---|---|---|
| `POST /validation/process-encounter` | ABC; AB to acknowledge | encounterId,placeOfService?,reviewRunId? | outcome below |
| `GET /validation/encounters/:id/latest` | ABC | — | `{outcome,staleReason,savedAt?}`. Missing or incomplete runs return a null outcome. Stale results are historical only. No inference or mutation. |

1. Finish reviews. Omit `reviewRunId` for a new run; any supplied place of service must match the saved value. Read `validation:{runId,snapshotHash,modelVersion,overallStatus,mode,results}`, `denialRisks`, `mlSuggestions`, `mlDenialRisk`, `reviewRequired`, `reviewed`, `warnings`, `financialEstimate`, `encounterStatus`, `lifecycleUpdated` and `message`.
2. Show deterministic results and risks separately from `AVAILABLE` ML `findings` and `denial_probability` (0–1), `risk_level`, `contributing_factors`, `recommended_actions`. An `UNAVAILABLE` result has `reason` and no prediction. `RULE_ONLY` means compatibility was unavailable; check risk separately. HTTP 200 can include failed rules.
3. If review is required and mandatory checks pass, an authorized human can acknowledge using `{encounterId,reviewRunId:validation.runId}` on the same endpoint. Refresh after conflicts or changed inputs. Wait for `VALIDATED` before preparation. An acknowledgment cannot override mandatory failures.

## Reimbursement

| Operation | Role | Input | Result |
|---|---|---|---|
| `POST /validation/reimbursement-estimate` | B | payerId,planId?,placeOfService,serviceDate,geoArea?,items | `{estimate}` |

Send 1–100 items `{code,codeType?,units?}` (ICD10/CPT/HCPCS, positive integer units ≤1,000,000). `estimate` includes `found,currency,items,totalAmount,missingRates,warnings`. Amounts are decimal strings. Mark unmatched lines and incomplete totals; missing rates are excluded.

## Claims and follow-up

| Operation | Role | Input | Result |
|---|---|---|---|
| `GET /encounters/:id/claim-form` | B | — | `{form,sourceVersion,missingFields}` |
| `POST /encounters/:id/claims` | B | sourceVersion,authorizationNumber?,billingNote? | 201 new or 200 existing `{claim}` |
| `GET /claims` | B | Q: P,encounterId,status,needsFollowUp | `Page<Claim>` |
| `GET /claims/follow-up` | B | Q: P,encounterId | `Page<Claim>` pending info or rejected |
| `GET /claims/:id` | B | — | `{claim}` including `statusHistory` |
| `PATCH /claims/:id` | B | revision,sourceVersion,authorizationNumber?,billingNote? | `{claim}` |
| `POST /claims/:id/submit` | B | revision,confirmed:true | `{claim}` with mock receipt |
| `POST /claims/:id/poll` | B | — | `{claim}` |
| `POST /claims/:id/appeal` | B | revision,reason (1–500 characters) | `{claim}` |

Preview requires fresh eligible validation, completed review and approved codes. Resolve `missingFields`. Echo the server's 64-hex `sourceVersion`; use latest `revision` from the claim for every guarded mutation. Refetch after 409. `statusHistory` is oldest first on details; list rows have `needsFollowUp,followUpDate,lastChangedAt,revision`. Authorization is ≤64 letters/digits or `._-`; note ≤500 characters.

Preparation records DRAFT → VALIDATED → READY. Submit READY or CORRECTED (SUBMITTED or RESUBMITTED). Poll to IN_PROCESS, then ACCEPTED → PAID, PENDING_INFO (supply authorization to resume), REJECTED (change authorization → CORRECTED → resubmit), or DENIED (appeal while encounter remains submitted → APPEALED → poll to CLOSED). Poll manually in team development. The payer is simulated.

## Reports and PDF

| Operation | Role | Input | Result |
|---|---|---|---|
| `POST /encounters/:id/reports` | ABC | — | 201 `{report}` from current eligible evidence |
| `GET /reports` | All | Q: P,encounterId | Page of `id,encounterId,status,generatedBy` |
| `GET /reports/:id` | All | — | `{report}` including `contentJson` snapshot |
| `GET /reports/:id/export` | ABC | Q: print=true or false | PDF; true inline, default attachment; marks EXPORTED |

## Dashboard

| Operation | Role | Input | Result |
|---|---|---|---|
| `GET /dashboard/summary` | All | Q: startDate,endDate | `totalEncounters,recordsAnalyzed,pendingReviews,potentialDenialRisks,quickActions`; A adds `pendingApprovals`, B adds `claimsRequiringFollowUp` |
| `GET /dashboard/statistics` | All | Q: startDate,endDate | `{encounterStatus,claimStatus?}` maps; claim counts B only |
| `GET /dashboard/recent-activity` | All | Q: startDate,endDate,limit (default 10, max 50) | `{analyses:[{id,status,createdAt}]}` |

Date ranges are inclusive UTC days. Omitted role-specific keys indicate unavailable information.

## Chatbot

| Operation | Role | Input | Result |
|---|---|---|---|
| `POST /chat/sessions` | All | — | 201 `{session}` |
| `GET /chat/sessions` | All | Q: P | Page of own sessions |
| `GET /chat/sessions/:id` | All | — | `{session}` |
| `GET /chat/sessions/:id/messages` | All | Q: P | Page of messages |
| `POST /chat/sessions/:id/messages` | All | content (1–2,000 chars) **or** retryMessageId | 201 new or 200 retry `{userMessage,assistantMessage,source,retryMessageId}` |

Foreign sessions return 404. Render `LOCAL`, `LLM_ASSISTED` or `FALLBACK` from POST. For FALLBACK offer an explicit retry with the returned **user** message ID. It updates the assistant slot. History rows do not preserve the POST source label.

## Audit logs

| Operation | Role | Input | Result |
|---|---|---|---|
| `GET /audit-logs` | A | Q: P,userId,action,entity,startDate,endDate | Page of `id,userId,action,entity,entityId,ipAddress,timestamp,user` newest first |

Use the [action and entity enums](../backend/src/modules/audit/audit.constants.js). `user` may be null; its nested role is an object. End date is an inclusive timestamp.

## Integration handoffs

Suggested coordination by backend area; confirm ticket scope against the team's board.

- **KAN-63, KAN-65:** keep upload and analysis separate, reuse saved results, expose evidence and individual modifier decisions. Refresh encounter and pending-review counts after writes.
- **KAN-64, KAN-66:** share authenticated request/error handling and role navigation. Pass stable patient, provider and encounter IDs; distinguish empty lists from 403s.
- **Muhammad Atif — KAN-67, KAN-68:** preserve payer/plan selection and string identifiers. Show mandatory results, advisory risk and missing prices separately; hand off the latest reviewed run.
- **Abdul Haseeb — KAN-69, KAN-70:** use the billing identity for claims, retain form version and revision through confirmation, refresh history and follow-up, and handle authenticated PDF downloads.
