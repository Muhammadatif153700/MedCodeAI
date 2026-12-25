# Patient intake and staff access (KAN-64 / KAN-66)

Use [team setup](frontend-team-setup.md) and synthetic data. These routes use the existing workspace session, navigation permissions, API client and role labels.

## Start a visit

1. In `/patients`, search by name or member ID. Gender matches the complete value. Shared member IDs are allowed, so confirm the patient ID and date of birth.
2. In `/providers`, search by name or ten-digit NPI. Use Specialty to narrow the results.
3. Choose **New encounter** from either detail page to preselect that person, or start at `/encounters?new=1`. Choose a patient, provider and payer. Changing payer clears the plan. The plan list comes from `GET /payers/plans?payerId=…`. Use a two-digit place of service for rate lookup.
4. Open `/encounters?encounterId=<id>` to see the visit, payer snapshot and permitted workflow links. An administrator or coder can go directly to `/records?upload=1&encounterId=<id>`. The other destinations receive `encounterId` as a query parameter. Claims initializes the existing filter; Reports initializes the generation field. Opening a link does not generate a report, run validation or submit a claim.

Only empty `OPEN` visits can be edited. Administrators can close empty open visits. Administrators and billing specialists can close `CLAIM_SUBMITTED` visits when all claims are terminal. The server checks dependencies at write time. There is no manual status selector in the editor.

## Manage access

Administrators use `/users` → **Pending requests** to approve a registration with one of the roles from `GET /roles` or permanently reject it. Account activity and approval are separate. Self-disable and self-demotion controls are hidden; the backend enforces last-administrator protection transactionally.

The backend currently returns HTTP 500 on the documented `isActive` query because it passes the unconverted string to Prisma. When Access is selected, the directory fetches the matching pages in batches of 100, filters the returned boolean in memory and paginates the results. Other filters remain server-side. This costs extra requests on large directories.

All signed-in staff can edit `/profile`. A successful profile update refreshes the name and email in the authentication context. Only `INVALID_CURRENT_PASSWORD` on the password endpoint allows correction without ending the session. A successful password change ends the session immediately; other sessions encounter revocation on their next authenticated request.

See the [entity contracts](medical-entities-api.md) and [user contracts](user-management-api.md) for request fields and conflict codes.

## Browser captures

The records shown here are temporary synthetic examples from separate verification runs.

- [Patients](entities-users-screenshots/patients.png) · [Providers](entities-users-screenshots/providers.png) · [Encounter creation](entities-users-screenshots/new-encounter.png) · [Visit workflow](entities-users-screenshots/encounter.png)
- [Pending registrations](entities-users-screenshots/pending.png) · [Account controls](entities-users-screenshots/account.png) · [Profile](entities-users-screenshots/profile.png)
- Mobile: [Patients](entities-users-screenshots/patients-mobile.png) · [New visit](entities-users-screenshots/new-encounter-mobile.png) · [Workflow](entities-users-screenshots/encounter-mobile.png) · [Registrations](entities-users-screenshots/pending-mobile.png) · [Dark profile](entities-users-screenshots/profile-dark-mobile.png)
