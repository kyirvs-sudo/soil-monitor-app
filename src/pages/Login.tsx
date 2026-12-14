import { useRef, useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { Icon } from '../components/icons'
import { Alert, Details, FieldError } from '../components/ui'
import { LanguageSelect } from '../components/LanguageSelect'
import { tr, useT } from '../lib/i18n'
import { CallTechnician } from '../components/Contact'

// Where the monitor is installed, shown under the product name. Set VITE_FIELD_LOCATION in .env for another site.
const FIELD_LOCATION = (import.meta.env.VITE_FIELD_LOCATION as string) || 'Brgy Malamote, Kabacan, Cotabato'

/** Supabase's sign-in errors in plain words, each with what to do next. `raw` is kept only when the cause is not known. */
function plainError(message: string): { text: string; raw?: string } {
  const m = message.toLowerCase()
  if (m.includes('invalid login credentials')) return { text: tr('login.err.wrong') }
  if (m.includes('email not confirmed')) return { text: tr('login.err.unconfirmed') }
  // "Load failed" is what iPhones say for no connection; Chrome says "Failed to fetch".
  if (m.includes('failed to fetch') || m.includes('load failed') || m.includes('network') || m.includes('timeout')) return { text: tr('login.err.offline') }
  if (m.includes('rate limit') || m.includes('too many')) return { text: tr('login.err.tooMany') }
  return { text: tr('login.err.other'), raw: message }
}

export default function Login() {
  const t = useT()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<{ text: string; raw?: string } | null>(null)
  const [missing, setMissing] = useState<{ email?: string; pw?: string }>({})
  const [busy, setBusy] = useState(false)
  const [showPw, setShowPw] = useState(false)
  const emailRef = useRef<HTMLInputElement>(null), pwRef = useRef<HTMLInputElement>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    const address = email.trim()
    const gaps = {
      email: !address ? t('login.needEmail') : !/^\S+@\S+$/.test(address) ? t('login.badEmail') : undefined,
      pw: password ? undefined : t('login.needPassword'),
    }
    setMissing(gaps); setError(null)
    if (gaps.email || gaps.pw) { (gaps.email ? emailRef : pwRef).current?.focus(); return }
    setBusy(true)
    try {
      const { error } = await supabase.auth.signInWithPassword({ email: address, password })
      if (error) setError(plainError(error.message))
    } catch (e) {
      setError(plainError((e as Error).message))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="relative min-h-dvh">
      <div aria-hidden="true" className="top-glow pointer-events-none absolute inset-x-0 top-0 h-[520px]" />
      {/* Starts at the top, like every other screen: centred, it would jump when the keyboard opens. */}
      <main className="relative mx-auto max-w-md px-4 pb-8" style={{ paddingTop: 'max(2.5rem, calc(env(safe-area-inset-top) + 1.25rem))' }}>
        <img src="/icon.svg" alt="" className="h-16 w-16 rounded-btn ring-1 ring-beige/30" />
        <h1 className="mt-4 text-2xl font-bold tracking-[-0.02em] text-white">Rice Soil Monitor</h1>
        <p className="mt-1 text-base text-band-ink">{FIELD_LOCATION}</p>

        <form onSubmit={submit} noValidate className="card mt-6 space-y-5">
          <div>
            <label className="label" htmlFor="email">{t('login.email')}</label>
            <input ref={emailRef} id="email" className={`input ${missing.email ? 'border-alert' : ''}`} type="email" autoComplete="username" enterKeyHint="next"
              aria-invalid={missing.email ? true : undefined} aria-describedby={missing.email ? 'email-err' : undefined}
              value={email} onChange={(e) => { setEmail(e.target.value); setMissing((m) => ({ ...m, email: undefined })) }} />
            {missing.email && <FieldError id="email-err">{missing.email}</FieldError>}
          </div>
          <div>
            <label className="label" htmlFor="pw">{t('login.password')}</label>
            <div className="relative">
              <input ref={pwRef} id="pw" className={`input pr-16 ${missing.pw ? 'border-alert' : ''}`} type={showPw ? 'text' : 'password'} autoComplete="current-password" enterKeyHint="go"
                autoCapitalize="none" autoCorrect="off" spellCheck={false}
                aria-invalid={missing.pw ? true : undefined} aria-describedby={missing.pw ? 'pw-err' : undefined}
                value={password} onChange={(e) => { setPassword(e.target.value); setMissing((m) => ({ ...m, pw: undefined })) }} />
              <button type="button" onClick={() => setShowPw((v) => !v)} aria-pressed={showPw} aria-label={t('login.showPassword')}
                className="absolute top-1/2 right-1 flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-field text-ink2 transition-colors duration-[160ms] ease-out hover:bg-forest-50 hover:text-deep active:bg-forest-100">
                <Icon name={showPw ? 'eye-off' : 'eye'} size={22} />
              </button>
            </div>
            {missing.pw && <FieldError id="pw-err">{missing.pw}</FieldError>}
          </div>
          {error && <Alert tone="error"><p className="font-semibold">{error.text}</p>{error.raw && <Details><p className="break-words">{error.raw}</p></Details>}</Alert>}
          {/* Stays green while it works: a greyed button looks like the tap did nothing. */}
          <button className="btn-primary w-full" aria-disabled={busy}>{busy ? t('login.signingIn') : t('login.signIn')}</button>
          <div className="-mb-1 border-t border-line pt-4 text-base text-ink2">
            <p>{t('login.forgot')}</p>
            <div className="mt-3 empty:hidden"><CallTechnician compact /></div>
          </div>
          <LanguageSelect />
        </form>
      </main>
    </div>
  )
}
