# Phase V8 — Product Maturity and Architecture Review

**Status:** Audit and recommendations. This document does not mark roadmap work complete or authorize sync, schema migration, or collaboration implementation.

## Scope and evidence

Reviewed the workspace customization guide and implementation, sidebar and app shell, database schema/view/template/relation/formula contracts, local filesystem storage and backup documentation, Phase 3 relay/sync protocol and threat model, and the current working-tree sync/UI bridge. The checkout already contains substantial staged and unstaged work. In particular, the sync implementation and UI bridge are in-progress work and are assessed as they exist in this checkout, not as a released capability.

## V8A — Workspace customization

### Current capabilities

- A vault is a local folder. The application remembers the last successfully opened path in a per-user application preference; that path is not vault content.
- Workspace layout preferences are versioned browser-local data, separated by canonical vault path. Theme is global; layout is per vault. Preferences are not exported, backed up, or synchronized.
- Settings → Workspace provides layout presets with preview and one-step undo, sidebar width and compact mode, optional navigation visibility and ordering, editor modes/width, and visibility of connection panels. The command palette also exposes workspace settings.
- Search, All Notes, Settings, and conflict recovery remain reachable while optional sidebar sections can be hidden. Existing navigation recovery does not depend on the section being visible.
- Notes can be organized in filesystem folders. The sidebar supports folder creation/move and note relocation; this remains a filesystem hierarchy rather than an arbitrary nested page tree.

### Assessment and V8 improvement

The preference model is already more coherent than a second configuration layer would be: one versioned document, scoped to the vault, with bounded values and recovery behavior. Presets, ordering, and visibility are sufficient for the current set of built-in workspace sections. Adding another navigation customization store, arbitrary panes, or duplicate “workspace settings” screens would create competing sources of truth.

The main gap is discoverability. The guide explained notes and databases but did not tell users where layout and sidebar controls live. It now names **Settings → Workspace** and explains that **Connections** beside a note title opens linked and related content. This is a contextual copy change only; the existing Settings and command-palette routes remain authoritative.

Workspace identity is currently a folder/vault identity, not a separately named workspace entity. The header identifies the current note/path, while the mobile header shows the vault name when no note is selected. A future custom display name should be a label over the existing vault identity, never a replacement for the path or stable sync identity. Keep current folder-based behavior until users need multiple named spaces inside one vault.

## V8B — Database flexibility

### Capability assessment

Records are Markdown notes with stable note IDs and typed values in the existing note-property namespace. Database definitions are versioned JSON with stable database/property/option IDs. Database membership and values do not move into a new database engine.

| Capability | Current state and practical limit |
|---|---|
| Properties | Text, number, checkbox, date, select, multi-select, relation, rollup, and formula. Property types are chosen at creation; the UI does not offer type conversion or property removal. Existing IDs and stored values are therefore not casually invalidated. |
| Views and query | Table, List, Kanban, Calendar, Gallery, and bounded Timeline presentation are available in the current contracts. Saved views cover sorting, filtering, grouping where supported, visible properties, and per-view layout settings. Column visibility and ordering are view configuration. |
| Templates | Note templates and database templates can carry schemas, saved views, and optional starter rows. Applying database templates assigns new IDs and validates through existing import rules. Template application is recoverable but not a filesystem-wide transaction. |
| Relations | Stable-ID links between databases support one/many cardinality, reverse links, relation backlinks, and navigation to source records. Missing or invalid references are diagnosed rather than silently rewritten. |
| Rollups | Aggregations include counts, numeric summaries, conditional counts, and task completion operations. They depend on valid relation/property references and remain derived values. |
| Formulas | A constrained, typed, deterministic expression language can use supported scalar properties and other formulas in the same database. Formula references are property IDs. Formulas do not traverse relations; unsupported inputs and bad values produce diagnostics. |

### Workflow fit

- **Bug tracker / project tracker:** Good fit for status, severity, dates, links, saved views, templates, and basic workflow automation. A single-owner local workspace has no native team-member/assignee identity. Project hierarchy and cross-database formulas are also limited.
- **Task manager / content calendar:** Good fit for typed dates, Calendar/Timeline views, tasks, templates, grouping, and saved filters. Recurrence, timed scheduling, and a broad assignment model are not present.
- **Reading list / inventory:** Good fit for typed scalar fields, multi-select tags/options, views, and templates. Advanced inventory accounting, audit trails, and external feeds are outside the current primitives.
- **Research database:** Good fit for source records, wiki links, relations, derived scalar values, and graph/discovery tools. Formula traversal across relations is not supported.
- **CRM-style records:** Feasible as a personal database using contact/company databases and relations. Team ownership, permission boundaries, communication history, and shared access are not implied by these primitives.

These are evaluations of generic building blocks, not claims that Nodus ships dedicated workflow products.

### Safe implementation order

1. **Complete current integrity work first.** Finish and independently verify ongoing conflict-resolution and import/export work. Database flexibility depends on reliable stale-write, recovery, backup, and import behavior.
2. **Improve schema comprehension without mutation.** Add property descriptions/help and clearer reference diagnostics, retaining the schema bytes, IDs, and values. This can be additive at the UI layer before a format change.
3. **Design property lifecycle explicitly.** If archive/retire is needed, specify how hidden properties remain addressable by values, formulas, rollups, saved views, templates, exports, and old clients. Prefer reversible archive semantics and visible diagnostics. Do not implement deletion or type conversion as a convenience action.
4. **Improve record navigation and editing.** Evaluate a focused record detail surface that remains the same Markdown note and hash-guarded property model. Reuse note editor and relation controls; do not create a parallel record store.
5. **Expand derived/query capabilities only with contracts.** Cross-relation formula traversal, additional grouping/filter operators, or new view layouts each need bounded execution, deterministic null/error behavior, portable format compatibility, and performance tests before UI expansion.
6. **Add workflow templates as examples, not hard-coded modes.** Bug tracker, reading list, or CRM examples should be portable database templates built from generic primitives. Do not add special-case product routes for them.

No schema, property IDs, stored values, saved-view formats, or persistence semantics were changed in V8.

## V8C — Connected workspace

### Current navigation

- Wiki links and backlinks connect Markdown notes by stable note identity; Discovery, graph, and related-note ranking provide alternate paths.
- The note editor has a Connections sheet for outgoing/backlinks, database relation backlinks, and related notes. Its sections follow Settings → Workspace panel preferences.
- Database relation cells/cards navigate to the linked record's source note. Relation definitions point to stable database/property IDs; values point to stable note IDs.
- A record is therefore navigated as a note. There is no separate record-detail object or breadcrumb stack for database → row → related row.

The newly clarified guide text surfaces the Connections action and explains its contents. Existing navigation behavior and relationship semantics are unchanged. Near-term connected-workspace work should focus on consistent origin context when opening a linked note (for example, return-to-database/view context) and understandable empty/missing-target states. A future return context should be ephemeral navigation state, not a change to the relation or saved-view format.

## V8D — Future synchronization architecture review

### Current local-first boundary

- The UI talks to a loopback Node API. The vault's Markdown and versioned JSON files remain portable user data; filesystem writes use validation, conditional hashes, atomic per-file publication, and a cooperating vault-root lock. Multi-file import/template publication is recoverable but not globally atomic to external readers.
- Application preferences and browser-local workspace preferences live outside the portable vault data. They are not currently part of vault backup/export.
- Experimental relay/sync code uses a versioned protocol, a SQLite relay, `(kind, id)` document identity, vault ID + epoch, per-device tokens/sequences, idempotent operations, cursors, an apply ledger, explicit conflict copies, and a local `.nodus/sync.sqlite` state database. Client tokens are passed to the client at runtime rather than stored in that database.
- The current working tree adds local API routes for relay pairing, pull, conflict inspection, and reviewed resolution. It does not add background sync or make local editing depend on a relay. This work is still uncommitted/in progress. The current status DTO still describes the client as “not wired into the UI”; that statement conflicts with the new routes and must be reconciled before any release or support claim.
- Sync is not production-ready. In particular, the documented relay restore epoch bump has no production caller; the current sync route has no push action; client credential persistence/re-pair recovery is unresolved; and current conflict work must pass its remaining crash/restart/recovery acceptance gates. The UI bridge does not make those guarantees complete.

### Requirements before any provider or multi-device release

| Area | Requirement |
|---|---|
| User identity | Keep the existing single-owner direction unless product scope changes. Use a provider-neutral owner ID, not email or a Supabase row ID, as the durable subject. Define account recovery and deletion before collecting credentials. A user identity must not replace local/offline use. |
| Workspace identity | Define a durable workspace/vault UUID independent of filesystem path, display name, or provider project. Bind `(owner, workspace, epoch)` to relay state and every operation. Define explicit clone/import/restore behavior so copied vault metadata cannot silently impersonate the original workspace. |
| Device identity | Give each authorized installation its own revocable credential and sequence namespace. Pairing must be explicit, least-privilege, one-time, rate-limited, and recoverable by revoke/re-pair. Device names are labels, not identities. |
| Multi-device synchronization | Specify initial bootstrap, incremental changes, deletes/tombstones, path moves, schema/view/template changes, idempotency, ordering, backpressure, retries, and server retention. Preserve stable IDs and conditional revisions across every provider adapter. |
| Conflict resolution | Preserve divergent content by default. Bind each reviewed choice to immutable local/remote/base hashes and a decision ID; journal before writes; make retries idempotent; expose recovery-required states. No silent last-write-wins and no merge claim until tested under crashes, stale revisions, and repeated delivery. |
| Offline | Local create/edit/search/backup/restore must remain complete offline. Define how local mutations enter a durable outbox, how retries are bounded, how queued deletes/renames interact, how storage exhaustion is surfaced, and how users pause/resume/reconcile. Remote availability must not block a local save. |
| Data ownership | Define which bytes are authoritative locally, which remote bytes are replicas, and how deletion/retention/export works. Relay metadata, provider logs, snapshots, and credentials need separate retention rules. Do not infer ownership from billing account or project membership. |
| Permissions | Current product is single-owner. Device authorization is not multi-user sharing. If shared workspaces are ever approved, design roles, resource-level authorization, invitation/revocation, audit, and data-leak tests as a separate phase. Supabase RLS must be server-enforced; client-side filters and public/anon keys are not authorization. |
| Database portability | Treat Markdown, database definitions, property IDs, option IDs, saved views, templates, formula expressions, relation targets, and backup manifests as a compatibility contract. Provider storage must round-trip unknown/future formats safely or reject them; it must not silently drop data. Import/clone ID remapping must update every dependent reference atomically or refuse the operation. |
| Backup and restore | Continue verified local vault backup/export as the user recovery path. Specify relay snapshot consistency, encryption/key separation, retention, restore drills, credential revocation, epoch advancement, and client rebootstrap. A file backup and relay metadata backup are distinct artifacts with an explicit recovery order. |
| Supabase | Treat Supabase as an optional adapter candidate, not a domain dependency. Before implementation, compare Postgres row/version storage versus object storage, transaction boundaries, RLS, migrations, quotas, backups, region/deletion guarantees, and lock-in/export. Keep service-role credentials server-side, never in the browser bundle or vault. Prove provider-neutral contracts against the local implementation before adding a second backend. |

### Recommended future phase order

1. Close current conflict-resolution and import/export acceptance, including destructive-path, restart, crash, stale-write, and restore-epoch tests; reconcile docs, status DTO, and routes.
2. Write a provider-neutral sync/domain contract and threat model covering identity, workspace cloning, revision ownership, operation ordering, tombstones, credential lifecycle, offline queues, retention, and recovery. Decide whether the home relay remains the first supported provider.
3. Harden credential storage and relay backup/restore. Exercise epoch transitions in a real restore path before enabling bootstrap or pull in a general UI.
4. Integrate the durable local outbox with all supported local mutations and explicit user-controlled push/pull/retry states. Prove process restart and offline recovery without making the local API wait on the network.
5. Run multi-device contract and fault-injection tests on isolated vaults, including conflict UI and portability round trips. Only then make synchronization a supported product capability.
6. Evaluate a Supabase adapter behind the proven contract. Keep local-only builds and tests independent of Supabase; ship no shared workspace or collaboration semantics in the sync phase.
7. Consider multi-user collaboration only after a separate product, permission, threat, and data-ownership decision.

The order above is a recommendation for future planning, not a modification to the official roadmap.

## V8 implementation record

- **UI change:** The Getting Started guide now points to Settings → Workspace for layout presets/sidebar ordering and explains the note Connections action.
- **Tests:** Added copy assertions to the focused Getting Started guide test.
- **Not changed:** Workspace preference schema, navigation behavior, database schema/data/query behavior, relationship semantics, sync protocol, authentication, remote storage, or collaboration.
- **TasteSkill:** The earlier 37-finding report remains unavailable and unclassified; this audit does not claim it was resolved.
