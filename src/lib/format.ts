// Display helpers. Everything is shown in Philippine time (Asia/Manila).
export const TZ = 'Asia/Manila'

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('en-PH', {
    timeZone: TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  })
}

/** "40 seconds ago", "3 hours ago" in full words, in the app's language (<html lang>), via Intl. */
export function fmtAgo(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return 'never'
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000))
  const lang = typeof document !== 'undefined' ? document.documentElement.lang || 'en' : 'en'
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'always' })
  if (s < 60) return rtf.format(-s, 'second')
  if (s < 3600) return rtf.format(-Math.round(s / 60), 'minute')
  if (s < 86400) return rtf.format(-Math.round(s / 3600), 'hour')
  return rtf.format(-Math.round(s / 86400), 'day')
}

/** A calendar date (YYYY-MM-DD) as "Dec 28", or "Dec 28, 2027" outside the current year. */
export function fmtDate(ymd: string | null | undefined): string {
  if (!ymd) return '—'
  const d = new Date(`${ymd.slice(0, 10)}T12:00:00+08:00`)
  if (Number.isNaN(d.getTime())) return ymd
  const sameYear = d.getFullYear() === new Date().getFullYear()
  return d.toLocaleDateString('en-PH', { timeZone: TZ, month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) })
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

/** A device interval in plain words: "30 seconds", "1 minute", "15 minutes", "1 hour". */
export function fmtInterval(sec: number): string {
  if (sec < 60) return `${sec} seconds`
  if (sec < 3600) { const m = Math.round(sec / 60); return m === 1 ? '1 minute' : `${m} minutes` }
  const h = Math.round(sec / 3600); return h === 1 ? '1 hour' : `${h} hours`
}
