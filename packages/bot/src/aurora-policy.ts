import type { CardData, CardView, GameIntent } from "@fyendal/shared";
import { activeArcLightnings, auroraSolverRules } from "./aurora-rules.js";
import { auroraMatchupForHeroName, type AuroraMatchup } from "./aurora-strategy.js";
import { planBriarTurn, type BriarTurnPlan } from "./briar-turn-planner.js";
import { cardUses } from "./card-model.js";
import { nextTurnLandingRate } from "./turn-planner.js";
import {
  arsenalValuer,
  defenseReactionWorthSpending,
  handDamage,
  handResponse,
  opportunityValuer,
  solveHand,
} from "./hand-value.js";
import {
  actionsAllowed,
  canGainGoAgain,
  chooseScoredIntent,
  currentAttackIsOurs,
  currentLink,
  defenderDefense,
  enforceAllyTargetPolicy,
  enforceSpectraPolicy,
  functionalKey as key,
  incomingAttackDamage,
  intentCard,
  isAttack,
  optionCard,
  ownCards,
  pitchIds,
  pumpDamageAdded,
  scoreArsenalChoice,
  scoreBinaryChoice,
  scoreDefenseIntent,
  scoreDefenseReaction,
  shouldPreserveOpeningHand,
  spendsOpeningArsenalReserve,
  type BotPolicyInput,
  type ResponseModel,
} from "./policy.js";
import { hasType } from "@fyendal/shared";

/** Below this life after an unblocked hit, Aurora stops racing and blocks. */
const BLOCKING_LIFE = 5;
/** Above that, a hand block must prevent this many times the offense it costs. */
const BLOCK_OVER_OFFENSE = 2;

const NON_ATTACK_PRIORITIES: Record<string, number> = {
  "quick succession|1": 31,
  "skyward serenade|2": 29,
  "nimblism|1": 27,
  "nimblism|2": 24,
};

/** Non-attack setups that waste their effect without a later attack. */
const SETUPS = new Set([
  "arc lightning|2",
  "quick succession|1",
  "skyward serenade|2",
  "nimblism|1",
  "nimblism|2",
  "electrostatic discharge|1",
]);

const CONDITIONAL_GO_AGAIN = new Set([
  "jack be nimble|1",
  "lightning surge|1",
  "lightning surge|2",
  "path of same ends|1",
  "scar for a scar|1",
  "second strike|1",
  "current funnel|3",
  "flittering charge|1",
]);

function isNonAttack(data: CardData | undefined): boolean {
  return data !== undefined && hasType(data, "action") && !data.subtypes?.includes("attack");
}

function isLightning(data: CardData): boolean {
  return data.subtypes?.includes("lightning") ?? false;
}

function matchupFor(input: BotPolicyInput): AuroraMatchup {
  const opponent = input.view.players[1 - input.seat]!;
  const classes = input.cards[opponent.heroCardId]?.classes?.map((value) => value.toLowerCase()) ?? [];
  return auroraMatchupForHeroName(opponent.heroName, classes);
}

/** Whether `followup` can consume the setup played (or pending) as `setup`. */
function consumesSetup(setup: string, followup: CardData): boolean {
  if (setup.startsWith("nimblism|") || setup === "electrostatic discharge|1") {
    return isAttack(followup) && (followup.cost ?? 0) <= 1;
  }
  if (setup === "quick succession|1") {
    return isAttack(followup) && (followup.classes?.includes("runeblade") === true || isLightning(followup));
  }
  // Arc Lightning's grant reaches the next action card of any kind.
  if (setup === "arc lightning|2") return hasType(followup, "action");
  return isAttack(followup) || hasType(followup, "weapon");
}

/** Enlightened Strike's additional cost needs another hand card the setup did not spend. */
function canBottomForEnlightened(strike: CardView, consumed: ReadonlySet<number>, input: BotPolicyInput): boolean {
  return input.view.players[input.seat].hand.some((card) =>
    card.instanceId !== strike.instanceId && !consumed.has(card.instanceId)
  );
}

/** Another playable attack (or action, for Arc Lightning) can follow the setup. */
function hasSetupFollowup(
  functional: string,
  setupIntent: GameIntent,
  input: BotPolicyInput,
  own: ReadonlyMap<number, CardView>,
): boolean {
  const setup = intentCard(setupIntent, own);
  if (!setup) return false;
  const consumed = new Set([setup.instanceId, ...pitchIds(setupIntent)]);
  const setupData = input.cards[setup.cardId];
  // An action-speed setup spends the last allowed action its follow-up needs.
  const actionFollowupBlocked = actionsAllowed(input) < 2 && !!setupData && hasType(setupData, "action");
  return input.legal.some((candidate) => {
    if (
      candidate.kind !== "play-card" && candidate.kind !== "play-from-arsenal" &&
      candidate.kind !== "play-from-zone" && candidate.kind !== "activate-ability"
    ) return false;
    const followup = intentCard(candidate, own);
    if (!followup || consumed.has(followup.instanceId)) return false;
    if (pitchIds(candidate).some((id) => consumed.has(id))) return false;
    const data = input.cards[followup.cardId];
    if (actionFollowupBlocked && data && (hasType(data, "action") || hasType(data, "weapon"))) return false;
    if (key(data) === "enlightened strike|1" && !canBottomForEnlightened(followup, consumed, input)) return false;
    return !!data && consumesSetup(functional, data);
  });
}

/** Cards left behind Arc Lightning or Burn Up before they beat holding out for a fuller hand. */
const FULL_HAND_FOLLOWUPS = 2;

/** Hand and arsenal cards left after paying for `intent` that `counts`. */
function followups(
  intent: GameIntent,
  input: BotPolicyInput,
  own: ReadonlyMap<number, CardView>,
  counts: (data: CardData) => boolean,
): number {
  const played = intentCard(intent, own);
  if (!played) return 0;
  const spent = new Set([played.instanceId, ...pitchIds(intent)]);
  const me = input.view.players[input.seat];
  return [...me.hand, ...me.arsenal].filter((card) => {
    const data = input.cards[card.cardId];
    return !spent.has(card.instanceId) && !!data && counts(data);
  }).length;
}

/** Arc Lightning grants the next action card go again, so each other action
 * card, or go-again instant, left after paying pings. */
const pingsUnderArc = (data: CardData) =>
  hasType(data, "action") || data.keywords?.some((keyword) => keyword.toLowerCase() === "go again") === true;

function isArcLightning(intent: GameIntent, input: BotPolicyInput, own: ReadonlyMap<number, CardView>): boolean {
  if (intent.kind !== "play-card" && intent.kind !== "play-from-arsenal") return false;
  const card = intentCard(intent, own);
  return !!card && key(input.cards[card.cardId]) === "arc lightning|2";
}

/** With too few pings Arc Lightning is worth more in arsenal beside a refilled hand. */
function arcWorthPlaying(intent: GameIntent, input: BotPolicyInput, own: ReadonlyMap<number, CardView>): boolean {
  const pings = followups(intent, input, own, pingsUnderArc);
  return pings >= FULL_HAND_FOLLOWUPS || pings >= input.view.players[1 - input.seat]!.life;
}

function pendingSetups(input: BotPolicyInput): string[] {
  return input.view.ongoing.flatMap((effect) => {
    if (effect.seat !== input.seat || effect.facts?.nextAttack !== true) return [];
    const functional = key(input.cards[effect.cardId]);
    return functional ? [functional] : [];
  });
}

function wastesPendingSetup(card: CardView, input: BotPolicyInput, own: ReadonlyMap<number, CardView>): boolean {
  const pending = pendingSetups(input);
  const data = input.cards[card.cardId];
  if (!data || pending.every((setup) => consumesSetup(setup, data))) return false;
  // Only a waste when some other playable card would consume them.
  return input.legal.some((candidate) => {
    const other = intentCard(candidate, own);
    const otherData = other && other.instanceId !== card.instanceId ? input.cards[other.cardId] : undefined;
    return !!otherData && (isAttack(otherData) || hasType(otherData, "weapon")) &&
      pending.every((setup) => consumesSetup(setup, otherData));
  });
}

function hasReliableGoAgain(data: CardData, fromArsenal: boolean): boolean {
  if (key(data).startsWith("lightning surge|")) return fromArsenal;
  return data.keywords?.includes("Go again") === true && !CONDITIONAL_GO_AGAIN.has(key(data));
}

function holdsSnapdragon(input: BotPolicyInput): boolean {
  return Object.values(input.view.players[input.seat].equipment).some((card) =>
    !!card && key(input.cards[card.cardId]) === "snapdragon scalers|0"
  );
}

/** Snapdragon unbricks a second attack without go again or opens an Arc
 * Lightning turn; a go-again follow-up should have attacked first, and a
 * weapon swing is not worth the legs. */
function snapdragonWorthUsing(input: BotPolicyInput): boolean {
  const link = currentLink(input);
  if (!link || !currentAttackIsOurs(input) || !canGainGoAgain(link)) return false;
  if (input.view.pendingDecision?.kind !== "attack-reaction") return false;
  if (input.view.stack.some((layer) =>
    layer.seat === input.seat && key(input.cards[layer.card?.cardId ?? ""]) === "snapdragon scalers|0"
  )) return false;
  const attack = input.cards[link.attackingCard.cardId];
  if (!isAttack(attack) || (attack?.cost ?? Infinity) > 1) return false;
  const me = input.view.players[input.seat];
  const held = [
    ...me.hand.map((card) => ({ card, fromArsenal: false })),
    ...me.arsenal.map((card) => ({ card, fromArsenal: true })),
  ];
  return held.some(({ card, fromArsenal }) => {
    const data = input.cards[card.cardId];
    if (!data) return false;
    if (key(data) === "arc lightning|2") {
      return held.some((other) => {
        const otherData = input.cards[other.card.cardId];
        return other.card.instanceId !== card.instanceId && !!otherData && pingsUnderArc(otherData);
      });
    }
    return isAttack(data) && !hasReliableGoAgain(data, fromArsenal);
  });
}

/** Aether Ironweave waits for an Arc Lightning turn, where its go again pings. */
const ironweaveWorthUsing = (input: BotPolicyInput) => activeArcLightnings(input).pings > 0;

/** Whether `intent` spends equipment the bot is saving for its real payoff. */
function spendsSavedEquipment(intent: GameIntent, input: BotPolicyInput, own: ReadonlyMap<number, CardView>): boolean {
  if (intent.kind !== "activate-ability") return false;
  const functional = key(input.cards[intentCard(intent, own)?.cardId ?? ""]);
  if (functional === "snapdragon scalers|0") return !snapdragonWorthUsing(input);
  if (functional === "aether ironweave|0") return !ironweaveWorthUsing(input);
  return false;
}

/** Burn Up needs several attacks to get one through (`burnUp` in aurora-rules). */
function shouldMeldBurnUp(intent: GameIntent, input: BotPolicyInput, own: ReadonlyMap<number, CardView>): boolean {
  if (!("meldSide" in intent) || intent.meldSide !== "both") return false;
  return input.view.players[1 - input.seat]!.life <= 1 ||
    (hasSetupFollowup("burn up // shock|1", intent, input, own) &&
      followups(intent, input, own, isAttack) >= FULL_HAND_FOLLOWUPS);
}

function prepareCandidates(candidates: readonly GameIntent[], input: BotPolicyInput): readonly GameIntent[] {
  return cheapestPayments(selectCandidates(candidates, input), input);
}

/** Payment variants of one play would fill the root cap; keep the best-ranked of each. */
function cheapestPayments(candidates: readonly GameIntent[], input: BotPolicyInput): readonly GameIntent[] {
  const own = ownCards(input);
  const best = new Map<string, { intent: GameIntent; score: number }>();
  for (const intent of candidates) {
    const { pitchInstanceIds: _pitch, pitchRequired: _required, ...play } = intent as GameIntent & {
      pitchInstanceIds?: number[];
      pitchRequired?: number;
    };
    const variant = JSON.stringify(play);
    const score = scorePlay(intent, input, own);
    const current = best.get(variant);
    if (!current || score > current.score) best.set(variant, { intent, score });
  }
  const kept = new Set([...best.values()].map(({ intent }) => intent));
  return candidates.filter((intent) => kept.has(intent));
}

function selectCandidates(candidates: readonly GameIntent[], input: BotPolicyInput): readonly GameIntent[] {
  const own = ownCards(input);
  // The rollout would otherwise trade equipment for any extra damage this turn.
  const keeping = candidates.filter((intent) => !spendsSavedEquipment(intent, input, own));
  if (keeping.length > 0) candidates = keeping;
  // Arc Lightning goes first so every later go again pings, or waits for a fuller hand.
  const arcs = candidates.filter((intent) => isArcLightning(intent, input, own));
  const worthy = arcs.filter((intent) => arcWorthPlaying(intent, input, own));
  if (worthy.length > 0) return worthy;
  const heldArcs = new Set(arcs.flatMap((intent) => intentCard(intent, own)?.instanceId ?? []));
  const keepingArc = candidates.filter((intent) =>
    !arcs.includes(intent) && !pitchIds(intent).some((id) => heldArcs.has(id))
  );
  if (keepingArc.length > 0) candidates = keepingArc;
  const melds = candidates.filter((intent) => {
    const card = intentCard(intent, own);
    return !!card && key(input.cards[card.cardId]) === "burn up // shock|1" && shouldMeldBurnUp(intent, input, own);
  });
  return melds.length > 0 ? melds : candidates;
}

const cardOpportunity = opportunityValuer(auroraSolverRules);

const auroraResponse: ResponseModel = {
  offensiveCards: (input) => {
    const me = input.view.players[input.seat];
    return [...me.hand, ...me.arsenal];
  },
  evaluateResponse: (cards, input) => handResponse(cards, input, auroraSolverRules),
};

/** Whether the held hand threatens at least what the current attack deals
 * now; blocks it forces still cost the opponent cards, so landing is not
 * required. */
function handConversion(input: BotPolicyInput): { converts: boolean; landingRate: number } {
  const me = input.view.players[input.seat];
  const threat = handDamage([...me.hand, ...me.arsenal], input, auroraSolverRules);
  return { converts: threat >= incomingAttackDamage(input), landingRate: nextTurnLandingRate(input, threat) };
}

function scoreDefend(
  intent: Extract<GameIntent, { kind: "defend" }>,
  input: BotPolicyInput,
  own: ReadonlyMap<number, CardView>,
): number {
  const matchup = matchupFor(input);
  const conversion = handConversion(input);
  return scoreDefenseIntent(intent, input, own, {
    ...auroraResponse,
    cardOpportunity,
    // Play style: Aurora races and keeps its hand for Lightning chains, but a
    // hand that won't convert loses only the offense expected to land.
    responseLossWeight: !conversion.converts
      ? conversion.landingRate
      : matchup.stance === "beatdown" ? 1.6 : 1.35,
    defensePermission(candidate) {
      if (candidate.lethal) return "allow";
      const me = candidate.input.view.players[candidate.input.seat];
      const handIds = new Set(me.hand.map((card) => card.instanceId));
      const handBlockers = candidate.chosen.filter((card) =>
        handIds.has(card.instanceId) && !candidate.stagedIds.has(card.instanceId)
      );
      // Armor alone may always cover a hit; hand cards block only for a reason.
      if (handBlockers.length === 0 || !conversion.converts) return "allow";
      if (me.life - candidate.incoming <= BLOCKING_LIFE) return "allow";
      if (candidate.onHit.value >= 6 || candidate.onHit.handCardsLost >= 2 ||
        candidate.onHit.destroysOccupiedArsenal) return "allow";
      // Cards the best line only pitches or leaves over are spare blockers.
      const cards = [...me.hand, ...me.arsenal];
      const played = new Set(solveHand(cards, candidate.input, auroraSolverRules).line.map((step) => step.instanceId));
      if (handBlockers.every((card) => !played.has(card.instanceId))) return "allow";
      const blockerIds = new Set(handBlockers.map((card) => card.instanceId));
      const lost = handDamage(cards, candidate.input, auroraSolverRules) -
        handDamage(cards.filter((card) => !blockerIds.has(card.instanceId)), candidate.input, auroraSolverRules);
      const stopped = Math.min(
        candidate.incoming,
        handBlockers.reduce((total, card) => total + defenderDefense(card, candidate.input), 0),
      );
      return stopped >= lost * BLOCK_OVER_OFFENSE ? "allow" : "forbid";
    },
  });
}

/** Damage the rest of the turn adds if Enlightened Strike keeps its action
 * point; its cost card has already left the hand at the mode choice. */
function enlightenedFollowUp(input: BotPolicyInput): number {
  const me = input.view.players[input.seat];
  return handDamage([...me.hand, ...me.arsenal], input, auroraSolverRules);
}

function scoreChoice(intent: Extract<GameIntent, { kind: "choose" }>, input: BotPolicyInput): number {
  const decision = input.view.pendingDecision;
  if (!decision) return 0;
  if (decision.kind === "arsenal") return scoreArsenalChoice(intent, input, arsenalValuer(auroraSolverRules));
  const me = input.view.players[input.seat];
  // Arc Lightning and Shock ping the opposing hero.
  if (intent.optionId === String(input.view.players[1 - input.seat]!.heroInstanceId)) return 50;
  if (intent.optionId === String(me.heroInstanceId)) return -100;
  const attacksHeld = me.hand.filter((card) => isAttack(input.cards[card.cardId])).length + me.arsenal.length;
  switch (intent.optionId) {
    case "1: Embodiment": return 30;
    case "3: Next attack +1": return 20;
    case "2: Search Skyzyk": return attacksHeld === 0 ? 40 : 10;
    case "go again": return enlightenedFollowUp(input) > 2 ? 30 : 5;
    case "+2": return enlightenedFollowUp(input) > 2 ? 20 : 30;
    case "draw": return 15;
    default: break;
  }
  const binary = scoreBinaryChoice(intent.optionId, 5, -2);
  if (binary !== undefined) return binary;
  const card = optionCard(intent, input);
  if (card && key(input.cards[decision.preStackSource?.card.cardId ?? ""]) === "enlightened strike|1") {
    // Keep the card the go-again mode can follow up with; the +2 mode is the floor.
    const rest = [...me.hand, ...me.arsenal].filter((held) => held.instanceId !== card.instanceId);
    return 20 - cardOpportunity(card, input) + Math.max(2, handDamage(rest, input, auroraSolverRules));
  }
  // Card choices (Crown of Providence, Sink Below) give up the least valuable card.
  return card ? 20 - cardOpportunity(card, input) : 1;
}

/** Paid go again on Path of Same Ends is worth the line the action point
 * opens, once its attack trigger has failed to grant it. */
function pathGoAgainValue(intent: GameIntent, input: BotPolicyInput): number {
  const link = currentLink(input);
  if (!link || link.onStack || link.attackingCard.owner !== input.seat || !canGainGoAgain(link)) return -10;
  const source = link.attackingCard.instanceId;
  if (input.view.stack.some((layer) => layer.seat === input.seat && layer.card?.instanceId === source)) return -10;
  const me = input.view.players[input.seat];
  const spent = new Set(pitchIds(intent));
  const pitched = [...me.hand, ...me.arsenal]
    .filter((card) => spent.has(card.instanceId))
    .reduce((total, card) => total + (input.cards[card.cardId]?.pitch ?? 0), 0);
  const kept = (cards: readonly CardView[]) => cards.filter((card) => !spent.has(card.instanceId));
  const after: BotPolicyInput = {
    ...input,
    view: {
      ...input.view,
      players: input.view.players.map((player, seat) =>
        seat === input.seat
          ? {
            ...player,
            hand: kept(player.hand),
            arsenal: kept(player.arsenal),
            resources: player.resources + pitched - 1,
            actionPoints: player.actionPoints + 1,
          }
          : player
      ) as BotPolicyInput["view"]["players"],
    },
  };
  return handDamage([...kept(me.hand), ...kept(me.arsenal)], after, auroraSolverRules);
}

/** Our attacking card, whose own instant ability `ownCards` does not cover. */
function attackingSource(intent: GameIntent, input: BotPolicyInput): CardView | undefined {
  if (intent.kind !== "activate-ability") return undefined;
  const attacker = currentLink(input)?.attackingCard;
  return attacker?.owner === input.seat && attacker.instanceId === intent.sourceInstanceId ? attacker : undefined;
}

function scorePlay(intent: GameIntent, input: BotPolicyInput, own: ReadonlyMap<number, CardView>): number {
  const card = intentCard(intent, own) ?? attackingSource(intent, input);
  const data = card ? input.cards[card.cardId] : undefined;
  if (!card || !data) return -20;
  const functional = key(data);
  const me = input.view.players[input.seat];
  const opponent = input.view.players[1 - input.seat]!;
  const myTurn = input.view.activePlayer === input.seat;
  let score = 0;

  if (shouldPreserveOpeningHand(input)) return -100;
  if (spendsOpeningArsenalReserve(intent, input, own)) return -100;

  if (intent.kind === "activate-ability") {
    if (hasType(data, "weapon")) {
      if (wastesPendingSetup(card, input, own)) return -100;
      // Scorpio is a terminal swing, so it ranks by its damage like an attack card.
      score = (card.attack ?? data.attack ?? 0) + cardUses(data, input, card).onHit +
        pendingSetups(input).length * 10;
    } else if (functional === "aether ironweave|0") {
      score = ironweaveWorthUsing(input) ? 20 : -100;
    } else if (functional === "grasp of the arknight|0" || functional === "vexing quillhand|0") {
      const arcane = matchupFor(input).arcane;
      score = functional === "vexing quillhand|0" && arcane
        ? -10
        : !hasSetupFollowup(functional, intent, input, own) ? -10
        // Floating resources (Aether Ironweave) are lost unless spent here.
        : pitchIds(intent).length === 0 && functional === "grasp of the arknight|0" ? 18 : 8;
    } else if (functional === "snapdragon scalers|0") {
      score = snapdragonWorthUsing(input) ? 20 : -100;
    } else if (functional === "path of same ends|1") {
      score = pathGoAgainValue(intent, input);
    } else {
      score = 4;
    }
  } else if (isNonAttack(data)) {
    if (SETUPS.has(functional) && !hasSetupFollowup(functional, intent, input, own)) return -100;
    score = NON_ATTACK_PRIORITIES[functional] ?? 12;
    if (functional === "arc lightning|2") score = arcWorthPlaying(intent, input, own) ? 40 : 6;
  } else if (isAttack(data)) {
    if (wastesPendingSetup(card, input, own)) return -100;
    score = (card.attack ?? data.attack ?? 0) + pendingSetups(input).length * 10;
    const conditionalGoAgain =
      (functional === "scar for a scar|1" && me.life < opponent.life) ||
      (functional === "second strike|1" && input.view.turnFacts?.players[input.seat].dealtDamage === true) ||
      (functional === "jack be nimble|1" && me.graveyard.some((grave) =>
        input.cards[grave.cardId]?.name.trim().toLowerCase() === "nimblism"
      )) ||
      functional === "path of same ends|1" ||
      (functional === "current funnel|3" &&
        input.view.turnFacts?.players[input.seat].playedSubtypes.includes("lightning") === true);
    // Enlightened Strike picks go again when a card remains past its bottomed cost.
    const enlightenedGoAgain = functional === "enlightened strike|1" &&
      followups(intent, input, own, () => true) >= 2 && followups(intent, input, own, isAttack) >= 1;
    // Unused Snapdragon Scalers give a cost-1-or-less attack go again for the card after it.
    const snapdragonGoAgain = (data.cost ?? 0) <= 1 && holdsSnapdragon(input) &&
      followups(intent, input, own, (other) => hasType(other, "action")) >= 1;
    if (
      hasReliableGoAgain(data, intent.kind === "play-from-arsenal") || conditionalGoAgain ||
      enlightenedGoAgain || snapdragonGoAgain
    ) {
      score += 13;
    } else if (functional === "enlightened strike|1") {
      // Without a follow-up it takes the +2{p} mode.
      score += 2;
    }
    if (functional === "snatch|1") score += 3;
  } else if (hasType(data, "instant")) {
    const ownAttack = currentLink(input)?.attackingCard.owner === input.seat;
    if (functional === "burn up // shock|1" && "meldSide" in intent) {
      score = shouldMeldBurnUp(intent, input, own)
        ? 100
        : intent.meldSide === "right" && opponent.life <= 1 ? 100 : -100;
    } else if (functional === "lightning press|1") {
      score = input.view.pendingDecision?.kind === "attack-reaction" && pumpDamageAdded(input, 3) > 0 ? 18 : -20;
    } else if (functional === "electrostatic discharge|1") {
      score = myTurn && !ownAttack && hasSetupFollowup(functional, intent, input, own) ? 20 : -20;
    } else {
      score = myTurn ? 14 : 2;
    }
  } else if (hasType(data, "defense-reaction")) {
    score = defenseReactionWorthSpending(card, input, auroraSolverRules, pitchIds(intent))
      ? scoreDefenseReaction(data, input, card)
      : -100;
  }

  for (const id of pitchIds(intent)) {
    const pitched = own.get(id);
    if (pitched) score -= 2 + cardOpportunity(pitched, input);
  }
  return score;
}

function chooseAuroraReactiveIntent(input: BotPolicyInput): GameIntent {
  return chooseScoredIntent(input, {
    response: auroraResponse,
    defend: scoreDefend,
    choose: scoreChoice,
    play: scorePlay,
    nextTurnArsenal: arsenalValuer(auroraSolverRules),
  });
}

export interface AuroraIntentDecision {
  intent: GameIntent;
  plan?: BriarTurnPlan;
}

/** Deterministic Aurora policy: bounded whole-turn rollout in clean action
 * phases, projection scoring in reactive windows. */
export function chooseAuroraIntentWithTrace(input: BotPolicyInput): AuroraIntentDecision {
  if (shouldPreserveOpeningHand(input)) {
    return { intent: enforceAllyTargetPolicy(input, enforceSpectraPolicy(input, chooseAuroraReactiveIntent(input))) };
  }
  const plan = planBriarTurn(input, {
    chooseForced: (forced) => chooseAuroraReactiveIntent({ ...forced, state: undefined }),
    rules: auroraSolverRules,
    comparePitchOrder: () => 0,
    scoreIntent: () => 0,
    rankCandidate: (intent, observed) => scorePlay(intent, observed, ownCards(observed)),
    prepareCandidates,
    fatiguePlan: false,
  });
  const intent = enforceAllyTargetPolicy(
    input,
    enforceSpectraPolicy(input, plan?.intent ?? chooseAuroraReactiveIntent(input)),
  );
  return plan ? { intent, plan } : { intent };
}

export function chooseAuroraIntent(input: BotPolicyInput): GameIntent {
  return chooseAuroraIntentWithTrace(input).intent;
}
