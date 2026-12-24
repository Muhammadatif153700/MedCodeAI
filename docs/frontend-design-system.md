# MedCodeAI clinical teal design system

Use the [development guide](frontend-development-guide.md) for installation and the [API contract](frontend-api-contract.md) for operation-specific roles and payloads. The workbench currently lists authorized modules. Dashboard metrics and business workflows remain in development.

## Reference and tokens

The eight approved screens use a teal upper canvas, a cream work area and compact controls. Where the written reference differed, the screens determined the 56px rail, floating command bar and 420px context panel. The desktop sign-in split is 55:45. The command bar's first button opens **all** authorized modules. The avatar opens profile, theme and sign-out controls.

| Purpose | CSS in `frontend/src/app/globals.css` | Default |
|---|---|---|
| Command surfaces, action, active indicator | `--deep`, `--teal`, `--accent` | `#0B4F4A`, `#0F766E`, `#14B8A6` |
| Canvas, card, nested surface, border | `--bg`, `--panel`, `--subtle`, `--line` | `#F5EFE6`, `#FFFCF7`, `#EAE0D2`, `#E0D5C5` |
| Text, secondary text | `--ink`, `--muted` | `#1F2A28`, `#6B6258` |
| Success, warning, error | `--success`, `--warning`, `--error` | `#15803D`, `#B45309`, `#C2410C` |
| Card, nested panel, control radii | `--card`, `--nested`, `--control` | 16, 12, 8px |

Use the `--*-bg` and `--*-ink` semantic pairs for readable statuses. Every badge includes an icon and needs text. Light is the initial theme; dark and system preferences override tokens. Inter Variable is served from the frontend package. Use 36px display, 24px page headings, 20px sections, 16px subheadings and 14px body text. Use `<code>` or `.numeric` for identifiers, percentages, currency and codes (`--mono` falls back to Consolas or system monospace). Space with `--space` (8px), 16, 24 and 32px; use 4px for small gaps. Keep motion short and respect reduced motion.

## Shared imports

Paths are relative to `frontend/src` via the `@/` alias.

| Path | Exports |
|---|---|
| `@/components/layout/workbench` | `PageHeader`, `ContextDrawer` |
| `@/components/layout/app-shell` | `AppShell` (mounted once by the workspace layout) |
| `@/components/ui/controls` | `Button`, `IconButton`, `Input`, `Select`, `Textarea`, `SearchField`, `Filter`, `Tabs`, `FileUpload` |
| `@/components/ui/surfaces` | `BentoGrid`, `Card`, `StatCard`, `DataTable`, `Pagination`, `StatusBadge`, `Skeleton`, `EmptyState`, `ErrorState`, `EvidencePanel`, `RiskIndicator`, `ReportPreview` |
| `@/components/ui/dialog` | `Dialog`, `ConfirmDialog` |
| `@/components/layout/route-message` | `AccessDenied`, `MissingPage` |
| `@/context/toast-context` | `useToast()` returns `notify(text, tone)` |
| `@/context/auth-context`, `@/hooks/use-api-query` | `useAuth()`, `useApiQuery(path, query)` |
| `@/services/api` | `ApiError`, `recordUploadBody`, `saveBlob`, public `request` |

## Page composition

Create `src/app/(workspace)/<slug>/page.js`. A concrete page replaces its generated placeholder at build time. Keep client state and page-specific components under `src/features/<slug>/`. The shell supplies navigation, access checks and the canvas. Use one header and one drawer per page:

```jsx
import { PageHeader, ContextDrawer } from '@/components/layout/workbench';
import { BentoGrid, Card, EvidencePanel } from '@/components/ui/surfaces';

export function ReviewLayout({ title, summary, findings, evidence, source }) {
  return <>
    <PageHeader title={title} description={summary}>
      <ContextDrawer title="Clinical evidence" defaultOpen>
        <EvidencePanel title="Source excerpt" source={source}>{evidence}</EvidencePanel>
      </ContextDrawer>
    </PageHeader>
    <BentoGrid><Card className="full">{findings}</Card></BentoGrid>
  </>;
}
```

`workspace.css` defines a 12-column grid: default 6, `.wide` 8, `.narrow` 4 and `.full` 12. At 720px and below, cards stack. Below 1200px the drawer opens on demand as a modal; Escape dismisses it. Put real policy information, supporting text, findings or permitted actions inside it. Keep critical actions accessible even with the drawer closed.

For lists, use `SearchField` and `Filter` with controlled values, reset pagination on filter changes, and give `DataTable` a caption, stable row key and `columns` of `{key,label,render?}`. Tables scroll inside their own region. For editing, use labeled fields with `error` text, `Button busy={saving}`, and confirmations for destructive operations. `Tabs` takes a selected `value`, `onChange`, `label` and `items` of `{value,label,content}`. Give every `IconButton` a `label`.

## Screen mapping and ownership

| Owner | Routes and patterns |
|---|---|
| Shared | Login `/login`, matching `/register`: split form, pending approval, no reset endpoint |
| Muhammad Ali · KAN-63, KAN-65 | Upload `/records`: encounter fields, single-file drop area, payer snapshot. Coding Analysis `/coding` and `/review`: evidence, suggestion tabs, table and explanation drawer |
| Farhan · KAN-64, KAN-66 | `/patients`, `/providers`, `/encounters`, `/users`: searchable tables, detail panels and confirmed actions. `/profile`: labeled account forms |
| Muhammad Atif · KAN-67, KAN-68 | Payer Management `/payers` including plans and rules; `/libraries`: filters and tables. Validation Results `/validation`: finding cards. Denial Risk Analysis `/denial-risk`: risk indicator and evidence. `/reimbursement`: item table, totals and missing rates |
| Abdul Haseeb · KAN-69, KAN-70 | Dashboard `/dashboard`: bento cards. Reports `/reports`: preview and action drawer. `/claims`, `/follow-up`, `/audit-logs`: paged tables. `/chat`: conversation list and message panel |

Branch from updated `dev` after integration. Own only your route and feature directories. Coordinate changes to shared controls, tokens, navigation, dependencies and API infrastructure in separate small PRs. Do not edit the shared placeholder to build your module.

## Integration rules

- Obtain `user` and `api` from `useAuth()` in client components. Use Next links to preserve the memory-only session. Never expose service credentials or render sensitive data in static page props.
- For reads, `useApiQuery('/patients', { page, limit: 20 })` provides `loading`, `error`, `data`, `meta` and `reload`. Show a skeleton, distinct forbidden/error state, and empty state before rendering results. POST/PATCH through `api(path, { method, body })` on explicit actions only. Check endpoint roles even when the module is visible.
- Pass the file from `FileUpload onChange` to `recordUploadBody(encounterId, file)` before posting to `/records`. Only TXT and PDF are supported. Request report exports with `binary: true` and `saveBlob` after authorization. Export changes report state.
- Use `RiskIndicator` with the server level and fractional probability. Keep unavailable results separate from low risk. Do not invent metrics, clinical codes, statuses, evidence, policy text or compliance claims.

## Captures

[Login](frontend-screenshots/desktop-sign-in.png) · [Registration](frontend-screenshots/desktop-registration.png) · [Workspace](frontend-screenshots/desktop-workspace.png) · [Context](frontend-screenshots/open-context.png) · [Mobile](frontend-screenshots/mobile-workspace.png) · [Dark](frontend-screenshots/dark-workspace.png)
