import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { tr } from '../lib/i18n'
import { checkTechPin, setTechMode, techPinSet } from '../lib/tech'
import { CallTechnician } from './Contact'
import { Icon } from './icons'
import { Alert, IconTile, PageTitle } from './ui'

/** PIN entry for the technician tools. Shows how to turn them on when no PIN is configured. */
export function TechUnlock({ label = 'Technician tools' }: { label?: string }) {
  const [open, setOpen] = useState(false)
  const [pin, setPin] = useState('')
  const [bad, setBad] = useState(false)
  if (!techPinSet) {
    console.info('Technician tools are off: set VITE_TECH_PIN in .env and rebuild.')   // for the developer, not the farmer
    return <Alert tone="info">Technician tools are off.</Alert>
  }
  function submit(e: FormEvent) {
    e.preventDefault()
    if (checkTechPin(pin)) { setTechMode(true); setPin('') } else setBad(true)
  }
  if (!open) return (
    <button type="button" className="flex min-h-14 w-full items-center gap-3 text-left text-base font-bold text-deep transition-opacity duration-[160ms] ease-out active:opacity-60" onClick={() => setOpen(true)}>
      <IconTile tone="ok" icon="sliders" /><span className="flex-1">{label}</span>
      <Icon name="chevron-right" size={20} className="text-ink2" />
    </button>
  )
  return (
    <form onSubmit={submit} className="space-y-3 py-4">
      <div>
        <label className="label" htmlFor="tech-pin">Technician PIN</label>
        <input id="tech-pin" className="input tabular-nums" type="password" inputMode="numeric" autoComplete="off" autoFocus
          value={pin} onChange={(e) => { setPin(e.target.value); setBad(false) }} aria-invalid={bad || undefined} aria-describedby={bad ? 'tech-pin-err' : undefined} />
        {bad && <p id="tech-pin-err" className="mt-1.5 text-base font-bold text-alert">Wrong PIN. Try again.</p>}
      </div>
      <div className="flex gap-3">
        <button type="button" className="btn-ghost" onClick={() => { setOpen(false); setPin(''); setBad(false) }}>Cancel</button>
        <button className="btn-primary flex-1">Unlock</button>
      </div>
    </form>
  )
}

/** A technician task opened by someone without the PIN, usually a farmer: who can do it comes first, the PIN second. */
export function TechLocked({ title, what }: { title: string; what: string }) {
  const navigate = useNavigate()
  // Back to where they came from, or Home when this page was opened directly.
  const back = () => ((window.history.state as { idx?: number } | null)?.idx ? navigate(-1) : navigate('/'))
  return (
    <>
      <PageTitle aside={
        <button type="button" onClick={back} className="inline-flex min-h-12 shrink-0 items-center rounded-field bg-white/12 px-4 text-base font-semibold text-white hover:bg-white/20 active:bg-white/20">{tr('common.back')}</button>
      }>{title}</PageTitle>
      <section className="card space-y-3">
        <h2 className="text-xl font-bold">{tr('tech.ask')}</h2>
        <p className="text-base text-deep">{what}</p>
        <CallTechnician />
      </section>
      {techPinSet && <section className="card py-1"><TechUnlock label={tr('tech.iAm')} /></section>}
    </>
  )
}
