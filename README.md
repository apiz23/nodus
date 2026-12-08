# Nodus

Nodus is **Obsidian for Projects** — a local-first, Git-friendly project brain that combines plain Markdown notes and wiki links with native Kanban boards, specs, and cross-project daily focus.

Your entire workspace lives on disk as plain `.md` files and JSON schemas with zero vendor lock-in. See [ROADMAP.md](ROADMAP.md) for current milestone status and planned sync/CLI work.

## Key Differentiators

- **Zero plugin setup** — Kanban boards, relational databases, and project dashboards work out of the box without configuring community plugins.
- **Plain Markdown + JSON + Local MCP** — Everything is stored as standard files you can inspect, diff, commit inside any Git repo, and connect AI agents to directly over a free, local `stdio` MCP server (`nodus mcp`).
- **Cross-project `Today` view** — Combines `daily/YYYY-MM-DD.md` with a live `Doing` / `Due Today` rollup across every project so deadlines never slip across multiple repos or courses.
- **Future-proof storage boundary** — File persistence sits behind [`VaultStorageProvider`](src/storage/provider.ts) (`LocalFsProvider` today), ready for optional Bring-Your-Own-Supabase sync on the roadmap.

## Core Information Architecture

1. **Today (Global Focus)** — Your daily scratchpad (`daily/YYYY-MM-DD.md`) paired with active `Doing` and `Due Today` tasks rolled up across all projects.
2. **Projects (Project Hubs)** — Each project under `notes/Projects/<Project>/` opens as a structured hub with three focused tabs:
   - **Overview** — `Brief.md` alongside live open task stats.
   - **Tasks** — Kanban, Table, and Calendar views pre-filtered to that project.
   - **Notes & Specs** — Linked Markdown architecture notes, ADRs, and specs.
3. **Starter Brain & Databases** — Out-of-the-box starter content including **Project: Nodus MVP** (`Brief.md`, `Architecture.md`, `BYO-Supabase-Sync.md`, and 4 Kanban tasks) and **Project: Web App Launch** (`Brief.md`, `QA-Bug-Report.md`, and daily log), alongside `Tasks & Bugs`, `Pipeline`, and `Training Log` databases.
4. **All Notes / Search (`Cmd/Ctrl + K`)** — Global wiki-linked knowledge graph and fast local search powered by a rebuildable SQLite FTS5 read cache (`.nodus/index.sqlite`).

## Quick Start

Requires Node.js `>=24.0.0` and `pnpm`.

1. Install dependencies:
   ```sh
   pnpm install
   ```
2. Start the local dev server:
   ```sh
   pnpm dev
   ```
3. Open [http://127.0.0.1:5173/app](http://127.0.0.1:5173/app) — Nodus opens directly into the **Today** view.

Or launch Nodus directly on any local folder / repository:

```sh
npx @apiz23/nodus ./path-to-folder
# Or from a local checkout:
npx . ./path-to-folder
```

Or expose your vault to AI agents (Hermes, Antigravity, Claude Code, Cursor, Codex) over local stdio MCP:

```sh
npx @apiz23/nodus mcp --vault ./path-to-folder
# Or from a local checkout:
node bin/nodus.mjs mcp --vault ./path-to-folder
# Read-only mode:
node bin/nodus.mjs mcp --vault ./path-to-folder --read-only
```

See [docs/mcp-server.md](docs/mcp-server.md) for the full 14-tool reference and client config snippets.

## Workspace & Commands Reference

| Command | Purpose |
|---|---|
| `npx @apiz23/nodus ./path-to-folder` | Open any local directory via the published CLI (`--port`, `--create`, `--no-open`, `--no-seed`) |
| `npx . ./path-to-folder` | Open any local directory from a source checkout |
| `node bin/nodus.mjs mcp --vault ./path-to-folder` | Start the local stdio MCP server for AI agents (`--read-only`, `--create`) |
| `pnpm cli:build` | Bundle the standalone CLI server to `dist-cli/server.mjs` |
| `pnpm mcp:build` | Bundle the standalone local MCP server to `dist-mcp/server.mjs` |
| `pnpm electron:build` | Bundle Electron main and preload scripts to `dist-electron/` |
| `pnpm dev` | Start the Vite dev server and local workspace API (`ui/vite.config.ts`) |
| `pnpm typecheck` | Run TypeScript checks across root, UI, and Electron configs |
| `pnpm test` | Run the automated Vitest suite |
| `pnpm build` | Build the production UI bundle |
| `pnpm preview` | Serve the production build locally |

### Architecture Notes

- **Storage boundary (`VaultStorageProvider`)** — Defined in [`src/storage/provider.ts`](src/storage/provider.ts) and implemented locally by [`LocalFsProvider`](src/storage/fs/local-provider.ts) (`src/storage/fs/local-provider.ts`).
- **SQLite FTS5 read cache (`.nodus/index.sqlite`)** — Accelerates full-text search and metadata queries (`src/search/sqlite-cache.ts`). Deleting `.nodus/index.sqlite` triggers a clean rebuild from Markdown files on disk.
- **Database views & rich previews** — Supports Table, Kanban, List, Gallery, and Calendar views, auto-IDs, side-peek editing, slash commands, inline `nodus-view` embeds, and HTML/iframe PDF previews.

## License

Apache License 2.0. See [LICENSE](LICENSE).
