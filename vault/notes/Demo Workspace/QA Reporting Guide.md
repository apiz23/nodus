---
title: "QA Reporting Guide"
tags:
  - qa
  - guide
nodus:
  version: 1
  id: 50000001-0000-4000-8000-000000000002
  createdAt: 2026-10-07T09:00:00Z
  updatedAt: 2026-11-30T08:00:00Z
---

# QA Reporting Guide

1. **ID Generation:** Let Nodus `autoId` assign sequential `TC-XXX`, `BUG-XXX`, and `RUN-XXX` IDs automatically when adding rows.
2. **Bug ↔ Test Join:** Every new bug must link to its backing **Test Case** via the relation property (never prose-only text).
3. **Status Discipline:** `To Verify/Test` means a developer merged a fix and QA needs to re-test; keep it distinct from `Not started`.
4. **Required Metadata:** Fill `Project Tag`, `Feature`, `Priority`, `Test By`, `Actual Result`, and `Date Tested` whenever `Status` leaves `Not started`.
5. **View Hygiene:** Use `filter: Project Tag = <Name>` inside project hub `nodus-view` blocks rather than creating duplicate saved view files.

Back to [[Home]].
