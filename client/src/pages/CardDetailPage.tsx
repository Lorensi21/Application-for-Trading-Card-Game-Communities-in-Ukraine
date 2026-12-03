import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, errorMessage } from '../api/client';
import { BackLink } from '../components/BackLink';
import { CardFace } from '../components/CardFace';
import { PriceTrendPanel } from '../components/PriceTrendPanel';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n';
import { labelize, percent, printingLine, uah } from '../lib/format';
import { CONDITIONS, type ApiSuccess, type CardCondition, type CardDetail } from '../types';

export function CardDetailPage() {
  const { cardId = '' } = useParams();
  const { user, refresh } = useAuth();
  const { t } = useI18n();
  const [card, setCard] = useState<CardDetail | null>(null);
  const [condition, setCondition] = useState<CardCondition>('Mint');
  const [graded, setGraded] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    api.get<ApiSuccess<CardDetail>>(`/api/catalog/cards/${cardId}`)
      .then((response) => setCard(response.data.data))
      .catch((loadError) => setError(errorMessage(loadError)));
  }, [cardId]);

  async function addToPortfolio() {
    setError('');
    setNotice('');
    try {
      await api.post('/api/portfolio/items', { cardId, condition, isGraded: graded });
      setNotice(t.card.added);
      await refresh();
    } catch (addError) {
      setError(errorMessage(addError));
    }
  }

  if (error && !card) return <p className="text-[#9c3d2f]">{error}</p>;
  if (!card) return <p className="text-sm text-[#6d645b]">{t.card.loading}</p>;

  return (
    <div className="grid gap-8 lg:grid-cols-[280px_minmax(0,1fr)]">
      <CardFace src={card.baseImageUrl} alt={card.cardName} />
      <div>
        <BackLink to="/" label={t.card.back} />
        <h1 className="display mt-3 text-5xl">{card.cardName}</h1>
        <p className="mt-2 text-[#5c534b]">{printingLine(card)} · {t.card.stats(card.hitPoints, card.manaCost)}</p>
        <p className="mt-4 text-3xl">
          {uah(card.latestPriceUAH)}{' '}
          <span className={`text-base ${card.priceChangePercent != null && card.priceChangePercent < 0 ? 'text-[#9c3d2f]' : 'text-[#1d6b58]'}`}>{percent(card.priceChangePercent)}</span>
        </p>
        {card.setCompletion?.completionPercentage != null ? (
          <p className="mt-2 text-sm">{t.card.owned(card.setCompletion.ownedCount, card.setCompletion.totalCardsInSet, card.setCompletion.completionPercentage)}</p>
        ) : null}
        <PriceTrendPanel points={card.marketTrend} className="mt-6" />
        {user?.adminLevel === 'Administrator' || user?.adminLevel === 'Super_Admin' ? (
          <p className="mt-4 text-sm">
            <Link className="underline" to={`/admin?card=${encodeURIComponent(card.cardId)}`}>{t.card.overridePrice}</Link>
          </p>
        ) : null}
        {user?.roleType === 'RegisteredUser' ? (
          <form className="mt-6 flex flex-wrap items-end gap-3" onSubmit={(event) => { event.preventDefault(); void addToPortfolio(); }}>
            <label className="text-sm">
              {t.common.condition}
              <select className="mt-1 block rounded-2xl border border-[#1c1915]/15 bg-white px-3 py-2" value={condition} onChange={(event) => setCondition(event.target.value as CardCondition)}>
                {CONDITIONS.map((item) => <option key={item} value={item}>{labelize(item)}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={graded} onChange={(event) => setGraded(event.target.checked)} />
              {t.common.gradedSlab}
            </label>
            <button className="rounded-full bg-[#1d6b58] px-4 py-2 text-white" type="submit">{t.card.addToPortfolio}</button>
          </form>
        ) : (
          <p className="mt-6 text-sm">{t.card.signInPrompt} <Link className="underline" to="/auth">{t.card.openAccount}</Link></p>
        )}
        {notice ? <p className="mt-3 text-sm text-[#1d6b58]">{notice}</p> : null}
        {error ? <p className="mt-3 text-sm text-[#9c3d2f]">{error}</p> : null}
      </div>
    </div>
  );
}
