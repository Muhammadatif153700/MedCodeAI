# Deliverable 5 — MedCodeAI on Render

**Hosted academic demo:** [Frontend](https://medcodeai-frontend.onrender.com/login) · [Express health](https://medcodeai-backend.onrender.com/api/v1/health) · [FastAPI readiness](https://medcodeai-ml.onrender.com/ready)

The approved Neon database is migrated and seeded. The public login and synthetic workflow through simulated payment passed. Render Events confirmed backend commit `08a559e` live.

## Source and architecture

`git fetch origin dev` confirmed baseline `fa6978e1ad55cd1163edbf1018a61f131d820375`. The deployment checkpoint is on `deployment/phase14-public-https`. Render builds the Dockerfiles in [`render.yaml`](../render.yaml); local development still uses [`docker-compose.yml`](../docker-compose.yml).

| Resource | Configuration |
| --- | --- |
| `medcodeai-frontend` | Free Next.js Docker web service, managed HTTPS. Render supplies the backend origin at build time; the image builds with `NEXT_PUBLIC_API_BASE_URL` set to that origin plus `/api/v1`. |
| `medcodeai-backend` | Free Docker web service. The supervisor waits for both loopback Express replicas before Nginx binds Render's `PORT`. Nginx round-robins requests without replaying failures. The supervisor drains Nginx then both APIs on SIGTERM; the API replicas do not run claim workers. |
| `medcodeai-ml` | One FastAPI process, with both pinned v2 models, docs disabled, and authenticated inference. Free web services cannot receive Render private traffic, so Express uses the ML service's managed HTTPS origin and a dedicated bearer token. |
| `medcodeai-redis` | Same-region Free Render Key Value; Redis-compatible internal `redis://` URL, external access disabled, no-eviction policy. Redis remains required for shared limiting and cache behavior. |
| Neon and Groq | Dedicated synthetic PostgreSQL database. A separate `bytea` table stores uploads in the same transaction as metadata and audit; storage is shared and durable across API restarts. Existing local files keep the filesystem path. Groq is accessed by Express only. |

The Blueprint creates no paid resources. Render Free has cold starts, shared quotas and a 512 MB web-service memory limit. Render Key Value's Free tier loses cache and rate-limit counters on restart. Confirm the API container has enough memory during a real PDF/Groq demo; its two processes share the same instance and failure domain.

## Local verification

| Check | Result |
| --- | --- |
| `render.yaml` against [Render's current JSON Schema](https://render.com/schema/render.yaml.json) and `docker compose config --no-env-resolution --quiet` | Passed. Render workspace validation is part of the Dashboard creation step. |
| `docker build --check ./backend`, `./frontend` and `./ml-service` | All three Dockerfiles passed, with no warnings. |
| Next.js `npm run build` with an HTTPS API fixture, and `npm run test:redux` | Production build passed; the compiled browser assets contain the configured HTTPS API base; 9 Redux checks passed. |
| Production `node src/server.js` with isolated Docker Redis | Express and `/api/v1/health/redis` worked without connecting to PostgreSQL. |
| Prisma `validate`, `generate`, and offline `migrate diff --from-schema-datamodel … --to-schema-datamodel … --script` | Passed; generated SQL matches the additive upload table and foreign key. No PostgreSQL connection or database writes were performed. The demo guard accepted one syntactically correct fixture and rejected five invalid targets before connecting. |
| Targeted Jest: records, route registration, Bloom, Groq and seed | 50 passed; the route registration test confirmed **117 API operations**. `node scripts/validate-openapi.js` confirmed the 34-operation Swagger subset. |
| `render_models.py pack`, `pip check`, and `pytest -q tests/test_api.py tests/test_registry.py` | All four approved artifact digests verified, and one-at-a-time byte modifications were rejected for all four. No broken requirements in the pinned local environment; 71 targeted FastAPI tests passed. A local FastAPI HTTP test loaded the two approved v2 models, accepted both authenticated requests, rejected unauthenticated requests and returned 404 for docs. |

All three Docker images built locally and ran under a 512 MiB memory limit:

- Frontend: `docker build --build-arg RENDER=true --build-arg MEDCODE_API_ORIGIN=https://backend.example.invalid ./frontend`. `/login` returned 200, and compiled browser JavaScript contained the HTTPS API base.
- FastAPI: `docker build ./ml-service`. Both pinned v2 models loaded from the read-only secret file. Both authenticated inference routes returned 200, unauthenticated requests returned 401, and docs returned 404. Observed memory after inference: 104.8 MiB.
- Backend: `docker build --build-arg BACKEND_IMAGE=render ./backend`. The initial smoke found a startup race, so Nginx now waits for both Express replicas before opening its listener. The first HTTP Redis readiness probe passed on the rerun. Nginx logged **5 of 10** successful health requests on each replica. Exact-origin CORS, blocked docs, and the hidden instance header passed. `nginx -t` passed, the supervisor exited 0, and both replicas handled SIGTERM. Observed memory during health checks: 106.5 MiB. No PostgreSQL connection or persistence test was performed.

Hosted request distribution and upload storage were subsequently verified below. Peak resource use during the full hosted workflow and retrieval after a restart were not measured.

## Dedicated Neon deployment evidence

- The owner approved the separate `MedCodeAI-Deployment` project, database `medcodeai_demo`, and role `medcodeai_demo_owner`. `git check-ignore` and `git ls-files` confirmed `backend/.env.demo` is ignored and untracked. All six settings passed validation after normalizing the endpoint ID to exclude the pooler suffix. Both connections returned the expected database and role with zero non-system relations before writes.
- `npm ci`, `npm run prisma:generate`, and `node scripts/render-demo-db.js verify` passed. Initial `status` listed exactly five pending migrations. `deploy --confirm-demo` applied all five, the subsequent `status` reported the schema up to date, and `seed --confirm-demo` completed. PostgreSQL migration history independently confirmed five completed, non-rolled-back migrations. The five custom integrity constraints and the upload table's `bytea` column, primary key, and cascading foreign key were verified.
- The four approved roles each returned HTTP 200 for login and JWT-authenticated identity through a loopback Express service connected to the approved demo database. All nine checked reference catalogs contained seeded rows. The only writes were to this dedicated target, including the login audit entries. No credentials or tokens were logged.
- Later direct reconnections were intermittent from the workstation; the direct identity was reconfirmed on a retry. Pooled connectivity passed the database and login checks. No migration or seed was repeated. `npm audit --omit=dev` reported five high and one moderate finding in the existing runtime dependency set; this deployment uses synthetic data.
- `render_models.py pack` verified all four pinned model files. The local bundle is `C:\Users\Ali\AppData\Local\Temp\opencode\medcodeai-models.json` (25,912 bytes). The backend Docker image was verified at code checkpoint `08a559e`; the remote branch was one commit behind (`e33d091`) when checked. Publish the newer checkpoint before creating or syncing the Blueprint.

## Owner setup

1. **Publish the branch** from the repository root:

   ```powershell
   git push -u origin deployment/phase14-public-https
   ```

2. **Create an isolated Neon target.** Sign in at [Neon Console](https://console.neon.tech), choose **New Project**, and use an empty Free project dedicated to Deliverable 5. Do not branch from a database with existing data. Use database name `medcodeai_demo` and owner `medcodeai_demo_owner`. Neon normally creates the `<database>_owner` role when a project is initialized with that database name. If the setup wizard uses a default database, use **Postgres database → Roles → Add role** and **Databases → Add database**, selecting the new owner. The separate project is the isolation boundary for this migration-capable account. Do not enter a payment method or upgrade.

3. **Confirm the endpoint before writes.** This step is complete for the current approved project; run the write commands below only when setting up a newly approved, empty target. In the new Neon project select **Connect**, then the demo branch, database and role. Copy the pooled string to `DATABASE_URL` and switch pooling off to obtain `DIRECT_URL`; both must use `sslmode=require`. For the pooled URL, append `&connection_limit=2` if not already configured so each API process uses a small pool. `DEMO_DB_ENDPOINT` is the `ep-…` ID from that direct hostname. Keep the strings private. Copy `backend/.env.demo.example` to `backend/.env.demo` and enter the three settings plus three strong, distinct passwords for `SEED_ADMIN_PASSWORD`, `SEED_STAFF_PASSWORD` and `SEED_PENDING_PASSWORD`. Use private values without shell or dotenv quoting ambiguities; do not upload this file to Render.

   Before running the two write commands, confirm that this endpoint belongs to the newly created, empty demo project. The wrapper checks both URL targets, runs `SELECT current_database(), current_user` on both connections, and requires explicit write confirmation. On a fresh database, initial `status` can report unapplied migrations with a nonzero exit status. The final `status` must say the schema is up to date.

   ```powershell
   Set-Location backend
   npm ci
   npm run prisma:generate
   node scripts/render-demo-db.js verify
   node scripts/render-demo-db.js status
   node scripts/render-demo-db.js deploy --confirm-demo
   node scripts/render-demo-db.js status
   node scripts/render-demo-db.js seed --confirm-demo
   Set-Location ..
   ```

   `deploy` invokes `prisma migrate deploy`. The four accepted migrations are unchanged; `20261228000000_medical_record_blobs` adds only the upload table and foreign key. Seed is a one-time operator command using the repository's synthetic fixtures, with no startup seed or reset. Demo logins:

   | Role | Account | Password setting |
   | --- | --- | --- |
   | ADMIN | `admin.demo@medcodeai.local` | `SEED_ADMIN_PASSWORD` |
   | CODER | `coder1.demo@medcodeai.local` | `SEED_STAFF_PASSWORD` |
   | REVIEWER | `reviewer1.demo@medcodeai.local` | `SEED_STAFF_PASSWORD` |
   | BILLING_SPECIALIST | `billing1.demo@medcodeai.local` | `SEED_STAFF_PASSWORD` |

4. **Create the Blueprint.** Sign in at [Render Dashboard](https://dashboard.render.com). Choose **New → Blueprint**, connect GitHub and authorize Render for `Muhammadatif153700/MedCodeAI`, then choose **Connect**. Select **Branch** `deployment/phase14-public-https` and **Blueprint Path** `render.yaml`. Verify all four resources are Free and that Render will create new demo resources, rather than adopting unrelated existing resources. The initial form prompts for these backend settings:

   | Key | What to enter |
   | --- | --- |
   | `DATABASE_URL`, `DIRECT_URL`, `DEMO_DB_ENDPOINT` | The approved Neon settings from step 3. |
   | `MEDCODE_LLM_API_KEY` | The approved Groq API key. If needed, use **API Keys → Create API Key** in [Groq Console](https://console.groq.com/keys). |
   | `CORS_ORIGINS` | The exact Render frontend origin if already assigned. Otherwise temporarily enter the reserved placeholder `https://frontend.example.invalid`; cross-origin browser requests will remain blocked until step 6. |

   Choose **Deploy Blueprint**. Render generates `JWT_SECRET` and the shared `ML_SERVICE_TOKEN`. The Blueprint sets `NODE_ENV`, `PORT`, `REDIS_MODE`, `REDIS_URL`, `MEDICAL_UPLOAD_STORAGE`, `ML_API_URL`, `ML_API_TIMEOUT_MS`, `MEDCODE_API_ORIGIN`, and the Groq provider/model/URL. Leave those values and the disabled claim workers and production instance header as configured. Key Value is created and wired by the Blueprint; no storage account is needed.

5. **Provision the models securely.** From the repo root on the machine holding the four approved files:

   ```powershell
   $bundle = Join-Path $env:TEMP 'medcodeai-models.json'
   py -3.14 .\ml-service\render_models.py pack $bundle
   ```

   A successful pack checks all four digests. In Render, open **medcodeai-ml → Environment → Secret Files → Add file**. Set **File name** to `medcodeai-models.json` and paste the contents from the local bundle into **Contents**. Select **Done → Save, rebuild, and deploy**. The first ML deployment may fail before this file exists. The runtime rechecks the approved digests, then loads the two models with a single Uvicorn process. Confirm the ML service is **Live** and its HTTPS `/ready` returns `ready: true` for both v2 models. `/docs` and `/openapi.json` should return 404; a valid inference request without the token should return 401. Delete the temporary local bundle after setup.

6. **Finish HTTPS and CORS.** Open **medcodeai-frontend** in Render and copy the HTTPS URL from the service header. Use that exact origin in **medcodeai-backend → Environment → Edit → CORS_ORIGINS**, with no trailing slash. Choose **Save and deploy**. This is a backend redeploy only. If the frontend's first build ran before the backend URL reference was populated, check `MEDCODE_API_ORIGIN` in **medcodeai-frontend → Environment** and choose **Manual Deploy → Deploy latest commit** after the reference is present. A changed backend URL requires a frontend rebuild. Do not substitute a localhost URL. In each service's **Events** and **Logs** confirm the deployment is Live. Open the frontend service-header URL in a browser; warm the ML `/ready` first if it has been idle.

## Hosted acceptance

| Check | Result | Evidence |
| --- | --- | --- |
| HTTPS, API, PostgreSQL and Redis | PASS | Frontend, `/health`, `/health/db` and `/health/redis` returned 200. Redis was connected in required mode. The hosted administrator login audit ID and timestamp matched the record in the approved `medcodeai_demo` Neon database. |
| CORS and public routes | PASS | The exact frontend origin received 204 with the matching allow-origin header; another origin received 403 without it. Express and FastAPI docs returned 404, the production instance header was absent, and unauthenticated ML inference returned 401. |
| FastAPI and v2 models | PASS | `/ready` returned 200 with `synthetic-compatibility-v2` and `synthetic-denial_risk-v2`. The first sampled ML readiness probe took 26.6 seconds versus 0.45 seconds on a warm repeat. Render spin-down state was not independently confirmed. |
| Four roles, JWT and RBAC | PASS | All four role logins and `/auth/me` returned 200. Anonymous `/auth/me` returned 401; out-of-role audit and claims requests returned 403. No credentials or tokens were logged. |
| Synthetic intake and upload durability | PASS for storage and retrieval | Patient 11, provider 6, encounter 16 and PDF record 2 were created. The authorized download and Neon blob each matched all 2,210 bytes. Anonymous download returned 401. Restart persistence was not exercised. |
| Groq coding and reviewer approval | PASS | Groq `openai/gpt-oss-120b` persisted analysis 2 with one symptom, one service, one duration and seven terminology entries. The reviewer accepted `M17.11`, `73562` and `RT`. Those three catalog entries were added through the admin API for this synthetic encounter; existing entries were not overwritten. |
| Validation and reimbursement | PASS | Run 1 passed in `RULES_AND_ML` mode, reported both v2 versions and `MEDIUM` ML risk, and reached `VALIDATED` after billing acknowledgment. No rate matched `73562`; the USD `0.00` subtotal excludes the unpriced service. |
| Simulated claim and follow-up | PASS | Claim 2 entered follow-up after a simulated rejection. Correction and resubmission led through acceptance to simulated `PAID`. No real payer or payment was involved. |
| Report, dashboard, chat and audits | PASS | Report 1 exported a 4,799-byte PDF. Dashboard summary loaded. Chat session 1 saved and reloaded two messages for the first question; a second user was denied access. A follow-up against a seeded ICD-10 reference returned `LLM_ASSISTED`. The administrator found upload, analysis, submission and report-export audit events. |
| Redis reference cache and Bloom | PASS | The same reference query returned `MISS`, then `HIT`. An authorized refresh produced three fresh Redis-backed Bloom snapshots: ICD-10 6 items, CPT 6, and HCPCS 3. |
| Nginx hosted traffic split | PASS | Ten hosted requests to `/api/v1/health/` returned 200. Render backend logs for 09:09:09–09:09:13 UTC on 2026-12-28 attributed five requests to `127.0.0.1:5101` and five to `127.0.0.1:5102`. |
| Dashboard, Redux and responsive layout | PASS | All four roles reached their dashboards in Chrome and loaded summary data over HTTPS. The Redux-controlled rail changed the administrator layout. At 1440 px desktop and 390 px mobile there was no page-width overflow in the sampled dashboard; mobile navigation remained reachable. The four-role pass captured zero uncaught browser exceptions or `console.error` calls. |
| Restart retrieval and Render cold-start lifecycle | PENDING | Uploaded bytes were verified in Neon and through the public download endpoint. No Render service was restarted for acceptance, and the slow first FastAPI response did not independently prove spin-down. |

Desktop and mobile screenshots of the synthetic administrator dashboard were saved locally as `medcodeai-render-admin-desktop.png` and `medcodeai-render-admin-mobile.png` under `%LOCALAPPDATA%\Temp\opencode`. The synthetic encounter and its dependent evidence were retained for the demo. No migration, reseed or database reset was run during public acceptance. Historical local evidence is separate in [final requirements compliance](final-requirements-compliance.md).

## Rollback

For a first deployment, disable Blueprint auto-sync under **Blueprint → Settings** and suspend the public web services in **Settings**. Keep the Neon database and Redis resources. For later deployments use **Events → last verified deploy → Rollback** for the affected Docker services. Prefer a known image that already supports PostgreSQL-backed uploads; older local-only images cannot retrieve those records. Preserve the additive migration and uploaded bytes. Before deploying subsequent migrations, verify the Neon restore option for the dedicated project. Do not reset or reverse schema changes during an application rollback.
