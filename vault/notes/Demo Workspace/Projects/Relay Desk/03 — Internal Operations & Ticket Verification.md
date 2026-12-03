---
title: "03 — Internal Operations & Ticket Verification"
tags:
  - relay-desk
  - spec
nodus:
  version: 1
  id: 50000001-0000-4000-8000-000000000016
  createdAt: 2026-10-07T09:00:00Z
  updatedAt: 2026-11-30T08:00:00Z
---

# 03 — Internal Operations & Ticket Verification

## Review Actions

- **Verify:** Create one internal issue atomically (or link an existing issue) inside a single transaction.
- **Request information:** Move ticket to `NEED_INFORMATION` and send a client-visible prompt.
- **Reject:** Record a structured reason and send a polite client notice without exposing internal notes.
- **Link to existing issue:** Attach duplicate client submissions to one canonical engineering issue.

## Priority vs. Severity

| Priority | Meaning | Severity | System Impact |
| --- | --- | --- | --- |
| `Critical` | Immediate attention | `Critical` | Core system unusable |
| `High` | Current sprint target | `Major` | Key feature degraded |
| `Medium` | Normal schedule | `Minor` | Workaround exists |
| `Low` | Backlog candidate | `Trivial` | Cosmetic polish |

---

Back to [[Relay Desk Proposal]].
