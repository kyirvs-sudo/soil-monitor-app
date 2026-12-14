import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useDevice } from '../lib/device'
import { useCropStatus, useLatestReading } from '../lib/hooks'
import { evaluateRules, type Advisory } from '../lib/rules'
import { fmtDateTime, manilaToday } from '../lib/format'
import type { GrowthStage, Season } from '../lib/types'
import { Alert, Guess, PageTitle, Row, StateBanner, StatusBadge, type BannerAction } from '../components/ui'
import { Icon, type IconName } from '../components/icons'

const STAGES: { v: GrowthStage; label: string }[] = [
  { v: 'SEEDLING', label: 'Seedling' }, { v: 'TILLERING', label: 'Tillering' },
  { v: 'EPI', label: 'Early panicle initiation (EPI)' }, { v: 'FLOWERING', label: 'Flowering' },
  { v: 'RIPENING', label: 'Ripening' },
]
const LCC = [1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6]
const WATER = ['FLOODED', 'SATURATED', 'MOIST', 'DRY', 'DRAINED']

/** GUESS: wet season sowing ~May–Oct in Cotabato; only a default, user picks. */
function guessSeason(date: string): Season {
  const m = Number(date.slice(5, 7))
  return m >= 5 && m <= 10 ? 'WET' : 'DRY'
}

// Severity is shown with a tint, a full border and a leading icon (never color alone).
const sevStyle: Record<Advisory['severity'], { card: string; icon: IconName; iconCls: string; label: string }> = {
  WARNING: { card: 'border-alert/30 bg-alert-bg', icon: 'alert-octagon', iconCls: 'text-alert', label: 'Warning' },
  ADVISORY: { card: 'border-acid/25 bg-acid-bg', icon: 'alert-triangle', iconCls: 'text-acid', label: 'Advisory' },
  INFO: { card: 'border-transparent bg-card', icon: 'info', iconCls: 'text-ink2', label: 'Info' },
}

/** Plain next step for each R12 reason (reason text itself comes from lib/rules). */
function fixFor(reason: string): { text: string; action?: BannerAction } {
  const r = reason.toLowerCase()
  if (r.includes('calibrat')) return { text: 'Calibrate the pH probe.', action: { label: 'Calibrate', to: '/calibrate' } }
  if (r.includes('offline')) return { text: 'Check the power and Wi-Fi at the field box.' }
  if (r.includes('settling')) return { text: 'Wait a few minutes for the probe to settle.' }
  if (r.includes('no sensor reading')) return { text: 'Turn the device on and wait for its first reading.' }
  if (r.includes('moisture')) return { text: 'Check the moisture sensor and its cable.' }
  return { text: 'Check the pH probe and its cable at the device.' }
}

function AdvisoryCard({ a }: { a: Advisory }) {
  const s = sevStyle[a.severity]
  return (
    <article className={`rounded-3xl border p-4 shadow-[0_10px_28px_-12px_rgba(31,61,39,0.28),0_2px_6px_-2px_rgba(31,61,39,0.10)] ${s.card}`}>
      <div className="flex items-start gap-2.5">
        <Icon name={s.icon} size={22} className={`mt-0.5 ${s.iconCls}`} />
        <div className="min-w-0 flex-1">
          <h3 className="text-lg font-semibold leading-snug text-deep">
            <span className="sr-only">{s.label}: </span>{a.title}{a.guess && <Guess />}
          </h3>
          <p className="mt-1 text-base leading-relaxed text-deep">{a.message}</p>
          <p className="mt-2 flex items-center gap-2 text-sm text-ink2">
            <span className="rounded-full bg-deep px-2 py-0.5 text-xs font-bold text-white">{a.rule_id}</span>
            Source: {a.source}
          </p>
        </div>
      </div>
    </article>
  )
}

function Choice({ on, children, onClick, className = '' }: { on: boolean; children: ReactNode; onClick: () => void; className?: string }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick}
      className={`${on ? 'chip-on' : 'chip-off'} px-0 ${className}`}>
      {children}
    </button>
  )
}

export default function Crop() {
  const { deviceId, device } = useDevice()
  const { reading } = useLatestReading(deviceId)
  const { crop, reload } = useCropStatus(deviceId)
  const [editing, setEditing] = useState(false)
  const [f, setF] = useState({
    season: 'WET' as Season, sowing_date: manilaToday(), growth_stage: '' as GrowthStage | '',
    lcc_reading: '' as string, water_condition: '', reference_type: '', reference_text: '', reference_date: '', notes: '',
  })
  const [err, setErr] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [logged, setLogged] = useState<string | null>(null)

  useEffect(() => {
    if (crop) setF({
      season: crop.season, sowing_date: crop.sowing_date, growth_stage: crop.growth_stage ?? '',
      lcc_reading: crop.lcc_reading === null ? '' : String(Number(crop.lcc_reading)),
      water_condition: crop.water_condition ?? '', reference_type: crop.reference_type ?? '',
      reference_text: crop.reference_text ?? '', reference_date: crop.reference_date ?? '', notes: '',
    })
    else setEditing(true)
  }, [crop])

  const result = evaluateRules(reading, crop, device)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setSaving(true); setErr(null)
    // Each save is a new observation (keeps history for the thesis).
    const { error } = await supabase.from('crop_inputs').insert({
      device_id: deviceId, season: f.season, crop_establishment: device?.crop_establishment ?? 'DWSR',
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
    setEditing(false)
    reload()
  }

  async function logAdvisories() {
    const rows = result.advisories.map((a) => ({
      device_id: deviceId, rule_id: a.rule_id, message: `${a.title}. ${a.message}`, source: a.source,
      severity: a.severity, reading_id: reading?.id ?? null, crop_input_id: crop?.id ?? null,
      season: crop?.season ?? null, growth_stage: crop?.growth_stage ?? null,
    }))
    const { error } = await supabase.from('recommendations').insert(rows)
    setLogged(error ? `Failed: ${error.message}` : `Saved ${rows.length} advisories to the log.`)
  }

  const shown = result.fertilizerBlocked ? result.advisories.filter((a) => a.rule_id !== 'R12') : result.advisories

  return (
    <>
      <section className="space-y-3">
        <PageTitle aside={result.fertilizerBlocked
          ? <StatusBadge status="paused">Advice paused</StatusBadge>
          : <StatusBadge status="preferred">Readings OK</StatusBadge>}>Advice</PageTitle>

        {result.fertilizerBlocked && (
          <StateBanner kind="paused" title={<>Fertilizer advice paused <span className="ml-1 rounded-full bg-acid/15 px-2 py-0.5 text-xs font-bold">R12</span></>}
            extra={
              <ul className="mt-2 space-y-1 border-t border-acid/20 pt-2">
                {result.invalidReasons.map((reason) => {
                  const fx = fixFor(reason)
                  return (
                    <li key={reason} className="flex flex-wrap items-center justify-between gap-x-3 text-sm text-deep">
                      <span className="min-w-0 flex-1 py-1.5"><b className="font-semibold">{reason}.</b> {fx.text}</span>
                      {fx.action?.to && (
                        <Link to={fx.action.to} className="inline-flex min-h-11 items-center gap-1 font-semibold text-acid">
                          {fx.action.label}<Icon name="arrow-right" size={18} />
                        </Link>
                      )}
                    </li>
                  )
                })}
              </ul>
            }>
            We only give fertilizer advice when the readings can be trusted. Fix these and advice comes back on its own.
          </StateBanner>
        )}

        {shown.map((a, i) => <AdvisoryCard key={i} a={a} />)}

        <p className="text-sm text-ink2">
          Advice helps you decide. It does not replace a soil test. Sensor readings never trigger fertilizer advice on their own; nitrogen advice needs growth stage and LCC.
        </p>
        <button className="btn-secondary w-full" onClick={logAdvisories}>Save these advisories to the log</button>
        {logged && <p role="status" className="text-center text-sm text-ink2">{logged}</p>}
      </section>

      {!editing && crop && (
        <section className="card py-3">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold">Crop</h2>
            <button className="inline-flex min-h-11 items-center px-2 text-base font-semibold text-forest" onClick={() => setEditing(true)}>Update</button>
          </div>
          <Row label="Season">{crop.season === 'WET' ? 'Wet' : 'Dry'}</Row>
          <Row label="Establishment">{crop.crop_establishment}</Row>
          <Row label="Sowing date">{crop.sowing_date} {crop.das !== undefined && `(${crop.das} DAS)`}</Row>
          <Row label="Growth stage">{crop.growth_stage ?? 'not set'}</Row>
          <Row label="LCC">{crop.lcc_reading ?? 'not taken'}</Row>
          <Row label="Water">{crop.water_condition ?? '—'}</Row>
          {crop.reference_type && <Row label={crop.reference_type}>{crop.reference_text}</Row>}
          <Row label="Entered">{fmtDateTime(crop.observed_at)}</Row>
        </section>
      )}

      {editing && (
        <form onSubmit={submit} className="card space-y-5">
          <h2 className="text-lg font-semibold">Crop inputs</h2>
          <div>
            <label className="label" htmlFor="sowing">Sowing date</label>
            <input id="sowing" className="input" type="date" required value={f.sowing_date}
              onChange={(e) => setF({ ...f, sowing_date: e.target.value, season: guessSeason(e.target.value) })} />
          </div>
          <div>
            <span className="label">Season <Guess>auto from date</Guess></span>
            <div className="grid grid-cols-2 gap-2">
              {(['WET', 'DRY'] as Season[]).map((s) => (
                <Choice key={s} on={f.season === s} onClick={() => setF({ ...f, season: s })}>{s === 'WET' ? 'Wet' : 'Dry'}</Choice>
              ))}
            </div>
          </div>
          <div>
            <label className="label" htmlFor="stage">Growth stage</label>
            <select id="stage" className="input" value={f.growth_stage} onChange={(e) => setF({ ...f, growth_stage: e.target.value as GrowthStage })}>
              <option value="">Not sure</option>
              {STAGES.map((s) => <option key={s.v} value={s.v}>{s.label}</option>)}
            </select>
          </div>
          <div>
            <span className="label">Leaf color chart (LCC)</span>
            <div className="grid grid-cols-6 gap-1.5">
              {LCC.map((v) => (
                <Choice key={v} on={f.lcc_reading === String(v)} className="tabular-nums"
                  onClick={() => setF({ ...f, lcc_reading: f.lcc_reading === String(v) ? '' : String(v) })}>{v}</Choice>
              ))}
            </div>
            <p className="mt-1.5 text-sm text-ink2">Tap again to clear (not taken).</p>
          </div>
          <div>
            <label className="label" htmlFor="water">Water condition</label>
            <select id="water" className="input" value={f.water_condition} onChange={(e) => setF({ ...f, water_condition: e.target.value })}>
              <option value="">—</option>
              {WATER.map((w) => <option key={w} value={w}>{w[0] + w.slice(1).toLowerCase()}</option>)}
            </select>
          </div>
          <details className="group rounded-xl bg-muted/60 px-3.5">
            <summary className="flex min-h-12 cursor-pointer items-center justify-between text-base font-semibold">
              Lab / MOET / RCMAS result (optional, R11)
              <Icon name="chevron-down" size={20} className="transition-transform duration-200 group-open:rotate-180" />
            </summary>
            <div className="space-y-3 pb-3.5">
              <select aria-label="Reference type" className="input" value={f.reference_type} onChange={(e) => setF({ ...f, reference_type: e.target.value })}>
                <option value="">None</option><option value="LAB">Soil lab</option><option value="MOET">MOET</option><option value="RCMAS">RCMAS</option>
              </select>
              {f.reference_type && <>
                <textarea aria-label="Recommendation as given" className="input" rows={3} required placeholder="Recommendation as given" value={f.reference_text}
                  onChange={(e) => setF({ ...f, reference_text: e.target.value })} />
                <input aria-label="Reference date" className="input" type="date" required value={f.reference_date} onChange={(e) => setF({ ...f, reference_date: e.target.value })} />
              </>}
            </div>
          </details>
          <div>
            <label className="label" htmlFor="notes">Notes (optional)</label>
            <input id="notes" className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
          </div>
          {err && <Alert tone="error">{err}</Alert>}
          <div className="flex gap-3">
            {crop && <button type="button" className="btn-ghost" onClick={() => setEditing(false)}>Cancel</button>}
            <button className="btn-primary flex-1" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
          </div>
        </form>
      )}
    </>
  )
}
