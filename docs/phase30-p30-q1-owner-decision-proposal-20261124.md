# Phase 30 P30-Q1 — Owner Decision Proposal and Acceptance Matrix

**Document status:** PROPOSED — OWNER PREFERENCE, NOT APPROVED
**Date:** 2026-11-24
**Scope:** Documentation-only preparation. No runtime behavior is authorized or changed.
**Phase 30 status:** IN PROGRESS
**Formal Phase 30 acceptance:** NOT GRANTED

This document prepares the Phase 30 acceptance contract and evidence matrix. It does not implement tombstone restoration, approve P30-D2, change the roadmap, change the sync protocol, or grant Phase 30 acceptance.

---

## 1. Repository preflight

| Item | Value |
|---|---|
| Canonical repository | `/Users/ocgt/Desktop/nodus` |
| Branch | `main` |
| HEAD | `72e95051fa18bc729f5ce35b89d81e74824f34a0` |
| Status entries | 41 |
| Cached `origin/main` | `6bae516adecc29f7275c8df8da4ef5aedaf9e738` |
| Fetch performed | No |
| Integration branch | `integration/phase32-30-visual-20261113` at `c819c0a4ffd1fc6638c7beac59f6e67e08e5d426` |
| Integration branch worktree | None |
| Existing P30-Q1/P30-D2 record | None found |
| Production publication allowlist | `Object.freeze([])` |

Requirements and evidence inspected:

- `docs/ROADMAP.md:194` — current Phase 30 status: IN PROGRESS.
- `docs/ROADMAP.md:1963-1992` — Phase 30 objective, expected features and acceptance criteria.
- `docs/ROADMAP.md:1996-2152` — Phase 30A–30C, keep-remote, keep-local, merged-copy and conflict UI records.
- `docs/core-completion-audit-20261116.md:67` — implementation integrated; formal acceptance and broader durability evidence pending.
- `docs/roadmap-phase30-reconciliation.md` — official Phase 30 is Conflict Resolution; Plugin Architecture is the separate P0–P8 workstream.

No existing P30-Q1 decision register or P30-D2 decision record was found. This document is the single P30-Q1 proposal record.

---

## 2. P30-D2 — Tombstone Restoration Identity

| Field | Value |
|---|---|
| ID | **P30-D2** |
| Title | **Tombstone Restoration Identity** |
| Status | **PROPOSED — OWNER PREFERENCE, NOT APPROVED** |
| Preferred option | **NEW** |
| Formally approved option | **NONE** |
| Implemented behavior | **NONE** |
| Tested behavior | **NONE** |
| Accepted evidence | **NONE** |

### 2.1 Owner preference recorded

The owner prefers **Option NEW**:

> Restore deleted content as a new note with a new UUID.

This preference is recorded for decision preparation only. It is not a formally accepted architecture decision and does not authorize implementation.

### 2.2 Proposed behavior under Option NEW

When a user explicitly restores content whose original note identity has been deleted remotely:

1. Nodus creates a new note with a new UUID.
2. The original UUID and tombstone remain historical evidence.
3. The restored note must not silently resurrect the original identity.
4. The new note must have a collision-safe destination path.
5. The new note must preserve the exact reviewed content bytes.
6. The restore operation must record provenance linking the new note to:
   - the original note UUID;
   - the original conflict ID;
   - the restore operation ID;
   - the original tombstone/version evidence;
   - the restoration timestamp.
7. The operation must be idempotent. Replaying the same restore operation must not create duplicate notes.
8. A conflicting destination must never be overwritten.
9. Stale source, tombstone or conflict evidence must fail closed.
10. The restored note must be represented as a new creation in the sync protocol, not as resurrection of the original deleted identity.

### 2.3 Protocol assumptions not established

This proposal does not assume the existing relay protocol already supports all required behavior. Existing capabilities and unresolved protocol questions are identified below.

Existing protocol facts:

- A create is represented by `op: 'create'` with `baseVersion: 0`.
- The relay rejects reuse of a retired ID with `DOCUMENT_RETIRED` (`src/relay/sync.ts`).
- Operations are idempotent by client-generated `operationId` and per-device `deviceSeq`.
- Tombstones expose `deletedAt` and `retainedUntil`; retired IDs are retained indefinitely.
- There is no explicit `restore` operation in `src/sync/contracts.ts`.
- There is no established restore provenance field in the note format or relay contracts.

Whether a restore should use the existing create operation, a dedicated restore operation, or a new provenance sidecar is an owner decision (D2.4). No protocol change is implemented.

---

## 3. Architecture implications

Classification values:

- **Existing capability** — present in current source or contracts.
- **Required change** — needed for Option NEW.
- **Unknown** — not established by current repository evidence.
- **Owner decision required** — cannot be resolved without explicit owner direction.

| # | Area | Classification | Current evidence / implication |
|---:|---|---|---|
| 1 | UUID generation and identity reservation | Existing capability; Required change; Unknown | New UUIDs are generated for notes and conflict copies (`randomUUID`); the relay rejects retired IDs. A durable restore-operation identity and cross-device reservation policy are not defined. |
| 2 | Note creation and collision-safe path allocation | Existing capability; Required change; Owner decision required | `FileSystemVault.createNote`, exclusive publication, and `uniqueNotePath` exist. The restore path policy when the original path is occupied is not defined (D2.3). |
| 3 | Original tombstone preservation | Existing capability; Required change; Unknown | Tombstones and retired IDs are retained by the relay. Whether restored-note provenance must retain the original tombstone/version evidence after normal tombstone retention is not defined (D2.6). |
| 4 | Conflict registry and history | Existing capability; Required change; Owner decision required | Conflict registry and resolution history exist. Whether a restore resolves the original conflict or leaves it visible is not defined (D2.1). |
| 5 | Backlinks and identity-dependent relations | Required change; Owner decision required | Wiki links and backlinks resolve by note identity. A new UUID does not inherit the original note's backlinks. Whether to preserve, rewrite, or merely annotate relationships is D2.2. |
| 6 | Database relations and references | Required change; Owner decision required | Relation values store target note UUIDs. A new note is not referenced by the old UUID. Whether to migrate/relink references or leave them historical is D2.2. |
| 7 | Attachments and associated resources | Unknown; Owner decision required | Managed attachments are separate files. Whether restored content reuses, copies or re-links attachments is not established. |
| 8 | Sync create operations and relay outbox | Existing capability; Unknown | Create operations with `baseVersion: 0`, operation IDs, device sequences and retired-ID rejection exist. Whether restore uses the existing create outbox or a dedicated operation is D2.4. |
| 9 | Operation idempotency and replay | Existing capability; Required change; Unknown | Operation IDs and outbox replay exist. A restore-specific operation ID and duplicate-prevention rule are not implemented. |
| 10 | Concurrent restore requests | Existing capability; Required change; Unknown | Vault locking and unique active conflict decisions exist. Restore-specific deduplication across clients/processes is not defined (D2.7). |
| 11 | Stale tombstone and source evidence | Existing capability; Required change; Owner decision required | Stale source/remote evidence is rejected in conflict resolution. Restore-specific behavior when the tombstone changes is D2.5. |
| 12 | Restart and interrupted publication recovery | Existing capability; Unknown; Required change | Atomic writes and sync journals exist, but no restore operation journal exists. Process-crash evidence is absent. No M6.4 change is authorized. |
| 13 | UI presentation and user confirmation | Required change; Owner decision required | `ConflictsView` exposes conflict inspection and resolution. A restore-as-new-note control, confirmation wording, and conflict-resolution semantics are not implemented; D2.1–D2.3 remain open. |
| 14 | Export, backup and restore provenance | Unknown; Owner decision required | Notes are portable and backup/exported, but no restore-provenance field exists. Whether provenance must survive backup/export and how it is versioned is D2.6. |

No implementation details are prescribed beyond the owner preference. Source paths are evidence of current capability, not authorization to change them.

---

## 4. Unresolved owner questions

These questions are explicitly preserved. They are not answered by this proposal.

**D2.1** Should restoring as a new note resolve the original conflict, or should the original conflict remain visible until separately resolved?

**D2.2** Should the restored note retain backlinks, database relations, and other identity-dependent relationships?

**D2.3** What should happen when the original path is occupied?

**D2.4** Should the restore operation publish through the existing create outbox, or does the protocol require a dedicated restore operation?

**D2.5** What should happen when the original tombstone changes during restoration?

**D2.6** What provenance must remain available after conflict history retention?

**D2.7** How should concurrent restore requests be deduplicated?

### Additional questions raised but not answered

These are derived from the architecture review and require owner direction if Option NEW is selected:

- Is this proposal limited to notes, or should database-definition tombstones receive a separate restore decision?
- Should restored notes copy attachments, reuse existing attachment paths, or leave the relationship unresolved?
- Should provenance be stored in note frontmatter, a separate sidecar, the sync state database, or multiple places?
- Should a restore operation be visible in the original conflict history if the original conflict remains open?
- Should a restore require an explicit new title/path chosen by the user, or should Nodus allocate one automatically?

---

## 5. P30-Q1 acceptance matrix

The matrix keeps separate statuses:

- **Owner preference** — what the owner has indicated informally.
- **Proposed decision** — the option prepared for owner decision.
- **Formally approved** — explicit owner approval.
- **Implemented** — runtime behavior in main.
- **Tested** — test evidence for that behavior.
- **Accepted evidence** — owner-accepted evidence record.

| Item | Owner preference | Proposed decision | Formally approved | Implemented | Tested | Accepted evidence |
|---|---|---|---|---|---|---|
| **P30-D2 tombstone restoration identity** | **NEW** | **NEW — new note, new UUID; preserve original tombstone/history** | **No** | **No** | **No** | **No** |
| Legacy Phase 30 acceptance criteria confirmation | Not recorded | Confirm or narrow the legacy criteria as current Phase 30 scope | **No** | N/A | N/A | **No** |
| Process-kill evidence requirements | Not recorded | Define whether real process-kill evidence is required beyond injected failures | **No** | N/A | Injected failures only; no process-kill evidence | **No** |
| External-writer support boundary | Not recorded | Decide cooperative-only vs arbitrary external-writer support | **No** | Cooperative lock only | Partial stale-write coverage; no external-writer safety claim | **No** |
| Platform/filesystem qualification scope | Not recorded | Define supported platforms/filesystems and bounded claims | **No** | N/A | macOS/local filesystem observations only | **No** |
| Merged-copy local-only behavior | Not recorded | Accept merged-copy publication as local-only, or define relay publication | **No** | Local-only, not relay-enqueued | Tested local-only | **No** |
| Mixed-version decision-write limitations | Not recorded | Accept unsupported mixed-version writes, or define compatibility | **No** | Not supported | Not tested across versions | **No** |

**D2 status:** PROPOSED — NOT OWNER APPROVED.

---

## 6. M6.4 relationship

Phase 19 M6.4 remains separate and paused.

- This proposal does not modify M6.4 documentation, plans, decisions or artifacts.
- This proposal does not enable any platform capability or change the publication allowlist.
- Tombstone restoration under Option NEW is a sync/identity feature, not a native publication capability.
- If process-crash or filesystem durability claims are later pursued, they must coordinate with M6.4’s native durability evidence and platform decisions.
- No competing durability contract is created here.
- No destructive testing or native qualification is authorized.

Dependencies that would require separate authorization:

1. P30-Q3 process-crash evidence and M6.4 native primitive evidence.
2. P30-Q5 platform/filesystem scope and M6.4 platform decisions.
3. Any future restore operation that relies on durable filesystem publication behavior.

---

## 7. Documentation rules and boundaries

- This document is the only P30-Q1 proposal/evidence-matrix record created by this task.
- No existing owner decisions were overwritten.
- No roadmap acceptance status was changed.
- No runtime source, tests, fixtures, database schemas, sync protocol, production configuration or publication allowlist was changed.
- No duplicate decision record was created.

If P30-D2 is approved, implementation and testing require a separate authorization.

---

## 8. Final status

**P30-D2: PROPOSED — NOT OWNER APPROVED.**
**Tombstone restoration: NOT IMPLEMENTED.**
**Phase 30: IN PROGRESS.**
**Formal Phase 30 acceptance: NOT GRANTED.**
