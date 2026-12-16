import { Fragment, useEffect, useLayoutEffect, useState } from 'react'
import { setTechMode, touchTechMode, useTechMode } from '../lib/tech'
import type { CSSProperties } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { useDevice } from '../lib/device'
import { useCropStatus, useLatestReading } from '../lib/hooks'
import { actionable, evaluateRules } from '../lib/rules'
import { Icon, type IconName } from './icons'
import { canActOn, isReminder } from './advice'
import { ErrorBanner, StateBanner } from './ui'
import { useT } from '../lib/i18n'
import type { MessageKey } from '../locales/en'

const tabs: { to: string; label: MessageKey; icon: IconName }[] = [
  { to: '/', label: 'tab.home', icon: 'home' },
  { to: '/history', label: 'tab.history', icon: 'chart' },
  { to: '/crop', label: 'tab.advice', icon: 'leaf' },
  { to: '/settings', label: 'tab.settings', icon: 'sliders' },
]

export default function Layout() {
  const { devices, deviceId, setDeviceId, device, error } = useDevice()
  const t = useT()
  const tech = useTechMode()
  useEffect(() => {
    if (!tech) return
    window.addEventListener('pointerdown', touchTechMode, { capture: true })   // before the tapped control acts
    return () => window.removeEventListener('pointerdown', touchTechMode, { capture: true })
  }, [tech])
  // A dot on the Advice tab when there is something to act on. Quiet poll: no realtime channel of its own.
  const { reading } = useLatestReading(deviceId, 60000, false)
  const { crop, reload: reloadCrop } = useCropStatus(deviceId)
  const { pathname } = useLocation()
  // Every screen opens at its top, not at the scroll position of the one before.
  useLayoutEffect(() => { window.scrollTo(0, 0) }, [pathname])
  // The device list starts empty while it loads: only call it "no device" once it has had time to arrive.
  const noDevices = !error && devices.length === 0
  const [sureEmpty, setSureEmpty] = useState(false)
  useEffect(() => {
    if (!noDevices) { setSureEmpty(false); return }
    const id = setTimeout(() => setSureEmpty(true), 4000)
    return () => clearTimeout(id)
  }, [noDevices])
  // The tab bar stays mounted: refresh crop details on each new reading and each screen change (e.g. after a crop save).
  useEffect(() => { reloadCrop() }, [reading?.id, pathname, reloadCrop])
  // The badge counts field conditions to watch or act on. The routine "check your growth stage" reminder is not
  // counted: a badge that is lit every day teaches people to ignore it.
  const todo = actionable(evaluateRules(reading, crop, device)).filter((a) => !isReminder(a) && canActOn(a, reading))
  const adviceCount = todo.length
  const adviceUrgent = todo[0]?.severity === 'WARNING'
  // The setup flows have their own Back / Continue bar at the bottom; the tab bar would sit right under the thumb.
  const tabAt = tabs.findIndex((x) => x.to === '/' ? pathname === '/' : pathname.startsWith(x.to))
  const inWizard = tech && (pathname === '/settings/calibrate' || pathname === '/settings/moisture')
  return (
    <>
    {/* Deep forest fading into beige behind the header and the top of the first card, with the faint dot grain (top-glow, index.css). */}
    <div aria-hidden="true" className="top-glow pointer-events-none absolute inset-x-0 top-0 h-[520px]" />
    <div className="relative mx-auto flex min-h-dvh max-w-xl flex-col">
      {/* Header on the green band: the product mark and which paddy this is. */}
      <header className="relative z-10 flex items-center justify-between gap-3 px-4 pb-3"
        style={{ paddingTop: 'max(0.875rem, env(safe-area-inset-top))' }}>
        <div className="flex min-w-0 items-center gap-3">
          <img src="/icon.svg" alt="" className="h-10 w-10 shrink-0 rounded-field ring-1 ring-beige/30" />
          <div className="min-w-0">
            <div className="line-clamp-2 text-lg font-bold leading-snug break-words text-white">{/* two lines, never "Paddy 3 · nor…" */}{device?.name ?? 'Soil monitor'}</div>
            <div className="truncate text-sm text-band-ink">{device?.location_name ?? deviceId}</div>
          </div>
        </div>
        {devices.length > 1 && (
          <select aria-label="Device" className="min-h-12 shrink-0 rounded-field bg-white/12 px-4 text-base font-semibold text-white" value={deviceId}
            onChange={(e) => setDeviceId(e.target.value)}>
            {devices.map((d) => <option key={d.device_id} value={d.device_id} className="text-deep">{d.name ?? d.device_id}</option>)}
          </select>
        )}
      </header>
      {/* While technician mode is on, say so on every screen except the setup flows (they need the room; Close leads back here) and offer the lock, so it is not left open on a farmer's phone.
          A full-width strip under the header, so the paddy name above is never cut short. */}
      {tech && !inWizard && (
        <div className="relative z-10 mx-4 mb-3 flex flex-wrap items-center justify-between gap-x-3 rounded-field border border-white/30 py-1 pr-1 pl-3 text-white">
          <span className="flex items-center gap-2 text-base font-semibold"><Icon name="sliders" size={18} /> Technician</span>
          <button type="button" onClick={() => setTechMode(false)}
            className="inline-flex min-h-11 items-center rounded-tag bg-white px-4 text-base font-bold text-band-top transition-[scale] duration-[160ms] ease-out active:scale-[0.97]">
            Lock
          </button>
        </div>
      )}
      {error && (
        <div className="relative px-4 pb-2">
          <ErrorBanner raw={error} lead="Could not load devices" onRetry={() => window.location.reload()} />
        </div>
      )}
      {noDevices && sureEmpty && (
        <div className="relative px-4 pb-2">
          <StateBanner kind="nodata" title="No device on this account" action={{ label: 'Check account', to: '/settings' }} />
        </div>
      )}
      <main className={`relative flex-1 space-y-4 px-4 pt-1 ${inWizard ? 'pb-6' : 'pb-32'}`}>{/* key: a paddy switch remounts the screen, so drafts and wizards never carry over to another paddy */}<Fragment key={deviceId}><Outlet /></Fragment></main>
      {/* Four tabs (Calibrate lives in the technician tools), so labels meet the 15px floor.
          Flush bottom bar: one tone step and a line above, no float. Active tab = pale forest tint + deep ink. */}
      {!inWizard && <nav aria-label="Main" className="glass-bar fixed inset-x-0 bottom-0 z-20"
        style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))' }}>
        <div className="mx-auto max-w-xl px-2 pt-5">
        <div className="relative grid grid-cols-4 gap-0.5">
          {/* A short forest bar under the active tab slides to the one tapped, and its icon lifts with a small spring. */}
          {tabAt >= 0 && <span aria-hidden="true"
            className="absolute inset-y-0 left-0 w-[calc((100%-0.375rem)/4)] [translate:var(--at)_0] transition-[translate] duration-[280ms] ease-(--ease-drawer)"
            style={{ '--at': `calc(${tabAt} * (100% + 0.125rem))` } as CSSProperties}>
            <span className="absolute bottom-0.5 left-1/2 h-1 w-6 -translate-x-1/2 rounded-full bg-forest" />
          </span>}
          {tabs.map((tab) => (
            <NavLink key={tab.to} to={tab.to} end={tab.to === '/'}
              className={({ isActive }) =>
                `relative flex min-h-16 flex-col items-center justify-center gap-1 rounded-field text-[length:min(var(--text-xs),4.9vw)] leading-tight font-semibold transition-[background-color,color,scale] duration-[160ms] ease-out active:scale-[0.96] ${isActive ? 'text-deep' : 'text-ink2 hover:text-deep'}`}>
              {({ isActive }) => (
                <>
                  <span className={`relative transition-[translate,scale] duration-300 ease-(--ease-spring) ${isActive ? '-translate-y-0.5 scale-[1.14]' : ''}`}>
                    <Icon name={tab.icon} size={26} className={`transition-colors duration-200 ${isActive ? 'text-forest' : ''}`} />
                    {tab.to === '/crop' && adviceCount > 0 && (
                      <span aria-hidden="true" className={`absolute -top-2 left-[calc(100%-0.25rem)] flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-xs leading-none font-bold text-card ring-2 ring-card transition-[opacity,scale] duration-200 ease-out starting:scale-50 starting:opacity-0 ${adviceUrgent ? 'bg-alert' : 'bg-acid'}`}>{adviceCount}</span>
                    )}
                  </span>
                  {t(tab.label)}{tab.to === '/crop' && adviceCount > 0 && <span className="sr-only">, {t('tab.adviceDue', { n: adviceCount })}</span>}
                </>
              )}
            </NavLink>
          ))}
        </div>
        </div>
      </nav>}
    </div>
    </>
  )
}
