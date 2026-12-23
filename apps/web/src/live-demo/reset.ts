/** Drop every Waxwing store so a reload of the demo starts from the recording again. */

export async function resetDemoBrowserState(): Promise<void> {
  try {
    localStorage.clear()
  } catch {
    // Private mode can refuse storage; the demo still runs from memory.
  }
  try {
    sessionStorage.clear()
  } catch {
    // Same as above.
  }
  if (typeof indexedDB !== 'undefined' && typeof indexedDB.databases === 'function') {
    const databases = await indexedDB.databases()
    await Promise.all(
      databases.map(
        (info) =>
          new Promise<void>((resolve) => {
            if (!info.name) {
              resolve()
              return
            }
            const request = indexedDB.deleteDatabase(info.name)
            request.onsuccess = () => resolve()
            request.onerror = () => resolve()
            request.onblocked = () => resolve()
          }),
      ),
    )
  }
  if (typeof caches !== 'undefined') {
    const keys = await caches.keys()
    await Promise.all(keys.map((key) => caches.delete(key)))
  }
  if (navigator.serviceWorker) {
    const registrations = await navigator.serviceWorker.getRegistrations()
    await Promise.all(registrations.map((registration) => registration.unregister()))
  }
}

/** Absolute directory of the current page, with a trailing slash, for `<base href>`. */
export function demoBaseHref(location: { pathname: string }): string {
  const path = location.pathname.replace(/\/index\.html$/i, '/')
  if (path.endsWith('/')) return path
  const cut = path.lastIndexOf('/')
  return cut === -1 ? '/' : path.slice(0, cut + 1)
}
