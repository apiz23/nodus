# Nodus quick wins

Small, independent, low-risk changes with disproportionate value. Each can ship alone, without a design decision or a migration. They are subsets of backlog items, listed here because they are safe to batch into a single maintenance PR (or a few small PRs).

| # | Change | Finding | Effort | Risk |
|---|---|---|---|---|
| QW-01 | Persist "all folders collapsed" | F-27 | XS | Very low |
| QW-02 | Add retry to folder-delete inspection | F-28 | XS | Very low |
| QW-03 | Record search history on submit/selection only | F-25 | S | Low |
| QW-04 | Keep previous search results visible while refining | F-26 | S | Low |
| QW-05 | Fix documentation drift (PRODUCT/README/storage/editor) | F-64, F-14 | S | Very low |
| QW-06 | Self-host fonts; remove unused Geist dependency | F-33 | S | Low |
| QW-07 | Typecheck every `.tsx` test | F-54 | XS | Very low |
| QW-08 | Stop requiring the unused native addon for `pnpm test` | F-52 | S | Low |
| QW-09 | Add a Node 24 preflight | F-51 | XS | Very low |
| QW-10 | Use "note" consistently in the sidebar/tree | F-30 | XS | Very low |
| QW-11 | Exclude `selectedId` from the graph layout memo | F-18 | S | Low |
| QW-12 | Add a top-level error boundary | F-32 | S | Low |
| QW-13 | Bump `@types/node` to 24 and document prerequisites | F-63 | XS | Very low |
| QW-14 | Add npm scripts for the existing smoke suites | F-58 | S | Low |

---

## QW-01 — Persist "all folders collapsed"

**Problem:** `ui/src/PageTree.tsx:256-262` treats an empty stored set as "uninitialized" and expands every folder. A user who collapses everything gets a fully expanded tree on reload.

**Change:** store a versioned object (`{ initialized: true, paths: [] }`) or a separate boolean. Treat missing/legacy data as uninitialized; treat an explicit empty list as collapsed.

**Verification:** component test for initial load, collapse-all, reload; manual reload in the browser.

**Risk:** legacy preference migration; keep the old key readable.

---

## QW-02 — Retry folder-delete inspection

**Problem:** `ui/src/PageTree.tsx:415-423,676` disables the destructive button forever when `inspectFolder` fails; there is no retry.

**Change:** add a "Retry inspection" button; keep Delete disabled only while a request is in flight; surface the error inline.

**Verification:** component test with a failing-then-succeeding mock; manual with a stopped API.

**Risk:** none beyond normal dialog state.

---

## QW-03 — Search history on submit/selection only

**Problem:** `ui/src/useNoteSearch.ts:29-30` records every debounced keystroke query, so history fills with prefixes and evicts useful entries.

**Change:** record when the user presses Enter, selects a result, or opens the saved-search surface; keep the last N meaningful queries. Do not record programmatic refreshes.

**Verification:** unit test that typing "project alpha" records at most one entry; existing persistence tests updated.

**Risk:** users who relied on automatic history lose intermediate queries; that is the intent.

---

## QW-04 — Keep previous search results visible while refining

**Problem:** `useNoteSearch` returns `results: []` until each new response arrives; `PageTree` shows skeletons on every keystroke.

**Change:** return the previous results with `searching: true` and `aria-busy`; only show skeletons when there are no prior results. Do not scroll the list to the top on each response.

**Verification:** component test with a delayed mock; manual typing; axe/live-region check.

**Risk:** stale results for ~180 ms; label them as updating.

---

## QW-05 — Documentation truth pass

**Problem:** `PRODUCT.md:36-49` says databases/rows/relations/formulas are not implemented and the UI does not call sync endpoints; `docs/storage.md:379-402` documents backup v4 while code writes v7; `docs/editor.md:78` says images are not managed. The README drift was fixed by PR #41; the other three remain.

**Change:** correct the claims, mark experimental surfaces explicitly, replace the v4 example with v7 (or a version-agnostic example), and fix the `1|2|3|4|5|6` cast in `backup.ts:1095`.

**Verification:** `git diff --check`; grep for the stale phrases; cross-check constants in `layout.ts`.

**Risk:** none; this is the highest-confidence documentation fix in the repo.

---

## QW-06 — Self-host fonts

**Problem:** `ui/index.html:28-33` fetches Inter/Sora from Google Fonts; `package.json:47` ships an unused `@fontsource-variable/geist`.

**Change:** add `@fontsource-variable/inter` and `@fontsource-variable/sora` (or use Geist consistently), import them in `ui/src/main.tsx`/CSS, remove the Google links and the unused package. Update `DESIGN.md` only if the families change.

**Verification:** Playwright network log shows no `fonts.googleapis.com`; visual smoke; offline reload.

**Risk:** font metric shift; compare screenshots at 320/768/1280.

---

## QW-07 — Typecheck every `.tsx` test

**Problem:** `tsconfig.json` excludes `.tsx`; `tsconfig.ui.json` lists 6 of 23 UI test files.

**Change:** include `test/**/*.tsx` in the UI tsconfig (or add `tsconfig.test-ui.json`) and fix any surfaced type errors.

**Verification:** `pnpm typecheck` exits 0 and includes the new files.

**Risk:** exposed errors may require small test typing fixes; do not weaken types.

---

## QW-08 — Stop requiring the unused native addon for `pnpm test`

**Problem:** `test/storage-executor-lock.test.ts` loads a gitignored native build; the addon is not imported by production code. A clean checkout can fail before any product test.

**Change:** guard the suite with `describe.skipIf(!existsSync(addonPath))` with a clear skip reason, or exclude it from the default `test` script; keep `test:executor-lock` as the explicit build-and-run command.

**Verification:** clean clone → `pnpm test` passes without a compiler; `pnpm test:executor-lock` still builds and runs.

**Risk:** reduced default coverage for the executor; documented and intentional until the addon is wired.

---

## QW-09 — Node 24 preflight

**Problem:** Node 22 makes storage tests fail with "operation may have completed", which reads like data loss.

**Change:** add a tiny `scripts/check-node.mjs` invoked by `pretest` and `predev` that fails with `Nodus requires Node >=24 (found X.Y.Z)`. Optionally set `engine-strict=true`.

**Verification:** `nvm/fnm use 22 && pnpm test` shows the message and exits 1; Node 24 proceeds.

**Risk:** contributors on Node 22 must switch; that is the declared support policy.

---

## QW-10 — Use "note" consistently

**Problem:** PR #41 removed the duplicate sidebar "New page" action, but the tree toolbar says "New note" (`PageTree.tsx:521`) while its empty state says "New page" and "No pages yet" (`PageTree.tsx:576-583`); docs and the palette say "note".

**Change:** rename the empty-state action and any remaining "page" copy that means "note" to "New note". Keep "page" only where it means a printed page.

**Verification:** grep for `New page`; UI test snapshot/labels.

**Risk:** none.

---

## QW-11 — Stop graph layout on selection

**Problem:** `GraphView.tsx:182` includes `selectedId` in the `visible` memo; `:205` re-runs `positionGraph` on every selection.

**Change:** remove `selectedId` from the layout-bearing memo; apply selection styling/focus separately. Keep `ensureIds` only for cases where the selected node must be visible.

**Verification:** a test spies on `positionGraph` and asserts no call on selection; manual frame timing at 200 nodes.

**Risk:** a selected node outside the rendered limit might not be included; keep the visibility rule explicit.

---

## QW-12 — Error boundary

**Problem:** no `ErrorBoundary` exists; a render exception blanks the app.

**Change:** add a top-level boundary in `ui/src/main.tsx` with a calm fallback, "Reload", and "Copy error" (no vault writes). Log once to the console.

**Verification:** a test throws in a child and asserts the fallback; manual forced error.

**Risk:** hiding errors in development; show the stack in dev mode.

---

## QW-13 — Bump `@types/node` and document prerequisites

**Problem:** `@types/node` is `^22.20.5` while runtime requires Node 24; the README development section omits Corepack, Chromium and the optional native toolchain.

**Change:** bump to `^24`, add a prerequisites table to the README (Node 24, pnpm 11.9, Chromium for browser tests, VS Build Tools/Python only for `test:executor-lock`), and link the Windows handoff inline.

**Verification:** typecheck; a fresh contributor follows the README.

**Risk:** type surface changes; run typecheck and tests.

---

## QW-14 — Script the existing smoke suites

**Problem:** 23 of 34 smoke scripts are unreachable from any npm script, so they are effectively undiscoverable.

**Change:** add a `test:smoke` runner that executes all scripts with a per-script timeout and a clear summary, or add explicit `test:<name>` scripts for the high-value ones (mobile, conflicts, connections, project management, breadcrumbs). Wire the runner into CI after NB-03.

**Verification:** runner fails on a deliberately broken script and passes on the current set; CI job added.

**Risk:** runtime cost and environment requirements (Chromium, loopback); keep the full set nightly and a subset per PR.
