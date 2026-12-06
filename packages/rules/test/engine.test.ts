import { describe, expect, it } from 'vitest';
import {
  MODES, PRESETS, apply, botAction, canAct, createGame, ladderFor, newDeck, sanitizeTable, timeUp, viewFor,
  type Card, type GameState, type Rules,
} from '../src/index.js';

const players = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}`, bot: i > 0, level: 0 as const }));
const rules = (over: Partial<Rules> = {}): Rules => ({ ...MODES.classic.defaults, ...over });
const c = (r: number, s: Card['s'] = 's'): Card => ({ r, s });

function total(s: GameState) {
  return s.players.reduce((a, p) => a + p.deck.length, 0) + s.pile.length;
}
function flipAll(s: GameState) {
  for (const i of [...s.part]) if (canAct(s, i)) expect(apply(s, i, { t: 'flip' })).toEqual({ ok: true });
}
function play(s: GameState, max = 20000) {
  const n = total(s);
  let guard = 0;
  while (s.phase.k === 'play' && guard++ < max) {
    flipAll(s);
    expect(total(s)).toBe(n);
  }
  return guard;
}

describe('deal', () => {
  it('deals the whole deck evenly and sets leftovers aside', () => {
    for (const n of [2, 3, 4]) {
      const s = createGame({ rules: rules(), ladder: null, players: players(n), seed: 7 });
      const per = Math.floor(52 / n);
      s.players.forEach(p => expect(p.deck.length).toBe(per));
      expect(s.aside.length).toBe(52 - per * n);
    }
    expect(newDeck(true).length).toBe(54);
  });
});

describe('full games', () => {
  const combos: [string, Partial<Rules>, number][] = [];
  for (const faceDown of [1, 3] as const) for (const outRule of ['faceup', 'lose'] as const) for (const jokers of [false, true]) for (const n of [2, 3, 4])
    combos.push([`${n}p ${faceDown} down, ${outRule}${jokers ? ', jokers' : ''}`, { faceDown, outRule, jokers }, n]);
  it.each(combos)('%s: no card is ever lost and someone wins', (_l, over, n) => {
    for (let seed = 1; seed <= 12; seed++) {
      const s = createGame({ rules: rules(over), ladder: null, players: players(n), seed });
      play(s);
      expect(s.phase.k).toBe('over');
      const f = s.final!;
      expect(f.length).toBe(n);
      expect(f.some(x => x.place === 1)).toBe(true);
      expect(f.reduce((a, x) => a + x.cards, 0)).toBe(total(s));
      if (s.phase.k === 'over' && !/draw|flips/.test(s.phase.reason)) {
        const winner = f.find(x => x.place === 1)!;
        expect(winner.cards).toBe(total(s));
        expect(f.filter(x => x.place === 1).length).toBe(1);
      }
    }
  });
});

describe('battles and wars', () => {
  it('the higher card takes both', () => {
    const s = createGame({ rules: rules(), ladder: null, players: players(2), seed: 1 });
    s.players[0].deck = [c(13), c(2), c(3)];
    s.players[1].deck = [c(9), c(4), c(5)];
    flipAll(s);
    expect(s.last!.result).toBe('win');
    expect(s.last!.winner).toBe(0);
    expect(s.players[0].deck.length).toBe(4);
    expect(s.players[1].deck.length).toBe(2);
  });

  it('a tie starts a war: 3 face down, 1 face up, winner takes 10', () => {
    const s = createGame({ rules: rules({ faceDown: 3 }), ladder: null, players: players(2), seed: 1 });
    s.players[0].deck = [c(8), c(2), c(2), c(2), c(14), c(5)];
    s.players[1].deck = [c(8, 'h'), c(3), c(3), c(3), c(10), c(6)];
    flipAll(s);
    expect(s.step).toBe('war');
    expect(s.last!.result).toBe('war');
    expect(canAct(s, 0) && canAct(s, 1)).toBe(true);
    flipAll(s);
    expect(s.last!.result).toBe('win');
    expect(s.last!.winner).toBe(0);
    expect(s.last!.pile.length).toBe(10);
    expect(s.players[0].deck.length).toBe(11);
    expect(s.players[0].warsWon).toBe(1);
  });

  it('1 face-down card per war with the pagat rule', () => {
    const s = createGame({ rules: rules({ faceDown: 1 }), ladder: null, players: players(2), seed: 1 });
    s.players[0].deck = [c(8), c(2), c(14), c(5)];
    s.players[1].deck = [c(8, 'h'), c(3), c(10), c(6)];
    flipAll(s); flipAll(s);
    expect(s.last!.pile.length).toBe(6);
    expect(s.last!.winner).toBe(0);
  });

  it('a war that ties again keeps going', () => {
    const s = createGame({ rules: rules({ faceDown: 1 }), ladder: null, players: players(2), seed: 1 });
    s.players[0].deck = [c(8), c(2), c(9), c(2), c(3), c(7)];
    s.players[1].deck = [c(8, 'h'), c(3), c(9, 'h'), c(4), c(12), c(7)];
    flipAll(s); flipAll(s);
    expect(s.step).toBe('war');
    expect(s.round).toBe(1);
    flipAll(s);
    expect(s.last!.winner).toBe(1);
    expect(s.last!.pile.length).toBe(10);
    expect(s.longestWar).toBe(2);
  });

  it('last card face up: a short player fights the war with their last card', () => {
    const s = createGame({ rules: rules({ faceDown: 3, outRule: 'faceup' }), ladder: null, players: players(2), seed: 1 });
    s.players[0].deck = [c(8), c(2), c(13)];
    s.players[1].deck = [c(8, 'h'), c(3), c(3), c(3), c(10), c(6)];
    flipAll(s); flipAll(s);
    // P0 had 2 cards: 1 face down, the King face up. P1 plays 3 down and a 10.
    expect(s.last!.winner).toBe(0);
    expect(s.players[0].deck.length).toBe(8);
  });

  it('last card face up: a player with no cards left keeps their face-up card in the war', () => {
    const s = createGame({ rules: rules({ faceDown: 1, outRule: 'faceup' }), ladder: null, players: players(2), seed: 1 });
    s.players[0].deck = [c(12)];
    s.players[1].deck = [c(12, 'h'), c(2), c(5), c(7)];
    flipAll(s); flipAll(s);
    // P0's Queen still fights and beats P1's 5.
    expect(s.last!.winner).toBe(0);
  });

  it('lose rule: a player who cannot finish the war loses the game', () => {
    const s = createGame({ rules: rules({ faceDown: 3, outRule: 'lose' }), ladder: null, players: players(2), seed: 1 });
    s.players[0].deck = [c(8), c(2), c(13)];
    s.players[1].deck = [c(8, 'h'), c(3), c(3), c(3), c(10), c(6)];
    flipAll(s); flipAll(s);
    expect(s.phase.k).toBe('over');
    expect(s.final!.find(f => f.place === 1)!.seat).toBe(1);
    expect(s.players[1].deck.length).toBe(9);
  });

  it('both last cards tie: draw, both share first place', () => {
    const s = createGame({ rules: rules({ outRule: 'faceup' }), ladder: null, players: players(2), seed: 1 });
    s.players[0].deck = [c(9)];
    s.players[1].deck = [c(9, 'h')];
    flipAll(s);
    expect(s.phase.k).toBe('over');
    expect(s.final!.every(f => f.place === 1)).toBe(true);
    expect(total(s)).toBe(2);
  });

  it('with 3 players everyone joins the war, not just the tied players', () => {
    const s = createGame({ rules: rules({ mode: 'battle', faceDown: 1 }), ladder: null, players: players(3), seed: 1 });
    s.players[0].deck = [c(10), c(2), c(5), c(9)];
    s.players[1].deck = [c(10, 'h'), c(2), c(6), c(9)];
    s.players[2].deck = [c(4), c(2), c(14), c(9)];
    flipAll(s);
    expect(s.step).toBe('war');
    expect(s.part).toEqual([0, 1, 2]);
    flipAll(s);
    expect(s.last!.winner).toBe(2);
    expect(s.last!.pile.length).toBe(9);
  });

  it('a player with no cards drops out; places follow who lasted longest', () => {
    const s = createGame({ rules: rules({ mode: 'battle' }), ladder: null, players: players(3), seed: 1 });
    s.players[0].deck = [c(14), c(14, 'h')];
    s.players[1].deck = [c(2), c(13)];
    s.players[2].deck = [c(3)];
    flipAll(s);
    expect(s.players[2].out).toBe(true);
    expect(s.part).toEqual([0, 1]);
    flipAll(s);
    expect(s.phase.k).toBe('over');
    expect(s.final!.map(f => [f.seat, f.place])).toEqual([[0, 1], [1, 2], [2, 3]]);
  });
});

describe('flipping', () => {
  it('waits for every player in the battle, and a flip only counts once', () => {
    const s = createGame({ rules: rules(), ladder: null, players: players(2), seed: 3 });
    expect(apply(s, 0, { t: 'flip' }).ok).toBe(true);
    expect(s.flips).toBe(0);
    expect(apply(s, 0, { t: 'flip' }).ok).toBe(false);
    expect(botAction(s, 0, 0)).toBeNull();
    expect(botAction(s, 0, 1)).toEqual({ t: 'flip' });
    apply(s, 1, { t: 'flip' });
    expect(s.flips).toBe(1);
  });

  it('auto-flip can be turned on and off', () => {
    const s = createGame({ rules: rules(), ladder: null, players: players(2), seed: 3 });
    expect(s.players[0].auto).toBe(false);
    expect(s.players[1].auto).toBe(true);
    apply(s, 0, { t: 'auto', on: true });
    expect(s.players[0].auto).toBe(true);
  });
});

describe('blitz', () => {
  it('when time runs out, cards on the table go home and most cards wins', () => {
    const s = createGame({ rules: rules({ mode: 'blitz', minutes: 10 }), ladder: null, players: players(2), seed: 5, now: 1000 });
    expect(s.endsAt).toBe(1000 + 600_000);
    s.players[0].deck = [c(8), c(2), c(2), c(2), c(14), ...Array(20).fill(c(5))];
    s.players[1].deck = [c(8, 'h'), c(3), c(3), c(3), c(10), c(6)];
    flipAll(s);
    expect(s.step).toBe('war');
    expect(timeUp(s, 2000)).toBe(false);
    expect(timeUp(s, 1000 + 600_000)).toBe(true);
    expect(s.final![0]).toEqual({ seat: 0, place: 1, cards: 25 });
    expect(s.final![1]).toEqual({ seat: 1, place: 2, cards: 6 });
  });
});

describe('view', () => {
  it('hides face-down war cards and every pile', () => {
    const s = createGame({ rules: rules(), ladder: null, players: players(2), seed: 1 });
    s.players[0].deck = [c(8), c(2), c(2), c(2), c(14), c(5)];
    s.players[1].deck = [c(8, 'h'), c(3), c(3), c(3), c(10), c(6)];
    flipAll(s); flipAll(s);
    const v = viewFor(s, 0);
    expect(v.last!.pile.filter(p => !p.up).every(p => p.card === null)).toBe(true);
    expect(v.last!.pile.filter(p => p.up).every(p => p.card !== null)).toBe(true);
    expect(JSON.stringify(v)).not.toContain('"deck"');
    expect(v.players[0].count).toBe(11);
  });
});

describe('ranked rules', () => {
  it('only the standard rules are ranked', () => {
    for (const k of Object.keys(PRESETS) as (keyof typeof PRESETS)[]) expect(ladderFor(PRESETS[k].rules)).toBe(k);
    expect(ladderFor({ ...PRESETS.classic.rules, faceDown: 1 })).toBeNull();
    expect(ladderFor({ ...PRESETS.classic.rules, jokers: true })).toBeNull();
    expect(ladderFor({ ...PRESETS.blitz.rules, minutes: 15 })).toBeNull();
  });
  it('cleans up bad table input', () => {
    const t = sanitizeTable({ mode: 'battle', players: 9, faceDown: 7, outRule: 'x', name: '  Hi\u0000 ' });
    expect(t.players).toBe(4);
    expect(t.faceDown).toBe(3);
    expect(t.outRule).toBe('faceup');
    expect(sanitizeTable({ mode: 'classic', players: 4 }).players).toBe(2);
    expect(sanitizeTable({ mode: 'nope' }).mode).toBe('classic');
  });
});
