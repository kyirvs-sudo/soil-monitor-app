# Animation plans

Written 2026-12-10 by `improve-animations plan`, from the `find-animation-opportunities` sweep. Not a git repository, so plans carry no commit stamp. Each plan is self-contained; run one with any agent or with `improve-animations execute plans/<file>`.

| # | Plan | Severity | Status |
|---|---|---|---|
| 001 | [Make each new live reading visibly arrive](001-live-reading-reentry.md) | MEDIUM | DONE |
| 002 | [Soften the late arrival of the "Today's advice" strip](002-advice-strip-entrance.md) | MEDIUM | DONE |
| 004 | [Keep the charts in place while a new range loads](004-history-range-loading.md) | MEDIUM | DONE |
| 003 | [Bridge the swap between the crop summary and the crop form](003-crop-card-form-swap.md) | LOW | DONE |
| 005 | [Give "Calibration applied" one confident beat](005-calibration-success-moment.md) | LOW | DONE |
| 006 | [Let the Advice tab dot appear rather than blink on](006-advice-tab-dot.md) | LOW | DONE |

## Recommended order

1. **001** — solves a real problem (technicians can't tell a repeated reading arrived).
2. **002**, **004** — remove the two layout jumps farmers notice.
3. **003**, **006** — small polish.
4. **005** — needs a real device (or a temporary local override) to feel-check.

## Dependencies

- None between plans. 001 and 005 both edit `src/pages/Calibrate.tsx` and `src/pages/MoistureSetup.tsx` in different places; run them one after the other, not in parallel.
- All plans rely on the existing `--ease-out` token and the global reduced-motion rule in `src/index.css`; do not change those.
