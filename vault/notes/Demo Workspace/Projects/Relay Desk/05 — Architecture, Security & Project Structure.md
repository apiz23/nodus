---
title: "05 — Architecture, Security & Project Structure"
tags:
  - relay-desk
  - spec
nodus:
  version: 1
  id: 50000001-0000-4000-8000-000000000018
  createdAt: 2026-10-07T09:00:00Z
  updatedAt: 2026-11-30T08:00:00Z
---

# 05 — Architecture, Security & Project Structure

## Technology Stack

| Layer | Choice | Purpose |
| --- | --- | --- |
| Frontend | TypeScript + React | Public portal, tracking view, and staff triage |
| Backend | Versioned REST API (`/api/v1`) | Auth, policies, validation, and job dispatch |
| Storage | PostgreSQL + Private Object Bucket | Relational tickets/issues and signed attachments |
| Background Jobs | Queue worker with retries | Email delivery and external issue sync |

## Security Checklist

- [x] Enforce project-scoped authorization in backend handlers
- [x] Store high-entropy hashed tracking tokens with expiration
- [ ] Validate uploaded file signatures and serve via signed URLs
- [ ] Separate public replies from staff-only internal notes in every DTO

---

Back to [[Relay Desk Proposal]].
