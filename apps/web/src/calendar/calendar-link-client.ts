/**
 * Stalwart 1.4 calendar links (`x:CalendarLink`) — a read-only ICS URL for people without an
 * account.
 *
 * Proprietary, like the rest of `urn:stalwart:jmap`. The methods do not exist on 0.16 or 1.3
 * (`unknownMethod`), so every caller probes first and hides the UI when the probe fails. A
 * request that names `urn:stalwart:jmap` against a server that does not know a method is a
 * method error, not a dead session; a request that names the URN against a server that does
 * not know the URN fails the WHOLE batch. The probe therefore runs only after
 * {@link serverSupportsSelfService} has already seen the URN.
 *
 * Measured on v1.4.0 (2026-12-29), Basic as alice: query/get/set succeed on a fresh fixture
 * whose default roles already carry `calendarLinkPublish` and `sysCalendarLink*`. The create
 * returns `url` of the form `http://localhost:18080/calfeed/<id>-<secret>.ics`.
 */

import type { Id, JmapClient } from '@waxwing/jmap'
import { JmapMethodError } from '@waxwing/jmap'
import { STALWART_CAPABILITY } from '../settings/stalwart-client'

const USING = [STALWART_CAPABILITY] as const

export type CalendarLinkDetail = 'busy' | 'full'

export interface CalendarLink {
  readonly id: Id
  readonly calendarId: Id
  readonly label: string | null
  readonly detail: CalendarLinkDetail
  readonly enable: boolean
  readonly expiresAt: string | null
  readonly url: string | null
  readonly createdAt: string | null
  readonly lastUsedAt: string | null
}

interface WireLink {
  id?: unknown
  calendarId?: unknown
  label?: unknown
  detail?: unknown
  enable?: unknown
  expiresAt?: unknown
  url?: unknown
  createdAt?: unknown
  lastUsedAt?: unknown
}

function asLink(raw: WireLink): CalendarLink | null {
  if (typeof raw.id !== 'string' || typeof raw.calendarId !== 'string') return null
  return {
    id: raw.id,
    calendarId: raw.calendarId,
    label: typeof raw.label === 'string' ? raw.label : null,
    detail: raw.detail === 'full' ? 'full' : 'busy',
    enable: raw.enable !== false,
    expiresAt: typeof raw.expiresAt === 'string' ? raw.expiresAt : null,
    url: typeof raw.url === 'string' ? raw.url : null,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : null,
    lastUsedAt: typeof raw.lastUsedAt === 'string' ? raw.lastUsedAt : null,
  }
}

function isUnsupported(thrown: unknown): boolean {
  return (
    thrown instanceof JmapMethodError &&
    (thrown.type === 'unknownMethod' ||
      thrown.type === 'forbidden' ||
      thrown.type === 'unknownCapability')
  )
}

export interface CalendarLinkClient {
  /** `true` when this account can list links. Older Stalwart answers `unknownMethod`. */
  supported(): Promise<boolean>
  list(calendarId: Id): Promise<readonly CalendarLink[]>
  create(input: {
    calendarId: Id
    label: string
    detail: CalendarLinkDetail
  }): Promise<CalendarLink>
  destroy(id: Id): Promise<void>
}

export function makeCalendarLinkClient(client: JmapClient, accountId: Id): CalendarLinkClient {
  async function queryIds(): Promise<Id[]> {
    const responses = await client.call([['x:CalendarLink/query', { accountId }, 'q']], {
      using: USING,
    })
    const body = responses.get<{ ids?: unknown }>('q')
    return Array.isArray(body.ids)
      ? body.ids.filter((id): id is string => typeof id === 'string')
      : []
  }

  async function getLinks(ids: readonly Id[]): Promise<CalendarLink[]> {
    if (ids.length === 0) return []
    const responses = await client.call(
      [['x:CalendarLink/get', { accountId, ids: [...ids] }, 'g']],
      { using: USING },
    )
    const list = responses.get<{ list?: WireLink[] }>('g').list ?? []
    return list.map(asLink).filter((link): link is CalendarLink => link !== null)
  }

  return {
    async supported() {
      try {
        await queryIds()
        return true
      } catch (thrown) {
        if (isUnsupported(thrown)) return false
        return false
      }
    },

    async list(calendarId) {
      const ids = await queryIds()
      const links = await getLinks(ids)
      return links.filter((link) => link.calendarId === calendarId)
    },

    async create(input) {
      const responses = await client.call(
        [
          [
            'x:CalendarLink/set',
            {
              accountId,
              create: {
                n: {
                  calendarId: input.calendarId,
                  label: input.label === '' ? null : input.label,
                  detail: input.detail,
                },
              },
            },
            's',
          ],
        ],
        { using: USING },
      )
      const body = responses.get<{
        created?: Record<string, WireLink> | null
        notCreated?: Record<string, { type: string; description?: string | null }> | null
      }>('s')
      const refused = Object.values(body.notCreated ?? {})[0]
      if (refused !== undefined) {
        throw new Error(refused.description ?? refused.type)
      }
      const created = body.created?.n
      const id = typeof created?.id === 'string' ? created.id : null
      if (id === null) throw new Error('created link has no id')
      const [link] = await getLinks([id])
      if (link === undefined) throw new Error('created link could not be read back')
      return link
    },

    async destroy(id) {
      const responses = await client.call(
        [['x:CalendarLink/set', { accountId, destroy: [id] }, 's']],
        { using: USING },
      )
      const body = responses.get<{
        notDestroyed?: Record<string, { type: string; description?: string | null }> | null
      }>('s')
      const refused = Object.values(body.notDestroyed ?? {})[0]
      if (refused !== undefined) {
        throw new Error(refused.description ?? refused.type)
      }
    },
  }
}
