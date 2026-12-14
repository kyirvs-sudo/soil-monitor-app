// R1-R12 rule matrix ("Research and development of the final threshold and
// IF-THEN Rule Matrix", PhilRice / IRRI basis). Runs in the app.
// Sensors never trigger fertilizer advice on their own: R7/R8 need manual
// growth stage + LCC, and R12 blocks fertilizer advice when sensor data is
// invalid or the pH calibration has expired.
import type { CropInput, Device, GrowthStage, LatestReading } from './types'
import { tr } from './i18n'
import { readFieldHa } from './field'

export type Severity = 'INFO' | 'ADVISORY' | 'WARNING'
export interface Advisory {
  rule_id: string
  severity: Severity
  title: string
  message: string
  source: string
  guess?: boolean           // not stated in the rule matrix: our interpretation
  formal?: string           // the rule matrix's own wording, shown under "Where this advice comes from" (message is the plain version)
}

export interface RuleResult {
  advisories: Advisory[]
  fertilizerBlocked: boolean
  invalidReasons: string[]
}

/** GUESS: typical days after sowing for a ~110–120 day variety (direct-seeded). Only an estimate; the farmer decides. */
export function suggestStage(das: number | null): GrowthStage | null {
  if (das === null || das < 0) return null
  return das <= 20 ? 'SEEDLING' : das <= 45 ? 'TILLERING' : das <= 60 ? 'EPI' : das <= 85 ? 'FLOWERING' : 'RIPENING'
}

/** Whole days from a YYYY-MM-DD sowing date to today, in Philippine time. */
export function daysSinceSowing(sowing: string): number | null {
  if (!sowing) return null
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' })
  return Math.round((new Date(`${today}T12:00:00+08:00`).getTime() - new Date(`${sowing}T12:00:00+08:00`).getTime()) / 86400000)
}

const SEV_ORDER: Record<Severity, number> = { WARNING: 0, ADVISORY: 1, INFO: 2 }

/** Most urgent first (warning, advisory, info); rule order is kept within a severity. */
export function sortAdvisories(a: Advisory[]): Advisory[] {
  return [...a].sort((x, y) => SEV_ORDER[x.severity] - SEV_ORDER[y.severity])
}

/** Advice the farmer should act on: warnings and advisories, without the R12 "paused" notice. */
export function actionable(res: RuleResult): Advisory[] {
  return sortAdvisories(res.advisories).filter((a) => a.rule_id !== 'R12' && a.severity !== 'INFO')
}

const STALE_CROP_DAYS = 7   // GUESS: LCC/stage older than this is flagged as outdated

const PH_STATUS_PLAIN: Record<string, string> = {
  MODBUS_ERROR: 'pH sensor not responding', OUT_OF_RANGE: 'pH reading out of range', NOT_READY: 'pH sensor still starting up',
}

export function sensorProblems(r: LatestReading | null): string[] {
  if (!r) return ['No sensor reading received yet']
  const p: string[] = []
  if (!r.is_online) p.push('Device offline (no reading in the last 10 minutes)')
  if (r.ph_status && r.ph_status !== 'OK') p.push(PH_STATUS_PLAIN[r.ph_status] ?? 'pH sensor problem')
  if (r.ph_value === null) p.push('No valid pH value')
  if (r.ph_stable === false) p.push('pH reading still settling')
  if (r.cal_expired) p.push(r.ph_cal_status === 'NONE' ? 'pH sensor not calibrated' : 'pH calibration expired')
  if (r.moisture_status === 'RAW_SATURATED' || r.moisture_status === 'NOISY')
    p.push(r.moisture_status === 'NOISY' ? 'Moisture reading is unsteady' : 'Moisture sensor reading out of range')
  return p
}

export function evaluateRules(
  r: LatestReading | null, crop: CropInput | null, device: Device | null,
): RuleResult {
  const out: Advisory[] = []
  const invalidReasons = sensorProblems(r)
  const blocked = invalidReasons.length > 0

  // ---- R12: system / data validity ----
  if (blocked) {
    out.push({
      rule_id: 'R12', severity: 'WARNING',
      title: 'Fertilizer advice suppressed',
      message: `Sensor readings are invalid or calibration has expired: ${invalidReasons.join('; ')}. Verify the sensor before relying on any recommendation.`,
      source: 'Rule matrix v1.0',
    })
  }

  // ---- R1-R3: pH (only from a valid, settled reading) ----
  if (r && r.ph_status === 'OK' && r.ph_value !== null && r.ph_stable !== false) {
    const cls = r.ph_class
    const caution = r.cal_expired ? ' (calibration expired: treat as indicative only)' : ''
    const plainCaution = r.cal_expired ? ' ' + tr('rule.calCaution') : ''
    const ph = Number(r.ph_value).toFixed(1)
    if (cls === 'ACIDIC')
      out.push({ rule_id: 'R1', severity: 'ADVISORY', title: tr('rule.R1.title', { ph }),
        message: tr('rule.R1.msg') + plainCaution,
        formal: 'Soil pH is below 5.5. Flag possible soil acidity; verify with a soil test.' + caution, source: 'PhilRice' })
    else if (cls === 'PREFERRED')
      out.push({ rule_id: 'R2', severity: 'INFO', title: tr('rule.R2.title', { ph }),
        message: tr('rule.R2.msg') + plainCaution,
        formal: 'Within PhilRice\'s preferred pH range for rice (5.5–6.5).' + caution, source: 'PhilRice' })
    else if (cls === 'NEEDS_ASSESSMENT')
      out.push({ rule_id: 'R3', severity: 'ADVISORY', title: tr('rule.R3.title', { ph }),
        message: tr('rule.R3.msg') + plainCaution,
        formal: 'Soil pH is above 6.5, outside the preferred range. Further assessment is requested.' + caution, source: 'PhilRice' })
  }

  // ---- R4-R6: moisture (device classifies against calibrated thresholds) ----
  if (r && r.moisture_class) {
    const src = 'Field gravimetric calibration'
    if (r.moisture_class === 'DRY')
      out.push({ rule_id: 'R4', severity: 'ADVISORY', title: tr('rule.R4.title'),
        message: tr('rule.R4.msg'),
        formal: 'Soil moisture is below the calibrated lower threshold. Check field water management.', source: src })
    else if (r.moisture_class === 'NORMAL')
      out.push({ rule_id: 'R5', severity: 'INFO', title: tr('rule.R5.title'),
        message: tr('rule.R5.msg'),
        formal: 'Within the calibrated operating range. Continue normal monitoring.', source: src })
    else if (r.moisture_class === 'WET')
      out.push({ rule_id: 'R6', severity: 'ADVISORY', title: tr('rule.R6.title'),
        message: tr('rule.R6.msg'),
        formal: 'Soil moisture is above the calibrated upper threshold. Verify the field condition.', source: src })
    else if (r.moisture_class === 'UNCLASSIFIED')
      out.push({ rule_id: 'R5', severity: 'INFO', title: tr('rule.R5u.title'),
        message: tr('rule.R5u.msg'),
        formal: 'Moisture % is shown. Dry/wet advice (R4–R6) starts once a technician sets the levels from field gravimetric calibration.',
        source: src, guess: true })
  }

  // ---- R11: lab / MOET / RCMAS reference (not sensor-based, always shown) ----
  if (crop?.reference_type && crop.reference_text) {
    out.push({ rule_id: 'R11', severity: 'INFO', title: `${crop.reference_type} reference`,
      message: `${crop.reference_text} (dated ${crop.reference_date})`, source: crop.reference_type, guess: blocked })
  }

  // ---- R7-R10: crop / nitrogen (manual inputs) ----
  const establishment = crop?.crop_establishment ?? device?.crop_establishment ?? 'DWSR'
  if (!crop || !crop.growth_stage || crop.lcc_reading === null || crop.lcc_reading === undefined) {
    out.push({ rule_id: 'R10', severity: 'INFO', title: tr('rule.R10.title'),
      message: tr('rule.R10.msg'),
      source: 'Rule matrix v1.0' })
  } else if (blocked) {
    // R12 already explains why; no nitrogen advisory while sensors are invalid.
  } else {
    const stale = (Date.now() - new Date(crop.observed_at).getTime()) / 86400000 > STALE_CROP_DAYS
    if (stale)
      out.push({ rule_id: 'R10', severity: 'INFO', title: tr('rule.R10s.title'),
        message: tr('rule.R10s.msg', { days: STALE_CROP_DAYS }),
        source: 'App', guess: true })

    if (crop.growth_stage === 'SEEDLING') {
      out.push({ rule_id: 'R9', severity: 'INFO', title: tr('rule.R9.title'),
        message: tr('rule.R9.msg'),
        formal: 'No automatic basal-N recommendation from sensor readings. Refer to the PhilRice DWSR nutrient-management guidance.',
        source: 'PhilRice DWSR guidance' })
    } else if (crop.growth_stage === 'EPI' && establishment === 'DWSR') {
      if (Number(crop.lcc_reading) < 3) {
        const bags = tr(crop.season === 'WET' ? 'rule.bags1' : 'rule.bags15')
        const perHa = crop.season === 'WET' ? 1.0 : 1.5
        const ha = readFieldHa(crop.device_id ?? device?.device_id)
        out.push({ rule_id: 'R7', severity: 'ADVISORY', title: tr('rule.R7.title', { bags }),
          message: tr('rule.R7.msg', { lcc: Number(crop.lcc_reading), season: tr(crop.season === 'WET' ? 'season.wet' : 'season.dry') })
            + (ha ? ' ' + tr('rule.R7.field', { ha, total: (Math.round(perHa * ha * 10) / 10).toFixed(1) }) : ''),
          source: 'PhilRice PalayCheck Key Check 5, DWSR' })
      } else {
        out.push({ rule_id: 'R8', severity: 'INFO', title: tr('rule.R8.title'),
          message: tr('rule.R8.msg', { lcc: Number(crop.lcc_reading) }),
          source: 'PhilRice PalayCheck Key Check 5, DWSR' })
      }
    } else if (crop.growth_stage === 'EPI') {
      out.push({ rule_id: 'R8', severity: 'INFO', title: tr('rule.R8m.title'),
        message: tr('rule.R8m.msg', { method: tr(establishment === 'TPR' ? 'method.tpr' : 'method.other') }),
        source: 'Rule matrix v1.0', guess: true })
    } else {
      out.push({ rule_id: 'R8', severity: 'INFO', title: tr('rule.R8s.title'),
        message: tr('rule.R8s.msg', { stage: tr('stage.' + crop.growth_stage) }),
        source: 'Rule matrix v1.0', guess: true })
    }
  }

  // ---- Stage check: the saved stage looks out of date for the days since sowing (app estimate, not in the matrix).
  // Matters most around early panicle initiation, the only stage where the urea advice (R7) can apply.
  if (crop?.growth_stage && crop.sowing_date) {
    const das = daysSinceSowing(crop.sowing_date)
    const sug = suggestStage(das)
    if (sug && sug !== crop.growth_stage)
      out.push({ rule_id: 'STAGE', severity: 'ADVISORY', title: tr('rule.stage.title'),
        message: tr('rule.stage.msg', { das: das!, sug: tr('stage.' + sug), saved: tr('stage.' + crop.growth_stage) }),
        source: 'App estimate from typical days after sowing', guess: true })
  }

  return { advisories: out, fertilizerBlocked: blocked, invalidReasons }
}
