---
title: "06 — GitHub Integration & Current QA Workflow"
tags:
  - otrack
  - spec
nodus:
  version: 1
  id: 50000001-0000-4000-8000-000000000019
  createdAt: 2026-10-07T09:00:00Z
  updatedAt: 2026-11-30T08:00:00Z
---

# 06 — GitHub Integration & Current QA Workflow

# Integration boundaries

The platform coordinates client intake and the internal issue lifecycle. GitHub remains the developer platform for repository-level work.

## GitHub integration

GitHub remains the source of truth for repository-level development activity:

- GitHub Issues.
- Branches and commits.
- Pull Requests and reviews.
- Code changes and merges.

### Recommended workflow

`Verified internal issue → optional GitHub Issue creation → developer work → Pull Request → merge → webhook → internal status update`

Create the internal issue first. GitHub creation is an asynchronous follow-up and must not determine whether verification succeeds.

When the integration succeeds, store the repository, GitHub issue number, URL, and provider identifiers. If it fails, show a retryable integration state to authorized staff.

### Integration strategy

- **Long-term:** GitHub App with minimum required permissions, installed only on approved repositories.
- **Interim MVP:** Fine-grained PAT only if company policy permits and GitHub App access is unavailable. Restrict repository selection and permissions.
- Never expose credentials in the browser.
- Encrypt credentials at rest and support revocation/rotation.
- Do not request source-code access unless a documented feature genuinely requires it.

### Webhooks

Potential events:

- Issue opened, edited, closed, reopened.
- Issue comments.
- Pull Request opened, review submitted, merged.

Webhook endpoint example: `POST /api/v1/webhooks/github`.

Validate the webhook signature using the raw request body and configured secret. Store and deduplicate delivery IDs. Handle retries and out-of-order events safely. Only update internal fields governed by the agreed synchronization rules.

Start with one-way internal-to-GitHub creation. Add two-way status/comment synchronization only after ownership rules and conflict handling are defined.

## Integration data ownership

| Data | System of record |
| --- | --- |
| Original public submission and client conversation | This platform |
| Internal verification, assignment, priority, severity, audit | This platform |
| GitHub issue, branch, commit, pull request, review, merge | GitHub |

## Failure handling

- GitHub outage: keep the internal issue; mark integration pending/failed and allow retry.
- Duplicate webhook: ignore safely using delivery ID.
- Webhook out of order: compare provider timestamps/version where available and avoid regressing state.
- Missing repository permissions: surface actionable integration error to an authorized admin.

---

Back to [[O'Track Proposal]].
