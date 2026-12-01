import type { CardView } from "@fyendal/shared";
import {
  arsenalValue,
  averageDrawValue,
  BLOCK_USE_RATE,
  heldValue,
  offenseValue,
  standaloneValue,
  TYPICAL_INCOMING,
} from "./card-ev.js";
import {
  buildHandSolver,
  cardUses,
  heldCardUses,
  modelContext,
  type HeroSolverRules,
  type ModelContext,
} from "./card-model.js";
import { unseenCounts } from "./deck-knowledge.js";
import type { HandSolver, SolverResult } from "./hand-solver.js";
import { immediateOnHitDamage } from "./on-hit.js";
import {
  currentLink,
  pendingDefenseReactionValue,
  reactionDefense,
  responseEvaluation,
  type BotPolicyInput,
  type ResponseEvaluation,
} from "./policy.js";
import { threatenedAttackDamage } from "./public-threat.js";

/**
 * The one place policies read hand value. Every number is a damage
 * equivalent (see card-ev.ts): damage threatened, a card held over a draw, a
 * card kept in arsenal. Hero policies supply only their solver rules.
 */
export type HeroRulesFactory = (input: BotPolicyInput) => HeroSolverRules;

interface CachedHand {
  readonly context: ModelContext;
  solver?: HandSolver;
  /** Average draw value by offense rate (rate 1 is `context.averageDraw`). */
  readonly averageDraws: Map<number, number>;
}

const CACHE_LIMIT = 16;
const cache = new Map<string, CachedHand>();

/** Everything the solver reads from the bot's own side of the board. Inputs
 * that differ only elsewhere (e.g. a projected resource count during the
 * opponent's turn, which the next-turn solve ignores) share one solver. */
function handKey(input: BotPolicyInput, factory: HeroRulesFactory): string {
  const me = input.view.players[input.seat];
  const opponent = input.view.players[1 - input.seat]!;
  const nextTurn = input.view.activePlayer !== input.seat;
  const ids = (cards: readonly CardView[]) => cards.map((card) =>
    `${card.instanceId}:${card.cardId}:${card.attack ?? ""}:${card.defense ?? ""}:${card.faceDown ? 1 : 0}` +
    `:${card.usedAbilityIndexes?.join(".") ?? ""}:${card.playableFromSourceCardId ?? ""}` +
    `:${card.frozen ? card.frozenUntilTurn ?? "x" : ""}`
  ).join(",");
  return JSON.stringify([
    factory.name, input.view.gameId, input.seat, input.view.turn, nextTurn, me.life, opponent.life,
    me.heroAbilitiesLost === true,
    input.view.turnFacts?.players[input.seat]?.actionLimit ?? null,
    opponent.arsenalCount, opponent.handCount,
    ids(me.hand), ids(me.arsenal), ids(me.weapons), ids(me.board), ids(me.banish), ids(me.graveyard),
    ids(Object.values(me.equipment).flatMap((card) => card ? [card] : [])),
    nextTurn
      ? []
      : [
        me.resources, me.actionPoints, ids(me.pitch), ids(me.soul),
        me.heroTapped === true, input.state?.players[input.seat]?.flags ?? null,
        input.view.turnFacts?.players[input.seat]?.actionsThisTurn ?? 0,
        ids(input.view.chain.map((link) => link.attackingCard)),
        input.view.chain.map((link) => `${link.attackValue}:${link.goAgain ? 1 : 0}:${link.resolved ? 1 : 0}`),
      ],
    nextTurn ? [] : input.view.ongoing.map((effect) => `${effect.seat}:${effect.cardId}:${effect.label}`),
    input.decklists?.own?.length ?? 0, input.decklists?.opponent?.length ?? 0, deckContentHash(input),
    input.knownDeckTop ? `${input.knownDeckTop.instanceId}:${input.knownDeckTop.cardId}` : "",
  ]);
}

/** FNV-1a over both decklists and the opponent's unseen cards: draw and
 * disruption estimates read them, and sandbox edits change them in place. */
function deckContentHash(input: BotPolicyInput): number {
  let hash = 2_166_136_261;
  const mix = (text: string) => {
    for (let index = 0; index < text.length; index++) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 16_777_619);
    }
    hash ^= 0x7c;
    hash = Math.imul(hash, 16_777_619);
  };
  for (const id of input.decklists?.own ?? []) mix(id);
  mix("");
  for (const id of input.decklists?.opponent ?? []) mix(id);
  mix("");
  for (const [id, count] of unseenCounts(input, "opponent") ?? []) mix(`${id}:${count}`);
  return hash >>> 0;
}

function cachedHand(input: BotPolicyInput, factory: HeroRulesFactory): CachedHand {
  const key = handKey(input, factory);
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const entry: CachedHand = { context: modelContext(input, factory(input)), averageDraws: new Map() };
  cache.set(key, entry);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  return entry;
}

/** Best line from the given hand/arsenal cards (weapons, equipment and hero
 * abilities are always available). On the bot's own turn this continues the
 * current action phase; otherwise it is the bot's next turn. */
export function solveHand(
  cards: readonly CardView[],
  input: BotPolicyInput,
  factory: HeroRulesFactory,
): SolverResult {
  const entry = cachedHand(input, factory);
  entry.solver ??= buildHandSolver(entry.context);
  return entry.solver.solve(new Set(cards.map((card) => card.instanceId)));
}

/** Damage-equivalent offense of a hand: damage plus on-hit and play value,
 * excluding leftover value. Planner horizons add leftovers separately. */
export function handDamage(
  cards: readonly CardView[],
  input: BotPolicyInput,
  factory: HeroRulesFactory,
): number {
  const result = solveHand(cards, input, factory);
  return result.damage + result.onHit - result.consumedValue;
}

/** Defense-cycle response: next turn's damage plus the value of whatever the
 * line leaves held or in arsenal, so a card kept for arsenal is not free to
 * block with. */
export function handResponse(
  cards: readonly CardView[],
  input: BotPolicyInput,
  factory: HeroRulesFactory,
): ResponseEvaluation {
  const result = solveHand(cards, input, factory);
  return responseEvaluation({
    damageThreatened: result.damage + result.onHit - result.consumedValue,
    futureHandValue: result.leftoverValue,
  });
}

function averageDrawAt(entry: CachedHand, offenseRate: number): number {
  if (offenseRate === 1) return entry.context.averageDraw;
  let value = entry.averageDraws.get(offenseRate);
  if (value === undefined) {
    const { input } = entry.context;
    value = averageDrawValue(input, (data) => cardUses(data, input), offenseRate, entry.context.futureHitChanceFor);
    entry.averageDraws.set(offenseRate, value);
  }
  return value;
}

/** Arsenal value of a card for the bot's next turn (damage equivalents). At
 * the end-of-turn arsenal decision the hand refills either way, so the best
 * card goes to arsenal unless none beats an empty slot (score 0).
 * `offenseRate` prices offense at the share expected to land (see
 * `offenseValue`). */
export function arsenalCardValue(
  card: CardView,
  input: BotPolicyInput,
  factory: HeroRulesFactory,
  offenseRate = 1,
): number {
  const { context } = cachedHand(input, factory);
  const uses = heldCardUses(card, context);
  return uses ? arsenalValue(uses, context.discount, context.futureHitChanceFor, offenseRate) : 0;
}

/** `arsenalCardValue` bound to one hero's rules, for arsenal choice scoring. */
export function arsenalValuer(factory: HeroRulesFactory): (card: CardView, input: BotPolicyInput) => number {
  return (card, input) => arsenalCardValue(card, input, factory);
}

/** Value of keeping a card in hand over the draw it displaces, with offense
 * (and the displaced draw) priced at `offenseRate`. */
export function heldCardValue(
  card: CardView,
  input: BotPolicyInput,
  factory: HeroRulesFactory,
  offenseRate = 1,
): number {
  const entry = cachedHand(input, factory);
  const uses = heldCardUses(card, entry.context);
  return uses
    ? heldValue(uses, averageDrawAt(entry, offenseRate), entry.context.futureHitChanceFor, offenseRate)
    : 0;
}

/** Offense a held or arsenal card threatens on a later turn, before the
 * opponent's response. */
export function heldCardOffense(card: CardView, input: BotPolicyInput, factory: HeroRulesFactory): number {
  const { context } = cachedHand(input, factory);
  const uses = heldCardUses(card, context);
  return uses ? offenseValue(uses, context.futureHitChanceFor) : 0;
}

/** Cost of spending a hand card now (pitching, blocking, discarding): its
 * best single use over the draw that replaces it. Unlike `heldCardValue` it
 * is not floored at zero, so below-average cards still rank against each
 * other. */
export function cardOpportunity(card: CardView, input: BotPolicyInput, factory: HeroRulesFactory): number {
  const { context } = cachedHand(input, factory);
  const uses = heldCardUses(card, context);
  return uses ? standaloneValue(uses, context.futureHitChanceFor) - context.averageDraw : 0;
}

/** `cardOpportunity` bound to one hero's rules. */
export function opportunityValuer(factory: HeroRulesFactory): (card: CardView, input: BotPolicyInput) => number {
  return (card, input) => cardOpportunity(card, input, factory);
}

/** Next turn's hand damage lost by spending these hand or arsenal cards now,
 * beside a card already gone from them. */
export function reserveDamageLost(
  input: BotPolicyInput,
  factory: HeroRulesFactory,
  spent: ReadonlySet<number>,
  gone?: number,
): number {
  const me = input.view.players[input.seat];
  const kept = [...me.hand, ...me.arsenal].filter((card) => card.instanceId !== gone);
  return handDamage(kept, input, factory) -
    handDamage(kept.filter((card) => !spent.has(card.instanceId)), input, factory);
}

/** Damage incoming on the current link, and whether the attack threatens lethal. */
export function defenseReactionThreat(input: BotPolicyInput): { incoming: number; lethal: boolean } {
  const link = currentLink(input);
  if (!link) return { incoming: 0, lethal: false };
  const pending = pendingDefenseReactionValue(input);
  const incoming = Math.max(0, link.damage - pending);
  const threatened = Math.max(incoming, threatenedAttackDamage(input) - pending);
  const landed = threatened > 0 ? threatened + immediateOnHitDamage(link.onHitEffects ?? []) : 0;
  return { incoming, lethal: landed >= input.view.players[input.seat].life };
}

/** Short of lethal, a defense reaction is saved for a later attack unless it
 * stops at least half of what it would stop against a typical one. */
export function defenseReactionStopsEnough(
  input: BotPolicyInput,
  defense: number,
  { incoming, lethal } = defenseReactionThreat(input),
): boolean {
  return lethal || Math.min(incoming, defense) * 2 >= Math.min(defense, TYPICAL_INCOMING);
}

/** Short of lethal, a defense reaction (with its pitch) must stop enough
 * (`defenseReactionStopsEnough`) and more damage than it takes from next
 * turn's hand. */
export function defenseReactionWorthSpending(
  card: CardView,
  input: BotPolicyInput,
  factory: HeroRulesFactory,
  pitched: Iterable<number>,
  defense = reactionDefense(card, input),
): boolean {
  const threat = defenseReactionThreat(input);
  if (threat.lethal) return true;
  if (!defenseReactionStopsEnough(input, defense, threat)) return false;
  return Math.min(threat.incoming, defense) > reserveDamageLost(input, factory, new Set([card.instanceId, ...pitched]));
}

/** Blocking value an equipment piece gives up when it is spent. */
export function equipmentValue(card: CardView, input: BotPolicyInput): number {
  const data = input.cards[card.cardId];
  return Math.max(0, card.defense ?? data?.defense ?? 0) * BLOCK_USE_RATE;
}

