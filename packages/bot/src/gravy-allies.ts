import type { CardData, CardView } from "@fyendal/shared";
import { hasType } from "@fyendal/shared";
import { DEFAULT_DRAW_VALUE, PITCH_FUNDING_RATE } from "./card-ev.js";
import { weaponCost } from "./card-model.js";
import { unseenCounts } from "./deck-knowledge.js";
import { alliesOf, allyLethalThreshold, functionalKey, SAWBONES_KEY, type BotPolicyInput } from "./policy.js";
import { HORIZON_DAMAGE_POINTS, POINTS_PER_DAMAGE } from "./turn-planner.js";

/**
 * Gravy Bones ally valuation, in damage equivalents.
 *
 * Each turn an ally survives, the opponent chooses: ignore it and take its
 * next attack, or kill it and divert a whole attack's damage away from the
 * hero. A surviving ally faces that choice again, so with the planner's
 * per-turn deferral δ its board value is min(killCost, offense / (1 − δ)).
 * Allies that die from the arena are turned face down; only discarded,
 * milled or tutored allies stay replayable from the graveyard.
 */

/** Per-turn deferral of future value, the planner's horizon factor. */
export const TURN_DEFERRAL = HORIZON_DAMAGE_POINTS / POINTS_PER_DAMAGE;
/** Lower share of the opponent's lethal attacks they would spend on an ally. */
const CHEAPEST_ATTACK_QUANTILE = 0.25;

export function isAllyCard(data: CardData | undefined): boolean {
  return !!data && hasType(data, "action") &&
    data.subtypes?.some((subtype) => subtype.toLowerCase() === "ally") === true;
}

export function hasWateryGrave(data: CardData | undefined): boolean {
  return data?.keywords?.some((keyword) => keyword.toLowerCase() === "watery grave") === true;
}

/** A card that can be replayed from Gravy's graveyard while face up. */
export function isWateryAlly(data: CardData | undefined): boolean {
  return isAllyCard(data) && hasWateryGrave(data);
}

export function allyAttackCost(data: CardData): number {
  return weaponCost(data);
}

/** Damage-equivalent offense of one ally attack, net of the resources it pays. */
export function allyOffense(data: CardData, power = data.attack ?? 0): number {
  return Math.max(0, power - allyAttackCost(data) * PITCH_FUNDING_RATE);
}

/** Attack powers the opponent can direct at an ally: weapons and unseen attacks. */
function opposingAttackPowers(input: BotPolicyInput): { weapons: number[]; deck: [number, number][] } {
  const opponent = input.view.players[1 - input.seat]!;
  const weapons = opponent.weapons.flatMap((weapon) => {
    const power = weapon.attack ?? input.cards[weapon.cardId]?.attack ?? 0;
    return power > 0 ? [power] : [];
  });
  const deck: [number, number][] = [];
  for (const [cardId, count] of unseenCounts(input, "opponent") ?? []) {
    const data = input.cards[cardId];
    if (!data || !hasType(data, "action") || !data.subtypes?.includes("attack")) continue;
    const power = data.attack ?? 0;
    if (power > 0) deck.push([power, count]);
  }
  return { weapons, deck };
}

/** Damage the opponent diverts from the hero to destroy an ally of this
 * threshold: the cheaper end of their lethal attacks, never below the
 * threshold itself (smaller attacks sum within one turn). */
export function killCost(threshold: number, input: BotPolicyInput): number {
  const { weapons, deck } = opposingAttackPowers(input);
  const lethal = deck.filter(([power]) => power >= threshold).sort((left, right) => left[0] - right[0]);
  const total = lethal.reduce((sum, [, count]) => sum + count, 0);
  let quantile: number | undefined;
  let seen = 0;
  for (const [power, count] of lethal) {
    seen += count;
    if (seen >= total * CHEAPEST_ATTACK_QUANTILE) {
      quantile = power;
      break;
    }
  }
  const weapon = weapons.filter((power) => power >= threshold).sort((left, right) => left - right)[0];
  const cheapest = Math.min(quantile ?? Infinity, weapon ?? Infinity);
  return Number.isFinite(cheapest) ? Math.max(threshold, cheapest) : threshold;
}

function standingValue(data: CardData, power: number, threshold: number, input: BotPolicyInput): number {
  return Math.min(killCost(threshold, input), allyOffense(data, power) / (1 - TURN_DEFERRAL));
}

/** Value of an ally standing in the arena, before the opponent's next turn. */
export function boardAllyValue(ally: CardView, input: BotPolicyInput): number {
  const data = input.cards[ally.cardId];
  return data ? standingValue(data, ally.attack ?? data.attack ?? 0, allyLethalThreshold(ally, input), input) : 0;
}

/** Board value of an ally card that would enter the arena at full life. */
export function enteringAllyValue(data: CardData, input: BotPolicyInput): number {
  // Sawbones' prevention makes it take one more damage to kill.
  const life = data.life ?? 1;
  const threshold = functionalKey(data) === SAWBONES_KEY ? life + 1 : life;
  return standingValue(data, data.attack ?? 0, threshold, input);
}

/** One ally card's worth while it waits in hand or graveyard: its board value
 * net of the resources replaying it costs. */
export function allyAccessValue(data: CardData, input: BotPolicyInput): number {
  return Math.max(0, enteringAllyValue(data, input) - (data.cost ?? 0) * PITCH_FUNDING_RATE);
}

/** Face-up Watery Grave allies in the bot's graveyard, best first. */
export function replayableAllies(input: BotPolicyInput): CardView[] {
  return input.view.players[input.seat]!.graveyard
    .filter((card) => !card.faceDown && isWateryAlly(input.cards[card.cardId]))
    .sort((left, right) =>
      allyAccessValue(input.cards[right.cardId]!, input) - allyAccessValue(input.cards[left.cardId]!, input)
    );
}

/** Gravy replays about one ally a turn, so each further one waits a turn longer. */
export function graveyardAccessValue(input: BotPolicyInput): number {
  return replayableAllies(input).reduce((total, card, index) =>
    total + allyAccessValue(input.cards[card.cardId]!, input) * TURN_DEFERRAL ** index, 0);
}

/** Cost of discarding this card relative to a fresh draw (`cardOpportunity`
 * scale). A Watery Grave ally keeps its value face up in the graveyard, so
 * discarding it loses nothing and the replacement draw is pure gain. */
export function discardCost(
  card: CardView,
  input: BotPolicyInput,
  opportunity: (card: CardView, input: BotPolicyInput) => number,
): number {
  return isWateryAlly(input.cards[card.cardId]) ? -DEFAULT_DRAW_VALUE : opportunity(card, input);
}

/** Gold spends as Gravy's loot: a fresh draw for the cheapest discard. */
export function goldValue(
  input: BotPolicyInput,
  opportunity: (card: CardView, input: BotPolicyInput) => number,
): number {
  const hand = input.view.players[input.seat]!.hand;
  const cheapest = hand.reduce((best, card) => Math.min(best, discardCost(card, input, opportunity)), Infinity);
  return Number.isFinite(cheapest) ? Math.max(0, -cheapest) : 0;
}

export function goldTokens(input: BotPolicyInput): CardView[] {
  return input.view.players[input.seat]!.board.filter((card) => functionalKey(input.cards[card.cardId]) === "gold|0");
}

/** Damage-equivalent position Gravy carries out of the turn: standing allies,
 * replayable graveyard allies, and Gold. */
export function gravyPosition(
  input: BotPolicyInput,
  opportunity: (card: CardView, input: BotPolicyInput) => number,
): number {
  const allies = alliesOf(input, input.seat).reduce((total, ally) => total + boardAllyValue(ally, input), 0);
  return allies + graveyardAccessValue(input) + goldTokens(input).length * goldValue(input, opportunity);
}
