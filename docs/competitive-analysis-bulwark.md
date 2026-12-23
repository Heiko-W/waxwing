# Competitive analysis: Bulwark

**Date:** 2026-12-23 · **Waxwing:** v0.26.3 · **Bulwark:** 1.25.0 (2026-12-23)

The [August 2026 snapshot](#appendix-august-2026-snapshot) compared Waxwing v0.12.0 with
Bulwark v1.8.1 and treated Bulwark as one Next.js server. That picture is out of date on
both sides. This page is the current comparison. Claims about Bulwark are cited to their
docs, the homepage, GitHub, or jmap.io, all read on 2026-12-23. Claims about Waxwing are
cited to a path in this repository.

Bulwark (<https://bulwarkmail.org>) is still the closest direct competitor: a JMAP webmail
client written for Stalwart. It now ships as **two editions of one codebase**. Comparing
Waxwing only with the Node edition misses the product a Stalwart operator is actually
offered when they want static files.

## 1. Three shapes, not two

| | Waxwing | Bulwark (full) | Bulwark Lite |
|---|---|---|---|
| Runtime | Static files. No process, no database, no container of its own | Node.js process: Docker image, standalone tarball, or `npm start` ([editions](https://bulwarkmail.org/docs/getting-started/editions)) | Static files, the `webmail-lite` image, or a Stalwart Application ([Lite](https://bulwarkmail.org/docs/getting-started/lite), [editions](https://bulwarkmail.org/docs/getting-started/editions)) |
| What a server process does | — | Credential encryption, OAuth PKCE, runtime config, settings sync, setup wizard, admin console, plugin sandbox and HTTP proxy ([architecture](https://bulwarkmail.org/docs/development/architecture)) | None. Server-only trees are deleted at export; leftover config is `config.json` and `policy.json` ([architecture](https://bulwarkmail.org/docs/development/architecture)) |
| Mail traffic | Browser → JMAP | Browser → JMAP after auth bootstrap; the Node process is not a mail proxy ([architecture](https://bulwarkmail.org/docs/development/architecture)) | Browser → JMAP |
| Stalwart versions | Tested against 1.3.2 and 0.16.27 ([README](../README.md), [ADR-051](adr/051-stalwart-1-3-is-the-current-baseline.md)) | Releases after 1.22 need Stalwart 1.0.3 or newer; 1.22 is the last line for 0.16 ([Stalwart setup](https://bulwarkmail.org/docs/getting-started/stalwart-setup)) | The same as full Bulwark ([Stalwart setup](https://bulwarkmail.org/docs/getting-started/stalwart-setup)) |
| Hosted by Stalwart | Yes — `waxwing-stalwart.zip` as an Application ([deployment](deployment.md)) | No. The container is a separate origin | Yes — `bulwark-lite-stalwart.zip`, Stalwart 1.0.3+ ([Install on Stalwart](https://bulwarkmail.org/docs/deployment/stalwart-app)) |
| Cross-origin host | Possible; Stalwart's permissive CORS is the documented trade-off ([deployment](deployment.md)) | Typical: the container sits on its own host | Required unless Stalwart itself serves Lite; Lite's docs tell the operator to turn on permissive CORS ([Lite](https://bulwarkmail.org/docs/getting-started/lite)) |
| Licence | AGPL-3.0-only; `@waxwing/jmap` and `@waxwing/jscontact` MIT ([README](../README.md)) | AGPL-3.0-only, with an additional app-store permission in [`LICENSE`](https://github.com/bulwarkmail/webmail/blob/main/LICENSE); GitHub currently reports the licence as `NOASSERTION` | Same repository, same licence |
| Age / activity (GitHub, 2026-12-23) | Repo created 2026-08-17; latest release v0.26.3 the same day as this page; 1 star | Repo created 2026-03-13; 73 GitHub releases; 1.25.0 published 2026-12-23; 1 765 stars; 347 forks; 77 open issues; Discussions on | Same repository |
| Contributors | One primary author | 187 listed by the GitHub contributors API; `rathlinus` holds 7 837 of the counted commits | Same repository |
| Third-party security audit | none | none stated | none stated |
| Public try-it | Browser demo decided 2026-12-23, built in [PR #113](https://github.com/Heiko-W/waxwing/pull/113): a separate static build of the real app plays a recording from the Stalwart test server. Changes stay in the tab and are gone after reload. Calendar, files and Sieve are hidden. The project site is to publish it at <https://heiko-w.github.io/waxwing/demo/>. No public demo mailbox | [demo.bulwarkmail.org](https://demo.bulwarkmail.org) — fixture data, no mail server ([demo mode](https://bulwarkmail.org/docs/getting-started/demo-mode)) | Same demo mode, including a static export with `"demoMode": true` ([Lite](https://bulwarkmail.org/docs/getting-started/lite)) |

jmap.io currently lists Bulwark as a Next.js client and does not list Waxwing
([software.html](https://jmap.io/software.html), [source](https://github.com/jmapio/jmapio.github.io/blob/master/pages/software.liquid)).
The same page lists [ihasmail](https://ihasmail.org/), another Stalwart webmail; that
project's homepage says it ends on 7 January 2027. ihasmail is not analysed here.

The homepage comparison table is the operator-facing split
([bulwarkmail.org](https://bulwarkmail.org)): Lite keeps mail, calendar, contacts, files,
several accounts, and password+TOTP; it drops the admin console, plugins (including
S/MIME), office editing, and web push. Single sign-on in Lite works only when Stalwart
serves Lite.

## 2. What Lite actually keeps, and what it switches off

Lite is the edition that now occupies the "static files, Stalwart can serve it" niche
Waxwing was written for. The editions page and the Lite page agree on the cut
([editions](https://bulwarkmail.org/docs/getting-started/editions),
[Lite](https://bulwarkmail.org/docs/getting-started/lite)):

**Still in Lite**

- Mail, threads, search, compose, drafts, scheduled send, filters, vacation
- Calendar, contacts, files, including JMAP sharing
- Several accounts at once, each with its own session
- Password login, with TOTP where the server asks
- Themes, settings pages, settings export and import
- Demo mode with no server
- A web app manifest, so the browser can add it to a home screen

**Off in Lite, because they needed the Node process**

- Setup wizard and admin console
- Plugins, and with them S/MIME
- OAuth / OIDC configuration, except the OpenID redirect Stalwart itself can do when it
  serves Lite
- Account security tab: password change, TOTP enrolment, app passwords, API keys
- iCal / webcal URL subscriptions and CalDAV discovery (`.ics` import remains)
- Office document editing
- `mailto:` protocol handler
- Settings that follow a user between devices, apart from a later, narrower sync of the
  settings the mobile app shares
- Web push, unread badge, and **any service worker at all**
- Offline mode, which the offline docs say needs that service worker
  ([offline](https://bulwarkmail.org/docs/features/email/offline),
  [PWA](https://bulwarkmail.org/docs/features/pwa))

Lite's own security notes: a remembered sign-in keeps a Stalwart refresh token in
`localStorage`; the export contains inline hydration scripts, so `script-src` has to allow
`'unsafe-inline'` ([Lite](https://bulwarkmail.org/docs/getting-started/lite)).

## 3. Offline, push, and the installed app

The August page said Bulwark had no offline mail. That sentence is now wrong for the full
edition and still right for Lite.

| | Waxwing | Bulwark (full) | Bulwark Lite |
|---|---|---|---|
| Service worker | Yes — precache, notifications, badge ([`apps/web`](../apps/web)) | Yes ([PWA](https://bulwarkmail.org/docs/features/pwa)) | **None** ([PWA](https://bulwarkmail.org/docs/features/pwa), [Lite](https://bulwarkmail.org/docs/getting-started/lite)) |
| Offline mail | On by default: local replica, offline reading, outbox that survives reload and reconnect ([README](../README.md), [ADR-041](adr/041-the-session-document-lives-with-the-credentials.md)) | Opt-in per device: "Keep mail on this device", last 30 days of Inbox and opened folders, up to 250 MB, encrypted in IndexedDB; calendar, contacts, files and search stay online-only ([offline](https://bulwarkmail.org/docs/features/email/offline)) | **None** ([offline](https://bulwarkmail.org/docs/features/email/offline)) |
| Web Push | Contentless by default, direct to the browser push service ([ADR-017](adr/017-web-push-contentless.md)); sender and subject can be carried (v0.15.0) | Through a push relay, hosted Bulwark relay by default, or one the admin adds ([PWA](https://bulwarkmail.org/docs/features/pwa)) | **None** |
| Live updates while open | SSE ([ADR-005](adr/005-sse-fetch-reader-not-eventsource.md)) | JMAP push ([architecture](https://bulwarkmail.org/docs/development/architecture)) | Browser-side JMAP push is part of the client; background push is not |

Waxwing's remaining offline limit is stated in the README: cached mail is not encrypted at
rest, because a browser has nowhere to put a key an attacker with the same profile could
not also reach. Full Bulwark encrypts the offline store with a non-extractable AES-GCM
key and says plainly that this does not protect against someone who can use the unlocked
browser profile ([offline, organisation guide](https://bulwarkmail.org/docs/guides/organisation/offline-mode)).

## 4. Features, as of these versions

August's gap list is not the current gap list. Waxwing v0.13.0 closed most of the ranked
items; later releases added Stalwart 1.0 support, shared calendars and address books, and
group Sent filing. What follows is the current remainder, not a replay of August.

### 4.1 Where Bulwark is still ahead

These are reasons a Stalwart operator would still pick Bulwark. "Lite" means the static
edition keeps the feature.

| Feature | Full | Lite | Waxwing |
|---|---|---|---|
| Several accounts signed in **at once**, with a unified / merged inbox | yes ([homepage](https://bulwarkmail.org), [Lite](https://bulwarkmail.org/docs/getting-started/lite)) | yes | Up to five remembered accounts, one active at a time; switching re-authenticates ([ADR-037](adr/037-the-account-switcher-ships-without-store-isolation.md), `MAX_ACCOUNTS` in `apps/web/src/auth/account-registry.ts`). Shared and delegated accounts of the signed-in session do sync. The calendar merges calendars from every calendar-serving account ([ADR-047](adr/047-the-calendar-merges-accounts-the-rails-do-not.md)). There is no unified mail inbox |
| Tasks | yes ([architecture](https://bulwarkmail.org/docs/development/architecture) lists task views) | same client | none |
| Day view, drag-to-reschedule, iCal/webcal subscriptions | yes ([homepage](https://bulwarkmail.org); subscriptions off in Lite) | day view yes; URL subscriptions no | Month, week and agenda (`apps/web/src/calendar/CalendarPage.tsx`). Series editing with a scope question, participants and RSVP, `.ics` import. No URL subscriptions |
| Password + TOTP on the password form | yes ([editions](https://bulwarkmail.org/docs/getting-started/editions)) | yes | Password sign-in is HTTP Basic, which cannot carry a second factor; OAuth is the path that can ([ADR-024](adr/024-password-sign-in-sits-behind-a-disclosure.md)). App passwords exist as a Stalwart self-service feature ([ADR-027](adr/027-stalwart-self-service-is-a-gated-enhancement.md)) |
| Account security tab (password, TOTP enrolment, app passwords) | yes | **no** | Password change, app passwords, and (on Stalwart 1.0) signed-in apps, under Settings → Account & security ([README](../README.md), [ADR-027](adr/027-stalwart-self-service-is-a-gated-enhancement.md)). TOTP enrolment is not shipped ([ADR-027](adr/027-stalwart-self-service-is-a-gated-enhancement.md)) |
| S/MIME decrypt and sign | plugin, privileged | **no** | Signed and encrypted mail is recognised and explained; no cryptography is performed (§5.1 of the August text, still the project's position) |
| Plugins, office editing, admin console, setup wizard, organisation policies | yes | policies from `policy.json`; the rest no | Admin is a non-goal (spec §1.4). Branding is `config.json` + `theme.css`. A config generator lives in Settings → Server |
| Languages | 34, including ar/he/fa with RTL ([contributing](https://bulwarkmail.org/docs/development/contributing), [`i18n/routing.ts`](https://github.com/bulwarkmail/webmail/blob/main/i18n/routing.ts)) | same bundles | 14: `cs de en es fr it ja nl pl pt ru tr uk zh`. English and German were written by a person; the other twelve are machine-generated ([ADR-036](adr/036-machine-translation-with-a-mechanical-gate.md)). RTL is prepared (`RTL_LANGUAGES` in `apps/web/src/i18n/index.ts`) and unused |
| Native mobile apps | beta ([homepage](https://bulwarkmail.org)) | n/a | non-goal; responsive PWA |
| Hosted demo | yes | yes | Browser demo decided; [PR #113](https://github.com/Heiko-W/waxwing/pull/113). Not a public mailbox. Use <https://heiko-w.github.io/waxwing/demo/> only after it is published |

The architecture page, updated 15 December 2026, still says "29" locales and lists 29
codes. The contributing page (16 December), the features overview, the homepage, and
`i18n/routing.ts` all say 34. This comparison uses 34.

### 4.2 Where Waxwing is ahead of Lite, and of full Bulwark

Against **Lite**, which is the static competitor:

1. **A service worker, offline mail, and Web Push.** Lite has none of the three.
2. **OAuth even when Stalwart is not the host.** Waxwing does PKCE in the browser
   ([ADR-006](adr/006-oauth-token-posture-no-revocation.md)). Lite's OAuth works only when
   Stalwart serves Lite.
3. **Account security in the client** without a Node process: password and app passwords,
   and on Stalwart 1.0 the list of signed-in apps.
4. **Stalwart 0.16 as well as 1.0.** Current Bulwark after 1.22 requires Stalwart 1.0.3.
5. **Push without a relay**, on the installed app.

Against **full Bulwark**, the August reasons that still hold, restated against current
docs:

1. **No Waxwing process.** Full Bulwark still needs Node, a port, and usually a reverse
   proxy. Lite matches Waxwing on "no process" and then gives up push, offline, plugins
   and the admin console.
2. **Offline by default**, including a cold start of the installed app onto the replica
   rather than a sign-in form ([ADR-041](adr/041-the-session-document-lives-with-the-credentials.md)).
   Full Bulwark's offline mode is real now, and opt-in, and mail-only.
3. **Push that does not go through a third-party relay** unless the operator chooses
   otherwise. Full Bulwark's default path is the hosted Bulwark relay.
4. **Verifiable releases.** `SHA256SUMS` plus `gh attestation verify --source-ref`
   ([README](../README.md), [SECURITY.md](../SECURITY.md)). Full Bulwark documents
   `.sha256` files and, since 1.12.0, attestations ([homepage](https://bulwarkmail.org)).
5. **A stated test rule** — a test must fail when the fix is removed
   ([CONTRIBUTING.md](../CONTRIBUTING.md)) — and a size budget of 300 KB gz initial JS
   enforced in CI (`.size-limit.js`).

### 4.3 Closed since August, so they are not gaps

Sieve filter rules (`features.sieveEditor` is read in
`apps/web/src/settings/sieve/FiltersSection.tsx`), calendar, files with sharing, multiple
accounts as a registry, scheduled send, templates, saved searches, snooze, print, ZIP of
attachments, `.eml` import, List-Unsubscribe, TNEF unpacking, read receipts the reader
confirms, `mailto:` protocol handler (`apps/web/public/manifest.json`), and fourteen
languages. The August ranking in the appendix records that work.

PGP/S/MIME **verification** is still not done. §5.1 of the August text is still the
reasoning: PGP verification is buildable with public keys; S/MIME verification is blocked
on a trust root the browser does not expose; a tick this client has not earned would be
worse than no tick.

## 5. What should not be copied

The August refusals still hold, with one correction: Lite shows that a static export of
Bulwark is possible, and that the export drops the features that needed the server.

- **Plugin system, office editing, hosted push relay, IMAP legacy proxy, native apps,
  admin dashboard.** Each either needs a process Waxwing will not run, or is an explicit
  non-goal (spec §1.4).
- **A public demo that is a real mailbox.** Nobody should hand a live account to a demo.
  A fake JMAP server is a second implementation, maintained forever. The honest public
  demo is fixture data in the client, nothing saved or sent, reload starts over — the
  shape Bulwark already runs ([demo mode](https://bulwarkmail.org/docs/getting-started/demo-mode)).
  On 2026-12-23 the owner decided on that shape for Waxwing: a browser demo with no
  server of its own, built in [PR #113](https://github.com/Heiko-W/waxwing/pull/113).
  [docs/introducing-waxwing.md](introducing-waxwing.md) records the same constraint for
  anyone preparing a listing.
- **Theme ZIP upload** as Bulwark has it. Arbitrary CSS is not inert. A safe version
  would accept only `--waxwing-*` properties with validated values.

## 6. Discoverability, as of this date

This is not a feature comparison. It is why a Stalwart operator may never see Waxwing.

| Surface | Bulwark | Waxwing |
|---|---|---|
| [jmap.io/software.html](https://jmap.io/software.html) | listed | not listed |
| Project site | [bulwarkmail.org](https://bulwarkmail.org), with a public demo | [heiko-w.github.io/waxwing](https://heiko-w.github.io/waxwing/) — screenshots, install snippet, limitations. Browser demo decided in [PR #113](https://github.com/Heiko-W/waxwing/pull/113); publish URL <https://heiko-w.github.io/waxwing/demo/> only after that demo is published |
| Stalwart community | Named in the August 2026 thread [What are you using for web mail?](https://support.stalw.art/t/what-are-you-using-for-web-mail/1428) | Not named in that thread |
| GitHub Discussions | on | off (`has_discussions: false` on [Heiko-W/waxwing](https://github.com/Heiko-W/waxwing), read 2026-12-23) |

Draft listing text, not submitted anywhere, is in
[introducing-waxwing.md](introducing-waxwing.md).

---

## Appendix: August 2026 snapshot

The rest of this file is the 2026-08-19 text, kept so the ranking that drove v0.13.0 stays
readable. Version numbers, "Bulwark has no offline", "Waxwing has no calendar", and the
open rows of the ranked list describe that date. The current comparison is §§1–6 above.

**Date:** 2026-08-19 · **Waxwing:** v0.12.0 · **Bulwark:** v1.8.1 (2026-08-06)

Bulwark (<https://bulwarkmail.org>, AGPL-3.0) is the closest thing Waxwing has to a direct
competitor: a webmail client for Stalwart over JMAP. This document records what it does that
Waxwing does not, what Waxwing does that it does not, and — the part that decides what is worth
building — which of the gaps a static-only client can close at all.

Sources are linked inline. Everything about Waxwing is cited to a path in this repository.

### A.1 The two projects are not the same shape

| | Waxwing | Bulwark |
|---|---|---|
| Runtime | Static files. No process, no database, no container | **Next.js 16 server process** required — Node ≥ 18, port 3000, reverse proxy |
| What the server does | — | Credential encryption, OAuth PKCE, runtime config, settings sync, admin/setup, plugin HTTP proxy ([architecture](https://bulwarkmail.org/docs/development/architecture)) |
| Mail traffic | Browser → JMAP direct | Browser → JMAP direct (the Node process is not a mail proxy) |
| Offline | Local Dexie replica, offline reading, offline outbox | **None.** "Mail data itself is always fetched fresh from the JMAP server" ([pwa docs](https://bulwarkmail.org/docs/features/pwa)) — the service worker caches the app shell only |
| Web Push | Contentless, direct to the browser push service (ADR-017) | Routed through the **hosted Bulwark Relay** by default (self-hostable; build-time variable) |
| Age / activity | — | Repo created 2026-03-13; 39 releases in 5 months; 136 open issues |
| Contributors | — | 60, of which one author holds 1127 of ~1400 commits |
| Third-party security audit | none | none |
| Licence | AGPL-3.0-only (2 MIT packages) | AGPL-3.0-only (fork lineage from [root-fr/jmap-webmail](https://github.com/root-fr/jmap-webmail), MIT) |

The runtime row is the whole disagreement. Several Bulwark features exist *because* there is a
server to put them on. Copying the feature without copying the server is sometimes possible
(§A.3), sometimes not (§A.5).

### A.2 Feasibility: what Stalwart actually offers a static client

Verified against Stalwart `main` @ `9497a5d` (2026-08-18), release v0.16.18.

| Capability | Standard | In Stalwart | Reachable from a static client |
|---|---|---|---|
| Mail | RFC 8621 | yes | yes — already used |
| Contacts | **RFC 9610** | yes | yes — already used |
| **Sieve scripts** | **RFC 9661** (Proposed Standard, 2024) | `SieveScript/get\|set\|query\|validate` | **yes** |
| Vacation response | RFC 8621 §8 | yes | yes — already used |
| **Calendars** | `draft-ietf-jmap-calendars-28` — RFC Editor queue, **no RFC number yet** | `Calendar/*`, `CalendarEvent/*`, `ParticipantIdentity/*`, `Principal/getAvailability` | **yes** |
| iTIP/iMIP scheduling | RFC 5546 / 6047 | **server-side**, incl. HTTP RSVP links | yes — the client does not implement iMIP |
| **Files** | `draft-ietf-jmap-filenode-14` — no RFC | `FileNode/*` (README claims draft-03) | yes, with draft-drift risk |
| Sharing | **RFC 9670** | `Principal/*`, `ShareNotification/*` | yes |
| Quota | RFC 9425 | yes | yes |
| **MDN / read receipts** | RFC 9007 | **not implemented** | only by building the MIME part by hand |
| CalDAV / CardDAV | RFC 4791 / 6352 | yes | same-origin only — cross-origin is structurally blocked (no `PROPFIND`/`REPORT` in `Access-Control-Allow-Methods`, no `Access-Control-Expose-Headers` so `ETag` is unreadable) |
| ManageSieve | RFC 5804 | yes (port 4190) | no — no raw TCP in a browser. Irrelevant: JMAP Sieve replaces it |
| S/MIME, PGP | — | **encryption at rest only**; the server never decrypts and does not verify signatures | client-side crypto only |

**The conclusion that matters: not one of the missing features requires a server component of our
own.** Everything Bulwark does with mail, calendars, contacts, files and filters goes over plain
JMAP. Where Bulwark needs its Node process is auth storage, config, admin and plugins — not
features.

**The one trap:** Stalwart's encryption-at-rest encrypts *incoming plaintext* with the user's
public PGP key or S/MIME certificate. On such an account a client without PGP/S/MIME **cannot
read the mailbox at all**. That makes §A.4.3 a correctness issue for a class of deployments, not a
comfort feature.

### A.3 Gaps — features Bulwark ships and Waxwing does not

#### A.3.1 Whole subsystems missing

| Feature | Bulwark | Waxwing | Waxwing's own position |
|---|---|---|---|
| **Calendar** — month/week/day/agenda, drag-to-reschedule, recurrence with scope editor, iMIP invitations, RSVP, `.ics` detection in mail, iCal/webcal subscriptions, birthday calendar, Jalali calendar | released | **nothing** — no `Calendar*` methods, no route (`apps/web/src/app/route/route.ts:18`) | spec §1.4 non-goal for V1, §10 roadmap V2 |
| **Tasks** | released (due date, priority, status) | nothing | spec §10, V2+ |
| **Files** — FileNode tree, streamed WebDAV PUT, previews, JMAP Sharing (RFC 9670), "shared with me" | released | nothing (blob transfer for attachments only, `packages/jmap/src/blob.ts`) | spec §10, V2+ |
| **Sieve filter rules** — visual rule builder, raw editor with syntax validation, round-trip preservation of foreign rules | released | **nothing but capability detection** (`packages/jmap/src/capabilities.ts`) | backlog §11, "the headline V1.x feature" |
| **S/MIME and PGP** | S/MIME released (privileged plugin since 1.7.6); PGP via community plugins; public-key management per account | nothing | spec NFR-SEC-05 (Could), V2+ |
| **Plugin/extension system** — 10 UI slots, hooks, granular permissions, sandboxing, marketplace with 14 plugins | released | nothing, and not a goal | only `config.json` + `theme.css` |

⚠️ `features.sieveEditor` is defined in `apps/web/src/app/config.ts:43` and documented in
`docs/configuration.md:142` ("Whether to offer the Sieve filter UI") — **no code reads it.** A
documented switch for a feature that does not exist.

#### A.3.2 Mail and compose

| Feature | Bulwark | Waxwing |
|---|---|---|
| **Multiple simultaneous accounts** | up to 5 concurrent logins, instant switching, several JMAP servers per deployment with auto-pick by domain | **one login**; delegated/shared accounts of that session do sync in parallel (`apps/web/src/sync/engine/fleet.ts`) but there is no "add account" |
| **Unified inbox** | across accounts, plus a cross-account mode (admin-gated, off by default) | none — backlog §11 (FR-MBX-05) |
| Scheduled send | released | backlog (FR-CMP-11) |
| Templates with placeholders | released | backlog (FR-CMP-12) |
| Read receipts (MDN) | released | none — and Stalwart has no JMAP MDN, so it means hand-built MIME |
| Snooze | — | backlog (FR-ORG-03) — *neither has it* |
| Pinned emails, category tabs | released | none |
| Nested tags with parent | released | flat labels with colours (`apps/web/src/mail/labels/`) |
| List-Unsubscribe one-click | released | backlog (FR-RD-09) |
| TNEF (`winmail.dat`) extraction | released | none |
| ZIP download of all attachments, `.eml`/ZIP import, forward-as-attachment | released | none |
| Print menu item | released | print CSS exists, **no menu entry** — no `print` key in `apps/web/src/i18n/locales/en/common.json` |
| `mailto:` / `webcal:` protocol handler | released | none — `apps/web/public/manifest.json` has no `protocol_handlers` |
| Saved searches | filter panel | backlog (FR-SRCH-03 remainder) |

#### A.3.3 Platform and ecosystem

| | Bulwark | Waxwing |
|---|---|---|
| **Languages** | **25** locales | **14** since v0.21.0 — `cs de en es fr it ja nl pl pt ru tr uk zh`, ~1 600 keys each; the twelve added are machine-generated and unreviewed (ADR-036) |
| RTL | active for ar/he/fa with layout flip | prepared, still unused: `RTL_LANGUAGES` lists eight scripts and no bundle ships one |
| Themes | bundled themes, **ZIP theme upload**, admin can force a theme, per-domain branding | 3-way theme switch, 6 accent palettes, `theme.css` override, `config.json` white-label |
| Setup | **web setup wizard** since 1.6.4 — JMAP probe, OAuth discovery, branding uploads, admin password | hand-edited `config.json` |
| Admin | Stalwart admin dashboard integration, audit log, policy pages | non-goal (spec §1.4) |
| 2FA / MFA | TOTP, password & 2FA management via Stalwart admin API, structured MFA login | OAuth + Basic only |
| Native mobile | React Native/Expo app (**beta**, "do not rely on this for primary email yet") | non-goal (FR-UI-03) — responsive PWA |
| Legacy IMAP servers | Legacy Proxy (**pre-1.0**, "wire shapes can change without notice", CardDAV write path returns `forbidden`) | non-goal |

### A.4 Where Waxwing is ahead

Worth stating, because these are the reasons to *not* switch to Bulwark:

1. **No server process.** One `x:Application/set` call and Stalwart hosts it. Bulwark needs Node, a
   port, a reverse proxy, four volumes and a process manager.
2. **Real offline.** Local replica, offline reading, an outbox that survives reload and reconnect,
   conflict UX. Bulwark has none of this — it caches the shell, not the mail.
3. **Push without a third party.** Contentless Web Push straight to the browser's push service.
   Bulwark's default path is the hosted Bulwark Relay, and its mobile app goes through Firebase.
4. **Verifiable releases.** `SHA256SUMS` plus `gh attestation verify --source-ref`.
5. **Test discipline as a stated rule** — a test must fail when the fix is removed (CONTRIBUTING.md);
   ~3312 unit tests, integration suites that assert they were not skipped, E2E against a live fixture.
6. **Size budget** — 256 KB gz against a 300 KB ceiling, enforced in CI.
7. **Documented refusals.** 22 ADRs saying what was not built and why.

### A.5 What should not be copied

#### A.5.1 S/MIME and PGP: what shipped, and what a key store would take

M5.15 ships the half that needs no cryptography — recognising a signed or encrypted message from
its MIME structure and telling the reader so. That closes the worst symptom: on an account with
Stalwart's encryption-at-rest switched on, every message previously rendered as an empty body with
no explanation. M5.19 adds the other crypto-free half: the signature part is no longer listed as an
attachment. RFC 8621 puts `smime.p7s` in `attachments` because it has a blobId and no `cid`, so
every signed message was growing a file nobody could open — and "save all" was archiving it.

The remaining half is verification and decryption. Two things previously written here need
correcting, because both were estimates presented as facts.

**Bundle size is not the constraint.** `.size-limit.js` measures the EAGER chunks; every lazy
route and dialog chunk is excluded by name. A verification stack behind `import()` — loaded only
when a signed message is opened — would not touch the 300 KB budget at all. The cost is dependency
weight and maintenance, not the budget.

**The trust model is the constraint, and it is different for the two schemes.**

- **S/MIME** needs a validated certificate chain, and the browser exposes neither its root store
  nor a chain-validation API. Shipping a CA bundle is the only way to have one, and then this app
  owns a PKI trust decision on the user's behalf. A tick that means "signed by a certificate we
  could not check" reads to every user as "verified sender". That is the one failure mode worth
  refusing outright.
- **PGP** has no chain. Its answer is a key the user has accepted, which is a *public*-key store —
  no private material, so none of the shared-computer or XSS-escalation questions below apply to
  verification alone. This is genuinely buildable and is the more promising half; what it costs is
  an OpenPGP packet parser (openpgp.js is ~300 KB, lazily loaded) plus a key-import and
  key-acceptance UI.

Decryption is the part that needs private keys, and there the original three points stand:

- **A key store.** Private keys in IndexedDB as non-extractable `CryptoKey`s where the algorithm
  allows, a passphrase path where it does not, and a considered answer to what happens on a shared
  computer — the same question `FR-AUTH-09` already answers for the mail cache.
- **An XSS threat model.** Any script injected into the app document could reach the key material.
  The sandboxed body frame already isolates mail HTML; a key store raises what an escape would
  cost.
- **A recovery story.** A user who loses the key loses the mail, and the app has to say so before
  they rely on it rather than after.

That is a milestone, not a follow-up commit, and it should be scoped as one. The honest ranking
inside it: PGP signature verification first (public keys only, no new class of secret), then PGP
decryption, then S/MIME — which stays blocked on the trust root until a browser exposes one or the
project accepts owning a CA bundle.

#### A.5.0 Assessed and declined, with reasons (2026-08-19)

Rank 9 of the closing list was worked through item by item. Two of the four are not
implementable in this architecture at all, and two are owner decisions rather than engineering
ones. Recording that here is the point: "everything possible and sensible" needs the *not
sensible* half written down too.

**Setup wizard — not possible as Bulwark has it; the useful half now SHIPS.** Theirs writes a
config file and an admin password to disk, which requires the Node process. A static client cannot
write `config.json`; it can only read it. The half that *is* possible — a config generator — is
M5.20, in Settings → Server: it describes the server the session is already connected to, checks
OAuth discovery, shows the file, and saves it.

It reads the live session rather than probing an address the admin types, and that is the design
decision worth recording. CORS, redirects and the URLs the server advertises are exactly what the
app has already proved by rendering at all; re-deriving them from a second unauthenticated request
would describe a connection nobody has tested. What the session cannot answer — whether OAuth
discovery responds — is one fetch, and "could not check" is carried through as its own answer.
Flattening it into "no OAuth" would silently disable OAuth for a deployment that has it, from one
failed request.

**MDN / read receipts — done, on the owner's decision (M5.22).** The principle was never in doubt:
NFR-PRIV-01 says the app makes no network request the reader did not ask for, and a read receipt is
precisely a request the *sender* made on the reader's behalf. What that forbids is the automatic
answer, not the feature. Waxwing shows a banner naming who would be told and sends only when the
reader presses the button; the notification reports `manual-action/MDN-sent-manually`, which is the
truth about how it came to exist.

The banner names the ADDRESS rather than "the sender", because `Disposition-Notification-To` is a
separate header that may point anywhere — a receipt addressed away from `From` is the shape used to
confirm a live mailbox, and when the two differ the banner says so.

There is deliberately no "never ask again for this sender": that would be a stored list of who the
reader refuses, which is a worse thing to hold than the question is to see. `$mdnsent` (RFC 3503)
records the ones that WERE answered, server-side, so no second device asks twice.

Two things had to be measured rather than assumed, and both would have shipped broken. RFC 8098
requires `Content-Type: multipart/report; report-type=disposition-notification`, and JMAP has no
field for a content-type parameter: `type` alone drops it, a `headers: [...]` array is refused
("Headers have to be set individually"), and only `type` together with `header:Content-Type:asText`
produces it. And the receipt cannot be created outside a mailbox — Stalwart refuses both an absent
and an empty `mailboxIds` — so it is created in Drafts and destroyed by `onSuccessDestroyEmail` in
the same request. The whole flow was verified end to end against the fixture: created, submitted,
destroyed, nothing left behind, and the receipt delivered.

**TNEF (`winmail.dat`) — done (M5.21).** This was written off as a poor ratio, which was an
estimate about cost, not a measurement. Measured: the attachment-extraction subset of MS-OXTNEF is
one file with no dependency, and it lives in a lazy chunk that only a reader who actually opens a
`winmail.dat` ever fetches. The reader gets the invoice instead of a file they cannot open.

The ratio argument had also mis-stated the cost. Splitting it out required moving the *recognition*
predicate into its own module: a file that is both statically and dynamically imported cannot be
code-split at all, and with the two together the decoder sat in the eager bundle with no lazy chunk
emitted. That is a one-line-looking mistake worth ~0.5 KB gz on first paint, and it is invisible
without checking what the bundler actually emitted.

What is NOT decoded is the RTF body and the MAPI property tables — a large surface for no
reader-visible gain, since the message's own `text/plain` alternative already carries the text.

**Theme upload — possible, with a security caveat that has to be answered first.** Bulwark accepts
a ZIP of CSS variables. Arbitrary CSS is not inert: `background-image: url(https://…)` in a
user-supplied stylesheet is an outbound request, and a selector can be used to leak the presence
of content. A safe version restricts input to `--waxwing-*` custom properties with validated
values — which is a parser and a validator, not an unzip.



- **Plugin system.** It is the reason Bulwark needs a host-side HTTP proxy and a permission model,
  and the reason S/MIME had to become a "privileged tier". For Waxwing it would mean either giving
  up static-only or shipping an in-browser sandbox with the same key-isolation problem.
- **Relay.** A hosted push service is a server we said we would not run (spec §1.4).
- **Legacy proxy.** IMAP/SMTP bridging is a separate product, not a client feature.
- **Native app.** Explicit non-goal, and Bulwark's own is beta.
- **Admin dashboard.** Stalwart's own WebUI covers it (spec §1.4).

### A.6 Ranked closing list

**Status as of 2026-08-19.** Five rows are done, one is partly done, one is assessed and
deliberately declined (§A.5.0), and two remain open. The table is the original ranking with the
outcome against each entry, so what is left stays legible.

| Rank | Status |
|---|---|
| 1 Sieve filter rules | **done** — M5.2, ADR-023 |
| 2 Calendar | **done** — month, week and agenda views (M5.6, M5.13); create/edit/delete for single events (M5.11). Series are read-only BY DESIGN — a recurrence scope editor is the one deliberate omission, see `isEditable` |
| 3 Multi-account | **done, by switching** (M5.10/M5.14/M5.16) — registry, derived scopes, per-account forget, add-account and a switcher. NOT concurrent sessions: one account is active at a time, so a unified inbox across accounts remains out of reach without reworking the session provider |
| 4 More languages | **pipeline done** (M5.9) — Weblate config, `docs/translating.md`, RTL scripts pre-listed. The strings themselves need speakers, not a machine |
| 5 S/MIME / PGP read + verify | **reading done** (M5.15, M5.19) — signed and encrypted mail is recognised and explained, and the signature part no longer appears as an attachment. No cryptography is performed. Verification and decryption remain, and §A.5.1 now says which parts are blocked on what: PGP verification is buildable (public keys only), S/MIME verification is blocked on a trust root the browser does not expose |
| 6 Files (FileNode) | **done** — M5.7; browse, upload, folders, delete, download, an inline preview (M5.17) on the reader's own policy, and RFC 9670 sharing (M5.18): a principal picker, three named roles, and grants written one at a time. Measured against the live server, which is how the `Principal/query` `name` filter was found to return nobody |
| 7 Templates, scheduled send, saved searches, snooze | **done** — M5.4/M5.5/M5.8, all four |
| 8 Small parity items | **done** — M5.3, all seven |
| 9 Setup wizard, theme upload, MDN, TNEF | **done, except the one that cannot be built** — config generator (M5.20), TNEF unpacking (M5.21) and read receipts (M5.22, confirmed by hand, never automatic). Theme upload is not implementable as Bulwark has it: it writes files to disk, which needs the Node process a static client does not have |

**On row 4.** The framework, the 882 keys and the switcher are all in place, so "add 23 languages"
is a matter of producing 23 × 882 strings. Machine-translating them would produce text nobody has
read in a program where confusing "Discard" with "Archive" costs the user a message. What is worth
building is the *pipeline* — a Weblate connection, the RTL switch, and a contributor workflow —
and then letting speakers fill it. That is the reading of "possible and sensible" this project
should take.

#### The original ranking

Ordered by (reason to choose Bulwark) ÷ (cost, given §A.2).

| # | Gap | Why it ranks here |
|---|---|---|
| 1 | **Sieve filter rules UI** | RFC 9661 is *final*, Stalwart implements `validate`, capability detection already exists, a dead config key already promises it, and the plan already calls it the headline V1.x feature. Highest value per unit of work in the list. |
| 2 | **Calendar** | The single largest reason to pick Bulwark. Feasible over JMAP; the server does iMIP. But it is a subsystem, not a feature: route, views, recurrence, timezones, invitations. Caveat: the spec is still a draft in the RFC Editor queue. |
| 3 | **Multi-account + unified inbox** | The data layer is already account-scoped (ADR-004, ADR-008) and the engine fleet already runs one engine per account. Mostly auth storage and UI. |
| 4 | **More languages** | 2 → 25 is the most visible gap and the cheapest to close: the framework, the 882 keys and the switcher are all in place. Needs a translation pipeline (Weblate), not code. |
| 5 | **S/MIME / PGP read + verify** | A *correctness* issue where Stalwart's encryption-at-rest is on: without it the mailbox is unreadable. Security-critical, and the plugin escape hatch is not available. |
| 6 | **Files (FileNode)** | Straightforward over JMAP, but the draft is at -14 while Stalwart claims -03. Verify against a live session before committing. |
| 7 | Templates, scheduled send, saved searches, snooze | Ordinary backlog items, each small. |
| 8 | Small parity items | Print menu entry, `mailto:` protocol handler, ZIP-download of attachments, `.eml` import, forward-as-attachment, List-Unsubscribe, PWA badge. |
| 9 | Setup wizard, theme upload, MDN, TNEF | Lowest ratio; MDN needs hand-built MIME, TNEF is a decoder for a Microsoft legacy format. |

The August ranking's calendar row said series were read-only. That was true of v0.13.0.
v0.15.0 added series editing, invitations and RSVP ([README](../README.md);
`apps/web/src/calendar/CalendarPage.tsx`). The appendix keeps the August sentence so the
history stays honest; §4 is the current state.
