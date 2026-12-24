import type { Room } from 'colyseus.js';
import { MODES, rankName, rankPlural, type Card, type GameView, type PileView, type PlayView } from '@war/rules';
import { forget, net, remember, type ChatLine, type TableInfo } from './net.js';
import { app, seatColors } from './state.js';
import { $, $$, ask, closeModal, esc, toast } from './ui.js';
import { voice } from './voice.js';
import { AvDock } from './av-dock.js';
import { bridge } from './launcher-bridge.js';
import { cardBack, gameLook, onLooksChange, shade, styleTag, tableTheme, wantLooks } from './cosmetics.js';
import { rankDelta, rankTag } from './rank-badge.js';

let room: Room | null = null;
let T: TableInfo | null = null;
let chat: ChatLine[] = [];
let ratings: any = null;
let result: any = null;
let resultShown = '';
let voiceTried = '';
let lastLogAt = 0;
let clockT = 0;
let clockSkew = 0;

/* ------------------------------------------------------------------ table geometry */

/** The felt is 860 x 540 in its own units; cards are 84 x 118. You always sit at the bottom. */
const W = 860, H = 540, CW = 84, CH = 118;
interface Spot { deck: [number, number]; slot: [number, number]; dir: [number, number] }
const B: Spot = { deck: [176, 392], slot: [388, 382], dir: [106, 0] };
const TOP: Spot = { deck: [600, 30], slot: [388, 40], dir: [106, 0] };
const LEFT: Spot = { deck: [22, 120], slot: [176, 211], dir: [60, 0] };
const RIGHT: Spot = { deck: [754, 302], slot: [600, 211], dir: [-60, 0] };
const LAYOUTS: Record<number, Spot[]> = { 2: [B, TOP], 3: [B, LEFT, RIGHT], 4: [B, LEFT, TOP, RIGHT] };

/** Where each seat sits: seat order goes round the table starting from you at the bottom. */
function spots(v: GameView): Spot[] {
  const n = v.players.length, me = you() ?? 0, L = LAYOUTS[n] ?? LAYOUTS[4];
  return v.players.map((_, i) => L[(i - me + n) % n]);
}

const CROWN = '<svg viewBox="0 0 40 30" aria-hidden="true"><path d="M3 25 L6 7 L14 16 L20 3 L26 16 L34 7 L37 25 Z" fill="#f2b632" stroke="#5e0b11" stroke-width="1.6" stroke-linejoin="round"/></svg>';
const SUIT: Record<string, string> = { s: '♠︎', h: '♥︎', d: '♦︎', c: '♣︎', j: '' };
const RANK: Record<number, string> = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A', 15: '★' };

function faceHtml(c: Card) {
  const r = RANK[c.r] ?? String(c.r), s = SUIT[c.s], cls = c.s === 'j' ? 'jk' : c.s === 'h' || c.s === 'd' ? 'red' : 'blk';
  const face = c.r >= 11 && c.r <= 13;
  const mid = face
    ? `<span class="mid"><svg viewBox="0 0 40 30" aria-hidden="true"><path d="M3 25 L6 7 L14 16 L20 3 L26 16 L34 7 L37 25 Z" fill="#f2b632" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg><span style="font-size:52px">${r}</span></span>`
    : `<span style="font-size:${c.r === 14 || c.r === 15 ? 64 : 46}px;line-height:1">${c.r === 15 ? '★' : s}</span>`;
  return `<div class="fc ${cls}" aria-label="${esc(rankName(c.r))}"><span class="cr">${r}<i>${s}</i></span>${mid}<span class="cr br">${r}<i>${s}</i></span></div>`;
}

/* ------------------------------------------------------------------ animation state */

/** What the felt is showing. The server has already settled each flip; the client plays it out. */
const anim = {
  n: -1,
  cards: [] as PileView[],
  /** Index in `cards` from which cards are new (they fly in). */
  freshFrom: 0,
  round: 0,
  phase: 'idle' as 'idle' | 'fly' | 'show' | 'collect',
  winner: null as number | null,
  play: null as PlayView | null,
  timers: [] as number[],
};
const busy = () => anim.phase === 'fly' || anim.phase === 'show' || anim.phase === 'collect';
const motionOk = () => !(typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
function clearAnim() { anim.timers.forEach(clearTimeout); anim.timers = []; }
function later(ms: number, f: () => void) { anim.timers.push(window.setTimeout(f, motionOk() ? ms : Math.min(ms, 60))); }

const V = () => T?.view ?? null;
const you = () => (T?.you ?? null) as number | null;
const colors = () => (V() ? seatColors(V()!.players.length, you()) : []);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
/** Replace an element's HTML only when it changed, so a tap in progress isn't lost to a re-render. */
function put(sel: string, html: string) { const el = $(sel); if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; } }

export const currentRoom = () => room;
export const inTable = () => !!room;

/* ------------------------------------------------------------------ joining */

export async function enter(r: Room) {
  if (room && room !== r) await leave(false);
  room = r; T = null; chat = []; ratings = null; result = null; resultShown = ''; voiceTried = ''; lastLogAt = 0;
  clearAnim(); anim.n = -1; anim.cards = []; anim.phase = 'idle';
  remember(r);
  r.onMessage('table', (t: TableInfo) => { T = t; render(); });
  r.onMessage('chat', (l: ChatLine) => { chat.push(l); chat = chat.slice(-200); renderChat(); });
  r.onMessage('chatHistory', (ls: ChatLine[]) => { chat = ls; renderChat(); });
  r.onMessage('error', (m: string) => toast(m));
  r.onMessage('notice', (m: string) => toast(m));
  r.onMessage('result', (res: any) => { result = res; if (!busy()) showResult(); });
  r.onMessage('ratings', (rr: any) => { ratings = rr; if (resultShown) showResult(true); });
  r.onMessage('pong', () => {});
  r.onLeave(code => {
    if (room !== r) return;
    room = null; T = null; forget(); bridge.setTable(null); void voice.leave();
    if (code === 4001) toast('The host removed you from the table.');
    else if (code > 1000) toast('Disconnected from the table.');
    renderEmpty();
  });
  location.hash = 'play';
}

export async function leave(goLobby = true) {
  const r = room;
  room = null; T = null; forget(); bridge.setTable(null);
  clearAnim();
  await voice.leave();
  closeModal();
  if (r) await r.leave(true).catch(() => {});
  renderEmpty();
  if (goLobby) location.hash = 'lobby';
}

export async function tryResume() {
  const r = await net.resume();
  if (r) await enter(r);
  return !!r;
}

function renderEmpty() {
  $('#empty').hidden = false; $('#waiting').hidden = true; $('#game').classList.add('idle');
  document.body.classList.remove('talk');
  clearInterval(clockT);
}

/* ------------------------------------------------------------------ voice */

/** The table's voice key while this player is seated at a game in progress. */
const voiceSeat = () => (T && !T.spectator && T.you !== null && T.status === 'playing' ? `table:${T.roomId}` : null);
let dock: AvDock | null = null;

async function syncVoice() {
  if (!T || T.spectator || T.you === null) { if (voice.key.startsWith('table:')) await voice.leave(); renderMic(); return; }
  const key = `table:${T.roomId}`;
  if (T.status === 'playing' && voice.key !== key && voiceTried !== key) {
    voiceTried = key; // one attempt per table, so a server without voice isn't asked on every flip
    await dock?.connect(false); // the MIC and CAM buttons try again
  }
  renderMic();
}

function renderMic() { dock?.render(); }

/* ------------------------------------------------------------------ render */

function render() {
  if (!T) return;
  $('#empty').hidden = true;
  $('#game').classList.remove('idle');
  renderWaiting();
  void syncVoice();
  const v = T.view;
  if (!v) return;
  $('#game').classList.toggle('spectate', !!T.spectator);
  clockSkew = v.serverNow - Date.now();
  takePlay(v);
  renderAll(v);
}

function renderAll(v: GameView) {
  fit();
  renderRail(v);
  renderDecks(v);
  renderPile(v);
  renderSide(v);
  renderLog(v);
  renderClock(v);
}

/** Scale the 860 x 540 felt to fit the space it has. */
function fit() {
  const wrap = $('#stageWrap'), w = wrap.clientWidth, h = wrap.clientHeight;
  if (!w || !h) return;
  const k = Math.min(w / (W + 40), h / (H + 70));
  $('#stage').style.transform = `translate(-50%, -50%) translateY(${-h * 0.02}px) scale(${k})`;
}

/** A new flip arrived from the server: play it out on the felt. */
function takePlay(v: GameView) {
  const p = v.last;
  if (!p || p.n === anim.n) {
    // Nothing new: keep showing what's on the table (for example after a reconnect in the middle of a war).
    if (!busy()) { anim.cards = v.pile; anim.freshFrom = v.pile.length; anim.round = v.round; anim.winner = null; anim.play = null; }
    return;
  }
  const first = anim.n === -1 && v.flips > 0 && T?.status !== 'playing';
  clearAnim();
  anim.n = p.n; anim.play = p; anim.round = p.round; anim.winner = null;
  anim.cards = p.pile;
  // Cards from earlier war rounds are already on the table; only this round's cards fly in.
  anim.freshFrom = first ? p.pile.length : p.pile.findIndex(c => c.round === p.round);
  if (anim.freshFrom < 0) anim.freshFrom = p.pile.length;
  anim.phase = 'fly';
  stamp('');
  message('');
  const downs = p.pile.filter(c => c.round === p.round && !c.up).length;
  const flyMs = 600 + Math.min(4, downs) * 140;
  later(flyMs, () => {
    if (p.result === 'war') {
      anim.phase = 'idle';
      stamp('WAR!');
      message(`${p.round ? 'Tied again' : 'Tie'} on ${rankPlural(p.high)}. Go to war!`);
      if (p.busted.length) message(`${p.busted.map(i => name(i)).join(' and ')} can't finish the war!`);
    } else if (p.result === 'draw') {
      anim.phase = 'idle';
      stamp('DRAW', true);
      message('The last cards tied. Nobody can go on.');
      if (result) later(1200, () => showResult());
    } else {
      anim.phase = 'show';
      anim.winner = p.winner;
      const w = p.winner!, n = p.pile.length;
      message(p.round ? `${name(w)} ${w === you() ? 'win' : 'wins'} the war! +${n} cards` : p.high ? `${name(w)} ${w === you() ? 'take' : 'takes'} it: ${rankName(p.high)} is high` : `${name(w)} ${w === you() ? 'take' : 'takes'} the pile`);
      if (p.round >= 1 && w === you()) stamp('+' + n, true);
      later(750, () => {
        anim.phase = 'collect';
        if (V()) renderAll(V()!);
        later(560, () => {
          anim.phase = 'idle';
          anim.cards = V()?.pile ?? [];
          anim.freshFrom = anim.cards.length;
          anim.winner = null;
          stamp('');
          if (V()) renderAll(V()!);
          if (result && V()?.phase.k === 'over') showResult();
        });
      });
    }
    if (V()) renderAll(V()!);
  });
}

const name = (i: number) => (i === you() ? 'You' : V()?.players[i]?.name ?? '');

function message(text: string) {
  $('#msg').innerHTML = text ? `<span>${esc(text)}</span>` : '';
}
function stamp(text: string, gold = false) {
  $('#stampHost').innerHTML = text ? `<div class="stamp${gold ? ' gold' : ''}">${esc(text)}</div>` : '';
}

/** Cards each seat shows in its deck right now: while a win is still playing out, the winner's new cards aren't in yet. */
function shownCount(v: GameView, i: number) {
  const n = v.players[i].count;
  if (busy() && anim.play?.result === 'win' && anim.play.winner === i) return Math.max(0, n - anim.play.pile.length);
  return n;
}

function renderRail(v: GameView) {
  const cols = colors(), over = v.phase.k === 'over', total = v.total || 52;
  $('#modeName').textContent = MODES[v.rules.mode].label;
  put('#players', v.players.map((p, i) => {
    const s = T!.seats[i], n = shownCount(v, i);
    const status = p.out ? 'Out of cards' : over ? '' : s && !s.bot && (!s.connected || s.autopilot) ? (s.autopilot ? 'Bot flipping' : 'Reconnecting…') : v.part.includes(i) ? (p.ready ? 'Flipped' : p.auto ? 'Auto-flip' : 'Ready to flip') : '';
    return `<div class="pl${anim.winner === i ? ' won' : ''}${p.out ? ' out' : ''}" style="--pc:${cols[i]}">
      <div class="top"><b title="${esc(p.name)}">${rankTag(p.bot ? null : T!.seats[i]?.id)}${esc(i === you() ? 'You' : p.name)}${p.bot ? ' · bot' : ''}</b><span class="n">${n}</span></div>
      <small class="${p.ready && !over ? 'go' : ''}">${esc(status)}</small><div class="bar"><i style="width:${Math.round((100 * n) / total)}%"></i></div></div>`;
  }).join(''));
  put('#tally', `<span>Flips <b>${v.flips}</b></span><span>Wars <b>${v.wars}</b></span>`);
}

// Each player's deck in their Warcrown deck (or their table card back) from the launcher Locker.
function applyBacks() {
  if (!T) return;
  tableTheme(T.seats.find(s => s.host && !s.bot)?.id, (t, felt) => `#felt { background: ${felt}; box-shadow: inset 0 0 0 16px ${t.rim}, inset 0 0 0 19px ${shade(t.rim, 0.25)}, inset 0 0 90px rgba(0,0,0,.45), 0 50px 60px rgba(0,0,0,.5); } .feltmark { fill: ${t.accent}; }`);
  const ids = T.seats.map(s => (s.bot ? undefined : s.id));
  wantLooks(ids);
  const css = ids.map((id, i) => {
    const deck = gameLook(id)?.a as string[] | undefined;
    const sel = `.deck[data-seat="${i}"] .lay, .cd[data-s="${i}"] .bk`;
    if (deck) return `${sel} { background: ${deck[0]} repeating-linear-gradient(45deg, transparent 0 6px, rgba(255,255,255,.08) 6px 7px); border-color: ${deck[1]}; box-shadow: 0 1px 0 ${shade(deck[0], -0.5)}; } ${sel} svg * { fill: ${deck[1]}; }`;
    const back = cardBack(id);
    return back ? `${sel} { background: url("${back.url}") center / 100% 100%; border-color: #fff; } ${sel} svg { display: none; }` : '';
  }).join('\n');
  styleTag('wcBacks', css || null);
}
onLooksChange(() => applyBacks());

function renderDecks(v: GameView) {
  applyBacks();
  const S = spots(v), cols = colors();
  put('#decks', v.players.map((p, i) => {
    const n = shownCount(v, i), L = Math.min(12, Math.ceil(n / 4)), [x, y] = S[i].deck;
    const mine = i === you(), can = mine && canFlip(v);
    const layers = Array.from({ length: L }, (_, j) => `<div class="lay" style="transform:translateZ(${(j * 1.3).toFixed(1)}px)">${j === L - 1 ? CROWN : ''}</div>`).join('');
    return `<div class="deck${mine ? ' mine' : ''}${can ? ' can' : ''}${p.out ? ' out' : ''}" data-seat="${i}" style="left:${x}px;top:${y}px"><div class="slot"></div>${layers}<p class="tag"><i style="color:${cols[i]}">●</i>${esc(mine ? 'You' : p.name)} · ${n}</p></div>`;
  }).join(''));
}

function renderPile(v: GameView) {
  const S = spots(v), R = anim.round;
  const html = anim.cards.map((c, idx) => {
    const g = S[c.seat];
    if (!g) return '';
    const t = c.up ? c.round : c.round - 0.5;
    let x = g.slot[0] + g.dir[0] * (t - R / 2), y = g.slot[1] + g.dir[1] * (t - R / 2);
    if (!c.up) {
      // Fan the face-down cards of one round a little.
      const same = anim.cards.filter(o => o.seat === c.seat && o.round === c.round && !o.up);
      const j = same.indexOf(c);
      x += (j - (same.length - 1) / 2) * 8; y -= j * 3;
    }
    const fresh = idx >= anim.freshFrom && anim.phase === 'fly';
    const seatFresh = anim.cards.slice(anim.freshFrom, idx).filter(o => o.seat === c.seat).length;
    let style = `left:${x}px;top:${y}px;--fx:${g.deck[0] - x}px;--fy:${g.deck[1] - y}px;--mid:${c.up ? '100deg' : '180deg'};--end:${c.up ? '0deg' : '180deg'};--dl:${(seatFresh * 0.14 + (c.up && seatFresh ? 0.08 : 0)).toFixed(2)}s;--z:${(idx * 0.8 + 1).toFixed(1)}px;`;
    if (anim.phase === 'collect' && anim.winner !== null) { const d = S[anim.winner].deck; style += `left:${d[0]}px;top:${d[1]}px;opacity:.1;`; }
    const win = (anim.phase === 'show' || anim.phase === 'collect') && c.up && c.round === R && c.seat === anim.winner;
    return `<div class="cd${fresh ? ' fly' : ''}${win ? ' win' : ''}" data-s="${c.seat}" style="${style}">${c.card ? faceHtml(c.card) : '<div class="fc"></div>'}<div class="bk">${CROWN}</div></div>`;
  }).join('');
  // Rebuilding the cards restarts their animation, so only touch the DOM when the set or the phase changed.
  const key = `${anim.n}|${anim.phase}|${anim.cards.length}|${anim.winner}|${you()}|${v.players.length}`;
  const el = $('#pile');
  if (el.dataset.key !== key) {
    if (anim.phase === 'collect' && el.dataset.key?.startsWith(`${anim.n}|show`)) {
      // Slide the cards that are already there into the winner's deck instead of redrawing them.
      const d = S[anim.winner!].deck;
      $$('.cd', el).forEach(c => { c.classList.remove('fly'); c.style.left = `${d[0]}px`; c.style.top = `${d[1]}px`; c.style.opacity = '.1'; });
    } else if (anim.phase === 'show' && el.dataset.key?.startsWith(`${anim.n}|fly`)) {
      $$('.cd', el).forEach((c, i) => { const card = anim.cards[i]; c.classList.toggle('win', !!card && card.up && card.round === R && card.seat === anim.winner); });
    } else el.innerHTML = html;
    el.dataset.key = key;
  }
}

function canFlip(v: GameView) {
  return T?.status === 'playing' && !!v.you?.canAct && !busy() && !v.you.auto;
}

function renderSide(v: GameView) {
  const btn = $<HTMLButtonElement>('#flipBtn'), me = v.you, over = v.phase.k === 'over';
  const war = v.step === 'war';
  btn.textContent = over ? 'GAME OVER' : war ? 'GO TO WAR' : 'FLIP';
  btn.classList.toggle('war', war && canFlip(v));
  btn.disabled = !canFlip(v);
  btn.hidden = !!T!.spectator;
  const waiting = v.part.filter(i => !v.players[i].ready && i !== me?.seat).map(i => v.players[i].name);
  $('#flipNote').textContent = T!.spectator ? 'You are watching this table.' : over ? '' : !me ? '' : v.players[me.seat].out ? 'You are out of cards. Watching the rest.'
    : me.auto ? 'Auto-flip is on. Tap it to flip yourself.' : busy() ? '' : me.canAct ? (war ? `Put ${v.rules.faceDown === 1 ? '1 card' : '3 cards'} down and 1 up.` : 'Tap your deck or Flip.')
    : waiting.length ? `Waiting for ${waiting.join(', ')}` : '';
  const ab = $<HTMLButtonElement>('#autoBtn');
  ab.hidden = !!T!.spectator || !me || v.players[me.seat].out || over;
  ab.classList.toggle('on', !!me?.auto);
  ab.setAttribute('aria-pressed', String(!!me?.auto));
  ab.querySelector('span')!.textContent = me?.auto ? 'Auto-flip on' : 'Auto-flip off';
  const lines = v.log.filter(l => l.seat >= 0 || /War|tied|draw|Time/i.test(l.text)).slice(-6).reverse();
  put('#battleLog', lines.map(l => `<span>${esc(l.text).replace(/(\+\d+ cards|takes \d+)/, '<em>$1</em>')}</span>`).join(''));
}

function renderClock(v: GameView) {
  const el = $('#clock');
  clearInterval(clockT);
  el.hidden = !v.endsAt;
  if (!v.endsAt) return;
  const tick = () => {
    const left = Math.max(0, v.endsAt! - (Date.now() + clockSkew));
    const m = Math.floor(left / 60000), s = Math.floor((left % 60000) / 1000);
    el.textContent = v.phase.k === 'over' ? 'Time' : `${m}:${String(s).padStart(2, '0')}`;
    el.classList.toggle('low', left < 60000);
  };
  tick();
  if (v.phase.k !== 'over') clockT = window.setInterval(tick, 500);
}

function renderLog(v: GameView) {
  const last = v.log[v.log.length - 1]?.at ?? 0;
  if (last === lastLogAt) return;
  lastLogAt = last;
  $('#log').innerHTML = v.log.map(l => `<div${l.seat < 0 ? ' class="sys"' : ''}>${esc(l.text)}</div>`).join('');
  $('#log').scrollTop = 1e6;
}

function renderChat() {
  const f = $('#gchat');
  f.innerHTML = chat.map(m => m.sys ? `<div class="sys">${esc(m.text)}</div>` : voice.blocked.has(m.id) ? '<div class="sys">Message from a blocked player hidden.</div>' : `<div><b>${esc(m.name)}${m.spectator ? ' (watching)' : ''}</b> ${esc(m.text)}</div>`).join('');
  f.scrollTop = f.scrollHeight;
}

/** Tell the launcher which table you sit at, so friends you invite land here and show up below. */
function reportTable() {
  const t = T;
  if (!t || t.spectator || t.you === null) { bridge.setTable(null); return; }
  const people = t.seats.filter(s => !s.bot).length;
  bridge.setTable({ id: t.roomId, name: t.settings.name, status: t.status === 'waiting' ? 'waiting' : t.status === 'over' ? 'over' : 'playing', host: !!t.seats[t.you]?.host, openSeats: Math.max(0, t.settings.players - people) });
}

function renderWaiting() {
  const t = T!;
  reportTable();
  const w = $('#waiting');
  w.hidden = t.status !== 'waiting';
  if (w.hidden) return;
  const invited = bridge.invited(t.roomId, t.seats.map(s => s.id)).filter(i => i.status !== 'declined').length;
  const host = t.seats[t.you ?? -1]?.host;
  $('#wTitle').textContent = `${t.settings.name}: waiting for players`;
  put('#wSeats', t.seats.map((s, i) => `<div class="seatrow"><span class="lb-who"><span class="dot ${s.connected ? '' : 'off'}"></span>${s.bot ? '' : bridge.avatarImg(s.id, s.name) + rankTag(s.id)}${esc(s.name)}${s.bot ? ' <span class="note">bot</span>' : ''}${s.host ? ' <span class="tag">host</span>' : ''}</span>${host && s.bot ? `<button class="pm" data-rm="${i}">Remove</button>` : ''}</div>`).join('') +
    bridge.invitedHtml(t.roomId, t.seats.map(s => s.id)) +
    Array.from({ length: Math.max(0, t.settings.players - t.seats.length - invited) }, () => '<div class="seatrow note">Empty seat: a bot fills it when the cards are dealt</div>').join(''));
  $('#wRules').innerHTML = t.summary.map(x => `<li>${esc(x)}</li>`).join('');
  $('#wHost').hidden = !host;
  put('#wInvite', t.spectator ? '' : bridge.inviteButtonHtml('Invite friends'));
  $('#wNote').textContent = host ? 'Family members can join from the lobby. Deal now and bots fill the empty seats.' : t.spectator ? 'You will watch once the host deals.' : 'Waiting for the host to deal the cards.';
  const lad = t.ladder ? MODES[t.ladder as keyof typeof MODES]?.label : null;
  $('#wRank').textContent = lad ? `Ranked on the ${lad} ladder. Ranks move when two or more people play.` : 'Casual game: ranks do not change.';
}

/* ------------------------------------------------------------------ results */

function showResult(update = false) {
  const v = V();
  if (!result || !T || !v?.final) return;
  if (resultShown === result.matchId && !update) return;
  resultShown = result.matchId;
  const cols = colors();
  const order = [...v.final].sort((a, b) => a.place - b.place);
  const mine = order.find(f => f.seat === T!.you);
  const delta = (seat: number) => { const pid = result.seats.find((s: any) => s.seat === seat)?.playerId; const r = ratings?.ratings?.find((x: any) => x.playerId === pid); return rankDelta(r); };
  const ord = ['', '1st', '2nd', '3rd', '4th'];
  const draw = order.filter(f => f.place === 1).length > 1;
  const title = draw ? 'Draw!' : T.spectator ? `${esc(v.players[order[0].seat].name)} wins` : mine?.place === 1 ? 'Victory!' : `You finished ${ord[mine?.place ?? 0] ?? ''}`;
  const note = T.spectator ? 'You watched as a spectator, so your record does not change.' : result.ranked ? (!ratings ? 'Sending the result to your launcher…' : ratings.ratings?.length ? 'Ranks updated by your launcher.' : (result.seats.filter((x: any) => !x.bot).length < 2 ? 'Saved as a win or loss. Ranks only move when two or more people play.' : 'Saved by your launcher.')) : 'Casual game: wins and losses count, ranks do not change.';
  const head = `<tr><th>Player</th><th class="num">Cards</th><th class="num">Battles won</th><th class="num">Wars won</th>${result.ranked ? '<th class="num">Rank</th>' : ''}</tr>`;
  const rows = order.map(f => {
    const p = v.players[f.seat], d = delta(f.seat);
    const rate = result.ranked ? `<td class="num ${d === null ? '' : d >= 0 ? 'pos' : 'neg'}">${d === null ? '' : (d >= 0 ? '+' : '') + d}</td>` : '';
    return `<tr class="${f.seat === T!.you ? 'me' : ''}"><td><span class="sw" style="background:${cols[f.seat]}"></span>${f.place}. ${rankTag(p.bot ? null : T!.seats[f.seat]?.id)}${esc(f.seat === T!.you ? 'You' : p.name)}${p.bot ? ' <span class="note">bot</span>' : ''}</td><td class="num"><b>${f.cards}</b></td><td class="num">${p.battlesWon}</td><td class="num">${p.warsWon}</td>${rate}</tr>`;
  }).join('');
  const host = T.seats[T.you ?? -1]?.host;
  void ask(title, `<p>${esc((v.phase as any).reason ?? result.endReason)}. ${plural(v.flips, 'flip')}, ${plural(v.wars, 'war')}, biggest haul ${v.biggestHaul} cards.</p><div class="scroll"><table class="res">${head}${rows}</table></div><p class="note">${note}</p>
    <div class="row">${host ? '<button class="pri" data-v="again">Rematch</button>' : ''}<button data-v="ranks">See rankings</button><button data-v="lobby">Back to lobby</button><button data-v="stay">Look at the table</button></div>`)
    .then(r => { if (r === 'again') room?.send('rematch'); else if (r === 'ranks') location.hash = 'ranks'; else if (r === 'lobby') void leave(); });
}

/* ------------------------------------------------------------------ input */

function flip() {
  const v = V();
  if (!v || !canFlip(v)) return;
  room?.send('act', { t: 'flip' });
}

export function initTable() {
  dock = new AvDock({
    game: 'war', strip: true, toast,
    seat: voiceSeat,
    join: async () => { const k = voiceSeat(); if (k) await voice.join(k, { mic: false, cam: true }); },
    corner: 'bl', phoneCorner: 'tl', landCorner: 'tl', offset: { x: 0, y: 0, px: 0, py: 132, lx: 152, ly: 52 },
  });
  $('#flipBtn').addEventListener('click', flip);
  $('#decks').addEventListener('click', e => { if ((e.target as HTMLElement).closest('.deck.mine')) flip(); });
  $('#autoBtn').addEventListener('click', () => { const v = V(); if (v?.you) room?.send('act', { t: 'auto', on: !v.you.auto }); });
  $('#chatBtn').addEventListener('click', () => document.body.classList.toggle('talk'));
  $('#talkClose').addEventListener('click', () => document.body.classList.remove('talk'));
  $('#gsay').addEventListener('submit', e => { e.preventDefault(); const i = $<HTMLInputElement>('#gmsg'); if (i.value.trim()) room?.send('chat', { text: i.value }); i.value = ''; });
  $('#gemo').addEventListener('click', e => { const b = e.target as HTMLElement; if (b.tagName === 'BUTTON') room?.send('chat', { text: b.textContent }); });
  $('#talkTabs').addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-t]'); if (!b) return;
    $$('#talkTabs button').forEach(x => x.classList.toggle('on', x === b));
    $('#chatPane').hidden = b.dataset.t !== 'chat'; $('#logPane').hidden = b.dataset.t !== 'log';
  });
  $('#leaveBtn').addEventListener('click', async () => {
    if (T?.status === 'playing' && !T.spectator && (await ask('Leave the game?', '<p>A bot flips for you until the game ends. In a ranked game this counts as your result.</p><div class="row"><button class="pri" data-v="go">Leave</button><button data-v="x">Stay</button></div>')) !== 'go') return;
    void leave();
  });
  $('#wLeave').addEventListener('click', () => void leave());
  $('#wStart').addEventListener('click', () => room?.send('start'));
  $('#wBot').addEventListener('click', () => room?.send('addBot', {}));
  $('#wSeats').addEventListener('click', e => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-rm]'); if (b) room?.send('removeSeat', { seat: +b.dataset.rm! }); });
  // Space or Enter flips while the table is open (not while typing in chat).
  document.addEventListener('keydown', e => {
    if (!$('#play').classList.contains('on') || (e.target as HTMLElement).closest('input, textarea, select, button, a') || !$('#M').hidden) return;
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); flip(); }
  });
  addEventListener('resize', () => { const v = V(); if (v) renderAll(v); });
  voice.onChange(renderMic);
  bridge.onChange(() => { if (T && T.status === 'waiting') renderWaiting(); });
  renderEmpty();
}
