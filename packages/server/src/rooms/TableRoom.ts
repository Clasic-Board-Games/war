import { Room, updateLobby, type Client, type AuthContext } from '@colyseus/core';
import {
  MODES, PRESETS, apply, canAct, createGame, ladderFor, rulesSummary, sanitizeTable, timeUp, viewFor, waitingOn,
  type Action, type BotLevel, type GameState, type TableSettings,
} from '@war/rules';
import { randomUUID } from 'node:crypto';
import { verifyPlayerToken, type Player } from '../auth.js';
import { config } from '../config.js';
import { outbox, type DeliveryReply } from '../outbox.js';
import { seatRegistry } from '../registry.js';
import { buildResult } from '../results.js';

const BOT_NAMES = ['Marisol', 'Teo', 'Aiko', 'Ruth', 'Dev', 'Lars', 'Noor', 'Quinn', 'Bea', 'Sam', 'Iris', 'Otto'];
const MAX_SPECTATORS = 30;
// A dropped player's seat waits 5 minutes before a bot covers it (Cade, 2026-12-17; Game-Launcher docs/COUCH.md).
const RECONNECT_SECONDS = 300;

interface Seat {
  id: string;
  name: string;
  bot: boolean;
  level: BotLevel;
  sessionId: string | null;
  connected: boolean;
  /** A bot is playing for this person (they left or were kicked). */
  autopilot: boolean;
  left: boolean;
}

interface ChatLine { at: number; id: string; name: string; text: string; spectator?: boolean; sys?: boolean }

export interface TableMeta {
  name: string;
  ladder: string | null;
  ranked: boolean;
  status: 'waiting' | 'playing' | 'over';
  players: number;
  seated: { name: string; bot: boolean }[];
  host: string;
  summary: string[];
  round: number;
  quick: boolean;
}

export interface CreateOptions { settings?: Partial<TableSettings>; quickLadder?: string; botLevel?: BotLevel | 'mix' }

export class TableRoom extends Room {
  settings!: TableSettings;
  seats: Seat[] = [];
  hostId = '';
  status: TableMeta['status'] = 'waiting';
  game: GameState | null = null;
  matchId = '';
  chat: ChatLine[] = [];
  spectators = new Map<string, Player>();
  kicked = new Set<string>();
  deadline = 0;
  private lastMeta = '';
  botLevel: BotLevel = 0;
  quick = false;
  private turnTimer: { clear(): void } | null = null;
  private clockTimer: { clear(): void } | null = null;
  /** When the table last resolved a flip, so auto-flips wait for the animation. */
  private resolvedAt = 0;
  private lastSeq = -1;
  private lastChat = new Map<string, number>();
  private onDelivered = (r: DeliveryReply) => { if (r.matchId === this.matchId) this.broadcast('ratings', r); };

  onCreate(options: CreateOptions) {
    const q = options.quickLadder && options.quickLadder in PRESETS ? (options.quickLadder as keyof typeof PRESETS) : null;
    this.settings = q
      ? { ...PRESETS[q].rules, name: `${PRESETS[q].label} quick match`, players: Math.min(MODES[q].maxPlayers, Math.max(MODES[q].minPlayers, Number(options.settings?.players) || MODES[q].minPlayers)), ranked: true }
      : sanitizeTable(options.settings ?? {});
    this.quick = !!q;
    if (this.settings.ranked && !ladderFor(this.settings)) this.settings.ranked = false;
    this.botLevel = 0; // War has no choices, so every bot plays the same
    this.maxClients = this.settings.players + MAX_SPECTATORS;
    this.autoDispose = true;
    outbox.on('delivered', this.onDelivered);

    this.onMessage('start', client => this.hostOnly(client, () => this.start()));
    this.onMessage('addBot', (client, m: { level?: number }) => this.hostOnly(client, () => this.addBot(m?.level)));
    this.onMessage('removeSeat', (client, m: { seat: number }) => this.hostOnly(client, () => this.removeSeat(m?.seat)));
    this.onMessage('kick', (client, m: { playerId: string }) => this.hostOnly(client, () => this.kick(m?.playerId)));
    this.onMessage('rematch', client => this.hostOnly(client, () => this.rematch()));
    this.onMessage('act', (client, a: Action) => this.act(client, a));
    this.onMessage('chat', (client, m: { text: string }) => this.say(client, m?.text));
    this.onMessage('report', (client, m: { playerId: string; reason?: string }) => this.report(client, m));
    this.onMessage('ping', client => client.send('pong', Date.now()));

    void this.publishMeta();
  }

  async onAuth(_client: Client, _options: any, context: AuthContext): Promise<Player> {
    const player = await verifyPlayerToken(context.token);
    if (this.kicked.has(player.id)) throw new Error('The host removed you from this table');
    return player;
  }

  onJoin(client: Client, options: { spectate?: boolean }, player: Player) {
    const existing = this.seats.find(s => s.id === player.id && !s.bot);
    if (existing && (!existing.left || this.status !== 'over')) {
      // Same person rejoining (new tab, or after a drop): take the seat back from autopilot.
      existing.sessionId = client.sessionId;
      existing.connected = true;
      existing.autopilot = false;
      existing.left = false;
      this.system(`${existing.name} is back at the table.`);
    } else if (options?.spectate || this.status !== 'waiting') {
      if (this.spectators.size >= MAX_SPECTATORS) throw new Error('Too many spectators');
      this.spectators.set(client.sessionId, player);
    } else {
      if (this.seats.filter(s => !s.bot).length >= this.settings.players) throw new Error('This table is full');
      if (this.seats.length >= this.settings.players) this.seats.splice(this.seats.findIndex(s => s.bot), 1);
      this.seats.push({ id: player.id, name: this.uniqueName(player.name), bot: false, level: 0, sessionId: client.sessionId, connected: true, autopilot: false, left: false });
      if (!this.hostId) this.hostId = player.id;
      this.system(`${player.name} sat down.`);
    }
    client.send('chatHistory', this.chat.slice(-100));
    this.changed();
  }

  async onLeave(client: Client, consented: boolean) {
    if (this.spectators.delete(client.sessionId)) return this.changed();
    const seat = this.seats.find(s => s.sessionId === client.sessionId);
    if (!seat) return;
    seat.connected = false;
    if (this.status === 'waiting') {
      this.seats.splice(this.seats.indexOf(seat), 1);
      this.system(`${seat.name} left.`);
      if (seat.id === this.hostId) this.hostId = this.seats.find(s => !s.bot)?.id ?? '';
      return this.changed();
    }
    if (this.status === 'playing' && !consented) {
      this.system(`${seat.name} lost connection. Saving the seat for ${RECONNECT_SECONDS / 60} minutes.`);
      this.changed();
      try {
        const back = await this.allowReconnection(client, RECONNECT_SECONDS);
        seat.sessionId = back.sessionId;
        seat.connected = true;
        this.system(`${seat.name} reconnected.`);
        return this.changed();
      } catch { /* timed out */ }
    }
    if (this.status === 'playing') {
      seat.autopilot = true;
      seat.left = true;
      this.system(`${seat.name} left. A bot flips for them until the game ends.`);
    }
    if (seat.id === this.hostId) this.hostId = this.seats.find(s => !s.bot && s.connected)?.id ?? this.hostId;
    this.changed();
  }

  onDispose() {
    outbox.off('delivered', this.onDelivered);
    seatRegistry.remove(this.roomId);
    this.turnTimer?.clear();
    this.clockTimer?.clear();
  }

  /* ---------------------------------------------------------------- host actions */

  private hostOnly(client: Client, fn: () => void) {
    const seat = this.seats.find(s => s.sessionId === client.sessionId);
    if (!seat || seat.id !== this.hostId) return client.send('error', 'Only the host can do that');
    fn();
  }

  private uniqueName(name: string) {
    let n = name, k = 2;
    while (this.seats.some(s => s.name === n)) n = `${name} ${k++}`;
    return n;
  }

  private addBot(_level?: number) {
    if (this.status !== 'waiting' || this.seats.length >= this.settings.players) return;
    const lv: BotLevel = 0;
    const used = new Set(this.seats.map(s => s.name));
    const base = BOT_NAMES.find(n => !used.has(n)) ?? 'Bot';
    this.seats.push({ id: `bot-${randomUUID().slice(0, 8)}`, name: this.uniqueName(base), bot: true, level: lv, sessionId: null, connected: true, autopilot: false, left: false });
    this.changed();
  }

  private removeSeat(i: number) {
    const s = this.seats[i];
    if (this.status !== 'waiting' || !s || !s.bot) return;
    this.seats.splice(i, 1);
    this.changed();
  }

  private kick(playerId: string) {
    const seat = this.seats.find(s => s.id === playerId && !s.bot);
    if (!seat || seat.id === this.hostId) return;
    this.kicked.add(playerId);
    const client = this.clients.find(c => c.sessionId === seat.sessionId);
    if (this.status === 'waiting') this.seats.splice(this.seats.indexOf(seat), 1);
    else { seat.autopilot = true; seat.left = true; seat.sessionId = null; seat.connected = false; }
    this.system(`The host removed ${seat.name}${this.status === 'playing' ? '. A bot flips for their seat' : ''}.`);
    client?.leave(4001, 'The host removed you from this table');
    this.changed();
  }

  private start() {
    if (this.status !== 'waiting') return;
    while (this.seats.length < this.settings.players) this.addBot();
    const ladder = this.settings.ranked ? ladderFor(this.settings) : null;
    this.matchId = randomUUID();
    this.game = createGame({
      rules: this.settings, ladder,
      players: this.seats.map(s => ({ id: s.id, name: s.name, bot: s.bot, level: s.level })),
    });
    this.status = 'playing';
    this.resolvedAt = Date.now();
    this.lastSeq = this.game.seq;
    this.clockTimer?.clear();
    if (this.game.endsAt) {
      const g = this.game;
      this.clockTimer = this.clock.setTimeout(() => { if (this.game === g && timeUp(g)) this.changed(); }, Math.max(0, g.endsAt! - Date.now()));
    }
    seatRegistry.set(this.roomId, this.seats.filter(s => !s.bot).map(s => s.id));
    this.system(`Game on. ${rulesSummary(this.settings).slice(0, 2).join(' ')}`);
    this.changed();
  }

  private rematch() {
    if (this.status !== 'over') return;
    this.seats = this.seats.filter(s => s.bot || (s.connected && !s.left));
    this.seats.forEach(s => { s.autopilot = false; });
    this.game = null;
    this.clockTimer?.clear();
    this.status = 'waiting';
    this.system('The host set up a rematch.');
    this.changed();
  }

  /* ---------------------------------------------------------------- play */

  private seatOf(client: Client) {
    const i = this.seats.findIndex(s => s.sessionId === client.sessionId);
    return i;
  }

  private act(client: Client, a: Action) {
    if (!this.game || this.status !== 'playing') return client.send('error', 'The game has not started');
    const seat = this.seatOf(client);
    if (seat < 0) return client.send('error', 'Spectators cannot move');
    if (a?.t === 'flip' && !canAct(this.game, seat)) return client.send('error', this.game.players[seat].out ? 'You are out of cards' : 'Already flipped. Waiting for the others');
    const r = apply(this.game, seat, a, Date.now());
    if (!r.ok) return client.send('error', r.error);
    this.changed();
  }

  /** Bots, autopilot seats and people with Auto-flip on: flip for every one of them still waiting. */
  private autoFlip() {
    const g = this.game;
    if (!g || this.status !== 'playing') return;
    for (const i of this.autoSeats()) if (canAct(g, i)) apply(g, i, { t: 'flip' }, Date.now());
    this.changed();
  }

  private isAuto(i: number) {
    const s = this.seats[i];
    return !!s && (s.bot || s.autopilot || !!this.game?.players[i]?.auto);
  }

  private autoSeats() {
    return this.game ? waitingOn(this.game).filter(i => this.isAuto(i)) : [];
  }

  /** How long the table animation of the last flip takes, so bots don't flip over it. */
  private animMs() {
    const last = this.game?.last;
    if (!last) return config.flipDelayMs;
    // a war lays extra cards, so give it a little longer (about +0.85s at the default 1.9s)
    return last.result === 'war' ? Math.round(config.flipDelayMs * (1.21 + this.settings.faceDown * 0.08)) : config.flipDelayMs;
  }

  /** Called after every change: schedule auto-flips, finish the game, push views. */
  private changed() {
    this.turnTimer?.clear();
    this.turnTimer = null;
    this.deadline = 0;
    const g = this.game;
    if (g && this.status === 'playing') {
      if (g.seq !== this.lastSeq) { this.lastSeq = g.seq; this.resolvedAt = Date.now(); }
      if (g.phase.k === 'over') this.finish();
      else if (this.autoSeats().length) {
        // No turn timers: a person flips when they like. Auto seats flip once the last flip has played out.
        const wait = Math.max(Math.min(250, config.flipDelayMs), this.resolvedAt + this.animMs() - Date.now());
        this.turnTimer = this.clock.setTimeout(() => this.autoFlip(), wait);
      }
    }
    this.pushViews();
    void this.publishMeta();
  }

  private finish() {
    this.status = 'over';
    this.clockTimer?.clear();
    const result = buildResult({ matchId: this.matchId, game: config.gameId, tableName: this.settings.name, state: this.game!, seats: this.seats });
    void outbox.enqueue(result).catch(err => console.error('[outbox] enqueue failed', err));
    this.broadcast('result', result);
    seatRegistry.remove(this.roomId);
  }

  private tableInfo() {
    return {
      roomId: this.roomId, matchId: this.matchId, status: this.status, hostId: this.hostId, settings: this.settings,
      ladder: this.settings.ranked ? ladderFor(this.settings) : null, summary: rulesSummary(this.settings), deadline: this.deadline,
      botLevel: this.botLevel, spectators: this.spectators.size,
      seats: this.seats.map(s => ({ id: s.id, name: s.name, bot: s.bot, level: null, connected: s.connected, autopilot: s.autopilot, host: s.id === this.hostId })),
    };
  }

  private pushViews() {
    const info = this.tableInfo();
    for (const c of this.clients) {
      const seat = this.seatOf(c);
      c.send('table', { ...info, you: seat >= 0 ? seat : null, spectator: seat < 0, view: this.game ? viewFor(this.game, seat >= 0 ? seat : null) : null });
    }
  }

  private async publishMeta() {
    const meta: TableMeta = {
      name: this.settings.name, ladder: this.settings.ranked ? ladderFor(this.settings) : null, ranked: this.settings.ranked, status: this.status,
      players: this.settings.players, seated: this.seats.map(s => ({ name: s.name, bot: s.bot })),
      host: this.seats.find(s => s.id === this.hostId)?.name ?? '', summary: rulesSummary(this.settings), round: this.game?.flips ?? 0,
      quick: this.quick,
    };
    const key = JSON.stringify(meta);
    if (key === this.lastMeta) return;
    this.lastMeta = key;
    await this.setMetadata(meta);
    updateLobby(this); // setMetadata alone does not refresh the lobby list
  }

  /* ---------------------------------------------------------------- chat and safety */

  private system(text: string) {
    const line: ChatLine = { at: Date.now(), id: '', name: '', text, sys: true };
    this.chat.push(line);
    if (this.chat.length > 300) this.chat.shift();
    this.broadcast('chat', line);
  }

  private say(client: Client, raw: unknown) {
    const text = String(raw ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 300);
    if (!text) return;
    const now = Date.now();
    if (now - (this.lastChat.get(client.sessionId) ?? 0) < 700) return client.send('error', 'Slow down a little');
    this.lastChat.set(client.sessionId, now);
    const seat = this.seats.find(s => s.sessionId === client.sessionId);
    const spec = this.spectators.get(client.sessionId);
    const who = seat ? { id: seat.id, name: seat.name } : spec ? { id: spec.id, name: spec.name } : null;
    if (!who) return;
    const line: ChatLine = { at: now, id: who.id, name: who.name, text, spectator: !seat || undefined };
    this.chat.push(line);
    if (this.chat.length > 300) this.chat.shift();
    this.broadcast('chat', line);
  }

  private report(client: Client, m: { playerId: string; reason?: string }) {
    const from = this.seats.find(s => s.sessionId === client.sessionId) ?? this.spectators.get(client.sessionId);
    if (!from || !m?.playerId) return;
    const entry = { at: new Date().toISOString(), room: this.roomId, matchId: this.matchId, from: from.id, about: m.playerId, reason: String(m.reason ?? '').slice(0, 500), recentChat: this.chat.filter(c => c.id === m.playerId).slice(-20) };
    console.warn('[report]', JSON.stringify(entry));
    void reportToLauncher(entry);
    client.send('notice', 'Thanks. The report was sent to the family admins.');
  }
}

async function reportToLauncher(entry: object) {
  const { apiUrl, resultSecret } = config.launcher;
  const fs = await import('node:fs/promises');
  await fs.mkdir(config.dataDir, { recursive: true });
  await fs.appendFile(`${config.dataDir}/reports.jsonl`, JSON.stringify(entry) + '\n');
  if (!apiUrl || !resultSecret) return;
  const { signBody } = await import('../outbox.js');
  const body = JSON.stringify(entry);
  await fetch(`${apiUrl.replace(/\/$/, '')}/v1/reports`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-game-id': config.gameId, 'x-game-signature': signBody(body, resultSecret) }, body }).catch(() => {});
}
