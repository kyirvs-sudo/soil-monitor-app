import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useDevice } from '../lib/device'
import { useCalibration, useLatestReading, useNow } from '../lib/hooks'
import { calSlopeOffset, fetchCurrentSettings, fetchLatestAppEdit, queueSettingsPatch, validateSettings } from '../lib/settings'
import { fmtDate, fmtInterval, manilaToday, num } from '../lib/format'
import type { DeviceSettingsRow, LatestReading } from '../lib/types'
import { ActionBar, Alert, Chip, Details, ErrorBanner, ErrorText, Guess, LiveValue, NextReadingBadge, Row, StateBanner, StatusBadge, StepIndicator, useStepTop } from '../components/ui'
import { CaptureStep } from '../components/CaptureStep'
import { Icon } from '../components/icons'
import { plainDeviceStatus } from '../lib/errors'
import { useSessionState } from '../lib/session'
import { useTechMode } from '../lib/tech'
import { TechLocked } from '../components/TechUnlock'
import { Link, useNavigate } from 'react-router-dom'

type Step = 'intro' | 'low' | 'high' | 'review' | 'done'
interface Sample { id: number; sensor: number; stable: boolean; at: string }

const SLOPE_OK: [number, number] = [0.8, 1.2]   // GUESS: typical healthy probe range for warning only

/** Collects fresh readings (newer than the step start) while a buffer step is open. */
function useSamples(r: LatestReading | null, active: boolean, startedAt: number) {
  const [samples, setSamples] = useState<Sample[]>([])
  const seen = useRef(new Set<number>())
  useEffect(() => { setSamples([]); seen.current = new Set() }, [startedAt])
  useEffect(() => {
    if (!active || !r || r.ph_sensor === null || seen.current.has(r.id)) return
    if (new Date(r.received_at).getTime() < startedAt) return
    seen.current.add(r.id)
    setSamples((s) => [...s, { id: r.id, sensor: Number(r.ph_sensor), stable: r.ph_stable !== false, at: r.received_at }])
  }, [r, active, startedAt])
  return samples
}

function BufferStep({ buffer, r, samples, value, setValue, onBack, onNext, uploadSec, now, minValue }: {
  buffer: number; r: LatestReading | null; samples: Sample[]
  value: string; setValue: (v: string) => void; onBack: () => void; onNext: () => void
  uploadSec: number; now: number
  minValue?: number   // high buffer: must be at least 1.0 above the low-buffer reading
}) {
  const last = samples[samples.length - 1]
  const prev = samples[samples.length - 2]
  // Two readings within 0.1 (a single reading is never "Stable").
  const steady = !!last && !!prev && last.stable && Math.abs(last.sensor - prev.sensor) <= 0.1
  const problemOf = (x: string) => {
    const v = Number(x)
    return !(v >= 2 && v <= 10) ? 'Must be 2 to 10' : minValue !== undefined && v < minValue ? `Too low: needs ${minValue.toFixed(2)} or more` : undefined
  }
  return (
    <CaptureStep instruction={<>Rinse probe, then put it in pH {buffer.toFixed(2)} buffer.</>}
      live={last ? last.sensor.toFixed(2) : null} sampleKey={last?.id ?? 'none'} steady={steady}
      captured={value === '' ? null : value} problem={value === '' ? undefined : problemOf(value)}
      onCapture={() => { const v = last!.sensor.toFixed(2); setValue(v); if (!problemOf(v)) onNext() }}
      onRetake={() => setValue('')} onNext={onNext} onBack={onBack}
      lastIso={r?.received_at} uploadSec={uploadSec} now={now}
      details={<>
        <p>Rinse with distilled water and blot dry. Stable means two readings within 0.1. A new reading comes about every {fmtInterval(uploadSec)}.</p>
        {minValue !== undefined && <p>This reading must be at least 1.0 above the first one. If it is not, go back and repeat the first buffer.</p>}
        {samples.length > 1 && <p className="tabular-nums">Recent: {samples.slice(-5).map((x) => x.sensor.toFixed(2)).join(', ')}</p>}
        <div>
          <label className="label" htmlFor={`cap-${buffer}`}>Type the reading</label>
          <input id={`cap-${buffer}`} className="input tabular-nums" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
        </div>
      </>} />
  )
}

export default function Calibrate() {
  const { deviceId } = useDevice()
  const tech = useTechMode()
  const navigate = useNavigate()
  const { reading: r } = useLatestReading(deviceId, 5000)
  const { cal, reload: reloadCal } = useCalibration(deviceId)
  const now = useNow(2000)
  // Steps and captured values survive a tab switch (kept until the tab closes or Done is tapped).
  const FRESH = { step: 'intro' as Step, bufHigh: 6.86, readLow: '', readHigh: '', notes: '' }
  const [wiz, setWiz] = useSessionState(`calWizard:${deviceId}`, FRESH)
  const { bufHigh, readLow, readHigh, notes } = wiz
  const setBufHigh = (v: number) => setWiz((w) => ({ ...w, bufHigh: v }))
  const setReadLow = (v: string) => setWiz((w) => ({ ...w, readLow: v }))
  const setReadHigh = (v: string) => setWiz((w) => ({ ...w, readHigh: v }))
  const setNotes = (v: string) => setWiz((w) => ({ ...w, notes: v }))
  const [stepStart, setStepStart] = useState(Date.now())
  const [current, setCurrent] = useState<DeviceSettingsRow | null>(null)
  const [settingsErr, setSettingsErr] = useState<string | null>(null)
  const [settingsLoading, setSettingsLoading] = useState(true)
  const [attempt, setAttempt] = useState(0)   // bumped by "Try again"
  const [saving, setSaving] = useState(false)
  const [saveErr, setSaveErr] = useState<string | null>(null)
  const [queuedVersion, setQueuedVersion] = useState<number | null>(null)
  const [ack, setAck] = useState<DeviceSettingsRow | null>(null)
  // A "done" screen only makes sense in the visit that saved (it watches for the device's reply).
  const step: Step = wiz.step === 'done' && queuedVersion === null ? 'intro' : wiz.step

  useStepTop(step)

  const BUF_LOW = 4.0
  const samples = useSamples(r, step === 'low' || step === 'high', stepStart)

  useEffect(() => {
    let alive = true
    setSettingsErr(null); setSettingsLoading(true)
    fetchCurrentSettings(deviceId).then((c) => { if (alive) setCurrent(c) })
      .catch((e) => { if (alive) setSettingsErr(e.message) })
      .finally(() => { if (alive) setSettingsLoading(false) })
    return () => { alive = false }
  }, [deviceId, attempt])

  // After saving, watch for the device to acknowledge the queued version.
  useEffect(() => {
    if (step !== 'done' || queuedVersion === null) return
    const t = setInterval(async () => {
      const row = await fetchLatestAppEdit(deviceId)
      if (row && row.settings_version >= queuedVersion) setAck(row)
    }, 5000)
    return () => clearInterval(t)
  }, [step, queuedVersion, deviceId])

  const go = (s: Step) => { setWiz((w) => ({ ...w, step: s })); setStepStart(Date.now()) }
  const lo = Number(readLow), hi = Number(readHigh)
  const { slope, offset } = calSlopeOffset(BUF_LOW, bufHigh, lo, hi)
  const spanOk = hi - lo >= 1.0
  const slopeOk = slope >= SLOPE_OK[0] && slope <= SLOPE_OK[1]
  const uploadSec = Math.round((current?.settings.timing.upload_interval_ms ?? 60000) / 1000)
  const expiryDays = current?.settings.ph.cal_expiry_days ?? 30

  async function save() {
    if (!current) return
    setSaving(true); setSaveErr(null)
    try {
      const calDate = manilaToday()
      const next = structuredClone(current.settings)
      next.ph.cal_buf_low = BUF_LOW
      next.ph.cal_buf_high = bufHigh
      next.ph.cal_read_low = Math.round(lo * 100) / 100
      next.ph.cal_read_high = Math.round(hi * 100) / 100
      next.ph.cal_date = calDate
      const problems = validateSettings(next)
      if (problems.length) throw new Error(problems.join('; '))
      // 1) settings for the device (what actually changes the readings). Only the cal keys:
      //    a full JSON would undo any Settings or Moisture edit the device has not applied yet.
      const { cal_buf_low, cal_buf_high, cal_read_low, cal_read_high, cal_date } = next.ph
      const version = await queueSettingsPatch(deviceId, { ph: { cal_buf_low, cal_buf_high, cal_read_low, cal_read_high, cal_date } })
      // 2) calibration record (slope/offset/expiry are computed by the database)
      const { error } = await supabase.from('calibration_log').insert({
        device_id: deviceId, cal_date: calDate, buf_low: BUF_LOW, buf_high: bufHigh,
        read_low: next.ph.cal_read_low, read_high: next.ph.cal_read_high,
        expiry_days: expiryDays, settings_version: version, notes: notes || null,
      })
      if (error) throw new Error(`Settings queued (v${version}) but calibration log failed: ${error.message}`)
      setQueuedVersion(version)
      reloadCal()
      setWiz({ ...FRESH, bufHigh, step: 'done' })   // captured values are used up: the next calibration starts clean
      setStepStart(Date.now())
    } catch (e) {
      setSaveErr((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const stepIdx = (['intro', 'low', 'high', 'review', 'done'] as Step[]).indexOf(step)

  if (!tech) return (
    <TechLocked title="Calibrate pH"
      what="Calibration needs pH buffer solutions and takes about 10 minutes. The technician does it about once a month." />
  )

  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-[-0.02em] text-white">Calibrate pH</h1>
        <Link to="/settings" aria-label="Close (your progress is kept)" className="inline-flex min-h-12 shrink-0 items-center gap-1.5 rounded-field bg-white/12 px-4 text-base font-semibold text-white hover:bg-white/20 active:bg-white/20"><Icon name="x" size={20} />Close</Link>
      </div>
      <StepIndicator steps={['Prepare', `pH ${BUF_LOW.toFixed(2)}`, `pH ${bufHigh.toFixed(2)}`, 'Save']} current={stepIdx} />

      {step === 'intro' && (
        <>
          {settingsErr && <ErrorBanner raw={settingsErr} lead="Could not read device settings" onRetry={() => setAttempt((n) => n + 1)} />}
          {r && !r.is_online ? <StateBanner kind="offline" title="Device offline. Check power and Wi-Fi." />
            : !current && !settingsErr && (settingsLoading ? <StateBanner kind="nodata" title="Loading…" />
              : <StateBanner kind="nodata" title="Waiting for the device…" action={{ label: 'Check again', onClick: () => setAttempt((n) => n + 1) }} />)}

          <section className="card space-y-4">
            <h2 className="text-xl font-bold text-balance">Get two buffers, distilled water and tissue.</h2>
            <div>
              <span className="label" id="buf-label">Second buffer</span>
              <div role="group" aria-labelledby="buf-label" className="grid grid-cols-2 gap-2">
                {[6.86, 7.0].map((b) => (
                  <Chip key={b} on={bufHigh === b} onClick={() => setBufHigh(b)}>pH {b.toFixed(2)}</Chip>
                ))}
              </div>
            </div>
            <Details label="Before you start">
              <p>The first buffer is pH 4.00. Keep both in the shade: their values hold at about 25 °C. Each step takes a few minutes.</p>
              <div>
                <Row label="Last calibrated">{cal ? fmtDate(cal.cal_date) : 'Never'}</Row>
                {cal && <Row label="Valid until"><span className={cal.is_expired ? 'text-alert' : ''}>{fmtDate(cal.expires_on)}{cal.is_expired && ' (expired)'}</span></Row>}
                {cal && <Row label="Slope / offset">{num(cal.slope, 4)} / {num(cal.offset, 3)}</Row>}
                <Row label="Device status">{r?.ph_cal_status ?? '—'}</Row>
              </div>
            </Details>
          </section>

          <ActionBar>
            <button className="btn-primary flex-1" disabled={!current} onClick={() => go('low')}>Start</button>
          </ActionBar>
        </>
      )}

      {step === 'low' && (
        <BufferStep buffer={BUF_LOW} r={r} samples={samples}
          value={readLow} setValue={setReadLow} onBack={() => go('intro')} onNext={() => go('high')} uploadSec={uploadSec} now={now} />
      )}

      {step === 'high' && (
        <BufferStep buffer={bufHigh} r={r} samples={samples}
          value={readHigh} setValue={setReadHigh} onBack={() => go('low')} onNext={() => go('review')}
          minValue={readLow !== '' && Number.isFinite(lo) ? Math.round((lo + 1) * 100) / 100 : undefined} uploadSec={uploadSec} now={now} />
      )}

      {step === 'review' && (
        <>
          <section className="card space-y-1 pt-4 pb-2">
            <h2 className="pb-1 text-xl font-bold">Check, then save.</h2>
            <Row label={`pH ${BUF_LOW.toFixed(2)} read`}>{lo.toFixed(2)}</Row>
            <Row label={`pH ${bufHigh.toFixed(2)} read`}>{hi.toFixed(2)}</Row>
            <Row label="Probe">{!spanOk ? <StatusBadge status="error">Act: repeat buffers</StatusBadge>
              : slopeOk ? <StatusBadge status="preferred">OK</StatusBadge> : <StatusBadge status="dry">Watch: check buffers</StatusBadge>}</Row>
            <Details label="All numbers and notes" className="pt-1">
              {!spanOk ? <p>The second reading must be at least 1.0 above the first. Go back and repeat both buffers.</p>
                : !slopeOk && <p>Slope {slope.toFixed(2)} is outside {SLOPE_OK[0]}–{SLOPE_OK[1]}<Guess />. Check the buffers and probe, or save anyway.</p>}
              <div>
                <Row label="Date">{fmtDate(manilaToday())}</Row>
                <Row label="Valid for">{expiryDays} days</Row>
                <Row label="Slope">{spanOk ? slope.toFixed(4) : '—'}</Row>
                <Row label="Offset">{spanOk ? offset.toFixed(3) : '—'}</Row>
              </div>
              <div>
                <label className="label" htmlFor="cal-notes">Notes</label>
                <input id="cal-notes" className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Buffer lot, temperature…" />
              </div>
            </Details>
          </section>
          {saveErr && <Alert tone="error"><ErrorText raw={saveErr} lead="Could not save the calibration" /></Alert>}
          <ActionBar>
            <button className="btn-ghost" onClick={() => go('high')}>Back</button>
            <button className="btn-primary flex-1" disabled={!spanOk || saving} onClick={save}>
              {saving ? 'Saving…' : 'Save'}
            </button>
          </ActionBar>
        </>
      )}

      {step === 'done' && (() => {
        const applied = !!ack && (ack.status === 'applied' || ack.status === 'unchanged')
        // Only readings taken after the device applied the change say anything about the new calibration.
        const after = applied && r && ack!.applied_at && new Date(r.received_at) > new Date(ack!.applied_at) && r.ph_value !== null ? Number(r.ph_value) : null
        const off = after === null ? null : Math.abs(after - bufHigh)
        return (
          <>
            <StateBanner key={applied ? 'ok' : 'wait'} kind={applied ? 'ok' : !ack || ack.status === 'pending' ? 'settling' : 'error'}
              title={!ack || ack.status === 'pending' ? 'Saved. Waiting for device…' : applied ? 'Calibration applied' : plainDeviceStatus(ack.status)}
              extra={ack?.device_error ? <Details><p>{ack.device_error}</p></Details> : undefined} />
            {applied && (
              <section className="card">
                <h2 className="text-xl font-bold leading-snug text-balance">Rinse probe, then put it back in pH {bufHigh.toFixed(2)}.</h2>
                <p className="sr-only" aria-live="polite">{after === null ? '' : `Reading ${after.toFixed(2)}, ${off! <= 0.1 ? 'OK' : 'off target'}`}</p>
                <div className="flex flex-col items-center gap-3 py-5">
                  <LiveValue value={after === null ? null : after.toFixed(2)} sampleKey={after === null ? 'none' : r?.id ?? 'none'} />
                  {off === null ? <NextReadingBadge lastIso={r?.received_at} uploadSec={uploadSec} now={now} />
                    : off <= 0.1 ? <StatusBadge status="preferred">OK</StatusBadge> : <StatusBadge status="dry">Off by {off.toFixed(2)}</StatusBadge>}
                </div>
                <Details label="If it stays off"><p>Target {bufHigh.toFixed(2)} ± 0.10. Let the reading settle first. If it stays off, calibrate again.</p></Details>
              </section>
            )}
            <ActionBar>
              <button className="btn-primary flex-1" onClick={() => { setWiz(FRESH); setAck(null); setQueuedVersion(null); navigate('/settings') }}>Done</button>
            </ActionBar>
          </>
        )
      })()}
    </>
  )
}
