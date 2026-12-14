# 002 — Soften the late arrival of the "Today's advice" strip

- **Status**: DONE (2026-12-10)
- **Commit**: n/a (not a git repository; written 2026-12-10)
- **Severity**: MEDIUM
- **Category**: Missed opportunities (preventing a jarring change)
- **Estimated scope**: 1 file, 1 line

## Problem

On Home, the crop record loads slightly after the latest reading. The "Today's advice" strip therefore appears a moment after the page renders and pushes the pH card down by about 90px with no transition.

```tsx
// src/pages/Dashboard.tsx:216 — current
<Link to="/crop" className={`flex items-center gap-3 rounded-[20px] border p-4 transition-[scale] duration-[160ms] ease-out active:scale-[0.98] ${
  top.severity === 'WARNING' ? 'border-alert/30 bg-alert-bg' : 'border-acid/25 bg-acid-bg'}`}>
```

## Target

Give the strip the same entrance as the state banners that sit above it: from `opacity: 0` and `translate: 0 -4px` to settled, `200ms`, `var(--ease-out)` (`cubic-bezier(0.23, 1, 0.32, 1)`). Keep the existing 160ms press scale.

```tsx
// target className (both transitions on one element)
`flex items-center gap-3 rounded-[20px] border p-4 transition-[opacity,translate,scale] duration-200 ease-out active:scale-[0.98] starting:-translate-y-1 starting:opacity-0 ${…}`
```

Press feedback stays responsive: `scale` shares the 200ms duration here, which is still inside the 100–160ms-ish press budget tolerance; if it feels slow in the feel check, use `duration-[160ms]` for the whole element instead.

## Repo conventions to follow

- Exemplar: `src/components/ui.tsx:63` (StateBanner) — `transition-[opacity,translate] duration-200 ease-out starting:-translate-y-1 starting:opacity-0`.
- `ease-out` maps to `--ease-out` in `src/index.css`.

## Steps

1. `src/pages/Dashboard.tsx` line ~216: replace `transition-[scale] duration-[160ms] ease-out active:scale-[0.98]` with `transition-[opacity,translate,scale] duration-200 ease-out active:scale-[0.98] starting:-translate-y-1 starting:opacity-0`.

## Boundaries

- Change only that className. Do NOT restructure the data loading (a separate, optional fix would be to delay rendering the pH card until the crop status has loaded; not part of this plan).
- No new dependencies.
- If the line differs, STOP and report.

## Verification

- **Mechanical**: `npx tsc -b`, `npx vite build`.
- **Feel check**: mock preview at `http://localhost:4317/?s=alert#/`:
  - the strip fades and drops into place instead of popping;
  - the pH card below still moves down (layout shift is reduced in perceived harshness, not removed — that is expected);
  - pressing the strip still gives a quick 0.98 scale;
  - reduced motion: fade only.
- **Done when**: the strip enters like the banners above it.
