import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'

export default function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true); setError(null)
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    setBusy(false)
    if (error) setError(error.message)
  }

  return (
    <div className="relative flex min-h-dvh items-center justify-center p-6">
      <div aria-hidden="true" className="top-glow pointer-events-none absolute inset-x-0 top-0 h-[60dvh]" />
      <form onSubmit={submit} className="card relative w-full max-w-sm space-y-5 p-6">
        <div className="text-center">
          <img src="/icon.svg" alt="" className="mx-auto mb-2 h-14 w-14" />
          <h1 className="text-2xl font-bold tracking-[-0.01em] text-deep">Rice Soil Monitor</h1>
          <p className="text-sm text-ink2">Brgy Malamote, Kabacan, Cotabato</p>
        </div>
        <div>
          <label className="label" htmlFor="email">Email</label>
          <input id="email" className="input" type="email" autoComplete="email" required
            value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="pw">Password</label>
          <input id="pw" className="input" type="password" autoComplete="current-password" required
            value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        {error && <p role="alert" className="text-sm font-semibold text-alert">{error}</p>}
        <button className="btn-primary w-full" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </div>
  )
}
