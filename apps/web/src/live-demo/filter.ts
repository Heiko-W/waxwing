/** Email/query filter matching for the in-browser demo store. */

type Email = Record<string, unknown>

function addresses(value: unknown): string {
  if (!Array.isArray(value)) return ''
  return value
    .map((entry) => {
      if (entry === null || typeof entry !== 'object') return ''
      const record = entry as { name?: string; email?: string }
      return `${record.name ?? ''} ${record.email ?? ''}`
    })
    .join(' ')
    .toLowerCase()
}

function bodyText(email: Email): string {
  const values = email.bodyValues
  if (values === null || typeof values !== 'object') return String(email.preview ?? '')
  return Object.values(values as Record<string, { value?: string }>)
    .map((part) => part.value ?? '')
    .join(' ')
    .toLowerCase()
}

function haystack(email: Email): string {
  return [
    email.subject ?? '',
    email.preview ?? '',
    addresses(email.from),
    addresses(email.to),
    addresses(email.cc),
    addresses(email.bcc),
    bodyText(email),
  ]
    .join(' ')
    .toLowerCase()
}

function keywords(email: Email): Record<string, boolean> {
  return (email.keywords ?? {}) as Record<string, boolean>
}

function mailboxIds(email: Email): Record<string, boolean> {
  return (email.mailboxIds ?? {}) as Record<string, boolean>
}

function matchesCondition(
  email: Email,
  condition: Record<string, unknown>,
  threadEmails: Email[],
): boolean {
  if (typeof condition.inMailbox === 'string' && mailboxIds(email)[condition.inMailbox] !== true) {
    return false
  }
  if (Array.isArray(condition.inMailboxOtherThan)) {
    const others = condition.inMailboxOtherThan as string[]
    if (others.some((id) => mailboxIds(email)[id] === true)) return false
  }
  if (typeof condition.before === 'string' && String(email.receivedAt) >= condition.before) {
    return false
  }
  if (typeof condition.after === 'string' && String(email.receivedAt) < condition.after) {
    return false
  }
  if (typeof condition.minSize === 'number' && Number(email.size ?? 0) < condition.minSize) {
    return false
  }
  if (typeof condition.maxSize === 'number' && Number(email.size ?? 0) >= condition.maxSize) {
    return false
  }
  if (typeof condition.hasKeyword === 'string' && keywords(email)[condition.hasKeyword] !== true) {
    return false
  }
  if (typeof condition.notKeyword === 'string' && keywords(email)[condition.notKeyword] === true) {
    return false
  }
  if (
    typeof condition.hasAttachment === 'boolean' &&
    Boolean(email.hasAttachment) !== condition.hasAttachment
  ) {
    return false
  }
  if (
    typeof condition.text === 'string' &&
    !haystack(email).includes(condition.text.toLowerCase())
  ) {
    return false
  }
  if (
    typeof condition.from === 'string' &&
    !addresses(email.from).includes(condition.from.toLowerCase())
  ) {
    return false
  }
  if (
    typeof condition.to === 'string' &&
    !addresses(email.to).includes(condition.to.toLowerCase())
  ) {
    return false
  }
  if (
    typeof condition.cc === 'string' &&
    !addresses(email.cc).includes(condition.cc.toLowerCase())
  ) {
    return false
  }
  if (
    typeof condition.bcc === 'string' &&
    !addresses(email.bcc).includes(condition.bcc.toLowerCase())
  ) {
    return false
  }
  if (
    typeof condition.subject === 'string' &&
    !String(email.subject ?? '')
      .toLowerCase()
      .includes(condition.subject.toLowerCase())
  ) {
    return false
  }
  if (
    typeof condition.body === 'string' &&
    !bodyText(email).includes(condition.body.toLowerCase())
  ) {
    return false
  }
  if (typeof condition.allInThreadHaveKeyword === 'string') {
    if (
      !threadEmails.every(
        (item) => keywords(item)[condition.allInThreadHaveKeyword as string] === true,
      )
    ) {
      return false
    }
  }
  if (typeof condition.someInThreadHaveKeyword === 'string') {
    if (
      !threadEmails.some(
        (item) => keywords(item)[condition.someInThreadHaveKeyword as string] === true,
      )
    ) {
      return false
    }
  }
  if (typeof condition.noneInThreadHaveKeyword === 'string') {
    if (
      threadEmails.some(
        (item) => keywords(item)[condition.noneInThreadHaveKeyword as string] === true,
      )
    ) {
      return false
    }
  }
  return true
}

export function matchesFilter(
  email: Email,
  filter: unknown,
  emailsByThread: Map<string, Email[]>,
): boolean {
  if (filter === null || filter === undefined) return true
  if (typeof filter !== 'object') return true
  const record = filter as Record<string, unknown>
  const thread = emailsByThread.get(String(email.threadId)) ?? [email]
  if (record.operator === 'AND' && Array.isArray(record.conditions)) {
    return record.conditions.every((child) => matchesFilter(email, child, emailsByThread))
  }
  if (record.operator === 'OR' && Array.isArray(record.conditions)) {
    return record.conditions.some((child) => matchesFilter(email, child, emailsByThread))
  }
  if (record.operator === 'NOT' && Array.isArray(record.conditions)) {
    return !record.conditions.some((child) => matchesFilter(email, child, emailsByThread))
  }
  return matchesCondition(email, record, thread)
}

export function compareEmails(a: Email, b: Email, sort: unknown): number {
  const comparators = Array.isArray(sort) ? sort : [{ property: 'receivedAt', isAscending: false }]
  for (const raw of comparators) {
    const comparator = raw as { property?: string; isAscending?: boolean; keyword?: string }
    const property = comparator.property ?? 'receivedAt'
    let left: string | number = ''
    let right: string | number = ''
    if (property === 'from' || property === 'to') {
      left = addresses(a[property])
      right = addresses(b[property])
    } else if (property === 'subject') {
      left = String(a.subject ?? '').toLowerCase()
      right = String(b.subject ?? '').toLowerCase()
    } else if (property === 'size') {
      left = Number(a.size ?? 0)
      right = Number(b.size ?? 0)
    } else if (property === 'hasKeyword' && comparator.keyword) {
      left = keywords(a)[comparator.keyword] === true ? 1 : 0
      right = keywords(b)[comparator.keyword] === true ? 1 : 0
    } else {
      left = String(a.receivedAt ?? '')
      right = String(b.receivedAt ?? '')
    }
    if (left < right) return comparator.isAscending === false ? 1 : -1
    if (left > right) return comparator.isAscending === false ? -1 : 1
  }
  return String(a.id).localeCompare(String(b.id))
}
