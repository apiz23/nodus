---
title: "07 — MVP Roadmap, Testing & Internship Deliverables"
tags:
  - otrack
  - spec
nodus:
  version: 1
  id: 50000001-0000-4000-8000-000000000020
  createdAt: 2026-10-07T09:00:00Z
  updatedAt: 2026-11-30T08:00:00Z
---

# 07 — MVP Roadmap, Testing & Internship Deliverables

Prioritize a working end-to-end client-to-resolution workflow before advanced analytics or complex integrations. The sequence below is a proposed plan and should be re-estimated with the supervisor based on the remaining internship time and access to company systems.

## Phase 1 — Foundation and internal platform

- Confirm requirements, projects, roles, and workflows with supervisor.
- Set up the Laravel API, Next.js frontend, PostgreSQL with Laravel migrations, and environments.
- Implement staff authentication and project-scoped authorization.
- Implement project management.
- Implement internal issue CRUD, assignment, status, priority, severity, comments, and history.

**Exit criteria:** Authorized staff can manage issues within projects and cannot access projects outside their permissions.

## Phase 2 — Public client intake

- Build public project listing and project-specific submission forms.
- Implement guest submission and email verification.
- Generate public ticket references.
- Add rate limiting, anti-spam controls, and private attachments.
- Build email-based tracking links so clients can view their own tickets without an account.

**Exit criteria:** A guest can submit a ticket for an enabled project and securely access only their own submission after verification.

## Phase 3 — Internal verification and client communication

- Build Incoming Tickets queue and ticket detail view.
- Implement Verify, Request Information, Reject, and Link to Existing Issue actions.
- Implement atomic, idempotent conversion to internal issues.
- Separate client-visible replies from internal notes.
- Add email notifications and audit history.

**Exit criteria:** A verified submission creates exactly one internal issue or links to an existing issue; rejected and information-requested submissions do not create an issue prematurely.

## Phase 4 — Development integration

- Configure project-specific GitHub repository connections.
- Create/link GitHub Issues after internal issue creation.
- Add webhook validation, idempotency, and synchronization.
- Link Pull Requests and merge status where feasible.

**Exit criteria:** GitHub failure does not lose internal issues; webhook retries do not create duplicate updates.

## Phase 5 — Reporting and polish

- Add project-level dashboard and operational metrics.
- Improve search, filtering, pagination, and notifications.
- Complete accessibility, responsive UI, and user documentation.
- Conduct security and end-to-end testing.

**Exit criteria:** A supervisor can demonstrate the complete workflow across at least one approved project and representative user roles.

## Phase 6 — AI assist (optional, after MVP)

- Deploy a local open-weight LLM on the company's DGX Spark, served behind an internal OpenAI-compatible API.
- Use cases in priority order: ticket summarization for reviewers, category and priority suggestions, duplicate detection, and draft client replies.
- Call the model from Laravel server-side jobs only, with authentication, prompt and output logging, and rate limits.
- Store AI output as suggestions that staff must accept or edit. No automatic status changes.
- Build a labeled test set from past tickets and measure accuracy before enabling each feature.

**Exit criteria:** Staff can use at least one AI suggestion per ticket with measured accuracy, and client data stays on the company network.

## Strongest MVP (cut-down for the internship)

Build in this order. Each item must work before the next starts.

1. Staff login with three roles (Admin, Reviewer, Developer) and project-scoped access.
2. Project registry with one pilot project.
3. Internal issue CRUD: assignment, status, priority, severity, comments, and history.
4. Incoming Tickets queue for submissions entered by staff.
5. Verify, Reject, Request Information, and Link to Existing actions.
6. Atomic, idempotent conversion of a verified submission into one internal issue.
7. Public intake for the pilot project only: guest submission, email verification, and secure tracking.

Deferred until after the pilot: attachments, client accounts, GitHub integration, notifications beyond confirmation emails, dashboards, and AI features.

## Timeline (Nov 20, 2026 to January 2027)

This assumes the placement ends in early January. Confirm the exact end date with the supervisor.

- **Week 1 (Nov 23 to 29):** Confirm scope and pilot project with the supervisor. Set up the Laravel API, Next.js frontend, PostgreSQL, Laravel migrations, and Docker.
- **Week 2 (Nov 30 to Dec 6):** Staff authentication, roles, and project registry.
- **Week 3 (Dec 7 to 13):** Internal issue CRUD, status transitions, comments, and history.
- **Week 4 (Dec 14 to 20):** Incoming Tickets queue, review actions, and atomic conversion. Add tests for duplicate conversion.
- **Week 5 (Dec 21 to 27):** Public intake for the pilot project, email verification, and tracking links.
- **Week 6 (Dec 28 to Jan 3):** Deploy on the company server, fix bugs, and prepare the demo. Keep buffer for public holidays.
- **Week 7 (Jan 4 to 10):** Buffer, supervisor demo, and report writing.

Build order differs from the phase numbers above: Phase 1, then the internal queue from Phase 3, then public intake from Phase 2.

## Testing strategy

### Functional tests

- Guest submits valid and invalid tickets.
- Disabled project rejects public submissions.
- Email verification and tracking-token expiry/revocation.
- Reviewer verifies, rejects, requests details, or links a duplicate.
- Two reviewers attempt to verify the same submission concurrently.
- Client replies and sees only client-visible information.
- Developer changes internal status and assignment.
- GitHub creation failure and retry.

### Authorization and security tests

- Client cannot access another client's ticket by changing an ID.
- Client cannot read internal notes, staff identities, or private GitHub data.
- Staff cannot access unassigned projects without permission.
- Public API rate limits and payload limits work.
- Attachment type, signature, size, and access checks work.
- Webhook signature validation and duplicate delivery handling work.
- Secrets do not appear in frontend bundles, logs, or API responses.
- CORS and cookie settings allow only the approved frontend origin.

### Quality checks

- Unit tests for Laravel domain services and status transitions (Pest/PHPUnit), and Vitest for frontend logic.
- Integration tests for database transactions and authorization.
- End-to-end tests for public-to-internal workflow.
- Responsive and accessibility checks.
- Backup and restore verification where infrastructure permits.

## Internship report value

The project demonstrates requirements engineering, system architecture, relational database design, API development, authentication and authorization, multi-project access control, workflow automation, third-party integration, testing, deployment, and maintenance.

Possible report title:

**Development of a Multi-Project Client Support and Internal Issue Management Platform with GitHub Integration**

## Risks and dependencies

- Supervisor confirmation of public/client access policy.
- Approved list of company projects and project owners.
- Email provider and private file storage availability.
- GitHub App installation or approved interim credentials.
- Hosting for PHP/Laravel, domain, secrets management, and data-retention requirements.

## Reference products to study

- Linear — issue workflow and GitHub relationships.
- Plane — open-source issue/project management.
- Jira — roles, workflow, automation, and reporting.
- GitHub Issues — labels, assignees, PR relationships.

Study these as design references, not as a requirement to reproduce their full feature sets.

---

Back to [[O'Track Proposal]].
