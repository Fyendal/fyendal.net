import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { anyWindowAction, applyIntent, damageStepPriorityAttacker, legalIntents, projectStateFor, type GameState } from "@fyendal/engine";
import type { GameIntent } from "@fyendal/shared";
import { averageDrawValue } from "./card-ev.js";
import { cardUses } from "./card-model.js";
import {
  arsenalCardValue,
  equipmentValue,
  heldCardOffense,
  heldCardValue,
  type HeroRulesFactory,
} from "./hand-value.js";
import { defenderProfile, hitChance, hitChanceAgainst } from "./hit-model.js";
import { evaluateOnHit } from "./on-hit.js";
import {
  isOpeningTurn,
  ownCards,
  spendsOpeningArsenalReserve,
  strategicPitchIntents,
  type BotPolicyInput,
} from "./policy.js";
import { reserveLethalUpkeep } from "./upkeep.js";

export const DEFAULT_MAX_SEARCH_NODES = 64;
export const DEFAULT_MAX_SEARCH_TRANSITIONS = 512;
export const MAX_ROOT_CANDIDATES = 48;
export const BOT_OBSERVATION_KEY_LENGTH = 64;
/** Score points per damage equivalent. Every planner term uses this scale. */
export const POINTS_PER_DAMAGE = 100;
/** Unexplored damage at a search horizon is worth slightly less than damage
 * the rollout actually reached. */
export const HORIZON_DAMAGE_POINTS = 85;
export const MAX_BOT_CONTINUATION_STEPS = 32;
const DEFAULT_MAX_ACTION_DEPTH = 12;
const DEFAULT_MAX_FORCED_STEPS = 160;

/** Score at a search horizon. The unplayed hand is either played out this
 * turn or kept for later, never both, so it counts as the better of its held
 * value and its remaining damage, priced like reached damage (see
 * `horizonDamage`). */
export function horizonScore(
  input: BotPolicyInput,
  root: TurnPlannerRoot,
  score: number,
  futureScore: number,
  remainingDamage: number,
  committedDamage = 0,
): number {
  // An attack already on the chain is spent, not held, so it never trades against the future hand.
  const committed = horizonDamage(input, root, committedDamage);
  const held = horizonDamage(input, root, committedDamage + remainingDamage) - committed;
  return score - futureScore + committed * HORIZON_DAMAGE_POINTS +
    Math.max(futureScore, held * HORIZON_DAMAGE_POINTS);
}

export interface TurnEvaluation {
  score: number;
  complete: boolean;
}

/** Best line found from one explored root intent. */
export interface TurnPlanRootResult<Evaluation extends TurnEvaluation = TurnEvaluation> {
  intent: GameIntent;
  score: number;
  evaluation: Evaluation;
}

export interface TurnPlan<Evaluation extends TurnEvaluation = TurnEvaluation> {
  intent: GameIntent;
  /** Every root the search explored, in search order, with its best line's
   * score and end evaluation. */
  rootResults: readonly TurnPlanRootResult<Evaluation>[];
  line: readonly GameIntent[];
  checkpoints: readonly TurnPlanCheckpoint[];
  nodes: number;
  transitions: number;
  evaluation: Evaluation;
  candidateTrace: TurnPlannerCandidateTrace;
}

export interface TurnPlanCheckpoint {
  observationKey: string;
  intent: GameIntent;
}

export interface TurnPlannerCandidateTrace {
  decisions: number;
  generated: number;
  strategic: number;
  prepared: number;
  rootGenerated: number;
  rootStrategic: number;
  rootPrepared: number;
}

export interface TurnPlannerRoot {
  seat: 0 | 1;
  turn: number;
  life: number;
  opponentLife: number;
  opponentHandCount: number;
  opponentEquipmentDefense: number;
  threatenedAtRoot: number;
  /** Blocking value given up when each root equipment piece is spent. */
  equipmentValues: ReadonlyMap<number, number>;
  deckIds: ReadonlySet<number>;
  cards: BotPolicyInput["cards"];
  decklists: BotPolicyInput["decklists"];
  knownDeckTop?: BotPolicyInput["knownDeckTop"];
}

/** Damage-equivalent blocking value of root equipment spent by this line. */
export function spentEquipmentValue(input: BotPolicyInput, root: TurnPlannerRoot): number {
  const equipped = new Set(
    Object.values(input.view.players[root.seat].equipment).flatMap((card) => card ? [card.instanceId] : []),
  );
  let spent = 0;
  for (const [id, value] of root.equipmentValues) if (!equipped.has(id)) spent += value;
  return spent;
}

export interface OpponentResponseEvaluation {
  rawDamage: number;
  attackThreat: number;
  expectedPrevention: number;
  expectedDamage: number;
  hitRate: number;
}

/** Preserve observed conversion as the primary signal while charging a
 * meaningful expected-defense tax. This avoids treating uncertain hidden
 * blocks as guaranteed and keeps combo sequencing from collapsing into only
 * the first attack. */
export function responseWeightedDamage(response: OpponentResponseEvaluation): number {
  return response.rawDamage * 0.75 + response.expectedDamage * 0.25;
}

function threatenedThisTurn(input: BotPolicyInput, seat: 0 | 1): number {
  const turns = input.view.gameStats?.turns ?? [];
  for (let index = turns.length - 1; index >= 0; index--) {
    const turn = turns[index]!;
    if (turn.turn === input.view.turn && turn.activePlayer === input.view.activePlayer) {
      return turn.threatened[seat];
    }
  }
  return 0;
}

/** Public-information defense model for planning. Engine rollout intentionally
 * declines hidden hand blocks; this converts its goldfish result into a
 * weighted no-block / efficient-block / maximum-pressure expectation using
 * only public hand count, life, and face-up equipment defense. */
export function evaluateOpponentResponse(
  input: BotPolicyInput,
  root: TurnPlannerRoot,
): OpponentResponseEvaluation {
  const rawDamage = Math.max(0, root.opponentLife - input.view.players[1 - root.seat]!.life);
  const attackThreat = Math.min(
    rawDamage,
    Math.max(0, threatenedThisTurn(input, root.seat) - root.threatenedAtRoot),
  );
  return opponentResponseTo(root, root.opponentLife, rawDamage, attackThreat, root.turn === 1);
}

function opponentResponseTo(
  root: Pick<TurnPlannerRoot, "opponentHandCount" | "opponentEquipmentDefense">,
  opponentLife: number,
  rawDamage: number,
  attackThreat: number,
  firstTurn: boolean,
): OpponentResponseEvaluation {
  if (attackThreat === 0) {
    return {
      rawDamage,
      attackThreat: 0,
      expectedPrevention: 0,
      expectedDamage: rawDamage,
      hitRate: 1,
    };
  }

  const lethalPressure = rawDamage >= opponentLife;
  const lowLife = opponentLife <= 10;
  const reserveCards = lethalPressure || lowLife ? 0 : 1;
  const efficientCapacity = Math.max(0, root.opponentHandCount - reserveCards) * 3;
  const maximumCapacity = root.opponentHandCount * 3 + root.opponentEquipmentDefense;
  const efficientPrevention = Math.min(attackThreat, efficientCapacity);
  const maximumPrevention = Math.min(attackThreat, maximumCapacity);
  const efficientWeight = lethalPressure ? 0.3 : firstTurn ? 0.2 : 0.55;
  const maximumWeight = lethalPressure ? 0.6 : firstTurn ? 0.7 : 0.25;
  const expectedPrevention = efficientPrevention * efficientWeight +
    maximumPrevention * maximumWeight;
  const expectedAttackDamage = Math.max(0, attackThreat - expectedPrevention);
  const directDamage = rawDamage - attackThreat;
  return {
    rawDamage,
    attackThreat,
    expectedPrevention,
    expectedDamage: directDamage + expectedAttackDamage,
    hitRate: expectedAttackDamage / attackThreat,
  };
}

/** Damage equivalents of attack damage a horizon line has not dealt yet: its
 * margin on top of this turn's attacks under the same response weighting as
 * reached damage, so stopping a search early never outscores the rollout. */
export function horizonDamage(
  input: BotPolicyInput,
  root: TurnPlannerRoot,
  remainingDamage: number,
): number {
  if (remainingDamage <= 0) return 0;
  const reached = evaluateOpponentResponse(input, root);
  const extended = opponentResponseTo(
    root,
    root.opponentLife,
    reached.rawDamage + remainingDamage,
    reached.attackThreat + remainingDamage,
    root.turn === 1,
  );
  return responseWeightedDamage(extended) - responseWeightedDamage(reached);
}

/** Share of a later turn's attack threat the planner credits: the same
 * response weighting `responseWeightedDamage` applies to damage dealt this
 * turn, against the opponent's hand at the root (they refill before the bot's
 * next turn) and their life after this line. */
export function futureOffenseRate(
  input: BotPolicyInput,
  root: TurnPlannerRoot,
  attackThreat: number,
): number {
  if (attackThreat <= 0) return 1;
  const opponentLife = input.view.players[1 - root.seat]!.life;
  const response = opponentResponseTo(root, opponentLife, attackThreat, attackThreat, false);
  return responseWeightedDamage(response) / attackThreat;
}

/** Share of the bot's next-turn attack threat expected to land past blocks,
 * judged while defending: the opponent attacking now refills its hand first. */
export function nextTurnLandingRate(input: BotPolicyInput, attackThreat: number): number {
  if (attackThreat <= 0) return 1;
  const opponent = input.view.players[1 - input.seat]!;
  const defenders = {
    opponentHandCount: Math.max(opponent.handCount, input.cards[opponent.heroCardId]?.intellect ?? 4),
    opponentEquipmentDefense: Object.values(opponent.equipment)
      .flatMap((card) => card ? [card] : [])
      .reduce((total, card) => total + Math.max(0, card.defense ?? input.cards[card.cardId]?.defense ?? 0), 0),
  };
  return opponentResponseTo(defenders, opponent.life, attackThreat, attackThreat, false).hitRate;
}

export interface TurnFutureValue {
  /** Points: POINTS_PER_DAMAGE × (held value + arsenal value). */
  score: number;
  heldValue: number;
  arsenalValue: number;
  /** Hand cards still held after the arsenal choice (each displaces a draw). */
  cardsHeld: number;
  arsenalCardInstanceId?: number;
}

/**
 * Damage-equivalent value the turn carries forward: each card left in hand is
 * worth its margin over the draw it displaces, the arsenal card its arsenal
 * value, and with an empty arsenal the best leftover goes there when that
 * beats holding it. Evaluated without advancing cleanup or exposing a draw.
 * Held offense still has to get past the opponent's blocks, so it is priced
 * with the same response weighting as damage dealt this turn; otherwise
 * holding attacks and pumps always outscores spending them into a full hand.
 */
export function evaluateTurnFuture(
  input: BotPolicyInput,
  root: TurnPlannerRoot,
  rules: HeroRulesFactory,
): TurnFutureValue {
  const me = input.view.players[root.seat];
  // Inertia bottoms hand and arsenal at the start of the end phase, so nothing carries over.
  if (me.board.some((card) => input.cards[card.cardId]?.name.trim().toLowerCase() === "inertia")) {
    return { score: 0, heldValue: 0, arsenalValue: 0, cardsHeld: 0 };
  }
  const threat = [...me.hand, ...me.arsenal].reduce((total, card) =>
    total + heldCardOffense(card, input, rules), 0);
  const rate = futureOffenseRate(input, root, threat);
  const arsenalValue = me.arsenal.reduce((total, card) => total + arsenalCardValue(card, input, rules, rate), 0);
  let heldValue = 0;
  let bestGain = 0;
  let arsenalCardInstanceId: number | undefined;
  for (const card of me.hand) {
    const held = heldCardValue(card, input, rules, rate);
    heldValue += held;
    const gain = me.arsenal.length === 0 ? arsenalCardValue(card, input, rules, rate) - held : 0;
    if (gain > bestGain) {
      bestGain = gain;
      arsenalCardInstanceId = card.instanceId;
    }
  }
  return {
    score: (heldValue + arsenalValue + bestGain) * POINTS_PER_DAMAGE,
    heldValue,
    arsenalValue: arsenalValue + bestGain,
    cardsHeld: me.hand.length - (arsenalCardInstanceId !== undefined ? 1 : 0),
    ...(arsenalCardInstanceId !== undefined ? { arsenalCardInstanceId } : {}),
  };
}

export interface TurnPlannerConfig<Evaluation extends TurnEvaluation> {
  chooseForced(input: BotPolicyInput): GameIntent;
  evaluateEnd(
    state: GameState,
    input: BotPolicyInput,
    root: TurnPlannerRoot,
    complete: boolean,
  ): Evaluation;
  evaluateHorizon?(
    state: GameState,
    input: BotPolicyInput,
    root: TurnPlannerRoot,
  ): Evaluation;
  comparePitchOrder?(
    left: GameIntent,
    right: GameIntent,
    input: BotPolicyInput,
  ): number;
  /** Rank and optionally collapse projection-equivalent clean-action intents.
   * Returned intents must come from `candidates`; the engine simulation remains
   * authoritative for every retained line. */
  prepareCandidates?(
    candidates: readonly GameIntent[],
    input: BotPolicyInput,
    context: { root: TurnPlannerRoot; depth: number },
  ): readonly GameIntent[];
  /** Added to a line's score; `-Infinity` vetoes the intent so it is never searched. */
  scoreIntent?(intent: GameIntent, input: BotPolicyInput): number;
  /** Root ordering before the strict candidate cap. Higher values are searched
   * first; omitted policies use a generic public card/action priority. */
  rankCandidate?(intent: GameIntent, input: BotPolicyInput): number;
  /** Also order continuation candidates by `rankCandidate` (or
   * `scoreIntent`), so a small budget follows the policy's preferred lines. */
  rankContinuations?: boolean;
  maxSearchNodes?: number;
  /** Deterministic cap covering every simulated `applyIntent`, including
   * forced priority, reaction, defense, and resolution steps. */
  maxTransitions?: number;
  /** Emit exact visible-state/legal-intent checkpoints for a caller that can
   * safely reuse speculative continuation steps. Disabled by default because
   * serializing legal arrays is unnecessary for ordinary planning. */
  recordCheckpoints?: boolean;
  maxRootCandidates?: number;
  maxActionDepth?: number;
  maxForcedSteps?: number;
  /** Optional larger node slice for the highest-ranked root. */
  firstRootNodeBudget?: number;
  /** Optional larger slice for the highest-ranked root while retaining the
   * same total transition cap across every candidate. */
  firstRootTransitionBudget?: number;
}

interface SearchResult<Evaluation extends TurnEvaluation> {
  score: number;
  line: GameIntent[];
  checkpoints: TurnPlanCheckpoint[];
  evaluation: Evaluation;
  /** The line ends the game with the planning seat losing. */
  lost: boolean;
}

/** A losing line never beats a surviving one, whatever the policy scored it. */
function isBetterResult<Evaluation extends TurnEvaluation>(
  candidate: SearchResult<Evaluation>,
  best: SearchResult<Evaluation> | undefined,
): boolean {
  if (!best) return true;
  if (candidate.lost !== best.lost) return !candidate.lost;
  return candidate.score > best.score;
}

interface SearchContext<Evaluation extends TurnEvaluation> {
  root: TurnPlannerRoot;
  config: TurnPlannerConfig<Evaluation>;
  nodes: number;
  nodeLimit: number;
  transitions: number;
  transitionLimit: number;
  publicGameId: string;
  /** Average draw value, credited per set-aside draw as card-ev prices a drawn card. */
  drawnCardValue: number;
  memo: Map<string, SearchResult<Evaluation>>;
  candidateTrace: TurnPlannerCandidateTrace;
}

export function boundedRootCandidates<T>(
  candidates: readonly T[],
  maxSearchNodes = DEFAULT_MAX_SEARCH_NODES,
): T[] {
  return candidates.slice(0, Math.min(
    MAX_ROOT_CANDIDATES,
    Math.max(1, maxSearchNodes),
  ));
}

type AdvancedState =
  | { kind: "decision"; state: GameState }
  | { kind: "terminal"; state: GameState; complete: boolean };

function compactSimulationHistory(state: GameState): void {
  state.log.length = 0;
  if (state.gameStats.turns.length > 1) {
    state.gameStats.turns.splice(0, state.gameStats.turns.length - 1);
  }
}

/** Clone only rules-relevant state for speculative planning. Historical logs
 * and completed-turn statistics are presentation data; engine and bot policy
 * decisions use flags plus the latest turn-stat row. */
export function cloneStateForBotSimulation(state: GameState, publicGameId: string): GameState {
  const {
    cardsRef,
    scriptsRef,
    log: _log,
    gameStats,
    ...serializable
  } = state;
  const currentTurnStats = gameStats.turns.at(-1);
  const copy = JSON.parse(JSON.stringify({
    ...serializable,
    gameStats: { turns: currentTurnStats ? [currentTurnStats] : [] },
    log: [],
  })) as GameState;
  copy.cardsRef = cardsRef;
  copy.scriptsRef = scriptsRef;

  // The planner may use authoritative state for simulation but must not learn
  // either real deck order. Rank by public game id and stable card identity.
  const rank = (cardId: string, instanceId: number): number => {
    const text = `${publicGameId}|${cardId}|${instanceId}`;
    let hash = 2_166_136_261;
    for (let index = 0; index < text.length; index++) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 16_777_619);
    }
    return hash >>> 0;
  };
  for (const player of copy.players) {
    player.deck.sort((left, right) =>
      rank(left.cardId, left.instanceId) - rank(right.cardId, right.instanceId)
      || left.instanceId - right.instanceId
    );
  }
  return copy;
}

function applySimulationIntent(
  state: GameState,
  seat: number,
  intent: GameIntent,
): ReturnType<typeof applyIntent> {
  const applied = applyIntent(state, seat, intent);
  if (applied.ok) {
    compactSimulationHistory(applied.state);
    const adjustment = lineAdjustment.get(state);
    if (adjustment) lineAdjustment.set(applied.state, adjustment);
  }
  return applied;
}

function observation(state: GameState, root: TurnPlannerRoot, publicGameId: string): BotPolicyInput {
  const top = root.knownDeckTop;
  const stillTop = top !== undefined && state.players[root.seat].deck[0]?.instanceId === top.instanceId;
  return reserveLethalUpkeep({
    seat: root.seat,
    view: projectStateFor(state, root.seat, publicGameId),
    legal: legalIntents(state, root.seat),
    cards: root.cards,
    ...(root.decklists ? { decklists: root.decklists } : {}),
    ...(stillTop ? { knownDeckTop: top } : {}),
  });
}

/** Deterministic policy-relevant projection-and-legality fingerprint used for
 * speculative continuation validation. Presentation logs and completed-turn
 * statistics are deliberately excluded so growing histories cannot invalidate
 * an otherwise identical decision. */
export function botObservationKey(input: Pick<BotPolicyInput, "view" | "legal">): string {
  const {
    log: _log,
    logEntries: _logEntries,
    gameStats,
    ...policyVisible
  } = input.view;
  const currentTurnStats = gameStats?.turns.at(-1);
  const serialized = JSON.stringify({
    view: {
      ...policyVisible,
      ...(gameStats
        ? { gameStats: { turns: currentTurnStats ? [currentTurnStats] : [] } }
        : {}),
    },
    legal: input.legal,
  });
  return bytesToHex(sha256(utf8ToBytes(serialized)));
}

export function isBotObservationKey(value: unknown): value is string {
  return typeof value === "string" &&
    value.length === BOT_OBSERVATION_KEY_LENGTH &&
    /^[0-9a-f]+$/.test(value);
}

export function isCleanActionDecision(state: GameState, seat: 0 | 1): boolean {
  return state.phase !== "game-over" &&
    state.phase === "action" &&
    state.activePlayer === seat &&
    state.priorityPlayer === seat &&
    state.pendingDecision === null &&
    state.stack.length === 0;
}

function isEndTurnPassPending(state: GameState, seat: 0 | 1): boolean {
  return state.activePlayer === seat &&
    state.phase === "layer" &&
    state.stackResume === "end-action-phase" &&
    state.stackPasses === 1;
}

function opponentRolloutIntent(state: GameState): GameIntent | undefined {
  const actor = (state.pendingDecision?.player ?? state.priorityPlayer) as 0 | 1;
  const legal = legalIntents(state, actor).filter((intent) => intent.kind !== "concede" && !intent.kind.endsWith("-draw"));
  if (legal.length === 0) return undefined;
  if (state.pendingDecision?.kind === "defend") {
    const noBlock = legal.find((intent) => intent.kind === "defend" && intent.instanceIds.length === 0);
    if (noBlock) return noBlock;
  }
  // Ward destruction is mandatory. Resolve a legal public source in stable
  // option order so rollouts can reach damage and subsequent attacks instead
  // of treating the prevention choice as the end of the turn.
  if (state.pendingDecision?.chooseHook === "ward") {
    return legal.find((intent) => intent.kind === "choose");
  }
  const payNothing = legal.find((intent) => intent.kind === "choose" && intent.optionId === "pay 0");
  if (payNothing) return payNothing;
  const decline = legal.find((intent) => intent.kind === "choose" &&
    (intent.optionId === "no" || intent.optionId === "decline" || intent.optionId === "pass"));
  if (decline) return decline;
  const chooseMany = legal.find((intent) => intent.kind === "choose-many");
  if (chooseMany) return chooseMany;
  const pass = legal.find((intent) => intent.kind === "pass");
  if (pass) return pass;
  const close = legal.find((intent) => intent.kind === "close-chain");
  if (close) return close;
  const order = legal.find((intent) => intent.kind === "order-triggers");
  if (order) return order;
  const skip = legal.find((intent) => intent.kind === "skip-runechant" || intent.kind === "skip-seismic-surge");
  if (skip) return skip;
  // Other mandatory choices (e.g. Oaken Old's card order) resolve in stable option order.
  return legal.find((intent) => intent.kind === "choose");
}

/** Set aside cards a simulated draw put in hand: back to the deck bottom, so
 * no decision reads them, credited at the average draw. A search picks a
 * known card through its option and stays in hand. */
function setAsideDraws<Evaluation extends TurnEvaluation>(
  before: GameState,
  after: GameState,
  intent: GameIntent,
  context: SearchContext<Evaluation>,
): void {
  const { root } = context;
  const held = new Set(before.players[root.seat].hand.map((card) => card.instanceId));
  const player = after.players[root.seat];
  const drawn = player.hand.filter((card) =>
    root.deckIds.has(card.instanceId) && !held.has(card.instanceId) &&
    !(intent.kind === "choose" && intent.optionId === String(card.instanceId))
  );
  if (drawn.length === 0) return;
  const ids = new Set(drawn.map((card) => card.instanceId));
  player.hand = player.hand.filter((card) => !ids.has(card.instanceId));
  player.deck.push(...drawn);
  lineAdjustment.set(after, (lineAdjustment.get(after) ?? 0) + drawn.length * context.drawnCardValue);
}

/** Per line, damage equivalents added at scoring: set-aside draws, less the
 * on-hit payoffs a real opponent's blocks would deny. */
const lineAdjustment = new WeakMap<GameState, number>();

/** Hit chance below which the simulated opponent blocks with armor. */
const ARMOR_BLOCK_THRESHOLD = 0.5;

/** The rollout opponent blocks the bot's attack with its smallest covering armor
 * when the hit model expects it; otherwise the line is charged the denied on-hits. */
function rolloutDefense<Evaluation extends TurnEvaluation>(
  state: GameState,
  context: SearchContext<Evaluation>,
): GameState | undefined {
  const { root } = context;
  const opponent = 1 - root.seat;
  if (state.pendingDecision?.kind !== "defend" || state.pendingDecision.player !== opponent) return undefined;
  const input: BotPolicyInput = {
    seat: root.seat,
    view: projectStateFor(state, root.seat, context.publicGameId),
    legal: [],
    cards: root.cards,
    ...(root.decklists ? { decklists: root.decklists } : {}),
  };
  const link = input.view.chain.at(-1);
  if (!link || link.attackingCard.owner !== root.seat || link.defendingCards.length > 0) return undefined;
  const defender = input.view.players[opponent]!;
  const effects = link.onHitEffects ?? [];
  const onHit = evaluateOnHit({
    effects,
    attackerCanContinue: link.goAgain === true,
    attackerCanArsenal: input.view.players[root.seat].arsenal.length === 0,
    defenderHasHand: defender.handCount > 0,
    defenderHasArsenal: defender.arsenalCount > 0,
  }).value;
  const chance = hitChance(link.attackValue, onHit, defenderProfile(input));
  const armor = Object.values(defender.equipment)
    .flatMap((card) => card && (card.defense ?? 0) >= link.attackValue ? [card] : [])
    .sort((left, right) => (left.defense ?? 0) - (right.defense ?? 0))[0];
  if (armor && chance < ARMOR_BLOCK_THRESHOLD) {
    const staged = applySimulationIntent(state, opponent, { kind: "stage-defenders", instanceIds: [armor.instanceId] });
    const blocked = staged.ok
      ? applySimulationIntent(staged.state, opponent, { kind: "defend", instanceIds: [armor.instanceId] })
      : staged;
    if (blocked.ok) {
      context.transitions += 2;
      return blocked.state;
    }
  }
  const credited = effects.reduce((total, effect) =>
    total + (effect.impact?.damage ?? 0) + (effect.impact?.delayedDamage ?? 0) +
    (effect.impact?.drawCards ?? 0) * context.drawnCardValue, 0);
  // Every rollout state belongs to one line, so the risk rides on it into the next transition.
  if (credited > 0) lineAdjustment.set(state, (lineAdjustment.get(state) ?? 0) - (1 - chance) * credited);
  return undefined;
}

function advanceForced<Evaluation extends TurnEvaluation>(
  state: GameState,
  context: SearchContext<Evaluation>,
  entry: { before: GameState; intent: GameIntent },
): AdvancedState {
  let current = state;
  const { root, config } = context;
  setAsideDraws(entry.before, state, entry.intent, context);
  for (let step = 0; step < (config.maxForcedSteps ?? DEFAULT_MAX_FORCED_STEPS); step++) {
    if (current.phase === "game-over" || current.turn !== root.turn) {
      return { kind: "terminal", state: current, complete: true };
    }
    if (isEndTurnPassPending(current, root.seat)) {
      return { kind: "terminal", state: current, complete: true };
    }
    if (current.pendingDecision?.kind === "arsenal" && current.pendingDecision.player === root.seat) {
      return { kind: "terminal", state: current, complete: true };
    }
    if (isCleanActionDecision(current, root.seat)) return { kind: "decision", state: current };

    if (context.transitions >= context.transitionLimit) {
      return { kind: "terminal", state: current, complete: false };
    }
    const actor = (current.pendingDecision?.player ?? current.priorityPlayer) as 0 | 1;
    const defended = actor !== root.seat ? rolloutDefense(current, context) : undefined;
    if (defended) {
      current = defended;
      continue;
    }
    const intent = actor === root.seat
      ? config.chooseForced(observation(current, root, context.publicGameId))
      : opponentRolloutIntent(current);
    if (!intent) return { kind: "terminal", state: current, complete: false };
    // The Damage Step always offers priority so humans can pause on the
    // combat outcome. Passing through it when nobody has an instant-speed
    // action is free, so it does not shorten the search budget per attack.
    const emptyDamageStepPass = intent.kind === "pass" &&
      damageStepPriorityAttacker(current) !== null && !anyWindowAction(current);
    if (!emptyDamageStepPass) context.transitions++;
    const applied = applySimulationIntent(current, actor, intent);
    if (!applied.ok) return { kind: "terminal", state: current, complete: false };
    const before = current;
    current = applied.state;
    setAsideDraws(before, current, intent, context);
  }
  return { kind: "terminal", state: current, complete: false };
}

function stateKey(input: BotPolicyInput, depth: number): string {
  const { log: _log, ...policyVisible } = input.view;
  return JSON.stringify({ depth, view: policyVisible });
}

function genericCandidatePriority(intent: GameIntent, input: BotPolicyInput): number {
  if (intent.kind === "concede") return Number.NEGATIVE_INFINITY;
  if (intent.kind === "offer-draw" || intent.kind === "accept-draw" || intent.kind === "decline-draw" || intent.kind === "withdraw-draw") return Number.NEGATIVE_INFINITY;
  if (intent.kind === "pass") return -1_000;
  if (intent.kind === "close-chain") return -500;
  if (
    intent.kind === "choose" || intent.kind === "choose-many" ||
    intent.kind === "order-triggers" || intent.kind === "skip-runechant" ||
    intent.kind === "skip-seismic-surge"
  ) {
    return 0;
  }
  if (intent.kind === "defend" || intent.kind === "stage-defenders") return -100;
  const me = input.view.players[input.seat];
  const sourceId = intent.kind === "activate-ability" ? intent.sourceInstanceId : intent.instanceId;
  const card = [
    ...me.hand,
    ...me.arsenal,
    ...me.banish,
    ...me.graveyard,
    ...me.weapons,
    ...me.board,
    ...Object.values(me.equipment).flatMap((candidate) => candidate ? [candidate] : []),
  ].find((candidate) => candidate.instanceId === sourceId);
  const data = card ? input.cards[card.cardId] : undefined;
  const attack = Math.max(0, card?.attack ?? data?.attack ?? 0);
  const continues = data?.keywords?.some((keyword) => keyword.toLowerCase() === "go again") === true ||
    /\bgo again\b/i.test(data?.text ?? "");
  const pitchCount = "pitchInstanceIds" in intent ? intent.pitchInstanceIds.length : 0;
  return attack * 10 + (continues ? 20 : 0) - pitchCount;
}

function evaluateEnd<Evaluation extends TurnEvaluation>(
  state: GameState,
  context: SearchContext<Evaluation>,
  complete: boolean,
): Evaluation {
  // A line the budget cut short still holds its hand.
  if (!complete) return evaluateHorizon(state, context);
  const input = observation(state, context.root, context.publicGameId);
  return withLineAdjustment(state, context.config.evaluateEnd(state, input, context.root, true));
}

function withLineAdjustment<Evaluation extends TurnEvaluation>(state: GameState, evaluation: Evaluation): Evaluation {
  const adjustment = lineAdjustment.get(state) ?? 0;
  return adjustment !== 0 && state.winner === null
    ? { ...evaluation, score: evaluation.score + adjustment * POINTS_PER_DAMAGE }
    : evaluation;
}

function evaluateHorizon<Evaluation extends TurnEvaluation>(
  state: GameState,
  context: SearchContext<Evaluation>,
): Evaluation {
  const input = observation(state, context.root, context.publicGameId);
  return withLineAdjustment(state, context.config.evaluateHorizon
    ? context.config.evaluateHorizon(state, input, context.root)
    : context.config.evaluateEnd(state, input, context.root, false));
}

function keepOpeningArsenalReserve(candidates: GameIntent[], input: BotPolicyInput): GameIntent[] {
  const own = ownCards(input);
  const reserving = candidates.filter((intent) => !spendsOpeningArsenalReserve(intent, input, own));
  return reserving.length > 0 ? reserving : candidates;
}

function plannerCandidates<Evaluation extends TurnEvaluation>(
  input: BotPolicyInput,
  context: SearchContext<Evaluation>,
  depth: number,
): { selected: GameIntent[]; deferred: GameIntent[] } {
  // Bot tasks omit draw negotiation, but speculative observations regenerate
  // legal intents from the engine. Keep offer/withdraw loops out of every
  // search depth so they cannot consume the budget or become a continuation.
  const generated = input.legal.filter((intent) =>
    intent.kind !== "concede" && intent.kind !== "stage-defenders" &&
    !intent.kind.endsWith("-draw")
  );
  const pitched = strategicPitchIntents(
    generated,
    context.config.comparePitchOrder
      ? (left, right) => context.config.comparePitchOrder!(left, right, input)
      : undefined,
  );
  const strategic = isOpeningTurn(input) ? keepOpeningArsenalReserve(pitched, input) : pitched;
  const requested = context.config.prepareCandidates?.(
    strategic,
    input,
    { root: context.root, depth },
  ) ?? strategic;
  const legalCandidates = new Set(strategic);
  const prepared = [...new Set(requested)].filter((intent) => legalCandidates.has(intent));
  // A vetoed candidate explored first would spend the node's budget and leave
  // its -Infinity line as the node's best, sinking every line through it.
  const selectedBeforeRootLimit = (prepared.length > 0 ? prepared : strategic).filter((intent) =>
    context.config.scoreIntent?.(intent, input) !== Number.NEGATIVE_INFINITY
  );
  const rootLimit = Math.min(
    context.config.maxRootCandidates ?? MAX_ROOT_CANDIDATES,
    Math.max(1, context.config.maxSearchNodes ?? DEFAULT_MAX_SEARCH_NODES),
  );
  // Continuations are explored in legal order unless the policy asks for its
  // ranking there too, which lets a small budget follow its preferred lines.
  // A first-root budget slice belongs to the best-ranked root, even under the cap.
  const firstRootSlice = context.config.firstRootNodeBudget !== undefined ||
    context.config.firstRootTransitionBudget !== undefined;
  const ranked = depth === 0
    ? selectedBeforeRootLimit.length > rootLimit || (firstRootSlice && selectedBeforeRootLimit.length > 1)
    : context.config.rankContinuations === true && selectedBeforeRootLimit.length > 1;
  const ordered = ranked
    ? selectedBeforeRootLimit
      .map((intent, index) => ({
        intent,
        index,
        score: context.config.rankCandidate?.(intent, input) ??
          context.config.scoreIntent?.(intent, input) ??
          genericCandidatePriority(intent, input),
      }))
      .sort((left, right) => right.score - left.score || left.index - right.index)
      .map(({ intent }) => intent)
    : selectedBeforeRootLimit;
  const selected = depth === 0
    ? boundedRootCandidates(
      ordered,
      Math.min(
        context.config.maxSearchNodes ?? DEFAULT_MAX_SEARCH_NODES,
        context.config.maxRootCandidates ?? MAX_ROOT_CANDIDATES,
      ),
    )
    : ordered;
  context.candidateTrace.decisions++;
  context.candidateTrace.generated += generated.length;
  context.candidateTrace.strategic += strategic.length;
  context.candidateTrace.prepared += selected.length;
  if (depth === 0) {
    context.candidateTrace.rootGenerated = generated.length;
    context.candidateTrace.rootStrategic = strategic.length;
    context.candidateTrace.rootPrepared = selected.length;
  }
  return { selected, deferred: ordered.slice(selected.length) };
}

function endsTurn(intent: GameIntent): boolean {
  return intent.kind === "pass" || intent.kind === "close-chain" || intent.kind === "concede" ||
    intent.kind.endsWith("-draw");
}

/** The policy's top-ranked candidate, for greedy completion. */
function bestRanked<Evaluation extends TurnEvaluation>(
  candidates: readonly GameIntent[],
  input: BotPolicyInput,
  context: SearchContext<Evaluation>,
): GameIntent[] {
  let best: { intent: GameIntent; score: number } | undefined;
  for (const intent of candidates) {
    const score = context.config.rankCandidate?.(intent, input) ??
      context.config.scoreIntent?.(intent, input) ??
      genericCandidatePriority(intent, input);
    if (!best || score > best.score) best = { intent, score };
  }
  return best ? [best.intent] : [];
}

/** Scores the line that starts with `intent`, searching on from a clean decision. */
function lineResult<Evaluation extends TurnEvaluation>(
  advanced: AdvancedState,
  context: SearchContext<Evaluation>,
  intent: GameIntent,
  intentScore: number,
  observationKey: string | undefined,
  nextDepth: number,
): SearchResult<Evaluation> {
  const checkpoint = observationKey ? [{ observationKey, intent }] : [];
  if (advanced.kind === "decision") {
    const continuation = search(advanced.state, context, nextDepth);
    return {
      score: continuation.score + intentScore,
      line: [intent, ...continuation.line],
      checkpoints: [...checkpoint, ...continuation.checkpoints],
      evaluation: continuation.evaluation,
      lost: continuation.lost,
    };
  }
  const evaluation = evaluateEnd(advanced.state, context, advanced.complete);
  return {
    score: evaluation.score + intentScore,
    line: [intent],
    checkpoints: checkpoint,
    evaluation,
    lost: advanced.state.winner === 1 - context.root.seat,
  };
}

function search<Evaluation extends TurnEvaluation>(
  state: GameState,
  context: SearchContext<Evaluation>,
  depth: number,
): SearchResult<Evaluation> {
  const maxDepth = context.config.maxActionDepth ?? DEFAULT_MAX_ACTION_DEPTH;
  // Projection and legal-intent generation are among the planner's heavier
  // operations. Build the observation once and reuse it for both the memo key
  // and candidate preparation.
  const observed = observation(state, context.root, context.publicGameId);
  if (context.transitions >= context.transitionLimit || depth >= maxDepth) {
    // With nothing left but to end the turn, the line is finished, not a horizon.
    const evaluation = observed.legal.every(endsTurn)
      ? withLineAdjustment(state, context.config.evaluateEnd(state, observed, context.root, true))
      : evaluateHorizon(state, context);
    return { score: evaluation.score, line: [], checkpoints: [], evaluation, lost: false };
  }
  const key = `${stateKey(observed, depth)}|${lineAdjustment.get(state) ?? 0}`;
  const cached = context.memo.get(key);
  if (cached) return cached;
  const observedKey = context.config.recordCheckpoints
    ? botObservationKey(observed)
    : undefined;

  // Past the node budget a line finishes greedily, so it ends as a real turn
  // instead of an optimistic horizon estimate that can outscore finished lines.
  const greedy = context.nodes >= context.nodeLimit;
  const candidates = plannerCandidates(observed, context, depth).selected;
  let best: SearchResult<Evaluation> | undefined;
  for (const intent of greedy ? bestRanked(candidates, observed, context) : candidates) {
    if (context.transitions >= context.transitionLimit) break;
    if (!greedy) {
      if (context.nodes >= context.nodeLimit) break;
      context.nodes++;
    }
    context.transitions++;
    const applied = applySimulationIntent(state, context.root.seat, intent);
    if (!applied.ok) continue;
    const intentScore = context.config.scoreIntent?.(intent, observed) ?? 0;
    const advanced = advanceForced(applied.state, context, { before: state, intent });
    const result = lineResult(advanced, context, intent, intentScore, observedKey, depth + 1);
    if (isBetterResult(result, best)) best = result;
  }
  const result = best ?? (() => {
    const evaluation = evaluateHorizon(state, context);
    return { score: evaluation.score, line: [], checkpoints: [], evaluation, lost: false };
  })();
  context.memo.set(key, result);
  return result;
}

export function planTurn<Evaluation extends TurnEvaluation>(
  input: BotPolicyInput,
  config: TurnPlannerConfig<Evaluation>,
): TurnPlan<Evaluation> | undefined {
  if (!input.state || !isCleanActionDecision(input.state, input.seat)) return undefined;
  const simulation = cloneStateForBotSimulation(input.state, input.view.gameId);
  const me = input.view.players[input.seat];
  const deck = simulation.players[input.seat].deck;
  // The one deck position the bot has seen keeps its place.
  const knownIndex = deck.findIndex((card) => card.instanceId === input.knownDeckTop?.instanceId);
  if (knownIndex > 0) deck.unshift(...deck.splice(knownIndex, 1));
  const root: TurnPlannerRoot = {
    seat: input.seat,
    turn: simulation.turn,
    life: me.life,
    opponentLife: input.view.players[1 - input.seat]!.life,
    opponentHandCount: input.view.players[1 - input.seat]!.handCount,
    opponentEquipmentDefense: Object.values(input.view.players[1 - input.seat]!.equipment)
      .flatMap((card) => card ? [card] : [])
      .reduce((total, card) => total + Math.max(0, card.defense ?? input.cards[card.cardId]?.defense ?? 0), 0),
    threatenedAtRoot: threatenedThisTurn(input, input.seat),
    equipmentValues: new Map(
      Object.values(me.equipment).flatMap((card) => card ? [[card.instanceId, equipmentValue(card, input)]] : []),
    ),
    deckIds: new Set(deck.map((card) => card.instanceId)),
    cards: input.cards,
    decklists: input.decklists,
    ...(knownIndex >= 0 && input.knownDeckTop ? { knownDeckTop: input.knownDeckTop } : {}),
  };
  const context: SearchContext<Evaluation> = {
    root,
    config,
    nodes: 0,
    nodeLimit: config.maxSearchNodes ?? DEFAULT_MAX_SEARCH_NODES,
    transitions: 0,
    transitionLimit: config.maxTransitions ?? DEFAULT_MAX_SEARCH_TRANSITIONS,
    publicGameId: input.view.gameId,
    drawnCardValue: averageDrawValue(
      input, (data) => cardUses(data, input), 1, hitChanceAgainst(input, true),
    ),
    memo: new Map(),
    candidateTrace: {
      decisions: 0,
      generated: 0,
      strategic: 0,
      prepared: 0,
      rootGenerated: 0,
      rootStrategic: 0,
      rootPrepared: 0,
    },
  };
  const { selected: rootCandidates, deferred } = plannerCandidates(input, context, 0);
  if (rootCandidates.length === 0) return undefined;
  const totalBudget = config.maxSearchNodes ?? DEFAULT_MAX_SEARCH_NODES;
  const totalTransitionBudget = config.maxTransitions ?? DEFAULT_MAX_SEARCH_TRANSITIONS;
  const rootObservationKey = config.recordCheckpoints ? botObservationKey(input) : undefined;
  let best: SearchResult<Evaluation> | undefined;
  const rootResults: TurnPlanRootResult<Evaluation>[] = [];
  const exploreRoot = (intent: GameIntent, nodeLimit: number, transitionLimit: number): void => {
    context.nodeLimit = nodeLimit;
    context.transitionLimit = transitionLimit;
    context.memo = new Map();
    context.nodes++;
    context.transitions++;
    const applied = applySimulationIntent(simulation, input.seat, intent);
    if (!applied.ok) return;
    const intentScore = config.scoreIntent?.(intent, input) ?? 0;
    const advanced = advanceForced(applied.state, context, { before: simulation, intent });
    const result = lineResult(advanced, context, intent, intentScore, rootObservationKey, 1);
    rootResults.push({ intent, score: result.score, evaluation: result.evaluation });
    if (isBetterResult(result, best)) best = result;
  };
  for (const [index, intent] of rootCandidates.entries()) {
    if (context.nodes >= totalBudget || context.transitions >= totalTransitionBudget) break;
    const rootsRemaining = rootCandidates.length - index;
    const budgetRemaining = totalBudget - context.nodes;
    const rootBudget = index === 0 && config.firstRootNodeBudget !== undefined
      ? Math.max(1, Math.min(budgetRemaining, config.firstRootNodeBudget))
      : Math.max(1, Math.floor(budgetRemaining / rootsRemaining));
    const transitionsRemaining = totalTransitionBudget - context.transitions;
    const rootTransitionBudget = index === 0 && config.firstRootTransitionBudget !== undefined
      ? Math.max(1, Math.min(transitionsRemaining, config.firstRootTransitionBudget))
      : Math.max(1, Math.floor(transitionsRemaining / rootsRemaining));
    exploreRoot(
      intent,
      Math.min(totalBudget, context.nodes + rootBudget),
      Math.min(totalTransitionBudget, context.transitions + rootTransitionBudget),
    );
  }
  // Every capped root loses, so try lower-ranked roots until one survives.
  const fallbackNodes = Math.max(1, Math.floor(totalBudget / rootCandidates.length));
  const fallbackTransitions = Math.max(1, Math.floor(totalTransitionBudget / rootCandidates.length));
  for (const intent of deferred) {
    if (!best?.lost) break;
    exploreRoot(intent, context.nodes + fallbackNodes, context.transitions + fallbackTransitions);
  }
  const first = best?.line[0];
  return first && best
    ? {
        intent: first,
        rootResults,
        line: best.line,
        checkpoints: best.checkpoints,
        nodes: context.nodes,
        transitions: context.transitions,
        evaluation: best.evaluation,
        candidateTrace: context.candidateTrace,
      }
    : undefined;
}
