import type { CardData, CardView, GameIntent } from "@fyendal/shared";
import { hasType } from "@fyendal/shared";
import { DEFAULT_DRAW_VALUE, TYPICAL_INCOMING } from "./card-ev.js";
import {
  allyOffense,
  boardAllyValue,
  discardCost,
  gravyPosition,
  hasWateryGrave,
  isWateryAlly,
} from "./gravy-allies.js";
import {
  callToTheGraveTarget,
  deckTopMillPays,
  gravySolverRules,
  isEnteringAllyAttack,
  isVirtualAllySource,
} from "./gravy-rules.js";
import type { SolverStep } from "./hand-solver.js";
import {
  arsenalValuer,
  defenseReactionWorthSpending,
  handResponse,
  opportunityValuer,
  solveHand,
} from "./hand-value.js";
import {
  allyLethalThreshold,
  CHUM_KEY,
  chooseScoredIntent,
  currentLink,
  enforceAllyTargetPolicy,
  enforceSpectraPolicy,
  functionalKey,
  intentCard,
  isOpeningTurn,
  optionCard,
  ownCards,
  pitchIds,
  SAWBONES_KEY,
  scoreArsenalChoice,
  scoreBinaryChoice,
  scoreDefenseIntent,
  scoreDefenseReaction,
  scoreTacticalRoot,
  shouldPreserveOpeningHand,
  spendsOpeningArsenalReserve,
  stackedEffectAmount,
  type BotPolicyInput,
  type ResponseModel,
} from "./policy.js";
import { chooseTacticalIntentWithTrace, type TacticalTurnPlan } from "./tactical-turn-planner.js";
import { POINTS_PER_DAMAGE } from "./turn-planner.js";

const named = (data: CardData | undefined): string => data?.name.trim().toLowerCase() ?? "";

/** Root bonus for the hand solver's next step: Gravy follows the searched line. */
const SOLVER_STEP_RANK = 1000;
const SOLVER_PITCH_RANK = 50;
/** Closing the chain to bin a blue attack, when the line's next step is a graveyard ally. */
const CLOSE_FOR_GRAVEYARD_RANK = 900;
/** Compass looks before the line commits to a card that reads the deck top. */
const COMPASS_LOOK_RANK = 2 * SOLVER_STEP_RANK;
/** Reactive scores read one damage equivalent as this many points. */
const POINTS = 6;
/** Share of the opponent's remaining cards expected to be attacks. */
const REMAINING_ATTACK_SHARE = 0.5;

const cardOpportunity = opportunityValuer(gravySolverRules);

function heldCards(input: BotPolicyInput): CardView[] {
  const me = input.view.players[input.seat];
  return [...me.hand, ...me.arsenal];
}

function ourTurn(input: BotPolicyInput): boolean {
  return input.view.activePlayer === input.seat;
}

/** Our turn with nothing on the stack, chain link or decision pending. */
function quietTurn(input: BotPolicyInput): boolean {
  return ourTurn(input) && input.view.stack.length === 0 && input.view.pendingDecision === null &&
    currentLink(input) === undefined;
}

/** Cost of losing a card to a cost or effect with no replacement draw. */
function lossWithoutDraw(card: CardView, input: BotPolicyInput): number {
  return discardCost(card, input, cardOpportunity) + DEFAULT_DRAW_VALUE;
}

function stepMatches(intent: GameIntent, step: SolverStep): boolean {
  if (intent.kind === "play-card" || intent.kind === "play-from-arsenal" || intent.kind === "play-from-zone") {
    return intent.instanceId === step.instanceId;
  }
  return intent.kind === "activate-ability" && intent.sourceInstanceId === step.instanceId &&
    (intent.abilityIndex ?? 0) === 0;
}

/** The solver's line for this decision, without steps that cannot lead it. */
const solverLines = new WeakMap<BotPolicyInput, readonly SolverStep[]>();

function solverLine(input: BotPolicyInput): readonly SolverStep[] {
  let line = solverLines.get(input);
  if (!line) {
    line = solveHand(heldCards(input), input, gravySolverRules).line.filter((step) => step.kind !== "react");
    solverLines.set(input, line);
  }
  return line;
}

/** Rank against the solver's next real step: virtual sources (an ally's
 * attack before it enters, a tutored or milled ally) cannot lead a line. */
function solverRank(intent: GameIntent, input: BotPolicyInput): number {
  if (!quietTurn(input) || (intent.kind !== "close-chain" && input.view.phase !== "action")) return 0;
  const step = solverLine(input).find((candidate) => !isVirtualAllySource(candidate.instanceId));
  if (!step) return 0;
  if (intent.kind === "close-chain") {
    const graveyard = input.view.players[input.seat].graveyard.some((card) => card.instanceId === step.instanceId);
    const playable = input.legal.some((legal) =>
      legal.kind === "play-from-zone" && legal.instanceId === step.instanceId
    );
    return graveyard && !playable ? CLOSE_FOR_GRAVEYARD_RANK : 0;
  }
  if (!stepMatches(intent, step)) return 0;
  const pitched = pitchIds(intent);
  const samePitch = pitched.length === step.pitchIds.length && pitched.every((id) => step.pitchIds.includes(id));
  return SOLVER_STEP_RANK + (samePitch ? SOLVER_PITCH_RANK : 0);
}

const OUTLETS = new Set(["portside exchange", "jittery bones", "golden tipple"]);
/** Cards whose play reads the top card of the deck. */
const DECK_TOP_READERS = new Set(["jittery bones", "murderous rabble", "saltwater swell", "chart the high seas"]);

/** The free Compass look is worth taking while the top is unknown and a card
 * that reads it can be played; a held opening looks only for its own line. */
function compassLookWorth(input: BotPolicyInput, own: ReadonlyMap<number, CardView>): boolean {
  if (input.knownDeckTop || input.view.players[input.seat].deckCount === 0) return false;
  if (!quietTurn(input) || input.view.phase !== "action") return false;
  const reads = (instanceId: number) => {
    const card = own.get(instanceId);
    return DECK_TOP_READERS.has(named(card ? input.cards[card.cardId] : undefined));
  };
  const playable = input.legal.some((intent) =>
    (intent.kind === "play-card" || intent.kind === "play-from-arsenal") && reads(intent.instanceId)
  );
  if (!playable) return false;
  return !shouldPreserveOpeningHand(input) || solverLine(input).some((step) => reads(step.instanceId));
}

/** Going first, Gravy still plays a line that puts an ally into play or into
 * the graveyard: an ally entering or attacking, Call to the Grave, or a
 * discard outlet while a Watery Grave card waits in hand. */
function openingLineFeedsAllies(input: BotPolicyInput): boolean {
  const own = ownCards(input);
  const me = input.view.players[input.seat];
  const wateryHeld = heldCards(input).some((card) => hasWateryGrave(input.cards[card.cardId]));
  return solverLine(input).some((step) => {
    if (isVirtualAllySource(step.instanceId) || isEnteringAllyAttack(step.instanceId)) return true;
    const card = own.get(step.instanceId);
    const data = card ? input.cards[card.cardId] : undefined;
    if (!card || !data) return false;
    if (isWateryAlly(data)) return true;
    if (named(data) === "call to the grave") return true;
    const outlet = OUTLETS.has(named(data)) || card.instanceId === me.heroInstanceId;
    return outlet && wateryHeld;
  });
}

/** Damage the opponent's remaining cards this turn are expected to swing. */
function remainingThreat(input: BotPolicyInput): number {
  const opponent = input.view.players[1 - input.seat]!;
  const link = currentLink(input);
  const live = link && link.attackingCard.owner !== input.seat && link.targetAlly === undefined
    ? Math.max(0, link.attackValue - link.defenseValue)
    : 0;
  return live + (opponent.handCount + opponent.arsenalCount) * REMAINING_ATTACK_SHARE * TYPICAL_INCOMING;
}

/** Chum's taunt: later attacks this turn must hit Chum. Worth it when the
 * damage it soaks beats Chum's lost attack next turn (it stays tapped), its
 * board value if it dies, and the Watery Grave card it discards — or when the
 * hero would not survive otherwise. */
function chumTauntValue(chum: CardView, input: BotPolicyInput): number {
  const me = input.view.players[input.seat];
  const data = input.cards[chum.cardId]!;
  const discard = me.hand.filter((card) => hasWateryGrave(input.cards[card.cardId]));
  if (discard.length === 0) return -Infinity;
  const loss = Math.min(...discard.map((card) => lossWithoutDraw(card, input)));
  const threshold = allyLethalThreshold(chum, input);
  const threat = remainingThreat(input);
  if (threat >= me.life) return Infinity;
  const soaked = Math.min(threat, threshold + TYPICAL_INCOMING / 2);
  const dies = soaked >= threshold ? boardAllyValue(chum, input) : 0;
  return soaked - allyOffense(data) - dies - loss;
}

/** Sawbones prevents one damage: save itself from an exactly lethal attack,
 * or the hero from a lethal one. */
function sawbonesPreventValue(sawbones: CardView, input: BotPolicyInput): number {
  const link = currentLink(input);
  if (!link || link.attackingCard.owner === input.seat) return -Infinity;
  const incoming = Math.max(0, link.attackValue - link.defenseValue);
  if (link.targetAlly?.instanceId === sawbones.instanceId) {
    return link.attackValue === (sawbones.life ?? 0) ? boardAllyValue(sawbones, input) : -Infinity;
  }
  return link.targetAlly === undefined && incoming >= input.view.players[input.seat].life ? Infinity : -Infinity;
}

/** Fearless Confrontation takes one power off an attack: enough to save an
 * ally, or the hero, from an exactly lethal one once blocks are in. */
function fearlessValue(card: CardView, input: BotPolicyInput): number {
  const link = currentLink(input);
  if (!link || link.attackingCard.owner === input.seat) return -Infinity;
  if (input.view.pendingDecision?.kind !== "defense-reaction") return -Infinity;
  // A copy still on the stack has not lowered the attack yet.
  if (stackedEffectAmount(input, functionalKey(input.cards[card.cardId]), 1) > 0) return -Infinity;
  const ally = link.targetAlly;
  if (!ally) {
    return link.attackValue - link.defenseValue === input.view.players[input.seat].life ? Infinity : -Infinity;
  }
  if (link.attackValue !== allyLethalThreshold(ally, input)) return -Infinity;
  // The saved ally is back at its base life in the end phase.
  return boardAllyValue({ ...ally, life: undefined }, input) - lossWithoutDraw(card, input);
}

/** Reactive score of an instant-speed effect worth `value` damage; Infinity must be used. */
function scoreReactiveValue(value: number): number {
  if (value === Infinity) return 500;
  return value > 0 ? 5 + value * POINTS : -100;
}

function scoreAllyAbility(
  intent: Extract<GameIntent, { kind: "activate-ability" }>,
  card: CardView,
  input: BotPolicyInput,
): number | undefined {
  if ((intent.abilityIndex ?? 0) === 0) return undefined;
  const key = functionalKey(input.cards[card.cardId]);
  if (ourTurn(input)) return -100;
  let value = -Infinity;
  if (key === CHUM_KEY) value = chumTauntValue(card, input);
  else if (key === SAWBONES_KEY) value = sawbonesPreventValue(card, input);
  return scoreReactiveValue(value);
}

function scorePlay(intent: GameIntent, input: BotPolicyInput, own: ReadonlyMap<number, CardView>): number {
  if (intent.kind === "close-chain") return solverRank(intent, input) || 1;
  const card = intentCard(intent, own);
  const data = card ? input.cards[card.cardId] : undefined;
  if (!card || !data) return -20;
  if (intent.kind === "activate-ability" && named(data) === "compass of sunken depths") {
    return compassLookWorth(input, own) ? COMPASS_LOOK_RANK : -100;
  }
  const mine = ourTurn(input);
  const rank = solverRank(intent, input);
  const allyOpening = isOpeningTurn(input) && rank > 0 && openingLineFeedsAllies(input);
  if (!allyOpening && shouldPreserveOpeningHand(input)) return -100;
  if (!allyOpening && spendsOpeningArsenalReserve(intent, input, own)) return -100;
  let score: number;

  if (intent.kind === "activate-ability") {
    if (named(data) === "fearless confrontation") return scoreReactiveValue(fearlessValue(card, input));
    const ally = scoreAllyAbility(intent, card, input);
    if (ally !== undefined) return ally;
    score = mine ? rank || -100 : -100;
  } else if (hasType(data, "defense-reaction")) {
    if (!defenseReactionWorthSpending(card, input, gravySolverRules, pitchIds(intent))) return -100;
    score = scoreDefenseReaction(data, input, card);
  } else {
    score = mine ? rank || -10 : -100;
  }

  for (const id of pitchIds(intent)) {
    const pitched = own.get(id);
    if (pitched) score -= 2 + cardOpportunity(pitched, input);
  }
  return score;
}

const gravyResponse: ResponseModel = {
  offensiveCards: heldCards,
  evaluateResponse: (cards, input) => handResponse(cards, input, gravySolverRules),
};

function scoreDefend(
  intent: Extract<GameIntent, { kind: "defend" }>,
  input: BotPolicyInput,
  own: ReadonlyMap<number, CardView>,
): number {
  return scoreDefenseIntent(intent, input, own, { ...gravyResponse, cardOpportunity });
}

/** Pick the discard that loses least; Watery Grave allies stay replayable. */
function scoreDiscard(
  intent: Extract<GameIntent, { kind: "choose" }>,
  input: BotPolicyInput,
  passScore: number,
): number {
  const card = optionCard(intent, input);
  if (!card) return passScore;
  return 20 - discardCost(card, input, cardOpportunity) * POINTS;
}

function scoreCallToTheGrave(intent: Extract<GameIntent, { kind: "choose" }>, input: BotPolicyInput): number {
  const decision = input.view.pendingDecision!;
  const card = optionCard(intent, input);
  if (!card) return 0;
  const deck = (decision.optionCards ?? []).flatMap((option) => option ? [option.cardId] : []);
  const target = callToTheGraveTarget(input, deck);
  if (target !== undefined) return card.cardId === target ? 100 : 0;
  // No ally left to fetch: bin the card least worth drawing.
  return 20 - cardOpportunity(card, input);
}

/** Milling the deck top: blind it is a small gamble; a looked-at card is
 * milled when it pays, or when it is a below-average draw. */
function scoreDeckTopMill(input: BotPolicyInput): number {
  const top = input.knownDeckTop;
  if (!top) return 5;
  if (deckTopMillPays(input.cards[top.cardId])) return 60;
  return -cardOpportunity(top, input) * POINTS;
}

function scoreScooba(intent: Extract<GameIntent, { kind: "choose" }>, input: BotPolicyInput): number {
  if (intent.optionId === "pass") return 0;
  const card = optionCard(intent, input);
  if (!card) return 0;
  if (card.owner !== input.seat) return 20;
  // Our own yellow allies stay replayable in the graveyard.
  return isWateryAlly(input.cards[card.cardId]) ? -10 : 10;
}

function scoreLoanShark(intent: Extract<GameIntent, { kind: "choose" }>, input: BotPolicyInput): number {
  const card = optionCard(intent, input);
  if (!card) return 2 * -POINTS; // Lose 2 life.
  return -lossWithoutDraw(card, input) * POINTS;
}

function scoreChoice(intent: Extract<GameIntent, { kind: "choose" }>, input: BotPolicyInput): number {
  const decision = input.view.pendingDecision;
  if (!decision) return 0;
  if (decision.kind === "arsenal") return scoreArsenalChoice(intent, input, arsenalValuer(gravySolverRules));
  const me = input.view.players[input.seat];
  switch (decision.promptMessage?.id) {
    case "card.agb.deck.card.graveyard":
      return scoreCallToTheGrave(intent, input);
    case "card.sgb.gravy.discard.choose":
    case "card.sgb.portside.discard.choose":
    case "card.common.cost.waterygrave.discard":
      return scoreDiscard(intent, input, -100);
    case "card.sgb.tipple.discard":
      // A yellow discard draws a card and makes Gold; free when it is an ally.
      return scoreDiscard(intent, input, 20 - DEFAULT_DRAW_VALUE * POINTS);
    case "card.common.discardormill.choose": {
      if (intent.optionId === "deck-top") return scoreDeckTopMill(input);
      if (intent.optionId === "pass") return 0;
      const card = optionCard(intent, input);
      return card && isWateryAlly(input.cards[card.cardId]) ? 50 : -50;
    }
    case "card.sea.scooba.yellow.bottom":
      return scoreScooba(intent, input);
    case "card.sea.tip.gold.give":
      return intent.optionId === "pass" ? 10 : -10;
    case "card.sea.loan.discardorlife":
      return scoreLoanShark(intent, input);
    case "card.sgb.scuttle.ally.choose": {
      const card = optionCard(intent, input);
      return card ? card.attack ?? input.cards[card.cardId]?.attack ?? 0 : 0;
    }
    case "card.sgb.gravy.gold.choose":
      return 10;
  }
  if (intent.optionId === String(input.view.players[1 - input.seat]!.heroInstanceId)) return 50;
  if (intent.optionId === String(me.heroInstanceId)) return -100;
  const binary = scoreBinaryChoice(intent.optionId, 5, -2);
  if (binary !== undefined) return binary;
  if (/discard/i.test(decision.prompt)) return scoreDiscard(intent, input, -5);
  const card = optionCard(intent, input);
  return card ? 20 - cardOpportunity(card, input) : 1;
}

function chooseGravyReactiveIntent(input: BotPolicyInput): GameIntent {
  return chooseScoredIntent(input, {
    response: gravyResponse,
    defend: scoreDefend,
    choose: scoreChoice,
    play: scorePlay,
    nextTurnArsenal: arsenalValuer(gravySolverRules),
  });
}

export interface GravyIntentDecision {
  intent: GameIntent;
  plan?: TacticalTurnPlan;
}

/** Deterministic Gravy Bones policy: play a blue go-again card that bins an
 * ally, replay allies from the graveyard and attack with them, and use the
 * allies' instants on the opponent's turn when they are worth more than
 * the next attack. */
export function chooseGravyIntentWithTrace(input: BotPolicyInput): GravyIntentDecision {
  const reactive = chooseGravyReactiveIntent(input);
  const decision = chooseTacticalIntentWithTrace(input, reactive, {
    chooseForced: (forced) => chooseGravyReactiveIntent({ ...forced, state: undefined }),
    rules: gravySolverRules,
    rankCandidate: (intent, observed) => scoreTacticalRoot(intent, observed, scorePlay),
    rootScore: (intent, observed) => scoreTacticalRoot(intent, observed, scorePlay),
    positionBonus: (observed) => gravyPosition(observed, cardOpportunity) * POINTS_PER_DAMAGE,
  });
  const intent = enforceAllyTargetPolicy(input, enforceSpectraPolicy(input, decision.intent));
  return decision.plan ? { intent, plan: decision.plan } : { intent };
}

export function chooseGravyIntent(input: BotPolicyInput): GameIntent {
  return chooseGravyIntentWithTrace(input).intent;
}

