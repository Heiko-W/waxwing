// Waxwing bundle-size budgets — enforced by `pnpm size` / `pnpm verify` (P0.5,
// NFR-PERF-01 / NFR-PERF-03), locally and in the hosted `verify` job since 2026-08-17.
//
// Run with `pnpm size`, which builds apps/web FIRST (size-limit only measures files,
// it does not build) and then runs size-limit against the emitted bundle. A budget
// overrun exits non-zero, failing `pnpm verify`.
//
// Only the apps/web critical-path budget is ENFORCED today. The per-package library
// budgets are DEFERRED: `pnpm size` builds only apps/web, so pointing at
// packages/*/dist would measure a stale (or missing) artifact. Documented targets:
//
//   { name: '@waxwing/jmap (gzip)',      path: 'packages/jmap/dist/**/*.js',      limit: '15 KB', gzip: true },
//   { name: '@waxwing/mail-html (gzip)', path: 'packages/mail-html/dist/**/*.js', limit: '25 KB', gzip: true },
//
// ── WHAT IS MEASURED, AND WHY IT IS NOT JUST `index-*.js` (fixed in M3.7) ──────────────────
//
// The budget is "initial JS" — everything the browser must fetch and execute before first
// paint. Until M3.7 this was measured as `index-*.js` alone, on the assumption of a single
// eager entry chunk. That assumption expired: the emitted `index.html` now `modulepreload`s
// FOUR further chunks that the entry chunk *statically* imports (React/jsx-runtime, the UI
// primitives, i18next, initReactI18next). They are part of the initial load in every sense
// that matters, and measuring the entry alone under-reported it by ~21 KB gz — a budget that
// SHRANK by 17 KB while the code merely moved sideways. The old config predicted exactly this
// ("If a vendor chunk is introduced later, index-*.js would UNDERCOUNT the initial load —
// re-widen to enumerate all eager chunks then"), so: re-widened.
//
// The rule is now inverted, deliberately, so it fails SAFE. Everything under `assets/` counts
// as initial JS *unless it is explicitly excluded as a lazy chunk*. A new eager chunk is
// therefore counted automatically; a new LAZY chunk has to be named here, which is a change a
// reviewer can see. The alternative — listing the eager chunks — silently under-counts the day
// the bundler splits out one more.
//
// The exclusions below are the route/dialog chunks loaded via `import()` (NFR-PERF-03) and the
// lazy i18n locale bundles. Keep them in step with the `lazy(() => import(...))` call sites.

export default [
  {
    name: 'apps/web initial JS (all eager chunks, gzip)',
    path: [
      'apps/web/dist/assets/*.js',
      // Lazy route screens (app/shell/AppShell.tsx).
      '!apps/web/dist/assets/SettingsPage-*.js',
      '!apps/web/dist/assets/ContactsPage-*.js',
      // Lazy composer + its editor engine (compose/, loaded only once a draft is open).
      '!apps/web/dist/assets/ComposerHost-*.js',
      '!apps/web/dist/assets/squire-adapter-*.js',
      // Lazy dialogs.
      '!apps/web/dist/assets/OutboxProblemsDialog-*.js',
      '!apps/web/dist/assets/InstallDialog-*.js',
      // The contacts import/export dialog (contacts/, M4.3, FR-CON-06) and the jscontact conversion
      // RUNTIME it drives — the latter split into a chunk of its OWN via contact-io's
      // `import('./jscontact-runtime')`, so the ~26 KB vCard⇄JSContact converter is fetched only when
      // a user imports/exports and never touches the entry OR the ContactsPage read chunk.
      '!apps/web/dist/assets/ContactImportExportDialog-*.js',
      '!apps/web/dist/assets/jscontact-runtime-*.js',
      // The contacts CSS-module class map, split into a shared chunk the day a SECOND lazy chunk (the
      // import/export dialog) started importing `contacts.module.css` alongside `ContactsPage`. It is a
      // dependency of those two lazy chunks only — never modulepreloaded by index.html — so it loads
      // with the contacts area, not at first paint.
      '!apps/web/dist/assets/contacts.module-*.js',
      // The raw .eml source view (mail/, M3.9) — opened from the reading pane's overflow menu.
      '!apps/web/dist/assets/MessageSourceDialog-*.js',
      // The phishing-friction interstitial (mail/, M3.9, FR-RD-08) — raised only by a link whose
      // text names a host the link does not go to.
      '!apps/web/dist/assets/LinkWarningDialog-*.js',
      // Lazy keyboard overlays (shortcuts/, M3.8): the ⌘K palette (with its fuzzy matcher) and the
      // `?` cheat-sheet. The registry + dispatcher stay eager; these two surfaces do not.
      '!apps/web/dist/assets/CommandPalette-*.js',
      '!apps/web/dist/assets/ShortcutHelp-*.js',
      // The attachment archiver (mail/, M5.3): `client-zip` plus the naming rules, fetched only when
      // a reader asks to save a message's attachments as one file.
      '!apps/web/dist/assets/attachment-zip-*.js',
      // The TNEF decoder (mail/, M5.21): fetched only when a reader opens a `winmail.dat`, which
      // most mailboxes never see.
      '!apps/web/dist/assets/tnef-*.js',
      // The calendar screen (calendar/, M5.6) — a route chunk, like contacts and settings.
      '!apps/web/dist/assets/CalendarPage-*.js',
      // The files screen (files/, M5.7) — likewise.
      '!apps/web/dist/assets/FilesPage-*.js',
      // The send-later picker (compose/, M5.4): presets plus the window validation.
      '!apps/web/dist/assets/ScheduleSendDialog-*.js',
      // The send-options sheet (compose/, M-11): priority, delivery receipt, TLS-only. Opened from
      // the composer footer, and by the great majority of messages never opened at all.
      '!apps/web/dist/assets/SendOptionsDialog-*.js',
      // "Attach from Files" (compose/, D-5) and the files client it browses with. `files-client`
      // became a chunk of its OWN the day a SECOND lazy chunk started importing it — the same split
      // `contacts.module` went through. It is a dependency of two lazy chunks and is not
      // modulepreloaded by index.html, so it loads with the picker or the files screen, never at
      // first paint.
      '!apps/web/dist/assets/AttachFromFilesDialog-*.js',
      '!apps/web/dist/assets/files-client-*.js',
      // The `.eml` import dialog (mail/, M5.3) — restoring an archived message is a rare, deliberate act.
      '!apps/web/dist/assets/EmlImportDialog-*.js',
      // The calendar's write surfaces (calendar/, K-1…K-5): the event editor, the facts panel it
      // shares with the detail view, the recurrence vocabulary, the ICS importer, and the client
      // itself. `calendar-client` and `event-recurrence` became chunks of their own once a SECOND
      // lazy chunk imported them — the same split `files-client` went through.
      //
      // Checked the way that split has to be checked, because the inverted rule means a wrong entry
      // here hides real weight: none of the five is imported by `index-*.js`. They appear in that
      // chunk only as STRINGS inside Vite's preload dependency lists, which is what a dynamic import
      // of a route looks like from the entry side. `index.html` modulepreloads none of them.
      '!apps/web/dist/assets/EventDialog-*.js',
      '!apps/web/dist/assets/EventFacts-*.js',
      '!apps/web/dist/assets/IcsImportDialog-*.js',
      '!apps/web/dist/assets/calendar-client-*.js',
      '!apps/web/dist/assets/event-recurrence-*.js',
      // Sharing (sharing/, S-1…S-4): the generic dialog and the mailbox-specific wrapper. Reached
      // from a folder's or a file's menu; the great majority of sessions never open either.
      '!apps/web/dist/assets/ShareDialog-*.js',
      '!apps/web/dist/assets/MailboxShareDialog-*.js',
      // The calendar and address-book bindings of the same dialog (S-2), reached from a share icon
      // on a rail row — and the two ROLE-SPEC modules they share with their rails. `calendar-roles`
      // and `addressbook-roles` became chunks of their own the moment a second lazy chunk imported
      // them, the same split `files-client`, `contacts.module` and `calendar-client` went through.
      // They carry the `-roles` suffix so the globs below cannot also swallow a future eager
      // `calendar-…` or `addressbook-…` chunk, which is the way this file fails silently.
      //
      // Checked the way the inverted rule demands, because a wrong entry here hides real weight:
      // neither `CalendarShareDialog` nor `AddressBookShareDialog` is named in `index-*.js` at all,
      // and `calendar-roles-*`/`addressbook-roles-*` appear there ONLY as strings inside Vite's
      // `__vite__mapDeps` preload table — which is what a dynamic import of a route looks like from
      // the entry side. `index.html` modulepreloads none of the four (it preloads exactly
      // `initReactI18next`, `ui`, `sync` and `dist`).
      '!apps/web/dist/assets/CalendarShareDialog-*.js',
      '!apps/web/dist/assets/CalendarLinkDialog-*.js',
      '!apps/web/dist/assets/calendar-link-client-*.js',
      '!apps/web/dist/assets/AddressBookShareDialog-*.js',
      '!apps/web/dist/assets/calendar-roles-*.js',
      '!apps/web/dist/assets/addressbook-roles-*.js',
      // Lazy i18n locale bundles (one per language, fetched on demand).
      '!apps/web/dist/assets/common-*.js',
    ],
    limit: '300 KB',
    gzip: true,
  },
]
