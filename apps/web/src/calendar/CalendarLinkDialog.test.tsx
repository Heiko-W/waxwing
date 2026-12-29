import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { expectNoA11yViolations } from '../test/axe'
import CalendarLinkDialog from './CalendarLinkDialog'
import type { CalendarLink, CalendarLinkClient } from './calendar-link-client'

const LINK: CalendarLink = {
  id: 'l1',
  calendarId: 'c1',
  label: 'Accountant',
  detail: 'busy',
  enable: true,
  expiresAt: null,
  url: 'https://mail.example/calfeed/l1-secret.ics',
  createdAt: null,
  lastUsedAt: null,
}

function client(over: Partial<CalendarLinkClient> = {}): CalendarLinkClient {
  return {
    supported: async () => true,
    list: async () => [LINK],
    create: async () => LINK,
    destroy: async () => {},
    ...over,
  }
}

describe('CalendarLinkDialog', () => {
  it('lists a published link and can revoke it', async () => {
    const destroy = vi.fn(async () => {})
    const list = vi.fn().mockResolvedValueOnce([LINK]).mockResolvedValueOnce([])
    render(
      <CalendarLinkDialog
        calendarId="c1"
        name="Work"
        client={client({ list, destroy })}
        onClose={() => {}}
      />,
    )
    expect(await screen.findByText('Accountant')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: LINK.url as string })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Revoke' }))
    expect(destroy).toHaveBeenCalledWith('l1')
  })

  it('creates a busy-times link by default', async () => {
    const create = vi.fn(async () => LINK)
    render(
      <CalendarLinkDialog
        calendarId="c1"
        name="Work"
        client={client({ list: async () => [], create })}
        onClose={() => {}}
      />,
    )
    expect(await screen.findByText('This calendar has no published links.')).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Label'), 'Family')
    await userEvent.click(screen.getByRole('button', { name: 'Create link' }))
    expect(create).toHaveBeenCalledWith({ calendarId: 'c1', label: 'Family', detail: 'busy' })
  })

  it('has no accessibility violations', async () => {
    render(<CalendarLinkDialog calendarId="c1" name="Work" client={client()} onClose={() => {}} />)
    await screen.findByText('Accountant')
    await expectNoA11yViolations()
  })
})
