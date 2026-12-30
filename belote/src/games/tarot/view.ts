// ── Ce que le serveur envoie pour une table de tarot ─────────────────────────
// Miroir de belote-api/src/games/tarot/view.ts, à la main. Le contrat entre les
// deux est le fichier là-bas ; celui-ci n'existe que pour que le tapis soit
// typé, et il ne doit jamais inventer un champ que le serveur n'envoie pas.

export type Phase =
  | 'dealing' | 'bidding' | 'calling' | 'chien' | 'ecart'
  | 'playing' | 'trickEnd' | 'scored';

export type Contract = 'petite' | 'garde' | 'gardeSans' | 'gardeContre';

export const CONTRACT_LABEL: Record<Contract, string> = {
  petite: 'Petite',
  garde: 'Garde',
  gardeSans: 'Garde sans',
  gardeContre: 'Garde contre',
};

/** Ce que chaque contrat coûte et rapporte, dit en une ligne. */
export const CONTRACT_HINT: Record<Contract, string> = {
  petite: 'le chien, ×1',
  garde: 'le chien, ×2',
  gardeSans: 'sans le voir, ×4',
  gardeContre: 'il va contre, ×6',
};

export interface TarotPlayerView {
  seat:      number;
  name:      string;
  avatar:    string;
  isBot:     boolean;
  connected: boolean;
  standIn:   boolean;
  isYou:     boolean;
  cardCount: number;
  tricksWon: number;
  bid:       Contract | 'pass' | null;
  isDealer:  boolean;
  isTaker:   boolean;
  isPartner: boolean;
}

export interface DealScore {
  takerHalf:  number;
  bouts:      number;
  targetHalf: number;
  diffHalf:   number;
  contract:   Contract;
  multiplier: number;
  petitAuBout: 'taker' | 'defense' | null;
  unit:       number;
  delta:      number[];
}

export interface DealRecord {
  taker:    number;
  contract: string;
  gap:      number;
  bouts:    number;
  delta:    number[];
}

export interface TarotView {
  kind:  'tarot';
  phase: Phase;
  seatCount: number;
  dealer: number;
  taker:  number | null;
  contract: Contract | null;
  contractLabel: string | null;

  called:  string | null;
  calledLabel: string | null;
  partner: number | null;

  chien:      string[];
  chienTo:    'taker' | 'defense' | null;
  ecartShown: string[];

  turn:         number;
  turnId:       number;
  turnDeadline: number | null;
  turnTotal:    number | null;
  phaseDeadline: number | null;
  phaseTotal:    number | null;
  serverNow:    number;

  trick:      { seat: number; id: string }[];
  /** Le siège qui emporte le pli, le temps de la pause `trickEnd`. */
  trickWinner: number | null;
  lastTrick:  { seat: number; id: string }[] | null;
  trickCount: number;
  peekingSeat: number | null;
  readySeats:  number[];

  players: (TarotPlayerView | null)[];
  scores:  number[];
  played:  number;
  deals:   number;

  score:     DealScore | null;
  scoreLine: string | null;
  history:   DealRecord[];
  finished:  boolean;
  winner:    number | null;
  allPassed: boolean;

  publicCards: string[];

  you: {
    seat: number;
    hand: string[];
    legal: string[];
    biddable: Contract[];
    callable: string[];
    ecart: { count: number; free: string[]; trumps: string[] } | null;
    isTaker: boolean;
    side: 'taker' | 'defense';
  } | null;
}

/** « Roi de cœur », pour un identifiant de carte. */
const SUIT_LABEL: Record<string, string> = {
  S: 'pique', H: 'cœur', D: 'carreau', C: 'trèfle',
};
const RANK_LABEL: Record<string, string> = {
  '1': 'As', V: 'Valet', C: 'Cavalier', D: 'Dame', R: 'Roi',
};

export function cardLabel(id: string): string {
  if (id === 'EX') return 'l’Excuse';
  if (id.startsWith('A')) return `le ${id.slice(1)} d’atout`;
  const suit = SUIT_LABEL[id.slice(0, 1)] ?? '';
  const rank = id.slice(1);
  return `${RANK_LABEL[rank] ?? rank} de ${suit}`;
}

/** Les demi-points d'un tas, écrits comme on les dit : « 43,5 ». */
export function points(half: number): string {
  return (half / 2).toLocaleString('fr-FR', { maximumFractionDigits: 1 });
}

/** Un écart signé, avec son signe. */
export function signed(n: number): string {
  return n > 0 ? `+${n}` : String(n);
}
