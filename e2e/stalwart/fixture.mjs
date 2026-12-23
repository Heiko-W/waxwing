// Waxwing — Stalwart JMAP dev/E2E fixture control script (WP P0.4).
//
// Subcommands (see the e2e package `server:*` scripts and ./README.md):
//   up [profile]  compose up -d -> wait ready -> provision accounts -> smoke check
//   down          compose down -v (removes containers + ephemeral volumes)
//   provision     idempotent: create the test domain + accounts over the JMAP mgmt API
//   smoke         assert the fixture is a working, auth-enforcing JMAP server
//   status        print container state + connection details
//
// No third-party deps — Node >= 22 globals only (fetch, URL, Buffer). The functions and
// constants are also exported for a future Playwright global-setup (M1.9).

import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { fetchThrottled } from './http.mjs'

const COMPOSE_FILE = fileURLToPath(new URL('./docker-compose.yml', import.meta.url))

export const HOST_PORT = 18080
export const BASE_URL = `http://localhost:${HOST_PORT}`

// Stalwart rejects `test.example`; use the RFC 6761 reserved `.test` TLD (never resolves
// on the public internet) — see docs/adr/002.
export const DOMAIN = 'waxwing.test'

// One shared, dev-only password for every fixture account (admin + users). World-known by
// design: this server is local, plain-HTTP and ephemeral. Never reuse it anywhere real.
export const PASSWORD = 'waxwing-e2e-Pw1!'

// The stable master admin, provided to the container via STALWART_RECOVERY_ADMIN.
export const ADMIN = { login: 'admin', password: PASSWORD }

// Test users, provisioned under DOMAIN with PASSWORD. `login` is the full Basic/JMAP name.
export const ACCOUNTS = [
  { name: 'alice', description: 'Alice Anderson (Waxwing e2e)' },
  { name: 'bob', description: 'Bob Baker (Waxwing e2e)' },
  { name: 'carol', description: 'Carol Chen (Waxwing e2e)' },
].map((account) => ({ ...account, login: `${account.name}@${DOMAIN}`, password: PASSWORD }))

const JMAP_URL = `${BASE_URL}/jmap`
const SESSION_URL = `${BASE_URL}/.well-known/jmap` // 307 -> /jmap/session
const MGMT_USING = ['urn:ietf:params:jmap:core', 'urn:stalwart:jmap']

// Container names per profile (see docker-compose.yml `container_name`). Both variants bind
// the same host port, so at most one may run at a time — used by the conflict preflight.
const CONTAINER = { dev: 'waxwing-stalwart-dev', main: 'waxwing-stalwart-main' }

// The compose project name (`name:` in docker-compose.yml) prefixes every named volume.
const VOLUME = {
  dev: 'waxwing-stalwart_stalwart-data',
  main: 'waxwing-stalwart_stalwart-main-data',
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const basicAuth = (login, password) =>
  `Basic ${Buffer.from(`${login}:${password}`).toString('base64')}`

const isNonEmptyObject = (value) =>
  !!value && typeof value === 'object' && Object.keys(value).length > 0

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

function compose(args) {
  execFileSync('docker', ['compose', '-f', COMPOSE_FILE, ...args], { stdio: 'inherit' })
}

// Fail fast with an actionable message if Docker itself is missing/stopped, instead of
// letting a raw ENOENT / "Cannot connect to the Docker daemon" dump surface from deep in
// execFileSync. Runs before any compose invocation in up()/down().
function preflightDocker() {
  try {
    execFileSync('docker', ['compose', 'version'], { stdio: 'ignore' })
  } catch {
    throw new Error(
      'Docker not found or not running — install/start Docker (docker + docker compose) and retry.',
    )
  }
}

// Refuse to start one profile while the other is already up: both bind host port 18080, so
// compose would otherwise fail with a raw "port is already allocated". Give the actionable
// remedy instead.
function assertNoConflictingProfile(profile) {
  const other = profile === 'dev' ? 'main' : 'dev'
  const running = execFileSync(
    'docker',
    ['ps', '--filter', `name=${CONTAINER[other]}`, '--format', '{{.Names}}'],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
  ).trim()
  if (running) {
    throw new Error(
      `${CONTAINER[other]} is already using port ${HOST_PORT} — run ` +
        `\`pnpm e2e:server:down\` first, then \`up ${profile}\`.`,
    )
  }
}

function dockerOut(args) {
  return execFileSync('docker', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim()
}

/**
 * Warn when the data volume is OLDER than the image now running on it.
 *
 * Stalwart seeds its first-boot defaults only into a VIRGIN registry — the whole block in
 * `crates/common/src/manager/defaults.rs` is nested inside `if count_object(OidcProvider) == 0`, and
 * that includes the RFC 9749 VAPID keypair v0.16.14 generates. The registry lives in a NAMED volume
 * that `up` deliberately does NOT remove (that would destroy seeded state without asking; `down -v`
 * is the explicit, data-losing step). So the ordinary upgrade path — bump the pinned tag, run `up` —
 * boots a new binary against a registry an older version populated, and those defaults are silently
 * never generated. The symptom surfaces far away, as a capability the pinned version is supposed to
 * have simply being absent (`e2e/tests/settings.spec.ts` fails on its premise while the pin is fine).
 *
 * A volume created BEFORE the image was built cannot have been populated by that image, which makes
 * this a cheap and general detector — no per-version knowledge, no capability list to maintain.
 *
 * It only ever WARNS: it never blocks `up` and never deletes data. It is also strictly best-effort —
 * every failure path (docker output shape changed, volume not created yet, unparseable timestamps)
 * falls through silently, because a diagnostic must not be able to break the fixture it diagnoses.
 */
function warnIfVolumePredatesImage(profile) {
  try {
    const volume = VOLUME[profile]
    if (!volume) return
    const volumeAt = Date.parse(
      dockerOut(['volume', 'inspect', '--format', '{{.CreatedAt}}', volume]),
    )
    const imageId = dockerOut(['inspect', '--format', '{{.Image}}', CONTAINER[profile]])
    const imageAt = Date.parse(dockerOut(['image', 'inspect', '--format', '{{.Created}}', imageId]))
    if (!Number.isFinite(volumeAt) || !Number.isFinite(imageAt) || volumeAt >= imageAt) return
    console.warn(
      `[fixture] WARNING: the data volume ${volume} predates the image it is running on.\n` +
        "  It was populated by an OLDER Stalwart, so this version's first-boot defaults (the\n" +
        '  RFC 9749 VAPID keypair among them) were never generated and capabilities may be missing.\n' +
        '  If you just bumped the pinned tag: `pnpm e2e:server:down` then `pnpm e2e:server`.\n' +
        '  That DELETES all fixture data — see e2e/stalwart/README.md "Upgrading the pinned image".',
    )
  } catch {
    // Best-effort diagnostic only — never let it fail `up`.
  }
}

// Poll the JMAP session endpoint until the server answers 200 (listener up + datastore
// ready). The task's readiness signal for `e2e:server`. Budget (120s) is kept >= the
// compose healthcheck window (start_period 5s + 24 * 5s ~= 125s) so a slow cold boot on a
// busy CI runner is not tripped by this poll before the container would report healthy.
async function waitForReady(timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    try {
      const res = await fetchThrottled(SESSION_URL, { redirect: 'follow' })
      if (res.status === 200) return
    } catch {
      // Listener not accepting connections yet — keep polling.
    }
    if (Date.now() > deadline) throw new Error(`Stalwart not ready after ${timeoutMs} ms`)
    await sleep(500)
  }
}

// A single-call JMAP management request, authenticated as the recovery admin.
async function jmap(methodCalls) {
  const res = await fetchThrottled(JMAP_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: basicAuth(ADMIN.login, ADMIN.password),
    },
    body: JSON.stringify({ using: MGMT_USING, methodCalls }),
  })
  if (!res.ok) throw new Error(`JMAP request failed: HTTP ${res.status} — ${await res.text()}`)
  const [name, args] = (await res.json()).methodResponses[0]
  if (name === 'error') throw new Error(`JMAP error: ${JSON.stringify(args)}`)
  return args
}

async function queryFirstId(object, filter) {
  const args = await jmap([[`x:${object}/query`, { filter }, '0']])
  return args.ids[0] ?? null
}

async function ensureDomain() {
  const existing = await queryFirstId('Domain', { name: DOMAIN })
  if (existing) return { id: existing, created: false }
  const args = await jmap([['x:Domain/set', { create: { d: { name: DOMAIN } } }, '0']])
  const created = args.created?.d
  if (!created) throw new Error(`Domain ${DOMAIN} not created: ${JSON.stringify(args.notCreated)}`)
  return { id: created.id, created: true }
}

async function ensureAccount(account, domainId) {
  const existing = await queryFirstId('Account', { name: account.name })
  if (existing) return { ...account, id: existing, created: false }
  const args = await jmap([
    [
      'x:Account/set',
      {
        create: {
          a: {
            '@type': 'User',
            name: account.name,
            description: account.description,
            domainId,
            credentials: { 0: { '@type': 'Password', secret: account.password } },
          },
        },
      },
      '0',
    ],
  ])
  const created = args.created?.a
  if (!created) {
    throw new Error(`Account ${account.login} not created: ${JSON.stringify(args.notCreated)}`)
  }
  return { ...account, id: created.id, created: true }
}

/**
 * Give every test account a disk quota (M3.7, FR-QTA-01).
 *
 * Stalwart advertises `urn:ietf:params:jmap:quota` out of the box but returns an EMPTY `Quota/get`
 * list until an account actually HAS one — so without this, the quota bar has nothing to reflect and
 * the M3.7 Done-when ("the quota bar reflects a filled test account") is untestable.
 *
 * The key is `maxDiskQuota`, camelCase: Stalwart's `quotas` map is keyed by its `StorageQuota` enum,
 * and `MaxDiskQuota` / `max-disk-quota` are both rejected with `invalidPatch`.
 *
 * 100 MB is chosen to be roomy: uploads are capped at 50 MB and the seeded corpora are tiny, so no
 * existing send/upload test can bump into it — but it is small enough that a filled account moves
 * the bar. Idempotent, like the rest of `provision()`.
 */
const ACCOUNT_QUOTA_BYTES = 100 * 1024 * 1024

async function ensureQuota(accountId) {
  const args = await jmap([
    [
      'x:Account/set',
      { update: { [accountId]: { quotas: { maxDiskQuota: ACCOUNT_QUOTA_BYTES } } } },
      '0',
    ],
  ])
  if (args.notUpdated?.[accountId]) {
    throw new Error(`Quota not set on ${accountId}: ${JSON.stringify(args.notUpdated[accountId])}`)
  }
}

/**
 * Delegation, so M4.4 (shared accounts) is testable at all (M4.4 stage 4).
 *
 * Without this the fixture provisions three STANDALONE users, `secondaryMailAccounts()` returns `[]`
 * for every one of them, and every shared-account path in the app is dead code in every suite —
 * M4.4's own "Done when" ("a fixture delegation setup shows the shared mailbox") is unprovable.
 *
 * Established against the live fixture (Stalwart v0.16.14) rather than assumed:
 *
 *  - **Sharing is `Mailbox/set` + `shareWith`** (JMAP Sharing / `urn:ietf:params:jmap:mail:share`,
 *    which Stalwart advertises per account), keyed by the grantee's PRINCIPAL id. Principal ids and
 *    account ids coincide here — `Principal/query` returns the same short ids as the session's
 *    `accounts` map — but they are conceptually distinct, so we resolve principals explicitly.
 *  - **The grantor shares; the admin cannot do it for them.** Each `Mailbox/set` runs as the owning
 *    user, which is why this takes their Basic credentials rather than the recovery admin's.
 *  - **The grantee then sees the account** in `/.well-known/jmap` with `isPersonal: false` and
 *    `urn:ietf:params:jmap:mail` in that account's OWN `accountCapabilities` — which is exactly what
 *    `packages/jmap/src/session.ts` filters on — and sees ONLY the shared mailbox, not the whole tree.
 *  - **`Account.isReadOnly` stays `false` even for a read-only share.** The truth lives in each
 *    mailbox's `myRights`; the account flag is not a usable signal (this is why B34 gates on rights
 *    per mailbox, and why the account-level "Read only" badge cannot be trusted to mean anything).
 *  - Writes beyond the grant are rejected server-side, PER ID, as
 *    `notUpdated[id] = { type: 'forbidden', description: … }` — never wholesale.
 *
 * Two shares, so both halves are covered: bob grants alice READ-WRITE (triage must work), carol
 * grants alice READ-ONLY (triage must be refused).
 */
const DELEGATIONS = [
  { owner: 'bob', grantee: 'alice', access: 'rw' },
  { owner: 'carol', grantee: 'alice', access: 'ro' },
]

/** The two right-sets a share is granted with. `mayShare` stays false: a grantee may not re-share. */
const SHARE_RIGHTS = {
  rw: {
    mayReadItems: true,
    mayAddItems: true,
    mayRemoveItems: true,
    maySetSeen: true,
    maySetKeywords: true,
    mayCreateChild: false,
    mayRename: false,
    mayDelete: false,
    maySubmit: false,
    mayShare: false,
  },
  ro: {
    mayReadItems: true,
    mayAddItems: false,
    mayRemoveItems: false,
    maySetSeen: false,
    maySetKeywords: false,
    mayCreateChild: false,
    mayRename: false,
    mayDelete: false,
    maySubmit: false,
    mayShare: false,
  },
}

const SHARE_USING = [
  'urn:ietf:params:jmap:core',
  'urn:ietf:params:jmap:mail',
  'urn:ietf:params:jmap:mail:share',
  'urn:ietf:params:jmap:principals',
]

/** A JMAP request as a regular USER (sharing is the grantor's own act, not the admin's). */
async function jmapAs(account, using, methodCalls) {
  const res = await fetchThrottled(JMAP_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: basicAuth(account.login, account.password),
    },
    body: JSON.stringify({ using, methodCalls }),
  })
  if (!res.ok) throw new Error(`JMAP request failed: HTTP ${res.status} — ${await res.text()}`)
  const [name, args] = (await res.json()).methodResponses[0]
  if (name === 'error') throw new Error(`JMAP error: ${JSON.stringify(args)}`)
  return args
}

/** The account id the OWNER's own session names — the one their `Mailbox/set` must be scoped to. */
async function ownAccountId(account) {
  const res = await fetchThrottled(SESSION_URL, {
    headers: { authorization: basicAuth(account.login, account.password) },
    redirect: 'follow',
  })
  if (!res.ok) throw new Error(`session for ${account.login}: HTTP ${res.status}`)
  const doc = await res.json()
  const id = Object.keys(doc.accounts ?? {}).find((key) => doc.accounts[key].isPersonal)
  if (!id) throw new Error(`no personal account in ${account.login}'s session`)
  return id
}

/**
 * What a new directory has to carry to be accepted: nothing on 0.16 (a node with no blob is a
 * directory), `@type: "Directory"` on 1.0, which refuses to create anything untyped. The server
 * says which it speaks — `supportedNodeTypes` in the account's filenode capability, present only on
 * 1.0 — so this asks rather than being told a version. Same rule as `fileNodeWire` in
 * `packages/jmap/src/filenode-wire.ts`; duplicated because this file is plain Node with no build.
 */
async function directoryKind(account) {
  const res = await fetchThrottled(SESSION_URL, {
    headers: { authorization: basicAuth(account.login, account.password) },
    redirect: 'follow',
  })
  if (!res.ok) throw new Error(`session for ${account.login}: HTTP ${res.status}`)
  const doc = await res.json()
  const capability = Object.values(doc.accounts ?? {}).find((entry) => entry.isPersonal)
    ?.accountCapabilities?.['urn:ietf:params:jmap:filenode']
  return Array.isArray(capability?.supportedNodeTypes) ? { '@type': 'Directory' } : {}
}

/** The grantee's principal id, as the OWNER's account can see it. */
async function principalIdFor(owner, ownerAccountId, granteeLogin) {
  const args = await jmapAs(owner, SHARE_USING, [
    ['Principal/get', { accountId: ownerAccountId, ids: null }, '0'],
  ])
  const found = (args.list ?? []).find(
    (principal) => principal.email === granteeLogin || principal.name === granteeLogin,
  )
  if (!found) throw new Error(`principal ${granteeLogin} not visible to ${owner.login}`)
  return found.id
}

/**
 * One test account, named either way round.
 *
 * `ACCOUNTS` carries both a short `name` ("carol") and a `login` ("carol@waxwing.test"), and the
 * callers of the share helpers reach for whichever the surrounding test already had in a constant.
 * Matching only on `name` made `shareFileFolder('carol@waxwing.test', …)` throw `unknown pair` from
 * inside a `beforeAll`, which Playwright reports as a test that failed in 0 ms with no page in it —
 * a long way from "you passed the login".
 */
function accountNamed(which) {
  return ACCOUNTS.find((account) => account.name === which || account.login === which)
}

/** Idempotent: `shareWith` is a full replacement, so re-writing the same grant is a no-op update. */
async function ensureDelegation({ owner, grantee, access }) {
  const ownerAccount = accountNamed(owner)
  const granteeAccount = accountNamed(grantee)
  if (!ownerAccount || !granteeAccount)
    throw new Error(`unknown delegation pair ${owner}/${grantee}`)

  const ownerAccountId = await ownAccountId(ownerAccount)
  const granteePrincipal = await principalIdFor(ownerAccount, ownerAccountId, granteeAccount.login)

  const boxes = await jmapAs(ownerAccount, SHARE_USING, [
    ['Mailbox/get', { accountId: ownerAccountId, ids: null, properties: ['id', 'role'] }, '0'],
  ])
  const inbox = (boxes.list ?? []).find((box) => box.role === 'inbox')
  if (!inbox) throw new Error(`${ownerAccount.login} has no inbox to share`)

  const args = await jmapAs(ownerAccount, SHARE_USING, [
    [
      'Mailbox/set',
      {
        accountId: ownerAccountId,
        update: { [inbox.id]: { shareWith: { [granteePrincipal]: SHARE_RIGHTS[access] } } },
      },
      '0',
    ],
  ])
  if (args.notUpdated?.[inbox.id]) {
    throw new Error(
      `share ${owner}->${grantee} rejected: ${JSON.stringify(args.notUpdated[inbox.id])}`,
    )
  }
  return { ownerAccountId, inboxId: inbox.id, granteePrincipal }
}

/**
 * Requests per minute the fixture allows one signed-in account (B53/B54).
 *
 * Stalwart's default is 1000/min PER AUTHENTICATED USER (`x:Http.rateLimitAuthenticated`,
 * `{count: 1000, period: 60000}`), and that default is a sensible production number. It is the
 * wrong number here, for a reason that is about the harness rather than about the app:
 *
 *  - A real client's whole sign-in — session, mailboxes, identities, the inbox window, threads, the
 *    email delta, address books, calendars — is **14 requests**, measured against this fixture. One
 *    user spends ~1.4 % of the default budget and then goes quiet.
 *  - The read suite performs **108 of those sign-ins back to back in five minutes**, all as alice,
 *    plus a full reseed before every test. Serial, `workers: 1`, no pauses. That is not a user; it
 *    is one account being driven roughly thirty times faster than any person could, and the budget
 *    is per account.
 *
 * So the suite ran permanently at the edge of the bucket and tipped over it at random — measured:
 * nine of one test's twenty-seven requests came back `429` with `retry-after: 14`. What the app then
 * met was not "the server's real behaviour" but a limit the previous hundred tests had spent, and
 * every consequence was read as flakiness for months (B45, B53, B54).
 *
 * ## Why this is not the fixture going soft
 * `stalwart/http.mjs` argues — correctly, and it is worth reading before touching this — that a
 * fixture tuned looser than production hides the class of bug worth finding. It did find one: the
 * 429s exposed a real defect in which a sync pass that failed AFTER committing mail silently
 * swallowed its new-mail notification for good (see engine.ts#mailDeltaRan). That is exactly the
 * argument's payoff, and it is why the number below is a change of scale rather than a removal:
 *
 *  - the app still meets `Retry-After`, backs off, and is asserted to cope — deterministically, in
 *    unit tests that inject the 429 where it matters (`engine.test.ts` B45/B54, the outbox backoff
 *    suite, `errors.test.ts` for the header itself). Those run on every commit; the fixture's
 *    throttle only ever fired by luck, roughly one run in three.
 *  - the seeders keep their retry in `http.mjs`. They are scaffolding either way.
 *  - fifty times the production default is still a ceiling: a runaway retry loop in the app would
 *    have to sustain 833 req/s to reach it, and would still be caught.
 */
const RATE_LIMIT_PER_MINUTE = 50_000

/**
 * Lift the per-account request throttle off the SUITE. See {@link RATE_LIMIT_PER_MINUTE}.
 *
 * `x:Http` is a singleton whose id is literally `singleton`, and it does not exist until something
 * creates it — an absent object means "all defaults". `create` on an existing one is rejected, so
 * this reads first, and it asks by ID: `x:Http/get` with `ids: null` answers with an EMPTY LIST even
 * when the object is there (measured), which looks exactly like "not created" and is not. Ask for
 * `singleton` by name or this turns into a create that fails on every run after the first.
 */
async function ensureRateLimit() {
  const rate = { count: RATE_LIMIT_PER_MINUTE, period: 60_000 }
  const args = await jmap([['x:Http/get', { ids: ['singleton'] }, '0']])
  const existing = args.list?.[0]
  const props = { rateLimitAuthenticated: rate, rateLimitAnonymous: rate }
  if (existing?.rateLimitAuthenticated?.count === RATE_LIMIT_PER_MINUTE) return 'exists'
  await jmap([
    existing === undefined
      ? ['x:Http/set', { create: { h: props } }, '0']
      : ['x:Http/set', { update: { singleton: props } }, '0'],
  ])
  await restartForConfig()
  return 'applied'
}

/**
 * Restart the server so the setting just written is actually IN FORCE.
 *
 * Writing `x:Http` is not the same as applying it, and the gap is silent — which cost a whole
 * debugging round. Measured, on a fresh fixture: `x:Http/get` reads back
 * `{count: 50000, period: 60000}` immediately, and the very next burst is still cut off at **999
 * requests** with `ratelimit-policy: "requests";q=1000`. The server answers from a config snapshot
 * it took at startup, so `provision()` — which necessarily runs AFTER the container is up — writes a
 * value that only becomes real later.
 *
 * That gap is exactly the width of a short suite. `e2e:read` runs six minutes and mostly outlives
 * it (which is why the read suite went green and looked like proof); `e2e:shared` runs 1.7 minutes
 * and sits entirely inside it, so it kept meeting the OLD limit while the log cheerfully reported
 * the new one. A restart is 1.4 s plus about 2 s to become ready again, it is paid once per fresh
 * fixture, and it turns "written" into "in force" deterministically instead of eventually.
 *
 * Both profiles, like `down` — compose skips a service whose profile is not active, so naming only
 * one would silently do nothing for the other.
 */
async function restartForConfig() {
  console.log('[fixture] restarting so the rate limit takes effect ...')
  compose(['--profile', 'dev', '--profile', 'main', 'restart'])
  await waitForReady()
}

/**
 * Let the test accounts look each other up (`x:Sharing.allowDirectoryQueries`).
 *
 * Stalwart 1.0 switched this OFF by default. Until then `Principal/get` handed every user the whole
 * organisation; on 1.0 `Principal/query` answers `forbidden` ("The administrator has disabled
 * directory queries.") and `Principal/get` returns only the accounts the caller already has access
 * to. Measured on v1.0.0 — it took the delegation helpers down with `principal alice@… not visible
 * to bob@…`, and with them every suite that shares anything. The share pickers and the composer's
 * directory suggestions run on exactly this lookup, so the fixture has to turn it on to test them.
 *
 * Applied with the `ReloadSettings` action, no restart needed (measured). A 0.16 server has no
 * such gate — the object may be absent or not carry the field — so every failure here is a quiet
 * "nothing to do" rather than a broken fixture.
 */
async function ensureDirectoryQueries() {
  let existing
  try {
    const args = await jmap([['x:Sharing/get', { ids: ['singleton'] }, '0']])
    existing = args.list?.[0]
  } catch {
    return 'not applicable'
  }
  if (existing === undefined || !('allowDirectoryQueries' in existing)) return 'not applicable'
  if (existing.allowDirectoryQueries === true) return 'exists'
  await jmap([['x:Sharing/set', { update: { singleton: { allowDirectoryQueries: true } } }, '0']])
  const reload = await jmap([
    ['x:Action/set', { create: { r: { '@type': 'ReloadSettings' } } }, '0'],
  ])
  if (!reload.created?.r) throw new Error(`ReloadSettings not run: ${JSON.stringify(reload)}`)
  return 'applied'
}

/**
 * Register the app under test as an OAuth client — Stalwart 1.0 and later.
 *
 * **1.0 refuses a client id it has never been told about** ("Unknown client id"), where 0.16 took
 * `waxwing` on faith. An app served from a Stalwart bundle is recognised by its `oauth-client.json`,
 * but only over TLS and on one of the server's own hostnames (`AppOriginPolicy::TrustedHosts`,
 * read from the v1.0.0 source) — and this fixture is plain HTTP on localhost, with the app on a
 * different origin altogether (a Vite preview, reached through a same-origin proxy). What 1.0 does
 * offer for that case is a registered `OAuthClient`, and a registered client is matched by the exact
 * string, `http://` included.
 *
 * The id and the redirect are the ones the app derives on its own (`auth/oauth.ts`:
 * `applicationClientId` and `applicationRedirectUri`, from `document.baseURI`) — the app origin the
 * setup scripts publish in `STALWART_PUBLIC_URL` plus `/oauth-client.json` and `/oauth/callback`.
 *
 * **1.0.0:** `firstParty` so the token carries the account's full permissions.
 * **1.0.3 and later:** `firstParty` on a registered client is retired. An empty `scopes` set may
 * request only `openid`, so mail scopes are refused with `invalid_scope` and OAuth never reaches
 * the inbox (measured on v1.3.2, 2026-12-23). The four service scopes plus `security` and
 * `settings` are what Waxwing asks for; `security`/`settings` put `urn:stalwart:jmap` back on the
 * session so Account & security still works. `full` is not granted: the E2E client is registered,
 * not an installed application.
 *
 * Whether the server wants this is read from its own discovery document rather than from a version
 * number. Idempotent per origin: an existing client whose scopes are empty is updated, because a
 * volume that survived a pin bump would otherwise keep the 1.0.0 shape.
 */
const OAUTH_CLIENT_SCOPES = {
  mail: true,
  contacts: true,
  calendars: true,
  files: true,
  security: true,
  settings: true,
}

function oauthClientHasScopes(client) {
  const scopes = client?.scopes
  if (scopes === undefined || scopes === null || typeof scopes !== 'object') return false
  return Object.keys(OAUTH_CLIENT_SCOPES).every((scope) => scopes[scope] === true)
}

async function ensureOAuthClient() {
  const origin = process.env.STALWART_PUBLIC_URL
  if (!origin || origin === BASE_URL) return 'no separate app origin'
  const discovery = await (
    await fetchThrottled(`${BASE_URL}/.well-known/openid-configuration`)
  ).json()
  if (discovery.client_id_metadata_document_supported !== true) return 'not applicable'

  const clientId = `${origin}/oauth-client.json`
  const redirectUris = { [`${origin}/oauth/callback`]: true }
  const known = await jmap([['x:OAuthClient/get', { ids: null }, '0']])
  const existing = (known.list ?? []).find((client) => client.clientId === clientId)
  if (existing !== undefined) {
    if (oauthClientHasScopes(existing)) return 'exists'
    // 1.0.0 has no `scopes` field; an update that names it is ignored or refused, and firstParty
    // already gave that server full access. Only rewrite when the field is present and short.
    if (!('scopes' in existing)) return 'exists'
    const updated = await jmap([
      [
        'x:OAuthClient/set',
        { update: { [existing.id]: { scopes: OAUTH_CLIENT_SCOPES, redirectUris } } },
        '0',
      ],
    ])
    if (updated.notUpdated?.[existing.id])
      throw new Error(`OAuth client ${clientId} not updated: ${JSON.stringify(updated)}`)
    return 'updated'
  }

  const create = {
    clientId,
    description: 'Waxwing e2e',
    redirectUris,
    firstParty: true,
    scopes: OAUTH_CLIENT_SCOPES,
  }
  let args = await jmap([['x:OAuthClient/set', { create: { c: create } }, '0']])
  if (!args.created?.c) {
    // A server that rejects one of the two shapes still gets the other.
    const { firstParty: _fp, ...withoutFirstParty } = create
    args = await jmap([['x:OAuthClient/set', { create: { c: withoutFirstParty } }, '0']])
  }
  if (!args.created?.c) {
    const { scopes: _sc, ...withoutScopes } = create
    args = await jmap([['x:OAuthClient/set', { create: { c: withoutScopes } }, '0']])
  }
  if (!args.created?.c)
    throw new Error(`OAuth client ${clientId} not created: ${JSON.stringify(args)}`)
  return 'registered'
}

// Idempotent: query-before-create, so it is safe to run on every `up`.
export async function provision() {
  const domain = await ensureDomain()
  console.log(`  domain ${DOMAIN} -> ${domain.id} ${domain.created ? '(created)' : '(exists)'}`)
  for (const account of ACCOUNTS) {
    const result = await ensureAccount(account, domain.id)
    const state = result.created ? '(created)' : '(exists)'
    await ensureQuota(result.id)
    console.log(`  account ${result.login} -> ${result.id} ${state} quota=${ACCOUNT_QUOTA_BYTES}`)
  }
  const directory = await ensureDirectoryQueries()
  console.log(`  directory queries allowed (${directory})`)
  const oauth = await ensureOAuthClient()
  console.log(`  oauth client for ${process.env.STALWART_PUBLIC_URL ?? BASE_URL} (${oauth})`)
  const rate = await ensureRateLimit()
  console.log(`  rate limit ${RATE_LIMIT_PER_MINUTE}/min per account (${rate})`)
}

/**
 * NOTE for anyone tempted to give a fixture account an ALIAS (M5.1 nearly did):
 *
 * Stalwart mints one Identity per address the account owns, aliases included — measured, and it is
 * why the idea was dropped. A single alias therefore gives alice TWO identities, and `FromField`
 * renders its From selector from two identities up: every suite that opens the composer would grow a
 * control it has never had, which is the same trap `ensureDelegations` below documents for sharing.
 *
 * The identity editor does not need one anyway. RFC 8621 §6 explicitly allows several identities on
 * the SAME address ("for example, with different names/signatures"), Stalwart accepts that, and the
 * E2E suite creates one on alice's own address instead.
 */

/**
 * Grant every {@link DELEGATIONS} share. **Opt-in, called by the shared-account suite's setup — NOT
 * by `provision()`**, and that is a deliberate trade rather than tidiness.
 *
 * Delegation changes what alice's UI IS: with a shared account the sidebar switches from one folder
 * tree to account-grouped sections, so `getByRole('treeitem', { name: /Inbox/ })` — which 19 call
 * sites across 8 suites use — becomes ambiguous. Measured, not assumed: turning it on inside
 * `provision()` failed the whole read suite. Rewriting those call sites would have cost more than it
 * bought, and it would have cost something that matters more: the single-account path is Waxwing's
 * documented byte-for-byte invariant, and with delegation always on it would have had NO end-to-end
 * coverage left at all. So the default fixture stays single-account and the shared suite opts in.
 *
 * Pair it with {@link revokeDelegations} in that suite's teardown: `up` does not wipe the volume, so
 * a share left behind would silently reshape every later suite's sidebar.
 */
export async function ensureDelegations() {
  const granted = []
  for (const delegation of DELEGATIONS) {
    const { ownerAccountId, inboxId } = await ensureDelegation(delegation)
    granted.push({ ...delegation, ownerAccountId, inboxId })
    console.log(
      `  share ${delegation.owner}(${ownerAccountId}) inbox -> ${delegation.grantee} [${delegation.access}]`,
    )
  }
  return granted
}

/**
 * Grant (or re-grant) ONE owner's inbox to ONE grantee, outside the fixed {@link DELEGATIONS} set.
 *
 * For the S-1 suite, which needs a `ShareNotification` that is FRESH. `shareWith` is a full
 * replacement, so re-writing the same rights is a no-op the server does not report — a test that
 * relied on the setup's own grant would find the card on the first run and nothing on the second.
 * Re-granting with a DIFFERENT `access` is a real change and mints a new notification every time.
 */
export async function shareInbox(owner, grantee, access) {
  return await ensureDelegation({ owner, grantee, access })
}

/**
 * Destroy every outstanding `ShareNotification` on one account.
 *
 * RFC 9670 §3 gives a notification no read flag, so destroying it is the only "seen" there is — and
 * it is what the app does when the user hides a card. A suite that asserts a card APPEARS has to
 * start from none, or it will pass on a leftover from the run before.
 */
export async function clearShareNotifications(name) {
  const account = accountNamed(name)
  if (!account) throw new Error(`unknown account ${name}`)
  const accountId = await ownAccountId(account)
  const args = await jmapAs(account, SHARE_USING, [
    ['ShareNotification/get', { accountId, ids: null, properties: ['id'] }, '0'],
  ])
  const ids = (args.list ?? []).map((entry) => entry.id)
  if (ids.length === 0) return 0
  await jmapAs(account, SHARE_USING, [['ShareNotification/set', { accountId, destroy: ids }, '0']])
  return ids.length
}

/**
 * Unshare EVERY mailbox of EVERY test account.
 *
 * The belt to {@link revokeDelegations}' braces. That function knows only the fixed
 * {@link DELEGATIONS} pairs — owner bob and owner carol, inbox only — which was enough while the
 * only shares were the ones the setup created. The S-3 suite grants one through the UI, from
 * ALICE's account and possibly on a folder that is not her inbox, and a share left behind there
 * would reshape bob's and carol's sidebars in every later run. This sweeps all of it.
 */
export async function revokeAllShares() {
  for (const account of ACCOUNTS) {
    const accountId = await ownAccountId(account)
    const boxes = await jmapAs(account, SHARE_USING, [
      ['Mailbox/get', { accountId, ids: null, properties: ['id', 'shareWith'] }, '0'],
    ])
    const update = {}
    for (const box of boxes.list ?? []) {
      if (Object.keys(box.shareWith ?? {}).length > 0) update[box.id] = { shareWith: {} }
    }
    if (Object.keys(update).length === 0) continue
    await jmapAs(account, SHARE_USING, [['Mailbox/set', { accountId, update }, '0']])
  }
}

const FILE_USING = [
  'urn:ietf:params:jmap:core',
  'urn:ietf:params:jmap:filenode',
  'urn:ietf:params:jmap:principals',
]

/**
 * Create a folder in `owner`'s file storage and share it read-only with `grantee` (S-4).
 *
 * Its own helper rather than a variant of {@link shareInbox} because the two grants do NOT imply one
 * another, and that is the whole point of the suite it serves: measured against Stalwart v0.16.18,
 * sharing one address book made the owning account appear in the grantee's session with all
 * seventeen capabilities while `FileNode/get` on it still answered
 * `forbidden "You do not have access to account b"`. A files test that leaned on the mail
 * delegation would therefore have proved nothing about files.
 *
 * Idempotent: a folder of the same name is reused rather than duplicated, since `FileNode/set` is
 * happy to create two siblings with the same name and the screen would then show both.
 */
export async function shareFileFolder(owner, grantee, name) {
  const ownerAccount = accountNamed(owner)
  const granteeAccount = accountNamed(grantee)
  if (!ownerAccount || !granteeAccount) throw new Error(`unknown pair ${owner}/${grantee}`)

  const ownerAccountId = await ownAccountId(ownerAccount)
  const granteePrincipal = await principalIdFor(ownerAccount, ownerAccountId, granteeAccount.login)

  const existing = await jmapAs(ownerAccount, FILE_USING, [
    ['FileNode/get', { accountId: ownerAccountId, ids: null, properties: ['id', 'name'] }, '0'],
  ])
  const found = (existing.list ?? []).find((node) => node.name === name)
  const rights = { mayRead: true }

  if (found) {
    await jmapAs(ownerAccount, FILE_USING, [
      [
        'FileNode/set',
        {
          accountId: ownerAccountId,
          update: { [found.id]: { shareWith: { [granteePrincipal]: rights } } },
        },
        '0',
      ],
    ])
    return { ownerAccountId, nodeId: found.id, granteePrincipal }
  }

  const created = await jmapAs(ownerAccount, FILE_USING, [
    [
      'FileNode/set',
      {
        accountId: ownerAccountId,
        create: {
          f1: {
            ...(await directoryKind(ownerAccount)),
            name,
            parentId: null,
            shareWith: { [granteePrincipal]: rights },
          },
        },
      },
      '0',
    ],
  ])
  if (created.notCreated?.f1) {
    throw new Error(
      `file share ${owner}->${grantee} rejected: ${JSON.stringify(created.notCreated.f1)}`,
    )
  }
  return { ownerAccountId, nodeId: created.created?.f1?.id, granteePrincipal }
}

/**
 * Destroy every file node of every test account.
 *
 * The files counterpart of {@link revokeAllShares}, and it DESTROYS rather than unshares: measured
 * on v0.16.18, revoking the last file share leaves the account answering `FileNode/query` with an
 * empty list rather than `forbidden` for a while, so a merely-unshared folder would keep the
 * grantee's "Shared with me" section on screen into the next suite.
 */
export async function clearFileNodes() {
  for (const account of ACCOUNTS) {
    const accountId = await ownAccountId(account)
    const nodes = await jmapAs(account, FILE_USING, [
      ['FileNode/get', { accountId, ids: null, properties: ['id'] }, '0'],
    ])
    const ids = (nodes.list ?? []).map((node) => node.id)
    if (ids.length === 0) continue
    await jmapAs(account, FILE_USING, [['FileNode/set', { accountId, destroy: ids }, '0']])
  }
}

const CALENDAR_USING = [
  'urn:ietf:params:jmap:core',
  'urn:ietf:params:jmap:calendars',
  'urn:ietf:params:jmap:principals',
]

const CONTACTS_USING = [
  'urn:ietf:params:jmap:core',
  'urn:ietf:params:jmap:contacts',
  'urn:ietf:params:jmap:principals',
]

/**
 * The rights each named role grants a CALENDAR grantee (S-2).
 *
 * The eight keys the server accepts, measured — a ninth is refused per object with
 * `invalidProperties`, so the fixture writes the same list the app does rather than a subset.
 * `freeBusy` is the interesting one: it is the level that says "you may see that I am busy, never
 * what I am doing", and a suite that only ever granted `viewer` would never exercise it.
 */
const CALENDAR_RIGHTS = {
  freeBusy: {
    mayReadFreeBusy: true,
    mayReadItems: false,
    mayWriteAll: false,
    mayWriteOwn: false,
    mayUpdatePrivate: false,
    mayRSVP: false,
    mayShare: false,
    mayDelete: false,
  },
  viewer: {
    mayReadFreeBusy: true,
    mayReadItems: true,
    mayWriteAll: false,
    mayWriteOwn: false,
    mayUpdatePrivate: false,
    mayRSVP: false,
    mayShare: false,
    mayDelete: false,
  },
}

/** The four keys RFC 9610 defines for an address book. A mailbox key here is refused by name. */
const ADDRESS_BOOK_RIGHTS = {
  viewer: { mayRead: true, mayWrite: false, mayShare: false, mayDelete: false },
  editor: { mayRead: true, mayWrite: true, mayShare: false, mayDelete: false },
}

/**
 * Share `owner`'s DEFAULT calendar with `grantee` at one of {@link CALENDAR_RIGHTS} (S-2).
 *
 * Its own helper rather than a flag on {@link shareInbox}, for the reason the S-4 measurement
 * established: the grants do not imply one another. A mail delegation does not make `Calendar/get`
 * answer for the grantee, and this one does not make `Mailbox/get` answer.
 *
 * Idempotent in the same sense as `ensureDelegation`: `shareWith` is a full replacement, so writing
 * the same rights twice is a no-op the server does not report. Re-granting at a DIFFERENT level is
 * what mints a fresh `ShareNotification`.
 */
export async function shareCalendar(owner, grantee, role = 'viewer') {
  const ownerAccount = accountNamed(owner)
  const granteeAccount = accountNamed(grantee)
  if (!ownerAccount || !granteeAccount) throw new Error(`unknown pair ${owner}/${grantee}`)
  const rights = CALENDAR_RIGHTS[role]
  if (!rights) throw new Error(`unknown calendar role ${role}`)

  const ownerAccountId = await ownAccountId(ownerAccount)
  const granteePrincipal = await principalIdFor(ownerAccount, ownerAccountId, granteeAccount.login)

  const calendars = await jmapAs(ownerAccount, CALENDAR_USING, [
    [
      'Calendar/get',
      { accountId: ownerAccountId, ids: null, properties: ['id', 'isDefault'] },
      '0',
    ],
  ])
  const list = calendars.list ?? []
  const calendar = list.find((entry) => entry.isDefault) ?? list[0]
  if (!calendar) throw new Error(`${ownerAccount.login} has no calendar to share`)

  const args = await jmapAs(ownerAccount, CALENDAR_USING, [
    [
      'Calendar/set',
      {
        accountId: ownerAccountId,
        update: { [calendar.id]: { shareWith: { [granteePrincipal]: rights } } },
      },
      '0',
    ],
  ])
  if (args.notUpdated?.[calendar.id]) {
    throw new Error(
      `calendar share ${owner}->${grantee} rejected: ${JSON.stringify(args.notUpdated[calendar.id])}`,
    )
  }
  return { ownerAccountId, calendarId: calendar.id, granteePrincipal }
}

/** Share `owner`'s DEFAULT address book with `grantee` (S-2). Same reasoning as {@link shareCalendar}. */
export async function shareAddressBook(owner, grantee, role = 'viewer') {
  const ownerAccount = accountNamed(owner)
  const granteeAccount = accountNamed(grantee)
  if (!ownerAccount || !granteeAccount) throw new Error(`unknown pair ${owner}/${grantee}`)
  const rights = ADDRESS_BOOK_RIGHTS[role]
  if (!rights) throw new Error(`unknown address-book role ${role}`)

  const ownerAccountId = await ownAccountId(ownerAccount)
  const granteePrincipal = await principalIdFor(ownerAccount, ownerAccountId, granteeAccount.login)

  const books = await jmapAs(ownerAccount, CONTACTS_USING, [
    [
      'AddressBook/get',
      { accountId: ownerAccountId, ids: null, properties: ['id', 'isDefault'] },
      '0',
    ],
  ])
  const list = books.list ?? []
  const book = list.find((entry) => entry.isDefault) ?? list[0]
  if (!book) throw new Error(`${ownerAccount.login} has no address book to share`)

  const args = await jmapAs(ownerAccount, CONTACTS_USING, [
    [
      'AddressBook/set',
      {
        accountId: ownerAccountId,
        update: { [book.id]: { shareWith: { [granteePrincipal]: rights } } },
      },
      '0',
    ],
  ])
  if (args.notUpdated?.[book.id]) {
    throw new Error(
      `address-book share ${owner}->${grantee} rejected: ${JSON.stringify(args.notUpdated[book.id])}`,
    )
  }
  return { ownerAccountId, bookId: book.id, granteePrincipal }
}

/**
 * Put one timed event in `owner`'s default calendar, for the free/busy suite (S-6).
 *
 * `Principal/getAvailability` answers `{list: []}` for an empty calendar, which is
 * indistinguishable on screen from "the method does not work" — so a test that asserts a busy band
 * has to create the busy time first. Returns the event id so the test can destroy it again.
 */
export async function addBusyEvent(owner, { start, duration = 'PT2H', title = 'Busy' }) {
  const ownerAccount = accountNamed(owner)
  if (!ownerAccount) throw new Error(`unknown account ${owner}`)
  const ownerAccountId = await ownAccountId(ownerAccount)

  const calendars = await jmapAs(ownerAccount, CALENDAR_USING, [
    [
      'Calendar/get',
      { accountId: ownerAccountId, ids: null, properties: ['id', 'isDefault'] },
      '0',
    ],
  ])
  const list = calendars.list ?? []
  const calendar = list.find((entry) => entry.isDefault) ?? list[0]
  if (!calendar) throw new Error(`${ownerAccount.login} has no calendar`)

  const args = await jmapAs(ownerAccount, CALENDAR_USING, [
    [
      'CalendarEvent/set',
      {
        accountId: ownerAccountId,
        create: {
          e: {
            '@type': 'Event',
            title,
            // A LOCAL date-time plus a zone, which is what JSCalendar wants — an offset here is
            // refused, and `Principal/getAvailability` normalises the answer to UTC itself.
            start,
            timeZone: 'Europe/Berlin',
            duration,
            // The default anyway, and stated so the availability answer cannot depend on it.
            freeBusyStatus: 'busy',
            calendarIds: { [calendar.id]: true },
          },
        },
      },
      '0',
    ],
  ])
  if (args.notCreated?.e) {
    throw new Error(`busy event rejected: ${JSON.stringify(args.notCreated.e)}`)
  }
  return { ownerAccountId, calendarId: calendar.id, eventId: args.created?.e?.id }
}

/** Destroy every event in every test account's calendars — the sweep {@link addBusyEvent} needs. */
export async function clearCalendarEvents() {
  for (const account of ACCOUNTS) {
    const accountId = await ownAccountId(account)
    const found = await jmapAs(account, CALENDAR_USING, [
      ['CalendarEvent/query', { accountId }, '0'],
    ])
    const ids = found.ids ?? []
    if (ids.length === 0) continue
    await jmapAs(account, CALENDAR_USING, [
      ['CalendarEvent/set', { accountId, destroy: [...ids] }, '0'],
    ])
  }
}

/**
 * Unshare every CALENDAR and ADDRESS BOOK of every test account (S-2).
 *
 * The companion to {@link revokeAllShares}, which sweeps mailboxes only. A calendar left shared puts
 * the owner's whole account into the grantee's session — with all seventeen capabilities, measured —
 * and every later suite then sees a sidebar it was not written for.
 */
export async function revokeAllPimShares() {
  for (const account of ACCOUNTS) {
    const accountId = await ownAccountId(account)

    const calendars = await jmapAs(account, CALENDAR_USING, [
      ['Calendar/get', { accountId, ids: null, properties: ['id', 'shareWith'] }, '0'],
    ])
    const calendarUpdate = {}
    for (const calendar of calendars.list ?? []) {
      if (Object.keys(calendar.shareWith ?? {}).length > 0) {
        calendarUpdate[calendar.id] = { shareWith: {} }
      }
    }
    if (Object.keys(calendarUpdate).length > 0) {
      await jmapAs(account, CALENDAR_USING, [
        ['Calendar/set', { accountId, update: calendarUpdate }, '0'],
      ])
    }

    const books = await jmapAs(account, CONTACTS_USING, [
      ['AddressBook/get', { accountId, ids: null, properties: ['id', 'shareWith'] }, '0'],
    ])
    const bookUpdate = {}
    for (const book of books.list ?? []) {
      if (Object.keys(book.shareWith ?? {}).length > 0) bookUpdate[book.id] = { shareWith: {} }
    }
    if (Object.keys(bookUpdate).length > 0) {
      await jmapAs(account, CONTACTS_USING, [
        ['AddressBook/set', { accountId, update: bookUpdate }, '0'],
      ])
    }
  }
}

/**
 * The group account of the issue-#101 tests: a Stalwart `Group` principal with its own mailbox and
 * address (`team@waxwing.test`), whose members are alice and bob.
 */
export const GROUP = { name: 'team', login: `team@${DOMAIN}`, members: ['alice', 'bob'] }

/** The display name of the identity {@link ensureGroup} gives alice for the group address. */
export const GROUP_IDENTITY_NAME = 'Team (Waxwing e2e)'

const IDENTITY_USING = ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:submission']

/**
 * Create the group (idempotent), make alice and bob members, and give ALICE an identity for the
 * group address — the setup a shared `info@` mailbox has in production (issue #101).
 *
 * Membership is what puts the group's account into a member's session, with full rights on its
 * mailboxes; it is never granted by a share. Like a share it reshapes the member's sidebar into
 * account-grouped sections, so it is opt-in and {@link removeGroup} undoes it.
 *
 * Measured on v1.0.0: a member's `Identity/set` accepts the group address, and the group account
 * is in the session under `name: "team@waxwing.test"`, `isPersonal: false`.
 */
export async function ensureGroup() {
  const domainId = await queryFirstId('Domain', { name: DOMAIN })
  if (!domainId) throw new Error(`domain ${DOMAIN} missing — run provision() first`)
  let groupId = await queryFirstId('Account', { name: GROUP.name })
  if (!groupId) {
    const args = await jmap([
      [
        'x:Account/set',
        {
          create: {
            g: {
              '@type': 'Group',
              name: GROUP.name,
              domainId,
              description: 'Team (Waxwing e2e)',
            },
          },
        },
        '0',
      ],
    ])
    groupId = args.created?.g?.id
    if (!groupId) throw new Error(`group not created: ${JSON.stringify(args.notCreated)}`)
  }
  const update = {}
  for (const member of GROUP.members) {
    const id = await queryFirstId('Account', { name: member })
    if (!id) throw new Error(`member ${member} missing`)
    update[id] = { [`memberGroupIds/${groupId}`]: true }
  }
  const args = await jmap([['x:Account/set', { update }, '0']])
  if (isNonEmptyObject(args.notUpdated)) {
    throw new Error(`group membership rejected: ${JSON.stringify(args.notUpdated)}`)
  }

  const alice = accountNamed('alice')
  const accountId = await ownAccountId(alice)
  const identities = await jmapAs(alice, IDENTITY_USING, [['Identity/get', { accountId }, '0']])
  if (!(identities.list ?? []).some((identity) => identity.email === GROUP.login)) {
    const created = await jmapAs(alice, IDENTITY_USING, [
      [
        'Identity/set',
        { accountId, create: { t: { name: GROUP_IDENTITY_NAME, email: GROUP.login } } },
        '0',
      ],
    ])
    if (!created.created?.t) {
      throw new Error(`group identity rejected: ${JSON.stringify(created.notCreated)}`)
    }
  }
  return { groupId }
}

/**
 * Undo {@link ensureGroup}'s effect on the members: drop the memberships and alice's group identity,
 * so later suites see single-account sessions again. The group itself and its mail stay (it is
 * invisible to non-members), which keeps this cheap and idempotent.
 */
export async function removeGroup() {
  const groupId = await queryFirstId('Account', { name: GROUP.name })
  if (groupId) {
    const update = {}
    for (const member of GROUP.members) {
      const id = await queryFirstId('Account', { name: member })
      if (id) update[id] = { [`memberGroupIds/${groupId}`]: null }
    }
    await jmap([['x:Account/set', { update }, '0']])
  }
  const alice = accountNamed('alice')
  const accountId = await ownAccountId(alice)
  const identities = await jmapAs(alice, IDENTITY_USING, [['Identity/get', { accountId }, '0']])
  const ids = (identities.list ?? [])
    .filter((identity) => identity.email === GROUP.login)
    .map((identity) => identity.id)
  if (ids.length > 0) {
    await jmapAs(alice, IDENTITY_USING, [['Identity/set', { accountId, destroy: ids }, '0']])
  }
}

/** Withdraw every share (`shareWith: {}`), returning the fixture to its single-account default. */
export async function revokeDelegations() {
  for (const { owner } of DELEGATIONS) {
    const ownerAccount = accountNamed(owner)
    if (!ownerAccount) continue
    const ownerAccountId = await ownAccountId(ownerAccount)
    const boxes = await jmapAs(ownerAccount, SHARE_USING, [
      ['Mailbox/get', { accountId: ownerAccountId, ids: null, properties: ['id', 'role'] }, '0'],
    ])
    const inbox = (boxes.list ?? []).find((box) => box.role === 'inbox')
    if (!inbox) continue
    await jmapAs(ownerAccount, SHARE_USING, [
      [
        'Mailbox/set',
        { accountId: ownerAccountId, update: { [inbox.id]: { shareWith: {} } } },
        '0',
      ],
    ])
  }
}

// The P0.4 Done-when smoke check. Asserts the fixture is a working, auth-enforcing JMAP
// server. Note (docs/adr/002): an UNAUTHENTICATED session request returns 200 with an
// anonymous, capabilities-only document (empty accounts/username) — Stalwart v0.16 does
// NOT 401 there. We assert the security-equivalent invariant (no account data leaks) plus
// a hard 401 for INVALID credentials, and a full parseable session for VALID credentials.
export async function smoke() {
  const [alice] = ACCOUNTS

  const anon = await fetchThrottled(SESSION_URL, { redirect: 'follow' })
  assert(anon.status === 200, `unauth session: expected 200, got ${anon.status}`)
  const anonDoc = await anon.json()
  assert(isNonEmptyObject(anonDoc.capabilities), 'unauth session: missing capabilities')
  assert(Object.keys(anonDoc.accounts ?? {}).length === 0, 'unauth session leaked accounts')
  assert(!anonDoc.username, 'unauth session leaked a username')

  const badRes = await fetchThrottled(`${BASE_URL}/jmap/session`, {
    headers: { authorization: basicAuth('nobody', 'wrong-password') },
  })
  assert(badRes.status === 401, `invalid credentials: expected 401, got ${badRes.status}`)

  const okRes = await fetchThrottled(SESSION_URL, {
    headers: { authorization: basicAuth(alice.login, alice.password) },
    redirect: 'follow',
  })
  assert(okRes.status === 200, `auth session: expected 200, got ${okRes.status}`)
  const doc = await okRes.json()
  assert(isNonEmptyObject(doc.capabilities), 'auth session: missing capabilities')
  assert(isNonEmptyObject(doc.accounts), 'auth session: missing accounts')
  assert(doc.username === alice.login, `auth session: username ${doc.username} != ${alice.login}`)

  console.log('  unauth  /.well-known/jmap -> 200 anonymous (no accounts) [ADR-002]')
  console.log('  invalid Basic             -> 401')
  console.log(`  ${alice.login}  -> 200 session, accounts=${Object.keys(doc.accounts).join(',')}`)

  // The fixture's DEFAULT is single-account (M4.4). Asserted, because a stray share left behind by an
  // interrupted shared-account run would silently reshape every other suite's sidebar — the grouped
  // rail makes `treeitem name=/Inbox/` ambiguous — and the failure would look like anything but its
  // cause. `ensureDelegations()` is opt-in; `revokeDelegations()` puts it back.
  const shared = Object.entries(doc.accounts).filter(([, account]) => !account.isPersonal)
  assert(
    shared.length === 0,
    `fixture default: expected no shared accounts for ${alice.login}, got ${shared
      .map(([id, a]) => `${a.name}(${id})`)
      .join(', ')} — a previous shared-account run did not revoke`,
  )
  console.log(`  ${alice.login} sees no delegated account (fixture default)`)
}

function printReady() {
  console.log('\n[fixture] Stalwart is up and provisioned.')
  console.log(`  JMAP base URL : ${BASE_URL}`)
  console.log(`  Session       : ${SESSION_URL}  (307 -> /jmap/session)`)
  console.log(`  OIDC discovery: ${BASE_URL}/.well-known/openid-configuration`)
  console.log(`  Admin (Basic) : ${ADMIN.login} / ${ADMIN.password}`)
  console.log(`  Accounts      : ${ACCOUNTS.map((a) => a.login).join(', ')}`)
  console.log(`  Shared pass   : ${PASSWORD}`)
  console.log('  Tear down     : pnpm e2e:server:down\n')
}

export async function up(profile = 'dev') {
  preflightDocker()
  assertNoConflictingProfile(profile)
  console.log(`[fixture] compose up (profile: ${profile})`)
  // The `main` compat profile tracks the mutable `:latest` tag; force a fresh pull so a
  // persistent/self-hosted runner cannot silently test a stale cached image. The pinned
  // `dev` baseline is immutable-by-tag, so no forced pull there.
  const pull = profile === 'main' ? ['--pull', 'always'] : []
  compose(['--profile', profile, 'up', '-d', ...pull])
  console.log('[fixture] waiting for Stalwart to become ready ...')
  try {
    await waitForReady()
  } catch (error) {
    // Dump container state + logs before bailing: on a CI runner you cannot SSH into, an
    // opaque readiness timeout is otherwise near-impossible to triage.
    console.error('[fixture] readiness timed out — dumping container diagnostics:')
    try {
      compose(['--profile', profile, 'ps'])
      compose(['--profile', profile, 'logs', '--no-color'])
    } catch {
      // Best-effort diagnostics only — surface the original timeout regardless.
    }
    throw error
  }
  warnIfVolumePredatesImage(profile)
  console.log('[fixture] provisioning test domain + accounts ...')
  await provision()
  console.log('[fixture] smoke check ...')
  await smoke()
  printReady()
}

export function down() {
  preflightDocker()
  console.log('[fixture] compose down -v (removes containers + ephemeral volumes)')
  // Enable BOTH profiles so `down` removes whichever variant is running: compose skips
  // profiled services whose profile is not active, even on teardown.
  compose(['--profile', 'dev', '--profile', 'main', 'down', '-v', '--remove-orphans'])
}

function status() {
  compose(['ps'])
}

const COMMANDS = {
  up: () => up(process.argv[3]),
  down: () => down(),
  provision: () => provision(),
  smoke: () => smoke(),
  status: () => status(),
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const run = COMMANDS[process.argv[2]]
  if (!run) {
    console.error(`usage: node fixture.mjs <${Object.keys(COMMANDS).join('|')}> [profile]`)
    process.exit(2)
  }
  Promise.resolve(run()).catch((error) => {
    console.error(`[fixture] ${error.message}`)
    process.exit(1)
  })
}
