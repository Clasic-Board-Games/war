/** Card suits. `j` is a joker (only with the jokers table rule). Suits never matter in War. */
export type Suit = 's' | 'h' | 'd' | 'c' | 'j';
/** A playing card. Rank 2–10, 11 Jack, 12 Queen, 13 King, 14 Ace, 15 Joker. */
export interface Card { r: number; s: Suit }
export type ModeId = 'classic' | 'battle' | 'blitz';
/** War has no decisions, so every bot plays the same way. Kept as a type for the shared table code. */
export type BotLevel = 0;

export const RANK_NAME: Record<number, string> = { 11: 'Jack', 12: 'Queen', 13: 'King', 14: 'Ace', 15: 'Joker' };
export const rankName = (r: number) => RANK_NAME[r] ?? String(r);
export const rankPlural = (r: number) => `${rankName(r)}s`;
