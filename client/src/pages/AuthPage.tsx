import { useEffect, useState, type FormEvent } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import axios from 'axios';
import { api, errorMessage } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n';
import type { ApiFailure } from '../types';

/** Matches the server's one-link-per-minute rule, so the button counts down instead of erroring. */
const RESET_COOLDOWN_SECONDS = 60;

export function AuthPage() {
  const { login, register, user } = useAuth();
  const { t } = useI18n();
  const [searchParams] = useSearchParams();
  // The register prompt links here with ?mode=register and the page the guest wanted (?next=), so they land back on it.
  const [mode, setMode] = useState<'login' | 'register' | 'forgot'>(searchParams.get('mode') === 'register' ? 'register' : 'login');
  const requested = searchParams.get('next') ?? '/';
  const next = requested.startsWith('/') && !requested.startsWith('//') ? requested : '/';
  const [notice, setNotice] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [userName, setUserName] = useState('');
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<'email' | 'userName' | 'password', string>>>({});
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setTimeout(() => setCooldown((seconds) => seconds - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  if (user) return <Navigate to={next} replace />;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    const problems: typeof fieldErrors = {};
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) problems.email = t.auth.invalidEmail;
    if (mode === 'register') {
      if (!/^[A-Za-z0-9_]+$/.test(userName)) problems.userName = /\s/.test(userName) ? t.auth.usernameSpaces : t.auth.usernameChars;
      else if (userName.length < 3 || userName.length > 32) problems.userName = t.auth.usernameLength;
      if (password.length < 8) problems.password = t.auth.passwordLength;
    } else if (mode === 'login' && !password) problems.password = t.auth.passwordRequired;
    setFieldErrors(problems);
    if (Object.keys(problems).length > 0) return;
    setBusy(true);
    try {
      if (mode === 'forgot') {
        setNotice('');
        const response = await api.post<{ message: string }>('/api/auth/forgot-password', { email });
        setNotice(response.data.message);
        setCooldown(RESET_COOLDOWN_SECONDS);
      } else if (mode === 'login') await login(email, password);
      else await register(email, password, userName);
    } catch (submitError) {
      const failure = axios.isAxiosError(submitError) ? (submitError.response?.data as ApiFailure | undefined) : undefined;
      const details = failure?.error?.details;
      const mapped: typeof fieldErrors = {};
      if (Array.isArray(details)) {
        for (const item of details) if (item.path === 'email' || item.path === 'userName' || item.path === 'password') mapped[item.path] = item.message;
      } else if (failure?.error?.code === 'RESET_COOLDOWN') {
        setCooldown(details?.retryAfterSeconds ?? RESET_COOLDOWN_SECONDS);
      }
      // "No account uses this email" belongs under the email field, not in the general error line.
      if (failure?.error?.code === 'NO_ACCOUNT') mapped.email = failure.message;
      setFieldErrors(mapped);
      if (Object.keys(mapped).length === 0) setError(errorMessage(submitError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-md">
      <form noValidate className="rounded-3xl bg-white/80 p-6 sm:p-8" onSubmit={(event) => void submit(event)}>
        <h1 className="display text-center text-4xl">{mode === 'login' ? t.auth.headingLogin : mode === 'forgot' ? t.auth.titleForgot : t.auth.titleRegister}</h1>
        <label className="mt-5 block text-sm">
          {t.auth.email}
          <input type="email" autoComplete="email" className={`mt-1 w-full rounded-2xl border px-3 py-2 ${fieldErrors.email ? 'border-[#9c3d2f] bg-[#9c3d2f]/5' : 'border-[#1c1915]/15'}`} aria-invalid={Boolean(fieldErrors.email)} value={email} onChange={(event) => setEmail(event.target.value)} />
          {fieldErrors.email ? <span className="mt-1 block text-sm text-[#9c3d2f]">{fieldErrors.email}</span> : null}
        </label>
        {mode === 'register' ? (
          <label className="mt-3 block text-sm">
            {t.auth.username}
            <input autoComplete="username" className={`mt-1 w-full rounded-2xl border px-3 py-2 ${fieldErrors.userName ? 'border-[#9c3d2f] bg-[#9c3d2f]/5' : 'border-[#1c1915]/15'}`} aria-invalid={Boolean(fieldErrors.userName)} value={userName} onChange={(event) => setUserName(event.target.value)} />
            {fieldErrors.userName ? <span className="mt-1 block text-sm text-[#9c3d2f]">{fieldErrors.userName}</span> : null}
          </label>
        ) : null}
        {mode === 'forgot' ? (
          <p className="mt-3 text-sm text-[#5c534b]">{t.auth.forgotHint}</p>
        ) : (
          <div className="mt-3 text-sm">
            <div className="flex items-baseline justify-between gap-3">
              <label htmlFor="auth-password">{t.auth.password}</label>
              {mode === 'login' ? (
                <button type="button" className="underline" onClick={() => { setMode('forgot'); setFieldErrors({}); setError(''); setNotice(''); }}>{t.auth.forgotLink}</button>
              ) : null}
            </div>
            <input id="auth-password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} className={`mt-1 w-full rounded-2xl border px-3 py-2 ${fieldErrors.password ? 'border-[#9c3d2f] bg-[#9c3d2f]/5' : 'border-[#1c1915]/15'}`} aria-invalid={Boolean(fieldErrors.password)} value={password} onChange={(event) => setPassword(event.target.value)} />
            {fieldErrors.password ? <span className="mt-1 block text-sm text-[#9c3d2f]">{fieldErrors.password}</span> : null}
          </div>
        )}
        {notice ? (
          <p className="mt-3 text-sm text-[#1d6b58]">
            {notice}
            {mode === 'forgot' ? t.auth.spamHint : ''}
          </p>
        ) : null}
        {error ? <p className="mt-3 text-sm text-[#9c3d2f]">{error}</p> : null}
        <button disabled={busy || (mode === 'forgot' && cooldown > 0)} className="mt-5 w-full rounded-full bg-[#1c1915] px-5 py-2.5 text-white disabled:opacity-60" type="submit">
          {busy ? t.auth.working : mode === 'login' ? t.auth.titleLogin : mode === 'forgot' ? (cooldown > 0 ? t.auth.resendIn(cooldown) : t.auth.sendReset) : t.auth.createAccount}
        </button>
        <button type="button" className="mx-auto mt-4 block text-sm underline" onClick={() => { setNotice(''); setError(''); setFieldErrors({}); setMode(mode === 'login' ? 'register' : 'login'); }}>
          {mode === 'login' ? t.auth.needAccount : mode === 'forgot' ? t.auth.backToSignIn : t.auth.alreadyRegistered}
        </button>
      </form>
    </div>
  );
}
