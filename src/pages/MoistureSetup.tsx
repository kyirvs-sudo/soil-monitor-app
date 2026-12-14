import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useDevice } from '../lib/device'
import { useLatestReading, useNow } from '../lib/hooks'
import { applyPatch, fetchCurrentSettings, fetchLatestAppEdit, queueSettingsPatch, validateSettings, type SettingsPatch } from '../lib/settings'
import { fitLine, gwc, rawToPct } from '../lib/moisture'
import { useTechMode } from '../lib/tech'
import { fmtDateTime } from '../lib/format'
import type { DeviceSettingsRow, LatestReading } from '../lib/types'
import { Icon } from '../components/icons'
import { plainDeviceStatus } from '../lib/errors'
import { clearSession, readSession, useSessionState } from '../lib/session'
import { TechLocked } from '../components/TechUnlock'
import { ActionBar, Alert, Chip, Details, ErrorBanner, ErrorText, FieldError, Guess, Loading, PageTitle, Row, StateBanner, StepIndicator, useStepTop } from '../components/ui'
import { CaptureStep } from '../components/CaptureStep'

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

/** Review row: only values that change are listed, old → new. */
function Change({ label, from, to }: { label: string; from: string; to: string }) {
  if (from === to) return null
  return <Row label={label}>{from} <span aria-hidden="true">→</span><span className="sr-only">changes to</span> <b className="font-bold">{to}</b></Row>
}
const pctOrNot = (v: number) => (v < 0 ? 'not set' : `${v}%`)

/** Dry or wet capture. The value the device already has can be kept, so someone who only wants new levels can go straight on. */
function RawStep({ id, instruction, value, setValue, current, samples, problem, warningOf, onNext, onBack, r, uploadSec, now, children }: {
  id: string; instruction: string; value: string; setValue: (v: string) => void; current: number; samples: number[]
  problem?: string; warningOf?: (v: number) => string | undefined
  onNext: () => void; onBack?: () => void; r: LatestReading | null; uploadSec: number; now: number; children: ReactNode
}) {
  const last = samples[samples.length - 1], prev = samples[samples.length - 2]
  const steady = last !== undefined && prev !== undefined && Math.abs(last - prev) <= STEADY_RAW
  const v = Number(value)
  const bad = !(value !== '' && Number.isInteger(v) && v >= 0 && v <= 4095)
  const changed = value !== String(current)
  return (
    <CaptureStep instruction={instruction} live={last === undefined ? null : String(last)} sampleKey={samples.length} steady={steady}
      captured={changed && value !== '' ? value : null} problem={bad ? 'Must be 0 to 4095' : problem} warning={bad ? undefined : warningOf?.(v)}
      keep={{ label: `Keep ${current}`, onClick: () => { setValue(String(current)); onNext() } }}
      onCapture={() => { setValue(String(last)); if (!warningOf?.(last!)) onNext() }}
      onRetake={() => setValue(String(current))} onNext={onNext} onBack={onBack}
      lastIso={r?.received_at} uploadSec={uploadSec} now={now}
      details={<>
        {children}
        <p>This is the sensor's raw number, 0 to 4095. Stable means two readings in a row agree.</p>
        {samples.length > 1 && <p className="tabular-nums">Recent: {samples.slice(-4).join(', ')}</p>}
        <div>
          <label className="label" htmlFor={id}>Type the reading</label>
          <input id={id} className="input tabular-nums" inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value.trim())} />
        </div>
      </>} />
  )
}

export default function MoistureSetup() {
  const tech = useTechMode()
  const { deviceId } = useDevice()
  const { reading: r } = useLatestReading(deviceId, 5000)
  const now = useNow(2000)
  const [current, setCurrent] = useState<DeviceSettingsRow | null>(null)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  // Steps and typed values survive a tab switch (kept until the tab closes or the setup is saved).
  const WIZ_KEY = `moistWizard:${deviceId}`
  // A finished ("done") setup is not a draft: the next visit starts fresh from the device's values.
  const [hadDraft] = useState(() => {
    const draft = (readSession<{ step: Step }>(WIZ_KEY)?.step ?? 'done') !== 'done'
    if (!draft) clearSession(WIZ_KEY)
    return draft
  })
  const [wiz, setWiz] = useSessionState(WIZ_KEY, {
    step: 'dry' as Step, rawDry: '', rawWet: '', mode: 'skip' as 'skip' | 'type' | 'lab', low: '', high: '', gLow: '', gHigh: '',
  })
  const { rawDry, rawWet, mode, low, high, gLow, gHigh } = wiz
  const field = <K extends keyof typeof wiz>(k: K) => (v: (typeof wiz)[K]) => setWiz((w) => ({ ...w, [k]: v }))
  const setRawDry = field('rawDry'), setRawWet = field('rawWet'), setMode = field('mode')
  const setLow = field('low'), setHigh = field('high'), setGLow = field('gLow'), setGHigh = field('gHigh')
  const [stepStart, setStepStart] = useState(Date.now())
  const [samples, setSamples] = useState<GSample[]>(() => {
    try { return JSON.parse(localStorage.getItem(SAMPLES_KEY(deviceId)) || '[]') } catch { return [] }
  })
  const [saving, setSaving] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const [saveErr, setSaveErr] = useState<string | null>(null)
  const [queued, setQueued] = useState<number | null>(null)
  const [ack, setAck] = useState<DeviceSettingsRow | null>(null)
  const step: Step = wiz.step === 'done' && queued === null ? 'dry' : wiz.step

  useStepTop(step)

  useEffect(() => {
    fetchCurrentSettings(deviceId).then((c) => {
      setCurrent(c); setLoaded(true)
      if (c && !hadDraft) {   // a restored draft keeps the values the technician already captured
        const m = c.settings.moisture
        setRawDry(String(m.raw_dry)); setRawWet(String(m.raw_wet))
        if (m.low_pct >= 0) setLow(String(m.low_pct))
        if (m.high_pct >= 0) setHigh(String(m.high_pct))
      }
    }).catch((e) => setLoadErr(e.message))
  }, [deviceId]) // eslint-disable-line react-hooks/exhaustive-deps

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
  const go = (s: Step) => { setWiz((w) => ({ ...w, step: s })); setStepStart(Date.now()) }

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
  // "From lab" only replaces the levels once BOTH are worked out; until then the current levels are kept (never wiped).
  const labReady = labLow !== null && labHigh !== null
  const finalLow = mode === 'type' ? (low === '' ? -1 : Math.round(Number(low))) : mode === 'lab' && labReady ? labLow! : current?.settings.moisture.low_pct ?? -1
  const finalHigh = mode === 'type' ? (high === '' ? -1 : Math.round(Number(high))) : mode === 'lab' && labReady ? labHigh! : current?.settings.moisture.high_pct ?? -1

  // Levels are checked where they are entered, not two taps later on Save. Empty is allowed (it turns the advice off).
  const levelErr = (v: string) => v === '' || (Number(v) >= 0 && Number(v) <= 100) ? undefined : 'Must be 0 to 100'
  const lowErr = mode === 'type' ? levelErr(low) : undefined
  const orderBad = mode === 'type' ? low !== '' && high !== '' && finalLow >= finalHigh : mode === 'lab' && labReady && labLow! >= labHigh!
  const highErr = (mode === 'type' ? levelErr(high) : undefined) ?? (!lowErr && orderBad ? 'Must be higher than dry' : undefined)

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
    <TechLocked title="Moisture setup" what="Setup needs a cup of water and the probe out of the soil. The technician does it once, when installing the device." />
  )
  if (loadErr) return (
    <>
      <PageTitle>Moisture setup</PageTitle>
      <ErrorBanner raw={loadErr} lead="Could not load settings" onRetry={() => window.location.reload()} />
    </>
  )
  if (!current) return (
    <>
      <PageTitle>Moisture setup</PageTitle>
      {loaded ? <StateBanner kind="nodata" title="Waiting for the device…" action={{ label: 'Check again', onClick: () => window.location.reload() }} /> : <Loading height="h-72" />}
    </>
  )

  const cur = current.settings.moisture
  const uploadSec = Math.round((current.settings.timing.upload_interval_ms ?? 60000) / 1000)
  // A level going from set to "not set" switches off the dry/wet advice: needs an explicit yes.
  const clearing = (cur.low_pct >= 0 && finalLow < 0) || (cur.high_pct >= 0 && finalHigh < 0)
  const stepIdx = Math.min(STEPS.indexOf(step === 'done' ? 'save' : step) + (step === 'done' ? 1 : 0), 4)

  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-[-0.02em] text-white">Moisture setup</h1>
        <Link to="/settings" aria-label="Close (your progress is kept)" className="inline-flex min-h-12 shrink-0 items-center gap-1.5 rounded-field bg-white/12 px-4 text-base font-semibold text-white hover:bg-white/20 active:bg-white/20"><Icon name="x" size={20} />Close</Link>
      </div>
      <StepIndicator steps={['Dry', 'Wet', 'Levels', 'Save']} current={stepIdx} />
      {r && !r.is_online && step !== 'done' && (
        <StateBanner kind="offline" title="Device offline. Check power and Wi-Fi." />
      )}

      {step === 'dry' && (
        <RawStep key="dry" id="raw-dry" instruction="Wipe probe dry. Hold it in open air." value={rawDry} setValue={setRawDry} current={cur.raw_dry}
          samples={liveRaw} onNext={() => go('wet')} r={r} uploadSec={uploadSec} now={now}>
          <p>Nothing should touch the probe while it reads.</p>
        </RawStep>
      )}

      {step === 'wet' && (
        <RawStep key="wet" id="raw-wet" instruction="Put probe in water, up to the line." value={rawWet} setValue={setRawWet} current={cur.raw_wet}
          samples={liveRaw} onNext={() => go('levels')} onBack={() => go('dry')} r={r} uploadSec={uploadSec} now={now}
          problem={dryN === wetN ? 'Same as dry. Retake.' : undefined}
          warningOf={(v) => dryN - v < 500 ? `Too close to dry (${dryN})` : undefined}>
          <p>Use clean water. Keep the electronics above the line dry. 0 is normal in water; dry is normally much higher.</p>
        </RawStep>
      )}

      {step === 'levels' && (
        <>
          <section className="card space-y-3">
            <h2 className="text-xl font-bold">Set the dry and wet levels.</h2>
            <div className="grid grid-cols-3 gap-2" role="group" aria-label="How to set levels">
              {([['skip', 'Keep'], ['type', 'Type'], ['lab', 'Lab']] as const).map(([k, l]) => (
                <Chip key={k} on={mode === k} onClick={() => setMode(k)} className="px-2">{l}</Chip>
              ))}
            </div>
            {mode === 'skip' && (
              <p className="text-lg font-semibold tabular-nums text-deep">{cur.low_pct >= 0 ? `Now ${cur.low_pct}–${cur.high_pct}%` : 'Not set'}</p>
            )}
            {mode === 'type' && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label" htmlFor="lo">Dry below (%)</label>
                  <input id="lo" className={`input tabular-nums ${lowErr ? 'border-alert' : ''}`} inputMode="numeric" value={low} onChange={(e) => setLow(e.target.value.trim())}
                    aria-invalid={lowErr ? true : undefined} aria-describedby={lowErr ? 'lo-err' : undefined} />
                  {lowErr && <FieldError id="lo-err">{lowErr}</FieldError>}
                </div>
                <div>
                  <label className="label" htmlFor="hi">Wet above (%)</label>
                  <input id="hi" className={`input tabular-nums ${highErr ? 'border-alert' : ''}`} inputMode="numeric" value={high} onChange={(e) => setHigh(e.target.value.trim())}
                    aria-invalid={highErr ? true : undefined} aria-describedby={highErr ? 'hi-err' : undefined} />
                  {highErr && <FieldError id="hi-err">{highErr}</FieldError>}
                </div>
              </div>
            )}
            <Details label="About the levels"><p>The levels come from gravimetric calibration of the field soil (rules R4–R6), in sensor %. You can set them later. Empty fields turn the dry and wet advice off.</p></Details>
          </section>

          {mode === 'lab' && (
            <section className="card space-y-3">
              <h3 className="text-lg font-bold">Lab samples <Guess>method</Guess></h3>
              <Details label="How to sample">
              <ol className="list-decimal space-y-1 pl-5">
                <li>At a spot, note the live raw reading (tap "Use live" on the sample), then take a soil core right next to the probe.</li>
                <li>Weigh it wet, oven-dry it (105 °C, 24 h), weigh it dry. Enter both in grams.</li>
                <li>Do 5 or more spots from dry to flooded. The table is saved on this phone.</li>
              </ol>
              </Details>
              <div className="space-y-2">
                {rows.map((s, i) => (
                  <div key={s.id} className="rounded-field border border-line bg-beige p-3">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-x-2 text-base font-semibold">
                      <span>Sample {i + 1}</span>
                      <span className="text-ink2">
                        sensor {s.pct === null ? '—' : `${s.pct.toFixed(0)}%`} · soil {s.g === null ? '—' : `${s.g.toFixed(1)}%`}
                      </span>
                    </div>
                    <div className="grid grid-cols-[1fr_1fr_1fr_auto] items-end gap-2">
                      {(['raw', 'wet', 'dry'] as const).map((k) => (
                        <div key={k}>
                          <label className="mb-1 block text-sm font-semibold text-deep" htmlFor={`g${s.id}${k}`}>{k === 'raw' ? 'Raw' : k === 'wet' ? 'Wet g' : 'Dry g'}</label>
                          <input id={`g${s.id}${k}`} className="input min-h-12 px-2 py-2 text-base tabular-nums" inputMode="decimal" value={s[k]}
                            onChange={(e) => setSamples((x) => x.map((y) => y.id === s.id ? { ...y, [k]: e.target.value.trim() } : y))} />
                        </div>
                      ))}
                      <button type="button" aria-label={`Remove sample ${i + 1}`} className="btn-ghost min-h-12 w-12 px-0"
                        onClick={() => setSamples((x) => x.filter((y) => y.id !== s.id))}><Icon name="x" size={22} /></button>
                    </div>
                    {r?.moisture_raw !== null && r?.moisture_raw !== undefined && s.raw === '' && (
                      <button type="button" className="tap-link mt-2 text-base text-forest"
                        onClick={() => setSamples((x) => x.map((y) => y.id === s.id ? { ...y, raw: String(r.moisture_raw) } : y))}>
                        Use live {r.moisture_raw}
                      </button>
                    )}
                  </div>
                ))}
                <button type="button" className="btn-secondary w-full"
                  onClick={() => setSamples((x) => [...x, { id: Date.now(), raw: '', wet: '', dry: '' }])}>Add sample</button>
              </div>

              {fit ? (
                <div className="space-y-3 rounded-field bg-forest-50 p-3">
                  <p className="text-base font-semibold tabular-nums">{fit.n} samples · R² {fit.r2.toFixed(2)}</p>
                  <Details label="The formula"><p className="tabular-nums">
                    Soil moisture % = {fit.a.toFixed(3)} × sensor % {fit.b >= 0 ? '+' : '−'} {Math.abs(fit.b).toFixed(1)}.
                  </p><p>Soil % = (wet − dry) ÷ dry × 100. Pick the levels from your agronomist or the paper's field calibration.</p></Details>
                  {(fit.n < 5 || fit.r2 < 0.7) && <Alert tone="warn">Weak fit. Add samples.<Guess>R² &lt; 0.7, n &lt; 5</Guess></Alert>}
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="label" htmlFor="glo">Dry below (soil %)</label>
                      <input id="glo" className="input tabular-nums" inputMode="decimal" value={gLow} onChange={(e) => setGLow(e.target.value.trim())} />
                      <p className="mt-1 text-base text-ink2">= sensor {labLow ?? '—'}%</p>
                    </div>
                    <div>
                      <label className="label" htmlFor="ghi">Wet above (soil %)</label>
                      <input id="ghi" className={`input tabular-nums ${highErr ? 'border-alert' : ''}`} inputMode="decimal" value={gHigh} onChange={(e) => setGHigh(e.target.value.trim())}
                        aria-invalid={highErr ? true : undefined} aria-describedby={highErr ? 'ghi-err' : undefined} />
                      {highErr && <FieldError id="ghi-err">{highErr}</FieldError>}
                      <p className="mt-1 text-base text-ink2">= sensor {labHigh ?? '—'}%</p>
                    </div>
                  </div>
                </div>
              ) : <p className="text-base text-ink2">Needs 2 complete samples</p>}
            </section>
          )}

          <ActionBar>
            <button className="btn-ghost" onClick={() => go('wet')}>Back</button>
            <button className="btn-primary flex-1" disabled={!!lowErr || !!highErr} onClick={() => go('save')}>Next</button>
          </ActionBar>
        </>
      )}

      {step === 'save' && (
        <>
          <section className="card space-y-1 py-3">
            <h2 className="pb-1 text-xl font-bold">{Object.keys(patch).length ? 'Check, then save.' : 'Nothing changed'}</h2>
            <Change label="Dry reading" from={String(cur.raw_dry)} to={String(dryN)} />
            <Change label="Wet reading" from={String(cur.raw_wet)} to={String(wetN)} />
            <Change label="Dry below" from={pctOrNot(cur.low_pct)} to={pctOrNot(finalLow)} />
            <Change label="Wet above" from={pctOrNot(cur.high_pct)} to={pctOrNot(finalHigh)} />
            {r?.moisture_raw !== null && r?.moisture_raw !== undefined && rawToPct(Number(r.moisture_raw), dryN, wetN) !== null && (
              <Row label="Soil now shows">{rawToPct(Number(r.moisture_raw), dryN, wetN)!.toFixed(0)}%</Row>
            )}
          </section>
          {problems.length > 0 && <Alert tone="error"><ul className="list-disc pl-4">{problems.map((p) => <li key={p}>{p}</li>)}</ul></Alert>}
          {clearing && (
            <Alert tone="warn">
              Dry and wet advice will stop.
              <label className="mt-2 flex min-h-11 cursor-pointer items-center gap-2.5 font-semibold">
                <input type="checkbox" className="h-6 w-6 shrink-0 accent-forest" checked={confirmClear} onChange={(e) => setConfirmClear(e.target.checked)} />
                Turn levels off
              </label>
            </Alert>
          )}
          {saveErr && <Alert tone="error"><ErrorText raw={saveErr} lead="Could not save the moisture setup" /></Alert>}
          <ActionBar>
            <button className="btn-ghost" onClick={() => go('levels')}>Back</button>
            <button className="btn-primary flex-1" disabled={saving || problems.length > 0 || !Object.keys(patch).length || (clearing && !confirmClear)} onClick={save}>
              {saving ? 'Saving…' : 'Save'}
            </button>
          </ActionBar>
        </>
      )}

      {step === 'done' && (
        <>
          <StateBanner key={ack && (ack.status === 'applied' || ack.status === 'unchanged') ? 'ok' : 'wait'} kind={ack && (ack.status === 'applied' || ack.status === 'unchanged') ? 'ok' : !ack || ack.status === 'pending' ? 'settling' : 'error'}
            title={!ack || ack.status === 'pending' ? 'Saved. Waiting for device…'
              : ack.status === 'applied' || ack.status === 'unchanged' ? 'Moisture setup applied' : plainDeviceStatus(ack.status)}
            extra={<Details><p>Settings v{queued}.{ack?.applied_at && <> Applied {fmtDateTime(ack.applied_at)}.</>}</p>{ack?.device_error && <p>{ack.device_error}</p>}</Details>} />
          <ActionBar>
            <Link to="/settings" className="btn-primary flex-1">Done <Icon name="check" size={20} /></Link>
          </ActionBar>
        </>
      )}
    </>
  )
}
