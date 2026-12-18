// Warcrown on a car screen: everyone flips their top card, the highest takes them all, a tie means war.
// Nothing is secret, so there is no turn cover: each kid taps their own Flip button.
import { apply, cardsHeld, createGame, MODES, rankName, timeUp, type Card, type GameState } from '../../packages/rules/src/index';
import { esc, run, seatsBar, sleep, type Ctx, type Game } from './kit';

const SUIT: Record<string, string> = { s: '♠', h: '♥', d: '♦', c: '♣', j: '★' };
let ctx: Ctx<GameState>;
let showing = false; // a battle's result is on the table

const short = (r: number) => (r <= 10 ? String(r) : rankName(r)[0]);
const cardHtml = (c: Card | null, up = true) => !c || !up ? '<div class="wc back"></div>'
  : `<div class="wc ${c.s === 'h' || c.s === 'd' ? 'red' : ''}"><span class="r">${short(c.r)}</span><span class="s">${SUIT[c.s]}</span></div>`;

const battles = () => (ctx.options.battles === 0 ? 0 : Number(ctx.options.battles) || 26);
const humanIn = (s: GameState) => s.part.some((i) => !s.players[i].bot);

/** Robots flip as soon as a battle (or war) starts. */
function flipBots(s: GameState) {
  for (const i of [...s.part]) if (s.players[i].bot && !s.ready[i] && s.phase.k === 'play') apply(s, i, { t: 'flip' });
}

/** A quick war: after this many battles, cards go back to their owners and most cards wins. */
function checkEnd(s: GameState) {
  if (s.phase.k !== 'play' || !battles() || s.step !== 'battle' || s.flips < battles()) return;
  s.endsAt = Date.now() - 1;
  timeUp(s);
  if ((s.phase as GameState['phase']).k === 'over') s.phase = { k: 'over', reason: `${battles()} battles played: most cards wins` };
  const last = s.log[s.log.length - 1];
  if (last) last.text = `${battles()} battles played: most cards wins.`;
}

function render(s: GameState) {
  const over = s.phase.k === 'over';
  const lanes = s.players.map((p, i) => {
    const mine = s.pile.filter((c) => c.seat === i);
    const shown = s.last && (showing || s.step === 'war') ? s.last.pile.filter((c) => c.seat === i) : mine;
    const won = showing && s.last?.winner === i;
    const can = !over && !showing && !p.bot && s.part.includes(i) && !s.ready[i];
    return `<div class="lane ${won ? 'won' : ''} ${p.out ? 'out' : ''}" style="--sc:${ctx.seats[i].color}">
      <div class="who">${esc(p.name)} <b>${cardsHeld(s, i)}</b></div>
      <div class="cards">${shown.length ? shown.map((c) => cardHtml(c.card, c.up)).join('') : `<div class="deck">${p.deck.length ? '' : '–'}</div>`}</div>
      ${can ? `<button class="bsg-btn flip" data-flip="${i}">Flip!</button>` : `<div class="state">${p.out ? 'Out' : over ? '' : s.ready[i] && !showing ? 'Ready' : ''}</div>`}
    </div>`;
  }).join('');
  const msg = over ? `<b>${esc(s.phase.k === 'over' ? s.phase.reason : '')}</b>`
    : s.step === 'war' && !showing ? `<b>WAR!</b> Tie on ${esc(rankName(s.last?.high || 2))}s. ${s.rules.faceDown} down, then flip!`
    : showing && s.last?.winner != null ? `${esc(s.players[s.last.winner].name)} takes ${s.last.pile.length} cards!`
    : `Everyone flip!${battles() ? ` Battle ${s.flips + 1} of ${battles()}.` : ''}`;
  document.body.innerHTML = `
    <div class="k-top"><div class="k-title">👑 Warcrown</div>${seatsBar(ctx.seats, null, (i) => `<b>${cardsHeld(s, i)}</b>`)}</div>
    <div class="k-msg banner">${msg}</div>
    <div class="lanes n${s.players.length}">${lanes}</div>`;
  document.querySelectorAll<HTMLElement>('[data-flip]').forEach((b) => b.addEventListener('click', () => flip(Number(b.dataset.flip))));
}

async function flip(seat: number) {
  if (ctx.busy) return;
  const s = ctx.state;
  const before = s.seq;
  if (!apply(s, seat, { t: 'flip' }).ok) return;
  if (s.seq !== before) await settle(s);
  else render(s);
  ctx.save();
  if (s.phase.k === 'over') await ctx.done();
}

/** A step resolved: show it, then robots flip for the next one (and play on alone if every kid is out). */
async function settle(s: GameState) {
  ctx.busy = true;
  for (let guard = 0; guard < 6000; guard++) {
    showing = s.last?.result === 'win' || s.phase.k === 'over';
    render(s);
    if (humanIn(s)) await sleep(showing ? 1300 : 900);
    showing = false;
    checkEnd(s);
    if (s.phase.k !== 'play') break;
    const before = s.seq;
    flipBots(s);
    if (s.seq === before) break; // waiting on kids
  }
  ctx.busy = false;
  render(s);
}

const game: Game<GameState> = {
  noCover: true,
  ready: (c) => { ctx = c; },
  create(m) {
    const n = m.seats.length;
    const s = createGame({ rules: { ...MODES[n === 2 ? 'classic' : 'battle'].defaults }, ladder: null, players: m.seats.map((x) => ({ id: `seat${x.seat}`, name: x.name, bot: x.bot, level: 0 })) });
    flipBots(s);
    return s;
  },
  turn: (s) => (s.phase.k === 'over' ? null : s.part.find((i) => !s.players[i].bot && !s.ready[i]) ?? s.part.find((i) => !s.players[i].bot) ?? null),
  result(s) {
    const places = s.players.map((_, i) => s.final!.find((f) => f.seat === i)!.place);
    const stats = s.players.map((p) => ({ cards: p.deck.length, battlesWon: p.battlesWon, warsWon: p.warsWon }));
    return { places, stats, endReason: s.phase.k === 'over' ? s.phase.reason : '', rounds: s.flips };
  },
  status: (s) => `Battle ${s.flips + 1}${battles() ? ` of ${battles()}` : ''} · ${s.players.map((p, i) => `${p.name} ${cardsHeld(s, i)}`).join(', ')}`,
  render: (s) => render(s),
  bot: async () => {},
};
void run(game);
