import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from './supabase'
import type { CalibrationRow, CropInput, LatestReading } from './types'

/** The device currently asked for, so an answer that arrives after a paddy switch is dropped. */
function useCurrentId(deviceId: string) {
  const ref = useRef(deviceId)
  useEffect(() => { ref.current = deviceId }, [deviceId])
  return ref
}

/** Re-render every `ms` (for "x seconds ago" labels). */
export function useNow(ms = 5000) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t) }, [ms])
  return now
}

/**
 * Latest reading for a device. Polls every `pollMs` and also listens on
 * Supabase Realtime (works only if `readings` is added to the
 * supabase_realtime publication; polling covers it otherwise).
 */
export function useLatestReading(deviceId: string, pollMs = 15000, realtime = true) {
  const [reading, setReading] = useState<LatestReading | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loadedFor, setLoadedFor] = useState<string | null>(null)
  const alive = useRef(true)
  const currentId = useCurrentId(deviceId)

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from('latest_readings').select('*').eq('device_id', deviceId).maybeSingle()
    if (!alive.current || currentId.current !== deviceId) return
    setLoadedFor(deviceId)
    if (error) { setError(error.message); return }
    setError(null)
    setReading(data as LatestReading | null)
  }, [deviceId, currentId])

  useEffect(() => {
    alive.current = true
    load()
    const t = setInterval(load, pollMs)
    const onVis = () => { if (document.visibilityState === 'visible') load() }
    document.addEventListener('visibilitychange', onVis)
    const ch = realtime ? supabase
      .channel(`readings-${deviceId}`)
      .on('postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'readings', filter: `device_id=eq.${deviceId}` },
        () => load())
      .subscribe() : null
    return () => {
      alive.current = false
      clearInterval(t)
      document.removeEventListener('visibilitychange', onVis)
      if (ch) supabase.removeChannel(ch)
    }
  }, [deviceId, pollMs, load, realtime])

  const mine = loadedFor === deviceId
  return { reading: mine && reading?.device_id === deviceId ? reading : null, error: mine ? error : null, loading: !mine, reload: load }
}

export function useCalibration(deviceId: string) {
  const [cal, setCal] = useState<{ for: string; row: CalibrationRow | null } | null>(null)
  const currentId = useCurrentId(deviceId)
  const load = useCallback(async () => {
    const { data } = await supabase.from('calibration_current').select('*').eq('device_id', deviceId).maybeSingle()
    if (currentId.current !== deviceId) return
    setCal({ for: deviceId, row: data as CalibrationRow | null })
  }, [deviceId, currentId])
  useEffect(() => { load() }, [load])
  return { cal: cal?.for === deviceId ? cal.row : null, reload: load }
}

export function useCropStatus(deviceId: string) {
  const [crop, setCrop] = useState<CropInput | null>(null)
  const [loadedFor, setLoadedFor] = useState<string | null>(null)
  const currentId = useCurrentId(deviceId)
  const load = useCallback(async () => {
    const { data } = await supabase.from('crop_status').select('*').eq('device_id', deviceId).maybeSingle()
    if (currentId.current !== deviceId) return
    setCrop(data as CropInput | null)
    setLoadedFor(deviceId)
  }, [deviceId, currentId])
  useEffect(() => { load() }, [load])
  // Until this paddy's answer is in, say "loading", never "no crop yet" or the other paddy's crop.
  const mine = loadedFor === deviceId
  return { crop: mine && crop?.device_id === deviceId ? crop : null, loading: !mine, reload: load }
}
