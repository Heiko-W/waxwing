import { describe, expect, it } from 'vitest'
import fixture from './fixture.json'
import { createLiveDemoStore } from './jmap-mock'
import type { LiveDemoFixture } from './types'

const recorded = fixture as LiveDemoFixture

describe('live demo JMAP store', () => {
  it('answers Mailbox/get from the Stalwart recording', () => {
    const store = createLiveDemoStore(recorded)
    const response = store.handleApi({
      methodCalls: [['Mailbox/get', { accountId: recorded.accountId, ids: null }, '0']],
    })
    const list = response.methodResponses[0]?.[1].list as { role: string | null }[]
    expect(list.some((mailbox) => mailbox.role === 'inbox')).toBe(true)
    expect(list.some((mailbox) => mailbox.role === 'sent')).toBe(true)
  })

  it('queries the inbox and resolves a #ids back-reference', () => {
    const store = createLiveDemoStore(recorded)
    const inbox = recorded.mailboxes.list.find((mailbox) => mailbox.role === 'inbox')
    const response = store.handleApi({
      methodCalls: [
        [
          'Email/query',
          {
            accountId: recorded.accountId,
            filter: { inMailbox: inbox?.id },
            sort: [{ property: 'receivedAt', isAscending: false }],
          },
          'q',
        ],
        [
          'Email/get',
          {
            accountId: recorded.accountId,
            '#ids': { resultOf: 'q', name: 'Email/query', path: '/ids' },
            properties: ['id', 'subject'],
          },
          'g',
        ],
      ],
    })
    const ids = response.methodResponses[0]?.[1].ids as string[]
    const list = response.methodResponses[1]?.[1].list as { subject: string }[]
    expect(ids.length).toBeGreaterThan(0)
    expect(list.map((email) => email.subject)).toContain('Lunch on Thursday?')
  })

  it('finds a message by free-text search', () => {
    const store = createLiveDemoStore(recorded)
    const response = store.handleApi({
      methodCalls: [
        ['Email/query', { accountId: recorded.accountId, filter: { text: 'quarterly' } }, 'q'],
      ],
    })
    expect((response.methodResponses[0]?.[1].ids as string[]).length).toBeGreaterThan(0)
  })

  it('moves a message and forgets nothing until the store is discarded', () => {
    const store = createLiveDemoStore(recorded)
    const inbox = recorded.mailboxes.list.find((mailbox) => mailbox.role === 'inbox')
    const archive = recorded.mailboxes.list.find((mailbox) => mailbox.role === 'archive')
    const email = recorded.emails.list.find((item) => item.subject === 'Lunch on Thursday?')
    store.handleApi({
      methodCalls: [
        [
          'Email/set',
          {
            accountId: recorded.accountId,
            update: {
              [String(email?.id)]: {
                [`mailboxIds/${String(inbox?.id)}`]: null,
                [`mailboxIds/${String(archive?.id)}`]: true,
              },
            },
          },
          's',
        ],
      ],
    })
    const archived = store.handleApi({
      methodCalls: [
        ['Email/query', { accountId: recorded.accountId, filter: { inMailbox: archive?.id } }, 'q'],
      ],
    })
    expect(archived.methodResponses[0]?.[1].ids).toContain(email?.id)
  })

  it('answers Email/queryChanges with a method error so the client re-queries', () => {
    const store = createLiveDemoStore(recorded)
    const response = store.handleApi({
      methodCalls: [
        [
          'Email/queryChanges',
          { accountId: recorded.accountId, sinceQueryState: recorded.emails.state },
          'c',
        ],
      ],
    })
    expect(response.methodResponses[0]?.[0]).toBe('error')
    expect(response.methodResponses[0]?.[1].type).toBe('cannotCalculateChanges')
  })

  it('creates a draft the composer can save', () => {
    const store = createLiveDemoStore(recorded)
    const drafts = recorded.mailboxes.list.find((mailbox) => mailbox.role === 'drafts')
    const response = store.handleApi({
      methodCalls: [
        [
          'Email/set',
          {
            accountId: recorded.accountId,
            create: {
              d1: {
                mailboxIds: { [String(drafts?.id)]: true },
                keywords: { $draft: true, $seen: true },
                subject: 'Demo draft',
                textBody: [{ partId: 't', type: 'text/plain' }],
                bodyValues: { t: { value: 'Written in the live demo.' } },
              },
            },
          },
          'c',
        ],
      ],
    })
    const created = response.methodResponses[0]?.[1].created as { d1?: { id: string } }
    expect(created.d1?.id).toBeTruthy()
  })
})
