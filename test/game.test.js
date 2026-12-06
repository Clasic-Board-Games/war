import test from "node:test";
import assert from "node:assert/strict";
import { createDeck, shuffle, WarGame } from "../game.js";

test("creates a standard 52-card deck", () => {
  const deck = createDeck();
  assert.equal(deck.length, 52);
  assert.equal(new Set(deck.map((card) => `${card.name}${card.suit}`)).size, 52);
});

test("shuffle does not mutate its input", () => {
  const deck = createDeck();
  const shuffled = shuffle(deck, () => 0);
  assert.equal(deck.length, 52);
  assert.deepEqual(shuffled, [deck[1], ...deck.slice(2), deck[0]]);
});

test("a game deals all cards between two players", () => {
  const game = new WarGame(() => 0.5);
  assert.deepEqual(game.players.map((hand) => hand.length), [26, 26]);
});

test("a battle transfers the played cards to the winner", () => {
  const game = new WarGame(() => 0.5);
  const before = game.players.map((hand) => hand.length);
  const result = game.playRound();
  assert.equal(result.cardsWon, 2);
  assert.equal(game.players[result.winner].length, before[result.winner] + 1);
});

test("a tied battle starts a war and awards the whole pile", () => {
  const game = new WarGame(() => 0.5);
  game.players = [
    [2, 3, 4, 5, 10].map((value) => ({ value })),
    [6, 7, 8, 9, 10].map((value) => ({ value })),
  ];
  const result = game.playRound();
  assert.equal(result.winner, 1);
  assert.equal(result.cardsWon, 10);
  assert.deepEqual(result.events.map(({ type }) => type), ["battle", "war", "battle"]);
});
