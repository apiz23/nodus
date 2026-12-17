# Nodus

Nodus is a **local-first project brain**: a daily log, Markdown workspace, native databases, QA tracking, and an AI-agent surface that runs entirely on your machine.

Your entire workspace lives on disk as plain `.md` files and JSON schemas with zero vendor lock-in. See [ROADMAP.md](ROADMAP.md) for current milestone status and planned sync/CLI work.

![Nodus Today view](docs/assets/screens/today.png)

## Key Differentiators

- **Plain Markdown + JSON + Local MCP** — Everything is stored as standard files you can inspect, diff, commit inside any Git repo, and connect AI agents to directly over a free, local `stdio` MCP server (`nodus mcp`). No cloud service, Nodus API key, relay, subscription, or telemetry.
- **Zero plugin setup** — Kanban boards, relational databases, and project dashboards work out of the box without configuring community plugins.
- **Global Quick Capture** — Press `⌘/Ctrl + ⇧ + K` in the desktop app to capture a daily-log entry, checkbox task, or new note from anywhere.
- **Daily focus** — Today pairs the daily log with active Doing / Due Today work; Journal gives you a readable archive of every daily entry.
- **QA without another spreadsheet** — One click creates linked **Test Cases** and **Bugs** databases with Table and Board views.
- **Future-proof storage boundary** — File persistence sits behind [`VaultStorageProvider`](src/storage/provider.ts) (`LocalFsProvider` today), ready for optional Bring-Your-Own-Supabase sync on the roadmap.

## Interface

The primary sidebar stays intentionally small:

1. **Today** — Daily log plus Active Focus.
2. **Journal** — Archive of `notes/daily/YYYY-MM-DD.md` entries.
3. **Notes** — Search, page tree, folders, and Markdown editor.
4. **Tasks** — Checkbox tasks extracted across the vault.
5. **Databases** — Table, List, Kanban, Gallery, and Calendar views over note records.
6. **QA** — One-click setup for linked Test Cases and Bugs databases.

Advanced surfaces such as Templates, Discovery, Knowledge graph, Knowledge health, Smart organization, and Projects remain reachable through `⌘/Ctrl + K` instead of cluttering the daily path.

![Journal](docs/assets/screens/journal.png)

## QA Workspace

![QA workspace](docs/assets/screens/qa.png)

One click creates:

- **Test Cases** — Status, Priority, Area, Last run, and Linked bug.
- **Bugs** — Status, Severity, and Area.
- Starter Table and Board views for each database.
- A Markdown template containing Preconditions, Steps, Expected result, and Notes for each case.

![Test case board](docs/assets/screens/database-board.png)

## Quick Capture

Desktop global shortcut:

```text
⌘/Ctrl + ⇧ + K
```

| Mode | Result |
|---|---|
| Log | Appends a timestamped bullet to today's daily note |
| Task | Appends a Markdown checkbox task to today's daily note |
| Note | Creates a new Markdown note from the title |

The capture box keeps its draft, remembers the last mode, and hides on `Esc`.

![Quick Capture](docs/assets/screens/quick-capture.png)

## AI Agents and MCP

Nodus ships a **local Model Context Protocol server over stdio**. Your coding or personal agents can work directly with the same vault files shown in the UI.

### Cost and privacy

- **Free and open source:** Apache License 2.0.
- **No Nodus cloud, relay, account, telemetry, or MCP API key.**
- **100% local:** the server reads and writes files inside the vault you choose.
- **Your only possible cost is the AI model/provider you already use.** Nodus does not meter or resell model usage.
- Optional `--read-only` hides and rejects write tools.

The desktop app also includes **Settings → AI agents** with a copyable command and client configuration for the current vault.

![Agent access](docs/assets/screens/agents.png)

### Start the server

Requires Node.js `>=24.0.0`.

```sh
# Published package
npx @apiz23/nodus mcp --vault ./path-to-folder

# Source checkout
node bin/nodus.mjs mcp --vault ./path-to-folder

# Read-only agent access
node bin/nodus.mjs mcp --vault ./path-to-folder --read-only
```

When run from a source checkout, `bin/nodus.mjs mcp` bundles `dist-mcp/server.mjs` automatically if it has not been built yet.

### MCP client configuration

```json
{
  "mcpServers": {
    "nodus": {
      "command": "node",
      "args": [
        "/absolute/path/to/nodus/bin/nodus.mjs",
        "mcp",
        "--vault",
        "/absolute/path/to/your/vault"
      ]
    }
  }
}
```

Works with MCP-capable clients such as Claude Code, Codex, Cursor, Antigravity, Hermes, and local-model clients. Use `"--read-only"` in `args` for agents that may search and inspect but never write.

### Available capabilities

The local MCP server exposes **14 tools** across:

| Surface | Examples |
|---|---|
| Notes & daily capture | List, read, create, update notes; append to today's daily log |
| Search & links | Full-text vault search, outgoing/incoming links, related notes |
| Databases | List schemas, query rows, create or update database rows |
| Tasks | List Markdown tasks, toggle checkboxes, set scheduled dates |

Nodus enforces path sandboxing, UUID v4 identity, atomic per-file writes, optimistic hash checks for existing files, and sequential stdio JSON-RPC framing. See [docs/mcp-server.md](docs/mcp-server.md) for the complete tool reference and safety model.

### Good first agent prompts

```text
Summarize today's daily log and list unfinished tasks.
Create a Test Cases row for login validation.
Find notes mentioning Supabase sync and summarize them.
Turn these QA findings into linked Bug rows.
```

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

Desktop:

```sh
pnpm electron:dev
pnpm electron:pack
```

## Workspace & Commands Reference

| Command | Purpose |
|---|---|
| `npx @apiz23/nodus ./path-to-folder` | Open any local directory via the published CLI (`--port`, `--create`, `--no-open`, `--no-seed`) |
| `npx . ./path-to-folder` | Open any local directory from a source checkout |
| `node bin/nodus.mjs mcp --vault ./path-to-folder` | Start the free local stdio MCP server for AI agents (`--read-only`, `--create`) |
| `pnpm cli:build` | Bundle the standalone CLI server to `dist-cli/server.mjs` |
| `pnpm mcp:build` | Bundle the standalone local MCP server to `dist-mcp/server.mjs` |
| `pnpm electron:build` | Bundle Electron main and preload scripts to `dist-electron/` |
| `pnpm electron:dev` | Start Vite and the desktop shell |
| `pnpm electron:pack` | Produce a local macOS desktop app bundle in `release/` |
| `pnpm dev` | Start the Vite dev server and local workspace API (`ui/vite.config.ts`) |
| `pnpm typecheck` | Run TypeScript checks across root, UI, and Electron configs |
| `pnpm test` | Run the automated Vitest suite |
| `pnpm build` | Build the production UI bundle |
| `pnpm preview` | Serve the production build locally |
| `node scripts/readme-screenshots.mjs <local-origin>` | Regenerate these README screenshots against a disposable demo vault |

### Architecture Notes

- **Storage boundary (`VaultStorageProvider`)** — Defined in [`src/storage/provider.ts`](src/storage/provider.ts) and implemented locally by [`LocalFsProvider`](src/storage/fs/local-provider.ts) (`src/storage/fs/local-provider.ts`).
- **SQLite FTS5 read cache (`.nodus/index.sqlite`)** — Accelerates full-text search and metadata queries (`src/search/sqlite-cache.ts`). Deleting `.nodus/index.sqlite` triggers a clean rebuild from Markdown files on disk.
- **Database views & rich previews** — Supports Table, Kanban, List, Gallery, and Calendar views, auto-IDs, side-peek editing, slash commands, inline `nodus-view` embeds, and HTML/iframe PDF previews.
- **Desktop Quick Capture** — Electron registers the global shortcut, opens a separate `/capture` renderer route, and hides the frameless window when focus is lost.

## License

Apache License 2.0. See [LICENSE](LICENSE).
