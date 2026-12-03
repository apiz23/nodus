---
title: "Beacon Chat Mobile QA Checklist"
tags:
  - beacon
  - mobile
  - qa
nodus:
  version: 1
  id: 50000001-0000-4000-8000-000000000010
  createdAt: 2026-10-07T09:00:00Z
  updatedAt: 2026-11-30T08:00:00Z
---

# Beacon Chat — Mobile QA Checklist

> [!NOTE]
> Rule: An unticked box means **not tested**, not passed. Block release on any open P0 defect.

## P0 Smoke Checklist (iOS & Android)

- [x] Reconnect chat room cleanly when toggling Wi-Fi to LTE [scheduled:2026-11-23]
- [ ] Verify push notification opens target DM thread cleanly [scheduled:2026-12-01]

<details>
<summary>Auth & Onboarding Checks</summary>

- [x] OTP verification rate-limit banner renders clearly
- [ ] Session survives OS background sleep for 30 minutes

</details>

<details>
<summary>Messaging & Media Checks</summary>

- [x] Image upload compresses without EXIF GPS leakage
- [ ] Unread badge resets across all active tabs

</details>

## Beacon Chat Shared DB Views

```nodus-view
database: 33333333-3333-4333-8333-333333333333
view: cccccccc-cccc-4ccc-8ccc-ccccccccccc1
height: 240
filter: Project Tag = Beacon Chat
```

```nodus-view
database: 44444444-4444-4444-8444-444444444444
view: dddddddd-dddd-4ddd-8ddd-ddddddddddd1
height: 200
filter: Project Tag = Beacon Chat
```
