import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { supabase } from '../lib/supabase'
import { clearSession, readSession } from '../lib/session'
import { useDevice } from '../lib/device'
import { useCropStatus, useLatestReading } from '../lib/hooks'
import { daysSinceSowing, evaluateRules, sortAdvisories, suggestStage, type Advisory } from '../lib/rules'
import { fmtAgo, fmtDate, fmtDateTime } from '../lib/format'
import { useTechMode } from '../lib/tech'
import { readFieldHa, writeFieldHa } from '../lib/field'
import { tr, useT } from '../lib/i18n'
import { CalibrateTip } from '../components/CalibrateTip'
import { CallTechnician } from '../components/Contact'
import type { GrowthStage, Season } from '../lib/types'
import { Alert, Chip, Details, ErrorBanner, ErrorText, ExpandRow, Fold, Guess, IconTile, Loading, PageTitle, Row, StatusBadge, type Tone } from '../components/ui'
import { actionLine, canActOn, isReminder } from '../components/advice'
import { Icon, type IconName } from '../components/icons'

const STAGE_KEYS: GrowthStage[] = ['SEEDLING', 'TILLERING', 'EPI', 'FLOWERING', 'RIPENING']
// Label text comes from src/locales (built per render, so a language change applies).
const STAGES = () => STAGE_KEYS.map((v) => ({ v, label: tr('stageLabel.' + v) }))
const WATER = ['FLOODED', 'SATURATED', 'MOIST', 'DRY', 'DRAINED']

/** GUESS: wet season sowing ~May–Oct in Cotabato; only a default, user picks. */
function guessSeason(date: string): Season {
  const m = Number(date.slice(5, 7))
  return m >= 5 && m <= 10 ? 'WET' : 'DRY'
}

/** Plain next step for each R12 reason (reason text itself comes from lib/rules). */
// Matches on the English reason from lib/rules (also what the research log keeps); the text shown is translated.
function fixFor(reason: string): { text: string; icon: IconName; to?: string; call?: boolean } {
  const r = reason.toLowerCase()
  if (r.includes('calibrat')) return { text: tr('fix.calibrate'), icon: 'calendar-x', to: '/settings/calibrate', call: true }
  if (r.includes('offline')) return { text: tr('fix.offline'), icon: 'wifi-off' }
  if (r.includes('settling') || r.includes('starting up')) return { text: tr('fix.settling'), icon: 'hourglass' }
  if (r.includes('no sensor reading')) return { text: tr('fix.first'), icon: 'wifi-off' }
  if (r.includes('moisture')) return { text: tr('fix.moisture'), icon: 'droplet' }
  if (r.includes('ph reading out of range')) return { text: tr('act.probeIn'), icon: 'flask' }
  return { text: tr('fix.probe'), icon: 'flask' }
}

/** One action: the line to follow; tapping it says why. Routine reminders are neutral, so amber keeps meaning "watch". */
function ActionItem({ a }: { a: Advisory }) {
  const [tone, icon, word] = (isReminder(a) ? ['quiet', 'clock', 'Reminder']
    : a.severity === 'WARNING' ? ['act', 'alert-octagon', 'Act'] : ['watch', 'alert-triangle', 'Watch']) as [Tone, IconName, string]
  return <ExpandRow tone={tone} icon={icon} word={word} title={actionLine(a)}><Reason a={a} /></ExpandRow>
}

/** The rule's own words, and where they come from. */
function Reason({ a }: { a: Advisory }) {
  const tech = useTechMode()
  return (
    <div>
      <p className="font-semibold">{a.title}{a.guess && <Guess />}</p>
      <p>{a.message}</p>
      <p className="text-ink2">Source: {a.source}{tech && ` (${a.rule_id})`}</p>
      {tech && a.formal && <p className="text-ink2 italic">“{a.formal}”</p>}
    </div>
  )
}

/** Radio-group keyboard pattern: arrow keys move focus and selection within the group. */
function radioArrows(e: KeyboardEvent<HTMLElement>) {
  const step = ({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 } as Record<string, number>)[e.key]
  if (!step) return
  const radios = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')]
  const i = radios.indexOf(document.activeElement as HTMLButtonElement)
  if (i < 0) return
  e.preventDefault()
  const next = radios[(i + step + radios.length) % radios.length]
  next.focus(); next.click()
}

// Leaf color chart: six green panels, as on the paper chart. Screen colours are only a guide.
// GUESS: approximate panel colours (yellowish green 1 → dark green 6); farmers match against their own chart.
const LCC_PANELS = ['#C9D66B', '#A8C25A', '#84AA47', '#5E8F37', '#3F7228', '#28551C']

function LccPicker({ value, onChange, nitrogenStage }: { value: string; onChange: (v: string) => void; nitrogenStage: boolean }) {
  const n = value === '' ? null : Number(value)
  const whole = n === null ? null : Math.floor(n)
  const half = n !== null && n % 1 !== 0
  return (
    <div>
      <div role="radiogroup" aria-label={tr('lcc.group')} onKeyDown={radioArrows} className="isolate grid grid-cols-6 overflow-hidden rounded-field border border-line">
        {LCC_PANELS.map((c, i) => {
          const v = i + 1, on = whole === v
          return (
            <button key={v} type="button" role="radio" aria-checked={on} aria-label={tr('lcc.panel', { n: v })} tabIndex={on || (whole === null && i === 0) ? 0 : -1}
              onClick={() => onChange(on && !half ? '' : String(v))}
              className={`relative flex min-h-16 items-end justify-center pb-1.5 text-lg font-bold tabular-nums transition-[box-shadow] duration-[160ms] ease-out ${i < 4 ? 'text-[#14281A]' : 'text-white'} ${on ? 'z-10 ring-[3px] ring-inset ring-deep' : ''}`}
              style={{ background: c }}>
              {v}
              {on && <span className="absolute top-1 right-1 flex h-5 w-5 items-center justify-center rounded-full bg-white text-[#14281A]"><Icon name="check" size={14} /></span>}
            </button>
          )
        })}
      </div>
      {/* The rule's threshold, drawn under panels 1–2 (and the half step up to 3). */}
      {/* R7 only applies at early panicle initiation: elsewhere this hint would invite urea off-rule. */}
      {nitrogenStage && (
        <div className="mt-1 text-sm font-semibold text-acid">
          <span aria-hidden="true" className="block w-1/3 border-t-2 border-acid" />
          <span className="block pt-0.5">{tr('lcc.nitrogen')}</span>
        </div>
      )}
      {whole !== null && whole < 6 && (
        <Chip on={half} onClick={() => onChange(String(half ? whole : whole + 0.5))} className="mt-2 w-full">
          {whole}.5 (in between)
        </Chip>
      )}
      <Details label={tr('lcc.howToLabel')}><p>{tr('lcc.howTo')}</p></Details>
    </div>
  )
}

// Growth stage as cards with a plain line each; one is suggested from days after sowing.

function StagePicker({ value, onChange, das }: { value: GrowthStage | ''; onChange: (v: GrowthStage | '') => void; das: number | null }) {
  const sug = suggestStage(das)
  return (
    <div role="radiogroup" aria-labelledby="stage-label" onKeyDown={radioArrows} className="divide-y divide-line border-t border-line">
      {STAGES().map((st) => {
        const on = value === st.v
        return (
          <button key={st.v} type="button" role="radio" aria-checked={on} onClick={() => onChange(on ? '' : st.v)}
            tabIndex={on || (value === '' && st.v === STAGE_KEYS[0]) ? 0 : -1}
            className="flex min-h-14 w-full items-center gap-3 py-2 text-left transition-opacity duration-[160ms] ease-out active:opacity-60">
            <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 ${on ? 'border-forest bg-forest text-on-forest' : 'border-ink2'}`}>
              {on && <Icon name="check" size={14} />}
            </span>
            <span className="min-w-0 flex-1">
              <span className={`flex flex-wrap items-center justify-between gap-x-3 text-base text-deep ${on ? 'font-bold' : 'font-semibold'}`}>
                {st.label}
                {sug === st.v && <span className="text-base font-semibold text-forest">{tr('stage.likely')}<Guess>typical days</Guess></span>}
              </span>
            </span>
          </button>
        )
      })}
      <Details label={tr('stage.which')}>
        <dl className="space-y-1">
          {STAGES().map((st) => <div key={st.v}><dt className="inline font-semibold">{st.label}: </dt><dd className="inline">{tr('stageHint.' + st.v)}</dd></div>)}
        </dl>
        <p>{tr('stage.notSure')}</p>
      </Details>
    </div>
  )
}

function Choice({ on, children, onClick, className = '', radio = false, focusable }: {
  on: boolean; children: ReactNode; onClick: () => void; className?: string
  radio?: boolean; focusable?: boolean   // radio: part of a role="radiogroup" (arrow keys, one tab stop)
}) {
  return (
    <Chip on={on} onClick={onClick} className={`px-1 ${className}`}
      {...(radio ? { role: 'radio' as const, 'aria-checked': on, tabIndex: focusable ? 0 : -1 } : {})}>
      {children}
    </Chip>
  )
}

// No default sowing date: "today" would save day 0 and a wrong stage into the nitrogen rule.
const BLANK = {
  season: 'WET' as Season, sowing_date: '', growth_stage: '' as GrowthStage | '',
  lcc_reading: '' as string, water_condition: '', reference_type: '', reference_text: '', reference_date: '', notes: '',
}
// First-time setup, one question per step. Only the sowing date is required.
const SETUP_STEPS = ['setup.sow', 'setup.stage', 'setup.leaf', 'setup.field']
const draftKey = (deviceId: string) => `cropSetup:${deviceId}`

export default function Crop() {
  const { deviceId, device } = useDevice()
  const { reading, error: readErr, loading: readLoading, reload: reloadReading } = useLatestReading(deviceId)
  const { crop, loading: cropLoading, reload } = useCropStatus(deviceId)
  // Which part of the crop form is open: the weekly check (stage, leaf color, water), the field details
  // (once a season), or both for a crop that has not been set up yet. Every save still records the whole entry.
  const [editing, setEditing] = useState<false | 'week' | 'details' | 'all'>(false)
  const [f, setF] = useState(BLANK)
  const [step, setStep] = useState(0)                       // of the first-time setup
  const setupFor = useRef<string | null>(null)              // the paddy whose setup is on screen, so a draft is never kept under another one
  const steppedAt = useRef(0)
  const formRef = useRef<HTMLFormElement>(null)
  const [err, setErr] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [logged, setLogged] = useState<{ ok: boolean; text: string; key: string } | null>(null)
  const [logging, setLogging] = useState(false)
  const [justSaved, setJustSaved] = useState(false)
  const [fieldHa, setFieldHa] = useState(() => { const v = readFieldHa(deviceId); return v === null ? '' : String(v) })
  useEffect(() => { const v = readFieldHa(deviceId); setFieldHa(v === null ? '' : String(v)) }, [deviceId])
  const haNum = fieldHa === '' ? null : Number(fieldHa)
  const haBad = fieldHa !== '' && !(haNum! > 0 && haNum! <= 100)
  const tech = useTechMode()
  const t = useT()

  // A reload after the connection comes back returns the same record as a new object: while a form is open,
  // that must not replace what the farmer is typing. Only a new record (or a closed form) resets it.
  const editingRef = useRef(editing)
  editingRef.current = editing
  const formFor = useRef<number | null>(null)
  // Wait for the crop record to load: it starts as null, and that is not the same as "no crop yet".
  useEffect(() => {
    if (cropLoading) return
    if (crop && formFor.current === crop.id && (editingRef.current === 'week' || editingRef.current === 'details')) return
    formFor.current = crop?.id ?? null
    if (crop) { setupFor.current = null; clearSession(draftKey(deviceId)); setEditing((e) => e === 'all' ? false : e); setF({   // 'all' is only for a paddy with no crop yet
      season: crop.season, sowing_date: crop.sowing_date, growth_stage: crop.growth_stage ?? '',
      lcc_reading: crop.lcc_reading === null ? '' : String(Number(crop.lcc_reading)),
      water_condition: crop.water_condition ?? '', reference_type: crop.reference_type ?? '',
      reference_text: crop.reference_text ?? '', reference_date: crop.reference_date ?? '', notes: '',
    }) }
    else {
      // Setup picks up where it was left (a look at Home in between loses nothing), and never starts from another paddy's answers.
      const draft = readSession<{ f: typeof BLANK; step: number; fieldHa: string }>(draftKey(deviceId))
      setupFor.current = deviceId
      setF(draft?.f ?? BLANK); setStep(draft?.step ?? 0)
      if (draft) setFieldHa(draft.fieldHa)
      setEditing('all')
    }
  }, [crop, cropLoading, deviceId])
  const setup = editing === 'all'
  useEffect(() => {
    if (!setup || setupFor.current !== deviceId) return
    try { sessionStorage.setItem(draftKey(deviceId), JSON.stringify({ f, step, fieldHa })) } catch { /* storage blocked: the draft just isn't kept */ }
  }, [setup, deviceId, f, step, fieldHa])
  /** Another setup step: its question comes to the top of the screen, with focus on it. */
  function goStep(n: number) {
    steppedAt.current = Date.now()
    setErr(null)
    flushSync(() => setStep(n))
    const form = formRef.current
    if (!form) return
    window.scrollTo(0, window.scrollY + form.getBoundingClientRect().top - 72)   // clear of the iPhone clock
    form.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true })
  }
  // A failed load leaves both records empty. That is the phone's connection, not a device that is off or a paddy
  // with no crop: say so, and fetch the crop again once readings get through.
  const waiting = cropLoading || (!reading && readLoading)
  const noData = !reading && !!readErr
  const wasDown = useRef(false)
  useEffect(() => {
    if (readErr) wasDown.current = true
    else if (wasDown.current) { wasDown.current = false; reload() }
  }, [readErr, reload])
  const showForm = !!editing && (!!crop || (!waiting && !readErr))
  const sownDays = crop ? daysSinceSowing(crop.sowing_date) : null
  const showWeek = editing === 'week' || setup
  const showDetails = editing === 'details' || setup
  const on = (n: number) => !setup || step === n   // the setup shows one part at a time, the other forms all of theirs
  const lastStep = !setup || step === SETUP_STEPS.length - 1
  // Optional questions say Skip until something is answered.
  const skip = setup && ((step === 1 && !f.growth_stage) || (step === 2 && !f.lcc_reading && !f.water_condition))

  const result = evaluateRules(reading, crop, device)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (setup) {
      if (step < SETUP_STEPS.length - 1) { goStep(step + 1); return }
    }
    // The planting method comes from the device record. Without it the database would store DWSR,
    // which turns on urea advice that is wrong for a transplanted paddy.
    if (!device) { setErr(t('crop.noDevice')); return }
    setSaving(true); setErr(null); setJustSaved(false)
    // Each save is a new observation (keeps history for the thesis).
    const { error } = await supabase.from('crop_inputs').insert({
      device_id: deviceId, season: f.season, crop_establishment: device.crop_establishment,
      sowing_date: f.sowing_date, growth_stage: f.growth_stage || null,
      lcc_reading: f.lcc_reading === '' ? null : Number(f.lcc_reading),
      water_condition: f.water_condition || null,
      reference_type: f.reference_type || null,
      reference_text: f.reference_type ? f.reference_text : null,
      reference_date: f.reference_type ? f.reference_date : null,
      notes: f.notes || null,
    })
    setSaving(false)
    if (error) { setErr(error.message); return }
    writeFieldHa(deviceId, haBad ? null : haNum)
    setupFor.current = null
    clearSession(draftKey(deviceId))
    setEditing(false)
    reload()
    // The advice it changed is above the form: confirm, and take the farmer back up to it.
    setJustSaved(true)
    window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }

  async function logAdvisories() {
    if (logging || !loggable) return
    setLogging(true)
    const rows = result.advisories.map((a) => ({
      device_id: deviceId, rule_id: a.rule_id, message: `${a.title}. ${a.formal ?? a.message}`, source: a.source,   // the log keeps the rule matrix wording
      severity: a.severity, reading_id: reading?.id ?? null, crop_input_id: crop?.id ?? null,
      season: crop?.season ?? null, growth_stage: crop?.growth_stage ?? null,
    }))
    const { error } = await supabase.from('recommendations').insert(rows)
    setLogging(false)
    setLogged(error
      ? { ok: false, text: error.message, key: logKey }
      : { ok: true, text: '', key: logKey })
  }

  const shownAll = sortAdvisories(result.fertilizerBlocked ? result.advisories.filter((a) => a.rule_id !== 'R12') : result.advisories)
  const shown = shownAll
  // Things to do, each one line. A growth-stage or crop-update reminder is listed but is not a field condition; one is enough,
  // and none is needed while the crop form is open below.
  const conditions = shown.filter((a) => a.severity !== 'INFO' && !isReminder(a) && canActOn(a, reading))
  const reminder = editing ? undefined : shown.find(isReminder)
  const toAct = [...conditions, ...(reminder ? [reminder] : [])]
  const notes = shown.filter((a) => !toAct.includes(a))
  // "No valid pH value" comes along with every pH fault: it is only worth its own line when nothing else explains it.
  // No pH status at all means the pH sensor is switched off, not a bad cable (same as the Home card).
  const fixes = result.invalidReasons
    .filter((x) => x !== 'No valid pH value' || !reading?.ph_status || reading.ph_status === 'OK')
    .map((x) => x === 'No valid pH value' && reading?.ph_status === null ? { text: tr('fix.sensorOff'), icon: 'flask' as IconName, call: true } : fixFor(x))
  // Calibration leads the list when it is what Home leads with: the probe answers, from the soil, but is out of calibration.
  // With the device offline or the probe faulty, that comes first and calibration stays among the fixes below.
  const calFirst = !!reading && reading.is_online && reading.cal_expired && reading.ph_value !== null
    && (!reading.ph_status || reading.ph_status === 'OK') && !reading.ph_probe_in_air
  // The same advisories for the same reading are saved once; a new reading or crop entry allows saving again.
  const logKey = `${reading?.id ?? ''}|${crop?.id ?? ''}|${result.advisories.map((a) => a.rule_id).join(',')}`
  const savedThese = logged?.ok === true && logged.key === logKey
  // Worth logging only when there is real advice for a real reading: not a lone "Monitoring only" notice.
  // The log is for the research record: technician mode only.
  const loggable = tech && !!reading && shown.some((a) => a.rule_id !== 'R10')

  return (
    <>
      <section className="space-y-3">
        <PageTitle aside={waiting || noData ? undefined : result.fertilizerBlocked
          ? <StatusBadge filled status="paused">{t('advice.paused')}</StatusBadge>
          : conditions.length
            ? <StatusBadge filled status="dry">Watch</StatusBadge>
            : <StatusBadge filled status="preferred">{t('advice.allGood')}</StatusBadge>}>{t('advice.title')}</PageTitle>
        {justSaved && <Alert tone="ok">{tr('crop.saved')}</Alert>}

        {readErr && <ErrorBanner raw={readErr} lead="Could not load readings" onRetry={() => { reloadReading(); reload() }} />}
        {waiting && !readErr && <Loading height="h-28" />}
        {!waiting && !noData && <>
        {/* One list: calibration if the pH needs it (as on Home), what to watch or act on, what keeps fertilizer advice paused, then the reminder. */}
        <div className="card divide-y divide-line py-1">
          {calFirst && <CalibrateTip />}
          {conditions.map((a) => <ActionItem key={a.rule_id + a.title} a={a} />)}
          {result.fertilizerBlocked && <>
            <ExpandRow tone="quiet" icon="pause-circle" title={t('advice.pausedTitle')}>
              <p>{result.invalidReasons.map((reason) => tr('reason.' + reason)).join(', ')}.</p>
              <p>{t('advice.pausedBody')}</p>
            </ExpandRow>
            {/* The same fix is listed once, however many readings it would bring back. */}
            {[...new Map(fixes.map((fx) => [fx.text, fx])).values()]
              .filter((fx) => !(calFirst && fx.to))   // already at the top
              // Waiting comes last: it does not help until the rest is done.
              .sort((a, b) => Number(a.text === tr('fix.settling')) - Number(b.text === tr('fix.settling')))
              .map((fx) => fx.to ? <CalibrateTip key={fx.text} /> : (
                <div key={fx.text} className="flex min-h-14 flex-wrap items-center gap-x-3 py-2.5 text-base font-bold leading-snug text-deep">
                  <IconTile tone="quiet" icon={fx.icon} />
                  <span className="min-w-0 flex-1">{fx.text}</span>
                  {fx.call && <CallTechnician compact />}
                </div>
              ))}
          </>}
          {reminder && <ActionItem a={reminder} />}
          {!toAct.length && !editing && !result.fertilizerBlocked && reading && (
            <p className="flex min-h-14 items-center gap-3 py-2.5 text-base font-bold text-deep"><IconTile tone="ok" icon="check" />{t('advice.nothingToDo')}</p>
          )}
          <Details label={t('advice.whereFrom')} className="py-1">
            {notes.map((a) => <Reason key={a.rule_id + a.title} a={a} />)}
            <p>{t('advice.disclaimer')}</p>
          </Details>
        </div>
        </>}
        {loggable && (
          <button className="btn-secondary w-full" onClick={logAdvisories} disabled={logging || savedThese}>
            {savedThese ? <><Icon name="check" size={20} /> Logged</> : logging ? 'Saving…' : 'Log advice'}
          </button>
        )}
        {logged && logged.key === logKey && !logged.ok && <Alert tone="error"><ErrorText raw={logged.text} lead="Could not save to the log" /></Alert>}
      </section>

      {!editing && crop && (
        <>
          <section className="card py-3 origin-top transition-[opacity,scale] duration-200 ease-out starting:scale-[0.98] starting:opacity-0">
            {/* Its age: these were typed in by hand, and may no longer match the live readings. */}
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 pb-1">
              <h2 className="text-lg font-bold">{tr('crop.title')}</h2>
              <p className="text-base text-ink2">{tr('home.updated', { ago: fmtAgo(crop.observed_at) })}</p>
            </div>
            <Row label={tr('crop.sown')}>{sownDays === null ? fmtDate(crop.sowing_date) : tr('crop.daysAgo', { n: sownDays })}</Row>
            <Row label={tr('crop.stage')}>{crop.growth_stage ? tr('stageLabel.' + crop.growth_stage) : tr('crop.notSet')}</Row>
            <Row label={tr('crop.lcc')}>{crop.lcc_reading === null ? tr('crop.notTaken') : Number(crop.lcc_reading)}</Row>
            <Row label={tr('crop.water')}>{crop.water_condition ? tr('water.' + crop.water_condition) : tr('crop.notSet')}</Row>
            <button className="btn-primary mt-3 w-full" onClick={() => setEditing('week')}>{tr('crop.weekly')}</button>
          </section>
          <Fold label={tr('crop.details')}>
            <Row label={tr('crop.sowingDate')}>{fmtDate(crop.sowing_date)}</Row>
            <Row label={tr('crop.season')}>{crop.season === 'WET' ? tr('crop.wet') : tr('crop.dry')}</Row>
            <Row label={tr('crop.fieldSize')}>{haNum && !haBad ? `${haNum} ha` : tr('crop.notSet')}</Row>
            <Row label={tr('crop.method')}>{tr('method.' + crop.crop_establishment)}</Row>
            {crop.reference_type && <Row label={crop.reference_type}>{crop.reference_text}</Row>}
            <Row label={tr('crop.entered')}>{fmtDateTime(crop.observed_at)}</Row>
            <button type="button" className="btn-secondary mt-3 w-full" onClick={() => setEditing('details')}>Edit</button>
          </Fold>
        </>
      )}

      {showForm && (
        // A required field inside a closed fold cannot show its message, and Save would seem dead: open the fold first.
        <form ref={formRef} onSubmit={submit}
          // The second half of a double tap on Next lands on whatever the next step shows there: it must not answer, go back, or save.
          onClickCapture={(e) => { if (setup && Date.now() - steppedAt.current < 400) { e.preventDefault(); e.stopPropagation() } }}
          className="card space-y-5 origin-top transition-[opacity,scale] duration-200 ease-out starting:scale-[0.98] starting:opacity-0">
          {setup ? (
            <div>
              <p className="text-base font-semibold text-ink2">{tr('setup.progress', { n: step + 1, of: SETUP_STEPS.length })}</p>
              <div aria-hidden="true" className="mt-2 grid grid-cols-4 gap-1.5">
                {SETUP_STEPS.map((k, i) => <span key={k} className={`h-1.5 rounded-full transition-colors duration-200 ${i < step ? 'bg-forest' : i === step ? 'bg-mark' : 'bg-muted'}`} />)}
              </div>
              <h2 tabIndex={-1} className="mt-5 text-xl font-bold text-balance outline-none">{tr(SETUP_STEPS[step])}</h2>
              {step > 0 && <p className="mt-1 text-base text-ink2">{tr(step === 3 ? 'setup.optional' : 'setup.skipHint')}</p>}
            </div>
          ) : <h2 className="text-lg font-bold">{editing === 'week' ? tr('crop.weekly') : tr('crop.details')}</h2>}
          {showDetails && on(0) && <>
          <div>
            <label className="label" htmlFor="sowing">{tr('crop.sowingDate')}</label>
            <input id="sowing" className="input" type="date" required value={f.sowing_date}
              onChange={(e) => setF({ ...f, sowing_date: e.target.value, season: guessSeason(e.target.value) })} />
          </div>
          {/* Setup: the season follows from the date, so it appears once there is one. */}
          {(!setup || f.sowing_date) && <div>
            <span className="label" id="season-label">{tr('crop.season')} <Guess>auto from date</Guess></span>
            <div role="radiogroup" aria-labelledby="season-label" onKeyDown={radioArrows} className="grid grid-cols-2 gap-2">
              {(['WET', 'DRY'] as Season[]).map((s) => (
                <Choice key={s} radio focusable={f.season === s} on={f.season === s} onClick={() => setF({ ...f, season: s })}>{s === 'WET' ? tr('crop.wet') : tr('crop.dry')}</Choice>
              ))}
            </div>
          </div>}
          </>}
          {showWeek && on(1) && (
          <div>
            <span className={setup ? 'sr-only' : 'label'} id="stage-label">{tr('crop.stage')}</span>
            <StagePicker value={f.growth_stage} onChange={(v) => setF({ ...f, growth_stage: v })}
              das={daysSinceSowing(f.sowing_date)} />
          </div>
          )}
          {showWeek && on(2) && <>
          <div>
            <span className="label">{tr('crop.lccChart')}</span>
            <LccPicker value={f.lcc_reading} onChange={(v) => setF({ ...f, lcc_reading: v })} nitrogenStage={f.growth_stage === 'EPI'} />
          </div>
          <div>
            <span className="label" id="water-label">{tr('crop.waterCondition')}</span>
            <div role="radiogroup" aria-labelledby="water-label" onKeyDown={radioArrows} className="flex flex-wrap gap-2">
              {WATER.map((w, i) => (
                <Choice key={w} radio className="flex-[1_1_8rem]" focusable={f.water_condition === w || (f.water_condition === '' && i === 0)} on={f.water_condition === w}
                  onClick={() => setF({ ...f, water_condition: f.water_condition === w ? '' : w })}>{tr('water.' + w)}</Choice>
              ))}
            </div>
          </div>
          </>}
          {showDetails && on(3) && <>
          <details className="group border-y border-line">
            <summary className="flex min-h-14 cursor-pointer items-center justify-between text-base font-semibold text-deep">
              {tr('crop.soilTest')}
              <Icon name="chevron-down" size={20} className="transition-[rotate] duration-200 ease-out group-open:rotate-180" />
            </summary>
            <div className="space-y-3 pb-3.5" onInvalidCapture={(e) => {
              const fold = e.currentTarget.closest('details'), field = e.target as HTMLElement
              if (!fold || fold.open) return
              fold.open = true
              setTimeout(() => (field as HTMLInputElement).reportValidity(), 250)   // after the fold has opened
            }}>
              <select aria-label={tr('soil.type')} className="input" value={f.reference_type} onChange={(e) => setF({ ...f, reference_type: e.target.value })}>
                <option value="">{tr('soil.none')}</option><option value="LAB">{tr('soil.lab')}</option><option value="MOET">{tr('soil.moet')}</option><option value="RCMAS">{tr('soil.rcmas')}</option>
              </select>
              {f.reference_type && <>
                <textarea aria-label={tr('soil.text')} className="input" rows={3} required placeholder={tr('soil.text')} value={f.reference_text}
                  onChange={(e) => setF({ ...f, reference_text: e.target.value })} />
                <input aria-label={tr('soil.date')} className="input" type="date" required value={f.reference_date} onChange={(e) => setF({ ...f, reference_date: e.target.value })} />
              </>}
            </div>
          </details>
          <div>
            <label className="label" htmlFor="field-ha">{tr('crop.fieldHa')}</label>
            <input id="field-ha" className={`input tabular-nums ${haBad ? 'border-alert' : ''}`} inputMode="decimal" value={fieldHa}
              aria-invalid={haBad || undefined} aria-describedby={haBad ? 'field-ha-hint' : undefined} onChange={(e) => setFieldHa(e.target.value.trim())} />
            {haBad && <p id="field-ha-hint" className="mt-1.5 text-base font-bold text-alert">{tr('crop.fieldHaBad')}</p>}
          </div>
          <div>
            <label className="label" htmlFor="notes">{tr('crop.notes')}</label>
            <input id="notes" className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
          </div>
          </>}
          {err && <Alert tone="error"><ErrorText raw={err} lead={tr('crop.saveFailed')} /></Alert>}
          {/* Save stays within thumb reach while the form scrolls: the foot of the card, resting on the tab bar. */}
          <div className="sticky z-[5] -mx-5 -mb-5 flex flex-wrap gap-2 rounded-b-card border-t border-line bg-card px-5 py-3"
            style={{ bottom: 'calc(4.5rem + max(0.5rem, env(safe-area-inset-bottom)))' }}>
            {setup ? step > 0 && <button type="button" className="btn-ghost px-[min(1.5rem,3.5vw)]" onClick={() => goStep(step - 1)}>{tr('common.back')}</button>
              : <button type="button" className="btn-ghost px-[min(1.5rem,3.5vw)]" onClick={() => setEditing(false)}>{tr('common.cancel')}</button>}
            <button className="btn-primary flex-1 px-[min(1.5rem,3.5vw)]" disabled={saving || (lastStep && haBad)}>{saving ? tr('common.saving') : lastStep ? tr('common.save') : tr(skip ? 'common.skip' : 'common.next')}</button>
          </div>
        </form>
      )}
    </>
  )
}
