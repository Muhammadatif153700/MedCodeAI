# Medical records, coding and human review (KAN-63 / KAN-65)

Use the [team setup](frontend-team-setup.md), [frontend guide](frontend-development-guide.md) and [API contract](frontend-api-contract.md). For real analysis, configure the approved private backend provider and launch `node backend/scripts/start-dev.js --groq`. Use synthetic notes only. The browser never needs provider credentials.

- `/records` filters by patient ID, encounter ID, upload timestamps and status. `/records?upload=1&encounterId=<id>` preselects a case. The upload contract is JSON with base64 content. The backend discards original filenames; the UI uses the same `medical-record-<id>.txt` or `.pdf` name as download. Download depends on the backend's local storage.
- `/records?recordId=<id>` shows metadata. Admins and coders can reassign uploaded documents to an open encounter; only admins can delete eligible records. Saved analyses prevent deletion.
- `/coding?encounterId=<id>` and `/review?encounterId=<id>` select records for that encounter, including links from validation. `recordId` opens an individual document; its server-supplied `encounterId` controls context and all onward links. Analysis is explicit. After a timeout, refresh before deciding whether to retry. A saved result is reused.
- The review queue groups suggestions by analyzed record. Reviewers and admins decide each code and modifier. Reviewers cannot read the encounter endpoint, so they see IDs and the backend enforces the lifecycle on each decision. Reject unresolved modifiers before rejecting a parent if they should not apply. An edit must use the same catalog family; it rejects existing modifiers. The API offers no modifier replacement, reopening or separate modifier comments.
- `/validation?encounterId=<id>` is offered to admins, coders and billing specialists after checking the encounter status and all suggestion pages. The backend and validation module still determine eligibility and freshness. No automatic validation, status transition or claim submission occurs on navigation.

The existing `ContextDrawer` accepts optional controlled `open` and `onOpenChange` props so a suggestion's **View evidence** action can open the correct drawer on desktop and mobile. Omitting them retains the existing behavior. All workflow styles are scoped to the feature folder.

## Browser verification

These captures use temporary synthetic uploads on the guarded test database. Their IDs are historical and were removed after testing. Review choices exercise the workflow only; they are not clinical recommendations.

- [Records](records-coding-screenshots/records.png) · [Upload and payer snapshot](records-coding-screenshots/upload.png)
- [Saved analysis](records-coding-screenshots/coding.png) · [Evidence](records-coding-screenshots/evidence.png) · [Human review](records-coding-screenshots/review.png)
- [Procedure log](records-coding-screenshots/procedure-log.png) · [Modifier decisions](records-coding-screenshots/modifiers.png) · [Validation handoff](records-coding-screenshots/validation.png)
- Mobile: [records](records-coding-screenshots/mobile-records.png), [upload](records-coding-screenshots/mobile-upload.png), [analysis](records-coding-screenshots/mobile-coding.png), [review](records-coding-screenshots/mobile-review.png), [dark theme](records-coding-screenshots/dark-mobile.png).

The first TXT produced four suggestions. A second radiology note produced an analysis with no saved suggestions. A separate structured procedure log explicitly included procedure codes and laterality to test modifier decisions. All three used the configured Groq API; this was not an accuracy benchmark. The validation page loaded the same encounter and five approved codes. No validation run or claim was submitted.
