// Field (paddy) size per device, in hectares. Kept on this phone: the database has no column for it yet
// (adding one needs a Supabase migration). Used only to turn "bags per hectare" into "bags for this field".
const KEY = (deviceId: string) => `fieldHa:${deviceId}`

export function readFieldHa(deviceId: string | undefined | null): number | null {
  if (!deviceId) return null
  try {
    const v = Number(localStorage.getItem(KEY(deviceId)))
    return Number.isFinite(v) && v > 0 ? v : null
  } catch { return null }
}

export function writeFieldHa(deviceId: string, ha: number | null) {
  try {
    if (ha && ha > 0) localStorage.setItem(KEY(deviceId), String(ha)); else localStorage.removeItem(KEY(deviceId))
  } catch { /* private mode: not remembered */ }
}
