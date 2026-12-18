// Built by car/build.mjs from car/src (npm run build:car). Do not edit.
"use strict";
(() => {
  // packages/rules/src/types.ts
  var RANK_NAME = { 11: "Jack", 12: "Queen", 13: "King", 14: "Ace", 15: "Joker" };
  var rankName = (r) => RANK_NAME[r] ?? String(r);
  var rankPlural = (r) => `${rankName(r)}s`;

  // packages/rules/src/modes.ts
  var base = { faceDown: 3, outRule: "faceup", jokers: false, minutes: 0 };
  var MODES = {
    classic: {
      id: "classic",
      label: "Classic War",
      blurb: "Head to head. Win every card to take the crown.",
      minutes: "10–30",
      minPlayers: 2,
      maxPlayers: 2,
      defaults: { ...base, mode: "classic" }
    },
    battle: {
      id: "battle",
      label: "Battle Royale",
      blurb: "3 or 4 players. Everyone joins every war. Last one holding cards wins.",
      minutes: "10–25",
      minPlayers: 3,
      maxPlayers: 4,
      defaults: { ...base, mode: "battle" }
    },
    blitz: {
      id: "blitz",
      label: "Blitz",
      blurb: "Against the clock. Most cards when time runs out wins.",
      minutes: "10",
      minPlayers: 2,
      maxPlayers: 4,
      defaults: { ...base, mode: "blitz", minutes: 10 }
    }
  };
  var PRESETS = Object.fromEntries(
    Object.values(MODES).map((m) => [m.id, { label: m.label, desc: m.blurb, rules: m.defaults }])
  );

  // packages/rules/src/engine.ts
  var MAX_FLIPS = 5e3;
  var err = (error) => ({ ok: false, error });
  function rand(s) {
    let t = s.rng = s.rng + 1831565813 | 0;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  }
  function shuffle(s, a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rand(s) * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  function newDeck(jokers) {
    const d = [];
    for (const s of ["s", "h", "d", "c"]) for (let r = 2; r <= 14; r++) d.push({ r, s });
    if (jokers) d.push({ r: 15, s: "j" }, { r: 15, s: "j" });
    return d;
  }
  function createGame(opts) {
    const now = opts.now ?? Date.now();
    const seed = opts.seed ?? Math.floor(Math.random() * 2 ** 31);
    const n = opts.players.length;
    const s = {
      rules: opts.rules,
      ladder: opts.ladder,
      seed,
      rng: seed,
      startedAt: now,
      endedAt: null,
      endsAt: opts.rules.minutes ? now + opts.rules.minutes * 6e4 : null,
      players: opts.players.map((p) => ({ ...p, deck: [], out: false, outOrder: 0, auto: p.bot, battlesWon: 0, warsWon: 0, biggestHaul: 0, acesWon: 0 })),
      part: [],
      round: 0,
      step: "battle",
      pile: [],
      ready: Array(n).fill(false),
      phase: { k: "play" },
      flips: 0,
      wars: 0,
      longestWar: 0,
      biggestHaul: 0,
      last: null,
      seq: 0,
      outCount: 0,
      aside: [],
      final: null,
      log: []
    };
    const deck = shuffle(s, newDeck(opts.rules.jokers));
    const per = Math.floor(deck.length / n);
    s.players.forEach((p, i) => {
      p.deck = deck.slice(i * per, (i + 1) * per);
    });
    s.aside = deck.slice(per * n);
    s.part = s.players.map((_, i) => i);
    log(s, -1, `Dealt ${per} cards each${s.aside.length ? ` (${s.aside.length} set aside)` : ""}.`);
    return s;
  }
  function log(s, seat, text) {
    s.log.push({ at: Date.now(), seat, text });
    if (s.log.length > 60) s.log.shift();
  }
  function cardsHeld(s, seat) {
    return s.players[seat].deck.length + s.pile.filter((p) => p.seat === seat).length;
  }
  var canAct = (s, seat) => s.phase.k === "play" && s.part.includes(seat) && !s.ready[seat];
  function apply(s, seat, a, now = Date.now()) {
    if (s.phase.k !== "play") return err("The game is over");
    const p = s.players[seat];
    if (!p) return err("No such seat");
    if (a?.t === "auto") {
      if (p.out) return err("You are out of the game");
      p.auto = !!a.on;
      return { ok: true };
    }
    if (a?.t !== "flip") return err("Unknown move");
    if (!canAct(s, seat)) return err(p.out ? "You are out of the game" : "Already flipped. Waiting for the others");
    s.ready[seat] = true;
    if (s.part.every((i) => s.ready[i])) resolveStep(s, now);
    return { ok: true };
  }
  function resolveStep(s, now) {
    const R = s.rules;
    const busted = [];
    if (s.step === "battle") {
      s.round = 0;
      s.pile = [];
      s.part = s.part.filter((i) => s.players[i].deck.length > 0);
      for (const i of s.part) s.pile.push({ seat: i, card: s.players[i].deck.shift(), up: true, round: 0 });
      s.flips++;
    } else {
      s.round++;
      if (R.outRule === "lose") {
        const need = R.faceDown + 1;
        const short2 = s.part.filter((i) => s.players[i].deck.length < need);
        let bust = short2;
        if (short2.length === s.part.length) {
          const most = Math.max(...s.part.map((i) => s.players[i].deck.length));
          bust = s.part.filter((i) => s.players[i].deck.length < most);
        }
        for (const i of bust) {
          const p = s.players[i];
          for (const card of p.deck) s.pile.push({ seat: i, card, up: false, round: s.round });
          p.deck = [];
          busted.push(i);
        }
        s.part = s.part.filter((i) => !bust.includes(i));
      }
      for (const i of s.part) {
        const d = s.players[i].deck;
        if (!d.length) continue;
        const k = Math.min(R.faceDown, d.length - 1);
        for (let j = 0; j < k; j++) s.pile.push({ seat: i, card: d.shift(), up: false, round: s.round });
        s.pile.push({ seat: i, card: d.shift(), up: true, round: s.round });
      }
    }
    s.seq++;
    if (s.part.length === 1) return win(s, s.part[0], busted, now, 0);
    if (s.part.length === 0) return endDraw(s, now, busted);
    const val = (i) => {
      const ups = s.pile.filter((p) => p.seat === i && p.up);
      return ups.length ? ups[ups.length - 1].card.r : 0;
    };
    const high = Math.max(...s.part.map(val));
    const top = s.part.filter((i) => val(i) === high);
    if (top.length === 1) return win(s, top[0], busted, now, high);
    if (s.part.every((i) => s.players[i].deck.length === 0)) return endDraw(s, now, busted, high);
    s.step = "war";
    s.wars++;
    s.ready = s.players.map(() => false);
    s.last = { n: s.seq, pile: s.pile.map((p) => ({ ...p })), round: s.round, result: "war", winner: null, high, busted };
    log(s, -1, `${s.round ? "Tied again" : "Tie"} on ${rankPlural(high)}. War!`);
    if (busted.length) log(s, -1, `${busted.map((i) => s.players[i].name).join(" and ")} could not finish the war and ${busted.length > 1 ? "are" : "is"} out.`);
    checkFlipCap(s, now);
  }
  function win(s, w, busted, now, high) {
    const p = s.players[w];
    const pile = s.pile;
    const cards = shuffle(s, pile.map((c) => c.card));
    p.deck.push(...cards);
    p.battlesWon++;
    if (s.round > 0) p.warsWon++;
    p.biggestHaul = Math.max(p.biggestHaul, cards.length);
    p.acesWon += pile.filter((c) => c.seat !== w && c.card.r === 14).length;
    s.biggestHaul = Math.max(s.biggestHaul, cards.length);
    s.longestWar = Math.max(s.longestWar, s.round);
    s.last = { n: s.seq, pile: pile.map((c) => ({ ...c })), round: s.round, result: "win", winner: w, high, busted };
    const what = s.round === 0 ? `takes ${cards.length} with ${article(high)} ${rankName(high)}` : `wins ${s.round > 1 ? `a ${s.round}x war` : "the war"}: +${cards.length} cards`;
    log(s, w, high ? `${p.name} ${what}.` : `${p.name} takes the pile: ${cards.length} cards.`);
    s.pile = [];
    s.step = "battle";
    s.round = 0;
    for (const [i, q] of s.players.entries()) {
      if (i !== w && !q.out && q.deck.length === 0) {
        q.out = true;
        q.outOrder = ++s.outCount;
        log(s, i, `${q.name} is out of cards.`);
      }
    }
    s.part = s.players.map((_, i) => i).filter((i) => !s.players[i].out);
    s.ready = s.players.map(() => false);
    if (s.part.length === 1) return finish(s, now, `${p.name} captured every card`);
    checkFlipCap(s, now);
  }
  var article = (r) => r === 8 || r === 14 ? "an" : "a";
  function checkFlipCap(s, now) {
    if (s.flips >= MAX_FLIPS && s.phase.k === "play") {
      returnPile(s);
      finish(s, now, `${MAX_FLIPS} flips played: most cards wins`, true);
    }
  }
  function returnPile(s) {
    for (const c of s.pile) s.players[c.seat].deck.push(c.card);
    s.pile = [];
  }
  function endDraw(s, now, busted, high = 0) {
    const tied = [...s.part];
    s.last = { n: s.seq, pile: s.pile.map((p) => ({ ...p })), round: s.round, result: "draw", winner: null, high, busted };
    returnPile(s);
    finish(s, now, "The last cards tied: the game is a draw", false, tied);
  }
  function timeUp(s, now = Date.now()) {
    if (s.phase.k !== "play" || !s.endsAt || now < s.endsAt) return false;
    returnPile(s);
    finish(s, now, "Time is up: most cards wins", true);
    return true;
  }
  function finish(s, now, reason, byCards = false, drawn = []) {
    s.phase = { k: "over", reason };
    s.endedAt = now;
    s.part = [];
    s.ready = s.players.map(() => false);
    const score = (i) => {
      const p = s.players[i];
      if (drawn.includes(i)) return 1e6;
      if (!p.out) return 1e4 + (byCards || drawn.length ? p.deck.length : 0);
      return p.outOrder;
    };
    const order = s.players.map((_, i) => i).sort((a, b) => score(b) - score(a));
    s.final = order.map((seat) => ({ seat, place: 1 + order.filter((o) => score(o) > score(seat)).length, cards: s.players[seat].deck.length }));
    log(s, -1, `${reason}.`);
  }

  // car/src/kit.ts
  var sdk = () => window.BackseatGames;
  var sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  var esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  async function run(game2) {
    const m = await sdk().start();
    const ctx2 = {
      state: m.state ?? game2.create(m),
      seats: m.seats,
      options: m.options || {},
      busy: false,
      save: () => {
        void sdk().save(ctx2.state, game2.status(ctx2.state, ctx2.seats));
      },
      done: async () => {
        if (ctx2.busy) return;
        ctx2.busy = true;
        try {
          for (; ; ) {
            ctx2.save();
            const t = game2.turn(ctx2.state);
            if (t === null) {
              game2.render(ctx2.state, null);
              await sleep(900);
              await sdk().finish(game2.result(ctx2.state));
              return;
            }
            const seat = ctx2.seats[t];
            if (seat.bot) {
              game2.render(ctx2.state, null);
              await sleep(500);
              await game2.bot(ctx2.state, t, seat.level);
              continue;
            }
            game2.render(ctx2.state, null);
            if (!game2.noCover) await sdk().cover(t, game2.coverNote?.(ctx2.state, t));
            game2.render(ctx2.state, t);
            return;
          }
        } finally {
          ctx2.busy = false;
        }
      }
    };
    game2.ready?.(ctx2);
    await ctx2.done();
    return ctx2;
  }
  function seatsBar(seats, turn, extra = () => "") {
    return `<div class="k-seats">${seats.map((s, i) => `<div class="k-seat ${turn === i ? "on" : ""}" style="--sc:${esc(s.color)}">
    <span class="k-dot">${s.bot ? "🤖" : esc(s.name.slice(0, 1).toUpperCase())}</span><span class="k-nm">${esc(s.name)}</span>${extra(i)}</div>`).join("")}</div>`;
  }

  // car/src/main.ts
  var SUIT = { s: "♠", h: "♥", d: "♦", c: "♣", j: "★" };
  var ctx;
  var showing = false;
  var short = (r) => r <= 10 ? String(r) : rankName(r)[0];
  var cardHtml = (c, up = true) => !c || !up ? '<div class="wc back"></div>' : `<div class="wc ${c.s === "h" || c.s === "d" ? "red" : ""}"><span class="r">${short(c.r)}</span><span class="s">${SUIT[c.s]}</span></div>`;
  var battles = () => ctx.options.battles === 0 ? 0 : Number(ctx.options.battles) || 26;
  var humanIn = (s) => s.part.some((i) => !s.players[i].bot);
  function flipBots(s) {
    for (const i of [...s.part]) if (s.players[i].bot && !s.ready[i] && s.phase.k === "play") apply(s, i, { t: "flip" });
  }
  function checkEnd(s) {
    if (s.phase.k !== "play" || !battles() || s.step !== "battle" || s.flips < battles()) return;
    s.endsAt = Date.now() - 1;
    timeUp(s);
    if (s.phase.k === "over") s.phase = { k: "over", reason: `${battles()} battles played: most cards wins` };
    const last = s.log[s.log.length - 1];
    if (last) last.text = `${battles()} battles played: most cards wins.`;
  }
  function render(s) {
    const over = s.phase.k === "over";
    const lanes = s.players.map((p, i) => {
      const mine = s.pile.filter((c) => c.seat === i);
      const shown = s.last && (showing || s.step === "war") ? s.last.pile.filter((c) => c.seat === i) : mine;
      const won = showing && s.last?.winner === i;
      const can = !over && !showing && !p.bot && s.part.includes(i) && !s.ready[i];
      return `<div class="lane ${won ? "won" : ""} ${p.out ? "out" : ""}" style="--sc:${ctx.seats[i].color}">
      <div class="who">${esc(p.name)} <b>${cardsHeld(s, i)}</b></div>
      <div class="cards">${shown.length ? shown.map((c) => cardHtml(c.card, c.up)).join("") : `<div class="deck">${p.deck.length ? "" : "–"}</div>`}</div>
      ${can ? `<button class="bsg-btn flip" data-flip="${i}">Flip!</button>` : `<div class="state">${p.out ? "Out" : over ? "" : s.ready[i] && !showing ? "Ready" : ""}</div>`}
    </div>`;
    }).join("");
    const msg = over ? `<b>${esc(s.phase.k === "over" ? s.phase.reason : "")}</b>` : s.step === "war" && !showing ? `<b>WAR!</b> Tie on ${esc(rankName(s.last?.high || 2))}s. ${s.rules.faceDown} down, then flip!` : showing && s.last?.winner != null ? `${esc(s.players[s.last.winner].name)} takes ${s.last.pile.length} cards!` : `Everyone flip!${battles() ? ` Battle ${s.flips + 1} of ${battles()}.` : ""}`;
    document.body.innerHTML = `
    <div class="k-top"><div class="k-title">👑 Warcrown</div>${seatsBar(ctx.seats, null, (i) => `<b>${cardsHeld(s, i)}</b>`)}</div>
    <div class="k-msg banner">${msg}</div>
    <div class="lanes n${s.players.length}">${lanes}</div>`;
    document.querySelectorAll("[data-flip]").forEach((b) => b.addEventListener("click", () => flip(Number(b.dataset.flip))));
  }
  async function flip(seat) {
    if (ctx.busy) return;
    const s = ctx.state;
    const before = s.seq;
    if (!apply(s, seat, { t: "flip" }).ok) return;
    if (s.seq !== before) await settle(s);
    else render(s);
    ctx.save();
    if (s.phase.k === "over") await ctx.done();
  }
  async function settle(s) {
    ctx.busy = true;
    for (let guard = 0; guard < 6e3; guard++) {
      showing = s.last?.result === "win" || s.phase.k === "over";
      render(s);
      if (humanIn(s)) await sleep(showing ? 1300 : 900);
      showing = false;
      checkEnd(s);
      if (s.phase.k !== "play") break;
      const before = s.seq;
      flipBots(s);
      if (s.seq === before) break;
    }
    ctx.busy = false;
    render(s);
  }
  var game = {
    noCover: true,
    ready: (c) => {
      ctx = c;
    },
    create(m) {
      const n = m.seats.length;
      const s = createGame({ rules: { ...MODES[n === 2 ? "classic" : "battle"].defaults }, ladder: null, players: m.seats.map((x) => ({ id: `seat${x.seat}`, name: x.name, bot: x.bot, level: 0 })) });
      flipBots(s);
      return s;
    },
    turn: (s) => s.phase.k === "over" ? null : s.part.find((i) => !s.players[i].bot && !s.ready[i]) ?? s.part.find((i) => !s.players[i].bot) ?? null,
    result(s) {
      const places = s.players.map((_, i) => s.final.find((f) => f.seat === i).place);
      const stats = s.players.map((p) => ({ cards: p.deck.length, battlesWon: p.battlesWon, warsWon: p.warsWon }));
      return { places, stats, endReason: s.phase.k === "over" ? s.phase.reason : "", rounds: s.flips };
    },
    status: (s) => `Battle ${s.flips + 1}${battles() ? ` of ${battles()}` : ""} · ${s.players.map((p, i) => `${p.name} ${cardsHeld(s, i)}`).join(", ")}`,
    render: (s) => render(s),
    bot: async () => {
    }
  };
  void run(game);
})();
