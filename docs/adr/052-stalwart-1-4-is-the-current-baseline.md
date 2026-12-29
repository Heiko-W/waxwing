# 052 — Stalwart 1.4.0 is the current 1.x baseline; 0.16.27 stays; latest is a scheduled check

- **Status:** accepted
- **Date:** 2026-12-29
- **Relates to:** NFR-COMPAT-02, ADR-048, ADR-051, `e2e/stalwart/docker-compose.yml`,
  `.github/workflows/ci.yml`, `.github/workflows/stalwart-compat.yml`

## Context

ADR-051 pinned regular E2E at Stalwart 1.3.2. Stalwart 1.4.0 shipped on 2026-12-28. The weekly
`latest` run against that image failed in `e2e:write` on two Files tests: creating a folder left
the dialog open, and an uploaded file never appeared. Both failures were the same throw.
Stalwart 1.4 follows JMAP File Storage draft 23 and dropped `forbiddenNodeNames` from the
filenode capability while still refusing the reserved names. `fileNodeNameProblem` read
`.some` on the missing list, so New folder and upload never left the browser.

The same probe found further 1.4 wire facts a pin at 1.3 would keep hiding:

| | 0.16.27 / 1.3.2 | 1.4.0 | Waxwing |
| --- | --- | --- | --- |
| `forbiddenNodeNames` | listed | omitted; names still refused | client falls back to the 1.3 list |
| `FileNode/query` `name` | exact match | exact match | search sends `nameMatch: "*term*"` |
| `FileNode/query` `text` | 0.16 substring; 1.3 no hits | substring | not used for search |
| `nameMatch` | accepted | accepted | the portable contains filter |
| FileNode names | accepted NFD | refuse non-NFC | writes normalise to NFC |
| organiser participant | `roles.owner` | `isOwner: true`, no `roles` | read both; write `isOwner` with the organiser |
| `x:CalendarLink` | `unknownMethod` | query/set/get | UI only after a successful probe |

Calendar writes that already sent `start` and an IANA `timeZone` still succeed. The stricter
`CalendarEvent/set` checks did not fail the existing suites.

## Decision

**Regular E2E runs against Stalwart 1.4.0 and 0.16.27.** The 1.x pin follows current stable.
1.3.2 is no longer a CI baseline: 1.3 → 1.4 is not the one-way copy that keeps 0.16.27
supported.

**0.16.27 stays** for as long as the project still promises it.

**`latest` stays a weekly scheduled workflow**, plus `workflow_dispatch`.

**Calendar links ship**, capability-gated: the Publish item appears only after
`x:CalendarLink/query` succeeds on an account that already advertises `urn:stalwart:jmap`.
Older servers never see the control. The dialog lives in a lazy chunk, so the 300 kB initial
JS budget is unchanged.

## Consequences

- `WAXWING_STALWART_TAG` still selects the other pinned server; the default is `v1.4.0-alpine`.
- ADR-051 is superseded for the 1.x pin; its rule that `latest` must not block a merge stands.
- Operators on 1.3.x should move to 1.4.0; Waxwing is tested against 1.4.0, not against every
  1.x patch in between. 1.3.x remains intended to work: search uses `nameMatch`, which 1.3.2
  accepts, and the reserved-name list is still advertised there.
- A 1.4 server whose default roles predate calendar links needs `calendarLinkPublish` and
  `sysCalendarLink*` (or one boot with `STALWART_UPDATE_ROLE_PERMISSIONS=true`). A fresh
  fixture already has them.
