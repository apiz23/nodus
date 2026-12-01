---
title: "04 — Data Model & API Design"
tags:
  - otrack
  - spec
nodus:
  version: 1
  id: 50000001-0000-4000-8000-000000000017
  createdAt: 2026-10-07T09:00:00Z
  updatedAt: 2026-11-30T08:00:00Z
---

# 04 — Data Model & API Design

Use the company's PostgreSQL database, accessed through Laravel Eloquent and migrations, as the authoritative store for project, client, intake, issue, communication, and audit data.

Keep the original public submission separate from the official internal issue. A submission may create one issue, link to an existing issue, or remain unconverted while awaiting information.

## Proposed core tables

| Table | Responsibility |
| --- | --- |
| `users` | Internal authenticated users |
| `organizations` | Client organizations |
| `client_contacts` | External client email contacts used for tracking links and notifications. No login. |
| `projects` | Company-wide project registry and public intake settings |
| `project_members` | Internal user membership and project roles |
| `project_clients` | Client organization access to selected projects |
| `public_tickets` | Original external submissions and intake status |
| `ticket_reviews` | Review decisions, reviewer, timestamps, and reasons |
| `issues` | Official internal issue records |
| `ticket_issue_links` | Links public submissions to internal issues, including duplicates/related reports |
| `ticket_comments` | Client-visible conversation |
| `issue_comments` | Internal issue discussion and notes |
| `ticket_attachments` | Private evidence metadata and storage references |
| `issue_history` | Internal lifecycle and field-change history |
| `notifications` | Notification/outbox records and delivery status |
| `email_verifications` | Hashed, expiring email challenges/tokens |
| `github_integrations` | Project-specific GitHub connection configuration |
| `github_issues` | Mapping to external GitHub Issues |
| `github_events` | Webhook receipt, idempotency, and processing state |

## Key relationships

```
Organization ──< Client Contacts
Organization ──< Project Clients >── Project
Project ──< Public Tickets
Public Ticket ──< Ticket Reviews
Public Ticket ──< Ticket Issue Links >── Internal Issue
Internal Issue ──< Issue Comments
Internal Issue ──< Issue History
Internal Issue ──< GitHub Issue Mapping
```

A ticket-to-issue link table is preferable to a single `public_ticket_id` column on issues because multiple client submissions can map to one internal issue. Define uniqueness and link-type constraints to prevent accidental duplicate relationships.

## Example TypeScript domain shape

Illustrative only. These TypeScript types are what the Next.js frontend consumes; generate them from the Laravel OpenAPI contract rather than writing them by hand.

```tsx
type PublicTicketStatus =
  | "SUBMITTED"
  | "UNDER_REVIEW"
  | "NEED_INFORMATION"
  | "VERIFIED"
  | "REJECTED";

// Duplicate and related links are stored in ticket_issue_links, not in status.

interface PublicTicket {
  id: string;
  reference: string;
  projectId: string;
  organizationId: string | null;
  reporterContactId: string | null;
  reporterEmail: string;
  title: string;
  description: string;
  category: string;
  status: PublicTicketStatus;
  emailVerifiedAt: string | null;
  createdAt: string;
}

interface InternalIssue {
  id: string;
  issueKey: string;
  projectId: string;
  title: string;
  description: string;
  type: "BUG" | "FEATURE" | "IMPROVEMENT" | "TASK" | "TECHNICAL_DEBT";
  priority: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
  severity: "CRITICAL" | "MAJOR" | "MINOR" | "TRIVIAL" | null;
  status: "OPEN" | "TRIAGED" | "ASSIGNED" | "IN_PROGRESS" | "RESOLVED" | "CLOSED" | "REOPENED";
  assigneeId: string | null;
}
```

## API boundary proposal

Use explicit API boundaries:

- `/api/v1/public/*`: unauthenticated, rate-limited intake and public metadata.
- `/api/v1/track/*`: tracking-link access to a client's own tickets. No client account or login is required.
- `/api/v1/internal/*`: authenticated staff operations with role and project authorization.
- `/api/v1/webhooks/*`: signed provider callbacks such as GitHub webhooks.

Proposed internal routes:

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/api/v1/internal/tickets` | Review queue |
| GET | `/api/v1/internal/tickets/:id` | Review submission |
| POST | `/api/v1/internal/tickets/:id/verify` | Verify and convert |
| POST | `/api/v1/internal/tickets/:id/request-information` | Ask client for details |
| POST | `/api/v1/internal/tickets/:id/reject` | Reject with reason |
| POST | `/api/v1/internal/tickets/:id/link-issue` | Link to existing issue |
| GET | `/api/v1/internal/issues` | List authorized issues |
| GET | `/api/v1/internal/issues/:id` | Read issue |
| PATCH | `/api/v1/internal/issues/:id` | Update issue fields |
| POST | `/api/v1/internal/issues/:id/assign` | Assign issue |
| POST | `/api/v1/internal/issues/:id/comments` | Add internal note/comment |
| POST | `/api/v1/internal/issues/:id/github` | Create/link GitHub Issue |

## Authorization and data isolation

- Enforce authorization in backend services/guards, not only by hiding UI controls.
- Scope all internal queries to projects the actor can access.
- Scope tracking-link queries to the verified email contact that owns each ticket.
- Prevent insecure direct object reference (IDOR) by checking ownership/authorization for every ticket, comment, attachment, and download.
- Enforce authorization in the application layer (Laravel Policies and middleware). Laravel connects with a server-side database role, so row-level security is not relied on. Database credentials must remain in the Laravel environment only.
- Use explicit API Resources for public/client responses; never serialize internal Eloquent models directly.

## Transaction and reliability requirements

- Verification/conversion must be atomic and idempotent.
- Use database constraints and conditional state transitions to prevent double conversion under concurrent requests.
- Use an outbox/job pattern for email and GitHub actions after database commit.
- Record retry state and provider errors without losing the internal issue.
- Make webhook processing idempotent using provider delivery IDs.
- Use pagination and bounded filters on list endpoints.

## Naming note

The exact table/column names are proposals. Final schema should be normalized, migration-managed, and reviewed against the actual authorization model before implementation.

---

Back to [[O'Track Proposal]].
