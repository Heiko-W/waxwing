import { describe, expect, it, vi } from 'vitest'
import { flushOpenEditors, registerEditorFlush } from './editor-flush-registry'

describe('editor flush registry', () => {
  it('runs every registered flush and stops after unregister', () => {
    const first = vi.fn()
    const second = vi.fn()
    const stopFirst = registerEditorFlush(first)
    registerEditorFlush(second)

    flushOpenEditors()
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledTimes(1)

    stopFirst()
    flushOpenEditors()
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledTimes(2)
  })
})
