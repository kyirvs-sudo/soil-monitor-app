// R1-R12 rule matrix ("Research and development of the final threshold and
// IF-THEN Rule Matrix", PhilRice / IRRI basis). Runs in the app.
// Sensors never trigger fertilizer advice on their own: R7/R8 need manual
// growth stage + LCC, and R12 blocks fertilizer advice when sensor data is
// invalid or the pH calibration has expired.
import type { CropInput, Device, LatestReading } from './types'

export type Severity = 'INFO' | 'ADVISORY' | 'WARNING'
export interface Advisory {
  rule_id: string
  severity: Severity
  title: string
  message: string
  source: string
  guess?: boolean           // not stated in the rule matrix: our interpretation
}

export interface RuleResult {
  advisories: Advisory[]
  fertilizerBlocked: boolean
  invalidReasons: string[]
}

const STALE_CROP_DAYS = 7   // GUESS: LCC/stage older than this is flagged as outdated

export function sensorProblems(r: LatestReading | null): string[] {
  if (!r) return ['No sensor reading received yet']
  const p: string[] = []
  if (!r.is_online) p.push('Device offline (no reading in the last 10 minutes)')
  if (r.ph_status && r.ph_status !== 'OK') p.push(`pH sensor status ${r.ph_status}`)
  if (r.ph_value === null) p.push('No valid pH value')
  if (r.ph_stable === false) p.push('pH reading still settling')
  if (r.cal_expired) p.push(r.ph_cal_status === 'NONE' ? 'pH sensor not calibrated' : 'pH calibration expired')
  if (r.moisture_status === 'RAW_SATURATED' || r.moisture_status === 'NOISY')
    p.push(`Moisture sensor status ${r.moisture_status}`)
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
    if (cls === 'ACIDIC')
      out.push({ rule_id: 'R1', severity: 'ADVISORY', title: `Soil pH ${Number(r.ph_value).toFixed(1)}: possible acidity`,
        message: 'Soil pH is below 5.5. Flag possible soil acidity; verify with a soil test.' + caution, source: 'PhilRice' })
    else if (cls === 'PREFERRED')
      out.push({ rule_id: 'R2', severity: 'INFO', title: `Soil pH ${Number(r.ph_value).toFixed(1)}: preferred`,
        message: 'Within PhilRice\'s preferred pH range for rice (5.5–6.5).' + caution, source: 'PhilRice' })
    else if (cls === 'NEEDS_ASSESSMENT')
      out.push({ rule_id: 'R3', severity: 'ADVISORY', title: `Soil pH ${Number(r.ph_value).toFixed(1)}: needs assessment`,
        message: 'Soil pH is above 6.5, outside the preferred range. Further assessment is requested.' + caution, source: 'PhilRice' })
  }

  // ---- R4-R6: moisture (device classifies against calibrated thresholds) ----
  if (r && r.moisture_class) {
    const src = 'Field gravimetric calibration'
    if (r.moisture_class === 'DRY')
      out.push({ rule_id: 'R4', severity: 'ADVISORY', title: 'Soil relatively dry',
        message: 'Soil moisture is below the calibrated lower threshold. Check field water management.', source: src })
    else if (r.moisture_class === 'NORMAL')
      out.push({ rule_id: 'R5', severity: 'INFO', title: 'Soil moisture normal',
        message: 'Within the calibrated operating range. Continue normal monitoring.', source: src })
    else if (r.moisture_class === 'WET')
      out.push({ rule_id: 'R6', severity: 'ADVISORY', title: 'Soil very wet',
        message: 'Soil moisture is above the calibrated upper threshold. Verify the field condition.', source: src })
    else if (r.moisture_class === 'UNCLASSIFIED')
      out.push({ rule_id: 'R5', severity: 'INFO', title: 'Moisture levels not set up yet',
        message: 'Moisture % is shown. Dry/wet advice (R4–R6) starts once a technician sets the levels from field gravimetric calibration.',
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
    out.push({ rule_id: 'R10', severity: 'INFO', title: 'Monitoring only',
      message: 'Crop stage and/or LCC reading are not entered. Fertilizer recommendation is insufficiently supported; showing monitoring data only.',
      source: 'Rule matrix v1.0' })
  } else if (blocked) {
    // R12 already explains why; no nitrogen advisory while sensors are invalid.
  } else {
    const stale = (Date.now() - new Date(crop.observed_at).getTime()) / 86400000 > STALE_CROP_DAYS
    if (stale)
      out.push({ rule_id: 'R10', severity: 'INFO', title: 'Crop inputs may be outdated',
        message: `Stage/LCC were entered more than ${STALE_CROP_DAYS} days ago. Take a new LCC reading.`,
        source: 'App', guess: true })

    if (crop.growth_stage === 'SEEDLING') {
      out.push({ rule_id: 'R9', severity: 'INFO', title: 'Early seedling stage',
        message: 'No automatic basal-N recommendation from sensor readings. Refer to the PhilRice DWSR nutrient-management guidance.',
        source: 'PhilRice DWSR guidance' })
    } else if (crop.growth_stage === 'EPI' && establishment === 'DWSR') {
      if (Number(crop.lcc_reading) < 3) {
        const bags = crop.season === 'WET' ? '1.0 bag' : '1.5 bags'
        out.push({ rule_id: 'R7', severity: 'ADVISORY', title: 'Nitrogen advisory (LCC below 3 at EPI)',
          message: `PhilRice nitrogen-management advisory for DWSR: apply about ${bags} urea per hectare (${crop.season === 'WET' ? 'wet' : 'dry'} season reference). LCC ${crop.lcc_reading}.`,
          source: 'PhilRice PalayCheck Key Check 5, DWSR' })
      } else {
        out.push({ rule_id: 'R8', severity: 'INFO', title: 'No below-3 N advisory',
          message: `LCC is ${crop.lcc_reading} (3 or higher) at EPI. Continue LCC-based monitoring.`,
          source: 'PhilRice PalayCheck Key Check 5, DWSR' })
      }
    } else if (crop.growth_stage === 'EPI') {
      out.push({ rule_id: 'R8', severity: 'INFO', title: 'R7/R8 apply to DWSR only',
        message: `Crop establishment is ${establishment}. The EPI nitrogen rules in this system are for direct wet-seeded rice.`,
        source: 'Rule matrix v1.0', guess: true })
    } else {
      out.push({ rule_id: 'R8', severity: 'INFO', title: 'No nitrogen rule for this stage',
        message: `No rule in the matrix triggers at ${crop.growth_stage}. Continue LCC-based monitoring.`,
        source: 'Rule matrix v1.0', guess: true })
    }
  }

  return { advisories: out, fertilizerBlocked: blocked, invalidReasons }
}
