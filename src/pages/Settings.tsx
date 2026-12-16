import { useEffect, useState, type ReactNode } from 'react'
import { useDevice } from '../lib/device'
import { supabase } from '../lib/supabase'
import { useCalibration, useLatestReading, useNow } from '../lib/hooks'
import { diffSettings, fetchCurrentSettings, fetchLatestAppEdit, patchIsEmpty, queueSettingsPatch, validateSettings } from '../lib/settings'
import { setTechMode, techPinSet, useTechMode } from '../lib/tech'
import { TechUnlock } from '../components/TechUnlock'
import { LanguageSelect } from '../components/LanguageSelect'
import { useT } from '../lib/i18n'
import { CallTechnician } from '../components/Contact'
import { fmtDate, fmtDateTime } from '../lib/format'
import { Icon } from '../components/icons'
import { clearSession, readSession } from '../lib/session'
import type { DeviceSettingsJson, DeviceSettingsRow } from '../lib/types'
import { Alert, ErrorBanner, ErrorText, Fold, LinkRow, Loading, PageTitle, Row, Sheet, StateBanner, StatusBadge, type Status } from '../components/ui'
import { useThemePref, type ThemePref } from '../components/theme'

function NumField({ label, value, onChange, step = 'any', hint, error }: {
  label: string; value: number; onChange: (n: number) => void; step?: string; hint?: ReactNode; error?: string
}) {
  const id = `f-${label.replace(/\W+/g, '-').toLowerCase()}`
  return (
    <div>
      <label className="label" htmlFor={id}>{label}</label>
      <input id={id} className={`input tabular-nums ${error ? 'border-alert' : ''}`} type="number" inputMode="decimal" step={step}
        value={Number.isFinite(value) ? value : ''} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-err` : undefined}
        onChange={(e) => onChange(e.target.value === '' ? NaN : Number(e.target.value))} />
      {error && <p id={`${id}-err`} className="mt-1.5 flex items-start gap-1.5 text-base font-bold text-alert"><Icon name="alert-octagon" size={18} className="mt-0.5" />{error}</p>}
      {hint && <p className="mt-1.5 text-base text-ink2">{hint}</p>}
    </div>
  )
}

// PhilRice preferred range for rice; the "restore" button and the risk check compare against these.
const PHILRICE = { acidic_below: 5.5, preferred_max: 6.5 }

/** Errors for the fields on this screen, worded with the field labels. */
function fieldErrors(d: DeviceSettingsJson) {
  const e: Partial<Record<'acidic_below' | 'preferred_max' | 'hysteresis' | 'cal_expiry_days', string>> = {}
  const p = d.ph
  if (!Number.isFinite(p.acidic_below)) e.acidic_below = 'Enter a number.'
  else if (p.acidic_below < 3 || p.acidic_below > 9) e.acidic_below = 'Must be between 3 and 9.'
  if (!Number.isFinite(p.preferred_max)) e.preferred_max = 'Enter a number.'
  else if (p.preferred_max > 9) e.preferred_max = 'Must be 9 or lower.'
  else if (Number.isFinite(p.acidic_below) && p.preferred_max <= p.acidic_below) e.preferred_max = 'Must be higher than “Acidic below”.'
  if (!Number.isFinite(p.hysteresis)) e.hysteresis = 'Enter a number.'
  else if (p.hysteresis < 0 || p.hysteresis > 0.5) e.hysteresis = 'Must be between 0 and 0.5.'
  if (!Number.isFinite(p.cal_expiry_days)) e.cal_expiry_days = 'Enter a number of days.'
  else if (p.cal_expiry_days < 1 || p.cal_expiry_days > 365) e.cal_expiry_days = 'Must be between 1 and 365 days.'
  return e
}
const FIELD_PROBLEM = /^(ph\.(acidic_below|preferred_max|hysteresis|cal_expiry_days) must|Acidic cutoff|Preferred max|Hysteresis|Cal expiry)/

const LABELS: Record<string, string> = {
  'timing.sample_interval_ms': 'Read sensors', 'timing.upload_interval_ms': 'Send to the cloud',
  'ph.acidic_below': 'Acidic below', 'ph.preferred_max': 'Good up to', 'ph.hysteresis': 'Ignore small changes',
  'ph.cal_expiry_days': 'Calibration valid for', 'features.ph': 'pH sensor', 'features.moisture': 'Moisture sensor',
  'features.sht30': 'Air temperature & humidity', 'features.ph_air_check': 'Warn if pH probe is out of the soil',
}
function fmtVal(key: string, v: unknown) {
  if (typeof v === 'boolean') return v ? 'On' : 'Off'
  if (key.endsWith('_ms') && typeof v === 'number') return v >= 3600000 ? `${v / 3600000} h` : v >= 60000 ? `${v / 60000} min` : `${v / 1000} s`
  if (key === 'ph.cal_expiry_days') return `${v} days`
  return String(v)
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (b: boolean) => void }) {
  return (
    <label className="flex min-h-14 cursor-pointer items-center justify-between gap-3 border-b border-line py-2 last:border-b-0">
      <span className="text-base text-deep">{label}</span>
      <input type="checkbox" role="switch" className="peer sr-only" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span aria-hidden="true"
        className="relative h-8 w-14 shrink-0 rounded-full border-[1.5px] border-ink2 bg-muted transition-colors duration-200 peer-checked:border-forest peer-checked:bg-forest peer-focus-visible:outline-3 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-forest
          after:absolute after:top-[1.5px] after:left-[1.5px] after:h-[26px] after:w-[26px] after:rounded-full after:bg-white after:ring-1 after:ring-ink2/30 after:transition-transform after:duration-200 after:ease-out peer-checked:after:translate-x-6" />
    </label>
  )
}

/** Plain-language interval picker. Keeps an unusual current value as a "Custom" option. */
function IntervalSelect({ label, valueMs, options, onChange }: {
  label: string; valueMs: number; options: number[]; onChange: (ms: number) => void
}) {
  const fmt = (ms: number) => ms === 60000 ? 'minute' : ms === 3600000 ? 'hour' : ms < 60000 ? `${ms / 1000} seconds` : ms < 3600000 ? `${ms / 60000} minutes` : `${ms / 3600000} hours`
  const opts = options.includes(valueMs) ? options : [...options, valueMs].sort((a, b) => a - b)
  const id = `i-${label.replace(/\W+/g, '-').toLowerCase()}`
  return (
    <div>
      <label className="label" htmlFor={id}>{label}</label>
      <select id={id} className="input" value={valueMs} onChange={(e) => onChange(Number(e.target.value))}>
        {opts.map((ms) => <option key={ms} value={ms}>Every {fmt(ms)}{options.includes(ms) ? '' : ' (custom)'}</option>)}
      </select>
    </div>
  )
}

const statusTone: Record<string, Status> = {
  pending: 'waiting', applied: 'preferred', unchanged: 'preferred', stale: 'neutral', invalid: 'error',
}

const READ_OPTS = [5000, 10000, 30000, 60000, 300000]
const SEND_OPTS = [30000, 60000, 300000, 900000, 1800000, 3600000]

export default function SettingsPage() {
  const { deviceId } = useDevice()
  const tech = useTechMode()
  const t = useT()
  const [themePref, setThemePref] = useThemePref()
  const { cal } = useCalibration(deviceId)
  // Is the device online? Same 10-minute rule as Home when refreshes stop getting through.
  const { reading: got, error: readErr, loading: readLoading } = useLatestReading(deviceId, 60000, false)
  const now = useNow()
  const r = got?.device_id === deviceId ? got : null
  const offline = !!r && (!r.is_online || (!!readErr && now - new Date(r.last_seen ?? r.received_at).getTime() > 600_000))
  const [current, setCurrent] = useState<DeviceSettingsRow | null>(null)
  const [lastEdit, setLastEdit] = useState<DeviceSettingsRow | null>(null)
  const [draft, setDraft] = useState<DeviceSettingsJson | null>(null)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)   // false only until the first answer: no settings before then is not news
  const [askSignOut, setAskSignOut] = useState(false)
  // The next person on this phone starts locked, with no technician drafts or half-done wizards.
  async function signOut() {
    setTechMode(false)
    try { sessionStorage.clear() } catch { /* blocked storage: nothing to clear */ }
    await supabase.auth.signOut()
  }
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const [confirmRisk, setConfirmRisk] = useState(false)
  const [barOpen, setBarOpen] = useState(false)
  const [editLimits, setEditLimits] = useState(false)   // pH limits change every farmer's verdict: shown read-only until asked   // the save bar floats over the form: one row until opened

  // Unsent technician changes survive a tab switch, as long as the device is still on the same settings version.
  const DRAFT_KEY = `settingsDraft:${deviceId}`
  async function load() {
    try {
      const [c, e] = await Promise.all([fetchCurrentSettings(deviceId), fetchLatestAppEdit(deviceId)])
      const saved = readSession<{ base: number; draft: DeviceSettingsJson }>(DRAFT_KEY)
      setCurrent(c); setLastEdit(e); setLoadErr(null)
      setDraft(c ? (saved && saved.base === c.settings_version ? saved.draft : structuredClone(c.settings)) : null)
    } catch (err) { setLoadErr((err as Error).message) }
    finally { setLoaded(true) }
  }
  useEffect(() => { load() }, [deviceId]) // eslint-disable-line react-hooks/exhaustive-deps

  const isDirty = !!current && !!draft && !patchIsEmpty(diffSettings(current.settings, draft))
  useEffect(() => {
    if (!current || !draft) return
    if (isDirty) sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ base: current.settings_version, draft }))
    else clearSession(DRAFT_KEY)
  }, [current, draft, isDirty, DRAFT_KEY])
  // Closing or reloading the tab with unsent changes asks first.
  useEffect(() => {
    if (!isDirty) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [isDirty])

  // Help and Sign out stay reachable on every state: the "No devices / wrong account" banner sends people here.
  const footer = (
    <>
      <section className="card space-y-3" aria-labelledby="display-title">
        <h2 id="display-title" className="text-lg font-bold">{t('settings.display')}</h2>
        <div role="group" aria-labelledby="display-title" className="grid grid-cols-3 rounded-btn border-[1.5px] border-ink2 bg-muted p-1">
          {([['auto', 'settings.themeAuto'], ['light', 'settings.themeLight'], ['dark', 'settings.themeDark']] as const).map(([k, l]) => (
            <button key={k} type="button" aria-pressed={themePref === k} onClick={() => setThemePref(k as ThemePref)}
              className={`min-h-11 rounded-[0.625rem] px-0.5 text-[length:min(var(--text-base),5.2vw)] font-bold text-deep transition-colors duration-[160ms] ease-out ${themePref === k ? 'bg-card ring-2 ring-forest ring-inset' : 'active:bg-card/50'}`}>{t(l)}</button>
          ))}
        </div>
      </section>
      <section className="card space-y-3">
        <h2 className="text-lg font-bold">{t('settings.help')}</h2>
        <CallTechnician />
        <div className="-mb-3 divide-y divide-line border-t border-line">
          {(['help.q1', 'help.q2', 'help.q3', 'help.q4'] as const).map((q) => (
            <details key={q} className="group">
              <summary className="flex min-h-14 cursor-pointer items-center justify-between gap-3 text-base font-semibold text-deep">
                {t(q)}
                <Icon name="chevron-down" size={20} className="shrink-0 transition-[rotate] duration-200 ease-out group-open:rotate-180" />
              </summary>
              <p className="pb-3 text-base leading-relaxed text-ink2">{t(`${q}a` as 'help.q1a')}</p>
            </details>
          ))}
        </div>
        <LanguageSelect />
      </section>
      <section className="card py-1">
        <button type="button" className="flex min-h-14 w-full items-center justify-center text-base font-bold text-alert transition-opacity duration-[160ms] ease-out active:opacity-60" onClick={() => setAskSignOut(true)}>
          {t('settings.signOut')}
        </button>
      </section>
      <Sheet open={askSignOut} onClose={() => setAskSignOut(false)} title={t('settings.signOutAsk')}>
        <div className="space-y-3">
          <button type="button" className="btn w-full bg-alert-bg text-alert" onClick={signOut}>{t('settings.signOut')}</button>
          <button type="button" data-first className="btn-ghost w-full" onClick={() => setAskSignOut(false)}>{t('common.cancel')}</button>
        </div>
      </Sheet>
    </>
  )

  if (loadErr) return (
    <>
      <PageTitle>{t('settings.title')}</PageTitle>
      <ErrorBanner raw={loadErr} lead="Could not load settings" onRetry={load} />
      {footer}
    </>
  )
  if (!current || !draft) return (
    <>
      <PageTitle>{t('settings.title')}</PageTitle>
      {loaded ? <StateBanner kind="nodata" title="Waiting for the device…" action={{ label: 'Check again', onClick: load }} /> : <Loading height="h-44" />}
      {footer}
    </>
  )

  const upd = (f: (d: DeviceSettingsJson) => void) => { setConfirmRisk(false); setDraft((d) => { const n = structuredClone(d!); f(n); return n }) }
  const fErr = fieldErrors(draft)
  const fieldErrCount = Object.keys(fErr).length
  // Problems not shown under a field on this screen (e.g. moisture values) still show in the save bar.
  const problems = validateSettings(draft)
  const otherProblems = problems.filter((p) => !FIELD_PROBLEM.test(p))
  const patch = diffSettings(current.settings, draft)
  const dirty = !patchIsEmpty(patch)
  // What changes, in the field labels: shown before sending.
  const changes = Object.entries(patch).flatMap(([sec, vals]) => Object.entries(vals as Record<string, unknown>).map(([k, v]) => {
    const key = `${sec}.${k}`
    return { key, label: LABELS[key] ?? key, from: fmtVal(key, (current.settings[sec as keyof DeviceSettingsJson] as Record<string, unknown>)[k]), to: fmtVal(key, v) }
  }))
  // Changes that alter what every farmer sees need an explicit confirm.
  const risks = [
    ...(['ph', 'moisture', 'sht30'] as const).filter((f) => current.settings.features[f] && !draft.features[f])
      .map((f) => `${LABELS[`features.${f}`]} off: its readings and advice stop.`),
    ...((draft.ph.acidic_below !== current.settings.ph.acidic_below || draft.ph.preferred_max !== current.settings.ph.preferred_max)
      && (draft.ph.acidic_below !== PHILRICE.acidic_below || draft.ph.preferred_max !== PHILRICE.preferred_max)
      ? ['Not PhilRice (5.5–6.5). Changes every farmer\u2019s pH status.'] : []),
  ]
  const isPhilRice = draft.ph.acidic_below === PHILRICE.acidic_below && draft.ph.preferred_max === PHILRICE.preferred_max
  const pending = lastEdit?.status === 'pending'

  async function save() {
    setSaving(true); setMsg(null)
    try {
      // Only the changed keys: a pending edit from another screen is not overwritten.
      const v = await queueSettingsPatch(deviceId, patch)
      clearSession(DRAFT_KEY)
      setBarOpen(false)
      setMsg({ tone: 'ok', text: `Sent (v${v}). Takes about 1 minute.` })
      await load()
    } catch (e) { setMsg({ tone: 'error', text: (e as Error).message }) }
    finally { setSaving(false) }
  }

  const d = draft, m = d.moisture
  const levelsSet = m.low_pct >= 0 && m.high_pct >= 0
  const calibration = !cal ? 'Not done' : cal.is_expired ? <StatusBadge status="calExpired">Expired</StatusBadge> : `Until ${fmtDate(cal.expires_on)}`
  return (
    <>
      <PageTitle>{t('settings.title')}</PageTitle>

      {/* ---- Farmer view: minimal ---- */}
      <section className="card py-2">
        <Row label="Device">
          {offline ? <StatusBadge status="offline">{t('ph.stale.badge')}</StatusBadge>
            : !r ? (readLoading || (got && !readErr) ? 'Checking…' : readErr ? 'Could not check' : 'No readings yet')
            : pending ? <StatusBadge status="waiting">Waiting</StatusBadge>
            : lastEdit && (lastEdit.status === 'invalid' || lastEdit.status === 'stale')
              ? <StatusBadge status="dry">Change not applied</StatusBadge>
              : <StatusBadge status="preferred">OK</StatusBadge>}
        </Row>
        {/* The technician taps these two to change them; for the farmer they only say what is set. */}
        {tech ? <>
          <LinkRow label="Calibrate pH" to="/settings/calibrate">{calibration}</LinkRow>
          <LinkRow label="Moisture setup" to="/settings/moisture">{levelsSet ? `${m.low_pct}–${m.high_pct}%` : 'Not set up'}</LinkRow>
        </> : <>
          <Row label="pH calibration">{calibration}</Row>
          <Row label="Normal moisture">{levelsSet ? `${m.low_pct}–${m.high_pct}%` : 'Not set up'}</Row>
        </>}
      </section>

      {!tech && techPinSet && <section className="card py-1"><TechUnlock /></section>}

      {/* ---- Technician view ---- */}
      {tech && (
        <>
          <section aria-label="Device settings" className="card divide-y divide-line py-1">
          <Fold grouped label="Timing" value={fmtVal('timing.upload_interval_ms', d.timing.upload_interval_ms)}>
            <div className="space-y-4 pt-1">
              <IntervalSelect label="Read sensors" valueMs={d.timing.sample_interval_ms} options={READ_OPTS}
                onChange={(ms) => upd((x) => { x.timing.sample_interval_ms = ms })} />
              <IntervalSelect label="Send to cloud" valueMs={d.timing.upload_interval_ms} options={SEND_OPTS}
                onChange={(ms) => upd((x) => { x.timing.upload_interval_ms = ms })} />
              <p className="text-base text-ink2">Sending more often uses more data and battery.</p>
            </div>
          </Fold>

          <Fold grouped label="pH limits" value={Number.isFinite(d.ph.acidic_below) && Number.isFinite(d.ph.preferred_max) ? `${d.ph.acidic_below}–${d.ph.preferred_max}` : undefined}>
            {!editLimits && fieldErrCount === 0 ? (<>
              <Row label="Acidic below">{d.ph.acidic_below}</Row>
              <Row label="Good up to">{d.ph.preferred_max}</Row>
              <Row label="Ignore changes under">{d.ph.hysteresis}</Row>
              <Row label="Calibration lasts">{d.ph.cal_expiry_days} days</Row>
              <p className="py-3 text-base text-ink2">Changes every farmer's pH status. PhilRice: 5.5–6.5.</p>
              <button type="button" className="btn-secondary w-full" onClick={() => setEditLimits(true)}>Edit</button>
            </>) : (
              <div className="space-y-4 pt-1">
                <div className="grid grid-cols-2 gap-3">
                  <NumField label="Acidic below" value={d.ph.acidic_below} step="0.1" error={fErr.acidic_below} onChange={(n) => upd((x) => { x.ph.acidic_below = n })} />
                  <NumField label="Good up to" value={d.ph.preferred_max} step="0.1" error={fErr.preferred_max} onChange={(n) => upd((x) => { x.ph.preferred_max = n })} />
                </div>
                {!isPhilRice && (
                  <button type="button" className="tap-link text-forest" onClick={() => upd((x) => { Object.assign(x.ph, PHILRICE) })}>Use PhilRice 5.5–6.5</button>
                )}
                <NumField label="Ignore changes under (pH)" value={d.ph.hysteresis} step="0.05" error={fErr.hysteresis} onChange={(n) => upd((x) => { x.ph.hysteresis = n })} />
                <NumField label="Calibration lasts (days)" value={d.ph.cal_expiry_days} step="1" error={fErr.cal_expiry_days}
                  onChange={(n) => upd((x) => { x.ph.cal_expiry_days = Math.round(n) })} />
              </div>
            )}
          </Fold>

          <Fold grouped label="Sensors" value={`${[d.features.ph, d.features.moisture, d.features.sht30].filter(Boolean).length} of 3 on`}>
            <Toggle label="pH" checked={d.features.ph} onChange={(b) => upd((x) => { x.features.ph = b })} />
            <Toggle label="Moisture" checked={d.features.moisture} onChange={(b) => upd((x) => { x.features.moisture = b })} />
            <Toggle label="Air temperature & humidity" checked={d.features.sht30} onChange={(b) => upd((x) => { x.features.sht30 = b })} />
            <Toggle label="Warn if pH probe leaves soil" checked={d.features.ph_air_check} onChange={(b) => upd((x) => { x.features.ph_air_check = b })} />
          </Fold>

          <Fold grouped label="Sync" value={`v${current.settings_version}`}>
            <Row label="Applied"><span className="whitespace-nowrap">{fmtDateTime(current.applied_at ?? current.created_at)}</span></Row>
            <Row label="Changed by">{current.updated_by}</Row>
            <Row label="Dry / wet raw">{m.raw_dry} / {m.raw_wet}</Row>
            {lastEdit && <Row label={`App change v${lastEdit.settings_version}`}><StatusBadge status={statusTone[lastEdit.status] ?? 'neutral'}>{lastEdit.status}</StatusBadge></Row>}
            {lastEdit?.device_error && <p className="pb-2 text-base font-bold text-alert">{lastEdit.device_error}</p>}
          </Fold>
          </section>

          {(dirty || msg) && (
            <div className="sticky z-[5] space-y-3 pop-shadow rounded-card bg-card p-3 transition-[opacity,translate] duration-[250ms] ease-(--ease-drawer) starting:translate-y-4 starting:opacity-0"
              style={{ bottom: 'calc(5.5rem + max(0.75rem, env(safe-area-inset-bottom)))' }}>
              {dirty && !barOpen ? (
                <div className="flex items-center gap-3">
                  <p className="min-w-0 flex-1 text-base font-bold text-deep">
                    {changes.length === 1 ? '1 change' : `${changes.length} changes`} not sent
                    {fieldErrCount > 0 && <span className="block text-sm font-semibold text-alert">Fix {fieldErrCount === 1 ? '1 field' : `${fieldErrCount} fields`}</span>}
                  </p>
                  <button className="btn-primary px-5" onClick={() => setBarOpen(true)}>Review</button>
                </div>
              ) : <>
              {dirty && (
                <div className="flex justify-end">
                  <button type="button" className="tap-link text-ink2" onClick={() => setBarOpen(false)}>Hide <Icon name="chevron-down" size={18} /></button>
                </div>
              )}
              {fieldErrCount > 0 && (
                <Alert tone="error">
                  Fix {fieldErrCount === 1 ? '1 field' : `${fieldErrCount} fields`}.{' '}
                  <button type="button" className="tap-link text-alert underline underline-offset-4" onClick={() => {
                    // The bar floats over the form: bring the first bad field into view above it, then focus it.
                    const el = document.querySelector<HTMLInputElement>('input[aria-invalid="true"]')
                    if (!el) return
                    const fold = el.closest('details')
                    if (fold) fold.open = true
                    const top = window.scrollY + el.getBoundingClientRect().top - 120   // label and error stay clear of the bar
                    window.scrollTo({ top, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
                    el.focus({ preventScroll: true })
                  }}>Show me</button>
                </Alert>
              )}
              {otherProblems.length > 0 && <Alert tone="error"><ul className="list-disc pl-4">{otherProblems.map((p) => <li key={p}>{p}</li>)}</ul></Alert>}
              {dirty && changes.length > 0 && (
                <div className="px-1">
                  <p className="text-base font-bold text-deep">{changes.length === 1 ? '1 change' : `${changes.length} changes`} to send</p>
                  <ul className="mt-1 space-y-0.5 text-base text-deep">
                    {changes.map((c) => (
                      <li key={c.key} className="flex flex-wrap gap-x-1.5"><span className="text-ink2">{c.label}:</span>
                        <span className="tabular-nums">{c.from} <span aria-hidden="true">→</span><span className="sr-only">to</span> <b className="font-bold">{c.to}</b></span></li>
                    ))}
                  </ul>
                </div>
              )}
              {dirty && risks.length > 0 && fieldErrCount === 0 && (
                <Alert tone="warn">
                  <ul className="space-y-1">{risks.map((r) => <li key={r}>{r}</li>)}</ul>
                  <label className="mt-2 flex min-h-11 cursor-pointer items-center gap-2.5 font-semibold">
                    <input type="checkbox" className="h-6 w-6 shrink-0 accent-forest" checked={confirmRisk} onChange={(e) => setConfirmRisk(e.target.checked)} />
                    Send anyway
                  </label>
                </Alert>
              )}
              {msg && <Alert tone={msg.tone}>{msg.tone === 'error' ? <ErrorText raw={msg.text} lead="Could not send to the device" /> : msg.text}</Alert>}
              {dirty && (
                <div className="flex gap-3">
                  <button className="btn-ghost" onClick={() => { setConfirmRisk(false); setDraft(structuredClone(current.settings)) }}>Reset</button>
                  <button className="btn-primary flex-1" disabled={problems.length > 0 || saving || (risks.length > 0 && !confirmRisk)} onClick={save}>
                    {saving ? 'Sending…' : 'Send to device'}
                  </button>
                </div>
              )}
              </>}
            </div>
          )}
        </>
      )}

      {footer}
    </>
  )
}
