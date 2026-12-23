/**
 * GitHub Pages serves docs/site/404.html for a missing demo deep link. The fallback
 * used to load spa-fallback.js with a relative src, which resolved against the deep
 * path and 404ed. These tests pin the inline fallback that replaced it.
 */

import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const PAGE = resolve(dirname(fileURLToPath(import.meta.url)), '../docs/site/404.html')
const html = readFileSync(PAGE, 'utf8')

describe('project-site 404 fallback', () => {
  it('does not load a relative spa-fallback.js', () => {
    expect(html).not.toMatch(/<script\b[^>]*\bsrc\s*=/i)
  })

  it('inlines a fallback that stores the demo deep link and returns to /demo/', () => {
    const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1]
    expect(script).toBeTruthy()

    const stored = new Map<string, string>()
    let replaced: string | undefined
    const sessionStorage = {
      setItem(key: string, value: string) {
        stored.set(key, value)
      },
    }
    const location = {
      pathname: '/waxwing/demo/mail/a',
      search: '',
      hash: '',
      replace(url: string) {
        replaced = url
      },
    }

    const run = new Function('location', 'sessionStorage', script ?? '')
    run(location, sessionStorage)

    expect(stored.get('waxwing-demo-path')).toBe('/mail/a')
    expect(replaced).toBe('/waxwing/demo/')
  })

  it('leaves a non-demo miss alone', () => {
    const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1]
    let replaced: string | undefined
    const location = {
      pathname: '/waxwing/missing',
      search: '',
      hash: '',
      replace(url: string) {
        replaced = url
      },
    }
    const run = new Function('location', 'sessionStorage', script ?? '')
    run(location, { setItem() {} })
    expect(replaced).toBeUndefined()
  })
})
