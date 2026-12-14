import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useDevice } from '../lib/device'
import { supabase } from '../lib/supabase'
import { useCalibration } from '../lib/hooks'
import { diffSettings, fetchCurrentSettings, fetchLatestAppEdit, patchIsEmpty, queueSettingsPatch, validateSettings } from '../lib/settings'
import { checkTechPin, setTechMode, useTechMode } from '../lib/tech'
import { fmtDateTime } from '../lib/format'
import { Icon } from '../components/icons'
import type { DeviceSettingsJson, DeviceSettingsRow } from '../lib/types'
import { Alert, Guess, PageTitle, Row, StateBanner, StatusBadge, type Status } from '../components/ui'

function NumField({ label, value, onChange, step = 'any', hint }: {
  label: string; value: number; onChange: (n: number) => void; step?: string; hint?: ReactNode
}) {
  const id = `f-${label.replace(/\W+/g, '-').toLowerCase()}`
  return (
    <div>
      <label className="label" htmlFor={id}>{label}</label>
      <input id={id} className="input tabular-nums" type="number" inputMode="decimal" step={step} value={Number.isFinite(value) ? value : ''}
        onChange={(e) => onChange(e.target.value === '' ? NaN : Number(e.target.value))} />
      {hint && <p className="mt-1.5 text-sm text-ink2">{hint}</p>}
    </div>
  )
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (b: boolean) => void }) {
  return (
    <label className="flex min-h-14 cursor-pointer items-center justify-between gap-3 border-b border-line py-2 last:border-b-0">
      <span className="text-base text-deep">{label}</span>
      <input type="checkbox" role="switch" className="peer sr-only" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span aria-hidden="true"
        className="relative h-8 w-14 shrink-0 rounded-full border-[1.5px] border-line bg-muted transition-colors duration-200 peer-checked:border-forest peer-checked:bg-forest peer-focus-visible:outline-3 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-forest
          after:absolute after:top-[1.5px] after:left-[1.5px] after:h-[26px] after:w-[26px] after:rounded-full after:bg-white after:shadow-[0_1px_2px_rgba(0,0,0,0.2)] after:transition-transform after:duration-200 after:ease-out peer-checked:after:translate-x-6" />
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

function TechUnlock() {
  const [open, setOpen] = useState(false)
  const [pin, setPin] = useState('')
  const [bad, setBad] = useState(false)
  function submit(e: FormEvent) {
    e.preventDefault()
    if (checkTechPin(pin)) { setTechMode(true); setPin('') } else setBad(true)
  }
  if (!open) return (
    <button className="btn-secondary w-full" onClick={() => setOpen(true)}>
      <Icon name="sliders" size={20} /> I'm a technician
    </button>
  )
  return (
    <form onSubmit={submit} className="space-y-3">
      <div>
        <label className="label" htmlFor="tech-pin">Technician PIN <Guess /></label>
        <input id="tech-pin" className="input tabular-nums" type="password" inputMode="numeric" autoComplete="off" autoFocus
          value={pin} onChange={(e) => { setPin(e.target.value); setBad(false) }} />
        {bad && <p className="mt-1.5 text-sm font-semibold text-alert">Wrong PIN.</p>}
      </div>
      <div className="flex gap-3">
        <button type="button" className="btn-ghost" onClick={() => { setOpen(false); setPin(''); setBad(false) }}>Cancel</button>
        <button className="btn-primary flex-1">Unlock</button>
      </div>
    </form>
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
  const { cal } = useCalibration(deviceId)
  const [current, setCurrent] = useState<DeviceSettingsRow | null>(null)
  const [lastEdit, setLastEdit] = useState<DeviceSettingsRow | null>(null)
  const [draft, setDraft] = useState<DeviceSettingsJson | null>(null)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const [saving, setSaving] = useState(false)

  async function load() {
    try {
      const [c, e] = await Promise.all([fetchCurrentSettings(deviceId), fetchLatestAppEdit(deviceId)])
      setCurrent(c); setLastEdit(e); setDraft(c ? structuredClone(c.settings) : null); setLoadErr(null)
    } catch (err) { setLoadErr((err as Error).message) }
  }
  useEffect(() => { load() }, [deviceId]) // eslint-disable-line react-hooks/exhaustive-deps

  if (loadErr) return <StateBanner kind="error" title="Could not load settings" action={{ label: 'Try again', onClick: load }}>{loadErr}</StateBanner>
  if (!current || !draft) return (
    <StateBanner kind="nodata" title="No settings from the device yet" action={{ label: 'Refresh', onClick: load }}>
      {deviceId} sends its settings after it starts. Turn it on and wait for it to sync.
    </StateBanner>
  )

  const upd = (f: (d: DeviceSettingsJson) => void) => setDraft((d) => { const n = structuredClone(d!); f(n); return n })
  const problems = validateSettings(draft)
  const patch = diffSettings(current.settings, draft)
  const dirty = !patchIsEmpty(patch)
  const pending = lastEdit?.status === 'pending'

  async function save() {
    setSaving(true); setMsg(null)
    try {
      // Only the changed keys: a pending edit from another screen is not overwritten.
      const v = await queueSettingsPatch(deviceId, patch)
      setMsg({ tone: 'ok', text: `Sent (settings v${v}). The device applies it within about 1 minute.` })
      await load()
    } catch (e) { setMsg({ tone: 'error', text: (e as Error).message }) }
    finally { setSaving(false) }
  }

  const d = draft, m = d.moisture
  const levelsSet = m.low_pct >= 0 && m.high_pct >= 0
  return (
    <>
      <PageTitle>Settings</PageTitle>

      {/* ---- Farmer view: minimal ---- */}
      <section className="card py-2">
        <Row label="Device">
          {pending
            ? <StatusBadge status="waiting">Waiting for device</StatusBadge>
            : lastEdit && (lastEdit.status === 'invalid' || lastEdit.status === 'stale')
              ? <StatusBadge status={statusTone[lastEdit.status]}>Last change not applied</StatusBadge>
              : <StatusBadge status="preferred">Up to date</StatusBadge>}
        </Row>
        <Row label="Last updated">{fmtDateTime(current.applied_at ?? current.created_at)}</Row>
        <Row label="pH calibration">
          {cal ? (cal.is_expired ? <Link to="/calibrate" className="text-alert underline">Expired · calibrate</Link> : `Valid until ${cal.expires_on}`)
            : <Link to="/calibrate" className="text-forest underline">Not done · calibrate</Link>}
        </Row>
        <Row label="Moisture levels">{levelsSet ? `Dry below ${m.low_pct}% · wet above ${m.high_pct}%` : 'Not set up yet'}</Row>
      </section>

      {!tech && (
        <section className="card space-y-3">
          <h2 className="text-lg font-semibold">Technician tools</h2>
          <p className="text-sm text-ink2">Sensor setup, reading intervals and pH limits. For the technician who installs the device.</p>
          <TechUnlock />
        </section>
      )}

      {/* ---- Technician view ---- */}
      {tech && (
        <>
          <div className="flex items-center justify-between gap-3 pt-4">
            <h2 className="flex items-center gap-2 text-xl font-bold text-deep"><Icon name="sliders" size={22} className="text-forest" /> Technician</h2>
            <button className="btn-ghost min-h-11 px-5 text-base" onClick={() => setTechMode(false)}>Lock</button>
          </div>

          <section className="card">
            <h3 className="text-lg font-semibold">Moisture sensor</h3>
            <div className="py-1">
              <Row label="Dry reading (air)">{m.raw_dry || 'not set'}</Row>
              <Row label="Wet reading (water)">{m.raw_wet}</Row>
              <Row label="Levels">{levelsSet ? `Dry below ${m.low_pct}% · wet above ${m.high_pct}%` : 'Not set'}</Row>
            </div>
            <Link to="/settings/moisture" className="btn-primary mt-3 w-full">Set up moisture sensor <Icon name="arrow-right" size={20} /></Link>
          </section>

          <section className="card space-y-4">
            <h3 className="text-lg font-semibold">How often</h3>
            <IntervalSelect label="Read sensors" valueMs={d.timing.sample_interval_ms} options={READ_OPTS}
              onChange={(ms) => upd((x) => { x.timing.sample_interval_ms = ms })} />
            <IntervalSelect label="Send to the cloud" valueMs={d.timing.upload_interval_ms} options={SEND_OPTS}
              onChange={(ms) => upd((x) => { x.timing.upload_interval_ms = ms })} />
            <p className="text-sm text-ink2">Sending more often uses more mobile data and battery.</p>
          </section>

          <section className="card space-y-4">
            <h3 className="text-lg font-semibold">pH limits</h3>
            <div className="grid grid-cols-2 gap-3">
              <NumField label="Acidic below" value={d.ph.acidic_below} step="0.1" onChange={(n) => upd((x) => { x.ph.acidic_below = n })} />
              <NumField label="Good up to" value={d.ph.preferred_max} step="0.1" onChange={(n) => upd((x) => { x.ph.preferred_max = n })} />
            </div>
            <p className="text-sm text-ink2">PhilRice: acidic below 5.5, good for rice 5.5–6.5.</p>
            <NumField label="Ignore small changes (pH)" value={d.ph.hysteresis} step="0.05" onChange={(n) => upd((x) => { x.ph.hysteresis = n })}
              hint="Stops the label flickering near a limit. 0 to 0.5, usually 0.1." />
            <NumField label="Calibration valid for (days)" value={d.ph.cal_expiry_days} step="1"
              onChange={(n) => upd((x) => { x.ph.cal_expiry_days = Math.round(n) })} hint="After this, advice pauses until the probe is calibrated again." />
          </section>

          <section className="card pt-4 pb-1">
            <h3 className="pb-1 text-lg font-semibold">Sensors on/off</h3>
            <Toggle label="pH sensor" checked={d.features.ph} onChange={(b) => upd((x) => { x.features.ph = b })} />
            <Toggle label="Moisture sensor" checked={d.features.moisture} onChange={(b) => upd((x) => { x.features.moisture = b })} />
            <Toggle label="Air temperature & humidity" checked={d.features.sht30} onChange={(b) => upd((x) => { x.features.sht30 = b })} />
            <Toggle label="Warn if pH probe is out of the soil" checked={d.features.ph_air_check} onChange={(b) => upd((x) => { x.features.ph_air_check = b })} />
          </section>

          <details className="group card py-1">
            <summary className="flex min-h-12 cursor-pointer items-center justify-between text-base font-semibold">
              Sync details
              <Icon name="chevron-down" size={20} className="transition-transform duration-200 group-open:rotate-180" />
            </summary>
            <div className="pb-2">
              <Row label="Device is using">v{current.settings_version} · {current.updated_by}</Row>
              {lastEdit && <Row label={`Last app change v${lastEdit.settings_version}`}><StatusBadge status={statusTone[lastEdit.status] ?? 'neutral'}>{lastEdit.status}</StatusBadge></Row>}
              {lastEdit?.device_error && <p className="pb-2 text-sm font-semibold text-alert">{lastEdit.device_error}</p>}
            </div>
          </details>

          {(dirty || msg) && (
            <div className="sticky z-[5] space-y-3 rounded-3xl bg-card p-3 shadow-[0_12px_32px_-10px_rgba(31,61,39,0.35),0_2px_6px_-2px_rgba(31,61,39,0.12)]"
              style={{ bottom: 'calc(5.5rem + max(0.75rem, env(safe-area-inset-bottom)))' }}>
              {problems.length > 0 && <Alert tone="error"><ul className="list-disc pl-4">{problems.map((p) => <li key={p}>{p}</li>)}</ul></Alert>}
              {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
              {dirty && (
                <div className="flex gap-3">
                  <button className="btn-ghost" onClick={() => setDraft(structuredClone(current.settings))}>Reset</button>
                  <button className="btn-primary flex-1" disabled={problems.length > 0 || saving} onClick={save}>
                    {saving ? 'Sending…' : 'Send to device'}
                  </button>
                </div>
              )}
            </div>
          )}
        </>
      )}

      <button className="btn-ghost mt-2 w-full" onClick={() => supabase.auth.signOut()}>
        <Icon name="log-out" size={20} /> Sign out
      </button>
    </>
  )
}
