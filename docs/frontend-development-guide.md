# MedCodeAI frontend development

This foundation supplies real login and registration, role-aware navigation, client infrastructure and shared UI primitives. Business module links are explicitly marked **In development**. The dashboard is currently a workspace launcher; it shows no invented metrics. See the [112-operation API contract](frontend-api-contract.md) and [backend team setup](frontend-team-setup.md).

Verified UI captures: [desktop sign-in](frontend-screenshots/desktop-sign-in.png), [Reviewer workspace](frontend-screenshots/desktop-workspace.png), [mobile dark theme](frontend-screenshots/mobile-dark-workspace.png).

## Start locally on Windows

After the foundation branch is published:

```powershell
git clone --branch feature/frontend-foundation https://github.com/Muhammadatif153700/MedCodeAI.git
Set-Location MedCodeAI
.\scripts\setup-backend.ps1
```

Configure your personal synthetic Neon branch and `backend/.env` per the backend guide. Run the existing backend in one terminal:

```powershell
node backend/scripts/start-dev.js
```

Use Node.js 24 and npm 11. In another terminal at the repository root:

```powershell
Set-Location frontend
if (!(Test-Path .env.local)) { Copy-Item .env.example .env.local }
npm.cmd ci
npm.cmd run dev
```

Open `http://localhost:3000`. The only frontend setting is `NEXT_PUBLIC_API_BASE_URL` (default `http://localhost:5000/api/v1`). It is public and compiled in at build time. Restart after changing it. In the backend's ordinary private `.env`, set `CORS_ORIGINS` to the exact browser origin, e.g. `http://localhost:3000`; include `http://127.0.0.1:3000` only if you use that host. No browser request needs a DB URL, signing secret, Groq key or ML service token. Python and Groq are optional and can be enabled independently by the backend launcher; do not use the shared verification database for development.

To diagnose connectivity from another terminal, run `Invoke-RestMethod http://localhost:5000/api/v1/health`, then `Invoke-RestMethod http://localhost:5000/api/v1/health/db`.

```powershell
npm.cmd run lint
npm.cmd run build
npm.cmd run start
```

Run the last command only after stopping `npm run dev` or choosing another port.

## Structure and ownership

| Directory | Responsibility |
|---|---|
| `src/app/` | Next.js App Router pages, route layouts and global tokens |
| `src/app/(workspace)/` | Protected pages. Real routes override the shared `[module]/page.js` placeholder |
| `src/components/ui/`, `src/components/layout/` | Shared primitives and shell. Keep feature details out |
| `src/features/` | Feature components, forms, adapters and UI state |
| `src/services/`, `src/hooks/` | API transport, auth calls and shared request hooks |
| `src/context/`, `src/lib/` | Auth/toasts and shared role/navigation metadata |

| Owner | Tickets | Exclusive routes and feature directories (under `src/features/`) |
|---|---|---|
| **Muhammad Ali** | KAN-63, KAN-65 | `/records` → `records/`; `/coding` → `coding/`; `/review` → `review/` |
| **Farhan** | KAN-64, remaining KAN-66 | `/patients` → `patients/`; `/providers` → `providers/`; `/encounters` → `encounters/`; `/profile` → `profile/`; `/users` → `users/` |
| **Muhammad Atif** | KAN-67, KAN-68 | `/payers` → `payers/` (including `/payers/plans`, `/payers/rules`, `/payers/claim-edits`, `/payers/rates`); `/libraries` → `libraries/`; `/validation` → `validation/`; `/denial-risk` → `denial-risk/`; `/reimbursement` → `reimbursement/` |
| **Abdul Haseeb** | KAN-69, KAN-70 | `/dashboard` and `workspace/` launcher replacement → `dashboard/`; `/claims` → `claims/`; `/follow-up` → `follow-up/`; `/reports` → `reports/`; `/chat` → `chat/`; `/audit-logs` → `audit-logs/` |

Put each owned page at `src/app/(workspace)/<route>/page.js`, and keep its nested pages under that same folder. Place feature-only components in the corresponding feature directory. Owners should not edit other routes, the shared placeholder, auth, shell, dependency lockfile or navigation in their ticket PRs without coordinating a small shared PR first. For Atif's payer subpages, check the API contract: a coder can open the payer group but not the rules or rate-reference lists. Likewise, checking a route role doesn't grant all mutations within a module.

Coordinate branch publication before branching:

```powershell
git fetch origin
git switch -c feature/kan-63-ui origin/feature/frontend-foundation
```

Each teammate chooses a unique branch name. While the foundation PR is open, compare dependent work against the foundation branch for review. After merge, update from fetched `origin/dev` on your ticket branch and target `dev` for your module PR. If the foundation was squash-merged, replay only your module commits on a fresh topic branch from `origin/dev`; do not force-push shared branches. Keep backend and shared infrastructure changes in separate commits/PRs.

## Design conventions

The visual treatment is temporary pending approved references. Change `src/app/globals.css` first: `--font-body`, `--body-size`, `--title-size`, `--space-sm`, `--space-md`, `--page-padding`, `--control-radius` and `--surface-radius` are shared defaults. Keep feature-specific styling local.

- Clinical navy `#102538`, teal action `#08756d`, ink `#142437` and neutral background `#f4f7fa`. Use semantic CSS variables `--bg`, `--panel`, `--ink`, `--muted`, `--line`, `--accent-bg`, `--accent-ink`, `--danger-ink`, and `--focus`. Theme overrides adjust values automatically.
- Use system type, one page `h1`, standard controls, visible focus and text alongside status colors. Keep mobile layouts single-column where space is tight. Place large tables in a scroll region rather than forcing page overflow.
- Associate errors with fields; distinguish empty, loading, forbidden, pending approval and unavailable AI states. Show missing rates and unavailable predictions explicitly rather than displaying zero. Keep PDF/record controls authenticated. Use confirmation for destructive or claim-submission actions.

```jsx
import { Button, Input } from '@/components/ui/controls';
import { Card, StatusBadge } from '@/components/ui/surfaces';

<Card className="p-5">
  <h2>Review status</h2>
  <StatusBadge tone="warning">Pending review</StatusBadge>
  <Input label="Review comment" name="comment" error={fieldErrors.comment} />
  <Button busy={saving} onClick={submit}>Save review</Button>
</Card>
```

Also available: `SearchField`, `Filter`, `FileUpload`, `StatCard`, `DataTable`, `Pagination`, `Skeleton`, `EmptyState`, `ErrorState`, `ConfirmDialog`, and `useToast()`. Use descriptive table captions, filter labels and destructive action labels.

## Auth, requests and error states

The browser gets the access token from `POST /auth/login` and verifies identity with `GET /auth/me`. Tokens are held only in React provider memory. They are never saved in cookies, web storage, URL parameters or logs. A full reload or new tab requires another sign-in; use Next `<Link>` for app navigation. Logout clears the local session and aborts its requests. The backend has no logout/revocation endpoint; local logout does not invalidate a copied token. Password changes, role changes and account deactivation are enforced by the backend. Theme choice is the only value this app persists in web storage. Use HTTPS beyond loopback, and never render backend text as HTML.

```jsx
'use client';
import { useState } from 'react';
import { useAuth } from '@/context/auth-context';
import { useApiQuery } from '@/hooks/use-api-query';
import { DataTable, EmptyState, ErrorState, Pagination, Skeleton } from '@/components/ui/surfaces';

export function PatientList({ columns }) {
  const [page, setPage] = useState(1);
  const { user } = useAuth();
  const { data, meta, error, loading, reload } = useApiQuery('/patients', { page, limit: 20 });
  if (loading) return <Skeleton label="Loading patients" />;
  if (error?.status === 403) return <ErrorState title="Access denied" message={error.message} />;
  if (error) return <ErrorState message={error.message} onRetry={reload} />;
  if (!data?.length) return <EmptyState title="No patients" description={`No results for page ${page}.`}
    action={page > 1 ? <button onClick={() => setPage(1)}>Return to first page</button> : undefined} />;
  return <>
    <DataTable caption={`Patients for ${user.role}`} columns={columns} rows={data} />
    <Pagination meta={meta} onPage={setPage} />
  </>;
}
```

Reset `page` to 1 when filters change. The hook cancels stale requests; do writes only from explicit user actions. `useAuth().api()` injects bearer authentication and returns `{data,meta}` or, with `binary:true`, a Blob. Session 401 responses and account-state failures return to login; ordinary 403 responses stay in the module. Honor `ApiError.status`, `code` and `details`; don't automatically retry writes.

```js
// In a client feature with `const { api } = useAuth()`:
import { recordUploadBody, saveBlob } from '@/services/api';

const { data: { record } } = await api('/records', {
  method: 'POST', body: await recordUploadBody(encounterId, file),
});
const pdf = await api(`/reports/${reportId}/export`, { binary: true });
saveBlob(pdf, `encounter-report-${reportId}.pdf`);
```

Always use the exact role permissions and response shapes in the API contract. UI guards help users navigate; the mounted Express authorization is authoritative.
