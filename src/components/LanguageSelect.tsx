import { useLangChoice, useT } from '../lib/i18n'

/** Shown only when the app has more than one language. */
export function LanguageSelect({ onBand = false }: { onBand?: boolean }) {
  const { lang, langs, set } = useLangChoice()
  const t = useT()
  if (langs.length < 2) return null
  return (
    <div>
      <label className={`label ${onBand ? 'text-white' : ''}`} htmlFor="lang">{t('settings.language')}</label>
      <select id="lang" className="input" value={lang} onChange={(e) => set(e.target.value)}>
        {langs.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
      </select>
    </div>
  )
}
