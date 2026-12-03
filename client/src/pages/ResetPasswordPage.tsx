import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, errorMessage } from '../api/client';
import { useI18n } from '../i18n';

export function ResetPasswordPage() {
  const { t } = useI18n();
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.post('/api/auth/reset-password', { token, password });
      setDone(true);
    } catch (resetError) {
      setError(errorMessage(resetError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="mx-auto max-w-md rounded-3xl bg-white/80 p-6" onSubmit={(event) => void submit(event)}>
      <p className="text-xs uppercase tracking-[0.18em] text-[#9a6b2f]">{t.reset.eyebrow}</p>
      <h1 className="display mt-2 text-4xl">{t.reset.title}</h1>
      {done ? (
        <p className="mt-4 text-sm text-[#1d6b58]">{t.reset.updated} <Link className="underline" to="/auth">{t.common.signIn}</Link></p>
      ) : (
        <>
          <label className="mt-5 block text-sm">
            {t.reset.choose}
            <input type="password" minLength={8} maxLength={72} required className="mt-1 w-full rounded-2xl border border-[#1c1915]/15 px-3 py-2" value={password} onChange={(event) => setPassword(event.target.value)} />
          </label>
          {error ? <p className="mt-3 text-sm text-[#9c3d2f]">{error}</p> : null}
          <button disabled={busy || !token} className="mt-5 rounded-full bg-[#1c1915] px-5 py-2 text-white disabled:opacity-50" type="submit">{busy ? t.reset.saving : t.reset.save}</button>
          {!token ? <p className="mt-3 text-sm text-[#9c3d2f]">{t.reset.missingToken}</p> : null}
        </>
      )}
    </form>
  );
}
