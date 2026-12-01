---
title: "05 — Architecture, Security & Project Structure"
tags:
  - otrack
  - spec
nodus:
  version: 1
  id: 50000001-0000-4000-8000-000000000018
  createdAt: 2026-10-07T09:00:00Z
  updatedAt: 2026-11-30T08:00:00Z
---

# 05 — Architecture, Security & Project Structure

Use a modular full-stack application with clear boundaries between public intake, client access, internal operations, and provider integrations.

## Technology stack

| Layer | Recommendation |
| --- | --- |
| Web frontend | Next.js (App Router), TypeScript, Tailwind CSS, shadcn/ui |
| Backend | Laravel (PHP) versioned REST API under /api/v1, with Policies, Form Requests, and API Resources |
| Database | PostgreSQL 18 (company database), accessed through Eloquent ORM and Laravel migrations |
| Validation | Laravel Form Requests for authoritative server-side validation. Zod on the frontend for form UX only. |
| GitHub | GitHub API through Laravel HTTP client or a PHP GitHub client, GitHub App long-term |
| Email | Transactional email provider selected by company |
| File storage | Private object storage with short-lived signed access through Laravel Filesystem. MinIO locally; company S3-compatible service in production. |
| Testing | Pest/PHPUnit (backend), Vitest (frontend), authorization tests, and Playwright end-to-end tests |

## Logical architecture

```jsx
Public Client Portal       Internal Staff Portal
        |                           |
        +-------------+-------------+
                      |
              Next.js frontend (Server Components / Server Actions)
                      |
               Laravel REST API (/api/v1)
                      |
       +--------------+----------------+
       |              |                |
   Public Intake  Client Access   Internal Operations
       |              |                |
       +--------------+----------------+
                      |
       +--------------+----------------------+
       |              |            |         |
    PostgreSQL    Private Files  Email    Integration Jobs
                                            |
                                      GitHub API/Webhooks
                                            |
                                       GitHub Repositories
```

The public portal and internal portal may share a frontend application, but must have distinct route groups, layouts, session handling, and authorization policies.

## Project structure

The MVP is one repository with two applications: a Next.js frontend and a Laravel API backend. The folder layout is described on page 08.

## Security baseline

### Public intake

- Rate limit by IP, email, and relevant abuse signals.
- CAPTCHA or equivalent anti-automation protection where appropriate.
- Enforce request and upload size limits.
- Validate and normalize input on the backend.
- Use CSRF protection where cookie-based sessions require it.
- Apply secure headers and safe error responses.
- Avoid exposing whether a particular private client account or ticket exists.

### Authentication and authorization

- Use secure session management and appropriate MFA for privileged staff where available.
- Enforce role-based and project-scoped permissions.
- Verify the client's email address before issuing a tracking link.
- Prevent IDOR and cross-organization data access.
- Protect privileged endpoints and administrative settings.
- Re-check authorization for every attachment and comment request.

### Files and secrets

- Store uploads privately.
- Validate extension, MIME type, and file signature.
- Generate storage keys server-side.
- Scan files where possible.
- Use short-lived signed URLs after authorization.
- Keep GitHub tokens and database credentials server-side.
- Encrypt integration credentials at rest using managed secrets/KMS or a properly managed encryption key.
- Never commit secrets to the repository or expose them in API responses.

### Audit and privacy

- Record verification, rejection, assignment, status changes, access-sensitive actions, and integration events.
- Separate public conversations from internal notes.
- Collect only personal data needed for support.
- Define retention, deletion, and access procedures with the company.
- Ensure logs do not contain passwords, tokens, or unnecessary personal data.

## Operational reliability

- Use Laravel queued jobs and the scheduler for email, GitHub operations, and attachment scanning.
- Retry transient provider failures with bounded backoff.
- Use idempotency keys for conversion and webhook processing.
- Add structured logs, health checks, and error monitoring.
- Ensure provider outages do not prevent saving a valid internal issue.
- Back up the database and test restoration.

## Non-goals for the first release

- Replacing GitHub.
- Full Jira/Linear feature parity.
- Public visibility of internal developer workflow.
- Complex recommendation or AI features.
- Full two-way synchronization with every external service.
- Employee performance scoring.

---

Back to [[O'Track Proposal]].
