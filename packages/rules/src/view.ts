import { cardsHeld, type Final, type GameState, type LogLine, type Phase, type PileCard } from './engine.js';
import type { LadderId, Rules } from './modes.js';
import type { Card } from './types.js';

/** A card on the table as players see it: face-down war cards carry no card. */
export interface PileView { seat: number; up: boolean; round: number; card: Card | null }
export interface PlayView { n: number; pile: PileView[]; round: number; result: 'win' | 'war' | 'draw'; winner: number | null; high: number; busted: number[] }

export interface PlayerView {
  name: string; bot: boolean; level: number;
  /** Cards in their face-down pile. */
  count: number;
  /** Cards they hold in total, including their cards on the table. */
  held: number;
  out: boolean; ready: boolean; auto: boolean; battlesWon: number; warsWon: number;
}

export interface GameView {
  rules: Rules;
  ladder: LadderId | null;
  players: PlayerView[];
  part: number[];
  round: number;
  step: 'battle' | 'war';
  pile: PileView[];
  last: PlayView | null;
  phase: Phase;
  flips: number;
  wars: number;
  longestWar: number;
  biggestHaul: number;
  total: number;
  endsAt: number | null;
  serverNow: number;
  final: Final[] | null;
  log: LogLine[];
  you: { seat: number; canAct: boolean; auto: boolean } | null;
}

const hide = (p: PileCard): PileView => ({ seat: p.seat, up: p.up, round: p.round, card: p.up ? p.card : null });

/** What one seat (or a spectator, seat null) may see. Nobody sees the order of any pile or face-down war cards. */
export function viewFor(s: GameState, seat: number | null, now = Date.now()): GameView {
  return {
    rules: s.rules, ladder: s.ladder,
    players: s.players.map((p, i) => ({
      name: p.name, bot: p.bot, level: p.level, count: p.deck.length, held: cardsHeld(s, i), out: p.out,
      ready: !!s.ready[i], auto: p.auto, battlesWon: p.battlesWon, warsWon: p.warsWon,
    })),
    part: s.part, round: s.round, step: s.step, pile: s.pile.map(hide),
    last: s.last ? { ...s.last, pile: s.last.pile.map(hide) } : null,
    phase: s.phase, flips: s.flips, wars: s.wars, longestWar: s.longestWar, biggestHaul: s.biggestHaul,
    total: s.players.reduce((a, p) => a + p.deck.length, 0) + s.pile.length,
    endsAt: s.endsAt, serverNow: now, final: s.final, log: s.log.slice(-30),
    you: seat === null || !s.players[seat] ? null : { seat, canAct: s.phase.k === 'play' && s.part.includes(seat) && !s.ready[seat], auto: s.players[seat].auto },
  };
}
