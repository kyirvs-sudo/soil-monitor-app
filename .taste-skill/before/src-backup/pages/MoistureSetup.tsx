import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useDevice } from '../lib/device'
import { useLatestReading, useNow } from '../lib/hooks'
import { applyPatch, fetchCurrentSettings, fetchLatestAppEdit, queueSettingsPatch, validateSettings, type SettingsPatch } from '../lib/settings'
import { fitLine, gwc, rawToPct } from '../lib/moisture'
import { useTechMode } from '../lib/tech'
import { fmtAgo, fmtDateTime } from '../lib/format'
import type { DeviceSettingsRow, LatestReading } from '../lib/types'
import { Icon } from '../components/icons'
import { Alert, Guess, Row, StateBanner, StatusBadge, StepIndicator } from '../components/ui'

type Step = 'dry' | 'wet' | 'levels' | 'save' | 'done'
const STEPS: Step[] = ['dry', 'wet', 'levels', 'save']
const STEADY_RAW = 40   // GUESS: two raw readings within ±40 ADC counts = steady

interface GSample { id: number; raw: string; wet: string; dry: string }
const SAMPLES_KEY = (dev: string) => `gravSamples:${dev}`

/** Fresh raw moisture readings received after the step started. */
function useRawSamples(r: LatestReading | null, active: boolean, startedAt: number) {
  const [s, setS] = useState<number[]>([])
  const seen = useRef(new Set<number>())
  useEffect(() => { setS([]); seen.current = new Set() }, [startedAt])
  useEffect(() => {
    if (!active || !r || r.moisture_raw === null || seen.current.has(r.id)) return
    if (new Date(r.received_at).getTime() < startedAt) return
    seen.current.add(r.id)
    setS((x) => [...x, Number(r.moisture_raw)])
  }, [r, active, startedAt])
  return s
}

function LiveRaw({ samples, r, now, note }: { samples: number[]; r: LatestReading | null; now: number; note?: string }) {
  const last = samples[samples.length - 1], prev = samples[samples.length - 2]
  const steady = last !== undefined && prev !== undefined && Math.abs(last - prev) <= STEADY_RAW
  return (
    <section className="card flex flex-col items-center gap-2 text-center" aria-live="polite">
      <p className="flex items-center gap-2 text-sm font-semibold text-ink2">
        <span className="inline-flex items-center gap-1 rounded-full bg-lavender px-2 py-0.5 text-xs font-bold text-on-accent"><span className="h-1.5 w-1.5 rounded-full bg-on-accent" />LIVE</span>
        Raw sensor reading
      </p>
      <p className="text-live font-bold tracking-[-0.03em] tabular-nums">{last ?? '—'}</p>
      {last === undefined ? <StatusBadge status="waiting">Waiting for a new reading…</StatusBadge>
        : steady ? <StatusBadge status="preferred">Steady</StatusBadge>
          : <StatusBadge status="settling">Wait for one more reading</StatusBadge>}
      <p className="text-sm text-ink2">
        {samples.length} new reading{samples.length === 1 ? '' : 's'}{r && <> · last {fmtAgo(r.received_at, now)}</>}
        {samples.length > 1 && <> · recent {samples.slice(-4).join(', ')}</>}
      </p>
      {note && <p className="text-sm text-ink2">{note}</p>}
    </section>
  )
}

function RawInput({ id, label, value, setValue, live, current }: {
  id: string; label: string; value: string; setValue: (v: string) => void; live?: number; current: number
}) {
  const v = Number(value)
  const bad = value !== '' && (!Number.isInteger(v) || v < 0 || v > 4095)
  return (
    <div className="card space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className="btn-secondary" disabled={live === undefined} onClick={() => setValue(String(live))}>Use live value</button>
        <button type="button" className="btn-ghost" onClick={() => setValue(String(current))}>Keep {current}</button>
      </div>
      <div>
        <label className="label" htmlFor={id}>{label}</label>
        <input id={id} className="input tabular-nums" inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value.trim())} />
        {bad && <p className="mt-1.5 text-sm font-semibold text-alert">Must be a whole number from 0 to 4095.</p>}
      </div>
    </div>
  )
}

export default function MoistureSetup() {
  const tech = useTechMode()
  const { deviceId } = useDevice()
  const { reading: r } = useLatestReading(deviceId, 5000)
  const now = useNow(2000)
  const [current, setCurrent] = useState<DeviceSettingsRow | null>(null)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [step, setStep] = useState<Step>('dry')
  const [stepStart, setStepStart] = useState(Date.now())
  const [rawDry, setRawDry] = useState('')
  const [rawWet, setRawWet] = useState('')
  const [mode, setMode] = useState<'skip' | 'type' | 'lab'>('skip')
  const [low, setLow] = useState('')
  const [high, setHigh] = useState('')
  const [gLow, setGLow] = useState('')
  const [gHigh, setGHigh] = useState('')
  const [samples, setSamples] = useState<GSample[]>(() => {
    try { return JSON.parse(localStorage.getItem(SAMPLES_KEY(deviceId)) || '[]') } catch { return [] }
  })
  const [saving, setSaving] = useState(false)
  const [saveErr, setSaveErr] = useState<string | null>(null)
  const [queued, setQueued] = useState<number | null>(null)
  const [ack, setAck] = useState<DeviceSettingsRow | null>(null)

  useEffect(() => {
    fetchCurrentSettings(deviceId).then((c) => {
      setCurrent(c)
      if (c) {
        const m = c.settings.moisture
        setRawDry(String(m.raw_dry)); setRawWet(String(m.raw_wet))
        if (m.low_pct >= 0) setLow(String(m.low_pct))
        if (m.high_pct >= 0) setHigh(String(m.high_pct))
      }
    }).catch((e) => setLoadErr(e.message))
  }, [deviceId])

  // Lab weights often come back days later: keep the table on this phone.
  useEffect(() => { localStorage.setItem(SAMPLES_KEY(deviceId), JSON.stringify(samples)) }, [samples, deviceId])

  useEffect(() => {
    if (step !== 'done' || queued === null) return
    const t = setInterval(async () => {
      const row = await fetchLatestAppEdit(deviceId)
      if (row && row.settings_version >= queued) setAck(row)
    }, 5000)
    return () => clearInterval(t)
  }, [step, queued, deviceId])

  const liveRaw = useRawSamples(r, step === 'dry' || step === 'wet', stepStart)
  const go = (s: Step) => { setStep(s); setStepStart(Date.now()) }

  const dryN = Number(rawDry), wetN = Number(rawWet)

  // Gravimetric fit: x = sensor % (with the NEW dry/wet), y = true GWC %.
  const rows = useMemo(() => samples.map((s) => {
    const raw = Number(s.raw)
    const pct = s.raw === '' ? null : rawToPct(raw, dryN, wetN)
    const g = s.wet === '' || s.dry === '' ? null : gwc(Number(s.wet), Number(s.dry))
    return { ...s, pct, g }
  }), [samples, dryN, wetN])
  const fit = useMemo(() => fitLine(rows.filter((x) => x.pct !== null && x.g !== null).map((x) => ({ x: x.pct!, y: x.g! }))), [rows])
  const toSensor = (g: string) => {
    if (!fit || g === '' || fit.a === 0) return null
    return Math.round(Math.min(100, Math.max(0, (Number(g) - fit.b) / fit.a)))
  }
  const labLow = toSensor(gLow), labHigh = toSensor(gHigh)

  // Final values for low/high (sensor %), -1 = not set
  const finalLow = mode === 'type' ? (low === '' ? -1 : Math.round(Number(low))) : mode === 'lab' ? (labLow ?? -1) : current?.settings.moisture.low_pct ?? -1
  const finalHigh = mode === 'type' ? (high === '' ? -1 : Math.round(Number(high))) : mode === 'lab' ? (labHigh ?? -1) : current?.settings.moisture.high_pct ?? -1

  const patch: SettingsPatch = useMemo(() => {
    if (!current) return {}
    const m = current.settings.moisture, p: Record<string, number> = {}
    if (dryN !== m.raw_dry) p.raw_dry = dryN
    if (wetN !== m.raw_wet) p.raw_wet = wetN
    if (finalLow !== m.low_pct) p.low_pct = finalLow
    if (finalHigh !== m.high_pct) p.high_pct = finalHigh
    return Object.keys(p).length ? { moisture: p } : {}
  }, [current, dryN, wetN, finalLow, finalHigh])
  const problems = current ? validateSettings(applyPatch(current.settings, patch)).filter((e) => e.toLowerCase().includes('moisture')) : []

  async function save() {
    setSaving(true); setSaveErr(null)
    try {
      const v = await queueSettingsPatch(deviceId, patch)   // only the changed moisture keys
      setQueued(v); go('done')
    } catch (e) { setSaveErr((e as Error).message) }
    finally { setSaving(false) }
  }

  if (!tech) return (
    <StateBanner kind="info" title="Technician only" action={{ label: 'Go to Settings', to: '/settings' }}>
      Unlock technician tools in Settings first.
    </StateBanner>
  )
  if (loadErr) return <StateBanner kind="error" title="Could not load settings">{loadErr}</StateBanner>
  if (!current) return <StateBanner kind="nodata" title="No settings from the device yet">The device sends them after it starts.</StateBanner>

  const cur = current.settings.moisture
  const rawOk = (v: string) => v !== '' && Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= 4095
  const stepIdx = Math.min(STEPS.indexOf(step === 'done' ? 'save' : step) + (step === 'done' ? 1 : 0), 4)

  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-[-0.02em] text-white">Moisture setup</h1>
        <Link to="/settings" className="inline-flex min-h-11 items-center rounded-full bg-white/12 px-4 text-sm font-semibold text-white">Close</Link>
      </div>
      <StepIndicator steps={['Dry', 'Wet', 'Levels', 'Save']} current={stepIdx} />
      {r && !r.is_online && step !== 'done' && (
        <StateBanner kind="offline" title="Device looks offline">Live readings will not update until it reconnects.</StateBanner>
      )}

      {step === 'dry' && (
        <>
          <section className="card space-y-2">
            <h2 className="text-xl font-semibold">Hold the probe in open air</h2>
            <p className="text-base leading-relaxed">Wipe the probe clean and dry. Hold it in the air, not touching anything, until two readings are steady.</p>
          </section>
          <LiveRaw samples={liveRaw} r={r} now={now} />
          <RawInput id="raw-dry" label="Dry reading (air)" value={rawDry} setValue={setRawDry} live={liveRaw[liveRaw.length - 1]} current={cur.raw_dry} />
          <button className="btn-primary w-full" disabled={!rawOk(rawDry)} onClick={() => go('wet')}>Next: water</button>
        </>
      )}

      {step === 'wet' && (
        <>
          <section className="card space-y-2">
            <h2 className="text-xl font-semibold">Put the probe in water up to the line</h2>
            <p className="text-base leading-relaxed">Use a cup of clean water. Do not let water reach the electronics above the line.</p>
          </section>
          <LiveRaw samples={liveRaw} r={r} now={now} note="0 is normal here: the sensor reads its lowest value in water." />
          <RawInput id="raw-wet" label="Wet reading (water)" value={rawWet} setValue={setRawWet} live={liveRaw[liveRaw.length - 1]} current={cur.raw_wet} />
          {rawOk(rawDry) && rawOk(rawWet) && dryN - wetN < 500 && (
            <Alert tone="warn">Dry ({dryN}) and wet ({wetN}) are close or reversed. The dry reading is normally much higher. Check the probe.</Alert>
          )}
          <div className="flex gap-3">
            <button className="btn-ghost" onClick={() => go('dry')}>Back</button>
            <button className="btn-primary flex-1" disabled={!rawOk(rawWet) || dryN === wetN} onClick={() => go('levels')}>Next: levels</button>
          </div>
        </>
      )}

      {step === 'levels' && (
        <>
          <section className="card space-y-3">
            <h2 className="text-xl font-semibold">Dry and wet levels <span className="text-base font-normal text-ink2">(optional)</span></h2>
            <p className="text-sm leading-relaxed text-ink2">
              The rule matrix says these levels come from gravimetric calibration of the field soil (R4–R6). You can do this later.
            </p>
            <div className="grid grid-cols-3 gap-2" role="group" aria-label="How to set levels">
              {([['skip', 'Later'], ['type', 'Type them'], ['lab', 'From lab']] as const).map(([k, l]) => (
                <button key={k} type="button" aria-pressed={mode === k} onClick={() => setMode(k)} className={mode === k ? 'chip-on' : 'chip-off'}>{l}</button>
              ))}
            </div>
            {mode === 'skip' && (
              <p className="text-sm text-deep">
                Keeps the current levels: {cur.low_pct >= 0 ? `dry below ${cur.low_pct}%, wet above ${cur.high_pct}%` : 'not set (Home shows "not set up yet")'}.
              </p>
            )}
            {mode === 'type' && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label" htmlFor="lo">Dry below (sensor %)</label>
                  <input id="lo" className="input tabular-nums" inputMode="numeric" value={low} onChange={(e) => setLow(e.target.value.trim())} />
                </div>
                <div>
                  <label className="label" htmlFor="hi">Wet above (sensor %)</label>
                  <input id="hi" className="input tabular-nums" inputMode="numeric" value={high} onChange={(e) => setHigh(e.target.value.trim())} />
                </div>
                <p className="col-span-2 text-sm text-ink2">Leave both empty to clear the levels.</p>
              </div>
            )}
          </section>

          {mode === 'lab' && (
            <section className="card space-y-3">
              <h3 className="text-lg font-semibold">Lab samples <Guess>method</Guess></h3>
              <ol className="list-decimal space-y-1 pl-5 text-sm leading-relaxed">
                <li>At a spot, note the live raw reading (tap "Live"), then take a soil core right next to the probe.</li>
                <li>Weigh it wet, oven-dry it (105 °C, 24 h), weigh it dry. Enter both in grams.</li>
                <li>Do 5 or more spots from dry to flooded. The table is saved on this phone.</li>
              </ol>
              <div className="space-y-2">
                {rows.map((s, i) => (
                  <div key={s.id} className="rounded-2xl bg-muted/60 p-3">
                    <div className="mb-2 flex items-center justify-between text-sm font-semibold">
                      <span>Sample {i + 1}</span>
                      <span className="text-ink2">
                        sensor {s.pct === null ? '—' : `${s.pct.toFixed(0)}%`} · soil {s.g === null ? '—' : `${s.g.toFixed(1)}%`}
                      </span>
                    </div>
                    <div className="grid grid-cols-[1fr_1fr_1fr_auto] items-end gap-2">
                      {(['raw', 'wet', 'dry'] as const).map((k) => (
                        <div key={k}>
                          <label className="mb-1 block text-xs font-semibold text-ink2" htmlFor={`g${s.id}${k}`}>{k === 'raw' ? 'Raw' : k === 'wet' ? 'Wet g' : 'Dry g'}</label>
                          <input id={`g${s.id}${k}`} className="input min-h-11 px-2 py-2 text-base tabular-nums" inputMode="decimal" value={s[k]}
                            onChange={(e) => setSamples((x) => x.map((y) => y.id === s.id ? { ...y, [k]: e.target.value.trim() } : y))} />
                        </div>
                      ))}
                      <button type="button" aria-label={`Remove sample ${i + 1}`} className="btn-ghost min-h-11 px-3"
                        onClick={() => setSamples((x) => x.filter((y) => y.id !== s.id))}>✕</button>
                    </div>
                    {r?.moisture_raw !== null && r?.moisture_raw !== undefined && s.raw === '' && (
                      <button type="button" className="mt-2 text-sm font-semibold text-forest underline"
                        onClick={() => setSamples((x) => x.map((y) => y.id === s.id ? { ...y, raw: String(r.moisture_raw) } : y))}>
                        Live: use {r.moisture_raw}
                      </button>
                    )}
                  </div>
                ))}
                <button type="button" className="btn-secondary w-full"
                  onClick={() => setSamples((x) => [...x, { id: Date.now(), raw: '', wet: '', dry: '' }])}>+ Add sample</button>
              </div>

              {fit ? (
                <div className="space-y-3 rounded-2xl bg-forest-50 p-3">
                  <p className="text-sm">
                    Soil moisture % = {fit.a.toFixed(3)} × sensor % {fit.b >= 0 ? '+' : '−'} {Math.abs(fit.b).toFixed(1)} · R² {fit.r2.toFixed(2)} · {fit.n} samples
                  </p>
                  {(fit.n < 5 || fit.r2 < 0.7) && <Alert tone="warn">Few samples or a weak fit<Guess>R² &lt; 0.7, n &lt; 5</Guess>. Add more spots before relying on it.</Alert>}
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="label" htmlFor="glo">Dry below (soil %)</label>
                      <input id="glo" className="input tabular-nums" inputMode="decimal" value={gLow} onChange={(e) => setGLow(e.target.value.trim())} />
                      <p className="mt-1 text-sm text-ink2">= sensor {labLow ?? '—'}%</p>
                    </div>
                    <div>
                      <label className="label" htmlFor="ghi">Wet above (soil %)</label>
                      <input id="ghi" className="input tabular-nums" inputMode="decimal" value={gHigh} onChange={(e) => setGHigh(e.target.value.trim())} />
                      <p className="mt-1 text-sm text-ink2">= sensor {labHigh ?? '—'}%</p>
                    </div>
                  </div>
                  <p className="text-xs text-ink2">Soil % = gravimetric water content, (wet − dry) ÷ dry × 100. Pick the levels from your agronomist or the paper's field calibration.</p>
                </div>
              ) : <p className="text-sm text-ink2">Enter at least 2 complete samples to see the fit.</p>}
            </section>
          )}

          <div className="flex gap-3">
            <button className="btn-ghost" onClick={() => go('wet')}>Back</button>
            <button className="btn-primary flex-1" onClick={() => go('save')}>Next: review</button>
          </div>
        </>
      )}

      {step === 'save' && (
        <>
          <section className="card space-y-1 py-3">
            <h2 className="pb-1 text-xl font-semibold">Check and save</h2>
            <Row label="Dry reading">{cur.raw_dry} → {dryN}</Row>
            <Row label="Wet reading">{cur.raw_wet} → {wetN}</Row>
            <Row label="Dry below">{cur.low_pct < 0 ? 'not set' : `${cur.low_pct}%`} → {finalLow < 0 ? 'not set' : `${finalLow}%`}</Row>
            <Row label="Wet above">{cur.high_pct < 0 ? 'not set' : `${cur.high_pct}%`} → {finalHigh < 0 ? 'not set' : `${finalHigh}%`}</Row>
            {r?.moisture_raw !== null && r?.moisture_raw !== undefined && rawToPct(Number(r.moisture_raw), dryN, wetN) !== null && (
              <Row label="Live reading would show">{rawToPct(Number(r.moisture_raw), dryN, wetN)!.toFixed(0)}%</Row>
            )}
          </section>
          {problems.length > 0 && <Alert tone="error"><ul className="list-disc pl-4">{problems.map((p) => <li key={p}>{p}</li>)}</ul></Alert>}
          {!Object.keys(patch).length && <Alert tone="info">Nothing changed.</Alert>}
          {saveErr && <Alert tone="error">{saveErr}</Alert>}
          <div className="flex gap-3">
            <button className="btn-ghost" onClick={() => go('levels')}>Back</button>
            <button className="btn-primary flex-1" disabled={saving || problems.length > 0 || !Object.keys(patch).length} onClick={save}>
              {saving ? 'Saving…' : 'Save to device'}
            </button>
          </div>
          <p className="text-sm text-ink2">Sends only the moisture values that changed. Other settings are not touched.</p>
        </>
      )}

      {step === 'done' && (
        <>
          <StateBanner kind={ack && (ack.status === 'applied' || ack.status === 'unchanged') ? 'ok' : !ack || ack.status === 'pending' ? 'settling' : 'error'}
            title={!ack || ack.status === 'pending' ? 'Saved. Waiting for the device…'
              : ack.status === 'applied' || ack.status === 'unchanged' ? 'Moisture setup applied' : `Device reported: ${ack.status}`}>
            Settings v{queued}.{ack?.applied_at && <> Applied {fmtDateTime(ack.applied_at)}.</>}{ack?.device_error && <> {ack.device_error}</>}
          </StateBanner>
          <Link to="/settings" className="btn-primary w-full">Done <Icon name="check" size={20} /></Link>
        </>
      )}
    </>
  )
}
