// Generic multi-page Markdown specification tree for the Relay Desk demo project

export const relayDeskProposalBaseBody = `# Relay Desk: Multi-Project Client Support & Issue Triage Spec

**Status:** Proposal — Architecture & Product Spec

**Owners:** @Product Team, @Engineering

**Workspace:** [[Home|Demo Workspace]]

---

## Executive Summary

Relay Desk is a multi-project client intake and internal issue triage platform. External users submit reports for enabled workspace projects, while internal reviewers verify submissions, request details, close duplicates, or link confirmed bugs to an internal engineering issue.

**A public submission is not automatically an internal issue.** When a reviewer clicks **Verify**, the system atomically creates an internal issue (or links an existing one) and keeps client-visible replies strictly separated from internal notes.

- **Relay Desk:** Client intake, triage verification, client updates, internal issue lifecycle, and audit history.
- **GitHub:** Repositories, branches, pull requests, and developer workflow.

## Main Workflow

\`\`\`mermaid
flowchart TD
    A[Client submits ticket] --> B[Staff reviews submission]

    B --> C{Review outcome}

    C -->|Request information| D[Client provides additional details]
    D --> B

    C -->|Reject| E[Notify client]

    C -->|Verify| F[Create internal issue]
    C -->|Existing issue| G[Link to existing internal issue]

    F --> H[Assign internal issue]
    G --> H

    H --> I{GitHub integration required?}

    I -->|Yes| J[Create or link GitHub issue]
    I -->|No| K[Internal investigation and resolution]

    J --> L[Development and resolution]

    K --> M[Validate resolution]
    L --> M

    M --> N{Resolution successful?}

    N -->|No| H
    N -->|Yes| O[Resolve issue]

    O --> P[Update client]
\`\`\`

## Key Product Rules

1. One central project registry controls which projects accept public intake.
2. Public submissions and internal issues are stored as separate records.
3. Only authorized staff with project-scoped permissions can verify, reject, or assign tickets.
4. Verification is atomic and idempotent so concurrent clicks never create duplicate issues.
5. Multiple client reports can link to a single internal issue.
6. Client-visible comments stay separate from internal engineering notes.
7. Clients track progress via a signed email link without needing an account.
8. External tracker outages never roll back a verified internal issue.

## Specification Sections

- [[01 — Product Overview & Scope]]
- [[02 — Public Client Portal & Ticket Intake]]
- [[03 — Internal Operations & Ticket Verification]]
- [[04 — Data Model & API Design]]
- [[05 — Architecture, Security & Project Structure]]

## Recommended MVP

1. Role-based staff auth (Admin, Reviewer, Developer) and project registry.
2. Internal issue CRUD: assignment, status, priority, severity, comments, and audit history.
3. Incoming Tickets queue with Verify, Request Information, Reject, and Link Duplicate actions.
4. Public intake for one pilot project with email verification and tracking links.
`;

export const relayDeskSubpages = [
  {
    path: 'notes/Demo Workspace/Projects/Relay Desk/01 — Product Overview & Scope.md',
    title: '01 — Product Overview & Scope',
    body: `# 01 — Product Overview & Scope

Build a unified client support and internal issue triage workspace across multiple products.

## Product Surfaces

- **Public portal:** Project discovery and ticket submission for guests and clients.
- **Client tracking:** Token-scoped view of own submissions and public replies. No client login required.
- **Internal portal:** Triage queue, verification, assignment, issue management, and reporting.
- **Integration layer:** Optional GitHub issue syncing after internal verification.

## Core Operating Principle

\`Client submission → Internal review → Verify / request info / reject / link duplicate → Create or link internal issue → Resolve\`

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
`,
  },
  {
    path: 'notes/Demo Workspace/Projects/Relay Desk/02 — Public Client Portal & Ticket Intake.md',
    title: '02 — Public Client Portal & Ticket Intake',
    body: `# 02 — Public Client Portal & Ticket Intake

## Client Submission Journey

1. Open the public support portal and choose an enabled project.
2. Select a category (\`Bug Report\`, \`Technical Support\`, \`Feature Request\`, or \`Other\`).
3. Provide a clear title, description, contact email, and optional environment details.
4. Receive a public reference (\`PUB-2026-00125\`) and an email verification link.

> [!NOTE]
> Confirmation emails acknowledge receipt only; they never imply a submission has been accepted into engineering triage.

## Example Public API

| Method | Endpoint | Purpose |
| --- | --- | --- |
| \`GET\` | \`/api/v1/public/projects\` | List projects accepting public tickets |
| \`POST\` | \`/api/v1/public/tickets\` | Submit a ticket |
| \`POST\` | \`/api/v1/public/tickets/verify-email\` | Verify reporter email |
| \`GET\` | \`/api/v1/track/:token\` | View own ticket status and replies |
| \`POST\` | \`/api/v1/track/:token/tickets/:id/comments\` | Add a client-visible reply |

---

Back to [[Relay Desk Proposal]].
`,
  },
  {
    path: 'notes/Demo Workspace/Projects/Relay Desk/03 — Internal Operations & Ticket Verification.md',
    title: '03 — Internal Operations & Ticket Verification',
    body: `# 03 — Internal Operations & Ticket Verification

## Review Actions

- **Verify:** Create one internal issue atomically (or link an existing issue) inside a single transaction.
- **Request information:** Move ticket to \`NEED_INFORMATION\` and send a client-visible prompt.
- **Reject:** Record a structured reason and send a polite client notice without exposing internal notes.
- **Link to existing issue:** Attach duplicate client submissions to one canonical engineering issue.

## Priority vs. Severity

| Priority | Meaning | Severity | System Impact |
| --- | --- | --- | --- |
| \`Critical\` | Immediate attention | \`Critical\` | Core system unusable |
| \`High\` | Current sprint target | \`Major\` | Key feature degraded |
| \`Medium\` | Normal schedule | \`Minor\` | Workaround exists |
| \`Low\` | Backlog candidate | \`Trivial\` | Cosmetic polish |

---

Back to [[Relay Desk Proposal]].
`,
  },
  {
    path: 'notes/Demo Workspace/Projects/Relay Desk/04 — Data Model & API Design.md',
    title: '04 — Data Model & API Design',
    body: `# 04 — Data Model & API Design

## Core Relational Entities

\`\`\`text
Organization ──< Client Contacts
Project ──< Public Tickets ──< Ticket Reviews
Public Ticket ──< Ticket Issue Links >── Internal Issue
Internal Issue ──< Issue Comments
Internal Issue ──< Issue History
\`\`\`

## TypeScript Domain Shape

\`\`\`ts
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
\`\`\`

---

Back to [[Relay Desk Proposal]].
`,
  },
  {
    path: 'notes/Demo Workspace/Projects/Relay Desk/05 — Architecture, Security & Project Structure.md',
    title: '05 — Architecture, Security & Project Structure',
    body: `# 05 — Architecture, Security & Project Structure

## Technology Stack

| Layer | Choice | Purpose |
| --- | --- | --- |
| Frontend | TypeScript + React | Public portal, tracking view, and staff triage |
| Backend | Versioned REST API (\`/api/v1\`) | Auth, policies, validation, and job dispatch |
| Storage | PostgreSQL + Private Object Bucket | Relational tickets/issues and signed attachments |
| Background Jobs | Queue worker with retries | Email delivery and external issue sync |

## Security Checklist

- [x] Enforce project-scoped authorization in backend handlers
- [x] Store high-entropy hashed tracking tokens with expiration
- [ ] Validate uploaded file signatures and serve via signed URLs
- [ ] Separate public replies from staff-only internal notes in every DTO

---

Back to [[Relay Desk Proposal]].
`,
  },
];
