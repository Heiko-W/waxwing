/**
 * Live editor flushes, so a save that is about to read the composer store can collect the last
 * keystrokes first.
 *
 * The rich-text editor debounces `onChange` by 200 ms. Send already called `flush()` for that
 * reason (M2.8). Close, minimize, tab-hide, sign-out and the PWA reload prompt did not: they read
 * the store, found the body from before the debounce, and persisted that. Measured against
 * Stalwart, 2026-12-23: type a body, close immediately, and the Drafts copy landed with the
 * subject and an empty body.
 */

const flushers = new Set<() => void>()

/** Register a mounted editor's flush. Returns the unregister function. */
export function registerEditorFlush(flush: () => void): () => void {
  flushers.add(flush)
  return () => {
    flushers.delete(flush)
  }
}

/** Push every mounted editor's current body into the composer store. */
export function flushOpenEditors(): void {
  for (const flush of flushers) flush()
}
