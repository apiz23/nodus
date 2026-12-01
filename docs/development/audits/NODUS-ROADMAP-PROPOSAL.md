# Nodus roadmap proposal

**Status:** proposal, not a commitment. Nothing here is approved or scheduled.
**Basis:** [`NODUS-CODEBASE-AUDIT.md`](NODUS-CODEBASE-AUDIT.md) and [`NODUS-DEVELOPMENT-BACKLOG.md`](NODUS-DEVELOPMENT-BACKLOG.md).
**Planning horizon:** three tranches plus a long-term track. Durations are rough and assume one experienced contributor; they are for sequencing, not promises.

---

## 1. Principles for the next phase

1. **Verification before velocity.** No new large surface until CI and Windows evidence exist.
2. **Protect the vault first.** Every change that can write, move, delete or restore needs a failure story, a test, and a recovery path.
3. **Performance is a feature, not a cleanup.** The editor must stay responsive as the vault grows; that means removing O(vault) work from the typing path.
4. **Local-first means offline-first.** No runtime dependency on Google Fonts or any third-party request for the workspace shell.
5. **Documented truth.** A claim that is not true is a defect. Keep `PRODUCT.md`, `README.md`, format docs and the roadmap aligned with code.
6. **One term per concept.** Note, page, record, view, and database should mean one thing each.

---

## 2. Tranche 0 — Truth, gates and safety (0–6 weeks)

**Goal:** make the existing product trustworthy to change and hard to break.

| Order | Work | Backlog | Why |
|---|---|---|---|
| 0.1 | Documentation truth pass + backup version/type fix | NB-12, QW-05 | Cheap; stops misleading contributors/agents immediately. |
| 0.2 | Node 24 preflight; normalize lock identity | NB-05 | Removes false data-loss errors and unsupported-runtime failures. |
| 0.3 | Test runner determinism, typecheck all tests, native-addon gate | NB-16 | Makes `pnpm test` meaningful on a clean clone. |
| 0.4 | CI baseline (Windows/macOS/Linux), nightly browser matrix | NB-03 | The gate everything else depends on. |
| 0.5 | Windows manual qualification, first pass | NB-07 | Finds platform blockers before performance refactors. |
| 0.6 | Backup completeness + reserved-name unification | NB-06, NB-27 | Silent data loss is the highest-severity class. |
| 0.7 | Trash/undo foundation | NB-04 | A safety net before schema deletion/restore work. |
| 0.8 | Quick wins batch | QW-01..14 | Small UX/docs/DX wins while the gates land. |

**Exit criteria**

- CI is required and green on a clean clone for all three OSes.
- `pnpm test` passes without a native build; `typecheck` covers every test.
- Windows checklist has first-pass evidence; blockers are filed.
- Backup either includes every supported resource or reports exclusions.
- Node 22 fails fast with a clear message.
- Trash/undo works for notes, folders and attachments.

**Do not start in this tranche:** Tauri, sync, plugins, AI, database schema deletion, large editor redesign merges.

---

## 3. Tranche 1 — Editor and vault performance (weeks 6–14)

**Goal:** make a 5,000-note vault feel like a 200-note vault.

| Order | Work | Backlog | Notes |
|---|---|---|---|
| 1.1 | In-memory note ID/path index | NB-01 | Shared inventory for reads, writes, relations, search. |
| 1.2 | Save-path rework: local patch, quiet refresh, backlinks soft-refresh | NB-02 | Depends on 1.1 for maximum effect; independently useful. |
| 1.3 | Recovery-journal debounce + memoization + word-count memo | NB-02 | Per-keystroke I/O and re-render removal. |
| 1.4 | Graph selection layout fix | NB-19 | Small, independent. |
| 1.5 | Code-split workspace views | NB-15 | Measure with `analyze:bundle`; set a budget. |
| 1.6 | Persistent search index (if 1.1/1.2 measurements justify it) | NB-31 | Derived, rebuildable, never authoritative. |

**Measurement gate (before/after, recorded in the PR):**

- Open a note at 500 / 5,000 / 20,000 notes.
- Save a note at the same sizes.
- Type 100 characters in a 100 KB / 1 MB note (input latency, IndexedDB writes, main-thread long tasks).
- Search first result at 5,000 notes.
- Graph selection frame time at 200 nodes.
- Initial workspace JS transferred/parsed.

**Exit criteria**

- Note open/save no longer reads unrelated files.
- One autosave performs no full-vault refetch.
- No per-keystroke IndexedDB transaction.
- Initial workspace chunk reduced and recorded.
- Performance budgets documented; regressions caught by CI (or a nightly benchmark).

**Risk:** the index is the highest-risk change in the product. Keep a scan fallback, verify hashes before writes, and add an external-edit test.

---

## 4. Tranche 2 — Daily-use UX and accessibility (weeks 14–22)

**Goal:** remove the friction a keyboard user, a screen-reader user, or a normal mouse user hits every day.

| Order | Work | Backlog |
|---|---|---|
| 2.1 | Focus management package (views, tables, palette) | NB-08, NB-09 |
| 2.2 | DOM interaction tests + axe gate | NB-17 |
| 2.3 | Search UX/a11y polish | NB-18 |
| 2.4 | Replace native confirms | NB-21 |
| 2.5 | Error boundary + empty/error state review | NB-20 |
| 2.6 | Self-host fonts + CSP/session token | NB-14, NB-10 |
| 2.7 | External-edit live reload | NB-23 |
| 2.8 | Responsive editor branch decision and merge | NB-13 |
| 2.9 | Export progress/cancel; attachment orphan report | NB-29, NB-30 |

**Exit criteria**

- WCAG 2.2 AA target documented; axe reports no serious violations in the shell.
- Keyboard-only flows pass for note open/save, view switch, search, table edit, delete/restore.
- No `window.confirm` remains.
- No third-party request at startup.
- External edits reload safely or show the conflict dialog.
- The responsive editor branch is merged or archived with a reason.

**Risk:** the responsive branch may conflict with the performance changes; sequence it after the editor/save rework or rebase early and keep it green.

---

## 5. Tranche 3 — Product depth (weeks 22–36)

**Goal:** close the gaps that stop Nodus from replacing a general workspace for a real project.

| Order | Work | Backlog | Dependency |
|---|---|---|---|
| 3.1 | Database schema lifecycle: delete database/property/option, type change | NB-11 | Trash/restore (3.4) for safety |
| 3.2 | Record detail surface | NB-22 | Index + schema lifecycle |
| 3.3 | Preview-bound, mode-aware restore (merge vs replace) | NB-25 | Trash |
| 3.4 | Trash hardening: retention, backup inclusion policy, restore conflicts | NB-04 | — |
| 3.5 | Journal retention/cleanup | NB-24 | — |
| 3.6 | Drag-and-drop notes/folders; Kanban drag with keyboard fallback | Candidate from audit F-31/F-37; specify before scheduling | Focus package |
| 3.7 | Favorites/pins and daily-note workflow | Opportunity, needs discovery | Index |
| 3.8 | Sync resolution route tests; keep sync experimental | NB-26 | CI |

**Exit criteria**

- A user can build, evolve and delete a database without orphaning views or values.
- A record can be opened and edited as a unit, with relations and backlinks.
- Restore behavior is explicit and reversible.
- Deletion is reversible everywhere.
- A 10,000-note vault stays within the performance budgets from Tranche 1.

**Explicitly deferred:** cloud sync, accounts, collaboration, AI, plugin runtime, mobile-native. These remain blocked until the reliability gates are stable and a separate architecture/security review is approved.

---

## 6. Long-term track — desktop and ecosystem (post-36 weeks)

Only after the above:

1. **Desktop shell** (NB-32): Tauri preferred; packaged installers; local API lifecycle; file associations; auto-update; signing/notarization; no regression to the web build.
2. **Optional sync** (after a dedicated review): provider-neutral contract, conflict UX, credential storage, encryption, recovery. Do not resurrect the experimental relay as a product without this.
3. **Plugin runtime**: only with a real capability enforcement model, not manifest metadata.
4. **Integrations**: importers from Obsidian/Notion/Logseq; export to static site/PDF; read-only mobile companion.

Each of these is a program with its own security review, not a backlog item.

---

## 7. Recommended issue creation sequence (after approval)

Do not create all 32 backlog items. A controlled first batch:

1. NB-12 docs truth (quick, no code risk).
2. NB-05 Node guard/lock (small, high signal).
3. NB-16 test determinism (unblocks CI).
4. NB-03 CI (the gate).
5. NB-06 backup completeness (data safety).
6. NB-01 note index (performance foundation).
7. NB-02 save path (performance).
8. NB-04 trash (safety UX).
9. NB-07 Windows qualification (platform gate).
10. NB-08/NB-09 focus + palette (accessibility/UX).

Each issue should link this audit, list acceptance criteria, and name its tests. Create the next batch only after the first is triaged.

---

## 8. Release gate checklist (proposed)

A build is release-ready only when:

- [ ] CI green on Windows, macOS and Linux for typecheck, build, unit, native and core browser smokes.
- [ ] Windows manual qualification signed with evidence.
- [ ] No P1 data-integrity issue open.
- [ ] Backup/restore drill passes for every resource kind, including attachments and trash policy.
- [ ] No silent data-loss path in delete/move/restore/import.
- [ ] Performance budgets met on a 5,000-note vault.
- [ ] Accessibility: axe clean for the shell; keyboard flows verified; no focus traps.
- [ ] Documentation claims match code; format versions match constants.
- [ ] Dependency audit clean; no new runtime third-party request.
- [ ] A packaged artifact exists (desktop track) or the web-only limitation is stated prominently.

Until then, describe Nodus as **development-verified**, not release-ready.

---

## 9. What not to do

- Do not start with sync, AI, plugins, or a desktop shell because they are exciting; they multiply the unverified surface.
- Do not rewrite the storage layer to "clean it up" before the index and tests exist.
- Do not add a database, state manager, or rich-text model to solve UI performance; measure first.
- Do not merge the responsive editor branch blindly; it predates the Windows remediation.
- Do not treat the roadmap's historical phase numbers as a mandate. The product has outgrown the phase sequence; use outcomes and gates.
- Do not create a 50-issue backlog. Ten approved, well-specified issues are worth more than fifty speculative ones.
