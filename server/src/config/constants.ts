import path from 'path';
import { env } from './env';

/** Desk commission taken from the seller when escrow settles. */
export const TARGET_COMMISSION_RATE = 0.025;

export const CONDITION_FACTOR = {
  Mint: 1,
  Lightly_Played: 0.85,
  Heavily_Played: 0.6,
  Damaged: 0.35,
} as const;

export const GRADED_PREMIUM = 1.12;

export const UPLOADS_DIR = env.UPLOADS_DIR ? path.resolve(env.UPLOADS_DIR) : path.resolve(__dirname, '../../uploads');

/** Full sets pulled from free keyless APIs. Pokémon via TCGdex, One Piece via OPTCG. */
export const CATALOG_SETS = [
  { game: 'pokemon', setCode: 'base1', setName: 'Base Set', releaseDate: '1999-01-09', series: 'base' },
  { game: 'pokemon', setCode: 'swsh1', setName: 'Sword & Shield', releaseDate: '2020-02-07', series: 'swsh' },
  { game: 'pokemon', setCode: 'sv01', setName: 'Scarlet & Violet', releaseDate: '2023-03-31', series: 'sv' },
  { game: 'pokemon', setCode: 'sv03.5', setName: '151', releaseDate: '2023-09-22', series: 'sv' },
  { game: 'onepiece', setCode: 'OP-01', setName: 'Romance Dawn', releaseDate: '2022-12-02', series: 'op' },
  { game: 'onepiece', setCode: 'OP-02', setName: 'Paramount War', releaseDate: '2023-03-10', series: 'op' },
  { game: 'onepiece', setCode: 'OP-05', setName: 'Awakening of the New Era', releaseDate: '2023-12-08', series: 'op' },
] as const;
