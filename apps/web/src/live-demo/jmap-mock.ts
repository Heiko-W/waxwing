/**
 * In-browser JMAP subset for the GitHub Pages live demo.
 *
 * The DATA is a recording from the real Stalwart fixture (`scripts/record-live-demo.mjs`).
 * This module is not a second mail server: it keeps that snapshot in memory, answers the
 * methods the Waxwing client actually calls, and forgets every change when the page reloads.
 */

import { compareEmails, matchesFilter } from './filter'
import { applyBackReferences } from './pointer'
import type { DemoBlob, LiveDemoFixture, MethodCall, MethodResponse } from './types'

type Rec = Record<string, unknown>

interface ChangeLog {
  state: string
  created: string[]
  updated: string[]
  destroyed: string[]
}

function clone<T>(value: T): T {
  return structuredClone(value)
}

function asRecord(value: unknown): Rec {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Rec) : {}
}

function pick(object: Rec, properties: unknown): Rec {
  if (!Array.isArray(properties)) return clone(object)
  const out: Rec = { id: object.id }
  for (const property of properties) {
    if (typeof property === 'string' && property in object) out[property] = clone(object[property])
  }
  return out
}

function methodError(type: string, description: string): Rec {
  return { type, description }
}

export class LiveDemoStore {
  readonly accountId: string
  session: Rec
  mailboxes = new Map<string, Rec>()
  emails = new Map<string, Rec>()
  threads = new Map<string, Rec>()
  identities = new Map<string, Rec>()
  addressBooks = new Map<string, Rec>()
  contactCards = new Map<string, Rec>()
  vacation: Rec
  quota: Rec[]
  blobs = new Map<string, DemoBlob>()
  submissions = new Map<string, Rec>()
  mailboxState: string
  emailState: string
  threadState: string
  identityState: string
  addressBookState: string
  contactState: string
  vacationState: string
  private seq = 1
  private mailboxLog: ChangeLog[] = []
  private emailLog: ChangeLog[] = []
  private threadLog: ChangeLog[] = []

  constructor(fixture: LiveDemoFixture) {
    this.accountId = fixture.accountId
    this.session = clone(fixture.session) as Rec
    this.mailboxState = fixture.mailboxes.state
    this.emailState = fixture.emails.state
    this.threadState = fixture.threads.state
    this.identityState = fixture.identities.state
    this.addressBookState = fixture.addressBooks.state
    this.contactState = fixture.contactCards.state
    this.vacationState = fixture.vacation.state
    this.rememberOriginalStates()
    for (const mailbox of fixture.mailboxes.list)
      this.mailboxes.set(String(mailbox.id), clone(mailbox))
    for (const email of fixture.emails.list) {
      const copy = clone(email)
      const keywords = asRecord(copy.keywords)
      delete keywords.wlivedemo
      copy.keywords = keywords
      this.emails.set(String(email.id), copy)
    }
    for (const thread of fixture.threads.list) this.threads.set(String(thread.id), clone(thread))
    for (const identity of fixture.identities.list)
      this.identities.set(String(identity.id), clone(identity))
    for (const book of fixture.addressBooks.list)
      this.addressBooks.set(String(book.id), clone(book))
    for (const card of fixture.contactCards.list)
      this.contactCards.set(String(card.id), clone(card))
    this.vacation = clone(fixture.vacation.list[0] ?? { id: 'singleton', isEnabled: false })
    this.quota = clone(fixture.quota.list)
    for (const [id, blob] of Object.entries(fixture.blobs)) this.blobs.set(id, blob)
    this.recomputeMailboxes()
    this.recomputeThreads()
    // recomputeThreads bumps thread state; keep the recorded baseline for /changes.
    this.rememberOriginalStates()
  }

  nextId(prefix: string): string {
    const id = `${prefix}${this.seq}`
    this.seq += 1
    return id
  }

  sessionDocument(origin: string, authenticated: boolean): Rec {
    const session = clone(this.session)
    session.apiUrl = `${origin}/jmap/`
    session.downloadUrl = `${origin}/jmap/download/{accountId}/{blobId}/{name}?accept={type}`
    session.uploadUrl = `${origin}/jmap/upload/{accountId}/`
    session.eventSourceUrl = `${origin}/jmap/eventsource/?types={types}&closeafter={closeafter}&ping={ping}`
    session.username = authenticated ? String(this.session.username ?? 'alice@waxwing.test') : ''
    if (!authenticated) {
      session.accounts = {}
      session.primaryAccounts = {}
    }
    return session
  }

  handleApi(body: { methodCalls?: MethodCall[]; createdIds?: Record<string, string> }): {
    methodResponses: MethodResponse[]
    sessionState: string
    createdIds?: Record<string, string>
  } {
    const previous = new Map<string, Rec>()
    const createdIds: Record<string, string> = { ...(body.createdIds ?? {}) }
    const methodResponses: MethodResponse[] = []
    for (const call of body.methodCalls ?? []) {
      const [name, rawArgs, callId] = call
      try {
        const args = applyBackReferences(asRecord(rawArgs), previous)
        this.resolveCreationIds(args, createdIds)
        const response = this.dispatch(name, args, createdIds)
        previous.set(callId, response)
        if (typeof response.type === 'string' && response.accountId === undefined) {
          methodResponses.push(['error', response, callId])
        } else {
          methodResponses.push([name, response, callId])
        }
      } catch (error) {
        const response = methodError(
          'invalidArguments',
          error instanceof Error ? error.message : String(error),
        )
        previous.set(callId, response)
        methodResponses.push(['error', response, callId])
      }
    }
    return {
      methodResponses,
      sessionState: String(this.session.state ?? 'demo'),
      createdIds,
    }
  }

  upload(
    bytes: Uint8Array,
    type: string,
  ): { accountId: string; blobId: string; type: string; size: number } {
    const blobId = this.nextId('blob')
    let binary = ''
    for (const byte of bytes) binary += String.fromCharCode(byte)
    this.blobs.set(blobId, { type, base64: btoa(binary) })
    return { accountId: this.accountId, blobId, type, size: bytes.byteLength }
  }

  download(blobId: string): { bytes: Uint8Array; type: string } | null {
    const blob = this.blobs.get(blobId)
    if (!blob) return null
    const binary = atob(blob.base64)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
    return { bytes, type: blob.type }
  }

  private resolveCreationIds(value: unknown, createdIds: Record<string, string>): void {
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i += 1) {
        const item = value[i]
        if (typeof item === 'string' && item.startsWith('#') && createdIds[item.slice(1)]) {
          value[i] = createdIds[item.slice(1)]
        } else {
          this.resolveCreationIds(item, createdIds)
        }
      }
      return
    }
    if (value !== null && typeof value === 'object') {
      const record = value as Rec
      for (const [key, child] of Object.entries(record)) {
        if (typeof child === 'string' && child.startsWith('#') && createdIds[child.slice(1)]) {
          record[key] = createdIds[child.slice(1)]
        } else if (key.startsWith('#') && createdIds[key.slice(1)]) {
          record[createdIds[key.slice(1)] as string] = child
          delete record[key]
          this.resolveCreationIds(record[createdIds[key.slice(1)] as string], createdIds)
        } else {
          this.resolveCreationIds(child, createdIds)
        }
      }
    }
  }

  private dispatch(name: string, args: Rec, createdIds: Record<string, string>): Rec {
    switch (name) {
      case 'Core/echo':
        return args
      case 'Mailbox/get':
        return this.getFrom(this.mailboxes, this.mailboxState, args)
      case 'Mailbox/changes':
        return this.changes(this.mailboxLog, this.mailboxState, args)
      case 'Mailbox/set':
        return this.setMailboxes(args)
      case 'Thread/get':
        return this.getFrom(this.threads, this.threadState, args)
      case 'Thread/changes':
        return this.changes(this.threadLog, this.threadState, args)
      case 'Email/get':
        return this.getEmails(args)
      case 'Email/changes':
        return this.changes(this.emailLog, this.emailState, args)
      case 'Email/query':
        return this.queryEmails(args)
      case 'Email/queryChanges':
        return methodError('cannotCalculateChanges', 'demo store asks the client to requery')
      case 'Email/set':
        return this.setEmails(args, createdIds)
      case 'Email/parse':
        return this.parseEmails(args)
      case 'Email/import':
        return this.importEmails(args, createdIds)
      case 'SearchSnippet/get':
        return this.searchSnippets(args)
      case 'Identity/get':
        return this.getFrom(this.identities, this.identityState, args)
      case 'Identity/set':
        return this.setIdentities(args, createdIds)
      case 'EmailSubmission/set':
        return this.setSubmissions(args, createdIds)
      case 'EmailSubmission/get':
        return this.getFrom(this.submissions, 'sub', args)
      case 'EmailSubmission/query':
        return {
          accountId: this.accountId,
          queryState: 'sub',
          canCalculateChanges: false,
          position: 0,
          ids: [...this.submissions.keys()],
          total: this.submissions.size,
        }
      case 'VacationResponse/get':
        return {
          accountId: this.accountId,
          state: this.vacationState,
          list: [clone(this.vacation)],
          notFound: [],
        }
      case 'VacationResponse/set':
        return this.setVacation(args)
      case 'Quota/get':
        return {
          accountId: this.accountId,
          state: 'quota',
          list: clone(this.quota),
          notFound: [],
        }
      case 'AddressBook/get':
        return this.getFrom(this.addressBooks, this.addressBookState, args)
      case 'AddressBook/changes':
        return this.emptyChanges(this.addressBookState, args)
      case 'AddressBook/set':
        return this.setAddressBooks(args, createdIds)
      case 'ContactCard/get':
        return this.getFrom(this.contactCards, this.contactState, args)
      case 'ContactCard/changes':
        return this.emptyChanges(this.contactState, args)
      case 'ContactCard/query':
        return this.queryContacts(args)
      case 'ContactCard/queryChanges':
        return methodError('cannotCalculateChanges', 'demo store asks the client to requery')
      case 'ContactCard/set':
        return this.setContacts(args, createdIds)
      case 'PushSubscription/get':
        return { accountId: this.accountId, state: 'push', list: [], notFound: [] }
      case 'PushSubscription/set':
        return {
          accountId: this.accountId,
          oldState: 'push',
          newState: 'push',
          created: {},
          updated: {},
          destroyed: [],
        }
      default:
        return methodError('unknownMethod', `${name} is not available in the live demo`)
    }
  }

  private getFrom(store: Map<string, Rec>, state: string, args: Rec): Rec {
    const ids =
      args.ids === null || args.ids === undefined ? [...store.keys()] : (args.ids as string[])
    const list: Rec[] = []
    const notFound: string[] = []
    for (const id of ids) {
      const item = store.get(id)
      if (!item) notFound.push(id)
      else list.push(pick(item, args.properties))
    }
    return { accountId: this.accountId, state, list, notFound }
  }

  private getEmails(args: Rec): Rec {
    const base = this.getFrom(this.emails, this.emailState, args)
    const list = (base.list as Rec[]).map((email) => this.projectEmail(email, args))
    return { ...base, list }
  }

  private projectEmail(email: Rec, args: Rec): Rec {
    const projected = pick(email, args.properties)
    const wantsBodies =
      args.fetchTextBodyValues === true ||
      args.fetchHTMLBodyValues === true ||
      args.fetchAllBodyValues === true
    if (wantsBodies && email.bodyValues) projected.bodyValues = clone(email.bodyValues)
    if (args.bodyProperties && email.bodyStructure) {
      projected.bodyStructure = clone(email.bodyStructure)
    }
    return projected
  }

  private queryEmails(args: Rec): Rec {
    const byThread = this.emailsByThread()
    let list = [...this.emails.values()].filter((email) =>
      matchesFilter(email, args.filter, byThread),
    )
    list.sort((a, b) => compareEmails(a, b, args.sort))
    if (args.collapseThreads === true) {
      const seen = new Set<string>()
      list = list.filter((email) => {
        const threadId = String(email.threadId)
        if (seen.has(threadId)) return false
        seen.add(threadId)
        return true
      })
    }
    const position = typeof args.position === 'number' ? args.position : 0
    const limit = typeof args.limit === 'number' ? args.limit : list.length
    const page = list.slice(position, position + limit)
    const response: Rec = {
      accountId: this.accountId,
      queryState: this.emailState,
      canCalculateChanges: false,
      position,
      ids: page.map((email) => email.id),
    }
    if (args.calculateTotal === true) response.total = list.length
    return response
  }

  private setEmails(args: Rec, createdIds: Record<string, string>): Rec {
    const created: Rec = {}
    const updated: Rec = {}
    const destroyed: string[] = []
    const notCreated: Rec = {}
    const notUpdated: Rec = {}
    const notDestroyed: Rec = {}
    const createdLog: string[] = []
    const updatedLog: string[] = []
    const destroyedLog: string[] = []

    for (const [creationId, raw] of Object.entries(asRecord(args.create))) {
      try {
        const email = this.createEmail(asRecord(raw))
        created[creationId] = {
          id: email.id,
          blobId: email.blobId,
          threadId: email.threadId,
          size: email.size,
        }
        createdIds[creationId] = String(email.id)
        createdLog.push(String(email.id))
      } catch (error) {
        notCreated[creationId] = methodError(
          'invalidProperties',
          error instanceof Error ? error.message : String(error),
        )
      }
    }

    for (const [id, raw] of Object.entries(asRecord(args.update))) {
      const email = this.emails.get(id)
      if (!email) {
        notUpdated[id] = methodError('notFound', 'no such email')
        continue
      }
      this.applyPatch(email, asRecord(raw))
      this.emails.set(id, email)
      updated[id] = null
      updatedLog.push(id)
    }

    for (const id of (args.destroy as string[] | undefined) ?? []) {
      if (!this.emails.has(id)) {
        notDestroyed[id] = methodError('notFound', 'no such email')
        continue
      }
      this.emails.delete(id)
      destroyed.push(id)
      destroyedLog.push(id)
    }

    this.bumpEmail(createdLog, updatedLog, destroyedLog)
    this.recomputeThreads()
    this.recomputeMailboxes()
    this.mailboxState = this.nextId('ms')
    return {
      accountId: this.accountId,
      oldState: this.emailLog.at(-2)?.state ?? this.emailState,
      newState: this.emailState,
      created,
      updated,
      destroyed,
      notCreated,
      notUpdated,
      notDestroyed,
    }
  }

  private createEmail(input: Rec): Rec {
    const id = this.nextId('e')
    const blobId = this.nextId('b')
    const bodyValues = asRecord(input.bodyValues)
    const textBody = Array.isArray(input.textBody) ? clone(input.textBody) : []
    const htmlBody = Array.isArray(input.htmlBody) ? clone(input.htmlBody) : []
    const attachments = Array.isArray(input.attachments) ? clone(input.attachments) : []
    const previewSource =
      Object.values(bodyValues)
        .map((part) => String(asRecord(part).value ?? ''))
        .join(' ')
        .replace(/<[^>]+>/g, ' ')
        .trim() || String(input.subject ?? '')
    const email: Rec = {
      id,
      blobId,
      threadId: this.threadFor(input),
      mailboxIds: clone(asRecord(input.mailboxIds)),
      keywords: clone(asRecord(input.keywords)),
      size: Math.max(previewSource.length, 32),
      receivedAt:
        typeof input.receivedAt === 'string' ? input.receivedAt : new Date().toISOString(),
      sentAt: typeof input.sentAt === 'string' ? input.sentAt : new Date().toISOString(),
      from: input.from ?? [],
      to: input.to ?? [],
      cc: input.cc ?? null,
      bcc: input.bcc ?? null,
      replyTo: input.replyTo ?? null,
      subject: input.subject ?? null,
      messageId: input.messageId ?? [`${id}@waxwing.test`],
      inReplyTo: input.inReplyTo ?? null,
      references: input.references ?? null,
      preview: previewSource.slice(0, 256),
      hasAttachment: attachments.length > 0,
      textBody,
      htmlBody,
      attachments,
      bodyValues,
    }
    this.emails.set(id, email)
    const raw = previewSource || String(input.subject ?? '')
    this.blobs.set(blobId, {
      type: 'message/rfc822',
      base64: btoa(unescape(encodeURIComponent(raw))),
    })
    return email
  }

  private threadFor(input: Rec): string {
    const refs = [
      ...((input.inReplyTo as string[] | undefined) ?? []),
      ...((input.references as string[] | undefined) ?? []),
    ]
    for (const email of this.emails.values()) {
      const messageIds = (email.messageId as string[] | undefined) ?? []
      if (refs.some((ref) => messageIds.includes(ref))) return String(email.threadId)
    }
    return this.nextId('t')
  }

  private applyPatch(target: Rec, patch: Rec): void {
    for (const [key, value] of Object.entries(patch)) {
      if (!key.includes('/')) {
        target[key] = clone(value)
        continue
      }
      const [head, ...rest] = key.split('/')
      if (head === undefined) continue
      const child = asRecord(target[head])
      const leaf = rest.join('/')
      if (value === null) delete child[leaf]
      else child[leaf] = clone(value)
      target[head] = child
    }
  }

  private setMailboxes(args: Rec): Rec {
    const created: Rec = {}
    const updated: Rec = {}
    const destroyed: string[] = []
    const createdLog: string[] = []
    const updatedLog: string[] = []
    const destroyedLog: string[] = []
    for (const [creationId, raw] of Object.entries(asRecord(args.create))) {
      const input = asRecord(raw)
      const id = this.nextId('m')
      const mailbox: Rec = {
        id,
        name: input.name ?? 'Folder',
        parentId: input.parentId ?? null,
        role: input.role ?? null,
        sortOrder: input.sortOrder ?? 0,
        isSubscribed: input.isSubscribed ?? true,
        totalEmails: 0,
        unreadEmails: 0,
        totalThreads: 0,
        unreadThreads: 0,
        myRights: {
          mayReadItems: true,
          mayAddItems: true,
          mayRemoveItems: true,
          maySetSeen: true,
          maySetKeywords: true,
          mayCreateChild: true,
          mayRename: true,
          mayDelete: true,
          maySubmit: true,
        },
      }
      this.mailboxes.set(id, mailbox)
      created[creationId] = { id }
      createdLog.push(id)
    }
    for (const [id, raw] of Object.entries(asRecord(args.update))) {
      const mailbox = this.mailboxes.get(id)
      if (!mailbox) continue
      this.applyPatch(mailbox, asRecord(raw))
      updated[id] = null
      updatedLog.push(id)
    }
    for (const id of (args.destroy as string[] | undefined) ?? []) {
      this.mailboxes.delete(id)
      destroyed.push(id)
      destroyedLog.push(id)
    }
    this.mailboxState = this.nextId('ms')
    this.mailboxLog.push({
      state: this.mailboxState,
      created: createdLog,
      updated: updatedLog,
      destroyed: destroyedLog,
    })
    return {
      accountId: this.accountId,
      oldState: this.mailboxLog.at(-2)?.state ?? fixtureState(this.mailboxLog, this.mailboxState),
      newState: this.mailboxState,
      created,
      updated,
      destroyed,
      notCreated: {},
      notUpdated: {},
      notDestroyed: {},
    }
  }

  private setIdentities(args: Rec, createdIds: Record<string, string>): Rec {
    const created: Rec = {}
    const updated: Rec = {}
    const destroyed: string[] = []
    for (const [creationId, raw] of Object.entries(asRecord(args.create))) {
      const id = this.nextId('i')
      this.identities.set(id, { id, ...asRecord(raw) })
      created[creationId] = { id }
      createdIds[creationId] = id
    }
    for (const [id, raw] of Object.entries(asRecord(args.update))) {
      const identity = this.identities.get(id)
      if (identity) this.applyPatch(identity, asRecord(raw))
      updated[id] = null
    }
    for (const id of (args.destroy as string[] | undefined) ?? []) {
      this.identities.delete(id)
      destroyed.push(id)
    }
    this.identityState = this.nextId('is')
    return {
      accountId: this.accountId,
      oldState: this.identityState,
      newState: this.identityState,
      created,
      updated,
      destroyed,
      notCreated: {},
      notUpdated: {},
      notDestroyed: {},
    }
  }

  private setSubmissions(args: Rec, createdIds: Record<string, string>): Rec {
    const created: Rec = {}
    const updated: Rec = {}
    for (const [creationId, raw] of Object.entries(asRecord(args.create))) {
      const input = asRecord(raw)
      const id = this.nextId('s')
      const emailId = String(input.emailId ?? '')
      this.submissions.set(id, {
        id,
        emailId,
        identityId: input.identityId,
        undoStatus: 'final',
      })
      created[creationId] = { id }
      createdIds[creationId] = id
      const email = this.emails.get(emailId)
      if (email) {
        const sent = [...this.mailboxes.values()].find((mailbox) => mailbox.role === 'sent')
        const drafts = [...this.mailboxes.values()].find((mailbox) => mailbox.role === 'drafts')
        const mailboxIds = asRecord(email.mailboxIds)
        if (drafts) delete mailboxIds[String(drafts.id)]
        if (sent) mailboxIds[String(sent.id)] = true
        email.mailboxIds = mailboxIds
        const keywords = asRecord(email.keywords)
        delete keywords.$draft
        keywords.$seen = true
        email.keywords = keywords
        this.bumpEmail([], [emailId], [])
      }
      const onSuccess =
        asRecord(args.onSuccessUpdateEmail)[creationId] ??
        asRecord(args.onSuccessUpdateEmail)[`#${creationId}`]
      if (email && onSuccess) this.applyPatch(email, asRecord(onSuccess))
    }
    for (const [id, raw] of Object.entries(asRecord(args.update))) {
      const submission = this.submissions.get(id)
      if (submission) this.applyPatch(submission, asRecord(raw))
      updated[id] = null
    }
    this.recomputeMailboxes()
    return {
      accountId: this.accountId,
      oldState: 'sub',
      newState: 'sub',
      created,
      updated,
      destroyed: [],
      notCreated: {},
      notUpdated: {},
      notDestroyed: {},
    }
  }

  private setVacation(args: Rec): Rec {
    const update = asRecord(asRecord(args.update).singleton)
    this.vacation = { ...this.vacation, ...update, id: 'singleton' }
    this.vacationState = this.nextId('vs')
    return {
      accountId: this.accountId,
      oldState: this.vacationState,
      newState: this.vacationState,
      updated: { singleton: null },
    }
  }

  private setAddressBooks(args: Rec, createdIds: Record<string, string>): Rec {
    const created: Rec = {}
    for (const [creationId, raw] of Object.entries(asRecord(args.create))) {
      const id = this.nextId('ab')
      this.addressBooks.set(id, {
        id,
        myRights: { mayRead: true, mayWrite: true, mayDelete: true },
        ...asRecord(raw),
      })
      created[creationId] = { id }
      createdIds[creationId] = id
    }
    this.addressBookState = this.nextId('abs')
    return {
      accountId: this.accountId,
      oldState: this.addressBookState,
      newState: this.addressBookState,
      created,
      updated: {},
      destroyed: [],
    }
  }

  private queryContacts(args: Rec): Rec {
    const text = String(asRecord(args.filter).text ?? '').toLowerCase()
    const ids = [...this.contactCards.values()]
      .filter((card) => (text === '' ? true : JSON.stringify(card).toLowerCase().includes(text)))
      .map((card) => String(card.id))
    return {
      accountId: this.accountId,
      queryState: this.contactState,
      canCalculateChanges: false,
      position: 0,
      ids,
      total: ids.length,
    }
  }

  private setContacts(args: Rec, createdIds: Record<string, string>): Rec {
    const created: Rec = {}
    const updated: Rec = {}
    const destroyed: string[] = []
    for (const [creationId, raw] of Object.entries(asRecord(args.create))) {
      const id = this.nextId('c')
      const card = { id, uid: id, ...asRecord(raw) }
      this.contactCards.set(id, card)
      created[creationId] = { id, uid: id }
      createdIds[creationId] = id
    }
    for (const [id, raw] of Object.entries(asRecord(args.update))) {
      const card = this.contactCards.get(id)
      if (card) this.applyPatch(card, asRecord(raw))
      updated[id] = null
    }
    for (const id of (args.destroy as string[] | undefined) ?? []) {
      this.contactCards.delete(id)
      destroyed.push(id)
    }
    this.contactState = this.nextId('cs')
    return {
      accountId: this.accountId,
      oldState: this.contactState,
      newState: this.contactState,
      created,
      updated,
      destroyed,
      notCreated: {},
      notUpdated: {},
      notDestroyed: {},
    }
  }

  private parseEmails(args: Rec): Rec {
    const parsed: Rec = {}
    const notParsable: string[] = []
    const notFound: string[] = []
    for (const blobId of (args.blobIds as string[] | undefined) ?? []) {
      const email = [...this.emails.values()].find(
        (item) =>
          item.blobId === blobId ||
          (Array.isArray(item.attachments) &&
            item.attachments.some((part) => asRecord(part).blobId === blobId)),
      )
      if (email) {
        parsed[blobId] = this.projectEmail(email, { ...args, properties: args.properties })
      } else if (this.blobs.has(blobId)) {
        parsed[blobId] = {
          subject: 'Parsed message',
          from: [],
          textBody: [{ partId: 't', type: 'text/plain' }],
          bodyValues: { t: { value: 'Parsed from the recorded demo blob.' } },
        }
      } else {
        notFound.push(blobId)
        notParsable.push(blobId)
      }
    }
    return { accountId: this.accountId, parsed, notParsable, notFound }
  }

  private importEmails(args: Rec, createdIds: Record<string, string>): Rec {
    const created: Rec = {}
    for (const [creationId, raw] of Object.entries(asRecord(args.emails))) {
      const input = asRecord(raw)
      const email = this.createEmail({
        mailboxIds: input.mailboxIds,
        keywords: input.keywords,
        subject: 'Imported message',
        bodyValues: { t: { value: 'Imported into the live demo.' } },
        textBody: [{ partId: 't', type: 'text/plain' }],
      })
      created[creationId] = {
        id: email.id,
        blobId: email.blobId,
        threadId: email.threadId,
        size: email.size,
      }
      createdIds[creationId] = String(email.id)
    }
    this.bumpEmail(
      Object.values(created).map((item) => String(asRecord(item).id)),
      [],
      [],
    )
    this.recomputeThreads()
    this.recomputeMailboxes()
    return {
      accountId: this.accountId,
      oldState: this.emailState,
      newState: this.emailState,
      created,
      notCreated: {},
    }
  }

  private searchSnippets(args: Rec): Rec {
    const list = []
    const notFound: string[] = []
    const needle = String(asRecord(args.filter).text ?? '')
    for (const id of (args.emailIds as string[] | undefined) ?? []) {
      const email = this.emails.get(id)
      if (!email) {
        notFound.push(id)
        continue
      }
      const mark = (value: string) =>
        needle === ''
          ? value
          : value.replace(
              new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'ig'),
              '<mark>$&</mark>',
            )
      list.push({
        emailId: id,
        subject: mark(String(email.subject ?? '')),
        preview: mark(String(email.preview ?? '')),
      })
    }
    return { accountId: this.accountId, list, notFound }
  }

  private changes(log: ChangeLog[], current: string, args: Rec): Rec {
    const since = String(args.sinceState ?? '')
    if (since === current) {
      return {
        accountId: this.accountId,
        oldState: since,
        newState: current,
        hasMoreChanges: false,
        created: [],
        updated: [],
        destroyed: [],
      }
    }
    const start = log.findIndex((entry) => entry.state === since)
    const slice = start === -1 ? log : log.slice(start + 1)
    if (start === -1 && since !== '' && log.length > 0 && log[0]?.state !== since) {
      // The recorded snapshot state is the baseline: treat unknown older states as a full miss
      // only when we have already moved AND the caller is not on the original fixture state.
    }
    const created = new Set<string>()
    const updated = new Set<string>()
    const destroyed = new Set<string>()
    const baseline = this.originalStates.has(since)
    if (!baseline && start === -1 && since !== current) {
      return methodError('cannotCalculateChanges', 'unknown state')
    }
    const entries = baseline ? log : slice
    for (const entry of entries) {
      for (const id of entry.created) created.add(id)
      for (const id of entry.updated) if (!created.has(id)) updated.add(id)
      for (const id of entry.destroyed) {
        created.delete(id)
        updated.delete(id)
        destroyed.add(id)
      }
    }
    return {
      accountId: this.accountId,
      oldState: since,
      newState: current,
      hasMoreChanges: false,
      created: [...created],
      updated: [...updated],
      destroyed: [...destroyed],
    }
  }

  private originalStates = new Set<string>()

  private emptyChanges(state: string, args: Rec): Rec {
    return {
      accountId: this.accountId,
      oldState: args.sinceState ?? state,
      newState: state,
      hasMoreChanges: false,
      created: [],
      updated: [],
      destroyed: [],
    }
  }

  private bumpEmail(created: string[], updated: string[], destroyed: string[]): void {
    const old = this.emailState
    this.emailState = this.nextId('es')
    this.emailLog.push({ state: this.emailState, created, updated, destroyed })
    void old
  }

  private emailsByThread(): Map<string, Rec[]> {
    const map = new Map<string, Rec[]>()
    for (const email of this.emails.values()) {
      const threadId = String(email.threadId)
      const list = map.get(threadId) ?? []
      list.push(email)
      map.set(threadId, list)
    }
    return map
  }

  private recomputeThreads(): void {
    const previous = new Set(this.threads.keys())
    this.threads.clear()
    for (const [threadId, emails] of this.emailsByThread()) {
      emails.sort((a, b) => String(a.receivedAt).localeCompare(String(b.receivedAt)))
      this.threads.set(threadId, { id: threadId, emailIds: emails.map((email) => email.id) })
    }
    const created = [...this.threads.keys()].filter((id) => !previous.has(id))
    const destroyed = [...previous].filter((id) => !this.threads.has(id))
    const updated = [...this.threads.keys()].filter((id) => previous.has(id))
    this.threadState = this.nextId('ts')
    this.threadLog.push({ state: this.threadState, created, updated, destroyed })
  }

  private recomputeMailboxes(): void {
    for (const mailbox of this.mailboxes.values()) {
      const members = [...this.emails.values()].filter(
        (email) => asRecord(email.mailboxIds)[String(mailbox.id)] === true,
      )
      mailbox.totalEmails = members.length
      mailbox.unreadEmails = members.filter(
        (email) => asRecord(email.keywords).$seen !== true,
      ).length
      mailbox.totalThreads = new Set(members.map((email) => email.threadId)).size
      mailbox.unreadThreads = new Set(
        members
          .filter((email) => asRecord(email.keywords).$seen !== true)
          .map((email) => email.threadId),
      ).size
    }
  }

  rememberOriginalStates(): void {
    this.originalStates.add(this.mailboxState)
    this.originalStates.add(this.emailState)
    this.originalStates.add(this.threadState)
  }
}

function fixtureState(log: ChangeLog[], current: string): string {
  return log.at(-2)?.state ?? current
}

export function createLiveDemoStore(fixture: LiveDemoFixture): LiveDemoStore {
  const store = new LiveDemoStore(fixture)
  store.rememberOriginalStates()
  return store
}
