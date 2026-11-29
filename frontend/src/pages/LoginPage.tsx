import { useState } from 'react'
import { api, setAuthToken } from '../api/client'
import type { UserOut } from '../types/api'

export function LoginPage({
  onAuthenticated,
  initialError,
}: {
  onAuthenticated: (user: UserOut) => void
  initialError?: string | null
}) {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [fullName, setFullName] = useState('')
  const [roleTitle, setRoleTitle] = useState('Executive')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [rememberMe, setRememberMe] = useState(true)
  const [includeGmail, setIncludeGmail] = useState(true)
  const [loading, setLoading] = useState(false)
  const [oauthLoading, setOauthLoading] = useState(false)
  const [error, setError] = useState<string | null>(initialError ?? null)
  const [info, setInfo] = useState<string | null>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setInfo(null)

    if (!email.trim() || !password) {
      setError('Please enter your work email and password.')
      return
    }

    if (mode === 'register' && !fullName.trim()) {
      setError('Please enter your full name to create an account.')
      return
    }

    setLoading(true)
    try {
      const res =
        mode === 'login'
          ? await api.loginUser({
              email: email.trim(),
              password,
            })
          : await api.registerUser({
              email: email.trim(),
              full_name: fullName.trim(),
              role_title: roleTitle.trim() || 'Workspace Member',
              password,
            })

      setAuthToken(res.access_token)
      onAuthenticated(res.user)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Authentication failed. Please try again.'
      if (mode === 'register' && (msg.toLowerCase().includes('forbidden') || msg.includes('403') || msg.toLowerCase().includes('google'))) {
        setError('Email registration is disabled on this server. Please click "Continue with Google" below to verify and create your workspace.')
      } else {
        setError(msg)
      }
    } finally {
      setLoading(false)
    }
  }

  const handleGoogleContinue = async () => {
    setError(null)
    setInfo(null)
    setOauthLoading(true)
    try {
      const res = await api.getGoogleSsoLogin({
        redirectToFrontend: true,
        includeGmail,
        readOnly: false,
      })
      window.location.assign(res.auth_url)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start Google Sign-In.')
      setOauthLoading(false)
    }
  }

  const switchMode = (next: 'login' | 'register') => {
    setMode(next)
    setError(null)
    setInfo(null)
  }

  return (
    <div className="grid min-h-screen grid-cols-1 lg:grid-cols-2">
      {/* Left Brand Panel */}
      <section className="relative flex flex-col justify-between overflow-hidden bg-[#2b3c32] px-8 py-9 text-[#f3f1ec] sm:px-14 sm:py-11">
        {/* Subtle concentric arc rings matching executive paper-orbit style */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 right-[-210px] h-[540px] w-[540px] -translate-y-1/2 rounded-full border border-white/[0.05] shadow-[0_0_0_95px_rgba(255,255,255,0.02),0_0_0_190px_rgba(255,255,255,0.015)]"
        />

        {/* Top-left brand lockup */}
        <header className="relative z-10 flex items-center gap-3">
          <span className="grid h-8 w-8 place-items-center rounded-[9px] bg-[#d97a58] font-serif text-[17px] font-bold leading-none text-white shadow-xs">
            il.
          </span>
          <span className="text-[13px] font-bold tracking-[0.14em] uppercase text-[#f3f1ec]">
            INBOX <span className="text-[#d97a58]">LENS</span>
          </span>
        </header>

        {/* Center Hero Copy */}
        <div className="relative z-10 my-14 max-w-[460px]">
          <div className="mb-6 flex items-center gap-2 text-[10px] font-semibold tracking-[0.18em] uppercase text-[#9eb0a5]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#68a37e]" />
            <span>YOUR EXECUTIVE INBOX, REIMAGINED</span>
          </div>

          <h1 className="text-[clamp(42px,4.5vw,60px)] font-bold leading-[1.03] tracking-[-0.03em] text-[#f3f1ec]">
            Make room
            <br />
            for{' '}
            <span className="font-serif font-normal italic tracking-[-0.02em] text-[#e3a38c]">
              what matters.
            </span>
          </h1>

          <p className="mt-6 max-w-[390px] text-[15px] leading-[1.6] text-[#b9c5bd]">
            One considered space for every conversation, decision and next move.
          </p>

          <div className="mt-9 flex items-center gap-3.5">
            <div className="flex -space-x-2">
              <span className="grid h-7 w-7 place-items-center rounded-full bg-[#d98c72] text-[10px] font-bold text-[#1f2923] ring-2 ring-[#2b3c32]">
                A
              </span>
              <span className="grid h-7 w-7 place-items-center rounded-full bg-[#7a9c85] text-[10px] font-bold text-[#1f2923] ring-2 ring-[#2b3c32]">
                N
              </span>
              <span className="grid h-7 w-7 place-items-center rounded-full bg-[#c9a56d] text-[10px] font-bold text-[#1f2923] ring-2 ring-[#2b3c32]">
                J
              </span>
            </div>
            <span className="text-[12px] text-[#9eb0a5]">
              Designed for people with a lot on their plate.
            </span>
          </div>
        </div>

        {/* Bottom Footer */}
        <footer className="relative z-10 flex items-center justify-between gap-4 text-[10px] font-medium tracking-[0.14em] uppercase text-[#83968a]">
          <span>NEVER MISS WHAT MATTERS.</span>
          <span>© {new Date().getFullYear()} INBOX LENS</span>
        </footer>
      </section>

      {/* Right Auth Panel */}
      <section className="flex items-center justify-center bg-[#f8f6f1] px-6 py-12 text-[#1b211d] sm:px-12">
        <div className="w-full max-w-[390px]">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[10px] font-bold tracking-[0.16em] uppercase text-[#c96e4b]">
              {mode === 'login' ? 'WELCOME BACK' : 'GET STARTED'}
            </span>
            <div className="flex items-center gap-1 rounded-full border border-[#e4e0d8] bg-white p-0.5 text-[10px]">
              <button
                type="button"
                onClick={() => switchMode('login')}
                className={`rounded-full px-2.5 py-0.5 font-semibold transition ${
                  mode === 'login' ? 'bg-[#27382e] text-white' : 'text-[#6e736f] hover:text-[#1b211d]'
                }`}
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => switchMode('register')}
                className={`rounded-full px-2.5 py-0.5 font-semibold transition ${
                  mode === 'register' ? 'bg-[#27382e] text-white' : 'text-[#6e736f] hover:text-[#1b211d]'
                }`}
              >
                Register
              </button>
            </div>
          </div>

          <h2 className="text-[31px] font-bold leading-[1.15] tracking-[-0.025em] text-[#1b211d]">
            {mode === 'login' ? 'Sign in to your command center.' : 'Create your command center.'}
          </h2>
          <p className="mt-2 text-[13px] text-[#6e736f]">Your day, a little more under control.</p>

          {(error || initialError) && (
            <div className="mt-5 rounded-[10px] border border-[#e5c2b6] bg-[#fbece6] px-3.5 py-2.5 text-[12px] text-[#9d482e]">
              {error || initialError}
            </div>
          )}

          {info && (
            <div className="mt-5 rounded-[10px] border border-[#cadad0] bg-[#e9f0eb] px-3.5 py-2.5 text-[12px] text-[#2f5845]">
              {info}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-7 space-y-4">
            {mode === 'register' && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1.5 block text-[11px] font-semibold text-[#3f4641]">Full name</span>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Alex Rivera"
                    className="h-11 w-full rounded-[10px] border border-[#e4e0d8] bg-white px-3.5 text-[13px] text-[#1b211d] outline-none transition placeholder:text-[#9c9b94] focus:border-[#27382e] focus:ring-2 focus:ring-[#27382e]/10"
                  />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-[11px] font-semibold text-[#3f4641]">Role title</span>
                  <input
                    type="text"
                    value={roleTitle}
                    onChange={(e) => setRoleTitle(e.target.value)}
                    placeholder="Executive"
                    className="h-11 w-full rounded-[10px] border border-[#e4e0d8] bg-white px-3.5 text-[13px] text-[#1b211d] outline-none transition placeholder:text-[#9c9b94] focus:border-[#27382e] focus:ring-2 focus:ring-[#27382e]/10"
                  />
                </label>
              </div>
            )}

            <label className="block">
              <span className="mb-1.5 block text-[11px] font-semibold text-[#3f4641]">Work email</span>
              <div className="flex h-11 items-center gap-2.5 rounded-[10px] border border-[#e4e0d8] bg-white px-3.5 transition focus-within:border-[#27382e] focus-within:ring-2 focus-within:ring-[#27382e]/10">
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="shrink-0 text-[#8c8b84]"
                >
                  <rect x="3" y="5" width="18" height="14" rx="2" />
                  <path d="m3 7 9 6 9-6" />
                </svg>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@company.com"
                  className="min-w-0 flex-1 bg-transparent text-[13px] text-[#1b211d] outline-none placeholder:text-[#9c9b94]"
                />
              </div>
            </label>

            <label className="block">
              <span className="mb-1.5 block text-[11px] font-semibold text-[#3f4641]">Password</span>
              <div className="flex h-11 items-center gap-2.5 rounded-[10px] border border-[#e4e0d8] bg-white px-3.5 transition focus-within:border-[#27382e] focus-within:ring-2 focus-within:ring-[#27382e]/10">
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="shrink-0 text-[#8c8b84]"
                >
                  <rect x="5" y="11" width="14" height="10" rx="2" />
                  <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                </svg>
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={mode === 'register' ? 6 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'register' ? 'Minimum 6 characters' : '••••••••••••'}
                  className="min-w-0 flex-1 bg-transparent text-[13px] text-[#1b211d] outline-none placeholder:text-[#9c9b94]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="text-[11px] font-medium text-[#7b7d78] hover:text-[#1b211d]"
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
            </label>

            <div className="flex items-center justify-between pt-0.5 text-[11px]">
              <label className="flex cursor-pointer items-center gap-2 text-[#5c615d]">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-[#cfcac0] accent-[#27382e]"
                />
                <span>Remember me</span>
              </label>

              <button
                type="button"
                onClick={() => switchMode(mode === 'login' ? 'register' : 'login')}
                className="font-medium text-[#6e736f] hover:text-[#1b211d] hover:underline"
              >
                {mode === 'login' ? 'Create account?' : 'Already have an account?'}
              </button>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="flex h-11 w-full items-center justify-between rounded-[10px] bg-[#27382e] px-4 text-[13px] font-semibold text-white transition hover:bg-[#1e2c24] disabled:opacity-60"
            >
              <span>
                {loading
                  ? mode === 'login'
                    ? 'Signing in...'
                    : 'Creating account...'
                  : mode === 'login'
                    ? 'Enter INBOX LENS'
                    : 'Create INBOX LENS account'}
              </span>
              <span aria-hidden="true" className="text-[14px]">
                ↗
              </span>
            </button>
          </form>

          <div className="my-6 flex items-center gap-3">
            <div className="h-px flex-1 bg-[#e4e0d8]" />
            <span className="text-[9px] font-semibold tracking-[0.14em] uppercase text-[#9b9a93]">
              OR CONTINUE WITH
            </span>
            <div className="h-px flex-1 bg-[#e4e0d8]" />
          </div>

          <button
            type="button"
            disabled={oauthLoading}
            onClick={handleGoogleContinue}
            className="flex h-11 w-full items-center justify-between rounded-[10px] border border-[#e4e0d8] bg-white px-4 text-[13px] font-medium text-[#1b211d] transition hover:border-[#cfc9be] hover:bg-[#f5f2eb] disabled:opacity-60"
          >
            <span className="flex items-center gap-2.5">
              <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                />
                <path
                  fill="#34A853"
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                />
                <path
                  fill="#EA4335"
                  d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                />
              </svg>
              <span>{oauthLoading ? 'Redirecting to Google...' : 'Continue with Google'}</span>
            </span>
            <span aria-hidden="true" className="text-[14px] text-[#7b7d78]">
              ↗
            </span>
          </button>

          <div className="mt-5 flex flex-col items-center gap-2 text-center">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-full px-3 py-1 text-[11px] font-medium text-[#5c615d] hover:bg-[#efece4]">
              <input
                type="checkbox"
                checked={includeGmail}
                onChange={(e) => setIncludeGmail(e.target.checked)}
                className="h-3 w-3 rounded accent-[#27382e]"
              />
              <span className="h-2 w-2 rounded-full bg-[#5c8a6d]" />
              <span>Connect Gmail inbox automatically on Google Sign-In</span>
            </label>

            <p className="mt-3.5 text-[10px] text-[#8d8b84]">
              By continuing, you agree to our{' '}
              <span className="underline decoration-[#cfc9be] underline-offset-2">Terms</span> and{' '}
              <span className="underline decoration-[#cfc9be] underline-offset-2">Privacy Policy</span>.
            </p>
          </div>
        </div>
      </section>
    </div>
  )
}
