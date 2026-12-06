import { MODES, type LadderId, type Rules } from './modes.js';
import { rankName, rankPlural, type BotLevel, type Card, type Suit } from './types.js';

export interface PlayerInit { id: string; name: string; bot: boolean; level: BotLevel }

export interface PlayerState extends PlayerInit {
  /** Face-down pile. Index 0 is the top card. */
  deck: Card[];
  out: boolean;
  /** 1 = first player knocked out, 2 = second, ... 0 while still in. */
  outOrder: number;
  /** Flip on their own: bots always, people when they turn on Auto-flip. */
  auto: boolean;
  battlesWon: number;
  warsWon: number;
  biggestHaul: number;
  acesWon: number;
}

/** A card on the table. Face-down war cards are hidden from everyone in the view. */
export interface PileCard { seat: number; card: Card; up: boolean; round: number }

/** What the last flip did, for the table animation and the log. */
export interface Play {
  n: number;
  /** Every card on the table for this battle, including earlier war rounds. */
  pile: PileCard[];
  /** The war round this flip played (0 = the battle). */
  round: number;
  result: 'win' | 'war' | 'draw';
  winner: number | null;
  /** The rank that tied (war) or won. */
  high: number;
  /** Players who could not finish the war ('lose' rule). */
  busted: number[];
}

export interface Final { seat: number; place: number; cards: number }
export type Phase = { k: 'play' } | { k: 'over'; reason: string };
export interface LogLine { at: number; seat: number; text: string }

export interface GameState {
  rules: Rules;
  ladder: LadderId | null;
  players: PlayerState[];
  seed: number;
  rng: number;
  startedAt: number;
  endedAt: number | null;
  /** Blitz: when the clock runs out. */
  endsAt: number | null;
  /** Seats playing the current battle or war. */
  part: number[];
  round: number;
  step: 'battle' | 'war';
  pile: PileCard[];
  /** Who has flipped for the current step. */
  ready: boolean[];
  phase: Phase;
  flips: number;
  wars: number;
  longestWar: number;
  biggestHaul: number;
  last: Play | null;
  seq: number;
  outCount: number;
  /** Cards left over when the deck doesn't split evenly (pagat: set aside). */
  aside: Card[];
  final: Final[] | null;
  log: LogLine[];
}

/** A game that somehow runs this long ends on card count (it never should with shuffled pickups). */
export const MAX_FLIPS = 5000;

export type Action = { t: 'flip' } | { t: 'auto'; on: boolean };
export type Result = { ok: true } | { ok: false; error: string };
const err = (error: string): Result => ({ ok: false, error });

function rand(s: GameState) {
  // mulberry32, kept in the state so a game can be replayed from its seed
  let t = (s.rng = (s.rng + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
function shuffle<T>(s: GameState, a: T[]) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand(s) * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

export function newDeck(jokers: boolean): Card[] {
  const d: Card[] = [];
  for (const s of ['s', 'h', 'd', 'c'] as Suit[]) for (let r = 2; r <= 14; r++) d.push({ r, s });
  if (jokers) d.push({ r: 15, s: 'j' }, { r: 15, s: 'j' });
  return d;
}

export function createGame(opts: { rules: Rules; ladder: LadderId | null; players: PlayerInit[]; seed?: number; now?: number }): GameState {
  const now = opts.now ?? Date.now();
  const seed = opts.seed ?? Math.floor(Math.random() * 2 ** 31);
  const n = opts.players.length;
  const s: GameState = {
    rules: opts.rules, ladder: opts.ladder, seed, rng: seed, startedAt: now, endedAt: null,
    endsAt: opts.rules.minutes ? now + opts.rules.minutes * 60_000 : null,
    players: opts.players.map(p => ({ ...p, deck: [], out: false, outOrder: 0, auto: p.bot, battlesWon: 0, warsWon: 0, biggestHaul: 0, acesWon: 0 })),
    part: [], round: 0, step: 'battle', pile: [], ready: Array(n).fill(false), phase: { k: 'play' },
    flips: 0, wars: 0, longestWar: 0, biggestHaul: 0, last: null, seq: 0, outCount: 0, aside: [], final: null, log: [],
  };
  const deck = shuffle(s, newDeck(opts.rules.jokers));
  const per = Math.floor(deck.length / n);
  s.players.forEach((p, i) => { p.deck = deck.slice(i * per, (i + 1) * per); });
  s.aside = deck.slice(per * n);
  s.part = s.players.map((_, i) => i);
  log(s, -1, `Dealt ${per} cards each${s.aside.length ? ` (${s.aside.length} set aside)` : ''}.`);
  return s;
}

function log(s: GameState, seat: number, text: string) {
  s.log.push({ at: Date.now(), seat, text });
  if (s.log.length > 60) s.log.shift();
}

/** Total cards each seat holds right now, counting its cards on the table. */
export function cardsHeld(s: GameState, seat: number) {
  return s.players[seat].deck.length + s.pile.filter(p => p.seat === seat).length;
}

export const canAct = (s: GameState, seat: number) => s.phase.k === 'play' && s.part.includes(seat) && !s.ready[seat];

/** Seats that still have to flip before the table resolves. */
export const waitingOn = (s: GameState) => (s.phase.k === 'play' ? s.part.filter(i => !s.ready[i]) : []);

export function apply(s: GameState, seat: number, a: Action, now = Date.now()): Result {
  if (s.phase.k !== 'play') return err('The game is over');
  const p = s.players[seat];
  if (!p) return err('No such seat');
  if (a?.t === 'auto') {
    if (p.out) return err('You are out of the game');
    p.auto = !!a.on;
    return { ok: true };
  }
  if (a?.t !== 'flip') return err('Unknown move');
  if (!canAct(s, seat)) return err(p.out ? 'You are out of the game' : 'Already flipped. Waiting for the others');
  s.ready[seat] = true;
  if (s.part.every(i => s.ready[i])) resolveStep(s, now);
  return { ok: true };
}

/** Everyone has flipped: play the cards for this step and settle it. */
function resolveStep(s: GameState, now: number) {
  const R = s.rules;
  const busted: number[] = [];
  if (s.step === 'battle') {
    s.round = 0;
    s.pile = [];
    s.part = s.part.filter(i => s.players[i].deck.length > 0);
    for (const i of s.part) s.pile.push({ seat: i, card: s.players[i].deck.shift()!, up: true, round: 0 });
    s.flips++;
  } else {
    s.round++;
    if (R.outRule === 'lose') {
      const need = R.faceDown + 1;
      const short = s.part.filter(i => s.players[i].deck.length < need);
      let bust = short;
      if (short.length === s.part.length) {
        // Everyone is short: the ones with the most cards play what they can (pagat: the first to run out loses).
        const most = Math.max(...s.part.map(i => s.players[i].deck.length));
        bust = s.part.filter(i => s.players[i].deck.length < most);
      }
      for (const i of bust) {
        const p = s.players[i];
        for (const card of p.deck) s.pile.push({ seat: i, card, up: false, round: s.round });
        p.deck = [];
        busted.push(i);
      }
      s.part = s.part.filter(i => !bust.includes(i));
    }
    for (const i of s.part) {
      const d = s.players[i].deck;
      if (!d.length) continue; // 'faceup' rule: the last face-up card keeps fighting
      const k = Math.min(R.faceDown, d.length - 1);
      for (let j = 0; j < k; j++) s.pile.push({ seat: i, card: d.shift()!, up: false, round: s.round });
      s.pile.push({ seat: i, card: d.shift()!, up: true, round: s.round });
    }
  }
  s.seq++;

  if (s.part.length === 1) return win(s, s.part[0], busted, now, 0);
  if (s.part.length === 0) return endDraw(s, now, busted);

  const val = (i: number) => { const ups = s.pile.filter(p => p.seat === i && p.up); return ups.length ? ups[ups.length - 1].card.r : 0; };
  const high = Math.max(...s.part.map(val));
  const top = s.part.filter(i => val(i) === high);
  if (top.length === 1) return win(s, top[0], busted, now, high);

  if (s.part.every(i => s.players[i].deck.length === 0)) return endDraw(s, now, busted, high);
  s.step = 'war';
  s.wars++;
  s.ready = s.players.map(() => false);
  s.last = { n: s.seq, pile: s.pile.map(p => ({ ...p })), round: s.round, result: 'war', winner: null, high, busted };
  log(s, -1, `${s.round ? 'Tied again' : 'Tie'} on ${rankPlural(high)}. War!`);
  if (busted.length) log(s, -1, `${busted.map(i => s.players[i].name).join(' and ')} could not finish the war and ${busted.length > 1 ? 'are' : 'is'} out.`);
  checkFlipCap(s, now);
}

function win(s: GameState, w: number, busted: number[], now: number, high: number) {
  const p = s.players[w];
  const pile = s.pile;
  const cards = shuffle(s, pile.map(c => c.card));
  p.deck.push(...cards);
  p.battlesWon++;
  if (s.round > 0) p.warsWon++;
  p.biggestHaul = Math.max(p.biggestHaul, cards.length);
  p.acesWon += pile.filter(c => c.seat !== w && c.card.r === 14).length;
  s.biggestHaul = Math.max(s.biggestHaul, cards.length);
  s.longestWar = Math.max(s.longestWar, s.round);
  s.last = { n: s.seq, pile: pile.map(c => ({ ...c })), round: s.round, result: 'win', winner: w, high, busted };
  const what = s.round === 0 ? `takes ${cards.length} with ${article(high)} ${rankName(high)}` : `wins ${s.round > 1 ? `a ${s.round}x war` : 'the war'}: +${cards.length} cards`;
  log(s, w, high ? `${p.name} ${what}.` : `${p.name} takes the pile: ${cards.length} cards.`);
  s.pile = [];
  s.step = 'battle';
  s.round = 0;
  // Anyone left with no cards is out. Busted players and those who ran dry in this battle go out together.
  for (const [i, q] of s.players.entries()) {
    if (i !== w && !q.out && q.deck.length === 0) {
      q.out = true;
      q.outOrder = ++s.outCount;
      log(s, i, `${q.name} is out of cards.`);
    }
  }
  s.part = s.players.map((_, i) => i).filter(i => !s.players[i].out);
  s.ready = s.players.map(() => false);
  if (s.part.length === 1) return finish(s, now, `${p.name} captured every card`);
  checkFlipCap(s, now);
}

const article = (r: number) => (r === 8 || r === 14 ? 'an' : 'a');

function checkFlipCap(s: GameState, now: number) {
  if (s.flips >= MAX_FLIPS && s.phase.k === 'play') { returnPile(s); finish(s, now, `${MAX_FLIPS} flips played: most cards wins`, true); }
}

/** Put cards still on the table back under their owners' piles (end of a timed game or a draw). */
function returnPile(s: GameState) {
  for (const c of s.pile) s.players[c.seat].deck.push(c.card);
  s.pile = [];
}

function endDraw(s: GameState, now: number, busted: number[], high = 0) {
  const tied = [...s.part];
  s.last = { n: s.seq, pile: s.pile.map(p => ({ ...p })), round: s.round, result: 'draw', winner: null, high, busted };
  returnPile(s);
  finish(s, now, 'The last cards tied: the game is a draw', false, tied);
}

/** Blitz clock. Call when the time is up: cards on the table go back to their owners and most cards wins. */
export function timeUp(s: GameState, now = Date.now()): boolean {
  if (s.phase.k !== 'play' || !s.endsAt || now < s.endsAt) return false;
  returnPile(s);
  finish(s, now, 'Time is up: most cards wins', true);
  return true;
}

function finish(s: GameState, now: number, reason: string, byCards = false, drawn: number[] = []) {
  s.phase = { k: 'over', reason };
  s.endedAt = now;
  s.part = [];
  s.ready = s.players.map(() => false);
  // Still holding cards ranks above anyone knocked out; among them, more cards is better (equal shares a place).
  // Knocked-out players rank by how long they lasted.
  const score = (i: number) => {
    const p = s.players[i];
    if (drawn.includes(i)) return 1e6;
    if (!p.out) return 1e4 + (byCards || drawn.length ? p.deck.length : 0);
    return p.outOrder;
  };
  const order = s.players.map((_, i) => i).sort((a, b) => score(b) - score(a));
  s.final = order.map(seat => ({ seat, place: 1 + order.filter(o => score(o) > score(seat)).length, cards: s.players[seat].deck.length }));
  log(s, -1, `${reason}.`);
}

/** Bots and Auto-flip seats always just flip: War has no choices to make. */
export function botAction(s: GameState, _level: BotLevel, seat: number): Action | null {
  return canAct(s, seat) ? { t: 'flip' } : null;
}

export const modeLabel = (s: GameState) => MODES[s.rules.mode].label;
