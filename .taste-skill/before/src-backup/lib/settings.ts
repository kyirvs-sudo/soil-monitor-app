import { supabase } from './supabase'
import type { DeviceSettingsJson, DeviceSettingsRow } from './types'

/** Device's current settings = newest 'applied' row (device report or acknowledged app edit). */
export async function fetchCurrentSettings(deviceId: string): Promise<DeviceSettingsRow | null> {
  const { data, error } = await supabase
    .from('device_settings_current').select('*').eq('device_id', deviceId).maybeSingle()
  if (error) throw new Error(error.message)
  return data as DeviceSettingsRow | null
}

/** Newest app edit (to show pending / applied / stale / invalid). */
export async function fetchLatestAppEdit(deviceId: string): Promise<DeviceSettingsRow | null> {
  const { data } = await supabase
    .from('device_settings').select('*')
    .eq('device_id', deviceId).eq('updated_by', 'app')
    .order('settings_version', { ascending: false }).limit(1).maybeSingle()
  return data as DeviceSettingsRow | null
}

/**
 * Next version the device will accept. The device rejects anything
 * <= its own settings_version (settings_store.h), so take the highest of:
 * every settings row, and the settings_version in the latest reading.
 */
async function nextVersion(deviceId: string): Promise<number> {
  const [{ data: s }, { data: r }] = await Promise.all([
    supabase.from('device_settings').select('settings_version')
      .eq('device_id', deviceId).order('settings_version', { ascending: false }).limit(1).maybeSingle(),
    supabase.from('latest_readings').select('settings_version').eq('device_id', deviceId).maybeSingle(),
  ])
  return Math.max(s?.settings_version ?? 0, r?.settings_version ?? 0) + 1
}

/** Remove fields the device or the RPC manage itself. */
function clean(json: DeviceSettingsJson): DeviceSettingsJson {
  const c = structuredClone(json)
  delete c.settings_version
  delete c.updated_at
  return c
}

/** Nested partial of the settings JSON: only the keys being changed. */
export type SettingsPatch = {
  features?: Partial<DeviceSettingsJson['features']>
  timing?: Partial<DeviceSettingsJson['timing']>
  ph?: Partial<DeviceSettingsJson['ph']>
  moisture?: Partial<DeviceSettingsJson['moisture']>
}
const SECTIONS = ['features', 'timing', 'ph', 'moisture'] as const

/** Keys whose value differs between base and next (what the device needs to change). */
export function diffSettings(base: DeviceSettingsJson, next: DeviceSettingsJson): SettingsPatch {
  const out: Record<string, Record<string, unknown>> = {}
  for (const sec of SECTIONS) {
    const a = base[sec] as unknown as Record<string, unknown>, b = next[sec] as unknown as Record<string, unknown>
    for (const k of Object.keys(b)) if (a?.[k] !== b[k]) (out[sec] ??= {})[k] = b[k]
  }
  return out as SettingsPatch
}

export function applyPatch(base: DeviceSettingsJson, patch: SettingsPatch): DeviceSettingsJson {
  const n = structuredClone(base)
  for (const sec of SECTIONS) if (patch[sec]) Object.assign(n[sec], patch[sec])
  return n
}

export const patchIsEmpty = (p: SettingsPatch) => SECTIONS.every((s) => !p[s] || Object.keys(p[s]!).length === 0)

async function insertSettings(deviceId: string, settings: object): Promise<number> {
  const { data: u } = await supabase.auth.getUser()
  for (let attempt = 0; attempt < 2; attempt++) {
    const version = await nextVersion(deviceId)
    const { error } = await supabase.from('device_settings').insert({
      device_id: deviceId,
      settings_version: version,
      settings,
      updated_by: 'app',
      updated_by_user: u.user?.id,
      status: 'pending',
    })
    if (!error) return version
    if (error.code !== '23505') throw new Error(error.message)  // unique clash: retry once
  }
  throw new Error('Could not pick a free settings_version, try again')
}

/**
 * Queue a FULL settings JSON for the device (status 'pending'). The device picks
 * it up on its next settings poll (CLOUD_SETTINGS_POLL_MS, 60 s) and reports back.
 * Prefer queueSettingsPatch: a full JSON can overwrite another pending edit.
 */
export async function queueSettings(deviceId: string, json: DeviceSettingsJson): Promise<number> {
  return insertSettings(deviceId, clean(json))
}

/**
 * Queue only the changed keys. settings_store.h applies partial JSON (keys not
 * present stay as they are), so a pending edit elsewhere is never overwritten.
 */
export async function queueSettingsPatch(deviceId: string, patch: SettingsPatch): Promise<number> {
  if (patchIsEmpty(patch)) throw new Error('Nothing changed')
  return insertSettings(deviceId, patch)
}

/** Same checks as settings_store.h validate(). Returns a list of problems. */
export function validateSettings(s: DeviceSettingsJson): string[] {
  const e: string[] = []
  for (const sec of SECTIONS) for (const [k, v] of Object.entries(s[sec] as object))
    if (typeof v === 'number' && !Number.isFinite(v)) e.push(`${sec}.${k} must be a number`)
  const { timing: t, ph: p, moisture: m } = s
  if (t.sample_interval_ms < 1000 || t.sample_interval_ms > 3600000) e.push('Sample interval must be 1 s – 1 h')
  if (t.upload_interval_ms < 10000 || t.upload_interval_ms > 86400000) e.push('Upload interval must be 10 s – 24 h')
  const lowSet = p.cal_read_low !== 0, highSet = p.cal_read_high !== 0
  if (lowSet && (p.cal_read_low < 2 || p.cal_read_low > 10)) e.push('Cal reading (low) must be 0 or 2–10')
  if (highSet && (p.cal_read_high < 2 || p.cal_read_high > 10)) e.push('Cal reading (high) must be 0 or 2–10')
  if (lowSet !== highSet) e.push('Set both calibration readings or neither')
  if (lowSet && highSet && p.cal_read_high - p.cal_read_low < 1) e.push('High-buffer reading must be at least 1.0 above low-buffer reading')
  if (p.cal_buf_low < 3.5 || p.cal_buf_low > 5) e.push('Low buffer must be 3.5–5.0')
  if (p.cal_buf_high < 6.5 || p.cal_buf_high > 7.5) e.push('High buffer must be 6.5–7.5')
  if (p.cal_date && !/^\d{4}-\d{2}-\d{2}$/.test(p.cal_date)) e.push('Cal date must be YYYY-MM-DD')
  if (p.cal_expiry_days < 1 || p.cal_expiry_days > 365) e.push('Cal expiry must be 1–365 days')
  if (p.acidic_below < 3 || p.acidic_below > 9) e.push('Acidic cutoff must be 3–9')
  if (p.preferred_max <= p.acidic_below || p.preferred_max > 9) e.push('Preferred max must be above the acidic cutoff and ≤ 9')
  if (p.hysteresis < 0 || p.hysteresis > 0.5) e.push('Hysteresis must be 0–0.5')
  if (m.raw_dry < 0 || m.raw_dry > 4095) e.push('Moisture raw dry must be 0–4095')
  if (m.raw_wet < 0 || m.raw_wet > 4095) e.push('Moisture raw wet must be 0–4095')
  if (m.raw_dry > 0 && m.raw_dry === m.raw_wet) e.push('Moisture raw dry must differ from raw wet')
  if (m.low_pct < -1 || m.low_pct > 100) e.push('Moisture low % must be -1 (not set) or 0–100')
  if (m.high_pct < -1 || m.high_pct > 100) e.push('Moisture high % must be -1 (not set) or 0–100')
  if (m.low_pct >= 0 && m.high_pct >= 0 && m.low_pct >= m.high_pct) e.push('Moisture low % must be below high %')
  return e
}

/** corrected = slope * sensor + offset  (ph_sensor.h / calibration_log) */
export function calSlopeOffset(bufLow: number, bufHigh: number, readLow: number, readHigh: number) {
  const slope = (bufHigh - bufLow) / (readHigh - readLow)
  return { slope, offset: bufLow - slope * readLow }
}
