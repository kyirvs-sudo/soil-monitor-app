# 003 — Bridge the swap between the crop summary and the crop form

- **Status**: DONE (2026-12-10)
- **Commit**: n/a (not a git repository; written 2026-12-10)
- **Severity**: LOW
- **Category**: Missed opportunities (preventing a jarring change)
- **Estimated scope**: 1 file, 2 lines

## Problem

On Advice, tapping "Update" replaces the short crop summary card with a much taller form instantly; Save or Cancel swaps it back the same way.

```tsx
// src/pages/Crop.tsx:292 — current
<section className="card py-3">
// src/pages/Crop.tsx:309 — current
<form onSubmit={submit} className="card space-y-5">
```

## Target

Both surfaces enter from `opacity: 0` and `scale: 0.98` with `transform-origin: top`, `200ms`, `var(--ease-out)` (`cubic-bezier(0.23, 1, 0.32, 1)`). Never start from `scale(0)`.

```tsx
className="card py-3 origin-top transition-[opacity,scale] duration-200 ease-out starting:scale-[0.98] starting:opacity-0"
className="card space-y-5 origin-top transition-[opacity,scale] duration-200 ease-out starting:scale-[0.98] starting:opacity-0"
```

## Repo conventions to follow

- `starting:` entrances already used at `src/components/ui.tsx:63` and `:86`.
- `ease-out` → `--ease-out` token in `src/index.css`.

## Steps

1. `src/pages/Crop.tsx` ~292: append ` origin-top transition-[opacity,scale] duration-200 ease-out starting:scale-[0.98] starting:opacity-0` to the summary `<section>`.
2. `src/pages/Crop.tsx` ~309: append the same to the `<form>`.

## Boundaries

- Do NOT animate the fields inside the form or stagger them.
- Do NOT change the save/scroll logic in `submit()`.
- If lines differ, STOP and report.

## Verification

- **Mechanical**: `npx tsc -b`, `npx vite build`.
- **Feel check**: `http://localhost:4317/?s=alert#/crop` → tap Update, then Cancel:
  - the form grows in slightly from its top edge, not from the centre;
  - Cancel brings the summary back the same way;
  - on first load with no crop record (`?s=empty#/crop`) the form also fades in once — acceptable;
  - reduced motion: fade only.
- **Done when**: neither swap is an instant jump.
