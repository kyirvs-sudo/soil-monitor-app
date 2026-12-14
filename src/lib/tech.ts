import { useEffect, useState } from 'react'

// GUESS: technician unlock is a convenience gate for the UI, not security.
// The database still only lets the device owner write (RLS). Set the PIN in .env (VITE_TECH_PIN).
// No PIN set = technician tools stay off: there is no shared default PIN in the bundle.
const PIN = ((import.meta.env.VITE_TECH_PIN as string | undefined) ?? '').trim()
export const techPinSet = PIN.length > 0
const KEY = 'techMode'
const EVT = 'techmode-change'

export const checkTechPin = (pin: string) => techPinSet && pin.trim() === PIN

// An installed app can keep one "tab" open for days: lock after 30 minutes without technician activity.
const IDLE_MS = 30 * 60 * 1000
const lastActive = () => Number(sessionStorage.getItem(KEY) || 0)
const isOn = () => techPinSet && lastActive() > 0 && Date.now() - lastActive() < IDLE_MS

export function setTechMode(on: boolean) {
  if (on) sessionStorage.setItem(KEY, String(Date.now())); else sessionStorage.removeItem(KEY)
  window.dispatchEvent(new Event(EVT))
}

/** Any tap while unlocked keeps technician mode alive; a tap after the idle limit locks it right away. */
export function touchTechMode() {
  if (isOn()) sessionStorage.setItem(KEY, String(Date.now()))
  else if (sessionStorage.getItem(KEY)) setTechMode(false)
}

/** Technician mode: until locked, the tab closes, or 30 minutes pass without use. */
export function useTechMode(): boolean {
  const [on, setOn] = useState(isOn)
  useEffect(() => {
    const f = () => setOn(isOn())
    window.addEventListener(EVT, f)
    const expire = () => { if (!isOn() && sessionStorage.getItem(KEY)) setTechMode(false); f() }
    // Checked when the app comes back to the screen (the usual case after a long idle) and every 15 s while open.
    document.addEventListener('visibilitychange', expire)
    const t = setInterval(expire, 15000)
    return () => { window.removeEventListener(EVT, f); document.removeEventListener('visibilitychange', expire); clearInterval(t) }
  }, [])
  return on
}
