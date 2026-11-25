# Nodus Project Audit 2

**Audit date:** 2026-11-06
**Scope:** Current `main` checkout, committed history, staged/unstaged changes, and visible untracked project content.
**Method:** Static inspection only. No application tests, builds, dependency installation, network access, or destructive Git operations were performed.

> This report describes the observed checkout. The working tree is user-owned and contains substantial pre-existing changes. Uncommitted files and edits are identified separately from committed implementation; none are presumed disposable or accepted.

## 1. Executive summary

Nodus is a local-first, single-owner knowledge workspace built around ordinary Markdown files and portable JSON database definitions. The application has moved well beyond a notes CRUD prototype: the current code includes an editor, linked-note discovery, graph analysis, a typed database projection system, multiple saved views, relations, rollups, formulas, templates, automations, tasks, calendar views, and recoverable portable import/export. The core design keeps notes and database values in files and derives indexes and views from those sources.

The current product is usable as a local development/preview application and has broad automated coverage. It is not yet a conventional packaged desktop or production web product: the UI and API are hosted through Vite dev/preview middleware, the relay/sync implementation is deliberately unwired, there is no CI workflow in the inspected repository, and release packaging and production credential handling remain undecided. This supports a **feature-rich prototype / early product** maturity assessment, not a release-ready claim.

The strongest architectural choices are plain-file ownership, strict versioned parsing, path containment, per-file atomic writes, conditional hash-based writes, a cooperating cross-process vault lock, derived projections, and extensive negative-path tests. Important risks remain: large orchestration modules, local API reliance on a localhost trust boundary rather than user authentication, races with external filesystem writers, multi-resource rather than package-atomic publication, unbounded automation history, large-view rendering limits, and no CI-enforced verification.

No critical or high-severity vulnerability was confirmed by this static audit. Medium risks and documentation discrepancies are listed in the risk register. Tests and builds were not run, so historical results in project documentation are cited as historical evidence only.

Key evidence: [README](../README.md), [Product specification](../PRODUCT.md), [official roadmap](ROADMAP.md), [storage contracts and limitations](storage.md), and [Phase 29D verification handoff](phase29d-handoff.md).

## 2. Project identity and product understanding

### Purpose and intended users

`PRODUCT.md` describes a local-first workspace for one person organizing linked Markdown notes and structured reference data. The intended environment is a laptop or desktop. Optional synchronization is envisioned for one owner and a home-controlled relay; Nodus is explicitly not a team editor or multi-tenant service. The README and product document consistently put file portability, offline core use, and user ownership ahead of account-based hosting.

The main problem Nodus addresses is combining the portability and editability of a Markdown vault with structured database-like organization, relations, formulas, saved views, and derived knowledge tools without making a proprietary database the source of truth.

### Core workflows verified in code

1. Open or select a local vault; browse and edit Markdown notes.
2. Create and edit database definitions and store row membership/values in note metadata.
3. Search, follow wiki links, inspect backlinks and graph relationships, repair selected broken links, and review local knowledge insights.
4. View note-derived tasks and update task markers using conditional writes.
5. Use saved database views, including Calendar, and edit supported date/property values through validated storage APIs.
6. Create portable exports and backups; validate previews and explicitly execute reviewed imports or restores, with import recovery state available through the local API/UI.

These are backed by `ui/src/App.tsx`, `ui/src/Editor.tsx`, `ui/src/DatabasesView.tsx`, `src/ui-server/api.ts`, `src/storage/fs/vault.ts`, and feature-specific tests. The relay and sync are exceptions: code exists, but the user-facing workflow is not wired and should not be described as usable sync.

### Product distinction

Nodus is not only CRUD because it maintains stable note identity, derives graph/search/task/database projections from Markdown, supports typed schema semantics and relation-aware calculations, and treats portability and revision-safe mutations as product behavior. This provides richer organization without a separate task or row database.

## 3. Technology stack

| Area | Observed technology | Evidence / notes |
|---|---|---|
| Language | TypeScript, JavaScript ESM, CSS | `src/**/*.ts`, `ui/src/**/*.tsx`, `package.json` (`type: module`) |
| UI | React 19, React DOM, Vite 8 | `ui/src/main.tsx`, `ui/vite.config.ts`, package manifest |
| Styling | Tailwind CSS v4, shadcn/ui compositions, Radix UI, `class-variance-authority`, Lucide | `ui/src/index.css`, `ui/src/components/ui/`, `DESIGN.md` |
| Editor | CodeMirror 6 Markdown language/state/view/commands | `ui/src/editor/CodeMirrorEditor.tsx`, `ui/src/editor/**` |
| Local API | Node HTTP request/response middleware mounted by Vite | `src/ui-server/api.ts`, `ui/vite.config.ts`; not a standalone product server |
| Primary persistence | Filesystem vault: Markdown, versioned JSON, attachments | `src/storage/fs/vault.ts`, `src/storage/fs/layout.ts`, `docs/storage.md` |
| Relay persistence | Node built-in `node:sqlite` for experimental relay state only | `src/relay/db.ts`; no SQLite database for normal workspace content |
| Frontend state | React component state/hooks; localStorage for workspace preferences; IndexedDB draft journal | `ui/src/App.tsx`, `ui/src/workspacePreferences.ts`, `ui/src/draftRecoveryJournal.ts` |
| Validation | Hand-written TypeScript validators/parsers; YAML parser dependency | `src/domain/`, `src/format/`, `src/database/`, `src/properties/`, `yaml` |
| Tests | Vitest; Playwright-driven smoke scripts; Node test helpers | `package.json`, `test/`, `scripts/*smoke*.mjs` |
| Build | Vite; TypeScript no-emit checks | `package.json`, `tsconfig.json`, `tsconfig.ui.json` |
| Runtime requirement | Node >=24; pnpm 11.9.0 | `package.json`; Node built-in SQLite is used by relay code |
| Deployment | No deployment/packaging pipeline found | Vite dev/preview commands; no `.github` workflow files found |

Major runtime dependencies are React, CodeMirror, Radix/shadcn primitives, Tailwind, Vite, YAML, `@tanstack/react-virtual`, and `react-resizable-panels`. The dependency surface is moderate and mostly directly tied to visible product features. No dependency vulnerability audit was run; version freshness and advisories remain unverified. The staged lockfile change removes direct `@fontsource-variable/geist` and `@lezer/markdown` declarations; static search found no source import of either package, while `@lezer/markdown` remains transitive in the lockfile. This is existing staged work, not a change from this audit.

## 4. Repository structure

| Path | Responsibility |
|---|---|
| `src/domain/` | Note identity, validation, paths, tags, errors |
| `src/format/` | Markdown/frontmatter parsing, serialization, format migration |
| `src/storage/` | Storage contracts, filesystem vault, atomic writes, locking, backups, portable import/export |
| `src/database/` | Database schemas, saved views, row projection, relations, formulas, automations, templates |
| `src/properties/` | General note-property catalog, distinct from database schemas |
| `src/search/`, `src/indexing/` | Query parsing, in-memory search/retrieval, snapshots and cache |
| `src/links/`, `src/organization/` | Wiki-link resolution, graph/backlinks/repair, organization analysis |
| `src/tasks/`, `src/temporal/`, `src/calendar/` | Markdown task extraction, date contracts, calendar event/layout projection |
| `src/ui-server/` | Local API routes, DTOs, vault/preferences selection, UI helpers |
| `src/relay/`, `src/sync/` | Experimental relay and client synchronization primitives, not connected to the workspace UI |
| `ui/src/` | React app, editor, database layouts, graph, tasks, settings and local interactions |
| `ui/src/components/ui/` | Shared shadcn/ui primitives |
| `test/` | Unit, storage, API, UI and integration tests; five plugin test files currently untracked |
| `scripts/` | Browser smoke workflows and process-level recovery/smoke harnesses |
| `benchmark/`, `vitest.*-benchmark.config.ts` | Opt-in performance measurements; no CI budgets |
| `docs/` | Product, storage, feature, roadmap and workstream documentation |

There are multiple historical numbering layers in `docs/ROADMAP.md`: a current-forward sequence and a legacy section expressly labeled superseded. The current-forward Phase 30 row is corrected in the working tree but not in `HEAD`; Phase 22 retains a separate unresolved note. The repository also has an independent plugin-workstream roadmap. These layers must not be conflated.

## 5. Architecture overview

### Main application flow

```mermaid
flowchart LR
  Browser[React UI in browser] --> Vite[Vite dev / preview host]
  Vite --> API[Local API middleware]
  API --> Vault[FileSystemVault]
  Vault --> MD[Markdown notes and frontmatter]
  Vault --> JSON[Database schemas, views, catalogs, templates, automations]
  Vault --> Assets[Managed attachments]
  Vault --> Snapshots[Derived snapshots and hashes]
  Snapshots --> Search[Search / graph / tasks / database projections]
  Relay[Separate experimental relay server] -. not wired to UI .-> Sync[Sync client primitives]
  Relay --> SQLite[Built-in SQLite relay state]
```

`ui/vite.config.ts` mounts `createLocalApiMiddleware` in Vite development and preview middleware and binds the Vite host to `127.0.0.1`. `src/ui-server/api.ts` owns a large set of routes and delegates file operations to storage abstractions. The browser uses `ui/src/api.ts` and does not directly access Node filesystem or relay modules.

There is no standalone packaged Nodus API host or process supervisor in the inspected app. `pnpm build` creates static assets; `pnpm preview` is the documented way to serve the UI with API middleware in this repository. The roadmap's Tauri milestone remains planned; no Tauri shell was found.

### Data and persistence

- Notes are ordinary Markdown with optional YAML frontmatter. Nodus IDs are UUIDs; plain Markdown may use a path-derived identity until Nodus persists an ID.
- Database definitions are versioned JSON under `databases/`. Database rows are note metadata under `nodus_data`, not separate row files or SQL tables.
- Saved views and their order are versioned JSON in dedicated vault paths. Relations store stable note IDs; reverse relations, rollups, formulas, search indexes and graphs are derived.
- Attachments are managed local files with constrained paths and size limits.
- Workspace UI preferences and last-vault selection are outside vault content; draft recovery uses browser IndexedDB.
- Relay state is SQLite in a separate relay data directory and is not the source of truth for ordinary notes.

### Consistency and resource lifecycle

`FileSystemVault` serializes cooperating Nodus writes with an in-process queue and an exclusive root lock file. `writeFileAtomic` writes and fsyncs a sibling temporary, then renames and syncs the directory where supported. Conditional writes compare expected raw-file hashes. These are meaningful protections, but they do not coordinate arbitrary external editors or network filesystems. Multi-file import is journaled and recoverable but not package-atomic. Stale lock cleanup is manual by design.

### Boundaries and coupling

The storage contracts and domain parsers provide a clear conceptual boundary. However, `src/ui-server/api.ts` (2,618 lines), `src/storage/fs/vault.ts` (3,488), `ui/src/App.tsx` (2,232), and `ui/src/DatabasesView.tsx` (2,135) are large orchestration modules. The API owns routing and substantial coordination/projection work; the vault class owns many independent storage domains. This raises change-localization and regression-review costs, though no specific defect is inferred from file size alone.

## 6. Feature implementation inventory

| Feature | Status | Implementation and tests | Persistence / API | Limits and assessment |
|---|---|---|---|---|
| Markdown notes and editor | **IMPLEMENTED** | `src/domain/note.ts`, `src/format/note-format.ts`, `ui/src/Editor.tsx`, `ui/src/editor/**`; editor, format, autosave and reliability tests | Markdown/frontmatter in vault; note API in `src/ui-server/api.ts` | External edits are detected/handled but no automatic live-reload; mixed line-ending preservation is limited. |
| Vault, folders and paths | **IMPLEMENTED** | `src/storage/fs/vault.ts`, `safe-path.ts`, `scan.ts`, `folders.ts`; storage/path/folder tests | Ordinary filesystem; safe-path and vault APIs | Symlinks/hidden dirs have defined exclusions; arbitrary external writers are outside lock. |
| Attachments and images | **IMPLEMENTED** | `src/storage/fs/attachments.ts`, editor attachment UI, attachment tests/smoke | Managed `attachments/`, upload/open API | Upload limits are bounded; external HTTPS images can cause third-party browser requests (see security/privacy finding). |
| Search and filters | **IMPLEMENTED** | `src/search/`, `src/indexing/snapshot-cache.ts`, `ui/src/useNoteSearch.ts`; search API/UI tests | Derived in-memory index and browser-local persistence for history/views | Literal/query capabilities are useful but index is rebuildable/TTL-based; external edits may lag. |
| Wiki links, backlinks and discovery | **IMPLEMENTED** | `src/links/`, `DiscoveryView.tsx`, backlinks panels; related tests | Derived from Markdown; selected repairs use expected hashes | Path-based links can break on moves; one occurrence per repair request; lexical suggestions. |
| Graph and knowledge insights | **IMPLEMENTED** | graph, analytics, shortest paths, graph views, `GraphView.tsx`, insights; graph tests/smokes | Derived local projection; graph saved views in browser storage | Display is bounded (up to 400 configured nodes; default 200); larger vault navigation needs filters/focus. |
| Structured databases | **IMPLEMENTED** | `src/database/schema.ts`, `note-properties.ts`, `DatabasesView.tsx`; schema/API tests | JSON schema + Markdown note values; database APIs | Removal/type migration UI is absent; row reads/projected values depend on note scans and snapshots. |
| Database saved views | **IMPLEMENTED** | `database-view.ts`, view-order code, `DatabaseLayouts.tsx`; layout/storage/browser tests | Versioned JSON; APIs for view CRUD/order | Table/List/Kanban/Calendar/Gallery exist; not every layout virtualizes; gallery image preview and atomic create+date concerns are documented. |
| Relations and rollups | **IMPLEMENTED** | `relations.ts`, `relation-contract.ts`; relation/rollup/API tests | UUID references in note metadata; projections derived | Dangling references are diagnosed, not cascaded; candidate list is bounded and lacks pagination. |
| Formula properties | **IMPLEMENTED** | tokenizer, parser, validation/evaluator and editor; formula tests | Formula definitions in schema; computed values not persisted | Deliberately constrained evaluator; direct relation/select inputs limited; no arbitrary `eval`. |
| Tasks | **IMPLEMENTED** | `src/tasks/extract.ts`, `TasksView.tsx`; extraction/API/UI tests and smoke | Markdown checkbox plus visible date/priority tokens | Derived, capped at 50,000; no recurrence, assignees, dependencies or separate task store. |
| Calendar & Timeline | **IMPLEMENTED / PHASE 28 ACCEPTED** | Shared event projection/layout plus Month/Week/Day and bounded month-card Timeline; calendar tests/smoke | Database date properties and scheduled Markdown tasks; date edits use validated APIs | Timeline is intentionally not a scaled date axis. Phase 28 was formally accepted 2026-11-04. |
| Smart organization | **IMPLEMENTED WITH LIMITS** | `src/organization/analysis.ts`, `SmartOrganizationView.tsx`; tests/smoke | Derived proposals; selected tag updates are conditional | Move suggestions remain previews; automatic bulk organization is not implemented. |
| Templates | **IMPLEMENTED WITH LIMITS** | `src/database/templates.ts`, `TemplatesView.tsx`; template tests | Versioned template catalog and explicit preview/apply | Recovery journals can block backup/export and need explicit recovery; no automatic background repair. |
| Database automations | **IMPLEMENTED WITH LIMITS** | `src/database/automations.ts`, `DatabaseAutomations.tsx`; unit/API tests | Local event/definition/history files | Constrained actions; execution history append-only with no retention bound. |
| Backup/restore | **IMPLEMENTED WITH LIMITS** | `src/storage/backup/backup.ts`, backup UI/tests | Manifest v7; readers v1–v7, checksum validation | No encryption; restore is not a general package transaction. |
| Portable export/import | **IMPLEMENTED; PHASE 29D ACCEPTANCE PENDING** | Portable manifest, export/import planning, preview/execution/recovery, API/UI, storage and process-restart tests | Manifest, hashes, preview sessions, journal and replacement backup files | Recoverable partial publication, not package atomic. Handoff reports limits and prior verification; not rerun in this audit. |
| Workspace customization | **IMPLEMENTED** | `workspacePreferences.ts`, settings/sidebar/layout UI; tests and browser smoke | Versioned browser-local preferences scoped by vault | Preferences are not included in vault backup/export. |
| Relay/sync | **PARTIALLY IMPLEMENTED / EXPERIMENTAL** | `src/relay/`, `src/sync/`; relay/auth/sync tests; `src/relay/cli.ts` | Separate SQLite relay, device pairing/token primitives, change feed and client state | No package bin/script or UI sync route; no supported end-to-end multi-device setup. Not production-ready. |
| Plugin architecture | **DESIGN + LOCAL P1 WIP; NO RUNTIME** | P0/P2/P3/P4 docs; P1 source and tests under currently untracked `src/plugins/`, `test/plugins/` | P1 is metadata-only in-memory discovery/validation/registry | Formal P0–P4 closure pending; P5 recommendation is DEFER; no execution, install, persistence, grants or activation. |
| Accounts, collaboration, AI, web/mobile clients | **NOT IMPLEMENTED / DEFERRED** | Product and roadmap defer these | None | No account service or team collaboration model found. |

## 7. Official roadmap progress

The current-forward table in the checked-out `docs/ROADMAP.md` is dated 2026-11-05. The committed `HEAD` version still names Phase 30 Plugin Architecture. The working-tree version now changes the row to Conflict Resolution and adds the 2026-11-06 P0–P8 clarification; this is an existing **unstaged** user change. The historical Section 4 still contains Conflict Resolution material under “Legacy Proposed Milestones (superseded sequence).” The canonical Phase 30 correction is therefore present in the current file view, but not yet in committed history.

| Official milestone group | Roadmap status | Implementation evidence / caveat |
|---|---|---|
| Phases 1–2 | COMPLETE | Domain, note formats and filesystem vault in `src/domain`, `src/format`, `src/storage`. |
| Phase 2A | COMPLETE WITH LIMITATIONS | Editor is implemented; editor/recovery tests exist. |
| Phase 3 | PARTIAL / EXPERIMENTAL | Relay/sync primitives exist; product README and ADR-013 say not wired to UI/script/bin. |
| Phases 4–8 | COMPLETE or COMPLETE WITH LIMITATIONS | Navigation, workspace, search, metadata/database foundations and locking are implemented; limits documented. |
| Phase 9 | NEEDS REVIEW | Performance/cache history exists, but roadmap explicitly marks review. |
| Phases 10–14 | COMPLETE WITH LIMITATIONS | Gallery/order, relation lifecycle, rollups, relation formulas, automations, templates and reliability code/tests exist. |
| Phase 15P | COMPLETE WITH LIMITATIONS | Command and productivity experience implemented; historical phase numbering is distinct from phase 15 legacy proposal. |
| Phases 16–18L | COMPLETE WITH LIMITATIONS | Editor improvements, graph/link repair and integrity functionality implemented. |
| Phases 20–22 | COMPLETE WITH LIMITATIONS | Retrieval, graph exploration and portable graph views integrated; Phase 22 numbering note conflicts with older plugin section. |
| Phase 23 | COMPLETE WITH LIMITATIONS | Advanced search/filtering; PR #12 in history. |
| Phase 24 | COMPLETE WITH LIMITATIONS; 24D deferred | Knowledge retrieval; PR #13. |
| Phase 25 | COMPLETE WITH LIMITATIONS | Smart organization; PR #14. |
| Phase 26 | COMPLETE WITH LIMITATIONS | Workspace customization; PR #15. |
| Phase 27 | COMPLETE WITH LIMITATIONS | Tasks; PR #16. |
| Phase 28 | COMPLETE / ACCEPTED | Calendar & Timeline accepted 2026-11-04. |
| Phase 29 | IN PROGRESS | PR #19/#20 code is in `origin/main`; D handoff documents partial-publication/recovery guarantees, but formal Phase 29D/29 acceptance remains pending owner review. |
| Phase 30 | PLANNED — Conflict Resolution by owner decision | Worktree corrected; committed HEAD is stale. Historical specification needs review before being treated as current acceptance criteria. |
| Phases 31–33 | PLANNED | Automation/workflow, product UX and Tauri desktop remain future work. |
| Phase 34 | DEFERRED / EXPERIMENTAL | Synchronization, separate from currently numbered Phase 30 Conflict Resolution. |
| Phases 35–36 | PLANNED | Security/performance and release readiness. |

The Phase 22 inconsistency remains distinct: current-forward Phase 22 is graph work, while the old detailed Phase 22 plugin proposal and a “reserves Phase 22” note remain. Do not treat that as resolved by the Phase 30 correction.

### Plugin workstream status

The separate `docs/plugin-workstream-roadmap.md` uses P0–P8 identifiers and says P0/P1 are complete, P2 approved, P3/P4 design-only complete, and P5–P8 deferred. The P0–P4 closure report explicitly says formal closure is pending because of Phase 30 and historical P0 contradictions. `docs/plugin-workstream-p5-readiness.md` recommends **DEFER**. P1 source/tests are present in this working tree but untracked and absent from the committed tree; they validate metadata and packages only. No plugin runtime or activation is approved. Phase 22’s roadmap inconsistency remains a separate owner matter.

## 8. Git and development history

### Baseline at audit start

- Root: `/Users/ocgt/Desktop/nodus`
- Branch: `main`
- `HEAD`: `090e367fe0a460b33c10165833b123465a590e3c` (`feat: hold logo splash after animation`)
- Upstream: `origin/main` at `ba4d819` (`feat: add recoverable portable workspace import (#20)`)
- Divergence: 1 ahead / 0 behind; the local-only commit is the logo splash change.
- Staged: 27 paths; unstaged: 6 paths; untracked: 28 status entries, comprising 136 untracked leaf files at audit start.
- Stashes: 5; worktrees: 17. No stash/worktree was changed.
- Ignored status reported 10 ignored entries, including repository build/dependency/user-data areas; none were touched.

### Existing local work

The staged changes include contributor/design/product/readme/docs changes, staged deletion of two root planning/report files and other old phase documents, package/lockfile/test adjustments, and a substantial branding/editor/UI redesign. The untracked work includes `.agents/`, `.impeccable/`, `.pnpm-store/`, archive replacements for the deleted root documents, roadmap/product/plugin drafts, `src/plugins/`, `test/plugins/`, new brand/UI assets, and local helper files. The six unstaged paths are `PRODUCT.md`, `README.md`, `docs/README.md`, `docs/ROADMAP.md`, and two vault project notes. Four paths therefore contain both staged and unstaged changes. The two vault notes were not read or quoted.

These changes are not one coherent audit deliverable and must be reviewed by their owner before any commit. The archive copies are untracked while the originals are staged deletions, so staging deletions alone would omit the replacement copies. The current report is the only new file this audit creates.

### Recent development trajectory

Recent commits show a rapid feature sequence: advanced graph, search/retrieval, smart organization, workspace customization, tasks, portable export/preview (PR #19), then recoverable import execution (PR #20). The local `main` contains an additional logo splash commit. Branch/worktree metadata shows many phase-specific retained worktrees and five stashes, including several branches whose remote refs are marked gone. This is evidence of parallel phase development and retained integration state, not grounds to clean it up.

The main documentation/code mismatch identified in history is Phase 29 handoff text: `docs/phase29d-handoff.md` says “No commit or push has been made” (line 7), while the remote main history contains PR #20 and the local tree contains its implementation. Treat that sentence as historical, not as the current Git publication state. The handoff still correctly says acceptance is pending according to the roadmap; code merge does not itself prove owner acceptance.

## 9. Code quality and maintainability

### Strengths

- Strict TypeScript is enabled in both project configs, including `noUncheckedIndexedAccess` and `isolatedModules`.
- Domain formats reject unsupported versions and unknown fields instead of silently rewriting them.
- Storage interfaces and error types make many failure cases explicit.
- Database formulas use a bounded custom evaluator rather than `eval`/`Function`.
- Tests cover storage concurrency, corruption, import, relations, formulas and UI APIs.
- UI controls largely use shared shadcn primitives; feature-specific layouts are composed on top.
- Snapshot caches and table/list virtualization exist where measured or needed.

### Maintainability concerns

1. **Large coordination modules — Medium.** `src/storage/fs/vault.ts`, `src/ui-server/api.ts`, `ui/src/App.tsx`, and `ui/src/DatabasesView.tsx` are thousands of lines. Changes often touch central orchestration, increasing review and regression surface. Extracting cohesive services should be incremental and bracketed by existing tests, not a broad rewrite.
2. **Duplicated route/feature coordination — Medium.** `api.ts` performs routing, request validation, snapshot/cache invalidation and many domain workflows in one middleware factory. This can make endpoint-specific lifecycle behavior difficult to audit.
3. **Validation type escape hatches — Low/Medium.** Several validators use `Record<string, any>` guards (`database-view.ts`, `templates.ts`, `automations.ts`, `manifest.ts`), and relay SQLite results use `as unknown as` assertions. These are localized but deserve targeted typing as structures evolve.
4. **Historical and current documentation drift — Medium.** Roadmap numbering, the Phase 29D “uncommitted” sentence, product/privacy claims versus network-loaded resources, and historical phase descriptions can mislead operators if not clearly dated.
5. **Large app bundle — Medium.** Phase 29D build evidence records a 940.34 kB minified App chunk and Vite’s >500 kB advisory. This is historical build evidence, not a measurement performed here; lazy-loading exists for top-level App/Landing modules, but more feature splitting may be warranted if startup UX confirms a problem.
6. **No unused-code/lint pipeline — Informational.** No lint script or CI workflow was found. Typecheck is present, but automated formatting/lint/coverage enforcement is not evident.

## 10. Security assessment

### Implemented controls

- Vite UI host is loopback-only (`127.0.0.1`); API routes validate supplied `Origin` against a list; typed vault and backup paths use allowed roots and `realpath` containment; request JSON and attachment sizes are bounded (`ui/vite.config.ts`, `src/ui-server/api.ts`).
- Filesystem scanners reject symlinks and unsupported entries; storage paths are normalized and checked within the vault root (`src/storage/fs/safe-path.ts`, `scan.ts`).
- Note/database formats are parsed and validated; attachments have constrained managed paths and limits.
- The relay has device pairing, hashed bearer-token handling, revocation and admin-token checks in separate code. It is not a public product integration and was not penetration-tested here.
- Markdown preview uses a custom Markdown tree renderer and URL filtering (`ui/src/editor/MarkdownPreview.tsx`); static search found no `dangerouslySetInnerHTML` or raw `innerHTML` usage in the UI.

### Findings and boundaries

| Finding | Severity | Evidence and impact | Recommendation |
|---|---|---|---|
| Local API is a local-machine trust boundary, not authenticated user security | **MEDIUM / intended boundary** | `checkOrigin` rejects a disallowed supplied Origin but accepts requests with no Origin (`src/ui-server/api.ts` lines 2446–2452). The app binds loopback and has no user login/session. A local process with access to the port can exercise allowed vault operations. | Preserve the explicit local-only threat model; before remote hosting, add an authenticated host and CSRF/session design rather than reusing this API as-is. |
| External Markdown image requests can contact arbitrary HTTPS hosts | **MEDIUM privacy** | `imageSource` returns an HTTPS URL directly (`ui/src/editor/MarkdownPreview.tsx` lines 64–69), and image nodes render it (around line 211). Loading a note can disclose the request/IP and URL to the host. Existing uncommitted landing HTML also links Google Fonts (`ui/index.html` lines 28–32), affecting offline behavior. | Make remote-image behavior explicit, preferably opt-in or blocked by default; align privacy wording and use a restrictive referrer policy. Self-host fonts if offline fidelity is required. |
| External filesystem writers bypass the vault lock | **MEDIUM reliability/data integrity** | The root lock coordinates Nodus processes only; docs and storage code state external editors can race. | Keep expected-hash checks and surface stale conflicts; do not claim external-writer serialization. |
| Local path selection is security-sensitive | **LOW residual risk** | Allowed roots and realpath checks exist, but this is still local file authority granted by user choice. | Maintain path allow-list regression tests and review any future path-taking API. |
| Package dependency vulnerabilities are unassessed | **UNVERIFIED** | No dependency audit was run; package manifest/lockfile were inspected only. | Run a controlled dependency/advisory review as a separate owner-approved check; do not infer current vulnerabilities. |

No confirmed injection, XSS, or remote-exposure vulnerability was established by static inspection. This was not a penetration test. There is no account authorization because the supported UI is local single-user. The relay's security properties should not be conflated with UI API authorization.

## 11. Testing and quality assurance

- At audit start, 133 tracked test files and 138 test files visible in the working tree were found; the difference includes five untracked plugin tests.
- Tests span pure unit, filesystem storage, API middleware, React components, Vitest integration and Playwright smoke scripts. Notable suites include `storage-reliability`, `storage-root-lock`, portable import/export/recovery, database relations/formulas/templates, calendar/task, API, and UI layout tests.
- Playwright is used by smoke scripts rather than an identified central `playwright.config`/CI workflow. Individual scripts own setup and browser process lifecycle.
- Benchmark configurations exist for search, databases, graph, retrieval, organization and tasks. Measurements are local historical observations, not CI budgets.
- `pnpm run typecheck` covers Node and UI TypeScript separately. No lint, coverage threshold, or CI workflow was found.
- **No tests, typecheck, build, browser smoke or dependency audit were executed for this report.** The Phase 29D handoff records prior results (full suite 133 files / 1,323 tests, typecheck, database/workspace smoke and process-restart smoke), but those are historical evidence from that implementation state and are not re-verification of this dirty checkout, which includes additional untracked plugin code and staged UI/package changes.

Highest-value QA gaps are CI enforcement, accessibility automation, supported-platform testing for filesystem durability/locking, tests of user-visible behavior on real large vaults, and a repeatable release/packaging smoke workflow.

## 12. Performance and scalability

- Notes, search, graph, relations, database row projections and tasks are derived from vault snapshots; this avoids stale duplicated databases but means initial/rebuild work scales with note and metadata inventory.
- Search uses an in-memory derived index with TTL/invalidation rather than a persistent index.
- Database table and list/backlink surfaces use virtualization. Kanban, Calendar and Gallery are not all virtualized; multi-month calendar ranges and large grouped views are bounded in product logic but can still create substantial DOM.
- Graph rendering is bounded to configured limits (100/200/400 nodes); focused neighborhoods and truncation help keep SVG work bounded.
- Task projection caps at 50,000 tasks and initially renders 200 rows; users need filters/show-more for large collections.
- Historical benchmarks document search/database/graph/task and import-preview behavior. Phase 29D measured preview/planning on a 2,204-resource workload, but not maximum-size execution or forced OS memory pressure.
- There are no enforced latency, memory, bundle or dataset-size budgets. The 940.34 kB chunk warning merits observation, not an unsupported claim of user-visible slowness.

## 13. Technical debt and risk register

| ID | Category / severity | Evidence and impact | Recommended action / priority |
|---|---|---|---|
| A1 | Documentation / **MEDIUM** | The official Phase 30 correction is unstaged, so committed `HEAD` still has the Plugin Architecture row; Phase 22 still carries a contradictory reservation note. P0 historical plugin docs and closure reports also record stale numbering. | Owner review, then reconcile official roadmap and append historical plugin cross-reference in a separately approved documentation change. |
| A2 | Product completeness / **MEDIUM** | Phase 29D implementation is merged on `origin/main`; roadmap keeps Phase 29 in progress and acceptance pending. Handoff line 7 has outdated “no commit/push” wording. | Update handoff only after owner acceptance/status decision; do not infer acceptance from merge. |
| A3 | Reliability / data integrity / **MEDIUM** | Filesystem lock cannot stop external editors; multi-resource import is recoverable, not atomic; stale lock and orphan pre-journal windows need manual action. | Keep recovery guidance; add explicit product recovery usability and platform testing before release. |
| A4 | Security/privacy / **MEDIUM** | Unauthenticated local API and remote HTTPS image loads rely on documented local trust/privacy boundaries. | Decide whether remote content loads by default; retain loopback-only policy; design host auth before any remote deployment. |
| A5 | Testing / infrastructure / **MEDIUM** | No CI workflows, lint/coverage gates or release pipeline found. Regressions rely on developer-run scripts. | Establish reproducible serial test/typecheck/build/browser gates before release milestones. |
| A6 | Maintainability / **MEDIUM** | API, vault, App and DatabasesView are large high-centrality files. | Decompose only along coherent contracts with focused regression tests; avoid broad rewrites. |
| A7 | Performance / **MEDIUM** | Large bundles and non-virtualized layouts; historical measurements only and no budgets. | Measure startup/render on representative vaults; add budgets only after baselines. |
| A8 | Product completeness / **MEDIUM** | Schema/property/option deletion and type migration are absent; database rows scan/project notes; relation candidate search is bounded. | Prioritize schema lifecycle only after data migration/rollback design. |
| A9 | Reliability / **LOW–MEDIUM** | Automation history is append-only without retention; template apply journals may block backup/export until explicit recovery. | Define conservative retention and clear health/recovery UX without auto-deleting evidence. |
| A10 | Worktree hygiene / **INFORMATIONAL** | Large staged/unstaged/untracked state, five stashes, 17 worktrees, ignored data and vault note edits. | Keep changes owner-managed; identify scope before future edits/commits. |
| A11 | Plugin architecture / **DEFERRED** | P1 implementation files are untracked; P0–P4 formal closure pending and P5 readiness is DEFER. | Keep plugins inert; do not start runtime work before owner decisions and closure. |

No Critical or High finding was confirmed. The items above are medium or lower under Nodus's documented local-only and single-owner product assumptions; severity would change if the local API were exposed remotely or untrusted remote Markdown were rendered without controls.

## 14. Architectural decisions and open questions

### Existing decisions reflected in code

- Markdown and local files are source of truth; derived projections are disposable.
- Stable IDs are used for Nodus notes/database properties/relations; file paths remain necessary for organization.
- Date-only Calendar values are not timestamps; ranges are inclusive.
- Writes are per-file atomic and hash-conditional where revisions are available; root lock is cooperative.
- Portable formats are versioned and validated; backups have their own manifest distinct from portable export.
- Relay and synchronization remain experimental and outside the UI product boundary.
- Plugin P1 is metadata-only; P2 defers executable plugins; P3/P4 are design contracts only.

### Owner decisions still needed

1. Resolve official Phase 22’s stale numbering note separately from Phase 30.
2. Review/accept Phase 29D and Phase 29 while preserving documented non-atomic/recovery limits.
3. Decide whether remote Markdown images should load by default and reconcile privacy expectations.
4. Define a production host/package strategy before calling Vite preview a release host.
5. Decide sync security, credential storage, encryption, backup and onboarding before enabling multi-device use.
6. Decide whether database schema deletion/type migrations are product priorities and define reversible data semantics.
7. Decide whether and when to formally close P0–P4; keep P5 deferred unless host/trust/security prerequisites are approved.

## 15. Recommended development priorities

### A. Immediate priorities

1. **Protect and scope the dirty working tree.** Before edits or commits, reconcile the 27 staged, 6 unstaged and untracked assets by owner intent. In particular, stage archive replacements with the staged root-document deletions only when intentionally committing that archival move. Preserve the two edited vault notes and ignored data.
2. **Close documentation truth gaps through owner review.** The worktree Phase 30 row is corrected but uncommitted; Phase 22 and P0 historical claims remain. Phase 29D handoff's old publication sentence needs status-aware treatment. This reduces planning risk without changing runtime.
3. **Make the privacy boundary explicit.** Decide the default for HTTPS Markdown images and align user-facing privacy language. The current implementation permits external image fetches, so “local-first” should not be interpreted as “no outbound request under every note.”

### B. Next implementation priorities

1. **CI and release verification foundation.** Add reproducible typecheck, serial test, production build in an isolated output directory, and selected Playwright smoke gates before adding more core workflows. The current scripts are strong but manually invoked.
2. **Phase 29 owner acceptance and operational follow-through.** Review its recoverable-but-not-atomic publication, manual stale-lock handling, indefinite journal retention, and unmeasured maximum-size execution. Do not start another import phase until this review resolves release expectations.
3. **Representative performance and accessibility baselines.** Measure startup, large database/Calendar layouts, bundle size and keyboard/screen-reader paths; convert measured risks into bounded work.
4. **Incremental maintainability work.** Split the largest API/storage/UI coordinators only where responsibility boundaries are clear and tests can preserve behavior.

### C. Deferred initiatives

- **Synchronization (official Phase 34):** defer until production credentials, encryption, backup/restore, conflict UX and cross-platform reliability are settled; current code is not wired.
- **Plugin runtime (P5+):** defer; P2 explicitly denies executable support and P5 readiness says DEFER.
- **Tauri desktop packaging (Phase 33):** wait for a stable host/lifecycle model and release checks.
- **Broad database migrations/removal:** wait for reversible semantics and recovery design.
- **AI, collaboration, web/mobile:** no implementation or approved architecture was found; no basis to prioritize over core reliability.

These are recommendations, not owner authorization or an implementation plan.

## 16. Overall maturity and limitations of this audit

**Maturity assessment:** Feature-rich local-first prototype / early-stage single-user application. Core note and structured-data workflows are substantial and supported by extensive code and tests. Operational maturity remains below a release-ready standard because the production host/package model, CI/release pipeline, sync security and some cross-platform recovery properties are not complete or verified.

This audit is static and limited to repository state on 2026-11-06. It did not execute code, inspect real vault note bodies, run dependency advisories, test browser behavior, profile current performance, or validate security on other operating systems. Phase-specific test counts and benchmark figures are historical reports, not new results. Files in staged, unstaged, ignored, untracked, stash and separate worktree areas may represent intentional ongoing work and were not modified or judged disposable.

## 17. Verification and file-state record

- No tests, typecheck, build or benchmark were run.
- The existing staged and unstaged diffs were inspected by status/stat and selected relevant hunks; vault note contents were intentionally not opened.
- The only file permitted to be created by this audit is `docs/project-audit-2.md`.
- No source, test, dependency, roadmap, plugin-workstream or existing user file was edited by this audit.
- Final Git counts are reported in the response after verifying the new report is the only additional untracked path.
