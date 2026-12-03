import { useEffect, useState } from 'react';
import { useI18n } from '../i18n';
import { mediaUrl } from '../lib/format';

function numberVariants(localId: string): string[] {
  const variants = [localId];
  if (/^\d+$/.test(localId)) variants.push(String(Number(localId)));
  const match = localId.match(/^([A-Za-z]*)(\d+)([A-Za-z]*)$/);
  if (match) variants.push(`${match[1]}${Number(match[2])}${match[3]}`);
  return [...new Set(variants)];
}

function imageCandidates(src: string): string[] {
  const urls = [src];
  const tcgdex = src.match(/assets\.tcgdex\.net\/(?:en\/)?(?:[^/]+\/)?([^/]+)\/([^/]+)(?:\/high\.webp)?$/);
  if (tcgdex) {
    for (const number of numberVariants(tcgdex[2])) urls.push(`https://images.pokemontcg.io/${tcgdex[1]}/${number}_hires.png`);
  }
  return [...new Set(urls)];
}

export function CardFace({ src, alt }: { src: string | null | undefined; alt: string }) {
  const { t } = useI18n();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => setAttempt(0), [src]);
  const candidates = src ? imageCandidates(src) : [];
  const current = candidates[attempt] ?? null;
  if (!current) {
    return (
      <div className="flex aspect-[63/88] items-center justify-center rounded-xl bg-[#efe6d6] text-center text-[10px] uppercase tracking-[0.16em] text-[#8a7b68]">
        {t.common.noImage}
      </div>
    );
  }
  return (
    <img
      src={mediaUrl(current)}
      alt={alt}
      className="aspect-[63/88] w-full rounded-xl object-cover"
      onError={() => setAttempt((value) => value + 1)}
    />
  );
}
