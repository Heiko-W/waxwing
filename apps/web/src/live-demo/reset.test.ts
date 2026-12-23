import { afterEach, describe, expect, it } from 'vitest'
import {
  demoBaseHref,
  isWaxwingStorageKey,
  isWaxwingStoreName,
  resetDemoBrowserState,
} from './reset'

describe('demoBaseHref', () => {
  it('keeps a directory URL', () => {
    expect(demoBaseHref({ pathname: '/waxwing/demo/' })).toBe('/waxwing/demo/')
  })

  it('strips index.html', () => {
    expect(demoBaseHref({ pathname: '/waxwing/demo/index.html' })).toBe('/waxwing/demo/')
  })

  it('turns a file path into its directory', () => {
    expect(demoBaseHref({ pathname: '/demo' })).toBe('/')
  })
})

describe('Waxwing store names', () => {
  it('recognises Waxwing keys and leaves foreign origin storage alone', () => {
    expect(isWaxwingStorageKey('waxwing.theme')).toBe(true)
    expect(isWaxwingStorageKey('waxwing-demo-path')).toBe(true)
    expect(isWaxwingStorageKey('other-app.theme')).toBe(false)
    expect(isWaxwingStoreName('waxwing-auth')).toBe(true)
    expect(isWaxwingStoreName('waxwing-replica-eph-1')).toBe(true)
    expect(isWaxwingStoreName('unrelated-db')).toBe(false)
  })
})

describe('resetDemoBrowserState', () => {
  afterEach(() => {
    localStorage.clear()
    sessionStorage.clear()
  })

  it('removes Waxwing web storage and keeps every other origin key', async () => {
    localStorage.setItem('waxwing.theme', 'dark')
    localStorage.setItem('pages-analytics', 'keep-me')
    sessionStorage.setItem('waxwing-demo-path', '/mail/a')
    sessionStorage.setItem('unrelated-session', 'keep-me')

    await resetDemoBrowserState()

    expect(localStorage.getItem('waxwing.theme')).toBeNull()
    expect(localStorage.getItem('pages-analytics')).toBe('keep-me')
    expect(sessionStorage.getItem('waxwing-demo-path')).toBeNull()
    expect(sessionStorage.getItem('unrelated-session')).toBe('keep-me')
  })

  it('deletes Waxwing IndexedDB databases and leaves foreign ones', async () => {
    await openDb('waxwing-auth')
    await openDb('foreign-notes')

    await resetDemoBrowserState()

    const names = (await indexedDB.databases()).map((info) => info.name)
    expect(names).not.toContain('waxwing-auth')
    expect(names).toContain('foreign-notes')

    await deleteDb('foreign-notes')
  })
})

function openDb(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1)
    request.onsuccess = () => {
      request.result.close()
      resolve()
    }
    request.onerror = () => reject(request.error ?? new Error(`open ${name} failed`))
  })
}

function deleteDb(name: string): Promise<void> {
  return new Promise((resolve) => {
    const request = indexedDB.deleteDatabase(name)
    request.onsuccess = () => resolve()
    request.onerror = () => resolve()
    request.onblocked = () => resolve()
  })
}
