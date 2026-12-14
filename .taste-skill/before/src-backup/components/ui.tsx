import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Icon, type IconName } from './icons'

// ---- StatusBadge: icon + text, never color alone ----
export type Status =
  | 'acidic' | 'assess' | 'preferred' | 'settling' | 'calExpired' | 'error'
  | 'offline' | 'online' | 'paused' | 'waiting' | 'dry' | 'wet' | 'neutral'

const STATUS: Record<Status, { cls: string; icon: IconName }> = {
  acidic: { cls: 'bg-acid-bg text-acid', icon: 'alert-triangle' },
  dry: { cls: 'bg-acid-bg text-acid', icon: 'alert-triangle' },
  assess: { cls: 'bg-assess-bg text-assess', icon: 'info' },
  wet: { cls: 'bg-assess-bg text-assess', icon: 'droplet' },
  preferred: { cls: 'bg-ok-bg text-ok', icon: 'check' },
  online: { cls: 'bg-ok-bg text-ok', icon: 'wifi' },
  settling: { cls: 'bg-settle-bg text-settle', icon: 'hourglass' },
  waiting: { cls: 'bg-settle-bg text-settle', icon: 'clock' },
  paused: { cls: 'bg-settle-bg text-settle', icon: 'pause-circle' },
  neutral: { cls: 'bg-settle-bg text-settle', icon: 'info' },
  calExpired: { cls: 'bg-alert-bg text-alert', icon: 'calendar-x' },
  error: { cls: 'bg-alert-bg text-alert', icon: 'alert-octagon' },
  offline: { cls: 'bg-charcoal text-white', icon: 'wifi-off' },
}

export function StatusBadge({ status, children, className = '' }: { status: Status; children: ReactNode; className?: string }) {
  const s = STATUS[status]
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold leading-none ${s.cls} ${className}`}>
      <Icon name={s.icon} size={16} />
      {children}
    </span>
  )
}

// ---- StateBanner: a problem state with a plain message and one next step ----
export type BannerKind = 'settling' | 'calExpired' | 'offline' | 'nodata' | 'error' | 'paused' | 'warn' | 'info' | 'ok'

const BANNER: Record<BannerKind, { cls: string; title: string; body: string; icon: IconName }> = {
  settling: { cls: 'bg-settle-bg', title: 'text-settle', body: 'text-deep', icon: 'hourglass' },
  nodata: { cls: 'bg-settle-bg', title: 'text-settle', body: 'text-deep', icon: 'clock' },
  info: { cls: 'bg-assess-bg', title: 'text-assess', body: 'text-deep', icon: 'info' },
  ok: { cls: 'bg-ok-bg', title: 'text-ok', body: 'text-deep', icon: 'check' },
  calExpired: { cls: 'bg-alert-bg', title: 'text-alert', body: 'text-deep', icon: 'calendar-x' },
  error: { cls: 'bg-alert-bg', title: 'text-alert', body: 'text-deep', icon: 'alert-octagon' },
  paused: { cls: 'bg-acid-bg', title: 'text-acid', body: 'text-deep', icon: 'pause-circle' },
  warn: { cls: 'bg-acid-bg', title: 'text-acid', body: 'text-deep', icon: 'alert-triangle' },
  offline: { cls: 'bg-charcoal', title: 'text-white', body: 'text-white/90', icon: 'wifi-off' },
}

export type BannerAction = { label: string; to?: string; onClick?: () => void; icon?: IconName }

export function StateBanner({ kind, title, children, action, extra }: {
  kind: BannerKind; title: ReactNode; children?: ReactNode; action?: BannerAction; extra?: ReactNode
}) {
  const b = BANNER[kind]
  const actionCls = `-ml-1 inline-flex min-h-11 items-center gap-1.5 rounded-lg px-1 text-base font-semibold ${b.title}`
  const actionBody = action && <>{action.label}<Icon name={action.icon ?? (action.to ? 'arrow-right' : 'refresh')} size={18} /></>
  return (
    <div role={kind === 'error' || kind === 'calExpired' || kind === 'offline' ? 'alert' : 'status'}
      className={`flex gap-3 rounded-3xl px-4 pt-4 ${action ? 'pb-1.5' : 'pb-4'} ${b.cls}`}>
      <Icon name={b.icon} size={24} className={b.title} />
      <div className="min-w-0 flex-1 space-y-1">
        <p className={`text-base font-semibold leading-snug ${b.title}`}>{title}</p>
        {children && <div className={`text-sm leading-relaxed ${b.body}`}>{children}</div>}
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
    info: ['bg-assess-bg text-deep', 'text-assess', 'info'],
    warn: ['bg-acid-bg text-deep', 'text-acid', 'alert-triangle'],
    error: ['bg-alert-bg text-deep', 'text-alert', 'alert-octagon'],
    ok: ['bg-ok-bg text-deep', 'text-ok', 'check'],
  }[tone] as [string, string, IconName]
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={`flex gap-2.5 rounded-xl p-3.5 text-sm leading-relaxed ${c[0]}`}>
      <Icon name={c[2]} size={20} className={c[1]} />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

// ---- Row: label / value ----
export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-12 items-center justify-between gap-3 border-b border-line py-2.5 last:border-b-0">
      <span className="text-base text-ink2">{label}</span>
      <span className="text-right text-base font-semibold text-deep">{children}</span>
    </div>
  )
}

// ---- Guess: marks items not stated in the rule matrix or schema ----
export function Guess({ children }: { children?: ReactNode }) {
  return (
    <span title="Not stated in the rule matrix or schema: a first-version assumption"
      className="ml-1.5 inline-flex shrink-0 items-center gap-1 rounded-full border border-dashed border-settle bg-settle-bg px-2 py-0.5 align-middle text-xs font-semibold normal-case tracking-normal text-settle">
      <Icon name="help-circle" size={13} />
      {children ?? 'guess'}
    </span>
  )
}

export function PageTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <h1 className="text-2xl font-bold tracking-[-0.02em] text-white">{children}</h1>
      {aside}
    </div>
  )
}

// ---- Loading: readable on both the green top and the beige page ----
export function Loading({ children = 'Loading…' }: { children?: ReactNode }) {
  return (
    <div role="status" className="flex justify-center py-8">
      <span className="inline-flex items-center gap-2 rounded-full bg-card px-4 py-2 text-base font-semibold text-deep shadow-[0_4px_12px_-6px_rgba(31,61,39,0.35)]">
        <Icon name="clock" size={18} className="text-forest" />{children}
      </span>
    </div>
  )
}

// ---- StepIndicator: calibration wizard progress ----
export function StepIndicator({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol className="flex items-start" aria-label={`Step ${Math.min(current + 1, steps.length)} of ${steps.length}`}>
      {steps.map((label, i) => {
        const done = i < current, now = i === current
        return (
          <li key={label} className="contents">
            <div className="flex w-16 shrink-0 flex-col items-center gap-1.5" aria-current={now ? 'step' : undefined}>
              <span className={`flex h-11 w-11 items-center justify-center rounded-full text-base font-semibold ${
                now ? 'bg-card text-deep ring-[3px] ring-lavender ring-offset-2 ring-offset-forest'
                  : done ? 'bg-forest-100 text-deep' : 'bg-white/15 text-white'}`}>
                {done ? <Icon name="check" size={22} /> : i + 1}
              </span>
              <span className={`text-center text-xs font-semibold ${now ? 'text-white' : 'text-forest-100'}`}>{label}</span>
            </div>
            {i < steps.length - 1 && (
              <span aria-hidden="true" className={`mt-[21px] h-[3px] flex-1 rounded-full ${i < current ? 'bg-forest-100' : 'bg-white/25'}`} />
            )}
          </li>
        )
      })}
    </ol>
  )
}
