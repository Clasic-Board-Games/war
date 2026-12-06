import { type GameState, type LadderId, type Rules } from '@war/rules';

/** One finished match, as sent to the launcher. Schema documented in docs/launcher-sync.md. */
export interface MatchResult {
  schema: 1;
  matchId: string;
  game: string;
  ranked: boolean;
  ladder: LadderId | null;
  tableName: string;
  rules: Rules;
  startedAt: string;
  endedAt: string;
  endReason: string;
  rounds: number;
  seed: number;
  seats: SeatResult[];
}

export interface SeatResult {
  seat: number;
  /** Launcher player id, or null for a bot seat. */
  playerId: string | null;
  displayName: string;
  bot: boolean;
  botLevel: number | null;
  /** 1 = winner. Equal score (and equal tie-breaks) shares a place. */
  place: number;
  /** Cards held at the end (the winner of a full game holds them all). Named finalCash because that is the launcher's shared score field. */
  finalCash: number;
  /** Always 0: Warcrown has no turn timer. Kept for the launcher's shared schema. */
  timedOutTurns: number;
  /** The player left or dropped and a bot finished the game for them. */
  leftEarly: boolean;
  /** Extra per-seat stats. The launcher stores every numeric key; its manifest decides which it shows. */
  stats: {
    cardsHeld: number; battlesWon: number; warsWon: number; biggestHaul: number; acesWon: number; flips: number; won: number;
  };
}

export interface SeatMeta { left: boolean }

export function buildResult(opts: { matchId: string; game: string; tableName: string; state: GameState; seats: SeatMeta[] }): MatchResult {
  const { state: s } = opts;
  if (s.phase.k !== 'over' || !s.final) throw new Error('Game is not over');
  return {
    schema: 1,
    matchId: opts.matchId,
    game: opts.game,
    ranked: s.ladder !== null,
    ladder: s.ladder,
    tableName: opts.tableName,
    rules: s.rules,
    startedAt: new Date(s.startedAt).toISOString(),
    endedAt: new Date(s.endedAt ?? Date.now()).toISOString(),
    endReason: s.phase.reason,
    rounds: s.flips,
    seed: s.seed,
    seats: s.final.map(f => {
      const p = s.players[f.seat], m = opts.seats[f.seat];
      return {
        seat: f.seat, playerId: p.bot ? null : p.id, displayName: p.name, bot: p.bot,
        botLevel: p.bot ? p.level : null, place: f.place, finalCash: f.cards, timedOutTurns: 0, leftEarly: m?.left ?? false,
        stats: {
          cardsHeld: f.cards, battlesWon: p.battlesWon, warsWon: p.warsWon, biggestHaul: p.biggestHaul, acesWon: p.acesWon,
          flips: s.flips, won: f.place === 1 ? 1 : 0,
        },
      };
    }).sort((a, b) => a.seat - b.seat),
  };
}
