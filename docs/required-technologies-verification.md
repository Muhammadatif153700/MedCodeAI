# Phase 11 — Required technologies

MedCodeAI retains its PostgreSQL-backed JWT authentication and adds Redis, Redux Toolkit, Bloom filters, and a two-instance Nginx entry point. The local Compose stack targets synthetic data on an already provisioned Neon database; it runs no migrations or seeds.

```mermaid
flowchart LR
    UI["Next.js workspace<br/>Redux UI state; JWT in memory"]
    N["Nginx :8088<br/>round-robin"]
    A["Express backend-1"]
    B["Express backend-2"]
    R["Redis<br/>reference cache, shared limiters, Bloom snapshots"]
    PG["Neon PostgreSQL<br/>users, catalogs, clinical and claim state"]
    F["Shared medical upload volume"]
    UI -->|Bearer JWT| N
    N --> A
    N --> B
    A & B --> R
    A & B --> PG
    A & B --> F
```

## Implementation and viva

| Technology | Implementation and code | Viva answer |
|---|---|---|
| JWT | [`jwt.util.js`](../backend/src/modules/auth/jwt.util.js#L11) signs HS256 tokens with a user subject and `tv` claim and checks issuer, audience, signature and expiry. [`auth.middleware.js`](../backend/src/middleware/auth.middleware.js#L13) reloads the user and checks approval, active status, role and token version; [`rbac.middleware.js`](../backend/src/middleware/rbac.middleware.js) checks route permissions for ADMIN, CODER, REVIEWER and BILLING_SPECIALIST. | A valid signature does not prove the account is still active. Both instances use the same JWT settings and PostgreSQL user row. Changing the password increments the token version and invalidates old tokens on either instance. |
| Redis | [`redis.js`](../backend/src/config/redis.js#L58) creates one official Node Redis client per process; [`server.js`](../backend/src/server.js#L16) connects before accepting traffic and closes HTTP, Redis and Prisma on shutdown. [`reference-cache.js`](../backend/src/services/reference-cache.js#L47) loads reference reads from PostgreSQL on a miss, with expiration and shared generation rotation after mutations. [`rate-limit.store.js`](../backend/src/middleware/rate-limit.store.js#L14) shares API, auth and chat counters. | Redis shares short-lived state and counters. PostgreSQL remains the source for coding, validation, reimbursement and claim decisions. Cache failures can briefly leave stale reference displays until TTL expiry; they cannot validate a claim. |
| Redux Toolkit | [`app/layout.js`](../frontend/src/app/layout.js) mounts [`StoreProvider`](../frontend/src/store/provider.js#L7); [`makeStore`](../frontend/src/store/index.js#L12) registers workflow, coding, libraries and workspace slices. The [`encounter selector`](../frontend/src/features/validation/encounter-selector.js#L29) can resume a recent selection; [`coding`](../frontend/src/features/coding/coding.js#L58) uses stored filters and evidence controls; the [`code library`](../frontend/src/features/libraries/code-library-panel.js#L21) stores per-catalog search and pages; [`AppShell`](../frontend/src/components/layout/app-shell.js#L63) uses the rail setting. [`AuthProvider`](../frontend/src/context/auth-context.js#L11) resets all slices at logout and successful session replacement. | Redux coordinates UI state across screens. The URL still controls explicit deep links and the API still supplies records and permissions. The store has no JWT or clinical records, no persistence, and DevTools are disabled. |
| Bloom filter | [`bloom-filter.js`](../backend/src/services/bloom-filter.js) allocates a bit array and derives multiple positions from SHA-256. [`code-membership.js`](../backend/src/services/code-membership.js#L104) reads code identifiers from PostgreSQL and publishes separate ICD-10, CPT and HCPCS snapshots. Shared generations and conditional publication prevent an older build from replacing a newer generation. [`getCode`](../backend/src/modules/payers/payers.service.js#L649) uses the filter on exact code lookups. | A possibly-present result can be a false positive, so PostgreSQL checks the full row. An absent hint uses a key-only PostgreSQL query, eligible for an index-only plan. Even a stale negative cannot hide a new code. If the filter is unavailable, the normal row query runs. |
| Nginx | [`docker-compose.yml`](../docker-compose.yml) starts two Express processes from the same [`backend/Dockerfile`](../backend/Dockerfile), plus Redis, Nginx and the [`frontend`](../frontend/Dockerfile). [`nginx.conf`](../infra/nginx/nginx.conf) and [`nginx.local.conf`](../infra/nginx/nginx.local.conf) use plain round-robin and replace forwarded IP headers. Compose health checks liveness, DB and Redis on each backend. | Either instance can handle a request with the same JWT and durable data. A peer failure can produce a 502 on the request that detects it; later requests go to the surviving peer. Nginx does not automatically replay requests. |

### Operational details

- Reference cache data is limited to reference endpoint responses: code lists, modifiers, payers, plans, rules, claim edits and rates. Clinical records, notes, credentials and validation results are excluded. Old cache generations expire naturally. If Redis cannot acknowledge invalidation, the committed write still succeeds with `X-Reference-Cache-Invalidated: false`; affected displays can remain stale for the configured TTL. Direct SQL or catalog imports do not invoke the API invalidation hooks.
- `GET /api/v1/health/bloom` reports snapshot metadata. `POST /api/v1/payers/bloom/refresh` is admin-only. New and removed codes trigger snapshot refresh after PostgreSQL commits. A matching Redis generation means the snapshot matches the last successfully published generation; out-of-band changes and outages can still make it incomplete. This is why PostgreSQL also verifies negative hints.
- Nginx has a 15 MiB body limit for base64 uploads; Express permits 15 MiB only for `POST /api/v1/records` and limits the generic parser to 1 MiB. Nginx upstream timeouts are 5 seconds to connect and 95 seconds to send/read. Backend ports are private in Compose; the local smoke binds them to loopback. Trust one hop only when clients reach the API via the Nginx boundary. Compose disables workers on both APIs. To run the mock worker, start one dedicated CLI process with its approved billing service account.

## Environment and startup

| Setting | Use |
|---|---|
| `DATABASE_URL`, `DIRECT_URL` | Approved pooled/direct Neon URLs. Both instances use the same database. |
| `JWT_SECRET`, `JWT_EXPIRES_IN`, `JWT_ISSUER`, `JWT_AUDIENCE` | Existing JWT settings shared by both instances. |
| `PORT`, `API_BIND_HOST`, `CORS_ORIGINS`, `NEXT_PUBLIC_API_BASE_URL` | API bind address and port, allowed frontend origin and browser API base URL. The frontend base is a build-time setting for production builds. |
| `REDIS_MODE`, `REDIS_URL`, `REDIS_KEY_PREFIX`, `REDIS_CONNECT_TIMEOUT_MS` | `disabled` uses single-process rate limiting and no Redis cache. `optional` can start in single-instance fallback if Redis is unreachable; restart to enable Redis in that case. `required` fails startup without Redis. A running Redis-backed limiter returns 503 on Redis failure. Use a shared prefix per deployment and a private Redis URL. |
| `REFERENCE_CACHE_TTL_SECONDS`, `BLOOM_EXPECTED_ITEMS`, `BLOOM_FALSE_POSITIVE_RATE` | Defaults: 300 seconds, 2,000 expected entries per namespace, and 1%. A namespace larger than the configured capacity is resized when rebuilt. |
| `TRUST_PROXY_HOPS`, `INSTANCE_ID`, `EXPOSE_INSTANCE_ID` | Use 0 for direct and 1 for the private Nginx upstream. `X-MedCodeAI-Instance` requires development mode and explicit opt-in. |
| `MEDICAL_UPLOAD_DIR`, `CLAIM_WORKER_ENABLED` | Shared upload path for both API instances; keep the worker disabled on the API services. |

Keep local values in ignored files such as `backend/.env` and `backend/.env.test`. For ordinary Windows startup use the [team setup guide](frontend-team-setup.md): `.\scripts\setup-backend.ps1 -CheckOnly`, `node backend/scripts/start-dev.js`, and `npm run dev` from `frontend/`. With Docker, use the [README's Compose setup](../README.md#load-balanced-local-setup). To see instance headers in that local Compose demo, set `MEDCODE_API_NODE_ENV=development` and `MEDCODE_EXPOSE_INSTANCE_ID=true` in the shell before starting.

### Windows verification without Docker

1. Use a trusted local Redis service and a separate disposable Redis instance bound only to `127.0.0.1:6399`. A Windows Redis port or Redis in WSL can supply the listener. For a disposable native executable: `redis-server.exe --bind 127.0.0.1 --port 6399 --save "" --appendonly no --protected-mode yes`. Confirm `redis-cli.exe -p 6399 ping` returns `PONG`. On a Docker-enabled machine, `docker run --rm -p 127.0.0.1:6399:6379 redis:7-alpine` is an alternative for this smoke.
2. Install or extract Nginx for Windows. Set `$env:PHASE11_NGINX_EXE` to the absolute path of `nginx.exe`. Ports 5101, 5102, 5103 and 8088 must be available. Use a separate Nginx installation whose master is not running elsewhere.
3. Run `node scripts/phase11-smoke.js` from `backend/`. The [smoke runner](../backend/scripts/phase11-smoke.js) reads the existing guarded `backend/.env.test`, starts two private API processes and Nginx, writes and removes one real synthetic test catalog row, and shuts down those processes. Normal audit history for the synthetic operations is retained. It uses Redis DB 15 and cleans its own unique prefix. The script briefly pauses the disposable Redis server to verify fail-closed behavior.

## Live demonstration

1. **JWT:** Sign in with an approved synthetic user and request `/auth/me` with the JWT kept private. Show the same authenticated response on each instance. Run `npm run test:integration` from `backend/` on the approved test database to demonstrate expiry, account and password invalidation with disposable fixtures.
2. **Redis:** Run the Windows smoke or make two identical authenticated `GET /api/v1/payers/hcpcs?page=1&limit=1` requests. Observe `MISS` and `HIT`; after TTL, observe `MISS`. Create and then delete a synthetic code as Admin to demonstrate generation invalidation. Use `/health/redis` to show connectivity.
3. **Redux:** In Coding Libraries, search CPT, switch to HCPCS, then return to CPT. Select an encounter in Claim Validation and open Denial Risk without an encounter parameter; use **Resume encounter**. In AI Coding, submit encounter and status filters. Sign out and sign in to verify the filters and workspace preferences reset. `npm run test:redux` runs the store smoke checks.
4. **Bloom:** Refresh as Admin, inspect the three namespaces at `/health/bloom`, then look up an existing and a missing code. Create a synthetic test code, read it through the other instance, and remove it. Run `npx jest --runInBand tests/phase11Bloom.test.js` from `backend/` to see the measured false-positive rate.
5. **Load balancing:** Use development instance headers and repeat `/auth/me` ten times through Nginx. Stop one backend, repeat the requests, and verify `/health/db` and an authenticated reference listing on the survivor. The Windows smoke automates this sequence.

## Verification evidence

| Check | Observed result |
|---|---|
| Backend mocked suite | **394 tests passed across 38 suites**, including the existing auth/RBAC and synthetic coding-to-claim workflow. |
| Guarded PostgreSQL integration | **29 tests passed across 13 suites** on `medcodeai_test`. Verified auth and password revocation, payer/coding/validation changes, claim submission and concurrency, the scoped mock-payer worker, and report persistence/export auditing. No migrations or seeds were run. |
| Bloom probability test | 502 false positives in 50,000 known-negative probes: **1.004%** against a 1% target. Inserted members were found; tests also exercised duplicate insertion, stale/failed refreshes and PostgreSQL rechecks. |
| Redis and Nginx HTTP smoke | Nginx 1.28.0 on Windows and two Node processes used Redis 5.0.14.1 on port 6399. Ten authenticated proxied requests split **5/5**. Cache headers across instances were **MISS → HIT → MISS** after TTL. Shared snapshots contained **26 ICD-10, 14 CPT, 7 HCPCS** codes before the disposable mutation; create/duplicate/delete checks returned **201/409/200** and the other instance reflected add/remove. |
| Rate limiter and proxy IP | Across both backends, invalid login attempts returned **401, 401, 401, 429** after one successful login; changing the caller's forwarded IP header did not change the counter. Required-mode startup exited with code 1 when Redis was unavailable; a paused Redis caused an HTTP **503**. |
| Backend failure | After stopping backend 2, five of six authenticated requests returned **200** from backend 1; the request detecting the stopped peer returned **502**. Database readiness and an authenticated reference read succeeded afterward. |
| Frontend | ESLint passed, production build passed, and the Redux store smoke passed **9 checks**. A Chrome session against the guarded API confirmed per-tab search, encounter resume across modules, coding filters reaching the records API, and state reset after sign-out and re-login. |
| Compose | YAML parsed; Docker was unavailable on the Windows host. Docker builds, container DNS and the shared named upload volume were not exercised. The HTTP evidence used real Windows Nginx rather than Compose. |

## Change map

- **Backend:** Redis lifecycle and environment under [`src/config`](../backend/src/config); limiters in [`app.js`](../backend/src/app.js), [`auth.routes.js`](../backend/src/modules/auth/auth.routes.js), and [`chat.routes.js`](../backend/src/modules/chat/chat.routes.js); new cache and Bloom components under [`src/services`](../backend/src/services); reference integration in [`src/modules/payers`](../backend/src/modules/payers); monitoring in [`src/routes/index.js`](../backend/src/routes/index.js); environment templates and backend dependency files.
- **Frontend:** [`src/store`](../frontend/src/store), the root layout and auth context, AppShell, coding and code library screens, and the shared encounter picker with validation, denial-risk and reimbursement screens; frontend dependency files and [`scripts/redux-smoke.mjs`](../frontend/scripts/redux-smoke.mjs).
- **Infrastructure and verification:** Compose, both Dockerfiles and `.dockerignore` files, both Nginx configs, [`phase11-smoke.js`](../backend/scripts/phase11-smoke.js), [`phase11Bloom.test.js`](../backend/tests/phase11Bloom.test.js), route inventory tests, README and API contract.
- **Added dependencies:** `redis@4.7.1`, `rate-limit-redis@4.3.1`, `@reduxjs/toolkit@2.17.0`, `react-redux@9.3.3`. Bloom uses Node's built-in buffers and hashing.
