import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from './supabase'
import type { CalibrationRow, CropInput, LatestReading } from './types'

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
  const [loading, setLoading] = useState(true)
  const alive = useRef(true)

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from('latest_readings').select('*').eq('device_id', deviceId).maybeSingle()
    if (!alive.current) return
    setLoading(false)
    if (error) { setError(error.message); return }
    setError(null)
    setReading(data as LatestReading | null)
  }, [deviceId])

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

  return { reading, error, loading, reload: load }
}

export function useCalibration(deviceId: string) {
  const [cal, setCal] = useState<CalibrationRow | null>(null)
  const load = useCallback(async () => {
    const { data } = await supabase.from('calibration_current').select('*').eq('device_id', deviceId).maybeSingle()
    setCal(data as CalibrationRow | null)
  }, [deviceId])
  useEffect(() => { load() }, [load])
  return { cal, reload: load }
}

export function useCropStatus(deviceId: string) {
  const [crop, setCrop] = useState<CropInput | null>(null)
  const [loading, setLoading] = useState(true)
  const load = useCallback(async () => {
    const { data } = await supabase.from('crop_status').select('*').eq('device_id', deviceId).maybeSingle()
    setCrop(data as CropInput | null)
    setLoading(false)
  }, [deviceId])
  useEffect(() => { load() }, [load])
  return { crop, loading, reload: load }
}
