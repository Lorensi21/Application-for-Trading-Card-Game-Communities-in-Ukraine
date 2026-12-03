import { useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useRegisterPrompt } from '../context/RegisterPrompt';
import { useI18n, type Lang } from '../i18n';

const LANGS: Lang[] = ['en', 'uk'];

export function Navbar() {
  const { user, logout } = useAuth();
  const { t, lang, setLang } = useI18n();
  const [open, setOpen] = useState(false);
  const promptRegister = useRegisterPrompt();
  const navigate = useNavigate();
  const collector = user?.roleType === 'RegisteredUser';
  const guest = !user;
  const admin = user?.roleType === 'Admin';

  const links = [
    { to: '/', label: t.nav.catalog },
    { to: '/market', label: t.nav.market },
    { to: '/scanner', label: t.nav.scanner },
    ...(collector || guest
      ? [
          { to: '/portfolio', label: t.nav.portfolio },
          { to: '/orders', label: t.nav.orders },
          { to: '/reports', label: t.nav.reports },
        ]
      : []),
    ...(admin ? [{ to: '/admin', label: t.nav.desk }] : []),
  ];

  return (
    <header className="sticky top-0 z-30 border-b border-[#1c1915]/10 bg-[#1c1915] text-[#f6f1e8]">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3">
        <Link to="/" className="flex items-center gap-3 leading-none" onClick={() => setOpen(false)}>
          <img src="/favicon.png" alt="" className="h-10 w-auto" />
          <span>
            <span className="display text-2xl tracking-tight">KOLODA</span>
            <span className="mt-1 block text-[10px] uppercase tracking-[0.22em] text-[#e4c27a]">{t.nav.tagline}</span>
          </span>
        </Link>
        <button className="rounded-full border border-white/20 px-3 py-1 text-sm md:hidden" type="button" onClick={() => setOpen((value) => !value)}>
          {t.nav.menu}
        </button>
        <nav className={`${open ? 'flex' : 'hidden'} absolute left-0 right-0 top-full flex-col gap-1 border-b border-white/10 bg-[#1c1915] p-4 md:static md:flex md:flex-row md:items-center md:border-0 md:bg-transparent md:p-0`}>
          {links.map((link) => (
            <NavLink
              key={link.to}
              to={link.to}
              end={link.to === '/'}
              onClick={(event) => {
                setOpen(false);
                // Guests see every section, but only the catalog opens without an account.
                if (guest && link.to !== '/') {
                  event.preventDefault();
                  promptRegister(link.to);
                }
              }}
              className={({ isActive }) =>
                `rounded-full px-3 py-1.5 text-sm ${isActive ? 'bg-[#e4c27a] text-[#1c1915]' : 'text-[#f6f1e8]/80 hover:text-white'}`
              }
            >
              {link.label}
            </NavLink>
          ))}
          {user ? (
            <button type="button" className="rounded-full px-3 py-1.5 text-left text-sm text-[#e4c27a]" onClick={() => {
                logout();
                setOpen(false);
                // Most pages are for members only, so staying put would greet the user with the sign-up prompt.
                navigate('/', { replace: true });
              }}
            >
              {t.nav.signOut(user.userName ?? '')}
            </button>
          ) : (
            <NavLink to="/auth" onClick={() => setOpen(false)} className="rounded-full bg-[#f6f1e8] px-3 py-1.5 text-sm text-[#1c1915]">
              {t.common.signIn}
            </NavLink>
          )}
          <div role="group" aria-label={t.language.label} className="mt-2 flex w-fit rounded-full border border-white/20 p-0.5 md:ml-2 md:mt-0">
            {LANGS.map((option) => (
              <button
                key={option}
                type="button"
                lang={option}
                aria-pressed={lang === option}
                title={option === 'en' ? t.language.enName : t.language.ukName}
                className={`rounded-full px-2.5 py-1 text-xs font-medium ${lang === option ? 'bg-[#f6f1e8] text-[#1c1915]' : 'text-[#f6f1e8]/75 hover:text-white'}`}
                onClick={() => setLang(option)}
              >
                {option === 'en' ? t.language.en : t.language.uk}
              </button>
            ))}
          </div>
        </nav>
      </div>
    </header>
  );
}
