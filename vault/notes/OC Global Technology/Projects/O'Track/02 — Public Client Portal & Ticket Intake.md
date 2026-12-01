---
title: "02 — Public Client Portal & Ticket Intake"
tags:
  - otrack
  - spec
nodus:
  version: 1
  id: 50000001-0000-4000-8000-000000000015
  createdAt: 2026-10-07T09:00:00Z
  updatedAt: 2026-11-30T08:00:00Z
---

# 02 — Public Client Portal & Ticket Intake

## Client submission journey

1. Client opens the company support portal.
2. Selects an enabled project.
3. Selects a category, such as Bug Report, Technical Support, Feature Request, or Other.
4. Enters a title, description, contact name, and email.
5. Adds relevant environment/device details where applicable.
6. Uploads screenshots, short recordings, or other permitted evidence.
7. Accepts the privacy notice and submits.
8. The system validates the request, applies anti-abuse controls, stores the submission, and generates a public reference such as `PUB-2026-00125`.
9. The client receives a confirmation email explaining that the report is awaiting review.

The confirmation must not imply that the report has already been accepted as an internal development issue.

## Guest access (no account required)

Clients never need to create an account. A submission is tied to the reporter's email address, and the reporter receives a tracking link by email after verifying that address.

- **Guest or client:** Submits a ticket with a name and email address. Views their own tickets only through the tracking link sent to that verified email. Does not receive access to internal pages or other submissions.
- **Internal user:** Uses company authentication and role/project permissions.

> 💡 A client account dashboard is out of scope.

Use single-purpose, high-entropy, expiring verification/tracking tokens. Store token hashes rather than raw tokens; support expiry, revocation, and safe re-issue. Do not treat a guessable ticket number as authorization.

## Public ticket fields

Required baseline:

- Project
- Category
- Title
- Description
- Contact name
- Contact email
- Privacy acknowledgement

Optional or project-configurable:

- Environment (production, staging, development)
- App/platform and version
- Browser/device/OS
- Steps to reproduce
- Expected result
- Actual result
- Impact and urgency description
- Attachments

Do not expose internal priority, severity decisions, assignee, GitHub repository, internal notes, or staff-only metadata on the public form.

## Client tracking and communication

Clients should be able to:

- See their own ticket reference and client-visible status.
- Read public replies from support.
- Add further information through the tracking link.
- Receive email notifications when more information is requested or a client-visible status changes.
- Confirm whether an issue is resolved, if the business process requires it.

Client-facing status labels should be simpler than internal workflow statuses. Example: `Received`, `Under Review`, `Waiting for Your Information`, `In Progress`, `Resolved`, and `Closed`.

## Public ticket lifecycle

`SUBMITTED → UNDER_REVIEW`

Possible review outcomes:

- `NEED_INFORMATION`: ask the client for more details; retain the submission in the review queue.
- `VERIFIED`: approve and create or link an internal issue. Whether a new issue was created or an existing one was linked is recorded in `ticket_issue_links`.
- `REJECTED`: close the intake with a recorded reason and appropriate client message.

A verified public ticket remains as the original client submission. Do not overwrite it with the internal issue record.

![O'Track review flow](assets/otrack-review-flow.png)

## Privacy and visibility

- Client-visible replies and internal notes must be separate.
- Public API responses must use explicit response DTOs/allowlists.
- Never return internal comments, assignee details, internal severity/priority rationale, GitHub credentials, private repository data, or staff-only history to clients.
- A client may access only tickets tied to their verified email address, through a tracking link.
- Project listing should reveal only projects explicitly enabled for public intake and only approved public metadata.

## Abuse and upload protection

- Apply per-IP and per-email rate limits, request-size limits, and anti-automation controls such as CAPTCHA when appropriate.
- Validate file extension, MIME type, and file signature; enforce size/count limits; generate server-side filenames.
- Store evidence in private object storage and issue short-lived authorized download links.
- Scan uploads where available; reject executable or unsupported content.
- Avoid exposing uploaded evidence through guessable public URLs.
- Record consent and only collect personal information required to handle the report.

## Example public API

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/api/v1/public/projects` | List projects accepting public tickets |
| GET | `/api/v1/public/projects/:slug` | Read approved public project details |
| POST | `/api/v1/public/tickets` | Submit a ticket |
| POST | `/api/v1/public/tickets/verify-email` | Verify email challenge |
| POST | `/api/v1/public/tickets/track` | Request secure tracking access |
| GET | `/api/v1/track/:token` | List own tickets |
| GET | `/api/v1/track/:token/tickets/:id` | Read own ticket |
| POST | `/api/v1/track/:token/tickets/:id/comments` | Add a client-visible reply |

These are proposed route names, not implemented endpoints. Tracking routes use a tracking token sent by email, not a client account.

---

Back to [[O'Track Proposal]].
