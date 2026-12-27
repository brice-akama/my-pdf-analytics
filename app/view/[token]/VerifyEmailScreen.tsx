// Save as: app/view/[token]/VerifyEmailScreen.tsx
'use client'
import { useState } from 'react'

export default function VerifyEmailScreen({ token, onVerified }: { token: string; onVerified: (email: string) => void }) {
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const call = async (action: 'send' | 'check') => {
    setBusy(true); setError('')
    try {
      const res = await fetch(`/api/view/${token}/verify-code`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, email, code }),
      })
      const data = await res.json()
      if (!res.ok) setError(data.error)
      else if (action === 'send') setSent(true)
      else onVerified(data.email)
    } catch { setError('Network error. Try again') }
    setBusy(false)
  }

  const input = 'w-full rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-violet-600'

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
      <form
        onSubmit={e => { e.preventDefault(); call(sent ? 'check' : 'send') }}
        className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-8 shadow-lg"
      >
        <h1 className="text-xl font-bold text-slate-900">Verify your email</h1>
        <p className="text-sm text-slate-500">
          {sent ? `Enter the 6-digit code sent to ${email}.` : 'We will email you a code to open this document.'}
        </p>
        {sent ? (
          <input className={input} inputMode="numeric" autoComplete="one-time-code" maxLength={6} required
            aria-label="Code" placeholder="123456" value={code} onChange={e => setCode(e.target.value)} />
        ) : (
          <input className={input} type="email" required aria-label="Email"
            placeholder="you@company.com" value={email} onChange={e => setEmail(e.target.value)} />
        )}
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button disabled={busy} className="w-full rounded-xl bg-violet-600 py-3 text-sm font-semibold text-white disabled:opacity-50">
          {busy ? 'Please wait…' : sent ? 'View document' : 'Send code'}
        </button>
        {sent && (
          <button type="button" className="w-full text-xs text-slate-500" onClick={() => { setSent(false); setCode(''); setError('') }}>
            Change email or send again
          </button>
        )}
      </form>
    </div>
  )
}