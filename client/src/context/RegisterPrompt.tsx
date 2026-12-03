import { createContext, useContext, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from './AuthContext';
import { useI18n } from '../i18n';

type RegisterPromptValue = { promptRegister: (next: string) => void };

const RegisterPromptContext = createContext<RegisterPromptValue | null>(null);

/** Only same-site paths are followed after sign-in, never an outside URL. */
function safeNext(next: string): string {
  return next.startsWith('/') && !next.startsWith('//') ? next : '/';
}

/** "Create a free account to continue": what a guest sees when opening something only members can use. */
export function RegisterModal({ next, onClose }: { next: string; onClose: () => void }) {
  const { t } = useI18n();
  const target = encodeURIComponent(safeNext(next));
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1c1915]/50 p-4" role="dialog" aria-modal="true" aria-labelledby="register-prompt-title">
      <div className="w-full max-w-md rounded-3xl bg-[#f7f3ec] p-6 shadow-xl">
        <h2 id="register-prompt-title" className="display text-3xl">{t.registerPrompt.title}</h2>
        <p className="mt-3 text-sm leading-6 text-[#5c534b]">{t.registerPrompt.body}</p>
        <div className="mt-5 flex flex-wrap items-center gap-2">
          <Link to={`/auth?mode=register&next=${target}`} onClick={onClose} className="rounded-full bg-[#1c1915] px-4 py-2 text-sm text-white">
            {t.registerPrompt.register}
          </Link>
          <Link to={`/auth?next=${target}`} onClick={onClose} className="rounded-full border border-[#1c1915]/20 px-4 py-2 text-sm">
            {t.registerPrompt.signIn}
          </Link>
          <button type="button" className="ml-auto text-sm underline" onClick={onClose}>{t.registerPrompt.notNow}</button>
        </div>
      </div>
    </div>
  );
}

export function RegisterPromptProvider({ children }: { children: ReactNode }) {
  const [next, setNext] = useState<string | null>(null);
  return (
    <RegisterPromptContext.Provider value={{ promptRegister: setNext }}>
      {children}
      {next !== null ? <RegisterModal next={next} onClose={() => setNext(null)} /> : null}
    </RegisterPromptContext.Provider>
  );
}

export function useRegisterPrompt() {
  const context = useContext(RegisterPromptContext);
  if (!context) throw new Error('useRegisterPrompt must be used inside RegisterPromptProvider');
  return context.promptRegister;
}

/**
 * Pages for members only. A guest who lands on one directly (a shared link, the back button) gets the register prompt
 * over the catalog instead; "Not now" takes them back to the catalog.
 */
export function MembersOnly({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const { t } = useI18n();
  const location = useLocation();
  const navigate = useNavigate();
  if (loading) return <p className="text-sm text-[#6d645b]">{t.protectedRoute.checking}</p>;
  if (!user) return <RegisterModal next={`${location.pathname}${location.search}`} onClose={() => navigate('/', { replace: true })} />;
  return children;
}
