import { describe, expect, it } from 'vitest'
import type { DraftRow, EmailRow, SerializedDraft } from '../sync'
import { cleanOutgoingHtml } from './clean-html'
import type { DraftWindow } from './composer-store'
import {
  composerBodyFromServer,
  deserializeDraft,
  isEmptyDraft,
  serializeDraft,
  toDraftInit,
  toEmailCreate,
} from './draft-email'
import { htmlToPlainText, plainTextToHtml } from './html-to-text'
import { DEFAULT_SEND_OPTIONS } from './send-options'
import { applySignature, SIGNATURE_ATTR } from './signature'

function draftWindow(over: Partial<DraftWindow> = {}): DraftWindow {
  return {
    id: 'local-1',
    mode: 'docked',
    to: [],
    cc: [],
    bcc: [],
    replyTo: [],
    subject: '',
    body: '',
    plainText: false,
    inReplyTo: null,
    references: null,
    fromIdentityHint: undefined,
    fromIdentityId: undefined,
    attachments: [],
    sourceEmailId: undefined,
    sourceFlag: undefined,
    sendOptions: DEFAULT_SEND_OPTIONS,
    dirty: false,
    preserveOpenedContent: false,
    preserveOpenedFrom: false,
    bodyIncomplete: false,
    createdAt: 0,
    ...over,
  }
}

function draftRow(content: SerializedDraft, over: Partial<DraftRow> = {}): DraftRow {
  return {
    accountId: 'a',
    localId: 'local-1',
    serverEmailId: null,
    status: 'pending',
    content,
    createdAt: 0,
    updatedAt: 0,
    lastError: null,
    ...over,
  }
}

describe('serializeDraft / deserializeDraft', () => {
  it('round-trips every persisted field and reopens under the same localId', () => {
    const draft = draftWindow({
      to: [{ name: 'A', email: 'a@x.test' }],
      cc: [{ name: null, email: 'c@x.test' }],
      bcc: [{ name: 'B', email: 'b@x.test' }],
      subject: 'Hello',
      body: '<p>hi</p>',
      inReplyTo: ['<m1>'],
      references: ['<m0>', '<m1>'],
      fromIdentityId: 'id-7',
      fromIdentityHint: 'me@x.test',
      attachments: [{ blobId: 'b1', name: 'a.pdf', type: 'application/pdf', size: 3, cid: null }],
    })
    const serialized = serializeDraft(draft)
    const init = deserializeDraft(draftRow(serialized, { localId: 'local-9' }))

    expect(init.id).toBe('local-9')
    expect(init.to).toEqual(draft.to)
    expect(init.cc).toEqual(draft.cc)
    expect(init.bcc).toEqual(draft.bcc) // bcc survives the local round-trip (not on the envelope)
    expect(init.subject).toBe('Hello')
    expect(init.body).toBe('<p>hi</p>')
    expect(init.inReplyTo).toEqual(['<m1>'])
    expect(init.references).toEqual(['<m0>', '<m1>'])
    expect(init.fromIdentityId).toBe('id-7')
    expect(init.fromIdentityHint).toBe('me@x.test')
    expect(init.attachments).toEqual(draft.attachments)
  })

  it('round-trips plain-text-only, and reads a row written before the flag existed as rich', () => {
    const serialized = serializeDraft(draftWindow({ plainText: true }))
    expect(deserializeDraft(draftRow(serialized)).plainText).toBe(true)
    const { plainText: _dropped, ...legacy } = serialized
    expect(deserializeDraft(draftRow(legacy)).plainText).toBe(false)
  })

  it('maps an unset From identity to null on serialize and back to undefined on deserialize', () => {
    const serialized = serializeDraft(draftWindow())
    expect(serialized.fromIdentityId).toBeNull()
    expect(serialized.fromIdentityHint).toBeNull()
    const init = deserializeDraft(draftRow(serialized))
    expect(init.fromIdentityId).toBeUndefined()
    expect(init.fromIdentityHint).toBeUndefined()
  })
})

describe('isEmptyDraft', () => {
  it('is empty with no recipients, blank subject and no body text', () => {
    expect(isEmptyDraft(draftWindow())).toBe(true)
    expect(isEmptyDraft(draftWindow({ body: '<p><br></p>' }))).toBe(true)
    expect(isEmptyDraft(draftWindow({ subject: '   ' }))).toBe(true)
  })

  it('is non-empty when any recipient, the subject or the body carries content', () => {
    expect(isEmptyDraft(draftWindow({ to: [{ name: null, email: 'a@x.test' }] }))).toBe(false)
    expect(isEmptyDraft(draftWindow({ bcc: [{ name: null, email: 'b@x.test' }] }))).toBe(false)
    expect(isEmptyDraft(draftWindow({ subject: 'Hi' }))).toBe(false)
    expect(isEmptyDraft(draftWindow({ body: '<p>text</p>' }))).toBe(false)
  })

  /**
   * R-12: with a signature configured, every new draft has body text the moment the identities
   * load — so "New message" + close filed a signature-only draft in Drafts, and Discard asked for
   * a confirmation about a window nobody had typed in.
   */
  it('does not count the seeded signature as content', () => {
    const seeded = applySignature('', '<div>-- <br>Heiko</div>')
    expect(seeded).toContain(SIGNATURE_ATTR)
    expect(isEmptyDraft(draftWindow({ body: seeded }))).toBe(true)
    // …but text BESIDE the signature is content, and so is an edited signature body.
    expect(isEmptyDraft(draftWindow({ body: `<p>hello</p>${seeded}` }))).toBe(false)
  })

  /** R-15(b): a finished 20 MB upload was "empty" — close saved nothing, Discard did not ask. */
  it('counts an attachment as content', () => {
    const withFile = draftWindow({
      attachments: [{ blobId: 'b1', name: 'a.pdf', type: 'application/pdf', size: 20, cid: null }],
    })
    expect(isEmptyDraft(withFile)).toBe(false)
    expect(isEmptyDraft(serializeDraft(withFile))).toBe(false)
  })

  it('accepts a SerializedDraft too', () => {
    expect(isEmptyDraft(serializeDraft(draftWindow()))).toBe(true)
    expect(isEmptyDraft(serializeDraft(draftWindow({ subject: 'Hi' })))).toBe(false)
  })
})

describe('toEmailCreate', () => {
  const draft = serializeDraft(
    draftWindow({
      to: [{ name: 'A', email: 'a@x.test' }],
      cc: [{ name: null, email: 'c@x.test' }],
      bcc: [{ name: null, email: 'b@x.test' }],
      subject: 'Hello',
      body: '<p>hi</p><script>alert(1)</script>',
      inReplyTo: ['<m1>'],
      references: ['<m0>'],
    }),
  )

  it('targets the Drafts mailbox with the $draft/$seen keywords', () => {
    const email = toEmailCreate({ draft, draftsMailboxId: 'mb-drafts', from: null })
    expect(email.mailboxIds).toEqual({ 'mb-drafts': true })
    expect(email.keywords).toEqual({ $draft: true, $seen: true })
    expect(email.from).toBeNull()
  })

  it('carries the From identity address when resolved', () => {
    const from = { name: 'Me', email: 'me@x.test' }
    const email = toEmailCreate({ draft, draftsMailboxId: 'mb-drafts', from })
    expect(email.from).toEqual([from])
  })

  it('sanitizes the outgoing body and mirrors the recipients/threading', () => {
    const email = toEmailCreate({ draft, draftsMailboxId: 'mb-drafts', from: null })
    expect(email.htmlBody).toEqual([{ partId: 'html', type: 'text/html' }])
    expect(email.bodyValues?.html?.value).toBe(cleanOutgoingHtml(draft.body))
    expect(email.to).toEqual(draft.to)
    expect(email.cc).toEqual(draft.cc)
    expect(email.bcc).toEqual(draft.bcc)
    expect(email.inReplyTo).toEqual(['<m1>'])
    expect(email.references).toEqual(['<m0>'])
  })

  it('emits a multipart/alternative with a text/plain part derived from the html (M2.8)', () => {
    const email = toEmailCreate({ draft, draftsMailboxId: 'mb-drafts', from: null })
    expect(email.textBody).toEqual([{ partId: 'text', type: 'text/plain' }])
    expect(email.bodyValues?.text?.value).toBe(htmlToPlainText(cleanOutgoingHtml(draft.body)))
  })

  /**
   * FR-CMP-01 promises "plain-text-only", and the toggle used to deliver a plain-text SURFACE over a
   * message that still went out as multipart/alternative with the html part attached (R-02).
   */
  it('sends the text part ALONE for a plain-text-only draft', () => {
    const plain = serializeDraft(draftWindow({ body: '<div>hi there</div>', plainText: true }))
    const email = toEmailCreate({ draft: plain, draftsMailboxId: 'mb-drafts', from: null })
    expect(email.textBody).toEqual([{ partId: 'text', type: 'text/plain' }])
    expect(email.htmlBody).toBeUndefined()
    expect(email.bodyValues?.html).toBeUndefined()
    expect(email.bodyValues?.text?.value).toBe('hi there')
  })

  /**
   * N-03. A plain-text-only message's `text/plain` part is not a DERIVED alternative — it is what
   * the person typed, stored as html because the body field is html in both modes. Normalizing it
   * on the way out sent their indentation and blank lines to nobody.
   */
  it('keeps the typed indentation and blank lines of a plain-text-only draft', () => {
    const typed = 'def foo():\n    return 1\n\nGruß'
    const plain = serializeDraft(draftWindow({ body: plainTextToHtml(typed), plainText: true }))
    const email = toEmailCreate({ draft: plain, draftsMailboxId: 'mb-drafts', from: null })
    expect(email.bodyValues?.text?.value).toBe(typed)
  })

  it('still normalizes the derived text part of a RICH draft — the counter-test', () => {
    const rich = serializeDraft(draftWindow({ body: '<p>a\n   b</p>', plainText: false }))
    const email = toEmailCreate({ draft: rich, draftsMailboxId: 'mb-drafts', from: null })
    expect(email.bodyValues?.text?.value).toBe('a b')
  })

  it('demotes an inline image to an ordinary attachment when there is no html to reference it', () => {
    const plain = serializeDraft(
      draftWindow({
        body: '<p><img src="cid:inline-1"></p>',
        plainText: true,
        attachments: [
          { blobId: 'b2', name: 'img.png', type: 'image/png', size: 20, cid: 'inline-1' },
        ],
      }),
    )
    const email = toEmailCreate({ draft: plain, draftsMailboxId: 'mb', from: null })
    expect(email.attachments).toEqual([
      { blobId: 'b2', type: 'image/png', name: 'img.png', size: 20, disposition: 'attachment' },
    ])
  })
})

describe('toEmailCreate — attachments (M2.7)', () => {
  it('maps regular attachments + referenced inline images, pruning an orphaned inline', () => {
    const draft = serializeDraft(
      draftWindow({
        body: '<p><img src="cid:inline-1"></p>',
        attachments: [
          { blobId: 'b1', name: 'a.pdf', type: 'application/pdf', size: 10, cid: null },
          { blobId: 'b2', name: 'img.png', type: 'image/png', size: 20, cid: 'inline-1' },
          { blobId: 'b3', name: 'gone.png', type: 'image/png', size: 5, cid: 'orphan' },
        ],
      }),
    )
    const email = toEmailCreate({ draft, draftsMailboxId: 'mb', from: null })
    expect(email.attachments).toEqual([
      { blobId: 'b1', type: 'application/pdf', name: 'a.pdf', size: 10, disposition: 'attachment' },
      {
        blobId: 'b2',
        type: 'image/png',
        name: 'img.png',
        size: 20,
        cid: 'inline-1',
        disposition: 'inline',
      },
    ])
  })

  it('omits the attachments key when there are none', () => {
    const email = toEmailCreate({
      draft: serializeDraft(draftWindow()),
      draftsMailboxId: 'mb',
      from: null,
    })
    expect(email.attachments).toBeUndefined()
  })

  it('strips a body cid: reference with no backing attachment (upload in flight / errored)', () => {
    const draft = serializeDraft(
      draftWindow({ body: '<p><img src="cid:pending-1">text</p>', attachments: [] }),
    )
    const email = toEmailCreate({ draft, draftsMailboxId: 'mb', from: null })
    expect(email.bodyValues?.html?.value).toBe('<p>text</p>') // dangling inline img removed
    expect(email.attachments).toBeUndefined()
  })
})

describe('toDraftInit', () => {
  it('seeds an init from a synced envelope + fetched body (no bcc on the envelope)', () => {
    const email = {
      to: [{ name: 'A', email: 'a@x.test' }],
      cc: [{ name: null, email: 'c@x.test' }],
      subject: 'Re: Hi',
      inReplyTo: ['<m1>'],
      references: ['<m0>'],
    } as unknown as EmailRow
    const init = toDraftInit(email, '<p>body</p>')
    expect(init.to).toEqual(email.to)
    expect(init.cc).toEqual(email.cc)
    expect(init.subject).toBe('Re: Hi')
    expect(init.body).toBe('<p>body</p>')
    expect(init.inReplyTo).toEqual(['<m1>'])
    expect(init.references).toEqual(['<m0>'])
    expect(init.bcc).toEqual([])
    expect(init.preserveOpenedContent).toBe(true)
  })

  it('keeps bcc, attachments and the original From when those extras are supplied', () => {
    const email = {
      from: [{ name: 'Bot', email: 'bot@x.test' }],
      to: [{ name: 'A', email: 'a@x.test' }],
      cc: [],
      subject: 'Hi',
      inReplyTo: null,
      references: null,
    } as unknown as EmailRow
    const init = toDraftInit(email, '<div>plain</div>', {
      bcc: [{ name: null, email: 'bcc@x.test' }],
      attachments: [{ blobId: 'b1', name: 'a.pdf', type: 'application/pdf', size: 3, cid: null }],
      fromIdentityId: 'id-bot',
      plainText: true,
    })
    expect(init.bcc).toEqual([{ name: null, email: 'bcc@x.test' }])
    expect(init.attachments).toHaveLength(1)
    expect(init.fromIdentityHint).toBe('bot@x.test')
    expect(init.fromIdentityId).toBe('id-bot')
    expect(init.plainText).toBe(true)
  })
})

describe('composerBodyFromServer', () => {
  const textPart = {
    partId: '0',
    blobId: 'B',
    type: 'text/plain',
    size: 30,
    name: null,
    disposition: null,
    cid: null,
    charset: 'utf-8',
    headers: [],
    language: null,
    location: null,
    subParts: null,
  }
  const textBody = {
    textBody: [textPart],
    htmlBody: [textPart],
    attachments: [],
    bodyStructure: textPart,
  }

  it('converts a text/plain-only body into editor HTML and marks it complete', () => {
    const seeded = composerBodyFromServer({
      ...textBody,
      bodyValues: {
        '0': { value: 'Hallo Herr Drewer\nZeile 2', isEncodingProblem: false, isTruncated: false },
      },
    })
    expect(seeded.plainText).toBe(true)
    expect(seeded.complete).toBe(true)
    expect(seeded.body).toContain('Hallo Herr Drewer')
    expect(seeded.body).toContain('Zeile 2')
  })

  it('treats a missing or truncated body as incomplete', () => {
    expect(composerBodyFromServer(undefined).complete).toBe(false)
    expect(
      composerBodyFromServer({
        ...textBody,
        bodyValues: {
          '0': { value: 'cut', isEncodingProblem: false, isTruncated: true },
        },
      }).complete,
    ).toBe(false)
  })
})
