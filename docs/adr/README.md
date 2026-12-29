# Architecture Decision Records (ADRs)

Waxwing records notable architecture and scope decisions here — one file per decision,
named `NNN-kebab-title.md`, numbered sequentially from `001`. See
[implementation-plan.md §2.3](../implementation-plan.md) for when to write one.

Format: lightweight [MADR](https://adr.github.io/madr/), one page maximum.

## Template

    # NNN — Title

    - **Status:** proposed | accepted | superseded by ADR-XXX
    - **Date:** YYYY-MM-DD
    - **Deciders:** …

    ## Context
    Why a decision is needed; the forces at play.

    ## Decision
    What we decided.

    ## Consequences
    Trade-offs, follow-ups, what becomes easier or harder.

## The decisions

| | Decision | Status |
| --- | --- | --- |
| [001](001-vite-8-instead-of-vite-7.md) | Vite 8 instead of Vite 7 | accepted |
| [002](002-stalwart-dev-fixture-design.md) | Stalwart dev/E2E fixture design | accepted |
| [003](003-local-verify-first-ci-later.md) | Local verify scripts first, GitHub Actions CI later | accepted |
| [004](004-account-scoped-auth-storage.md) | Account-scoped auth storage from day one | accepted |
| [005](005-sse-fetch-reader-not-eventsource.md) | SSE via a fetch-based reader, not the native EventSource | accepted |
| [006](006-oauth-token-posture-no-revocation.md) | OAuth token posture: no server-side revocation; local-wipe logout | accepted |
| [007](007-own-router-and-context-state.md) | Own hash-free router; React context for app state (no react-router, no Zustand yet) | accepted |
| [008](008-replica-account-scoping-shared-db.md) | Replica account-scoping: one shared database with `[accountId+id]` keys | accepted |
| [009](009-runaway-m27-m31-independent-review.md) | M2.7–M3.1 delivered by a runaway agent: keep, independently review, remediate | accepted |
| [010](010-web-push-deferred-no-vapid.md) | Web Push (app closed) deferred: no JMAP server can sign a browser push | accepted — **reversed on 2026 |
| [011](011-eml-download-needs-no-blob-capability.md) | `.eml` download / view source needs no Blob capability; there is no fallback path | accepted |
| [012](012-drag-and-drop-is-desktop-only.md) | Drag & drop (FR-MBX-03) uses HTML5 DnD, not pointer events; touch is served by swipe + the non-pointer paths | accepted — **amended 2026 |
| [013](013-swipe-gestures-use-pointer-events.md) | Row swipe uses pointer events, commits only on a full swipe, and never destroys | accepted |
| [014](014-swipe-archive-has-no-trash-fallback.md) | A swipe configured "Archive" never falls back to Trash | accepted |
| [015](015-css-is-verified-by-two-static-checks.md) | CSS gets two static checks, and the focus one is the load-bearing half | accepted |
| [016](016-anchors-lose-their-structural-hiding.md) | Inside an anchor, an inline style is filtered against a property allowlist | accepted |
| [017](017-web-push-contentless.md) | Web Push ships contentless: the server filters, the worker asks nothing | accepted |
| [018](018-engine-selection-is-keyed-by-account.md) | Engine selection is keyed by account, not by a single "active" pointer | accepted |
| [019](019-local-pipeline-before-hosted-ci.md) | A local pipeline now, the hosted workflow written but dormant; `act` rejected | accepted |
| [020](020-no-send-as-from-a-delegated-account.md) | Send-as from a delegated account is not offered (the server does not allow it) | accepted |
| [021](021-undo-is-a-chord-and-a-toast-that-waits.md) | Undo is a chord (`z`) plus a toast that does not expire | accepted |
| [022](022-identities-are-editable-in-the-client.md) | Identities and signatures are editable in the client, online-only | accepted |
| [023](023-foreign-sieve-is-preserved-never-parsed.md) | A Sieve script we did not write is preserved verbatim, never parsed | accepted |
| [024](024-password-sign-in-sits-behind-a-disclosure.md) | Password sign-in sits behind a disclosure; only OAuth can carry a second factor | accepted |
| [025](025-jscalendarbis-is-the-wire-format.md) | The calendar wire format is `jscalendarbis`, not RFC 8984 | accepted |
| [026](026-filter-reorder-uses-pointer-events.md) | Reordering filter rules uses pointer events, and has a keyboard path that is not a fallback | accepted |
| [027](027-stalwart-self-service-is-a-gated-enhancement.md) | Stalwart's self-service registry is a capability-gated enhancement; 2FA is not shipped | accepted |
| [028](028-folder-order-role-and-visibility.md) | Folder order, use and visibility are server state, and they live behind one "Manage folders" sheet | accepted |
| [029](029-safari-cannot-intercept-clicks-in-a-sandboxed-frame.md) | Safari delivers no click events out of a sandboxed frame, so the phishing gate decides before the click | accepted |
| [030](030-a-folder-shows-the-folder-not-a-30-day-window.md) | A folder query carries no date bound — `offline.cacheDays` is a cache horizon, never a visibility one | accepted |
| [031](031-the-fixture-throttle-was-measuring-the-harness.md) | The fixture's rate limit was measuring the harness, not the app | accepted |
| [032](032-a-window-is-one-request.md) | A window is one request; the sync pass stays one queue | accepted |
| [033](033-the-pwa-launch-screen-cannot-follow-the-system-theme.md) | The PWA launch screen cannot follow the system theme, so it stays light and says so | accepted |
| [034](034-upload-progress-is-not-available-behind-the-fetch-seam.md) | Upload progress is not available behind the `fetch` seam; the chip states the size instead | accepted |
| [035](035-one-mailbox-subscription-for-the-whole-app.md) | One mailbox subscription for the whole app | accepted |
| [036](036-machine-translation-with-a-mechanical-gate.md) | Twelve machine-translated languages, behind a gate that removes the failures a reviewer cannot see | accepted |
| [037](037-the-account-switcher-ships-without-store-isolation.md) | The account switcher ships without the per-account store, and says so | accepted |
| [038](038-creates-are-not-idempotent-and-jmap-offers-no-key.md) | Creates are not idempotent, JMAP offers no key, and the outbox re-sends them anyway | accepted |
| [039](039-a-send-finishes-its-leftovers-it-never-fails-for-them.md) | A send finishes its own leftovers (a refused draft destroy, a refused source flag); it never fails for them | accepted |
| [040](040-the-ime-rule-lives-in-ui.md) | The IME rule lives in `ui/`, because `ui/` is the only directory that depends on nothing | accepted |
| [041](041-the-session-document-lives-with-the-credentials.md) | The JMAP session document is persisted, and it lives with the credentials rather than in the replica | accepted |
| [042](042-select-all-pins-the-ids-it-found.md) | "Select all 300" pins the 300 ids it found; it does not follow the query | accepted |
| [043](043-a-selection-has-an-upper-bound.md) | A selection has an upper bound, and past it the app says so instead of trying | accepted |
| [044](044-numbers-are-formatted-by-the-interpolator.md) | A number in a sentence is formatted by the interpolator, not by the caller | accepted |
| [045](045-a-tab-walk-has-to-be-anchored.md) | A Tab walk has to be anchored, because `document.body.focus()` moves nothing | accepted |
| [046](046-a-shared-account-syncs-what-it-serves-not-what-it-advertises.md) | A shared account syncs what it serves, not what it advertises | accepted |
| [047](047-the-calendar-merges-accounts-the-rails-do-not.md) | The calendar merges accounts; the other rails do not | accepted |
| [048](048-stalwart-1-0-is-a-second-baseline.md) | Stalwart 1.0 is a second baseline, and the seam translates | accepted |
| [049](049-a-group-send-is-filed-in-the-group-sent.md) | A message sent as a group address is filed in the group's Sent, by the client | accepted |
| [050](050-live-demo-replays-a-stalwart-recording.md) | The live demo replays a Stalwart recording in the browser | accepted |
| [051](051-stalwart-1-3-is-the-current-baseline.md) | Stalwart 1.3.2 is the current 1.x baseline; 0.16.27 stays; latest is a scheduled check | superseded by ADR-052 |
| [052](052-stalwart-1-4-is-the-current-baseline.md) | Stalwart 1.4.0 is the current 1.x baseline; 0.16.27 stays; latest is a scheduled check | accepted |

Regenerate this table after adding an ADR — it is written by hand, and a missing row is the
kind of omission nobody notices.
