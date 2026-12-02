import type { CardData, CardView } from "@fyendal/shared";
import { hasType } from "@fyendal/shared";
import { DEFAULT_DRAW_VALUE, hasStaticGoAgain } from "./card-ev.js";
import {
  abilitySource,
  cardTraits,
  combineEffects,
  solverCard,
  type HeroSolverRules,
  type ModelContext,
  type SolverCardPatch,
} from "./card-model.js";
import { unseenCounts } from "./deck-knowledge.js";
import {
  allyAccessValue,
  allyAttackCost,
  allyOffense,
  enteringAllyValue,
  goldTokens,
  hasWateryGrave,
  isAllyCard,
  isWateryAlly,
  killCost,
  replayableAllies,
  TURN_DEFERRAL,
} from "./gravy-allies.js";
import {
  MAX_SOLVER_SOURCES,
  type PendingEffect,
  type SolverCard,
  type SolverEffect,
  type SolverView,
} from "./hand-solver.js";
import {
  alliesOf,
  allyLethalThreshold,
  CHUM_KEY,
  functionalKey,
  SAWBONES_KEY,
  shouldPreserveOpeningHand,
  type BotPolicyInput,
} from "./policy.js";

const named = (data: CardData | undefined): string => data?.name.trim().toLowerCase() ?? "";

/** A Gold token kept for a later loot or pitch: about half a card. */
const GOLD_VALUE = DEFAULT_DRAW_VALUE / 2;
/** Tie-break: tapping the Hook pays only when a Pirate attack follows. */
const HOOK_IDLE_COST = 0.05;
/** On hit, Loot the Hold strips a card from the opponent's hand. */
const LOOT_THE_HOLD_DISCARD = 1.5;
/** Prismatic Leyline held for a block or a bigger turn; it is played only for more. */
const LEYLINE_KEEP = 2;
/** Value of the Mage Master Boots spent by their activation. */
const BOOTS_CONSUME = 0.5;
/** Graveyard allies modelled per solve; Gravy replays about one a turn. */
const GRAVEYARD_SOURCES = 2;
/** An ally the opponent would rather kill still threatens part of its attack. */
const DOOMED_ALLY_SHARE = 0.5;

/** Last turn that still counts as early for Call to the Grave. */
const EARLY_TURNS = 4;
const GOLDKISS_RUM_ID = "SEA245";

const MODELLED_EQUIPMENT = new Set(["mage master boots", "dead threads", "gold-baited hook"]);

/** Attacks that also bin a card: on a held opening turn they are played only to bin an ally. */
const OUTLET_ATTACKS = new Set(["jittery bones", "golden tipple"]);

/** Ids for solver-only sources: an ally's attack after it enters, and the
 * ally Call to the Grave or a deck-top mill puts into the graveyard. */
const TUTOR_SOURCE_ID = -1;
const MILLED_SOURCE_ID = -3;
const ENTERING_ATTACK_OFFSET = -100_000;
function allyAttackSourceId(instanceId: number): number {
  return ENTERING_ATTACK_OFFSET - instanceId;
}
export function isEnteringAllyAttack(instanceId: number): boolean {
  return instanceId <= ENTERING_ATTACK_OFFSET;
}
/** An ally not in the graveyard yet; it cannot lead a line. */
export function isVirtualAllySource(instanceId: number): boolean {
  return instanceId === TUTOR_SOURCE_ID || instanceId === MILLED_SOURCE_ID;
}

const isAllyAttack = (card: SolverCard, view: SolverView): boolean =>
  card.zone === "ability" && card.kind === "attack" && view.hasTrait(card, "ally");
const isAllyPlay = (card: SolverCard): boolean =>
  card.zone !== "ability" && card.kind === "action" && card.traits.includes("ally");

type Setup = Omit<PendingEffect, "key" | "uses"> & { uses?: number };

/** Effects a resolved card leaves for later plays this turn, by card name. */
const SETUPS: Readonly<Record<string, readonly Setup[]>> = {
  "avast ye!": [{ grantsGoAgain: true, onHit: GOLD_VALUE, appliesTo: isAllyAttack }],
  "loot the hold": [{ onHit: LOOT_THE_HOLD_DISCARD + GOLD_VALUE, appliesTo: isAllyAttack }],
  "prismatic leyline": ([["red", 1], ["yellow", 2], ["blue", 3]] as const).map(([color, power]) => ({
    power,
    appliesTo: (target: SolverCard, view: SolverView) => target.kind === "attack" && view.hasTrait(target, color),
  })),
  "give no quarter": [{ uses: 2, costReduction: 3, scope: "card", appliesTo: isAllyPlay }],
  "cheating scoundrel": [{ power: 3, appliesTo: (target) => target.kind === "attack" && target.zone !== "ability" }],
  "gold-baited hook": [{
    onHit: GOLD_VALUE,
    appliesTo: (target, view) => target.kind === "attack" && view.hasTrait(target, "pirate"),
  }],
};

/** The ally Call to the Grave fetches. Early, the deck's two best: Chum when
 * this turn can pay for it, otherwise Sawbones. Later, whichever remaining
 * ally is worth most from the graveyard. */
export function callToTheGraveTarget(input: BotPolicyInput, deckCardIds?: readonly string[]): string | undefined {
  const remaining = deckCardIds ?? [...(unseenCounts(input, "own") ?? new Map<string, number>()).keys()];
  const allies = [...new Set(remaining)].filter((cardId) => isWateryAlly(input.cards[cardId]));
  if (allies.length === 0) return undefined;
  const byKey = (key: string) => allies.find((cardId) => functionalKey(input.cards[cardId]) === key);
  const chum = byKey(CHUM_KEY);
  const sawbones = byKey(SAWBONES_KEY);
  if (earlyGame(input)) {
    if (chum && canAffordChum(input, input.cards[chum]!.cost ?? 0)) return chum;
    if (sawbones) return sawbones;
    if (chum) return chum;
  }
  return allies.sort((left, right) =>
    allyAccessValue(input.cards[right]!, input) - allyAccessValue(input.cards[left]!, input)
  )[0];
}

/** The first few turns, or no ally standing and none replayable yet. */
export function earlyGame(input: BotPolicyInput): boolean {
  return input.view.turn <= EARLY_TURNS ||
    (alliesOf(input, input.seat).length === 0 && replayableAllies(input).length === 0);
}

/** Resources this turn can still raise for Chum (Give No Quarter takes three off). */
function canAffordChum(input: BotPolicyInput, printedCost: number): boolean {
  const me = input.view.players[input.seat]!;
  const giveNoQuarter = me.hand.some((card) => named(input.cards[card.cardId]) === "give no quarter") ||
    input.view.ongoing.some((effect) =>
      effect.seat === input.seat && named(input.cards[effect.cardId]) === "give no quarter"
    );
  const cost = Math.max(0, printedCost - (giveNoQuarter ? 3 : 0));
  // A Call to the Grave still in hand is the card being played, not a pitch.
  const call = me.hand.find((card) => named(input.cards[card.cardId]) === "call to the grave");
  const pitch = me.hand.reduce((total, card) =>
    card === call ? total : total + Number(input.cards[card.cardId]?.pitch ?? 0), 0);
  // The fetched ally itself readies Dead Threads.
  const deadThreads = Object.values(me.equipment).some((piece) =>
    piece && piece.tapped !== true && named(input.cards[piece.cardId]) === "dead threads"
  ) ? 1 : 0;
  return me.resources + pitch + deadThreads >= cost;
}

/** Milling this card off the deck top continues the turn: a Watery Grave card
 * gives the attack go again, Back Alley Breakline an action point. */
export function deckTopMillPays(data: CardData | undefined): boolean {
  return hasWateryGrave(data) || named(data) === "back alley breakline";
}

function compassEquipped(input: BotPolicyInput): boolean {
  return input.view.players[input.seat]!.weapons.some((weapon) =>
    named(input.cards[weapon.cardId]) === "compass of sunken depths"
  );
}

/** Share of the bot's unseen cards that pass `test`. */
function ownDeckShare(input: BotPolicyInput, test: (data: CardData) => boolean): number {
  const counts = unseenCounts(input, "own");
  if (!counts) return 0;
  let hits = 0;
  let total = 0;
  for (const [cardId, count] of counts) {
    total += count;
    if (input.cards[cardId] && test(input.cards[cardId]!)) hits += count;
  }
  return total > 0 ? hits / total : 0;
}

function averageOwnPitch(input: BotPolicyInput): number {
  const counts = unseenCounts(input, "own");
  if (!counts) return 2;
  let pitch = 0;
  let total = 0;
  for (const [cardId, count] of counts) {
    total += count;
    pitch += Number(input.cards[cardId]?.pitch ?? 0) * count;
  }
  return total > 0 ? pitch / total : 2;
}

/**
 * Hand-value rules for Gravy Bones. Allies are solver sources twice: the
 * card that enters the arena (worth its board value) and its attack, which
 * the entering card unlocks. Board allies attack as persistent sources;
 * face-up graveyard allies play once a blue card has reached the graveyard.
 * Discard outlets let a hand ally take the graveyard route for Compass's go again.
 */
export function gravySolverRules(input: BotPolicyInput): HeroSolverRules {
  const me = input.view.players[input.seat]!;
  const wateryIds = new Set(Object.keys(input.cards).filter((cardId) => hasWateryGrave(input.cards[cardId])));
  const compass = compassEquipped(input);
  const yellowShare = ownDeckShare(input, (data) => data.pitch === 2);
  const allyShare = ownDeckShare(input, (data) => isWateryAlly(data));
  const deckAllies = [...(unseenCounts(input, "own")?.keys() ?? [])]
    .filter((cardId) => isWateryAlly(input.cards[cardId]));
  const meanAllyAccess = deckAllies.length === 0 ? 0 :
    deckAllies.reduce((total, cardId) => total + allyAccessValue(input.cards[cardId]!, input), 0) / deckAllies.length;
  const rabblePower = averageOwnPitch(input);
  // Going first into a deck that blocks, Gravy only plays allies: plain and ally attacks wait.
  const holdAttacks = shouldPreserveOpeningHand(input);
  // Gold-Baited Hook survives the turn only if a Gold was created or stolen in it.
  const hookReady = Object.values(me.equipment).some((piece) =>
    piece && piece.tapped !== true && named(input.cards[piece.cardId]) === "gold-baited hook"
  );
  const makesGold: Record<string, number> = hookReady ? { goldMade: 1 } : {};
  const holds = (name: string) => [...me.hand, ...me.arsenal].some((card) => named(input.cards[card.cardId]) === name);
  // The ally Call to the Grave fetches stays replayable even when not played this turn.
  const callTarget = holds("call to the grave") ? callToTheGraveTarget(input) : undefined;
  const tutorStake = callTarget
    ? allyAccessValue(input.cards[callTarget]!, input) * TURN_DEFERRAL ** replayableAllies(input).length
    : 0;
  // The looked-at deck top, until a draw, mill or shuffle moves it.
  const top = input.knownDeckTop ? input.cards[input.knownDeckTop.cardId] : undefined;
  const topLive = (view: SolverView) => top !== undefined && view.flag("topGone") === 0;
  const spendTop: Record<string, number> = top ? { topGone: 1 } : {};
  const topAlly = isWateryAlly(top) ? top : undefined;
  const milledStake = topAlly
    ? allyAccessValue(topAlly, input) * TURN_DEFERRAL ** replayableAllies(input).length
    : 0;
  const millPays = (view: SolverView) => topLive(view) && deckTopMillPays(top);
  /** Chart the High Seas mills the looked-at top: a yellow makes Gold, an ally stays replayable. */
  const chartTopValue = (top?.pitch === 2 ? GOLD_VALUE : 0) + milledStake;
  // Discards come from hand only: an arsenal card feeds no outlet.
  const handHas = (view: SolverView, except: number | undefined, test: (card: SolverCard) => boolean) =>
    view.held.some((card) => card.zone === "hand" && card.instanceId !== except && test(card));
  const heldWatery = (view: SolverView, except?: number) =>
    handHas(view, except, (card) => wateryIds.has(card.cardId) && card.traits.includes("ally"));
  const binsAlly = (view: SolverView, except?: number): Record<string, number> =>
    heldWatery(view, except) ? { allyGrave: 1 } : {};
  const heldYellow = (view: SolverView, except: number) => handHas(view, except, (card) => card.pitch === 2);
  /** A loot or discard outlet: a fresh draw, free when it bins a Watery Grave ally. */
  const outletValue = (view: SolverView, except: number): number => heldWatery(view, except) ? DEFAULT_DRAW_VALUE : 0;
  const compassRoute = (view: SolverView) => compass && view.flag("compass") === 0 && view.flag("blueGrave") > 0;
  // Goldkiss Rum gives the next action go again, card or ability; Mage
  // Master Boots give it to the next non-attack action card.
  const rumReady = (view: SolverView) => view.flag("rum") > 0;
  const bootsReady = (view: SolverView) => view.flag("boots") > 0;
  const spendRum = (view: SolverView): Record<string, number> => rumReady(view) ? { rum: 0 } : {};
  const spendBoth = (view: SolverView): Record<string, number> =>
    ({ ...spendRum(view), ...(bootsReady(view) ? { boots: 0 } : {}) });

  // Entered allies of one card wait under a shared count, so every attack
  // source for that card is interchangeable (the solver prunes twins).
  const readyFlag = (cardId: string) => `ready:${cardId}`;

  /** `entering`: an ally that must enter this turn before it can attack. */
  function allyAttack(card: CardView, data: CardData, instanceId: number, entering = false, share = 1): SolverCard {
    const power = (card.attack ?? data.attack ?? 0) * share;
    const ready = readyFlag(card.cardId);
    return abilitySource({
      instanceId,
      cardId: card.cardId,
      name: `${data.name} attack`,
      cost: allyAttackCost(data),
      kind: "attack",
      speed: undefined,
      power,
      traits: cardTraits(data, card),
      goAgainIn: rumReady,
      after: (view) => ({ flags: { ...spendRum(view), ...(entering ? { [ready]: view.flag(ready) - 1 } : {}) } }),
      ...(entering ? { canPlay: (view: SolverView) => view.flag(ready) > 0 } : {}),
    });
  }

  function allyPatch(data: CardData, card: CardView, fromGraveyard: boolean, consume: number): SolverCardPatch {
    const ready = readyFlag(card.cardId);
    const arsenal = me.arsenal.some((held) => held.instanceId === card.instanceId);
    const route = (view: SolverView) => fromGraveyard
      ? compassRoute(view)
      : !arsenal && compassRoute(view) && view.flag("discards") > 0;
    return {
      kind: "action",
      goAgain: false,
      goAgainIn: (view) => route(view) || rumReady(view) || bootsReady(view),
      ...(fromGraveyard ? { canPlay: (view: SolverView) => view.flag("blueGrave") > 0 } : {}),
      bonusIn: () => enteringAllyValue(data, input),
      consumeCost: consume,
      after: (view) => ({
        flags: {
          [ready]: view.flag(ready) + 1,
          alliesPlayed: view.flag("alliesPlayed") + 1,
          ...spendBoth(view),
          ...(route(view) ? { compass: 1, ...(fromGraveyard ? {} : { discards: view.flag("discards") - 1 }) } : {}),
        },
      }),
      // In arsenal an ally cannot be discarded for the graveyard route.
      uses: { alternative: allyAccessValue(data, input), handOnly: true },
    };
  }

  const setupsOf = (card: CardView, data: CardData): PendingEffect[] =>
    (SETUPS[named(data)] ?? []).map((effect, index) => ({
      key: `${card.cardId}#${card.instanceId}.${index}`, uses: 1, ...effect,
    }));

  return {
    name: "gravy",
    trackedTraits: [],
    startFlags(observed, nextTurn) {
      const view = observed.view;
      const self = view.players[observed.seat]!;
      const flags: Record<string, number> = {
        gold: goldTokens(observed).length,
        rumTokens: self.board.filter((token) => named(observed.cards[token.cardId]) === "goldkiss rum").length,
        pitchBlue: nextTurn ? 0 : self.pitch.filter((pitched) => observed.cards[pitched.cardId]?.pitch === 3).length,
      };
      if (!nextTurn) {
        const permitted = self.graveyard.some((card) => card.playableFromSourceCardId !== undefined);
        // A blue attack on the open chain reaches the graveyard when it closes.
        const blueOnChain = view.chain.some((link) =>
          link.attackingCard.owner === observed.seat && observed.cards[link.attackingCard.cardId]?.pitch === 3
        );
        if (permitted || blueOnChain) flags.blueGrave = 1;
        if (self.heroTapped) flags.heroTap = 1;
        if (view.turnFacts?.players[observed.seat]?.playedSubtypes.includes("ally")) {
          flags.compass = 1;
          flags.alliesPlayed = 1;
        }
        // The projection omits Gravy's own turn flags; clean action decisions carry the snapshot.
        const own = observed.state?.players[observed.seat]?.flags;
        if (own) {
          if (own.blueToGraveyard === true) flags.blueGrave = 1;
          flags.compass = own.compassGoAgain === true ? 1 : 0;
          if (own.nextActionGoAgain === true) flags.rum = 1;
          if (own.nextNonAttackActionCardGoAgain === true) flags.boots = 1;
          if (own["graveSubtype:ally"] === true) flags.allyGrave = 1;
          if (own["createdName:gold"] === true || own["stolenName:gold"] === true) flags.goldMade = 1;
        }
      }
      return flags;
    },
    startPending(observed, nextTurn) {
      // Setups already resolved this turn; Leyline leaves one effect per colour.
      if (nextTurn) return [];
      return observed.view.ongoing.flatMap((effect, index) => {
        const facts = effect.facts;
        if (effect.seat !== observed.seat || !(facts?.nextAttack || facts?.playCostReduction)) return [];
        const setup = SETUPS[named(observed.cards[effect.cardId])]?.find((candidate) =>
          candidate.power === undefined || candidate.power === facts.power
        );
        if (!setup) return [];
        const costUses = observed.state?.modifiers.find((modifier) =>
          modifier.seat === observed.seat && modifier.sourceCardId === effect.cardId &&
          modifier.remainingCostUses !== undefined
        )?.remainingCostUses;
        return [{ key: `ongoing.${index}.${effect.cardId}`, ...setup, uses: costUses ?? 1 }];
      });
    },
    card(data, card) {
      const patch: SolverCardPatch = {};
      const blue = data.pitch === 3;
      const afters: ((view: SolverView) => SolverEffect | undefined)[] = [];
      if (blue) {
        afters.push(() => ({ flags: { blueGrave: 1 } }));
        patch.onPitch = (view) => ({ flags: { pitchBlue: view.flag("pitchBlue") + 1 } });
      }
      if (isAllyCard(data)) return allyPatch(data, card, false, 0);
      if (holdAttacks && data.subtypes?.includes("attack")) {
        const millsAlly = named(data) === "jittery bones" && topAlly !== undefined;
        patch.canPlay = OUTLET_ATTACKS.has(named(data))
          ? (view) => heldWatery(view, card.instanceId) || (millsAlly && topLive(view))
          : () => false;
      }
      const setups = setupsOf(card, data);
      if (setups.length > 0) {
        patch.replaceAfter = true;
        afters.push(() => ({ pending: setups }));
      }
      switch (named(data)) {
        case "prismatic leyline":
          patch.consumeCost = LEYLINE_KEEP;
          break;
        case "conqueror of the high seas":
          patch.goAgainIn = (view) => view.flag("pitchBlue") >= 2;
          patch.powerIn = (view) => (card.attack ?? data.attack ?? 0) + (view.flag("pitchBlue") >= 2 ? 1 : 0);
          break;
        case "back alley breakline":
        case "fearless confrontation": {
          // Kept in hand for the deck-top action point or the instant; only a copy stuck in arsenal attacks.
          const prior = patch.canPlay;
          patch.uses = { handOnly: true, power: 0 };
          patch.power = card.attack ?? data.attack ?? 0;
          patch.canPlay = (view, self) => self.zone === "arsenal" && (prior?.(view, self) ?? true);
          break;
        }
        case "murderous rabble":
          patch.power = rabblePower;
          patch.uses = { power: rabblePower };
          if (top) patch.powerIn = (view) => topLive(view) ? Number(top.pitch ?? 0) : rabblePower;
          break;
        case "saltwater swell":
          if (top?.pitch === 3) {
            afters.push((view) => topLive(view)
              ? { resources: top.pitch, flags: { ...spendTop, pitchBlue: view.flag("pitchBlue") + 1 } }
              : undefined);
          }
          break;
        case "call to the grave":
          patch.bonusIn = () => tutorStake;
          afters.push(() => ({ flags: { tutor: 1, ...spendTop, ...(callTarget ? { allyGrave: 1 } : {}) } }));
          break;
        case "jittery bones":
          // A paying top is milled before a hand ally is discarded.
          patch.goAgainIn = (view) => millPays(view) || heldWatery(view, card.instanceId);
          if (topAlly) patch.bonusIn = (view) => millPays(view) ? milledStake : 0;
          afters.push((view): SolverEffect | undefined => {
            if (millPays(view)) return { flags: { ...spendTop, ...(topAlly ? { allyGrave: 1, milled: 1 } : {}) } };
            return heldWatery(view, card.instanceId)
              ? { flags: { discards: view.flag("discards") + 1, allyGrave: 1 } }
              : undefined;
          });
          break;
        case "portside exchange":
          patch.bonusIn = (view) =>
            outletValue(view, card.instanceId) + (heldYellow(view, card.instanceId) ? GOLD_VALUE : 0);
          afters.push((view) => ({
            flags: {
              discards: view.flag("discards") + 1, ...spendTop, ...binsAlly(view, card.instanceId),
              ...(heldYellow(view, card.instanceId) ? makesGold : {}),
            },
          }));
          break;
        case "golden tipple":
          patch.bonusIn = (view) =>
            heldYellow(view, card.instanceId) ? outletValue(view, card.instanceId) + GOLD_VALUE : 0;
          afters.push((view) => heldWatery(view, card.instanceId)
            ? { flags: { discards: view.flag("discards") + 1, allyGrave: 1 } }
            : undefined);
          if (top || hookReady) {
            afters.push((view) =>
              heldYellow(view, card.instanceId) ? { flags: { ...spendTop, ...makesGold } } : undefined
            );
          }
          break;
        case "chart the high seas": {
          // Two cards milled: yellows make Gold, allies stay replayable.
          const blind = yellowShare * GOLD_VALUE + allyShare * meanAllyAccess * TURN_DEFERRAL;
          patch.bonusIn = (view) => blind + (topLive(view) ? chartTopValue : blind);
          if (top) {
            afters.push((view) => ({
              flags: { ...spendTop, ...(topAlly && topLive(view) ? { allyGrave: 1, milled: 1 } : {}) },
            }));
          }
          break;
        }
        case "tip the barkeep":
          afters.push((view) => ({ flags: { rumTokens: view.flag("rumTokens") + 1 } }));
          break;
        case "loan shark":
          patch.bonusIn = () => 2 * GOLD_VALUE;
          if (hookReady) afters.push(() => ({ flags: makesGold }));
          break;
      }
      if (hasType(data, "action")) {
        const attack = data.subtypes?.includes("attack") === true;
        const printed = hasStaticGoAgain(data);
        const own = patch.goAgainIn;
        patch.goAgainIn = (view) => (own ? own(view) : printed) || rumReady(view) || (!attack && bootsReady(view));
        afters.push((view) => ({ flags: attack ? spendRum(view) : spendBoth(view) }));
      }
      if (afters.length > 0) {
        patch.after = (view) =>
          afters.reduce<SolverEffect | undefined>((merged, next) => combineEffects(merged, next(view)), undefined);
      }
      return patch;
    },
    equipment(data, card) {
      if (named(data) === "dead threads") {
        return {
          kind: "equipment",
          speed: "instant",
          cost: 0,
          goAgain: false,
          canPlay: (view) => card.tapped !== true && view.flag("allyGrave") > 0,
          after: () => ({ resources: 1 }),
        };
      }
      if (named(data) === "gold-baited hook") {
        return {
          kind: "equipment",
          speed: "action",
          cost: 0,
          goAgain: true,
          consumeCost: HOOK_IDLE_COST,
          canPlay: (view) => card.tapped !== true && view.flag("goldMade") > 0,
          after: () => ({ pending: setupsOf(card, data) }),
        };
      }
      if (named(data) !== "mage master boots") return undefined;
      return {
        kind: "equipment",
        speed: "action",
        cost: 1,
        goAgain: true,
        consumeCost: BOOTS_CONSUME,
        // Saved for a second ally: Compass already readies the first.
        canPlay: (view) => view.flag("alliesPlayed") >= 1,
        after: () => ({ flags: { boots: 1 } }),
      };
    },
    abilities(context: ModelContext, nextTurn: boolean) {
      const sources: SolverCard[] = [];
      const allies = alliesOf(input, input.seat);
      for (const ally of allies) {
        const data = input.cards[ally.cardId];
        if (!data) continue;
        if (nextTurn) {
          // The opponent kills an ally whose attacks would cost them more than the kill.
          const doomed = killCost(allyLethalThreshold(ally, input), input) < allyOffense(data) / (1 - TURN_DEFERRAL);
          sources.push(allyAttack(ally, data, ally.instanceId, false, doomed ? DOOMED_ALLY_SHARE : 1));
        } else if (ally.tapped !== true) {
          sources.push(allyAttack(ally, data, ally.instanceId));
        }
      }
      for (const card of [...me.hand, ...me.arsenal]) {
        const data = input.cards[card.cardId];
        if (isAllyCard(data)) sources.push(allyAttack(card, data!, allyAttackSourceId(card.instanceId), true));
      }
      if (!nextTurn) {
        replayableAllies(input).slice(0, GRAVEYARD_SOURCES).forEach((card, rank) => {
          const data = input.cards[card.cardId]!;
          const base = solverCard(card, "graveyard", context);
          if (!base) return;
          const consume = allyAccessValue(data, input) * TURN_DEFERRAL ** rank;
          const { uses: _uses, ...patch } = allyPatch(data, card, true, consume);
          sources.push({ ...base, ...patch } as SolverCard);
          sources.push(allyAttack(card, data, allyAttackSourceId(card.instanceId), true));
        });
        /** An ally this turn can still put into the graveyard, playable once `flag` is set. */
        const arriving = (instanceId: number, cardId: string, stake: number, flag: string) => {
          const data = input.cards[cardId]!;
          const ally: CardView = { instanceId, cardId, owner: input.seat };
          const base = solverCard(ally, "graveyard", context);
          if (!base) return;
          const { uses: _uses, ...patch } = allyPatch(data, ally, true, stake);
          sources.push({
            ...base,
            ...patch,
            canPlay: (view: SolverView) => view.flag(flag) > 0 && view.flag("blueGrave") > 0,
          } as SolverCard);
          sources.push(allyAttack(ally, data, allyAttackSourceId(instanceId), true));
        };
        if (callTarget) arriving(TUTOR_SOURCE_ID, callTarget, tutorStake, "tutor");
        if (topAlly && input.knownDeckTop && (holds("jittery bones") || holds("chart the high seas"))) {
          arriving(MILLED_SOURCE_ID, input.knownDeckTop.cardId, milledStake, "milled");
        }
      }
      const gold = goldTokens(input)[0];
      if (gold) {
        sources.push(abilitySource({
          instanceId: me.heroInstanceId,
          cardId: me.heroCardId,
          name: "Gravy Bones loot",
          cost: 0,
          speed: "instant",
          consumeCost: GOLD_VALUE,
          // A loot is spent only to bin a held ally.
          canPlay: (view) => view.flag("gold") > 0 && view.flag("heroTap") === 0 && heldWatery(view),
          bonusIn: () => DEFAULT_DRAW_VALUE,
          after: (view) => ({
            flags: {
              gold: view.flag("gold") - 1, heroTap: 1, discards: view.flag("discards") + 1, ...spendTop,
              ...binsAlly(view),
            },
          }),
        }));
        sources.push(abilitySource({
          instanceId: gold.instanceId,
          cardId: gold.cardId,
          name: "Gold",
          cost: 2,
          goAgain: true,
          consumeCost: GOLD_VALUE,
          // The hand refills at end of turn, so the draw pays only as a known pitch.
          canPlay: (view) => view.flag("gold") > 0 && topLive(view),
          after: (view) => ({
            resources: Number(top?.pitch ?? 0),
            flags: { gold: view.flag("gold") - 1, ...spendTop },
          }),
        }));
      }
      const rum = me.board.find((token) => named(input.cards[token.cardId]) === "goldkiss rum");
      const tip = holds("tip the barkeep");
      if (rum || tip) {
        sources.push(abilitySource({
          instanceId: rum?.instanceId ?? -2,
          cardId: rum?.cardId ?? GOLDKISS_RUM_ID,
          name: "Goldkiss Rum",
          cost: 0,
          speed: "instant",
          canPlay: (view) => view.flag("rumTokens") > 0 && view.flag("heroTap") === 0 && view.flag("rum") === 0,
          after: (view) => ({ flags: { rumTokens: view.flag("rumTokens") - 1, rum: 1, heroTap: 1 } }),
        }));
      }
      const equipment = Object.values(me.equipment).filter((piece) =>
        MODELLED_EQUIPMENT.has(named(input.cards[piece?.cardId ?? ""]))
      ).length;
      const fixed = me.hand.length + me.arsenal.length + me.weapons.length + equipment;
      const usable = holdAttacks ? sources.filter((source) => source.kind !== "attack") : sources;
      return usable.slice(0, Math.max(0, MAX_SOLVER_SOURCES - fixed));
    },
  };
}
