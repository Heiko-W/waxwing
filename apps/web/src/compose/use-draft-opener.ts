/**
 * Open a Drafts-mailbox message back into the composer (M2.6, FR-CMP-03). Prefers the full-fidelity
 * LOCAL copy (keeps `bcc` and reopens under the SAME localId, so autosave keeps coalescing onto the
 * same server draft); falls back to the server envelope + fetched body for a draft created elsewhere.
 * Reads the running engine lazily (safe before it starts).
 */

import type { Id } from '@waxwing/jmap'
import { useCallback } from 'react'
import { useSessionOptional } from '../app/session/context'
import {
  type EmailBodyRow,
  getDraftByServerId,
  identitiesForAccount,
  putDraft,
  type ReplicaDb,
  useReplicaOptional,
} from '../sync'
import { useAccountEngine } from '../sync/engine'
import { useComposerStore } from './composer-store'
import {
  composerBodyFromServer,
  deserializeDraft,
  draftAttachmentsFromBody,
  serializeDraft,
  toDraftInit,
} from './draft-email'
import { pickDefaultIdentity } from './signature'

export interface DraftOpener {
  /** Open the Drafts message `emailId` in the composer (local copy if we have one; else the server body). */
  open(emailId: Id): Promise<void>
  /**
   * May a draft of the ACTING account be opened for editing at all? False for a delegated account.
   *
   * This hook runs inside `ActiveAccountScope`; the composer mounts OUTSIDE it, on the primary
   * account, because there is no send-as from a delegated account yet (ADR-020). Opening Carol's
   * draft therefore adopted it under Carol's id and then flushed it under Alice's: a COPY appeared
   * in Alice's Drafts folder on close, Carol's original stayed untouched, and Discard found no
   * `serverEmailId` and destroyed nothing — the "folder full of copies" the `adoptServerDraft`
   * comment describes, one account over. Until send-as exists, such a draft is readable, not
   * editable; callers offer the reading pane instead.
   */
  readonly canEdit: boolean
}

export function useDraftOpener(): DraftOpener {
  const replica = useReplicaOptional()
  const engine = useAccountEngine()
  // The account the COMPOSER writes to (`sync/engine/react.tsx` mounts the outer provider on it),
  // which is not necessarily the one this hook is scoped to. No session (unit tests, pre-connect)
  // reads as "not delegated", so the single-account path is exactly today's.
  const composerAccountId = useSessionOptional()?.accountId ?? null
  const canEdit =
    replica !== null && (composerAccountId === null || replica.accountId === composerAccountId)
  const open = useCallback(
    async (emailId: Id): Promise<void> => {
      if (replica === null || !canEdit) return
      const { db, accountId } = replica
      const openDraft = useComposerStore.getState().openDraft
      // Full-fidelity local copy — reopen it (idempotent: focuses if already open).
      const local = await getDraftByServerId(db, accountId, emailId)
      if (local) {
        // A previous open that could not load the body left a local row that must not be treated
        // as the truth: retry the fetch, and only then replace the incomplete window content.
        if (local.bodyIncomplete === true) {
          const recovered = await loadServerDraft(db, accountId, emailId, engine)
          if (recovered !== null && recovered.bodyIncomplete !== true) {
            openDraft({ ...recovered, id: local.localId, mode: 'docked' })
            await adoptServerDraft(db, accountId, local.localId, emailId)
            return
          }
        }
        openDraft({ ...deserializeDraft(local), mode: 'docked' })
        return
      }
      const init = await loadServerDraft(db, accountId, emailId, engine)
      if (init === null) return
      const localId = openDraft(init)
      await adoptServerDraft(db, accountId, localId, emailId)
    },
    [replica, engine, canEdit],
  )
  return { open, canEdit }
}

type DraftEngine = { fetchBody(emailId: Id): Promise<EmailBodyRow | null> } | null

/**
 * Seed an `openDraft` init from the server envelope + body. `null` means the envelope itself is
 * missing, so there is nothing to open.
 */
async function loadServerDraft(
  db: ReplicaDb,
  accountId: Id,
  emailId: Id,
  engine: DraftEngine,
): Promise<ReturnType<typeof toDraftInit> | null> {
  const email = await db.emails.get([accountId, emailId])
  if (email === undefined) return null
  let fetched: EmailBodyRow | null | undefined
  try {
    fetched = await engine?.fetchBody(emailId)
  } catch (error) {
    console.error('[waxwing] could not load the draft body', error)
    fetched = undefined
  }
  // `fetchBody` returns the row when IndexedDB refused to store it (quota); otherwise the replica
  // holds it. Ignoring the return value used to open an empty composer over a body that HAD arrived.
  const body = fetched ?? (await db.emailBodies.get([accountId, emailId]))
  const seeded = composerBodyFromServer(body)
  const identities = await identitiesForAccount(db, accountId)
  const hint = email.from?.[0]?.email
  const matched =
    hint === undefined
      ? undefined
      : identities.find((identity) => identity.email.toLowerCase() === hint.toLowerCase())
  const chosen = identities.length > 0 ? pickDefaultIdentity(identities, hint) : undefined
  return toDraftInit(email, seeded.body, {
    bcc: body?.bcc ?? [],
    attachments: draftAttachmentsFromBody(body),
    fromIdentityHint: hint,
    fromIdentityId: chosen?.id,
    plainText: seeded.plainText,
    preserveOpenedFrom: hint !== undefined && matched === undefined,
    bodyIncomplete: !seeded.complete,
  })
}

/**
 * Give the freshly opened window the local row that TIES it to the server draft it came from.
 *
 * Without it the window knows nothing about `emailId`, and everything downstream keys off the local
 * row: `flushDraft` reads `serverEmailId` to send `priorServerId` (so the save REPLACES rather than
 * creates), and `discard` reads it to dispatch `discardDraft` at all. Measured against the fixture,
 * 2026-08-22, opening a draft that had no local copy — one written on another device, or here before
 * the browser data was cleared:
 *
 *  - **Discard did nothing to the server.** The window closed, the confirmation disappeared, and the
 *    draft was still in the Drafts folder. That is the reported bug.
 *  - **Close left a SECOND draft.** The save had no prior id, so the server created a new message
 *    beside the untouched original. Open-and-close a few times and the folder fills with copies of
 *    the same unfinished mail — which is what the folder in the report looked like.
 *
 * Written here rather than lazily at the first flush because both paths out of the window (save and
 * discard) need it, and one of them — discard — never flushes.
 *
 * Not fatal if it fails: the draft is open and readable, and the failure mode is the one that has
 * been shipping. The window is not torn down for a write that only affects what happens later.
 */
async function adoptServerDraft(
  db: ReplicaDb,
  accountId: Id,
  localId: string,
  serverEmailId: Id,
): Promise<void> {
  const draft = useComposerStore.getState().drafts.get(localId)
  if (draft === undefined) return
  const now = Date.now()
  try {
    await putDraft(db, {
      accountId,
      localId,
      serverEmailId,
      // `synced`, not `pending`: this row was written to CARRY the server id, and its content is a
      // copy of what the server already has — nothing is owed (N-02). `pending` claimed an
      // outstanding write that did not exist, and the unchanged-guard in `flushDraft` (R-12) tests
      // for `synced`, so it did not fire on the FIRST close: opening a draft and closing it again
      // without touching it spent a `create` + `destroy` round trip on the most ordinary thing a
      // person does with the Drafts folder. See {@link DraftSyncStatus} for what each value means.
      status: 'synced',
      content: serializeDraft(draft),
      createdAt: now,
      updatedAt: now,
      lastError: null,
      preserveOpenedContent: draft.preserveOpenedContent,
      preserveOpenedFrom: draft.preserveOpenedFrom,
      bodyIncomplete: draft.bodyIncomplete,
    })
  } catch (error) {
    console.error('[waxwing] could not link the opened draft to its server copy', error)
  }
}
