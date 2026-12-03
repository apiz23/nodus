---
title: "01 — Product Overview & Scope"
tags:
  - relay-desk
  - spec
nodus:
  version: 1
  id: 50000001-0000-4000-8000-000000000014
  createdAt: 2026-10-07T09:00:00Z
  updatedAt: 2026-11-30T08:00:00Z
---

# 01 — Product Overview & Scope

Build a unified client support and internal issue triage workspace across multiple products.

## Product Surfaces

- **Public portal:** Project discovery and ticket submission for guests and clients.
- **Client tracking:** Token-scoped view of own submissions and public replies. No client login required.
- **Internal portal:** Triage queue, verification, assignment, issue management, and reporting.
- **Integration layer:** Optional GitHub issue syncing after internal verification.

## Core Operating Principle

`Client submission → Internal review → Verify / request info / reject / link duplicate → Create or link internal issue → Resolve`

## Intended Roles

| Role | Primary Capability |
| --- | --- |
| Guest | Submit a ticket and confirm email without creating an account |
| Support Agent | Triage submissions, request missing details, and post public replies |
| QA Tester | Reproduce reports, attach evidence, and verify fixes |
| Developer | Resolve assigned internal issues and link pull requests |
| Project Manager | Configure workflows, permissions, and project dashboards |

---

Back to [[Relay Desk Proposal]].
