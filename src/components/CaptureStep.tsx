import type { ReactNode } from 'react'
import { ActionBar, Details, LiveValue, NextReadingBadge, StatusBadge } from './ui'

/** One wizard step: one instruction, the live value, one button. Shared by Calibrate and Moisture setup.
 *  Capture waits for a steady reading; a reading can still be typed in under Details. */
export function CaptureStep({ instruction, live, sampleKey, steady, captured, problem, warning, keep, onCapture, onRetake, onNext, onBack, lastIso, uploadSec, now, details }: {
  instruction: ReactNode
  live: string | null; sampleKey: string | number; steady: boolean
  captured: string | null        // set once captured or typed: shown in place of the live value
  problem?: string               // blocks Next
  warning?: string               // shown, but does not block
  keep?: { label: string; onClick: () => void }   // go on with the value the device already has
  onCapture: () => void; onRetake: () => void; onNext: () => void; onBack?: () => void
  lastIso: string | null | undefined; uploadSec: number; now: number
  details: ReactNode
}) {
  const has = captured !== null
  return (
    <>
      <section className="card">
        <h2 className="text-xl font-bold leading-snug text-balance">{instruction}</h2>
        <p className="sr-only" aria-live="polite">{has ? `Captured ${captured}` : live === null ? '' : `Reading ${live}, ${steady ? 'stable' : 'settling'}`}</p>
        <div className="flex flex-col items-center gap-3 py-5">
          <LiveValue value={has ? captured : live} sampleKey={has ? 'captured' : sampleKey} />
          {has ? <StatusBadge status={problem ? 'error' : warning ? 'dry' : 'preferred'}>{problem ?? warning ?? 'Captured'}</StatusBadge>
            : live === null ? <NextReadingBadge lastIso={lastIso} uploadSec={uploadSec} now={now} />
              : <StatusBadge status={steady ? 'preferred' : 'settling'}>{steady ? 'Stable' : 'Settling'}</StatusBadge>}
          {has ? <button type="button" className="tap-link text-forest" onClick={onRetake}>Retake</button>
            : keep && <button type="button" className="tap-link text-forest" onClick={keep.onClick}>{keep.label}</button>}
        </div>
        <Details label="Help with this step">{details}</Details>
      </section>
      <ActionBar>
        {onBack && <button type="button" className="btn-ghost" onClick={onBack}>Back</button>}
        {has
          ? <button type="button" className="btn-primary flex-1" disabled={!!problem} onClick={onNext}>Next</button>
          : <button type="button" className="btn-primary flex-1" disabled={!steady} onClick={onCapture}>{steady ? 'Capture' : 'Wait for Stable'}</button>}
      </ActionBar>
    </>
  )
}
