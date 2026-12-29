# 051 — Stalwart 1.3.2 is the current 1.x baseline; 0.16.27 stays; latest is a scheduled check

- **Status:** superseded by ADR-052
- **Date:** 2026-12-23
- **Relates to:** NFR-COMPAT-02, ADR-048, `e2e/stalwart/docker-compose.yml`,
  `.github/workflows/ci.yml`, `.github/workflows/stalwart-compat.yml`

## Context

ADR-048 made Stalwart 1.0 a second baseline beside 0.16.27, because migrating a production
server off 0.16 is a one-way data copy. The fixture default stayed at `v1.0.0-alpine` while
Stalwart moved to 1.3.2 (2026-12-21). A pin that trails current stable hides the same class
of unannounced wire change ADR-048 recorded.

The first `pnpm verify:e2e` against 1.3.2 found several unannounced changes. Two of them
stopped sign-in or hid Account & security until Waxwing and the fixture matched them; one
hid the quota bar until `Quota/get` named the data-type capabilities:

| | 0.16.27 / 1.0.0 | 1.3.2 | Waxwing |
| --- | --- | --- | --- |
| `Principal/query` `{name:"bob"}` | empty (exact address only) | finds Bob Baker | still sends `text`, which both answer |
| `Principal/query` `{text:"bob@waxwing.test"}` | empty | finds Bob | `{email:…}` remains the portable full-address lookup |
| container restart until JMAP answers | a few seconds | ~31 s | push reconnects; the integration budget was 40 s and raced |
| registered `OAuthClient` | `firstParty: true` | `firstParty` retired; empty `scopes` may only request `openid` | fixture registers mail/contacts/calendars/files/security/settings; the app asks for the Stalwart security and settings scopes when advertised |
| login page assets | `/login`, `/api`, `/logo` | also `/ui-<hash>.js`, `.css`, `/ui-l10n-…` | the E2E proxy and the deployment recipes forward `/ui-` |
| `Quota/get` | lists the disk quota with core + quota | empty unless `using` names the data-type capability | the quota client adds advertised mail/contacts/calendars/filenode/sieve URNs |

OAuth against 1.3.2 failed until the fixture and the requested scopes matched that rule. An
Application install is still first-party and unchanged.

## Decision

**Regular E2E runs against Stalwart 1.3.2 and 0.16.27.** The 1.x pin follows current stable.
v1.0.0 is no longer a CI baseline: upgrading 1.0 → 1.3 is not the one-way copy that keeps
0.16.27 supported, and a third full E2E job on every pull request would not buy a second
migration story.

**0.16.27 stays** for as long as the project still promises it.

**`latest` is a weekly scheduled workflow**, plus `workflow_dispatch`. It runs the same
`pnpm verify:e2e` gate, fails visibly, and is not a pull-request check: a floating tag that
is itself broken must not block a merge.

## Consequences

- `WAXWING_STALWART_TAG` still selects the other pinned server; the default is `v1.3.2-alpine`.
- The sharing integration test records both `name`-filter generations instead of requiring
  the old empty answer.
- Operators on 1.0.x should move to 1.3.2; Waxwing is tested against 1.3.2, not against every
  1.x patch in between.
- ADR-048's translation seam (FileNode, calendar query, OAuth client document, shared-account
  refusal names) stays: 0.16.27 still needs it.
