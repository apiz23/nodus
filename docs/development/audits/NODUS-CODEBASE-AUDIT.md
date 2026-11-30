# Nodus codebase audit

**Date:** 2026-11-30
**Auditor role:** senior engineer / architect / QA / product and UX review
**Mode:** read-only repository audit. No source, test, configuration, branch, worktree, or GitHub record was changed.
**Deliverables:** this report, [`NODUS-DEVELOPMENT-BACKLOG.md`](NODUS-DEVELOPMENT-BACKLOG.md), [`NODUS-QUICK-WINS.md`](NODUS-QUICK-WINS.md), [`NODUS-ROADMAP-PROPOSAL.md`](NODUS-ROADMAP-PROPOSAL.md), [`NODUS-ISSUE-DRAFTS.md`](NODUS-ISSUE-DRAFTS.md).

---

## 1. Executive summary

Nodus is a substantial, unusually careful local-first Markdown workspace. The storage layer has real invariants (path containment, atomic replacement, hash-bound conditional writes, cooperative root locking, validated backups, manifest-checked portable import), and the UI is a working product rather than a prototype: notes, wiki links, backlinks, graph, databases with five layouts, relations, rollups, formulas, templates, automations, tasks, calendar, conflict review, settings, backups, and import/export are all connected.

The audit did **not** find a broken core or a collapsing architecture. It found a product that has outgrown its verification and performance scaffolding:

1. **The repository has no CI.** Every guarantee is verified manually on whichever machine the contributor uses. A three-OS product with native code and platform-specific filesystem semantics has no automated gate.
2. **Windows is development-verified only.** The manual Windows checklist is explicitly marked "not executed", and 53 copy-journal tests are skipped on Windows. This is the platform the current work is being done on.
3. **The editor path is O(vault) per operation.** Every note read and save walks and parses the whole vault; every autosave then triggers a full vault refresh, a search re-run, and a backlinks reload. This is the largest scaling limit in the product.
4. **Deletion is permanent.** Notes, folders, and attachments are removed from disk with only a dialog. There is no trash, undo, or recovery window, which contradicts the product principle "never silently lose an edit" in spirit.
5. **Several documented guarantees are false or stale.** Backup silently omits symlinked notes; an `attachments` folder differing only by case can hide every attachment from backup; the backup manifest documentation says v4 while code writes v7; `PRODUCT.md` says databases/rows/sync are not implemented; `docs/editor.md` says images are not managed.
6. **Accessibility is good in intent and uneven in interaction.** Focus is lost when a table cell becomes an editor, when a view switches, and when a palette command is cancelled.

**Verdict:** the local-first foundation is credible and worth protecting. The next tranche of work should be **reliability and verification first**, then **editor/save performance**, then **data-safety UX**, then **product depth**. New large surfaces (sync, plugins, AI, desktop packaging) should not start before the reliability gates exist.

### Top 10 next items (ranked; rationale in §15 and the roadmap)

| # | Item | Priority | Why now |
|---|---|---|---|
| 1 | Replace whole-vault lookup with an index (`F-01`) | P1 | Every open, save, relation lookup and API read currently walks and parses every note. |
| 2 | Fix the save → full-refresh → re-search → backlinks storm (`F-15`, `F-16`) | P1 | Every autosave costs a full vault scan, a re-search, a tree rebuild and skeleton flicker. |
| 3 | Add CI across Windows/macOS/Linux (`F-50`) | P1 | No automated typecheck, build, unit, browser or native gate exists. |
| 4 | Trash / undo for note, folder and attachment deletion (`F-34`) | P1 | Destructive actions are permanent and frequent. |
| 5 | Enforce Node 24 and harden Windows lock release (`F-51`) | P1 | On Node 22 every write reports "may have completed" after succeeding; the failure text is data-loss language. |
| 6 | Make backup complete or explicit (`F-02`, `F-03`, `F-06`) | P1 | Silent omission of symlinked notes and case-renamed attachments undermines the backup promise. |
| 7 | Focus management for views, tables and palette (`F-20`, `F-21`, `F-22`) | P2 | Keyboard and screen-reader users lose their place in everyday flows. |
| 8 | Execute Windows manual qualification and record evidence (`F-59`) | P1 | The platform gate is a checklist nobody has run. |
| 9 | Session token + CSP for the localhost app (`F-43`, `F-44`) | P2 | The API trusts loopback and an absent `Origin`; the document has no framing or CSP protection. |
| 10 | Database lifecycle: delete database/property/option, change type (`F-35`) | P2 | The single largest "real workspace" gap: schemas can grow but never shrink. |

---

## 2. Baseline and method

### 2.1 Repository baseline

| Field | Value |
|---|---|
| Repository | `apiz23/nodus` (public, GitHub) |
| Remote | `https://github.com/apiz23/nodus.git` (`origin`) |
| Checked-out branch | `main` |
| HEAD | `54fc4de33bdbed85620a60f9104a0819b36dc49f` — `Improve workspace documentation, editor layout and sidebar accessibility (#41)` |
| `origin/main` | `54fc4de` (local `main` fast-forwarded to match) |
| Relationship | HEAD equals `origin/main`; the earlier audit baseline `c6250b4` was the pre-squash twin of PR #40 and has been left behind by the pull. |
| Local `main` | `54fc4de` |
| Working tree | Clean except the untracked audit directory (`docs/development/audits/`). |
| Stashes | None |
| Worktrees | Main worktree plus `nodus-phase19-windows-investigation` (detached `256354a`), `nodus-win-par01-r1` (`29b21d6`), `nodus-win-par01-recovery` (`29b21d6`) — preserved, not touched. |
| Node in shell | `v22.12.0` (unsupported by `engines: >=24`); Node 24.19.0 available through `fnm` |
| Package manager | pnpm 11.9.0 |

The audit began on the pre-squash PR #40 branch; `git pull --ff-only origin main` fast-forwarded `main` to `54fc4de` (PR #41). PR #41 rewrote the README, fixed a narrow split-preview layout, and tightened sidebar accessibility labels. Findings affected by that change are marked below; no merge, rebase, reset, stash, branch deletion, or push was performed.

### 2.2 Recent merged work inspected

PRs #41 (documentation, split-preview layout, sidebar accessibility), #40 (Windows executor-lock evidence), #39 (Windows qualification remediation), #38 (Markdown composition / saved layouts), #37 (copy-journal short reads), #36 (calendar creation recovery), #35 (roadmap reconciliation), #34 (Work Item calendar), #33 (project templates), #31–#32 (column order/width), #30 (breadcrumb + virtualized PageTree), #28 (landing page), #26 (copy journal), #25 (restore admission), #24 (PDF/Word previews).

### 2.3 Verification actually run during this audit

| Command | Result |
|---|---|
| `pnpm typecheck` (Node 22 shell) | Exit 0 |
| Targeted storage suites on Node 22.12 | `storage-root-lock` fails 6/6; failures are Node-version-specific (see `F-51`). |
| Same targeted suites on Node 24.19 | 8/8 pass |
| Full suite on Node 24.19, default parallelism | 166 files, 1,849 tests, 85 skipped, 5 timeouts (see `F-53`) |
| Full suite on Node 24.19, `--maxWorkers=1` | 166 files passed; 1,764 passed, 85 skipped, 0 failed; 339.54 s (pre-#41 tree) |
| Post-#41 typecheck and focused tests | root/UI typecheck pass; `ui-sidebar`, `storage-executor-lock`, `editor-markdown-preview`: 62 passed, 4 skipped |
| Static inspection | Source, tests, scripts, docs, git history, branches, worktrees |

No browser smoke was run during this audit; the browser scripts were inspected statically. No vault outside temporary test directories was touched.

### 2.4 Evidence vocabulary

- **VERIFIED** — direct code, documentation, or reproducible command evidence.
- **STRONG** — code path is clear and the impact follows, but a runtime reproduction or platform check is still needed.
- **SPECULATIVE** — a plausible risk or opportunity that requires investigation before it becomes a bug report.

No speculative item is presented as a defect.

---

## 3. Product reconstruction

### 3.1 What Nodus is

Nodus is a single-owner, local-first workspace: a directory of Markdown notes plus versioned JSON database definitions and saved views, served by a localhost Node API to a React SPA. A note is ordinary Markdown with optional YAML frontmatter; a stable UUID in `nodus.id` preserves identity across renames. Structured data lives in the note's `nodus_data` frontmatter and in `databases/*.json`; saved views are separate JSON files. There is no server, account, telemetry, AI call, or required network dependency in the core.

The intended user (from `PRODUCT.md`) is one person on one or more personal devices, with an optional home relay. Collaboration, multi-tenant accounts, and mobile-native clients are out of scope.

### 3.2 Feature inventory and real status

| Area | Status | Evidence |
|---|---|---|
| Markdown notes, frontmatter, stable IDs | Implemented | `src/domain/note.ts`, `src/format/note-format.ts` |
| Atomic writes, conditional writes, root lock | Implemented with documented limits | `src/storage/fs/atomic.ts`, `root-lock.ts`, `vault.ts` |
| Backup/restore | Implemented (manifest v7, reads 1–7) with gaps | `src/storage/backup/backup.ts`, `docs/storage.md` |
| Portable export/import | Implemented, preview-bound, journaled | `src/storage/portable/`, `src/storage/fs/vault.ts` |
| Live Markdown editor, preview, outline, tables | Implemented | `ui/src/Editor.tsx`, `ui/src/editor/**` |
| Search, filters, saved searches/history | Implemented; in-memory derived index | `src/search/**`, `ui/src/useNoteSearch.ts` |
| Wiki links, backlinks, discovery, graph | Implemented; derived, no persisted link records | `src/links/**`, `ui/src/GraphView.tsx` |
| Databases, five saved-view layouts | Implemented | `src/database/**`, `ui/src/DatabasesView.tsx` |
| Relations, rollups, formulas | Implemented with limits | `src/database/relations.ts`, `formula-engine.ts` |
| Automations, templates | Implemented with limits | `src/database/automations.ts`, `templates.ts` |
| Tasks (derived GFM checkboxes) | Implemented with limits | `src/tasks/extract.ts`, `ui/src/TasksView.tsx` |
| Calendar / Work Items | Implemented (MVP) | `ui/src/DatabaseLayouts.tsx` |
| Conflict review / sync bridge | Implemented but experimental; PR #41 README now says so | `ui/src/ConflictsView.tsx`, `src/sync/**` |
| Plugin architecture | Metadata only; no runtime | `src/plugins/**`, `docs/plugin-workstream-p5-readiness.md` |
| Desktop packaging | **Not implemented**; browser + Vite dev/preview server only | `ui/vite.config.ts`, no Electron/Tauri dependency |
| Mobile client | Not implemented (responsive web only) | `PRODUCT.md` |

### 3.3 What is missing, limited, or misleading

- **Deletion**: permanent for notes, folders, attachments; no trash/undo.
- **Schema lifecycle**: no database deletion, property deletion, option deletion, or property-type change in the UI.
- **Record detail**: rows open the underlying note; there is no database-record detail surface that combines properties, relations and context.
- **Organization**: no drag-and-drop for notes/folders; Kanban cards cannot be dragged.
- **External edits**: the database snapshot watcher exists, but the editor does not live-reload an externally edited note.
- **Import/export**: export is synchronous with no cancel/progress; backups are merge-restores, not point-in-time rollback.
- **Packaging**: starting Nodus requires a terminal, Node 24, pnpm, and a dev/preview server.
- **Backup verification**: manual; no scheduled or verified restore drill.
- **Accessibility**: strong labels and focus traps in places, but focus loss in common flows and no automated axe gate.

---

## 4. Architecture

### 4.1 Layer map

```
ui/ (React 19 + Vite + Tailwind v4 + shadcn/ui)
  └── fetch → /api on 127.0.0.1 (same Vite origin)
src/ui-server/api.ts (2,665 lines, hand-written router + DTO mapping)
  ├── src/storage/fs/vault.ts (3,699 lines; FileSystemVault)
  │     ├── atomic.ts, safe-path.ts, scan.ts, folders.ts
  │     ├── root-lock.ts, executor-lock.ts (native)
  │     ├── copy-operation-journal.ts
  │     └── portable/, backup/
  ├── src/database/** (schema, views, relations, rollups, formulas, automations, templates)
  ├── src/search/**, src/links/**, src/indexing/** (derived, in-memory)
  ├── src/tasks/**, src/organization/**, src/calendar/**, src/temporal/**
  └── src/sync/**, src/relay/** (experimental, not wired to a script)
```

### 4.2 Boundaries that hold

- The browser never imports Node, SQLite, relay, or storage code; DTOs are explicit.
- The API binds `127.0.0.1` only, checks `Origin` when present, and applies a vault allow-list for typed paths.
- Format versions are explicit; strict readers reject newer versions rather than rewriting.
- Derived indexes are rebuildable and never authoritative; Markdown and JSON remain the source of truth.
- Writes funnel through `FileSystemVault`; the UI does not touch files directly.

### 4.3 Boundaries under strain

| Problem | Evidence | Consequence |
|---|---|---|
| `FileSystemVault` is a 3,699-line god object | `src/storage/fs/vault.ts` | Storage, import execution, copy journal, templates, attachments, relationships and health all change in one file. |
| `api.ts` is a 2,665-line if/else router | `src/ui-server/api.ts:431-1500+` | Every endpoint shares one closure; validation and error mapping are easy to miss. |
| `App.tsx` is 2,225 lines with 38 `useState` and 18 `useEffect` | `ui/src/App.tsx` | Note lifecycle, vault lifecycle, preferences, commands, dialogs and layout are coupled in one component. |
| `DatabasesView.tsx` is 2,330 lines | `ui/src/DatabasesView.tsx` | Schema editing, row editing, five layouts, filters, relations and calendar creation share one component. |
| No memoization anywhere in `ui/src` | grep `React.memo` → 0 | A keystroke re-renders the sidebar, tree and editor shell. |
| Duplicate platform logic | `scan.ts`, `folders.ts`, `attachments.ts`, `vault.ts` each compare reserved names differently | Case-only rename can change semantics (see `F-03`). |

---

## 5. Storage and data integrity

### 5.1 Guarantees that are genuinely implemented

Verified positively:

- Temporary sibling + `fsync` + replace-rename (`atomic.ts:42-69`), with a bounded Windows retry for `EPERM/EACCES/EBUSY` (1.55 s).
- Conditional writes compare the raw SHA-256 immediately before replacement (`vault.ts:1014+`).
- A cooperative per-root lock uses exclusive `wx+` creation, never steals a lock, and documents manual recovery (`root-lock.ts`).
- Path validation rejects absolute paths, `..`, hidden segments, reserved namespaces, symlink containment escapes, and case/NFC collisions.
- Portable export writes a self-validated manifest last and refuses extra files (`portable/manifest.ts`).
- Import validates the whole source, binds execution to a preview token, stages exact bytes, and journals every decision.
- Backup writes a manifest last, validates hashes and IDs, and refuses to overwrite a non-empty target.

This is above the norm for a local-first app and should be preserved.

### 5.2 Where the guarantees break

#### F-01 — Every note lookup scans and parses the whole vault (P1, VERIFIED)

`locateNote()` calls `walkVault(this.root)` and parses every `.md` file, then compares IDs (`vault.ts:3601-3634`). `readNote`, `readNoteWithHash`, `replaceNote`, `deleteNote`, relation lookups and many API reads go through it. There is no in-memory or persistent ID/path index. Database row projection similarly scans the vault; the roadmap records ~4.5 s for 5,000 notes (`docs/ROADMAP.md`, L-16).

Impact: opening or saving one note is O(N) file reads and YAML parses; large vaults become progressively unusable. This is a **proven** structural bottleneck, not a hypothesis.

#### F-02 — Backup silently omits symlinked or out-of-tree notes (P1, VERIFIED)

`walkVault` records symlinks and unsupported entries as `UNSAFE_PATH` issues (`scan.ts:77-84`). `parseNotesStrict()` discards `walked.issues` (`vault.ts:3504-3506`), and `snapshotUnlocked()` filters only attachment issues (`vault.ts:1849-1864`). `createBackup` therefore writes a manifest that looks complete while a symlinked `.md` note is absent. `docs/storage.md:310` claims normal operations throw rather than silently skipping a bad file.

Impact: a user who keeps a note symlinked (common with Dropbox/OneDrive/Obsidian setups) discovers the omission only when restoring. The manifest passes validation.

#### F-03 — Case-only `attachments` rename can hide every attachment from backup (P1, STRONG)

Reserved-name checks disagree:
- `scan.ts:99` compares `dirent.name === ATTACHMENTS_DIR` (case-sensitive).
- `attachments.ts:36` requires literal `attachments/`.
- `folders.ts:26` rejects only `firstRaw === 'attachments'`.
- `vault.ts:3727` and `backup.ts:267` compare case-insensitively.

On NTFS/APFS, renaming `attachments` to `Attachments` (or creating `Attachments/sub`) changes whether the directory is treated as managed media. If it is treated as an ordinary folder, `collectAttachments` never enumerates its files, so `listAttachments`, `snapshot`, backup and export omit every attachment while still validating as complete.

Impact: silent loss of all attachments in a backup, on case-insensitive filesystems. Needs a reproduction test but the divergent predicates are verified.

#### F-04 — Import `staged` journal transition is written outside the root lock (P2, VERIFIED ordering)

`vault.ts:2163-2172` writes the initial journal under `withVaultRootLock`; after staging payloads, `vault.ts:2188-2189` writes `state: 'staged'` **after the lock scope closed**. A concurrent Nodus process can hold the lock while this process mutates the transaction journal, and a crash between the journal write and the next lock acquisition leaves a `staged` operation that blocks every later snapshot/backup/import until recovery.

Impact: rare but recovery-heavy; contradicts the "every journal transition is lock-scoped" expectation.

#### F-05 — Backup failure is misclassified and blocks its own retry (P2, VERIFIED)

All write failures are wrapped as `STORAGE_FAILURE` (`backup.ts:144-219`), never `PARTIAL_WRITE`, even after many files were written. Because the target is now non-empty, `createBackup` refuses a retry (`backup.ts:125-133`). The user is told to "inspect before retrying" but gets no list of written paths and no machine-readable partial marker.

Impact: a disk-full or antivirus interruption leaves an unusable directory and a generic error; recovery is manual directory surgery.

#### F-06 — Backup validation accepts unmanifested extra files (P2, VERIFIED)

`validateBackup` iterates only `manifest.files`; extra-file detection covers only the managed subdirectories (`backup.ts:354-556`, `244-341`). An extra `notes/foo.md` or root-level file is never noticed. Portable export does the opposite (`manifest.ts:130-135`).

Impact: a stale manifest plus appended payloads validates as complete and restores only the manifest subset. The user believes the vault was fully restored.

#### F-07 — Successful exclusive publish can leave a silent temporary hard link (P3, VERIFIED)

`writeFileAtomicExclusive` swallows the post-publish `rm` failure (`atomic.ts:94`). The write reports success, but a `.nodus-tmp-*` hard link remains. Health then reports `INCOMPLETE_WRITE` forever and copy preview fails closed (`vault.ts:430`) with no hint that the artifact is a benign twin.

Impact: confusing permanent "interrupted write" state after an actually successful create.

#### F-08 — Import and copy journal retention is unbounded (P2, VERIFIED)

Completed import transactions retain staged bytes and replacement backups indefinitely (`docs/storage.md:363`); the copy journal has no cleanup or retention policy (`docs/storage.md:282`); automation history is append-only (roadmap L-38). There is no UI to inspect or prune completed operations.

Impact: long-lived vaults grow without bound; backups/exports include automation history, so the cost propagates.

#### F-09 — Windows copy-journal reads fail despite documentation (P2, VERIFIED)

Journal reads require `(mode & 0o077) === 0` (`copy-operation-journal.ts:1033,1036`). On Windows Node reports `0666` regardless of the requested mode (documented in `docs/windows-development.md:106`). `docs/windows-development.md:108-110` claims "Reading an existing journal, including one copied from macOS, still works". It does not: the record is classified corrupt, admission blocks imports/restores/backups/exports, and `recover()`/`cancel()` throw `UNSUPPORTED_PLATFORM`, so the only exit is manual deletion of the evidence the policy says never to delete.

Impact: a vault that carries journal evidence from macOS becomes permanently blocked on Windows. Narrow today because note-copy is not wired to the UI, but it is a false guarantee.

#### F-10 — Restore is merge-only, not rollback (P2, VERIFIED)

`restoreBackup` delegates to `applyImport` (`backup.ts:589-623`). Existing unrelated notes are left alone; only ID/path conflicts are replaced with `overwrite: true`. The UI labels the action "Restore", and users reasonably expect a point-in-time rollback.

Impact: after a bad bulk edit, "restore" does not remove notes created after the backup. The stored documentation is honest, but the product semantics are surprising.

#### F-11 — Folder impact inventory has no size bound (P3, VERIFIED)

`folders.ts:121-125` reads every child `.md` with `readFile` and parses it to build the confirmation token. A multi-GB note or a huge folder can exhaust memory during a delete preview.

#### F-12 — Read-side symlink swap is still possible (P3, STRONG)

`vault.ts:3783-3788` does `assertNotSymlink()` then `readFile()`; the import reader uses `O_NOFOLLOW` + dev/ino recheck (`limits.ts:48-51`), but note/image reads do not. A local actor able to swap a leaf between check and read can return bytes from outside the vault. The write-side race is documented; the read-side equivalent is not.

#### F-13 — Atomic replacement loses POSIX mode/ACL/xattrs (P3, VERIFIED)

`writeFileAtomic` creates a new temporary file and renames it over the target (`atomic.ts:42-69`); ownership, mode, ACLs and extended attributes of the original are not preserved. Documented as L-07 in the roadmap, but still a real surprise in shared or permission-managed vaults.

---

## 6. Security

### 6.1 Positive controls verified

- Loopback-only binding (`ui/vite.config.ts:53,68`; relay default `127.0.0.1`).
- Origin allow-list with no wildcard (`api.ts:2651-2674`); Vite CORS restricted (`vite.config.ts:23-28,56`).
- Attachment pipeline: extension allow-list, magic-byte validation, UUID-prefixed paths, 10 MiB cap, symlink rejection, `nosniff`, `default-src 'none'; sandbox` on every binary response, sanitized `Content-Disposition` (`attachments.ts`, `api.ts:550-606`).
- Markdown rendering uses React elements only; no `dangerouslySetInnerHTML`/`innerHTML`; raw HTML is escaped; `safeHref` rejects unsafe protocols; local images are revalidated server-side (`MarkdownPreview.tsx`, `vault.ts:575-594`).
- Import validates before writing; manifest hashes; preview-token binding; symlink and entry limits.
- Backup refuses a non-empty target, refuses a target inside the vault, verifies hashes, rejects symlink components.
- Relay tokens and pairing codes use `randomBytes`, are SHA-256-hashed at rest, and the admin token uses `timingSafeEqual`; client tokens are memory-only.
- No secrets, `.env` files, `eval`, or dynamic code loading in the app; Vite denies `.env`, keys, `.git`, Markdown and vault metadata paths.

### 6.2 Findings

#### F-43 — Local API has no session token; `Origin` is optional (P2, VERIFIED)

`checkOrigin` returns when `Origin` is absent (`api.ts:2668-2670`). Any local process, or another user on a multi-user machine, can call read/write/delete/vault-switch/backup endpoints on `127.0.0.1` without an `Origin`. Loopback is not an authorization boundary. Browser drive-by attacks are largely blocked because cross-origin fetches send `Origin` and JSON POSTs preflight, so this is defense-in-depth rather than a remote exploit.

Fix: mint a per-server capability token, inject it into the served HTML, require it on every `/api` call, validate `Host`, and reject `Sec-Fetch-Site: cross-site`.

#### F-44 — No CSP or framing protection on the app document (P2, VERIFIED absence)

`ui/index.html` has no CSP meta tag; only attachment responses set a sandbox CSP. A malicious page can frame `http://127.0.0.1:5173` and clickjack destructive actions. Add `frame-ancestors 'none'`, `X-Frame-Options: DENY`, a strict `default-src 'self'` policy, and an explicit font/image policy.

#### F-45 — DOCX preview parses attacker bytes without a decompression limit (P3, STRONG)

`mammoth.extractRawText` runs on the uploaded buffer (`api.ts:593`); the only gate is the 10 MiB compressed upload. A zip bomb `.docx` can inflate to gigabytes inside the single Node process that also serves the API. Check the ZIP central directory for total uncompressed size and ratio, and extract in a worker with a timeout and heap cap.

#### F-46 — Remote images auto-load from notes (P3, VERIFIED)

`MarkdownPreview.tsx:68-73` accepts any `https://` image and renders it with `referrerPolicy="no-referrer"`. A shared or imported note can beacon the user's IP and open time to an attacker. `no-referrer` reduces but does not remove the signal. Block remote images by default or require explicit consent; the CSP should reflect the chosen policy.

#### F-47 — Backup default root is the vault's parent directory (P3, VERIFIED)

When `NODUS_BACKUP_ROOTS` is unset, the only allowed backup/export root is `dirname(vault)` (`api.ts:2565-2573`). A caller that reaches the API can write a complete plaintext copy into any sibling folder (e.g. Desktop). This is a usability default, not a vulnerability on its own, but it widens the blast radius of F-43. Require an explicit root or a native-picker confirmation.

#### F-48 — Vault allow-list is only enforced on `POST /api/vault/open` (P3, VERIFIED)

`savedVaultPath`, `NODUS_VAULT` and the native picker activate a vault without `assertVaultAllowed` (`api.ts:2539-2555`, `:273-275`). Writing a preference file with any absolute path makes the next launch open that directory. The allow-list is really a browser-origin control, not a filesystem boundary; the documentation should say so.

#### F-49 — Relay pairing limiter never refills and accepts arbitrary relay URLs (P3, VERIFIED; experimental/unwired)

`relay/auth.ts:24` creates a rate limiter with `refillPerSecond: 0`, so five bad pairing attempts permanently disable pairing for that socket address until restart. Behind a reverse proxy all clients share one address. Separately, `api.ts:431-447` accepts a user-supplied `relayUrl` (scheme/host checked only), so a pasted URL can receive the pairing code and the vault. The relay is experimental and not wired to a product script, so this is lower priority than the app-facing issues, but it should be fixed before any sync promotion.

#### F-65 — Plugin permissions are inert metadata (P3, VERIFIED, honestly disclosed)

There is no plugin loader and no code execution. `docs/plugin-security.md` states that capabilities are metadata and that fingerprints are not publisher identity. This is correct today; the risk is a future loader treating manifest capabilities as enforcement. Keep a hard check before any loader work.

#### F-42 — Check-then-use containment remains (P3, SPECULATIVE)

`resolveInsideRoot` checks the nearest existing ancestor with `realpath`, then callers write later. On Windows, junction creation needs no admin. The documentation acknowledges the residual race for writes; the read-side analogue is F-12. Do not claim atomic containment.

---

## 7. Performance

### 7.1 Proven or strongly evidenced

| Finding | Evidence | Scale |
|---|---|---|
| Whole-vault scan per note read/save | `vault.ts:3601-3634`; ~4.5 s row reads at 5,000 notes recorded in roadmap | Grows linearly with vault size per operation |
| Save triggers full refresh + re-search + backlinks reload | `App.tsx:1075`, `:435-452`; `BacklinksPanel.tsx:31-33` | Every autosave, ~700 ms after typing |
| Per-keystroke IndexedDB write | `App.tsx:1369-1392`; `draftRecoveryJournal.ts:114-132` | One readwrite transaction per character |
| No memoization | `React.memo` count = 0 | Sidebar/tree re-render per keystroke |
| `wordCount(body)` each render | `Editor.tsx:241` | Splits the whole document per render |
| Graph layout on selection | `GraphView.tsx:182,205`; `graph-model.ts:424-460` | O(n²·iterations) synchronous work per node selection |
| Main workspace chunk ~738–755 KB | `dist/assets/App-*.js` 755,653 bytes; roadmap notes 799 KB | Blocks first note render |
| Kanban/Calendar/Gallery not virtualized | `docs/ROADMAP.md` L-23 | Large views risk jank |
| Search rebuilds in memory with 5 s TTL | `snapshot-cache.ts` | Every process/warmup; external edits delayed |

### 7.2 Hypotheses that need measurement

- Typing latency on a 1 MB note with live decorations; the docs say 1 MB is unverified.
- Graph frame time at 200 nodes on a low-end laptop; the algorithm is clear but no profile exists.
- Backup/export time and memory for a 5,000-note vault at the documented limits.
- Import plan memory at 10,000 resources / 256 MiB: the plan and transaction are retained in memory.

No performance budget is enforced anywhere; historical numbers are observational.

---

## 8. UX and product audit

### 8.1 Flows that work well

- First-run vault setup has explicit recovery states and does not silently create a replacement for a missing vault.
- Draft recovery, conflict resolution, external-change detection, and stale-write handling are unusually complete.
- Command palette covers 26 commands, groups, keywords and note search.
- Sidebar tree is virtualized with keyboard navigation and breadcrumbs.
- Database table is semantic, virtualized, and supports keyboard focus regions.

### 8.2 Findings

#### F-20 — Command palette reports success when navigation is cancelled (P2, VERIFIED)

`openNoteById` returns early when the user cancels "Discard unsaved changes?" (`App.tsx:735-738`). The palette treats the resolved promise as success, closes, and suppresses focus restoration (`CommandPalette.tsx:561-566`). The user loses their place with no message.

#### F-21 — Database table cell editing loses focus (P2, VERIFIED)

Table cells replace the "Edit …" button with an editor (`DatabasesView.tsx:1960-1966`) but `restoreCardFocus` explicitly skips tables (`:1132-1134`) and `beginEditing` never focuses the new control (`:1110-1119`). Focus falls to `body`; Save/Cancel does not return it. Kanban/Gallery restore focus; the table does not.

#### F-22 — View changes do not move or announce focus (P2, VERIFIED)

`onView` only calls `setView` (`App.tsx:1828-1830`); `<main tabIndex={-1}>` is never focused and there is no live announcement. Switching to Tasks/Graph/Databases/Settings leaves assistive technology on the sidebar button and keyboard users at the top of the document.

#### F-23 — Search results are not a listbox and cost up to 50 tab stops (P2, VERIFIED)

`PageTree.tsx:560` uses a labelled `div` with no role; each result is a separate button. Arrow handling exists but is undiscoverable, and leaving the list requires tabbing through every result. Use `listbox`/`option` or `list`/`listitem` with roving tabindex and `aria-activedescendant`.

#### F-24 — Shortcut conflicts and an incomplete reference (P2, STRONG/VERIFIED)

The registry contains only 5 shortcuts (`shortcuts.ts:41-82`), while the editor adds bold/italic/link/heading/table keys and the graph/tree add navigation keys; the "Keyboard shortcuts" dialog shows only the registry. `mod+n` is reserved by browsers and often cannot fire. On macOS, `Ctrl+K` is "kill to end of line" in text fields, yet the palette accepts Ctrl as primary and is allowed in the editor (`shortcuts.ts:164-172`). The comment says the opposite of the code.

#### F-25 — Search history stores every intermediate keystroke (P3, VERIFIED)

`useNoteSearch.ts:29-30` records history after every debounced response; `searchPersistence.ts` keeps 20 entries. Typing "project alpha" evicts useful history with prefixes. Record on submit/selection instead.

#### F-26 — Search results are replaced by skeletons on every query change (P3, VERIFIED)

`useNoteSearch` returns empty results until the new response arrives (`:44-45`), and `PageTree.tsx:541-547` shows skeletons. Users cannot scan while refining a query.

#### F-27 — "Collapse all folders" is not persisted (P3, VERIFIED)

`PageTree.tsx:256-262` treats an empty stored set as "uninitialized" and re-expands every folder. Users cannot keep a large tree collapsed across reloads.

#### F-28 — Folder delete has no retry when inspection fails (P3, VERIFIED)

`PageTree.tsx:415-423` only sets `deleteImpact` on success; the dialog's destructive button stays disabled forever (`:676`) with no retry control. A transient API failure makes deletion appear broken.

#### F-29 — Eight native `window.confirm` dialogs (P2, VERIFIED)

`App.tsx:583,736,950,1448,1492,1516,1611,1655` use browser confirms for discard/delete decisions, while the rest of the app uses themed `AlertDialog`. They are not themed, not mobile-friendly, and can interrupt a palette command mid-flight.

#### F-30 — "Page" and "note" name the same object (P3, VERIFIED, partially fixed by #41)

PR #41 removed the duplicate sidebar "New page" action. The tree toolbar says "New note" (`PageTree.tsx:521`) while its empty state says "New page" and "No pages yet" (`PageTree.tsx:576-583`); docs and the palette say "note". Pick one term.

#### F-31 — Kanban has no drag (P3, VERIFIED)

`DatabaseLayouts.tsx:55-80` has no drag handlers; "Move" opens a select editor per card. Keyboard accessibility is good, but the visual affordance sets a drag expectation.

#### F-32 — No error boundary (P2, VERIFIED absence)

A render exception in `App` or a view blanks the whole workspace. Add a top-level boundary with "Reload", "Reopen vault", and a copyable error report.

#### F-33 — Google Fonts at runtime, unused Geist dependency (P2, VERIFIED)

`ui/index.html:28-33` loads Inter and Sora from `fonts.googleapis.com`; `package.json:47` ships `@fontsource-variable/geist` but nothing imports it. This contradicts the offline/local-first claim, delays first paint, and leaks a request per launch. Self-host the two fonts (or switch to Geist) and remove the unused package.

#### F-34 — No trash or undo for deletion (P1, VERIFIED)

`NoteDialogs.tsx:131`, `PageTree.tsx:667`, and `AttachmentBrowser.tsx:143` state that deletion is permanent. There is no trash folder, no soft delete, and no undo for note/folder/attachment removal.

#### F-35 — No database/property/option deletion or type change (P2, VERIFIED)

`docs/ROADMAP.md` L-14/L-15; the UI supports creating and renaming schemas/properties/options but not deleting them or changing a property type. Orphan views are diagnosed but not removable.

#### F-36 — No record detail page (P2, STRONG)

Database rows open the underlying note (`DatabasesView.tsx:1127-1130`). The note editor shows general properties, but a database record has no dedicated detail surface combining its typed properties, relations, backlinks and context. `docs/product-vision.md` lists this as a target capability.

#### F-37 — No drag-and-drop for notes/folders (P3, VERIFIED)

Organization uses dialogs and path edits (`docs/ROADMAP.md` L-27). This is a standard PKM interaction and a frequent request.

#### F-38 — No editor live-reload for external changes (P2, VERIFIED)

Database snapshots have a watcher/reconciler (`snapshot-reconciler.ts`), but the editor does not reload an externally changed note. Users editing in Obsidian/Vim see stale content until they save or reload.

#### F-39 — Export is synchronous with no cancel/progress (P3, VERIFIED)

`exportVault` runs inside the API request (`docs/storage.md:343`), and the UI shows a spinner. Large exports block and cannot be cancelled.

#### F-40 — No attachment orphan cleanup (P3, STRONG)

Attachments are managed files with reference warnings on delete, but there is no report or bulk cleanup for attachments no note references. Storage grows silently.

#### F-41 — No packaged desktop app (P2 strategic, VERIFIED)

There is no Electron/Tauri shell, installer, auto-update, file-association, or tray/global-capture surface. The product is a browser tab backed by `pnpm dev`/`pnpm preview`. This is the largest gap between "local-first app" and "application a normal person can install".

### 8.3 Product opportunities (not defects)

- Favorites/pinned notes and a daily-note workflow are absent; both are common PKM primitives that fit the local-first model.
- Bulk note operations (multi-select move/tag/delete) are absent.
- Print/PDF export of a note is absent.
- Custom themes beyond light/dark are absent.
- No global quick-capture/inbox surface.

These are roadmap candidates, not audit findings, and should be validated with users before implementation.

---

## 9. Accessibility

**Strengths:** semantic table with `aria-rowcount`/`rowindex`, labelled tree items with `aria-expanded`/`aria-level`, focus traps in the mobile sidebar, graph roving focus and a screen-reader help paragraph, `aria-live` save and search status, reduced-motion CSS, and labelled dialogs.

**Weaknesses:** focus loss in the three flows above (F-20–F-22), search results without list semantics (F-23), native confirms (F-29), no automated axe/ARIA check, and no documented WCAG conformance target. `PRODUCT.md` says no formal level is confirmed.

Recommendation: add `@axe-core/playwright` (or axe-core in the DOM test layer) to the browser smoke, fix the three focus flows, and document a target (WCAG 2.2 AA for the workspace shell) with known exceptions.

---

## 10. Cross-platform

| Platform | State | Evidence |
|---|---|---|
| macOS | Primary verification environment historically; healthy | roadmap verification logs; `native` build on Darwin |
| Windows | Development-verified only; manual checklist unexecuted | `docs/development/windows-qualification.md:3-8`; `docs/windows-development.md:3-4` |
| Linux | Not qualified; some tests POSIX-only; no CI | no workflow; docs silent |

Specific gaps:
- 53 copy-journal tests skipped on Windows; the state machine is untested there.
- Windows journal reads fail on the POSIX permission check (F-09).
- Windows rename retry budget is 1.55 s; long antivirus holds still surface `EPERM`.
- Case-only renames and long paths/Unicode are on the manual checklist, not automated.
- Native executor-lock builds require VS Build Tools/Python on Windows and are not part of the default developer path.

---

## 11. Testing and CI

### 11.1 Shape

- 166 test files; 1,849 tests collected on Node 24.19; 85 skipped.
- Unit/integration suites are real assertions with temp directories, loopback ports, and isolated SQLite.
- UI tests are `react-dom/server` string assertions; no DOM emulator, no Testing Library.
- 34 browser/smoke scripts exist; 23 are not reachable from any npm script.
- Storage tests never touch a real vault; browser tests use a temporary vault and loopback.

### 11.2 Findings

- **F-50 No CI** — no `.github/` directory, no workflow, no required checks. Every gate is manual.
- **F-51 Node guard** — Node 22 makes `storage-root-lock`/`storage-vault` fail with "operation may have completed" messages; Node 24 passes. Only `browser-smoke` checks the version.
- **F-52 Default suite requires an unused native addon** — `storage-executor-lock.test.ts` loads `native/executor-lock/build/Release/executor_lock.node`; the addon is not imported by any production module; `native/executor-lock/build/` is gitignored. A clean `pnpm test` can fail before any product test.
- **F-53 Parallel timeouts** — 5 failures at the 5 s default under 166 workers (`storage-import-execution`, `sync-keep-local`), all pass in isolation. The suite is flaky under load.
- **F-54 Typecheck gap** — `tsconfig.json` includes only `test/**/*.ts`; `tsconfig.ui.json` includes 6 of 23 `.tsx` tests. Seventeen test files are not typechecked.
- **F-55 SSR-only UI tests** — 19 of 23 `.tsx` tests use `renderToStaticMarkup`; keyboard/focus/dialog flows are only covered by Playwright scripts that CI does not run.
- **F-58 Unscripted smokes** — 23 of 34 smoke scripts (including mobile, conflict, connections, project management, breadcrumbs) are not in `package.json`.
- **F-59 Windows qualification** — the manual checklist is entirely unexecuted; 53 journal tests skip on Windows.
- **F-60 Untested seams** — sync resolution HTTP routes (`/api/sync/resolutions/*`) have no API tests; the OS folder picker has no test of its platform command construction.
- **F-56/F-57 Missing quality gates** — no lint/format tooling and no coverage measurement or thresholds.

### 11.3 Baseline result

The authoritative serial run (`--maxWorkers=1`) on Node 24.19.0:

```
Test Files  166 passed (166)
Tests       1764 passed | 85 skipped (1849)
Duration    339.54s
```

So the suite is green when serialized. The five failures in the parallel run are load-induced 5 s timeouts, not product failures; they are still a CI hazard because a default `pnpm test` is red. `pnpm typecheck` also passes. The gap is enforcement, not the existence of tests.

After fast-forwarding to PR #41 (`54fc4de`), root/UI typecheck still passes and the three suites touched by the PR (`ui-sidebar`, `storage-executor-lock`, `editor-markdown-preview`) pass 62 tests with 4 skips. The full serial suite was not re-run after #41; the changes are documentation, sidebar/editor markup and tests, with no storage-path change.

---

## 12. Documentation

Documentation is abundant and often excellent, but it has drifted from code in ways that mislead contributors and agents:

- **F-64a** `PRODUCT.md:36-49` says "read-only database schemas", "Database rows, views, relations, formulas ... are not implemented", and "The local UI does not currently call relay sync endpoints". All three are false today.
- **F-64b (resolved by PR #41)** The old `README.md` said "**Not implemented in the UI:** sync connection". The new README correctly labels sync experimental and points to the Conflicts workflow; keep this fixed.
- **F-64c** `docs/storage.md:379-402` documents backup manifest version 4; `layout.ts:14` writes version 7 and reads 1–7.
- **F-64d** `docs/editor.md:78` says image files "are not copied or managed by Nodus"; the attachment manager does exactly that.
- **F-64e** Roadmap test counts and baseline hashes are stale relative to 1,849 collected tests and PRs #40–#41.
- **F-14** `backup.ts:1095` casts `version` to `1|2|3|4|5|6`, hiding v7 from the type system.

There is also no issue tracker history: `gh issue list --state all` returns zero records. The roadmap is the only backlog, and it mixes history, status, and proposals in a 3,000-line document.

---

## 13. GitHub issue and PR audit

- Open issues: **none**.
- Recently closed issues: **none**.
- Open PRs: **none**.
- Merged PRs: #41 (HEAD), #40, #39, #38, #37, #36, #35, #34, #33, #32, #31, #30, #28, #26, #25, #24.
- Branches with unique content not on `origin/main`:
  - `origin/feat/responsive-editor-redesign` — 5 commits including `f481096` "responsive editor and preview layout with compact tabs" and `test/ui-editor-split-layout.test.tsx` (171 lines), **not merged**. PR #41 contains a narrow split-preview fix but not the branch's dedicated test or full layout work.
  - `origin/feature/nodus-current-development`, `origin/publication/nodus-core-20261116`, `origin/integration/phase19-m1-m5`, etc. — mostly squash-merged or preserved rescue work; not audited for merge readiness.
- Duplicate/stale issue risk: not applicable because no issues exist. The roadmap contains obsolete proposals (e.g. Phase 22 plugin architecture superseded by a separate workstream) and marks PR #29 as open/superseded although no PR is open now.

**Recommendation:** start using issues for the approved subset of this backlog; keep the roadmap as the strategic narrative and link issues to it. Do not create all findings as issues.

---

## 14. Findings register

Priorities: P0 critical, P1 high, P2 medium, P3 low. Evidence: V=verified, S=strong, X=speculative.

### Storage and data integrity

| ID | Finding | Priority | Type | Evidence |
|---|---|---|---|---|
| F-01 | Note lookup scans and parses the whole vault | P1 | performance/architecture | V |
| F-02 | Backup silently omits symlinked/out-of-tree notes | P1 | bug/data integrity | V |
| F-03 | Case-only `attachments` rename can hide all attachments from backup | P1 | bug/data integrity | S |
| F-04 | Import `staged` journal write outside root lock | P2 | bug | V/S |
| F-05 | Backup failure misclassified; non-empty target blocks retry | P2 | bug/reliability | V |
| F-06 | Backup validation accepts unmanifested extra files | P2 | bug | V |
| F-07 | Silent temp hard link after successful exclusive publish | P3 | bug | V |
| F-08 | Import/copy journal and automation history retention unbounded | P2 | technical debt | V |
| F-09 | Windows copy-journal reads fail despite docs | P2 | bug/cross-platform | V |
| F-10 | Restore is merge-only, not rollback | P2 | feature gap | V |
| F-11 | Folder impact inventory unbounded reads | P3 | performance | V |
| F-12 | Read-side symlink swap TOCTOU | P3 | security | S |
| F-13 | Atomic replace loses mode/ACL/xattrs | P3 | data integrity | V |
| F-14 | Backup manifest docs/type cast drift (v4 vs v7) | P3 | documentation | V |

### Performance

| ID | Finding | Priority | Type | Evidence |
|---|---|---|---|---|
| F-15 | Save triggers full refresh, re-search, backlinks reload | P1 | performance/UX | V |
| F-16 | Per-keystroke IndexedDB write; no memoization; word count per render | P1 | performance | S |
| F-17 | ~738–755 KB workspace chunk; no view-level splitting | P2 | performance | V |
| F-18 | Graph layout recomputes on every selection | P2 | performance | S |
| F-19 | Search index is in-memory, TTL, literal substring | P2 | performance/feature | V |

### UX and accessibility

| ID | Finding | Priority | Type | Evidence |
|---|---|---|---|---|
| F-20 | Palette reports success when discard is cancelled | P2 | bug | V |
| F-21 | Database table cell editing loses focus | P2 | accessibility | V |
| F-22 | View switch does not move/announce focus | P2 | accessibility | V |
| F-23 | Search results lack list semantics; 50 tab stops | P2 | accessibility | V |
| F-24 | Shortcut conflicts; reference incomplete | P2 | UX/accessibility | S/V |
| F-25 | Search history records intermediate keystrokes | P3 | UX | V |
| F-26 | Search results replaced by skeletons per keystroke | P3 | UX | V |
| F-27 | Collapse-all folders not persisted | P3 | bug | V |
| F-28 | Folder delete cannot retry failed inspection | P3 | bug | V |
| F-29 | Eight native `window.confirm` dialogs | P2 | UX | V |
| F-30 | "Page" vs "note" naming inconsistency | P3 | UX | V |
| F-31 | Kanban has no drag interaction | P3 | feature gap | V |
| F-32 | No error boundary | P2 | reliability/UX | V |
| F-33 | Google Fonts at runtime; unused Geist dependency | P2 | privacy/performance | V |
| F-34 | No trash/undo for deletion | P1 | feature/data safety | V |
| F-35 | No database/property/option deletion or type change | P2 | feature gap | V |
| F-36 | No record detail page | P2 | feature gap | S |
| F-37 | No drag-and-drop notes/folders | P3 | feature gap | V |
| F-38 | No editor live-reload for external edits | P2 | feature gap | V |
| F-39 | Export synchronous, no cancel/progress | P3 | feature gap | V |
| F-40 | No attachment orphan cleanup | P3 | feature gap | S |
| F-41 | No packaged desktop app | P2 | strategic gap | V |

### Security

| ID | Finding | Priority | Type | Evidence |
|---|---|---|---|---|
| F-43 | Local API no session token; absent Origin accepted | P2 | security | V |
| F-44 | No CSP or framing protection on app document | P2 | security | V |
| F-45 | DOCX preview zip bomb | P3 | security | S |
| F-46 | Remote images auto-load from notes | P3 | privacy/security | V |
| F-47 | Backup default root is vault parent | P3 | security hardening | V |
| F-48 | Vault allow-list bypass via saved preference | P3 | security boundary | V |
| F-49 | Relay limiter never refills; arbitrary relay URL accepted | P3 | security (unwired) | V |
| F-65 | Plugin permissions are inert metadata | P3 | security (future) | V |
| F-42 | Check-then-use containment remains | P3 | security | X |

### Testing, CI, cross-platform, docs

| ID | Finding | Priority | Type | Evidence |
|---|---|---|---|---|
| F-50 | No CI pipeline | P1 | testing/DX | V |
| F-51 | Node 22 lock-release failures; no runtime guard | P1 | bug/DX | V |
| F-52 | Default suite requires unused native addon | P2 | testing/DX | V |
| F-53 | Parallel suite timeouts/flakiness | P2 | testing | V |
| F-54 | Typecheck skips 17 `.tsx` test files | P2 | testing | V |
| F-55 | SSR-only UI tests | P2 | testing | V |
| F-56 | No lint/format tooling | P3 | DX | V |
| F-57 | No coverage thresholds | P3 | testing | V |
| F-58 | 23/34 smoke scripts unscripted | P2 | testing | V |
| F-59 | Windows manual qualification unexecuted; journal tests skipped | P1 | cross-platform | V |
| F-60 | Sync resolution routes and folder picker untested | P3 | testing | S/V |
| F-62 | Responsive editor branch still unmerged (PR #41 partial) | P2 | process | V |
| F-63 | `@types/node` 22 vs runtime 24; README development prerequisites incomplete | P3 | DX/docs | V |
| F-64 | PRODUCT/storage/editor documentation drift | P2 | documentation | V |

**Counts:** 64 findings — 9 P1, 30 P2, 25 P3. Evidence: 53 verified, 10 strong (including 3 mixed V/S rows), 1 speculative. A few P2/P3 judgments are close calls; speculative observations are labelled in text rather than promoted to defects.

---

## 15. Risk assessment and prioritization

### 15.1 Top risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Silent backup omission (symlink/case/extra files) | Medium | High | F-02/F-03/F-06, then a restore drill in CI/nightly |
| Scale collapse at a few thousand notes | High | High | F-01, F-15/F-16 |
| Windows-only lock/journal failure ships | Medium | High | CI + manual qualification; F-51/F-59 |
| Permanent deletion mistake | Medium | High | F-34 |
| Local API abuse by another local process/user | Low–Medium | Medium–High | F-43/F-44 |
| Refactor/merge regression without CI | High | Medium | F-50 |
| Unmerged responsive editor bit-rots | High | Medium | F-62 |
| Docs mislead the next agent | High | Medium | F-64 |

### 15.2 Why the top 10 is ordered this way

The order blends **user-facing frequency**, **severity**, **confidence**, and **leverage**:

1. **F-01 index** and **F-15/F-16 save path** affect every note open and every autosave; they are the difference between a usable and an unusable large vault.
2. **F-50 CI** is not the most visible item, but without it every other fix can silently regress; it is the highest-leverage investment.
3. **F-34 trash** protects user data during ordinary work; deletion is common and irreversible.
4. **F-51/F-59 Windows** matters because the active development platform has unverified storage guarantees and a Node-version failure mode with alarming text.
5. **F-02/F-03 backup** is lower frequency but severe: a backup that silently omits data is worse than no backup because it creates false confidence.
6. **F-20–F-22 accessibility** affects daily keyboard users and is cheap to fix.
7. **F-43/F-44 security** is defense-in-depth for a localhost app; the path/markdown layers are already strong.
8. **F-35 database lifecycle** is the largest product-capability gap for real workspaces.

Lower-priority items (docs drift, unused dependency, collapse persistence, search history) are in the quick wins because they are cheap and independent.

---

## 16. Areas not audited

- No runtime profiling on a 5,000-note or 1 MB-note vault; performance conclusions are code-path plus historical measurements.
- No manual screen-reader session (NVDA/VoiceOver) or automated axe run.
- No browser smoke execution during this audit.
- No fuzzing or adversarial import corpus beyond reading the validators.
- No Linux execution; Windows checks were limited to the current machine and Node versions.
- Relay/sync protocol correctness was not re-derived; only product wiring and the security-relevant endpoints were inspected.
- Plugin runtime is absent by design; only manifest/permission claims were checked.
- No exhaustive review of every one of the 166 test files; coverage conclusions are structural.
- The unmerged `feat/responsive-editor-redesign` branch was compared, not reviewed line by line.

---

## 17. Completion status

- Repository preflight: complete.
- Product reconstruction: complete.
- Technical, storage, security, performance, testing, cross-platform, UX, accessibility, documentation audits: complete at the depth described above.
- GitHub issue audit: complete (no issues; no open PRs).
- Deliverables: this audit, backlog, quick wins, roadmap proposal, 20 issue drafts.
- Code, tests, configuration, branches, worktrees, and GitHub records: **unchanged**.
- Issue creation: **not performed**; awaits explicit approval.

The next action is a human decision about which backlog items to approve, not an automatic issue-creation run.
