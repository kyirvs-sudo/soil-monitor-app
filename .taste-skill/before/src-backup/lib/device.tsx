import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { DEFAULT_DEVICE_ID, supabase } from './supabase'
import type { Device } from './types'

interface DeviceCtx {
  devices: Device[]
  device: Device | null
  deviceId: string
  setDeviceId: (id: string) => void
  error: string | null
  reload: () => void
}
const Ctx = createContext<DeviceCtx>(null as unknown as DeviceCtx)

export function DeviceProvider({ children }: { children: ReactNode }) {
  const [devices, setDevices] = useState<Device[]>([])
  const [deviceId, setDeviceIdState] = useState(localStorage.getItem('deviceId') || DEFAULT_DEVICE_ID)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async () => {
    const { data, error } = await supabase.from('devices').select('*').order('device_id')
    if (error) { setError(error.message); return }
    setError(null)
    setDevices(data as Device[])
    if (data.length && !data.some((d) => d.device_id === deviceId)) setDeviceIdState(data[0].device_id)
  }, [deviceId])

  useEffect(() => { reload() }, [reload])

  const setDeviceId = (id: string) => { localStorage.setItem('deviceId', id); setDeviceIdState(id) }
  const device = devices.find((d) => d.device_id === deviceId) ?? null
  return <Ctx.Provider value={{ devices, device, deviceId, setDeviceId, error, reload }}>{children}</Ctx.Provider>
}

export const useDevice = () => useContext(Ctx)
