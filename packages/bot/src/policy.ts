import type {
  BotDecklists,
  CardData,
  CardView,
  ChainLinkView,
  GameIntent,
  GameView,
  OngoingEffectView,
  StackLayerView,
} from "@fyendal/shared";
import type { GameState } from "@fyendal/engine";
import { requiredEquipmentStageIntent, unneededDefenseBoostIntent } from "./defense.js";
import {
  opposingHeroLink,
  publicCombatThreat,
  threatenedAttackDamage,
  threatenedCombatDamage,
} from "./public-threat.js";
import {
  EMPTY_ON_HIT_EVALUATION,
  evaluateOnHit,
  FORCED_DISCARD_VALUE,
  SIGNIFICANT_ON_HIT_VALUE,
  type OnHitEvaluation,
} from "./on-hit.js";
import {
  lifeThresholdRisk,
  valueBreakdown,
  type LifeThreshold,
  type ValueBreakdown,
} from "./value.js";
import { chooseUpkeepPayment, lethalUpkeepReserve, strandsLethalUpkeep } from "./upkeep.js";
import { BLOCK_USE_RATE } from "./card-ev.js";
import { hasType } from "@fyendal/shared";

export interface BotPolicyInput {
  seat: 0 | 1;
  view: GameView;
  legal: readonly GameIntent[];
  cards: Readonly<Record<string, CardData>>;
  /** Authoritative state is used only by bounded, projection-safe rollout
   * adapters. Ordinary policy scoring must continue to read `view`. */
  state?: GameState;
  /** Optional full main-deck lists. Value models read them only through
   * `deck-knowledge.ts`, which exposes unseen counts and never zones. */
  decklists?: BotDecklists;
  /** Top card of the bot's own deck, when it has looked at it and the deck
   * has not changed since (`deck-top-memory.ts`). */
  knownDeckTop?: CardView;
}

export type DefendIntent = Extract<GameIntent, { kind: "defend" }>;
export type ChooseIntent = Extract<GameIntent, { kind: "choose" }>;

export interface BotPolicyScorers {
  defend(intent: DefendIntent, input: BotPolicyInput, own: ReadonlyMap<number, CardView>): number;
  choose(intent: ChooseIntent, input: BotPolicyInput): number;
  play(intent: GameIntent, input: BotPolicyInput, own: ReadonlyMap<number, CardView>): number;
  nextTurnArsenal(card: CardView, input: BotPolicyInput): number;
  /** The hero's next-turn response model, shared with block valuation. It
   * prices hand cards spent on prevention outside combat (Arcane Barrier). */
  response: ResponseModel;
}

/** `nextTurnArsenal` is in damage equivalents (card-ev.ts); reactive scores
 * treat one point of attack as one point, so the margin applies at par. */
const NEXT_TURN_ARSENAL_OPPORTUNITY_WEIGHT = 1;
export const MAX_OPTIONAL_DEFENDERS = 10;

function sameIds(left: readonly number[], right: readonly number[]): boolean {
  if (left.length !== right.length) return false;
  const wanted = new Set(left);
  return right.every((id) => wanted.has(id));
}

/**
 * Defender selection is a declarative two-step protocol: legal intents expose
 * each card that may be staged, then the client sends the complete selected
 * set and commits that exact set on the following observation. Build the
 * complete set here so bots evaluate real blocks rather than seeing only the
 * initially advertised no-block commit.
 */
function bestDefenderStageIntent(
  input: BotPolicyInput,
  own: ReadonlyMap<number, CardView>,
  scorers: BotPolicyScorers,
): Extract<GameIntent, { kind: "stage-defenders" }> | undefined {
  const decision = input.view.pendingDecision;
  if (decision?.kind !== "defend") return undefined;

  const stageableIds = input.legal.flatMap((intent) =>
    intent.kind === "stage-defenders" ? intent.instanceIds : []
  );
  if (stageableIds.length === 0) return undefined;

  // Once staging has begun, retain those cards. This is required for attacks
  // that mandate equipment and also makes selection monotonic across ticks.
  const stagedIds = decision.stagedCards?.map((card) => card.instanceId) ?? [];
  const staged = new Set(stagedIds);
  let optionalIds = [...new Set(stageableIds)].filter((id) => !staged.has(id));
  const me = input.view.players[input.seat];
  const handIds = new Set(me.hand.map((card) => card.instanceId));
  const equipmentIds = new Set(
    Object.values(me.equipment)
      .filter((card): card is CardView => card !== undefined)
      .map((card) => card.instanceId),
  );
  const link = currentLink(input);

  const allowed = (ids: readonly number[]): boolean => {
    if (link?.dominate && ids.filter((id) => handIds.has(id)).length > 1) return false;
    if (link?.overpower) {
      const actionDefenders = ids.filter((id) => {
        if (equipmentIds.has(id)) return false;
        return hasType(input.cards[own.get(id)?.cardId ?? ""], "action");
      }).length;
      if (actionDefenders > 1) return false;
    }
    if (link?.maxNonBlockDefenders !== undefined) {
      const nonBlockDefenders = ids.filter((id) =>
        !hasType(input.cards[own.get(id)?.cardId ?? ""], "block")
      ).length;
      if (nonBlockDefenders > link.maxNonBlockDefenders) return false;
    }
    return true;
  };

  if (optionalIds.length > MAX_OPTIONAL_DEFENDERS) {
    optionalIds = optionalIds
      .map((id, index) => ({
        id,
        index,
        score: allowed([...stagedIds, id])
          ? scoreIntent({ kind: "defend", instanceIds: [...stagedIds, id] }, input, own, scorers)
          : Number.NEGATIVE_INFINITY,
      }))
      .sort((left, right) => right.score - left.score || left.index - right.index)
      .slice(0, MAX_OPTIONAL_DEFENDERS)
      .map(({ id }) => id);
  }

  let bestIds = [...stagedIds];
  let bestScore = allowed(bestIds)
    ? scoreIntent({ kind: "defend", instanceIds: bestIds }, input, own, scorers)
    : Number.NEGATIVE_INFINITY;
  const combinations = 2 ** optionalIds.length;
  for (let mask = 1; mask < combinations; mask++) {
    const ids = [
      ...stagedIds,
      ...optionalIds.filter((_, index) => (mask & (2 ** index)) !== 0),
    ];
    if (!allowed(ids)) continue;
    const candidateScore = scoreIntent({ kind: "defend", instanceIds: ids }, input, own, scorers);
    if (candidateScore > bestScore) {
      bestIds = ids;
      bestScore = candidateScore;
    }
  }

  return sameIds(bestIds, stagedIds)
    ? undefined
    : { kind: "stage-defenders", instanceIds: bestIds };
}

export function functionalKey(card: CardData | undefined): string {
  return card ? `${card.name.trim().toLowerCase().replace(/\s+/g, " ")}|${card.pitch ?? 0}` : "";
}

export function ownCards(input: BotPolicyInput): Map<number, CardView> {
  const player = input.view.players[input.seat];
  const cards = [
    {
      instanceId: player.heroInstanceId,
      cardId: player.heroCardId,
      owner: player.seat,
      ...(player.heroTapped ? { tapped: true } : {}),
      ...(player.heroCounters ? { counters: player.heroCounters } : {}),
    },
    ...player.hand,
    ...player.arsenal,
    ...player.pitch,
    ...player.graveyard,
    ...player.banish,
    ...player.soul,
    ...Object.values(player.equipment).filter((card): card is CardView => !!card),
    ...player.weapons,
    ...player.board,
  ];
  return new Map(cards.map((card) => [card.instanceId, card]));
}

export function intentCard(
  intent: GameIntent,
  own: ReadonlyMap<number, CardView>,
): CardView | undefined {
  if (
    intent.kind === "play-card" || intent.kind === "play-from-arsenal" ||
    intent.kind === "play-from-zone"
  ) return own.get(intent.instanceId);
  if (intent.kind === "activate-ability") return own.get(intent.sourceInstanceId);
  return undefined;
}

export function pitchIds(intent: GameIntent): readonly number[] {
  if (
    intent.kind === "play-card" || intent.kind === "play-from-arsenal" ||
    intent.kind === "play-from-zone" || intent.kind === "activate-ability"
  ) return intent.pitchInstanceIds;
  return intent.kind === "defend" ? (intent.pitchInstanceIds ?? []) : [];
}

export function pitchValue(
  intent: GameIntent,
  input: BotPolicyInput,
  own: ReadonlyMap<number, CardView> = ownCards(input),
): number {
  return pitchIds(intent).reduce((total, id) => {
    const card = own.get(id);
    return total + Number(input.cards[card?.cardId ?? ""]?.pitch ?? 0);
  }, 0);
}

export function resourcesAfterCost(
  intent: GameIntent,
  cost: number,
  input: BotPolicyInput,
  own: ReadonlyMap<number, CardView> = ownCards(input),
): number {
  return Math.max(0, input.view.players[input.seat].resources + pitchValue(intent, input, own) - cost);
}

export function remainingPitchValue(
  input: BotPolicyInput,
  excluded: ReadonlySet<number>,
): number {
  return input.view.players[input.seat].hand.reduce((total, card) =>
    excluded.has(card.instanceId)
      ? total
      : total + Number(input.cards[card.cardId]?.pitch ?? 0),
  0);
}

export function continuationResources(
  intent: GameIntent,
  currentCost: number,
  input: BotPolicyInput,
  own: ReadonlyMap<number, CardView>,
  additionallyReservedIds: readonly number[] = [],
): number {
  const excluded = new Set([...pitchIds(intent), ...additionallyReservedIds]);
  return resourcesAfterCost(intent, currentCost, input, own) + remainingPitchValue(input, excluded);
}

export function resourcePaymentPitchIds(
  intent: ChooseIntent,
  input: BotPolicyInput,
): readonly number[] | undefined {
  return input.view.pendingDecision?.resourcePayment?.options.find(
    (option) => option.optionId === intent.optionId,
  )?.pitchInstanceIds;
}

function spentCardIds(
  intent: GameIntent,
  input: BotPolicyInput,
  own: ReadonlyMap<number, CardView>,
): Set<number> {
  const spent = new Set<number>();
  if (intent.kind === "defend") {
    for (const id of intent.instanceIds) spent.add(id);
    for (const id of intent.pitchInstanceIds ?? []) spent.add(id);
    return spent;
  }
  if (intent.kind === "choose") {
    for (const id of resourcePaymentPitchIds(intent, input) ?? []) spent.add(id);
    return spent;
  }
  if (
    intent.kind !== "play-card" && intent.kind !== "play-from-arsenal" &&
    intent.kind !== "play-from-zone" && intent.kind !== "activate-ability"
  ) return spent;

  for (const id of intent.pitchInstanceIds) spent.add(id);
  for (const id of intent.alternativeCostCardInstanceIds ?? []) spent.add(id);
  const card = intentCard(intent, own);
  if (card) {
    const me = input.view.players[input.seat];
    if ([...me.hand, ...me.arsenal].some((candidate) => candidate.instanceId === card.instanceId)) {
      spent.add(card.instanceId);
    }
  }
  return spent;
}

function isOffensivePlayIntent(
  intent: GameIntent,
  input: BotPolicyInput,
  own: ReadonlyMap<number, CardView>,
): boolean {
  const card = intentCard(intent, own);
  const data = card ? input.cards[card.cardId] : undefined;
  return isAttack(data) || hasType(data, "weapon");
}

function preservesArsenalCard(
  intent: GameIntent,
  input: BotPolicyInput,
  own: ReadonlyMap<number, CardView>,
): boolean {
  const spent = spentCardIds(intent, input, own);
  const me = input.view.players[input.seat];
  return me.hand.some((card) => !spent.has(card.instanceId)) ||
    me.arsenal.some((card) => !spent.has(card.instanceId));
}

/** During the low-hand opening exception, reserve a card after attacking when
 * possible. An all-in first attack remains available only when no legal
 * attack can both pressure the opponent and retain an arsenal card. */
export function spendsOpeningArsenalReserve(
  intent: GameIntent,
  input: BotPolicyInput,
  own: ReadonlyMap<number, CardView> = ownCards(input),
): boolean {
  if (!isOpeningTurn(input) || shouldPreserveOpeningHand(input) ||
    preservesArsenalCard(intent, input, own)) return false;

  const attacks = input.view.turnFacts?.players[input.seat].attacks ?? 0;
  if (attacks > 0) return true;

  const attacksNow = input.legal.filter((candidate) =>
    isOffensivePlayIntent(candidate, input, own)
  );
  if (attacksNow.some((candidate) => preservesArsenalCard(candidate, input, own))) return true;

  return !isOffensivePlayIntent(intent, input, own) && attacksNow.length > 0;
}

/**
 * Value lost from the single best card that could occupy arsenal next turn.
 * Spending an interchangeable card costs nothing here; spending the unique
 * best option costs only its margin over the best card that remains.
 */
export function nextTurnArsenalOpportunityCost(
  input: BotPolicyInput,
  spentIds: ReadonlySet<number>,
  value: BotPolicyScorers["nextTurnArsenal"],
): number {
  const me = input.view.players[input.seat];
  const bestHandValue = (excluded: ReadonlySet<number>): number => me.hand.reduce(
    (best, card) => excluded.has(card.instanceId) ? best : Math.max(best, value(card, input)),
    0,
  );
  const heldArsenal = me.arsenal[0];
  const before = heldArsenal ? value(heldArsenal, input) : bestHandValue(new Set());
  const after = heldArsenal && !spentIds.has(heldArsenal.instanceId)
    ? value(heldArsenal, input)
    : bestHandValue(spentIds);
  return before - after;
}

function pitchVariantKey(intent: GameIntent, input: BotPolicyInput): string {
  if (intent.kind === "choose" && resourcePaymentPitchIds(intent, input) !== undefined) {
    return JSON.stringify({ kind: "choose", resourcePayment: true });
  }
  if (
    intent.kind === "play-card" || intent.kind === "play-from-arsenal" ||
    intent.kind === "play-from-zone" || intent.kind === "activate-ability" ||
    intent.kind === "defend"
  ) {
    return JSON.stringify({ ...intent, pitchInstanceIds: [] });
  }
  return JSON.stringify(intent);
}

function pitchPattern(
  intent: GameIntent,
  input: BotPolicyInput,
  own: ReadonlyMap<number, CardView>,
): number[] {
  const ids = intent.kind === "choose"
    ? (resourcePaymentPitchIds(intent, input) ?? [])
    : pitchIds(intent);
  return ids.map((id) => {
    const card = own.get(id);
    return Number(input.cards[card?.cardId ?? ""]?.pitch ?? 0);
  });
}

function comparePitchPatterns(left: readonly number[], right: readonly number[]): number {
  const sharedLength = Math.min(left.length, right.length);
  for (let index = 0; index < sharedLength; index++) {
    if (left[index] !== right[index]) return left[index]! - right[index]!;
  }
  // A legal shorter sequence paid the cost without spending another card.
  return right.length - left.length;
}

function samePitchPattern(left: readonly number[], right: readonly number[]): boolean {
  return left.length === right.length && left.every((pitch, index) => pitch === right[index]);
}

/**
 * Keep every card choice matching the best pitch-color pattern for an action.
 * Hero policies can still preserve the most valuable blue (or yellow/red), but
 * they cannot choose a lower color while a higher-color payment is legal.
 */
export function preferredPitchIntents(
  intents: readonly GameIntent[],
  input: BotPolicyInput,
  own: ReadonlyMap<number, CardView> = ownCards(input),
): GameIntent[] {
  const bestPatterns = new Map<string, number[]>();
  for (const intent of intents) {
    const variant = pitchVariantKey(intent, input);
    const pattern = pitchPattern(intent, input, own);
    const best = bestPatterns.get(variant);
    if (!best || comparePitchPatterns(pattern, best) > 0) bestPatterns.set(variant, pattern);
  }
  return intents.filter((intent) =>
    samePitchPattern(pitchPattern(intent, input, own), bestPatterns.get(pitchVariantKey(intent, input)) ?? [])
  );
}

/** Planner candidate set that removes only exact pitch-order permutations.
 * Lower-color alternatives remain so the whole-turn evaluator can decide
 * whether floating resources are more valuable than preserving a blue. A
 * policy may choose the representative order because pitched cards retain
 * that order when they move to the bottom of the deck. */
export function strategicPitchIntents(
  intents: readonly GameIntent[],
  compareOrder?: (left: GameIntent, right: GameIntent) => number,
): GameIntent[] {
  const selected = new Map<string, GameIntent>();
  for (const intent of intents) {
    const normalized = intent.kind === "choose"
      ? intent
      : { ...intent, pitchInstanceIds: [...pitchIds(intent)].sort((a, b) => a - b) };
    const variant = JSON.stringify(normalized);
    const current = selected.get(variant);
    if (!current || (compareOrder?.(intent, current) ?? 0) > 0) {
      selected.set(variant, intent);
    }
  }
  return [...selected.values()];
}

export function isAttack(data: CardData | undefined): boolean {
  return data !== undefined && hasType(data, "action") && !!data.subtypes?.includes("attack");
}

/** Actions the bot may still play or activate on `turn` under a delayed cap. */
export function actionsAllowed(input: BotPolicyInput, turn = input.view.turn): number {
  const limit = input.view.turnFacts?.players[input.seat]?.actionLimit;
  return limit?.turn === turn ? limit.remaining : Number.POSITIVE_INFINITY;
}

export function isOpeningTurn(input: BotPolicyInput): boolean {
  return input.view.turn === 1 && input.view.activePlayer === input.seat;
}

/** Instants rarely block, so a deck this instant-heavy defends poorly on turn one. */
const OPENING_ATTACK_INSTANT_SHARE = 0.15;

function opponentRunsManyInstants(input: BotPolicyInput): boolean {
  const deck = input.decklists?.opponent;
  if (!deck?.length) return false;
  const instants = deck.filter((id) => hasType(input.cards[id], "instant")).length;
  return instants / deck.length >= OPENING_ATTACK_INSTANT_SHARE;
}

/** Preserve the normal first-turn hand-refill advantage unless the opponent
 * has already spent at least half of their opening hand or runs many
 * instants. Otherwise attack while still reserving an arsenal card. */
export function shouldPreserveOpeningHand(input: BotPolicyInput): boolean {
  return isOpeningTurn(input) && input.view.players[1 - input.seat]!.handCount > 2 &&
    !opponentRunsManyInstants(input);
}

export function isOpeningTurnDefense(input: BotPolicyInput): boolean {
  return input.view.turn === 1 && input.view.activePlayer !== input.seat;
}

export function currentLink(input: BotPolicyInput) {
  return [...input.view.chain].reverse().find((link) => !link.resolved);
}

/** Granting go again to this link would take effect. */
export function canGainGoAgain(link: { goAgain?: boolean; goAgainBlocked?: true }): boolean {
  return link.goAgain !== true && link.goAgainBlocked !== true;
}

export function currentAttackIsOurs(input: BotPolicyInput): boolean {
  return currentLink(input)?.attackingCard.owner === input.seat;
}

/** Damage a +`pump` power reaction adds to our current attack past its defenders. */
export function pumpDamageAdded(input: BotPolicyInput, pump: number): number {
  const link = currentLink(input);
  if (!link || link.attackingCard.owner !== input.seat) return 0;
  return Math.max(0, Math.min(pump, link.attackValue + pump - link.defenseValue));
}

export function currentAttackIsOpponents(input: BotPolicyInput): boolean {
  const link = currentLink(input);
  return !!link && link.attackingCard.owner !== input.seat;
}

export function incomingAttackDamage(input: BotPolicyInput): number {
  return Math.max(0, opposingHeroLink(input)?.damage ?? 0);
}

/** Incoming attack damage that prevention effects can still reduce. */
export function preventableAttackDamage(input: BotPolicyInput): number {
  return currentLink(input)?.damageUnpreventable ? 0 : incomingAttackDamage(input);
}

export function currentAttackIsOnStack(input: BotPolicyInput): boolean {
  const link = currentLink(input);
  if (!link?.onStack) return false;
  return input.view.stack.some((layer) =>
    layer.card?.instanceId === link.attackingCard.instanceId
  );
}

/** A resolving opposing effect that threatens damage outside the ordinary
 * attack layer. This deliberately excludes an attack card waiting to resolve
 * so prevention can be coordinated with the later defense step. */
export function opponentDamageEffectOnStack(input: BotPolicyInput): boolean {
  const decision = input.view.pendingDecision;
  if (
    decision?.kind !== "priority-window" &&
    decision?.kind !== "attack-reaction" &&
    decision?.kind !== "defense-reaction"
  ) return false;
  const layer = input.view.stack[0];
  if (!layer || layer.seat === input.seat) return false;
  const link = currentLink(input);
  if (link?.onStack && layer.card?.instanceId === link.attackingCard.instanceId) return false;
  if (/\b(?:deal|deals|damage)\b/i.test(layer.label)) return true;
  const source = layer.card ? input.cards[layer.card.cardId] : undefined;
  return source !== undefined && /\bdeal(?:s)?\b[^.\n]{0,100}\bdamage\b/i.test(source.text);
}

export function visibleOpponentDamageAmount(
  input: BotPolicyInput,
  layer: StackLayerView | undefined = input.view.stack[0],
): number | undefined {
  if (!layer || layer.seat === input.seat) return undefined;
  const sourceText = layer.card ? input.cards[layer.card.cardId]?.text ?? "" : "";
  const match = /\b(\d+)\s+(?:arcane\s+|physical\s+)?damage\b/i.exec(`${layer.label}\n${sourceText}`);
  return match ? Number(match[1]) : undefined;
}

/** Sum public copies of one functional effect that are already resolving or
 * active. An ongoing effect may expose a remaining numeric pool; stack copies
 * use the card's full contribution. */
export function committedEffectAmount(
  input: BotPolicyInput,
  functional: string,
  amountPerStack: number,
  ongoingAmount: (effect: OngoingEffectView) => number = () => amountPerStack,
): number {
  const ongoing = input.view.ongoing.reduce((total, effect) =>
    effect.seat === input.seat && functionalKey(input.cards[effect.cardId]) === functional
      ? total + ongoingAmount(effect)
      : total,
  0);
  return ongoing + stackedEffectAmount(input, functional, amountPerStack);
}

/** Copies of one functional effect still on the stack, before any resolve
 * into the link's `damageToPrevent`. */
export function stackedEffectAmount(input: BotPolicyInput, functional: string, amountPerStack: number): number {
  return input.view.stack.filter((layer) =>
    layer.seat === input.seat && functionalKey(input.cards[layer.card?.cardId ?? ""]) === functional
  ).length * amountPerStack;
}

export function effectIsCommitted(input: BotPolicyInput, functional: string): boolean {
  return committedEffectAmount(input, functional, 1) > 0;
}

export function optionCard(intent: ChooseIntent, input: BotPolicyInput): CardView | null {
  const decision = input.view.pendingDecision;
  const index = decision?.options?.indexOf(intent.optionId) ?? -1;
  return index >= 0 ? (decision?.optionCards?.[index] ?? null) : null;
}

export function scoreArsenalChoice(
  intent: ChooseIntent,
  input: BotPolicyInput,
  value: (card: CardView, input: BotPolicyInput) => number,
): number {
  // Passing leaves the slot empty, worth 0; dead cards score below it.
  const card = optionCard(intent, input);
  return intent.optionId === "pass" || !card ? 0 : value(card, input);
}

const ARSENAL_FILL_PROMPTS: ReadonlySet<string> = new Set([
  "card.out.arsenal.attack.choose",
  "card.out.arsenal.card.choose",
]);

/** Card effects that put the chosen card into our arsenal rank it by arsenal
 * value, not by what is cheapest to give up. */
function arsenalFillScore(
  intent: ChooseIntent,
  input: BotPolicyInput,
  value: BotPolicyScorers["nextTurnArsenal"],
): number | undefined {
  const decision = input.view.pendingDecision;
  if (!ARSENAL_FILL_PROMPTS.has(decision?.promptMessage?.id ?? "")) return undefined;
  const card = optionCard(intent, input);
  // The prompt is shared with effects that pick a card already in arsenal.
  const held = input.view.players[input.seat].arsenal;
  if (card && held.some((other) => other.instanceId === card.instanceId)) return undefined;
  return scoreArsenalChoice(intent, input, value);
}

export function scoreSpendCardChoice(
  intent: ChooseIntent,
  input: BotPolicyInput,
  opportunity: (card: CardView, input: BotPolicyInput) => number,
  base = 20,
  passScore = -5,
): number {
  const card = optionCard(intent, input);
  return card ? base - opportunity(card, input) : passScore;
}

export function scoreBinaryChoice(
  optionId: string,
  acceptScore = 10,
  declineScore = 0,
): number | undefined {
  if (optionId === "yes" || optionId === "accept") return acceptScore;
  if (optionId === "no" || optionId === "decline" || optionId === "pass") return declineScore;
  return undefined;
}

const INERTIA_TRIGGER = "card.trigger.common.inertia.destroy";
const DRAW_TRIGGER = /(^|\.)draw(\.|$)/;

/** Draws resolve after Inertia or it bottoms them, leaving a card to arsenal.
 * Other triggers go first to spend the doomed hand, unless only the drawn cards
 * can pay a lethal upkeep. */
function inertiaTriggerOrderIntent(input: BotPolicyInput): GameIntent | undefined {
  const decision = input.view.pendingDecision;
  if (decision?.kind !== "order-triggers") return undefined;
  const ids = decision.options ?? [];
  const messages = decision.optionMessages ?? [];
  if (!messages.some((message) => message?.id === INERTIA_TRIGGER)) return undefined;
  const otherRank = input.view.players[input.seat].hand.length === 0 && lethalUpkeepReserve(input) > 0 ? 3 : 0;
  const rank = (index: number): number => {
    const id = messages[index]?.id ?? "";
    return id === INERTIA_TRIGGER ? 1 : DRAW_TRIGGER.test(id) ? 2 : otherRank;
  };
  const order = ids.map((_, index) => index).sort((left, right) => rank(left) - rank(right) || left - right);
  return { kind: "order-triggers", optionIds: order.map((index) => ids[index]!) };
}

/** Resolve cross-hero invariants before strategy-specific scoring. Shared
 * policy may only return an intent the engine exposes, or a reordered trigger list. */
export function chooseSharedPolicyIntent(input: BotPolicyInput): GameIntent | undefined {
  const decision = input.view.pendingDecision;
  if (!decision) return undefined;
  const triggerOrder = inertiaTriggerOrderIntent(input);
  if (triggerOrder) return triggerOrder;
  const upkeep = chooseUpkeepPayment(input);
  if (upkeep) return upkeep;
  const unneededBoost = unneededDefenseBoostIntent(input);
  if (unneededBoost) return unneededBoost;
  const combatShrink = combatCardReduceIntent(input);
  if (combatShrink) return combatShrink;
  const graveyardEquip = graveyardEquipIntent(input);
  if (graveyardEquip) return graveyardEquip;
  const spellvoid = spellvoidIntent(input);
  if (spellvoid) return spellvoid;
  const arsenalSink = arsenalSinkIntent(input);
  if (arsenalSink) return arsenalSink;

  const incoming = arcaneBarrierIncoming(decision);
  if (incoming === undefined) return undefined;

  const minimumToSurvive = incoming - input.view.players[input.seat].life + 1;
  if (minimumToSurvive <= 0) return undefined;

  const offered = input.legal.flatMap((intent) => {
    if (intent.kind !== "choose") return [];
    const match = /^pay (\d+)$/.exec(intent.optionId);
    return match ? [{ intent, amount: Number(match[1]) }] : [];
  });
  const survivable = offered.filter(({ amount }) => amount >= minimumToSurvive);
  if (survivable.length === 0) return undefined;

  return survivable.reduce((best, candidate) =>
    candidate.amount < best.amount ? candidate : best
  ).intent;
}

/** Spellvoid: destroy the piece that prevents the most damage for the least
 * blocking given up. Outside lethal, only equipment whose whole Spellvoid is
 * used and outweighs its block is spent. */
function spellvoidIntent(input: BotPolicyInput): GameIntent | undefined {
  const decision = input.view.pendingDecision;
  if (decision?.promptMessage?.id !== "engine.decision.damage.spellvoid") return undefined;
  const incoming = decision.promptMessage.values?.amount;
  if (typeof incoming !== "number" || incoming <= 0) return undefined;
  const me = input.view.players[input.seat];
  const equipped = new Set(Object.values(me.equipment).flatMap((card) => card ? [card.instanceId] : []));
  const lethal = incoming >= me.life;
  let best: { intent: GameIntent; survives: boolean; score: number } | undefined;
  for (const intent of input.legal) {
    if (intent.kind !== "choose" || !intent.optionId.startsWith("destroy ")) continue;
    const card = optionCard(intent, input);
    if (!card) continue;
    const data = input.cards[card.cardId];
    // Spellvoid X is offered only while X is at least 1.
    const spellvoid = Math.max(1, ...(data?.keywords ?? [])
      .flatMap((keyword) => /^spellvoid (\d+)$/i.exec(keyword)?.[1] ?? []).map(Number));
    const prevented = Math.min(incoming, spellvoid);
    const blockLoss = equipped.has(card.instanceId)
      ? Math.max(0, card.defense ?? data?.defense ?? 0) * BLOCK_USE_RATE
      : undefined;
    const score = prevented - (blockLoss ?? 0);
    if (!lethal && (blockLoss === undefined || prevented < spellvoid || score <= 0)) continue;
    const survives = incoming - prevented < me.life;
    if (!best || (survives && !best.survives) || (survives === best.survives && score > best.score)) {
      best = { intent, survives, score };
    }
  }
  return best?.intent;
}

/** No Hero Stands Alone: the clash winner shrinks the other side of the link. */
function combatCardReduceIntent(input: BotPolicyInput): GameIntent | undefined {
  if (input.view.pendingDecision?.promptMessage?.id !== "card.sup.combat.card.reduce") return undefined;
  const link = currentLink(input);
  if (!link) return undefined;
  const targets = link.attackingCard.owner === input.seat
    ? [...link.defendingCards].sort((left, right) => (right.defense ?? 0) - (left.defense ?? 0))
    : [link.attackingCard];
  return targets.flatMap((card) =>
    input.legal.filter((intent) => intent.kind === "choose" && intent.optionId === String(card.instanceId))
  )[0];
}

/** Rake Back: a free equipment from the graveyard is always taken, sturdiest first. */
function graveyardEquipIntent(input: BotPolicyInput): GameIntent | undefined {
  if (input.view.pendingDecision?.promptMessage?.id !== "card.aol.graveyard.equipment.equip") return undefined;
  const equipment = input.view.players[input.seat].equipment;
  let best: { intent: GameIntent; defense: number } | undefined;
  for (const intent of input.legal) {
    if (intent.kind !== "choose") continue;
    const card = optionCard(intent, input);
    const data = card ? input.cards[card.cardId] : undefined;
    if (!data) continue;
    const slot = (["head", "chest", "arms", "legs"] as const).find((candidate) =>
      (data.subtypes ?? []).includes(candidate));
    if (slot && equipment[slot]) continue;
    const defense = data.defense ?? 0;
    if (!best || defense > best.defense) best = { intent, defense };
  }
  return best?.intent;
}

function arcaneBarrierIncoming(decision: NonNullable<GameView["pendingDecision"]>): number | undefined {
  const semanticAmount = decision.promptMessage?.id === "engine.decision.damage.arcane.barrier"
    ? decision.promptMessage.values?.amount
    : undefined;
  const fallbackAmount = /arcane barrier: you would be dealt (\d+) arcane damage/i
    .exec(decision.prompt)?.[1];
  const incoming = typeof semanticAmount === "number"
    ? semanticAmount
    : fallbackAmount === undefined
    ? undefined
    : Number(fallbackAmount);
  return incoming !== undefined && Number.isSafeInteger(incoming) && incoming > 0 ? incoming : undefined;
}

function arcaneBarrierPitchNeed(decision: NonNullable<GameView["pendingDecision"]>): number | undefined {
  const semanticNeed = decision.promptMessage?.id === "engine.decision.damage.arcane.barrier.pay"
    ? decision.promptMessage.values?.need
    : undefined;
  const fallbackNeed = /pitch cards to pay \d+ for arcane barrier \((\d+) more needed\)/i
    .exec(decision.prompt)?.[1];
  const need = typeof semanticNeed === "number"
    ? semanticNeed
    : fallbackNeed === undefined
    ? undefined
    : Number(fallbackNeed);
  return need !== undefined && Number.isSafeInteger(need) && need > 0 ? need : undefined;
}

interface BarrierPitch {
  ids: readonly number[];
  /** Damage equivalents of next turn's response the pitched cards give up. */
  loss: number;
  overpay: number;
}

/** Cheapest hand pitch covering `need`, priced by the hero's response model:
 * a pitched card is gone until the next draw, so its cost is what the
 * remaining hand and arsenal no longer threaten. A blue card whose resources
 * the next turn does not need is nearly free. */
function cheapestBarrierPitch(
  input: BotPolicyInput,
  model: ResponseModel,
  candidates: readonly CardView[],
  need: number,
): BarrierPitch | undefined {
  if (need <= 0) return { ids: [], loss: 0, overpay: 0 };
  const offensive = model.offensiveCards(input);
  const full = model.evaluateResponse(offensive, input).total;
  const pitchable = candidates.filter((card) => Number(input.cards[card.cardId]?.pitch ?? 0) > 0);
  let best: BarrierPitch | undefined;
  for (let mask = 1; mask < 2 ** pitchable.length; mask++) {
    const selected = pitchable.filter((_, index) => (mask & (2 ** index)) !== 0);
    const pitched = selected.reduce((total, card) => total + Number(input.cards[card.cardId]?.pitch ?? 0), 0);
    if (pitched < need) continue;
    const spent = new Set(selected.map((card) => card.instanceId));
    // Larger pitches are only worth examining when every card is needed.
    if (selected.some((card) => pitched - Number(input.cards[card.cardId]?.pitch ?? 0) >= need)) continue;
    const remaining = model.evaluateResponse(offensive.filter((card) => !spent.has(card.instanceId)), input).total;
    const candidate = { ids: [...spent], loss: Math.max(0, full - remaining), overpay: pitched - need };
    if (!best || candidate.loss < best.loss - 1e-9 ||
      (Math.abs(candidate.loss - best.loss) <= 1e-9 &&
        (candidate.ids.length < best.ids.length ||
          (candidate.ids.length === best.ids.length && candidate.overpay < best.overpay)))) {
      best = candidate;
    }
  }
  return best;
}

/** Non-lethal Arcane Barrier: pay when the damage prevented outweighs the
 * next-turn response lost to the pitch. Floating resources are free, and
 * spare blue pitch is the classic answer to Wizard arcane. Once an amount is
 * chosen, each pitch step reselects the cheapest cover for what remains. */
export function chooseArcaneBarrierIntent(
  input: BotPolicyInput,
  model: ResponseModel,
): GameIntent | undefined {
  const decision = input.view.pendingDecision;
  if (!decision) return undefined;
  const me = input.view.players[input.seat];
  const need = arcaneBarrierPitchNeed(decision);
  if (need !== undefined) {
    const offered = new Set(input.legal.flatMap((intent) =>
      intent.kind === "choose" ? [intent.optionId] : []
    ));
    const candidates = me.hand.filter((card) => offered.has(String(card.instanceId)));
    const plan = cheapestBarrierPitch(input, model, candidates, need);
    if (!plan || plan.ids.length === 0) return undefined;
    const next = [...plan.ids].sort((left, right) => {
      const pitch = (id: number) => Number(input.cards[me.hand.find((card) => card.instanceId === id)!.cardId]?.pitch ?? 0);
      return pitch(right) - pitch(left);
    })[0]!;
    return input.legal.find((intent) => intent.kind === "choose" && intent.optionId === String(next));
  }

  const incoming = arcaneBarrierIncoming(decision);
  if (incoming === undefined) return undefined;
  const offered = input.legal.flatMap((intent) => {
    if (intent.kind !== "choose") return [];
    const match = /^pay (\d+)$/.exec(intent.optionId);
    return match ? [{ intent, amount: Number(match[1]) }] : [];
  });
  const free = me.resources + (me.chi ?? 0);
  let best: { intent: GameIntent; score: number; amount: number } | undefined;
  for (const { intent, amount } of offered) {
    const plan = cheapestBarrierPitch(input, model, me.hand, amount - free);
    if (!plan) continue;
    const score = Math.min(amount, incoming) - plan.loss;
    if (!best || score > best.score + 1e-9 ||
      (Math.abs(score - best.score) <= 1e-9 && amount < best.amount)) {
      best = { intent, score, amount };
    }
  }
  return best?.intent;
}

export interface PlannedPrevention {
  amount: number;
  consumedIds: readonly number[];
  resourceCost: number;
  reactionIds?: readonly number[];
  pitchIds?: readonly number[];
  preventionIds?: readonly number[];
}

function minimumPitchForCost(
  cost: number,
  resources: number,
  candidates: readonly CardView[],
  input: BotPolicyInput,
): readonly number[] | undefined {
  const needed = Math.max(0, cost - resources);
  if (needed === 0) return [];
  let best: { ids: number[]; overpay: number } | undefined;
  for (let mask = 1; mask < 2 ** candidates.length; mask++) {
    const selected = candidates.filter((_, index) => (mask & (2 ** index)) !== 0);
    const pitched = selected.reduce(
      (total, card) => total + Number(input.cards[card.cardId]?.pitch ?? 0),
      0,
    );
    if (pitched < needed) continue;
    const overpay = pitched - needed;
    if (!best || selected.length < best.ids.length ||
      (selected.length === best.ids.length && overpay < best.overpay)) {
      best = { ids: selected.map((card) => card.instanceId), overpay };
    }
  }
  return best?.ids;
}

/** Planned defense-reaction package, including the reaction cards and pitch
 * cards it consumes. This is an approximation of future legality, but unlike
 * the old value-only estimate it accounts for ordinary hand pitching. */
export function plannedDefenseReactionPlan(
  input: BotPolicyInput,
  intent: DefendIntent,
): PlannedPrevention {
  const link = currentLink(input);
  if (!link || link.targetAlly) {
    return {
      amount: 0,
      consumedIds: [],
      resourceCost: 0,
      reactionIds: [],
      pitchIds: [],
      preventionIds: [],
    };
  }
  const me = input.view.players[input.seat];
  const handIds = new Set(me.hand.map((card) => card.instanceId));
  const blockedFromHand = intent.instanceIds.some((id) => handIds.has(id));
  const spent = new Set([...intent.instanceIds, ...(intent.pitchInstanceIds ?? [])]);
  const candidates = [
    ...((link.dominate && blockedFromHand) || link.defenseReactionsBlockedFromHand ? [] : me.hand),
    ...(link.defenseReactionsBlockedFromArsenal ? [] : me.arsenal),
  ].filter((card) =>
    !spent.has(card.instanceId) && hasType(input.cards[card.cardId], "defense-reaction") &&
    !mirageNullifiesDefense(input.cards[card.cardId], input)
  );

  const options: PlannedPrevention[] = [{
    amount: 0,
    consumedIds: [],
    resourceCost: 0,
    reactionIds: [],
    pitchIds: [],
    preventionIds: [],
  }];
  for (let mask = 1; mask < 2 ** candidates.length; mask++) {
    const reactions = candidates.filter((_, index) => (mask & (2 ** index)) !== 0);
    const reactionIds = new Set(reactions.map((card) => card.instanceId));
    const cost = reactions.reduce(
      (total, card) => total + Math.max(0, input.cards[card.cardId]?.cost ?? 0),
      0,
    );
    const pitchCandidates = me.hand.filter((card) =>
      !spent.has(card.instanceId) && !reactionIds.has(card.instanceId) &&
      Number(input.cards[card.cardId]?.pitch ?? 0) > 0
    );
    const payment = minimumPitchForCost(cost, me.resources, pitchCandidates, input);
    if (!payment) continue;
    const defense = reactions.reduce((total, card) => total + reactionDefense(card, input), 0);
    options.push({
      amount: defense,
      consumedIds: [...reactionIds, ...payment],
      resourceCost: cost,
      reactionIds: [...reactionIds],
      pitchIds: [...payment],
      preventionIds: [],
    });
  }
  // The attacker can still spend public pumps after the last reaction.
  const incoming = Math.max(0, link.damage);
  const threatened = Math.max(incoming, threatenedAttackDamage(input));
  const target = threatened >= me.life ? threatened - me.life + 1 : incoming;
  const covering = options.filter((option) => option.amount >= target);
  const ranked = covering.length > 0 ? covering : options;
  return [...ranked].sort((left, right) => {
    if (covering.length > 0 && left.amount !== right.amount) return left.amount - right.amount;
    if (covering.length === 0 && left.amount !== right.amount) return right.amount - left.amount;
    return left.consumedIds.length - right.consumedIds.length;
  })[0]!;
}

export function plannedDefenseReactionValue(
  input: BotPolicyInput,
  intent: DefendIntent,
): number {
  return plannedDefenseReactionPlan(input, intent).amount;
}

/** Projected defense covers delayed reaction debuffs (Nerve Scalpel) the card's own value omits. */
export function reactionDefense(card: CardView, input: BotPolicyInput): number {
  const decision = input.view.pendingDecision;
  const projected = decision?.player === input.seat
    ? decision.reactionDefense?.find((entry) => entry.instanceId === card.instanceId)
    : undefined;
  if (projected) return projected.defense;
  return Math.max(0, card.defense ?? input.cards[card.cardId]?.defense ?? 0);
}

/** Defense already committed by this bot's unresolved reaction cards. */
export function pendingDefenseReactionValue(input: BotPolicyInput): number {
  return input.view.stack.reduce((total, layer) => {
    if (layer.seat !== input.seat || !layer.card) return total;
    const data = input.cards[layer.card.cardId];
    if (!data || !hasType(data, "defense-reaction") || mirageNullifiesDefense(data, input)) return total;
    return total + reactionDefense(layer.card, input);
  }, 0);
}

export function scoreDefenseReaction(
  data: CardData,
  input: BotPolicyInput,
  card?: CardView,
): number {
  const link = currentLink(input);
  const incoming = link
    ? Math.max(0, link.damage - pendingDefenseReactionValue(input))
    : 0;
  if (input.view.pendingDecision?.kind !== "defense-reaction" || incoming === 0) return -100;
  if (mirageNullifiesDefense(data, input)) return -100;
  const defense = card ? reactionDefense(card, input) : Math.max(0, data.defense ?? 0);
  const me = input.view.players[input.seat];
  const threatened = Math.max(incoming, threatenedAttackDamage(input) - pendingDefenseReactionValue(input));
  if (link && Math.max(link.attackValue, threatened) >= me.life) {
    const minimumToSurvive = threatened - me.life + 1;
    if (minimumToSurvive <= 0) return -100;
    if (defense >= minimumToSurvive) {
      return 100 - (defense - minimumToSurvive) * 1.5;
    }
  }
  const prevented = Math.min(incoming, defense);
  const overblock = Math.max(0, defense - incoming);
  return 20 + prevented * 4 - overblock * 1.5;
}

const WAGER_TOKEN_VALUES: Readonly<Record<string, number>> = {
  "blade dance": 5,
  flurry: 8,
  agility: 5,
  gold: 5,
  vigor: 4,
  courage: 3,
  might: 3,
};

/** Strategic value of winning one projected Wager reward. Reward labels are
 * public, exhaustive descriptions supplied by the engine, so shared bot
 * policy can evaluate them without knowing the source card's identity. */
export function wagerRewardValue(reward: string): number {
  const normalized = reward.trim().toLowerCase();
  if (normalized.length === 0 || normalized === "no specified prize") return 0;

  const lifeLoss = /winner loses (\d+) life/.exec(normalized);
  if (lifeLoss) return -Number(lifeLoss[1]);
  if (/winner discards (?:a|\d+) card/.test(normalized)) return -6;
  if (/winner destroys .*arsenal/.test(normalized)) return -5;

  let value = 0;
  let recognized = false;
  if (normalized.includes("winner creates")) {
    for (const [name, tokenValue] of Object.entries(WAGER_TOKEN_VALUES)) {
      if (normalized.includes(name)) {
        value += tokenValue;
        recognized = true;
      }
    }
    if (!recognized) {
      value += 3;
      recognized = true;
    }
  }
  if (/winner draws (?:a|\d+) card/.test(normalized)) {
    value += 6;
    recognized = true;
  }
  if (/other hero discards (?:a|\d+) card/.test(normalized)) {
    value += 5;
    recognized = true;
  }
  if (normalized.includes("intellect")) {
    value += 6;
    recognized = true;
  }
  if (normalized.includes("searches their deck")) {
    value += 5;
    recognized = true;
  }
  if (normalized.includes("equip an equipment card from their graveyard")) {
    value += 4;
    recognized = true;
  }
  return recognized ? value : 2;
}

/** Stopping a Wager both earns its prize and denies that same prize to the
 * attacker, so the block comparison uses twice the winner-side value. */
function wagerDefenseSwing(rewards: readonly string[] | undefined): number {
  return 2 * (rewards ?? []).reduce(
    (total, reward) => total + wagerRewardValue(reward),
    0,
  );
}

/** Opportunity cost of one equipment block. Durable keywords lose counters
 * rather than the whole card, so price the defense actually worn away instead
 * of charging every armor piece as though it had Blade Break. */
function equipmentWearCost(card: CardView, input: BotPolicyInput, model: HeroCycleModel): number {
  const data = input.cards[card.cardId];
  const keywords = new Set((data?.keywords ?? []).map((keyword) => keyword.toLowerCase()));
  const defense = Math.max(0, card.defense ?? data?.defense ?? 0);
  if (keywords.has("battleworn")) return 1;
  if (keywords.has("temper")) return defense <= 1 ? 2 : 1.5;
  if (keywords.has("guardwell")) return Math.max(1, defense);
  if (keywords.has("blade break")) {
    const abilityValue = model.equipmentAbilityValue?.(card, input) ?? destroyedAbilityValue(card, input);
    return Math.max(2, defense) + abilityValue;
  }
  return defense > 0 ? 2 : 0;
}

/** Destroyed armor also takes its printed ability out of the rest of the game. */
const EQUIPMENT_ABILITY_VALUE = 1;
/** The Spring Tunic's future resources beyond the energy it already holds. */
const SPRING_TUNIC_FUTURE_RESOURCES = 1;

function destroyedAbilityValue(card: CardView, input: BotPolicyInput): number {
  if (isSpringTunic(card, input)) return SPRING_TUNIC_FUTURE_RESOURCES + (card.counters?.energy ?? 0) / 3;
  // weaponLockCost already prices Kabuto's lock.
  if (isWeaponLock(card, input)) return 0;
  const keywords = [...equipmentKeywords(card, input)];
  const hasAbility = (input.cards[card.cardId]?.text ?? "").split("\n").some((raw) => {
    const line = raw.trim().toLowerCase();
    return line !== "" && !line.startsWith("(") && !keywords.some((keyword) => line.startsWith(keyword));
  });
  return hasAbility ? EQUIPMENT_ABILITY_VALUE : 0;
}

/** Already Dead-style hits banish or destroy a defender, armor included. */
function onHitRemovesDefender(link: ChainLinkView, attackText: string): boolean {
  return [attackText, ...(link.onHitEffects ?? []).map((effect) => effect.text)].some((text) =>
    /\bhits?\b[^.]*\b(?:banish|destroy)\b[^.]*\bdefending\b/i.test(text)
  );
}

/** Losing armor outright costs at least what Blade Break wear does. */
function removedEquipmentLoss(card: CardView, input: BotPolicyInput): number {
  return Math.max(2, card.defense ?? input.cards[card.cardId]?.defense ?? 0);
}

function equipmentKeywords(card: CardView, input: BotPolicyInput): ReadonlySet<string> {
  return new Set((input.cards[card.cardId]?.keywords ?? []).map((keyword) => keyword.toLowerCase()));
}

/** Whether gaining `gain` resources (Spring Tunic, Energy Potion) closes a cost
 * gap: it pays a wanted cost that the floating resources plus the rest of the
 * hand's pitch cannot. Unspent resources drain at end of turn, so any other
 * gain is wasted. */
export function resourceGainClosesCost(
  input: BotPolicyInput,
  wants: readonly { readonly card: CardView; readonly cost: number }[],
  gain: number,
): boolean {
  const resources = input.view.players[input.seat].resources;
  return wants.some(({ card, cost }) => {
    const available = resources + remainingPitchValue(input, new Set([card.instanceId]));
    return available < cost && available + gain >= cost;
  });
}

/** Armor that may put a hand or arsenal card on the bottom of the deck when it
 * defends (Crown of Providence), emptying an arsenal an on-hit would take. */
const SINKS_ON_DEFEND =
  /when you defend with [^.]*?, you may put a card from your hand or arsenal on the bottom of your deck/i;

function sinksArsenalOnDefend(card: CardView, input: BotPolicyInput): boolean {
  return SINKS_ON_DEFEND.test(input.cards[card.cardId]?.text ?? "");
}

function linkOnHit(
  input: BotPolicyInput,
  link: NonNullable<ReturnType<typeof currentLink>>,
  defenderHasArsenal: boolean,
): OnHitEvaluation {
  const me = input.view.players[input.seat];
  const attacker = input.view.players[1 - input.seat]!;
  return evaluateOnHit({
    effects: link.onHitEffects ?? [],
    sourceText: input.cards[link.attackingCard.cardId]?.text ?? "",
    attackerCanContinue: link.goAgain === true || attacker.actionPoints > 0,
    attackerCanArsenal: attacker.arsenalCount === 0,
    defenderHasHand: me.handCount > 0,
    defenderHasArsenal,
  });
}

/** Sink the arsenal card with a defending Crown of Providence-style piece when
 * a landing hit would destroy or banish it. */
function arsenalSinkIntent(input: BotPolicyInput): GameIntent | undefined {
  const decision = input.view.pendingDecision;
  if (decision?.kind !== "choose-target" || decision.player !== input.seat || !decision.options?.includes("no")) {
    return undefined;
  }
  const link = currentLink(input);
  if (!link || link.attackingCard.owner === input.seat || link.attackValue <= link.defenseValue) return undefined;
  const me = input.view.players[input.seat];
  const equipmentIds = new Set(
    Object.values(me.equipment).flatMap((card) => card ? [card.instanceId] : []),
  );
  if (!link.defendingCards.some((card) => equipmentIds.has(card.instanceId) && sinksArsenalOnDefend(card, input))) {
    return undefined;
  }
  if (!linkOnHit(input, link, true).destroysOccupiedArsenal) return undefined;
  const arsenalIds = new Set(me.arsenal.map((card) => String(card.instanceId)));
  const option = decision.options.find((id) => arsenalIds.has(id));
  return option === undefined
    ? undefined
    : input.legal.find((intent) => intent.kind === "choose" && intent.optionId === option);
}

function isSpringTunic(card: CardView, input: BotPolicyInput): boolean {
  return input.cards[card.cardId]?.name.trim().toLowerCase() === "fyendal's spring tunic";
}

function isBladeBeckoner(card: CardView, input: BotPolicyInput): boolean {
  return input.cards[card.cardId]?.name.trim().toLowerCase().startsWith("blade beckoner ") === true;
}

/** Kabuto spent with no weapon swing left forfeits its later denial. */
const WASTED_WEAPON_LOCK_COST = 3;

function isWeaponLock(card: CardView, input: BotPolicyInput): boolean {
  return input.cards[card.cardId]?.name.trim().toLowerCase() === "kabuto of imperial authority";
}

/** Kabuto's denied swing, sized like a continuation attack; go again can arrive mid-chain. */
function weaponLockValue(input: BotPolicyInput): number {
  const attacker = input.view.players[1 - input.seat]!;
  return Math.min(6, 3 + attacker.handCount + attacker.arsenalCount);
}

/** An opponent weapon can still activate this turn. */
function opponentWeaponAttackLeft(input: BotPolicyInput): boolean {
  if (input.view.turnFacts?.players[1 - input.seat]?.weaponAttacksProhibited === true) return false;
  return input.view.players[1 - input.seat]!.weapons.some((weapon) =>
    !weapon.usedAbilityIndexes?.includes(0) || (weapon.remainingAbilityActivations?.[0] ?? 0) > 0
  );
}

/** Power the current attack gains (or loses) once `defenders` are declared,
 * from the engine's defend projection: the link's attack value is computed
 * from its defenders, so a charged Boltyn's bonus against attack action
 * defenders is missing from the link until the block commits. The projection
 * prices each defender added alone, so a set takes its largest change. Fragment
 * resolves after the projection, so its -2 per trigger is added here. */
export function defendersAttackChange(input: BotPolicyInput, defenders: readonly CardView[]): number {
  const link = currentLink(input);
  const decision = input.view.pendingDecision;
  if (!link || decision?.kind !== "defend" || decision.player !== input.seat) return 0;
  const changes = defenders.flatMap((card) => {
    const projected = decision.defenderDefense?.find((entry) => entry.instanceId === card.instanceId);
    return projected ? [projected.attack - link.attackValue] : [];
  });
  return (changes.length > 0 ? Math.max(...changes) : 0) - fragmentPowerLoss(input, link, defenders);
}

/** Fragment triggers once per defender with 2+ defense. */
function fragmentPowerLoss(input: BotPolicyInput, link: ChainLinkView, defenders: readonly CardView[]): number {
  const fragment = input.cards[link.attackingCard.cardId]?.keywords?.some((keyword) =>
    keyword.toLowerCase() === "fragment"
  );
  return fragment ? 2 * defenders.filter((card) => defenderDefense(card, input) >= 2).length : 0;
}

/** Defense a card would contribute if it defended the current attack. */
export function defenderDefense(card: CardView, input: BotPolicyInput): number {
  // The engine's projection includes delayed defend-event effects, such as
  // Spider's Bite's -1 defense on the next attack action defenders, which
  // the card's own defense value cannot show.
  const decision = input.view.pendingDecision;
  const projected = decision?.kind === "defend" && decision.player === input.seat
    ? decision.defenderDefense?.find((entry) => entry.instanceId === card.instanceId)
    : undefined;
  if (projected) return projected.defense;
  const link = currentLink(input);
  const data = input.cards[card.cardId];
  if (
    isBladeBeckoner(card, input) &&
    hasType(input.cards[link?.attackingCard.cardId ?? ""], "weapon")
  ) {
    // CardView.defense has already clamped printed defense minus counters to
    // zero. Blade Beckoner's continuous bonus is applied before that clamp,
    // so reconstruct the raw value or a second Guardwell use incorrectly
    // looks like it still blocks for one.
    return Math.max(0, (data?.defense ?? card.defense ?? 0) - (card.defCounters ?? 0) + 1);
  }
  if (mirageNullifiesDefense(data, input)) return 0;
  return Math.max(0, card.defense ?? data?.defense ?? 0);
}

/** Unity: +1{d} on each such equipment defending beside a card from hand.
 * It is a defend trigger, so the staged-defense projection never shows it. */
function unityDefenseBonus(chosen: readonly CardView[], input: BotPolicyInput): number {
  const handIds = new Set(input.view.players[input.seat].hand.map((card) => card.instanceId));
  if (!chosen.some((card) => handIds.has(card.instanceId))) return 0;
  return chosen.filter((card) =>
    !handIds.has(card.instanceId) && input.cards[card.cardId]?.keywords?.includes("Unity")
  ).length;
}

/** Mirage (8.3.25) destroys this defender before damage, so it blocks nothing. */
function mirageNullifiesDefense(data: CardData | undefined, input: BotPolicyInput): boolean {
  const link = currentLink(input);
  return !!link && link.attackValue >= 6 &&
    !!data?.keywords?.some((keyword) => keyword.toLowerCase() === "mirage") &&
    !(input.cards[link.attackingCard.cardId]?.classes ?? []).includes("illusionist");
}

/** Defense of the chosen defender the engine says triggers Phantasm, the only
 * block the destruction needs, or undefined when none does. */
function phantasmDefenderDefense(input: BotPolicyInput, chosen: readonly CardView[]): number | undefined {
  const decision = input.view.pendingDecision;
  if (decision?.kind !== "defend") return undefined;
  const qualifying = chosen.filter((card) =>
    decision.defenderDefense?.some((entry) => entry.instanceId === card.instanceId && entry.triggersPhantasm)
  );
  return qualifying.length > 0
    ? Math.max(...qualifying.map((card) => defenderDefense(card, input)))
    : undefined;
}

function isMidgameDurableArmor(card: CardView, input: BotPolicyInput): boolean {
  if (input.view.players[input.seat].life > 20) return false;
  const data = input.cards[card.cardId];
  const keywords = equipmentKeywords(card, input);
  return Math.max(0, data?.defense ?? 0) >= 2 &&
    (keywords.has("battleworn") || keywords.has("temper"));
}

export type DefensePermission = "forbid" | "allow" | "require";

export interface ResponseEvaluation {
  damageThreatened: number;
  futureHandValue: number;
  arsenalValue: number;
  boardValue: number;
  strategicAdjustment: number;
  total: number;
}

export function responseEvaluation(
  value: Partial<Omit<ResponseEvaluation, "total">>,
): ResponseEvaluation {
  const response = {
    damageThreatened: value.damageThreatened ?? 0,
    futureHandValue: value.futureHandValue ?? 0,
    arsenalValue: value.arsenalValue ?? 0,
    boardValue: value.boardValue ?? 0,
    strategicAdjustment: value.strategicAdjustment ?? 0,
  };
  return {
    ...response,
    total: response.damageThreatened
      + response.futureHandValue
      + response.arsenalValue
      + response.boardValue
      + response.strategicAdjustment,
  };
}

export interface ContinuationProfile {
  stopProbability: number;
  representativeAttack: number;
}

export interface DefenseCandidateContext {
  input: BotPolicyInput;
  intent: DefendIntent;
  chosen: readonly CardView[];
  stagedIds: ReadonlySet<number>;
  consumedIds: ReadonlySet<number>;
  incoming: number;
  defense: number;
  plannedPrevention: PlannedPrevention;
  lethal: boolean;
  survives: boolean;
  stopsHit: boolean;
  /** The landing hit banishes or destroys a defending card. */
  removesDefenderOnHit: boolean;
  onHit: OnHitEvaluation;
}

export interface ResponseModel {
  offensiveCards(input: BotPolicyInput): readonly CardView[];
  evaluateResponse(cards: readonly CardView[], input: BotPolicyInput): ResponseEvaluation;
}

export interface HeroCycleModel extends ResponseModel {
  cardOpportunity(card: CardView, input: BotPolicyInput): number;
  /** Return the complete planned prevention package, or null when this defense
   * plan spends a card the hero policy must reserve. */
  plannedPrevention?(
    input: BotPolicyInput,
    intent: DefendIntent,
    spentIds: ReadonlySet<number>,
    reactionPlan: PlannedPrevention,
  ): PlannedPrevention | null;
  canUseDefender?(card: CardView, input: BotPolicyInput): boolean;
  /** Equipment whose defense is free to cash in now because the hero expects
   * to refresh it or consume it offensively on the following turn. */
  equipmentUseIsFree?(card: CardView, input: BotPolicyInput): boolean;
  /** Rest-of-game value of a piece's printed ability when blocking destroys
   * it; undefined falls back to the generic estimate. */
  equipmentAbilityValue?(card: CardView, input: BotPolicyInput): number | undefined;
  lifeThresholds?: readonly LifeThreshold[];
  /** The response model reads `heroAbilitiesLost`, so a landed lock is priced
   * by the projection rather than the flat on-hit estimate. */
  pricesHeroAbilityLoss?: boolean;
  /** Life the next end phase drains while the hero has no abilities. */
  endPhaseDrainWithoutHeroAbilities?(input: BotPolicyInput): number;
  responseLossWeight?: number;
  defensePermission?(candidate: DefenseCandidateContext): DefensePermission;
  adjustCycleValue?(
    value: ValueBreakdown,
    candidate: DefenseCandidateContext,
  ): ValueBreakdown;
  continuationProfile?(
    input: BotPolicyInput,
    link: NonNullable<ReturnType<typeof currentLink>>,
  ): Partial<ContinuationProfile>;
}

export interface DefenseCycleTrace {
  score: number;
  value: ValueBreakdown;
  eligible: boolean;
  lethal: boolean;
  survives: boolean;
  stopsHit: boolean;
  permission: DefensePermission;
  onHit: OnHitEvaluation;
  stopProbability: number;
  representativeAttack: number;
  stopResponse: ResponseEvaluation;
  continueResponse: ResponseEvaluation;
  defenderIds: readonly number[];
  pitchIds: readonly number[];
  plannedPreventionIds: readonly number[];
  reactionIds: readonly number[];
  equipmentIds: readonly number[];
  consumedIds: readonly number[];
  continuationDefenderIds: readonly number[];
  futureDamagePrevented: number;
}

export type DefenseValueTrace = DefenseCycleTrace;

const EMPTY_RESPONSE = responseEvaluation({});

function traceDefaults(): Pick<DefenseCycleTrace,
  "permission" | "onHit" | "stopProbability" | "representativeAttack" |
  "stopResponse" | "continueResponse" | "defenderIds" | "pitchIds" |
  "plannedPreventionIds" | "reactionIds" | "equipmentIds" | "consumedIds" |
  "continuationDefenderIds" |
  "futureDamagePrevented"
> {
  return {
    permission: "allow",
    onHit: EMPTY_ON_HIT_EVALUATION,
    stopProbability: 1,
    representativeAttack: 0,
    stopResponse: EMPTY_RESPONSE,
    continueResponse: EMPTY_RESPONSE,
    defenderIds: [],
    pitchIds: [],
    plannedPreventionIds: [],
    reactionIds: [],
    equipmentIds: [],
    consumedIds: [],
    continuationDefenderIds: [],
    futureDamagePrevented: 0,
  };
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value));
}

function defaultContinuationProfile(
  input: BotPolicyInput,
  link: NonNullable<ReturnType<typeof currentLink>>,
  handCardsDenied = 0,
): ContinuationProfile {
  const attacker = input.view.players[1 - input.seat]!;
  if (link.goAgain !== true && attacker.actionPoints <= 0) {
    return { stopProbability: 1, representativeAttack: 0 };
  }
  const handCount = Math.max(0, attacker.handCount - handCardsDenied);
  return {
    stopProbability: clamp(
      0.75 - 0.2 * Math.min(handCount, 3) - 0.15 * attacker.arsenalCount,
      0.15,
      0.75,
    ),
    representativeAttack: Math.min(6, 3 + handCount + attacker.arsenalCount),
  };
}

const DEFEND_DISCARD =
  /\bwhen this defends( a weapon attack)?, the attacking hero discards (a|\d+) cards?/i;

/** Attacker hand cards the chosen defenders' own defend triggers discard. */
function defendTriggerDiscards(
  input: BotPolicyInput,
  link: NonNullable<ReturnType<typeof currentLink>>,
  chosen: readonly CardView[],
): number {
  const weaponAttack = hasType(input.cards[link.attackingCard.cardId], "weapon");
  const discards = chosen.reduce((total, card) => {
    const match = DEFEND_DISCARD.exec(input.cards[card.cardId]?.text ?? "");
    if (!match || (match[1] && !weaponAttack)) return total;
    return total + (match[2]!.toLowerCase() === "a" ? 1 : Number(match[2]));
  }, 0);
  return Math.min(discards, input.view.players[1 - input.seat]!.handCount);
}

function weightedResponse(
  full: ResponseEvaluation,
  remaining: ResponseEvaluation,
  weight: number,
): ResponseEvaluation {
  const retain = (fullValue: number, remainingValue: number): number =>
    fullValue - Math.max(0, fullValue - remainingValue) * weight;
  return responseEvaluation({
    damageThreatened: retain(full.damageThreatened, remaining.damageThreatened),
    futureHandValue: retain(full.futureHandValue, remaining.futureHandValue),
    arsenalValue: retain(full.arsenalValue, remaining.arsenalValue),
    boardValue: retain(full.boardValue, remaining.boardValue),
    strategicAdjustment: retain(full.strategicAdjustment, remaining.strategicAdjustment),
  });
}

function blendResponse(
  stop: ResponseEvaluation,
  continued: ResponseEvaluation,
  stopProbability: number,
): ResponseEvaluation {
  const continuing = 1 - stopProbability;
  return responseEvaluation({
    damageThreatened: stop.damageThreatened * stopProbability
      + continued.damageThreatened * continuing,
    futureHandValue: stop.futureHandValue * stopProbability
      + continued.futureHandValue * continuing,
    arsenalValue: stop.arsenalValue * stopProbability
      + continued.arsenalValue * continuing,
    boardValue: stop.boardValue * stopProbability
      + continued.boardValue * continuing,
    strategicAdjustment: stop.strategicAdjustment * stopProbability
      + continued.strategicAdjustment * continuing,
  });
}

/** The same decision with this bot's hero stripped of its abilities. */
function withoutHeroAbilities(input: BotPolicyInput): BotPolicyInput {
  const lost = { ...input.view.players[input.seat], heroAbilitiesLost: true as const };
  const players: GameView["players"] = input.seat === 0
    ? [lost, input.view.players[1]]
    : [input.view.players[0], lost];
  return { ...input, view: { ...input.view, players } };
}

function projectedResponseInput(
  input: BotPolicyInput,
  plannedPrevention: PlannedPrevention,
): BotPolicyInput {
  const me = input.view.players[input.seat];
  const pitchedResources = (plannedPrevention.pitchIds ?? []).reduce((total, id) => {
    const card = me.hand.find((candidate) => candidate.instanceId === id);
    return total + Number(input.cards[card?.cardId ?? ""]?.pitch ?? 0);
  }, 0);
  const resources = Math.max(0, me.resources + pitchedResources - plannedPrevention.resourceCost);
  if (resources === me.resources) return input;
  const players: GameView["players"] = input.seat === 0
    ? [{ ...input.view.players[0], resources }, input.view.players[1]]
    : [input.view.players[0], { ...input.view.players[1], resources }];
  return {
    ...input,
    view: {
      ...input.view,
      players,
    },
  };
}

interface ContinuationEvaluation {
  response: ResponseEvaluation;
  defenderIds: readonly number[];
  prevention: number;
  overblock: number;
  opportunityCost: number;
}

function averageContinuation(
  continuations: readonly { continuation: ContinuationEvaluation; weight: number }[],
): ContinuationEvaluation {
  if (continuations.length === 1) return continuations[0]!.continuation;
  const field = (key: "prevention" | "overblock" | "opportunityCost"): number =>
    continuations.reduce((total, { continuation, weight }) => total + continuation[key] * weight, 0);
  return {
    response: averageResponse(continuations.map(({ continuation, weight }) => ({
      response: continuation.response,
      weight,
    }))),
    // Defender ids are trace-only; report the first scenario's plan.
    defenderIds: continuations[0]!.continuation.defenderIds,
    prevention: field("prevention"),
    overblock: field("overblock"),
    opportunityCost: field("opportunityCost"),
  };
}

function bestContinuationResponse(
  input: BotPolicyInput,
  responseInput: BotPolicyInput,
  model: HeroCycleModel,
  fullResponse: ResponseEvaluation,
  responseCards: readonly CardView[],
  consumedIds: ReadonlySet<number>,
  representativeAttack: number,
): ContinuationEvaluation {
  const weight = model.responseLossWeight ?? 1;
  const candidates = input.view.players[input.seat].hand.filter((card) => {
    if (consumedIds.has(card.instanceId)) return false;
    const data = input.cards[card.cardId];
    return !hasType(data, "defense-reaction") && Math.max(0, card.defense ?? data?.defense ?? 0) > 0;
  });
  const evaluate = (defenders: readonly CardView[]): ContinuationEvaluation => {
    const defenderIds = defenders.map((card) => card.instanceId);
    const futureConsumed = new Set([...consumedIds, ...defenderIds]);
    const response = weightedResponse(
      fullResponse,
      model.evaluateResponse(
        responseCards.filter((card) => !futureConsumed.has(card.instanceId)),
        responseInput,
      ),
      weight,
    );
    const defense = defenders.reduce(
      (total, card) => total + Math.max(0, card.defense ?? input.cards[card.cardId]?.defense ?? 0),
      0,
    );
    return {
      response,
      defenderIds,
      prevention: Math.min(representativeAttack, defense),
      overblock: Math.max(0, defense - representativeAttack),
      opportunityCost: defenders.reduce(
        (total, card) => total + model.cardOpportunity(card, input) * 0.1,
        0,
      ),
    };
  };
  const score = (candidate: ContinuationEvaluation): number => candidate.response.total
    + candidate.prevention
    - candidate.overblock * 1.5
    - candidate.opportunityCost;

  let best = evaluate([]);
  for (let first = 0; first < candidates.length; first++) {
    const one = evaluate([candidates[first]!]);
    if (score(one) > score(best)) best = one;
    for (let second = first + 1; second < candidates.length; second++) {
      const two = evaluate([candidates[first]!, candidates[second]!]);
      if (score(two) > score(best)) best = two;
    }
  }
  return best;
}

function averageResponse(
  responses: readonly { response: ResponseEvaluation; weight: number }[],
): ResponseEvaluation {
  const field = (key: Exclude<keyof ResponseEvaluation, "total">): number =>
    responses.reduce((total, { response, weight }) => total + response[key] * weight, 0);
  return responseEvaluation({
    damageThreatened: field("damageThreatened"),
    futureHandValue: field("futureHandValue"),
    arsenalValue: field("arsenalValue"),
    boardValue: field("boardValue"),
    strategicAdjustment: field("strategicAdjustment"),
  });
}

interface HandLossScenario {
  lostIds: ReadonlySet<number>;
  weight: number;
}

const NO_HAND_LOSS: readonly HandLossScenario[] = [{ lostIds: new Set(), weight: 1 }];
/** Bounds the hand subsets examined for one landed on-hit hand loss. */
const MAX_HAND_LOSS_SUBSETS = 35;
/** A block that survives now but strands a lethal end phase (upkeep, or blood
 * debt under a hero lock) beats dying now and loses to every block that
 * survives both. */
const STRANDED_END_PHASE_PENALTY = 50_000;

function combinations<T>(items: readonly T[], size: number, limit: number): T[][] {
  const result: T[][] = [];
  const pick = (start: number, chosen: T[]): void => {
    if (result.length >= limit) return;
    if (chosen.length === size) {
      result.push(chosen);
      return;
    }
    for (let index = start; index < items.length; index++) pick(index + 1, [...chosen, items[index]!]);
  };
  pick(0, []);
  return result;
}

/**
 * Hand cards a landed hit takes, as weighted scenarios. The cards leave the
 * same hand the response projection reads, so a block that lets the hit
 * through must not keep them for next turn. The defender gives up its least
 * useful cards, an informed attacker takes the most useful, and a random loss
 * averages every subset.
 */
function handLossScenarios(
  input: BotPolicyInput,
  model: HeroCycleModel,
  onHit: OnHitEvaluation,
  offensiveCards: readonly CardView[],
  consumedIds: ReadonlySet<number>,
  responseInput: BotPolicyInput,
): readonly HandLossScenario[] {
  const selector = onHit.handLossSelector;
  if (!selector || onHit.handCardsLost <= 0) return NO_HAND_LOSS;
  const eligible = input.view.players[input.seat].hand.filter((card) => !consumedIds.has(card.instanceId));
  const size = Math.min(onHit.handCardsLost, eligible.length);
  if (size === 0) return NO_HAND_LOSS;
  const subsets = combinations(eligible, size, MAX_HAND_LOSS_SUBSETS)
    .map((cards) => new Set(cards.map((card) => card.instanceId)));
  if (selector === "random") return subsets.map((lostIds) => ({ lostIds, weight: 1 / subsets.length }));
  const remaining = (lostIds: ReadonlySet<number>): number => model.evaluateResponse(
    offensiveCards.filter((card) => !consumedIds.has(card.instanceId) && !lostIds.has(card.instanceId)),
    responseInput,
  ).total;
  const scored = subsets.map((lostIds) => ({ lostIds, total: remaining(lostIds) }));
  const chosen = scored.reduce((best, candidate) =>
    selector === "defender" ? candidate.total > best.total ? candidate : best
      : candidate.total < best.total ? candidate : best
  );
  return [{ lostIds: chosen.lostIds, weight: 1 }];
}

/**
 * Whether a hand card the next offensive line will not convert is left
 * unblocked. The hand refills every turn but armor wears permanently, so a
 * spare card blocks before any equipment does. A card is spare when removing
 * it from the remaining offensive cards does not reduce threatened damage.
 */
function hasSpareHandBlocker(
  input: BotPolicyInput,
  link: NonNullable<ReturnType<typeof currentLink>>,
  model: HeroCycleModel,
  chosen: readonly CardView[],
  spentIds: ReadonlySet<number>,
  offensiveCards: readonly CardView[],
  responseInput: BotPolicyInput,
): boolean {
  // Defender limits can make the spare card an illegal addition.
  if (link.dominate || link.overpower || link.maxNonBlockDefenders !== undefined) return false;
  const stageable = new Set(input.legal.flatMap((intent) =>
    intent.kind === "stage-defenders" ? intent.instanceIds : []
  ));
  const chosenIds = new Set(chosen.map((card) => card.instanceId));
  const candidates = input.view.players[input.seat].hand.filter((card) =>
    !chosenIds.has(card.instanceId) && !spentIds.has(card.instanceId) &&
    (stageable.size === 0 || stageable.has(card.instanceId)) &&
    !hasType(input.cards[card.cardId], "defense-reaction") &&
    defenderDefense(card, input) > 0 &&
    (model.canUseDefender?.(card, input) ?? true)
  );
  if (candidates.length === 0) return false;
  // The opening hand is replaced after turn one, so every card left is spare.
  if (isOpeningTurnDefense(input)) return true;
  const remaining = offensiveCards.filter((card) => !spentIds.has(card.instanceId));
  const damage = model.evaluateResponse(remaining, responseInput).damageThreatened;
  return candidates.some((spare) =>
    model.evaluateResponse(
      remaining.filter((card) => card.instanceId !== spare.instanceId),
      responseInput,
    ).damageThreatened >= damage - 1e-9
  );
}

/** Shared block valuation with hero-specific offense and prevention projections. */
export function scoreDefenseIntentWithTrace(
  intent: DefendIntent,
  input: BotPolicyInput,
  own: ReadonlyMap<number, CardView>,
  model: HeroCycleModel,
): DefenseCycleTrace {
  const link = currentLink(input);
  if (!link) {
    const score = intent.instanceIds.length === 0 ? 1 : -100;
    return {
      score,
      value: valueBreakdown({ strategicAdjustment: score }),
      eligible: true,
      lethal: false,
      survives: true,
      stopsHit: false,
      ...traceDefaults(),
    };
  }
  const me = input.view.players[input.seat];
  const chosen = intent.instanceIds.flatMap((id) => own.get(id) ?? []);
  // Declaring the defenders can itself change the attack's power.
  const pump = defendersAttackChange(input, chosen);
  const incoming = Math.max(0, Math.max(0, link.damage) + pump);
  // Survival is planned against every public pump the attacker can still
  // spend after blocks. Direct damage ignores blocks, so it lowers the life
  // the combat damage must stay under instead; when it alone is lethal no
  // block matters, so plan for the attacker not using it.
  const publicThreat = threatenedCombatDamage(input, chosen.length > 0);
  const threatenedCombat = Math.max(incoming, publicThreat + pump, 0);
  const directDamage = publicCombatThreat(input).directDamage;
  const survivableLife = directDamage >= me.life ? me.life : me.life - directDamage;
  // Shields already established (resolved Oasis Respite, Cloud Cover, Ward) cut the hit before any block.
  const established = link.damageUnpreventable ? 0 : Math.max(0, link.damageToPrevent ?? 0);
  const attackText = input.cards[link.attackingCard.cardId]?.text ?? "";
  const onHit = linkOnHit(input, link, me.arsenalCount > 0);
  // A landed hit also deals its immediate on-hit damage.
  const landedDamage = (combat: number) => combat > 0 ? combat + onHit.immediateDamage : 0;
  // Judged before the block's own power change, or a Piercing block would
  // manufacture a lethal attack and earn the survival bonus for weathering it.
  const lethal = landedDamage(Math.max(0, link.damage, publicThreat) - established) >= survivableLife;
  if (model.canUseDefender && chosen.some((card) => !model.canUseDefender!(card, input))) {
    return {
      score: -1_000_000,
      value: valueBreakdown({ strategicAdjustment: -1_000_000 }),
      eligible: false,
      lethal,
      survives: false,
      stopsHit: false,
      ...traceDefaults(),
    };
  }
  const spentIds = new Set([...intent.instanceIds, ...(intent.pitchInstanceIds ?? [])]);
  const reactionPlan = plannedDefenseReactionPlan(input, intent);
  const plannedPrevention = model.plannedPrevention && !currentLink(input)?.damageUnpreventable
    ? model.plannedPrevention(input, intent, spentIds, reactionPlan)
    : reactionPlan;
  if (plannedPrevention === null) {
    return {
      score: -1_000,
      value: valueBreakdown({ strategicAdjustment: -1_000 }),
      eligible: false,
      lethal,
      survives: false,
      stopsHit: false,
      ...traceDefaults(),
    };
  }

  const prevention = plannedPrevention.amount + established;
  const incomingAfterPlannedPrevention = Math.max(0, incoming - prevention);
  const defense = chosen.reduce(
    (sum, card) => sum + defenderDefense(card, input),
    unityDefenseBonus(chosen, input),
  );
  // Future reaction/prevention cards are reserved here so the staged block is
  // planned around them, but they have not resolved yet. Count only prevention
  // supplied by the current defender choice; otherwise merely holding a
  // reaction can dominate an established efficient block before it is played.
  // A Phantasm-destroyed attack deals nothing, so every other defender is overblock.
  const phantasmDefense = phantasmDefenderDefense(input, chosen);
  const destroysAttack = phantasmDefense !== undefined;
  // Power the block itself adds (Piercing) is not damage it prevents.
  const incomingWithoutBlock = Math.max(0, incomingAfterPlannedPrevention - Math.max(0, pump));
  const prevented = destroysAttack
    ? incomingWithoutBlock
    : incomingWithoutBlock - Math.max(0, incomingAfterPlannedPrevention - defense);
  const overblock = destroysAttack
    ? defense - phantasmDefense
    : Math.max(0, defense - incomingWithoutBlock);
  // Marks, pumps and tempo are not worth wearing armor; disruption and card
  // advantage are.
  const meaningfulOnHit = onHit.value >= SIGNIFICANT_ON_HIT_VALUE;
  const devastatingOnHit = onHit.handCardsLost > 0 || onHit.destroysOccupiedArsenal;
  const stopsHit = incoming > 0 && (destroysAttack || defense + prevention >= incoming);
  // A landed hand loss is priced through the response projection below, so
  // stopping the hit no longer earns its flat generic-card estimate.
  const modelledHandLoss = onHit.handLossSelector ? onHit.handLossValue : 0;
  const modelledHeroLoss = model.pricesHeroAbilityLoss ? onHit.heroAbilityLossValue : 0;
  const stopHitValue = stopsHit
    ? onHit.value - modelledHandLoss - modelledHeroLoss + (link.wagered ? wagerDefenseSwing(link.wagerRewards) : 0)
    : 0;
  const equipmentIds = new Set(
    Object.values(me.equipment).filter((card): card is CardView => !!card).map((card) => card.instanceId),
  );
  const selectedEquipment = chosen.filter((card) => equipmentIds.has(card.instanceId));
  // A defending sinker empties the arsenal first, so a landing hit takes nothing there.
  const arsenalSinker = me.arsenalCount > 0 && onHit.destroysOccupiedArsenal
    ? selectedEquipment.find((card) => sinksArsenalOnDefend(card, input))
    : undefined;
  const arsenalRescue = arsenalSinker ? Math.max(0, onHit.value - linkOnHit(input, link, false).value) : 0;
  const rescuer = arsenalRescue > 0 ? arsenalSinker : undefined;
  const blockOnHitValue = stopsHit ? stopHitValue : arsenalRescue;
  const handIds = new Set(me.hand.map((card) => card.instanceId));
  const openingDefense = isOpeningTurnDefense(input);
  const stagedIds = new Set(
    input.view.pendingDecision?.kind === "defend"
      ? input.view.pendingDecision.stagedCards?.map((card) => card.instanceId) ?? []
      : [],
  );
  const plannedSpentIds = new Set([...spentIds, ...plannedPrevention.consumedIds]);
  // Planned against public pumps, so a pumped hit still counts as landing.
  const damageThroughBlock = destroysAttack ? 0 : Math.max(0, threatenedCombat - defense - prevention);
  const survives = destroysAttack ? survivableLife > 0 : landedDamage(damageThroughBlock) < survivableLife;
  const removesDefenderOnHit = !stopsHit && incoming > 0 && onHitRemovesDefender(link, attackText);
  const candidate: DefenseCandidateContext = {
    input,
    intent,
    chosen,
    stagedIds,
    consumedIds: plannedSpentIds,
    incoming,
    defense,
    plannedPrevention,
    lethal,
    survives,
    stopsHit,
    removesDefenderOnHit,
    onHit,
  };
  // The defender's opening hand is replaced after turn one, so an offensive
  // preservation veto from a hero policy must not stop those cards blocking.
  // Keep lethal and non-hand restrictions under the hero policy's control.
  const modelPermission = model.defensePermission?.(candidate) ?? "allow";
  const permission = openingDefense && !lethal &&
      chosen.every((card) => handIds.has(card.instanceId)) && modelPermission === "forbid"
    ? "allow"
    : modelPermission;
  if (permission === "forbid") {
    return {
      score: -1_000_000,
      value: valueBreakdown({ strategicAdjustment: -1_000_000 }),
      eligible: false,
      lethal,
      survives,
      stopsHit,
      ...traceDefaults(),
      permission,
      onHit,
    };
  }
  const attackIsWeapon = hasType(input.cards[link.attackingCard.cardId], "weapon");
  const swingLeft = opponentWeaponAttackLeft(input);
  // Kabuto's lock pays only while a weapon swing remains to deny.
  const locksWeapons = (card: CardView) => swingLeft && isWeaponLock(card, input);
  const weaponLockCost = (card: CardView) => !isWeaponLock(card, input)
    ? 0
    : swingLeft ? -weaponLockValue(input) : WASTED_WEAPON_LOCK_COST;
  const protectedEquipment = selectedEquipment.filter((card) => {
    // Mandatory-defense attacks may already have forced this armor onto the
    // chain. At that point score how best to complete the block rather than
    // treating the sunk equipment selection as a new strategic choice.
    if (stagedIds.has(card.instanceId)) return false;
    if (lethal) return false;
    if (card === rescuer) return false;
    if (isSpringTunic(card, input)) return openingDefense || !(stopsHit && devastatingOnHit);
    // Early armor is justified by an on-hit or Wager only when the complete
    // defense actually stops that hit and therefore answers the effect.
    if (stopsHit && (meaningfulOnHit || link.wagered === true)) return false;
    // Hand cards refill after the opening turn; do not spend fresh equipment
    // to improve an otherwise nonlethal opening block.
    if (openingDefense) return true;
    if (locksWeapons(card)) return false;
    if (model.equipmentUseIsFree?.(card, input)) return false;
    // Chipping a hit whose meaningful on-hit lands anyway wears armor for little.
    if (!stopsHit && meaningfulOnHit) return true;
    if (isMidgameDurableArmor(card, input)) return false;
    if (attackIsWeapon && isBladeBeckoner(card, input)) return false;
    return true;
  });
  const offensiveCards = model.offensiveCards(input);
  const responseInput = projectedResponseInput(input, plannedPrevention);
  // Even when armor is otherwise justified, spare hand cards block first.
  const spendsArmor = !lethal && selectedEquipment.some((card) =>
    !stagedIds.has(card.instanceId) && !model.equipmentUseIsFree?.(card, input) && !locksWeapons(card) &&
    card !== rescuer
  );
  if (
    protectedEquipment.length > 0 ||
    spendsArmor && hasSpareHandBlocker(input, link, model, chosen, plannedSpentIds, offensiveCards, responseInput)
  ) {
    return {
      score: -1_000_000,
      value: valueBreakdown({ strategicAdjustment: -1_000_000 }),
      eligible: false,
      lethal,
      survives,
      stopsHit,
      ...traceDefaults(),
      permission,
      onHit,
    };
  }
  const removedEquipmentCost = removesDefenderOnHit
    ? Math.max(0, ...selectedEquipment.map((card) => removedEquipmentLoss(card, input)))
    : 0;
  const equipmentCost = removedEquipmentCost + selectedEquipment.reduce(
    (total, card) => total + (model.equipmentUseIsFree?.(card, input)
      ? 0
      : equipmentWearCost(card, input, model)) + weaponLockCost(card),
    0,
  );
  // Damage projection captures cards essential to the next offensive line,
  // but interchangeable cards can otherwise look literally free to spend.
  // Retain a small tie-break value so durable armor replaces the least useful
  // hand card when both plans cover the same attack efficiently.
  const handOpportunityCost = chosen
    .filter((card) => !equipmentIds.has(card.instanceId))
    .reduce((total, card) => total + model.cardOpportunity(card, input) * 0.1, 0);
  // Defense from hand cards a landed hit would take anyway is not wasted on overblock.
  const chosenHandDefense = chosen
    .filter((card) => handIds.has(card.instanceId))
    .map((card) => defenderDefense(card, input))
    .sort((left, right) => right - left);
  const handLeft = me.hand.filter((card) => !plannedSpentIds.has(card.instanceId)).length;
  const doomedBlockers = stopsHit && onHit.handLossSelector
    ? Math.min(chosenHandDefense.length, Math.max(0, onHit.handCardsLost - handLeft))
    : 0;
  const chargedOverblock = Math.max(
    0,
    overblock - chosenHandDefense.slice(0, doomedBlockers).reduce((total, value) => total + value, 0),
  );
  const fullResponse = model.evaluateResponse(offensiveCards, input);
  const heroLocked = onHit.heroAbilitiesLost && damageThroughBlock > 0;
  const landedInput = heroLocked ? withoutHeroAbilities(responseInput) : responseInput;
  const lossScenarios = stopsHit || incoming <= 0
    ? NO_HAND_LOSS
    : handLossScenarios(input, model, onHit, offensiveCards, plannedSpentIds, responseInput);
  const scenarioConsumed = lossScenarios.map(({ lostIds, weight }) => ({
    consumedIds: new Set([...plannedSpentIds, ...lostIds]),
    weight,
  }));
  const responseWeight = model.responseLossWeight ?? 1;
  const stopResponse = averageResponse(scenarioConsumed.map(({ consumedIds, weight }) => ({
    response: weightedResponse(
      fullResponse,
      model.evaluateResponse(
        offensiveCards.filter((card) => !consumedIds.has(card.instanceId)),
        landedInput,
      ),
      responseWeight,
    ),
    weight,
  })));
  const attackerDiscards = defendTriggerDiscards(input, link, chosen);
  const defaultContinuation = defaultContinuationProfile(input, link, attackerDiscards);
  const override = model.continuationProfile?.(input, link) ?? {};
  const stopProbability = clamp(
    override.stopProbability ?? defaultContinuation.stopProbability,
    0,
    1,
  );
  const representativeAttack = Math.max(
    0,
    override.representativeAttack ?? defaultContinuation.representativeAttack,
  );
  const continuation = representativeAttack > 0 && stopProbability < 1
    ? averageContinuation(scenarioConsumed.map(({ consumedIds, weight }) => ({
      continuation: bestContinuationResponse(
        input,
        landedInput,
        model,
        fullResponse,
        offensiveCards,
        consumedIds,
        representativeAttack,
      ),
      weight,
    })))
    : {
      response: stopResponse,
      defenderIds: [],
      prevention: 0,
      overblock: 0,
      opportunityCost: 0,
    };
  const blendedResponse = blendResponse(stopResponse, continuation.response, stopProbability);
  const plannedOpportunityCost = plannedPrevention.consumedIds.reduce(
    (total, id) => total + (own.get(id) ? model.cardOpportunity(own.get(id)!, input) : 0),
    0,
  );
  const unprevented = destroysAttack ? 0 : Math.max(0, incoming - defense - prevention);
  const lifeAfterDamage = me.life - unprevented;
  const strandsEndPhase = strandsLethalUpkeep(input, plannedSpentIds, lifeAfterDamage) || (heroLocked &&
    me.life - damageThroughBlock <= (model.endPhaseDrainWithoutHeroAbilities?.(landedInput) ?? 0));
  const thresholdRisk = lifeThresholdRisk(lifeAfterDamage, model.lifeThresholds);
  const continueProbability = 1 - stopProbability;
  let value = valueBreakdown({
    damageThreatened: blendedResponse.damageThreatened,
    damagePrevented: prevented + continuation.prevention * continueProbability,
    onHitValue: blockOnHitValue,
    opponentConversionDenied: attackerDiscards * FORCED_DISCARD_VALUE,
    futureHandValue: blendedResponse.futureHandValue,
    arsenalValue: blendedResponse.arsenalValue,
    boardValue: blendedResponse.boardValue,
    strategicAdjustment: blendedResponse.strategicAdjustment,
    equipmentCost,
    cardOpportunityCost: handOpportunityCost
      + plannedOpportunityCost * 0.1
      + continuation.opportunityCost * continueProbability,
    overblockCost: chargedOverblock * 1.5 + continuation.overblock * 1.5 * continueProbability,
    lifeThresholdRisk: thresholdRisk,
  });
  if (model.adjustCycleValue) value = model.adjustCycleValue(value, candidate);
  const strategicDelta = value.total - valueBreakdown({
    damageThreatened: blendedResponse.damageThreatened,
    damagePrevented: prevented + continuation.prevention * continueProbability,
    onHitValue: blockOnHitValue,
    opponentConversionDenied: attackerDiscards * FORCED_DISCARD_VALUE,
    futureHandValue: blendedResponse.futureHandValue,
    arsenalValue: blendedResponse.arsenalValue,
    boardValue: blendedResponse.boardValue,
    strategicAdjustment: blendedResponse.strategicAdjustment,
    equipmentCost,
    cardOpportunityCost: handOpportunityCost
      + plannedOpportunityCost * 0.1
      + continuation.opportunityCost * continueProbability,
    overblockCost: chargedOverblock * 1.5 + continuation.overblock * 1.5 * continueProbability,
    lifeThresholdRisk: thresholdRisk,
  }).total;
  const cycleTrace = {
    permission,
    onHit,
    stopProbability,
    representativeAttack,
    stopResponse,
    continueResponse: continuation.response,
    defenderIds: [...intent.instanceIds],
    pitchIds: [...new Set([
      ...(intent.pitchInstanceIds ?? []),
      ...(plannedPrevention.pitchIds ?? []),
    ])],
    plannedPreventionIds: [...(plannedPrevention.preventionIds ?? [])],
    reactionIds: [...(plannedPrevention.reactionIds ?? [])],
    equipmentIds: selectedEquipment.map((card) => card.instanceId),
    consumedIds: [...plannedSpentIds],
    continuationDefenderIds: continuation.defenderIds,
    futureDamagePrevented: continuation.prevention * continueProbability,
  };

  if (lethal) {
    // Equipment wear is priced by equipmentCost; opportunity is for hand cards.
    const preservationCost = chosen
      .filter((card) => !equipmentIds.has(card.instanceId))
      .reduce((sum, card) => sum + model.cardOpportunity(card, input), 0) + plannedOpportunityCost;
    if (!survives) {
      return {
        score: defense * 100 - equipmentCost - preservationCost,
        value,
        eligible: true,
        lethal,
        survives,
        stopsHit,
        ...cycleTrace,
      };
    }
    // Staying alive is mandatory; among surviving plans the full value still
    // prices the life kept against the offense held.
    const score = 100_000 + value.total - (strandsEndPhase ? STRANDED_END_PHASE_PENALTY : 0);
    return { score, value, eligible: true, lethal, survives, stopsHit, ...cycleTrace };
  }
  // The block's own power change made a survivable attack lethal.
  if (!survives) {
    return { score: -100_000 + value.total, value, eligible: true, lethal, survives, stopsHit, ...cycleTrace };
  }

  // Both players draw back up after the first turn, so maximize prevention
  // when this bot was sent second and will receive a fresh hand afterward.
  if (isOpeningTurnDefense(input)) {
    const score = prevented * 100
      + blockOnHitValue
      + value.opponentConversionDenied
      - chargedOverblock * 1.5
      - equipmentCost
      - chosen.length * 0.01
      + strategicDelta;
    return { score, value, eligible: true, lethal, survives: true, stopsHit, ...cycleTrace };
  }

  const requiredBonus = permission === "require" ? 100_000 : 0;
  return {
    score: value.total + requiredBonus - (strandsEndPhase ? STRANDED_END_PHASE_PENALTY : 0),
    value,
    eligible: true,
    lethal,
    survives: true,
    stopsHit,
    ...cycleTrace,
  };
}

/** Shared block valuation with hero-specific offense and prevention projections. */
export function scoreDefenseIntent(
  intent: DefendIntent,
  input: BotPolicyInput,
  own: ReadonlyMap<number, CardView>,
  model: HeroCycleModel,
): number {
  return scoreDefenseIntentWithTrace(intent, input, own, model).score;
}

function scoreIntent(
  intent: GameIntent,
  input: BotPolicyInput,
  own: ReadonlyMap<number, CardView>,
  scorers: BotPolicyScorers,
): number {
  let score: number;
  switch (intent.kind) {
    case "defend": score = scorers.defend(intent, input, own); break;
    case "choose":
      score = arsenalFillScore(intent, input, scorers.nextTurnArsenal) ?? scorers.choose(intent, input);
      break;
    // A subset scores as the sum of its cards' single-pick scores.
    case "choose-many":
      score = intent.optionIds.reduce(
        (sum, optionId) => sum + scorers.choose({ kind: "choose", optionId }, input),
        0,
      );
      break;
    case "order-triggers": score = 0; break;
    case "skip-runechant":
    case "skip-seismic-surge": score = 0; break;
    case "play-card":
    case "play-from-arsenal":
    case "play-from-zone":
    case "activate-ability":
      score = scorers.play(intent, input, own);
      break;
    case "close-chain": score = 1; break;
    case "pass": score = 0; break;
    case "stage-defenders": score = -1_000; break;
    case "concede": score = -1_000_000; break;
    case "offer-draw":
    case "accept-draw":
    case "decline-draw":
    case "withdraw-draw": score = -1_000_000; break;
  }
  return score - nextTurnArsenalOpportunityCost(
    input,
    spentCardIds(intent, input, own),
    scorers.nextTurnArsenal,
  ) * NEXT_TURN_ARSENAL_OPPORTUNITY_WEIGHT;
}

export type TargetableAttackIntent = Extract<GameIntent,
  { kind: "play-card" | "play-from-arsenal" | "play-from-zone" | "activate-ability" }>;

export function targetableAttackIntent(intent: GameIntent): intent is TargetableAttackIntent {
  return intent.kind === "play-card" || intent.kind === "play-from-arsenal" ||
    intent.kind === "play-from-zone" || intent.kind === "activate-ability";
}

function isSpectraCard(card: CardView | undefined, input: BotPolicyInput): boolean {
  return !!card && input.cards[card.cardId]?.keywords?.some((keyword) =>
    keyword.toLowerCase() === "spectra"
  ) === true;
}

export function attackIntentVariantKey(intent: TargetableAttackIntent): string {
  const { targetAllyId: _targetAllyId, ...variant } = intent;
  return JSON.stringify(variant);
}

/** True when the current attack can kill an ally, but a strictly smaller
 * follow-up can kill that same ally. In that case the current attack's excess
 * damage is better assigned to the opposing hero. */
export function hasSmallerLethalAllyFollowup(
  currentDamage: number,
  followupDamages: readonly number[],
  allyLives: readonly number[],
): boolean {
  return allyLives.some((life) =>
    currentDamage >= life && followupDamages.some((damage) =>
      damage < currentDamage && damage >= life
    )
  );
}

export const CHUM_KEY = "chum, friendly first mate|2";
export const SAWBONES_KEY = "sawbones, dock hand|2";

export function opponentAllies(input: BotPolicyInput): CardView[] {
  return alliesOf(input, (1 - input.seat) as 0 | 1);
}

export function alliesOf(input: BotPolicyInput, seat: 0 | 1): CardView[] {
  return input.view.players[seat]!.board.filter((card) => {
    const data = input.cards[card.cardId];
    return card.life !== undefined && [
      ...(data?.subtypes ?? []),
      ...(card.grantedTypes ?? []),
    ].some((subtype) => subtype.toLowerCase() === "ally");
  });
}

/** Damage required to actually destroy an ally from public information.
 * Untapped Sawbones can prevent the next one damage dealt to itself, so its
 * two displayed life represents a three-damage attack threshold. */
export function allyLethalThreshold(ally: CardView, input: BotPolicyInput): number {
  const life = Math.max(1, ally.life ?? input.cards[ally.cardId]?.life ?? 1);
  const sawbonesPrevention = functionalKey(input.cards[ally.cardId]) === SAWBONES_KEY && (
    ally.tapped !== true || input.view.ongoing.some((effect) =>
      functionalKey(input.cards[effect.cardId]) === SAWBONES_KEY &&
      (effect.facts?.preventDamage ?? 0) > 0
    )
  );
  return sawbonesPrevention
    ? life + 1
    : life;
}

/** The current attack already destroys the ally it targets. */
export function currentAllyAttackIsAlreadyLethal(input: BotPolicyInput): boolean {
  const link = currentLink(input);
  return !!link?.targetAlly && link.attackValue >= allyLethalThreshold(link.targetAlly, input);
}

interface AllyTargetPolicyOptions {
  damage?(card: CardView, input: BotPolicyInput): number;
  preserveHeroTarget?(card: CardView, input: BotPolicyInput): boolean;
}

/** Baseline ally targeting for CC bots. Chum is the priority lethal target;
 * otherwise redirect only efficient lethal damage. Never spend damage on an
 * ally that survives the attack. Hero policies may perform deeper sequencing
 * before or after this target-only guardrail. */
export function enforceAllyTargetPolicy(
  input: BotPolicyInput,
  selected: GameIntent,
  options: AllyTargetPolicyOptions = {},
): GameIntent {
  if (!targetableAttackIntent(selected)) return selected;
  const own = ownCards(input);
  const card = intentCard(selected, own);
  const data = card ? input.cards[card.cardId] : undefined;
  if (!card || (!isAttack(data) && !hasType(data, "weapon"))) return selected;

  const allies = opponentAllies(input);
  if (allies.length === 0) return selected;
  if (selected.targetAllyId !== undefined && !allies.some((ally) =>
    ally.instanceId === selected.targetAllyId
  )) return selected;

  const variant = attackIntentVariantKey(selected);
  const targetVariant = (targetAllyId: number | undefined): TargetableAttackIntent | undefined =>
    input.legal.find((intent): intent is TargetableAttackIntent =>
      targetableAttackIntent(intent) && intent.targetAllyId === targetAllyId &&
      attackIntentVariantKey(intent) === variant
    );
  const hero = targetVariant(undefined);
  const damage = Math.max(0, options.damage?.(card, input) ?? card.attack ?? data?.attack ?? 0);
  if (hero && damage >= input.view.players[1 - input.seat]!.life) return hero;
  const lethal = allies.filter((ally) => damage >= allyLethalThreshold(ally, input));

  if (selected.targetAllyId !== undefined) {
    const selectedAlly = allies.find((ally) => ally.instanceId === selected.targetAllyId);
    if (!selectedAlly || damage < allyLethalThreshold(selectedAlly, input)) {
      return hero ?? input.legal.find((intent) => intent.kind === "pass") ?? selected;
    }
  } else if (options.preserveHeroTarget?.(card, input)) {
    return selected;
  }

  const chum = lethal
    .filter((ally) => functionalKey(input.cards[ally.cardId]) === CHUM_KEY)
    .sort((left, right) => allyLethalThreshold(left, input) - allyLethalThreshold(right, input))[0];
  if (chum) return targetVariant(chum.instanceId) ?? selected;

  if (selected.targetAllyId !== undefined) return selected;
  const efficient = lethal
    .filter((ally) => damage - allyLethalThreshold(ally, input) <= 1)
    .sort((left, right) =>
      allyLethalThreshold(right, input) - allyLethalThreshold(left, input)
    )[0];
  return efficient ? (targetVariant(efficient.instanceId) ?? selected) : selected;
}

function attackSourceKey(intent: TargetableAttackIntent): string {
  if (intent.kind === "activate-ability") {
    return `activate:${intent.sourceInstanceId}:${intent.abilityIndex ?? 0}`;
  }
  return `${intent.kind}:${intent.instanceId}`;
}

function attackCouldContinueTurn(card: CardView, input: BotPolicyInput): boolean {
  const data = input.cards[card.cardId];
  return data?.keywords?.some((keyword) => keyword.toLowerCase() === "go again") === true ||
    /\bgo again\b/i.test(data?.text ?? "");
}

interface SpectraAttackOption {
  target: TargetableAttackIntent;
  hero?: TargetableAttackIntent;
  card: CardView;
  source: string;
  attack: number;
  continues: boolean;
}

function spectraAttackOptions(
  input: BotPolicyInput,
  own: ReadonlyMap<number, CardView>,
): SpectraAttackOption[] {
  const opponentBoard = input.view.players[1 - input.seat]!.board;
  const spectraIds = new Set(
    opponentBoard.filter((card) => isSpectraCard(card, input)).map((card) => card.instanceId),
  );
  if (spectraIds.size === 0) return [];

  const targetIntents = input.legal.filter((intent): intent is TargetableAttackIntent =>
    targetableAttackIntent(intent) && intent.targetAllyId !== undefined && spectraIds.has(intent.targetAllyId)
  );
  return targetIntents.flatMap((target) => {
    const card = intentCard(target, own);
    if (!card) return [];
    const variant = attackIntentVariantKey(target);
    const hero = input.legal.find((intent): intent is TargetableAttackIntent =>
      targetableAttackIntent(intent) && intent.targetAllyId === undefined &&
      attackIntentVariantKey(intent) === variant
    );
    const data = input.cards[card.cardId];
    return [{
      target,
      ...(hero ? { hero } : {}),
      card,
      source: attackSourceKey(target),
      attack: Math.max(0, card.attack ?? data?.attack ?? 0),
      continues: attackCouldContinueTurn(card, input),
    }];
  });
}

function smallestSpectraAttack(
  options: readonly SpectraAttackOption[],
  input: BotPolicyInput,
  own: ReadonlyMap<number, CardView>,
): GameIntent | undefined {
  if (options.length === 0) return undefined;
  const minimum = Math.min(...options.map((option) => option.attack));
  const intents = options.filter((option) => option.attack === minimum).map((option) => option.target);
  return preferredPitchIntents(intents, input, own)[0] ?? intents[0];
}

function holdsAttackAfter(
  intent: TargetableAttackIntent,
  input: BotPolicyInput,
  own: ReadonlyMap<number, CardView>,
): boolean {
  const spentIds = spentCardIds(intent, input, own);
  const me = input.view.players[input.seat];
  const potentialFollowups = [
    ...me.hand,
    ...me.arsenal,
    ...me.banish.filter((card) => card.playableFromSourceCardId !== undefined),
  ];
  return potentialFollowups.some((card) =>
    !spentIds.has(card.instanceId) && isAttack(input.cards[card.cardId])
  );
}

/** Opposing permanents with a Ward value. */
export function visibleWardCards(input: BotPolicyInput): CardView[] {
  const opponent = input.view.players[1 - input.seat]!;
  const visibleCards = [
    ...opponent.board,
    ...opponent.weapons,
    ...Object.values(opponent.equipment).filter((card): card is CardView => card !== undefined),
  ];
  return visibleCards.filter((card) => {
    const data = input.cards[card.cardId];
    return /\bward\s+(?:[1-9]\d*|x)\b/i.test(data?.text ?? "") ||
      data?.keywords?.some((keyword) => /^ward\s+(?:[1-9]\d*|x)$/i.test(keyword)) === true;
  });
}

/** Lethal even if the opponent blocks with every card, at the planner's three
 * defense per hidden card, and has no visible Ward. */
function heroAttackLethalThroughBlocks(option: SpectraAttackOption, input: BotPolicyInput): boolean {
  if (visibleWardCards(input).length > 0) return false;
  const opponent = input.view.players[1 - input.seat]!;
  const equipmentDefense = Object.values(opponent.equipment)
    .flatMap((card) => card ? [card] : [])
    .reduce((total, card) => total + Math.max(0, card.defense ?? input.cards[card.cardId]?.defense ?? 0), 0);
  const blockCapacity = (opponent.handCount + opponent.arsenal.length) * 3 + equipmentDefense;
  return option.attack - blockCapacity >= opponent.life;
}

/** Shared target discipline for every practice bot. Spectra clears the attack
 * immediately, so continuing attacks stay aimed at the hero until the bot's
 * terminal attack. The terminal clear spends the least attack power possible,
 * and no reactions are committed to an attack that Spectra will erase. */
export function enforceSpectraPolicy(input: BotPolicyInput, selected: GameIntent): GameIntent {
  const link = currentLink(input);
  if (input.view.pendingDecision?.kind === "attack-reaction" &&
    link?.attackingCard.owner === input.seat && isSpectraCard(link.targetAlly, input)) {
    return input.legal.find((intent) => intent.kind === "pass") ?? selected;
  }

  // Spectra is uncommon. Avoid rebuilding the bot's complete visible card map
  // on every ordinary decision just to discover that this rule is irrelevant.
  if (!input.view.players[1 - input.seat]!.board.some((card) => isSpectraCard(card, input))) {
    return selected;
  }

  const own = ownCards(input);
  const options = spectraAttackOptions(input, own);
  if (options.length === 0) return selected;
  // Target discipline may redirect an attack the bot chose, but must never
  // manufacture an attack when the hero policy deliberately chose to pass.
  if (selected.kind === "pass") return selected;
  if (!targetableAttackIntent(selected)) return selected;

  const selectedVariant = attackIntentVariantKey(selected);
  const selectedOption = options.find((option) => attackIntentVariantKey(option.target) === selectedVariant);
  if (!selectedOption) return selected;
  if (selectedOption.hero && heroAttackLethalThroughBlocks(selectedOption, input)) return selectedOption.hero;
  const sourceCount = new Set(options.map((option) => option.source)).size;
  if (selectedOption.continues &&
    (sourceCount > 1 || holdsAttackAfter(selectedOption.target, input, own))) {
    return selectedOption.hero ?? selected;
  }
  const terminal = options.filter((option) => !option.continues);
  return smallestSpectraAttack(terminal.length > 0 ? terminal : options, input, own) ?? selected;
}

/** Floors pass and close-chain at their `scoreIntent` baseline so a play
 * scorer's cardless fallback cannot rank a declined play above them. */
export function scoreTacticalRoot(
  intent: GameIntent,
  input: BotPolicyInput,
  play: BotPolicyScorers["play"],
): number {
  const score = play(intent, input, ownCards(input));
  if (intent.kind === "pass") return Math.max(0, score);
  if (intent.kind === "close-chain") return Math.max(1, score);
  return score;
}

/** Deterministic projection-only baseline. Equal scores retain engine order. */
export function chooseScoredIntent(input: BotPolicyInput, scorers: BotPolicyScorers): GameIntent {
  if (input.legal.length === 0) throw new Error("bot has no legal intents");
  const shared = chooseSharedPolicyIntent(input) ?? chooseArcaneBarrierIntent(input, scorers.response);
  if (shared) return shared;
  const requiredEquipment = requiredEquipmentStageIntent(input);
  if (requiredEquipment) return requiredEquipment;
  const own = ownCards(input);
  const defenderStage = bestDefenderStageIntent(input, own, scorers);
  if (defenderStage) return defenderStage;
  const candidates = preferredPitchIntents(input.legal.filter((intent) =>
    intent.kind !== "concede" && intent.kind !== "stage-defenders"
  ), input, own);
  if (candidates.length === 0) return input.legal[0]!;

  let best = candidates[0]!;
  let bestScore = scoreIntent(best, input, own, scorers);
  for (const intent of candidates.slice(1)) {
    const score = scoreIntent(intent, input, own, scorers);
    if (score > bestScore) {
      best = intent;
      bestScore = score;
    }
  }
  return best;
}
