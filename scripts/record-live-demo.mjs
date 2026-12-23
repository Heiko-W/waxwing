#!/usr/bin/env node
// Record the live-demo fixture from the REAL Stalwart test server.
//
// The GitHub Pages demo never talks to Stalwart. It replays this recording in the
// visitor's browser. Re-run this script whenever the sample mailbox should change:
//
//   pnpm e2e:server
//   pnpm demo:record
//
// The output is `apps/web/src/live-demo/fixture.json`. It contains no passwords and no
// real mail — only the waxwing.test accounts the fixture itself provisions.

import { writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ACCOUNTS, BASE_URL, DOMAIN, PASSWORD } from '../e2e/stalwart/fixture.mjs'
import { fetchThrottled } from '../e2e/stalwart/http.mjs'

const CORE = 'urn:ietf:params:jmap:core'
const MAIL = 'urn:ietf:params:jmap:mail'
const SUBMISSION = 'urn:ietf:params:jmap:submission'
const CONTACTS = 'urn:ietf:params:jmap:contacts'
const VACATION = 'urn:ietf:params:jmap:vacationresponse'
const QUOTA = 'urn:ietf:params:jmap:quota'

const OUT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../apps/web/src/live-demo/fixture.json',
)
const KEYWORD = 'wlivedemo'
const [aliceAccount] = ACCOUNTS
const alice = () => `alice@${DOMAIN}`
const bob = () => `bob@${DOMAIN}`
const carol = () => `carol@${DOMAIN}`
const authHeader = () =>
  `Basic ${Buffer.from(`${aliceAccount.login}:${PASSWORD}`).toString('base64')}`

async function getSession() {
  const res = await fetchThrottled(`${BASE_URL}/.well-known/jmap`, {
    headers: { Authorization: authHeader(), Accept: 'application/json' },
    redirect: 'follow',
  })
  if (!res.ok) throw new Error(`session fetch failed: HTTP ${res.status}`)
  return res.json()
}

async function jmap(using, methodCalls) {
  const res = await fetchThrottled(`${BASE_URL}/jmap/`, {
    method: 'POST',
    headers: {
      Authorization: authHeader(),
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ using, methodCalls }),
  })
  if (!res.ok) throw new Error(`JMAP request failed: HTTP ${res.status} — ${await res.text()}`)
  const body = await res.json()
  for (const [name, args] of body.methodResponses) {
    if (name === 'error') throw new Error(`JMAP error: ${JSON.stringify(args)}`)
  }
  return body
}

function result(body, index = 0) {
  return body.methodResponses[index][1]
}

async function uploadBlob(accountId, contentType, bytes) {
  const res = await fetchThrottled(`${BASE_URL}/jmap/upload/${accountId}/`, {
    method: 'POST',
    headers: { Authorization: authHeader(), 'Content-Type': contentType },
    body: bytes,
  })
  if (!res.ok) throw new Error(`blob upload failed: HTTP ${res.status}`)
  return res.json()
}

async function downloadBlob(accountId, blobId, name, type) {
  const url = `${BASE_URL}/jmap/download/${accountId}/${encodeURIComponent(blobId)}/${encodeURIComponent(name)}?accept=${encodeURIComponent(type)}`
  const res = await fetchThrottled(url, { headers: { Authorization: authHeader() } })
  if (!res.ok) throw new Error(`blob download failed: HTTP ${res.status} ${blobId}`)
  return Buffer.from(await res.arrayBuffer())
}

function pdfBytes() {
  const objects = [
    '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n',
    '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n',
    '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 144]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n',
    '4 0 obj<</Length 55>>stream\nBT /F1 18 Tf 24 72 Td (Waxwing demo report) Tj ET\nendstream\nendobj\n',
    '5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\n',
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = [0]
  for (const object of objects) {
    offsets.push(pdf.length)
    pdf += object
  }
  const xref = pdf.length
  pdf += `xref\n0 6\n0000000000 65535 f \n`
  for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`
  pdf += `trailer<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(pdf)
}

function mailboxByRole(list, role) {
  const found = list.find((mailbox) => mailbox.role === role)
  if (!found) throw new Error(`no mailbox with role ${role}`)
  return found
}

async function destroyAllMail(accountId) {
  let removed = 0
  for (;;) {
    const queried = result(
      await jmap([CORE, MAIL], [['Email/query', { accountId, limit: 100 }, '0']]),
    )
    const ids = queried.ids ?? []
    if (ids.length === 0) return removed
    await jmap([CORE, MAIL], [['Email/set', { accountId, destroy: ids }, '0']])
    removed += ids.length
  }
}

async function destroyBulkFolder(accountId, mailboxes) {
  const bulk = mailboxes.find((mailbox) => mailbox.name === 'Bulk')
  if (!bulk) return
  for (;;) {
    const queried = result(
      await jmap(
        [CORE, MAIL],
        [['Email/query', { accountId, filter: { inMailbox: bulk.id }, limit: 100 }, '0']],
      ),
    )
    const ids = queried.ids ?? []
    if (ids.length === 0) break
    await jmap([CORE, MAIL], [['Email/set', { accountId, destroy: ids }, '0']])
  }
}

function at(slot) {
  return new Date(Date.UTC(2026, 11, 20, 9, 0, 0) - slot * 3_600_000).toISOString()
}

async function seed(accountId, boxes) {
  const inbox = mailboxByRole(boxes, 'inbox').id
  const sent = mailboxByRole(boxes, 'sent').id
  const archive = mailboxByRole(boxes, 'archive').id
  const drafts = mailboxByRole(boxes, 'drafts').id
  const trash = mailboxByRole(boxes, 'trash').id
  const junk = mailboxByRole(boxes, 'junk').id

  const pdf = await uploadBlob(accountId, 'application/pdf', pdfBytes())
  const inner = [
    'From: Dave Original <dave@waxwing.test>',
    `To: Alice Anderson <${alice()}>`,
    'Subject: Original quarterly figures',
    'Date: Wed, 08 Jul 2026 09:30:00 +0000',
    'Message-ID: <inner-live-demo@waxwing.test>',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'These are the original quarterly figures that were forwarded as a .eml attachment.',
    '',
  ].join('\r\n')
  const eml = await uploadBlob(accountId, 'message/rfc822', Buffer.from(inner))

  const html = [
    '<html><body>',
    '<h1>Waxwing Weekly</h1>',
    '<p>This newsletter carries a remote image. The reader blocks it until you choose to load it.</p>',
    '<img src="https://example.invalid/tracker.png" alt="remote tracker pixel">',
    '<p>Issue 42 — sample data recorded from the Stalwart test server.</p>',
    '</body></html>',
  ].join('\n')

  const phishingHtml = [
    '<p>Please confirm your account:</p>',
    '<p><a href="https://paypa1-secure.example/login">https://bank.example/account</a></p>',
    '<p>Or read <a href="https://example.invalid/handbook">the Waxwing handbook</a>.</p>',
  ].join('')

  const q1 = 'q3-1@waxwing.test'
  const q2 = 'q3-2@waxwing.test'
  const q3 = 'q3-3@waxwing.test'

  const create = {
    threadNew: {
      mailboxIds: { [inbox]: true },
      keywords: { [KEYWORD]: true, $seen: true },
      receivedAt: at(0),
      messageId: [q3],
      inReplyTo: [q2],
      references: [q1, q2],
      from: [{ name: 'Bob Baker', email: bob() }],
      to: [{ name: 'Alice Anderson', email: alice() }],
      subject: 'Re: Q3 planning sync',
      textBody: [{ partId: 't', type: 'text/plain' }],
      bodyValues: { t: { value: 'I booked the room for Thursday. Agenda is in the invite.' } },
    },
    lunch: {
      mailboxIds: { [inbox]: true },
      keywords: { [KEYWORD]: true },
      receivedAt: at(1),
      from: [{ name: 'Carol Chen', email: carol() }],
      to: [{ name: 'Alice Anderson', email: alice() }],
      subject: 'Lunch on Thursday?',
      textBody: [{ partId: 't', type: 'text/plain' }],
      bodyValues: {
        t: {
          value:
            'Are you free for lunch on Thursday? The cafe by the station is quiet enough to talk.',
        },
      },
    },
    newsletter: {
      mailboxIds: { [inbox]: true },
      keywords: { [KEYWORD]: true },
      receivedAt: at(2),
      from: [{ name: 'Waxwing Weekly', email: 'weekly@waxwing.test' }],
      to: [{ name: 'Alice Anderson', email: alice() }],
      subject: 'Waxwing Weekly — issue 42',
      textBody: [{ partId: 't', type: 'text/plain' }],
      htmlBody: [{ partId: 'h', type: 'text/html' }],
      bodyValues: {
        t: {
          value: 'Waxwing Weekly, issue 42. This message is HTML; a plain-text part is included.',
        },
        h: { value: html },
      },
    },
    threadMid: {
      mailboxIds: { [inbox]: true },
      keywords: { [KEYWORD]: true, $seen: true },
      receivedAt: at(3),
      messageId: [q2],
      inReplyTo: [q1],
      references: [q1],
      from: [{ name: 'Carol Chen', email: carol() }],
      to: [{ name: 'Alice Anderson', email: alice() }],
      subject: 'Re: Q3 planning sync',
      textBody: [{ partId: 't', type: 'text/plain' }],
      bodyValues: { t: { value: 'Thursday works for me. I will bring the draft numbers.' } },
    },
    threadOld: {
      mailboxIds: { [inbox]: true },
      keywords: { [KEYWORD]: true, $seen: true },
      receivedAt: at(4),
      messageId: [q1],
      from: [{ name: 'Bob Baker', email: bob() }],
      to: [{ name: 'Alice Anderson', email: alice() }],
      subject: 'Q3 planning sync',
      textBody: [{ partId: 't', type: 'text/plain' }],
      bodyValues: { t: { value: 'Can we meet this week to plan Q3? I have a draft outline.' } },
    },
    pdf: {
      mailboxIds: { [inbox]: true },
      keywords: { [KEYWORD]: true, $seen: true, $flagged: true },
      receivedAt: at(5),
      from: [{ name: 'Bob Baker', email: bob() }],
      to: [{ name: 'Alice Anderson', email: alice() }],
      subject: 'Quarterly report (PDF)',
      textBody: [{ partId: 't', type: 'text/plain' }],
      bodyValues: { t: { value: 'The quarterly report is attached.' } },
      attachments: [
        {
          blobId: pdf.blobId,
          type: 'application/pdf',
          name: 'quarterly-report.pdf',
          disposition: 'attachment',
        },
      ],
    },
    rfc822: {
      mailboxIds: { [inbox]: true },
      keywords: { [KEYWORD]: true, $seen: true },
      receivedAt: at(6),
      from: [{ name: 'Carol Chen', email: carol() }],
      to: [{ name: 'Alice Anderson', email: alice() }],
      subject: 'Fwd: the original quarterly figures',
      textBody: [{ partId: 't', type: 'text/plain' }],
      bodyValues: { t: { value: 'Forwarding the original message as an attachment.' } },
      attachments: [
        {
          blobId: eml.blobId,
          type: 'message/rfc822',
          name: 'original.eml',
          disposition: 'attachment',
        },
      ],
    },
    phishing: {
      mailboxIds: { [inbox]: true },
      keywords: { [KEYWORD]: true },
      receivedAt: at(7),
      from: [{ name: 'security@bank.example', email: 'mallory@evil.example' }],
      to: [{ name: 'Alice Anderson', email: alice() }],
      subject: 'Your account needs verification',
      textBody: [{ partId: 't', type: 'text/plain' }],
      htmlBody: [{ partId: 'h', type: 'text/html' }],
      bodyValues: {
        t: { value: 'Please confirm your account at https://bank.example/account' },
        h: { value: phishingHtml },
      },
    },
    sent: {
      mailboxIds: { [sent]: true },
      keywords: { [KEYWORD]: true, $seen: true },
      receivedAt: at(8),
      from: [{ name: 'Alice Anderson', email: alice() }],
      to: [{ name: 'Bob Baker', email: bob() }],
      subject: 'Notes from Monday',
      textBody: [{ partId: 't', type: 'text/plain' }],
      bodyValues: {
        t: { value: 'Here are the notes from Monday. Folder switching should show this in Sent.' },
      },
    },
    archive: {
      mailboxIds: { [archive]: true },
      keywords: { [KEYWORD]: true, $seen: true },
      receivedAt: at(9),
      from: [{ name: 'Carol Chen', email: carol() }],
      to: [{ name: 'Alice Anderson', email: alice() }],
      subject: 'Archived: office move',
      textBody: [{ partId: 't', type: 'text/plain' }],
      bodyValues: { t: { value: 'The office move is done. This message lives in Archive.' } },
    },
    draft: {
      mailboxIds: { [drafts]: true },
      keywords: { [KEYWORD]: true, $draft: true, $seen: true },
      receivedAt: at(10),
      from: [{ name: 'Alice Anderson', email: alice() }],
      to: [{ name: 'Carol Chen', email: carol() }],
      subject: 'Draft: Friday agenda',
      textBody: [{ partId: 't', type: 'text/plain' }],
      bodyValues: { t: { value: 'Still writing this agenda.' } },
    },
    trash: {
      mailboxIds: { [trash]: true },
      keywords: { [KEYWORD]: true, $seen: true },
      receivedAt: at(11),
      from: [{ name: 'Bob Baker', email: bob() }],
      to: [{ name: 'Alice Anderson', email: alice() }],
      subject: 'Old invitation',
      textBody: [{ partId: 't', type: 'text/plain' }],
      bodyValues: { t: { value: 'This invitation was moved to Trash.' } },
    },
    junk: {
      mailboxIds: { [junk]: true },
      keywords: { [KEYWORD]: true },
      receivedAt: at(12),
      from: [{ name: 'Prize Desk', email: 'prize@spam.example' }],
      to: [{ name: 'Alice Anderson', email: alice() }],
      subject: 'You have won a prize',
      textBody: [{ partId: 't', type: 'text/plain' }],
      bodyValues: {
        t: { value: 'This sample junk message is here so the Junk folder is not empty.' },
      },
    },
  }

  const created = result(await jmap([CORE, MAIL], [['Email/set', { accountId, create }, '0']]))
  if (created.notCreated && Object.keys(created.notCreated).length > 0) {
    throw new Error(`seed failed: ${JSON.stringify(created.notCreated)}`)
  }
  return Object.keys(created.created ?? {}).length
}

function collectBlobIds(value, into) {
  if (Array.isArray(value)) {
    for (const item of value) collectBlobIds(item, into)
    return
  }
  if (value && typeof value === 'object') {
    if (typeof value.blobId === 'string') into.add(value.blobId)
    for (const child of Object.values(value)) collectBlobIds(child, into)
  }
}

function stripSession(session) {
  const capabilities = { ...session.capabilities }
  for (const drop of [
    'urn:ietf:params:jmap:websocket',
    'urn:ietf:params:jmap:webpush-vapid',
    'urn:ietf:params:jmap:emailpush',
    'urn:ietf:params:jmap:calendars',
    'urn:ietf:params:jmap:calendars:parse',
    'urn:ietf:params:jmap:filenode',
    'urn:ietf:params:jmap:sieve',
    'urn:ietf:params:jmap:principals',
    'urn:ietf:params:jmap:principals:availability',
    'urn:ietf:params:jmap:metadata',
    'urn:stalwart:jmap',
  ]) {
    delete capabilities[drop]
  }
  const accounts = {}
  for (const [id, account] of Object.entries(session.accounts)) {
    const accountCapabilities = { ...account.accountCapabilities }
    for (const key of Object.keys(accountCapabilities)) {
      if (!(key in capabilities) && key !== 'urn:ietf:params:jmap:mail:share') {
        delete accountCapabilities[key]
      }
    }
    delete accountCapabilities['urn:ietf:params:jmap:mail:share']
    delete accountCapabilities['urn:ietf:params:jmap:principals:owner']
    accounts[id] = { ...account, accountCapabilities }
  }
  const primaryAccounts = {}
  for (const [urn, accountId] of Object.entries(session.primaryAccounts)) {
    if (urn in capabilities) primaryAccounts[urn] = accountId
  }
  return {
    capabilities,
    accounts,
    primaryAccounts,
    username: session.username,
    apiUrl: '/jmap/',
    downloadUrl: '/jmap/download/{accountId}/{blobId}/{name}?accept={type}',
    uploadUrl: '/jmap/upload/{accountId}/',
    eventSourceUrl: '/jmap/eventsource/?types={types}&closeafter={closeafter}&ping={ping}',
    state: session.state,
  }
}

async function seedContacts(accountId) {
  const books = result(
    await jmap([CORE, CONTACTS], [['AddressBook/get', { accountId, ids: null }, '0']]),
  ).list
  const book = books.find((item) => item.isDefault) ?? books[0]
  if (!book) return
  const existing = result(
    await jmap([CORE, CONTACTS], [['ContactCard/query', { accountId, limit: 200 }, '0']]),
  ).ids
  if (existing.length > 0) {
    await jmap([CORE, CONTACTS], [['ContactCard/set', { accountId, destroy: existing }, '0']])
  }
  const created = result(
    await jmap(
      [CORE, CONTACTS],
      [
        [
          'ContactCard/set',
          {
            accountId,
            create: {
              bob: {
                addressBookIds: { [book.id]: true },
                '@type': 'Card',
                version: '1.0',
                kind: 'individual',
                name: {
                  components: [
                    { kind: 'given', value: 'Bob' },
                    { kind: 'surname', value: 'Baker' },
                  ],
                },
                emails: { e1: { address: bob() } },
              },
              carol: {
                addressBookIds: { [book.id]: true },
                '@type': 'Card',
                version: '1.0',
                kind: 'individual',
                name: {
                  components: [
                    { kind: 'given', value: 'Carol' },
                    { kind: 'surname', value: 'Chen' },
                  ],
                },
                emails: { e1: { address: carol() } },
              },
            },
          },
          '0',
        ],
      ],
    ),
  )
  if (created.notCreated && Object.keys(created.notCreated).length > 0) {
    throw new Error(`contact seed failed: ${JSON.stringify(created.notCreated)}`)
  }
}

async function main() {
  const session = await getSession()
  const accountId = session.primaryAccounts[MAIL]
  if (!accountId) throw new Error('alice has no mail account')

  const mailboxesBody = await jmap([CORE, MAIL], [['Mailbox/get', { accountId, ids: null }, '0']])
  const mailboxes = result(mailboxesBody).list
  await destroyBulkFolder(accountId, mailboxes)
  const wiped = await destroyAllMail(accountId)
  console.log(`[record-live-demo] wiped ${wiped} previous messages`)
  const seeded = await seed(accountId, mailboxes)
  await seedContacts(accountId)
  console.log(`[record-live-demo] seeded ${seeded} messages`)

  const usingMail = [CORE, MAIL, SUBMISSION, CONTACTS, VACATION, QUOTA]
  const snapshot = await jmap(usingMail, [
    ['Mailbox/get', { accountId, ids: null }, 'm'],
    [
      'Email/query',
      { accountId, sort: [{ property: 'receivedAt', isAscending: false }], limit: 500 },
      'q',
    ],
    [
      'Email/get',
      {
        accountId,
        '#ids': { resultOf: 'q', name: 'Email/query', path: '/ids' },
        fetchTextBodyValues: true,
        fetchHTMLBodyValues: true,
        fetchAllBodyValues: true,
        bodyProperties: [
          'partId',
          'blobId',
          'size',
          'name',
          'type',
          'charset',
          'disposition',
          'cid',
          'language',
          'location',
          'subParts',
        ],
      },
      'e',
    ],
    [
      'Thread/get',
      { accountId, '#ids': { resultOf: 'e', name: 'Email/get', path: '/list/*/threadId' } },
      't',
    ],
    ['Identity/get', { accountId, ids: null }, 'i'],
    ['AddressBook/get', { accountId, ids: null }, 'ab'],
    ['ContactCard/query', { accountId, limit: 200 }, 'cq'],
    [
      'ContactCard/get',
      { accountId, '#ids': { resultOf: 'cq', name: 'ContactCard/query', path: '/ids' } },
      'cg',
    ],
    ['VacationResponse/get', { accountId, ids: null }, 'v'],
    ['Quota/get', { accountId, ids: null }, 'qt'],
  ])

  const emails = result(snapshot, 2).list
  const blobIds = new Set()
  collectBlobIds(emails, blobIds)
  const blobs = {}
  for (const blobId of blobIds) {
    const bytes = await downloadBlob(accountId, blobId, 'blob', 'application/octet-stream')
    blobs[blobId] = {
      type: 'application/octet-stream',
      base64: bytes.toString('base64'),
    }
  }
  // Prefer the attachment's own type when we know it.
  for (const email of emails) {
    for (const part of email.attachments ?? []) {
      if (part.blobId && blobs[part.blobId] && part.type) blobs[part.blobId].type = part.type
    }
  }

  const fixture = {
    recordedAt: new Date().toISOString(),
    source: 'Stalwart test fixture (e2e/stalwart), alice@waxwing.test',
    session: stripSession(await getSession()),
    accountId,
    mailboxes: result(snapshot, 0),
    emails: result(snapshot, 2),
    threads: result(snapshot, 3),
    identities: result(snapshot, 4),
    addressBooks: result(snapshot, 5),
    contactCards: result(snapshot, 7),
    vacation: result(snapshot, 8),
    quota: result(snapshot, 9),
    blobs,
  }

  writeFileSync(OUT, `${JSON.stringify(fixture, null, 2)}\n`)
  console.log(
    `[record-live-demo] wrote ${OUT} (${emails.length} emails, ${Object.keys(blobs).length} blobs)`,
  )
}

main().catch((error) => {
  console.error(`[record-live-demo] ${error.stack ?? error.message}`)
  process.exit(1)
})
