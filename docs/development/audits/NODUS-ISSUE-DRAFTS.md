# Nodus issue drafts (20)

**Status:** drafts only. No issue has been created. Every draft is written to be pasted into GitHub after approval, duplicate checking, and a fresh code check.

**Label convention (proposed — the repository currently has no issue labels in use):**

- `type: bug`, `type: feature`, `type: enhancement`, `type: refactor`, `type: performance`, `type: security`, `type: accessibility`, `type: testing`, `type: documentation`, `type: developer-experience`
- `priority: p1`, `priority: p2`, `priority: p3`
- `area: storage`, `area: editor`, `area: database`, `area: ui`, `area: api`, `area: testing`, `area: docs`, `area: platform`
- `size: xs|s|m|l|xl`
- `evidence: verified|strong`
- `needs: design` where a product decision precedes code.

Each draft includes a **Source** line pointing to the audit finding and backlog item. Acceptance criteria are intentionally testable; testing names the suites that should change.

---

## ND-01 — Add a CI pipeline across Windows, macOS and Linux

**Labels:** `type: testing`, `type: developer-experience`, `priority: p1`, `size: l`, `area: testing`, `evidence: verified`
**Source:** audit F-50, backlog NB-03

### Problem

The repository has no `.github/` directory and no workflow. Typecheck, build, the 1,849-test suite, the native executor-lock build and 34 browser smoke scripts are all run manually. Platform-specific code and filesystem semantics have no automated gate, and the default parallel suite currently fails with five 5-second timeouts.

### Evidence

- No `.github/` directory; `docs/ROADMAP.md:172` records "CI pipeline: Not present".
- Serial suite passes: 166 files, 1,764 passed / 85 skipped, 339.54 s on Node 24.19.
- Parallel run: 5 timeouts in `test/storage-import-execution.test.ts` and `test/sync-keep-local.test.ts`.
- `native/executor-lock/test:executor-lock` requires a native build that no workflow performs.
- 23 of 34 smoke scripts are not referenced by `package.json`.

### Scope

Create `.github/workflows/ci.yml` with:

- `ubuntu-latest`, `macos-latest`, `windows-latest`; Node 24; `pnpm/action-setup` pinned to 11.9.0; pnpm store cache.
- `pnpm install --frozen-lockfile`.
- `pnpm typecheck`, `pnpm build`.
- Unit suite with deterministic settings; a separate native job for `test:executor-lock`.
- A Playwright job with cached Chromium for the core browser smokes (workspace, database views, navigation).
- Artifact upload on failure (logs, screenshots, traces).

Do not enable required checks until the suite is stable for a week.

### Out of scope

Deployment, release signing, dependency scanning beyond `pnpm audit` reporting, and a full nightly matrix in the first PR (add nightly after the PR gate is green).

### Acceptance criteria

- [ ] A PR that breaks typecheck fails on all three OSes.
- [ ] A PR that breaks a unit test fails on all three OSes.
- [ ] A clean clone passes `pnpm test` in CI without `--maxWorkers=1`.
- [ ] The native addon job builds and runs on Windows and macOS.
- [ ] Browser smoke runs on at least one OS per PR and all three nightly.
- [ ] Job durations are recorded; required checks are enabled only after stability.
- [ ] Failure artifacts are downloadable.

### Testing

The workflow is the test. Add a temporary canary commit on a scratch branch to prove red/green behavior; do not merge the canary.

### Dependencies and risks

- Depends on NB-16 (deterministic timeouts) and NB-05 (Node guard) for a green first run.
- Risk: CI cost and flakiness. Start with a PR subset plus nightly full matrix; keep the 30 s timeout change in NB-16, not hidden in CI config.

---

## ND-02 — Execute and record the Windows manual qualification

**Labels:** `type: testing`, `priority: p1`, `size: l`, `area: platform`, `evidence: verified`
**Source:** audit F-59, backlog NB-07

### Problem

`docs/development/windows-qualification.md` states "Status: **not executed**" and "no item below has been performed or signed off". The checklist covers note lifecycle, save persistence, conflicts, vault reopen, external changes, watchers, attachments, search, recovery, Unicode, long paths, other drives and OneDrive. The automated suite skips 53 copy-journal tests on Windows. Windows is the platform where development is currently happening.

### Evidence

- `docs/development/windows-qualification.md:3-8`.
- `docs/windows-development.md:3-4` — "Windows platform acceptance remains open."
- `test/storage-copy-operation-journal.test.ts:311,1028` — `describe.skipIf(process.platform === 'win32')`.
- `native/executor-lock/IDENTITY.md:15-16` — Windows ACL ownership policy not implemented/verified.

### Scope

Run the checklist on a disposable vault on fixed NTFS. Record OS build, Node/pnpm versions, drive/filesystem, vault path, timestamp and evidence path per row. Automate the mechanical rows (Unicode, long paths, case-only rename, watcher) as tests where feasible; keep the rest manual. File every failure as a separate issue.

### Out of scope

Fixing the failures in this issue. Do not claim platform acceptance from the automated suite alone.

### Acceptance criteria

- [ ] The sign-off table in `windows-qualification.md` is complete with evidence links.
- [ ] Note lifecycle, save persistence, vault reopen, external changes, watcher, attachments, search, recovery and Unicode are pass/fail/blocked with evidence.
- [ ] Every failure has a linked issue.
- [ ] Known unsupported cases (copy journal on Windows) are stated, not hidden.
- [ ] The result is linked from the roadmap.

### Testing

Manual plus automated rows. Store logs/screenshots under a non-shipped evidence directory (or link to the issue) rather than committing large binaries.

### Dependencies and risks

- Depends on ND-01 for repeatability; can start before CI.
- Risk: manual effort. Split into a blocker-finding pass and a post-fix pass.

---

## ND-03 — Enforce Node 24 and make Windows lock release version-robust

**Labels:** `type: bug`, `priority: p1`, `size: s`, `area: storage`, `area: developer-experience`, `evidence: verified`
**Source:** audit F-51, backlog NB-05

### Problem

On Node 22.12 on Windows, `handle.stat({bigint:true}).dev` is a nonzero volume identifier while `lstat(path,{bigint:true}).dev` is `0`. `releaseProcessLock` compares both (`src/storage/fs/root-lock.ts:148-155`), so it always concludes ownership changed **after a successful write**. The user sees "Could not release … the operation may have completed. Do not blindly retry", which reads as data loss. The package declares Node >=24 but nothing enforces it.

### Evidence

- Reproduced: `test/storage-root-lock.test.ts` 6/6 fail on Node 22.12; 8/8 pass on Node 24.19.
- `src/storage/fs/root-lock.ts:148-155`.
- `package.json:9-10` (`engines.node >=24`); only `scripts/browser-smoke.mjs:14` checks the version.
- The README declares Node 24 and pnpm 11.9 but `pnpm test` does not block older versions.

### Current vs expected behavior

Current: an unsupported runtime runs the suite and every write reports a false post-success failure. Expected: unsupported runtimes fail fast with one clear message; supported runtimes compare only meaningful identity fields.

### Scope

1. Add `scripts/check-node.mjs`; run it from `pretest` and `predev`; optionally set `engine-strict=true` in `.npmrc`.
2. Change the lock identity predicate: require `ino` equality and size/bytes; compare `dev` only when both values are nonzero. Keep the hard-link/`nlink` and content checks.
3. Add a unit test for the zero-dev case (mock stats or a platform fixture).
4. Document the policy in README/Windows docs.

### Acceptance criteria

- [ ] Node 22 `pnpm test`/`pnpm dev` exits with `Nodus requires Node >=24 (found 22.12.0)` before running tests.
- [ ] Node 24 root-lock tests pass on Windows and macOS.
- [ ] A release never fails solely because one side reports `dev = 0`.
- [ ] No test is weakened; the replacement-detection tests still pass.

### Testing

`test/storage-root-lock.test.ts`, `storage-root-lock-recovery.test.ts`, a new predicate unit test, and the CLI preflight test. Run on Node 22 and 24.

### Dependencies and risks

- None.
- Risk: relaxing `dev` could mask a real inode reuse. `ino` plus exact bytes plus `nlink` remain mandatory.

---

## ND-04 — Replace whole-vault note lookup with an index

**Labels:** `type: performance`, `type: refactor`, `priority: p1`, `size: l`, `area: storage`, `evidence: verified`
**Source:** audit F-01, backlog NB-01

### Problem

Every note lookup walks the vault and parses every `.md` file. `locateNote()` (`src/storage/fs/vault.ts:3601-3634`) is used by `readNote`, `readNoteWithHash`, `replaceNote`, `deleteNote`, relation lookups and many API reads. A 5,000-note vault performs thousands of file reads and YAML parses to open or save one note; the roadmap records ~4.5 s for database row reads at that size.

### Evidence

- `src/storage/fs/vault.ts:3601-3634` — `walkVault`, `readBytes`, `parseNote` inside a loop over every note.
- `src/storage/fs/vault.ts:3504-3540` — strict parse of the whole vault.
- `docs/ROADMAP.md` L-03/L-16.
- No index module exists under `src/storage/fs/` or `src/indexing/`.

### Current vs expected behavior

Current: O(N) filesystem reads + parses per lookup. Expected: O(1) lookup from a validated map, with a scan fallback for misses/external changes.

### Scope

- A vault-scoped `Map<noteId, {path, size, mtimeMs, hash}>` plus `path -> id`, built lazily on first lookup.
- Invalidate/update on create, replace, move, delete, import, restore, and on a stat mismatch.
- Duplicate IDs still detected vault-wide and reported as `DUPLICATE_ID`.
- Conditional writes continue to re-hash the actual file immediately before rename.
- A `rebuild()` for health/recovery; no on-disk persistence in this issue.

### Acceptance criteria

- [ ] Reading/saving one note does not read unrelated note files (instrument `readFile` in tests and assert the count).
- [ ] Duplicate IDs, missing notes and malformed notes return the current error codes.
- [ ] An external rename/delete is detected on the next operation and reconciled or reported.
- [ ] All existing storage/API/UI tests pass.
- [ ] A benchmark records open/save at 500/5,000/20,000 notes before and after.
- [ ] Memory is bounded and documented (bytes per note).

### Testing

New `test/storage-note-index.test.ts`; instrumented vault tests; duplicate-ID test; external-edit test; benchmark in `benchmark/` with a recorded before/after.

### Dependencies and risks

- None, but best after ND-15 so the suite is deterministic.
- Risk: stale index after an external edit. Always verify stat/hash before conditional writes; fall back to a scan on mismatch. Do not make the index authoritative for backup/export.

---

## ND-05 — Reduce save-path work and per-keystroke recovery writes

**Labels:** `type: performance`, `priority: p1`, `size: l`, `area: editor`, `area: ui`, `evidence: verified`
**Source:** audit F-15/F-16, backlog NB-02

### Problem

Each autosave refetches the entire note list, re-runs search, reloads backlinks with a loading reset, and each keystroke writes a full draft record to IndexedDB. No component is memoized; `wordCount(body)` splits the document on every render. At scale this becomes visible input latency and write amplification.

### Evidence

- `ui/src/App.tsx:1075` — `await refreshNotes(true)` inside `saveNote`.
- `ui/src/App.tsx:435-452` — `refreshNotes` calls `api.notes()`, `refreshFolders()`, and bumps `searchRevision`.
- `ui/src/BacklinksPanel.tsx:31-33` — resets to `phase: 'loading'` on every revision.
- `ui/src/App.tsx:1369-1392` — recovery effect depends on `draftBody`; writes per change.
- `ui/src/draftRecoveryJournal.ts:114-132` — readwrite transaction with 3 gets + put of the full body.
- `ui/src/Editor.tsx:241` — `wordCount(body)` per render.
- `React.memo` count in `ui/src`: 0.

### Scope

1. Patch the saved summary locally from the save response; refresh only for structural changes (create/delete/move/import).
2. Keep previous backlinks visible with `aria-busy` while refreshing.
3. Debounce recovery writes (~750–1000 ms) and flush on save/blur/pagehide.
4. Memoize `wordCount`; memoize `Sidebar`/`PageTree` and stabilize callbacks.
5. Measure before/after: API calls per save, IndexedDB writes per 100 characters, render counts, typing latency.

### Acceptance criteria

- [ ] One autosave performs zero `GET /api/notes` calls.
- [ ] Search does not re-run unless title/path/tags changed.
- [ ] Backlinks keep the previous list visible while updating.
- [ ] 100 typed characters produce a bounded number of recovery writes (not 100).
- [ ] Sidebar/tree do not re-render on body-only edits.
- [ ] Draft recovery still survives reload and matches the current draft.
- [ ] Measurements are recorded in the PR.

### Testing

Unit tests for the local patch and journal debounce; a render-counter test; Playwright save/reload; regression for backlinks and conflict handling.

### Dependencies and risks

- ND-04 improves the server side; this issue is independently shippable.
- Risk: local patch drifts from server truth. Reconcile from the save response and refresh on any conflict/stale result.

---

## ND-06 — Make backup complete or explicitly report omissions

**Labels:** `type: bug`, `priority: p1`, `size: m`, `area: storage`, `evidence: verified`
**Source:** audit F-02/F-03/F-06, backlog NB-06

### Problem

Backups can silently omit data in three ways: symlinked/out-of-tree notes are skipped without report; a case-only `attachments` rename can make managed attachments look like ordinary files and disappear from backup; `validateBackup` ignores unmanifested extra files, so a stale/merged backup validates as complete.

### Evidence

- `src/storage/fs/vault.ts:3504-3506` — `parseNotesStrict` discards `walkVault` issues.
- `src/storage/fs/vault.ts:1849-1864` — only attachment issues are checked in snapshot.
- `src/storage/fs/scan.ts:77-99` — symlinks recorded as issues and skipped; exact-case `attachments`.
- `src/storage/fs/folders.ts:26` — only literal `attachments` rejected.
- `src/storage/backup/backup.ts:354-556` — validation iterates manifest files only.
- `docs/storage.md:310` claims strict behavior.

### Scope

- Propagate `UNSAFE_PATH`/unsupported issues from `walkVault` through note snapshotting; fail or report.
- Add an `excluded[]` section to the backup manifest (version bump) with path/reason, and display it in the UI.
- One case-insensitive reserved-namespace predicate used by scan/folders/attachments/import.
- Walk the backup root and reject extra files/folders not in the manifest.
- Keep v1–v7 backups readable; add v8 only if the manifest shape changes.

### Acceptance criteria

- [ ] A symlinked note is included or the backup fails/reports it; no silent omission.
- [ ] `attachments` and `Attachments` are the same managed namespace on NTFS/APFS.
- [ ] An extra `notes/foo.md` invalidates validation with a clear issue.
- [ ] Existing backups still validate/restore.
- [ ] A restore drill recreates every resource kind, including a symlink case and an attachment.
- [ ] The backup UI shows exclusions before the user trusts the backup.

### Testing

Symlink fixture; case-rename fixture; extra-file fixture; manifest compatibility tests; restore round-trip.

### Dependencies and risks

- ND-06 depends on the shared predicate; it can be split into three issues if reviewers prefer.
- Risk: stricter validation rejects existing backups. Version the rule and report issues rather than silently failing.

---

## ND-07 — Trash and undo for note, folder and attachment deletion

**Labels:** `type: feature`, `priority: p1`, `size: l`, `area: storage`, `area: ui`, `evidence: verified`, `needs: design`
**Source:** audit F-34, backlog NB-04

### Problem

Deletion is permanent. `NoteDialogs.tsx:131`, `PageTree.tsx:667` and `AttachmentBrowser.tsx:143` all state that removal cannot be undone from Nodus. A misclick or a mistaken folder delete is recoverable only from a backup, if one exists.

### Evidence

- `ui/src/NoteDialogs.tsx:127-133`.
- `ui/src/PageTree.tsx:660-680`.
- `ui/src/editor/AttachmentBrowser.tsx:140-145`.
- No trash directory, API, or undo state exists.

### Design decision required

Choose between a vault-local `.nodus/trash/` (survives reload, needs retention/backup policy) or an in-memory undo window (simpler, lost on close). Recommendation: vault-local trash with a bounded retention (30 days / configurable) and an explicit "Empty trash" action. It must be excluded from search/graph/tasks/backup unless explicitly included.

### Scope

- Storage: move to trash with metadata (original path, id, deletedAt, kind), restore, permanent delete, empty.
- API: list/restore/delete endpoints; conflict handling when the original path is occupied.
- UI: delete → trash by default; a Trash view or Settings section; undo toast for the last action; reference warnings.
- Backup/export policy: either include trash as a versioned resource or exclude it with a manifest exclusion; never silently.
- Tests for notes, folders (subtree), attachments, reload, conflicts and retention.

### Acceptance criteria

- [ ] Delete is reversible for the retention window.
- [ ] Restore preserves ID, path, frontmatter, relations and links.
- [ ] Restoring into an occupied path reports a conflict, never overwrites silently.
- [ ] Folder restore recreates the subtree.
- [ ] Trash is hidden from search/graph/tasks and from backups unless explicitly included.
- [ ] Permanent delete requires a second confirmation and lists what will be lost.
- [ ] Retention is bounded and documented.

### Testing

Storage round-trip; UI delete→trash→restore; reload persistence; conflict restore; backup exclusion; folder subtree; attachment references.

### Dependencies and risks

- Coordinate with ND-18 (restore semantics) and ND-20 (retention).
- Risk: a second uncontrolled data store. Bound size/age and surface it in Settings.

---

## ND-08 — Fix focus management for views, table editing and dialogs

**Labels:** `type: accessibility`, `priority: p2`, `size: m`, `area: ui`, `evidence: verified`
**Source:** audit F-21/F-22, backlog NB-08

### Problem

Three everyday flows lose keyboard focus:

1. Switching views (`Tasks`, `Graph`, `Databases`, `Settings`) replaces the pane without moving or announcing focus.
2. Entering a database table cell editor unmounts the originating button; focus falls to `body`, and Save/Cancel does not return it.
3. Cancelling a palette navigation closes the palette and suppresses focus restoration.

### Evidence

- `ui/src/App.tsx:1828-1830` — `onView` only calls `setView`.
- `ui/src/App.tsx:1888-1893` — `<main tabIndex={-1}>` is never focused.
- `ui/src/DatabasesView.tsx:1110-1119,1132-1134,1960-1966`.
- `ui/src/CommandPalette.tsx:561-566`.

### Scope

- Give each view an `h1`/landmark with `tabIndex={-1}`; focus it on view change; announce the view name in a polite live region.
- On table edit start, focus the first control; store the cell key and restore focus on Save/Cancel.
- On palette cancel, restore focus to the invoking element; keep the palette open (see ND-09).
- Add a focus-visible ring for the table viewport (roadmap L2 follow-up).

### Acceptance criteria

- [ ] Keyboard-only: switch views → focus lands on the new view heading; screen reader announces it.
- [ ] Table edit: focus enters the editor; Save/Cancel returns to the same cell button.
- [ ] Palette cancel: focus returns to the sidebar/command trigger; no navigation occurs.
- [ ] No new focus traps; Escape still closes dialogs.
- [ ] Automated tests assert `document.activeElement` for each flow.

### Testing

DOM tests (see ND-16) for the three flows; Playwright keyboard smoke; axe.

### Dependencies and risks

- ND-09 for the palette; ND-16 for durable tests.
- Risk: focusing a heading can scroll unexpectedly; use `preventScroll` where appropriate.

---

## ND-09 — Command palette must not report cancelled navigation as success

**Labels:** `type: bug`, `priority: p2`, `size: s`, `area: ui`, `evidence: verified`
**Source:** audit F-20, backlog NB-09

### Problem

When a user runs a palette command that opens another note while the current note is dirty, `openNoteById` shows a native confirm and returns early on cancel. The palette treats the resolved promise as success, closes itself, and disables focus restoration. The user is left with no note opened, no message, and lost focus.

### Evidence

- `ui/src/App.tsx:735-738`.
- `ui/src/CommandPalette.tsx:561-566`.
- `ui/src/App.tsx:2228` wires note commands through `openNoteById`.

### Scope

- Make command handlers return a typed result: `{ status: 'done' } | { status: 'cancelled' } | { status: 'failed', error }`.
- Close only on `done`; on `cancelled`, keep the palette open and restore focus; on `failed`, show the existing inline error.
- Apply to note, folder, database and destructive commands.

### Acceptance criteria

- [ ] Cancel from a dirty note leaves the palette open, focus inside it, and no note opened.
- [ ] A successful command still closes and restores focus.
- [ ] A failed command shows an error and a retry action.
- [ ] Tests cover note/folder/database commands.

### Testing

`test/ui-command-palette.test.ts` plus a DOM interaction test; manual keyboard run.

### Dependencies and risks

- ND-08; ND-16.
- Risk: changing the return type touches every command; keep a compatibility wrapper if needed.

---

## ND-10 — Session token and CSP/framing protection for the local API

**Labels:** `type: security`, `priority: p2`, `size: m`, `area: api`, `evidence: verified`
**Source:** audit F-43/F-44, backlog NB-10

### Problem

`checkOrigin` returns when `Origin` is absent, so any local process can call the API without an origin. The app document has no CSP and no `frame-ancestors`, so a malicious page can frame the workspace and clickjack destructive actions. Loopback binding is not an authorization boundary.

### Evidence

- `src/ui-server/api.ts:2668-2670`.
- `ui/index.html` — no CSP meta tag or headers.
- CSP exists only on attachment responses (`api.ts:559,579,599`).

### Scope

- Generate a random per-server token at startup; inject it into the served HTML (meta tag or bootstrap endpoint); require `X-Nodus-Session` on every `/api` request.
- Reject missing/incorrect `Host` values; reject `Sec-Fetch-Site: cross-site`.
- Add `Content-Security-Policy: default-src 'self'; ... frame-ancestors 'none'; object-src 'none'` and `X-Frame-Options: DENY` via middleware.
- Keep the token out of logs and static assets.

### Acceptance criteria

- [ ] Requests without the token return 401 (except a minimal bootstrap/health endpoint if needed).
- [ ] Cross-site framing is blocked in a browser test.
- [ ] Dev and preview both work; Playwright smoke passes.
- [ ] The CSP allows only the resources actually used (self; font origin if not yet self-hosted).
- [ ] No token appears in URLs or logs.

### Testing

API tests for 401/200; Playwright frame test; CSP violation check; manual dev/preview.

### Dependencies and risks

- ND-14 (fonts) simplifies the CSP.
- Risk: breaking the dev proxy or browser extensions; document the token mechanism and a reset path.

---

## ND-11 — Database schema lifecycle: delete database/property/option, change type

**Labels:** `type: feature`, `priority: p2`, `size: l`, `area: database`, `evidence: verified`, `needs: design`
**Source:** audit F-35, backlog NB-11

### Problem

Users can create and rename schemas, properties and options, but cannot delete a database, delete a property or option, or change a property type. Orphan views and unused properties accumulate; the roadmap lists this as a known limitation (L-14/L-15).

### Evidence

- `docs/ROADMAP.md` L-14/L-15.
- `ui/src/DatabasesView.tsx` schema editor has create/rename flows; no delete/type-change paths.
- `src/database/database-view.ts` diagnoses views that reference missing properties, but the UI cannot remove them.

### Scope

- Impact analysis: rows/values affected, views and filters referencing the property, relations/rollups/formulas depending on it.
- Delete database: remove or archive its views and order; require confirmation; record a trash entry (ND-07).
- Delete property/option: report affected values; require explicit consent; diagnose views.
- Change type: migrate where lossless (text↔select option names?), otherwise block with an explanation; never silently drop values.
- API + storage methods + UI; format version if the schema shape changes.

### Acceptance criteria

- [ ] Deleting a database removes/archives its views consistently; no orphan view remains.
- [ ] Deleting a property lists affected views and row values; confirmation is explicit.
- [ ] Deleting an option lists affected values; no silent data loss.
- [ ] Type change either migrates values or refuses with a clear reason.
- [ ] Every destructive change is reversible through trash/backup.
- [ ] Tests cover each lifecycle operation and save/stale conflicts.

### Testing

`test/database*.test.ts`, `storage-database-views`, `ui-databases`, API tests; migration fixtures.

### Dependencies and risks

- ND-07 for reversibility; ND-18/ND-20 for restore/retention.
- Risk: schema changes can corrupt existing notes. Stage a backup, validate all affected notes, and never rewrite silently.

---

## ND-12 — Documentation truth pass

**Labels:** `type: documentation`, `priority: p2`, `size: s`, `area: docs`, `evidence: verified`
**Source:** audit F-64/F-14, backlog NB-12

### Problem

Several top-level documents describe an older product or the wrong format version, which misleads contributors and agents.

### Evidence

- `PRODUCT.md:36-49`: "read-only database schemas", "Database rows, views, relations, formulas ... are not implemented", "The local UI does not currently call relay sync endpoints".
- `docs/storage.md:379-402`: backup manifest version 4; `src/storage/fs/layout.ts:14` writes 7.
- `docs/editor.md:78`: image files "are not copied or managed" — attachments are managed.
- `src/storage/backup/backup.ts:1095`: version cast stops at 6.

(The README drift was fixed by PR #41; do not regress it.)

### Scope

Correct the claims, mark experimental surfaces explicitly, replace the stale manifest example with a version-agnostic or v7 example, widen the type union, and add a "current status" pointer to the roadmap. Do not rewrite history documents.

### Acceptance criteria

- [ ] PRODUCT/README/storage/editor match code or explicitly say experimental/deferred.
- [ ] Backup version and manifest example match `BACKUP_VERSION`.
- [ ] The type cast includes v7.
- [ ] `git diff --check` passes; links are valid.
- [ ] A grep for the stale phrases returns nothing.

### Testing

Documentation-only: link check, grep, manual review against code.

### Dependencies and risks

- None. This is the safest high-value change in the backlog.

---

## ND-13 — Decide and execute the responsive editor branch disposition

**Labels:** `type: process`, `priority: p2`, `size: m`, `area: editor`, `evidence: verified`, `needs: design`
**Source:** audit F-62, backlog NB-13

### Problem

A responsive editor redesign exists on `origin/feat/responsive-editor-redesign` (commits including `f481096`, plus `test/ui-editor-split-layout.test.tsx`), but it is not on `main`. PR #41 merged a narrow split-preview layout fix, not the branch's dedicated split-layout test or its full sidebar/editor redesign. The branch predates the Windows remediation (#39), so its diff also contains reversions of those changes. It will rot, and the main suite does not cover its test.

### Evidence

- `git log origin/feat/responsive-editor-redesign` shows `f481096` and `c527af1`.
- `git diff --name-only origin/main origin/feat/responsive-editor-redesign` includes `ui/src/Editor.tsx`, `ui/src/Sidebar.tsx`, `test/ui-editor-split-layout.test.tsx`.
- `git diff --stat` is ~722 insertions / 595 deletions, partly because the branch predates #39.

### Scope

1. Review the branch as a feature (not a merge target) against current `main`.
2. Rebase/cherry-pick only the editor/layout changes; exclude the reversion of #39.
3. Run typecheck, editor tests, responsive browser smoke at 320/375/768/1280 and light/dark.
4. Merge through a reviewed PR or archive the branch with a written rationale.

### Acceptance criteria

- [ ] The branch is either merged with tests on `main` or explicitly archived.
- [ ] If merged, no Windows remediation is reverted; the split-layout test runs in CI.
- [ ] Responsive behavior is verified at the standard widths.
- [ ] The roadmap/session log records the decision.

### Testing

`test/ui-editor-split-layout.test.tsx`, editor suites, responsive Playwright smoke.

### Dependencies and risks

- ND-01 for CI; ND-05 may touch the same editor files.
- Risk: conflict-heavy rebase; treat as a dedicated PR, not a drive-by.

---

## ND-14 — Self-host fonts and remove the unused dependency

**Labels:** `type: performance`, `type: enhancement`, `priority: p2`, `size: s`, `area: ui`, `evidence: verified`
**Source:** audit F-33, backlog NB-14

### Problem

The workspace loads Inter and Sora from Google Fonts on every launch. Offline, the UI falls back to system fonts with different metrics. `@fontsource-variable/geist` is installed but never imported.

### Evidence

- `ui/index.html:28-33`.
- `package.json:47`.
- No `fontsource` import in `ui/src`.

### Scope

Install `@fontsource-variable/inter` and `@fontsource-variable/sora` (or choose Geist consistently), import in `ui/src/main.tsx` or the CSS entry, remove the Google `<link>`/preconnect, and drop the unused package. Update `DESIGN.md` only if families change.

### Acceptance criteria

- [ ] No request to `fonts.googleapis.com`/`fonts.gstatic.com` during startup (Playwright network log).
- [ ] Offline reload renders with the intended metrics.
- [ ] `DESIGN.md` matches the shipped families.
- [ ] Unused dependency removed from `package.json`/lockfile.
- [ ] Visual smoke at 320/768/1280 and light/dark passes.

### Testing

Playwright network + screenshot; build size; manual offline check.

### Dependencies and risks

- ND-10 for the final CSP.
- Risk: metric shift; compare screenshots before/after.

---

## ND-15 — Make the test runner deterministic and typecheck every test

**Labels:** `type: testing`, `priority: p2`, `size: m`, `area: testing`, `evidence: verified`
**Source:** audit F-52/F-53/F-54/F-57, backlog NB-16

### Problem

Default `pnpm test` is red under parallel load (5 s timeouts), 17 `.tsx` test files are not typechecked, a clean clone can fail because the default suite requires an unused native addon, and there is no coverage measurement.

### Evidence

- Parallel full run: 5 timeouts in `storage-import-execution` and `sync-keep-local`.
- `tsconfig.json:15` includes only `test/**/*.ts`; `tsconfig.ui.json:17` lists 6 of 23 `.tsx` tests.
- `test/storage-executor-lock.test.ts:16,425-431` requires `native/.../executor_lock.node`; the addon is not imported by production code; `native/executor-lock/build/` is gitignored.
- `vitest.config.ts` has no `testTimeout`, coverage, or setup.

### Scope

- Set `testTimeout`/`hookTimeout` to 30 s (or per-suite bounds), cap workers or tune the pool.
- Guard/exclude the executor-lock suite when the addon is absent; keep `test:executor-lock`.
- Include `test/**/*.tsx` in the UI tsconfig.
- Add `@vitest/coverage-v8` with a baseline report and ratcheting thresholds.

### Acceptance criteria

- [ ] Clean clone → install → `pnpm test` passes without a native build.
- [ ] `pnpm typecheck` covers every test file.
- [ ] The default parallel run is green on Node 24 (3 consecutive runs).
- [ ] Coverage is produced; thresholds start at the measured baseline.
- [ ] No assertion or timeout is weakened to hide a product bug.

### Testing

Run the suite three times in parallel; run on a clean checkout; CI proves it.

### Dependencies and risks

- ND-03 for Node guard; ND-01 for enforcement.
- Risk: raising timeouts hides real slowness; keep a separate performance benchmark.

---

## ND-16 — Add a DOM interaction test layer for critical UI flows

**Labels:** `type: testing`, `priority: p2`, `size: l`, `area: testing`, `area: ui`, `evidence: verified`
**Source:** audit F-55, backlog NB-17

### Problem

UI tests render to static HTML and assert strings. Keyboard, focus, dialog, virtualized-table and optimistic-save behavior is only covered by Playwright scripts that CI does not run. Assertions like `toContain('button')` are near-tautological.

### Evidence

- 19 of 23 `.tsx` tests import `renderToStaticMarkup`.
- No `jsdom`/`happy-dom`/Testing Library dependency.
- `vitest.config.ts` sets no DOM environment.

### Scope

Add `happy-dom` + `@testing-library/react` + `@testing-library/user-event`; configure a second test project or per-file environment. Start with five high-risk flows:

1. Command palette cancel/success.
2. View switch focus.
3. Database table edit focus.
4. Delete dialog + trash flow (after ND-07).
5. Search listbox navigation.

Keep Playwright for full flows and axe.

### Acceptance criteria

- [ ] The DOM environment is documented and does not slow the node suite.
- [ ] At least five interaction tests assert real events and `document.activeElement`.
- [ ] `@axe-core` reports no serious violations for the app shell.
- [ ] CI runs the DOM tests.

### Testing

The new tests are the test; validate they fail when the behavior is reverted.

### Dependencies and risks

- ND-01/ND-15.
- Risk: DOM tests can be brittle; prefer roles/labels over CSS selectors.

---

## ND-17 — Search UX and accessibility polish

**Labels:** `type: accessibility`, `type: enhancement`, `priority: p2`, `size: m`, `area: ui`, `evidence: verified`
**Source:** audit F-23/F-25/F-26, backlog NB-18

### Problem

Search results flicker to skeletons on every keystroke, history stores every intermediate query, the results container has no list semantics, and up to 50 results are 50 tab stops.

### Evidence

- `ui/src/PageTree.tsx:541-560`.
- `ui/src/useNoteSearch.ts:29-30,44-45`.
- `ui/src/searchPersistence.ts:61-66`.

### Scope

- Keep previous results visible with `aria-busy`; skeleton only for the first query.
- Record history on submit/selection, not per debounce.
- `role="listbox"`/`option` (or `list`/`listitem`) with roving tabindex and `aria-activedescendant`; one tab stop.
- Keep the existing arrow/Home/End behavior and expose it in the shortcut reference.

### Acceptance criteria

- [ ] Refining a query keeps results visible and does not scroll to top.
- [ ] Typing "project alpha" records at most one history entry.
- [ ] The result list is one tab stop; arrow/Home/End work; screen reader announces the active option.
- [ ] Axe reports no serious violations.
- [ ] Tests cover the state transitions.

### Testing

DOM interaction tests; Playwright keyboard; axe.

### Dependencies and risks

- ND-16.
- Risk: listbox semantics with virtualized rows; do not virtualize the 50-result list.

---

## ND-18 — Preview-bound, mode-aware restore

**Labels:** `type: security`, `type: feature`, `priority: p2`, `size: m`, `area: storage`, `area: api`, `evidence: verified`
**Source:** audit F-10/F-47, backlog NB-25

### Problem

`POST /api/restore` accepts `{ dir, overwrite }` and calls `restoreBackup(..., { overwrite: true })` without a preview token. Restore is also merge-only: unrelated notes created after the backup are left in place, which surprises users expecting a rollback.

### Evidence

- `src/ui-server/api.ts:2406-2422`.
- `src/storage/backup/backup.ts:589-623`.
- Import already uses a preview token + explicit decisions (`api.ts:1439-1458`).

### Scope

- Require a validated restore preview handle (like portable import) with source/destination fingerprints and expiry.
- Expose two explicit modes: `merge` (current behavior) and `replace` (archive/remove resources not present in the backup, behind a second confirmation).
- `replace` writes a safety backup or trash entry before removing anything.
- Report exactly what will be added, replaced, kept, and removed.

### Acceptance criteria

- [ ] Direct restore without a valid preview is rejected.
- [ ] A stale/changed source or destination returns 409 and writes nothing.
- [ ] `merge` matches current semantics; `replace` removes only resources not in the backup and records a recovery copy.
- [ ] The UI explains the difference in plain language.
- [ ] Tests cover stale preview, conflicts, replacement, and recovery.

### Testing

API tests with fixtures; storage restore tests; UI flow test; failure injection.

### Dependencies and risks

- ND-07 for replace safety; ND-24? (retention) for recovery copies.
- Risk: replace is destructive; require explicit confirmation and a recovery path.

---

## ND-19 — Database record detail surface

**Labels:** `type: feature`, `priority: p2`, `size: l`, `area: database`, `area: ui`, `evidence: strong`, `needs: design`
**Source:** audit F-36, backlog NB-22

### Problem

A database row opens the raw note. Typed properties, relations, rollups, backlinks and note body are split between the table and the editor; there is no record detail surface that presents them together, which the product vision lists as a target capability.

### Evidence

- `ui/src/DatabasesView.tsx:1127-1130` — row open delegates to `onOpenNote`.
- `docs/product-vision.md` — "Record detail pages that show properties, related records, and context."
- No record-detail component or route exists.

### Scope

Design a record panel/page that shows:

- Title, icon, path, and membership.
- All schema properties with the same controls as the table (revision-safe).
- Relation context (forward/reverse), rollups and formula values.
- Backlinks and outgoing links.
- The note body (reuse the editor, read/write).

Open from table/list/board/calendar; support keyboard and mobile.

### Acceptance criteria

- [ ] A record opens from every layout and shows properties + relations + backlinks + body.
- [ ] Property edits use the same stale-write handling as the table.
- [ ] Relation navigation works without losing the record.
- [ ] Keyboard/focus behavior passes the accessibility checks.
- [ ] No duplicate source of truth: values still live in the note/frontmatter.

### Testing

Component/DOM tests; Playwright; API regression.

### Dependencies and risks

- ND-04/ND-11.
- Risk: scope creep into a full page builder; keep it a focused record view.

---

## ND-20 — Bounded retention and cleanup for import/copy journals

**Labels:** `type: refactor`, `type: performance`, `priority: p2`, `size: m`, `area: storage`, `evidence: verified`
**Source:** audit F-08, backlog NB-24

### Problem

Completed import transactions retain staged bytes and replacement backups indefinitely; the copy journal has no retention policy; automation history is append-only. Long-lived vaults accumulate unbounded hidden data, and automation history is included in backups/exports.

### Evidence

- `docs/storage.md:282` — no journal cleanup/retention policy.
- `docs/storage.md:363` — "Completed journals, staged bytes, and replacement backups are retained indefinitely."
- `docs/ROADMAP.md` L-38 — automation history has no retention limit.
- `src/storage/fs/vault.ts` import transaction directories; no prune function.

### Scope

- Define a retention policy: resolved operations older than N days are eligible; unresolved/corrupt/recovery-required evidence is never deleted.
- Add a dry-run report (operation id, state, bytes, age) and an explicit prune action in Settings; optionally a bounded automatic prune on startup.
- Bound automation history (count/age) without breaking duplicate-event protection.
- Exclude retained transactions from snapshots as today; ensure backups do not grow with stale automation history.

### Acceptance criteria

- [ ] Resolved transactions can be pruned only after an explicit action (or a documented automatic policy).
- [ ] Prune reports bytes reclaimed and never touches unresolved evidence.
- [ ] Automation history is bounded with a documented rule.
- [ ] A crash during prune leaves a consistent state.
- [ ] Tests cover resolved/unresolved/corrupt states.

### Testing

Storage tests with fixtures for each state; Settings UI test; failure injection.

### Dependencies and risks

- Coordinate with ND-07/ND-18 (trash/restore) so recovery material is not deleted prematurely.
- Risk: deleting evidence that a user still needs; default to report-only, require confirmation.

---

## Creation checklist (for the later approved run)

Before creating any of these:

1. Re-check `git log`/`git status` and confirm the cited lines still exist.
2. `gh issue list --state all --search "<title>"` for duplicates (currently zero issues).
3. Confirm labels exist; create the label set once, or map to existing labels.
4. Create in controlled batches of 3–5; link the audit and backlog in each body.
5. Return the exact URLs.
6. Do not create items that require a design decision (`needs: design`) until the decision is recorded.
