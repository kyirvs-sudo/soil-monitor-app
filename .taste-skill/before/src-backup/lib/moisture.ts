// Moisture helpers. Same formula as moisture_sensor.h moistRawToPct().

/** Sensor % (0-100) from raw ADC with a given dry/wet calibration. */
export function rawToPct(raw: number, rawDry: number, rawWet: number): number | null {
  if (!Number.isFinite(raw) || rawDry === rawWet) return null
  return Math.min(100, Math.max(0, ((rawDry - raw) * 100) / (rawDry - rawWet)))
}

/** Gravimetric water content, % of dry soil mass: (wet - dry) / dry x 100. */
export function gwc(wetG: number, dryG: number): number | null {
  if (!Number.isFinite(wetG) || !Number.isFinite(dryG) || dryG <= 0 || wetG < dryG) return null
  return ((wetG - dryG) / dryG) * 100
}

/** Least-squares line y = a*x + b, with R². Needs 2+ points with different x. */
export function fitLine(pts: { x: number; y: number }[]) {
  const n = pts.length
  if (n < 2) return null
  const mx = pts.reduce((s, p) => s + p.x, 0) / n
  const my = pts.reduce((s, p) => s + p.y, 0) / n
  const sxx = pts.reduce((s, p) => s + (p.x - mx) ** 2, 0)
  if (sxx === 0) return null
  const a = pts.reduce((s, p) => s + (p.x - mx) * (p.y - my), 0) / sxx
  const b = my - a * mx
  const ssTot = pts.reduce((s, p) => s + (p.y - my) ** 2, 0)
  const ssRes = pts.reduce((s, p) => s + (p.y - (a * p.x + b)) ** 2, 0)
  return { a, b, r2: ssTot === 0 ? 1 : 1 - ssRes / ssTot, n }
}
