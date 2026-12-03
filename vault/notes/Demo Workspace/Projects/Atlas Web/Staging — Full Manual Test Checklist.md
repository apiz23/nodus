---
title: "Staging — Full Manual Test Checklist"
tags:
  - atlas
  - staging
  - qa
nodus:
  version: 1
  id: 50000001-0000-4000-8000-000000000005
  createdAt: 2026-10-07T09:00:00Z
  updatedAt: 2026-11-30T08:00:00Z
---

# Staging — Full Manual Test Checklist (Atlas Web)

**Project:** Demo Workspace / Atlas Web  
**Release under test:** `v1.1.1` · **Last updated:** `2026-11-30` · **Surfaces:** `atlas.test` & `admin.atlas.test`

> [!NOTE]
> Cross-domain rule: Any user-raised report on `atlas.test` must reappear in the operator queue on `admin.atlas.test`. Any operator strike issued on `admin.atlas.test` must immediately reflect in user settings on `atlas.test`.

## Part Index & Playbooks

- [[Part Index]] — scoped feature breakdown (`Auth`, `Feed`, `Upload`, `Notifications`, `Moderation`, `Settings`)
- [[Cross-Domain Test Playbook]] — actionable verification tasks
- [[Taxonomy & QA Rules]] — unified Feature taxonomy & reference attachments

<details>
<summary>Staging Account Policy (No Plaintext Secrets)</summary>

Tester credentials and recovery codes stay in the password manager. Never paste secrets into Markdown pages.

</details>

## 1. Documentation & UI Checklist (Atlas Web)

```nodus-view
database: 11111111-1111-4111-8111-111111111111
view: aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1
height: 220
filter: Project Tag = Atlas Web
```

## 2. Bug Tracker (Atlas Web — linked to Test Case IDs)

```nodus-view
database: 22222222-2222-4222-8222-222222222222
view: bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1
height: 260
filter: Project Tag = Atlas Web
```

## 3. Test Case Repository (Atlas Web)

```nodus-view
database: 33333333-3333-4333-8333-333333333333
view: cccccccc-cccc-4ccc-8ccc-ccccccccccc1
height: 340
filter: Project Tag = Atlas Web
```

### Atlas Web Execution Board (Kanban)

```nodus-view
database: 33333333-3333-4333-8333-333333333333
view: cccccccc-cccc-4ccc-8ccc-ccccccccccc2
height: 360
filter: Project Tag = Atlas Web
```

### Atlas Web Run History

```nodus-view
database: 44444444-4444-4444-8444-444444444444
view: dddddddd-dddd-4ddd-8ddd-ddddddddddd1
height: 200
filter: Project Tag = Atlas Web
```
