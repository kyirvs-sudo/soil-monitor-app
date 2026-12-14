// Preview-only stand-in for src/lib/supabase.ts. Loaded by .taste-skill/mock/vite.config.ts,
// never by the real build. Scenario from the URL: ?s=ok (default) | alert | offline | empty
const S = new URLSearchParams(location.search).get('s') ?? 'ok'
const now = Date.now()
const iso = (ms: number) => new Date(ms).toISOString()
const DEV = 'node-01'

const settings = {
  device_id: DEV,
  features: { ph: true, moisture: true, sht30: true, ph_air_check: true, ph_air_discard: false },
  timing: { sample_interval_ms: 10000, upload_interval_ms: 60000 },
  ph: { cal_read_low: 4.12, cal_read_high: 6.95, cal_buf_low: 4, cal_buf_high: 6.86, cal_date: '2026-11-28',
    cal_expiry_days: 30, acidic_below: S === 'limits' ? 5 : 5.5, preferred_max: S === 'limits' ? 7 : 6.5, hysteresis: 0.1 },
  moisture: { raw_dry: 2870, raw_wet: 1190, low_pct: 35, high_pct: 85 },
}
const alert = S === 'alert', offline = S === 'offline'
const latest = S === 'empty' ? null : {
  id: 88412, device_id: DEV, boot_id: 14, seq: 2231, recorded_at: iso(now - 42e3), received_at: iso(now - (offline ? 4 * 864e5 : 40e3)),
  ts: iso(now - 42e3), settings_version: 7, fw_version: '0.9.3',
  ph_value: S === 'noph' ? null : offline ? 4.0 : S === 'edge' ? 2.4 : alert ? 5.12 : 5.84, ph_sensor: alert ? 5.31 : 5.97, ph_raw: 1832, ph_spread: 0.04,
  ph_class: alert ? 'ACIDIC' : 'PREFERRED', ph_status: S === 'noph' ? 'MODBUS_ERROR' : 'OK', ph_stable: !alert, ph_probe_in_air: false,
  ph_cal_status: alert ? 'EXPIRED' : 'OK', cal_expired: alert,
  moisture_raw: 1704, moisture_pct: alert ? 28 : 69, moisture_calibrated: true, moisture_class: alert ? 'DRY' : 'NORMAL', moisture_status: 'OK',
  air_temp_c: 31.4, air_rh: 74, wifi_rssi: -67, battery_v: null,
  name: 'Paddy 3 · north', location_name: 'Brgy Malamote, Kabacan', last_seen: offline ? iso(now - 4 * 864e5) : iso(now - 40e3), is_online: !offline,
}
const cal = { id: 3, calibrated_at: iso(now - 12 * 864e5), cal_date: alert ? '2026-10-20' : '2026-11-28', buf_low: 4, buf_high: 6.86,
  read_low: 4.12, read_high: 6.95, slope: 1.0106, offset: -0.164, expires_on: alert ? '2026-11-19' : '2026-12-28', is_expired: alert, settings_version: 6 }
const crop = { id: 21, device_id: DEV, observed_at: iso(now - 3 * 864e5), season: 'WET', crop_establishment: 'DWSR', sowing_date: '2026-10-21',
  growth_stage: 'TILLERING', lcc_reading: 3, water_condition: 'SATURATED', reference_type: null, reference_text: null, reference_date: null, notes: null, das: 50 }
const settingsRow = { id: 40, device_id: DEV, settings_version: 7, settings, updated_by: 'device', force: false, status: 'applied', device_error: null,
  applied_at: iso(now - 2 * 864e5), created_at: iso(now - 2 * 864e5) }

// pH drifts slowly with a daily wobble; moisture drains during the day and is topped up at 06:00.
function readingAt(t: number, i: number) {
  const h = ((t / 36e5) + 8) % 24
  const ph = 5.75 + 0.12 * Math.sin(t / 36e5 / 24 * 2 * Math.PI) + 0.03 * Math.sin(i * 1.7)
  const sinceIrr = (h - 6 + 24) % 24
  const moist = Math.max(20, 88 - sinceIrr * 1.9 + 1.5 * Math.sin(i))
  const settling = i % 97 < 4
  return { received_at: iso(t), recorded_at: iso(t - 2000), ph_value: +ph.toFixed(2), ph_stable: !settling, ph_status: 'OK', moisture_pct: +moist.toFixed(1) }
}
function daily(sinceDate: string) {
  const out = []
  for (let d = 89; d >= 0; d--) {
    const t = now - d * 864e5
    const day = new Date(t).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' })
    if (day < sinceDate) continue
    if (d === 40 || d === 41) continue // two offline days: honest gap
    out.push({ day_local: day, ph_avg: +(5.6 + 0.25 * Math.sin(d / 9) + 0.04 * Math.cos(d)).toFixed(2), moisture_avg: +(60 + 15 * Math.sin(d / 6)).toFixed(1) })
  }
  return out
}

type F = { col: string; op: string; val: unknown }
class Q {
  filters: F[] = []; lo = 0; hi = 1e9; single = false
  constructor(public table: string) {}
  select() { return this } order() { return this } limit() { return this }
  eq(col: string, val: unknown) { this.filters.push({ col, op: 'eq', val }); return this }
  gte(col: string, val: unknown) { this.filters.push({ col, op: 'gte', val }); return this }
  range(a: number, b: number) { this.lo = a; this.hi = b; return this }
  maybeSingle() { this.single = true; return this }
  insert() { return Promise.resolve({ data: null, error: null }) }
  rows(): unknown[] {
    switch (this.table) {
      case 'devices': return [{ device_id: DEV, name: 'Paddy 3 · north', location_name: 'Brgy Malamote, Kabacan', crop_establishment: 'DWSR', fw_version: '0.9.3', last_seen: iso(now), last_rssi: -67 }]
      case 'latest_readings': return latest ? [offline ? { ...latest } : { ...latest, ts: iso(Date.now() - 42e3), received_at: iso(Date.now() - 40e3), last_seen: iso(Date.now() - 40e3) }] : []
      case 'calibration_current': return S === 'empty' ? [] : [cal]
      case 'calibration_log': return S === 'empty' ? [] : [{ cal_date: cal.cal_date, expiry_days: 30 }]
      case 'crop_status': return S === 'empty' ? [] : [crop]
      case 'device_settings_current': return S === 'empty' ? [] : [settingsRow]
      case 'device_settings': return [settingsRow]
      case 'readings_daily': return daily(String(this.filters.find((f) => f.op === 'gte')?.val ?? '2000-01-01'))
      case 'readings_hourly': {
        if (S === 'empty') return []
        const since = new Date(String(this.filters.find((f) => f.op === 'gte')?.val)).getTime()
        const out = []; let i = 0
        for (let t = Math.ceil(since / 3600e3) * 3600e3; t < now; t += 3600e3, i++) {
          const r = readingAt(t, i * 60) as { ph_value: number | null; moisture_pct: number | null }
          out.push({ hour: iso(t), ph_avg: r.ph_value, moisture_avg: r.moisture_pct })
        }
        return out
      }
      case 'readings': {
        if (S === 'empty') return []
        const since = new Date(String(this.filters.find((f) => f.op === 'gte')?.val)).getTime()
        const out = []; let i = 0
        for (let t = since; t < now; t += 60e3, i++) out.push(readingAt(t, i))
        return out
      }
    }
    return []
  }
  then(res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) {
    if (this.table === 'latest_readings' && (window as unknown as { __fail?: boolean }).__fail) return Promise.resolve({ data: null, error: { message: 'TypeError: Failed to fetch' } }).then(res, rej)
    const all = this.rows()
    const data = this.single ? (all[0] ?? null) : all.slice(this.lo, this.hi + 1)
    return Promise.resolve({ data, error: null }).then(res, rej)
  }
}

const session = { access_token: 'mock', user: { id: 'u1', email: 'farmer@example.org' } }
const signedIn = S !== 'login'
export const supabase = {
  from: (t: string) => new Q(t),
  channel: () => ({ on() { return this }, subscribe() { return this } }),
  removeChannel: () => {},
  auth: {
    getSession: async () => ({ data: { session: signedIn ? session : null } }),
    getUser: async () => ({ data: { user: session.user } }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    signInWithPassword: async () => ({ error: { message: 'Preview only' } }),
    signOut: async () => ({}),
  },
}
export const DEFAULT_DEVICE_ID = DEV
