import { describe, expect, it } from 'vitest'
import { demoBaseHref } from './reset'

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
