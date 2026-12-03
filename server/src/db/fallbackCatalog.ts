export type FallbackCard = {
  cardId: string;
  name: string;
  rarity: string;
  hp: number;
  retreat: number;
  eur: number;
};

export const FALLBACK_CARDS: FallbackCard[] = [
  { cardId: 'base1-4', name: 'Charizard', rarity: 'Rare Holo', hp: 120, retreat: 3, eur: 450 },
  { cardId: 'base1-2', name: 'Blastoise', rarity: 'Rare Holo', hp: 100, retreat: 3, eur: 85 },
  { cardId: 'base1-15', name: 'Venusaur', rarity: 'Rare Holo', hp: 100, retreat: 2, eur: 42 },
  { cardId: 'base1-1', name: 'Alakazam', rarity: 'Rare Holo', hp: 80, retreat: 3, eur: 28 },
  { cardId: 'base1-10', name: 'Mewtwo', rarity: 'Rare Holo', hp: 60, retreat: 3, eur: 32 },
  { cardId: 'base1-6', name: 'Gyarados', rarity: 'Rare Holo', hp: 100, retreat: 3, eur: 22 },
  { cardId: 'base1-8', name: 'Machamp', rarity: 'Rare Holo', hp: 100, retreat: 3, eur: 16 },
  { cardId: 'base1-16', name: 'Zapdos', rarity: 'Rare Holo', hp: 90, retreat: 3, eur: 20 },
  { cardId: 'base1-14', name: 'Raichu', rarity: 'Rare Holo', hp: 80, retreat: 1, eur: 14 },
  { cardId: 'base1-12', name: 'Ninetales', rarity: 'Rare Holo', hp: 80, retreat: 1, eur: 12 },
  { cardId: 'base1-7', name: 'Hitmonchan', rarity: 'Rare Holo', hp: 70, retreat: 2, eur: 9 },
  { cardId: 'base1-58', name: 'Pikachu', rarity: 'Common', hp: 40, retreat: 1, eur: 8 },
  { cardId: 'swsh1-138', name: 'Zacian V', rarity: 'Rare Holo V', hp: 220, retreat: 2, eur: 7 },
  { cardId: 'swsh1-139', name: 'Zamazenta V', rarity: 'Rare Holo V', hp: 220, retreat: 2, eur: 6 },
  { cardId: 'swsh1-195', name: 'Zacian V', rarity: 'Rare Ultra', hp: 220, retreat: 2, eur: 18 },
  { cardId: 'swsh1-196', name: 'Zamazenta V', rarity: 'Rare Ultra', hp: 220, retreat: 2, eur: 14 },
  { cardId: 'swsh1-65', name: 'Pikachu', rarity: 'Common', hp: 60, retreat: 1, eur: 0.4 },
  { cardId: 'swsh1-1', name: 'Celebi V', rarity: 'Rare Holo V', hp: 180, retreat: 1, eur: 3 },
  { cardId: 'swsh1-9', name: 'Dhelmise V', rarity: 'Rare Holo V', hp: 220, retreat: 3, eur: 2 },
  { cardId: 'swsh1-10', name: 'Grookey', rarity: 'Common', hp: 60, retreat: 1, eur: 0.2 },
  { cardId: 'swsh1-21', name: 'Eldegoss', rarity: 'Uncommon', hp: 80, retreat: 1, eur: 0.3 },
  { cardId: 'swsh1-44', name: 'Kingler', rarity: 'Rare', hp: 130, retreat: 2, eur: 0.5 },
  { cardId: 'swsh1-77', name: 'Pincurchin', rarity: 'Uncommon', hp: 80, retreat: 2, eur: 0.25 },
  { cardId: 'swsh1-100', name: 'Sudowoodo', rarity: 'Uncommon', hp: 110, retreat: 2, eur: 0.3 },
  { cardId: 'sv01-086', name: 'Gardevoir ex', rarity: 'Double Rare', hp: 310, retreat: 2, eur: 16 },
  { cardId: 'sv01-125', name: 'Koraidon ex', rarity: 'Double Rare', hp: 230, retreat: 0, eur: 8 },
  { cardId: 'sv01-081', name: 'Miraidon ex', rarity: 'Double Rare', hp: 220, retreat: 1, eur: 7 },
  { cardId: 'sv01-124', name: 'Koraidon', rarity: 'Rare', hp: 130, retreat: 2, eur: 0.6 },
  { cardId: 'sv01-080', name: 'Miraidon', rarity: 'Rare', hp: 120, retreat: 1, eur: 0.5 },
  { cardId: 'sv01-227', name: 'Miraidon ex', rarity: 'Ultra Rare', hp: 220, retreat: 1, eur: 22 },
  { cardId: 'sv01-228', name: 'Gardevoir ex', rarity: 'Ultra Rare', hp: 310, retreat: 2, eur: 28 },
  { cardId: 'sv01-231', name: 'Koraidon ex', rarity: 'Ultra Rare', hp: 230, retreat: 0, eur: 18 },
  { cardId: 'sv01-001', name: 'Pineco', rarity: 'Common', hp: 60, retreat: 2, eur: 0.1 },
  { cardId: 'sv01-025', name: 'Toedscool', rarity: 'Common', hp: 50, retreat: 1, eur: 0.15 },
  { cardId: 'sv01-050', name: 'Clawitzer', rarity: 'Uncommon', hp: 120, retreat: 2, eur: 0.2 },
  { cardId: 'sv01-100', name: 'Flittle', rarity: 'Common', hp: 40, retreat: 1, eur: 0.1 },
];
