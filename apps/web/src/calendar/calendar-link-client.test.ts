import type { Invocation, JmapClient } from '@waxwing/jmap'
import { JmapMethodError, MethodResponses } from '@waxwing/jmap'
import { describe, expect, it } from 'vitest'
import { makeCalendarLinkClient } from './calendar-link-client'

const ACC = 'a'

function fake(handler: (calls: Invocation[]) => MethodResponses | never): JmapClient {
  return {
    async call(calls: Invocation[]) {
      return handler(calls)
    },
  } as unknown as JmapClient
}

describe('makeCalendarLinkClient', () => {
  it('reports unsupported when the server has no x:CalendarLink', async () => {
    const client = fake(() => {
      throw new JmapMethodError(
        { type: 'unknownMethod', description: 'x:CalendarLink/query' },
        'q',
        'x:CalendarLink/query',
      )
    })
    await expect(makeCalendarLinkClient(client, ACC).supported()).resolves.toBe(false)
  })

  it('lists only the links of the named calendar', async () => {
    const client = fake((calls) => {
      const name = calls[0]?.[0]
      if (name === 'x:CalendarLink/query') {
        return new MethodResponses(
          [['x:CalendarLink/query', { ids: ['l1', 'l2'] }, 'q']],
          's',
          undefined,
          new Map([['q', 'x:CalendarLink/query']]),
        )
      }
      return new MethodResponses(
        [
          [
            'x:CalendarLink/get',
            {
              list: [
                {
                  id: 'l1',
                  calendarId: 'c1',
                  label: 'Accountant',
                  detail: 'busy',
                  enable: true,
                  url: 'https://mail.example/calfeed/l1-secret.ics',
                },
                {
                  id: 'l2',
                  calendarId: 'c2',
                  label: 'Other',
                  detail: 'full',
                  enable: true,
                  url: 'https://mail.example/calfeed/l2-secret.ics',
                },
              ],
            },
            'g',
          ],
        ],
        's',
        undefined,
        new Map([['g', 'x:CalendarLink/get']]),
      )
    })

    const links = await makeCalendarLinkClient(client, ACC).list('c1')
    expect(links).toHaveLength(1)
    expect(links[0]?.label).toBe('Accountant')
    expect(links[0]?.url).toContain('/calfeed/')
  })
})
