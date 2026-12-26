# Chat, dashboard and billing follow-up (KAN-50–54)

Base URL: `/api/v1`. Use a bearer JWT for an active, approved `ADMIN`, `BILLING_SPECIALIST`, `CODER` or `REVIEWER`. Responses use the shared success/error envelopes and `Cache-Control: no-store`. Chat and dashboard are available to all four roles. Only billing specialists can access claims; only administrators can read audit logs.

## Chat

| Method and path | Input and result |
| --- | --- |
| `POST /chat/sessions` | Empty body or `{}` → `201`, `data.session` with `id`, `userId`, `createdAt`. |
| `GET /chat/sessions` | Owner's sessions, newest first. |
| `GET /chat/sessions/:id` | `data.session`. Missing and foreign sessions both return `404 CHAT_SESSION_NOT_FOUND`. |
| `GET /chat/sessions/:id/messages` | Owner's messages, oldest first, then ascending ID. |
| `POST /chat/sessions/:id/messages` | `{"content":"Explain SYN-CPT-001"}` → `201`. Trimmed text, 1–2,000 characters. No sender or user fields. |

Lists accept `page` (default 1) and `limit` (default 20, maximum 100). Read the array from `data` and pagination from `meta.{page,limit,total,totalPages}`.

Example after a provider failure:

```json
{
  "success": true,
  "data": {
    "userMessage": {"id": 41, "sessionId": 5, "sender": "USER", "content": "Explain SYN-CPT-001", "createdAt": "2026-12-20T12:00:00.000Z"},
    "assistantMessage": {"id": 42, "sessionId": 5, "sender": "ASSISTANT", "content": "No AI answer is available. Retry this question using its user message ID.", "createdAt": "2026-12-20T12:00:00.000Z"},
    "source": "FALLBACK",
    "retryMessageId": 41
  }
}
```

Retry with `{"retryMessageId":41}` at the same endpoint (`200`). A successful retry replaces the fallback in place. A completed turn returns `409 CHAT_ALREADY_ANSWERED` on another retry. Check history after a lost connection. The server reserves both rows under a session lock before calling the provider, so an in-flight reply can temporarily show the fallback. `LOCAL` identifies a clarification; `LLM_ASSISTED` identifies provider-selected evidence and guidance. Both have `retryMessageId: null`. History stores sender and content; `source` is returned on POST.

Use synthetic or de-identified questions only. Chat text is stored in PostgreSQL. Each question is evaluated independently. Local retrieval uses exact codes or description keywords (up to three hits per library), payer names for prior authorization, or procedure pairs for edits (up to four rules effective today UTC). The provider receives a fixed intent, optional code family, and indexed categories, flags and allowed rule outcomes. It selects up to four references and a guidance option. The server renders descriptions, policy conditions and synthetic labels locally. No transcript, raw reference strings, record, patient data, credentials in prompts, arbitrary model prose, SQL execution or claim actions enter this flow. Confirm coverage with the payer.

**Configuration:** `CHAT_RATE_LIMIT_MAX` defaults to 20 writes/minute per authenticated user. The counter is shared across Redis-backed API instances and is local in single-instance mode without Redis. `CHAT_LLM_TIMEOUT_MS` defaults to 30000. Chat reuses the coding provider; credentials are optional at startup. Unavailable, unconfigured, timed-out and invalid provider responses yield `FALLBACK`.

| `MEDCODE_LLM_PROVIDER` | Settings |
| --- | --- |
| `openai` (default) | `MEDCODE_LLM_API_KEY` or `OPENAI_API_KEY`; `MEDCODE_LLM_URL` for an HTTPS-compatible chat completions endpoint; `MEDCODE_LLM_MODEL` for the model. Requires JSON output. |
| `gemini` | `MEDCODE_LLM_API_KEY` or `GEMINI_API_KEY` and `MEDCODE_LLM_MODEL` naming a supported Gemini model. |
| `ollama` | Local loopback service with a pulled `MEDCODE_LLM_MODEL`. No API key. |

`MEDCODE_LLM_FALLBACK_MODEL` remains specific to clinical TXT analysis. Chat exposes failures for explicit retry.

## Dashboard

All three GETs accept optional inclusive `startDate` and `endDate` as UTC `YYYY-MM-DD`; invalid or reversed dates return `400 VALIDATION_ERROR`. Summary and statistics filter by encounter date, except approvals use account creation date. Recent activity uses analysis creation date. No patient, record text, claim details or amounts are included.

`GET /dashboard/summary` (billing example):

```json
{"success":true,"data":{"totalEncounters":8,"recordsAnalyzed":6,"pendingReviews":4,"potentialDenialRisks":1,"claimsRequiringFollowUp":3,"quickActions":["FOLLOW_UP_CLAIMS","VALIDATE_ENCOUNTER","ESTIMATE_REIMBURSEMENT","OPEN_CHAT"]}}
```

Counts cover `ANALYZED` records, `SUGGESTED` coding suggestions, and medium/high risk **rows** from each encounter's newest validation run by `createdAt`, then `id`. Legacy unscoped rows and low-risk placeholders are excluded. These are last-run statistics; workflow freshness checks still govern submissions. Requires the Phase 3 validation schema.

| Role | Additional summary field | Actions besides `OPEN_CHAT` |
| --- | --- | --- |
| ADMIN | `pendingApprovals` | `REVIEW_ACCOUNTS`, `VIEW_AUDIT_LOGS`, `MANAGE_PAYERS` |
| BILLING_SPECIALIST | `claimsRequiringFollowUp` | `FOLLOW_UP_CLAIMS`, `VALIDATE_ENCOUNTER`, `ESTIMATE_REIMBURSEMENT` |
| CODER | — | `ANALYZE_RECORD`, `VALIDATE_ENCOUNTER` |
| REVIEWER | — | `REVIEW_SUGGESTIONS`, `VIEW_REPORTS` |

`GET /dashboard/statistics` (only billing receives `claimStatus`):

```json
{"success":true,"data":{"encounterStatus":{"OPEN":5,"CLAIM_SUBMITTED":3},"claimStatus":{"REJECTED":3}}}
```

`GET /dashboard/recent-activity?limit=10` (newest first; default 10, maximum 50):

```json
{"success":true,"data":{"analyses":[{"id":17,"status":"ANALYZED","createdAt":"2026-12-20T12:00:00.000Z"}]}}
```

Empty results use zero counts, `{}` status maps and `[]` activity. Treat absent status keys in an authorized map as zero.

## Follow-up and audit

`GET /claims/follow-up?page=1&limit=20` returns the paginated billing queue with optional `encounterId`. It enforces `PENDING_INFO` or `REJECTED`, including future due dates. Use `needsFollowUp`, `followUpDate` and `revision` for display and correction. The existing `GET /claims?needsFollowUp=true` remains supported.

Run **one** development worker separately from `backend` with `node src/modules/claims/claim.worker.js` (optional `--once`). Enable with `CLAIM_WORKER_ENABLED=true`, set `CLAIM_WORKER_USER_ID` to a dedicated approved active billing account, and optionally set `CLAIM_WORKER_INTERVAL_MS` (default 60000; 1000–86400000). Disabled by default, including tests. Production is blocked. Each pass rechecks the account and scans mock receipts in batches of 50. The next pass starts after completion plus the interval. Failed checks retry on the next pass. SIGINT/SIGTERM stop scheduling and let the current claim finish.

Status, history and audit writes share a transaction. Pending and rejected claims pause for billing with a date two UTC days later. `PATCH /claims/:id` supplies missing authorization or corrects a rejection. Confirm a corrected claim via `POST /claims/:id/submit`. Polling stops at `PAID`, `DENIED` or `CLOSED`; an explicit appeal can reopen tracking. See [claim workflow](kan7-handover.md). No external gateway or notifications.

`GET /audit-logs` accepts `userId`, `action`, `entity`, `startDate`, `endDate`, `page`, `limit`; use ISO timestamps for precise inclusive bounds. Worker events use the billing actor and null IP. Chat actions record session IDs only. See [audit logging](audit-logging.md).
