---
title: "Home"
tags:
  - intranet
  - hub
nodus:
  version: 1
  id: 50000001-0000-4000-8000-000000000001
  createdAt: 2026-10-07T09:00:00Z
  updatedAt: 2026-11-30T08:00:00Z
---

# Demo Workspace — Engineering & QA Hub

Sample local-first Markdown workspace showcasing **wiki links**, **tasks**, **Mermaid diagrams**, and **4 shared databases** embedded across project hubs via inline `filter:` overrides.

## Workspace Map

- [[QA Reporting Guide]] — ID, status, and required-field hygiene rules
- [[agent-conventions]] — 12 engineering rules for AI coding work
- [[Launch Media Brief]] — sample campaign & review brief

### Active Project Hubs
- [[Staging — Full Manual Test Checklist|Atlas Web Staging Hub]] — web & admin staging verification (`v1.1.1`)
- [[Pulse Portal Release Index|Pulse Portal]] — release index & intake tracks (`v2.4.0`)
- [[Beacon Chat Mobile QA Checklist|Beacon Chat]] — mobile P0/P1 smoke checklist (`v1.9.2`)
- [[Echo Audio QA Report|Echo Audio]] — analytical defect report & audio pass (`v1.3.0`)
- [[Shared Core QA Portal|Shared Core]] — org-wide shared DB overview
- [[Relay Desk Proposal|Relay Desk]] — multi-page architecture & spec tree

<details>
<summary>Workspace Conventions & Security Policy</summary>

- Weekly report cadence: log every tested build in **Test Run Log** (`RUN-XXX`).
- Security hygiene: staging OTP recovery codes and test credentials live exclusively in your password manager — never inside Markdown notes.

</details>

## QA Cockpit Dashboard (All Projects)

### Recent Test Runs
```nodus-view
database: 44444444-4444-4444-8444-444444444444
view: dddddddd-dddd-4ddd-8ddd-ddddddddddd1
height: 240
```

### Cross-Project Bug Board
```nodus-view
database: 22222222-2222-4222-8222-222222222222
view: bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2
height: 360
```
