---
title: "Relay Desk Proposal"
tags:
  - relay-desk
  - spec
nodus:
  version: 1
  id: 50000001-0000-4000-8000-000000000013
  createdAt: 2026-10-07T09:00:00Z
  updatedAt: 2026-11-30T08:00:00Z
---

# Relay Desk: Multi-Project Client Support & Issue Triage Spec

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

```mermaid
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
```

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


## Relay Desk Test Cases
```nodus-view
database: 33333333-3333-4333-8333-333333333333
view: cccccccc-cccc-4ccc-8ccc-ccccccccccc1
height: 220
filter: Project Tag = Relay Desk
```
