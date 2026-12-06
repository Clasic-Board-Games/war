export const SUITS = ["♠", "♥", "♦", "♣"];
export const RANKS = [
  { name: "2", value: 2 },
  { name: "3", value: 3 },
  { name: "4", value: 4 },
  { name: "5", value: 5 },
  { name: "6", value: 6 },
  { name: "7", value: 7 },
  { name: "8", value: 8 },
  { name: "9", value: 9 },
  { name: "10", value: 10 },
  { name: "J", value: 11 },
  { name: "Q", value: 12 },
  { name: "K", value: 13 },
  { name: "A", value: 14 },
];

export function createDeck() {
  return SUITS.flatMap((suit) =>
    RANKS.map(({ name, value }) => ({ suit, name, value })),
  );
}

export function shuffle(cards, random = Math.random) {
  const deck = [...cards];
  for (let index = deck.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [deck[index], deck[swapIndex]] = [deck[swapIndex], deck[index]];
  }
  return deck;
}

export class WarGame {
  constructor(random = Math.random) {
    this.random = random;
    this.reset();
  }

  reset() {
    const deck = shuffle(createDeck(), this.random);
    this.players = [deck.filter((_, index) => index % 2 === 0), deck.filter((_, index) => index % 2)];
    this.lastRound = null;
  }

  get finished() {
    return this.players.some((hand) => hand.length === 0);
  }

  playRound() {
    if (this.finished) return this.lastRound;
    const pile = [];
    const events = [];
    let winner = null;

    while (winner === null) {
      const played = this.players.map((hand) => hand.pop());
      pile.push(...played.filter(Boolean));
      events.push({ type: "battle", cards: played });

      if (!played[0] || !played[1]) {
        winner = played[0] ? 0 : 1;
        break;
      }
      if (played[0].value === played[1].value) {
        const faceDown = [];
        for (let count = 0; count < 3; count += 1) {
          const cards = this.players.map((hand) => hand.pop());
          faceDown.push(...cards.filter(Boolean));
          if (cards.some((card) => !card)) break;
        }
        pile.push(...faceDown);
        events.push({ type: "war", cards: faceDown });
        if (faceDown.length < 6) {
          winner = this.players[0].length > this.players[1].length ? 0 : 1;
          break;
        }
        continue;
      }
      winner = played[0].value > played[1].value ? 0 : 1;
    }

    this.players[winner].push(...shuffle(pile, this.random));
    this.lastRound = { winner, events, cardsWon: pile.length };
    return this.lastRound;
  }
}
