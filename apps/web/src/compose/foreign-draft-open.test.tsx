/**
 * Opening a draft this client did not create (another device, a bot, a cleared replica).
 *
 * The reported loss, 2026-12-23: a text/plain draft was complete in Apple Mail, empty after Waxwing
 * opened it, and empty on the server after Waxwing quit. The opener read only a genuine HTML part,
 * `toDraftInit` dropped attachments/Bcc/From, FromField then counted as a content change, and
 * autosave replaced the original.
 */

import { render, renderHook, waitFor } from '@testing-library/react'
import type { ComponentProps, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionContext } from '../app/session/context'
import { putEmails, putIdentities, putMailboxes, ReplicaProvider } from '../sync'
import { setActiveEngine } from '../sync/engine'
import { email, freshDb, mailbox } from '../sync/test-utils'
import { useComposerStore } from './composer-store'
import { FromField } from './FromField'
import { htmlToPlainText } from './html-to-text'
import { SIGNATURE_ATTR } from './signature'
import { useDraftAutosave } from './use-draft-autosave'
import { useDraftOpener } from './use-draft-opener'
import { useDraftSync } from './use-draft-sync'

const TEXT = 'Hallo Herr Drewer, WICHTIGER TEXT'

function Host() {
  useDraftAutosave()
  const drafts = useComposerStore((s) => s.drafts)
  return (
    <>
      {[...drafts.values()].map((d) => (
        <FromField key={d.id} draft={d} />
      ))}
    </>
  )
}

let db: ReturnType<typeof freshDb>

beforeEach(async () => {
  db = freshDb()
  useComposerStore.setState({ drafts: new Map(), focusedId: undefined, uploads: new Map() })
  await putMailboxes(db, 'a', [mailbox('mb-d', { role: 'drafts' })])
  await putIdentities(db, 'a', [
    {
      id: 'id-heiko',
      name: 'Heiko',
      email: 'heiko@example.org',
      htmlSignature: '<p>SIGNATUR Heiko</p>',
      textSignature: '',
      replyTo: null,
      bcc: null,
      mayDelete: true,
    },
    {
      id: 'id-bot',
      name: 'Bot',
      email: 'bot@example.org',
      htmlSignature: '<p>SIGNATUR Bot</p>',
      textSignature: '',
      replyTo: null,
      bcc: null,
      mayDelete: true,
    },
  ])
  await putEmails(db, 'a', [
    email('bot-1', {
      subject: 'offene Posten',
      keywords: { $draft: true },
      from: [{ name: 'Bot', email: 'bot@example.org' }],
      to: [{ name: 'D', email: 'd@example.org' }],
      mailboxIds: { 'mb-d': true },
    }),
  ])
})

afterEach(async () => {
  setActiveEngine(null)
  useComposerStore.setState({ drafts: new Map(), focusedId: undefined, uploads: new Map() })
  await db.delete()
})

function sessionWrapper() {
  const session = {
    connected: { accountId: 'a', jmapSession: { accounts: { a: {} } } },
  } as unknown as ComponentProps<typeof SessionContext.Provider>['value']
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <SessionContext.Provider value={session}>
        <ReplicaProvider accountId="a" db={db}>
          {children}
        </ReplicaProvider>
      </SessionContext.Provider>
    )
  }
}

const textPart = {
  partId: '0',
  blobId: 'B',
  type: 'text/plain',
  size: 30,
  name: null,
  disposition: null,
  cid: null,
  charset: 'utf-8',
}

const attachmentPart = {
  partId: 'att',
  blobId: 'blob-att',
  type: 'application/pdf',
  size: 12,
  name: 'note.pdf',
  disposition: 'attachment',
  cid: null,
  charset: null,
}

function engineWithBody(
  dispatch: ReturnType<typeof vi.fn<(...args: unknown[]) => Promise<void>>>,
  body: 'complete' | 'truncated' | 'missing' | 'throws',
  withAttachment = false,
) {
  const fetchBody = vi.fn(async () => {
    if (body === 'throws') throw new Error('network')
    if (body === 'missing') return null
    await db.emailBodies.put({
      accountId: 'a',
      id: 'bot-1',
      textBody: [textPart],
      htmlBody: [textPart],
      attachments: withAttachment ? [attachmentPart] : [],
      bodyStructure: textPart,
      bodyValues: {
        '0': {
          value: TEXT,
          isEncodingProblem: false,
          isTruncated: body === 'truncated',
        },
      },
      hasAttachment: withAttachment,
      bcc: [{ name: 'Secret', email: 'bcc@example.org' }],
      authResults: [],
      fetchedAt: 1,
      lastAccessedAt: 1,
      bytes: 1,
      ablob: [],
    } as never)
    return null
  })
  setActiveEngine({ dispatch, fetchBody } as never)
  return fetchBody
}

async function openForeignDraft() {
  const wrapper = sessionWrapper()
  render(<Host />, { wrapper })
  const { result } = renderHook(() => ({ opener: useDraftOpener(), sync: useDraftSync() }), {
    wrapper,
  })
  await result.current.opener.open('bot-1')
  await waitFor(() => expect(useComposerStore.getState().drafts.size).toBe(1))
  const draft = [...useComposerStore.getState().drafts.values()][0]
  if (draft === undefined) throw new Error('draft did not open')
  await waitFor(() =>
    expect(useComposerStore.getState().drafts.get(draft.id)?.fromIdentityId).toBeDefined(),
  )
  return { draftId: draft.id, sync: result.current.sync }
}

describe('opening a foreign draft', () => {
  it('keeps a text/plain-only body in the editor', async () => {
    const dispatch = vi.fn(async (..._args: unknown[]) => {})
    engineWithBody(dispatch, 'complete')
    const { draftId } = await openForeignDraft()

    const draft = useComposerStore.getState().drafts.get(draftId)
    expect(htmlToPlainText(draft?.body ?? '')).toContain(TEXT)
    expect(draft?.plainText).toBe(true)
    expect(draft?.body).not.toContain(SIGNATURE_ATTR)
  })

  it('keeps attachments, Bcc and the original sender', async () => {
    const dispatch = vi.fn(async (..._args: unknown[]) => {})
    engineWithBody(dispatch, 'complete', true)
    const { draftId } = await openForeignDraft()

    const draft = useComposerStore.getState().drafts.get(draftId)
    expect(draft?.bcc).toEqual([{ name: 'Secret', email: 'bcc@example.org' }])
    expect(draft?.attachments).toEqual([
      {
        blobId: 'blob-att',
        name: 'note.pdf',
        type: 'application/pdf',
        size: 12,
        cid: null,
      },
    ])
    expect(draft?.fromIdentityId).toBe('id-bot')
    expect(draft?.fromIdentityHint).toBe('bot@example.org')
  })

  it('writes nothing to the server when the draft is only opened', async () => {
    const dispatch = vi.fn(async (..._args: unknown[]) => {})
    engineWithBody(dispatch, 'complete', true)
    const { draftId, sync } = await openForeignDraft()

    await sync.flush(draftId)
    await sync.close(draftId)
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))

    expect(dispatch).not.toHaveBeenCalled()
    expect((await db.drafts.where('accountId').equals('a').first())?.status).toBe('synced')
  })

  it('does not overwrite the server draft when the body could not be loaded in full', async () => {
    const dispatch = vi.fn(async (..._args: unknown[]) => {})
    engineWithBody(dispatch, 'truncated')
    const { draftId, sync } = await openForeignDraft()

    expect(useComposerStore.getState().drafts.get(draftId)?.bodyIncomplete).toBe(true)
    useComposerStore.getState().updateBody(draftId, '<div>user typed over a stub</div>')
    await sync.flush(draftId)
    await sync.close(draftId)

    expect(dispatch).not.toHaveBeenCalled()
  })

  it('does not destroy the server draft when the body fetch fails and the window looks empty', async () => {
    const dispatch = vi.fn(async (..._args: unknown[]) => {})
    engineWithBody(dispatch, 'throws')
    const { draftId, sync } = await openForeignDraft()

    expect(useComposerStore.getState().drafts.get(draftId)?.bodyIncomplete).toBe(true)
    await sync.close(draftId)

    expect(dispatch).not.toHaveBeenCalled()
    expect(await db.emails.get(['a', 'bot-1'])).toBeDefined()
  })

  it('still saves a real user edit', async () => {
    const dispatch = vi.fn(async (..._args: unknown[]) => {})
    engineWithBody(dispatch, 'complete')
    const { draftId, sync } = await openForeignDraft()

    useComposerStore.getState().updateBody(draftId, '<div>changed by the user</div>')
    await sync.flush(draftId)

    expect(dispatch).toHaveBeenCalled()
    const intent = dispatch.mock.calls[0]?.[0] as { kind: string; priorServerId: string | null }
    expect(intent.kind).toBe('saveDraft')
    expect(intent.priorServerId).toBe('bot-1')
  })
})
