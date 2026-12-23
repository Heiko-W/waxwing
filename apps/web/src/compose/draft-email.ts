/**
 * Pure draft (de)serialization + JMAP mapping (M2.6, FR-CMP-03). Bridges the in-memory composer
 * `DraftWindow` ↔ the persisted `SerializedDraft`/`DraftRow`, decides whether a draft is empty
 * (never persisted/synced), and builds the `Email/set` create body for the Drafts mailbox. No React,
 * no network — fully unit-tested.
 */

import type { EmailAddress, EmailBodyPart, EmailCreate, Id } from '@waxwing/jmap'
import type { RenderableBody } from '../mail/message-body'
import { pickHtmlBody, pickTextBody } from '../mail/message-body'
import type { DraftRow, EmailBodyRow, EmailRow, SerializedDraft } from '../sync'
import { cleanOutgoingHtml } from './clean-html'
import type { DraftWindow, OpenDraftInit } from './composer-store'
import { htmlToPlainText, plainTextToHtml } from './html-to-text'
import { referencedCids, removeInlineImage } from './inline-images'
import { forwardAttachments } from './reply'
import { DEFAULT_SEND_OPTIONS, priorityHeaders, type SendOptions } from './send-options'
import { bodyWithoutSignature } from './signature'

/** The persistable subset of a live draft (UI-only mode/dirty/focus excluded). */
export function serializeDraft(draft: DraftWindow): SerializedDraft {
  return {
    to: draft.to,
    cc: draft.cc,
    bcc: draft.bcc,
    replyTo: draft.replyTo,
    subject: draft.subject,
    body: draft.body,
    plainText: draft.plainText,
    inReplyTo: draft.inReplyTo,
    references: draft.references,
    fromIdentityId: draft.fromIdentityId ?? null,
    fromIdentityHint: draft.fromIdentityHint ?? null,
    attachments: draft.attachments,
    sourceEmailId: draft.sourceEmailId ?? null,
    sourceFlag: draft.sourceFlag ?? null,
    sendOptions: draft.sendOptions,
  }
}

/** A stored draft's options, defaulted — a row written before M-7/M-11 simply has none. */
export function draftSendOptions(draft: Pick<SerializedDraft, 'sendOptions'>): SendOptions {
  return draft.sendOptions ?? DEFAULT_SEND_OPTIONS
}

/** A persisted draft → an `openDraft` init that reopens it under the SAME localId. */
export function deserializeDraft(row: DraftRow): OpenDraftInit {
  const content = row.content
  return {
    id: row.localId,
    to: content.to,
    cc: content.cc,
    bcc: content.bcc,
    replyTo: content.replyTo ?? [],
    subject: content.subject,
    body: content.body,
    plainText: content.plainText ?? false,
    inReplyTo: content.inReplyTo,
    references: content.references,
    fromIdentityId: content.fromIdentityId ?? undefined,
    fromIdentityHint: content.fromIdentityHint ?? undefined,
    attachments: content.attachments,
    sourceEmailId: content.sourceEmailId ?? undefined,
    sourceFlag: content.sourceFlag ?? undefined,
    sendOptions: draftSendOptions(content),
    preserveOpenedContent: row.preserveOpenedContent === true,
    preserveOpenedFrom: row.preserveOpenedFrom === true,
    bodyIncomplete: row.bodyIncomplete === true,
  }
}

/**
 * A draft worth neither persisting nor syncing: no recipients, blank subject, no attachment, and
 * nothing in the body that the WRITER put there.
 *
 * Two things this deliberately does NOT count as content:
 *  - the seeded SIGNATURE. It is inserted into every new draft as soon as the identities load, so
 *    with one configured, "New message" + close (or just waiting out the 3 s autosave) filed a
 *    signature-only draft in the Drafts folder, visible on every other client, and Discard asked
 *    for a confirmation about a window nobody had typed in.
 *  - nothing else. `dirty === false` was the other candidate for the same job and is WRONG here:
 *    it is also false for a draft REOPENED from the Drafts folder, and this predicate now decides
 *    whether a stored draft gets deleted (see `flushDraft`) — so open-and-close would have
 *    destroyed a real message.
 *
 * An ATTACHMENT is content, and its absence from the list was its own defect: a draft whose only
 * content was a finished 20 MB upload read as empty, so closing the window saved nothing and
 * Discard threw it away without asking.
 */
export function isEmptyDraft(draft: DraftWindow | SerializedDraft): boolean {
  const noRecipients = draft.to.length === 0 && draft.cc.length === 0 && draft.bcc.length === 0
  const blankSubject = draft.subject.trim() === ''
  const noAttachments = draft.attachments.length === 0
  const blankBody = htmlToPlainText(bodyWithoutSignature(draft.body)).trim() === ''
  return noRecipients && blankSubject && noAttachments && blankBody
}

/** Deep-ish equality for the small structured fields; the big strings are compared directly. */
const sameShape = (a: unknown, b: unknown): boolean =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/**
 * Do two persisted drafts say the same thing? Used to skip a server save that would change nothing.
 *
 * A draft save is create-new + destroy-old, so an autosave with identical content is not a cheap
 * no-op on the server: it mints a NEW Email id for the same text. Every store mutation used to arm
 * the autosave — minimizing, restoring and going full-screen among them — and each one spent a
 * round trip and a fresh server id on a message that had not changed.
 */
export function sameDraftContent(a: SerializedDraft, b: SerializedDraft): boolean {
  return (
    a.subject === b.subject &&
    a.body === b.body &&
    (a.plainText ?? false) === (b.plainText ?? false) &&
    a.fromIdentityId === b.fromIdentityId &&
    a.sourceEmailId === b.sourceEmailId &&
    a.sourceFlag === b.sourceFlag &&
    sameShape(a.to, b.to) &&
    sameShape(a.cc, b.cc) &&
    sameShape(a.bcc, b.bcc) &&
    sameShape(a.replyTo, b.replyTo) &&
    sameShape(a.inReplyTo, b.inReplyTo) &&
    sameShape(a.references, b.references) &&
    sameShape(a.attachments, b.attachments) &&
    sameShape(draftSendOptions(a), draftSendOptions(b))
  )
}

/**
 * The Drafts-mailbox `Email/set` create body. Emits a `multipart/alternative`: a `text/plain` part
 * derived from the html via {@link htmlToPlainText} (better deliverability + text-only clients) plus
 * the `text/html` part. Attachments map to `attachments[]` parts: `cid === null` → a regular
 * `disposition:"attachment"` part; `cid !== null` → an `disposition:"inline"` part the html body
 * references via `cid:` — but ONLY if that cid is still referenced (an inline image whose `<img>`
 * was deleted is pruned).
 *
 * `draft.plainText` (FR-CMP-01) emits the `text/plain` part ALONE — that is what "plain-text-only"
 * means, and shipping the html alongside it made the toggle a change of typing surface and nothing
 * more. An inline image then travels as an ordinary attachment: without an html body there is
 * nothing that could reference its `cid`, and an unreferenced `disposition:"inline"` part is a part
 * most readers simply hide.
 */
export function toEmailCreate(input: {
  draft: SerializedDraft
  draftsMailboxId: Id
  from: EmailAddress | null
}): EmailCreate {
  const { draft } = input
  const inlineCids = new Set<string>()
  for (const a of draft.attachments) if (a.cid !== null) inlineCids.add(a.cid)
  // Strip any inline `<img src="cid:…">` with no backing (completed) attachment — an upload still in
  // flight or errored — so the emitted html never references a cid that has no inline part.
  let cleaned = cleanOutgoingHtml(draft.body)
  for (const cid of referencedCids(cleaned)) {
    if (!inlineCids.has(cid)) cleaned = removeInlineImage(cleaned, cid)
  }
  const referenced = referencedCids(cleaned)
  const plainOnly = draft.plainText === true
  const parts: Partial<EmailBodyPart>[] = []
  for (const a of draft.attachments) {
    if (a.cid === null || plainOnly) {
      parts.push({
        blobId: a.blobId,
        type: a.type,
        name: a.name,
        size: a.size,
        disposition: 'attachment',
      })
    } else if (referenced.has(a.cid)) {
      parts.push({
        blobId: a.blobId,
        type: a.type,
        name: a.name,
        size: a.size,
        cid: a.cid,
        disposition: 'inline',
      })
    }
  }
  const email: EmailCreate = {
    mailboxIds: { [input.draftsMailboxId]: true },
    keywords: { $draft: true, $seen: true },
    subject: draft.subject,
    from: input.from !== null ? [input.from] : null,
    to: draft.to,
    cc: draft.cc,
    bcc: draft.bcc,
    inReplyTo: draft.inReplyTo,
    references: draft.references,
    // Priority rides on the MESSAGE, so it is written here — into the Drafts copy as well as the
    // sent one. A draft saved as urgent still reads as urgent when it is reopened tomorrow.
    ...priorityHeaders(draftSendOptions(draft).priority),
    textBody: [{ partId: 'text', type: 'text/plain' }],
    ...(plainOnly ? {} : { htmlBody: [{ partId: 'html', type: 'text/html' }] }),
    bodyValues: {
      // `plainOnly` converts with `keepTypedWhitespace`: this part is not a DERIVED alternative
      // then, it is the message the person typed, so its indentation and blank lines must survive
      // the round trip through the stored html (N-03). A rich message's text part is derived and
      // normalizes, as HTML rendering does.
      text: {
        value: htmlToPlainText(cleaned, { keepTypedWhitespace: plainOnly }),
        isEncodingProblem: false,
        isTruncated: false,
      },
      ...(plainOnly
        ? {}
        : { html: { value: cleaned, isEncodingProblem: false, isTruncated: false } }),
    },
  }
  if (draft.replyTo !== undefined && draft.replyTo.length > 0) email.replyTo = draft.replyTo
  if (parts.length > 0) email.attachments = parts
  return email
}

/**
 * Whether every declared body part arrived intact. A missing `bodyValues` entry or `isTruncated`
 * means the composer does not hold the message the server has — saving that view would destroy it.
 */
export function isServerBodyComplete(
  body: Pick<RenderableBody, 'htmlBody' | 'textBody' | 'bodyValues'> | undefined,
): boolean {
  if (body === undefined) return false
  for (const part of [...body.htmlBody, ...body.textBody]) {
    if (part.partId === null) continue
    const value = body.bodyValues[part.partId]
    if (value === undefined || value.isTruncated) return false
  }
  return true
}

/**
 * The HTML the composer edits, plus whether the original was plain text only.
 *
 * JMAP lists a text-only part in BOTH `htmlBody` and `textBody`; {@link pickHtmlBody} therefore
 * decides "has HTML" from a genuine `text/html` part. With none, the plain text is escaped into
 * the editor's HTML representation ({@link plainTextToHtml}) so line breaks and typed spaces survive.
 */
export function composerBodyFromServer(body: RenderableBody | undefined): {
  readonly body: string
  readonly plainText: boolean
  readonly complete: boolean
} {
  const complete = isServerBodyComplete(body)
  if (body === undefined) return { body: '', plainText: false, complete: false }
  const htmlParts = pickHtmlBody(body)
  if (htmlParts !== null) {
    return { body: htmlParts.map((part) => part.value).join(''), plainText: false, complete }
  }
  return { body: plainTextToHtml(pickTextBody(body)), plainText: true, complete }
}

/** Extra fields {@link toDraftInit} needs from the fetched body and the account identities. */
export interface DraftInitExtras {
  readonly bcc?: EmailRow['to']
  readonly attachments?: OpenDraftInit['attachments']
  readonly fromIdentityHint?: string | undefined
  readonly fromIdentityId?: string | undefined
  readonly plainText?: boolean | undefined
  readonly preserveOpenedFrom?: boolean | undefined
  readonly bodyIncomplete?: boolean | undefined
}

/**
 * A synced Drafts envelope + its fetched body → an `openDraft` init.
 *
 * `bcc` lives on the body fetch (M3.9), not on the list envelope. Attachments are blob references
 * from the same body row. The original `From` becomes the identity hint so the composer keeps the
 * sender the other client chose.
 */
export function toDraftInit(
  email: EmailRow,
  bodyHtml: string,
  extras: DraftInitExtras = {},
): OpenDraftInit {
  const fromEmail = email.from?.[0]?.email
  return {
    to: email.to ?? [],
    cc: email.cc ?? [],
    bcc: extras.bcc ?? [],
    // A Reply-To on a stored draft IS the writer's earlier choice; the envelope profile already
    // fetches it, so reopening from the Drafts folder no longer silently drops it.
    replyTo: email.replyTo ?? [],
    subject: email.subject ?? '',
    body: bodyHtml,
    plainText: extras.plainText ?? false,
    inReplyTo: email.inReplyTo,
    references: email.references,
    fromIdentityHint: extras.fromIdentityHint ?? fromEmail,
    fromIdentityId: extras.fromIdentityId,
    attachments: extras.attachments ?? [],
    preserveOpenedContent: true,
    preserveOpenedFrom: extras.preserveOpenedFrom === true,
    bodyIncomplete: extras.bodyIncomplete === true,
  }
}

/** Blob-referenced attachments from a fetched body, same mapping forwarding already uses. */
export function draftAttachmentsFromBody(
  body: Pick<EmailBodyRow, 'attachments'> | undefined,
): NonNullable<OpenDraftInit['attachments']> {
  return body === undefined ? [] : forwardAttachments(body)
}
