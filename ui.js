import { WarGame } from "./game.js";

const game = new WarGame();
const status = document.querySelector("#status");
const battleButton = document.querySelector("#battle");
const cardSlots = [document.querySelector("#you-card"), document.querySelector("#computer-card")];
const counts = [document.querySelector("#you-count"), document.querySelector("#computer-count")];

function showCard(slot, card, hidden = false) {
  slot.replaceChildren();
  if (!card) return;
  const element = document.createElement("div");
  element.className = `card${hidden ? " back" : card.suit === "♥" || card.suit === "♦" ? " red" : ""}`;
  if (!hidden) element.textContent = `${card.name}${card.suit}`;
  slot.append(element);
}

function updateCounts() {
  game.players.forEach((hand, index) => {
    counts[index].textContent = `${hand.length} card${hand.length === 1 ? "" : "s"}`;
  });
}

function battle() {
  const result = game.playRound();
  if (!result) return;
  const finalBattle = result.events.at(-1).cards;
  showCard(cardSlots[0], finalBattle[0]);
  showCard(cardSlots[1], finalBattle[1]);
  status.textContent = result.events.some(({ type }) => type === "war")
    ? `War! ${result.cardsWon} cards go to ${result.winner === 0 ? "you" : "the computer"}.`
    : `${result.winner === 0 ? "You win" : "The computer wins"} ${result.cardsWon} card${result.cardsWon === 1 ? "" : "s"}.`;
  updateCounts();
  if (game.finished) {
    const winner = game.players[0].length ? "You win the game!" : "The computer wins the game!";
    status.textContent = winner;
    battleButton.disabled = true;
  }
}

function newGame() {
  game.reset();
  cardSlots.forEach((slot) => slot.replaceChildren());
  battleButton.disabled = false;
  status.textContent = "Ready for battle?";
  updateCounts();
}

battleButton.addEventListener("click", battle);
document.querySelector("#new-game").addEventListener("click", newGame);
updateCounts();
