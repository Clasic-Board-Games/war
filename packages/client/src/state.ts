import type { Me } from './auth.js';
import { DEV } from './device.js';
import { DEFAULTS, saveSettings, type GameSettings, type Settings, type SharedSettings } from './launcher.js';

/** Seat colours (never a cargo colour, so claimed routes stand apart from open ones). */
export const PCOL = ['#d6302f', '#f2b632', '#3b82f6', '#22a06b', '#a855f7', '#f97316'];

export const app = {
  me: null as Me | null,
  settings: structuredClone(DEFAULTS) as Settings,
  /** Settings could not be loaded from the launcher (offline): changes are kept in memory only. */
  offline: false,
};

export const layout = () => (app.settings.game.layout === 'auto' ? DEV.kind : app.settings.game.layout);

let saveT = 0;
let pending: { shared?: Partial<SharedSettings>; game?: Partial<GameSettings> } = {};
const listeners = new Set<() => void>();
export const onSettings = (f: () => void) => listeners.add(f);

/** Change a setting locally right away, then save it to the launcher (debounced). */
export function setSetting<K extends 'shared' | 'game'>(scope: K, key: keyof Settings[K], value: unknown) {
  (app.settings[scope] as any)[key] = value;
  (pending[scope] ??= {} as any);
  (pending[scope] as any)[key] = value;
  listeners.forEach(f => f());
  clearTimeout(saveT);
  saveT = window.setTimeout(async () => {
    const p = pending; pending = {};
    if (app.offline) return;
    try { await saveSettings(p); document.dispatchEvent(new CustomEvent('settings-saved', { detail: true })); }
    catch { document.dispatchEvent(new CustomEvent('settings-saved', { detail: false })); }
  }, 600);
}

/** Seat colours: you get your chosen colour, everyone else gets the rest of the palette in order. */
export function seatColors(n: number, you: number | null): string[] {
  const mine = PCOL.includes(app.settings.game.seatColor) ? app.settings.game.seatColor : PCOL[0];
  const rest = PCOL.filter(c => c !== mine);
  return Array.from({ length: n }, (_, i) => (i === you ? mine : rest[(you === null || i < you ? i : i - 1) % rest.length]));
}
