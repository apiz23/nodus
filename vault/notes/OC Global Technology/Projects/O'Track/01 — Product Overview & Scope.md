---
title: "01 — Product Overview & Scope"
tags:
  - otrack
  - spec
nodus:
  version: 1
  id: 50000001-0000-4000-8000-000000000014
  createdAt: 2026-10-07T09:00:00Z
  updatedAt: 2026-11-30T08:00:00Z
---

# 01 — Product Overview & Scope

Build a company-wide issue and support management platform for OC Global Technology (OCGT). It serves external clients across multiple company projects while giving internal teams one place to review submissions, manage verified issues, coordinate QA and development, and connect work to GitHub.

**Positioning:** A multi-project client support and internal issue management platform that complements the team's GitHub workflow.

## Product surfaces

- **Public portal:** Project discovery and ticket submission for clients or guests.
- **Client tracking:** Email-based access to a client's own submissions, replies, and status updates. No account required.
- **Internal portal:** Project administration, ticket review, verification, assignment, issue management, and reporting.
- **Integration layer:** GitHub for developer work.

## Core operating principle

A public submission is not automatically an official internal issue.

`Client submission → Internal review → Verify / request information / reject / link as duplicate → Create or link internal issue → Assign and resolve`

Only an authorized internal reviewer can verify and convert a public submission into an internal issue. GitHub issue creation is a separate integration action after the internal issue is safely saved.

## Intended users

| User | Main capability |
| --- | --- |
| Guest | Submit a public ticket without a full account |
| Client | Submit a ticket by email, then view own tickets and track progress through an emailed tracking link |
| Support Agent | Review submissions, request details, verify, reject, and communicate |
| QA Tester | Reproduce issues, attach test evidence, validate fixes |
| Developer | Work on assigned internal issues |
| Project Manager | Manage project workflow, team assignment, and project-level reporting |
| Super Admin | Manage company-wide configuration, users, projects, and permissions |

Roles are proposals. Final role names and permissions should be confirmed with the supervisor.

## Multi-project model

Use one central `projects` registry rather than separate ticketing applications for each product. Each project can configure:

- Name, slug, description, logo, and lifecycle status.
- Whether public ticket submission is enabled.
- Public categories and required submission fields.
- Assigned support/QA/development teams.
- Client or organization access rules.
- Optional GitHub repository integration.
- Project-specific notification settings.

## Product boundaries

- **This platform:** Intake, verification, client communication, internal issue lifecycle, ownership, audit history, and cross-project visibility.
- **GitHub:** Repositories, branches, commits, pull requests, code review, and merge workflow.

## MVP outcome

- A client can submit a ticket for an enabled project.
- An authorised internal reviewer can verify it.
- The system creates one internal issue or links it to an existing issue.
- A team member can resolve the issue.
- The client receives appropriate updates without seeing internal-only information.

## Decisions still requiring supervisor confirmation

- Which company projects are in the first release?
- Is email verification mandatory before ticket tracking?
- Which internal roles may verify submissions?
- Which ticket categories and status transitions are required?
- Is GitHub integration required in the first demo or a later phase?
- Who owns client support and response-time expectations?

**Status:** Proposal — draft for supervisor review.

---

Back to [[O'Track Proposal]].
