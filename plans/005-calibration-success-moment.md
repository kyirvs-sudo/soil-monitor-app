# 005 — Give "Calibration applied" one confident beat

- **Status**: DONE (2026-12-10)
- **Commit**: n/a (not a git repository; written 2026-12-10)
- **Severity**: LOW
- **Category**: Missed opportunities (delight, rare moment)
- **Estimated scope**: 3 files, ~8 lines

## Problem

At the end of a ~10-minute calibration (about once a month), the banner changes from "Saved. Waiting for the device…" to "Calibration applied" in place: the colour changes, but the end of a long, careful task has no moment. Same for Moisture setup.

```tsx
// src/pages/Calibrate.tsx:334 — current
<StateBanner kind={applied ? 'ok' : !ack || ack.status === 'pending' ? 'settling' : 'error'}
// src/pages/MoistureSetup.tsx:397 — current
<StateBanner kind={ack && (ack.status === 'applied' || ack.status === 'unchanged') ? 'ok' : !ack || ack.status === 'pending' ? 'settling' : 'error'}
// src/components/ui.tsx:64 — current (StateBanner icon)
<Icon name={b.icon} size={26} className={`mt-px ${b.title}`} />
```

## Target

- When the banner becomes successful, re-mount it (`key`) so it re-plays its existing entrance (`ui.tsx:63`: opacity 0 → 1, translate -4px → 0, 200ms ease-out).
- For the `ok` kind only, the icon enters from `scale: 0.6; opacity: 0` to settled over `320ms` with `var(--ease-out)` (`cubic-bezier(0.23, 1, 0.32, 1)`). No bounce, no confetti, no repeat.

```tsx
// ui.tsx icon, target
<Icon name={b.icon} size={26} className={`mt-px ${b.title} ${kind === 'ok' ? 'transition-[opacity,scale] duration-[320ms] ease-out starting:scale-[0.6] starting:opacity-0' : ''}`} />
```

`Icon` renders an `<svg>` and passes `className` through (`src/components/icons.tsx`), so the classes apply to the svg.

## Repo conventions to follow

- Entrance exemplar: `src/components/ui.tsx:63`.
- Tokens: `--ease-out` in `src/index.css`.

## Steps

1. `src/components/ui.tsx:64`: change the icon className as in Target.
2. `src/pages/Calibrate.tsx:334`: add `key={applied ? 'ok' : 'wait'}` to that `StateBanner`.
3. `src/pages/MoistureSetup.tsx:397`: add `key={ack && (ack.status === 'applied' || ack.status === 'unchanged') ? 'ok' : 'wait'}` to that `StateBanner`.

## Boundaries

- Do NOT change other banner kinds' motion.
- Do NOT add sound, confetti, springs or new dependencies.
- If lines differ, STOP and report.

## Verification

- **Mechanical**: `npx tsc -b`, `npx vite build`.
- **Feel check**: the mock cannot simulate the device applying settings; check with a real device, or temporarily force `applied = true` locally (do not commit that):
  - the banner re-enters once as it turns green, and the check icon grows in;
  - at 10% speed the icon reaches full size without overshoot;
  - other green "ok" banners (e.g. Alert ok on Advice after saving) are unaffected — only StateBanner kind `ok` icons animate, and only on mount;
  - reduced motion: fade only.
- **Done when**: the success state has a single, short entrance and nothing loops.
