# Local MCP Server (AI Agents)

Nodus includes a **local, zero-dependency Model Context Protocol (MCP) server** over `stdio` so AI coding and personal agents (Hermes Agent, Antigravity, Claude Code, Cursor, Codex, or local-model clients) can search, read, and safely update your Markdown notes, tasks, and structured databases directly on disk.

- **100% local & free:** No cloud relay, no telemetry, no API keys, and no extra runtime dependencies.
- **Direct engine reuse:** Every read and write goes through `FileSystemVault` and Nodus's core domain/schema modules (`src/mcp/`), enforcing UUID v4 identity, path sandboxing, atomic per-file writes, and database schema validation.
- **Live UI updates:** Because agent writes go to real files in your vault, an open Nodus desktop or browser window refreshes automatically via SSE.

---

## Requirements

- **Node.js `>= 24.0.0`** (matches `engines.node` in `package.json`).
  - If your shell defaults to an older Node version (e.g. Node 22 via `nvm`), point your MCP client's `command` directly to your Node 24+ binary (for example `/Users/<you>/.nvm/versions/node/v24.x.x/bin/node`).

---

## CLI Usage

```sh
npx @apiz23/nodus mcp [path-to-vault] [options]
npx @apiz23/nodus mcp --vault <path-to-vault> [options]
# Or from a source checkout:
nodus mcp [path-to-vault] [options]
```

### Options

| Flag | Description |
|---|---|
| `--vault <path>` | Vault directory to expose (default: `$NODUS_VAULT` or current working directory) |
| `--read-only` | Expose read/search tools only; hide and reject all write tools |
| `--create` | Create the vault directory if it does not exist yet |
| `-h`, `--help` | Show CLI usage and client configuration example |

When run from a source checkout, `bin/nodus.mjs mcp` automatically bundles `dist-mcp/server.mjs` quietly if it has not been built yet, or you can prebuild it with:

```sh
pnpm mcp:build
```

---

## Client Configuration Examples

### Antigravity / Claude Code / Cursor / Codex (`mcpServers` JSON)

```json
{
  "mcpServers": {
    "nodus": {
      "command": "node",
      "args": [
        "/path/to/nodus/bin/nodus.mjs",
        "mcp",
        "--vault",
        "/path/to/your/vault"
      ]
    }
  }
}
```

Add `"--read-only"` to `args` if you want an agent to only search and inspect your vault.

### Hermes Agent (`~/.hermes/config.yaml` or CLI)

```yaml
mcp_servers:
  nodus:
    command: "/path/to/node24/bin/node"
    args:
      - "/path/to/nodus/bin/nodus.mjs"
      - "mcp"
      - "--vault"
      - "/path/to/your/vault"
    single_instance: true
    enabled: true
```

Or via the Hermes CLI:

```sh
hermes mcp add nodus \
  --command /path/to/node24/bin/node \
  --args /path/to/nodus/bin/nodus.mjs mcp --vault /path/to/your/vault
```

---

## Available Tools (14)

### Notes & Daily Capture (5)

| Tool | Mode | Key Inputs | Behavior |
|---|---|---|---|
| `list_notes` | Read | `folder?`, `tag?`, `sort?`, `limit?` | List notes (`updated_desc`, `title_asc`, or `path_asc`). |
| `read_note` | Read | `id` or `path` | Return frontmatter, body, tags, aliases, and `contentHash`. |
| `create_note` | Write | `title`, `path?`, `folder?`, `body?`, `tags?`, `aliases?` | Create a new Markdown note with UUID v4 and atomic write. |
| `update_note` | Write | `id`, `expectedContentHash`, `title?`, `body?`, `tags?`, `aliases?` | Update fields only if `expectedContentHash` matches on-disk bytes. |
| `append_daily_note` | Write | `text`, `date?`, `timeLabel?` | Append an entry or task to `notes/daily/YYYY-MM-DD.md` (creating it if missing). |

### Search & Knowledge Graph (3)

| Tool | Mode | Key Inputs | Behavior |
|---|---|---|---|
| `search_vault` | Read | `query`, `limit?` | Full-text search across titles, aliases, tags, properties, and bodies. |
| `get_note_links` | Read | `id` | Return outgoing `[[wikilinks]]`, incoming backlinks, and unresolved links. |
| `get_related_notes` | Read | `id`, `limit?` | Rank related notes using graph proximity and lexical similarity. |

### Databases & Rows (4)

| Tool | Mode | Key Inputs | Behavior |
|---|---|---|---|
| `list_databases` | Read | *(none)* | List all structured databases with IDs, names, paths, and property counts. |
| `get_database` | Read | `databaseId` | Return full database schema (properties, options, relations, formulas) and saved views. |
| `query_database_rows` | Read | `databaseId`, `filters?`, `limit?` | Project database rows (including formulas/rollups) with optional property filters (accepts property IDs or names, and select option IDs or names). |
| `upsert_database_row` | Write | `databaseId`, `noteId?`, `expectedContentHash?`, `title?`, `properties?` | Create a new row note or update an existing row. Pre-validates all properties before writing so failed creates never leave orphan notes. |

### Tasks (2)

| Tool | Mode | Key Inputs | Behavior |
|---|---|---|---|
| `list_tasks` | Read | `status?`, `due?`, `priority?`, `noteId?`, `limit?` | Extract Markdown checkbox tasks across the vault (each item includes `noteContentHash`). |
| `toggle_task` | Write | `noteId`, `taskId`, `expectedContentHash`, `checked?`, `scheduledDate?` | Flip a task checkbox or set `[scheduled:YYYY-MM-DD]` safely in place. |

---

## MCP Resources

Clients that support MCP resources can browse and read:

- `nodus://vault/overview` — JSON summary of note, database, view, folder, and task counts.
- `nodus://note/{id}` — Raw Markdown file content (with YAML frontmatter) for a note UUID.
- `nodus://database/{id}` — Portable JSON schema for a database UUID.

---

## Safety & Concurrency Guarantees

1. **No silent overwrites:** `update_note`, `toggle_task`, and existing-row `upsert_database_row` require `expectedContentHash` (pass the `contentHash` returned by `read_note` / `create_note`, or `noteContentHash` from `list_tasks`). If the file changed on disk, the server returns a `STALE_WRITE` tool error with the latest `currentHash`.
2. **No destructive delete tools in v1:** Agents cannot permanently delete notes or databases.
3. **Read-only mode:** Passing `--read-only` removes all 5 write tools from `tools/list` and returns `READ_ONLY` if any write tool is invoked directly.
4. **Path sandboxing:** All paths are validated through `validateNotePath` and `FileSystemVault`; path traversal attempts such as `../escape.md` are rejected with `UNSAFE_PATH`.
5. **Strict stdio framing:** Requests are processed sequentially in FIFO order over newline-delimited JSON-RPC 2.0. Only JSON-RPC responses are written to `stdout`; diagnostics go strictly to `stderr`.

---

## Development & Verification

```sh
pnpm mcp:build
pnpm typecheck
npx vitest run test/mcp-server.test.ts
```
