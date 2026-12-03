---
title: "02 — Public Client Portal & Ticket Intake"
tags:
  - relay-desk
  - spec
nodus:
  version: 1
  id: 50000001-0000-4000-8000-000000000015
  createdAt: 2026-10-07T09:00:00Z
  updatedAt: 2026-11-30T08:00:00Z
---

# 02 — Public Client Portal & Ticket Intake

## Client Submission Journey

1. Open the public support portal and choose an enabled project.
2. Select a category (`Bug Report`, `Technical Support`, `Feature Request`, or `Other`).
3. Provide a clear title, description, contact email, and optional environment details.
4. Receive a public reference (`PUB-2026-00125`) and an email verification link.

> [!NOTE]
> Confirmation emails acknowledge receipt only; they never imply a submission has been accepted into engineering triage.

## Example Public API

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/v1/public/projects` | List projects accepting public tickets |
| `POST` | `/api/v1/public/tickets` | Submit a ticket |
| `POST` | `/api/v1/public/tickets/verify-email` | Verify reporter email |
| `GET` | `/api/v1/track/:token` | View own ticket status and replies |
| `POST` | `/api/v1/track/:token/tickets/:id/comments` | Add a client-visible reply |

---

Back to [[Relay Desk Proposal]].
