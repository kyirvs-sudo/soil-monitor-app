import { useT } from '../lib/i18n'
import { useTechMode } from '../lib/tech'
import { CallTechnician } from './Contact'
import { NavRow } from './ui'

/** What to do about a pH number from an uncalibrated probe: the fix as one tappable row, and who does it. */
export function CalibrateTip() {
  const t = useT()
  const tech = useTechMode()
  return (
    <div>
      <NavRow tone="act" icon="calendar-x" title={t('cal.tip')} sub={t(tech ? 'cal.tipTech' : 'cal.tipFarmer')} to="/settings/calibrate" />
      {!tech && <CallTechnician compact />}
    </div>
  )
}
