---
title: "03 — Internal Operations & Ticket Verification"
tags:
  - otrack
  - spec
nodus:
  version: 1
  id: 50000001-0000-4000-8000-000000000016
  createdAt: 2026-10-07T09:00:00Z
  updatedAt: 2026-11-30T08:00:00Z
---

# 03 — Internal Operations & Ticket Verification

Give authorized OCGT staff a controlled workflow for reviewing public submissions and managing official internal issues.

## Incoming Tickets queue

The internal portal should provide an **Incoming Tickets** queue with filters for project, category, submission date, review status, and assigned reviewer.

Each submission detail view should show:

- Original title and description.
- Project and category.
- Reporter contact details and verification state.
- Environment, device, and reproduction details.
- Attachments/evidence.
- Submission time and public reference.
- Similar or potentially duplicate submissions.
- Review history and prior actions.

![Public ticket lifecycle](assets/public-ticket-lifecycle.png)

Shows how a public submission moves from the client through the Incoming Tickets queue to staff review, then splits into Verify, Request information, Reject, or Link to existing. Only Verify creates an internal issue.

## Review actions

### 1. Verify

An authorized reviewer confirms that the submission is valid, sufficiently actionable, and belongs to the selected project.

Before confirmation, the reviewer should be able to set or confirm:

- Internal issue type.
- Priority and severity.
- Environment and reproduction details.
- Owning project/team.
- Initial assignee or triage queue.
- Whether the report duplicates or relates to an existing issue.

On confirmation, the system creates an internal issue and links it to the original public ticket. The conversion must be atomic and idempotent: repeated clicks or retried requests must not create duplicate internal issues.

### 2. Request information

The reviewer asks the client for missing details. The public ticket moves to `NEED_INFORMATION`; a client-visible message and notification are sent. The submission remains in the intake workflow and is not converted yet.

### 3. Reject

The reviewer records a structured reason and a suitable client-facing explanation. Rejection must be auditable. Examples include spam, unsupported project, insufficient relevance, or out-of-scope request. Do not expose internal-only rationale to the client.

### 4. Link to existing issue

If the problem is already tracked, link the public submission to the existing internal issue instead of creating another. Preserve each reporter's separate communication and visibility permissions.

## Verification permissions

Recommended policy:

- Support Agent: review, request information, verify, reject, and link duplicates within assigned projects if granted permission.
- Project Manager: oversee and verify within managed projects.
- QA Tester: provide technical review or verify when explicitly granted the permission.
- Developer: may review/verify technical reports only if project policy grants it; otherwise work on issues after triage.
- Super Admin: company-wide override and configuration.

Use explicit permissions such as `ticket.review`, `ticket.verify`, `ticket.reject`, `ticket.assign`, and project-scoped access. Do not assume every administrator or developer should automatically access every project.

![Verify conversion flow](assets/verify-conversion-flow.png)

Shows the steps inside one database transaction (lock and check, create the issue and link, commit). After commit, email and GitHub jobs run separately with retries, so a GitHub failure does not undo the verified issue.

## Conversion behavior

When Verify is confirmed:

1. Authenticate the internal actor and authorize the action for the project.
2. Lock or conditionally update the submission so concurrent reviewers cannot convert it twice.
3. Validate its current state and required fields.
4. Create the internal issue with a stable internal identifier.
5. Link the public ticket to that issue.
6. Record reviewer, timestamp, decision, and relevant changes.
7. Commit the database transaction.
8. Enqueue notifications and optional GitHub integration after commit.

If GitHub is unavailable, the internal issue must still be created successfully. GitHub creation should be retried independently and must not roll back the verified issue.

## Internal issue lifecycle

Suggested internal workflow:

`OPEN → TRIAGED → ASSIGNED → IN_PROGRESS → RESOLVED → CLOSED`

A `REOPENED` transition can return an issue to active work when the problem persists after a fix. Keep transitions configurable and validate them on the backend.

![Ticket verification screenshot](assets/ticket-verification-screenshot.png)

Shows the internal issue workflow from OPEN through TRIAGED, ASSIGNED and IN_PROGRESS, PENDING_QA to RESOLVED and CLOSED. A reopened issue returns to IN_PROGRESS when the problem persists after a fix.

## Priority and severity

Keep these concepts separate:

- **Priority:** How urgently the team should work on the issue — Critical, High, Medium, Low.

| Level | Description |
| --- | --- |
| `Critical` | Requires immediate attention. |
| `High` | Should be addressed as soon as possible. |
| `Medium` | Should be addressed within the normal development schedule. |
| `Low` | Can be postponed without significant consequences. |
- **Severity:** How seriously the issue affects users or system behavior — Critical, Major, Minor, Trivial.

| Level | Description |
| --- | --- |
| `Critical` | System is unusable, or a critical function fails completely. |
| `Major` | Significant functionality is affected or unavailable. |
| `Minor` | Limited functionality is affected, but the system remains usable. |
| `Trivial` | Cosmetic or visual issue with negligible functional impact. |

The public reporter may describe impact, but internal staff determine the official priority and severity during triage.

## Duplicate reports

Multiple public tickets may refer to one internal issue. Example: five clients report the same login defect. Create one internal issue and link all five public tickets to it. Each client retains their own ticket reference and sees only their own permitted conversation.

## Comments and audit trail

Keep separate streams:

- Client-visible conversation: messages safe to show to the submitting client.
- Internal notes: staff-only discussion and triage context.
- Issue activity: assignment, status, priority, severity, verification, and integration events.

Record actor, action, timestamp, entity, and relevant before/after values for important changes. Do not edit or erase audit history through ordinary user actions.

## Admin dashboard

Useful initial metrics:

- New submissions awaiting review.
- Tickets needing client information.
- Verified issues by project and status.
- Rejected and duplicate submissions.
- Unassigned and overdue work.
- Resolution time and reopen rate.

---

Back to [[O'Track Proposal]].
