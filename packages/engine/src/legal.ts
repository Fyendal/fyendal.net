import type { EngineRuntime } from "./runtimePorts.js";
import type { GameStateInternal } from "./runtimeState.js";
import type { CardCostSelection, CardData, CardType, GameIntent, MeldSide, PlayableZone } from "@fyendal/shared";
import type { CardInstance, PlayerState } from "./state.js";
import {
  activatedAbilitiesSuppressed,
  cardHasType,
  cardNamesOf,
  cardTypesOf,
  dataOf,
  instanceDataOf,
  isArrowData,
  isAttackActionData,
  isChiCard,
  meldSideHasType,
  scriptOf,
  veilBlocksDefender,
} from "./cardProperties.js";
import { currentLink, defendingSeatOf, findCardAnywhere, heroSoulCards } from "./zoneQueries.js";
import { enumeratePitchSequences } from "./pitchSequences.js";
import {
  attackablePermanents,
  attackActivationCost,
  isAuraAttacker,
  mandatoryAttackTargets,
} from "./attacks.js";
import {
  attackAllowsDefender,
  defenderSelectionError,
  legalDefenderCards,
} from "./defense.js";
import {
  attackHasDominate,
  attackMaxNonBlockDefenders,
  attackNonBlockDefenderCount,
  grantsAuraAttackMarker,
} from "./combatValues.js";
import { abilityList } from "./scripts.js";
import type { ActivatedAbility, CardScript } from "./scripts.js";
import { windowInstantPlays } from "./triggers.js";
import { TOKEN_SKIP_INTENTS, currentTokenSkip } from "./tokenSkip.js";
import { controlledPermanents } from "./sourceQueries.js";
import { arcaneBarrierCosts } from "./damageResolution.js";
import { abilitiesAsInstantForCard, abilityResourceCost, actionAbilityRestrictedByModifier, activatedAbilityAvailable, activatedAbilityTargetOptions, activatedEffectCardCostOptions, canPayAbilityLifeCost, canPayActivatedEffectCardCosts, discardCostOptions, effectiveAbilityList } from "./abilityRules.js";
import { alternativePlayCostOptions, boostCountForCardPlay, canPlayAsInstant, canRuneGate, cardPlayCost, cardPlayReductionForSeat, cardPlayRestrictedByModifier, playOriginRestricted, cardsPlayableFromArsenal, cardsPlayableFromZone, playFromZoneRequiresInstant, playTargetOptions } from "./playRules.js";
import { canPayRequiredHandCardsForAdditionalCost, pitchProhibitedByEffect, pitchValueOfInstance } from "./resources.js";
import { resolveVariableAbilityCost, variableResourceChoices } from "./costs.js";
import { heroAbilitiesDisabled } from "./stateQueries.js";
import { actionLimitReached, controlsBow, firstAttackExtraCost, isFrozen, opposingInstantsProhibited } from "./ruleQueries.js";
import { nonAttackActionCardLimitReached, opposingActionsProhibited, ownedCardActionProhibited } from "./restrictions.js";
import { attackActionPlayRestricted, defendingHeroCannotRespondBelowPower, defenseReactionRestriction, weaponAttacksProhibited } from "./combatRestrictions.js";
import { hasType } from "@fyendal/shared";

/** Valid subsets, smallest first, capped for search and the wire; the greedy
 *  largest set survives the cap. */
const MAX_CHOICE_SUBSETS = 64;
function boundedChoiceIntents(
  state: GameStateInternal,
  options: readonly string[],
  minimum: number,
  maximum: number,
  distinctCardNames: boolean,
): GameIntent[] {
  const names = distinctCardNames
    ? options.map((option) => {
        const card = findCardAnywhere(state, Number(option))?.card;
        return new Set(card ? cardNamesOf(state, card) : []);
      })
    : null;
  const clashes = (a: number, b: number) => names !== null && [...names[a]!].some((name) => names[b]!.has(name));
  const subsets: number[][] = [];
  const visit = (start: number, chosen: number[], size: number): void => {
    if (chosen.length === size) {
      subsets.push([...chosen]);
      return;
    }
    for (let index = start; index < options.length && subsets.length < MAX_CHOICE_SUBSETS; index++) {
      if (chosen.some((other) => clashes(index, other))) continue;
      chosen.push(index);
      visit(index + 1, chosen, size);
      chosen.pop();
    }
  };
  for (let size = minimum; size <= maximum && subsets.length < MAX_CHOICE_SUBSETS; size++) visit(0, [], size);
  const greedy: number[] = [];
  for (let index = 0; index < options.length && greedy.length < maximum; index++) {
    if (!greedy.some((other) => clashes(index, other))) greedy.push(index);
  }
  const greedyKey = greedy.join(",");
  if (greedy.length >= minimum && !subsets.some((subset) => subset.join(",") === greedyKey)) subsets.push(greedy);
  return subsets.map((subset) => ({ kind: "choose-many", optionIds: subset.map((index) => options[index]!) }));
}

function filterOwnedCardActions(
  state: GameStateInternal,
  seat: number,
  intents: GameIntent[],
): GameIntent[] {
  return intents.filter((intent) => {
    const instanceId = intent.kind === "activate-ability"
      ? intent.sourceInstanceId
      : intent.kind === "play-card" || intent.kind === "play-from-arsenal" || intent.kind === "play-from-zone"
        ? intent.instanceId
        : undefined;
    if (instanceId === undefined) return true;
    const found = findCardAnywhere(state, instanceId);
    return !found || !ownedCardActionProhibited(state, seat, found.card);
  });
}

/** Legal attack targets, with the opposing hero (the absent legacy wire
 * field) last so intent tie-breaking continues to prefer attacking the hero. */
function attackTargets(
  state: GameStateInternal,
  runtime: EngineRuntime,
  player: PlayerState,
): Array<number | undefined> {
  const permanents = attackablePermanents(state, player.seat === 0 ? 1 : 0);
  const mandatory = mandatoryAttackTargets(state, runtime, player.seat);
  if (mandatory.length > 0) return mandatory.map((card) => card.instanceId);
  return [...permanents.map((card) => card.instanceId), undefined];
}

function announceAttackTarget(intents: GameIntent[], targetAllyId?: number): GameIntent[] {
  return targetAllyId === undefined
    ? intents
    : intents.map((intent) => ({ ...intent, targetAllyId }) as GameIntent);
}

function variableAbilityHasChoice(
  state: GameStateInternal,
  runtime: EngineRuntime,
  player: PlayerState,
  card: CardInstance,
  ability: ActivatedAbility,
  includeUnaffordable: boolean,
  link = currentLink(state),
  targetAllyId?: number,
): boolean {
  if (!ability.variableCost) return true;
  const resolved = resolveVariableAbilityCost(
    ability.variableCost,
    runtime.makeCtx(state, player.seat, card, link),
  );
  if (includeUnaffordable) {
    const maximum = Math.min(127, Math.max(0, Math.floor(resolved.maximum ?? 127)));
    for (let x = 0; x <= maximum; x++) {
      if (!resolved.canDeclareX || resolved.canDeclareX(x)) return true;
    }
    return false;
  }
  const costForBase = (base: number): number => ability.isAttack
    ? attackActivationCost(state, runtime, player, card, base, targetAllyId, ability.modifyCost)
    : abilityResourceCost(state, runtime, player.seat, card, { ...ability, cost: base }, link);
  return Object.keys(variableResourceChoices(
    state,
    player,
    card.instanceId,
    resolved,
    costForBase,
  )).length > 0;
}

/** A pre-activation choice leaves the source and declared pitch cards in their
 * authoritative zones until that choice completes. Tell clients not to
 * animate the eventual activation before the engine has actually paid it. */
function activationPresentationHint(
  ability: ActivatedAbility,
): { deferActivationPresentation: true } | Record<string, never> {
  return ability.variableCost
    || ability.variableBanishSoulCost
    || ability.banishSoulCost
    || ability.discardCost
    || ability.effectCardCosts?.length
    ? { deferActivationPresentation: true }
    : {};
}

function pitchRequirement(player: PlayerState, cost: number, chiCost = 0): number {
  return Math.max(
    0,
    cost + chiCost - player.resources - player.chi,
    chiCost - player.chi,
  );
}

/** Whether the player's floating pool and eligible hand cards can satisfy the
 * chi portion of a payment. Candidate enumeration may forgive an ordinary
 * resource shortage, but never a chi shortage. */
function canCoverChiRequirement(
  state: GameStateInternal,
  player: PlayerState,
  chiCost: number,
  excludeInstanceIds: readonly number[],
): boolean {
  if (player.chi >= chiCost) return true;
  const availableChi = player.hand.reduce((total, card) => {
    if (
      excludeInstanceIds.includes(card.instanceId) ||
      !isChiCard(state, card) ||
      pitchProhibitedByEffect(state, player, card)
    ) return total;
    return total + pitchValueOfInstance(state, card);
  }, player.chi);
  return availableChi >= chiCost;
}

/**
 * Enumerate reasonable ordered pitch sequences from hand that cover `cost` together with
 * the floating pools (resources + chi). Prefers small, tight subsets and
 * returns [] as the sole option when the cost is already covered. With `chiCost` (a {c}
 * cost) only chi-subtype cards may be pitched, and the chi pool must cover
 * the chi part. Pitch order is significant because the sequence must stop as
 * soon as the running pool covers the payment.
 */
function pitchOptions(
  state: GameStateInternal,
  player: PlayerState,
  cost: number,
  excludeInstanceIds: readonly number[] = [],
  chiCost = 0,
  includeUnaffordable = false,
): number[][] {
  const pool = player.resources + player.chi;
  if (pool >= cost + chiCost && player.chi >= chiCost) return [[]];
  const candidates = player.hand.filter(
    (c) =>
      !excludeInstanceIds.includes(c.instanceId) &&
      pitchValueOfInstance(state, c) > 0 &&
      !pitchProhibitedByEffect(state, player, c) &&
      (chiCost === 0 || isChiCard(state, c)),
  );
  // both constraints at once: combined pool covers cost+chiCost, chi pool covers chiCost
  const need = pitchRequirement(player, cost, chiCost);
  const options = enumeratePitchSequences(
    candidates.map((card) => ({
      instanceId: card.instanceId,
      value: pitchValueOfInstance(state, card),
    })),
    0,
    need,
    48,
  );
  // Action candidates are a discovery projection, not executable legal
  // intents. Keep a structurally valid variant visible when ordinary
  // resources are the only missing part; applyIntent validates the exact
  // pitch sequence eventually submitted by the client.
  return options.length === 0 && includeUnaffordable &&
      canCoverChiRequirement(state, player, chiCost, excludeInstanceIds)
    ? [[]]
    : options;
}

/** Resource-payment options that leave enough eligible hand cards to pay an
 * activated ability's separate discard cost. */
function activatedAbilityPitchOptions(
  state: GameStateInternal,
  player: PlayerState,
  ability: ActivatedAbility,
  resourceCost: number,
  excludeInstanceIds: readonly number[] = [],
  includeUnaffordable = false,
): number[][] {
  const options = pitchOptions(
    state,
    player,
    resourceCost,
    excludeInstanceIds,
    ability.chiCost,
    includeUnaffordable,
  ).filter((pitches) => {
    if (!ability.discardCost) return true;
    const unavailable = new Set([...excludeInstanceIds, ...pitches]);
    return discardCostOptions(state, player, ability)
      .filter((card) => !unavailable.has(card.instanceId)).length >= ability.discardCost.count;
  });
  if (options.length > 0 || !includeUnaffordable) return options;
  if (!canCoverChiRequirement(state, player, ability.chiCost ?? 0, excludeInstanceIds)) return [];
  if (!ability.discardCost) return [[]];
  const unavailable = new Set(excludeInstanceIds);
  return discardCostOptions(state, player, ability)
      .filter((card) => !unavailable.has(card.instanceId)).length >= ability.discardCost.count
    ? [[]]
    : [];
}

/** Play intents for one card with each enumerated pitch sequence (up to `maxPitches`). */
function playIntentsWithPitches(
  state: GameStateInternal,
  player: PlayerState,
  card: CardInstance,
  from: "hand" | "arsenal" | PlayableZone,
  maxPitches: number,
  cost?: number,
  meldSide?: MeldSide,
  boost?: boolean,
  boostCount?: number,
  alternativeCostCardInstanceIds?: number[],
  targetCardInstanceId?: number,
  includeUnaffordable = false,
): GameIntent[] {
  if (
    scriptOf(state, card.cardId, card)?.alternativePlayCost?.required === true &&
    alternativeCostCardInstanceIds === undefined
  ) return [];
  const excluded = [card.instanceId];
  if (alternativeCostCardInstanceIds !== undefined) {
    excluded.push(...alternativeCostCardInstanceIds);
  }
  const effectiveCost = cost ?? dataOf(state, card.cardId).cost ?? 0;
  const pitchRequired = pitchRequirement(player, effectiveCost);
  const declaredCost = scriptOf(state, card.cardId, card)?.alternativePlayCost;
  const cardCostSelection: CardCostSelection | undefined =
    alternativeCostCardInstanceIds !== undefined &&
      declaredCost?.kind === "destroy-controlled-and-or-discard-hand-subtype"
      ? {
          kind: "choose-card-cost",
          cardLabel: declaredCost.cardLabel,
          minimum: 0,
          maximum: declaredCost.maximumDestroyed + declaredCost.maximumDiscarded,
          modes: [
            { kind: "destroy", maximum: declaredCost.maximumDestroyed },
            { kind: "discard", maximum: declaredCost.maximumDiscarded },
          ],
        }
      : alternativeCostCardInstanceIds !== undefined &&
          declaredCost?.replacesResourceCost === false &&
          (declaredCost.kind === "discard-hand-named" ||
            declaredCost.kind === "discard-hand-subtype")
        ? {
            kind: "choose-card-cost",
            cardLabel: declaredCost.kind === "discard-hand-named"
              ? declaredCost.name
              : declaredCost.subtype,
            minimum: 1,
            maximum: 1,
            modes: [{ kind: "discard", maximum: 1 }],
          }
      : alternativeCostCardInstanceIds !== undefined &&
          declaredCost?.kind === "discard-or-destroy-controlled-subtype"
        ? {
            kind: "choose-card-cost",
            cardLabel: declaredCost.cardLabel,
            minimum: 1,
            maximum: 1,
            modes: [
              { kind: "destroy", maximum: 1 },
              { kind: "discard", maximum: 1 },
            ],
          }
      : undefined;
  return pitchOptions(state, player, effectiveCost, excluded, 0, includeUnaffordable)
    .filter((pitches) => canPayRequiredHandCardsForAdditionalCost(
      state,
      player.seat,
      card,
      [...pitches, ...(alternativeCostCardInstanceIds ?? [])],
    ))
    .slice(0, maxPitches)
    .map((pitches) =>
      from === "hand" || from === "arsenal"
        ? ({
            kind: from === "arsenal" ? "play-from-arsenal" : "play-card",
            instanceId: card.instanceId,
            pitchInstanceIds: pitches,
            pitchRequired,
            ...(meldSide ? { meldSide } : {}),
            ...(boost ? { boost: true } : {}),
            ...(boostCount !== undefined && boostCount > 1 ? { boostCount } : {}),
            ...(targetCardInstanceId !== undefined ? { targetCardInstanceId } : {}),
            ...(alternativeCostCardInstanceIds !== undefined
              ? { alternativeCostCardInstanceIds }
              : {}),
            ...(cardCostSelection ? { cardCostSelection } : {}),
          } as GameIntent)
        : ({
            kind: "play-from-zone",
            zone: from,
            instanceId: card.instanceId,
            pitchInstanceIds: pitches,
            pitchRequired,
            ...(meldSide ? { meldSide } : {}),
            ...(boost ? { boost: true } : {}),
            ...(boostCount !== undefined && boostCount > 1 ? { boostCount } : {}),
            ...(targetCardInstanceId !== undefined ? { targetCardInstanceId } : {}),
            ...(alternativeCostCardInstanceIds !== undefined
              ? { alternativeCostCardInstanceIds }
              : {}),
            ...(cardCostSelection ? { cardCostSelection } : {}),
          } as GameIntent),
    );
}

/** Declarable Boost counts for a play, 0 meaning no Boost. */
function boostChoices(state: GameStateInternal, player: PlayerState, card: CardInstance): number[] {
  if (!isAttackActionData(instanceDataOf(state, card))) return [0];
  const maximum = Math.min(player.deck.length, boostCountForCardPlay(state, player.seat, card));
  return Array.from({ length: Math.max(0, maximum) + 1 }, (_, count) => count);
}

function markInstantPlayMethod(
  candidates: GameIntent[],
  enabled: boolean,
): GameIntent[] {
  if (!enabled) return candidates;
  return candidates.map((candidate) => (
    candidate.kind === "play-card"
    || candidate.kind === "play-from-arsenal"
    || candidate.kind === "play-from-zone"
      ? { ...candidate, asInstant: true }
      : candidate
  ));
}

/** Meld sides offered in an instant-only window that are actions use the
 * instant method; the instant side needs no announcement. */
function markMeldActionSidesInstant(
  state: GameStateInternal,
  card: CardInstance,
  candidates: GameIntent[],
): GameIntent[] {
  return candidates.map((candidate) => (
    (candidate.kind === "play-card" || candidate.kind === "play-from-arsenal" || candidate.kind === "play-from-zone")
    && candidate.meldSide !== undefined
    && meldSideHasType(state, card, candidate.meldSide, "action")
      ? { ...candidate, asInstant: true }
      : candidate
  ));
}

/** A variable declaration or scripted additional cost can pause before the
 * card becomes a stack layer. The hint is deliberately conservative:
 * synchronous additional costs merely skip an optimistic animation. */
function withPreStackPresentation(script: CardScript | undefined, intents: GameIntent[]): GameIntent[] {
  return script?.variablePlayCost || script?.declareAdditionalCost || script?.additionalCost
    ? intents.map((intent) => ({ ...intent, deferPlayPresentation: true as const }))
    : intents;
}

function playIntentsForCard(
  state: GameStateInternal,
  runtime: EngineRuntime,
  player: PlayerState,
  card: CardInstance,
  from: "hand" | "arsenal" | PlayableZone,
  includeUnaffordable = false,
): GameIntent[] {
  if (playOriginRestricted(player, from)) return [];
  if (card.faceDown && from !== "arsenal") return [];
  if (isFrozen(state, card)) return [];
  const data = instanceDataOf(state, card);
  if (!hasType(data, "action") && !hasType(data, "instant")) return [];
  if (player.actionPoints < 1 && !canPlayAsInstant(state, runtime, player.seat, card, undefined, from)) return [];
  if (attackActionPlayRestricted(state, runtime, player, card)) return [];
  if (nonAttackActionCardLimitReached(state, player, card)) return [];
  if (cardPlayRestrictedByModifier(state, player.seat, card)) return [];
  // CR 8.2.6a: arrows only from the arsenal, and only while controlling a bow
  if (isArrowData(data) && (from !== "arsenal" || !controlsBow(state, player))) return [];
  const script = scriptOf(state, card.cardId, card);
  if (
    script?.canPlay &&
    !script.canPlay(runtime.makeCtx(state, player.seat, card, undefined, from === "arsenal"))
  ) return [];
  // mirror playCard's effective cost so the offered pitches match what
  // applyIntent will accept (extra cost from Debilitate, reduction from
  // Heartened Cross Strap, ...); Meld "both" doubles the base cost first
  const isAttackAction = hasType(data, "action") && (data.subtypes ?? []).includes("attack");
  const withPlayMethods = (intents: GameIntent[]): GameIntent[] => {
    const presented = withPreStackPresentation(script, intents);
    if (hasType(data, "instant")) return presented;
    if (!canPlayAsInstant(state, runtime, player.seat, card, undefined, from)) return presented;
    const instantIntents = presented.flatMap((intent): GameIntent[] => {
      if (
        intent.kind !== "play-card" &&
        intent.kind !== "play-from-arsenal" &&
        intent.kind !== "play-from-zone"
      ) return [];
      return [{ ...intent, asInstant: true }];
    });
    if (
      from !== "hand"
      && from !== "arsenal"
      && playFromZoneRequiresInstant(state, runtime, card, from, player.seat)
    ) return instantIntents;
    return player.actionPoints > 0 ? [...presented, ...instantIntents] : instantIntents;
  };
  const deferVariablePayment = (intents: GameIntent[]): GameIntent[] => {
    if (!script?.variablePlayCost) return intents;
    const first = intents[0];
    if (!first || (
      first.kind !== "play-card" &&
      first.kind !== "play-from-arsenal" &&
      first.kind !== "play-from-zone"
    )) return [];
    return [{ ...first, pitchInstanceIds: [], pitchRequired: undefined }];
  };
  const extraCost = isAttackAction ? firstAttackExtraCost(state, player) : 0;
  const reduction =
    (isAttackAction ? Number(player.flags.nextActionCostReduction || 0) : 0) +
    (isAttackAction && cardTypesOf(state, card).includes("guardian")
      ? Number(player.flags.nextGuardianAttackCostReduction || 0)
      : 0);
  const instantActionSides = new Set<MeldSide>((script?.meld ? ["left", "right", "both"] as MeldSide[] : [])
    .filter((side) =>
      meldSideHasType(state, card, side, "action") &&
      canPlayAsInstant(state, runtime, player.seat, card, undefined, from, side)));
  const sides: MeldSide[] = (script?.meld ? ["left", "right", "both"] as MeldSide[] : [])
    .filter((side) =>
      player.actionPoints > 0 || !meldSideHasType(state, card, side, "action") || instantActionSides.has(side));
  const alternativeCosts = alternativePlayCostOptions(state, player, card);
  const cardTargets: Array<number | undefined> = script?.playTargetOptions
    ? playTargetOptions(state, runtime, player.seat, card, undefined, from === "arsenal")
    : [undefined];
  const targets = isAttackAction ? attackTargets(state, runtime, player) : [undefined];
  if (cardTargets.length === 0) return [];
  if (sides.length === 0) {
    const intents: GameIntent[] = [];
    const boosts = boostChoices(state, player, card);
    for (const targetAllyId of targets) for (const targetCardInstanceId of cardTargets) {
      const effectiveCost = cardPlayCost(state, runtime, player.seat, card, undefined, {
        ...(script?.variablePlayCost ? { baseCostOverride: script.variablePlayCost.base +
          (script.variablePlayCost.minimum ?? 0) * (script.variablePlayCost.resourcesPerX ?? 1) } : {}),
        extraCost,
        reduction,
        perCardReduction: cardPlayReductionForSeat(card, player.seat),
        runeGate: from === "banish" && canRuneGate(state, card),
        targetCardInstanceId,
        targetAllyId,
      });
      for (const boostCount of boosts) {
        const pitched = playIntentsWithPitches(
          state,
          player,
          card,
          from,
          6,
          effectiveCost,
          undefined,
          boostCount > 0 ? true : undefined,
          boostCount > 0 ? boostCount : undefined,
          undefined,
          targetCardInstanceId,
          includeUnaffordable,
        );
        intents.push(...announceAttackTarget(boostCount > 0 ? pitched : deferVariablePayment(pitched), targetAllyId));
      }
      for (const alternativeCostCardInstanceIds of alternativeCosts) {
        const alternativeCost = cardPlayCost(state, runtime, player.seat, card, undefined, {
          extraCost,
          reduction,
          perCardReduction: cardPlayReductionForSeat(card, player.seat),
          alternativeCost: true,
          targetCardInstanceId,
          targetAllyId,
        });
        for (const boostCount of boosts) {
          intents.push(...announceAttackTarget(playIntentsWithPitches(
            state,
            player,
            card,
            from,
            6,
            alternativeCost,
            undefined,
            boostCount > 0 ? true : undefined,
            boostCount > 0 ? boostCount : undefined,
            alternativeCostCardInstanceIds,
            targetCardInstanceId,
            includeUnaffordable,
          ), targetAllyId));
        }
      }
    }
    return withPlayMethods(intents);
  }
  // Meld split cards: one set of intents per announced side
  const intents = sides.flatMap((side) => targets.flatMap((targetAllyId) => cardTargets.flatMap((targetCardInstanceId) => {
    const effectiveCost = cardPlayCost(state, runtime, player.seat, card, undefined, {
      meldSide: side,
      extraCost,
      reduction,
      perCardReduction: cardPlayReductionForSeat(card, player.seat),
      targetCardInstanceId,
      targetAllyId,
    });
    const sideIntents = announceAttackTarget(playIntentsWithPitches(
      state,
      player,
      card,
      from,
      6,
      effectiveCost,
      side,
      undefined,
      undefined,
      undefined,
      targetCardInstanceId,
      includeUnaffordable,
    ), targetAllyId);
    for (const alternativeCostCardInstanceIds of alternativeCosts) {
      const alternativeCost = cardPlayCost(state, runtime, player.seat, card, undefined, {
        meldSide: side,
        extraCost,
        reduction,
        perCardReduction: cardPlayReductionForSeat(card, player.seat),
        alternativeCost: true,
        targetCardInstanceId,
        targetAllyId,
      });
      sideIntents.push(...announceAttackTarget(playIntentsWithPitches(
        state,
        player,
        card,
        from,
        6,
        alternativeCost,
        side,
        undefined,
        undefined,
        alternativeCostCardInstanceIds,
        targetCardInstanceId,
        includeUnaffordable,
      ), targetAllyId));
    }
    return sideIntents;
  })));
  return withPreStackPresentation(script, intents).flatMap((intent): GameIntent[] => {
    const side = "meldSide" in intent ? intent.meldSide : undefined;
    if (!side || !instantActionSides.has(side)) return [intent];
    const instant = { ...intent, asInstant: true as const };
    const instantOnly = player.actionPoints < 1 || (
      from !== "hand" && from !== "arsenal" && playFromZoneRequiresInstant(state, runtime, card, from, player.seat)
    );
    return instantOnly ? [instant] : [intent, instant];
  });
}

/**
 * "Instant" (any priority window) and "Attack Reaction" (reaction step only)
 * abilities of permanents — equipment, board cards, the weapon slots (off-hand
 * equipment like Compass of Sunken Depths lives there), and the attacking
 * attack cards, which remain face up on the combat chain until it closes.
 */
function windowAbilityIntents(
  state: GameStateInternal,
  runtime: EngineRuntime,
  player: PlayerState,
  attackReactionWindow: boolean,
  includeUnaffordable = false,
): GameIntent[] {
  const link = currentLink(state);
  const intents: GameIntent[] = [];
  const isAttacker = !!link && link.attacker === player.seat;
  const windowKind = state.pendingDecision?.kind;
  const chainAttackers = state.chain
    .filter((candidate) =>
      candidate.attacker === player.seat &&
      candidate.attackCardType === "action" &&
      candidate.flags.attackGone !== true
    )
    .map((candidate) => candidate.attackingCard);
  const sources: CardInstance[] = [
    player.hero,
    ...(Object.values(player.equipment).filter((c): c is CardInstance => !!c)),
    ...player.weapons,
    ...player.board,
    ...chainAttackers,
    ...player.graveyard.filter((card) =>
      abilityList(scriptOf(state, card.cardId, card)).some((ability) => ability.fromGraveyard === true)
    ),
    ...player.banish.filter((card) =>
      abilityList(scriptOf(state, card.cardId, card)).some((ability) => ability.fromBanish === true)
    ),
    ...player.arsenal.filter((card) =>
      abilityList(scriptOf(state, card.cardId, card)).some((ability) => ability.fromArsenal === true)
    ),
  ];
  for (const card of sources) {
    if (activatedAbilitiesSuppressed(state, card)) continue;
    const fromGraveyard = player.graveyard.some((candidate) => candidate.instanceId === card.instanceId);
    const fromBanish = player.banish.some((candidate) => candidate.instanceId === card.instanceId);
    const fromArsenal = player.arsenal.some((candidate) => candidate.instanceId === card.instanceId);
    if (card.instanceId === player.hero.instanceId && heroAbilitiesDisabled(state, player.seat)) {
      continue;
    }
    const abilities = effectiveAbilityList(state, player.seat, card);
    for (let ai = 0; ai < abilities.length; ai++) {
      const ability = abilities[ai]!;
      if (ability.isAttack && player.flags[`cannotAttackInstance:${card.instanceId}`] === true) continue;
      if (ability.isAttack || ability.fromHand) continue;
      if ((ability.fromGraveyard === true) !== fromGraveyard) continue;
      if ((ability.fromBanish === true) !== fromBanish) continue;
      if ((ability.fromArsenal === true) !== fromArsenal) continue;
      if (isFrozen(state, card)) continue;
      // Cloaked: only flip-up cost abilities function while face-down
      if (card.faceDown && !ability.turnsFaceUp && !ability.usableWhileFaceDown) continue;
      if (ability.turnsFaceUp && !card.faceDown) continue;
      const timing = ability.timing ?? "action";
      if (timing === "action" && actionAbilityRestrictedByModifier(
        state,
        runtime,
        player.seat,
        card,
        ability.isAttack,
      )) continue;
      if (opposingInstantsProhibited(state, player.seat) && (timing === "instant" || abilitiesAsInstantForCard(state, player, card))) continue;
      if (timing === "action" && actionLimitReached(state, player)) continue;
      if (timing === "attack-reaction") {
        if (!attackReactionWindow || !isAttacker || windowKind !== "attack-reaction") continue;
      } else if (timing === "defense-reaction") {
        if (!attackReactionWindow || isAttacker || windowKind !== "defense-reaction") continue;
      } else if (timing !== "instant" && !abilitiesAsInstantForCard(state, player, card)) {
        continue;
      }
      if (!activatedAbilityAvailable(player, card.instanceId, ai, ability)) continue;
      if (ability.tap && card.tapped) continue;
      if (ability.tapHeroCost && player.hero.tapped) continue;
      if (ability.destroySubcardCost && (card.subcards?.length ?? 0) === 0) continue;
      if (
        ability.removeCounterCost &&
        (card.counters?.[ability.removeCounterCost.key] ?? 0) < ability.removeCounterCost.amount
      ) continue;
      if (
        ability.removeAttackCounterCost &&
        (!isAttacker || !link ||
          (link.attackingCard.counters?.[ability.removeAttackCounterCost.key] ?? 0) <
            ability.removeAttackCounterCost.amount)
      ) continue;
      if (ability.banishSoulCost && heroSoulCards(player).length < ability.banishSoulCost) continue;
      if (!includeUnaffordable && !canPayAbilityLifeCost(player, ability)) continue;
      if (!canPayActivatedEffectCardCosts(state, player, card, ability)) continue;
      if (ability.canActivate && !ability.canActivate(runtime.makeCtx(state, player.seat, card, link))) {
        continue;
      }
      if (!variableAbilityHasChoice(
        state, runtime, player, card, ability, includeUnaffordable, link,
      )) continue;
      const resourceCost = abilityResourceCost(state, runtime, player.seat, card, ability, link);
      const pitchRequired = pitchRequirement(player, resourceCost, ability.chiCost);
      const variableBaseCost = ability.variableCost
        ? abilityResourceCost(state, runtime, player.seat, card, { ...ability, cost: ability.variableCost.base }, link)
        : resourceCost;
      const pitchVariants = activatedAbilityPitchOptions(
        state,
        player,
        ability,
        variableBaseCost,
        [],
        includeUnaffordable,
      ).slice(0, 4);
      const cardTargets: Array<number | undefined> = ability.targetCardOptions
        ? activatedAbilityTargetOptions(state, runtime, player.seat, card, ability, link)
        : [undefined];
      for (const targetCardInstanceId of cardTargets) {
        for (const pitches of ability.variableCost ? pitchVariants.slice(0, 1).map(() => [] as number[]) : pitchVariants) {
          intents.push({
            kind: "activate-ability",
            sourceInstanceId: card.instanceId,
            pitchInstanceIds: pitches,
            pitchRequired: ability.variableCost ? undefined : pitchRequired,
            ...activationPresentationHint(ability),
            ...(ai > 0 ? { abilityIndex: ai } : {}),
            ...(targetCardInstanceId !== undefined ? { targetCardInstanceId } : {}),
          });
        }
        for (const alternativeCostCardInstanceIds of activatedEffectCardCostOptions(
          state,
          player,
          card,
          ability.alternativeEffectCardCosts ?? [],
        )) {
          const alternativeAbility = { ...ability, cost: 0 };
          const alternativeCost = abilityResourceCost(
            state, runtime,
            player.seat,
            card,
            alternativeAbility,
            link,
          );
          for (const pitches of activatedAbilityPitchOptions(
            state,
            player,
            ability,
            alternativeCost,
            alternativeCostCardInstanceIds,
            includeUnaffordable,
          ).slice(0, 4)) {
            intents.push({
              kind: "activate-ability",
              sourceInstanceId: card.instanceId,
              pitchInstanceIds: pitches,
              pitchRequired: pitchRequirement(player, alternativeCost, ability.chiCost),
              alternativeCostCardInstanceIds,
              ...activationPresentationHint(ability),
              ...(ai > 0 ? { abilityIndex: ai } : {}),
              ...(targetCardInstanceId !== undefined ? { targetCardInstanceId } : {}),
            });
          }
        }
      }
    }
  }
  // From-hand activated abilities: the card itself is discarded, while static
  // taxes such as Frostbite may still require pitches from other cards.
  for (const card of player.hand) {
    if (card.faceDown) continue;
    const abilities = effectiveAbilityList(state, player.seat, card);
    for (let ai = 0; ai < abilities.length; ai++) {
      const ability = abilities[ai]!;
      if (!ability.fromHand || ability.isAttack) continue;
      const timing = ability.timing ?? "action";
      const usableNow = timing === "instant"
        ? !opposingInstantsProhibited(state, player.seat)
        : timing === "attack-reaction" &&
          attackReactionWindow &&
          isAttacker &&
          windowKind === "attack-reaction";
      if (!usableNow) continue;
      if (!activatedAbilityAvailable(player, card.instanceId, ai, ability)) continue;
      if (ability.canActivate && !ability.canActivate(runtime.makeCtx(state, player.seat, card, link))) {
        continue;
      }
      if (!includeUnaffordable && !canPayAbilityLifeCost(player, ability)) continue;
      if (
        ability.discardCost &&
        discardCostOptions(state, player, ability)
          .filter((candidate) => candidate.instanceId !== card.instanceId).length < ability.discardCost.count
      ) continue;
      if (!canPayActivatedEffectCardCosts(state, player, card, ability)) continue;
      if (!variableAbilityHasChoice(
        state, runtime, player, card, ability, includeUnaffordable, link,
      )) continue;
      const resourceCost = abilityResourceCost(state, runtime, player.seat, card, ability, link);
      const cardTargets: Array<number | undefined> = ability.targetCardOptions
        ? activatedAbilityTargetOptions(state, runtime, player.seat, card, ability, link)
        : [undefined];
      for (const targetCardInstanceId of cardTargets) {
        for (const pitches of pitchOptions(
          state,
          player,
          resourceCost,
          [card.instanceId],
          0,
          includeUnaffordable,
        ).slice(0, 4)) {
          intents.push({
            kind: "activate-ability",
            sourceInstanceId: card.instanceId,
            pitchInstanceIds: pitches,
            pitchRequired: pitchRequirement(player, resourceCost),
            ...activationPresentationHint(ability),
            ...(ai > 0 ? { abilityIndex: ai } : {}),
            ...(targetCardInstanceId !== undefined ? { targetCardInstanceId } : {}),
          });
        }
      }
    }
  }
  return intents;
}

/** A defender remains on its chain link until the whole combat chain closes. */
function defendingCardAbilityIntents(
  state: GameStateInternal,
  player: PlayerState,
): GameIntent[] {
  const intents: GameIntent[] = [];
  if (opposingInstantsProhibited(state, player.seat)) return intents;
  for (const link of state.chain) {
    for (const card of link.defendingCards) {
      if (defendingSeatOf(link) !== player.seat || activatedAbilitiesSuppressed(state, card)) continue;
      const ability = scriptOf(state, card.cardId, card)?.defenseAbility;
      if (!ability || (ability.oncePerTurn && player.flags[`defAbility:${card.instanceId}`])) continue;
      if (ability.discard !== 1) continue;
      const subtype = ability.destroyOrDiscardSubtype?.toLowerCase();
      const candidates = subtype
        ? [
            ...player.hand.filter((candidate) => cardTypesOf(state, candidate).includes(subtype)),
            ...player.board.filter((candidate) => cardTypesOf(state, candidate).includes(subtype)),
          ]
        : player.hand;
      const cardCostSelection: CardCostSelection = {
        kind: "choose-card-cost",
        cardLabel: subtype === "ally" ? "allies" : subtype ? `${subtype}s` : "cards",
        minimum: ability.discard,
        maximum: ability.discard,
        modes: subtype
          ? [
              { kind: "destroy", maximum: ability.discard },
              { kind: "discard", maximum: ability.discard },
            ]
          : [{
              kind: ability.banishHandCard ? "banish" : "discard",
              maximum: ability.discard,
            }],
      };
      for (const candidate of candidates) {
        intents.push({
          kind: "activate-ability",
          sourceInstanceId: card.instanceId,
          // This established wire field carries the exact discard choice
          // for while-defending abilities. The presentation hint prevents
          // clients from projecting it as a resource pitch.
          pitchInstanceIds: [candidate.instanceId],
          deferActivationPresentation: true,
          cardCostSelection,
        });
      }
    }
  }
  return intents;
}

function reactionIntents(
  state: GameStateInternal,
  runtime: EngineRuntime,
  player: PlayerState,
  includeUnaffordable = false,
): GameIntent[] {
  if (
    opposingActionsProhibited(state, player.seat) ||
    defendingHeroCannotRespondBelowPower(state, runtime, player.seat)
  ) return [];
  const link = currentLink(state);
  if (!link) return [];
  const isAttacker = player.seat === link.attacker;
  const instantsProhibited = opposingInstantsProhibited(state, player.seat);
  // an attack targeting a non-hero object can't be answered with defense
  // reactions (CR 8.2.8d / 8.3.14a) — instants are still fine
  const wanted: CardType[] = isAttacker
    ? ["attack-reaction", "instant"]
    : link.targetAllyId !== undefined
      ? ["instant"]
      : ["defense-reaction", "instant"];
  // Dominate (8.3.4b): no defense reactions from hand once defended from hand
  const blockHandDefReacts =
    !isAttacker && attackHasDominate(state, runtime, link) && link.flags.defendedFromHand === true;
  const maxNonBlock = attackMaxNonBlockDefenders(state, link);
  const nonBlockDefenderLimitReached =
    !isAttacker &&
    maxNonBlock !== undefined &&
    attackNonBlockDefenderCount(state, link) >= maxNonBlock;
  // "defense reactions can't be played (from arsenal) this chain link"
  const drRestriction = defenseReactionRestriction(state, link);
  const zones: { arr: CardInstance[]; fromArsenal: boolean; fromZone?: PlayableZone }[] = [
    { arr: player.hand, fromArsenal: false },
    { arr: cardsPlayableFromArsenal(state, player.seat), fromArsenal: true },
    // cards an effect made playable from the banished zone (a trap banished
    // face-down with "you may play it" — the permission beats the face-down lock)
    { arr: cardsPlayableFromZone(state, runtime, player.seat, "banish"), fromArsenal: false, fromZone: "banish" },
    { arr: cardsPlayableFromZone(state, runtime, player.seat, "graveyard"), fromArsenal: false, fromZone: "graveyard" },
    { arr: cardsPlayableFromZone(state, runtime, player.seat, "deck"), fromArsenal: false, fromZone: "deck" },
  ];
  const intents: GameIntent[] = [];
  intents.push(...defendingCardAbilityIntents(state, player));
  for (const { arr, fromArsenal, fromZone } of zones) {
    for (const card of arr) {
      const data = instanceDataOf(state, card);
      const script = scriptOf(state, card.cardId, card);
      const asInstant = canPlayAsInstant(state, runtime, player.seat, card, link, fromZone ?? (fromArsenal ? "arsenal" : "hand"));
      if (instantsProhibited && (hasType(data, "instant") || asInstant)) continue;
      // Arsenal is a private zone, but its owner may play cards from it (CR
      // 3.3.4 / 5.1.1a). Face-down cards in other zones remain inert unless an
      // explicit permission makes them playable (such as a banished trap).
      if (card.faceDown && fromZone !== "banish" && !fromArsenal) continue;
      if (isFrozen(state, card)) continue;
      if (cardPlayRestrictedByModifier(state, player.seat, card)) continue;
      if (playOriginRestricted(player, fromZone ?? (fromArsenal ? "arsenal" : "hand"))) continue;
      if (!data.types.some((type) => wanted.includes(type))) {
        // an action playable "as though it were an instant" counts as an instant here
        if (!asInstant) continue;
      }
      const fromHand = !fromArsenal && !fromZone;
      if (blockHandDefReacts && fromHand && hasType(data, "defense-reaction")) continue;
      if (nonBlockDefenderLimitReached && hasType(data, "defense-reaction")) continue;
      if (hasType(data, "defense-reaction") && veilBlocksDefender(state, link, card)) continue;
      // "defense reactions can't be played to this chain link" / "...from arsenal"
      if (!isAttacker && hasType(data, "defense-reaction")) {
        if (
          drRestriction.all ||
          (fromArsenal && drRestriction.fromArsenal) ||
          (fromHand && drRestriction.fromHand)
        ) continue;
      }
      if (
        script?.canPlay &&
        !script.canPlay(runtime.makeCtx(state, player.seat, card, link, fromArsenal))
      ) continue;
      // scripted defend legality ("only defend an attack with 3 or less base
      // {p}") also gates playing a defense reaction onto the link
      if (!isAttacker && hasType(data, "defense-reaction")) {
        const canDefend = script?.canDefend;
        if (canDefend && !canDefend(runtime.makeCtx(state, player.seat, card, link))) continue;
        if (!attackAllowsDefender(state, runtime, link, card, fromHand)) continue;
      }
      const meldSides: Array<MeldSide | undefined> = script?.meld
        ? (["left", "right", "both"] as MeldSide[]).filter(
            (side) =>
              !meldSideHasType(state, card, side, "action") ||
              canPlayAsInstant(
                state,
                runtime,
                player.seat,
                card,
                link,
                fromZone ?? (fromArsenal ? "arsenal" : "hand"),
                side,
              ),
          )
        : [undefined];
      const alternativeCosts = alternativePlayCostOptions(state, player, card);
      const cardTargets: Array<number | undefined> = script?.playTargetOptions
        ? playTargetOptions(state, runtime, player.seat, card, link, fromArsenal)
        : [undefined];
      const allyTargets = isAttackActionData(data) ? attackTargets(state, runtime, player) : [undefined];
      const markInstantMethod = (candidates: GameIntent[]): GameIntent[] =>
        script?.meld
          ? markMeldActionSidesInstant(state, card, candidates)
          : markInstantPlayMethod(candidates, hasType(data, "action") && asInstant);
      const firstCardIntent = intents.length;
      const boosts = boostChoices(state, player, card);
      for (const meldSide of meldSides) {
        for (const targetAllyId of allyTargets) for (const targetCardInstanceId of cardTargets) for (const boostCount of boosts) {
          const regularIntents = announceAttackTarget(markInstantMethod(playIntentsWithPitches(
            state,
            player,
            card,
            fromZone ?? (fromArsenal ? "arsenal" : "hand"),
            4,
            cardPlayCost(state, runtime, player.seat, card, link, {
              ...(script?.variablePlayCost
                ? { baseCostOverride: script.variablePlayCost.base +
                    (script.variablePlayCost.minimum ?? 0) * (script.variablePlayCost.resourcesPerX ?? 1) }
                : {}),
              meldSide,
              targetCardInstanceId,
              targetAllyId,
            }),
            meldSide,
            boostCount > 0 ? true : undefined,
            boostCount > 0 ? boostCount : undefined,
            undefined,
            targetCardInstanceId,
            includeUnaffordable,
          )), targetAllyId);
          if (script?.variablePlayCost) {
            const first = regularIntents[0];
            if (first && (
              first.kind === "play-card" ||
              first.kind === "play-from-arsenal" ||
              first.kind === "play-from-zone"
            )) intents.push({ ...first, pitchInstanceIds: [], pitchRequired: undefined });
          } else {
            intents.push(...regularIntents);
          }
          for (const alternativeCostCardInstanceIds of alternativeCosts) {
            intents.push(...announceAttackTarget(markInstantMethod(playIntentsWithPitches(
              state,
              player,
              card,
              fromZone ?? (fromArsenal ? "arsenal" : "hand"),
              4,
              cardPlayCost(state, runtime, player.seat, card, link, {
                meldSide,
                alternativeCost: true,
                targetCardInstanceId,
                targetAllyId,
              }),
              meldSide,
              boostCount > 0 ? true : undefined,
              boostCount > 0 ? boostCount : undefined,
              alternativeCostCardInstanceIds,
              targetCardInstanceId,
              includeUnaffordable,
            )), targetAllyId));
          }
        }
      }
      intents.push(...withPreStackPresentation(script, intents.splice(firstCardIntent)));
    }
  }
  // "Attack Reaction" / "Instant" abilities of permanents (Breaking Scales,
  // Energy Potion, ...) and of the attacking card, usable in this window
  intents.push(...windowAbilityIntents(state, runtime, player, true, includeUnaffordable));
  return intents;
}

function defendIntents(state: GameStateInternal,
  runtime: EngineRuntime, seat: number): GameIntent[] {
  const link = currentLink(state);
  if (!link) return [];
  const defenders = legalDefenderCards(state, runtime, seat);
  const { hand, arsenal, equipment } = defenders;
  const nonEquipment = [...hand, ...arsenal];
  // Defense selection is declarative: the client stages an exact set and the
  // engine validates that incoming set in stageDefenders/assignDefenders.
  // Advertising every hand × equipment subset is both redundant and
  // exponential (an off-hand shield creates a fifth equipment candidate).
  // Only advertise confirmation for the exact staged set; with no selection,
  // this is the ordinary "no block" intent.
  const stagedIds = state.pendingDecision?.kind === "defend"
    ? (state.pendingDecision.staged ?? [])
    : [];
  const stagedNonEquipment = stagedIds.filter((id) => nonEquipment.some((card) => card.instanceId === id));
  const stagedEquipment = stagedIds.filter((id) => equipment.some((card) => card.instanceId === id));
  if (new Set(stagedIds).size !== stagedIds.length) return [];
  if (stagedNonEquipment.length + stagedEquipment.length !== stagedIds.length) return [];
  const requiredEquip = link.flags.mustDefendWithEquipment === true && equipment.length > 0;
  const requiredEquipCount = Math.min(
    equipment.length,
    Number(link.flags.mustDefendWithEquipmentCount ?? (requiredEquip ? 1 : 0)),
  );
  if (stagedEquipment.length < requiredEquipCount) return [];
  if (defenderSelectionError(state, runtime, link, defenders, stagedIds)) return [];

  // Optional "when this defends, you may pay" costs are paid only when that
  // triggered layer resolves. requestPayment/requestXPayment enumerate any
  // required pitch then, after opponents have had the chance to respond.
  return [{ kind: "defend", instanceIds: [...stagedIds] }];
}

function abilityIntents(
  state: GameStateInternal,
  runtime: EngineRuntime,
  player: PlayerState,
  includeUnaffordable = false,
): GameIntent[] {
  const intents: GameIntent[] = [];
  const controlledSources = controlledPermanents(state, player.seat);
  const chainAttackers = state.chain
    .filter((link) => link.attacker === player.seat &&
      link.attackCardType === "action" && link.flags.attackGone !== true)
    .map((link) => link.attackingCard);
  const chainAttackIds = new Set(chainAttackers.map((card) => card.instanceId));
  const controlledIds = new Set([...controlledSources, ...chainAttackers].map((card) => card.instanceId));
  const sources = [
    ...controlledSources,
    ...chainAttackers,
    ...state.players.filter((controller) => controller.seat !== player.seat)
      .flatMap((controller) => controller.board)
      .filter((card) => abilityList(scriptOf(state, card.cardId, card)).some((ability) =>
        ability.anyHeroAction === true && (ability.timing ?? "action") === "action"
      )),
    ...player.banish.filter((card) =>
      abilityList(scriptOf(state, card.cardId, card)).some((ability) => ability.fromBanish === true)
    ),
    ...player.graveyard.filter((card) =>
      abilityList(scriptOf(state, card.cardId, card)).some((ability) => ability.fromGraveyard === true)
    ),
  ];
  for (const card of sources) {
    if (activatedAbilitiesSuppressed(state, card)) continue;
    if (isFrozen(state, card)) continue;
    const script = scriptOf(state, card.cardId, card);
    const abilities = abilityList(script);
    const fromBanish = player.banish.some((candidate) => candidate.instanceId === card.instanceId);
    const fromGraveyard = player.graveyard.some((candidate) => candidate.instanceId === card.instanceId);
    for (let ai = 0; ai < abilities.length; ai++) {
      const ability = abilities[ai]!;
      if (!controlledIds.has(card.instanceId) && !fromBanish && !fromGraveyard &&
        (ability.anyHeroAction !== true || (ability.timing ?? "action") !== "action")) continue;
      if (ability.fromHand) continue;
      if (ability.isAttack && player.flags[`cannotAttackInstance:${card.instanceId}`] === true) continue;
      if (ability.isAttack && cardHasType(state, card, "weapon") && weaponAttacksProhibited(player)) continue;
      if ((ability.fromBanish === true) !== fromBanish) continue;
      if ((ability.fromGraveyard === true) !== fromGraveyard) continue;
      // Cloaked: while face-down, only abilities that turn the card face up
      // as part of their cost function (CR 8.3.36)
      if (card.faceDown && !ability.turnsFaceUp && !ability.usableWhileFaceDown) continue;
      if (ability.turnsFaceUp && !card.faceDown) continue;
      const timing = ability.timing ?? "action";
      const grantedInstantTiming = abilitiesAsInstantForCard(state, player, card);
      if (chainAttackIds.has(card.instanceId) && timing !== "instant" &&
          !grantedInstantTiming) continue;
      if (timing === "action" && actionAbilityRestrictedByModifier(
        state,
        runtime,
        player.seat,
        card,
        ability.isAttack,
      )) continue;
      if ((timing === "instant" || grantedInstantTiming) && opposingInstantsProhibited(state, player.seat)) continue;
      if (timing === "action" && actionLimitReached(state, player)) continue;
      if (timing === "attack-reaction" || timing === "defense-reaction") continue;
      if (!activatedAbilityAvailable(player, card.instanceId, ai, ability)) continue;
      if (ability.tap && card.tapped) continue;
      if (ability.tapHeroCost && player.hero.tapped) continue;
      if (ability.destroySubcardCost && (card.subcards?.length ?? 0) === 0) continue;
      if (
        ability.removeCounterCost &&
        (card.counters?.[ability.removeCounterCost.key] ?? 0) < ability.removeCounterCost.amount
      ) continue;
      if (timing === "action" && !grantedInstantTiming && player.actionPoints < 1) continue;
      if (ability.banishSoulCost && heroSoulCards(player).length < ability.banishSoulCost) continue;
      if (!includeUnaffordable && !canPayAbilityLifeCost(player, ability)) continue;
      if (!canPayActivatedEffectCardCosts(state, player, card, ability)) continue;
      if (ability.canActivate && !ability.canActivate(runtime.makeCtx(state, player.seat, card))) continue;
      // mirror activateAbility's effective cost so the offered pitches match
      // what applyIntent will accept (modifyAttackActivationCost / modifyCost
      // discounts)
      const targets = ability.isAttack ? attackTargets(state, runtime, player) : [undefined];
      const cardTargets: Array<number | undefined> = ability.targetCardOptions
        ? activatedAbilityTargetOptions(state, runtime, player.seat, card, ability)
        : [undefined];
      for (const targetAllyId of targets) for (const targetCardInstanceId of cardTargets) {
        if (!variableAbilityHasChoice(
          state, runtime, player, card, ability, includeUnaffordable, undefined, targetAllyId,
        )) continue;
        const resourceCost = ability.isAttack
          ? attackActivationCost(
              state,
              runtime,
              player,
              card,
              ability.variableCost?.base ?? ability.cost,
              targetAllyId,
              ability.modifyCost,
            )
          : abilityResourceCost(state, runtime, player.seat, card, ability.variableCost
              ? { ...ability, cost: ability.variableCost.base }
              : ability);
        const variants = activatedAbilityPitchOptions(
          state,
          player,
          ability,
          resourceCost,
          [],
          includeUnaffordable,
        )
          .slice(0, 4)
          .map(
            (pitches) =>
              ({
                kind: "activate-ability",
                sourceInstanceId: card.instanceId,
                pitchInstanceIds: ability.variableCost ? [] : pitches,
                pitchRequired: ability.variableCost ? undefined : pitchRequirement(player, resourceCost, ability.chiCost),
                ...activationPresentationHint(ability),
                ...(ai > 0 ? { abilityIndex: ai } : {}),
                ...(targetAllyId !== undefined ? { targetAllyId } : {}),
                ...(targetCardInstanceId !== undefined ? { targetCardInstanceId } : {}),
              }) as GameIntent,
          );
        intents.push(...(ability.variableCost ? variants.slice(0, 1) : variants));
        for (const alternativeCostCardInstanceIds of activatedEffectCardCostOptions(
          state,
          player,
          card,
          ability.alternativeEffectCardCosts ?? [],
        )) {
          const alternativeCost = ability.isAttack
            ? attackActivationCost(state, runtime, player, card, 0, targetAllyId, ability.modifyCost)
            : abilityResourceCost(state, runtime, player.seat, card, { ...ability, cost: 0 });
          for (const pitches of activatedAbilityPitchOptions(
            state,
            player,
            ability,
            alternativeCost,
            alternativeCostCardInstanceIds,
            includeUnaffordable,
          ).slice(0, 4)) {
            intents.push({
              kind: "activate-ability",
              sourceInstanceId: card.instanceId,
              pitchInstanceIds: pitches,
              pitchRequired: pitchRequirement(player, alternativeCost, ability.chiCost),
              alternativeCostCardInstanceIds,
              ...activationPresentationHint(ability),
              ...(ai > 0 ? { abilityIndex: ai } : {}),
              ...(targetAllyId !== undefined ? { targetAllyId } : {}),
              ...(targetCardInstanceId !== undefined ? { targetCardInstanceId } : {}),
            });
          }
        }
      }
    }
  }
  // From-hand instant abilities discard their own source; Frostbite-like
  // static taxes can still make them require another card to pitch.
  for (const card of player.hand) {
    if (card.faceDown) continue;
    const abilities = effectiveAbilityList(state, player.seat, card);
    for (let ai = 0; ai < abilities.length; ai++) {
      const ability = abilities[ai]!;
      if (!ability.fromHand || ability.isAttack || (ability.timing ?? "action") !== "instant") {
        continue;
      }
      if (!activatedAbilityAvailable(player, card.instanceId, ai, ability)) continue;
      if (ability.canActivate && !ability.canActivate(runtime.makeCtx(state, player.seat, card))) continue;
      if (!includeUnaffordable && !canPayAbilityLifeCost(player, ability)) continue;
      if (
        ability.discardCost &&
        discardCostOptions(state, player, ability)
          .filter((candidate) => candidate.instanceId !== card.instanceId).length < ability.discardCost.count
      ) continue;
      if (!canPayActivatedEffectCardCosts(state, player, card, ability)) continue;
      const resourceCost = abilityResourceCost(state, runtime, player.seat, card, ability);
      const cardTargets: Array<number | undefined> = ability.targetCardOptions
        ? activatedAbilityTargetOptions(state, runtime, player.seat, card, ability)
        : [undefined];
      for (const targetCardInstanceId of cardTargets) {
        for (const pitches of pitchOptions(
          state,
          player,
          resourceCost,
          [card.instanceId],
          0,
          includeUnaffordable,
        ).slice(0, 4)) {
          intents.push({
            kind: "activate-ability",
            sourceInstanceId: card.instanceId,
            pitchInstanceIds: pitches,
            pitchRequired: pitchRequirement(player, resourceCost),
            ...activationPresentationHint(ability),
            ...(ai > 0 ? { abilityIndex: ai } : {}),
            ...(targetCardInstanceId !== undefined ? { targetCardInstanceId } : {}),
          });
        }
      }
    }
  }
  // granted aura attacks: matching board auras attack as weapons, within
  // their attack limit, for 1 AP + the marker's {r} cost
  if (player.actionPoints >= 1 && !actionLimitReached(state, player)) {
    for (const card of player.board) {
      if (weaponAttacksProhibited(player)) continue;
      if (!isAuraAttacker(state, player, card)) continue;
      if (actionAbilityRestrictedByModifier(state, runtime, player.seat, card, true)) continue;
      const marker = grantsAuraAttackMarker(state, player, card)!;
      const abilityIndex = abilityList(scriptOf(state, card.cardId, card)).length;
      for (const targetAllyId of attackTargets(state, runtime, player)) {
        const cost = attackActivationCost(state, runtime, player, card, marker.cost, targetAllyId);
        const variants = pitchOptions(state, player, cost, [], 0, includeUnaffordable)
          .slice(0, 4)
          .map(
            (pitches) =>
              ({
                kind: "activate-ability",
                sourceInstanceId: card.instanceId,
                pitchInstanceIds: pitches,
                pitchRequired: pitchRequirement(player, cost),
                ...(abilityIndex > 0 ? { abilityIndex } : {}),
                ...(targetAllyId !== undefined ? { targetAllyId } : {}),
              }) as GameIntent,
          );
        intents.push(...variants);
      }
    }
  }
  return intents;
}

/** Shared structural enumeration. Candidate mode retains plays and abilities
 * whose only missing requirement is a complete ordinary pitch sequence. */
function enumerateIntents(
  state: GameStateInternal,
  runtime: EngineRuntime,
  seat: number,
  includeUnaffordable: boolean,
): GameIntent[] {
  if (state.phase === "game-over") return [];
  const pd = state.pendingDecision;
  const intents: GameIntent[] = [{ kind: "concede" }];
  if (state.drawOfferSeat === undefined) intents.push({ kind: "offer-draw" });
  else if (state.drawOfferSeat === seat) intents.push({ kind: "withdraw-draw" });
  else intents.push({ kind: "accept-draw" }, { kind: "decline-draw" });

  if (pd) {
    if (pd.player !== seat) return intents;
    const tokenSkip = currentTokenSkip(state, seat);
    if (tokenSkip) intents.unshift({ kind: TOKEN_SKIP_INTENTS[tokenSkip.kind] });
    switch (pd.kind) {
      case "defend": {
        const defenders = legalDefenderCards(state, runtime, seat);
        const { hand, arsenal, equipment } = defenders;
        const link = currentLink(state);
        const stagedIds = pd.staged ?? [];
        const stageable = [...hand, ...arsenal, ...equipment].filter(
          (card) =>
            !stagedIds.includes(card.instanceId) &&
            link !== undefined &&
            defenderSelectionError(
              state,
              runtime,
              link,
              defenders,
              [...stagedIds, card.instanceId],
            ) === undefined,
        );
        return [
          ...defendIntents(state, runtime, seat),
          // staging (uncommitted defender selection) is declarative: one
          // single-card intent per card that can legally join the current
          // staged set advertises the candidates
          ...stageable.map(
            (c): GameIntent => ({ kind: "stage-defenders", instanceIds: [c.instanceId] }),
          ),
          ...intents,
        ];
      }
      case "arsenal":
        return [
          ...(pd.options ?? []).map((o) => ({ kind: "choose", optionId: o }) as GameIntent),
          { kind: "pass" },
          ...intents,
        ];
      case "choose-target":
        if (
          pd.minimumSelections !== undefined &&
          pd.maximumSelections !== undefined
        ) {
          return [
            ...boundedChoiceIntents(
              state,
              pd.options ?? [],
              pd.minimumSelections,
              pd.maximumSelections,
              pd.distinctCardNames === true,
            ),
            ...intents,
          ];
        }
        return [
          ...(pd.options ?? []).map((o) => ({ kind: "choose", optionId: o }) as GameIntent),
          ...intents,
        ];
      case "order-triggers":
        return [
          { kind: "order-triggers", optionIds: [...(pd.options ?? [])] },
          ...intents,
        ];
      case "choose-name":
        // The client submits a validated free-form registered card name.
        return intents;
      case "optional-effect":
        return [
          ...(pd.options ?? []).map((o) => ({ kind: "choose", optionId: o }) as GameIntent),
          { kind: "pass" },
          ...intents,
        ];
      case "attack-reaction":
      case "defense-reaction": {
        const player = state.players[seat] as PlayerState;
        return filterOwnedCardActions(state, seat, [
          ...reactionIntents(state, runtime, player, includeUnaffordable),
          { kind: "pass" },
          ...intents,
        ]);
      }
      case "priority-window": {
        const intentsOut: GameIntent[] = [];
        const player = state.players[seat] as PlayerState;
        for (const { card, fromArsenal, fromZone } of windowInstantPlays(
          state, runtime,
          seat,
          includeUnaffordable,
        )) {
          const script = scriptOf(state, card.cardId, card);
          const markInstantMethod = (candidates: GameIntent[]): GameIntent[] =>
            script?.meld
              ? markMeldActionSidesInstant(state, card, candidates)
              : markInstantPlayMethod(
                  candidates,
                  hasType(instanceDataOf(state, card), "action"),
                );
          const meldSides: Array<MeldSide | undefined> = script?.meld
            ? (["left", "right", "both"] as MeldSide[]).filter(
                (side) =>
                  !meldSideHasType(state, card, side, "action") ||
                  canPlayAsInstant(
                    state,
                    runtime,
                    seat,
                    card,
                    currentLink(state),
                    fromZone ?? (fromArsenal ? "arsenal" : "hand"),
                    side,
                  ),
              )
            : [undefined];
          const alternativeCosts = alternativePlayCostOptions(state, player, card);
          const cardTargets: Array<number | undefined> = script?.playTargetOptions
            ? playTargetOptions(state, runtime, seat, card, currentLink(state), fromArsenal)
            : [undefined];
          const allyTargets = isAttackActionData(instanceDataOf(state, card))
            ? attackTargets(state, runtime, player)
            : [undefined];
          const boosts = boostChoices(state, player, card);
          for (const meldSide of meldSides) {
            for (const targetAllyId of allyTargets) for (const targetCardInstanceId of cardTargets) for (const boostCount of boosts) {
              const regularIntents = announceAttackTarget(markInstantMethod(playIntentsWithPitches(
                state,
                player,
                card,
                fromZone ?? (fromArsenal ? "arsenal" : "hand"),
                4,
                cardPlayCost(state, runtime, seat, card, currentLink(state), {
                  ...(script?.variablePlayCost
                    ? { baseCostOverride: script.variablePlayCost.base +
                        (script.variablePlayCost.minimum ?? 0) * (script.variablePlayCost.resourcesPerX ?? 1) }
                    : {}),
                  meldSide,
                  targetCardInstanceId,
                  targetAllyId,
                  perCardReduction: cardPlayReductionForSeat(card, seat),
                }),
                meldSide,
                boostCount > 0 ? true : undefined,
                boostCount > 0 ? boostCount : undefined,
                undefined,
                targetCardInstanceId,
                includeUnaffordable,
              )), targetAllyId);
              if (script?.variablePlayCost) {
                const first = regularIntents[0];
                if (first && (
                  first.kind === "play-card" ||
                  first.kind === "play-from-arsenal" ||
                  first.kind === "play-from-zone"
                )) intentsOut.push({ ...first, pitchInstanceIds: [], pitchRequired: undefined });
              } else {
                intentsOut.push(...regularIntents);
              }
              for (const alternativeCostCardInstanceIds of alternativeCosts) {
                intentsOut.push(...announceAttackTarget(markInstantMethod(playIntentsWithPitches(
                  state,
                  player,
                  card,
                  fromZone ?? (fromArsenal ? "arsenal" : "hand"),
                  4,
                  cardPlayCost(state, runtime, seat, card, currentLink(state), {
                    meldSide,
                    alternativeCost: true,
                    targetCardInstanceId,
                    targetAllyId,
                    perCardReduction: cardPlayReductionForSeat(card, seat),
                  }),
                  meldSide,
                  boostCount > 0 ? true : undefined,
                  boostCount > 0 ? boostCount : undefined,
                  alternativeCostCardInstanceIds,
                  targetCardInstanceId,
                  includeUnaffordable,
                )), targetAllyId));
              }
            }
          }
        }
        if (!opposingActionsProhibited(state, seat)) {
          intentsOut.push(...windowAbilityIntents(state, runtime, player, false, includeUnaffordable));
          intentsOut.push(...defendingCardAbilityIntents(state, player));
        }
        return filterOwnedCardActions(state, seat, [
          ...intentsOut,
          { kind: "pass" },
          ...intents,
        ]);
      }
    }
  }

  if (state.phase === "action" && seat === state.priorityPlayer && seat === state.activePlayer) {
    const player = state.players[seat] as PlayerState;
    for (const card of player.hand) {
      intents.push(...playIntentsForCard(state, runtime, player, card, "hand", includeUnaffordable));
    }
    for (const card of cardsPlayableFromArsenal(state, player.seat)) {
      intents.push(...playIntentsForCard(state, runtime, player, card, "arsenal", includeUnaffordable));
    }
    // cards an effect made playable from another zone this turn (Katsu's
    // search banishes face up with "you may play it this turn", ...)
    for (const zone of ["banish", "graveyard"] as const) {
      for (const card of cardsPlayableFromZone(state, runtime, player.seat, zone)) {
        intents.push(...playIntentsForCard(state, runtime, player, card, zone, includeUnaffordable));
      }
    }
    for (const top of cardsPlayableFromZone(state, runtime, player.seat, "deck")) {
      intents.push(...playIntentsForCard(state, runtime, player, top, "deck", includeUnaffordable));
    }
    intents.push(...abilityIntents(state, runtime, player, includeUnaffordable));
    intents.push(...defendingCardAbilityIntents(state, player));
    if (!currentLink(state)) intents.push({ kind: "pass" });
    // the chain is still open (links present, last resolved, no new attack
    // declared): the active player may close it manually
    if (!currentLink(state) && state.chain.length > 0) {
      intents.push({ kind: "close-chain" });
    }
  }
  return filterOwnedCardActions(state, seat, intents);
}

/** Enumerate legal intents for execution. applyIntent is the authoritative
 * validator and also accepts valid pitch/defend combinations not enumerated
 * here. Every returned intent applies unchanged. */
export function legalIntents(state: GameStateInternal,
  runtime: EngineRuntime, seat: number): GameIntent[] {
  return enumerateIntents(state, runtime, seat, false);
}

type PaidIntent = Extract<
  GameIntent,
  { kind: "play-card" | "play-from-arsenal" | "play-from-zone" | "activate-ability" }
>;

function isPaidIntent(intent: GameIntent): intent is PaidIntent {
  return intent.kind === "play-card" || intent.kind === "play-from-arsenal" ||
    intent.kind === "play-from-zone" || intent.kind === "activate-ability";
}

/** Structurally available plays and activations for UI discovery. These are
 * intentionally separate from legalIntents: an action can be presented when
 * ordinary resources are unaffordable, but a chi cost must be payable from
 * floating chi and eligible chi cards in hand. */
export function actionCandidates(state: GameStateInternal,
  runtime: EngineRuntime, seat: number): GameIntent[] {
  const candidates = new Map<string, PaidIntent>();
  for (const intent of enumerateIntents(state, runtime, seat, true)) {
    if (!isPaidIntent(intent)) continue;
    // Resource-pitch sequences are client-selected against pitchRequired, but
    // exact while-defending discards retain their authoritative card choice.
    const candidate: PaidIntent =
      intent.kind === "activate-ability" &&
      intent.deferActivationPresentation === true &&
      intent.pitchRequired === undefined &&
      intent.pitchInstanceIds.length > 0
        ? intent
        : { ...intent, pitchInstanceIds: [] };
    const key = JSON.stringify(candidate);
    if (!candidates.has(key)) candidates.set(key, candidate);
  }
  return [...candidates.values()];
}

/** Resources gained by activating a resource-only ability
 * (`ActivatedAbility.resourceSource`), or 0 for any other ability. */
function resourceSourceAmount(
  state: GameStateInternal,
  seat: number,
  intent: Extract<GameIntent, { kind: "activate-ability" }>,
): number {
  const found = findCardAnywhere(state, intent.sourceInstanceId);
  if (!found) return 0;
  const ability = effectiveAbilityList(state, seat, found.card)[intent.abilityIndex ?? 0];
  // A reaction-timed source is gone once its window closes, so skipping it forfeits the gain.
  if (ability?.timing === "attack-reaction" || ability?.timing === "defense-reaction") return 0;
  return ability?.resourceSource ?? 0;
}

/** `state` with `gained` extra resources for `seat`, as if the resource-only
 * activations of `spentSourceIds` had resolved. From-hand sources leave the
 * hand and can't be pitched. */
function withSpentResourceSources(
  state: GameStateInternal,
  seat: number,
  gained: number,
  spentSourceIds: ReadonlySet<number>,
): GameStateInternal {
  const player = state.players[seat] as PlayerState;
  const players = [...state.players] as GameStateInternal["players"];
  players[seat] = {
    ...player,
    resources: player.resources + gained,
    hand: player.hand.filter((card) => !spentSourceIds.has(card.instanceId)),
  };
  return { ...state, players };
}

/** Declared `defendCost`s of the seat's "when this defends" triggers on the
 * stack that its floating resources can't yet cover. */
function pendingDefendCosts(state: GameStateInternal, seat: number): number[] {
  const floating = (state.players[seat] as PlayerState).resources;
  return state.stack.flatMap((layer) => {
    const effect = layer.engineEffect;
    if (layer.seat !== seat || effect?.kind !== "on-defend-hook") return [];
    const cost = scriptOf(state, effect.source.cardId, effect.source)?.defendCost ?? 0;
    return cost > floating ? [cost] : [];
  });
}

/** Arcane Barrier costs floating resources can't yet cover, while an opposing
 * layer may deal arcane damage; only card layers can declare that, so ability
 * and trigger layers always count. */
function pendingArcaneBarrierCosts(state: GameStateInternal, runtime: EngineRuntime, seat: number): number[] {
  const threatened = state.stack.some((layer) =>
    layer.seat !== seat &&
    (!layer.card || scriptOf(state, layer.card.cardId, layer.card)?.arcaneDamageEffect === true)
  );
  if (!threatened) return [];
  const floating = (state.players[seat] as PlayerState).resources;
  return arcaneBarrierCosts(state, runtime, seat).filter((cost) => cost > floating);
}

/** True when the only intents in `legal` that `isPassive` doesn't excuse are
 * resource-only activations, and spending all of them still unlocks nothing
 * else. Such a window offers no real choice, so auto-pass may skip it. A card
 * affordable only through those resources does count: it makes the window
 * worth stopping for even though the plain legality check can't see it.
 * Spending runs to a fixed point because one source can enable another
 * (a from-hand source can empty the hand another source requires); each
 * source is counted once, so the loop ends. Activation costs other than
 * leaving the hand are ignored, which can only make the check stop more
 * often, never skip a usable window. Covering the `defendCost` of the seat's
 * pending "when this defends" trigger, or an Arcane Barrier cost against a
 * pending arcane layer, also counts as unlocking a play. */
export function onlyIdleResourceSources(
  state: GameStateInternal,
  runtime: EngineRuntime,
  seat: number,
  legal: readonly GameIntent[],
  isPassive: (intent: GameIntent) => boolean,
): boolean {
  const pendingCosts = [...pendingDefendCosts(state, seat), ...pendingArcaneBarrierCosts(state, runtime, seat)];
  const counted = new Set<string>();
  let funded = state;
  let intents = legal;
  for (;;) {
    let gained = 0;
    const spent = new Set<number>();
    for (const intent of intents) {
      if (isPassive(intent)) continue;
      if (intent.kind !== "activate-ability") return false;
      const amount = resourceSourceAmount(funded, seat, intent);
      if (amount <= 0) return false;
      // Pitch variants of one activation, and a permanent source that is
      // still legal after an earlier round, add nothing new.
      const key = `${intent.sourceInstanceId}:${intent.abilityIndex ?? 0}`;
      if (counted.has(key)) continue;
      counted.add(key);
      gained += amount;
      spent.add(intent.sourceInstanceId);
    }
    if (gained === 0) return true;
    funded = withSpentResourceSources(funded, seat, gained, spent);
    const floating = (funded.players[seat] as PlayerState).resources;
    if (pendingCosts.some((cost) => cost <= floating)) return false;
    intents = legalIntents(funded, runtime, seat);
  }
}
