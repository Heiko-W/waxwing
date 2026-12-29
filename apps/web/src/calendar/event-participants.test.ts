/**
 * Participants and RSVP (K-3 / K-10, FR-CAL-01).
 *
 * Two assertions carry this file, and both come from a measurement rather than a specification.
 *
 * **The server adds a participant the client did not write.** Create an event with one attendee and
 * read it back: there are two, the second under a UUID key with the organiser's address,
 * `roles: {owner: true}` and nothing else. If the client also listed the organiser, that address is
 * now in the map twice. Verbatim from the probe against v0.16.18 on 21.08.2026:
 *
 * ```jsonc
 * "participants": {
 *   "p1": { "calendarAddress":"mailto:kx2@waxwing.test", "name":"KX2",
 *           "participationStatus":"needs-action", "expectReply":true },
 *   "8e90f0e6-2ad7-5633-aad2-cbbc6357c67c": {
 *           "calendarAddress":"mailto:kx1@waxwing.test", "roles":{"owner":true} } }
 * ```
 *
 * **RSVP is one pointer and one field.** `"participants/<key>/participationStatus"` is answered
 * `updated`, and everything else on that participant survives. Writing the whole map to change one
 * word would re-send every participant as this client models them — dropping the delegate, the
 * `kind` or the `scheduleAgent` of somebody it does not.
 */

import type { CalendarEvent } from '@waxwing/jmap'
import { describe, expect, it } from 'vitest'
import {
  findSelf,
  newParticipantRow,
  normaliseAddress,
  ownAddresses,
  participantsFromEvent,
  participantsToPatch,
  rsvpPatch,
} from './event-participants'

const event = (over: Partial<CalendarEvent> = {}): CalendarEvent =>
  ({ id: 'e1', calendarIds: { c1: true }, start: '2026-10-01T10:00:00', ...over }) as CalendarEvent

describe('normaliseAddress', () => {
  it('strips the scheme and the case, and nothing else', () => {
    expect(normaliseAddress('mailto:KX1@Waxwing.Test')).toBe('kx1@waxwing.test')
    expect(normaliseAddress('kx1@waxwing.test')).toBe('kx1@waxwing.test')
  })

  it('answers empty for anything unusable, and empty never matches', () => {
    // An address the client cannot read must not accidentally equal the reader's own — which is
    // what would decide whether the RSVP bar appears on somebody else's invitation.
    expect(normaliseAddress(undefined)).toBe('')
    expect(normaliseAddress('  ')).toBe('')
    expect(findSelf([], [''])).toBeNull()
  })
})

describe('participantsFromEvent', () => {
  it('FOLDS the organiser entry the server adds beside the one the client wrote', () => {
    /*
     * The measurement, replayed. Without the fold the organiser stands on the list twice: once with
     * a name and a status, once as a bare address — and the reader has no way to tell that those are
     * one person.
     */
    const rows = participantsFromEvent(
      event({
        organizerCalendarAddress: 'mailto:kx1@waxwing.test',
        participants: {
          o: {
            '@type': 'Participant',
            name: 'Karla',
            calendarAddress: 'mailto:kx1@waxwing.test',
            roles: { attendee: true },
            participationStatus: 'accepted',
          },
          '8e90f0e6-2ad7-5633-aad2-cbbc6357c67c': {
            '@type': 'Participant',
            calendarAddress: 'mailto:kx1@waxwing.test',
            roles: { owner: true },
          },
        },
      }),
    )

    expect(rows).toHaveLength(1)
    // Both halves survive: the client's entry had the name and the answer, the server's had the
    // role that says whose meeting it is.
    expect(rows[0]?.name).toBe('Karla')
    expect(rows[0]?.participationStatus).toBe('accepted')
    expect(rows[0]?.roles).toEqual({ owner: true, attendee: true })
    expect(rows[0]?.isOrganizer).toBe(true)
  })

  it('folds across a difference in case and scheme, because an address is an address', () => {
    const rows = participantsFromEvent(
      event({
        participants: {
          a: { '@type': 'Participant', calendarAddress: 'mailto:Bob@Waxwing.Test', name: 'Bob' },
          b: {
            '@type': 'Participant',
            calendarAddress: 'mailto:bob@waxwing.test',
            roles: { owner: true },
          },
        },
      }),
    )
    expect(rows).toHaveLength(1)
  })

  it('keeps the key that carries the STATUS, so an RSVP lands on the right record', () => {
    // The server's added entry has no `participationStatus`; the client's has. An answer written to
    // the wrong key is a status on a participant record the server treats as somebody else.
    const rows = participantsFromEvent(
      event({
        participants: {
          '8e90f0e6-2ad7-5633-aad2-cbbc6357c67c': {
            '@type': 'Participant',
            calendarAddress: 'mailto:kx1@waxwing.test',
            roles: { owner: true },
          },
          mine: {
            '@type': 'Participant',
            calendarAddress: 'mailto:kx1@waxwing.test',
            participationStatus: 'needs-action',
          },
        },
      }),
    )
    expect(rows[0]?.key).toBe('mine')
  })

  it('treats Stalwart 1.4 `isOwner` as the organiser, even with no `roles.owner`', () => {
    // Measured on v1.4.0: the server-added organiser has `isOwner: true` and no `roles` at all.
    const rows = participantsFromEvent(
      event({
        organizerCalendarAddress: 'mailto:alice@waxwing.test',
        participants: {
          p1: {
            '@type': 'Participant',
            calendarAddress: 'mailto:bob@waxwing.test',
            roles: { attendee: true },
            participationStatus: 'needs-action',
          },
          owner: {
            '@type': 'Participant',
            calendarAddress: 'mailto:alice@waxwing.test',
            isOwner: true,
          },
        },
      }),
    )
    const organizer = rows.find((row) => row.address === 'alice@waxwing.test')
    expect(organizer?.isOrganizer).toBe(true)
    expect(organizer?.roles.owner).toBe(true)
  })

  it('puts the organiser first and is stable whatever the map order was', () => {
    // JSON does not promise key order, so a list sorted by nothing reshuffles between two reads of
    // the same event — which reads as the list having changed.
    const rows = participantsFromEvent(
      event({
        organizerCalendarAddress: 'mailto:chair@waxwing.test',
        participants: {
          z: { '@type': 'Participant', calendarAddress: 'mailto:zoe@waxwing.test', name: 'Zoe' },
          a: { '@type': 'Participant', calendarAddress: 'mailto:ann@waxwing.test', name: 'Ann' },
          c: {
            '@type': 'Participant',
            calendarAddress: 'mailto:chair@waxwing.test',
            name: 'Chris',
          },
        },
      }),
    )
    expect(rows.map((row) => row.name)).toEqual(['Chris', 'Ann', 'Zoe'])
  })

  it('shows a participant with no readable address instead of merging them all into one', () => {
    // Two nameless entries with no address are two people, not one. Keying the fallback on the map
    // key rather than on the empty address is what keeps them apart.
    const rows = participantsFromEvent(
      event({
        participants: {
          a: { '@type': 'Participant', name: 'Erste' },
          b: { '@type': 'Participant', name: 'Zweite' },
        },
      }),
    )
    expect(rows).toHaveLength(2)
  })

  it('carries members it does not model through to the patch, byte for byte', () => {
    // Same stance `event-alerts.ts` takes on an alarm it cannot read. A delegate this editor has no
    // row for is not ours to discard because we have no row for it.
    const rows = participantsFromEvent(
      event({
        participants: {
          p: {
            '@type': 'Participant',
            calendarAddress: 'mailto:bob@waxwing.test',
            sentBy: 'mailto:assistant@waxwing.test',
            kind: 'individual',
            expectReply: true,
          },
        },
      }),
    )
    const patch = participantsToPatch(rows)
    expect(patch.p?.sentBy).toBe('mailto:assistant@waxwing.test')
    expect((patch.p as Record<string, unknown>).kind).toBe('individual')
  })
})

describe('participantsToPatch', () => {
  it('asks for a reply from everyone who is not the organiser', () => {
    // An invitation nobody is expected to answer is a notification with extra steps — and
    // `expectReply` is what makes the server ask.
    const bob = newParticipantRow('bob@waxwing.test')
    const chair = { ...newParticipantRow('chair@waxwing.test'), isOrganizer: true }
    const patch = participantsToPatch([bob, chair])
    expect(patch[bob.key]?.expectReply).toBe(true)
    expect(patch[chair.key]?.expectReply).toBeUndefined()
    expect(patch[chair.key]?.isOwner).toBe(true)
  })

  /**
   * R-18 — two addresses, two participants. The map write is where an invitee was lost.
   *
   * `map[row.key] = participant` overwrites, so any two rows sharing a key sent one person. The
   * keys built here cannot collide any more, but a map read from the server can hold anything, and
   * the right answer to a clash is two participants under two keys — never one.
   */
  it('keeps both people when two rows claim the same key', () => {
    const first = newParticipantRow('john.doe@waxwing.test')
    const clashing = { ...newParticipantRow('johndoe@waxwing.test'), key: first.key }

    const patch = participantsToPatch([first, clashing])

    expect(Object.keys(patch)).toHaveLength(2)
    expect(
      Object.values(patch)
        .map((participant) => participant.calendarAddress)
        .sort(),
    ).toEqual(['mailto:john.doe@waxwing.test', 'mailto:johndoe@waxwing.test'])
  })

  /*
   * The key is the SERVER's, so it can be `__proto__` — from a prepared `.ics` or another client on
   * the same account. On an object literal that assignment sets the prototype instead of adding an
   * entry, `Object.hasOwn` (which `freeKey` asks) never saw it, and the participant left the editor
   * without a trace: the R-18 symptom again, out of the prototype class R-60 fixed for contacts.
   */
  it.each([
    '__proto__',
    'constructor',
    'prototype',
  ])('keeps a participant whose server key is %s', (key) => {
    const row = { ...newParticipantRow('bob@waxwing.test'), key }
    const patch = participantsToPatch([row])
    expect(Object.keys(patch)).toEqual([key])
    expect(patch[key]?.calendarAddress).toBe('mailto:bob@waxwing.test')
  })

  /* The other half: an unmodelled member under the same kind of key must survive the read too. */
  it('carries an unmodelled participant member named __proto__ back out', () => {
    const rows = participantsFromEvent(
      event({
        participants: {
          p1: JSON.parse(
            '{"@type":"Participant","calendarAddress":"mailto:bob@waxwing.test","__proto__":{"a":1}}',
          ) as never,
        },
      }),
    )
    // OWN descriptors, not `x.__proto__`: the accessor this test is about would answer for the
    // prototype instead of for the member.
    const own = (o: object) => Object.getOwnPropertyDescriptor(o, '__proto__')?.value
    expect(own(rows[0]?.rest ?? {})).toEqual({ a: 1 })
    expect(own(participantsToPatch(rows).p1 ?? {})).toEqual({ a: 1 })
  })
})

describe('newParticipantRow', () => {
  it('derives the key from the address, so the same person twice is one entry', () => {
    expect(newParticipantRow('Bob@Waxwing.Test').key).toBe(
      newParticipantRow('bob@waxwing.test').key,
    )
  })

  it('produces a key with no `/` in it', () => {
    // The key ends up in a JSON pointer (`participants/<key>/participationStatus`); a `/` in it
    // would address something else entirely and the server would answer about a path we did not
    // mean.
    expect(newParticipantRow('a.b+c/d@waxwing.test').key).not.toContain('/')
  })

  it('stays inside the character set RFC 8984 allows in an Id', () => {
    for (const address of ['a.b+c/d@waxwing.test', 'björn@waxwing.test', "o'neill@waxwing.test"]) {
      expect(newParticipantRow(address).key, address).toMatch(/^[A-Za-z0-9_-]+$/)
    }
  })

  /**
   * R-18 — addresses that differ by a dot, a plus, a hyphen or an accent are DIFFERENT people.
   *
   * The key used to be the address with everything outside `[a-z0-9]` deleted, so all of these
   * collapsed onto one key; the list showed two rows (with a duplicate React key) and the patch
   * carried one participant. Two people invited, one invitation sent, nothing said.
   */
  it('gives colliding-looking addresses distinct keys', () => {
    const pairs: [string, string][] = [
      ['john.doe@waxwing.test', 'johndoe@waxwing.test'],
      ['a-b@waxwing.test', 'ab@waxwing.test'],
      ['me+cal@waxwing.test', 'mecal@waxwing.test'],
      ['björn@waxwing.test', 'bjrn@waxwing.test'],
    ]
    for (const [left, right] of pairs) {
      expect(newParticipantRow(left).key, `${left} vs ${right}`).not.toBe(
        newParticipantRow(right).key,
      )
    }
  })
})

describe('rsvpPatch', () => {
  it('names ONE pointer and ONE field', () => {
    /*
     * The load-bearing assertion of K-3. The alternative — reading `participants`, changing one
     * value and writing the map back — passes any test that only checks the resulting status, and
     * silently drops every member of every other participant that this client does not model.
     */
    const patch = rsvpPatch('p1', 'accepted')
    expect(Object.keys(patch)).toEqual(['participants/p1/participationStatus'])
    expect(patch['participants/p1/participationStatus']).toBe('accepted')
    expect(patch).not.toHaveProperty('participants')
  })
})

describe('ownAddresses and findSelf (K-10)', () => {
  it('reads the account’s own addresses from the identities', () => {
    expect(
      ownAddresses([
        { id: 'a', name: 'kx1', calendarAddress: 'mailto:kx1@waxwing.test', isDefault: true },
        { id: 'b', calendarAddress: 'mailto:KX1+alias@waxwing.test' },
        { id: 'c' },
      ]),
    ).toEqual(['kx1@waxwing.test', 'kx1+alias@waxwing.test'])
  })

  it('finds which participant is me — the one thing the RSVP bar depends on', () => {
    /*
     * Why K-10 is a prerequisite rather than a nicety: with five participants there is no way to
     * tell whose answer bar this is without the account's own addresses, and guessing from the login
     * name is wrong for every account with an alias. The session's calendar capability was expected
     * to carry a `calendarAddress` and would have been the cheap route — measured on v0.16.18, it
     * carries only the limits.
     */
    const rows = participantsFromEvent(
      event({
        participants: {
          a: { '@type': 'Participant', calendarAddress: 'mailto:zoe@waxwing.test' },
          b: { '@type': 'Participant', calendarAddress: 'mailto:kx1@waxwing.test' },
        },
      }),
    )
    expect(findSelf(rows, ['kx1@waxwing.test'])?.address).toBe('kx1@waxwing.test')
    expect(findSelf(rows, ['nobody@waxwing.test'])).toBeNull()
  })
})
