/** RFC 6901 / RFC 8620 §3.7 JSON pointer, including the `*` map operator. */

export function resolvePointer(value: unknown, path: string): unknown {
  if (path === '' || path === '/') return value
  if (!path.startsWith('/')) return undefined
  return walk(value, path.slice(1).split('/'))
}

function walk(value: unknown, parts: string[]): unknown {
  if (parts.length === 0) return value
  const [head, ...rest] = parts
  if (head === undefined) return value
  if (head === '*') {
    if (!Array.isArray(value)) return undefined
    const mapped = value.map((item) => walk(item, rest))
    return mapped.flatMap((item) => (Array.isArray(item) ? item : [item]))
  }
  if (value === null || typeof value !== 'object') return undefined
  const key = head.replace(/~1/g, '/').replace(/~0/g, '~')
  return walk((value as Record<string, unknown>)[key], rest)
}

export function applyBackReferences(
  args: Record<string, unknown>,
  previous: Map<string, Record<string, unknown>>,
): Record<string, unknown> {
  const next = { ...args }
  for (const [key, raw] of Object.entries(args)) {
    if (!key.startsWith('#')) continue
    const ref = raw as { resultOf?: string; name?: string; path?: string }
    const source = ref.resultOf === undefined ? undefined : previous.get(ref.resultOf)
    if (source === undefined || typeof ref.path !== 'string') {
      throw new Error(`invalid back-reference ${key}`)
    }
    next[key.slice(1)] = resolvePointer(source, ref.path)
    delete next[key]
  }
  return next
}
