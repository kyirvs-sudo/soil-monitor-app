// Mirrors code/supabase/schema.sql
export type PhClass = 'INVALID' | 'ACIDIC' | 'PREFERRED' | 'NEEDS_ASSESSMENT'
export type PhStatus = 'OK' | 'MODBUS_ERROR' | 'OUT_OF_RANGE' | 'NOT_READY'
export type MoistClass = 'INVALID' | 'UNCLASSIFIED' | 'DRY' | 'NORMAL' | 'WET'
export type MoistStatus = 'OK' | 'SATURATED_WET' | 'RAW_SATURATED' | 'NOISY'

export interface Device {
  device_id: string
  name: string
  location_name: string
  crop_establishment: 'DWSR' | 'TPR' | 'OTHER'
  fw_version: string | null
  last_seen: string | null
  last_rssi: number | null
}

export interface Reading {
  id: number
  device_id: string
  boot_id: number
  seq: number
  recorded_at: string | null
  received_at: string
  settings_version: number
  fw_version: string | null
  ph_value: number | null
  ph_sensor: number | null
  ph_raw: number | null
  ph_spread: number | null
  ph_class: PhClass | null
  ph_status: PhStatus | null
  ph_stable: boolean | null
  ph_probe_in_air: boolean | null
  ph_cal_status: 'NONE' | 'OK' | 'EXPIRED' | 'UNKNOWN' | null
  cal_expired: boolean | null
  moisture_raw: number | null
  moisture_pct: number | null
  moisture_calibrated: boolean | null
  moisture_class: MoistClass | null
  moisture_status: MoistStatus | null
  air_temp_c: number | null
  air_rh: number | null
  wifi_rssi: number | null
  battery_v: number | null
}

export interface LatestReading extends Reading {
  ts: string
  name: string
  location_name: string
  last_seen: string | null
  is_online: boolean
}

// NVS settings JSON (settings_store.h toJson)
export interface DeviceSettingsJson {
  schema?: number
  settings_version?: number
  updated_at?: number
  device_id: string
  features: { ph: boolean; moisture: boolean; sht30: boolean; ph_air_check: boolean; ph_air_discard: boolean }
  timing: { sample_interval_ms: number; upload_interval_ms: number }
  ph: {
    cal_read_low: number; cal_read_high: number
    cal_buf_low: number; cal_buf_high: number
    cal_date: string; cal_expiry_days: number
    acidic_below: number; preferred_max: number; hysteresis: number
  }
  moisture: { raw_dry: number; raw_wet: number; low_pct: number; high_pct: number }
}

export interface DeviceSettingsRow {
  id: number
  device_id: string
  settings_version: number
  settings: DeviceSettingsJson
  updated_by: 'device' | 'app'
  force: boolean
  status: 'pending' | 'applied' | 'unchanged' | 'stale' | 'invalid'
  device_error: string | null
  applied_at: string | null
  created_at: string
}

export type Season = 'WET' | 'DRY'
export type GrowthStage = 'SEEDLING' | 'TILLERING' | 'EPI' | 'FLOWERING' | 'RIPENING'

export interface CropInput {
  id: number
  device_id: string
  observed_at: string
  season: Season
  crop_establishment: 'DWSR' | 'TPR' | 'OTHER'
  sowing_date: string
  growth_stage: GrowthStage | null
  lcc_reading: number | null
  water_condition: string | null
  reference_type: 'LAB' | 'MOET' | 'RCMAS' | null
  reference_text: string | null
  reference_date: string | null
  notes: string | null
  das?: number
}

export interface CalibrationRow {
  id: number
  calibrated_at: string
  cal_date: string
  buf_low: number
  buf_high: number
  read_low: number
  read_high: number
  slope: number
  offset: number
  expires_on: string
  is_expired?: boolean
  settings_version: number | null
}
