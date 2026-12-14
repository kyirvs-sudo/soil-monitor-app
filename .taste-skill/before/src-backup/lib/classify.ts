import type { MoistClass, PhClass } from './types'

// PhilRice preferred range for rice. The device classifies with hysteresis and
// sends ph_class; this is only a fallback / for chart bands.
export const PH_ACIDIC_BELOW = 5.5
export const PH_PREFERRED_MAX = 6.5

export function classifyPh(ph: number | null | undefined): PhClass {
  if (ph === null || ph === undefined || !Number.isFinite(Number(ph))) return 'INVALID'
  if (ph < PH_ACIDIC_BELOW) return 'ACIDIC'
  if (ph <= PH_PREFERRED_MAX) return 'PREFERRED'
  return 'NEEDS_ASSESSMENT'
}

export const phClassInfo: Record<PhClass, { label: string; tone: string; text: string }> = {
  ACIDIC: { label: 'Acidic', tone: 'bg-amber-100 text-amber-900', text: 'Below 5.5: possible soil acidity. Verify with a soil test.' },
  PREFERRED: { label: 'Preferred', tone: 'bg-green-100 text-green-900', text: 'Within PhilRice preferred range for rice (5.5–6.5).' },
  NEEDS_ASSESSMENT: { label: 'Needs assessment', tone: 'bg-sky-100 text-sky-900', text: 'Above 6.5: outside the preferred range. Further assessment needed.' },
  INVALID: { label: 'Invalid', tone: 'bg-slate-200 text-slate-700', text: 'No valid pH reading.' },
}

export const moistClassInfo: Record<MoistClass, { label: string; tone: string }> = {
  DRY: { label: 'Relatively dry', tone: 'bg-amber-100 text-amber-900' },
  NORMAL: { label: 'Normal', tone: 'bg-green-100 text-green-900' },
  WET: { label: 'Very wet', tone: 'bg-sky-100 text-sky-900' },
  UNCLASSIFIED: { label: 'Unclassified (thresholds not set)', tone: 'bg-slate-100 text-slate-700' },
  INVALID: { label: 'Invalid', tone: 'bg-slate-200 text-slate-700' },
}
