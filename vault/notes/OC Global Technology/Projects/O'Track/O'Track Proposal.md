---
title: "O'Track Proposal"
tags:
  - otrack
  - spec
nodus:
  version: 1
  id: 50000001-0000-4000-8000-000000000013
  createdAt: 2026-10-07T09:00:00Z
  updatedAt: 2026-11-30T08:00:00Z
---

# O’Track: A Multi-Project Client Support and Internal Issue Management Platform

**Status:** Proposal — Draft for Internship Project

**Author:** @Muhammad Hafizuddin, @Syahirah 

**Company:** [[Home|OC Global Technology]] 

---

## Executive Summary

A multi-project client support and internal issue management platform for OC Global Technology. External clients can submit issues for enabled company projects. Authorized internal staff review each submission and decide whether to verify it, request more information, reject it, or link it to an existing issue.

**A public submission is not automatically an internal issue.** When an authorized reviewer clicks Verify, the system creates an official internal issue and links it to the original submission. GitHub issue creation happens afterward as a separate integration step.

The platform complements existing tools:

- **This platform:** Client intake, verification, client communication, internal issue lifecycle, assignment, audit history, and reporting.
- **GitHub:** Repository and developer workflow.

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

1. The company has one central project registry; public intake can be enabled per project.
2. Public submissions and internal issues are separate records.
3. Only authorized staff with project-scoped permission can verify, reject, or assign submissions.
4. Verification creates one internal issue or links to an existing issue; repeated clicks must not create duplicates.
5. Multiple client submissions may link to one internal issue when they report the same defect.
6. Client-visible replies must be separate from staff-only internal notes.
7. Clients access their own tickets through a tracking link sent to their verified email. No client account is required.
8. GitHub failure must never lose or roll back a successfully created internal issue.
9. This platform focuses on client intake and the internal issue lifecycle.

## Proposal Sections

The detailed proposal is split into focused sub-pages so the main page stays short.

- [[01 — Product Overview & Scope]]

- [[02 — Public Client Portal & Ticket Intake]]

- [[03 — Internal Operations & Ticket Verification]]

- [[04 — Data Model & API Design]]

- [[05 — Architecture, Security & Project Structure]]

- [[06 — GitHub Integration & Current QA Workflow]]

- [[07 — MVP Roadmap, Testing & Internship Deliverables]]

- [[08 — Technology Stack & Technical Architecture]]

## Recommended MVP

Build an internal-first pilot for one approved project, then add public intake:

- Staff authentication with three roles: Admin, Reviewer, and Developer.
- Project registry with one pilot project.
- Internal issue management: create, assign, status, priority, severity, comments, and audit history.
- Incoming Tickets queue for submissions entered by staff from email or other channels.
- Verify, Reject, Request Information, and Link to Existing actions, with atomic conversion to one internal issue.
- Public intake for the pilot project only: guest submission, email verification, and secure tracking.

Attachments, client accounts, GitHub integration, notifications beyond confirmation emails, dashboards, and AI features are deferred until after the pilot. See page 07 for the timeline.

## O'Track Test Cases
```nodus-view
database: 33333333-3333-4333-8333-333333333333
view: cccccccc-cccc-4ccc-8ccc-ccccccccccc1
height: 220
filter: Project Tag = O'Track
```
