import { useEffect, useMemo, useState } from 'react'
import {
  CartesianGrid, Line, LineChart, ReferenceArea, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { supabase } from '../lib/supabase'
import { useDevice } from '../lib/device'
import { TZ } from '../lib/format'
import { Alert, Loading, PageTitle, StateBanner } from '../components/ui'

type RangeKey = '6h' | '24h' | '7d' | '30d' | '90d'
const RANGES: { key: RangeKey; label: string; hours: number; daily: boolean }[] = [
  { key: '6h', label: '6 h', hours: 6, daily: false },
  { key: '24h', label: '24 h', hours: 24, daily: false },
  { key: '7d', label: '7 d', hours: 168, daily: false },
  { key: '30d', label: '30 d', hours: 720, daily: true },
  { key: '90d', label: '90 d', hours: 2160, daily: true },
]
const MAX_POINTS = 240
const PAGE = 1000

interface Pt { t: number; ph: number | null; moist: number | null }

/** Raw readings in the window (paged: PostgREST returns max 1000 rows per request). */
async function fetchRaw(deviceId: string, sinceIso: string): Promise<Pt[]> {
  const rows: { received_at: string; recorded_at: string | null; ph_value: number | null; ph_stable: boolean | null;
    ph_status: string | null; moisture_pct: number | null }[] = []
  for (let from = 0; from < 20000; from += PAGE) {
    const { data, error } = await supabase.from('readings')
      .select('received_at,recorded_at,ph_value,ph_stable,ph_status,moisture_pct')
      .eq('device_id', deviceId).gte('received_at', sinceIso)
      .order('received_at', { ascending: true }).range(from, from + PAGE - 1)
    if (error) throw new Error(error.message)
    rows.push(...data)
    if (data.length < PAGE) break
  }
  // Only settled, valid pH goes on the chart (same filter as readings_daily).
  return rows.map((r) => ({
    t: new Date(r.recorded_at ?? r.received_at).getTime(),
    ph: r.ph_status === 'OK' && r.ph_stable !== false && r.ph_value !== null ? Number(r.ph_value) : null,
    moist: r.moisture_pct === null ? null : Number(r.moisture_pct),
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
function downsample(pts: Pt[], startMs: number, endMs: number): Pt[] {
  if (pts.length <= MAX_POINTS) return pts
  const w = (endMs - startMs) / MAX_POINTS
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

function fmtTick(t: number, daily: boolean, hours: number) {
  const o: Intl.DateTimeFormatOptions = daily || hours > 24
    ? { timeZone: TZ, month: 'short', day: 'numeric' }
    : { timeZone: TZ, hour: 'numeric', minute: '2-digit' }
  return new Date(t).toLocaleString('en-PH', o)
}
function fmtTip(t: number, daily: boolean) {
  return new Date(t).toLocaleString('en-PH', daily
    ? { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric' }
    : { timeZone: TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

// Palette mirrors src/index.css tokens (Recharts needs literal colors).
const INK = '#4A5549', GRID = '#D6C7AC', CARD = '#FBF7F0', ACCENT = '#B9A6F5', DEEP = '#1F3D27'

function Chart({ data, dataKey, color, unit, domain, daily, hours, band }: {
  data: Pt[]; dataKey: 'ph' | 'moist'; color: string; unit: string; domain: [number, number]
  daily: boolean; hours: number; band?: [number, number]
}) {
  const digits = dataKey === 'ph' ? 2 : 1
  let lastIdx = -1
  data.forEach((p, i) => { if (p[dataKey] !== null) lastIdx = i })
  return (
    <div className="w-full min-w-0 overflow-hidden">
    <ResponsiveContainer width="100%" height={220}>
      <LineChart data={data} margin={{ top: 8, right: 20, bottom: 0, left: -16 }}>
        <CartesianGrid stroke={GRID} vertical={false} />
        {band && <ReferenceArea y1={band[0]} y2={band[1]} fill="#DCE8D6" fillOpacity={0.75} stroke="none"
          label={{ value: 'Preferred 5.5–6.5', position: 'insideTopLeft', fill: '#2F5D3A', fontSize: 12, fontWeight: 600 }} />}
        <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']}
          tickFormatter={(t) => fmtTick(t, daily, hours)} tick={{ fill: INK, fontSize: 13 }}
          stroke={GRID} minTickGap={40} />
        <YAxis domain={domain} tick={{ fill: INK, fontSize: 13 }} stroke={GRID} allowDataOverflow />
        <Tooltip
          labelFormatter={(t) => fmtTip(Number(t), daily)}
          formatter={(v) => [v === null || v === undefined ? '—' : `${Number(v).toFixed(digits)}${unit}`,
            dataKey === 'ph' ? 'pH' : 'Moisture']}
          cursor={{ stroke: INK, strokeDasharray: '3 3' }}
          contentStyle={{ borderRadius: 12, fontSize: 14, border: `1px solid ${GRID}`, background: CARD, color: '#1F3D27' }} />
        <Line type="monotone" dataKey={dataKey} stroke={color} strokeWidth={2.5} connectNulls={false} isAnimationActive={false}
          dot={(p: { cx?: number; cy?: number; index?: number; value?: unknown }) => {
            const last = p.index === lastIdx
            if (p.cx === undefined || p.cy === undefined || p.value === null || p.value === undefined || (!last && data.length >= 40))
              return <g key={`d${p.index}`} />
            return last
              ? <circle key={`d${p.index}`} cx={p.cx} cy={p.cy} r={6} fill={ACCENT} stroke={DEEP} strokeWidth={2} />  /* deep ring: lavender alone is 2:1 on cream */
              : <circle key={`d${p.index}`} cx={p.cx} cy={p.cy} r={3} fill={color} />
          }}
          activeDot={{ r: 6, stroke: CARD, strokeWidth: 2 }} />
      </LineChart>
    </ResponsiveContainer>
    </div>
  )
}

export default function History() {
  const { deviceId } = useDevice()
  const [range, setRange] = useState<RangeKey>('24h')
  const [pts, setPts] = useState<Pt[]>([])
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const cfg = RANGES.find((r) => r.key === range)!

  useEffect(() => {
    let alive = true
    const end = Date.now(), start = end - cfg.hours * 3600e3
    setLoading(true); setError(null)
    const p = cfg.daily
      ? fetchDaily(deviceId, new Date(start).toLocaleDateString('en-CA', { timeZone: TZ }))
      : fetchRaw(deviceId, new Date(start).toISOString()).then((x) => downsample(x, start, end))
    p.then((x) => { if (alive) setPts(x) })
      .catch((e) => { if (alive) setError(String(e.message ?? e)) })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [deviceId, cfg.hours, cfg.daily])

  const stats = useMemo(() => {
    const ph = pts.map((p) => p.ph).filter((v): v is number => v !== null)
    const m = pts.map((p) => p.moist).filter((v): v is number => v !== null)
    const avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null)
    return { phAvg: avg(ph), phMin: ph.length ? Math.min(...ph) : null, phMax: ph.length ? Math.max(...ph) : null, mAvg: avg(m) }
  }, [pts])

  return (
    <>
      <PageTitle>History</PageTitle>
      <div role="group" aria-label="Time range" className="flex gap-1.5">
        {RANGES.map((r) => (
          <button key={r.key} onClick={() => setRange(r.key)} aria-pressed={range === r.key}
            className={`min-h-11 flex-1 rounded-full text-base font-semibold transition-colors duration-150 ${range === r.key ? 'bg-card text-deep shadow-[0_4px_12px_-4px_rgba(0,0,0,0.3)]' : 'bg-white/12 text-white active:bg-white/20'}`}>
            {r.label}
          </button>
        ))}
      </div>
      {error && <Alert tone="error">{error}</Alert>}
      {loading && <Loading />}
      {!loading && !error && pts.length === 0 && (
        <StateBanner kind="nodata" title="No readings in this period">Pick a longer range, or check that the device is online.</StateBanner>
      )}

      {pts.length > 0 && (
        <>
          <section className="card space-y-1">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-lg font-semibold">Soil pH</h2>
              <span className="text-base font-semibold tabular-nums">Avg {stats.phAvg?.toFixed(2) ?? '—'}</span>
            </div>
            <p className="pb-2 text-sm tabular-nums text-ink2">
              Low {stats.phMin?.toFixed(2) ?? '—'} · High {stats.phMax?.toFixed(2) ?? '—'} · settled readings only
            </p>
            <Chart data={pts} dataKey="ph" color="#2F5D3A" unit="" domain={[3, 9]} band={[5.5, 6.5]}
              daily={cfg.daily} hours={cfg.hours} />
            <p className="pt-1 text-sm text-ink2">Gaps mean the reading was settling, the sensor had an error, or the device was offline.</p>
          </section>
          <section className="card space-y-1">
            <div className="flex items-baseline justify-between gap-2 pb-2">
              <h2 className="text-lg font-semibold">Soil moisture</h2>
              <span className="text-base font-semibold tabular-nums">Avg {stats.mAvg?.toFixed(1) ?? '—'} %</span>
            </div>
            <Chart data={pts} dataKey="moist" color="#23456E" unit=" %" domain={[0, 100]}
              daily={cfg.daily} hours={cfg.hours} />
          </section>
          <p className="text-center text-sm text-ink2">
            {cfg.daily ? 'One point per day (daily average)' : 'Times shown in Philippine time'}
          </p>
        </>
      )}
    </>
  )
}
