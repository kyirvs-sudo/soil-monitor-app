import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import {
  CartesianGrid, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { supabase } from '../lib/supabase'
import { useDevice } from '../lib/device'
import { PH_ACIDIC_BELOW, PH_PREFERRED_MAX } from '../lib/classify'
import { TZ } from '../lib/format'
import { fetchCurrentSettings } from '../lib/settings'
import { CalibrateTip } from '../components/CalibrateTip'
import { Icon } from '../components/icons'
import { useTokenColors } from '../components/theme'
import { tr } from '../lib/i18n'
import { Details, ErrorBanner, Loading, PageTitle, Settle, StateBanner } from '../components/ui'
import { useLatestReading } from '../lib/hooks'

type RangeKey = '24h' | '7d' | '30d' | '90d'
// Plain names for farmers; "long" is used in sentences ("last 7 days").
const RANGES: { key: RangeKey; label: string; long: string; hours: number; daily: boolean; hourly?: boolean }[] = [
  { key: '24h', label: 'Day', long: '24 hours', hours: 24, daily: false },
  { key: '7d', label: 'Week', long: '7 days', hours: 168, daily: false, hourly: true },
  { key: '30d', label: 'Month', long: '30 days', hours: 720, daily: true },
  { key: '90d', label: '90 days', long: '90 days', hours: 2160, daily: true },
]
const MAX_POINTS = 240
const PAGE = 1000
const PARALLEL = 4

interface Pt { t: number; ph: number | null; moist: number | null; phUnv?: number | null }   // phUnv: pH taken outside a valid calibration
interface Ev { t: number; label: string }

/** Calibrations and crop entries in the window, marked on the pH chart so changes in the line have a reason. */
/** Periods when the pH probe had a valid calibration: [cal_date, cal_date + expiry_days). */
async function fetchCalWindows(deviceId: string): Promise<[number, number][]> {
  const { data, error } = await supabase.from('calibration_log').select('cal_date,expiry_days').eq('device_id', deviceId)
  if (error) throw new Error(error.message)
  return ((data ?? []) as { cal_date: string; expiry_days: number | null }[]).map((c) => {
    const start = new Date(`${c.cal_date}T00:00:00+08:00`).getTime()
    return [start, start + (c.expiry_days ?? 30) * 86400000] as [number, number]
  })
}

async function fetchEvents(deviceId: string, startMs: number): Promise<Ev[]> {
  const sinceDate = new Date(startMs).toLocaleDateString('en-CA', { timeZone: TZ })
  const [cal, crop] = await Promise.all([
    supabase.from('calibration_log').select('cal_date').eq('device_id', deviceId).gte('cal_date', sinceDate),
    supabase.from('crop_inputs').select('observed_at').eq('device_id', deviceId).gte('observed_at', new Date(startMs).toISOString()),
  ])
  const out: Ev[] = []
  for (const c of (cal.data ?? []) as { cal_date: string }[]) out.push({ t: new Date(`${c.cal_date}T00:00:00+08:00`).getTime(), label: 'Calibrated' })
  for (const c of (crop.data ?? []) as { observed_at: string }[]) out.push({ t: new Date(c.observed_at).getTime(), label: 'Crop updated' })
  return out
}

/** Raw readings in the window (paged: PostgREST returns max 1000 rows per request). */
async function fetchRaw(deviceId: string, sinceIso: string): Promise<Pt[]> {
  const rows: { received_at: string; recorded_at: string | null; ph_value: number | null; ph_stable: boolean | null;
    ph_status: string | null; moisture_pct: number | null }[] = []
  const page = async (from: number) => {
    const { data, error } = await supabase.from('readings')
      .select('received_at,recorded_at,ph_value,ph_stable,ph_status,moisture_pct')
      .eq('device_id', deviceId).gte('received_at', sinceIso)
      .order('received_at', { ascending: true }).range(from, from + PAGE - 1)
    if (error) throw new Error(error.message)
    return data
  }
  // Pages are fetched PARALLEL at a time: a week of 1-minute readings is ~3 round trips on mobile data, not ~11.
  for (let from = 0; from < 20000; from += PAGE * PARALLEL) {
    const batch = await Promise.all(Array.from({ length: PARALLEL }, (_, i) => page(from + i * PAGE)))
    let done = false
    for (const data of batch) { rows.push(...data); if (data.length < PAGE) { done = true; break } }
    if (done) break
  }
  // Only settled, valid pH goes on the chart (same filter as readings_daily).
  return rows.map((r) => ({
    t: new Date(r.recorded_at ?? r.received_at).getTime(),
    ph: r.ph_status === 'OK' && r.ph_stable !== false && r.ph_value !== null ? Number(r.ph_value) : null,
    moist: r.moisture_pct === null ? null : Number(r.moisture_pct),
  }))
}

/** Hourly averages (readings_hourly view). Returns null if the view is not in the database yet. */
async function fetchHourly(deviceId: string, sinceIso: string): Promise<Pt[] | null> {
  const { data, error } = await supabase.from('readings_hourly')
    .select('hour,ph_avg,moisture_avg').eq('device_id', deviceId)
    .gte('hour', sinceIso).order('hour')
  if (error) return null   // view missing (migration not applied): caller falls back to raw readings
  return data.map((d) => ({
    t: new Date(d.hour).getTime() + 1800e3,   // plot at the middle of the hour
    ph: d.ph_avg === null ? null : Number(d.ph_avg),
    moist: d.moisture_avg === null ? null : Number(d.moisture_avg),
  }))
}

async function fetchDaily(deviceId: string, sinceDate: string): Promise<Pt[]> {
  const { data, error } = await supabase.from('readings_daily')
    .select('day_local,ph_avg,moisture_avg').eq('device_id', deviceId)
    .gte('day_local', sinceDate).order('day_local')
  if (error) throw new Error(error.message)
  return data.map((d) => ({
    t: new Date(`${d.day_local}T12:00:00+08:00`).getTime(),
    ph: d.ph_avg === null ? null : Number(d.ph_avg),
    moist: d.moisture_avg === null ? null : Number(d.moisture_avg),
  }))
}

/** Average into at most MAX_POINTS time buckets so phones stay fast. */
function downsample(pts: Pt[], startMs: number, endMs: number, max = MAX_POINTS): Pt[] {
  if (pts.length <= max) return pts
  const w = (endMs - startMs) / max
  const b = new Map<number, { t: number; ph: number[]; m: number[] }>()
  for (const p of pts) {
    const k = Math.floor((p.t - startMs) / w)
    const e = b.get(k) ?? { t: startMs + (k + 0.5) * w, ph: [], m: [] }
    if (p.ph !== null) e.ph.push(p.ph)
    if (p.moist !== null) e.m.push(p.moist)
    b.set(k, e)
  }
  const avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null)
  return [...b.values()].sort((a, c) => a.t - c.t).map((e) => ({ t: e.t, ph: avg(e.ph), moist: avg(e.m) }))
}

/** Day: the hour. Week: the weekday. Longer: the date. */
function fmtTick(t: number, hours: number) {
  const o: Intl.DateTimeFormatOptions = hours <= 24 ? { timeZone: TZ, hour: 'numeric' }
    : hours <= 168 ? { timeZone: TZ, weekday: 'short' } : { timeZone: TZ, month: 'short', day: 'numeric' }
  return new Date(t).toLocaleString('en-PH', o)
}

/** Ticks on round Philippine times (UTC+8, no daylight saving): every 6 hours for a day, every midnight for a week,
 *  every 7 days back from today for a month, the 1st of each month for longer. */
const PH_OFFSET = 8 * 3600e3, DAY = 24 * 3600e3
function roundTicks(t0: number, t1: number, hours: number): number[] | undefined {
  if (t1 <= t0) return undefined
  const out: number[] = []
  if (hours <= 168) {
    const step = hours <= 24 ? 6 * 3600e3 : DAY
    for (let t = Math.ceil((t0 + PH_OFFSET) / step) * step - PH_OFFSET; t <= t1; t += step) out.push(t)
  } else if (hours <= 720) {
    for (let t = Math.floor((t1 + PH_OFFSET) / DAY) * DAY - PH_OFFSET; t >= t0; t -= 7 * DAY) out.unshift(t)
  } else {
    const d = new Date(t0 + PH_OFFSET)
    for (let m = d.getUTCMonth(); ; m++) {
      const t = Date.UTC(d.getUTCFullYear(), m, 1) - PH_OFFSET
      if (t > t1) break
      if (t >= t0) out.push(t)
    }
  }
  return out.filter((t) => t - t0 > 0.07 * (t1 - t0))   // a label right at the left edge would be cut off
}
/** Time with no readings at all (device off or offline) has no rows, so the line would run straight across it. An empty point
 *  in each such stretch breaks the line; one at the end shows that the readings stopped. Hours and days are evenly spaced;
 *  single readings come at the device's own pace, so there a gap is 2.5 times the usual spacing, and at least 10 minutes. */
function withGaps(pts: Pt[], end: number, step: number | null): Pt[] {
  if (!pts.length) return pts
  const d = pts.slice(1).map((p, i) => p.t - pts[i].t).sort((a, b) => a - b)
  const max = step ? step * 1.5 : Math.max(600e3, 2.5 * (d[Math.floor(d.length / 2)] ?? 0))
  const out: Pt[] = []
  pts.forEach((p, i) => {
    if (i && p.t - pts[i - 1].t > max) out.push({ t: (p.t + pts[i - 1].t) / 2, ph: null, moist: null })
    out.push(p)
  })
  if (end - pts[pts.length - 1].t > max) out.push({ t: end, ph: null, moist: null })
  return out
}

function fmtTip(t: number, daily: boolean) {
  return new Date(t).toLocaleString('en-PH', daily
    ? { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric' }
    : { timeZone: TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

// Colours come from the src/index.css tokens (Recharts needs literal values, so they are read at runtime).
// One hue on the data (forest) for both series; the kuhol-pink mark only on the latest reading, ringed in the card colour.
const CHART_TOKENS = ['forest', 'forest-100', 'ink2', 'muted', 'card', 'deep', 'mark'] as const

/** The touched point: its value, then when. Same card look as the rest of the app. */
function Tip({ active, payload, label, unit, digits, daily }: {
  active?: boolean; payload?: { value?: unknown; dataKey?: unknown }[]; label?: unknown; unit: string; digits: number; daily: boolean
}) {
  const p = payload?.find((x) => x.value !== null && x.value !== undefined)
  if (!active || !p) return null
  return (
    <div className="pop-shadow rounded-field bg-card px-3 py-2 text-deep">
      <p className="text-lg leading-tight font-bold tabular-nums">{Number(p.value).toFixed(digits)}{unit}</p>
      <p className="text-sm whitespace-nowrap text-ink2">{p.dataKey === 'phUnv' && `${tr('history.noneVerified')} · `}{fmtTip(Number(label), daily)}</p>
    </div>
  )
}

/** A line over its good range. Like the rulers on Home, the axis names only what matters: the range's two limits and the ends. */
function Chart({ data, dataKey, unit, latestLabel, daily, hours, band, bandLabel, summary, events = [] }: {
  data: Pt[]; dataKey: 'ph' | 'moist'; unit: string; latestLabel: string
  daily: boolean; hours: number; band?: [number, number]; bandLabel: string; summary: string; events?: Ev[]
}) {
  const t = useTokenColors(CHART_TOKENS)
  const reduceMotion = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
  const INK = t.ink2, GRID = t.muted, CARD = t.card, MARK = t.mark, DEEP = t.deep
  // Chart text is SVG, so it is sized here: it follows the phone's text size like the rest of the page (to 1.5 times, past which it would not fit).
  const zoom = Math.min(1.5, Math.max(1, parseFloat(getComputedStyle(document.documentElement).fontSize) / 16 || 1)), FS = 15 * zoom
  const digits = dataKey === 'ph' ? 1 : 0   // same precision as Home
  const t0 = data[0]?.t ?? 0, t1 = data[data.length - 1]?.t ?? 0
  const inView = events.filter((e) => e.t >= t0 && e.t <= t1).sort((x, y) => x.t - y.t)
  const cals = inView.filter((e) => e.label === 'Calibrated'), crops = inView.filter((e) => e.label !== 'Calibrated')
  // The latest point of all, calibrated or not: marking the last calibrated one would put "now" weeks back on the chart.
  const unv = (p: Pt) => dataKey === 'ph' ? p.phUnv ?? null : null
  let lastIdx = -1
  data.forEach((p, i) => { if (p[dataKey] !== null || unv(p) !== null) lastIdx = i })
  // pH: half a unit either side of the good range, so a small drift shows. Opened up in half units when a reading falls outside.
  const vals = data.flatMap((p) => [p[dataKey], dataKey === 'ph' ? p.phUnv ?? null : null]).filter((v): v is number => v !== null)
  const dom: [number, number] = dataKey === 'ph' && band
    ? [Math.min(band[0] - 0.5, Math.floor(Math.min(...vals) * 2) / 2), Math.max(band[1] + 0.5, Math.ceil(Math.max(...vals) * 2) / 2)] : [0, 100]
  const span = dom[1] - dom[0]
  // An end is left out when a limit sits too close to it for both numbers to be read.
  const yTicks = band ? [...(band[0] - dom[0] >= span * 0.1 ? [dom[0]] : []), ...band, ...(dom[1] - band[1] >= span * 0.1 ? [dom[1]] : [])] : [0, 50, 100]
  const latest = lastIdx < 0 ? null : Number(data[lastIdx][dataKey] ?? unv(data[lastIdx]))
  const latestUnv = lastIdx >= 0 && data[lastIdx][dataKey] === null   // hollow mark, as on Home: the probe says this, but it may be wrong
  const has = (i: number) => data[i] !== undefined && data[i][dataKey] !== null
  return (
    <div className="w-full min-w-0" role="figure" aria-label={summary}>
    {/* The legend sits above the plot, where the line can never cross it. */}
    <div className="mb-2 flex flex-wrap items-center justify-between gap-x-4 text-sm font-semibold text-ink2">
      {band && <span aria-hidden="true" className="flex items-center gap-2"><span className="h-3 w-5 rounded-[3px] bg-forest-100 ring-1 ring-forest/30" />{bandLabel}</span>}
      {latest !== null && (
        <span className="flex items-center gap-2 tabular-nums"><span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${latestUnv ? 'border-2 border-mark' : 'bg-mark'}`} />{latestLabel} {latest.toFixed(digits)}{unit}</span>
      )}
    </div>
    <ResponsiveContainer width="100%" height={170 + 40 * zoom}>
      <LineChart data={data} margin={{ top: 10, right: 0, bottom: 0, left: 4 }}>
        {band && <ReferenceArea y1={band[0]} y2={band[1]} fill={t['forest-100']} fillOpacity={1} stroke="none" />}
        <CartesianGrid stroke={GRID} vertical={false} />
        {/* The two limits are drawn in forest, so the range still shows when sun washes out the tint. */}
        {band?.map((y) => <ReferenceLine key={`limit${y}`} y={y} stroke={t.forest} strokeOpacity={0.6} strokeWidth={1} />)}
        {/* Calibrations: a thin line each, the newest one named. Crop updates: short marks on the baseline (they come weekly, so
            a name on each would cover the line); the key is under the chart. */}
        {cals.map((e, i) => (
          <ReferenceLine key={`cal${e.t}`} x={e.t} stroke={INK} strokeWidth={1}
            label={i === cals.length - 1 ? { value: e.label, position: e.t - t0 < 0.4 * (t1 - t0) ? 'insideTopLeft' : 'insideTopRight', fill: INK, fontSize: FS, fontWeight: 600 } : undefined} />
        ))}
        {crops.map((e) => (
          <ReferenceLine key={`crop${e.t}`} stroke={DEEP} strokeWidth={3} segment={[{ x: e.t, y: dom[0] }, { x: e.t, y: dom[0] + span * 0.06 }]} />
        ))}
        <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} ticks={roundTicks(t0, t1, hours)}
          tickFormatter={(x) => fmtTick(x, hours)} tick={{ fill: INK, fontSize: FS }} tickMargin={6}
          axisLine={{ stroke: DEEP, strokeWidth: 2 }} tickLine={false} interval="equidistantPreserveStart" minTickGap={6} />
        <YAxis orientation="right" domain={dom} ticks={yTicks} interval={0} width={40 * zoom} axisLine={false} tickLine={false} allowDataOverflow
          tick={({ x, y, payload }: { x?: number | string; y?: number | string; payload?: { value: number } }) => {
            const v = payload?.value ?? 0, limit = !!band && band.includes(v)
            return <text x={Number(x)} y={Number(y)} dy="0.35em" fontSize={FS} fontWeight={limit ? 700 : 400} fill={limit ? DEEP : INK}>{Number(v.toFixed(1))}</text>
          }} />
        {/* Pinned to the top of the plot, so it does not sit on the point being touched. */}
        <Tooltip cursor={{ stroke: DEEP, strokeWidth: 1 }} isAnimationActive={false} position={{ y: 0 }}
          content={<Tip unit={unit} digits={digits} daily={daily} />} />
        {dataKey === 'ph' && data.some((p) => p.phUnv != null) && (
          <Line type="linear" dataKey="phUnv" stroke={INK} strokeWidth={2} strokeDasharray="2 5" strokeLinecap="round" connectNulls={false}
            dot={(p: { cx?: number; cy?: number; index?: number }) => p.index === lastIdx && latestUnv && p.cx !== undefined && p.cy !== undefined
              ? <circle key={`u${p.index}`} cx={p.cx} cy={p.cy} r={5} fill={CARD} stroke={MARK} strokeWidth={2.5} /> : <g key={`u${p.index}`} />}
            activeDot={{ r: 5, fill: INK, stroke: CARD, strokeWidth: 2 }} isAnimationActive={false} />
        )}
        {/* New data draws in left to right, once per range load (History does not poll, so it never replays by itself).
            Recharts animates in JS, which the global reduced-motion CSS rule cannot reach: switch it off explicitly. */}
        <Line type="linear" dataKey={dataKey} stroke={t.forest} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" connectNulls={false}
          isAnimationActive={!reduceMotion} animationDuration={400} animationEasing={'cubic-bezier(0.23, 1, 0.32, 1)' as 'ease-out'}
          dot={(p: { cx?: number; cy?: number; index?: number; value?: unknown }) => {
            const i = p.index ?? -1
            if (p.cx === undefined || p.cy === undefined || p.value === null || p.value === undefined) return <g key={`d${i}`} />
            // The pink mark is the latest reading; the legend above the plot gives its value.
            if (i === lastIdx) return <circle key={`d${i}`} cx={p.cx} cy={p.cy} r={6} fill={MARK} stroke={CARD} strokeWidth={2.5} />
            // A reading with a gap on both sides has no line: without a dot it would be invisible.
            return has(i - 1) || has(i + 1) ? <g key={`d${i}`} /> : <circle key={`d${i}`} cx={p.cx} cy={p.cy} r={2.5} fill={t.forest} />
          }}
          activeDot={{ r: 6, stroke: CARD, strokeWidth: 2 }} />
      </LineChart>
    </ResponsiveContainer>
    {crops.length > 0 && (
      <p className="mt-2 flex items-center gap-2 text-sm font-semibold text-ink2"><span aria-hidden="true" className="ml-1 h-3 w-[3px] bg-deep" />Crop updated</p>
    )}
    </div>
  )
}

export default function History() {
  const { deviceId } = useDevice()
  const [range, setRange] = useState<RangeKey>('24h')
  const [pts, setPts] = useState<Pt[]>([])
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [attempt, setAttempt] = useState(0)   // bumped by "Try again"
  const cfg = RANGES.find((r) => r.key === range)!
  // Tells "nothing in this period" apart from "this device has never reported" (quiet poll, no realtime channel).
  const { reading: latest, loading: latestLoading } = useLatestReading(deviceId, 60000, false)

  // Which paddy and range the charts on screen belong to: they are never left up under another one's label.
  const shown = useRef({ deviceId, range })
  useEffect(() => {
    let alive = true
    if (shown.current.deviceId !== deviceId) setPts([])
    const end = Date.now(), start = end - cfg.hours * 3600e3
    setLoading(true); setError(null)
    const p = cfg.daily
      ? fetchDaily(deviceId, new Date(start).toLocaleDateString('en-CA', { timeZone: TZ }))
      : cfg.hourly
        ? fetchHourly(deviceId, new Date(start).toISOString())
          .then((x) => x ?? fetchRaw(deviceId, new Date(start).toISOString()).then((r) => downsample(r, start, end, cfg.hours)))
        : fetchRaw(deviceId, new Date(start).toISOString()).then((x) => downsample(x, start, end))
    p.then((x) => { if (alive) { shown.current = { deviceId, range }; setPts(withGaps(x, end, cfg.daily ? DAY : cfg.hourly ? 3600e3 : null)) } })
      .catch((e) => {
        if (!alive) return
        setError(String(e.message ?? e))
        if (shown.current.deviceId !== deviceId || shown.current.range !== range) setPts([])
      })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [deviceId, range, cfg.hours, cfg.daily, cfg.hourly, attempt])

  // The device's own levels (same rule as Home), so both charts agree with the status on the Home screen.
  const [phBand, setPhBand] = useState<[number, number]>([PH_ACIDIC_BELOW, PH_PREFERRED_MAX])
  const [moistBand, setMoistBand] = useState<[number, number] | null>(null)
  useEffect(() => {
    let alive = true
    fetchCurrentSettings(deviceId).then((c) => {
      if (!alive) return
      const m = c?.settings.moisture, q = c?.settings.ph
      setMoistBand(m && m.low_pct >= 0 && m.high_pct >= 0 ? [m.low_pct, m.high_pct] : null)   // below 0 = not set
      setPhBand(q && q.acidic_below >= 3 && q.preferred_max > q.acidic_below && q.preferred_max <= 9
        ? [q.acidic_below, q.preferred_max] : [PH_ACIDIC_BELOW, PH_PREFERRED_MAX])
    }).catch(() => { if (alive) { setMoistBand(null); setPhBand([PH_ACIDIC_BELOW, PH_PREFERRED_MAX]) } })
    return () => { alive = false }
  }, [deviceId])

  // null = unknown (fetch failed): then nothing is marked, rather than everything.
  const [calWin, setCalWin] = useState<[number, number][] | null>(null)
  const [calFailed, setCalFailed] = useState(false)   // then the page says so, and gives no share in range
  useEffect(() => {
    let alive = true
    fetchCalWindows(deviceId).then((w) => { if (alive) { setCalWin(w); setCalFailed(false) } }).catch(() => { if (alive) { setCalWin(null); setCalFailed(true) } })
    return () => { alive = false }
  }, [deviceId, attempt])
  // pH taken while the calibration had expired (or before any) moves to a dotted series and out of the stats.
  const view = useMemo<Pt[]>(() => calWin === null ? pts : pts.map((p) => {
    if (p.ph === null || calWin.some(([a, b]) => p.t >= a && p.t < b)) return p
    return { ...p, phUnv: p.ph, ph: null }
  }), [pts, calWin])
  const hasUnverified = view.some((p) => p.phUnv != null)
  const hasGaps = view.some((p) => p.ph === null && p.phUnv == null)

  const [events, setEvents] = useState<Ev[]>([])
  useEffect(() => {
    let alive = true
    fetchEvents(deviceId, Date.now() - cfg.hours * 3600e3).then((e) => { if (alive) setEvents(e) }).catch(() => { if (alive) setEvents([]) })
    return () => { alive = false }
  }, [deviceId, cfg.hours])

  // Longer ranges plot averages: the page says so everywhere a number could be taken for a single reading.
  const per = cfg.daily ? 'day' : cfg.hourly ? 'hour' : null

  const stats = useMemo(() => {
    const ph = view.map((p) => p.ph).filter((v): v is number => v !== null)
    const m = view.map((p) => p.moist).filter((v): v is number => v !== null)
    const avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null)
    // Points are evenly spaced in time (buckets, hours or days), so the share of points is the share of time.
    const share = (a: number[], lo: number, hi: number) => (a.length ? Math.round((100 * a.filter((v) => v >= lo && v <= hi).length) / a.length) : null)
    return { phAvg: avg(ph), phMin: ph.length ? Math.min(...ph) : null, phMax: ph.length ? Math.max(...ph) : null,
      phIn: share(ph, phBand[0], phBand[1]),
      mAvg: avg(m), mMin: m.length ? Math.min(...m) : null, mMax: m.length ? Math.max(...m) : null,
      mIn: moistBand ? share(m, moistBand[0], moistBand[1]) : null }
  }, [view, moistBand, phBand])

  return (
    <>
      <PageTitle>{tr('history.title')}</PageTitle>
      <div role="group" aria-label="Time range" className="on-band grid grid-cols-4 rounded-btn bg-white/12 p-1">
        {/* The selected highlight slides to the tapped range instead of jumping (moving on screen: ease-in-out). */}
        <span aria-hidden="true"
          className="absolute inset-y-1 left-1 w-[calc((100%-0.5rem)/4)] rounded-[0.625rem] bg-white [translate:var(--at)_0] transition-[translate] duration-[250ms] ease-in-out"
          style={{ '--at': `${RANGES.findIndex((x) => x.key === range) * 100}%` } as CSSProperties} />
        {RANGES.map((r) => (
          <button key={r.key} onClick={() => setRange(r.key)} aria-pressed={range === r.key}
            className={`relative min-h-11 rounded-[0.625rem] px-0.5 text-[length:min(var(--text-base),4.7vw)] leading-tight font-bold tabular-nums transition-[background-color,color,scale] duration-[160ms] ease-out active:scale-[0.97] ${range === r.key ? 'text-band-top' : 'text-white active:bg-white/12'}`}>
            {r.label}
          </button>
        ))}
      </div>
      {error && <ErrorBanner raw={error} lead="Could not load history" onRetry={() => setAttempt((n) => n + 1)} />}
      {loading && pts.length === 0 && <Loading height="h-72" />}
      {!loading && !error && pts.length === 0 && !latestLoading && (
        <StateBanner kind="nodata" title={latest ? `No readings in ${cfg.long}` : 'No readings yet'}
          action={latest && range !== '90d' ? { label: 'Show 90 days', onClick: () => setRange('90d'), icon: 'arrow-right' }
            : { label: tr('home.checkAgain'), onClick: () => setAttempt((n) => n + 1) }} />
      )}

      {pts.length > 0 && (
        // While a new range loads, the old charts stay put and dim: no pill pushing them down, no jump.
        <div aria-busy={loading || undefined} className={`space-y-4 transition-opacity duration-150 ease-out ${loading ? 'opacity-50' : 'opacity-100'}`}>
          <section className="card space-y-1">
            <h2 className="text-base font-semibold text-ink2">{tr('home.soilPh')}{per && ` · ${tr(`history.avg.${per}`)}`}</h2>
            <p className="text-xl font-bold text-deep">
              {calFailed ? tr('history.calFailed') : stats.phIn === null ? (hasUnverified ? tr('history.noneVerified') : 'No settled readings') : <><Settle value={`${stats.phIn}`} className="tabular-nums">{stats.phIn}%</Settle> {tr(`history.${hasUnverified ? 'verifiedInRange' : 'inPreferred'}${per ? `.${per}` : ''}`)}</>}
            </p>
            {stats.phAvg !== null ? (
              <p className="pb-2 text-base tabular-nums text-ink2">
                Low {stats.phMin!.toFixed(1)} · Avg {stats.phAvg.toFixed(1)} · High {stats.phMax!.toFixed(1)}
              </p>
            ) : <div className="pb-2" />}
            <Chart key={`${range}-${pts.length}-${pts[0]?.t ?? 0}`} data={view} dataKey="ph" unit="" latestLabel={tr(`history.latest${per ? `.${per}` : ''}`)} band={phBand} bandLabel={tr('history.good')}
              daily={cfg.daily} hours={cfg.hours} events={events}
              summary={calFailed ? `Soil pH chart, last ${cfg.long}. Calibration could not be checked, so these readings may be wrong.` : stats.phAvg === null ? `Soil pH chart, last ${cfg.long}: no settled readings.`
                : `Soil pH chart, last ${cfg.long}: in the preferred range ${phBand[0]} to ${phBand[1]} ${stats.phIn}% of the time${hasUnverified ? ' (readings taken while calibration had expired are not counted)' : ''}; average ${stats.phAvg.toFixed(1)}, low ${stats.phMin!.toFixed(1)}, high ${stats.phMax!.toFixed(1)}.`} />
            {calFailed && (
              <div className="pt-1 text-base text-ink2">
                <p>{tr('history.calFailedHint')}</p>
                <button type="button" onClick={() => setAttempt((n) => n + 1)} className="-ml-1 inline-flex min-h-12 items-center gap-1.5 px-1 font-bold text-forest">Try again<Icon name="refresh" size={18} /></button>
              </div>
            )}
            {hasUnverified && (
              <p className="flex items-center gap-2 pt-1 text-sm font-semibold text-ink2">
                <span aria-hidden="true" className="w-5 shrink-0 border-t-[3px] border-dotted border-ink2" />
                {tr('history.unverified')}
              </p>
            )}
            {/* Only while the probe still needs it: old uncalibrated readings need no action today. */}
            {hasUnverified && latest?.device_id === deviceId && latest.cal_expired && <div className="mt-3 -mb-3 border-t border-line"><CalibrateTip /></div>}
          </section>
          <section className="card space-y-1">
            <h2 className="text-base font-semibold text-ink2">{tr('home.soilMoisture')}{per && ` · ${tr(`history.avg.${per}`)}`}</h2>
            <p className="text-xl font-bold text-deep">
              {stats.mAvg === null ? 'No readings' : stats.mIn !== null
                ? <><Settle value={`${stats.mIn}`} className="tabular-nums">{stats.mIn}%</Settle> {tr(`history.inPreferred${per ? `.${per}` : ''}`)}</>
                : <><span className="tabular-nums">{stats.mAvg.toFixed(0)}%</span> average</>}
            </p>
            <p className="pb-2 text-base tabular-nums text-ink2">
              {stats.mAvg === null ? '' : `Low ${stats.mMin!.toFixed(0)} · Avg ${stats.mAvg.toFixed(0)} · High ${stats.mMax!.toFixed(0)} %`}
            </p>
            <Chart key={`${range}-${pts.length}-${pts[0]?.t ?? 0}`} data={view} dataKey="moist" unit=" %" latestLabel={tr(`history.latest${per ? `.${per}` : ''}`)}
              band={moistBand ?? undefined} bandLabel={tr('moist.scale.ok')}
              daily={cfg.daily} hours={cfg.hours}
              summary={stats.mAvg === null ? `Soil moisture chart, last ${cfg.long}: no readings.`
                : `Soil moisture chart, last ${cfg.long}: average ${stats.mAvg.toFixed(0)} %, low ${stats.mMin!.toFixed(0)} %, high ${stats.mMax!.toFixed(0)} %.${moistBand ? ` Normal range ${moistBand[0]} to ${moistBand[1]} %.` : ''}`} />
          </section>
          <Details label={tr('history.about')} className="card py-1">
            <p>{cfg.daily ? 'One point per day (daily average).' : cfg.hourly ? 'One point per hour (hourly average).' : 'Readings, averaged over a few minutes when there are many.'} Philippine time.</p>
            {hasGaps && <p>{tr('history.gaps')}</p>}
            {hasUnverified && <p>Dotted line: taken while the pH calibration had expired, so not counted in the percentage.</p>}
          </Details>
        </div>
      )}
    </>
  )
}
