import { MODES, PRESETS, ladderFor, rulesSummary, sanitizeTable, type LadderId, type TableSettings } from '@war/rules';
import { MODE_ART, joinRoom } from './lobby.js';
import { net } from './net.js';
import { app, setSetting } from './state.js';
import { $, esc, toast } from './ui.js';

let S: TableSettings = sanitizeTable({ ...PRESETS.classic.rules, name: '', players: 2 });
let wantRanked = true;

function set(patch: Partial<TableSettings>) {
  S = sanitizeTable({ ...S, ...patch });
  render();
}

function pickMode(m: LadderId) {
  S = sanitizeTable({ ...PRESETS[m].rules, name: S.name, players: Math.min(Math.max(S.players, MODES[m].minPlayers), MODES[m].maxPlayers) });
  render();
}

function render() {
  const M = MODES[S.mode];
  $('#modeCards').innerHTML = (Object.keys(MODES) as LadderId[]).map(k => `<button type="button" class="mode${k === S.mode ? ' on' : ''}" data-mode="${k}" role="radio" aria-checked="${k === S.mode}" style="--mc:${MODE_ART[k]}"><b>${MODES[k].label}</b><small>${esc(MODES[k].blurb)}</small><span class="meta">${MODES[k].minutes} min · ${MODES[k].minPlayers === MODES[k].maxPlayers ? MODES[k].minPlayers : `${MODES[k].minPlayers}–${MODES[k].maxPlayers}`} players</span></button>`).join('');
  const f: string[] = [];
  const opt = (v: string | number, label: string, cur: unknown) => `<option value="${v}" ${String(v) === String(cur) ? 'selected' : ''}>${label}</option>`;
  const seats = Array.from({ length: M.maxPlayers - M.minPlayers + 1 }, (_, i) => i + M.minPlayers);
  f.push(`<label class="field"><span>Seats (bots fill empty ones)</span><select data-k="players" ${seats.length === 1 ? 'disabled' : ''}>${seats.map(n => opt(n, String(n), S.players)).join('')}</select></label>`);
  f.push(`<label class="field"><span>Cards face down in a war</span><select data-k="faceDown">${opt(3, '3 face down, then 1 up (standard)', S.faceDown)}${opt(1, '1 face down, then 1 up (faster)', S.faceDown)}</select></label>`);
  f.push(`<label class="field"><span>Out of cards in a war</span><select data-k="outRule">${opt('faceup', 'Last card plays face up (standard)', S.outRule)}${opt('lose', 'You lose the war and are out', S.outRule)}</select></label>`);
  if (S.mode === 'blitz') f.push(`<label class="field"><span>Clock</span><select data-k="minutes">${opt(10, '10 minutes (standard)', S.minutes)}${opt(15, '15 minutes', S.minutes)}</select></label>`);
  f.push(`<label class="chk"><input type="checkbox" data-k="jokers" ${S.jokers ? 'checked' : ''}> Add 2 jokers (they beat aces)</label>`);
  f.push(`<label class="field"><span>Table name</span><input data-k="name" maxlength="40" value="${esc(S.name)}" placeholder="${esc(M.label)} table"></label>`);
  f.push(`<label class="chk"><input type="checkbox" id="setRanked" ${wantRanked ? 'checked' : ''}> Ranked (only with the standard ${esc(M.label)} rules)</label>`);
  $('#form').innerHTML = f.join('');
  const lad = ladderFor(S);
  const ranked = wantRanked && !!lad;
  $('#sumStatus').innerHTML = ranked ? `<span class="tag rk">Ranked · ${esc(M.label)} ladder</span>` : `<span class="tag">Casual</span> <span class="note">${wantRanked && !lad ? 'Changed rules play casual. ' : ''}Wins count, ratings don't move.</span>`;
  $('#sumList').innerHTML = rulesSummary(S).map(x => `<li>${esc(x)}</li>`).join('');
  const saved = app.settings.game.savedPresets ?? [];
  $('#saved').innerHTML = saved.length ? saved.map((p, i) => `<button data-saved="${i}">${esc(p.name)}</button>`).join('') : '';
}

export function renderPresets() { render(); }

export function initSetup() {
  $('#modeCards').addEventListener('click', e => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-mode]'); if (b) pickMode(b.dataset.mode as LadderId); });
  $('#form').addEventListener('change', e => {
    const t = e.target as HTMLInputElement;
    if (t.id === 'setRanked') { wantRanked = t.checked; return render(); }
    const k = t.dataset.k as keyof TableSettings | undefined;
    if (!k) return;
    if (t.type === 'checkbox') return set({ [k]: t.checked } as any);
    if (k === 'name' || k === 'outRule') return set({ [k]: t.value } as any);
    set({ [k]: +t.value } as any);
  });
  $('#create').addEventListener('click', () => {
    const settings = { ...S, name: S.name || `${MODES[S.mode].label} table`, ranked: wantRanked && !!ladderFor(S) };
    void joinRoom(net.createTable(settings, 0));
  });
  $('#saveForm').addEventListener('submit', e => {
    e.preventDefault();
    const name = $<HTMLInputElement>('#presetName').value.trim();
    if (!name) return;
    const list = [...(app.settings.game.savedPresets ?? []).filter(p => p.name !== name), { name, rules: { ...S } }].slice(-8);
    setSetting('game', 'savedPresets', list);
    $<HTMLInputElement>('#presetName').value = '';
    toast(`Saved "${name}"`);
    render();
  });
  $('#saved').addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-saved]');
    const p = b && app.settings.game.savedPresets?.[+b.dataset.saved!];
    if (p) { S = sanitizeTable(p.rules); render(); }
  });
  render();
}
