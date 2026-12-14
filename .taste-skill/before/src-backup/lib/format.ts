// Display helpers. Everything is shown in Philippine time (Asia/Manila).
export const TZ = 'Asia/Manila'

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('en-PH', {
    timeZone: TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  })
}

export function fmtAgo(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return 'never'
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000))
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  return `${Math.round(s / 86400)} d ago`
}

/** Today's date in Manila as YYYY-MM-DD */
export function manilaToday(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: TZ })
}

export function num(v: number | string | null | undefined, digits = 1): string {
  if (v === null || v === undefined || v === '') return '—'
  const n = Number(v)
  return Number.isFinite(n) ? n.toFixed(digits) : '—'
}

/** Plain signal word for farmers (dBm stays in technical details). */
export function rssiQuality(rssi: number | null | undefined): string {
  if (rssi === null || rssi === undefined) return '—'
  return rssi >= -60 ? 'Strong' : rssi >= -70 ? 'Good' : rssi >= -80 ? 'Fair' : 'Weak'
}

export function rssiLabel(rssi: number | null | undefined): string {
  if (rssi === null || rssi === undefined) return '—'
  if (rssi >= -60) return `${rssi} dBm (strong)`
  if (rssi >= -70) return `${rssi} dBm (good)`
  if (rssi >= -80) return `${rssi} dBm (fair)`
  return `${rssi} dBm (weak)`
}
