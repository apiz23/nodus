---
title: "04 — Data Model & API Design"
tags:
  - relay-desk
  - spec
nodus:
  version: 1
  id: 50000001-0000-4000-8000-000000000017
  createdAt: 2026-10-07T09:00:00Z
  updatedAt: 2026-11-30T08:00:00Z
---

# 04 — Data Model & API Design

## Core Relational Entities

```text
Organization ──< Client Contacts
Project ──< Public Tickets ──< Ticket Reviews
Public Ticket ──< Ticket Issue Links >── Internal Issue
Internal Issue ──< Issue Comments
Internal Issue ──< Issue History
```

## TypeScript Domain Shape

```ts
type PublicTicketStatus =
  | 'SUBMITTED'
  | 'UNDER_REVIEW'
  | 'NEED_INFORMATION'
  | 'VERIFIED'
  | 'REJECTED';

interface InternalIssue {
  id: string;
  issueKey: string;
  projectId: string;
  title: string;
  priority: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  status: 'OPEN' | 'TRIAGED' | 'ASSIGNED' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED';
}
```

---

Back to [[Relay Desk Proposal]].
