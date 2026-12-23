import { expect, type Page, test } from '@playwright/test'
import { BASE_URL, PASSWORD } from '../stalwart/fixture.mjs'
import {
  ACCOUNTS,
  emailById,
  jmapAs,
  mailboxRoles,
  pollMail,
  resetWriteMail,
  WRITE_PREFIX,
} from '../stalwart/seed-write.mjs'
import {
  CREDENTIALS,
  login,
  messageList,
  openComposer,
  openFolder,
  SYNC_BUDGET_MS,
  typeBody,
} from './helpers'

/**
 * Data-integrity E2E against the live Stalwart fixture.
 *
 * Unit tests already cover the v0.26.3 foreign-draft opener (`foreign-draft-open.test.tsx`). What
 * they cannot see is the server: a save is create-new + destroy-old, so "the composer still shows
 * the text" is not the same claim as "the Drafts mailbox still holds the original message". These
 * tests seed mail the way another client would, drive the production bundle, and read the mailbox
 * back over JMAP.
 *
 * Documented limits this suite checks rather than "fixes":
 *  - ADR-037: switching accounts is a fresh sign-in; the other mailbox must not leak into this one.
 *  - ADR-038: a create whose answer is lost may be retried and duplicated; the content must survive.
 */

const CORE = 'urn:ietf:params:jmap:core'
const MAIL = 'urn:ietf:params:jmap:mail'

const uniqueToken = (kind: string) => `${kind}-${Date.now()}`

const PLAIN_BODY = 'FOREIGN PLAIN LINE1\nFOREIGN PLAIN LINE2'
const HTML_BODY = '<p>FOREIGN HTML <strong>keep-me</strong></p>'
const HTML_TEXT = 'FOREIGN HTML keep-me'
const ATTACH_NAME = 'integrity-note.txt'
const ATTACH_PAYLOAD = 'integrity-attachment-payload'
const BCC_EMAIL = 'bcc-secret@example.org'
const STRANGER = { name: 'Stranger', email: 'stranger@elsewhere.test' }

test.beforeEach(async () => {
  await resetWriteMail()
})

const offlineChip = (page: Page) => page.getByRole('status').filter({ hasText: 'Offline' })

async function goOffline(page: Page): Promise<void> {
  await page.context().setOffline(true)
  await expect(offlineChip(page)).toBeVisible({ timeout: 15_000 })
}

async function goOnline(page: Page): Promise<void> {
  await page.context().setOffline(false)
  await expect(offlineChip(page)).toBeHidden({ timeout: 15_000 })
}

async function uploadBlob(accountId: string, contentType: string, body: string): Promise<string> {
  const auth = `Basic ${Buffer.from(`${ACCOUNTS.alice}:${PASSWORD}`).toString('base64')}`
  const res = await fetch(`${BASE_URL}/jmap/upload/${accountId}/`, {
    method: 'POST',
    headers: { Authorization: auth, 'Content-Type': contentType },
    body,
  })
  if (!res.ok) throw new Error(`blob upload failed: HTTP ${res.status} — ${await res.text()}`)
  return ((await res.json()) as { blobId: string }).blobId
}

interface DraftSeed {
  readonly subject: string
  readonly from?: { name: string; email: string }
  readonly bcc?: { name: string; email: string }[]
  readonly text?: string
  readonly html?: string
  readonly attachment?: boolean
}

interface ServerEmail {
  readonly id: string
  readonly blobId?: string
  readonly subject?: string
  readonly from?: { name: string | null; email: string }[] | null
  readonly bcc?: { name: string | null; email: string }[] | null
  readonly textBody?: { partId: string | null; type: string }[]
  readonly htmlBody?: { partId: string | null; type: string }[]
  readonly attachments?: { name: string | null; size: number }[] | null
  readonly bodyValues?: Record<string, { value: string }>
  readonly keywords?: Record<string, boolean>
  readonly mailboxIds?: Record<string, boolean>
}

async function seedDraft(seed: DraftSeed): Promise<string> {
  const alice = jmapAs(ACCOUNTS.alice)
  const accountId = await alice.account()
  const drafts = (await alice.mailboxes()).find((box) => box.role === 'drafts')
  if (drafts === undefined) throw new Error('no Drafts mailbox')

  const create: Record<string, unknown> = {
    mailboxIds: { [drafts.id]: true },
    keywords: { $draft: true },
    from: [seed.from ?? { name: 'Alice', email: ACCOUNTS.alice }],
    to: [{ name: 'Bob', email: ACCOUNTS.bob }],
    subject: seed.subject,
  }
  if (seed.bcc !== undefined) create.bcc = seed.bcc
  if (seed.html !== undefined) {
    create.htmlBody = [{ partId: 'h', type: 'text/html' }]
    create.textBody = [{ partId: 't', type: 'text/plain' }]
    create.bodyValues = {
      h: { value: seed.html },
      t: { value: seed.text ?? HTML_TEXT },
    }
  } else {
    create.textBody = [{ partId: 't', type: 'text/plain' }]
    create.bodyValues = { t: { value: seed.text ?? PLAIN_BODY } }
  }
  if (seed.attachment === true) {
    const blobId = await uploadBlob(accountId, 'text/plain', ATTACH_PAYLOAD)
    create.attachments = [
      { blobId, type: 'text/plain', name: ATTACH_NAME, disposition: 'attachment' },
    ]
  }

  const result = await alice.call(
    [CORE, MAIL],
    [['Email/set', { accountId, create: { d1: create } }, '0']],
  )
  const created = (
    result.methodResponses[0]?.[1] as { created?: Record<string, { id: string }> } | undefined
  )?.created?.d1
  if (created === undefined) {
    throw new Error(`draft not created: ${JSON.stringify(result.methodResponses[0]?.[1])}`)
  }
  return created.id
}

async function seedInbox(subject: string, body: string): Promise<string> {
  const alice = jmapAs(ACCOUNTS.alice)
  const accountId = await alice.account()
  const inbox = (await alice.mailboxes()).find((box) => box.role === 'inbox')
  if (inbox === undefined) throw new Error('no Inbox mailbox')
  const result = await alice.call(
    [CORE, MAIL],
    [
      [
        'Email/set',
        {
          accountId,
          create: {
            m1: {
              mailboxIds: { [inbox.id]: true },
              keywords: {},
              from: [{ name: 'Bob', email: ACCOUNTS.bob }],
              to: [{ email: ACCOUNTS.alice }],
              subject,
              textBody: [{ partId: 't', type: 'text/plain' }],
              bodyValues: { t: { value: body } },
            },
          },
        },
        '0',
      ],
    ],
  )
  const created = (
    result.methodResponses[0]?.[1] as { created?: Record<string, { id: string }> } | undefined
  )?.created?.m1
  if (created === undefined) throw new Error('inbox message not created')
  return created.id
}

async function readEmail(id: string): Promise<ServerEmail | null> {
  const alice = jmapAs(ACCOUNTS.alice)
  const accountId = await alice.account()
  const result = await alice.call(
    [CORE, MAIL],
    [
      [
        'Email/get',
        {
          accountId,
          ids: [id],
          properties: [
            'id',
            'blobId',
            'subject',
            'from',
            'bcc',
            'textBody',
            'htmlBody',
            'attachments',
            'bodyValues',
            'keywords',
            'mailboxIds',
          ],
          fetchTextBodyValues: true,
          fetchHTMLBodyValues: true,
        },
        '0',
      ],
    ],
  )
  const list = (result.methodResponses[0]?.[1] as { list?: ServerEmail[] } | undefined)?.list
  return list?.[0] ?? null
}

function bodyText(email: ServerEmail): string {
  const html = email.htmlBody?.find((part) => part.type === 'text/html' && part.partId !== null)
  if (html?.partId != null) return email.bodyValues?.[html.partId]?.value ?? ''
  const text = email.textBody?.find((part) => part.partId !== null)
  return text?.partId != null ? (email.bodyValues?.[text.partId]?.value ?? '') : ''
}

async function expectIndexed(token: string): Promise<void> {
  const alice = jmapAs(ACCOUNTS.alice)
  await expect
    .poll(async () => (await alice.query(token, ['subject'])).length, { timeout: SYNC_BUDGET_MS })
    .toBe(1)
}

async function openSeededDraft(page: Page, subject: string): Promise<void> {
  await openFolder(page, /Drafts/)
  await messageList(page).getByText(subject).click({ timeout: SYNC_BUDGET_MS })
  await expect(page.getByRole('textbox', { name: 'Message body' })).toBeVisible({
    timeout: SYNC_BUDGET_MS,
  })
}

async function closeComposer(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(page.getByRole('textbox', { name: 'Message body' })).toBeHidden({ timeout: 15_000 })
}

/**
 * A save is create-new + destroy-old. The original id surviving, with the same blob, is the only
 * proof that opening did not replace the server copy — matching text on a new id would still mean
 * Waxwing rewrote a message the user never edited.
 */
async function expectUnchangedDraft(
  id: string,
  token: string,
  before: ServerEmail,
  expected: {
    bodyIncludes: string
    fromEmail: string
    bccEmail?: string
    attachmentName?: string
    plainOnly?: boolean
  },
): Promise<void> {
  const alice = jmapAs(ACCOUNTS.alice)
  await expect
    .poll(async () => (await alice.query(token, ['id'])).map((row) => row.id), {
      timeout: SYNC_BUDGET_MS,
    })
    .toEqual([id])

  const after = await readEmail(id)
  expect(after, 'the original draft id is gone — the server copy was replaced').not.toBeNull()
  expect(after?.blobId).toBe(before.blobId)
  expect(after?.from?.[0]?.email).toBe(expected.fromEmail)
  expect(bodyText(after as ServerEmail)).toContain(expected.bodyIncludes)
  if (expected.bccEmail !== undefined) {
    expect(after?.bcc?.some((addr) => addr.email === expected.bccEmail)).toBe(true)
  }
  if (expected.attachmentName !== undefined) {
    expect(after?.attachments?.some((part) => part.name === expected.attachmentName)).toBe(true)
  }
  if (expected.plainOnly === true) {
    expect(after?.htmlBody?.some((part) => part.type === 'text/html')).toBe(false)
  }
}

test.describe('foreign drafts against Stalwart', () => {
  test('opening a text/plain draft and closing it leaves the server copy untouched', async ({
    page,
  }) => {
    const token = uniqueToken('plain')
    const subject = `${WRITE_PREFIX} ${token}`
    const id = await seedDraft({ subject, text: PLAIN_BODY })
    await expectIndexed(token)
    const before = await readEmail(id)
    expect(before).not.toBeNull()

    await login(page, CREDENTIALS.alice)
    await openSeededDraft(page, subject)
    await expect(page.getByRole('textbox', { name: 'Message body' })).toContainText(
      'FOREIGN PLAIN LINE1',
    )
    await expect(page.getByRole('textbox', { name: 'Message body' })).toContainText(
      'FOREIGN PLAIN LINE2',
    )

    // Longer than the 3 s autosave, so a dirty-on-open bug has time to replace the server copy.
    await page.waitForTimeout(5_000)
    await closeComposer(page)
    await page.waitForTimeout(2_000)

    await expectUnchangedDraft(id, token, before as ServerEmail, {
      bodyIncludes: 'FOREIGN PLAIN LINE1',
      fromEmail: ACCOUNTS.alice,
      plainOnly: true,
    })
  })

  test('opening an HTML draft keeps the HTML part and does not replace the server copy', async ({
    page,
  }) => {
    const token = uniqueToken('html')
    const subject = `${WRITE_PREFIX} ${token}`
    const id = await seedDraft({ subject, html: HTML_BODY, text: HTML_TEXT })
    await expectIndexed(token)
    const before = await readEmail(id)

    await login(page, CREDENTIALS.alice)
    await openSeededDraft(page, subject)
    await expect(page.getByRole('textbox', { name: 'Message body' })).toContainText('keep-me')

    await page.waitForTimeout(5_000)
    await closeComposer(page)
    await page.waitForTimeout(2_000)

    await expectUnchangedDraft(id, token, before as ServerEmail, {
      bodyIncludes: 'keep-me',
      fromEmail: ACCOUNTS.alice,
    })
    const after = await readEmail(id)
    expect(after?.htmlBody?.some((part) => part.type === 'text/html')).toBe(true)
  })

  test('a foreign draft keeps attachments and Bcc when it is only opened', async ({ page }) => {
    const token = uniqueToken('attachbcc')
    const subject = `${WRITE_PREFIX} ${token}`
    const id = await seedDraft({
      subject,
      text: PLAIN_BODY,
      bcc: [{ name: 'Secret', email: BCC_EMAIL }],
      attachment: true,
    })
    await expectIndexed(token)
    const before = await readEmail(id)

    await login(page, CREDENTIALS.alice)
    await openSeededDraft(page, subject)
    await expect(page.getByText(ATTACH_NAME, { exact: true })).toBeVisible({ timeout: 15_000 })
    // The pill shows the display name; the address lives on the remove control.
    await expect(page.getByRole('button', { name: `Remove ${BCC_EMAIL}` })).toBeVisible({
      timeout: 15_000,
    })
    await expect(page.getByRole('textbox', { name: 'Message body' })).toContainText(
      'FOREIGN PLAIN LINE1',
    )

    await page.waitForTimeout(5_000)
    await closeComposer(page)
    await page.waitForTimeout(2_000)

    await expectUnchangedDraft(id, token, before as ServerEmail, {
      bodyIncludes: 'FOREIGN PLAIN LINE1',
      fromEmail: ACCOUNTS.alice,
      bccEmail: BCC_EMAIL,
      attachmentName: ATTACH_NAME,
      plainOnly: true,
    })
  })

  test('a draft whose From matches no identity keeps that sender when it is only opened', async ({
    page,
  }) => {
    // Rest point after v0.26.3: the composer falls back to the default identity when the original
    // From matches none. That fallback must not rewrite the server copy unless the user edits.
    const token = uniqueToken('stranger')
    const subject = `${WRITE_PREFIX} ${token}`
    const id = await seedDraft({ subject, text: PLAIN_BODY, from: STRANGER })
    await expectIndexed(token)
    const before = await readEmail(id)
    expect(before?.from?.[0]?.email).toBe(STRANGER.email)

    await login(page, CREDENTIALS.alice)
    await openSeededDraft(page, subject)
    await expect(page.getByRole('textbox', { name: 'Message body' })).toContainText(
      'FOREIGN PLAIN LINE1',
    )

    await page.waitForTimeout(5_000)
    await closeComposer(page)
    await page.waitForTimeout(2_000)

    await expectUnchangedDraft(id, token, before as ServerEmail, {
      bodyIncludes: 'FOREIGN PLAIN LINE1',
      fromEmail: STRANGER.email,
      plainOnly: true,
    })
  })

  test('typing a body and closing immediately still stores that body', async ({ page }) => {
    const token = uniqueToken('closebody')
    const subject = `${WRITE_PREFIX} ${token}`
    const marker = 'CLOSE BEFORE THE DEBOUNCE MUST KEEP THIS'

    await login(page, CREDENTIALS.alice)
    await openComposer(page)
    await page.getByLabel('Subject', { exact: true }).fill(subject)
    await typeBody(page, marker)
    await closeComposer(page)

    const alice = jmapAs(ACCOUNTS.alice)
    const saved = await pollMail(alice, token, ['id', 'keywords'], { timeoutMs: 30_000 })
    expect(saved.length).toBe(1)
    const stored = await readEmail(saved[0]?.id as string)
    expect(bodyText(stored as ServerEmail)).toContain(marker)
  })

  test('editing a foreign draft replaces it once and keeps attachments and Bcc', async ({
    page,
  }) => {
    const token = uniqueToken('editkeep')
    const subject = `${WRITE_PREFIX} ${token}`
    const id = await seedDraft({
      subject,
      text: PLAIN_BODY,
      bcc: [{ name: 'Secret', email: BCC_EMAIL }],
      attachment: true,
    })
    await expectIndexed(token)

    await login(page, CREDENTIALS.alice)
    await openSeededDraft(page, subject)
    await expect(page.getByText(ATTACH_NAME, { exact: true })).toBeVisible({ timeout: 15_000 })
    await typeBody(page, ' edited-here')
    await page.waitForTimeout(4_000)
    await closeComposer(page)

    const alice = jmapAs(ACCOUNTS.alice)
    await expect
      .poll(async () => (await alice.query(token, ['id'])).length, { timeout: SYNC_BUDGET_MS })
      .toBe(1)
    const remaining = await alice.query(token, ['id'])
    const nextId = remaining[0]?.id
    expect(nextId).toBeDefined()
    expect(nextId).not.toBe(id)

    const after = await readEmail(nextId as string)
    expect(bodyText(after as ServerEmail)).toContain('edited-here')
    expect(after?.bcc?.some((addr) => addr.email === BCC_EMAIL)).toBe(true)
    expect(after?.attachments?.some((part) => part.name === ATTACH_NAME)).toBe(true)
  })

  test('editing a draft whose From matches no identity keeps that sender', async ({ page }) => {
    // The composer still selects the default identity so the draft can be sent, but a body edit
    // must not rewrite a From this account cannot send as. That rewrite was the v0.26.3 rest point.
    const token = uniqueToken('strangeredit')
    const subject = `${WRITE_PREFIX} ${token}`
    await seedDraft({ subject, text: PLAIN_BODY, from: STRANGER })
    await expectIndexed(token)

    await login(page, CREDENTIALS.alice)
    await openSeededDraft(page, subject)
    await typeBody(page, ' edited')
    await page.waitForTimeout(4_000)
    await closeComposer(page)

    const alice = jmapAs(ACCOUNTS.alice)
    await expect
      .poll(async () => (await alice.query(token, ['id'])).length, { timeout: SYNC_BUDGET_MS })
      .toBe(1)
    const remaining = await alice.query(token, ['id', 'from'])
    expect(remaining[0]?.from?.[0]?.email).toBe(STRANGER.email)
  })
})

test.describe('existing mail is not rewritten by reading it', () => {
  test('opening an inbox message does not replace its body or blob', async ({ page }) => {
    const token = uniqueToken('inbox')
    const subject = `${WRITE_PREFIX} ${token}`
    const body = 'INBOX BODY MUST SURVIVE OPENING'
    const id = await seedInbox(subject, body)
    await expectIndexed(token)
    const before = await readEmail(id)

    await login(page, CREDENTIALS.alice)
    await messageList(page).getByText(subject).click({ timeout: SYNC_BUDGET_MS })
    await expect(page.getByText(body)).toBeVisible({ timeout: SYNC_BUDGET_MS })
    await page.waitForTimeout(2_000)

    const after = await readEmail(id)
    expect(after?.blobId).toBe(before?.blobId)
    expect(bodyText(after as ServerEmail)).toContain(body)
    expect(after?.from?.[0]?.email).toBe(ACCOUNTS.bob)
  })
})

test.describe('outbox after a network drop, and offline sync', () => {
  test('a draft edited offline is on the server after reconnect, with the typed text', async ({
    page,
  }) => {
    const token = uniqueToken('offdraft')
    const subject = `${WRITE_PREFIX} ${token}`

    await login(page, CREDENTIALS.alice)
    await openComposer(page)
    await page.getByLabel('Subject', { exact: true }).fill(subject)
    await typeBody(page, 'Saved while the line was down.')
    await expect(page.getByRole('textbox', { name: 'Message body' })).toContainText(
      'Saved while the line was down.',
    )
    // Pre-warm already happened by opening; go offline BEFORE the idle autosave can land.
    await goOffline(page)
    await expect(page.getByRole('textbox', { name: 'Message body' })).toContainText(
      'Saved while the line was down.',
    )
    await typeBody(page, ' Still offline.')
    await expect(page.getByRole('textbox', { name: 'Message body' })).toContainText(
      'Still offline.',
    )
    // Close immediately: the editor debounce is 200 ms, and Close used to read the store before
    // that emit, then unmount dropped it. The Drafts copy landed with the subject and an empty body.
    await closeComposer(page)

    const alice = jmapAs(ACCOUNTS.alice)
    expect(await alice.query(token, ['subject'])).toEqual([])

    await goOnline(page)
    const saved = await pollMail(alice, token, ['id', 'subject', 'keywords'], { timeoutMs: 30_000 })
    expect(saved.length).toBe(1)
    expect(saved[0]?.keywords?.$draft).toBe(true)
    const stored = await readEmail(saved[0]?.id as string)
    expect(stored, 'the reconnected draft id did not resolve').not.toBeNull()
    expect(bodyText(stored as ServerEmail)).toContain('Saved while the line was down.')
    expect(bodyText(stored as ServerEmail)).toContain('Still offline.')
  })

  test('a trash move queued offline is replayed once after reconnect, without losing the message', async ({
    page,
  }) => {
    // The write fixture has no Archive mailbox (Stalwart seeds Inbox/Drafts/Sent/Junk/Trash only;
    // the read suite creates Archive itself). Trash is on every account and on the bulk bar.
    const token = uniqueToken('offtrash')
    const subject = `${WRITE_PREFIX} ${token}`
    const body = 'TRASH ME WITHOUT LOSING THIS'
    const id = await seedInbox(subject, body)
    await expectIndexed(token)

    await login(page, CREDENTIALS.alice)
    await expect(messageList(page).getByText(subject)).toBeVisible({ timeout: SYNC_BUDGET_MS })
    await goOffline(page)

    await messageList(page)
      .getByRole('row')
      .filter({ hasText: subject })
      .getByRole('checkbox')
      .check()
    await page.getByRole('button', { name: 'Move to Trash', exact: true }).click()
    await expect(messageList(page).getByText(subject, { exact: true })).toBeHidden({
      timeout: 15_000,
    })

    await goOnline(page)

    const alice = jmapAs(ACCOUNTS.alice)
    await expect
      .poll(
        async () => {
          const email = await emailById(alice, id, ['mailboxIds', 'blobId'])
          if (email === null) return 'gone'
          const roles = await mailboxRoles(alice)
          return Object.keys(email.mailboxIds ?? {})
            .map((box) => roles.get(box))
            .join(',')
        },
        { timeout: SYNC_BUDGET_MS },
      )
      .toContain('trash')

    const after = await readEmail(id)
    expect(after, 'the trashed message disappeared from the server').not.toBeNull()
    expect(bodyText(after as ServerEmail)).toContain(body)
    expect((await alice.query(token, ['id'])).length).toBe(1)
  })

  test('a JMAP drop during outbox replay does not lose a queued flag', async ({ page }) => {
    const token = uniqueToken('dropflag')
    const subject = `${WRITE_PREFIX} ${token}`
    const id = await seedInbox(subject, 'FLAG ME ACROSS A DROP')
    await expectIndexed(token)

    await login(page, CREDENTIALS.alice)
    await expect(messageList(page).getByText(subject)).toBeVisible({ timeout: SYNC_BUDGET_MS })
    await goOffline(page)

    await messageList(page)
      .getByRole('row')
      .filter({ hasText: subject })
      .getByRole('checkbox')
      .check()
    const flag = page.getByRole('button', { name: 'Flag', exact: true })
    if (await flag.isVisible()) await flag.click()
    else {
      await page
        .getByRole('button', { name: 'More actions for the selection', exact: true })
        .click()
      await page.getByRole('menuitem', { name: /^Flag/ }).click()
    }

    // Come back, then drop the first replay POST — the outbox must retry, not forget.
    let dropped = 0
    await page.route(/\/jmap\/?$/, async (route) => {
      if (route.request().method() === 'POST' && dropped === 0) {
        dropped += 1
        await route.abort('failed')
        return
      }
      await route.continue()
    })
    await goOnline(page)

    const alice = jmapAs(ACCOUNTS.alice)
    await expect
      .poll(async () => (await emailById(alice, id, ['keywords']))?.keywords?.$flagged === true, {
        timeout: SYNC_BUDGET_MS,
      })
      .toBe(true)
    expect((await readEmail(id))?.id).toBe(id)
  })
})

test.describe('documented limits (ADR-037, ADR-038)', () => {
  test('ADR-037: signing in as another account does not show the previous mailbox', async ({
    page,
  }) => {
    const token = uniqueToken('iso')
    const subject = `${WRITE_PREFIX} ${token}`
    await seedInbox(subject, 'ALICE ONLY')
    await expectIndexed(token)

    await login(page, CREDENTIALS.alice)
    await expect(messageList(page).getByText(subject)).toBeVisible({ timeout: SYNC_BUDGET_MS })

    await page.getByRole('button', { name: 'Account' }).click()
    await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click()
    await expect(
      page
        .getByRole('button', { name: 'Sign in with a password', exact: true })
        .or(page.getByRole('button', { name: 'Sign in with a password instead', exact: true })),
    ).toBeVisible({ timeout: SYNC_BUDGET_MS })

    await login(page, CREDENTIALS.bob)
    await expect(messageList(page).getByText(subject)).toHaveCount(0)

    // The documented limit: the switcher offers a fresh sign-in, not a silent hop.
    await page.getByRole('button', { name: 'Account' }).click()
    await expect(page.getByRole('menuitem', { name: /Sign in as / })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: /Switch to / })).toHaveCount(0)
  })

  test('ADR-038: a lost draft-create answer may duplicate, and must not lose the text', async ({
    page,
  }) => {
    // Specified behaviour, not a bug: JMAP has no idempotency key, so a create whose answer dies
    // is retried. The integrity claim is that the typed text is still on the server afterwards.
    const token = uniqueToken('dupcreate')
    const subject = `${WRITE_PREFIX} ${token}`
    const marker = 'CREATE ANSWER LOST BUT TEXT SURVIVES'

    let lost = false
    await page.route(/\/jmap\/?$/, async (route) => {
      const request = route.request()
      if (request.method() !== 'POST' || lost) {
        await route.continue()
        return
      }
      const payload = request.postData() ?? ''
      if (!payload.includes('Email/set') || !payload.includes(subject)) {
        await route.continue()
        return
      }
      lost = true
      await route.fetch()
      await route.abort('failed')
    })

    await login(page, CREDENTIALS.alice)
    await openComposer(page)
    await page.getByLabel('Subject', { exact: true }).fill(subject)
    await typeBody(page, marker)

    const alice = jmapAs(ACCOUNTS.alice)
    await expect
      .poll(async () => (await alice.query(token, ['id'])).length, { timeout: SYNC_BUDGET_MS })
      .toBeGreaterThan(0)

    const copies = await alice.query(token, ['id'])
    // ADR-038 accepts a rare duplicate; zero copies would be data loss.
    expect(copies.length).toBeGreaterThanOrEqual(1)
    for (const copy of copies) {
      const stored = await readEmail(copy.id as string)
      expect(bodyText(stored as ServerEmail)).toContain(marker)
    }
  })
})
