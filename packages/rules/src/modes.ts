import type { ModeId } from './types.js';

/** Everything the host can set for a table. Only the keys in RULE_KEYS decide whether a table is ranked. */
export interface Rules {
  mode: ModeId;
  /** Cards each player puts face down in a war before the face-up card. 1 is the pagat.com rule, 3 is the common family rule. */
  faceDown: 1 | 3;
  /**
   * Running short of cards during a war.
   * 'faceup': your last card is turned face up and fights the rest of that war (pagat option 2).
   * 'lose': if you can't finish the war you lose (or drop out with 3–4 players) (pagat option 1).
   */
  outRule: 'faceup' | 'lose';
  /** Two jokers that beat aces. */
  jokers: boolean;
  /** Blitz: minutes on the clock. When time runs out, most cards wins. 0 = play until one player has every card. */
  minutes: 0 | 10 | 15;
}

export interface TableSettings extends Rules { name: string; players: number; ranked: boolean }

export const RULE_KEYS = ['mode', 'faceDown', 'outRule', 'jokers', 'minutes'] as const satisfies readonly (keyof Rules)[];

export interface ModeDef {
  id: ModeId;
  label: string;
  blurb: string;
  minutes: string;
  minPlayers: number;
  maxPlayers: number;
  defaults: Rules;
}

const base = { faceDown: 3 as const, outRule: 'faceup' as const, jokers: false, minutes: 0 as const };

export const MODES: Record<ModeId, ModeDef> = {
  classic: {
    id: 'classic', label: 'Classic War', blurb: 'Head to head. Win every card to take the crown.', minutes: '10–30', minPlayers: 2, maxPlayers: 2,
    defaults: { ...base, mode: 'classic' },
  },
  battle: {
    id: 'battle', label: 'Battle Royale', blurb: '3 or 4 players. Everyone joins every war. Last one holding cards wins.', minutes: '10–25', minPlayers: 3, maxPlayers: 4,
    defaults: { ...base, mode: 'battle' },
  },
  blitz: {
    id: 'blitz', label: 'Blitz', blurb: 'Against the clock. Most cards when time runs out wins.', minutes: '10', minPlayers: 2, maxPlayers: 4,
    defaults: { ...base, mode: 'blitz', minutes: 10 },
  },
};

export type LadderId = ModeId;
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 4;

/** Ranked presets: one per mode with the standard rules. Each has its own ladder. */
export const PRESETS: Record<LadderId, { label: string; desc: string; rules: Rules }> = Object.fromEntries(
  Object.values(MODES).map(m => [m.id, { label: m.label, desc: m.blurb, rules: m.defaults }]),
) as Record<LadderId, { label: string; desc: string; rules: Rules }>;

const clamp = (v: unknown, lo: number, hi: number, d: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : d;
};

/** Turn untrusted input (from a host's browser) into valid rules. Unknown keys are dropped. */
export function sanitizeRules(input: any): Rules {
  const i = input ?? {};
  const mode: ModeId = i.mode in MODES ? i.mode : 'classic';
  const d = MODES[mode].defaults;
  return {
    mode,
    faceDown: Number(i.faceDown) === 1 ? 1 : Number(i.faceDown) === 3 ? 3 : d.faceDown,
    outRule: i.outRule === 'lose' ? 'lose' : i.outRule === 'faceup' ? 'faceup' : d.outRule,
    jokers: typeof i.jokers === 'boolean' ? i.jokers : d.jokers,
    minutes: mode === 'blitz' ? (Number(i.minutes) === 15 ? 15 : 10) : 0,
  };
}

export function sanitizeTable(input: any): TableSettings {
  const rules = sanitizeRules(input);
  const M = MODES[rules.mode];
  const name = String(input?.name ?? 'My table').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40) || 'My table';
  return { ...rules, name, players: clamp(input?.players, M.minPlayers, M.maxPlayers, M.minPlayers), ranked: input?.ranked !== false };
}

const rulesKey = (r: Rules) => JSON.stringify(RULE_KEYS.map(k => r[k]));

/** A table is ranked only when its rules exactly match its mode's preset. Returns that ladder. */
export function ladderFor(r: Rules): LadderId | null {
  return r.mode in PRESETS && rulesKey(PRESETS[r.mode].rules) === rulesKey(r) ? r.mode : null;
}

/** Plain-language summary of the rules, shown before joining a table. */
export function rulesSummary(r: Rules): string[] {
  const M = MODES[r.mode];
  const out = [`${M.label}: ${M.blurb}`];
  out.push(`One ${r.jokers ? '54-card deck with 2 jokers (jokers beat aces)' : '52-card deck'}, dealt out evenly face down. Ace is high, suits don't matter.`);
  out.push('Everyone flips their top card at once. The highest card takes them all, to the bottom of the pile.');
  out.push(`A tie means war: ${r.faceDown === 1 ? '1 card' : '3 cards'} face down, then 1 face up. The highest new card takes the whole pile.${r.mode === 'battle' ? ' Everyone at the table joins the war.' : ''}`);
  out.push(r.outRule === 'faceup' ? 'Short of cards in a war? Your last card is turned up and fights the rest of that war.' : "Short of cards in a war? You can't finish it, so you're out.");
  out.push(r.minutes ? `${r.minutes} minutes on the clock. When it runs out, most cards wins.` : 'Win every card to win the game.');
  return out;
}
