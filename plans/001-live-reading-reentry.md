# 001 — Make each new live reading visibly arrive

- **Status**: DONE (2026-12-10)
- **Commit**: n/a (not a git repository; written 2026-12-10)
- **Severity**: MEDIUM
- **Category**: Missed opportunities (feedback)
- **Estimated scope**: 2 files, ~6 lines

## Problem

During pH calibration and moisture setup, the technician waits for readings that arrive about once a minute. The big number is replaced in place, so when a new reading has the same value as the last one (common once the probe settles), nothing on screen changes and they cannot tell a reading arrived.

```tsx
// src/pages/Calibrate.tsx:68 — current (buffer step, inside BufferStep)
<p className="text-live font-bold tracking-[-0.03em] tabular-nums">{last ? last.sensor.toFixed(2) : '—'}</p>

// src/pages/Calibrate.tsx:346 — current (done step, calibrated reading)
<p className="text-live font-bold tracking-[-0.03em] tabular-nums">{after === null ? '—' : after.toFixed(2)}</p>

// src/pages/MoistureSetup.tsx:44 — current (inside LiveRaw)
<p className="text-live font-bold tracking-[-0.03em] tabular-nums">{last ?? '—'}</p>
```

## Target

Each new reading re-mounts the number so it enters from slightly faded and lowered, using CSS `@starting-style` (Tailwind v4 `starting:` variant). No JS animation library.

- Entry: `opacity: 0.4` and `translate: 0 6px` → settled.
- Transition: `opacity` and `translate`, `240ms`, `var(--ease-out)` = `cubic-bezier(0.23, 1, 0.32, 1)` (Tailwind's `ease-out` class already maps to this token in this repo).
- Re-mount trigger: a React `key` that changes per reading (reading id), not per value.

```tsx
// target shape
<p key={<reading id>} className="text-live font-bold tracking-[-0.03em] tabular-nums transition-[opacity,translate] duration-[240ms] ease-out starting:translate-y-1.5 starting:opacity-40">…</p>
```

`starting:translate-y-1.5` = 6px. `starting:opacity-40` = 0.4.

## Repo conventions to follow

- Easing tokens are in `src/index.css` under `@theme`: `--ease-out: cubic-bezier(0.23, 1, 0.32, 1);`. The Tailwind class `ease-out` resolves to it. Do not add a new curve.
- Exemplar of the same entrance pattern: `src/components/ui.tsx:63` (StateBanner) — `transition-[opacity,translate] duration-200 ease-out starting:-translate-y-1 starting:opacity-0`.
- Reduced motion is handled globally in `src/index.css` (`@media (prefers-reduced-motion: reduce)` limits `transition-property` to colour and opacity). Do not add per-component media queries.

## Steps

1. `src/pages/Calibrate.tsx`, in `BufferStep` (line ~68): add `key={last?.id ?? 'none'}` to the `<p>` and append ` transition-[opacity,translate] duration-[240ms] ease-out starting:translate-y-1.5 starting:opacity-40` to its className. `last` is a `Sample` with an `id: number` field (see `interface Sample` near the top of the file).
2. `src/pages/Calibrate.tsx`, done step (line ~346): add `key={r?.id ?? 'none'}` to the `<p>` showing `after`, and append the same classes.
3. `src/pages/MoistureSetup.tsx`, in `LiveRaw` (line ~44): the samples there are plain numbers with no id, so key on the count: `key={samples.length}`. Append the same classes.

## Boundaries

- Do NOT touch the `sr-only` `aria-live` paragraphs next to these numbers (they already announce readings).
- Do NOT animate the StatusBadge (Stable/Settling) or the "Use live value" button.
- Do NOT add dependencies or keyframes.
- If the lines quoted above have changed, STOP and report.

## Verification

- **Mechanical**: `npx tsc -b` (no output), `npx vite build` succeeds.
- **Feel check**: run the mock preview (`npx vite build --config .taste-skill/mock/vite.config.ts && npx vite preview --config .taste-skill/mock/vite.config.ts`, port 4317), unlock technician tools in Settings (PIN from `.env`), open Calibrate, start, wait for readings:
  - each new reading visibly settles into place, even when the value is identical to the previous one;
  - the first "—" does not animate on screen load (it should be static until a reading arrives);
  - in DevTools > Animations at 10% speed, the number rises 6px and fades from 40% to 100% with no overshoot;
  - with `prefers-reduced-motion: reduce` emulated (Rendering panel), there is no movement, only the opacity fade.
- **Done when**: all three numbers re-enter on each new reading and nothing else on those cards animates.
