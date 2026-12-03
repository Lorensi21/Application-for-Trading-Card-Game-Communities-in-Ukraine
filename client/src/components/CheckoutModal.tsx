import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import { api, errorMessage } from '../api/client';
import { useI18n } from '../i18n';
import { uah } from '../lib/format';
import type { ApiFailure, ApiSuccess } from '../types';

type Phase = 'details' | 'confirm' | 'processing' | 'success' | 'sold';

type Props = {
  listingId: string;
  cardName: string;
  askingPriceUAH: number;
  feeUAH?: number;
  onClose: () => void;
  /** Called after a finished attempt (success or "just sold") so the caller can refresh its list. */
  onDone?: () => void;
};

/** Real Nova Poshta data, served (and verified) by our backend. */
type City = { ref: string; name: string; area: string };
type Branch = { ref: string; number: number; address: string };

/** Ukrainian mobile number: +380 and 9 digits; spaces, dashes and brackets are ignored. */
function normalizePhone(value: string): string {
  return value.replace(/[\s()-]/g, '');
}
const PHONE_RE = /^\+380\d{9}$/;
/** Keeps only what a phone number can contain while typing: digits, spaces, dashes, brackets, and a leading +. */
function typedPhone(value: string): string {
  return value.replace(/[^\d+\s()-]/g, '').replace(/(?!^)\+/g, '');
}

const field = 'mt-1 w-full rounded-2xl border border-[#1c1915]/15 bg-white px-3 py-2';

/** Simulated checkout, following the "Purchase a Card" activity diagram. No real payment is taken. */
export function CheckoutModal({ listingId, cardName, askingPriceUAH, feeUAH, onClose, onDone }: Props) {
  const { t } = useI18n();
  const [phase, setPhase] = useState<Phase>('details');
  const [error, setError] = useState('');
  const [stage, setStage] = useState<'Pre_Authorized' | 'Funds_Locked'>('Pre_Authorized');
  const [contact, setContact] = useState({ recipientName: '', phone: '+380' });
  const [city, setCity] = useState<City | null>(null);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchesLoading, setBranchesLoading] = useState(false);
  const [branchRef, setBranchRef] = useState('');
  const chosenBranch = branches.find((branch) => branch.ref === branchRef);
  /**
   * One Idempotency-Key per distinct order. Retrying the same order (e.g. after a timeout whose purchase did go through)
   * replays the server's first answer instead of reporting the listing as sold to someone else.
   */
  const attempt = useRef<{ body: string; key: string } | null>(null);

  useEffect(() => {
    setBranches([]);
    setBranchRef('');
    if (!city) return;
    let active = true;
    setBranchesLoading(true);
    api.get<ApiSuccess<Branch[]>>('/api/escrow/np/branches', { params: { cityRef: city.ref } })
      .then((response) => { if (active) setBranches(response.data.data); })
      .catch((loadError) => { if (active) setError(errorMessage(loadError)); })
      .finally(() => { if (active) setBranchesLoading(false); });
    return () => { active = false; };
  }, [city]);

  function submitDetails(event: FormEvent) {
    event.preventDefault();
    if (!PHONE_RE.test(normalizePhone(contact.phone))) {
      setError(t.checkout.phoneInvalid);
      return;
    }
    if (!city || !branchRef) {
      setError(t.checkout.chooseCityBranch);
      return;
    }
    setError('');
    setPhase('confirm');
  }

  async function confirm() {
    if (!city) return;
    setPhase('processing');
    setStage('Pre_Authorized');
    setError('');
    const body = { listingId, delivery: { recipientName: contact.recipientName.trim(), phone: normalizePhone(contact.phone), cityRef: city.ref, branchRef } };
    const serialized = JSON.stringify(body);
    if (attempt.current?.body !== serialized) attempt.current = { body: serialized, key: crypto.randomUUID() };
    try {
      await Promise.all([
        api.post('/api/escrow/checkout', body, { headers: { 'Idempotency-Key': attempt.current.key } }),
        new Promise((resolve) => setTimeout(resolve, 900)), // lets the Pre_Authorized step be seen
      ]);
      setStage('Funds_Locked');
      setPhase('success');
      onDone?.();
    } catch (buyError) {
      // Only a listing that is really gone means "sold"; other conflicts (busy row, request still running) are shown as they are.
      const code = axios.isAxiosError(buyError) ? (buyError.response?.data as ApiFailure | undefined)?.error?.code : undefined;
      if (code === 'LISTING_UNAVAILABLE') {
        setPhase('sold');
        onDone?.();
        return;
      }
      setError(errorMessage(buyError));
      setPhase('details');
    }
  }

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center overflow-auto bg-[#1c1915]/40 p-4">
      <div className="w-full max-w-md rounded-3xl bg-[#f7f3ec] p-6">
        <p className="text-xs uppercase tracking-[0.18em] text-[#9a6b2f]">{t.checkout.eyebrow}</p>
        <h2 className="display text-3xl">{cardName}</h2>
        <p className="text-sm text-[#5c534b]">
          {t.checkout.summary(uah(askingPriceUAH), feeUAH != null ? uah(feeUAH) : null)}
        </p>

        {phase === 'details' ? (
          <form className="mt-4 space-y-3 text-sm" onSubmit={submitDetails}>
            <label className="block">{t.checkout.recipient}<input required minLength={2} className={field} value={contact.recipientName} onChange={(event) => setContact({ ...contact, recipientName: event.target.value })} /></label>
            <label className="block">{t.checkout.phone}<input required inputMode="tel" maxLength={19} placeholder="+380501234567" className={field} value={contact.phone} onChange={(event) => setContact({ ...contact, phone: typedPhone(event.target.value) })} /></label>
            <CityPicker city={city} onChange={setCity} />
            <BranchPicker branches={branches} loading={branchesLoading} disabled={!city} value={branchRef} onChange={setBranchRef} />
            {error ? <p className="text-[#9c3d2f]">{error}</p> : null}
            <div className="flex gap-2">
              <button type="submit" className="rounded-full bg-[#1c1915] px-4 py-2 text-white">{t.checkout.simulate}</button>
              <button type="button" onClick={onClose}>{t.common.cancel}</button>
            </div>
          </form>
        ) : null}

        {phase === 'confirm' ? (
          <div className="mt-4 text-sm">
            <p>
              {t.checkout.confirmShipTo} <strong>{contact.recipientName}</strong>
              {t.checkout.confirmRest(city?.name ?? '', chosenBranch ? `${t.checkout.branchName(chosenBranch.number)} (${chosenBranch.address})` : '')}
            </p>
            <div className="mt-4 flex gap-2">
              <button type="button" className="rounded-full bg-[#1d6b58] px-4 py-2 text-white" onClick={() => void confirm()}>{t.checkout.yes}</button>
              <button type="button" className="rounded-full border border-[#1c1915]/20 px-4 py-2" onClick={() => setPhase('details')}>{t.checkout.no}</button>
            </div>
          </div>
        ) : null}

        {phase === 'processing' ? (
          <p className="mt-4 text-sm">
            {t.checkout.step(stage === 'Funds_Locked')}
          </p>
        ) : null}

        {phase === 'success' ? (
          <div className="mt-4 text-sm">
            <p className="text-[#1d6b58]">{t.checkout.success(stage === 'Funds_Locked')}</p>
            <p className="mt-2 text-[#5c534b]">{t.checkout.next}</p>
            <div className="mt-4 flex gap-2">
              <Link to="/orders" className="rounded-full bg-[#1c1915] px-4 py-2 text-white">{t.checkout.track}</Link>
              <button type="button" onClick={onClose}>{t.common.close}</button>
            </div>
          </div>
        ) : null}

        {phase === 'sold' ? (
          <div className="mt-4 text-sm">
            <p className="text-[#9c3d2f]">{t.checkout.sold}</p>
            <Link to="/market" className="mt-4 inline-block rounded-full bg-[#1c1915] px-4 py-2 text-white" onClick={onClose}>{t.checkout.backToMarket}</Link>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Biggest cities as one-tap choices: Nova Poshta only searches Ukrainian names, and not everyone has a Ukrainian keyboard. */
const POPULAR_CITIES: { name: string; english: string }[] = [
  { name: 'Київ', english: 'Kyiv' },
  { name: 'Харків', english: 'Kharkiv' },
  { name: 'Одеса', english: 'Odesa' },
  { name: 'Дніпро', english: 'Dnipro' },
  { name: 'Львів', english: 'Lviv' },
  { name: 'Запоріжжя', english: 'Zaporizhzhia' },
  { name: 'Вінниця', english: 'Vinnytsia' },
  { name: 'Полтава', english: 'Poltava' },
  { name: 'Луцьк', english: 'Lutsk' },
];
const CYRILLIC = /[\u0400-\u04FF]/;

/** Type-ahead city search against the real Nova Poshta city list (via our backend). */
function CityPicker({ city, onChange }: { city: City | null; onChange: (city: City | null) => void }) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<City[]>([]);
  const [searching, setSearching] = useState(false);
  const [message, setMessage] = useState('');
  const text = query.trim();
  const wrongAlphabet = text.length > 0 && !CYRILLIC.test(text);

  async function pickPopular(name: string) {
    setMessage('');
    setSearching(true);
    try {
      const response = await api.get<ApiSuccess<City[]>>('/api/escrow/np/cities', { params: { q: name } });
      const match = response.data.data.find((result) => result.name === name) ?? response.data.data[0];
      if (match) {
        onChange(match);
        setQuery(match.name);
        setResults([]);
      } else {
        setMessage(t.checkout.cityNotFound);
      }
    } catch (loadError) {
      setMessage(errorMessage(loadError));
    } finally {
      setSearching(false);
    }
  }

  useEffect(() => {
    const text = query.trim();
    if (text.length < 2 || !CYRILLIC.test(text) || (city && text === city.name)) {
      setResults([]);
      setMessage('');
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      setSearching(true);
      api.get<ApiSuccess<City[]>>('/api/escrow/np/cities', { params: { q: text } })
        .then((response) => {
          if (!active) return;
          setResults(response.data.data);
          setMessage(response.data.data.length === 0 ? t.checkout.noCity : '');
        })
        .catch((loadError) => { if (active) setMessage(errorMessage(loadError)); })
        .finally(() => { if (active) setSearching(false); });
    }, 300);
    return () => { active = false; clearTimeout(timer); };
  }, [query, city, t]);

  return (
    <div className="block">
      <label>
        {t.checkout.city}
        <input
          required
          className={field}
          placeholder={t.checkout.cityPlaceholder}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            if (city) onChange(null);
          }}
        />
      </label>
      {wrongAlphabet ? (
        <p className="mt-1 rounded-xl bg-[#9a6b2f]/10 px-3 py-2 text-xs text-[#5c534b]">
          {t.checkout.wrongAlphabetBefore}<strong>{t.checkout.wrongAlphabetExample}</strong>{t.checkout.wrongAlphabetAfter}
        </p>
      ) : null}
      {!city && results.length === 0 ? (
        <div className="mt-2 flex flex-wrap gap-1.5" aria-label={t.checkout.popularAria}>
          {POPULAR_CITIES.map((popular) => (
            <button key={popular.name} type="button" className="rounded-full border border-[#1c1915]/15 bg-white px-3 py-1 text-xs hover:bg-[#1c1915]/5" onClick={() => void pickPopular(popular.name)}>
              {popular.name}{t.checkout.showEnglishCityNames ? <span className="text-[#6d645b]"> {popular.english}</span> : null}
            </button>
          ))}
        </div>
      ) : null}
      {searching ? <p className="mt-1 text-xs text-[#6d645b]">{t.checkout.searching}</p> : null}
      {message ? <p className="mt-1 text-xs text-[#9c3d2f]">{message}</p> : null}
      {results.length > 0 && !city ? (
        <ul className="mt-1 max-h-44 overflow-y-auto rounded-2xl border border-[#1c1915]/15 bg-white p-1">
          {results.map((result) => (
            <li key={result.ref}>
              <button
                type="button"
                className="w-full rounded-xl px-3 py-2 text-left hover:bg-[#1c1915]/5"
                onClick={() => {
                  onChange(result);
                  setQuery(result.name);
                  setResults([]);
                }}
              >
                {result.name}
                <span className="block text-xs text-[#6d645b]">{t.checkout.region(result.area)}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** Fixed-height, scrollable, searchable branch list (a native select changes size per platform and overflows the modal). */
function BranchPicker({ branches, loading, disabled, value, onChange }: { branches: Branch[]; loading: boolean; disabled: boolean; value: string; onChange: (ref: string) => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const chosen = branches.find((branch) => branch.ref === value);
  const needle = query.trim().toLowerCase();
  const shown = needle ? branches.filter((branch) => `${t.checkout.branchName(branch.number)} ${branch.number} ${branch.address}`.toLowerCase().includes(needle)) : branches;

  useEffect(() => {
    setOpen(false);
    setQuery('');
  }, [branches]);

  return (
    <div className="block">
      <span>{t.checkout.branch}</span>
      <button
        type="button"
        disabled={disabled || loading}
        aria-expanded={open}
        className={`${field} flex items-center justify-between text-left disabled:opacity-50`}
        onClick={() => setOpen((current) => !current)}
      >
        <span className={chosen ? '' : 'text-[#6d645b]'}>
          {chosen ? `${t.checkout.branchName(chosen.number)}, ${chosen.address}` : loading ? t.checkout.loadingBranches : disabled ? t.checkout.chooseCityFirst : t.checkout.chooseBranch}
        </span>
        <span aria-hidden>{open ? '▴' : '▾'}</span>
      </button>
      {open ? (
        <div className="mt-1 rounded-2xl border border-[#1c1915]/15 bg-white p-2">
          <input autoFocus className="w-full rounded-xl border border-[#1c1915]/15 px-3 py-1.5" placeholder={t.checkout.searchBranch} value={query} onChange={(event) => setQuery(event.target.value)} />
          <ul role="listbox" className="mt-2 h-56 overflow-y-auto">
            {shown.length === 0 ? <li className="px-3 py-2 text-[#6d645b]">{t.checkout.noBranch}</li> : null}
            {shown.map((branch) => (
              <li key={branch.ref} role="option" aria-selected={branch.ref === value}>
                <button
                  type="button"
                  className={`w-full rounded-xl px-3 py-2 text-left hover:bg-[#1c1915]/5 ${branch.ref === value ? 'bg-[#1d6b58]/10 font-medium' : ''}`}
                  onClick={() => {
                    onChange(branch.ref);
                    setOpen(false);
                    setQuery('');
                  }}
                >
                  {t.checkout.branchName(branch.number)}
                  <span className="block text-xs text-[#6d645b]">{branch.address}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
