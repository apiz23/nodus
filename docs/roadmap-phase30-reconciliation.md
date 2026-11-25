# Official Roadmap Phase 30 Reconciliation Investigation

**Investigation date:** 2026-11-06
**Result:** CONCLUSIVE as to the source of the conflicting references and the best-supported correction; owner approval is still required before changing the official roadmap.
**Scope:** Read-only roadmap and repository investigation. No roadmap or application change was made.

## 1. Investigation scope

This investigation compares the official roadmap’s current-forward table with its table of contents, legacy proposed milestone section, and detailed Phase 30 text. It also traces Git history for the conflicting entries and searches plugin-workstream and other repository documentation. The goal is to recommend a correction while preserving historical material and keeping the Phase 22 question separate.

## 2. Documents and references reviewed

- Official [roadmap](ROADMAP.md): table of contents; current-forward table; Phase 22 and Phase 30 references; Section 4 legacy sequence; detailed Phase 22/30 sections; cross-references in sync and risk text; relevant Git history/blame.
- Plugin workstream: [P0 audit](phase30a-plugin-architecture-audit.md), [P1 manifest/registry specification](phase30b-plugin-manifest-registry.md), [P0–P8 roadmap](plugin-workstream-roadmap.md), [reconciliation audit](plugin-workstream-reconciliation.md), [remediation plan](plugin-workstream-remediation-plan.md), [P0–P4 closure report](plugin-workstream-p0-p4-closure-report.md), and [P5 readiness assessment](plugin-workstream-p5-readiness.md).
- Owner-approved decision records: [P2 execution decision](plugin-workstream-p2-decision.md), plus the P3 and P4 design documents.
- Additional repository references: untracked `docs/ROADMAP-local-draft.md` and `docs/product-vision.md`; source/test references to Phase 30B metadata and generic conflict resolution.

## 3. Exact contradiction and verified structure

The checked-in `docs/ROADMAP.md` has these references:

1. The **Current Forward Sequence (verified 2026-11-05)** table, §2 around line 193, says `30 | Plugin Architecture | PLANNED`.
2. The table of contents links to **Phase 30 — Conflict Resolution** around line 93, but it is nested under §4, **Legacy Proposed Milestones (superseded sequence)**.
3. Section 4’s historical summary table around line 1505 says `30 | Conflict Resolution | PLANNED`.
4. The detailed **Phase 30 — Conflict Resolution** specification around line 1958 is inside that same Section 4 legacy sequence. It describes sync conflicts, dependencies, and acceptance criteria.
5. Section 4’s introduction around line 1485 explicitly says its proposed sequence predates the current sequence and that the current-forward sequence supersedes it.
6. The current-forward Phase 30 row is inherited from commit `a8c6675` on 2026-11-03. The detailed Conflict Resolution heading predates it (commit `d2e7287`, 2026-11-02) and remains in the legacy section. The current-forward heading was later dated 2026-11-05; the Phase 30 row itself was not updated by the Phase 28/29 edits.
7. A later owner-approved P2 decision dated **2026-11-06** says the official Phase 30 is Conflict Resolution and that Plugin Architecture is an independent P0–P8 workstream. The separate workstream roadmap, P3/P4, legacy-document remediation, and P5 readiness documents repeat that interpretation.

The official roadmap’s own hierarchy therefore explains the table-of-contents/detail references: those Conflict Resolution entries are retained historical text under a section expressly marked superseded. The unresolved active conflict is between the current-forward Plugin Architecture row and the later owner-approved P2 decision, not between two equally current sections of the roadmap.

## 4. Historical context and repository-wide reference classification

### Official roadmap references

- **Current sequence:** Phase 30 Plugin Architecture, PLANNED (current-forward table; row originated 2026-11-03).
- **Historical sequence:** Phase 30 Conflict Resolution, PLANNED (Section 4 legacy summary and detailed text; originated 2026-11-02, under the superseded-sequence heading).
- **Other official-roadmap mentions:** Sync dependencies and risk/limitation tables refer to Phase 30 conflict handling. These are consistent with the retained conflict-resolution proposal but do not resolve the active sequence row.
- **Phase 22:** Current-forward row is Portable Graph Views; older table-of-contents, detailed Phase 22, and a graph numbering note retain Plugin Architecture language. See §8; this is separate.

### Plugin workstream and historical labels

- P0 and P1 files retain old labels **Phase 30A** and **Phase 30B**. P0 §11 also labels 30A–30G as internal work packages. Those documents predate the neutral plugin-workstream P0–P8 identifiers and are not official-numbering authority.
- The separate `docs/plugin-workstream-roadmap.md` defines P0–P8 as internal IDs, states that it does not change official phase numbering, lists P5 deferred, and describes the official Phase 30 as Conflict Resolution.
- P2 is an owner-approved decision, not merely a proposal: it defers executable plugins and explicitly identifies official Phase 30 as Conflict Resolution. It was approved one day after the current-forward sequence’s stated verification date.
- P0’s §2 “Current source-of-truth distinction” still says the active roadmap lists Plugin Architecture and that Conflict Resolution is superseded. That statement reflects the older current-forward row and now conflicts with the later P2 decision. The P0 document is historical and was not changed here.
- `docs/ROADMAP-local-draft.md` and `docs/product-vision.md` are untracked local documents. They also describe Phase 30 as Plugin Architecture, but are not the official roadmap and are user-owned drafts; they were not modified.
- References in `src/plugins/` and `docs/phase30b-plugin-manifest-registry.md` use Phase 30B for the metadata-only implementation. References in editor tests/scripts to conflict resolution describe editor behavior, not official milestone numbering.

## 5. Evaluation of explanations A–D

| Possibility | Evidence | Assessment |
|---|---|---|
| **A. Current-forward Phase 30 row is stale and should say Conflict Resolution.** | The current-forward row dates from 2026-11-03 and remains Plugin Architecture. The owner-approved P2 record dated 2026-11-06 explicitly says official Phase 30 is Conflict Resolution and moves Plugin Architecture into an independent P0–P8 workstream. | **Best-supported correction.** The active row appears not to have been reconciled after the later owner decision. This still requires owner authorization to edit `docs/ROADMAP.md`. |
| **B. Detailed Phase 30 section is stale and should be replaced with Plugin Architecture.** | The detailed conflict section is under Section 4, which explicitly says its sequence is superseded; however, P2 later identifies Conflict Resolution as the official Phase 30. | **Not recommended.** The detail is historical in its present location, but replacing it with Plugin Architecture would contradict the later owner-approved P2 decision and collapse the separate workstream back into official numbering. |
| **C. Phase 30 was reused for two different milestones and needs historical clarification.** | Git history shows Conflict Resolution in the earlier legacy sequence and Plugin Architecture in the later current-forward row. P0/P1 also use 30A/30B, while the current workstream uses P0–P8. | **Historically true as the cause, not the desired current state.** There should be one active official Phase 30. The earlier numbering should be identified as superseded history, not preserved as a second active milestone. |
| **D. Another structural or chronological issue prevents a safe conclusion.** | The roadmap hierarchy itself is clear: Section 4 is historical. The later P2 owner decision is explicit. The roadmap has not yet incorporated that later decision, and its Phase 22 references are also inconsistent. | **A separate Phase 22 issue remains, but it does not prevent a Phase 30 recommendation.** No evidence supports keeping both active Phase 30 definitions. |

## 6. Recommended interpretation

**Recommended active official milestone:** Phase 30 — **Conflict Resolution**.

The current-forward row should be treated as stale relative to the later owner-approved P2 decision. Plugin Architecture should remain the separate P0–P8 workstream. The old Conflict Resolution detail should remain preserved as historical specification material until the roadmap owner decides whether to re-adopt it as the current detailed Phase 30 specification, revise it, or replace it with a new specification.

This conclusion is conclusive as an evidence-based recommendation. It is not authorization to edit the official roadmap. The current official file remains internally inconsistent until the owner approves and applies a correction.

## 7. Proposed exact wording (not applied)

### A. Current-forward table row

Replace the current row:

```md
| 30 | Plugin Architecture | PLANNED | Requires stable internal interfaces and security review. |
```

with:

```md
| 30 | Conflict Resolution | PLANNED | Official Phase 30 per the owner-approved 2026-11-06 decision. See the retained conflict-resolution specification in Section 4; review it before treating its historical acceptance criteria as current. Plugin Architecture is tracked separately in the P0–P8 workstream. |
```

### B. Clarifying note after the current-forward table

```md
**Phase 30 numbering clarification:** The current official Phase 30 is Conflict Resolution. The earlier current-forward row naming Plugin Architecture is superseded by the owner-approved 2026-11-06 decision. Plugin Architecture is an independent P0–P8 workstream and does not replace an official phase. The Conflict Resolution material in Section 4 is retained historical planning text; its scope and acceptance criteria require review before implementation.
```

The existing table-of-contents link can remain under Section 4 because it points into that historical section. If the detailed Conflict Resolution specification is later adopted as the active specification, the owner may choose to move it out of Section 4 and update the table of contents; this is a separate structural choice, not required to correct the active summary row.

### C. Historical plugin references

After the roadmap correction is approved, a separate approved documentation change should append a historical note to `docs/phase30a-plugin-architecture-audit.md` explaining that the old official Phase 30 assertion and 30A–30G labels are superseded, and cross-reference the P0–P8 workstream. P1’s “Phase 30B” title may receive a concise note that it is a historical internal label mapped to P1. Do not silently rewrite either milestone history.

## 8. Phase 22 — separate unresolved issue

The current-forward sequence lists Phase 22 as Portable Graph Views. The table of contents and the detailed Phase 22 Plugin and Extension Architecture proposal are nested under Section 4, the superseded legacy sequence. The roadmap also has a Phase 22G numbering note saying the roadmap reserves Phase 22 for plugin architecture, which conflicts with the current-forward table and completed graph status.

This is a separate stale-numbering issue. It should be handled in a distinct roadmap-owner decision and must not be bundled with the Phase 30 correction. No Phase 22 wording is proposed for replacement here.

## 9. Impact on plugin-workstream P0–P4 closure

The current [P0–P4 closure report](plugin-workstream-p0-p4-closure-report.md) correctly records that closure was pending because the roadmap and P0 history conflicted. Applying the proposed Phase 30 row/note and the separately approved P0 historical note/crosswalk would resolve the numbering evidence without changing P1–P4 technical decisions. A fresh closure review would still be needed; this investigation does not mark P0–P4 design-complete.

P5 remains deferred. The Phase 30 correction would not authorize executable plugins, runtime work, P6, or any change to P2.

## 10. Exact files potentially requiring future changes

**Required to reconcile active official status, after owner approval:**

1. `docs/ROADMAP.md` — replace current-forward Phase 30 row and add the clarification note. Preserve Section 4 as historical unless the owner separately approves moving/adopting its detail.
2. `docs/phase30a-plugin-architecture-audit.md` — append the historical roadmap correction and 30A–30G to P0–P8 crosswalk under the prior remediation proposal.
3. `docs/phase30b-plugin-manifest-registry.md` — optionally append a short note mapping the historical Phase 30B label to P1; confirm with the owner whether this is needed to avoid misleading future readers.
4. `docs/plugin-workstream-reconciliation.md` — correct statements that describe the current-forward table itself as Conflict Resolution; the current table presently says Plugin Architecture.

**Review, do not modify automatically:** `docs/ROADMAP-local-draft.md`, `docs/product-vision.md`, and other untracked local drafts also say Phase 30 Plugin Architecture. They are not canonical and are user-owned; decide separately whether they should be retained as historical drafts or updated after the official choice. The P0–P4 closure and P5 readiness reports should remain historical audit records; any follow-up should be additive rather than silently rewriting their conclusions.

## 11. Remaining owner decisions

1. Approve the recommended official interpretation: Phase 30 is Conflict Resolution; Plugin Architecture is separate P0–P8.
2. Approve the proposed minimal `docs/ROADMAP.md` row and clarification note.
3. Decide whether the retained Conflict Resolution specification should be adopted, moved, revised, or kept explicitly historical until Phase 30 work begins.
4. Separately resolve Phase 22’s stale plugin references.
5. Approve the append-only P0 erratum/crosswalk and decide whether P1’s old “30B” title also needs a crosswalk note.
6. Decide how to handle user-owned untracked roadmap/product-vision drafts without overwriting their intent.
