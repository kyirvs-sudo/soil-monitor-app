import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { fetchCurrentSettings } from '../lib/settings'
import { Link } from 'react-router-dom'
import { useDevice } from '../lib/device'
import { useCalibration, useCropStatus, useLatestReading, useNow } from '../lib/hooks'
import { actionable, evaluateRules } from '../lib/rules'
import { tr, useT } from '../lib/i18n'
import { CalibrateTip } from '../components/CalibrateTip'
import { CallTechnician } from '../components/Contact'
import { classifyPh, PH_ACIDIC_BELOW, PH_PREFERRED_MAX } from '../lib/classify'
import { useTechMode } from '../lib/tech'
import { fmtAgo, fmtDate, fmtDateTime, num, rssiQuality } from '../lib/format'
import type { MoistClass, PhClass } from '../lib/types'
import { Icon } from '../components/icons'
import { Details, ErrorBanner, IconTile, Loading, NavRow, PageTitle, Row, Settle, shortError, StateBanner, StatusBadge, type Status } from '../components/ui'
import { actionLine, canActOn, isReminder } from '../components/advice'

const OFFLINE_MS = 10 * 60_000   // same limit as is_online in the database view

// Plain-language pH labels for the Home screen (presentation only; thresholds live in lib/classify + device).
// Built per render (not at import) so a language change takes effect. Text lives in src/locales.
const phPlain = (lo = 5.5, hi = 6.5): Record<PhClass, { status: Status; badge: string; label: string; hint: string }> => ({
  ACIDIC: { status: 'acidic', badge: tr('ph.acidic.badge'), label: tr('ph.acidic.label'), hint: tr('ph.acidic.hint', { lo }) },
  PREFERRED: { status: 'preferred', badge: tr('ph.ok.badge'), label: tr('ph.ok.label'), hint: tr('ph.ok.hint') },
  NEEDS_ASSESSMENT: { status: 'assess', badge: tr('ph.high.badge'), label: tr('ph.high.label'), hint: tr('ph.high.hint', { hi }) },
  INVALID: { status: 'error', badge: tr('ph.none.badge'), label: tr('ph.none.label'), hint: tr('ph.none.hint') },
})

const moistStatusPlain = (): Record<string, string> => ({
  SATURATED_WET: tr('moist.status.wet'),
  RAW_SATURATED: tr('moist.status.raw'),
  NOISY: tr('moist.status.noisy'),
})

const moistPlain = (): Record<MoistClass, Status> => ({ DRY: 'dry', NORMAL: 'preferred', WET: 'wet', UNCLASSIFIED: 'neutral', INVALID: 'error' })

// The pointers on the two scales sweep in only on the first Home view of a session. Tab-hopping back to
// Home (tens of times a day) must not replay them: it would make the screen feel slow.
let homeIntroDone = false

const PH_MIN = 3, PH_MAX = 9
const phPct = (v: number) => Math.min(1, Math.max(0, (v - PH_MIN) / (PH_MAX - PH_MIN))) * 100

/** The pink pointer of both scales. Solid = a reading to rely on; hollow = the probe says this, but it may be wrong. */
function Pointer({ d, hollow }: { d: string; hollow: boolean }) {
  return hollow ? <>
    <path d={d} strokeWidth="5" style={{ fill: 'var(--color-card)', stroke: 'var(--color-card)' }} />
    <path d={d} strokeWidth="2" style={{ fill: 'var(--color-card)', stroke: 'var(--color-mark)' }} />
  </> : <path d={d} strokeWidth="2" style={{ fill: 'var(--color-mark)', stroke: 'var(--color-card)', paintOrder: 'stroke' }} />
}

/** The reading: the number with its status beside it, over a straight pH ruler, 3 to 9. The preferred range (the device's
 *  limits) is the one solid block on the ruler, and a pointer stands at the current value: kuhol pink (the app's only accent),
 *  hollow when the number cannot be trusted yet. An old or missing reading gets no pointer and a grey block: no colour says
 *  "not current", while the number and labels stay dark enough to read in the sun. */
function PhScale({ value, display, muted = null, stale = false, limits, intro, children }: {
  value: number | null; display: string; muted?: string | null; stale?: boolean; intro: boolean
  limits: [number, number]   // the device's own pH limits, so the block always agrees with the status
  children: ReactNode        // the status, beside the number
}) {
  const unverified = muted !== null
  const grey = value === null || stale
  const [lo, hi] = limits
  const firstDisplay = useRef(display)   // the number only animates when it changes, not when Home opens
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {value === null ? <span aria-hidden="true" className="text-xl font-bold text-ink2">–</span>
          // A changed value settles in (keyed by the value, so an unchanged reading stays still). Never a count-up: it would show numbers that were never measured.
          : <span key={display} className={`text-[length:min(var(--text-hero),22vw)] leading-[0.95] font-bold tracking-[-0.03em] tabular-nums transition-[opacity,translate,color] duration-[240ms] ease-out ${display !== firstDisplay.current ? 'starting:translate-y-1.5 starting:opacity-40' : ''} ${unverified ? 'text-ink2' : 'text-deep'}`}>
              {/* The decimal point takes the pointer's pink, but only when the number can be trusted. */}
              <span className="sr-only">{display}</span>
              <span aria-hidden="true">{display.split('.')[0]}{display.includes('.') && <><span className={unverified ? '' : 'text-mark'}>.</span>{display.split('.')[1]}</>}</span>
              <span aria-hidden="true" className="ml-1.5 text-lg font-bold tracking-normal text-ink2">pH</span>
            </span>}
        <div role="status" className="min-w-0 flex-[1_1_8rem]">{/* under the number when large text leaves no room beside it */}{children}</div>
      </div>
      {/* Clipped sideways: the pointer's box slides past the card edge, which would make the page scroll. */}
      <div role="img" className="mt-4 overflow-x-clip"
        aria-label={value === null ? 'No valid pH reading' : `pH ${display}${muted ? `, ${muted}` : ''} on a scale of ${PH_MIN} to ${PH_MAX}. Preferred range ${lo} to ${hi}.`}>
        {/* A rail: one smooth track, warm at the ends and forest across the preferred range, with a floating knob and a small
            value tag. The knob rides a full-width box slid along the rail: transform only. The offset is a CSS variable read by
            a class, so @starting-style (also a class) can begin it at pH 3. */}
        <div className="relative mx-3.5 h-14">
          <span aria-hidden="true" className={`absolute inset-x-0 bottom-2 h-2.5 rounded-full shadow-[inset_0_1px_2px_rgb(31_61_39/0.2)] ${grey ? 'bg-muted' : ''}`}
            style={grey ? undefined : { background: `linear-gradient(90deg, color-mix(in srgb, var(--color-acid) 30%, var(--color-acid-bg)) 0%, var(--color-acid-bg) ${Math.max(0, phPct(lo) - 7)}%, var(--color-forest) ${phPct(lo)}%, var(--color-forest) ${phPct(hi)}%, var(--color-muted) ${Math.min(100, phPct(hi) + 7)}%, var(--color-line) 100%)` }} />
          {value !== null && !stale && (
            <span aria-hidden="true" className={`absolute inset-0 [translate:var(--at)_0] transition-[translate] duration-[500ms] ease-in-out ${intro ? 'starting:[translate:0_0]' : ''}`}
              style={{ '--at': `${phPct(value)}%` } as CSSProperties}>
              <span key={display} className="absolute bottom-8 left-0 -translate-x-1/2 rounded-tag bg-deep px-2 py-0.5 text-sm leading-tight font-bold whitespace-nowrap text-card tabular-nums transition-[opacity] duration-200 ease-out starting:opacity-0">{display}</span>
              {/* Clay ring = a reading to rely on; grey ring = the probe says this, but it may be wrong. */}
              <span className={`absolute bottom-0 left-0 size-[1.625rem] -translate-x-1/2 rounded-full border-[5px] bg-white shadow-[0_4px_12px_rgb(31_61_39/0.28)] transition-[border-color] duration-200 ${unverified ? 'border-ink2' : 'border-mark'}`} />
            </span>
          )}
        </div>
        {/* The ends and the device's limits are numbered. */}
        <div className={`mt-1.5 flex justify-between tabular-nums ${KEY}`}>
          <span>{PH_MIN}</span>
          <span>{PH_MAX}</span>
          <Limits lo={lo} hi={hi} at={phPct} />
        </div>
      </div>
    </div>
  )
}

const KEY = 'relative text-[length:min(var(--text-base),4.8vw)] leading-snug text-ink2'   // the line of words and numbers under a scale

/** The two limits, each under its end of the green block; one "5.5–5.8" when they are too close for both. */
function Limits({ lo, hi, at }: { lo: number; hi: number; at: (v: number) => number }) {
  const marks: [string, number][] = at(hi) - at(lo) < 14 ? [[`${lo}–${hi}`, (at(lo) + at(hi)) / 2]] : [[`${lo}`, at(lo)], [`${hi}`, at(hi)]]
  return (
    <span className="absolute inset-x-2.5 inset-y-0 tabular-nums text-deep">
      {marks.map(([text, x]) => <span key={text} className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: `${x}%` }}>{text}</span>)}
    </span>
  )
}

/** Soil moisture: the value row over a slim 0 to 100 % bar, so pH stays the one ruler on the screen. Only the device's
 *  dry / wet levels are numbered; the word beside the value says which side it is on. Levels not set: a plain bar. */
function MoistureRow({ label, value, badge, badgeKey, stale = false, unsure = false, band, intro = false }: {
  label: string; value: number | null; badge: ReactNode
  badgeKey: string           // changes when the badge's meaning changes, so it settles in
  stale?: boolean            // device offline: the value is the last one sent, so no scale under it
  unsure?: boolean           // the sensor reports a problem: hollow pointer, as on the pH ruler
  band?: [number, number]    // the device's dry / wet levels
  intro?: boolean            // first Home view: the pointer starts at 0
}) {
  const at = value === null ? 0 : Math.min(100, Math.max(0, value))
  return (
    <div className={stale || value === null ? '' : 'pb-4'}>
      <ValueRow first label={label} value={value === null ? null : `${value.toFixed(0)} %`} stale={stale} none={tr('home.notAvailable')}
        badge={!stale && <Settle value={badgeKey}>{badge}</Settle>} />
      {!stale && value !== null && (
        <div className="overflow-x-clip">{/* the pointer's box slides past the card edge */}
          <div className="relative mx-2.5 h-6" role="meter" aria-label={label}
            aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}
            aria-valuetext={`${value.toFixed(0)}%${band ? `, normal range ${band[0]} to ${band[1]}%` : ''}`}>
            <span className="absolute inset-x-0 bottom-0 h-2 overflow-hidden rounded-full bg-muted">
              {band && <span className="absolute inset-y-0 bg-forest" style={{ left: `${band[0]}%`, width: `${band[1] - band[0]}%` }} />}
            </span>
            <span className={`absolute inset-0 [translate:var(--at)_0] transition-[translate] duration-300 ease-in-out ${intro ? 'starting:[translate:0_0]' : ''}`}
              style={{ '--at': `${at}%` } as CSSProperties}>
              <svg viewBox="0 0 14 26" width="14" height="26" aria-hidden="true" className="absolute -bottom-0.5 left-0 -translate-x-1/2 overflow-visible">
                <Pointer d="M1 1h12v5L8.25 12v14h-2.5V12L1 6z" hollow={unsure} />
              </svg>
            </span>
          </div>
          {band && <div aria-hidden="true" className={`mt-1 h-[1.4em] ${KEY}`}><Limits lo={band[0]} hi={band[1]} at={(v) => v} /></div>}
        </div>
      )}
    </div>
  )
}

export default function Dashboard() {
  const { deviceId, device } = useDevice()
  const { reading: got, error, loading, reload } = useLatestReading(deviceId)
  // After switching paddies the hook still holds the other one's reading until the new one arrives: never show it here.
  const r = got?.device_id === deviceId ? got : null
  const { cal } = useCalibration(deviceId)
  const t = useT()
  const { crop } = useCropStatus(deviceId)
  const [intro] = useState(() => !homeIntroDone)
  useEffect(() => { homeIntroDone = true }, [])
  const now = useNow()
  const tech = useTechMode()
  // When the last refresh got through. `is_online` is only as fresh as that refresh.
  const [refreshedAt, setRefreshedAt] = useState(() => Date.now())
  useEffect(() => { if (got) setRefreshedAt(Date.now()) }, [got])
  // The device's own levels, to mark them on both scales.
  const [phLimits, setPhLimits] = useState<[number, number]>([PH_ACIDIC_BELOW, PH_PREFERRED_MAX])
  const [moistBand, setMoistBand] = useState<[number, number] | null>(null)
  const [fixClosed, setFixClosed] = useState<string | null>(null)   // the fix row the user closed; a new fix shows again
  // "Check again" says it is checking, for long enough to be read: the answer is often the same as before.
  const [checking, setChecking] = useState(false)
  async function refresh() {
    if (checking) return
    setChecking(true)
    await Promise.all([reload(), new Promise((done) => setTimeout(done, 700))])
    setChecking(false)
  }
  useEffect(() => {
    let alive = true
    fetchCurrentSettings(deviceId).then((c) => {
      if (!alive) return
      const m = c?.settings.moisture, q = c?.settings.ph
      setMoistBand(m && m.low_pct >= 0 && m.high_pct >= 0 ? [m.low_pct, m.high_pct] : null)
      setPhLimits(q && q.acidic_below >= 3 && q.preferred_max > q.acidic_below && q.preferred_max <= 9
        ? [q.acidic_below, q.preferred_max] : [PH_ACIDIC_BELOW, PH_PREFERRED_MAX])
    }).catch(() => { if (alive) { setMoistBand(null); setPhLimits([PH_ACIDIC_BELOW, PH_PREFERRED_MAX]) } })
    return () => { alive = false }
  }, [deviceId])

  if (loading || (got && !r && !error)) return (
    <>
      <PageTitle>{t('home.title')}</PageTitle>
      <Loading height="h-[12.75rem]" />
    </>
  )
  if (error && !r) return (   // with a reading in hand, a failed refresh must not wipe it
    <>
      <PageTitle>{t('home.title')}</PageTitle>
      <ErrorBanner raw={error} lead="Could not load readings" onRetry={reload} />
    </>
  )
  if (!r) return (
    <>
      <PageTitle>{t('home.title')}</PageTitle>
      <StateBanner kind="nodata" title="No readings yet" action={{ label: t(checking ? 'home.checking' : 'home.checkAgain'), onClick: refresh }}
        extra={<Details><p>Turn on the device, check its Wi-Fi, and push the probes into wet soil. The first reading takes a few minutes.</p><CallTechnician compact /></Details>} />
    </>
  )

  const lastSeen = r.last_seen ?? r.received_at
  const ago = fmtAgo(lastSeen, now)
  const phCls = r.ph_class ?? classifyPh(r.ph_value)
  // Refreshes stopped getting through and the reading has passed the 10 minutes after which the app calls a device offline:
  // treat it as old, whatever `is_online` said at the time. (Waiting for both keeps a wrong phone clock from doing this.)
  const agedOut = now - refreshedAt > 60_000 && now - new Date(lastSeen).getTime() > OFFLINE_MS
  const stale = !r.is_online || agedOut
  const lost = error !== null || agedOut   // the phone's connection, not the device's
  const mCls = r.moisture_class ?? 'INVALID'
  const moist = moistPlain()[mCls]
  const moistFault = r.moisture_status && r.moisture_status !== 'OK' ? moistStatusPlain()[r.moisture_status] : undefined

  // The one state that decides whether the number can be used, worst first. Anything but a plain verdict greys the
  // number, so an old, unsettled or unverified reading is never shown as OK.
  const ph: PhState = stale ? { status: 'offline', badge: tr('ph.stale.badge'), label: tr(r.ph_value === null ? 'ph.none.label' : 'ph.stale.label'), hint: tr(agedOut ? 'ph.lost.hint' : 'ph.stale.hint'), muted: 'last known reading, offline', fix: tr('fix.offline') }
    : r.ph_status === 'NOT_READY' ? { status: 'settling', badge: tr('ph.settling.badge'), label: tr('ph.starting.label'), hint: tr('ph.settling.hint'), muted: 'sensor starting' }
    // The device sends no pH status at all when its pH sensor is switched off: nothing is broken, so nothing to fix in the field.
    : r.ph_status === null && r.ph_value === null ? { status: 'paused', badge: tr('ph.off.badge'), label: tr('ph.off.label'), hint: tr('ph.off.hint'), muted: 'sensor off', noPh: true }
    // The probe answers, but with a number outside 3 to 9: its cable is fine, its contact with the soil may not be.
    : r.ph_status === 'OUT_OF_RANGE' ? { ...phPlain().INVALID, hint: tr('ph.range.hint'), muted: 'not valid', fix: tr('act.probeIn'), noPh: true }
    : (r.ph_status && r.ph_status !== 'OK') || (phCls === 'INVALID' && !r.ph_probe_in_air) ? { ...phPlain().INVALID, muted: 'not valid', fix: tr('fix.probe'), noPh: true }
    : r.ph_probe_in_air ? { status: 'acidic', badge: 'Watch', label: tr('ph.air.label'), hint: tr('ph.air.hint'), muted: 'probe may be out of the soil', fix: tr('act.probeIn') }
    : r.cal_expired ? { status: 'calExpired', badge: tr('ph.unv.badge'), label: tr(r.ph_cal_status === 'EXPIRED' ? 'ph.unv.labelExpired' : 'ph.unv.label'), hint: tr('ph.unv.hint'), muted: 'probe needs calibration, may be wrong', fix: tr('fix.calibrate'), to: '/settings/calibrate' }
    : r.ph_stable === false ? { status: 'settling', badge: tr('ph.settling.badge'), label: tr('ph.settling.label'), hint: tr('ph.settling.hint'), muted: 'still settling' }
    : { ...phPlain(...phLimits)[phCls], muted: null }

  // Calibration is the first row of To do, right under the number it affects, so the pop-up does not repeat it.
  const needsCal = ph.status === 'calExpired'
  const openHint = stale || !!ph.noPh

  // One fix at a time. No connection comes first: nothing else can be checked or refreshed until it is back.
  const fix = lost ? { status: 'offline' as Status, text: shortError(error ?? 'network', 'Could not refresh'), to: undefined }
    : ph.fix && !needsCal ? { status: ph.status, text: ph.fix, to: ph.to } : null

  // What to do: the device fix if the number cannot be used, then the top field advice from the rules.
  const asSeen = { ...r, is_online: !stale }
  const todo = actionable(evaluateRules(asSeen, crop, device)).filter((a) => canActOn(a, asSeen))
  const top = todo.find((a) => !isReminder(a)) ?? (ph.fix ? undefined : todo[0])

  return (
    <>
      <div className="on-band">
        <h1 className="text-2xl font-bold tracking-[-0.02em] text-white">{t('home.title')}</h1>
        <p className="mt-0.5 text-base text-band-ink">{stale ? t('home.lastReading', { ago: fmtAgo(r.received_at, now) }) : t('home.updated', { ago })}</p>
      </div>

      {/* The reading and what it means, nothing else. */}
      <section aria-label={t('home.title')} className="card">
        <PhScale value={r.ph_value === null ? null : Number(r.ph_value)} display={num(r.ph_value, 1)} muted={ph.muted} stale={stale} limits={phLimits} intro={intro}>
          {/* One line in every state: the icon and what it means. How old the reading is sits under the title. */}
          <StatusBadge status={ph.status} large><span><span className="sr-only">{ph.badge}: </span>{ph.label}</span></StatusBadge>
        </PhScale>
        {/* Offline or no pH: what that means, in the open, so a next step is left once the pop-up with the fix is closed. */}
        {openHint && <p className="mt-4 text-base text-deep">{ph.hint}</p>}
        {ph.noPh && <div className="mt-2 empty:hidden"><CallTechnician compact /></div>}
      </section>

      {/* What to do, only when there is something. Device fixes (Wi-Fi, probe cable) are the pop-up above the tabs. */}
      {(top || needsCal) && (
        <section className="card pt-4 pb-2" aria-labelledby="home-todo">
          <h2 id="home-todo" className="pb-1 text-base text-ink2">{t('home.todo')}</h2>
          <div className="divide-y divide-line">
            {needsCal && <CalibrateTip />}
            {top && <NavRow tone={isReminder(top) ? 'quiet' : top.severity === 'WARNING' ? 'act' : 'watch'} icon={isReminder(top) ? 'clock' : 'alert-triangle'} title={actionLine(top)} to="/crop" />}
          </div>
        </section>
      )}

      {/* The other readings, values only. Offline: the last values sent, greyed; their age is under the title. */}
      <section className="card pb-2" aria-labelledby="other-readings">
        <h2 id="other-readings" className="sr-only">Other readings</h2>
        <MoistureRow label={t('home.soilMoisture')} value={r.moisture_pct === null ? null : Number(r.moisture_pct)}
          stale={stale} unsure={!!moistFault} band={moistBand ?? undefined} intro={intro}
          badgeKey={mCls}
          badge={<StatusBadge status={moist}>{moistFault ?? tr('moist.class.' + mCls)}</StatusBadge>} />
        <ValueRow label={t('home.airHumidity')} value={r.air_rh === null ? null : `${Number(r.air_rh).toFixed(0)} %`} stale={stale} none={t('home.notAvailable')} />
        <ValueRow label={t('home.airTemp')} value={r.air_temp_c === null ? null : `${num(r.air_temp_c)} °C`} stale={stale} none={t('home.notAvailable')} />
      </section>

      {/* The why, and the device details: mostly for the technician, so last and quiet. Raw values only for the technician. */}
      <Details className="px-5">
        {!openHint && <p>{ph.hint}</p>}
        {ph.fix && !needsCal && !ph.noPh && <CallTechnician compact />}
        <div className="text-ink2">
          <Row label={t('home.phCalibration')}>{cal ? <span className={cal.is_expired ? 'text-alert' : ''}>{fmtDate(cal.expires_on)}{cal.is_expired && ' (expired)'}</span> : 'Not done'}</Row>
          <Row label={t('home.wifi')}>{stale ? 'Offline' : rssiQuality(r.wifi_rssi)}{tech && ` · ${r.wifi_rssi ?? '—'} dBm`}</Row>
          {tech && <>
          <Row label="pH sensor">{r.ph_status ?? '—'}</Row>
          <Row label="Raw pH">{num(r.ph_sensor, 2)}</Row>
          <Row label="Raw moisture">{r.moisture_raw ?? '—'}</Row>
          <Row label="Firmware">{r.fw_version ?? device?.fw_version ?? '—'}</Row>
          <Row label="Settings">v{r.settings_version}</Row>
          <Row label="Reading">{fmtDateTime(r.ts)} · boot {r.boot_id} #{r.seq}</Row>
          </>}
        </div>
      </Details>

      {fix && fixClosed !== fix.text &&
        <FixPopup status={fix.status} text={fix.text} to={fix.to} checking={checking} onRefresh={refresh} onClose={() => setFixClosed(fix.text)} />}
    </>
  )
}

type PhState = { status: Status; badge: string; label: string; hint: string; muted: string | null; fix?: string; to?: string; noPh?: boolean }

/** A device or connection fix, popped up just above the tab bar. Refresh (or open the fix) and close. */
function FixPopup({ status, text, to, checking, onRefresh, onClose }: { status: Status; text: string; to?: string; checking: boolean; onRefresh: () => void; onClose: () => void }) {
  const offline = status === 'offline'
  const btn = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-[scale] duration-[160ms] ease-out active:scale-[0.95]'
  return (
    <>
    <div aria-hidden="true" className="h-16" />{/* room so the last reading can scroll clear of the pop-up */}
    <div className="pointer-events-none fixed inset-x-0 z-10" style={{ bottom: 'calc(6rem + max(0.5rem, env(safe-area-inset-bottom)))' }}>
    <div role="status" className={`pop-shadow pointer-events-auto mx-4 flex min-h-16 flex-wrap items-center gap-x-3 gap-y-1 rounded-card bg-card py-2.5 pr-2.5 pl-4 text-deep sm:mx-auto sm:max-w-[34rem]`}>
      <IconTile tone={offline ? 'watch' : 'act'} icon={offline ? 'wifi-off' : 'alert-triangle'} />
      <span className="min-w-0 flex-[1_1_7rem] text-base font-bold">{checking ? tr('home.checking') : text}</span>
      <span className="ml-auto flex shrink-0 gap-2">
        {to
          ? <Link to={to} aria-label={text} className={`${btn} bg-muted text-deep`}><Icon name="chevron-right" size={20} /></Link>
          : <button type="button" onClick={onRefresh} aria-disabled={checking} aria-label={tr('home.checkAgain')} className={`${btn} bg-muted text-deep`}><Icon name="refresh" size={20} /></button>}
        <button type="button" onClick={onClose} aria-label="Close" className={`${btn} text-ink2`}><Icon name="x" size={20} /></button>
      </span>
    </div>
    </div>
    </>
  )
}

/** A plain value: no range or rule applies to air humidity or temperature, so a scale would only decorate.
 *  Moisture uses the same row, with its bar below. Offline: grey. */
function ValueRow({ label, value, stale, none, badge, first = false }: {
  label: string; value: string | null; stale: boolean; none: string; badge?: ReactNode; first?: boolean
}) {
  return (
    <div className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-1 ${first ? 'pb-3' : 'min-h-14 border-t border-line py-3'}`}>
      <span className="text-base text-ink2">{label}</span>
      <span className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
        {badge}
        {value === null ? <span className="text-base text-ink2">{none}</span>
          : <span className={`text-lg font-bold tabular-nums ${stale ? 'text-ink2' : 'text-deep'}`}><Settle value={value}>{value}</Settle></span>}
      </span>
    </div>
  )
}
