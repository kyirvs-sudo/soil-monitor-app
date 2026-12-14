import { useEffect, useState, useSyncExternalStore } from 'react'

// Light / dark theme. "auto" follows the phone. The choice is kept on this phone only.
// index.html applies the stored choice before the first paint, so the page never flashes the wrong theme.
export type ThemePref = 'auto' | 'light' | 'dark'
const KEY = 'theme'
const media = typeof matchMedia !== 'undefined' ? matchMedia('(prefers-color-scheme: dark)') : null
const listeners = new Set<() => void>()

export function themePref(): ThemePref {
  try { const v = localStorage.getItem(KEY); return v === 'light' || v === 'dark' ? v : 'auto' } catch { return 'auto' }
}
function resolved(pref = themePref()): 'light' | 'dark' {
  return pref === 'auto' ? (media?.matches ? 'dark' : 'light') : pref
}
function apply() {
  const mode = resolved()
  document.documentElement.dataset.theme = mode
  // The browser bar matches the top of the green band.
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', mode === 'dark' ? '#0F2116' : '#1F3D27')
  listeners.forEach((l) => l())
}

export function setThemePref(p: ThemePref) {
  try { if (p === 'auto') localStorage.removeItem(KEY); else localStorage.setItem(KEY, p) } catch { /* private mode: still applies for this visit */ }
  apply()
}

export function initTheme() {
  apply()
  media?.addEventListener('change', () => { if (themePref() === 'auto') apply() })
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }

/** The theme in use right now ('light' | 'dark'); re-renders when it changes. */
export function useResolvedTheme() {
  return useSyncExternalStore(subscribe, () => resolved(), () => 'light' as const)
}

/** The stored choice, for the Settings control. */
export function useThemePref(): [ThemePref, (p: ThemePref) => void] {
  const [pref, setPref] = useState(themePref)
  useEffect(() => subscribe(() => setPref(themePref())), [])
  return [pref, setThemePref]
}

/** Token colours as literal values, for chart props (Recharts cannot read CSS variables). Re-read when the theme changes. */
export function useTokenColors<T extends string>(names: readonly T[]): Record<T, string> {
  const theme = useResolvedTheme()
  const [c, setC] = useState(() => read(names))
  useEffect(() => { setC(read(names)) }, [theme]) // eslint-disable-line react-hooks/exhaustive-deps
  return c
}
function read<T extends string>(names: readonly T[]): Record<T, string> {
  const css = getComputedStyle(document.documentElement)
  return Object.fromEntries(names.map((n) => [n, css.getPropertyValue(`--color-${n}`).trim()])) as Record<T, string>
}
