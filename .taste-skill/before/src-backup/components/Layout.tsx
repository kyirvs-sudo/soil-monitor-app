import { NavLink, Outlet } from 'react-router-dom'
import { useDevice } from '../lib/device'
import { Icon, type IconName } from './icons'
import { StateBanner } from './ui'

const tabs: { to: string; label: string; icon: IconName }[] = [
  { to: '/', label: 'Home', icon: 'home' },
  { to: '/history', label: 'History', icon: 'chart' },
  { to: '/crop', label: 'Advice', icon: 'leaf' },
  { to: '/calibrate', label: 'Calibrate', icon: 'flask' },
  { to: '/settings', label: 'Settings', icon: 'sliders' },
]

export default function Layout() {
  const { devices, deviceId, setDeviceId, device, error } = useDevice()
  return (
    <div className="relative mx-auto flex min-h-dvh max-w-xl flex-col">
      <div aria-hidden="true" className="top-glow pointer-events-none absolute inset-x-0 top-0 h-[440px]" />
      <header className="relative z-10 flex items-center justify-between gap-3 px-4 pb-2 text-white"
        style={{ paddingTop: 'max(0.875rem, env(safe-area-inset-top))' }}>
        <div className="min-w-0">
          <div className="truncate text-lg font-semibold leading-snug">{device?.name ?? 'Soil monitor'}</div>
          <div className="truncate text-sm text-forest-100">{device?.location_name ?? deviceId}</div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {devices.length > 1 && (
            <select aria-label="Device" className="min-h-11 rounded-full bg-white/12 px-3 text-sm font-semibold text-white" value={deviceId}
              onChange={(e) => setDeviceId(e.target.value)}>
              {devices.map((d) => <option key={d.device_id} value={d.device_id} className="text-deep">{d.device_id}</option>)}
            </select>
          )}
        </div>
      </header>
      {error && (
        <div className="relative px-4 pt-4">
          <StateBanner kind="error" title="Could not load devices">{error}</StateBanner>
        </div>
      )}
      {!error && devices.length === 0 && (
        <div className="relative px-4 pt-4">
          <StateBanner kind="nodata" title="No devices on this account">
            Sign in with the account that registered node-01.
          </StateBanner>
        </div>
      )}
      <main className="relative flex-1 space-y-4 px-4 pt-3 pb-36"><Outlet /></main>
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-20 px-3"
        style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
        <div className="mx-auto grid max-w-xl grid-cols-5 gap-1 rounded-[28px] bg-card p-1.5 shadow-[0_12px_32px_-10px_rgba(31,61,39,0.35),0_2px_6px_-2px_rgba(31,61,39,0.12)]">
          {tabs.map((t) => (
            <NavLink key={t.to} to={t.to} end={t.to === '/'}
              className={({ isActive }) =>
                `relative flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-[22px] text-xs font-semibold transition-colors duration-200 ${isActive ? 'bg-deep text-white' : 'text-ink2'}`}>
              {({ isActive }) => (
                <>
                  <Icon name={t.icon} size={24} />
                  {t.label}
                  {isActive && <span aria-hidden="true" className="absolute top-1.5 right-3 h-1.5 w-1.5 rounded-full bg-lavender" />}
                </>
              )}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  )
}
