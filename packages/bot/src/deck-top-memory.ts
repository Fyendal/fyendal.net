import type { CardData, CardView, GameView } from "@fyendal/shared";

/** Cards whose look shows the top card of their controller's own deck. */
const DECK_TOP_LOOKS = new Set(["compass of sunken depths"]);
const LOOK_PROMPT = "engine.decision.look";

/** The bot's own deck top as it last looked at it. */
export interface DeckTopMemory {
  readonly gameId: string;
  readonly seat: number;
  readonly turn: number;
  readonly deckCount: number;
  readonly card: CardView;
}

/** The card a deck-top look is showing `seat` in this view, if any. */
function lookedDeckTop(
  view: GameView,
  seat: 0 | 1,
  cards: Readonly<Record<string, CardData>>,
): CardView | undefined {
  const decision = view.pendingDecision;
  if (decision?.player !== seat || decision.promptMessage?.id !== LOOK_PROMPT) return undefined;
  const source = decision.promptMessage.values?.card;
  const name = typeof source === "object" && source.kind === "card"
    ? cards[source.cardId]?.name.trim().toLowerCase()
    : undefined;
  const [card, ...others] = decision.lookedCards ?? [];
  return name && DECK_TOP_LOOKS.has(name) && card && others.length === 0 && card.owner === seat ? card : undefined;
}

/** Update the memory from one observed view: a deck-top look is remembered,
 * and forgotten once the turn or deck size changes or another decision
 * shows the card (an opt may move it). */
export function observeDeckTop(
  previous: DeckTopMemory | undefined,
  view: GameView,
  seat: 0 | 1,
  cards: Readonly<Record<string, CardData>>,
): DeckTopMemory | undefined {
  const deckCount = view.players[seat].deckCount;
  const looked = lookedDeckTop(view, seat, cards);
  if (looked) return { gameId: view.gameId, seat, turn: view.turn, deckCount, card: looked };
  if (!previous) return undefined;
  if (previous.gameId !== view.gameId || previous.seat !== seat || previous.turn !== view.turn ||
    previous.deckCount !== deckCount) return undefined;
  const decision = view.pendingDecision;
  const shown = [...(decision?.lookedCards ?? []), ...(decision?.optionCards ?? [])];
  return shown.some((card) => card?.instanceId === previous.card.instanceId) ? undefined : previous;
}
