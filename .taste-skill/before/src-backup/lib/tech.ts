import { useEffect, useState } from 'react'

// GUESS: technician unlock is a convenience gate for the UI, not security.
// The database still only lets the device owner write (RLS). Change the PIN in .env.
const PIN = (import.meta.env.VITE_TECH_PIN as string) || '1234'
const KEY = 'techMode'
const EVT = 'techmode-change'

export const checkTechPin = (pin: string) => pin.trim() === PIN

export function setTechMode(on: boolean) {
  if (on) sessionStorage.setItem(KEY, '1'); else sessionStorage.removeItem(KEY)
  window.dispatchEvent(new Event(EVT))
}

/** Technician mode lasts until the browser tab is closed (sessionStorage). */
export function useTechMode(): boolean {
  const [on, setOn] = useState(() => sessionStorage.getItem(KEY) === '1')
  useEffect(() => {
    const f = () => setOn(sessionStorage.getItem(KEY) === '1')
    window.addEventListener(EVT, f)
    return () => window.removeEventListener(EVT, f)
  }, [])
  return on
}
