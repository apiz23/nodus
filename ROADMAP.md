# Nodus Roadmap

Nodus is **Obsidian for Projects** — a local-first Project Second Brain that keeps plain Markdown files and Git compatibility as the source of truth while giving every project native Kanban boards, specs, and cross-project daily focus.

---

## Milestone 1 — Lean Core & "Obsidian for Projects" UX (Current)

Deliver a clean, zero-plugin Project Second Brain built on plain Markdown files and relational database views.

- **Lean core & `VaultStorageProvider`** — Experimental sync, relay, and plugin bloat stripped; persistence unified behind `VaultStorageProvider` (`src/storage/provider.ts`) and `LocalFsProvider` (`src/storage/fs/local-provider.ts`).
- **Today (Global Focus)** — Default landing view combining `daily/YYYY-MM-DD.md` with a cross-project `Doing` / `Due Today` task rollup.
- **Project Hubs (`notes/Projects/<Project>/`)** — Per-project hubs with **Overview** (`Brief.md` + open task stats), **Tasks** (Kanban, Table, and Calendar views filtered to the project), and **Notes & Specs** tabs.
- **Starter Project Brain seeder** — 1-click starter seeder (`src/storage/seed.ts`) creating **Project: Nodus MVP** (`Brief.md`, `Architecture.md`, `BYO-Supabase-Sync.md`, 4 Kanban tasks) and **Project: Work & Internship Log** (`Brief.md`, `QA-Bug-Report.md`, daily log), plus `Tasks & Bugs`, `Pipeline`, and `Training Log` databases.
- **Rich editing, search, and views** — Inline `nodus-view` filter overrides, auto-IDs, side-peek drawer, slash commands, rebuildable `.nodus/index.sqlite` FTS5 search cache, HTML/iframe PDF preview (`ui/src/editor/DocumentPreview.tsx`), and Table, Kanban, List, Gallery, and Calendar views.

---

## Milestone 2 — Power Daily Polish

Make daily capture, weekly reporting, and opening arbitrary project folders effortless.

- **Quick-capture command bar (`Cmd/Ctrl + K`)** — Add a task to any project or append a quick note to today's `daily/YYYY-MM-DD.md` log from anywhere.
- **Weekly digest / Markdown compiler** — Compile Monday–Friday `daily/*.md` logs and completed project tasks into a clean Markdown standup or weekly summary.
- **Folder-as-a-Workspace CLI** — Open any local repository or Markdown directory as a Nodus project brain with `npx nodus ./path-to-folder`.

---

## Milestone 3 — Bring Your Own Backend (BYOB Online Sync)

Optional multi-device sync where the user owns the database, storage bucket, and keys.

- **`SupabaseStorageProvider`** — Implement `VaultStorageProvider` backed by a single Postgres table (`nodus_files`) and a Storage bucket (`nodus-attachments`).
- **BYOB Settings UI** — Settings panel to paste a personal Supabase URL and Anon Key with a 1-click SQL setup snippet — zero SaaS subscription and full data ownership.
