/**
 * The 1.0 checklist and the Stalwart admin playbook have to stay checkable.
 *
 * A checklist that never says Open is a status page. A playbook that still says "omit the
 * interval and the version holds" is the defect this change exists to close: measured on
 * Stalwart 1.0.0, 1.3.2 and 0.16.27, omission stores 90 days.
 */

import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = (relativePath: string) => readFileSync(join(ROOT, relativePath), 'utf8')

const CHECKLIST = read('docs/v1-checklist.md')
const PLAYBOOK = read('docs/stalwart-admin-playbook.md')
const README = read('README.md')

describe('docs/v1-checklist.md', () => {
  it('names Done and Open rows, so 1.0 is not a vague wait', () => {
    expect(CHECKLIST).toContain('**Done**')
    expect(CHECKLIST).toContain('**Open**')
    expect(CHECKLIST).toMatch(/does not raise the version/)
  })

  it('covers stability, data integrity, security and Stalwart compatibility', () => {
    expect(CHECKLIST).toContain('## Stability')
    expect(CHECKLIST).toContain('## Data integrity')
    expect(CHECKLIST).toContain('## Security posture')
    expect(CHECKLIST).toContain('## Stalwart compatibility')
  })

  it('is linked from the README status section', () => {
    expect(README).toContain('docs/v1-checklist.md')
  })

  it('does not exclude the browser live demo for lack of a public Stalwart', () => {
    expect(CHECKLIST).toContain('| O3 |')
    expect(CHECKLIST).toContain('#113')
    expect(CHECKLIST).toMatch(/Not a 1\.0 gate/)
    expect(CHECKLIST).not.toMatch(/Accepted\*\* as out of scope/)
    expect(CHECKLIST).not.toMatch(/Waxwing has no public Stalwart/)
  })

  it('records D4, C4 and C5 as Done and keeps T3 Open until CI runs Stalwart 1.3.2', () => {
    expect(CHECKLIST).toMatch(/\| D4 \|.*\| \*\*Done\*\* \|/)
    expect(CHECKLIST).toContain('e2e/tests/integrity.spec.ts')
    expect(CHECKLIST).toMatch(/\| C4 \|.*\| \*\*Done\*\* \|/)
    expect(CHECKLIST).toContain('DOMPurify 3.5.2')
    expect(CHECKLIST).toMatch(/\| C5 \|.*\| \*\*Done\*\* \|/)
    expect(CHECKLIST).toContain('Vite is 8.4.5')
    expect(CHECKLIST).toMatch(/\| T3 \|.*\| \*\*Open\*\* \|/)
    expect(CHECKLIST).toContain('v1.3.2')
  })
})

describe('docs/stalwart-admin-playbook.md', () => {
  it('pins a versioned zip rather than releases/latest', () => {
    expect(PLAYBOOK).toContain(['waxwing-stalwart-', '$', '{VERSION}.zip'].join(''))
    expect(PLAYBOOK).toContain(['/releases/download/', '$', '{VERSION}/'].join(''))
  })

  it('verifies checksum and provenance with --source-ref', () => {
    expect(PLAYBOOK).toContain('sha256sum -c SHA256SUMS --ignore-missing')
    expect(PLAYBOOK).toContain('gh attestation verify')
    expect(PLAYBOOK).toContain('--source-ref')
  })

  it('upgrades and rolls back with UpdateApps, and records the measured 90-day default', () => {
    expect(PLAYBOOK).toContain('"@type": "UpdateApps"')
    expect(PLAYBOOK).toContain('7776000000')
    expect(PLAYBOOK).toContain('90 days')
    expect(PLAYBOOK).toMatch(/Roll back/)
  })

  it('is linked from the README', () => {
    expect(README).toContain('docs/stalwart-admin-playbook.md')
  })
})
