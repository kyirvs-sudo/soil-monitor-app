import type { ReactNode } from 'react'
import { useDevice } from '../lib/device'
import { useCalibration, useLatestReading, useNow } from '../lib/hooks'
import { classifyPh, moistClassInfo } from '../lib/classify'
import { fmtAgo, fmtDateTime, num, rssiQuality } from '../lib/format'
import type { MoistClass, PhClass } from '../lib/types'
import { Icon } from '../components/icons'
import { Loading, Row, StateBanner, StatusBadge, type Status } from '../components/ui'

// Plain-language pH labels for the Home screen (presentation only; thresholds live in lib/classify + device).
const phPlain: Record<PhClass, { status: Status; badge: string; label: string; hint: string }> = {
  ACIDIC: { status: 'acidic', badge: 'Acidic', label: 'Medyo maasim · Slightly acidic', hint: 'Possible soil acidity. Check with a soil test.' },
  PREFERRED: { status: 'preferred', badge: 'Preferred', label: 'Good for rice', hint: 'Within the PhilRice preferred range (5.5–6.5).' },
  NEEDS_ASSESSMENT: { status: 'assess', badge: 'Needs assessment', label: 'Above the preferred range', hint: 'Above 6.5. Further assessment is needed.' },
  INVALID: { status: 'neutral', badge: 'No reading', label: 'No valid pH reading', hint: 'Check the banner above for what to do.' },
}

const moistStatusPlain: Record<string, string> = {
  SATURATED_WET: 'Probe is in water, so it reads 100%.',
  RAW_SATURATED: 'Sensor reading is out of range. Check the cable.',
  NOISY: 'Reading is jumping around. Push the probe firmly into the soil.',
}

const moistPlain: Record<MoistClass, { status: Status; hint: string }> = {
  DRY: { status: 'dry', hint: 'Below the dry threshold. Check field water.' },
  NORMAL: { status: 'preferred', hint: 'Within the normal range.' },
  WET: { status: 'wet', hint: 'Above the wet threshold. Check the field.' },
  UNCLASSIFIED: { status: 'neutral', hint: 'Moisture levels not set up yet.' },
  INVALID: { status: 'error', hint: 'No valid moisture reading.' },
}

/** Semicircle gauge, pH 3–9, with the PhilRice preferred band (5.5–6.5) highlighted. */
function PhGauge({ value, display }: { value: number | null; display: string }) {
  const cx = 150, cy = 150, R = 118, MIN = 3, MAX = 9
  const pt = (v: number) => {
    const t = Math.min(1, Math.max(0, (v - MIN) / (MAX - MIN)))
    const a = Math.PI * (1 - t)
    return [cx + R * Math.cos(a), cy - R * Math.sin(a)] as const
  }
  const arc = (from: number, to: number) => { const [x1, y1] = pt(from); const [x2, y2] = pt(to); return `M${x1} ${y1} A${R} ${R} 0 0 1 ${x2} ${y2}` }
  const marker = value === null ? null : pt(value)
  return (
    <div className="relative mx-auto mt-2 w-full max-w-[320px]">
      <svg viewBox="0 0 300 168" className="w-full" role="img"
        aria-label={value === null ? 'No valid pH reading' : `pH ${display} on a scale of 3 to 9. Preferred range 5.5 to 6.5.`}>
        <path d={arc(MIN, MAX)} stroke="rgba(243,235,221,0.22)" strokeWidth="20" strokeLinecap="round" fill="none" />
        <path d={arc(5.5, 6.5)} stroke="#B9A6F5" strokeWidth="20" fill="none" />
        {[3, 4, 5, 6, 7, 8, 9].map((v) => {
          const t = (v - MIN) / (MAX - MIN), a = Math.PI * (1 - t)
          const x1 = cx + (R - 16) * Math.cos(a), y1 = cy - (R - 16) * Math.sin(a)
          const x2 = cx + (R - 22) * Math.cos(a), y2 = cy - (R - 22) * Math.sin(a)
          return <line key={v} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#F3EBDD" strokeOpacity="0.55" strokeWidth="2" strokeLinecap="round" />
        })}
        {marker && <circle cx={marker[0]} cy={marker[1]} r="13" fill="#B9A6F5" stroke="#F3EBDD" strokeWidth="4" />}
        <text x={cx - R} y={cy + 18} textAnchor="middle" fontSize="13" fontWeight="600" fill="#F3EBDD">3</text>
        <text x={cx + R} y={cy + 18} textAnchor="middle" fontSize="13" fontWeight="600" fill="#F3EBDD">9</text>
      </svg>
      <div className="absolute inset-x-0 bottom-[6%] flex justify-center">
        <span className={`text-hero font-bold tracking-[-0.03em] tabular-nums ${value === null ? 'opacity-40' : ''}`}>{display}</span>
      </div>
    </div>
  )
}

function BarRow({ icon, label, value, unit, fill, badge, hint }: {
  icon: 'droplet'; label: string; value: number | null; unit: string; fill: string; badge?: ReactNode; hint?: string
}) {
  const pct = value === null ? 0 : Math.min(100, Math.max(0, value))
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2 text-base text-ink2"><Icon name={icon} size={20} /> {label}</span>
        <span className="text-xl font-bold tabular-nums">{value === null ? '—' : <>{value.toFixed(0)}<span className="ml-0.5 text-base font-semibold text-ink2">{unit}</span></>}</span>
      </div>
      <div className="h-3 overflow-hidden rounded-full bg-muted" role="meter" aria-label={label}
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={value ?? undefined}>
        <div className={`h-full rounded-full ${fill} transition-[width] duration-500 ease-out`} style={{ width: `${pct}%` }} />
      </div>
      {(badge || hint) && (
        <div className="flex flex-wrap items-center gap-2">
          {badge}
          {hint && <span className="text-sm text-ink2">{hint}</span>}
        </div>
      )}
    </div>
  )
}

export default function Dashboard() {
  const { deviceId, device } = useDevice()
  const { reading: r, error, loading, reload } = useLatestReading(deviceId)
  const { cal } = useCalibration(deviceId)
  const now = useNow()

  if (loading) return <Loading>Loading latest reading…</Loading>
  if (error) return (
    <StateBanner kind="error" title="Could not load readings" action={{ label: 'Try again', onClick: reload }}>
      {error}
    </StateBanner>
  )
  if (!r) return (
    <StateBanner kind="nodata" title="No readings yet" action={{ label: 'Refresh', onClick: reload }}>
      {deviceId} has not sent any data. Turn it on, check the Wi-Fi, and wait for the first reading.
    </StateBanner>
  )

  const phCls = r.ph_class ?? classifyPh(r.ph_value)
  const ph = phPlain[phCls]
  const settling = r.ph_stable === false
  const mCls = r.moisture_class ?? 'INVALID'
  const moist = moistPlain[mCls]
  const online = r.is_online
  const lastSeen = r.last_seen ?? r.received_at

  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <p className="flex items-center gap-1.5 text-sm text-forest-100">
          <Icon name="clock" size={16} />
          <span title={fmtDateTime(lastSeen)}>Updated {fmtAgo(lastSeen, now)}</span>
        </p>
        {online ? <StatusBadge status="online">Online</StatusBadge> : <StatusBadge status="offline">Offline</StatusBadge>}
      </div>

      {!online && (
        <StateBanner kind="offline" title="Device offline" action={{ label: 'Check again', onClick: reload }}>
          No reading in the last 10 minutes (last one {fmtAgo(lastSeen, now)}). Check the power and Wi-Fi at the field box.
        </StateBanner>
      )}
      {r.ph_status && r.ph_status !== 'OK' && (
        <StateBanner kind="error" title="pH sensor not responding">
          Check the probe cable at the device. The pH number is hidden until it works. <span className="text-ink2">({r.ph_status})</span>
        </StateBanner>
      )}
      {r.cal_expired && (
        <StateBanner kind="calExpired" title={r.ph_cal_status === 'NONE' ? 'pH sensor not calibrated' : 'pH calibration expired'}
          action={{ label: 'Calibrate now', to: '/calibrate' }}>
          The pH number may be wrong. Calibrate the probe with pH 4.00 and 6.86 (or 7.00) buffers.
        </StateBanner>
      )}
      {r.ph_probe_in_air && (
        <StateBanner kind="warn" title="Probe may be out of the soil">
          The pH probe may be in the air. Push it back into wet soil and wait for a new reading.
        </StateBanner>
      )}

      {/* Soil pH: deep forest hero card, beige text (6.5:1+), lavender band + needle */}
      <section aria-labelledby="ph-title"
        className="rounded-3xl bg-gradient-to-br from-forest to-deep p-5 pb-6 text-beige shadow-[0_22px_44px_-16px_rgba(31,61,39,0.65),0_4px_10px_-4px_rgba(20,40,26,0.30)]">
        <div className="flex items-center justify-between gap-2">
          <h2 id="ph-title" className="flex items-center gap-1.5 text-base font-semibold">
            <Icon name="sparkle" size={18} className="text-lavender" />
            Soil pH
          </h2>
          <div className="flex flex-wrap justify-end gap-1.5">
            {settling && <StatusBadge status="settling">Settling</StatusBadge>}
            <StatusBadge status={ph.status}>{ph.badge}</StatusBadge>
          </div>
        </div>
        <PhGauge value={r.ph_value === null ? null : Number(r.ph_value)} display={num(r.ph_value, 1)} />
        <p className="flex items-center justify-center gap-1.5 text-sm font-semibold text-beige/85">
          <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-lavender" /> Preferred range 5.5–6.5
        </p>
        <p className="mt-4 text-center text-xl font-semibold">{ph.label}</p>
        <p className="mx-auto mt-1 max-w-[32ch] text-center text-base">{settling ? 'Still settling. Wait a few minutes before you act on this number.' : ph.hint}</p>
      </section>

      {/* Field conditions: horizontal bar list */}
      <section className="card space-y-4" aria-labelledby="field-title">
        <h2 id="field-title" className="text-lg font-semibold">Field conditions</h2>
        <BarRow icon="droplet" label="Soil moisture" value={r.moisture_pct === null ? null : Number(r.moisture_pct)} unit="%"
          fill="bg-forest" badge={<StatusBadge status={moist.status}>{mCls === 'UNCLASSIFIED' ? 'Not set up yet' : moistClassInfo[mCls].label}</StatusBadge>}
          hint={r.moisture_status && r.moisture_status !== 'OK' ? moistStatusPlain[r.moisture_status] : moist.hint} />
        {r.air_rh === null ? (
          <div className="flex min-h-12 items-center justify-between gap-3 border-t border-line pt-3">
            <span className="flex items-center gap-2 text-base text-ink2"><Icon name="droplet" size={20} /> Air humidity</span>
            <span className="text-base text-ink2">Not available</span>
          </div>
        ) : <BarRow icon="droplet" label="Air humidity" value={Number(r.air_rh)} unit="%" fill="bg-assess" />}
        <div className="flex min-h-12 items-center justify-between gap-3 border-t border-line pt-3">
          <span className="flex items-center gap-2 text-base text-ink2"><Icon name="thermometer" size={20} /> Air temperature</span>
          <span className="text-xl font-bold tabular-nums">{r.air_temp_c === null ? <span className="text-base font-normal text-ink2">Not available</span> : `${num(r.air_temp_c)} °C`}</span>
        </div>
      </section>

      <section className="card py-2" aria-label="Device details">
        <Row label="pH calibration">{cal ? `Valid until ${cal.expires_on}` : 'None logged'}</Row>
        <Row label="Wi-Fi signal">{rssiQuality(r.wifi_rssi)}</Row>
        <details className="group">
          <summary className="flex min-h-12 cursor-pointer items-center justify-between text-base font-semibold text-forest">
            Technical details
            <Icon name="chevron-down" size={20} className="transition-transform duration-200 group-open:rotate-180" />
          </summary>
          <div className="pb-2">
            <Row label="Uncalibrated sensor pH">{num(r.ph_sensor, 2)}</Row>
            <Row label="Calibrated on">{cal ? cal.cal_date : '—'}</Row>
            <Row label="Moisture raw ADC">{r.moisture_raw ?? '—'}</Row>
            <Row label="Wi-Fi strength">{r.wifi_rssi ?? '—'} dBm</Row>
            <Row label="Firmware">{r.fw_version ?? device?.fw_version ?? '—'}</Row>
            <Row label="Settings version">v{r.settings_version}</Row>
            <Row label="Reading">{fmtDateTime(r.ts)} · boot {r.boot_id} #{r.seq}</Row>
          </div>
        </details>
      </section>
    </>
  )
}
