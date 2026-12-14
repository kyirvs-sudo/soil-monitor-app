import { useEffect, useState } from 'react'
import { en, type MessageKey } from '../locales/en'

// Languages the app can show. Add a translated copy of src/locales/en.ts here (see the note in that file).
// Missing keys fall back to English, so a partial translation still works.
export const LANGS: Record<string, { name: string; dict: Partial<Record<MessageKey, string>> }> = {
  en: { name: 'English', dict: en },
}

const KEY = 'lang'
const EVT = 'lang-change'
const current = () => { try { const l = localStorage.getItem(KEY); return l && LANGS[l] ? l : 'en' } catch { return 'en' } }

export function setLang(code: string) {
  try { localStorage.setItem(KEY, code) } catch { /* private mode: language just isn't remembered */ }
  document.documentElement.lang = code
  window.dispatchEvent(new Event(EVT))
}

/** Translate outside React (e.g. lib/rules.ts). Falls back to English, then to the key itself. */
export function tr(key: MessageKey | string, vars?: Record<string, string | number>) {
  const dict = LANGS[current()]?.dict as Record<string, string | undefined>
  let s: string = dict?.[key] ?? (en as Record<string, string>)[key] ?? key
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v))
  return s
}

/** t('home.updated', { ago: '5 min ago' }) in the chosen language, English when a key is not translated. */
export function useT() {
  const [lang, setL] = useState(current)
  useEffect(() => {
    const f = () => setL(current())
    window.addEventListener(EVT, f)
    return () => window.removeEventListener(EVT, f)
  }, [])
  return (key: MessageKey, vars?: Record<string, string | number>) => {
    let s: string = LANGS[lang]?.dict[key] ?? en[key]
    if (vars) for (const [k, v] of Object.entries(vars)) s = s.replace(`{${k}}`, String(v))
    return s
  }
}

/** Language picker; renders nothing until a second language is registered. */
export function useLangChoice() {
  const [lang, setL] = useState(current)
  useEffect(() => {
    const f = () => setL(current())
    window.addEventListener(EVT, f)
    return () => window.removeEventListener(EVT, f)
  }, [])
  return { lang, langs: Object.entries(LANGS).map(([code, l]) => ({ code, name: l.name })), set: setLang }
}

/** Optional contact shown in Help and on Login (VITE_SUPPORT_CONTACT, e.g. a name and phone number). */
export const SUPPORT_CONTACT = ((import.meta.env.VITE_SUPPORT_CONTACT as string | undefined) ?? '').trim()

// Screen readers pick their voice from <html lang>: keep it on the chosen language from the start.
if (typeof document !== 'undefined') document.documentElement.lang = current()
