# 006 — Let the Advice tab dot appear rather than blink on

- **Status**: DONE (2026-12-10)
- **Commit**: n/a (not a git repository; written 2026-12-10)
- **Severity**: LOW
- **Category**: Missed opportunities (state indication)
- **Estimated scope**: 1 file, 1 line

## Problem

When new actionable advice exists, a dot appears on the Advice tab instantly.

```tsx
// src/components/Layout.tsx:77 — current
<span aria-hidden="true" className="absolute -top-0.5 -right-1 h-3 w-3 rounded-full bg-acid ring-2 ring-card" />
```

## Target

One entrance only: from `scale: 0.5; opacity: 0` to settled, `200ms`, `var(--ease-out)` (`cubic-bezier(0.23, 1, 0.32, 1)`). No pulse or loop: the tab bar is seen tens of times a day.

```tsx
className="absolute -top-0.5 -right-1 h-3 w-3 rounded-full bg-acid ring-2 ring-card transition-[opacity,scale] duration-200 ease-out starting:scale-50 starting:opacity-0"
```

## Repo conventions to follow

- `starting:` entrance exemplar: `src/components/ui.tsx:63`.
- `ease-out` → `--ease-out` in `src/index.css`.

## Steps

1. `src/components/Layout.tsx:77`: append ` transition-[opacity,scale] duration-200 ease-out starting:scale-50 starting:opacity-0` to the dot's className.

## Boundaries

- Do NOT add `animate-*` or infinite animations.
- Do NOT change the screen-reader text next to it.
- If the line differs, STOP and report.

## Verification

- **Mechanical**: `npx tsc -b`, `npx vite build`.
- **Feel check**: `http://localhost:4317/?s=alert#/`:
  - the dot grows in once when the advice loads, and stays still afterwards;
  - switching tabs does not replay it (the tab bar stays mounted);
  - reduced motion: fade only.
- **Done when**: the dot appears with one short entrance and never loops.
