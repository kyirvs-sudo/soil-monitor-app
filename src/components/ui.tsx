import { useEffect, useRef, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Icon, type IconName } from './icons'
import { useTechMode } from '../lib/tech'
import { plainError } from '../lib/errors'

// ---- StatusBadge: icon + text, never color alone ----
// Three meanings only: ok (forest), watch (amber), act (red); plus neutral for system states (waiting, settling).
// In a card it is just the icon and the word in the status colour; on the green band it needs its own ground (filled).
export type Status =
  | 'acidic' | 'assess' | 'preferred' | 'settling' | 'calExpired' | 'error'
  | 'offline' | 'online' | 'paused' | 'waiting' | 'dry' | 'wet' | 'neutral'

const STATUS: Record<Status, { cls: string; ink: string; icon: IconName }> = {
  acidic: { cls: 'bg-acid-bg text-acid', ink: 'text-acid', icon: 'alert-triangle' },
  dry: { cls: 'bg-acid-bg text-acid', ink: 'text-acid', icon: 'alert-triangle' },
  assess: { cls: 'bg-acid-bg text-acid', ink: 'text-acid', icon: 'alert-triangle' },
  wet: { cls: 'bg-acid-bg text-acid', ink: 'text-acid', icon: 'droplet' },
  preferred: { cls: 'bg-ok-bg text-ok', ink: 'text-ok', icon: 'check' },
  online: { cls: 'bg-ok-bg text-ok', ink: 'text-ok', icon: 'wifi' },
  settling: { cls: 'bg-settle-bg text-settle', ink: 'text-settle', icon: 'hourglass' },
  waiting: { cls: 'bg-settle-bg text-settle', ink: 'text-settle', icon: 'clock' },
  paused: { cls: 'bg-settle-bg text-settle', ink: 'text-settle', icon: 'pause-circle' },
  neutral: { cls: 'bg-settle-bg text-settle', ink: 'text-settle', icon: 'info' },
  calExpired: { cls: 'bg-alert-bg text-alert', ink: 'text-alert', icon: 'calendar-x' },
  error: { cls: 'bg-alert-bg text-alert', ink: 'text-alert', icon: 'alert-octagon' },
  offline: { cls: 'bg-settle-bg text-settle', ink: 'text-settle', icon: 'wifi-off' },
}

export function StatusBadge({ status, children, filled = false, large = false, className = '' }: { status: Status; children: ReactNode; filled?: boolean; large?: boolean; className?: string }) {
  const s = STATUS[status]
  return (
    <span className={`inline-flex max-w-full gap-1.5 align-middle leading-tight ${large ? 'items-start text-[length:min(var(--text-lg),max(var(--text-base),5.7vw))] font-bold' : 'items-center text-base font-semibold'} ${filled ? `rounded-tag px-2.5 py-1.5 ${s.cls}` : s.ink} ${className}`}>
      {/* Large text may wrap: the icon is centred on its first line. */}
      {large ? <span className="flex h-[1lh] shrink-0 items-center"><Icon name={s.icon} size={22} /></span> : <Icon name={s.icon} size={18} />}
      {children}
    </span>
  )
}

// ---- IconTile: the one spot of status colour in a row or card, with the icon in it ----
export type Tone = 'ok' | 'watch' | 'act' | 'quiet'
const TILE: Record<Tone, string> = { ok: 'bg-ok text-card', watch: 'bg-acid text-card', act: 'bg-alert text-card', quiet: 'bg-settle text-card' }
export function IconTile({ tone, icon }: { tone: Tone; icon: IconName }) {
  return <span aria-hidden="true" className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${TILE[tone]}`}><Icon name={icon} size={19} /></span>
}

// ---- NavRow: something to do, as a list row that opens a screen ----
export function NavRow({ tone, icon, title, sub, to }: { tone: Tone; icon: IconName; title: ReactNode; sub?: ReactNode; to: string }) {
  return (
    <Link to={to} className="flex min-h-14 w-full items-center gap-3 py-2.5 text-left transition-opacity duration-[160ms] ease-out active:opacity-60">
      <IconTile tone={tone} icon={icon} />
      <span className="min-w-0 flex-1">
        <span className="block text-base font-bold leading-snug text-deep">{title}</span>
        {sub && <span className="block text-base text-ink2">{sub}</span>}
      </span>
      <Icon name="chevron-right" size={20} className="text-ink2" />
    </Link>
  )
}

// ---- ExpandRow: the same list row, opening in place to say why ----
export function ExpandRow({ tone, icon, title, word, children }: { tone: Tone; icon: IconName; title: ReactNode; word?: string; children: ReactNode }) {
  return (
    <details className="group">
      <summary className="flex min-h-14 cursor-pointer items-center gap-3 py-2.5">
        <IconTile tone={tone} icon={icon} />
        <h2 className="min-w-0 flex-1 text-base font-bold leading-snug text-deep">{word && <span className="sr-only">{word}: </span>}{title}</h2>
        <Icon name="chevron-down" size={20} className="shrink-0 text-ink2 transition-[rotate] duration-200 ease-out group-open:rotate-180" />
      </summary>
      <div className="space-y-2 pb-4 pl-11 text-base leading-relaxed text-deep">{children}</div>
    </details>
  )
}

// ---- LinkRow: label and value that open a screen ----
export function LinkRow({ label, children, to }: { label: string; children: ReactNode; to: string }) {
  return (
    <Link to={to} className="flex min-h-14 items-center gap-2 border-b border-line py-2.5 transition-opacity duration-[160ms] ease-out last:border-b-0 active:opacity-60">
      <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className="text-base font-semibold text-deep">{label}</span>
        <span className="ml-auto text-right text-base font-semibold tabular-nums text-ink2">{children}</span>
      </span>
      <Icon name="chevron-right" size={20} className="shrink-0 text-ink2" />
    </Link>
  )
}

// ---- Sheet: a short question that slides up from the bottom. A native dialog: focus stays inside, Escape closes it. ----
export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) { d.showModal(); d.querySelector<HTMLElement>('[data-first]')?.focus() }
    if (!open && d.open) d.close()
  }, [open])
  return (
    <dialog ref={ref} aria-labelledby="sheet-title" onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
      className="sheet mx-auto mt-auto mb-0 w-full max-w-xl rounded-t-card bg-card text-deep">
      <div className="space-y-5 px-5 pt-6" style={{ paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom))' }}>
        <p id="sheet-title" className="text-lg font-bold text-balance">{title}</p>
        {children}
      </div>
    </dialog>
  )
}

// ---- StateBanner: a problem state with a plain message and one next step ----
export type BannerKind = 'settling' | 'calExpired' | 'offline' | 'nodata' | 'error' | 'paused' | 'warn' | 'info' | 'ok'

const BANNER: Record<BannerKind, { tone: Tone; icon: IconName }> = {
  settling: { tone: 'quiet', icon: 'hourglass' },
  nodata: { tone: 'quiet', icon: 'clock' },
  info: { tone: 'quiet', icon: 'info' },
  ok: { tone: 'ok', icon: 'check' },
  calExpired: { tone: 'act', icon: 'calendar-x' },
  error: { tone: 'act', icon: 'alert-octagon' },
  paused: { tone: 'quiet', icon: 'pause-circle' },   // a system state, not a field condition: neutral, not amber
  warn: { tone: 'watch', icon: 'alert-triangle' },
  offline: { tone: 'watch', icon: 'wifi-off' },      // same tile as the offline pop-up on Home
}

export type BannerAction = { label: string; to?: string; onClick?: () => void; icon?: IconName }

export function StateBanner({ kind, title, children, action, extra, enter = true }: {
  kind: BannerKind; title: ReactNode; children?: ReactNode; action?: BannerAction; extra?: ReactNode
  enter?: boolean   // false on screens revisited often (Home), so the slide-in does not replay on every visit
}) {
  const b = BANNER[kind]
  const actionCls = `-ml-1 inline-flex min-h-12 items-center gap-1.5 rounded-tag px-1 text-base font-bold text-forest`
  const actionBody = action && <>{action.label}<Icon name={action.icon ?? (action.to ? 'arrow-right' : 'refresh')} size={18} /></>
  return (
    <div role={kind === 'error' || kind === 'calExpired' || kind === 'offline' ? 'alert' : 'status'}
      className={`flex gap-3 rounded-card bg-card px-5 pt-4 ${action ? 'pb-1.5' : 'pb-4'} transition-[opacity,translate] duration-200 ease-out ${enter ? 'starting:-translate-y-1 starting:opacity-0' : ''}`}>
      <IconTile tone={b.tone} icon={b.icon} />
      <div className="min-w-0 flex-1 space-y-1">
        <p className={`pt-0.5 text-lg font-bold leading-snug text-deep`}>{title}</p>
        {children && <div className={`text-base leading-relaxed text-deep`}>{children}</div>}
        {extra}
        {action && (action.to
          ? <Link to={action.to} className={actionCls}>{actionBody}</Link>
          : <button type="button" onClick={action.onClick} className={actionCls}>{actionBody}</button>)}
      </div>
    </div>
  )
}

// ---- Alert: inline form feedback (errors, saved, warnings) ----
export function Alert({ tone = 'info', children }: { tone?: 'info' | 'warn' | 'error' | 'ok'; children: ReactNode }) {
  const c = {
    info: ['bg-settle-bg text-deep', 'text-settle', 'info'],
    warn: ['bg-acid-bg text-deep', 'text-acid', 'alert-triangle'],
    error: ['bg-alert-bg text-deep', 'text-alert', 'alert-octagon'],
    ok: ['bg-ok-bg text-deep', 'text-ok', 'check'],
  }[tone] as [string, string, IconName]
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={`flex gap-2.5 rounded-field p-3.5 text-base leading-relaxed ${c[0]} transition-[opacity,translate] duration-200 ease-out starting:-translate-y-1 starting:opacity-0`}>
      <Icon name={c[2]} size={22} className={`mt-0.5 ${c[1]}`} />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

// ---- FieldError: what is wrong with one field, right under it ----
export function FieldError({ id, children }: { id: string; children: ReactNode }) {
  return <p id={id} role="status" className="mt-1.5 flex items-start gap-1.5 text-base font-bold text-alert"><Icon name="alert-octagon" size={18} className="mt-0.5" />{children}</p>
}

// ---- Details: the "why", closed by default. One look everywhere, so people learn where explanations live. ----
export function Details({ label = 'Details', children, className = '' }: { label?: string; children: ReactNode; className?: string }) {
  return (
    <details className={`group text-left ${className}`}>
      <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-3 rounded-field text-base font-semibold text-ink2">
        {label}
        <Icon name="chevron-down" size={20} className="transition-[rotate] duration-200 ease-out group-open:rotate-180" />
      </summary>
      <div className="space-y-2 pb-2 text-base leading-relaxed text-deep">{children}</div>
    </details>
  )
}

/** A folded group of rows or fields: the summary carries the current value, so most visits never need to open it. */
export function Fold({ label, value, grouped = false, children }: {
  label: string; value?: ReactNode; children: ReactNode
  grouped?: boolean   // one of several in a shared card, parted by hairlines
}) {
  return (
    <details className={`group ${grouped ? 'py-1' : 'card py-1'}`}>
      <summary className="flex min-h-14 cursor-pointer items-center justify-between gap-3 text-base font-bold text-deep">
        {label}
        <span className="flex items-center gap-2 font-semibold tabular-nums text-ink2">{value}
          <Icon name="chevron-down" size={20} className="shrink-0 transition-[rotate] duration-200 ease-out group-open:rotate-180" />
        </span>
      </summary>
      <div className="pb-3">{children}</div>
    </details>
  )
}

// ---- Errors: one line, with the full explanation and the raw message behind Details ----
/** The cause when it is known ("No internet connection"), otherwise what failed. */
export function shortError(raw: string, lead: string) {
  const plain = plainError(raw)
  return plain.startsWith('Something went wrong') ? lead : plain.split('. ')[0].replace(/\.$/, '')
}
function ErrorDetails({ raw }: { raw: string }) {
  return <Details><p>{plainError(raw)}</p><p className="break-words text-sm text-ink2">{raw}</p></Details>
}
export function ErrorText({ raw, lead }: { raw: string; lead: string }) {
  return <><span className="font-semibold">{shortError(raw, lead)}</span><ErrorDetails raw={raw} /></>
}
export function ErrorBanner({ raw, lead, onRetry }: { raw: string; lead: string; onRetry: () => void }) {
  return (
    <StateBanner kind="error" title={shortError(raw, lead)} action={{ label: 'Try again', onClick: onRetry }} extra={<ErrorDetails raw={raw} />} />
  )
}

// ---- Live sample header for the wizards ----
/** Seconds until the device's next upload, from its last one. Null when unknown. */
export function secondsToNext(lastIso: string | null | undefined, uploadSec: number, now: number): number | null {
  if (!lastIso) return null
  const due = new Date(lastIso).getTime() + uploadSec * 1000
  return Math.max(0, Math.round((due - now) / 1000))
}

/** The big live number in the wizards; a quiet dash until the first sample (the badge under it says when that comes). */
export function LiveValue({ value, sampleKey }: { value: string | null; sampleKey: string | number }) {
  if (value === null) return <p aria-hidden="true" className="text-live font-bold text-ink2"><span className="align-middle text-xl">–</span></p>
  return (
    <p key={sampleKey} className="text-live font-bold tracking-[-0.03em] tabular-nums transition-[opacity,translate] duration-[240ms] ease-out starting:translate-y-1.5 starting:opacity-40">{value}</p>
  )
}

/** Waiting badge with a countdown to the device's next reading; turns into a warning once two readings are missed. */
export function NextReadingBadge({ lastIso, uploadSec, now }: { lastIso: string | null | undefined; uploadSec: number; now: number }) {
  const nextIn = secondsToNext(lastIso, uploadSec, now)
  const since = lastIso ? Math.round((now - new Date(lastIso).getTime()) / 1000) : null
  if (since !== null && since > uploadSec * 2) return (
    <StatusBadge status="dry">
      <span>No reading for {since >= 120 ? `${Math.round(since / 60)} min` : `${since} s`}</span>
    </StatusBadge>
  )
  return (
    <StatusBadge status="waiting">
      <span className="tabular-nums">{nextIn ? `Next in ${nextIn} s` : 'Waiting…'}</span>
    </StatusBadge>
  )
}

// ---- Settle ----
/** A value that settles in (rises 6px, fades from 40%) when it CHANGES; still on first render. Never a count-up. */
export function Settle({ value, className = '', children }: { value: string; className?: string; children: ReactNode }) {
  const first = useRef(value)
  return (
    <span key={value} className={`inline-block transition-[opacity,translate,color] duration-[240ms] ease-out ${value !== first.current ? 'starting:translate-y-1.5 starting:opacity-40' : ''} ${className}`}>
      {children}
    </span>
  )
}

// ---- Row: label / value ----
export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-14 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-line py-2.5 last:border-b-0">
      <span className="text-base text-ink2">{label}</span>
      <span className="ml-auto min-w-0 text-right text-base font-semibold tabular-nums text-deep">{children}</span>
    </div>
  )
}

// ---- Guess: marks items not stated in the rule matrix or schema ----
export function Guess({ children }: { children?: ReactNode }) {
  // A thesis marker for our own assumptions: shown to the technician, not to farmers (it reads as the app doubting itself).
  if (!useTechMode()) return null
  return (
    <span title="Not stated in the rule matrix or schema: a first-version assumption"
      className="ml-1.5 inline-flex shrink-0 items-center gap-1 rounded-tag border border-dashed border-settle bg-settle-bg px-2 py-0.5 align-middle text-xs font-semibold normal-case tracking-normal text-settle">
      <Icon name="help-circle" size={13} />
      {children ?? 'guess'}
      <span className="sr-only">: not stated in the rule matrix or schema, a first-version assumption</span>
    </span>
  )
}

export function PageTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="on-band flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <h1 className="text-2xl font-bold tracking-[-0.02em] text-white">{children}</h1>
      {aside}
    </div>
  )
}

// ---- Loading ----
/** A card at roughly the size of what is coming, so the screen does not jump when it arrives. */
export function Loading({ children = 'Loading…', height = 'h-40' }: { children?: ReactNode; height?: string }) {
  return (
    <div role="status" className={`card flex ${height} items-center justify-center`}>
      <span className="text-base font-semibold text-ink2">{children}</span>
    </div>
  )
}

// ---- Chip: one choice in a group. Selected = tint, forest border and a check, so it never looks like the primary button.
export function Chip({ on, children, onClick, className = '', ...aria }: {
  on: boolean; children: ReactNode; onClick: () => void; className?: string
  role?: 'radio'; 'aria-checked'?: boolean; 'aria-pressed'?: boolean; tabIndex?: number
}) {
  return (
    <button type="button" onClick={onClick} {...('role' in aria ? aria : { 'aria-pressed': on, ...aria })}
      className={`${on ? 'chip-on' : 'chip-off'} ${className}`}>
      {on && <Icon name="check" size={18} className="text-forest" />}{children}
    </button>
  )
}

// ---- Wizard steps: each new step starts at the top, with focus on its instruction (or the page title if it has none).
export function useStepTop(step: string) {
  const shown = useRef(step)
  useEffect(() => {
    if (shown.current === step) return
    shown.current = step
    window.scrollTo(0, 0)
    const h = document.querySelector<HTMLElement>('main h2') ?? document.querySelector<HTMLElement>('main h1')
    if (!h) return
    h.tabIndex = -1
    h.focus({ preventScroll: true })
  }, [step])
}

// ---- ActionBar: the wizard's Back / next step, pinned above the safe area where the thumb rests.
// The tab bar is hidden on these screens (Layout), so nothing else competes for that spot.
export function ActionBar({ children, note }: { children: ReactNode; note?: ReactNode }) {
  return (
    <>
      <div aria-hidden="true" className="h-24" />{/* room so the last card can scroll clear of the bar */}
      <div className="float-shadow fixed inset-x-0 bottom-0 z-20 border-t border-line bg-card"
        style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
        <div className="mx-auto max-w-xl space-y-2 px-4 pt-3">
          {note && <p className="text-base font-semibold text-ink2">{note}</p>}
          <div className="flex gap-3">{children}</div>
        </div>
      </div>
    </>
  )
}

// ---- StepIndicator: wizard progress on the green band ----
// Done = pale band-ink + check; current = white disc with a soft white ring; to come = translucent white. Labels in white (AA on the band).
export function StepIndicator({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol className="on-band flex items-start" aria-label={`Step ${Math.min(current + 1, steps.length)} of ${steps.length}`}>
      {steps.map((label, i) => {
        const done = i < current, now = i === current
        return (
          <li key={label} className="contents">
            <div className="flex w-[4.5rem] shrink-0 flex-col items-center gap-1.5" aria-current={now ? 'step' : undefined}>
              <span className={`flex h-11 w-11 items-center justify-center rounded-full text-lg font-bold tabular-nums transition-colors duration-200 ${
                now ? 'bg-white text-band-top ring-[3px] ring-white/50 ring-offset-2 ring-offset-transparent'
                  : done ? 'bg-band-ink text-band-top' : 'bg-white/15 text-white'}`}>
                {done ? <Icon name="check" size={22} /> : i + 1}
              </span>
              <span className={`text-center text-xs leading-tight text-white ${now ? 'font-bold' : 'font-semibold'}`}>{label}</span>
            </div>
            {i < steps.length - 1 && (
              <span aria-hidden="true" className={`mt-[20px] h-1 flex-1 rounded-full transition-colors duration-200 ${i < current ? 'bg-band-ink' : 'bg-white/25'}`} />
            )}
          </li>
        )
      })}
    </ol>
  )
}
