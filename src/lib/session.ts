import { useEffect, useState } from 'react'

// Wizard progress kept for this browser tab, so switching tabs mid-calibration does not lose the steps done.
// sessionStorage: cleared when the tab closes, never shared between devices or people.

export function readSession<T>(key: string): T | null {
  try {
    const raw = sessionStorage.getItem(key)
    return raw === null ? null : (JSON.parse(raw) as T)
  } catch { return null }
}

export function clearSession(key: string) {
  sessionStorage.removeItem(key)
}

/** Like useState, but the value is restored from (and written to) sessionStorage under `key`. */
export function useSessionState<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => readSession<T>(key) ?? initial)
  useEffect(() => {
    try { sessionStorage.setItem(key, JSON.stringify(value)) } catch { /* storage full or blocked: progress just isn't kept */ }
  }, [key, value])
  return [value, setValue] as const
}
