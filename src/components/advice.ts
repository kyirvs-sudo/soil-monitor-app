import { tr } from '../lib/i18n'
import type { Advisory } from '../lib/rules'
import type { LatestReading } from '../lib/types'

// The one short line shown for each advisory ("Check field water"). Display only: the title, message and formal
// wording from lib/rules stay as they are, behind Details and in the research log.
const ACT: Record<string, string> = { R1: 'act.soilTest', R3: 'act.soilTest', R4: 'act.water', R6: 'act.waterLevel', STAGE: 'act.stage', R10: 'act.crop' }

export function actionLine(a: Advisory): string {
  // R7 (urea) falls through to its own title: the dose is only ever written in one place.
  return ACT[a.rule_id] ? tr(ACT[a.rule_id]) : a.title
}

/** Routine reminders (update the crop record) are shown neutral, so amber keeps meaning "watch". */
export const isReminder = (a: Advisory) => a.rule_id === 'STAGE' || a.rule_id === 'R10'

/** Field advice is only put forward as something to do when the reading behind it can be relied on: not from an offline
 *  device, and no pH advice from an uncalibrated probe or one out of the soil. The advisory itself stays under Details. */
export function canActOn(a: Advisory, r: LatestReading | null): boolean {
  if (isReminder(a) || !r) return true
  if (!r.is_online) return false
  return !((a.rule_id === 'R1' || a.rule_id === 'R3') && (r.cal_expired || r.ph_probe_in_air))
}
