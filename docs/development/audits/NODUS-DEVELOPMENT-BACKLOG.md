# Nodus development backlog

**Source:** [`NODUS-CODEBASE-AUDIT.md`](NODUS-CODEBASE-AUDIT.md)
**Date:** 2026-11-29
**Status:** proposal only. Nothing here is approved, scheduled, or created as a GitHub issue.

Priorities follow the audit scale (P0–P3). Complexity: XS, S, M, L, XL. Evidence: **V** verified, **S** strong, **X** speculative. Every item names the findings it resolves and the dependencies that must land first.

## Summary

| ID | Title | Type | Priority | Complexity | Evidence |
|---|---|---|---|---|---|
| NB-01 | In-memory note ID/path index to remove whole-vault scans | performance/architecture | P1 | L | V |
| NB-02 | Reduce save-path work: local summary patch, quieter refresh, debounced recovery writes | performance | P1 | L | V/S |
| NB-03 | CI baseline across Windows, macOS and Linux | testing/DevEx | P1 | L | V |
| NB-04 | Trash and undo for note, folder and attachment deletion | feature/data safety | P1 | L | V |
| NB-05 | Enforce Node 24 and make Windows lock release version-robust | bug/DevEx | P1 | S | V |
| NB-06 | Make backup complete or explicitly report omissions | bug/data integrity | P1 | M | V/S |
| NB-07 | Execute and record Windows manual qualification | testing/cross-platform | P1 | L | V |
| NB-08 | Focus management for view switches, table editing and dialogs | accessibility | P2 | M | V |
| NB-09 | Command palette must not report cancelled navigation as success | bug | P2 | S | V |
| NB-10 | Session token and CSP/framing protection for the local API | security | P2 | M | V |
| NB-11 | Database schema lifecycle: delete database/property/option, change type | feature | P2 | L | V |
| NB-12 | Documentation truth pass | documentation | P2 | S | V |
| NB-13 | Decide and execute the responsive editor branch disposition | process/feature | P2 | M | V |
| NB-14 | Self-host UI fonts and remove unused dependency | privacy/performance | P2 | S | V |
| NB-15 | Code-split the workspace views | performance | P2 | M | V |
| NB-16 | Make the test runner deterministic and typecheck all tests | testing | P2 | M | V |
| NB-17 | Add a DOM interaction test layer for critical UI flows | testing | P2 | L | V |
| NB-18 | Search UX and accessibility polish | UX/accessibility | P2 | M | V |
| NB-19 | Stop graph layout recomputation on node selection | performance | P2 | S | S |
| NB-20 | Add a top-level error boundary with recovery | reliability | P2 | S | V |
| NB-21 | Replace native `window.confirm` with the shared dialog | UX | P2 | S | V |
| NB-22 | Database record detail surface | feature | P2 | L | S |
| NB-23 | Live-reload externally changed notes in the editor | feature | P2 | M | V |
| NB-24 | Bounded retention and cleanup for import/copy journals | storage/technical debt | P2 | M | V |
| NB-25 | Preview-bound, mode-aware restore | data integrity/security | P2 | M | V |
| NB-26 | Tests for sync resolution HTTP routes | testing | P3 | S | S |
| NB-27 | One reserved-name predicate for storage paths and scan | refactor/bug prevention | P2 | S | S |
| NB-28 | Lint and format tooling with CI enforcement | DevEx | P3 | S | V |
| NB-29 | Export progress and cancellation | feature | P3 | L | V |
| NB-30 | Attachment orphan report and cleanup | feature | P3 | M | S |
| NB-31 | Persistent search index (beyond the note index) | performance/feature | P2 | L | V |
| NB-32 | Packaged desktop shell (Tauri or Electron) | strategic | P3 | XL | V |

---

## P1 — do first

### NB-01 — In-memory note ID/path index

- **Type:** performance / architecture
- **Priority:** P1
- **Complexity:** L
- **Evidence:** VERIFIED (`src/storage/fs/vault.ts:3601-3634`, `:3504-3540`)
- **Problem:** every `readNote`, `readNoteWithHash`, `replaceNote`, `deleteNote`, relation lookup and many API reads walks the vault and parses every `.md` file to find one ID. A 5,000-note vault does thousands of reads and YAML parses per note open/save; the roadmap already records ~4.5 s for database row reads at that size.
- **Expected:** lookup is O(1) from a validated index; misses and duplicates still fail with the same error codes; external filesystem changes invalidate the entry.
- **Scope:** a vault-scoped, lazily built `Map<id, {path, hash, mtime, size}>` inside `FileSystemVault`; path→id and id→path; invalidate on create/replace/move/delete/import/restore and on a stat mismatch; rebuild on health failure; keep all public contracts unchanged. Do not persist the index in v1 of this work.
- **Acceptance criteria:**
  - Opening/saving a note does not read unrelated note files (assert with a wrapped `readFile` counter in tests).
  - Duplicate-ID detection remains vault-wide and returns `DUPLICATE_ID`.
  - External rename/delete is detected on the next operation and repaired or reported.
  - Existing storage/UI tests pass unchanged.
  - A benchmark records open/save at 500/5,000 notes before and after.
- **Tests:** unit tests for index population/invalidations; race test with external edits; duplicate IDs; conditional write still uses the raw hash; benchmark in `benchmark/`.
- **Dependencies:** none, but best after NB-16 so the test runner is deterministic.
- **Risk:** stale index after an external edit → always verify hash/stat before a conditional write and fall back to a scan on mismatch.

### NB-02 — Reduce save-path work

- **Type:** performance
- **Priority:** P1
- **Complexity:** L
- **Evidence:** VERIFIED / STRONG (`ui/src/App.tsx:1075`, `:435-452`, `:1369-1392`; `ui/src/BacklinksPanel.tsx:31-33`; `ui/src/Editor.tsx:241`; `ui/src/useNoteSearch.ts:29-30`)
- **Problem:** after each autosave Nodus refetches the entire note list, re-runs search, reloads backlinks with a loading reset, and (per keystroke) writes a full draft record to IndexedDB. No component is memoized, and the word count splits the whole document on every render.
- **Expected:** a save updates the affected summary locally; dependent panels keep previous data visible while refreshing; the recovery journal is debounced with forced flush on blur/save/unload; typing does not re-render the sidebar tree.
- **Scope:** use the save response (title/path/hash/updatedAt) to patch `notes`; make `refreshNotes` opt-in for structural changes only; add `React.memo` to `Sidebar`/`PageTree` and stabilize callbacks; memoize `wordCount`; debounce journal writes (~750–1000 ms) and flush on save/blur; change `BacklinksPanel` to a soft-refresh state.
- **Acceptance criteria:**
  - One autosave performs zero `GET /api/notes` calls and does not reset the search revision unless title/path changed.
  - Backlinks keep the previous list visible with `aria-busy` while refreshing.
  - Typing 100 characters produces at most a small bounded number of IndexedDB writes, not 100.
  - Sidebar/tree do not re-render on body-only edits (React Profiler or render counter test).
  - Confidentiality of draft recovery is unchanged.
- **Tests:** UI unit tests for local patch and journal debounce; Playwright save-flow timing/assertions; regression for backlinks.
- **Dependencies:** NB-01 for maximum benefit, but independently shippable.
- **Risk:** local patching can drift from server truth (e.g. rename collision); always reconcile from the save response and refresh on conflict.

### NB-03 — CI baseline across Windows, macOS and Linux

- **Type:** testing / DevEx
- **Priority:** P1
- **Complexity:** L
- **Evidence:** VERIFIED (no `.github/`; `docs/ROADMAP.md:172`)
- **Problem:** every gate is manual. The serial suite passes (1,764 passed / 85 skipped) but the default parallel run is red with 5 s timeouts, and platform-specific code has no automated evidence.
- **Expected:** a pull-request workflow that installs with the pinned pnpm, runs typecheck, build, the unit suite with deterministic settings, and a separate native/browser job; required checks enabled only after stability.
- **Scope:** Ubuntu + macOS + Windows matrix; Node 24; pnpm cache; `pnpm install --frozen-lockfile`; `typecheck`; `build`; `vitest run` with a 30 s timeout and a worker cap; separate `test:executor-lock` job with the native toolchain; cached Playwright Chromium job for the core smokes; upload failure artifacts.
- **Acceptance criteria:**
  - A deliberately broken type/build/test fails the PR on all three OSes.
  - The default suite is green in CI without `--maxWorkers=1`.
  - Native addon job builds and runs on Windows and macOS.
  - Browser smoke runs on at least one OS per PR and all three nightly.
  - Job durations are recorded; required checks are enabled only when stable for a week.
- **Tests:** the workflow itself plus one canary failure PR.
- **Dependencies:** NB-16 for deterministic timeouts; NB-05 for engine guard.
- **Risk:** CI cost/flakiness; start with a nightly full matrix and a PR subset.

### NB-04 — Trash and undo for deletion

- **Type:** feature / data safety
- **Priority:** P1
- **Complexity:** L
- **Evidence:** VERIFIED (`ui/src/NoteDialogs.tsx:131`, `ui/src/PageTree.tsx:667`, `ui/src/AttachmentBrowser.tsx:143`)
- **Problem:** notes, folders and attachments are permanently removed. A misclick is unrecoverable without a backup.
- **Expected:** deletion moves the resource to a vault-local trash (or an undo window) and offers restore; permanent deletion is explicit.
- **Scope:** decide between (a) `.nodus/trash/` with metadata and a retention policy, or (b) an in-memory undo buffer plus a trash on app close. A vault-local trash is more robust and survives reloads; it must be excluded from ordinary scans/backups (or explicitly included with a manifest kind), and it must not break portable export semantics. Add `Trash` view or a Settings section, restore/empty actions, and reference warnings.
- **Acceptance criteria:**
  - Delete note/folder/attachment is reversible for the retention window.
  - Restore preserves IDs, paths, frontmatter, relations and links; conflicts are reported, not silently overwritten.
  - Trash is hidden from search/graph/tasks/backup unless explicitly included.
  - Permanent delete requires a second confirmation and reports what will be lost.
  - Storage contracts and backup/export manifests are versioned if trash becomes a resource.
- **Tests:** storage round-trip; UI delete→trash→restore; reload persistence; conflict on restore; backup exclusion; folder subtree restore.
- **Dependencies:** none; coordinate with NB-25 (restore semantics) and NB-24 (retention).
- **Risk:** trash must not become a second uncontrolled data store; bound size/age.

### NB-05 — Enforce Node 24 and version-robust Windows lock release

- **Type:** bug / DevEx
- **Priority:** P1
- **Complexity:** S
- **Evidence:** VERIFIED (Node 22.12: `storage-root-lock` 6/6 fail; Node 24.19: 8/8 pass; `src/storage/fs/root-lock.ts:148-155`; `package.json:9-10`)
- **Problem:** on Node 22, `lstat().dev` is `0` while `handle.stat().dev` is nonzero on Windows, so `releaseProcessLock` always concludes "ownership changed" **after a successful write**. The user sees "the operation may have completed; do not retry", which is data-loss language for a successful save. The engine is declared but not enforced.
- **Expected:** unsupported Node versions fail fast with one clear message; supported Node versions release the lock reliably; an identity check does not depend on a platform field that may be zero.
- **Scope:** add a `globalSetup`/preflight that throws `Nodus requires Node >=24 (found X)`; optionally `.npmrc engine-strict=true`; make lock identity compare only fields that are meaningful (`ino` and size, plus `dev` only when both are nonzero); add a Node-version test or documented CI matrix.
- **Acceptance criteria:**
  - `pnpm test`/`pnpm dev` on Node 22 stops with a clear version message before any test runs.
  - Node 24 root-lock tests pass on Windows and macOS.
  - A lock release never reports "ownership changed" solely because one side reports `dev = 0`.
  - Tests cover the zero-dev case with a mocked stat or a platform fixture.
- **Tests:** unit test for the identity predicate; CLI preflight test; CI matrix.
- **Dependencies:** none.
- **Risk:** weakening identity checks could mask a real replacement; keep `ino` and byte comparison mandatory.

### NB-06 — Make backup complete or explicitly report omissions

- **Type:** bug / data integrity
- **Priority:** P1
- **Complexity:** M
- **Evidence:** VERIFIED / STRONG (`src/storage/fs/vault.ts:3504-3506`, `:1849-1864`; `src/storage/fs/scan.ts:77-99`; `src/storage/fs/folders.ts:26`; `src/storage/backup/backup.ts:354-556`)
- **Problem:** three independent completeness gaps: (1) symlinked/out-of-tree notes are skipped silently; (2) a case-only `attachments` rename can make all managed attachments look like ordinary folder content and be omitted; (3) `validateBackup` ignores unmanifested extra files, so a merged/stale backup validates as complete.
- **Expected:** either include every supported resource or fail/report explicitly; a backup manifest describes exclusions; validation rejects unexpected files.
- **Scope:** propagate `walkVault` issues through `parseNotesStrict`/`snapshot` (at least `UNSAFE_PATH`); add an `excluded[]` section to the backup manifest with a version bump; enforce case-insensitive reserved names in `scan.ts`/`folders.ts`/`attachments.ts` via one shared predicate; walk the backup root and reject files not listed; keep legacy manifests readable.
- **Acceptance criteria:**
  - A symlinked note either appears in the backup or the backup fails/reports it; no silent omission.
  - `attachments`/`Attachments` are the same managed namespace on NTFS/APFS.
  - An extra `notes/foo.md` invalidates the backup with a clear issue.
  - Existing v1–v7 backups still validate and restore.
  - A restore drill test recreates every resource type.
- **Tests:** symlink fixture; case-only rename fixture; extra-file fixture; manifest v8 compatibility; restore round-trip.
- **Dependencies:** NB-27 (shared predicate).
- **Risk:** stricter validation may reject backups users already have; version the rule and report rather than silently failing.

### NB-07 — Execute and record Windows manual qualification

- **Type:** testing / cross-platform
- **Priority:** P1
- **Complexity:** L
- **Evidence:** VERIFIED (`docs/development/windows-qualification.md:3-8`; `docs/windows-development.md:3-4`; 53 journal tests skipped)
- **Problem:** the Windows acceptance checklist has never been executed. Automated evidence covers a subset; long paths, Unicode, case-only renames, OneDrive, drive changes, crash recovery and the native install are unverified.
- **Expected:** every checklist row has an evidence link (log/screenshot), a dated result, OS build, Node/pnpm version, filesystem and vault path; failures become issues.
- **Scope:** run the checklist on fixed NTFS; automate what can be automated (long paths, Unicode, case-only rename, watcher); record the rest with artifacts; document known unsupported cases (copy journal) explicitly.
- **Acceptance criteria:**
  - `windows-qualification.md` sign-off table is complete with evidence.
  - At least the note lifecycle, save persistence, vault reopen, external changes, watcher, attachments, search, recovery and Unicode sections pass or have filed defects.
  - No "platform accepted" claim is made from the automated suite alone.
- **Dependencies:** NB-03 (CI) and NB-05.
- **Risk:** manual effort; split into a first pass that finds blockers and a second after fixes.

---

## P2 — next

### NB-08 — Focus management package

- **Type:** accessibility
- **Priority:** P2
- **Complexity:** M
- **Evidence:** VERIFIED (`ui/src/App.tsx:735-738,1828-1830`; `ui/src/DatabasesView.tsx:1110-1134,1960-1966`; `ui/src/CommandPalette.tsx:561-566`)
- **Problem:** cancelling a palette navigation, switching views, and entering/leaving a table cell editor all lose focus.
- **Expected:** focus moves to the new view heading or the originating control, with a polite announcement; cancellation restores the previous focus.
- **Acceptance criteria:** keyboard-only path for each flow; `document.activeElement` assertions in a DOM test; no focus trap regressions.
- **Dependencies:** NB-09, NB-17.
- **Complexity note:** small code changes, but needs the DOM test layer to prevent regressions.

### NB-09 — Palette cancellation semantics

- **Type:** bug
- **Priority:** P2
- **Complexity:** S
- **Evidence:** VERIFIED (`ui/src/App.tsx:735-738`; `ui/src/CommandPalette.tsx:561-566`)
- **Problem:** the palette closes and suppresses focus restoration when the user cancels "Discard unsaved changes?".
- **Expected:** commands return a typed outcome (`done`, `cancelled`, `failed`); cancelled keeps the palette open or restores focus and shows no success.
- **Acceptance criteria:** cancel from a dirty note leaves the palette open and focus in the palette; no note opens; tests cover note and folder commands.
- **Dependencies:** NB-08.

### NB-10 — Session token and CSP/framing protection

- **Type:** security
- **Priority:** P2
- **Complexity:** M
- **Evidence:** VERIFIED (`src/ui-server/api.ts:2668-2670`, `ui/index.html`)
- **Problem:** the API accepts requests without `Origin`; the app document has no CSP or `frame-ancestors`.
- **Expected:** every `/api` request carries a per-server capability token; the document cannot be framed; a strict CSP limits scripts/styles/images/fonts.
- **Scope:** generate a token at server start, inject via a meta tag or bootstrap endpoint, require `X-Nodus-Session`, validate `Host`, reject `Sec-Fetch-Site: cross-site`; add `frame-ancestors 'none'`/`X-Frame-Options`; allow only self + the font origin (or self-hosted fonts after NB-14).
- **Acceptance criteria:** requests without the token are 401; cross-site framed load is blocked; the app works in dev and preview; Playwright smoke passes.
- **Dependencies:** NB-14 if fonts become self-hosted.
- **Risk:** token injection must not leak into static assets or logs.

### NB-11 — Database schema lifecycle

- **Type:** feature
- **Priority:** P2
- **Complexity:** L
- **Evidence:** VERIFIED (roadmap L-14/L-15; UI has no delete paths)
- **Problem:** users can create and rename schemas/properties/options but cannot delete a database, delete a property/option, or change a property type. Orphan views and unused properties accumulate.
- **Expected:** explicit, confirmed deletion with impact preview; type changes either migrate values or are blocked with a clear explanation; saved views that reference removed properties are diagnosed/repaired.
- **Scope:** API + storage methods, dependency scan, confirmation token, backup before destructive change, UI in schema editor; versioned schema if needed.
- **Acceptance criteria:** delete database removes/archives its views consistently; property deletion reports affected views/rows; option deletion reports affected values; type change either migrates or refuses; tests cover each.
- **Dependencies:** NB-25 (restore semantics) for a safety net.
- **Risk:** destructive schema edits need a recovery path; do not silently drop values.

### NB-12 — Documentation truth pass

- **Type:** documentation
- **Priority:** P2
- **Complexity:** S
- **Evidence:** VERIFIED (`PRODUCT.md:36-49`; `docs/storage.md:379-402`; `docs/editor.md:78`; `src/storage/backup/backup.ts:1095`)
- **Problem:** docs describe an older product and can mislead contributors/agents.
- **Expected:** every capability claim matches code, or is marked experimental/deferred; version numbers match constants.
- **Acceptance criteria:** PRODUCT/README/storage/editor corrected; a short "status source of truth" note; grep check for stale phrases; no claim of sync/UI features that are not wired.
- **Dependencies:** none (quick win).

### NB-13 — Responsive editor branch disposition

- **Type:** process / feature
- **Priority:** P2
- **Complexity:** M
- **Evidence:** VERIFIED (`origin/feat/responsive-editor-redesign` has `f481096` and `test/ui-editor-split-layout.test.tsx`, not in main; PR #41 merged only a narrow split-preview fix)
- **Problem:** a substantial editor redesign exists only on a branch based before PR #39; it will drift and its tests are not in the main suite.
- **Expected:** a decision: rebase/merge with review, or close and document why. Do not merge blindly; the branch predates the Windows remediation.
- **Acceptance criteria:** branch either merged through a reviewed PR with tests passing, or explicitly archived with a rationale.
- **Dependencies:** NB-03 to prove the merged result.
- **Risk:** conflict-heavy rebase; treat as a feature PR with design review.

### NB-14 — Self-host fonts and remove unused dependency

- **Type:** privacy / performance
- **Priority:** P2
- **Complexity:** S
- **Evidence:** VERIFIED (`ui/index.html:28-33`; `package.json:47`)
- **Problem:** the app contacts Google Fonts on every launch and falls back to system fonts offline; `@fontsource-variable/geist` is installed but unused.
- **Expected:** fonts served locally, no third-party request, deterministic metrics offline.
- **Acceptance criteria:** no `fonts.googleapis.com` request in Playwright; visual smoke passes; unused package removed; bundle/first-paint measured.
- **Dependencies:** NB-10 for CSP alignment.

### NB-15 — Code-split workspace views

- **Type:** performance
- **Priority:** P2
- **Complexity:** M
- **Evidence:** VERIFIED (`dist/assets/App-*.js` 755 KB; `main.tsx` lazy-loads only App/Landing)
- **Problem:** databases, graph, settings, templates, conflicts and the command palette load before the first note renders.
- **Expected:** the editor and sidebar load first; heavy views load on demand with skeletons.
- **Acceptance criteria:** initial workspace chunk reduced; view navigation still works offline; no layout shift; bundle analysis recorded.
- **Dependencies:** NB-03 for bundle-size regression checks.

### NB-16 — Test runner determinism and complete typecheck

- **Type:** testing
- **Priority:** P2
- **Complexity:** M
- **Evidence:** VERIFIED (5 timeouts under 166 workers; `tsconfig.json` excludes `.tsx`; only 6 of 23 `.tsx` tests included; native addon required)
- **Problem:** default `pnpm test` is red under load, 17 test files are not typechecked, and a clean clone needs an unused native addon.
- **Expected:** `pnpm test` is green on a clean Node 24 checkout without a native build; deterministic timeouts; all tests typechecked.
- **Scope:** `testTimeout`/`hookTimeout` (30 s), worker cap or `pool: 'forks'` tuning; `describe.skipIf(!existsSync(addon))` or exclude the executor suite from default; add `test/**/*.tsx` to the UI tsconfig; add `@vitest/coverage-v8` with ratcheting thresholds.
- **Acceptance criteria:** clean clone → install → test passes; `typecheck` covers every test; coverage report produced; no test weakened to pass.
- **Dependencies:** NB-05.

### NB-17 — DOM interaction test layer

- **Type:** testing
- **Priority:** P2
- **Complexity:** L
- **Evidence:** VERIFIED (19/23 `.tsx` tests use `renderToStaticMarkup`; no DOM library)
- **Problem:** keyboard, focus, dialog and virtualized-table behavior is only covered by Playwright scripts that are not run automatically.
- **Expected:** a small `happy-dom`/Testing Library layer for high-risk components, plus axe checks.
- **Scope:** start with App shell focus, command palette, database table editing, delete dialogs, and search; do not rewrite all SSR tests.
- **Acceptance criteria:** at least five high-risk flows have interaction tests; `@axe-core` reports no serious violations for the shell; CI runs them.
- **Dependencies:** NB-03, NB-16.

### NB-18 — Search UX and accessibility polish

- **Type:** UX / accessibility
- **Priority:** P2
- **Complexity:** M
- **Evidence:** VERIFIED (`PageTree.tsx:541-560`; `useNoteSearch.ts:29-30`; `searchPersistence.ts:61-66`)
- **Problem:** skeleton flicker per keystroke, noisy history, no listbox semantics, 50 tab stops.
- **Expected:** stable results while refining, history on submit/selection, listbox semantics with roving focus.
- **Acceptance criteria:** refining a query keeps previous results visible; history has meaningful entries; one tab stop enters the list; arrow/Home/End work; axe passes.
- **Dependencies:** NB-17.

### NB-19 — Graph selection performance

- **Type:** performance
- **Priority:** P2
- **Complexity:** S
- **Evidence:** STRONG (`GraphView.tsx:182,205`; `graph-model.ts:424-460`)
- **Problem:** selecting a node changes the `visible` memo and re-runs a synchronous force layout, even though positions do not change.
- **Expected:** selection updates styling/focus only; layout recomputes only when topology/filters change.
- **Acceptance criteria:** selection does not call `positionGraph`; frame time measured before/after at 200 nodes; keyboard selection remains smooth.
- **Dependencies:** none.

### NB-20 — Error boundary

- **Type:** reliability
- **Priority:** P2
- **Complexity:** S
- **Evidence:** VERIFIED absence (no `ErrorBoundary` in `ui/src`)
- **Problem:** a render exception blanks the app.
- **Expected:** a boundary shows the error, a reload action, and a safe "reopen vault" path; the vault is not mutated.
- **Acceptance criteria:** a thrown child error renders the fallback, logs once, and reloads; tests cover it.
- **Dependencies:** none.

### NB-21 — Replace native confirms

- **Type:** UX
- **Priority:** P2
- **Complexity:** S
- **Evidence:** VERIFIED (`App.tsx:583,736,950,1448,1492,1516,1611,1655`)
- **Problem:** browser confirms break the design language and interrupt command flows.
- **Expected:** one `ConfirmDiscardDialog`/pending-action pattern using `AlertDialog`; autosave flush before asking when possible.
- **Acceptance criteria:** no `window.confirm` remains; keyboard/Escape/focus behavior tested; destructive copy is consistent.
- **Dependencies:** NB-08.

### NB-22 — Database record detail surface

- **Type:** feature
- **Priority:** P2
- **Complexity:** L
- **Evidence:** STRONG (`DatabasesView.tsx:1127-1130`; `docs/product-vision.md` target)
- **Problem:** a record opens the raw note; typed properties, relations, rollups and backlinks are split between the database table and the note editor.
- **Expected:** a record panel/page that shows schema properties, relation context, backlinks and the note body, with revision-safe writes.
- **Acceptance criteria:** open from table/list/board/calendar; edit properties inline; navigate relations; backlinks visible; unsaved/stale handling identical to the editor.
- **Dependencies:** NB-11 (schema lifecycle) and NB-01 (performance).

### NB-23 — Live-reload externally changed notes

- **Type:** feature
- **Priority:** P2
- **Complexity:** M
- **Evidence:** VERIFIED (`docs/ROADMAP.md` limitation; editor has external-change dialog but no live reload)
- **Problem:** editing the same note in another app leaves Nodus stale until save/reload.
- **Expected:** a debounced disk check while the note is open; if clean, reload silently; if dirty, show the existing conflict dialog.
- **Acceptance criteria:** external change while clean updates the editor and cursor safely; while dirty shows the dialog; no data loss; watcher is bounded and stops on unmount.
- **Dependencies:** NB-01 for cheap hash checks.

### NB-24 — Bounded journal retention

- **Type:** storage / technical debt
- **Priority:** P2
- **Complexity:** M
- **Evidence:** VERIFIED (`docs/storage.md:282,363`; roadmap L-38)
- **Problem:** completed import transactions, copy journals and automation history accumulate forever.
- **Expected:** a documented retention policy with manual and automatic cleanup for resolved operations only; unresolved evidence is never deleted.
- **Acceptance criteria:** resolved operations older than N days can be pruned (with a dry-run report); unresolved/corrupt evidence is preserved and blocks as today; automation history is bounded; tests cover the policy.
- **Dependencies:** none, but coordinate with NB-25.

### NB-25 — Preview-bound, mode-aware restore

- **Type:** data integrity / security
- **Priority:** P2
- **Complexity:** M
- **Evidence:** VERIFIED (`api.ts:2406-2422` accepts `{dir, overwrite}`; `backup.ts:589-623` merge-only)
- **Problem:** the restore endpoint can overwrite without a preview token; "restore" is actually a merge, which surprises users expecting rollback.
- **Expected:** restore requires a validated preview handle and an explicit mode: `merge` (current) or `replace` (archive/remove resources not in the backup, behind a confirmation).
- **Acceptance criteria:** direct overwrite without preview is rejected; UI explains merge vs replace; replace creates a safety backup/trash entry; tests cover stale preview, conflicts and recovery.
- **Dependencies:** NB-04 (trash) for replace safety.

### NB-26 — Tests for sync resolution routes

- **Type:** testing
- **Priority:** P3
- **Complexity:** S
- **Evidence:** STRONG (`api.ts:493-549`; no test references)
- **Problem:** prepare/merged-preview/remote-preview/execute are the riskiest conflict paths and have no HTTP tests.
- **Expected:** 200/409/corrupt-state coverage with stubbed sync clients.
- **Acceptance criteria:** each route has success and stale/conflict tests; no bytes are lost in a simulated failure.
- **Dependencies:** none.

### NB-27 — One reserved-name predicate

- **Type:** refactor / bug prevention
- **Priority:** P2
- **Complexity:** S
- **Evidence:** STRONG (`scan.ts:99`, `attachments.ts:36`, `folders.ts:26`, `vault.ts:3727`)
- **Problem:** four implementations disagree about case, enabling NB-06's attachment gap.
- **Expected:** a single `isReservedNamespace(segment)` used by scan, folder validation, attachment validation and import.
- **Acceptance criteria:** case variants are equivalent on all platforms; tests cover `attachments`, `Attachments`, `DATABASES`, etc.
- **Dependencies:** none.

### NB-31 — Persistent search index

- **Type:** performance / feature
- **Priority:** P2
- **Complexity:** L
- **Evidence:** VERIFIED (`src/indexing/snapshot-cache.ts`; roadmap L-12/L-13)
- **Problem:** search rebuilds an in-memory index with a 5 s TTL and literal substring matching; external edits appear late; ranking is limited.
- **Expected:** a rebuildable on-disk index (SQLite FTS or a serialized snapshot) with tokenization, ranking and freshness, still derived and never authoritative.
- **Acceptance criteria:** warm start does not parse the whole vault; external edit visible within a bounded time; index corruption triggers a safe rebuild; memory bounded.
- **Dependencies:** NB-01 for a shared file inventory.

---

## P3 — later

### NB-28 — Lint and format tooling

- **Type:** DevEx
- **Priority:** P3
- **Complexity:** S
- **Evidence:** VERIFIED (no config/script)
- **Expected:** ESLint (typescript-eslint) + Prettier or Biome; `lint`, `lint:fix`, `format:check`; CI enforcement.
- **Acceptance criteria:** a clean run; no mass reformat without a dedicated commit; CI fails on new violations.

### NB-29 — Export progress and cancellation

- **Type:** feature
- **Priority:** P3
- **Complexity:** L
- **Evidence:** VERIFIED (`docs/storage.md:343`)
- **Expected:** long exports report progress and can be cancelled, leaving an inspectable partial directory.
- **Acceptance criteria:** cancel stops writes, reports partial status, and never claims a complete manifest.

### NB-30 — Attachment orphan report and cleanup

- **Type:** feature
- **Priority:** P3
- **Complexity:** M
- **Evidence:** STRONG (managed attachment store; no orphan tooling)
- **Expected:** a report of unreferenced attachments with size and last-modified; deletion requires explicit confirmation and keeps a trash entry (NB-04).
- **Acceptance criteria:** references are detected from all notes; false positives are impossible for supported syntax; cleanup is reversible.

### NB-32 — Packaged desktop shell

- **Type:** strategic
- **Priority:** P3
- **Complexity:** XL
- **Evidence:** VERIFIED (no Electron/Tauri; dev/preview server only)
- **Problem:** a non-technical user cannot install Nodus.
- **Expected:** a Tauri (preferred by the roadmap) or Electron shell that starts the local API, opens a window, handles file associations, updates, and macOS/Windows signing; keeps the web build as the source of truth.
- **Acceptance criteria:** installable artifacts for Windows/macOS; local API bound to loopback; no regression to vault semantics; CI builds artifacts.
- **Dependencies:** NB-03, NB-07, and a release/security review. This is a program, not a sprint.

---

## Explicitly deferred

- Cloud sync, accounts, collaboration, Supabase adapters.
- AI features.
- Plugin runtime/loader.
- Mobile-native client.
- CRDT/real-time co-editing.

These are not rejected; they are blocked by the reliability and platform gates above and should not be mixed into the same backlog tranche.
