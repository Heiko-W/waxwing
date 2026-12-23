import { expect, type Page, test } from '@playwright/test'
import {
  deliverLiveMail,
  READ_BODIES,
  READ_NESTED,
  READ_PDF,
  READ_PHISHING,
  READ_SUBJECTS,
  seedReadMail,
} from '../stalwart/seed-read.mjs'
import { ACCOUNTS, jmapAs } from '../stalwart/seed-write.mjs'
import {
  openSettings,
  revealPasswordForm,
  SYNC_BUDGET_MS,
  SYNC_POLL,
  signInAtServer,
} from './helpers'

/**
 * A reading-pane action, wherever the bar has put it. See `bulkAction` in offline.spec.ts for why
 * this is retried as a whole rather than decided once.
 */
async function readingAction(page: import('@playwright/test').Page, name: string): Promise<void> {
  const trigger = page.getByRole('button', { name: 'More actions', exact: true })
  const onBar = page.getByRole('button', { name, exact: true })
  await expect(async () => {
    if (await onBar.first().isVisible()) {
      await onBar.first().click({ timeout: 2_000 })
      return
    }
    await trigger.click({ timeout: 2_000 })
    await page.getByRole('menuitem', { name: new RegExp(`^${name}`) }).click({ timeout: 2_000 })
  }).toPass({ timeout: SYNC_BUDGET_MS })
}

/**
 * Wait for an action's label to read `name` — which is how a toggle reports that it took.
 *
 * Retried as a whole rather than asserted once: reading a menu item means opening the menu, and
 * the state may not have landed the first time it is opened. Escape closes it between attempts so
 * the next `toPass` iteration starts from the same place.
 */
async function expectReadingAction(
  page: import('@playwright/test').Page,
  name: string,
  timeout: number,
): Promise<void> {
  await expect(async () => {
    if ((await page.getByRole('button', { name, exact: true }).count()) > 0) return
    await page.getByRole('button', { name: 'More actions', exact: true }).click()
    await expect(page.getByRole('menuitem', { name: new RegExp(`^${name}`) })).toBeVisible({
      timeout: 1_000,
    })
    await page.keyboard.press('Escape')
  }).toPass({ timeout })
}

// M1.9 read E2E suite — the REAL production bundle against the live Stalwart fixture (see
// playwright.read.config.ts + read.setup.mjs). It proves the Phase-2 "read" story end to end:
// Basic login, folder navigation, reading plain / HTML / threaded mail in the sandboxed frame,
// the triage actions (flag / archive / trash) round-tripping through the outbox, and a live
// delivery surfacing without a refresh (push → sync → liveQuery).

const CREDENTIALS = { user: 'alice@waxwing.test', pass: 'waxwing-e2e-Pw1!' }

/** The reading-pane iframe for a given subject (title = "Message: <subject>"). */
const bodyFrame = (page: Page, subject: string) =>
  page.frameLocator(`iframe[title="Message: ${subject}"]`)

const messageList = (page: Page) => page.getByRole('region', { name: 'Messages', exact: true })

async function login(page: Page, options: { stay?: boolean } = {}): Promise<void> {
  await page.goto('/')
  // The app is served from the same origin as its JMAP server (the preview proxy), so the
  // FR-AUTH-01 same-origin probe succeeds and onboarding lands straight on the Basic sign-in
  // step — no connect step to fill.
  await revealPasswordForm(page)
  await page.getByLabel('Username', { exact: true }).fill(CREDENTIALS.user)
  await page.getByLabel('Password', { exact: true }).fill(CREDENTIALS.pass)
  if (options.stay) await page.getByLabel('Stay signed in').check()
  await page.getByRole('button', { name: 'Sign in with a password', exact: true }).click()
  await openInbox(page)
}

/** Wait for the connected shell, open the Inbox and wait for the seeded corpus to sync in. */
async function openInbox(page: Page): Promise<void> {
  await expect(page.getByRole('navigation', { name: 'Folders' })).toBeVisible({
    timeout: SYNC_BUDGET_MS,
  })
  await page.getByRole('treeitem', { name: /Inbox/ }).click()
  await expect(messageList(page).getByText(READ_SUBJECTS.plain)).toBeVisible({
    timeout: SYNC_BUDGET_MS,
  })
}

// Reseed before every test so triage mutations never leak across tests (each test = fresh corpus).
test.beforeEach(async () => {
  await seedReadMail()
})

test.describe('M1.9 read suite', () => {
  test('Basic login lists the inbox corpus', async ({ page }) => {
    await login(page)
    const list = messageList(page)
    await expect(list.getByText(READ_SUBJECTS.plain)).toBeVisible()
    await expect(list.getByText(READ_SUBJECTS.newsletter)).toBeVisible()
    // The three-message thread collapses to one row showing the newest ("Re: …") subject.
    await expect(list.getByText(`Re: ${READ_SUBJECTS.thread}`)).toBeVisible()
  })

  test('reads a plain-text message in the sandboxed frame', async ({ page }) => {
    await login(page)
    await page.getByText(READ_SUBJECTS.plain).click()
    await expect(bodyFrame(page, READ_SUBJECTS.plain).getByText(READ_BODIES.plain)).toBeVisible({
      timeout: 20_000,
    })
  })

  test('reads the HTML newsletter: remote content blocked, then loaded', async ({ page }) => {
    await login(page)
    await page.getByText(READ_SUBJECTS.newsletter).click()
    // The newsletter carries a remote tracking image → the banner is shown (default block).
    await expect(page.getByText('Remote content blocked')).toBeVisible({ timeout: 20_000 })
    // The sandboxed frame still renders the message text (just not the remote image).
    await expect(
      bodyFrame(page, READ_SUBJECTS.newsletter).getByText(READ_BODIES.newsletterMarker),
    ).toBeVisible()
    // Loading images dismisses the banner (re-sanitized with remote content allowed).
    const violations: string[] = []
    page.on('console', (message) => {
      if (/Content Security Policy/i.test(message.text())) violations.push(message.text())
    })
    await page.getByRole('button', { name: 'Load images' }).click()
    await expect(page.getByText('Remote content blocked')).toHaveCount(0)

    // …and the images are then actually ALLOWED to load. The banner disappearing proved only that
    // we re-sanitized; it stayed green for months while the feature was dead. The frame's srcdoc
    // inherits the APP's policy container, and the outer `img-src 'self' data: blob:` overrode the
    // frame's own widened policy — both must allow, so every remote image was refused after the
    // reader explicitly asked for it. The fixture host is unresolvable on purpose (no third-party
    // request from a test), so what is asserted is the absence of a CSP refusal, not a pixel.
    await page.waitForTimeout(1000)
    expect(violations.filter((text) => /img-src/i.test(text))).toEqual([])
  })

  test('offers a PDF no preview — download is the honest way out (M2)', async ({ page }) => {
    /*
     * This test used to assert the opposite, and it was measuring the wrong thing.
     *
     * It checked that the preview frame received a `blob:` URL and that no `frame-src` violation
     * fired — both true, and the panel was still EMPTY: `<iframe sandbox="">` stops Chromium's
     * built-in PDF viewer dead, because that viewer is an internal document with a plugin in it and
     * needs `allow-scripts allow-same-origin` to run. On a `blob:` URL, which inherits this app's
     * origin, those two tokens together are not a narrower sandbox but no sandbox at all: the
     * framed document could reach `window.parent`, the credential store and the JMAP session. So
     * the preview is not offered for a PDF any more (`preview-policy.ts`), and this pins that the
     * reader is left with the affordance that does work.
     *
     * What is NOT pinned here any more is `frame-src blob:` in a real browser — no message in
     * `seed-read` carries a `text/plain` attachment, which is the one framed type left.
     * `app/csp.shipped.test.ts` still pins the policy string itself.
     */
    await login(page)
    await page.getByText(READ_SUBJECTS.pdf).click()
    await expect(page.getByText(READ_PDF.filename)).toBeVisible({ timeout: 20_000 })

    await expect(page.getByRole('button', { name: `Preview: ${READ_PDF.filename}` })).toHaveCount(0)
    await expect(page.getByRole('button', { name: `Download ${READ_PDF.filename}` })).toBeVisible()
    await expect(page.locator('iframe[sandbox=""]')).toHaveCount(0)
  })

  test('shows a threaded conversation with expandable older messages', async ({ page }) => {
    await login(page)
    await page.getByText(`Re: ${READ_SUBJECTS.thread}`).click()
    await expect(page.getByText('3 messages in this conversation')).toBeVisible({ timeout: 20_000 })
    // Newest is expanded: its body renders in the "Re: …" frame.
    await expect(
      bodyFrame(page, `Re: ${READ_SUBJECTS.thread}`).first().getByText(READ_BODIES.threadNewest),
    ).toBeVisible()
    // The oldest is collapsed (its preview is a button); expanding it renders its body.
    await page.getByText(/Kicking off Q3 planning/).click()
    await expect(
      bodyFrame(page, READ_SUBJECTS.thread).getByText(READ_BODIES.threadOldest),
    ).toBeVisible({ timeout: 20_000 })
  })

  test('flags and archives a message from the reading action bar', async ({ page }) => {
    await login(page)
    await page.getByText(READ_SUBJECTS.plain).click()
    await readingAction(page, 'Flag')
    // The flag stuck (optimistic apply): the control flips to Unflag.
    await expectReadingAction(page, 'Unflag', 15_000)
    // Archiving moves it out of the inbox — the list row disappears (live).
    await readingAction(page, 'Archive')
    await expect(messageList(page).getByText(READ_SUBJECTS.plain)).toHaveCount(0, {
      timeout: 15_000,
    })
  })

  test('moves a message to Trash out of the inbox', async ({ page }) => {
    await login(page)
    await page.getByText(READ_SUBJECTS.plain).click()
    await page.getByRole('button', { name: 'Move to Trash', exact: true }).click()
    await expect(messageList(page).getByText(READ_SUBJECTS.plain)).toHaveCount(0, {
      timeout: 15_000,
    })
  })

  /**
   * B-2 — an "all mailboxes" search must not rake through the Trash.
   *
   * The bug this pins was invisible to every unit test in the repo, because the client's filter was
   * never wrong: it simply sent NO mailbox condition for scope=all, and only a real server with a
   * real Trash in it can show what that means. The order of the two assertions is load-bearing —
   * the wide scope proves the query works and the message is still there BEFORE the narrow scope is
   * asked to hide it, so "no results" can never pass by simply not having loaded.
   */
  test('an all-mailboxes search leaves the Trash out', async ({ page }) => {
    await login(page)
    // Delete one message, so the only copy of this subject is in the Trash.
    await page.getByText(READ_SUBJECTS.plain).click()
    await page.getByRole('button', { name: 'Move to Trash', exact: true }).click()
    await expect(messageList(page).getByText(READ_SUBJECTS.plain)).toHaveCount(0, {
      timeout: 15_000,
    })

    const box = page.getByRole('searchbox', { name: 'Search' })
    await box.click()
    await box.fill('Lunch')
    await box.press('Enter')

    // The widest scope finds it: the message exists, the query works, the index has it.
    await page.getByLabel('Search in', { exact: true }).selectOption('everywhere')
    await expect(messageList(page).getByText(READ_SUBJECTS.plain)).toBeVisible({ timeout: 20_000 })

    // The everyday scope must not. Before the fix this row stayed exactly where it was.
    await page.getByLabel('Search in', { exact: true }).selectOption('all')
    await expect(messageList(page).getByText(READ_SUBJECTS.plain)).toHaveCount(0, {
      timeout: 20_000,
    })

    // …and the folder itself is still searchable, so the exclusion is not a blanket one.
    //
    // The query is retyped rather than carried over, and that is the app's design, not a workaround:
    // a search lives in the URL (`?q=…&scope=…`, see use-search.ts) and picking a folder navigates
    // to `/mail/<id>`, which drops it. So the scope picker does not exist for the instant after the
    // click, and asking it for an option there timed out against a search that no longer existed.
    await page.getByRole('treeitem', { name: /Trash/ }).click()
    await box.click()
    await box.fill('Lunch')
    await box.press('Enter')
    // Explicit even though `folder` is the default an unparameterised URL falls back to: the point
    // of the assertion is the scope, so it is written down rather than inherited.
    await page.getByLabel('Search in', { exact: true }).selectOption('folder')
    await expect(messageList(page).getByText(READ_SUBJECTS.plain)).toBeVisible({ timeout: 20_000 })
  })

  test('auto-refreshes on a live delivery, no manual reload', async ({ page }) => {
    // This used to be "the slow one", budgeted at 75 s because the WebSocket push handshake cannot
    // carry an `Authorization` header under Basic auth — so the comment concluded that push could
    // not authenticate in a browser at all and that live updates had to wait for the ≈60 s
    // safety-sweep poll. That conclusion was half wrong, and M3.10 measured it: SSE is a plain
    // streaming `fetch`, which CAN set the header, and since gap B4 restricted the browser to
    // `['sse','polling']` (engine.ts BROWSER_PUSH_TRANSPORTS) the delivery lands in well under a
    // second. The 60 s of dead budget on every read run is gone with it.
    //
    // The tightened budget is now load-bearing rather than defensive: 20 s is comfortably under the
    // safety sweep, so this can only pass if push really pushed. Reverting B4 (dropping the
    // `transports` allowlist) strands the channel on the un-authable WebSocket and blows it —
    // verified, not assumed. Do not loosen it back without re-reading that paragraph.
    await login(page)
    const list = messageList(page)
    const subject = await deliverLiveMail('t-live')
    await expect(list.getByText(subject)).toBeVisible({ timeout: 20_000 })
  })

  test('OAuth login reaches the inbox (secure-context localhost)', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    // Stalwart's /login SPA (same-origin via the proxy): fill its form and submit; the app then
    // completes the PKCE code exchange and mounts the shell.
    await signInAtServer(page, { user: CREDENTIALS.user, pass: CREDENTIALS.pass })
    await openInbox(page)
  })

  test('the apps signed in to the account are listed, and one can be signed out (Stalwart 1.0)', async ({
    page,
  }) => {
    // Connected applications are Stalwart 1.0's `x:OAuthGrant`; 0.16 has no such object, and the
    // section hides the block there (security.test.tsx). The server says which it is.
    const discovery = (await (
      await page.request.get('/.well-known/openid-configuration')
    ).json()) as {
      client_id_metadata_document_supported?: boolean
    }
    test.skip(
      discovery.client_id_metadata_document_supported !== true,
      'connected applications exist on Stalwart 1.0 only',
    )
    const alice = jmapAs(ACCOUNTS.alice)
    const signedInApps = async (): Promise<number> => {
      const answer = await alice.call(
        ['urn:ietf:params:jmap:core', 'urn:stalwart:jmap'],
        [['x:OAuthGrant/get', { accountId: await alice.account() }, '0']],
      )
      const list = (answer.methodResponses[0]?.[1]?.list ?? []) as { pending?: boolean }[]
      return list.filter((grant) => grant.pending !== true).length
    }

    await page.goto('/')
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await signInAtServer(page, { user: CREDENTIALS.user, pass: CREDENTIALS.pass })
    await openInbox(page)

    await openSettings(page, 'Account & security')
    await expect(page.getByText('Signed-in apps', { exact: true })).toBeVisible({
      timeout: SYNC_BUDGET_MS,
    })
    // The grant this very sign-in made. Seeing the list at all proves the token carried the
    // self-service registry. 1.0.0 marked the fixture client first-party ("Full access"); from
    // 1.0.3 a registered client is scoped, so the row names the scopes instead.
    await expect(page.getByRole('button', { name: 'Sign out Waxwing e2e' }).first()).toBeVisible()
    const before = await signedInApps()
    expect(before).toBeGreaterThan(0)

    await page.getByRole('button', { name: 'Sign out Waxwing e2e' }).first().click()
    await page
      .getByRole('dialog', { name: 'Sign this app out?' })
      .getByRole('button', { name: 'Sign out', exact: true })
      .click()
    await expect(page.getByText('Waxwing e2e was signed out.')).toBeVisible()

    // The server agrees, not just the screen.
    await expect.poll(signedInApps, { timeout: 15_000 }).toBe(before - 1)
  })

  test('signing out revokes the sign-in on the server (Stalwart 1.0)', async ({ page }) => {
    // ADR-006 had to assume a leaked refresh token could not be cut short: 0.16 has no revocation
    // endpoint. 1.0 advertises one, and `revokeToken` fires iff discovery lists it — which the
    // controller test proves against a fake. This proves it against the real server: the sign-in's
    // own grant is gone from the account afterwards, not merely forgotten by this browser.
    const discovery = (await (
      await page.request.get('/.well-known/openid-configuration')
    ).json()) as {
      revocation_endpoint?: string
    }
    test.skip(discovery.revocation_endpoint === undefined, 'this server has no revocation endpoint')
    const alice = jmapAs(ACCOUNTS.alice)
    const signedInApps = async (): Promise<number> => {
      const answer = await alice.call(
        ['urn:ietf:params:jmap:core', 'urn:stalwart:jmap'],
        [['x:OAuthGrant/get', { accountId: await alice.account() }, '0']],
      )
      const list = (answer.methodResponses[0]?.[1]?.list ?? []) as { pending?: boolean }[]
      return list.filter((grant) => grant.pending !== true).length
    }

    await page.goto('/')
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await signInAtServer(page, { user: CREDENTIALS.user, pass: CREDENTIALS.pass })
    await openInbox(page)
    const signedIn = await signedInApps()
    expect(signedIn).toBeGreaterThan(0)

    await page.getByRole('button', { name: 'Account' }).click()
    await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click()
    await expect(page.getByRole('heading', { level: 1, name: /^Webmail for/ })).toBeVisible({
      timeout: SYNC_BUDGET_MS,
    })

    await expect.poll(signedInApps, { timeout: 15_000 }).toBe(signedIn - 1)
  })

  test('cross-tab: a flag in one tab reflects in another', async ({ page, context }) => {
    test.setTimeout(60_000)
    // Tab A signs in and persists the session; tab B (same context → same replica) restores it.
    await login(page, { stay: true })
    const b = await context.newPage()
    await b.goto('/')
    await openInbox(b)
    // Open the same message in both tabs, then flag it in A.
    await page.getByText(READ_SUBJECTS.plain).click()
    await b.getByText(READ_SUBJECTS.plain).click()
    await readingAction(page, 'Flag')
    // B reflects the change through the shared Dexie replica (cross-tab liveQuery).
    await expectReadingAction(b, 'Unflag', 20_000)
  })

  test('perf smoke: cached open and folder switch (records numbers)', async ({ page }) => {
    await login(page)
    // Warm the body cache (first open fetches + stores the body).
    await page.getByText(READ_SUBJECTS.plain).click()
    await expect(bodyFrame(page, READ_SUBJECTS.plain).getByText(READ_BODIES.plain)).toBeVisible()
    // Navigate away, then re-open — now served from the replica, no network fetch (FR-OFF-02).
    await page.getByText(`Re: ${READ_SUBJECTS.thread}`).click()
    await expect(page.getByText('3 messages in this conversation')).toBeVisible()
    const openStart = Date.now()
    await page.getByText(READ_SUBJECTS.plain).click()
    await expect(bodyFrame(page, READ_SUBJECTS.plain).getByText(READ_BODIES.plain)).toBeVisible()
    const cachedOpenMs = Date.now() - openStart
    // Folder switch round-trip: Inbox → Trash → Inbox; time the inbox list re-appearing.
    const switchStart = Date.now()
    await page.getByRole('treeitem', { name: /Trash/ }).click()
    await page.getByRole('treeitem', { name: /Inbox/ }).click()
    await expect(messageList(page).getByText(READ_SUBJECTS.plain)).toBeVisible()
    const folderSwitchMs = Date.now() - switchStart
    // Record the numbers (the deliverable); the NFR-PERF-02 targets are <100ms open / <200ms switch.
    console.log(`[perf] cached message open: ${cachedOpenMs}ms (NFR-PERF-02 target <100ms)`)
    console.log(`[perf] folder switch Trash→Inbox: ${folderSwitchMs}ms (target <200ms)`)
    // Generous smoke bounds — headless E2E adds click+render overhead beyond the app's own work.
    expect(cachedOpenMs).toBeLessThan(3000)
    expect(folderSwitchMs).toBeLessThan(3000)
  })
})

// M3.9 — header details (FR-RD-06) and phishing friction (FR-RD-08), against the seeded phishing
// message. It carries every hostile pattern at once, because they co-occur in the real thing: two
// Authentication-Results headers (a failing one on top, the sender's own forgery below), a display
// name that IS a different email address, and a link whose text names a host it does not open.
test.describe('M3.9 reading polish', () => {
  test('the auth results shown are the TOPMOST header, never the sender’s forgery', async ({
    page,
  }) => {
    await login(page)
    // `.first()`: the row renders the subject in its cell AND in the preview line, so a bare
    // getByText matches two nodes and Playwright refuses in strict mode.
    await page.getByText(READ_SUBJECTS.phishing).first().click()
    await expect(page.getByRole('heading', { level: 2 })).toHaveText(READ_SUBJECTS.phishing, {
      timeout: 20_000,
    })

    await page.getByRole('button', { name: 'Details' }).click()
    const details = page.locator('dl').first()

    // THE assertion of this work package. RFC 8621 §4.1.3 makes `header:X:asText` return the LAST
    // instance; the receiving MTA PREPENDS its own (RFC 8601 §5), so the last one is the ATTACKER'S.
    // Ask the obvious way and this reads "dmarc=pass" for a message that failed every check.
    await expect(details).toContainText(READ_PHISHING.trustedAuthserv)
    await expect(details).toContainText('dmarc=fail')
    await expect(details).not.toContainText(READ_PHISHING.forgedAuthserv)
    await expect(details).not.toContainText('dmarc=pass')
    // Reported, never adjudicated: the reader is told we cannot vouch for who wrote this.
    await expect(details).toContainText(/cannot be verified/i)
  })

  test('the sender’s real address is visible without hovering, and the fake name is marked', async ({
    page,
  }) => {
    await login(page)
    // `.first()`: the row renders the subject in its cell AND in the preview line, so a bare
    // getByText matches two nodes and Playwright refuses in strict mode.
    await page.getByText(READ_SUBJECTS.phishing).first().click()
    const article = page.getByRole('article').first()
    await expect(article).toBeVisible({ timeout: 20_000 })

    // "on hover/tap" is what the spec says; hover does not exist on a phone, so the address is
    // always on. No hover, no click, no disclosure — it is simply there.
    await expect(article).toContainText(READ_PHISHING.realAddress)
    await expect(article).toContainText(READ_PHISHING.displayName)
    // `From: "security@bank.test" <mallory@evil.tld>` — the name is impersonating an address.
    await expect(article).toContainText(/not the sender’s real address/i)
  })

  test('a link whose text names another host is interrupted; Cancel opens nothing', async ({
    page,
    context,
    browserName,
  }) => {
    /*
     * CHROMIUM ONLY, and the reason is a decided one rather than a gap (B11, ADR-029).
     *
     * The interstitial is raised from a click listener the outer page installs on the framed
     * document, and **WebKit delivers the outer page no events from a sandboxed frame at all** —
     * measured across `click`, `mousedown`, `pointerdown` and `auxclick`, bubbling and capturing.
     * So on Safari a deceptive link does nothing and says nothing: the reader is not sent to the
     * attacker (the safe outcome), but this dialog cannot appear. ADR-029 §Consequences records
     * that as an accepted, named cost, and `webkit.spec.ts` asserts the WebKit half — that such a
     * link opens no tab.
     *
     * Skipped rather than deleted or engine-branched: the assertions below are what Chromium must
     * keep doing, and a branch would blur two different promises into one test.
     */
    test.skip(browserName !== 'chromium', 'ADR-029: WebKit cannot intercept a click in the frame')
    await login(page)
    // `.first()`: the row renders the subject in its cell AND in the preview line, so a bare
    // getByText matches two nodes and Playwright refuses in strict mode.
    await page.getByText(READ_SUBJECTS.phishing).first().click()
    const frame = bodyFrame(page, READ_SUBJECTS.phishing)
    await expect(frame.locator('body')).toBeVisible({ timeout: 20_000 })

    let opened = 0
    context.on('page', () => {
      opened += 1
    })

    await frame.getByText(READ_PHISHING.linkText).click()
    // The dialog is a LAZY chunk — wait for it. An immediate visibility check races the import and
    // reports a false "no warning", which is how this very test first lied to me.
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible({ timeout: 15_000 })
    await expect(dialog).toContainText('bank.test')
    await expect(dialog).toContainText('paypa1-secure.ru')

    // The whole point: the default answer is "no", and it must be inert.
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused()
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toBeHidden()
    await page.waitForTimeout(500)
    expect(opened).toBe(0)
  })

  test('an honest link in the same message opens with no warning at all', async ({ page }) => {
    await login(page)
    // `.first()`: the row renders the subject in its cell AND in the preview line, so a bare
    // getByText matches two nodes and Playwright refuses in strict mode.
    await page.getByText(READ_SUBJECTS.phishing).first().click()
    const frame = bodyFrame(page, READ_SUBJECTS.phishing)
    await expect(frame.locator('body')).toBeVisible({ timeout: 20_000 })

    // The false-positive control, and it is not a formality: a warning readers learn to click
    // through is worse than no warning. Prose text over any href must stay silent.
    await frame.getByText(READ_PHISHING.benignText).click()
    await page.waitForTimeout(1500)
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('View source shows the raw message, and Save as .eml downloads it', async ({ page }) => {
    await login(page)
    await page.getByText(READ_SUBJECTS.plain).click()
    await expect(page.getByRole('heading', { level: 2 })).toHaveText(READ_SUBJECTS.plain, {
      timeout: 20_000,
    })

    await page.getByRole('button', { name: 'More actions' }).click()
    await page.getByRole('menuitem', { name: 'View source' }).click()
    const dialog = page.getByRole('dialog', { name: 'Message source' })
    await expect(dialog).toBeVisible({ timeout: 15_000 })
    // The real RFC 5322 bytes — and single angle brackets, which the seeder used to double.
    await expect(dialog.locator('pre')).toContainText(`Message-ID: <lunch-thursday@waxwing.test>`)
    await expect(dialog.locator('pre')).toContainText(`Subject: ${READ_SUBJECTS.plain}`)

    const download = page.waitForEvent('download', { timeout: 15_000 })
    await page.getByRole('button', { name: 'Save as .eml' }).click()
    const file = await download
    // The subject sanitizes into the filename; the `?` is not a legal one.
    expect(file.suggestedFilename()).toBe('Lunch on Thursday.eml')
  })
})

// M3.9 step 4 — the non-pointer move paths (FR-MBX-03, WCAG 2.2 SC 2.5.7). These run against the
// live server on purpose: `moveMailbox` was implemented in M1.5 and had ZERO callers until now, so
// nothing had ever executed it end to end. The unit tests stub the engine dispatch, which means they
// prove the UI asks correctly and nothing whatsoever about whether Stalwart accepts the ask.
test.describe('M3.9 move paths', () => {
  /** Create a top-level folder through the UI and wait for it to appear in the tree. */
  async function newFolder(page: Page, name: string): Promise<void> {
    await page.getByRole('button', { name: 'New folder' }).click()
    await page.getByLabel('Folder name', { exact: true }).fill(name)
    await page.getByRole('button', { name: 'Create', exact: true }).click()
    await expect(page.getByRole('treeitem', { name: new RegExp(name) })).toBeVisible({
      timeout: 15_000,
    })
  }

  /** Delete a folder through the UI, so the fixture is left as we found it. */
  async function removeFolder(page: Page, name: string): Promise<void> {
    const item = page.getByRole('treeitem', { name: new RegExp(name) })
    await item.hover()
    await item.getByRole('button', { name: 'Folder actions' }).click()
    // `exact`: the menu also carries "Delete older than…", which a prefix match would hit first.
    await page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(item).toBeHidden({ timeout: 15_000 })
  }

  test('a folder re-parents itself — and the SERVER keeps it (moveMailbox first real run)', async ({
    page,
  }) => {
    // `stay` is required, not incidental: this test RELOADS to prove the server kept the move, and
    // without it the token lives only in memory (NFR-SEC-02) so a reload lands back on sign-in.
    await login(page, { stay: true })
    await newFolder(page, 'ZzSrc')
    await newFolder(page, 'ZzDst')

    const src = page.getByRole('treeitem', { name: /ZzSrc/ })
    // Top level: one level deep, i.e. aria-level 1.
    await expect(src).toHaveAttribute('aria-level', '1')

    await src.hover()
    await src.getByRole('button', { name: 'Folder actions' }).click()
    await page.getByRole('menuitem', { name: 'Move to…' }).click()

    const dialog = page.getByRole('dialog', { name: 'Move ZzSrc' })
    await expect(dialog).toBeVisible({ timeout: 10_000 })
    // The subject must never be able to swallow itself.
    await expect(dialog.getByRole('button', { name: 'ZzSrc', exact: true })).toHaveCount(0)
    await dialog.getByRole('button', { name: 'ZzDst', exact: true }).click()

    // Optimistic: the row nests immediately.
    await expect(src).toHaveAttribute('aria-level', '2', { timeout: 15_000 })

    // The half that matters and that no unit test can reach: reload from the server. An optimistic
    // patch that the server rejected would snap back here.
    await page.reload()
    await expect(page.getByRole('navigation', { name: 'Folders' })).toBeVisible({
      timeout: SYNC_BUDGET_MS,
    })
    await expect(page.getByRole('treeitem', { name: /ZzSrc/ })).toHaveAttribute('aria-level', '2', {
      timeout: SYNC_BUDGET_MS,
    })

    await removeFolder(page, 'ZzDst') // takes ZzSrc with it (it is now a child)
  })

  test('`v` moves the open message to a folder, with an Undo that puts it back', async ({
    page,
  }) => {
    await login(page)
    await page.keyboard.press('j')
    await page.keyboard.press('o')
    const subject = await page.getByRole('heading', { level: 2 }).innerText({ timeout: 20_000 })

    await page.keyboard.press('v')
    const dialog = page.getByRole('dialog', { name: 'Move to folder' })
    await expect(dialog).toBeVisible({ timeout: 10_000 })
    await dialog.getByRole('button', { name: 'Archive', exact: true }).click()

    // Named after its target — a bare `actions.move` (what MessageView did until M3.9) raised no
    // toast at all, so the one move the user chose explicitly was the only one without an Undo.
    await expect(page.getByText('Moved to Archive')).toBeVisible({ timeout: 15_000 })
    await expect(messageList(page).getByText(subject, { exact: true })).toBeHidden({
      timeout: 15_000,
    })

    await page.getByRole('button', { name: 'Undo' }).click()
    await expect(messageList(page).getByText(subject, { exact: true })).toBeVisible({
      timeout: 15_000,
    })
  })
})

// M3.9 step 5b — HTML5 drag & drop (FR-MBX-03). Runs against the live server because nothing else
// exercises real DnD: jsdom fires no drag events, so the unit tests stage `getActiveDrag` by hand and
// prove the wiring but not that a browser's dragstart→dragover→drop actually lands the move.
test.describe('M3.9 drag & drop', () => {
  /**
   * Drive a real HTML5 drag through the browser. Playwright's built-in dragTo does not reliably
   * synthesize dragstart/drop for HTML5 DnD, so dispatch the sequence with ONE shared DataTransfer —
   * the pattern the ecosystem settled on for this API.
   */
  async function dragDrop(page: Page, subject: string, targetFolder: string): Promise<void> {
    await page.evaluate(
      ([subj, folder]) => {
        // The draggable node is the row's wrapper (`[draggable]`); the row itself is inside it.
        const row = [...document.querySelectorAll('[role="row"]')].find((r) =>
          r.textContent?.includes(subj as string),
        )
        const src = row?.closest('[draggable="true"]')
        const dst = [...document.querySelectorAll('[role="treeitem"]')].find((t) =>
          t.textContent?.includes(folder as string),
        )
        if (!src || !dst) throw new Error(`drag nodes missing: src=${!!src} dst=${!!dst}`)
        const dataTransfer = new DataTransfer()
        const fire = (node: Element, type: string) =>
          node.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }))
        fire(src, 'dragstart')
        fire(dst, 'dragenter')
        fire(dst, 'dragover')
        fire(dst, 'drop')
        fire(src, 'dragend')
      },
      [subject, targetFolder],
    )
  }

  test('dragging a message onto a folder moves it — through the undo seam', async ({ page }) => {
    await login(page)
    await expect(messageList(page).getByText(READ_SUBJECTS.plain).first()).toBeVisible({
      timeout: 20_000,
    })

    await dragDrop(page, READ_SUBJECTS.plain, 'Archive')
    // A real move dispatched through triage.moveTo raises the named Undo toast…
    await expect(page.getByText('Moved to Archive')).toBeVisible({ timeout: 15_000 })
    // …and the row leaves the inbox list.
    await expect(messageList(page).getByText(READ_SUBJECTS.plain, { exact: true })).toBeHidden({
      timeout: 15_000,
    })
    await page.getByRole('button', { name: 'Undo' }).click()
    await expect(messageList(page).getByText(READ_SUBJECTS.plain, { exact: true })).toBeVisible({
      timeout: 15_000,
    })
  })
})

// M3.9 step 7 — a nested message/rfc822 opens in-app via Email/parse (FR-RD-07). Live because the
// parse round-trip and its body-value delivery were only ever exercised in the dev demo (SP.4); this
// asserts the production affordance end to end against the real server.
test.describe('M3.9 nested message', () => {
  test('an attached .eml opens inline through Email/parse', async ({ page }) => {
    await login(page)
    // Open the carrier message that forwards the original as an attachment.
    await page.getByText(READ_SUBJECTS.rfc822).first().click()
    await expect(page.getByRole('heading', { level: 2 })).toHaveText(READ_SUBJECTS.rfc822, {
      timeout: 20_000,
    })

    // The attachment strip lists the .eml with an Open message affordance (not a download preview).
    const open = page.getByRole('button', { name: 'Open message' })
    await expect(open).toBeVisible({ timeout: 15_000 })
    await open.click()

    // Email/parse round-trips and the inner message renders: its header (subject + sender) and its
    // body inside the sandboxed frame. The body value coming back inline is the SP.4 caveat live.
    await expect(page.getByText(READ_NESTED.subject)).toBeVisible({ timeout: 20_000 })
    const innerFrame = page.frameLocator(`iframe[title="Attached message: ${READ_NESTED.subject}"]`)
    await expect(innerFrame.getByText(READ_NESTED.body)).toBeVisible({ timeout: 20_000 })

    // Toggling it closed removes the nested view.
    await page.getByRole('button', { name: 'Hide message' }).click()
    await expect(page.getByText(READ_NESTED.subject)).toBeHidden()
  })
})

test.describe('full-screen reading', () => {
  /**
   * Double-click opens the message on its own (M5-polish). Asserted against the REAL layout, because
   * what it claims is a layout claim: the list and the folder rail are gone, and the message is not.
   *
   * A full window, not a full browser window: `window.open` would start a cold boot that cannot
   * restore a session unless the reader ticked "stay signed in" — and lands on the sign-in form
   * offline, in a window they just asked to have a message in (see the auth notes in ADR-006).
   */
  test('double-clicking a row opens the message alone, and Back brings the list home', async ({
    page,
  }) => {
    await login(page)
    const list = messageList(page)
    const row = list.getByText(READ_SUBJECTS.plain)
    await expect(row).toBeVisible({ timeout: SYNC_BUDGET_MS })

    await row.dblclick()

    // The message, alone: no list, no folder rail, and the URL says why.
    await expect(page.getByRole('heading', { name: READ_SUBJECTS.plain })).toBeVisible()
    await expect(list).toBeHidden()
    await expect(page.getByRole('navigation', { name: 'Folders' })).toBeHidden()
    expect(page.url()).toContain('full=1')

    // …and out again, to the list it came from rather than to a bare folder URL.
    await page.getByRole('button', { name: 'Back' }).click()
    await expect(list).toBeVisible()
    await expect(page.getByRole('navigation', { name: 'Folders' })).toBeVisible()
    expect(page.url()).not.toContain('full=1')
  })
})

/*
 * JMAP gap analysis M-5 / M-6 — the folder properties that used to stop at the browser.
 *
 * `sortOrder`, `isSubscribed` and `role` are all mutable Mailbox properties (RFC 8621 §2) and none
 * of them was ever written: an order made on the laptop was not the order on the phone, and a
 * folder made here was the Archive nowhere else. So every assertion below goes to the SERVER —
 * `Mailbox/get` — and not to the screen that wrote it.
 *
 * The drag is here rather than in a component test for the reason ADR-026 gives: jsdom has no
 * layout engine, so every rectangle a pointer drag measures there is zero. This is the only place
 * the gesture can be executed at all.
 */
test.describe('M-5 / M-6 folder order, use and visibility', () => {
  const jmap = jmapAs(ACCOUNTS.alice)
  const POLL = SYNC_POLL

  interface ServerMailbox {
    readonly id: string
    readonly name: string
    readonly role: string | null
    readonly sortOrder: number
    readonly isSubscribed: boolean
  }

  /** Every folder as the SERVER has it — the only witness that counts here. */
  async function serverMailboxes(): Promise<ServerMailbox[]> {
    const accountId = await jmap.account()
    const res = await jmap.call(
      ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail'],
      [
        [
          'Mailbox/get',
          {
            accountId,
            ids: null,
            properties: ['id', 'name', 'role', 'sortOrder', 'isSubscribed'],
          },
          '0',
        ],
      ],
    )
    const args = res.methodResponses[0]?.[1] as { list: ServerMailbox[] } | undefined
    return args?.list ?? []
  }

  async function serverFolder(name: string): Promise<ServerMailbox | undefined> {
    return (await serverMailboxes()).find((mailbox) => mailbox.name === name)
  }

  /**
   * Create a folder through the UI and wait until the SERVER has it.
   *
   * The treeitem appearing is NOT enough, and the difference is the whole flake. The row is written
   * optimistically the moment Create is clicked, while the `Mailbox/set` sits in the outbox; every
   * test in this block then asserts a SERVER property (`sortOrder`, `role`, `isSubscribed`) of that
   * folder. Waiting only for the row means the assertion races the intent.
   *
   * Measured, on the keyboard-reorder test: the outbox intent met an `HTTP 429` from the fixture's
   * rate limiter and backed off; `syncMailboxes` then wrote the server's mailbox list over the
   * optimistic rows and both probe folders VANISHED from the dialog mid-test — the trace shows the
   * reorder announced ("ZzOne dropped") against folders the server had never heard of. The poll then
   * waited out its whole budget on a `sortOrder` that could not exist. Asserting the precondition
   * where it belongs turns that into an honest, immediate failure instead of a timeout sixty seconds
   * later in an unrelated assertion.
   */
  async function newFolder(page: Page, name: string): Promise<void> {
    await page.getByRole('button', { name: 'New folder' }).click()
    await page.getByLabel('Folder name', { exact: true }).fill(name)
    await page.getByRole('button', { name: 'Create', exact: true }).click()
    await expect(page.getByRole('treeitem', { name: new RegExp(name) })).toBeVisible({
      timeout: 15_000,
    })
    await expect.poll(async () => (await serverFolder(name)) !== undefined, POLL).toBe(true)
  }

  /**
   * Destroy the probe folders straight over JMAP, so a failed assertion still leaves the fixture as
   * it was found — a folder left carrying `role: "archive"` would change what EVERY later test in
   * this account sees, because a role is unique per account.
   */
  async function destroyProbes(): Promise<void> {
    const accountId = await jmap.account()
    const ids = (await serverMailboxes())
      .filter((mailbox) => mailbox.name.startsWith('Zz'))
      .map((mailbox) => mailbox.id)
    if (ids.length === 0) return
    await jmap.call(
      ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail'],
      [['Mailbox/set', { accountId, destroy: ids, onDestroyRemoveEmails: true }, '0']],
    )
  }

  test.afterEach(destroyProbes)

  test('a drag on the grabber writes the new sortOrder to the server (M-5)', async ({ page }) => {
    await login(page)
    await newFolder(page, 'ZzOne')
    await newFolder(page, 'ZzTwo')

    await page.getByRole('button', { name: 'Manage folders' }).click()
    const dialog = page.getByRole('dialog', { name: 'Manage folders' })
    await expect(dialog).toBeVisible({ timeout: 10_000 })

    const grabber = dialog.getByRole('button', { name: 'Reorder ZzOne' })
    const target = dialog.getByRole('button', { name: 'Reorder ZzTwo' })
    const from = await grabber.boundingBox()
    const to = await target.boundingBox()
    if (from === null || to === null) throw new Error('the reorder grabbers have no geometry')

    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await page.mouse.down()
    // Past the row below, not merely onto it: the drop index is decided by the row's MIDPOINT.
    await page.mouse.move(to.x + to.width / 2, to.y + to.height, { steps: 12 })
    await page.mouse.up()

    // The half no unit test can reach: Stalwart really stored it, and a phone reading this account
    // now gets the same order.
    await expect
      .poll(async () => {
        const one = await serverFolder('ZzOne')
        const two = await serverFolder('ZzTwo')
        if (one === undefined || two === undefined) return null
        return two.sortOrder < one.sortOrder
      }, POLL)
      .toBe(true)
  })

  test('the keyboard alone reorders folders, which is what SC 2.5.7 requires (M-5)', async ({
    page,
  }) => {
    await login(page)
    await newFolder(page, 'ZzOne')
    await newFolder(page, 'ZzTwo')

    await page.getByRole('button', { name: 'Manage folders' }).click()
    const dialog = page.getByRole('dialog', { name: 'Manage folders' })
    await expect(dialog).toBeVisible({ timeout: 10_000 })

    await dialog.getByRole('button', { name: 'Reorder ZzOne' }).focus()
    await page.keyboard.press('Space')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Space')

    await expect
      .poll(async () => {
        const one = await serverFolder('ZzOne')
        const two = await serverFolder('ZzTwo')
        if (one === undefined || two === undefined) return null
        return two.sortOrder < one.sortOrder
      }, POLL)
      .toBe(true)
  })

  /** Open "Folder info…" for a folder in the tree and return the dialog. */
  async function openFolderInfo(page: Page, name: string) {
    const item = page.getByRole('treeitem', { name: new RegExp(name) })
    await item.hover()
    await item.getByRole('button', { name: 'Folder actions' }).click()
    await page.getByRole('menuitem', { name: 'Folder info…' }).click()
    const dialog = page.getByRole('dialog', { name: /Folder info/ })
    await expect(dialog).toBeVisible({ timeout: 10_000 })
    return dialog
  }

  /**
   * WHY `important` AND NOT `archive`, which is the obvious role to demonstrate this with: alice
   * already HAS an Archive. Stalwart creates one per account and `seed-read.mjs` guarantees it,
   * every triage test in this file moves mail into it — and a role is unique per account, so
   * `archive` is exactly the one role no probe folder here can ever be given. Written the obvious
   * way, this test asked the select for an option the client is right not to offer and timed out
   * against its own fixture. `important` is free in this account, and the absence of `archive`
   * below is now an assertion in its own right rather than a blind spot.
   */
  test('"use this folder as…" writes the role, and it survives a reload (M-6)', async ({
    page,
  }) => {
    // `stay` is required, not incidental: this test RELOADS, and without it the token lives only in
    // memory (NFR-SEC-02) so a reload lands back on sign-in.
    await login(page, { stay: true })
    await newFolder(page, 'ZzRole')

    const dialog = await openFolderInfo(page, 'ZzRole')
    // MEASURED (Stalwart v0.16.18): `templates` is refused outright, so it must not be offered.
    await expect(dialog.getByRole('option', { name: 'Templates' })).toHaveCount(0)
    // …and neither is a role this account has already spoken for (see the note above).
    await expect(dialog.getByRole('option', { name: 'Archive' })).toHaveCount(0)
    await dialog.getByLabel('Use this folder as…').selectOption('important')
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()

    await expect
      .poll(async () => (await serverFolder('ZzRole'))?.role ?? null, POLL)
      .toBe('important')

    // …and the client still knows it after a cold start. The select is the witness that counts:
    // it is seeded from the REPLICA's copy of the folder, so reading `important` back out of it
    // after a reload proves the role came from the server and not from the optimistic patch that
    // wrote it — which is the half no unit test can reach.
    await page.reload()
    await expect(page.getByRole('navigation', { name: 'Folders' })).toBeVisible({
      timeout: SYNC_BUDGET_MS,
    })
    const reopened = await openFolderInfo(page, 'ZzRole')
    await expect(reopened.getByLabel('Use this folder as…')).toHaveValue('important', {
      timeout: 20_000,
    })
  })

  test('a role the account already uses is not offered a second time (M-6)', async ({ page }) => {
    // MEASURED: `Mailbox/set` answers `invalidProperties: "A mailbox with role 'archive' already
    // exists."` — so offering it twice would produce a dead letter the user could not have foreseen.
    await login(page)
    await newFolder(page, 'ZzRole')
    await newFolder(page, 'ZzOther')

    const first = await openFolderInfo(page, 'ZzRole')
    await first.getByLabel('Use this folder as…').selectOption('important')
    await first.getByRole('button', { name: 'Save', exact: true }).click()
    await expect
      .poll(async () => (await serverFolder('ZzRole'))?.role ?? null, POLL)
      .toBe('important')

    const second = await openFolderInfo(page, 'ZzOther')
    // Gone because the folder next door just took it…
    await expect(second.getByRole('option', { name: 'Important' })).toHaveCount(0)
    // …and gone because the account's own Archive has held it since the account existed. Both are
    // the same rule; only the second one is true before any test does anything.
    await expect(second.getByRole('option', { name: 'Archive' })).toHaveCount(0)
    // The positive control: the list is filtered, not empty.
    await expect(second.getByRole('option', { name: 'Snoozed' })).toHaveCount(1)
  })

  test('hiding a folder writes isSubscribed, and it stays findable here (M-5)', async ({
    page,
  }) => {
    await login(page)
    await newFolder(page, 'ZzHidden')

    await page.getByRole('button', { name: 'Manage folders' }).click()
    const dialog = page.getByRole('dialog', { name: 'Manage folders' })
    await dialog.getByRole('switch', { name: 'Show ZzHidden in the sidebar' }).click()

    // The server is told, so the phone and Thunderbird hide it too — that is the whole point.
    await expect
      .poll(async () => (await serverFolder('ZzHidden'))?.isSubscribed ?? null, POLL)
      .toBe(false)
    // Still in THIS list, switched off: nothing can become unfindable by being hidden here.
    await expect(
      dialog.getByRole('switch', { name: 'Show ZzHidden in the sidebar' }),
    ).toHaveAttribute('aria-checked', 'false')

    await page.getByRole('button', { name: 'Done', exact: true }).click()
    await expect(page.getByRole('treeitem', { name: /ZzHidden/ })).toHaveCount(0)
  })
})

/**
 * M-13 — a folder shows the folder, not the last 30 days of it.
 *
 * Reported from production, with a screenshot: a folder of older mail rendered the note "No messages
 * from the last 30 days. Older mail is on the server — this device only keeps the last 30 days."
 * beside a sidebar listing the folder. The cause was in the QUERY, not the cache: `backfill.ts` built
 * `inMailbox AND receivedAt >= now − offline.cacheDays`, and `loadMore` pages a window's own filter,
 * so no amount of scrolling could reach past the bound. Mail older than a month was unreachable in
 * its folder — findable only through search, which never carried the bound.
 *
 * `backfill.test.ts` holds the filter itself. This is the end-to-end statement of the same thing,
 * and the one that would have caught it: against the real Stalwart, in the real bundle, with mail
 * aged the way the user's was. Every message here is deliberately far outside the old window — the
 * newest is 45 days old — so a build with the bound restored renders an empty list.
 */
test.describe('M-13 mail older than the cache window', () => {
  const TOKEN = 'wold13'
  const AGES_DAYS = [45, 100, 210, 400] // the newest is already past the old 30-day bound
  const FOLDER = 'ZzOldMail'

  test.beforeAll(async () => {
    const client = jmapAs(ACCOUNTS.alice)
    const accountId = await client.account()

    const existing = (await client.mailboxes()).find((m) => m.name === FOLDER)
    let mailboxId = existing?.id
    if (!mailboxId) {
      const made = await client.call(
        ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail'],
        [
          [
            'Mailbox/set',
            {
              accountId,
              create: { m: { name: FOLDER, parentId: null, isSubscribed: true } },
            },
            '0',
          ],
        ],
      )
      const response = made.methodResponses[0]?.[1] as
        | { created?: Record<string, { id: string }> }
        | undefined
      mailboxId = response?.created?.m?.id
      if (!mailboxId) throw new Error(`could not create ${FOLDER}`)
    }

    // Idempotent: the suite may run against a container that already has them.
    const already = await client.call(
      ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail'],
      [['Email/query', { accountId, filter: { inMailbox: mailboxId } }, '0']],
    )
    const seeded = already.methodResponses[0]?.[1] as { ids: string[] } | undefined
    if ((seeded?.ids.length ?? 0) >= AGES_DAYS.length) return

    const DAY = 86_400_000
    const now = Date.now()
    const create = Object.fromEntries(
      AGES_DAYS.map((age, i) => [
        `e${i}`,
        {
          mailboxIds: { [mailboxId]: true },
          keywords: { $seen: true },
          receivedAt: `${new Date(now - age * DAY).toISOString().slice(0, 19)}Z`,
          from: [{ name: 'Archivist', email: `archive@waxwing.test` }],
          to: [{ name: 'Alice', email: ACCOUNTS.alice }],
          subject: `${TOKEN} aged ${age} days`,
          bodyStructure: { type: 'text/plain', partId: 'p' },
          bodyValues: { p: { value: `Aged ${age} days.\n` } },
        },
      ]),
    )
    const set = await client.call(
      ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail'],
      [['Email/set', { accountId, create }, '0']],
    )
    const result = set.methodResponses[0]?.[1] as
      | { created?: Record<string, unknown>; notCreated?: Record<string, unknown> }
      | undefined
    if (Object.keys(result?.created ?? {}).length !== AGES_DAYS.length) {
      throw new Error(`seed failed: ${JSON.stringify(result?.notCreated ?? {})}`)
    }
  })

  test('a folder holding only year-old mail lists it, and says nothing about 30 days', async ({
    page,
  }) => {
    await login(page)
    await page.getByRole('treeitem', { name: new RegExp(FOLDER) }).click()

    const list = page.getByRole('grid', { name: 'Messages' })
    // The rows themselves — this is the assertion the old build failed, and it fails on the OLDEST
    // one too, not just the one nearest the boundary.
    for (const age of AGES_DAYS) {
      await expect(list.getByRole('row', { name: new RegExp(`aged ${age} days`) })).toBeVisible({
        timeout: SYNC_BUDGET_MS,
      })
    }

    // The apology for the missing mail is gone because the mail is not missing.
    await expect(page.getByText(/last 30 days/)).toHaveCount(0)
    await expect(page.getByText('No messages in this folder.')).toHaveCount(0)
  })

  test('opening the oldest one reads its body — the envelope is not a stub', async ({ page }) => {
    await login(page)
    await page.getByRole('treeitem', { name: new RegExp(FOLDER) }).click()

    const oldest = AGES_DAYS.at(-1) ?? 400
    await page
      .getByRole('grid', { name: 'Messages' })
      .getByRole('row', { name: new RegExp(`aged ${oldest} days`) })
      .click({ timeout: SYNC_BUDGET_MS })

    // Listing an id the replica cannot hydrate would still show a row; reading the body proves the
    // whole path (query → envelope → body fetch) works past the old horizon.
    const frame = page
      .locator(`iframe[title="Message: ${TOKEN} aged ${oldest} days"]`)
      .contentFrame()
    await expect(frame.getByText(`Aged ${oldest} days.`)).toBeVisible({ timeout: SYNC_BUDGET_MS })
  })
})
