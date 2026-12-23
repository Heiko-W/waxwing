# 050 — The live demo replays a Stalwart recording in the browser

- **Status:** accepted
- **Date:** 2026-12-23
- **Deciders:** Heiko (owner decision 2026-12-23: live demo in the browser, no server of our own)
- **Relates to:** `.github/workflows/pages.yml`, `scripts/record-live-demo.mjs`,
  `apps/web/src/live-demo/`, `docs/site/`

## Context

The project site at `https://heiko-w.github.io/waxwing/` had no live demo on purpose. A demo
needs a mailbox, and the two honest options both failed: a real account must not be handed to
the public, and a hand-written JMAP backend would be a second server implementation that drifts
from Stalwart. `scripts/demo.mjs` still needs Docker and is local-only. `apps/web/src/demo` is
the SP.4 raw client and is stripped from every production build.

The owner decided on 2026-12-23 to ship a live demo that runs entirely in the visitor's browser,
with no Waxwing server and no public Stalwart.

## Decision

The demo is a **separate static build** of the real Waxwing app. Before the app boots, a
demo-only entry installs a `fetch` interceptor. That interceptor answers JMAP from a snapshot
**recorded from the Stalwart test fixture** (`pnpm demo:record`). Mutations stay in the tab's
memory and are gone after a reload. The production bundle, its CSP and the size budget are
unchanged: nothing under `src/live-demo/` is imported by `src/main.tsx`.

The recording can be refreshed whenever the fixture or the sample mailbox changes. Pages builds
the demo from the committed snapshot; it does not start Stalwart.

The demo advertises only the capabilities the in-browser store implements (core, mail,
submission, contacts, vacation, quota). Calendar, files and Sieve stay hidden, the same way
they hide against a server that does not offer them.

## Consequences

- Visitors can read, search, write and switch folders on sample mail without credentials that
  open a real mailbox. Any password is accepted; the banner says so.
- The in-browser store is deliberately smaller than Stalwart. It is not a compatibility target
  and is not used by the E2E suites that talk to the fixture.
- A Pages deploy publishes `docs/site/` plus the demo under `/demo/`. Deep links need the
  site `404.html` fallback. That fallback is inline: GitHub Pages serves `404.html` at the
  missing URL, so a relative script would resolve against the deep path and never load.
- Refreshing the sample data is `pnpm e2e:server && pnpm demo:record`, then a rebuild.
