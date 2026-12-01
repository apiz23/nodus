---
name: Nodus
description: Local-first Markdown knowledge workspace — parchment neutrals, onyx ink, wide, confident Sora headings over neutral Inter UI and body, Blue Spruce actions, Golden Glow highlights, and Blazing Flame danger.
colors:
  background: "#f7f4e9"
  foreground: "#000f08"
  card: "#fffdf7"
  card-foreground: "#000f08"
  popover: "#fffdf7"
  popover-foreground: "#000f08"
  primary: "#136f63"
  primary-foreground: "#f7f4e9"
  secondary: "#eae5d6"
  secondary-foreground: "#000f08"
  muted: "#efece0"
  muted-foreground: "#5a625b"
  accent: "#e7e2cf"
  accent-foreground: "#000f08"
  success: "#136f63"
  destructive: "#d13a10"
  border: "#ddd6c4"
  input: "#cfc8b6"
  ring: "#136f63"
  sidebar: "#f0ead9"
  sidebar-foreground: "#000f08"
  sidebar-border: "#dcd4c0"
  sidebar-accent: "#e6dfc9"
  selection: "#e0ca3c"
  tooltip: "#000f08"
  tooltip-foreground: "#f7f4e9"
typography:
  display:
    fontFamily: "\"Sora\", ui-sans-serif, -apple-system, BlinkMacSystemFont, \"Segoe UI\", Helvetica, Arial, sans-serif"
    fontSize: "34px"
    fontWeight: 700
    lineHeight: 1.15
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "\"Sora\", ui-sans-serif, -apple-system, BlinkMacSystemFont, \"Segoe UI\", Helvetica, Arial, sans-serif"
    fontSize: "1.7em"
    fontWeight: 700
    lineHeight: 1.3
    letterSpacing: "-0.015em"
  title:
    fontFamily: "\"Sora\", ui-sans-serif, -apple-system, BlinkMacSystemFont, \"Segoe UI\", Helvetica, Arial, sans-serif"
    fontSize: "1.4em"
    fontWeight: 700
    lineHeight: 1.3
    letterSpacing: "-0.015em"
  body:
    fontFamily: "\"Inter\", ui-sans-serif, -apple-system, BlinkMacSystemFont, \"Segoe UI\", Helvetica, Arial, sans-serif"
    fontSize: "17px"
    fontWeight: 400
    lineHeight: 1.7
    letterSpacing: "normal"
  label:
    fontFamily: "\"Inter\", ui-sans-serif, -apple-system, BlinkMacSystemFont, \"Segoe UI\", Helvetica, Arial, sans-serif"
    fontSize: "12px"
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: "normal"
  mono:
    fontFamily: "ui-monospace, SFMono-Regular, \"Cascadia Code\", Consolas, monospace"
    fontSize: "11px"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "normal"
rounded:
  sm: "4px"
  md: "9.6px"
  lg: "12px"
spacing:
  sm: "8px"
  md: "16px"
  lg: "24px"
  xl: "32px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
    rounded: "{rounded.md}"
    height: "32px"
    typography: "{typography.label}"
  button-primary-hover:
    backgroundColor: "#000000cc"
    textColor: "{colors.primary-foreground}"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.foreground}"
    rounded: "{rounded.md}"
    height: "32px"
  button-save-dirty:
    backgroundColor: "{colors.success}"
    textColor: "#ffffff"
    rounded: "{rounded.md}"
  input:
    backgroundColor: "transparent"
    textColor: "{colors.foreground}"
    rounded: "{rounded.md}"
    height: "32px"
  tree-row-selected:
    backgroundColor: "rgba(47, 125, 99, 0.12)"
    textColor: "{colors.foreground}"
    rounded: "{rounded.sm}"
    height: "28px"
  badge-tag:
    backgroundColor: "{colors.secondary}"
    textColor: "{colors.secondary-foreground}"
    rounded: "{rounded.sm}"
    height: "18px"
  tooltip:
    backgroundColor: "{colors.tooltip}"
    textColor: "{colors.tooltip-foreground}"
    rounded: "{rounded.md}"
---

# Design System: Nodus

## Overview

**Creative North Star: "Quiet Craft"**

Nodus is a writing tool that disappears into the page. The world is a warm parchment canvas over onyx ink, with a field-kit palette: Blue Spruce for action, Golden Glow for attention and focus, and Blazing Flame for danger. Each hue has one job, so the interface stays legible while still feeling alive. Density is lean-operate: a 240px sidebar carries navigation, search, tree, and vault status; everything else is one scrollable editor column.

The system is multi-accent but rule-bound. Blue Spruce (`#136f63`) carries primary buttons, links, caret, active navigation, and save confirmation. Golden Glow (`#e0ca3c`) marks selection, highlights, and dark-mode focus. Blazing Flame (`#f34213`) is reserved for destructive actions and errors. Onyx (`#000f08`) anchors text and structure; the dark canvas is near-black so the green cast never dominates. Dark mode is a near-black sibling (`#000000` surfaces, `#f7f4e9` ink) with spruce hover surfaces and gold focus rings.

**Key Characteristics:**
- Warm parchment neutrals (light) / onyx neutrals (dark); no cool greys
- Wide, confident Sora headings over neutral Inter UI and body; monospace only for machine strings (paths, IDs, hashes, code)
- Three accents with strict roles: spruce action/focus, gold attention/selection, flame danger
- 12px container radius; 1px borders or a soft shadow on a surface — never both
- Quiet 100–250ms state motion; `prefers-reduced-motion` collapses all of it
- Icons are Lucide line icons at stroke-width 1.75; no glyph or emoji stand-ins for UI icons

## Colors

Palette is a warm parchment base over five saturated field colors; the dark theme restates the same roles on onyx. Frontmatter values are the light theme (canonical); dark overrides follow each role in parens.

### Primary
- **Onyx** (`#000f08`; dark `#f7f4e9`): all body and UI text, brand chip, tooltip surface, structural strokes.
- **Blue Spruce** (`--primary` `#136f63`; dark `#4fb3a4`): primary button fill, links, caret, active navigation, save confirmation, vault-status dot.

### Secondary
- **Golden Glow** (`#e0ca3c`): text selection, highlight tint, warning emphasis, and the dark-mode focus ring. Uses black text in dark mode.
- **Blazing Flame** (`#f34213`): destructive actions, errors, and negative chart values only.
- **State language:** links are spruce with a 1px underline; active navigation and tree rows use a 12% spruce tint; Save is ghost at rest and solid spruce while dirty; focus rings are spruce in light and gold in dark.

### Neutral
- **Parchment** (`#f7f4e9`): app background, a warm tint derived from Golden Glow.
- **Card Cream** (`#fffdf7`): cards, popovers, dialogs.
- **Sidebar Parchment** (`#f0ead9`; dark `#000000`): sidebar surface, one step deeper than the editor canvas.
- **Field Text** (`#5a625b`; dark `#a9bfb8`): secondary text, placeholders, meta, inactive icons.
- **Border** (`#ddd6c4`; dark `#142019`) and **Input Border** (`#cfc8b6`; dark `#25443a`): 1px structure and field strokes.
- **Tinted Surfaces** (`#eae5d6` secondary / `#efece0` muted / `#e7e2cf` warm hover; dark `#122019` / `#050406` / `#1c2a24`): selected segments, hover rows, skeletons, chips.

### Named Rules
**The Spruce Rule.** Spruce marks action and connection: primary buttons, links, caret, active nav/tree, save status. Golden Glow is attention and focus, Flame is danger — never swap their jobs, and never fill a page background with any of them.

**The Field-Kit Rule.** Primary buttons are Blue Spruce with parchment text; Onyx carries body text and structure. The Save button is ghost at rest and turns spruce when and only when the note is dirty. Destructive controls are the only place Blazing Flame appears in chrome.

## Typography

**Display Font:** Sora (`"Sora"` with `ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif` fallback)
**Body Font:** Inter (`"Inter"` with `ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif` fallback)
**Mono Font:** `ui-monospace, SFMono-Regular, "Cascadia Code", Consolas, monospace` — machine strings only: vault paths, note IDs, SHA hashes, code spans, fenced code, inline key hints

**Character:** Clean and minimalist: Sora brings wide, confident headings; Inter keeps UI chrome, labels, and editor prose neutral and highly legible. Keep display tracking slightly tight (−0.01 to −0.02em) and let Sora carry the weight. Mono remains quarantined to machine-owned strings.

### Hierarchy
- **Page title** (Sora 700, 34px mobile / 40px `sm:up`, line-height 1.15, tracking −0.02em): the note-title input at the top of the editor.
- **Prose H1** (Sora 700, 1.7em, line-height 1.3, tracking −0.015em): first-level markdown heading inside the editor.
- **Prose H2–H5** (Sora 700, 1.4em → 1em, same line-height/tracking): stepped down per level; H6 shrinks to 0.9em, uppercase, tracking 0.04em.
- **Body** (Inter 400, 17px, line-height 1.7): editor prose. Strong text is weight 700; emphasis is italic.
- **UI label** (Inter 400–600, 12–13px): sidebar rows 13px, breadcrumb 12px, meta lines 12.5px, status/kbd/tags 11–12px.

### Named Rules
**The Two Family Rule.** Sora is the display and heading face; Inter is the only UI and body sans. Mono is quarantined to strings a machine owns (paths, IDs, hashes, code). Do not introduce a third family or a decorative display face — Sora's confident shapes do the work.

## Layout

Desktop is a two-column grid: 240px sidebar + `minmax(0,1fr)` editor (`md:grid-cols-[240px_minmax(0,1fr)]`). Focus mode collapses to a single column. Below `md`, the sidebar becomes a 280px fixed drawer over a `bg-black/20` scrim.

The editor column centers a `max-w-[43rem]` (688px) sheet with `px-6 sm:px-8` gutters and `py-12 sm:py-16` vertical rhythm; prose measures about 65–75 characters per line at 17px. A 44px top bar (`h-11`, `border-b`) carries breadcrumb (hidden below `sm`), save state, Live/Source segment, focus toggle, overflow menu, and Save. Sidebar internals use a 28px row (`h-7`) rhythm, 16px tree indent per depth level, and 8px gaps between groups. Spacing rides the 4px scale; nothing sits off-grid.

## Elevation & Depth

Flat by default. Structure comes from 1px borders (`--border`, `--sidebar-border`) and from tonal steps between canvas, sidebar, card, and tinted surfaces — not from shadows. Soft shadow appears only as state or as floating overlay: `shadow-sm` under the active Live/Source segment and the dirty Save button; Radix menus use `shadow-md`/`shadow-lg` plus a `ring-1 ring-foreground/10`; dialogs float on `ring-1 ring-foreground/10` over a `bg-black/20` scrim. The CodeMirror tooltip carries the one ambient shadow in the system: `0 8px 24px rgba(20, 18, 14, 0.12)`.

### Shadow Vocabulary
- **State lift** (`shadow-sm`): active segment, dirty Save button — paired with a background change, never alone.
- **Overlay** (`shadow-md` / `shadow-lg` + `ring-1 ring-foreground/10`): dropdowns, command palette, dialogs.
- **Editor tooltip** (`0 8px 24px rgba(20, 18, 14, 0.12)`): autocomplete tooltip only.

### Named Rules
**The Border-or-Shadow Rule.** A container carries a 1px border or a soft shadow to separate from its parent — never both on the same resting surface. (Menus are the sanctioned exception: ring + shadow + scrim is the overlay recipe.)

## Shapes

One radius scale derived from `--radius: 0.75rem` (12px): `md` = 0.8× (9.6px) for buttons, inputs, tooltips; `lg` = 12px for dialogs, cards, menus; `sm` = 4px for badges. Two micro-radii recur in shell chrome: 4px on tree/search-result rows and 5px on the Live/Source segment. Borders are always 1px. Scrollbars are thin with a fully round thumb (`border-radius: 999px`, `color-mix` of muted-foreground at 35%). No pills, no hard corners, no clipping tricks.

## Components

### Buttons
Character: compact, ink-first, tactile but quiet. All shadcn-base.
- **Shape:** rounded-md (9.6px), default height 32px (`h-8`); sizes xs 24px / sm 28px / lg 36px / icon squares.
- **Primary:** spruce fill (`bg-primary`), parchment text, hover at 80% spruce, `focus-visible:ring-2 ring-ring/80`, active `translate-y-px`.
- **Ghost:** transparent, hover `bg-muted`; the workhorse for toolbar and sidebar actions.
- **Outline / Secondary / Destructive / Link:** standard shadcn variants on the parchment tokens; destructive is tinted (`bg-destructive/10 text-destructive`), not a solid red block.
- **Save (stateful):** ghost at rest (`text-muted-foreground`); when dirty becomes `bg-success text-white shadow-sm` with a spruce focus ring. Spruce fill only while dirty.

### Inputs / Fields
- **Shape:** rounded-md (9.6px), height 32px, `border-input`, transparent background.
- **Focus:** `border-ring` + `ring-2 ring-ring/80`.
- **Sidebar search:** borderless at rest, `bg-sidebar-accent` on hover/focus; 12.5–13px; ⌘K kbd hint right-aligned.
- **Title input:** borderless, 34/40px display type, `ring-1 ring-ring/70` on focus.

### Navigation (sidebar + tree)
- **Sidebar:** 240px desktop, 280px mobile drawer, `bg-sidebar`, `border-r border-sidebar-border`.
- **Nav rows / tree rows:** 28px tall, 4px radius, 13px text; hover `bg-sidebar-accent`; selected `bg-success/12 font-medium` with spruce icon (nav) or spruce-tinted row (tree); `focus-visible:ring-2 ring-ring/80`.
- **Tree indent:** 16px per depth; folder chevron rotates 90° open (transition-transform).

### Cards / Containers
- **Corner style:** rounded-md or rounded-lg (9.6–12px).
- **Background:** card white / popover, or `bg-muted/40–60` for quiet inset panels.
- **Border:** 1px `border-border`; no resting shadow.
- **Internal padding:** 12–16px (`px-3 py-3` family).

### Chips / Badges
- **Tags:** secondary fill, `rounded` (4px), 18px tall, 11px medium text, `#tag` prefix.
- **Aliases:** outline variant, same geometry.

### Live/Source Segment
- **Shape:** 24px tall, 5px radius, 11px medium labels.
- **Active:** `border-border bg-muted text-foreground shadow-sm`; inactive: transparent border, muted text.

### Tooltips
Onyx surface (`bg-tooltip`, parchment text), rounded-md, 11–12px, 6px 12px padding. Machine payloads (note ID, hash) set in mono.

### Signature: Live Markdown editor
The CodeMirror surface is the product's face:
- **Caret:** 2px spruce bar (`caret-color: var(--success)`), also on body.
- **Selection:** `--selection` token (light-blue tint).
- **Links:** spruce, 1px underline, offset 0.18em, underline color `color-mix` of spruce at 45%; unresolved wikilinks go muted-gray dashed, ambiguous dotted. Markdown syntax marks hide until the selection touches them.
- **List bullets:** spruce `•` widget replacing the raw `-` mark.
- **Blockquotes:** 2px `border-border` left rule, muted italic.
- **Inline code / fenced code:** mono on `bg-muted`; fenced at 0.88em.
- **Headings:** weight 600, tight leading; no gutter, no active-line highlight.

### Iconography
Lucide React icons, 16px default (`size-4`), stroke-width 1.75 globally. Page icons are user-chosen emoji rendered as content, not as UI chrome.

## Do's and Don'ts

### Do:
- **Do** keep each accent in role: spruce for action/links/focus, gold for selection/highlight, flame for destructive only.
- **Do** make primary actions blue spruce (`bg-primary`), sized 32px with rounded-md (9.6px) and a `ring-2 ring-ring/80` focus ring.
- **Do** separate surfaces with 1px borders and tonal steps; reach for `shadow-sm`/overlay shadow only as state or floating elevation.
- **Do** set Sora for headings and Inter for UI and body; use mono only for paths, IDs, hashes, and code.
- **Do** keep editor prose at 17px/1.7 inside a 65–75-character measure (max-w-[43rem] sheet).
- **Do** respect `prefers-reduced-motion`: state changes stay within 100–250ms and collapse to instant under reduced motion.
- **Do** render icons as Lucide line icons at stroke-width 1.75.

### Don't:
- **Don't** mix accent roles; the Spruce Rule keeps action teal, attention gold, and danger flame.
- **Don't** pair a 1px border and a shadow on the same resting container.
- **Don't** introduce a third font family or a decorative display face for titles.
- **Don't** add kickers, eyebrows, or hard offset (neobrutalist) shadows; the system has neither and must not grow them.
- **Don't** substitute text glyphs or emoji for UI icons.
- **Don't** use off-palette grays; every neutral stays on the mist (light) or true-black (dark) ladder.
- **Don't** use solid destructive red fills for destructive buttons; destructive is tinted (`bg-destructive/10 text-destructive`).
