# Roadmap, Plugin Workstream, and Git Reconciliation

**Assessment date:** 2026-11-06  
**Repository:** `/Users/ocgt/Desktop/nodus`  
**Branch / HEAD:** `main` / `090e367fe0a460b33c10165833b123465a590e3c`  
**Upstream:** `origin/main`; ahead 1, behind 0.

This is a documentation and repository-governance record. It does not authorize feature work, staging, or commits. Existing local modifications, vault notes, ignored files, stashes, and worktrees remain owner-managed.

## 1. Executive summary

- The official current-forward Phase 22 is **Portable Graph Views & Deeper Exploration**, complete with limitations. Plugin and Extension Architecture references in the old sequence are historical proposals, not a second official Phase 22.
- The roadmap now labels the old Phase 22 plugin proposal as superseded and points readers to the separate P0–P8 plugin workstream. The Phase 30 correction already present in the working tree remains: official Phase 30 is Conflict Resolution; plugin architecture is separate.
- P0–P4 have evidence for **DESIGN-COMPLETE** status: P0 is corrected as historical proposal; P1 is an implemented, metadata-only foundation; P2 defers execution; P3 and P4 are design-only. This does not approve a runtime. P5 remains **DEFERRED — NOT READY**; P6–P8 are **NOT STARTED**.
- Git is intentionally dirty. At the end of this task, tracked status remains 27 staged paths and 6 unstaged paths; untracked status has one additional entry for this report. No files were staged or unstaged. Two vault notes, 10 ignored entries, five stashes, and 17 worktree registrations were left untouched.

## 2. Phase 22 interpretation

### Evidence and classification

| Reference | Classification | Finding |
|---|---|---|
| `docs/ROADMAP.md`, current-forward sequence | Current official roadmap | Phase 22 is “Portable Graph Views & Deeper Exploration”, complete with limitations; it records PR #10 and graph-canvas PR #11. |
| `docs/ROADMAP.md`, Phase 22G and 22H delivery notes | Historical implementation trace | These records describe delivered graph-view and graph-canvas work. Their letter suffixes are implementation-trace labels, not new official phases. |
| `docs/ROADMAP.md`, prior proposed sequence and detailed “Phase 22 — Plugin and Extension Architecture” section | Historical / superseded numbering | The sequence itself says it predates the verified current-forward sequence. The section is retained for traceability and now explicitly says it is not official Phase 22. |
| Historical Phase 22G numbering note | Superseded wording | It said the roadmap reserved Phase 22 for plugins. The note now identifies graph views as official Phase 22 and plugin architecture as the separate P0–P8 workstream. |
| `docs/plugin-workstream-roadmap.md` | Independent active workstream | P0–P8 are internal plugin-workstream identifiers; the document explicitly does not replace or renumber official roadmap phases. |
| `docs/ROADMAP.md`, historical AI proposal dependency | Historical reference, corrected | The former “Phase 22 (extension boundary)” reference now describes the historical Plugin Architecture proposal as the separate P0–P8 workstream. |

### Corrections made

In `docs/ROADMAP.md`, the historical table-of-contents label now says “Legacy Phase 22” and “historical proposal”; the old proposed-sequence row is marked superseded; the detailed plugin section is prefaced with the official Phase 22 interpretation and P0–P8 reference; and the Phase 22G numbering note now matches the current-forward sequence. The old proposal content remains in place.

The current-forward Phase 22 row and its status were not changed. No Phase 30 section or Phase 30 status was changed in this task. Its owner-approved Conflict Resolution correction was already present before this task and remains as found.

## 3. Plugin workstream status and closure

| Milestone | Status | Evidence / boundary |
|---|---|---|
| P0 | Complete — architecture audit/proposal | `docs/phase30a-plugin-architecture-audit.md` now labels 30A as a historical internal label, corrects official Phase 30/22 interpretation, and marks earlier executable/trusted-process recommendations as superseded by P2. |
| P1 | Complete — implemented metadata-only | `src/plugins/` and `test/plugins/` were inspected. Manifest validation, safe discovery/inventory, fingerprinting, dependency validation, diagnostics, and an in-memory metadata registry exist. No installation, activation, persistence, grants, or entrypoint execution was found. |
| P2 | Approved decision | `docs/plugin-workstream-p2-decision.md` defers executable plugins and approves no runtime. Ordinary processes, workers, and IPC are not security sandboxes. |
| P3 | Complete — design-only | Public API and declarative contribution contracts are proposals. No runtime contribution registry, callback, or executable handler is implemented. |
| P4 | Complete — design-only | Deny-by-default permission/consent design only. Capability declarations are not grants; there is no consent UI, grant store, or enforcement. Fingerprints do not establish trust. |
| P5 | **DEFERRED — NOT READY** | The readiness report recommends DEFER until production host, supported platforms, trust model, and security boundary decisions exist. |
| P6 | **NOT STARTED** | Persistence and package operations remain deferred. |
| P7 | **NOT STARTED** | Management UI remains deferred. |
| P8 | **NOT STARTED** | No executable example or runtime end-to-end verification exists. |

The historical 30A–30G labels have a thematic, explicitly non-equivalent crosswalk in `docs/plugin-workstream-roadmap.md`: 30A≈P0, 30B≈P1, 30C spans P2/P5, 30D overlaps P3 design only, 30E overlaps P4 design only, 30F spans P6/P7, and 30G partially overlaps P8 documentation. This is not a completion mapping. The P1 document's historical “Phase 30B” wording is likewise an old internal label, not an official milestone.

The closure report preserves its earlier point-in-time “PASS WITH FINDINGS” review and appends a dated follow-up. The follow-up records **PASS — DESIGN-COMPLETE through P4** without implying executable-plugin completion or approval. P5 remains deferred; P6–P8 remain not started.

## 4. Git working-tree inventory

### Counts and tracked changes

| State | Before this task | After this task | Interpretation |
|---|---:|---:|---|
| Staged tracked paths | 27 | 27 | Existing index preserved; no `git add`/reset or other index operation was run. |
| Unstaged tracked paths | 6 | 6 | The same paths remain modified: `PRODUCT.md`, `README.md`, `docs/README.md`, `docs/ROADMAP.md`, and two vault project notes. The roadmap received only the approved Phase 22 clarification in addition to its already-present changes. |
| Untracked status entries | 29 | 30 | The only added entry is this report. The 137 existing untracked leaf files remain; this report adds one leaf file. |
| Ignored status entries observed | 10 | 10 | No ignored assets or data were changed. |

The four paths with both staged and unstaged changes are `PRODUCT.md`, `README.md`, `docs/README.md`, and `docs/ROADMAP.md`. Existing staged and unstaged hunks were inspected separately. The roadmap's staged product-direction hunk and existing unstaged Phase 30 correction were preserved; this task did not stage or unstage anything.

### Staged tracked paths (27)

`AGENTS.md`, `DESIGN.md`, `NODUS_PHASE1_PLAN.md` (staged deletion), `PHASE2_REPORT.md` (staged deletion), `PRODUCT.md`, `README.md`, `docs/README.md`, `docs/ROADMAP.md`, `docs/phase2a-editor-acceptance.md` (staged deletion), `docs/phase3/README.md`, `docs/phase3/roadmap.md` (staged deletion), `docs/superpowers/plans/2026-10-25-phase2a-live-editor.md` (staged deletion), `docs/superpowers/plans/2026-10-25-phase3-relay-foundation.md` (staged deletion), `package.json`, `pnpm-lock.yaml`, `test/vite-security.test.ts`, `ui/index.html`, `ui/public/favicon.svg`, `ui/src/Editor.tsx`, `ui/src/LandingPage.tsx`, `ui/src/LogoSplash.tsx`, `ui/src/Sidebar.tsx`, `ui/src/components/ui/context-menu.tsx` (staged addition), `ui/src/editor/MarkdownPreview.tsx`, `ui/src/index.css`, `ui/src/logo-splash.css`, `ui/src/main.tsx`.

### Unstaged tracked paths (6)

- Product/project documentation: `PRODUCT.md`, `README.md`, `docs/README.md`.
- Official roadmap: `docs/ROADMAP.md` (pre-existing product-direction staged hunk and Phase 30 unstaged correction preserved; this task adds Phase 22 clarification hunks).
- User vault data: `vault/notes/Demo Workspace/Projects/Beacon Mobile Companion.md` and `vault/notes/Demo Workspace/Projects/Cedar Knowledge Graph.md`. Their contents were not inspected or changed.

### Untracked work by category

There were 137 untracked leaf files before this report, grouped by top-level path as follows. Counts are filesystem entries, not judgments about ownership or commit intent.

| Category / paths | Count | Observed relationship and uncertainty |
|---|---:|---|
| Local agent instructions/skills: `.agents/` | 31 | Tooling and agent configuration. Ownership/retention appears local; no changes made. |
| UI review/design captures: `.impeccable/` | 57 | Screenshots, design/review assets, and related local work. Not presumed disposable or commit-ready. |
| Local package store: `.pnpm-store/` | 1 | Local tooling/cache data; not product source. Preserved. |
| Documentation and drafts under `docs/` | 27 | Includes roadmap drafts, archives, Phase 29D local draft, Phase 3 planning, Plugin P0–P5 documents, product vision, project audit, and reconciliation reports. Some are workstream documents; ownership/commit grouping remains owner decision. |
| Plugin implementation: `src/plugins/` | 10 | P1 implementation modules; files were inspected read-only. No tracked status or runtime was inferred from presence alone. |
| Plugin tests: `test/plugins/` | 6 | P1 focused tests. They remain untracked and were not run in this governance task. |
| UI branding: `ui/public/brand/`, `ui/src/NodusMark.tsx` | 5 | Appears related to the staged UI/branding work, but intended commit boundary is unconfirmed. |
| Root tooling lock: `skills-lock.json` | 1 | Local tool/skill metadata; separate ownership and commit intent unclear. |

The docs count includes the existing local archive copies that correspond to staged root-file deletions. Keep the archive copies and deletions together if the owner later elects to commit that archival change. No staging recommendation is made here.

### Ignored files and user data

Ten ignored entries were observed, including repository `dist/`, `node_modules/`, `.DS_Store` files, ignored vault database/view/template data, and an ignored vault note. Their contents were not read or modified. The original historical `dist/` preservation incident remains unresolved; this task does not claim its old contents were restored.

## 5. Stashes and worktrees

All five stashes remain present. The following commit metadata was inspected read-only:

| Stash | Commit | Subject |
|---|---|---|
| `stash@{0}` | `1afb7a25a8a8eadc3b043022afa0d39a103ecd53` | `On main: autostash` |
| `stash@{1}` | `d142d0688f2e728b85c260103736f83aa44457d7` | `On main: main WIP backup before origin rebase` |
| `stash@{2}` | `441a0cc6ad3d5c7e4bf06f81219b1e5181fcc5df` | `On main: autostash` |
| `stash@{3}` | `83b67cce25855b5188b7e63590b30e34551cf6a3` | `On main: autostash` |
| `stash@{4}` | `e3d67f72df0b0dcd803089d377e0c9d7e870f21c` | `On main: autostash` |

Seventeen worktree registrations remain. “Prunable” below is Git's metadata observation only; no cleanup was performed.

| Path | Branch / state | HEAD | Tracking observation |
|---|---|---|---|
| `/Users/ocgt/Desktop/nodus` | `main` | `090e367` | `origin/main`, ahead 1 / behind 0 |
| `/private/tmp/nodus-graph-canvas` | `fix/graph-canvas-interaction` | `5773958` | origin ref gone; marked prunable |
| `/private/tmp/nodus-integration-status` | `docs/phase-integration-status` | `7c0784f` | origin ref gone; marked prunable |
| `/private/tmp/nodus-phase-16-markdown-editor` | `feat/phase-16-markdown-editor` | `260eaf4` | origin ref gone; marked prunable |
| `/private/tmp/nodus-phase19` | detached | `86fafd1` | detached; marked prunable |
| `/private/tmp/nodus-phase20` | `feat/phase-20-knowledge-intelligence` | `bd54f22` | origin ref gone; marked prunable |
| `/private/tmp/nodus-phase21` | `feat/phase-21-advanced-graph-exploration` | `2411e8a` | origin ref gone; marked prunable |
| `/private/tmp/nodus-phase22` | `feat/phase-22-portable-graph-views` | `d554a11` | origin ref gone; marked prunable |
| `/private/tmp/nodus-phase23` | `feat/phase-23-advanced-search-filtering` | `85726f4` | origin ref gone; marked prunable |
| `/private/tmp/nodus-phase24` | `feat/phase-24-knowledge-retrieval` | `0497947` | origin ref gone; marked prunable |
| `/private/tmp/nodus-phase25` | `feat/phase-25-smart-organization` | `10e156e` | origin branch exists; marked prunable |
| `/private/tmp/nodus-phase26` | `feat/phase-26-workspace-customization` | `4bf46fb` | origin branch exists; marked prunable |
| `/private/tmp/nodus-phase29-integration-20261105` | `integration/phase29b-29c-20261105` | `02da0dc` | origin ref gone; marked prunable |
| `/private/tmp/nodus-phase29d-1` | `feature/phase-29d-1-import-freshness` | `25366d5` | origin branch exists; marked prunable |
| `/Users/ocgt/.local/share/opencode/worktree/42882c/feat/phase-27-task-management` | `fix/draft-recovery-schema-upgrade` | `0556095` | origin branch exists |
| `/Users/ocgt/Desktop/nodus-phase17` | `feat/phase-17-knowledge-graph` | `d54d70d` | origin ref gone; marked prunable |
| `/Users/ocgt/Desktop/nodus-phase18` | detached | `a39d4f8` | detached; marked prunable |

The worktree list and local branch metadata suggest historical feature work and some remote refs that no longer exist. That is not evidence that the worktrees or branches are disposable. Content overlap cannot be established from metadata alone and was not resolved.

## 6. Suggested future commit groupings (proposal only)

Nothing in this section is staged or approved for commit. Review each file and hunk before any future staging; several paths contain mixed staged/unstaged edits.

| Possible group | Candidate scope | Dependencies / risks |
|---|---|---|
| Archive preservation | Staged deletions of `NODUS_PHASE1_PLAN.md` and `PHASE2_REPORT.md` plus `docs/archive/` replacements | These must be reviewed together to preserve content; archive files are currently untracked. Do not commit only the deletions if preservation is intended. |
| UI/branding refresh | Staged UI files plus `ui/public/brand/`, `ui/src/NodusMark.tsx`, and related design material | Verify asset licensing, generated/review-only files, package and lockfile changes, and the staged Vite security test scope. `AGENTS.md`/`DESIGN.md` may be policy/design inputs rather than runtime changes. |
| Product direction documentation | Product/README/docs index and `docs/product-vision.md` | `PRODUCT.md`, `README.md`, and `docs/README.md` have mixed staged/unstaged work. Review individual hunks; do not stage whole files by assumption. |
| Roadmap numbering and planning | Approved Phase 22/30 roadmap hunks, `docs/roadmap-phase30-reconciliation.md`, and this reconciliation report | `docs/ROADMAP.md` also has unrelated staged product-direction and unstaged Phase 30 changes. Separate hunks deliberately; Phase 22 correction does not imply Phase 30 acceptance. |
| Phase 3 planning | `docs/phase3/README.md`, `docs/phase3/implementation-stages.md`, and staged Phase 3 deletions | Determine whether deletions and replacement planning are intentional together. Avoid bundling with UI/product work. |
| Plugin P1 and workstream docs | `src/plugins/`, `test/plugins/`, and plugin P0–P5/legacy/reconciliation docs | Confirm ownership and desired delivery boundary; documentation includes historical and deferred work. P1 is metadata-only; do not imply runtime. |
| Local tooling/review artifacts | `.agents/`, `.impeccable/`, `.pnpm-store/`, `skills-lock.json` | Keep local tooling, cache, and review captures distinct from product commits unless explicitly intended. |
| Phase 29D draft | `docs/phase29d-plan-local-draft.md` | Local draft; do not combine with accepted/merged implementation without owner direction. |
| Vault changes | The two modified project notes under `vault/notes/Demo Workspace/Projects/` | User data; keep separate from source/documentation changes and inspect only with owner intent. |

These are review buckets, not a bulk-staging plan. Dependencies and ownership are unresolved in multiple groups.

## 7. Validation and preservation record

- Read-only Git inventory commands included `git status`, staged/unstaged diff name/stat inspection, `git ls-files --others --exclude-standard`, `git stash list`, `git worktree list --porcelain`, recent history, and `git branch -vv`.
- No staging/index operation, stash operation, branch operation, commit, push, merge, rebase, cleanup, build, or test was performed.
- The official Phase 22 current-forward row is unchanged. Historical Phase 22 plugin references are retained and labelled. The pre-existing Phase 30 correction is unchanged by this task.
- P0/P1–P4 workstream documents were updated only as described in §3; no application source or tests were modified.
- Existing vault notes, ignored assets, stashes, and worktrees were not changed.

## 8. Recommended owner decisions

1. Confirm that the narrow Phase 22 historical-reference edits and P0–P4 design-closure record are suitable for eventual documentation review.
2. Decide ownership and commit grouping for the staged UI/product changes, archive replacements, plugin foundation, local drafts, and tooling artifacts. Do not bulk-stage by category without reviewing exact diffs.
3. Decide separately whether to review or synchronize the local `main` branch; it is one commit ahead of `origin/main`. This task did not fetch or reconcile history.
4. Keep P5 deferred until its documented host, trust, platform, and security prerequisites receive explicit owner decisions.
