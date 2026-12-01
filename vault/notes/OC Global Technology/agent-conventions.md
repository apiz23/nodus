---
title: "agent-conventions"
tags:
  - engineering
  - conventions
nodus:
  version: 1
  id: 50000001-0000-4000-8000-000000000003
  createdAt: 2026-10-07T09:00:00Z
  updatedAt: 2026-11-30T08:00:00Z
---

# Agent Conventions

12 working rules for AI coding agents on OC Global Technology repositories:

1. Read existing callers and contracts before writing code.
2. Never duplicate logic; extract shared helpers cleanly.
3. Preserve unrelated comments, schemas, and tests.
4. Keep UI changes grounded in the repository design system (`shadcn/ui` + Tailwind).
5. Run typecheck, unit tests, and build after final edits.
6. Never commit plaintext credentials, tokens, or recovery codes.
7. Isolate test runs to temporary directories; keep canonical vaults untouched.
8. Report only directly observed command results and file paths.
9. Keep database schemas portable (`nodus_data` frontmatter + JSON definitions).
10. Avoid circular module imports across UI chunks and backend services.
11. Keep functions focused with early returns and explicit error handling.
12. Verify mobile (390px) and desktop layouts whenever UI layout code changes.
