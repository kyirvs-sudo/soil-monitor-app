# 004 — Keep the charts in place while a new range loads

- **Status**: DONE (2026-12-10)
- **Commit**: n/a (not a git repository; written 2026-12-10)
- **Severity**: MEDIUM
- **Category**: Missed opportunities (state indication, preventing a jarring change)
- **Estimated scope**: 1 file, ~6 lines

## Problem

On History, switching Day/Week/Month inserts a "Loading…" pill above the old charts, pushing them down; when data arrives the pill disappears and the charts jump back up with new data.

```tsx
// src/pages/History.tsx:243 — current
{loading && <Loading />}
…
// src/pages/History.tsx:248 — current
{pts.length > 0 && (
  <>
    <section className="card space-y-1">
```

## Target

- While loading AND old points exist: no pill; the chart sections fade to `opacity: 0.5` over `150ms` with `var(--ease-out)`, and carry `aria-busy="true"`.
- While loading with no old points (first visit): keep the `<Loading />` pill.
- No movement, and chart lines stay un-animated (`isAnimationActive={false}` must remain).

```tsx
{loading && pts.length === 0 && <Loading />}
…
<div aria-busy={loading || undefined} className={`space-y-4 transition-opacity duration-150 ease-out ${loading ? 'opacity-50' : 'opacity-100'}`}>
  …existing two <section>s and the footnote <p>…
</div>
```

## Repo conventions to follow

- `ease-out` → `--ease-out` (`cubic-bezier(0.23, 1, 0.32, 1)`) in `src/index.css`.
- `main` in `src/components/Layout.tsx` uses `space-y-4` between page blocks; the new wrapper must keep that spacing (`space-y-4`).

## Steps

1. `src/pages/History.tsx` ~243: change `{loading && <Loading />}` to `{loading && pts.length === 0 && <Loading />}`.
2. Wrap the fragment content inside `{pts.length > 0 && (<> … </>)}` in the `<div>` shown above (replace the fragment with the div).

## Boundaries

- Do NOT add animation to Recharts (`isAnimationActive` stays `false`).
- Do NOT change fetching, downsampling or the range buttons.
- If lines differ, STOP and report.

## Verification

- **Mechanical**: `npx tsc -b`, `npx vite build`.
- **Feel check**: `http://localhost:4317/?s=ok#/history`, switch ranges quickly several times:
  - charts dim in place, nothing shifts vertically;
  - new data replaces them at full opacity;
  - rapid switching never leaves the charts stuck dimmed;
  - first visit still shows the Loading pill.
- **Done when**: no vertical jump when switching ranges.
