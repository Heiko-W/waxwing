/** Drop Waxwing's own stores so a reload of the demo starts from the recording again. */

const WAXWING_KEY = /^waxwing[.-]/
const WAXWING_DB = /^waxwing-/
const WAXWING_CACHE = /^waxwing-/

/** True for a localStorage / sessionStorage key that belongs to Waxwing. */
export function isWaxwingStorageKey(key: string): boolean {
  return WAXWING_KEY.test(key)
}

/** True for an IndexedDB database or Cache Storage name that belongs to Waxwing. */
export function isWaxwingStoreName(name: string): boolean {
  return WAXWING_DB.test(name)
}

function clearWaxwingKeys(storage: Storage): void {
  const keys: string[] = []
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index)
    if (key !== null && isWaxwingStorageKey(key)) keys.push(key)
  }
  for (const key of keys) storage.removeItem(key)
}

function deleteDatabase(name: string): Promise<void> {
  return new Promise((resolve) => {
    const request = indexedDB.deleteDatabase(name)
    request.onsuccess = () => resolve()
    request.onerror = () => resolve()
    request.onblocked = () => resolve()
  })
}

function isDemoServiceWorker(registration: ServiceWorkerRegistration, demoBase: string): boolean {
  try {
    const scope = new URL(registration.scope).pathname
    return scope === demoBase || scope.startsWith(demoBase)
  } catch {
    return false
  }
}

export async function resetDemoBrowserState(): Promise<void> {
  try {
    clearWaxwingKeys(localStorage)
  } catch {
    // Private mode can refuse storage; the demo still runs from memory.
  }
  try {
    clearWaxwingKeys(sessionStorage)
  } catch {
    // Same as above.
  }
  if (typeof indexedDB !== 'undefined' && typeof indexedDB.databases === 'function') {
    const databases = await indexedDB.databases()
    await Promise.all(
      databases.map((info) => {
        if (!info.name || !isWaxwingStoreName(info.name)) return Promise.resolve()
        return deleteDatabase(info.name)
      }),
    )
  }
  if (typeof caches !== 'undefined') {
    const keys = await caches.keys()
    await Promise.all(
      keys.filter((key) => WAXWING_CACHE.test(key)).map((key) => caches.delete(key)),
    )
  }
  if (navigator.serviceWorker) {
    const demoBase = demoBaseHref(window.location)
    const registrations = await navigator.serviceWorker.getRegistrations()
    await Promise.all(
      registrations
        .filter((registration) => isDemoServiceWorker(registration, demoBase))
        .map((registration) => registration.unregister()),
    )
  }
}

/** Absolute directory of the current page, with a trailing slash, for `<base href>`. */
export function demoBaseHref(location: { pathname: string }): string {
  const path = location.pathname.replace(/\/index\.html$/i, '/')
  if (path.endsWith('/')) return path
  const cut = path.lastIndexOf('/')
  return cut === -1 ? '/' : path.slice(0, cut + 1)
}
