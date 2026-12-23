#!/usr/bin/env node
// Waxwing — the local pipeline (ADR-003's "CI as a script", made a pipeline).
//
//   pnpm gate          the full gate: preflight → verify → jmap integration → e2e
//   pnpm gate --fast     everything that needs neither Docker nor a browser (the pre-push hook)
//   pnpm gate --no-e2e   preflight + verify + integration (fixture up, Playwright skipped)
//
// WHY THIS EXISTS ALONGSIDE `pnpm verify`. ADR-003 made the verify scripts the gate and accepted, in
// so many words, that "correctness relies on contributors running `pnpm verify`". Four things that
// costs, and this closes:
//
//  1. **The Node version is not checked anywhere.** `.nvmrc` pinned 24 and `engines` said `>=22`, so
//     node 26 satisfied the manifest and broke the suite: it defines a global `localStorage` that is
//     `undefined` without `--localstorage-file`, which shadows jsdom's and fails 22 tests that have
//     nothing wrong with them. Measured on this machine, 2026-08-16. A gate whose failures cannot be
//     trusted is worse than no gate, so preflight refuses to run on the wrong major. The manifests
//     have since been narrowed to `">=24 <25"` and `pnpm install` enforces it (R-107/R-112); this
//     stays, because a checkout is installed once and run many times.
//  2. **B22: the `@waxwing/jmap` integration suites** `describe.skipIf` themselves away when the
//     fixture is unreachable — so they had never failed, because they had never run. They are run
//     against a live fixture AND asserted not to have been skipped, which is the only way that
//     class of hole stays closed. That stage no longer lives HERE, though: it is
//     `scripts/integration.mjs` behind `pnpm verify:integration`, and `verify:e2e` calls it. It had
//     to move, because while it lived here it was reachable only through `pnpm gate` — and the only
//     workflow that calls `pnpm gate` is `release.yml`. So on the hosted pipeline these nine tests
//     ran once per RELEASE and not once on a pull request: B22 one layer up.
//  3. **Nothing runs automatically.** `.githooks/pre-push` calls `--fast`.
//  4. **Nothing enforces that the workflows' own `uses:` lines stay SHA-pinned.** A pin nobody
//     checks is a pin someone re-tags away in a hurry; `release.yml` is the job that holds
//     `contents: write` over the published artefacts, and it calls `pnpm gate`. See
//     `checkWorkflowActionPins` for what runs it and, honestly, what does not.
//
// It stays a thin sequencer over the same pnpm scripts, exactly as ADR-003 requires, so the local
// gate and `.github/workflows/ci.yml` (live since 2026-08-17) cannot diverge: both call these
// scripts. Not literally the same list, and the difference is deliberate — ci.yml runs `verify` and
// `verify:e2e` as two PARALLEL jobs plus one step that is not in either (`check:actions:deep`,
// which needs the network). What ADR-003 requires is that the CHECKS do not drift, and they do not:
// every one of them is a pnpm script this file also calls.
//
// No dependencies — Node globals only, like the other scripts here.

import { execFileSync, spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const args = new Set(process.argv.slice(2))
const FAST = args.has('--fast')
const ONLY_ACTIONS = args.has('--check-actions')
const ONLY_NODE = args.has('--check-node')
const ONLY_NUL = args.has('--check-nul')
const NO_E2E = args.has('--no-e2e')

const results = []
let failed = null

const bold = (s) => `\u001b[1m${s}\u001b[0m`
const dim = (s) => `\u001b[2m${s}\u001b[0m`

function heading(text) {
  console.log(`\n${bold(`[ci] ${text}`)}`)
}

/** Run a pnpm script as its own stage; a non-zero exit aborts the pipeline. */
function stage(label, args, { capture = false } = {}) {
  heading(`${label} → pnpm ${args.join(' ')}`)
  const started = Date.now()
  const result = spawnSync('pnpm', args, {
    cwd: ROOT,
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    encoding: 'utf8',
    shell: process.platform === 'win32',
  })
  const seconds = Math.round((Date.now() - started) / 1000)
  if (capture && result.stdout) process.stdout.write(result.stdout)
  if (result.error) throw result.error
  const ok = result.status === 0
  results.push({ label, ok, seconds })
  if (!ok) {
    failed = `${label} (pnpm ${args.join(' ')} exited with ${result.status})`
    throw new Error(failed)
  }
  return result.stdout ?? ''
}

// ---------------------------------------------------------------------------------------------
// Preflight — the checks that make every later result trustworthy.
// ---------------------------------------------------------------------------------------------

/**
 * Every `uses:` in `.github/workflows/` must name a 40-hex commit SHA, never a tag.
 *
 * A tag is a mutable pointer. `softprops/action-gh-release@v2` is whatever `v2` points at when the
 * run starts, and moving that tag is how tj-actions/changed-files (March 2025) turned thousands of
 * repositories into a credential dump — every workflow file still reading `@v35`, every run
 * executing new code. In `release.yml` the stake is concrete: `pnpm/action-setup` runs BEFORE the
 * build and can patch the tree, `softprops/action-gh-release` runs AFTER it and holds the token
 * that uploads the zip AND the SHA256SUMS that vouches for it.
 *
 * The trailing `# vX.Y.Z` is required too, and not decoration: a bare 40-hex string is unreviewable,
 * and it is the token Dependabot rewrites alongside the SHA (.github/dependabot.yml). No comment
 * means no version to compare against when the bot proposes a bump.
 *
 * WHERE THIS RUNS. Everywhere that matters, since 90d8447: `pnpm gate`, `pnpm gate:fast` (the
 * pre-push hook) and `pnpm verify` — which is what the hosted `ci.yml` calls, so a pull request
 * that unpins an action fails its required check. The entry point is `pnpm check:actions`
 * (`ci.mjs --check-actions`), and `package.json` puts it at the end of `verify`.
 *
 * This paragraph used to say the opposite — that `verify` does NOT run it — and went on to
 * estimate the work of changing that, sixty lines above the `ONLY_ACTIONS` branch that had already
 * made it possible. Left uncorrected it is worse than no comment: it describes a hole a reader
 * would then go and re-fix.
 *
 * AND WHAT IT STILL CANNOT SEE, which is the other half of the coverage story: it reads the files
 * in `.github/workflows/` and nothing else. Pinning `actions/foo@<sha>` freezes THAT repository —
 * it does not freeze what `foo` calls at run time, and a COMPOSITE action calls things. This
 * repository shipped exactly that: `upload-pages-artifact` v3.0.1 reached
 * `actions/upload-artifact@v4`, a movable tag, from inside a job holding `pages: write`, while
 * this function reported every pin correct. `scripts/check-action-tree.mjs`
 * (`pnpm check:actions:deep`) walks that second level. It is deliberately NOT called from here:
 * it needs the GitHub API, and this function's whole value is that it is hermetic enough to sit
 * in a pre-push hook.
 */
function checkWorkflowActionPins() {
  const dir = new URL('../.github/workflows/', import.meta.url)
  const problems = []
  let pinned = 0

  for (const file of readdirSync(dir).filter((name) => /\.ya?ml$/.test(name))) {
    const lines = readFileSync(new URL(file, dir), 'utf8').split('\n')
    lines.forEach((line, index) => {
      const use = /^\s*(?:-\s+)?uses:\s*(\S+)(.*)$/.exec(line)
      if (use === null) return
      const [, reference, rest] = use
      // A path reference is this repository's own code, already covered by review; a container
      // reference is pinned by its own digest syntax and is not GitHub's resolution path at all.
      if (reference.startsWith('./') || reference.startsWith('docker://')) return

      const where = `${file}:${index + 1}`
      if (!/@[0-9a-f]{40}$/.test(reference)) {
        problems.push(`${where}  ${reference} — not a commit SHA (a tag can be moved under you)`)
      } else if (!/^\s*#\s*v\d+\.\d+\.\d+\s*$/.test(rest)) {
        // The form is EXACT on purpose. It used to be `/#\s*v/` — "contains a v somewhere" — and
        // that passed `# v4 @ 2026-03-11 — see header` sitting next to a SHA that Dependabot later
        // moved two majors, to v6.0.10, without touching the comment. Dependabot only rewrites the
        // bare `# vX.Y.Z`; a decorated comment silently opts that line out of the maintenance the
        // pin depends on, and the loose regex then certified the result as correct. A comment that
        // names the wrong version is worse than none: it is the thing a reviewer reads instead of
        // resolving the SHA.
        problems.push(
          `${where}  ${reference} —${rest.trim() === '' ? ' no' : ` \`${rest.trim()}\` is not a`} bare \`# vX.Y.Z\` comment`,
        )
      } else {
        pinned += 1
      }
    })
  }

  if (problems.length > 0) {
    console.error(
      '\n[ci] REFUSING TO RUN — a GitHub Action is not pinned to a commit SHA:\n\n' +
        `${problems.map((problem) => `    ${problem}`).join('\n')}\n\n` +
        '  Resolve the tag and pin it (the comment is what keeps the pin readable and what\n' +
        '  .github/dependabot.yml maintains):\n\n' +
        '    gh api repos/<owner>/<action>/git/ref/tags/<tag> --jq .object.sha\n' +
        '    uses: <owner>/<action>@<40-hex>  # v1.2.3\n\n' +
        '  An annotated tag answers with a tag object; dereference it with\n' +
        '  `gh api repos/<owner>/<action>/git/tags/<sha> --jq .object.sha`.\n',
    )
    process.exit(1)
  }
  console.log(`  ${pinned} workflow actions pinned to commit SHAs`)
}

// `pnpm check:actions` — the pin check on its own, so the HOSTED pull-request job enforces it too.
//
// It used to run only inside `preflight()`, i.e. only under `pnpm gate` and the pre-push hook. Both
// are local, and neither is what guards a contribution: ci.yml runs `pnpm verify`, so a pull request
// that unpinned an action back to a mutable tag would have gone green. A check that cannot fail
// where the change actually arrives is decoration.
if (ONLY_ACTIONS) {
  checkWorkflowActionPins()
  process.exit(0)
}

/**
 * A raw 0x00 byte in a tracked TEXT file takes that file out of code review.
 *
 * Git classifies a blob containing NUL as binary, and the classification is not cosmetic:
 * `git diff` and the GitHub diff view render "Binary files differ" instead of the change,
 * `git log --numstat` reports `-\t-`, `git grep` answers "Binary file … matches" with no line, and
 * `* text=auto eol=lf` from `.gitattributes` does not apply. This repository shipped five such
 * files, two of them production TSX — `AttachmentList.tsx`, which renders sender-controlled
 * filenames and builds the attachment ZIP, was among them. Every change to it arrived in a pull
 * request as an unreadable binary diff, and the codebase search that should have caught that
 * skipped the file twice during the review this check comes from.
 *
 * The fix in the source is one character (`'\0'` instead of the byte); this is the part that keeps
 * it fixed. Extension-based, because the alternative — asking git for its own classification — is
 * exactly the answer we do not want: git already thinks these files are binary, which is the bug.
 */
const BINARY_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'avif',
  'ico',
  'icns',
  'woff',
  'woff2',
  'ttf',
  'otf',
  'eot',
  'pdf',
  'zip',
  'gz',
  'tgz',
  'br',
  'wasm',
  'mp4',
  'webm',
  'ogg',
  'mp3',
  'wav',
])

function checkNoNulBytes() {
  const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'buffer' })
    .toString('utf8')
    .split('\0')
    .filter(Boolean)
  const offenders = []
  for (const file of tracked) {
    const extension = file.slice(file.lastIndexOf('.') + 1).toLowerCase()
    if (BINARY_EXTENSIONS.has(extension)) continue
    let contents
    try {
      contents = readFileSync(file)
    } catch {
      continue // a submodule, a symlink to nowhere, a file removed but still in the index
    }
    if (contents.includes(0)) offenders.push(file)
  }
  if (offenders.length > 0) {
    console.error(
      '\n[ci] raw NUL byte in a tracked text file:\n\n' +
        offenders.map((file) => `  ${file}`).join('\n') +
        '\n\n  Git treats these as BINARY: no diff in review, no `git grep` hit, no eol\n' +
        '  normalisation. Write the escape sequence instead of the byte.\n\n' +
        "  Fix:  '\\0save-all'  rather than a literal 0x00 in the string\n",
    )
    process.exit(1)
  }
  console.log(`  no NUL bytes in ${String(tracked.length)} tracked text files`)
}

// `pnpm check:nul` — on its own, so `pnpm verify` and therefore the hosted pull-request job
// enforce it, for the same reason `--check-actions` exists as its own entry point.
if (ONLY_NUL) {
  checkNoNulBytes()
  process.exit(0)
}

/**
 * `.nvmrc` is the only Node version this repository's tests are known good on. This used to be
 * the ONLY thing that said so: `engines.node` read `">=22"` and `engine-strict=true` sat in
 * `.npmrc`, which pnpm 11 does not read — so an install on node 22 or 26 printed one warning and
 * succeeded, and nothing stopped a newcomer following README's old "≥ 22" onto node 26. Both were
 * fixed with R-107/R-112 (`">=24 <25"` in every manifest, `engineStrict: true` in
 * pnpm-workspace.yaml), so a wrong major now fails at `pnpm install`. This check remains the
 * second line of defence, and it is not redundant: a checkout installed on 24 can still be RUN on
 * another major, and nothing re-installs in between.
 *
 * What that cost, measured on a fresh clone at the time: `pnpm install --frozen-lockfile` exited 0,
 * the dev server ran, and then `pnpm verify` failed 54 tests across eighteen thousand lines of
 * output that never once named the Node version. On node >= 25 a global `localStorage` exists but
 * is `undefined` without --localstorage-file, and it shadows jsdom's — which is still true, and
 * still what this check is protecting anyone from.
 *
 * This used to live inside `preflight()`, i.e. only under `pnpm gate` — the command CONTRIBUTING
 * puts at step 2, after the one that breaks. `pnpm verify` calls it directly now
 * (`pnpm check:node`), so the first thing a contributor runs is also the first thing that checks.
 */
function checkNodeVersion(next) {
  const want = readFileSync(new URL('../.nvmrc', import.meta.url), 'utf8').trim()
  const have = process.versions.node
  if (have.split('.')[0] !== want) {
    console.error(
      `\n[ci] REFUSING TO RUN — node ${have}, but .nvmrc pins ${want}.\n` +
        '\n' +
        '  This is not pedantry. On node >= 25 a global `localStorage` exists but is `undefined`\n' +
        "  without --localstorage-file, and it shadows jsdom's: dozens of tests then fail for\n" +
        '  reasons that have nothing to do with the code under test, and nothing in the output\n' +
        '  says so. A gate you cannot trust is worse than none.\n' +
        '\n' +
        `  Fix:  nvm use ${want}     (or: nvm install ${want})\n` +
        `  Then: ${next}\n`,
    )
    process.exit(1)
  }
  return { want, have }
}

// `pnpm check:node` — the version guard on its own, so `pnpm verify` fails in a second with a
// sentence a newcomer can act on, rather than in two minutes with 54 unrelated red tests.
if (ONLY_NODE) {
  const { want, have } = checkNodeVersion('pnpm verify')
  console.log(`[ci] node ${have} matches .nvmrc (${want})`)
  process.exit(0)
}

function preflight() {
  heading('preflight')
  const started = Date.now()

  const { want, have } = checkNodeVersion(`pnpm gate${FAST ? ' --fast' : ''}`)
  console.log(`  node ${have} matches .nvmrc (${want})`)

  const pnpmVersion = execFileSync('pnpm', ['--version'], { encoding: 'utf8' }).trim()
  console.log(`  pnpm ${pnpmVersion}`)

  checkWorkflowActionPins()
  checkNoNulBytes()

  // Docker is only needed by the stages that use it; report it here so a missing daemon is called
  // out at second 0 rather than after the multi-minute verify stage.
  //
  // `docker info` and NOT `docker compose version`, which is what this ran until it was tested
  // against a stopped daemon: the compose plugin is a client-side binary and answers its version
  // perfectly well with nothing listening on the socket. Preflight therefore printed "docker
  // available", the gate ran verify to completion, and the fixture failed minutes later with a
  // socket error — the exact outcome the comment above says this check exists to prevent. `info`
  // is a round trip to the daemon; it costs about 30 ms.
  let docker = false
  try {
    execFileSync('docker', ['info'], { stdio: 'ignore' })
    docker = true
  } catch {
    docker = false
  }
  console.log(`  docker ${docker ? 'available' : 'NOT available'}`)
  if (!docker && !FAST) {
    console.error(
      '\n[ci] The full pipeline needs Docker for the Stalwart fixture.\n' +
        '     Start Docker, or run `pnpm gate --fast` for the hermetic half.\n',
    )
    process.exit(1)
  }

  results.push({ label: 'preflight', ok: true, seconds: Math.round((Date.now() - started) / 1000) })
  return { docker }
}

// ---------------------------------------------------------------------------------------------
//
// The jmap integration suites (B22) used to live here as a private `integration()` function. They
// now live in `scripts/integration.mjs` behind `pnpm verify:integration`, because a stage that only
// `pnpm gate` can reach is a stage the hosted pull-request job never runs — and `pnpm gate` is
// called by `release.yml` alone. `verify:e2e` runs it as one of its stages, so `ci.yml` picks it up
// without a line of YAML changing.
//
// ---------------------------------------------------------------------------------------------

function summarise() {
  const width = Math.max(...results.map((r) => r.label.length), 10)
  console.log(`\n${bold('[ci] summary')}`)
  for (const { label, ok, seconds } of results) {
    console.log(`  ${ok ? '✓' : '✗'} ${label.padEnd(width)} ${dim(`${seconds}s`)}`)
  }
  const total = results.reduce((sum, r) => sum + r.seconds, 0)
  console.log(dim(`  ${Math.floor(total / 60)}m ${total % 60}s total`))
}

try {
  preflight()
  stage('verify (typecheck, lint, tests, build, size budget, live demo)', ['verify'])

  if (!FAST) {
    if (NO_E2E) {
      // The integration suites on their own, because they are the half of the Docker work that is
      // not Playwright. `verify:e2e` runs the same script as one of its stages, so the full gate
      // must NOT also run it here or it would run twice.
      stage('jmap integration suites (B22)', ['verify:integration'])
      console.log('\n[ci] --no-e2e: skipping the Playwright suites.')
    } else {
      stage('e2e (Docker fixture + jmap integration + seven Playwright suites)', ['verify:e2e'])
    }
  }

  summarise()
  console.log(
    `\n[ci] ${bold('PASSED')} — ${FAST ? 'the hermetic half' : 'the full gate'}. ${
      FAST ? 'Run `pnpm gate` before a release or after touching sync/e2e.' : ''
    }`,
  )
} catch (error) {
  summarise()
  console.error(`\n[ci] ${bold('FAILED')} — ${failed ?? error.message}`)
  // Leave nothing running: a fixture left up reshapes the next run's results.
  spawnSync('pnpm', ['e2e:server:down'], { cwd: ROOT, stdio: 'ignore' })
  process.exit(1)
}
