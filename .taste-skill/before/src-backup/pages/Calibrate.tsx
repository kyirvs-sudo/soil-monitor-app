import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useDevice } from '../lib/device'
import { useCalibration, useLatestReading, useNow } from '../lib/hooks'
import { calSlopeOffset, fetchCurrentSettings, fetchLatestAppEdit, queueSettings, validateSettings } from '../lib/settings'
import { fmtAgo, fmtDateTime, manilaToday, num } from '../lib/format'
import type { DeviceSettingsRow, LatestReading } from '../lib/types'
import { Alert, Guess, Row, StateBanner, StatusBadge, StepIndicator } from '../components/ui'
import { Icon } from '../components/icons'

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

function BufferStep({ title, buffer, r, samples, value, setValue, onBack, onNext, nextLabel, uploadSec, now }: {
  title: string; buffer: number; r: LatestReading | null; samples: Sample[]
  value: string; setValue: (v: string) => void; onBack: () => void; onNext: () => void
  nextLabel: string; uploadSec: number; now: number
}) {
  const last = samples[samples.length - 1]
  const prev = samples[samples.length - 2]
  const steady = !!last && last.stable && (!prev || Math.abs(last.sensor - prev.sensor) <= 0.1)
  const v = Number(value)
  const valid = value !== '' && v >= 2 && v <= 10
  return (
    <>
      <section className="card space-y-3">
        <h2 className="text-xl font-semibold leading-snug">{title}</h2>
        <ol className="space-y-2.5">
          {[<>Rinse the probe with distilled water and blot it dry.</>,
            <>Put the probe in the <b className="font-semibold">pH {buffer.toFixed(2)}</b> buffer.</>,
            <>Wait until the reading says <b className="font-semibold">Stable</b> (two readings within 0.1).</>].map((t, i) => (
            <li key={i} className="flex gap-2.5 text-base leading-relaxed">
              <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-bold">{i + 1}</span>
              <span>{t}</span>
            </li>
          ))}
        </ol>
      </section>

      <section className="card flex flex-col items-center gap-2 text-center" aria-live="polite">
        <p className="flex items-center gap-2 text-sm font-semibold text-ink2">
          <span className="inline-flex items-center gap-1 rounded-full bg-lavender px-2 py-0.5 text-xs font-bold text-on-accent"><span className="h-1.5 w-1.5 rounded-full bg-on-accent" />LIVE</span>
          Reading before calibration
        </p>
        <p className="text-live font-bold tracking-[-0.03em] tabular-nums">{last ? last.sensor.toFixed(2) : '—'}</p>
        {!last && <StatusBadge status="waiting">Waiting for a new reading…</StatusBadge>}
        {last && (steady
          ? <StatusBadge status="preferred">Stable</StatusBadge>
          : <StatusBadge status="settling">Settling</StatusBadge>)}
        <p className="text-sm text-ink2">
          {samples.length} new reading{samples.length === 1 ? '' : 's'} · the device sends one about every {uploadSec} s
          {r && <> · last {fmtAgo(r.received_at, now)}</>}
        </p>
        {samples.length > 1 && (
          <p className="text-sm tabular-nums text-ink2">Recent: {samples.slice(-5).map((x) => x.sensor.toFixed(2)).join(', ')}</p>
        )}
        <button className="btn-secondary mt-1 w-full" disabled={!last} onClick={() => setValue(last!.sensor.toFixed(2))}>
          Use live value{last ? ` (${last.sensor.toFixed(2)})` : ''}
        </button>
      </section>

      <div>
        <label className="label" htmlFor={`cap-${buffer}`}>Captured reading in pH {buffer.toFixed(2)}</label>
        <input id={`cap-${buffer}`} className="input tabular-nums" inputMode="decimal" value={value} placeholder="e.g. 4.10"
          onChange={(e) => setValue(e.target.value)} />
        <p className="mt-1.5 text-sm text-ink2">Or type the value from the serial monitor (sensor pH, before calibration).</p>
        {value !== '' && !valid && <p className="mt-1.5 text-sm font-semibold text-alert">Must be between 2 and 10.</p>}
        {valid && last && !steady && <p className="mt-1.5 text-sm font-semibold text-acid">Reading is not stable yet. Capturing now may give a poor calibration.</p>}
      </div>

      <div className="flex gap-3">
        <button className="btn-ghost" onClick={onBack}>Back</button>
        <button className="btn-primary flex-1" disabled={!valid} onClick={onNext}>{nextLabel}</button>
      </div>
    </>
  )
}

export default function Calibrate() {
  const { deviceId } = useDevice()
  const { reading: r } = useLatestReading(deviceId, 5000)
  const { cal, reload: reloadCal } = useCalibration(deviceId)
  const now = useNow(2000)
  const [step, setStep] = useState<Step>('intro')
  const [bufHigh, setBufHigh] = useState(6.86)
  const [readLow, setReadLow] = useState('')
  const [readHigh, setReadHigh] = useState('')
  const [notes, setNotes] = useState('')
  const [stepStart, setStepStart] = useState(Date.now())
  const [current, setCurrent] = useState<DeviceSettingsRow | null>(null)
  const [settingsErr, setSettingsErr] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveErr, setSaveErr] = useState<string | null>(null)
  const [queuedVersion, setQueuedVersion] = useState<number | null>(null)
  const [ack, setAck] = useState<DeviceSettingsRow | null>(null)

  const BUF_LOW = 4.0
  const samples = useSamples(r, step === 'low' || step === 'high', stepStart)

  useEffect(() => {
    fetchCurrentSettings(deviceId).then(setCurrent).catch((e) => setSettingsErr(e.message))
  }, [deviceId])

  // After saving, watch for the device to acknowledge the queued version.
  useEffect(() => {
    if (step !== 'done' || queuedVersion === null) return
    const t = setInterval(async () => {
      const row = await fetchLatestAppEdit(deviceId)
      if (row && row.settings_version >= queuedVersion) setAck(row)
    }, 5000)
    return () => clearInterval(t)
  }, [step, queuedVersion, deviceId])

  const go = (s: Step) => { setStep(s); setStepStart(Date.now()) }
  const lo = Number(readLow), hi = Number(readHigh)
  const { slope, offset } = calSlopeOffset(BUF_LOW, bufHigh, lo, hi)
  const spanOk = hi - lo >= 1.0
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
      // 1) settings for the device (what actually changes the readings)
      const version = await queueSettings(deviceId, next)
      // 2) calibration record (slope/offset/expiry are computed by the database)
      const { error } = await supabase.from('calibration_log').insert({
        device_id: deviceId, cal_date: calDate, buf_low: BUF_LOW, buf_high: bufHigh,
        read_low: next.ph.cal_read_low, read_high: next.ph.cal_read_high,
        expiry_days: expiryDays, settings_version: version, notes: notes || null,
      })
      if (error) throw new Error(`Settings queued (v${version}) but calibration log failed: ${error.message}`)
      setQueuedVersion(version)
      reloadCal()
      go('done')
    } catch (e) {
      setSaveErr((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const stepIdx = (['intro', 'low', 'high', 'review', 'done'] as Step[]).indexOf(step)

  return (
    <>
      <h1 className="text-2xl font-bold tracking-[-0.02em] text-white">Calibrate pH probe</h1>
      <StepIndicator steps={['Prepare', `pH ${BUF_LOW.toFixed(2)}`, `pH ${bufHigh.toFixed(2)}`, 'Save']} current={stepIdx} />

      {step === 'intro' && (
        <>
          {cal?.is_expired && (
            <StateBanner kind="calExpired" title="Calibration expired">
              It expired on {cal.expires_on}. Calibrate now so the pH numbers can be trusted again.
            </StateBanner>
          )}
          {settingsErr && <Alert tone="error">{settingsErr}</Alert>}
          {!current && !settingsErr && (
            <StateBanner kind="nodata" title="Device settings not received yet">
              A calibration cannot be saved until the device reports its settings. Power it on and wait for it to sync.
            </StateBanner>
          )}
          {r && !r.is_online && (
            <StateBanner kind="offline" title="Device looks offline">
              Live readings will not update until it reconnects. Check the power and Wi-Fi at the field box.
            </StateBanner>
          )}

          <section className="card space-y-3">
            <h2 className="text-xl font-semibold">What you need</h2>
            <ul className="space-y-1.5 text-base leading-relaxed">
              <li>• pH 4.00 buffer</li>
              <li>• pH 6.86 or 7.00 buffer</li>
              <li>• Distilled water and tissue</li>
            </ul>
            <p className="text-sm text-ink2">
              The device must be online. It sends a reading about every {uploadSec >= 60 ? `${Math.round(uploadSec / 60)} min` : `${uploadSec} seconds`}, so each step takes a few minutes.
            </p>
            <div>
              <span className="label">Second buffer</span>
              <div className="grid grid-cols-2 gap-2">
                {[6.86, 7.0].map((b) => (
                  <button key={b} type="button" aria-pressed={bufHigh === b} onClick={() => setBufHigh(b)}
                    className={bufHigh === b ? 'chip-on' : 'chip-off'}>
                    pH {b.toFixed(2)}
                  </button>
                ))}
              </div>
            </div>
          </section>

          <section className="card py-2">
            <Row label="Last calibrated">{cal ? cal.cal_date : 'Never'}</Row>
            {cal && <Row label="Valid until">{cal.expires_on}</Row>}
            <Row label="Device online">{r?.is_online ? 'Yes' : 'No'}</Row>
            {cal && (
              <details className="group">
                <summary className="flex min-h-12 cursor-pointer items-center justify-between text-base font-semibold text-forest">
                  Technical details
                  <Icon name="chevron-down" size={20} className="transition-transform duration-200 group-open:rotate-180" />
                </summary>
                <div className="pb-2">
                  <Row label="Slope / offset">{num(cal.slope, 4)} / {num(cal.offset, 3)}</Row>
                  <Row label="Device cal status">{r?.ph_cal_status ?? '—'}</Row>
                </div>
              </details>
            )}
          </section>

          <button className="btn-primary w-full" disabled={!current} onClick={() => go('low')}>Start calibration</button>
        </>
      )}

      {step === 'low' && (
        <BufferStep title={`Put the probe in pH ${BUF_LOW.toFixed(2)} buffer`} buffer={BUF_LOW} r={r} samples={samples}
          value={readLow} setValue={setReadLow} onBack={() => go('intro')} onNext={() => go('high')}
          nextLabel="Capture and continue" uploadSec={uploadSec} now={now} />
      )}

      {step === 'high' && (
        <BufferStep title={`Put the probe in pH ${bufHigh.toFixed(2)} buffer`} buffer={bufHigh} r={r} samples={samples}
          value={readHigh} setValue={setReadHigh} onBack={() => go('low')} onNext={() => go('review')}
          nextLabel="Capture and review" uploadSec={uploadSec} now={now} />
      )}

      {step === 'review' && (
        <>
          <section className="card space-y-1 py-3">
            <h2 className="pb-1 text-xl font-semibold">Check and save</h2>
            <Row label={`Reading in pH ${BUF_LOW.toFixed(2)}`}>{lo.toFixed(2)}</Row>
            <Row label={`Reading in pH ${bufHigh.toFixed(2)}`}>{hi.toFixed(2)}</Row>
            <Row label="Calibration date">{manilaToday()}</Row>
            <Row label="Valid for">{expiryDays} days</Row>
            <details className="group">
              <summary className="flex min-h-12 cursor-pointer items-center justify-between text-base font-semibold text-forest">
                Technical details
                <Icon name="chevron-down" size={20} className="transition-transform duration-200 group-open:rotate-180" />
              </summary>
              <div className="pb-1">
                <Row label="Slope">{spanOk ? slope.toFixed(4) : '—'}</Row>
                <Row label="Offset">{spanOk ? offset.toFixed(3) : '—'}</Row>
              </div>
            </details>
          </section>
          {!spanOk && (
            <StateBanner kind="error" title="Readings are too close together">
              The high-buffer reading must be at least 1.0 above the low-buffer reading. Go back and repeat the steps.
            </StateBanner>
          )}
          {spanOk && (slope < SLOPE_OK[0] || slope > SLOPE_OK[1]) && (
            <Alert tone="warn">Slope {slope.toFixed(2)} is outside {SLOPE_OK[0]}–{SLOPE_OK[1]}<Guess />. Check the buffers and probe, or save anyway.</Alert>
          )}
          <div>
            <label className="label" htmlFor="cal-notes">Notes (optional)</label>
            <input id="cal-notes" className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Buffer lot, temperature…" />
          </div>
          {saveErr && <Alert tone="error">{saveErr}</Alert>}
          <div className="flex gap-3">
            <button className="btn-ghost" onClick={() => go('high')}>Back</button>
            <button className="btn-primary flex-1" disabled={!spanOk || saving} onClick={save}>
              {saving ? 'Saving…' : 'Save calibration'}
            </button>
          </div>
          <p className="text-sm text-ink2">The device picks up the new calibration within about a minute.</p>
        </>
      )}

      {step === 'done' && (
        <>
          <StateBanner kind={ack && (ack.status === 'applied' || ack.status === 'unchanged') ? 'ok' : !ack || ack.status === 'pending' ? 'settling' : 'error'}
            title={!ack || ack.status === 'pending' ? 'Saved. Waiting for the device…'
              : ack.status === 'applied' || ack.status === 'unchanged' ? 'Calibration applied' : `Device reported: ${ack.status}`}>
            {!ack || ack.status === 'pending' ? 'The device picks it up within about a minute.' : null}
            {ack?.applied_at && <> Applied {fmtDateTime(ack.applied_at)}.</>}
            {ack?.device_error && <> {ack.device_error}</>}
          </StateBanner>
          <Alert tone="info">
            To check: rinse the probe, put it back in pH {bufHigh.toFixed(2)} buffer, and see that Home reads close to {bufHigh.toFixed(2)} once the device has applied the new settings.
          </Alert>
          <button className="btn-primary w-full" onClick={() => { setReadLow(''); setReadHigh(''); setAck(null); go('intro') }}>Done</button>
        </>
      )}
    </>
  )
}
