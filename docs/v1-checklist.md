# When Waxwing is 1.0.0

**Status of this list:** 2026-12-23, against v0.26.3.  
**This document does not raise the version and does not publish a release.** Tagging
`v1.0.0` remains the owner's call, and only after every **Open** row below is **Done**
or explicitly accepted in writing.

Waxwing's 1.0 promise is a stable, worry-free webmail client for Stalwart, with no
extra server. A feature list is not that promise. The rows below are the checkable
parts: stability, data integrity, security posture, Stalwart compatibility, and the
admin path to pin, verify, upgrade and roll back.

Each row names how to check it. A row without a check is not on this list.

## How to read the status

| Mark | Meaning |
| --- | --- |
| **Done** | True of v0.26.3, with the evidence named in the row. |
| **Open** | Not yet true, or not yet re-checked after a change that could have broken it. |
| **Accepted** | A stated limit of a static browser client. 1.0 does not wait on closing it. The limit stays documented. |
| **Not a 1.0 gate** | In scope, and not required to tag 1.0. |

## Stability

| ID | Check | Status | Evidence / what would close it |
| --- | --- | --- | --- |
| S1 | The local and hosted gates are green on the release commit: `pnpm verify`, `pnpm check:actions:deep`, `pnpm verify:e2e`. | **Done** | README status; CI on `main`. Re-run on the commit that would be tagged. |
| S2 | Initial JavaScript stays inside the 300 KB gz budget. | **Done** | `pnpm size` / `size-limit`. Measured 291.85 kB gzipped on 2026-12-23 after Vite 8.4.5. |
| S3 | A person has used Waxwing as their daily mail client against a real Stalwart, with more than one mailbox, long enough for defects that tests miss to show up. | **Open** | README still records that this use has not happened. Close with a dated note of which servers and mailboxes were lived in, and with the defects from that use closed or accepted. |
| S4 | Defects found in that daily use that lose mail, send twice, or leave a folder empty are closed. | **Open** | Depends on S3. The existing outbox and sync suites stay necessary; they are not a substitute for S3. |

## Data integrity

| ID | Check | Status | Evidence / what would close it |
| --- | --- | --- | --- |
| D1 | A queued send is never silently re-sent after a lost response (`EmailSubmission` is not idempotent). | **Done** | Outbox chaos suite; M3.3 / ADR notes in the implementation plan. |
| D2 | Offline actions survive reload, tab hand-over and reconnect; a transient failure stays pending rather than rolling back. | **Done** | Same outbox work; FR-OFF-03. |
| D3 | Opening a folder shows that folder, not a cache window of it. | **Done** | ADR-030. |
| D4 | End-to-end coverage asserts that mail, drafts and flags survive the paths that have already lost data once (open/close draft, send leftovers, folder window deltas). | **Done** | `e2e/tests/integrity.spec.ts` runs in `pnpm e2e:write` against the live Stalwart fixture and reads the mailbox back over JMAP. Green on 2026-12-23 against 1.0.0 and 0.16.27: open/close leaves a foreign draft's id, blob, body, Bcc, attachments and unmatched From untouched; closing immediately after typing keeps the body; a queued flag survives a dropped JMAP replay. Send leftovers stay in `e2e/tests/write.spec.ts` (one Sent copy, `$draft` cleared). Folder-window deltas stay in `e2e/tests/read.spec.ts` (`M-13 mail older than the cache window`). |
| D5 | Creates that JMAP cannot make idempotent are documented, and a retry does not invent a second object without the user seeing it. | **Done** as a stated limit | [ADR-038](adr/038-creates-are-not-idempotent-and-jmap-offers-no-key.md). The limit stays named at 1.0. |

## Security posture

| ID | Check | Status | Evidence / what would close it |
| --- | --- | --- | --- |
| C1 | HTML mail is sanitised and rendered in a script-free sandbox; remote content is blocked by default. | **Done** | [`SECURITY.md`](../SECURITY.md) §1; `packages/mail-html` tests. |
| C2 | Tokens are not stored in `localStorage`; public-computer mode wipes the ephemeral replica. | **Done** | [`SECURITY.md`](../SECURITY.md) §3. |
| C3 | Release artefacts carry `SHA256SUMS` and a Sigstore provenance attestation; the documented verify commands include `--source-ref`. | **Done** | Release workflow; verified against the published v0.26.3 zip on 2026-12-23 (`sha256sum -c` OK; `gh attestation verify … --source-ref refs/tags/v0.26.3` exit 0). |
| C4 | No open advisory in a package that ships in the browser bundle, unless the advisory is shown not to apply and the exception is written next to the pin. | **Done** | `apps/web` and `packages/mail-html` ship DOMPurify 3.5.2. `pnpm audit --prod` on 2026-12-23 reports no known vulnerabilities. |
| C5 | Build-time advisories that do not ship are triaged in [`SECURITY.md`](../SECURITY.md) §5, not left unnamed. | **Done** | `pnpm audit` on 2026-12-23 reports no known vulnerabilities. Vite is 8.4.5; initial JS is 291.85 kB gzipped, inside the 300 KB budget. [`SECURITY.md`](../SECURITY.md) §5 records that re-check. |
| C6 | The threat model still matches the code: phishing check is friction; cached mail is not encrypted at rest; a user cannot verify the app the origin served. | **Accepted** | [`SECURITY.md`](../SECURITY.md). These stay named at 1.0. |
| C7 | [`SECURITY.md`](../SECURITY.md) names a supported-version policy that matches 1.0 (today it says pre-1.0, latest release only, no backports). | **Open** | Update the policy in the same change that tags 1.0. |

## Stalwart compatibility

| ID | Check | Status | Evidence / what would close it |
| --- | --- | --- | --- |
| T1 | The release zip installs as a Stalwart Application and is served under `/webmail/`. | **Done** | `pnpm e2e:bundle` in `pnpm verify:e2e`. Measured again on 2026-12-23 against 1.0.0, 1.3.2 and 0.16.27 with the v0.26.3 zip. |
| T2 | The same gate is green on the documented baselines: Stalwart 1.0.0 and 0.16.27. | **Done** | CI jobs `e2e` and `e2e (Stalwart 0.16.27)`; ADR-048. |
| T3 | The gate is green on the current Stalwart 1.x release, not only on 1.0.0. | **Open** | Current upstream on 2026-12-23 is **v1.3.2**. The fixture default is still `v1.0.0-alpine`. Application pin/update/rollback behaved the same on 1.3.2 as on 1.0.0 in the probe for this document; the mail/OAuth/JMAP suites have not been re-run on 1.3.2 in CI. Close by pinning CI to a named 1.x release and recording the green run. |
| T4 | An admin can pin a version, verify origin, upgrade deliberately, and roll back, using only Stalwart and the release artefacts. | **Done** | [`docs/stalwart-admin-playbook.md`](stalwart-admin-playbook.md), checked against live 1.0.0, 1.3.2 and 0.16.27 on 2026-12-23. |
| T5 | Other JMAP servers. | **Accepted** | FR-SRV-01/02 are best effort. Stalwart is the server 1.0 is for. Cyrus has no container image this project can gate on. |

## Operations and honesty

| ID | Check | Status | Evidence / what would close it |
| --- | --- | --- | --- |
| O1 | Deployment docs describe the actual Stalwart 1.x Application update path: default interval 90 days, no background poll, `UpdateApps` forces a fetch, Stalwart does not verify the zip. | **Done** | This change; probe notes in the playbook. |
| O2 | Known product limits stay in the README: no human screen-reader pass; twelve machine-translated languages unread; PGP/S/MIME recognised and not verified. | **Accepted** | README "Known gaps"; [`docs/accessibility.md`](accessibility.md). A human screen-reader pass is still the largest accessibility gap; 1.0 may ship with it named, as G3 did, if the owner repeats that decision against this list. |
| O3 | A public live demo in the browser, with no Waxwing server. | **Not a 1.0 gate** | Owner decision 2026-12-23: the demo is in scope. It is built in [#113](https://github.com/Heiko-W/waxwing/pull/113) from a recording of the Stalwart fixture; JMAP is answered in the browser. Tagging 1.0 does not wait on it. The lack of a public Stalwart is no longer a reason to exclude it. Local fixture demo remains `pnpm demo`. |

## What 1.0 is not waiting on

- A version bump in this change.
- Publishing `@waxwing/jmap` or `@waxwing/jscontact` to npm (D1 is still unconfirmed; both stay `private`).
- Closing every accepted limit in [`SECURITY.md`](../SECURITY.md).
- The browser live demo ([#113](https://github.com/Heiko-W/waxwing/pull/113)). It is in scope and is not a 1.0 gate.
- A real public mailbox on a hosted mail server.

## Sign-off

When every **Open** row is **Done** or the owner has accepted it in writing, `v1.0.0`
can be tagged. Until then the README status stays pre-1.0, and this table is the
list of what that sentence means.
