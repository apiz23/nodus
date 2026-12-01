---
title: "08 — Technology Stack & Technical Architecture"
tags:
  - otrack
  - spec
nodus:
  version: 1
  id: 50000001-0000-4000-8000-000000000021
  createdAt: 2026-10-07T09:00:00Z
  updatedAt: 2026-11-30T08:00:00Z
---

# 08 — Technology Stack & Technical Architecture

## 1. Technology Direction

The recommended implementation for the OTrack MVP is a **decoupled two-part system**: a **Next.js (App Router) frontend** written in TypeScript, and a **Laravel backend** that exposes a versioned JSON REST API (`/api/v1/...`).

Next.js serves the public portal, client tracking pages, and staff dashboard. Laravel owns all business rules, authentication, authorization, data access, background jobs, file handling, and the GitHub integration. The browser never talks to the database, and Next.js contains no privileged business logic.

A separate NestJS service is not used. Laravel is the single backend. The codebase should use a modular architecture so that workers can be scaled independently later if operational needs justify it.

This is a proposed stack and remains subject to company infrastructure, security, hosting, and technology-policy approval.

## 2. Recommended Technology Stack

| Layer | Recommendation | Purpose |
| --- | --- | --- |
| Frontend language | TypeScript | Type-safe UI code |
| Frontend framework | Next.js (App Router) | Public portal, client tracking pages, and staff dashboard |
| UI | Tailwind CSS + shadcn/ui | Consistent, accessible interface components |
| Frontend data access | Server Components and Server Actions calling the Laravel API | Fetch and mutate data through the API only |
| Frontend validation | Zod (client-side form UX only) | Early feedback. Laravel remains the authority. |
| Backend language and framework | PHP 8.3+ with Laravel (current stable release) | API, domain logic, auth, queues, scheduling |
| API style | REST, JSON, versioned under `/api/v1`, Laravel API Resources for response shape | Explicit public/client/internal boundaries |
| Backend validation | Laravel Form Requests | Validate all untrusted input at the API boundary |
| Database | PostgreSQL 18 (same major version locally and on the company server) | Relational storage for users, projects, tickets, issues, and audit records |
| ORM and migrations | Eloquent ORM and Laravel migrations | Models, relationships, transactions, schema versioning |
| Authentication | Laravel Sanctum for staff sessions (cookie-based SPA auth when both apps share a parent domain). Company SSO/OIDC through Laravel Socialite where available. | Staff authentication and session management |
| Client tracking access | Signed, expiring, hashed tracking tokens sent to the verified email | Account-less client access |
| Authorization | Laravel Policies and Gates with role- and project-scoped checks | Enforce access boundaries for clients and staff |
| File storage | Private S3-compatible disk through Laravel Filesystem: MinIO in local development, company-approved S3-compatible service in production | Secure attachment storage with temporary signed URLs |
| Background processing | Laravel Queues (database driver first, Redis later if needed), Laravel Scheduler, and an outbox table | Reliable email and GitHub integration jobs |
| External integration | GitHub App and webhooks, through Laravel HTTP client or a PHP GitHub client | Optional developer workflow integration |
| API contract and types | OpenAPI generated from Laravel (e.g. Scramble), TypeScript types generated with openapi-typescript | Keep frontend types in sync with the API |
| Testing | Backend: Pest (or PHPUnit). Frontend: Vitest. End-to-end: Playwright. | Unit, feature, authorization, and end-to-end tests |
| Runtime and deployment | Next.js on Cloudflare (Workers via OpenNext) or Docker. Laravel on the company server in Docker (Nginx + PHP-FPM or FrankenPHP), with PostgreSQL on the company server or approved database. Cloudflare provides DNS, SSL, and Access in front of both. Deployment subject to company approval. | Hosting and edge protection |
| CI/CD | GitHub Actions, subject to repository policy | Automated checks and deployment workflow |
| Package managers | pnpm (frontend), Composer (backend) | Dependency management |

## 3. High-Level Architecture

```
Public / Client / Internal Users
              |
              v
   Next.js App Router (frontend)
   - Public portal
   - Client tracking pages
   - Staff dashboard
              |
        HTTPS, JSON (/api/v1)
              |
              v
   Laravel API (backend)
   - Routes and controllers
   - Form Requests (validation)
   - Authentication (Sanctum / SSO)
   - Policies (authorization)
   - Domain services
   - Integration adapters
              |
              v
   Eloquent ORM
              |
              v
          PostgreSQL
              |
              +---- Private object storage
              |
              +---- Queue worker / scheduler (outbox)
                         |
                         +---- Email provider
                         +---- GitHub API / webhooks
```

Keep domain logic in Laravel service classes rather than controllers or Next.js components. The browser must never receive database credentials, and Next.js must never implement permission rules that Laravel does not also enforce.

## 4. Suggested Project Structure

A single repository with two applications:

```
otrack/
├── frontend/                        # Next.js (App Router) + TypeScript
│   ├── src/
│   │   ├── app/
│   │   │   ├── (public)/
│   │   │   ├── (client)/            # tracking-link pages
│   │   │   └── (internal)/          # staff dashboard
│   │   ├── components/
│   │   ├── features/
│   │   │   ├── projects/
│   │   │   ├── tickets/
│   │   │   ├── issue-management/
│   │   │   ├── verification/
│   │   │   ├── comments/
│   │   │   └── github-integration/
│   │   ├── actions/                 # Server Actions calling the API
│   │   ├── lib/
│   │   │   ├── api-client.ts        # fetch wrapper (base URL, cookies, errors)
│   │   │   └── auth.ts
│   │   ├── middleware.ts            # route protection
│   │   └── types/                   # generated API types
│   ├── package.json
│   └── pnpm-lock.yaml
├── backend/                         # Laravel API
│   ├── app/
│   │   ├── Http/
│   │   │   ├── Controllers/Api/V1/
│   │   │   │   ├── Public/
│   │   │   │   ├── Track/
│   │   │   │   ├── Internal/
│   │   │   │   └── Webhooks/
│   │   │   ├── Requests/
│   │   │   ├── Resources/
│   │   │   └── Middleware/
│   │   ├── Models/
│   │   ├── Policies/
│   │   ├── Services/                # ticket verification, issue creation, GitHub
│   │   ├── Jobs/
│   │   ├── Notifications/
│   │   └── Enums/
│   ├── database/                    # migrations, factories, seeders
│   ├── routes/api.php
│   ├── config/                      # cors, sanctum, filesystems, queue
│   ├── tests/                       # Feature and Unit
│   └── composer.json
├── infrastructure/
├── docker-compose.yml               # PostgreSQL 18, MinIO, mail catcher
└── README.md
```

The exact boundaries can be refined during implementation. Keep database access and domain operations in Laravel only, and avoid duplicating business rules between the frontend, controllers, and services.

## 5. Backend Design Rules

- Use Laravel controllers only for HTTP concerns. Put business rules in reusable service classes.
- Expose explicit API groups: `/api/v1/public/*`, `/api/v1/track/*`, `/api/v1/internal/*`, and `/api/v1/webhooks/*`.
- Validate all external and user-provided input with Form Requests. Zod in Next.js is for user experience only.
- Enforce authentication and authorization on every protected endpoint with middleware and Policies. Hiding a button or page is not authorization.
- Apply project-scoped permissions and ensure clients can access only their own tickets or explicitly shared organization tickets.
- Return explicit API Resources. Never serialize Eloquent models directly to public or client responses.
- Keep client-visible replies separate from internal staff notes.
- Use database transactions and constraints for operations that must remain consistent.
- Make ticket verification and internal issue creation atomic and idempotent to prevent duplicate issues.
- Store attachments in a private disk. Validate file type and size, and authorize every download through short-lived signed URLs.
- Keep secrets and privileged credentials in the Laravel environment only. Apply secure sessions, CSRF protection for cookie auth, rate limiting, logging, and audit controls as appropriate to the deployment model.
- Configure CORS and Sanctum stateful domains explicitly. Prefer serving the frontend and API under the same parent domain (for example `app.example.com` and `api.example.com`).

## 6. Reliable Background Processing and GitHub Integration

GitHub issue creation and email delivery should not run as critical parts of the database transaction that verifies a ticket.

When an internal issue is created, record the required integration event in an outbox table in the same database transaction. A Laravel queue worker (or a scheduled command) processes pending events, retries transient failures with backoff, and records delivery status. This ensures a GitHub outage does not undo or lose the internal issue.

Start with the database queue driver and a supervised `queue:work` process in Docker on the company server. Add Redis only when queue volume, scheduling, concurrency, or retry requirements justify the additional infrastructure.

GitHub webhooks are received by a signed Laravel webhook endpoint, deduplicated using the provider delivery ID, and processed idempotently.

## 7. Why Next.js + Laravel for the MVP?

- Clear separation: Next.js focuses on user experience and Laravel on rules, security, and data.
- Laravel provides mature, built-in support for validation, policies, migrations, queues, scheduling, mail, and file storage, which match the core product rules.
- The versioned REST API matches the API boundary in page 04 and can serve future clients such as a mobile app or integrations without rework.
- PostgreSQL with Eloquent and migrations provides relational modelling, transactions, and a managed schema history.
- The frontend and backend can be developed, tested, and deployed independently.

Trade-offs to manage:

- Two codebases and two languages (TypeScript and PHP) increase setup and onboarding effort.
- Frontend types must stay in sync with the API. Generate them from OpenAPI rather than writing them by hand.
- Cross-app authentication needs careful CORS, CSRF, and cookie configuration.
- Two deployments are required, plus a queue worker.

Alternatives considered: a single full-stack Next.js application with Prisma (simpler, one language, but business logic lives in the frontend framework), and Laravel with Inertia.js and React (simplest Laravel option, but not reusable as a standalone API). The Next.js + Laravel split was chosen for the clean API boundary and the Laravel backend feature set.

## 8. Proposed Implementation Order

1. Confirm company-approved hosting for PHP/Laravel, database, identity provider, storage, and security requirements.
2. Establish the Laravel API project and the Next.js TypeScript project, with linting, formatting, environment configuration, and a Docker development setup with PostgreSQL 18 and MinIO.
3. Configure PostgreSQL, Laravel migrations, models, and seed data.
4. Implement authentication, sessions, roles, and project-scoped authorization (Sanctum and Policies).
5. Implement project registry and internal issue management endpoints and screens.
6. Implement public ticket intake and secure client tracking.
7. Implement ticket verification, atomic issue creation, and duplicate linking.
8. Implement client communication, audit history, and notifications.
9. Add the outbox, queue worker, and optional GitHub integration.
10. Generate the OpenAPI contract and frontend types, then complete automated tests, security checks, deployment documentation, and supervisor demonstration.

## 9. Decisions Requiring Company Confirmation

- Is Laravel (PHP) an approved framework for internal company applications, and can the company host PHP workloads?
- Is Next.js also approved for the frontend, and where will it be hosted?
- Which PostgreSQL hosting or managed database environment is approved?
- Is company SSO/OIDC available, and which identity provider must be used?
- Which private file-storage service is approved?
- Which deployment environment and CI/CD restrictions apply?
- Will the frontend and API share a parent domain, to allow cookie-based authentication?
- Are external email delivery and GitHub App integrations permitted?
- What retention, backup, audit-log, and data-residency requirements apply?

**Architecture decision for the proposal:** Begin with a Next.js frontend and a Laravel REST API backed by PostgreSQL. Do not introduce NestJS, microservices, Kubernetes, Kafka, or Redis until a demonstrated requirement justifies them.

---

Back to [[O'Track Proposal]].
