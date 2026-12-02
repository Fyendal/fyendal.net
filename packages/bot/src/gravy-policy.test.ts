import { cardData, decklists, findPrinting, precon, scripts } from "@fyendal/cards";
import { applyIntent, createGame, legalIntents, projectStateFor } from "@fyendal/engine";
import type { ClientBotTask, Decklist, GameIntent } from "@fyendal/shared";
import { describe, expect, it } from "vitest";
import { ClientBotPolicy } from "./client-task.js";
import { decklistsFromState } from "./deck-knowledge.js";
import { observeDeckTop, type DeckTopMemory } from "./deck-top-memory.js";
import {
  allyOffense,
  boardAllyValue,
  enteringAllyValue,
  killCost,
  TURN_DEFERRAL,
} from "./gravy-allies.js";
import { chooseGravyIntent } from "./gravy-policy.js";
import { allyLethalThreshold, type BotPolicyInput } from "./policy.js";
import { gravyPresentationFor } from "./sideboard.js";

type Game = ReturnType<typeof createGame>;

const CHUM = "SEA050";
const SAWBONES = "SEA264";
const RIGGERMORTIS = "SEA077";
const SWABBIE = "SEA079";
const PORTSIDE = "SEA145";
const CALL_TO_THE_GRAVE = "AGB026";
const SUNKEN_TREASURE = "SEA133";
const BACK_ALLEY = "SGB021";
const AVAST_YE = "GEM051";
const JITTERY_BONES = "SGB023";
const CONQUEROR = "FAB355";
const RICHES = "SEA000";
const GOLD = "MPW154";
const CHART = "SEA048";
const GIVE_NO_QUARTER = "SEA049";
const LOOT_THE_HOLD = "GEM084";
const EYE_OF_OPHIDIA = "ARC000";
const GOLDEN_TIPPLE = "SGB022";
const LOAN_SHARK = "SEA131";
const LEYLINE = "MST193";
const MURDEROUS_RABBLE = "SGB024";
const TIP_THE_BARKEEP = "SEA132";
const CODEX_OF_BLOODROT = "OUT159";
const CODEX_OF_FRAILTY = "OUT160";
const FEARLESS_CONFRONTATION = "MPG128";
const COMPASS_LOOK = "Compass of Sunken Depths ability";
const HOOK_BAIT = "Gold-Baited Hook ability";
const BOOTS = "Mage Master Boots ability";
const GOLD_CRACK = "Gold ability";

function gravyDeck(opponent: Decklist): Decklist {
  return { heroId: precon("bot-gravy-bones")!.pool.heroId, ...gravyPresentationFor(opponent) };
}

/** Gravy (seat 0) against `opponent`, past the opening turn. */
function newGame(seed = 7, opponent: Decklist = decklists.dorinthea): Game {
  const state = createGame({
    decklists: [gravyDeck(opponent), opponent],
    cards: cardData,
    scripts,
    seed,
    startPlayer: 0,
  });
  state.turn = 2;
  return state;
}

function replaceHand(state: Game, seat: 0 | 1, cardIds: readonly string[]): void {
  state.players[seat]!.hand = cardIds.map((cardId) => ({ instanceId: state.nextInstanceId++, cardId, owner: seat }));
}

/** Move a copy of `cardId` to the top of Gravy's deck. */
function stackDeckTop(state: Game, cardId: string): void {
  const deck = state.players[0]!.deck;
  deck.unshift(...deck.splice(deck.findIndex((card) => card.cardId === cardId), 1));
}

function setArsenal(state: Game, cardId: string): void {
  state.players[0]!.arsenal = [{ instanceId: state.nextInstanceId++, cardId, owner: 0 }];
}

function addToBoard(state: Game, cardId: string, extra: Record<string, unknown> = {}): number {
  const instanceId = state.nextInstanceId++;
  state.players[0]!.board.push({ instanceId, cardId, owner: 0, life: cardData[cardId]!.life, ...extra });
  return instanceId;
}

function input(state: Game): BotPolicyInput {
  const legal = legalIntents(state, 0).filter((intent) =>
    intent.kind !== "concede" && !intent.kind.endsWith("-draw")
  );
  return {
    seat: 0, view: projectStateFor(state, 0), legal, cards: cardData, state, decklists: decklistsFromState(state, 0),
  };
}

/** Hand the opponent the action phase with priority. */
function opponentActs(state: Game): void {
  state.players[1]!.resources = 3;
  state.players[1]!.actionPoints = 1;
  state.activePlayer = 1;
  state.priorityPlayer = 1;
}

/** The opponent never blocks or responds. */
function passive(state: Game, seat: 0 | 1): GameIntent {
  const legal = legalIntents(state, seat);
  return legal.find((intent) => intent.kind === "defend" && intent.instanceIds.length === 0) ??
    legal.find((intent) => intent.kind === "pass") ?? legal[0]!;
}

function actor(state: Game): 0 | 1 {
  return (state.pendingDecision?.player ?? state.priorityPlayer) as 0 | 1;
}

function apply(state: Game, seat: 0 | 1, intent: GameIntent): Game {
  const result = applyIntent(state, seat, intent);
  if (!result.ok) throw new Error(result.error);
  return result.state;
}

interface TurnLog {
  state: Game;
  /** "<card name>" for plays, "<card name> attack" for ally attacks,
   * "<card name> ability" for other activations, with the zone played from. */
  actions: string[];
  pitched: string[];
  /** Card ids Gravy chose on scripted card decisions. */
  chosen: string[];
}

function cardIdOf(state: Game, instanceId: number): string | undefined {
  const me = state.players[0]!;
  return [...me.hand, ...me.arsenal, ...me.graveyard, ...me.board, ...me.weapons,
    ...Object.values(me.equipment).flatMap((card) => card ? [card] : [])]
    .find((card) => card.instanceId === instanceId)?.cardId ??
    (instanceId === me.hero.instanceId ? me.hero.cardId : undefined);
}

/** Gravy plays its current turn against a passive opponent, optionally
 * believing the opponent's deck is `opponentDeck`. */
function playTurn(state: Game, opponentDeck?: readonly string[]): TurnLog {
  const log: TurnLog = { state, actions: [], pitched: [], chosen: [] };
  const turn = state.turn;
  let memory: DeckTopMemory | undefined;
  const decide = (): GameIntent => {
    const seen = input(state);
    const observed = opponentDeck ? { ...seen, decklists: { ...seen.decklists, opponent: [...opponentDeck] } } : seen;
    memory = observeDeckTop(memory, observed.view, 0, cardData);
    return chooseGravyIntent(memory ? { ...observed, knownDeckTop: memory.card } : observed);
  };
  for (let step = 0; step < 120 && state.turn === turn && state.winner === null; step++) {
    const seat = actor(state);
    const intent = seat === 0 ? decide() : passive(state, 1);
    if (seat === 0) {
      const name = (id: number) => cardData[cardIdOf(state, id) ?? ""]?.name ?? "?";
      if (intent.kind === "play-card" || intent.kind === "play-from-arsenal") log.actions.push(name(intent.instanceId));
      if (intent.kind === "play-from-zone") log.actions.push(`${name(intent.instanceId)} from ${intent.zone}`);
      if (intent.kind === "activate-ability") {
        const onBoard = state.players[0]!.board.some((card) => card.instanceId === intent.sourceInstanceId);
        const ally = onBoard && cardData[cardIdOf(state, intent.sourceInstanceId) ?? ""]?.subtypes?.includes("ally");
        const attack = ally && (intent.abilityIndex ?? 0) === 0;
        log.actions.push(`${name(intent.sourceInstanceId)} ${attack ? "attack" : "ability"}`);
      }
      if ("pitchInstanceIds" in intent) {
        for (const id of intent.pitchInstanceIds ?? []) log.pitched.push(name(id));
      }
      if (intent.kind === "choose") {
        const decision = projectStateFor(state, 0).pendingDecision;
        const option = decision?.optionCards?.[decision.options?.indexOf(intent.optionId) ?? -1];
        if (option) log.chosen.push(option.cardId);
      }
    }
    state = apply(state, seat, intent);
  }
  return { ...log, state };
}

const named = (cardId: string) => cardData[cardId]!.name;

describe("Gravy ally valuation", () => {
  const state = newGame();
  const observed = input(state);

  it("prices a standing ally as the cheaper of killing it or facing its attacks", () => {
    const id = addToBoard(state, SAWBONES);
    const ally = projectStateFor(state, 0).players[0].board.find((card) => card.instanceId === id)!;
    const view = { ...observed, view: projectStateFor(state, 0) };
    expect(allyLethalThreshold(ally, view)).toBe(3);
    const offense = allyOffense(cardData[SAWBONES]!) / (1 - TURN_DEFERRAL);
    expect(boardAllyValue(ally, view)).toBeCloseTo(Math.min(killCost(3, view), offense));
    state.players[0]!.board = [];
  });

  it("ranks Chum and Sawbones above Riggermortis and Swabbie", () => {
    const value = (cardId: string) => enteringAllyValue(cardData[cardId]!, observed);
    for (const best of [CHUM, SAWBONES]) {
      for (const other of [RIGGERMORTIS, SWABBIE]) {
        expect(value(best), `${best} vs ${other}`).toBeGreaterThanOrEqual(value(other));
      }
    }
    expect(value(CHUM)).toBeGreaterThan(value(RIGGERMORTIS));
  });
});

describe("Gravy turn cycle", () => {
  it("bins an ally with a blue cantrip, replays it from the graveyard and attacks with it", () => {
    const state = newGame();
    replaceHand(state, 0, [PORTSIDE, SAWBONES, SUNKEN_TREASURE]);
    const turn = playTurn(state);
    expect(turn.chosen[0]).toBe(SAWBONES);
    expect(turn.actions).toContain("Sawbones, Dock Hand from graveyard");
    expect(turn.actions).toContain("Sawbones, Dock Hand attack");
    expect(turn.actions.indexOf("Portside Exchange"))
      .toBeLessThan(turn.actions.indexOf("Sawbones, Dock Hand from graveyard"));
    expect(turn.pitched).not.toContain("Sawbones, Dock Hand");
  });

  it("fetches Chum early with Call to the Grave when the turn can pay for it", () => {
    const state = newGame();
    replaceHand(state, 0, [CALL_TO_THE_GRAVE, SUNKEN_TREASURE, BACK_ALLEY]);
    const turn = playTurn(state);
    expect(turn.chosen[0]).toBe(CHUM);
    expect(turn.actions).toContain("Chum, Friendly First Mate from graveyard");
  });

  it("fetches Chum with Dead Threads making up the last resource", () => {
    const state = newGame();
    replaceHand(state, 0, [CALL_TO_THE_GRAVE, SUNKEN_TREASURE]);
    const turn = playTurn(state);
    expect(turn.chosen[0]).toBe(CHUM);
    expect(turn.actions).toContain("Dead Threads ability");
    expect(turn.actions).toContain("Chum, Friendly First Mate from graveyard");
  });

  it("replays the tutored Chum with Dead Threads while another Chum waits in hand", () => {
    const state = newGame();
    // Chart the High Seas pitches the blue Jittery Bones from the top two.
    const deck = state.players[0]!.deck;
    for (const cardId of [SUNKEN_TREASURE, JITTERY_BONES]) {
      const index = deck.findIndex((card) => card.cardId === cardId);
      deck.unshift(...deck.splice(index, 1));
    }
    replaceHand(state, 0, [CHART, CALL_TO_THE_GRAVE, SUNKEN_TREASURE, CHUM]);
    const turn = playTurn(state);
    expect(turn.actions).toContain("Dead Threads ability");
    expect(turn.actions).toContain("Chum, Friendly First Mate from graveyard");
    expect(turn.actions).toContain("Chum, Friendly First Mate attack");
    expect(turn.actions).not.toContain(named(CHUM));
    expect(turn.pitched).toEqual([]);
  });

  it("fetches Sawbones early with Call to the Grave when Chum is out of reach", () => {
    const state = newGame();
    state.players[0]!.equipment.chest!.tapped = true;
    replaceHand(state, 0, [CALL_TO_THE_GRAVE, SUNKEN_TREASURE]);
    const turn = playTurn(state);
    expect(turn.chosen[0]).toBe(SAWBONES);
    expect(turn.chosen).not.toContain(RIGGERMORTIS);
    expect(turn.actions).toContain("Sawbones, Dock Hand from graveyard");
  });

  it("plays Call to the Grave and Dead Threads for Chum instead of pitching Call", () => {
    const state = newGame();
    replaceHand(state, 0, [CHART, JITTERY_BONES, CALL_TO_THE_GRAVE, CHUM]);
    const turn = playTurn(state);
    expect(turn.actions).toContain(named(CALL_TO_THE_GRAVE));
    expect([CHUM, SAWBONES]).toContain(turn.chosen.at(-1));
    expect(turn.actions).toContain("Dead Threads ability");
    expect(turn.pitched).not.toContain(named(CALL_TO_THE_GRAVE));
    expect(turn.actions).toContain("Chum, Friendly First Mate attack");
  });

  it("keeps Mage Master Boots when the turn plays only one ally", () => {
    const state = newGame();
    replaceHand(state, 0, [CALL_TO_THE_GRAVE, CHART, SUNKEN_TREASURE, BACK_ALLEY]);
    const turn = playTurn(state);
    expect(turn.actions.filter((action) => action.endsWith("from graveyard"))).toHaveLength(1);
    expect(turn.actions).not.toContain("Mage Master Boots ability");
  });

  it("spends Mage Master Boots on a second ally after Compass readies the first", () => {
    const state = newGame();
    replaceHand(state, 0, [CALL_TO_THE_GRAVE, CHART, SAWBONES, SUNKEN_TREASURE]);
    const turn = playTurn(state);
    const boots = turn.actions.indexOf("Mage Master Boots ability");
    expect(boots).toBeGreaterThan(turn.actions.indexOf("Chum, Friendly First Mate from graveyard"));
    expect(turn.actions.indexOf(named(SAWBONES))).toBeGreaterThan(boots);
  });

  it("attacks with a standing ally before passing", () => {
    const state = newGame();
    addToBoard(state, SAWBONES);
    replaceHand(state, 0, [SUNKEN_TREASURE, SUNKEN_TREASURE]);
    expect(playTurn(state).actions).toContain("Sawbones, Dock Hand attack");
  });

  it("gives a standing ally go again with Avast Ye! and keeps attacking", () => {
    const state = newGame();
    addToBoard(state, SAWBONES);
    replaceHand(state, 0, [AVAST_YE, JITTERY_BONES, SUNKEN_TREASURE]);
    const turn = playTurn(state);
    const avast = turn.actions.indexOf("Avast Ye!");
    const attack = turn.actions.indexOf("Sawbones, Dock Hand attack");
    expect(avast).toBeGreaterThanOrEqual(0);
    expect(attack).toBeGreaterThan(avast);
    expect(turn.actions.length).toBeGreaterThan(attack + 1);
  });

  it("pitches another yellow before an ally card", () => {
    const state = newGame();
    replaceHand(state, 0, [CONQUEROR, SAWBONES, RICHES, SUNKEN_TREASURE]);
    const turn = playTurn(state);
    expect(turn.pitched).not.toContain(named(SAWBONES));
  });

  it("loots away an ally with Gravy Bones and Gold, keeping it replayable", () => {
    const state = newGame();
    addToBoard(state, GOLD);
    // Without Mage Master Boots, Sawbones from hand would end the turn.
    delete state.players[0]!.equipment.legs;
    replaceHand(state, 0, [SAWBONES, SUNKEN_TREASURE, SUNKEN_TREASURE]);
    const turn = playTurn(state);
    expect(turn.actions).toContain("Gravy Bones, Shipwrecked Looter ability");
    expect(turn.chosen).toContain(SAWBONES);
  });
});

describe("Gravy deck-top knowledge", () => {
  const graveyard = (turn: TurnLog) => turn.state.players[0]!.graveyard.map((card) => card.cardId);

  it("looks with Compass, mills a Watery Grave top with Jittery Bones and replays it", () => {
    const state = newGame();
    stackDeckTop(state, SAWBONES);
    replaceHand(state, 0, [JITTERY_BONES, MURDEROUS_RABBLE, SUNKEN_TREASURE, CONQUEROR]);
    const turn = playTurn(state);
    expect(turn.actions[0]).toBe(COMPASS_LOOK);
    expect(turn.actions[1]).toBe(named(JITTERY_BONES));
    expect(turn.actions).toContain("Sawbones, Dock Hand from graveyard");
    expect(turn.actions).toContain("Sawbones, Dock Hand attack");
  });

  it("keeps a hand ally when the looked-at top already pays for Jittery Bones", () => {
    const state = newGame();
    stackDeckTop(state, SAWBONES);
    replaceHand(state, 0, [JITTERY_BONES, CHUM, SUNKEN_TREASURE, SUNKEN_TREASURE]);
    const turn = playTurn(state);
    expect(turn.actions[0]).toBe(COMPASS_LOOK);
    expect(turn.chosen).not.toContain(CHUM);
    expect(turn.actions).toContain("Sawbones, Dock Hand from graveyard");
    expect(turn.actions).toContain(named(CHUM));
  });

  it("does not open with Jittery Bones when the looked-at top will not pay", () => {
    const state = newGame();
    stackDeckTop(state, GOLDEN_TIPPLE);
    replaceHand(state, 0, [JITTERY_BONES, PORTSIDE, SUNKEN_TREASURE, CONQUEROR]);
    const turn = playTurn(state);
    expect(turn.actions[0]).toBe(COMPASS_LOOK);
    expect(turn.actions.at(-1)).toBe(named(JITTERY_BONES));
    expect(turn.actions).toContain(named(CONQUEROR));
    expect(graveyard(turn)).not.toContain(GOLDEN_TIPPLE);
  });

  it("mills a looked-at Back Alley Breakline for its action point", () => {
    const state = newGame();
    stackDeckTop(state, BACK_ALLEY);
    replaceHand(state, 0, [JITTERY_BONES, GOLDEN_TIPPLE, SUNKEN_TREASURE]);
    const turn = playTurn(state);
    expect(turn.actions).toEqual([COMPASS_LOOK, named(JITTERY_BONES), named(GOLDEN_TIPPLE)]);
    expect(graveyard(turn)).toContain(BACK_ALLEY);
  });

  it("reads a looked-at blue top with Murderous Rabble before milling it", () => {
    const state = newGame();
    stackDeckTop(state, BACK_ALLEY);
    replaceHand(state, 0, [JITTERY_BONES, MURDEROUS_RABBLE, SUNKEN_TREASURE]);
    const turn = playTurn(state);
    expect(turn.actions).toEqual([COMPASS_LOOK, named(MURDEROUS_RABBLE), named(JITTERY_BONES)]);
  });

  it("does not count an arsenal ally as Jittery Bones' discard", () => {
    const state = newGame();
    stackDeckTop(state, GOLDEN_TIPPLE);
    replaceHand(state, 0, [JITTERY_BONES, MURDEROUS_RABBLE]);
    setArsenal(state, CHUM);
    const turn = playTurn(state);
    expect(turn.actions[0]).toBe(COMPASS_LOOK);
    // Without go again Jittery Bones ends the turn, so it never leads.
    expect(turn.actions[1]).not.toBe(named(JITTERY_BONES));
  });

  it("leaves Compass alone when no held card reads the deck top", () => {
    const state = newGame();
    replaceHand(state, 0, [CONQUEROR, RICHES, SUNKEN_TREASURE]);
    expect(playTurn(state).actions).not.toContain(COMPASS_LOOK);
  });

  it("carries the look between browser tasks", () => {
    let state = newGame();
    stackDeckTop(state, SAWBONES);
    replaceHand(state, 0, [JITTERY_BONES, CHUM, SUNKEN_TREASURE, SUNKEN_TREASURE]);
    const policy = new ClientBotPolicy();
    const choices: string[] = [];
    for (let version = 0; version < 40 && state.players[0]!.graveyard.length === 0; version++) {
      const seat = actor(state);
      let intent = passive(state, 1);
      if (seat === 0) {
        const { view, legal } = input(state);
        const task: ClientBotTask = {
          type: "bot-task", code: "TEST00", version, runtimeId: "a".repeat(64),
          botId: "gravy", seat: 0, view, legal: [...legal], delayMs: 0,
        };
        intent = policy.decide(task);
        if (intent.kind === "choose") choices.push(intent.optionId);
      }
      state = apply(state, seat, intent);
    }
    expect(choices).toEqual(["pass", "deck-top"]);
    expect(state.players[0]!.graveyard.map((card) => card.cardId)).toEqual([SAWBONES]);
  });

  it("remembers the look until the deck or the turn changes", () => {
    let state = newGame();
    stackDeckTop(state, SAWBONES);
    replaceHand(state, 0, [JITTERY_BONES, SUNKEN_TREASURE]);
    const compass = state.players[0]!.weapons[0]!.instanceId;
    state = apply(state, 0, legalIntents(state, 0).find((intent) =>
      intent.kind === "activate-ability" && intent.sourceInstanceId === compass
    )!);
    while (state.pendingDecision?.chooseHook !== "engine-look") state = apply(state, actor(state), { kind: "pass" });
    const looked = observeDeckTop(undefined, projectStateFor(state, 0), 0, cardData);
    expect(looked?.card.cardId).toBe(SAWBONES);
    expect(observeDeckTop(undefined, projectStateFor(state, 1), 1, cardData)).toBeUndefined();

    state = apply(state, 0, { kind: "choose", optionId: "pass" });
    expect(observeDeckTop(looked, projectStateFor(state, 0), 0, cardData)).toBe(looked);
    const nextTurn = { ...projectStateFor(state, 0), turn: state.turn + 1 };
    expect(observeDeckTop(looked, nextTurn, 0, cardData)).toBeUndefined();
    state.players[0]!.deck.shift();
    expect(observeDeckTop(looked, projectStateFor(state, 0), 0, cardData)).toBeUndefined();
  });
});

describe("Gravy Goldkiss Rum", () => {
  it("spends Rum on an ally instead of an attack that already has go again", () => {
    const state = newGame();
    stackDeckTop(state, CHART);
    replaceHand(state, 0, [TIP_THE_BARKEEP, MURDEROUS_RABBLE, SUNKEN_TREASURE, SWABBIE]);
    const turn = playTurn(state);
    const rum = turn.actions.indexOf("Goldkiss Rum ability");
    expect(rum).toBeGreaterThan(-1);
    expect(turn.actions[rum + 1]).toBe(named(SWABBIE));
    expect(turn.actions).toContain(`${named(SWABBIE)} attack`);
  });
});

describe("Gravy arsenal", () => {
  const arsenalAfter = (hand: readonly string[]) => {
    const state = newGame();
    replaceHand(state, 0, hand);
    return playTurn(state).state.players[0]!.arsenal.map((card) => card.cardId);
  };

  it("keeps an ally in hand instead of putting it into arsenal", () => {
    expect(arsenalAfter([CHUM])).toEqual([]);
    expect(arsenalAfter([CHUM, CONQUEROR])).toEqual([CONQUEROR]);
  });

  it("never puts a gem into arsenal", () => {
    expect(arsenalAfter([RICHES])).toEqual([]);
    expect(arsenalAfter([EYE_OF_OPHIDIA, RICHES])).toEqual([]);
  });

  it("attacks with Back Alley Breakline or Fearless Confrontation only out of arsenal", () => {
    for (const cardId of [BACK_ALLEY, FEARLESS_CONFRONTATION]) {
      const held = newGame();
      replaceHand(held, 0, [cardId, EYE_OF_OPHIDIA]);
      expect(playTurn(held).actions).not.toContain(named(cardId));
      const stuck = newGame();
      replaceHand(stuck, 0, [EYE_OF_OPHIDIA]);
      setArsenal(stuck, cardId);
      expect(playTurn(stuck).actions).toContain(named(cardId));
    }
  });

  /** What Gravy arsenals when the opponent resolves `codexId`. */
  const codexArsenal = (codexId: string, zone: "hand" | "graveyard", cardIds: readonly string[]) => {
    let state = newGame();
    const codex = { instanceId: state.nextInstanceId++, cardId: codexId, owner: 1 as const };
    state.players[1]!.hand = [codex];
    state.players[0]![zone] = cardIds.map((cardId) => ({ instanceId: state.nextInstanceId++, cardId, owner: 0 }));
    opponentActs(state);
    state = apply(state, 1, legalIntents(state, 1).find((intent) =>
      intent.kind === "play-card" && intent.instanceId === codex.instanceId
    )!);
    while (state.pendingDecision?.kind === "priority-window") state = apply(state, actor(state), { kind: "pass" });
    expect(state.pendingDecision).toMatchObject({ kind: "choose-target", player: 0 });
    state = apply(state, 0, chooseGravyIntent(input(state)));
    return state.players[0]!.arsenal.map((card) => card.cardId);
  };
  const frailtyArsenal = (graveyard: readonly string[]) => codexArsenal(CODEX_OF_FRAILTY, "graveyard", graveyard);

  it("arsenals the card worth most there when an opposing Codex forces one", () => {
    expect(frailtyArsenal([BACK_ALLEY, CONQUEROR, BACK_ALLEY])).toEqual([CONQUEROR]);
    expect(codexArsenal(CODEX_OF_BLOODROT, "hand", [BACK_ALLEY, CONQUEROR, EYE_OF_OPHIDIA])).toEqual([CONQUEROR]);
  });

  it("arsenals Back Alley Breakline or Fearless Confrontation only when forced", () => {
    expect(arsenalAfter([BACK_ALLEY])).toEqual([]);
    expect(arsenalAfter([FEARLESS_CONFRONTATION])).toEqual([]);
    expect(frailtyArsenal([BACK_ALLEY, MURDEROUS_RABBLE, BACK_ALLEY, FEARLESS_CONFRONTATION]))
      .toEqual([MURDEROUS_RABBLE]);
    expect(frailtyArsenal([BACK_ALLEY, BACK_ALLEY])).toEqual([BACK_ALLEY]);
    expect(frailtyArsenal([FEARLESS_CONFRONTATION])).toEqual([FEARLESS_CONFRONTATION]);
  });
});

describe("Gravy Gold-Baited Hook", () => {
  it("baits the next Pirate attack once the turn has created a Gold", () => {
    const state = newGame();
    replaceHand(state, 0, [LOAN_SHARK, CONQUEROR, SUNKEN_TREASURE, SUNKEN_TREASURE]);
    const turn = playTurn(state);
    const hook = turn.actions.indexOf(HOOK_BAIT);
    expect(hook).toBeGreaterThan(turn.actions.indexOf(named(LOAN_SHARK)));
    expect(turn.actions.indexOf(named(CONQUEROR))).toBeGreaterThan(hook);
    // The Hook survives the end phase.
    expect(turn.state.players[0]!.equipment.arms?.cardId).toBe("SEA125");
  });

  it("keeps the Hook back while no Gold has been created this turn", () => {
    const state = newGame();
    replaceHand(state, 0, [CONQUEROR, SUNKEN_TREASURE, SUNKEN_TREASURE]);
    expect(playTurn(state).actions).not.toContain(HOOK_BAIT);
  });
});

describe("Gravy Prismatic Leyline", () => {
  /** Leyline in `zone`, beside a standing yellow ally and the given hand. */
  function leylineTurn(zone: "hand" | "arsenal", hand: readonly string[]): string[] {
    const state = newGame();
    addToBoard(state, SAWBONES);
    replaceHand(state, 0, zone === "hand" ? [LEYLINE, ...hand] : hand);
    if (zone === "arsenal") setArsenal(state, LEYLINE);
    return playTurn(state).actions;
  }

  it("plays Leyline for 3 on a lone blue attack", () => {
    const state = newGame();
    replaceHand(state, 0, [LEYLINE, JITTERY_BONES, SUNKEN_TREASURE]);
    const actions = playTurn(state).actions;
    expect(actions.indexOf(named(LEYLINE))).toBeGreaterThanOrEqual(0);
    expect(actions.at(-1)).toBe(named(JITTERY_BONES));
  });

  for (const zone of ["hand", "arsenal"] as const) {
    it(`holds Leyline in ${zone} when it would add only 2 to one ally attack`, () => {
      const actions = leylineTurn(zone, [SUNKEN_TREASURE]);
      expect(actions).toContain("Sawbones, Dock Hand attack");
      expect(actions).not.toContain(named(LEYLINE));
    });

    it(`plays Leyline from ${zone} ahead of a blue attack`, () => {
      const actions = leylineTurn(zone, [MURDEROUS_RABBLE, SUNKEN_TREASURE]);
      const leyline = actions.indexOf(named(LEYLINE));
      expect(leyline).toBeGreaterThanOrEqual(0);
      expect(actions.indexOf(named(MURDEROUS_RABBLE))).toBeGreaterThan(leyline);
    });
  }
});

describe("Gravy going first", () => {
  /** Turn one, Gravy to act, the opponent still holding a full hand. */
  function opening(hand: readonly string[]): Game {
    const state = newGame();
    state.turn = 1;
    replaceHand(state, 0, hand);
    return state;
  }

  const attacks = (turn: TurnLog) => turn.actions.filter((action) => action.endsWith(" attack"));
  /** A deck with enough instants that it rarely blocks on turn one. */
  const instantHeavy = [...Array.from({ length: 32 }, () => "ANQ031"), ...Array.from({ length: 8 }, () => "WTR163")];

  it("bins an ally with a blue cantrip and brings it back, holding every attack", () => {
    const turn = playTurn(opening([PORTSIDE, SAWBONES, SUNKEN_TREASURE, CONQUEROR]));
    expect(turn.chosen[0]).toBe(SAWBONES);
    expect(turn.actions).toContain("Sawbones, Dock Hand from graveyard");
    expect(attacks(turn)).toEqual([]);
    expect(turn.actions).not.toContain(named(CONQUEROR));
  });

  it("enters two allies without attacking or spending Mage Master Boots", () => {
    const state = opening([GIVE_NO_QUARTER, CHART, GOLDEN_TIPPLE, CALL_TO_THE_GRAVE]);
    stackDeckTop(state, RICHES);
    stackDeckTop(state, SWABBIE);
    const turn = playTurn(state);
    expect(turn.actions).toContain("Swabbie from graveyard");
    expect(turn.actions).toContain("Chum, Friendly First Mate from graveyard");
    expect(attacks(turn)).toEqual([]);
    expect(turn.actions).not.toContain(BOOTS);
  });

  it("keeps its Boots, Gold and Hook once no attack can bin another ally", () => {
    // One Jittery Bones mills Chum; Chart then mills Swabbie for a Gold and pitches Golden Tipple.
    const state = opening([GIVE_NO_QUARTER, CHART, JITTERY_BONES, JITTERY_BONES]);
    for (const cardId of [GOLDEN_TIPPLE, SWABBIE, CHUM]) stackDeckTop(state, cardId);
    const turn = playTurn(state);
    expect(turn.actions).toContain("Chum, Friendly First Mate from graveyard");
    expect(turn.actions).toContain("Swabbie from graveyard");
    for (const idle of [BOOTS, GOLD_CRACK, HOOK_BAIT]) expect(turn.actions).not.toContain(idle);
    expect(turn.actions.filter((action) => action === named(JITTERY_BONES))).toHaveLength(1);
    expect(turn.state.players[0]!.board.map((card) => named(card.cardId))).toContain("Gold");
  });

  it("mills a looked-at ally with Chart the High Seas and brings it back", () => {
    const state = opening([GIVE_NO_QUARTER, CHART, SUNKEN_TREASURE, RICHES]);
    stackDeckTop(state, BACK_ALLEY);
    stackDeckTop(state, CHUM);
    const turn = playTurn(state);
    expect(turn.actions.slice(0, 2)).toEqual([COMPASS_LOOK, named(GIVE_NO_QUARTER)]);
    expect(turn.actions).toContain(named(CHART));
    expect(turn.actions.at(-1)).toBe("Chum, Friendly First Mate from graveyard");
  });

  it("still attacks with its allies into a deck that rarely blocks", () => {
    const turn = playTurn(opening([PORTSIDE, SAWBONES, SUNKEN_TREASURE, RICHES]), instantHeavy);
    expect(attacks(turn)).toContain("Sawbones, Dock Hand attack");
  });

  it("pitches a second blue for Conqueror's go again only while its cost is owed", () => {
    const state = opening([PORTSIDE, SAWBONES, SUNKEN_TREASURE, CONQUEROR]);
    stackDeckTop(state, LOOT_THE_HOLD);
    const turn = playTurn(state, instantHeavy);
    const conqueror = turn.actions.indexOf(named(CONQUEROR));
    expect(turn.actions.indexOf("Sawbones, Dock Hand from graveyard")).toBeGreaterThanOrEqual(0);
    expect(conqueror).toBeGreaterThanOrEqual(0);
    expect(turn.actions.indexOf("Sawbones, Dock Hand attack")).toBeGreaterThan(conqueror);
    expect(turn.pitched).toEqual([named(SUNKEN_TREASURE), named(LOOT_THE_HOLD)]);
  });

  it("plays an ally from hand when nothing can bin it", () => {
    const turn = playTurn(opening([SAWBONES, SUNKEN_TREASURE, CONQUEROR, BACK_ALLEY]));
    expect(turn.actions).toContain(named(SAWBONES));
    expect(turn.actions).not.toContain(named(CONQUEROR));
  });

  it("keeps its hand when no line feeds an ally", () => {
    const turn = playTurn(opening([CONQUEROR, BACK_ALLEY, SUNKEN_TREASURE, RICHES]));
    expect(turn.actions).toEqual([]);
  });
});

describe("Gravy allies on the opponent's turn", () => {
  /** The opponent plays an attack at Gravy's hero; Gravy holds priority. */
  function opponentAttacks(state: Game): Game {
    const attacker = state.players[1]!;
    const cardId = findPrinting("Driving Blade", 1)!.id;
    const attack = { instanceId: state.nextInstanceId++, cardId, owner: 1 as const };
    attacker.hand = [attack, ...attacker.hand.slice(0, 3)];
    opponentActs(state);
    state = apply(state, 1, legalIntents(state, 1).find((intent) =>
      intent.kind === "play-card" && intent.instanceId === attack.instanceId && intent.targetAllyId === undefined
    )!);
    // The turn player holds priority first.
    return apply(state, 1, { kind: "pass" });
  }

  const taunts = (state: Game, chum: number) => {
    const intent = chooseGravyIntent(input(state));
    return intent.kind === "activate-ability" && intent.sourceInstanceId === chum && intent.abilityIndex === 1;
  };

  it("taunts with Chum when the opponent's remaining attacks threaten lethal", () => {
    let state = newGame();
    const chum = addToBoard(state, CHUM);
    replaceHand(state, 0, [SAWBONES, SUNKEN_TREASURE]);
    state.players[0]!.life = 6;
    state = opponentAttacks(state);
    expect(taunts(state, chum)).toBe(true);
  });

  it("keeps Chum ready to attack when the threat is small", () => {
    let state = newGame();
    const chum = addToBoard(state, CHUM);
    replaceHand(state, 0, [SAWBONES, SUNKEN_TREASURE]);
    state = opponentAttacks(state);
    state.players[1]!.hand = [];
    expect(taunts(state, chum)).toBe(false);
  });

  const weaponPower = (state: Game) => cardData[state.players[1]!.weapons[0]!.cardId]!.attack!;
  const handIds = (state: Game) => state.players[0]!.hand.map((card) => card.cardId);
  const boardIds = (state: Game) => state.players[0]!.board.map((card) => card.cardId);

  /** The opponent swings their weapon at Gravy's hero, or at `allyId`. Gravy
   * answers each decision, taking the attack unblocked when `unblocked`. */
  function weaponSwing(state: Game, allyId?: number, unblocked = false): Game {
    const weapon = state.players[1]!.weapons[0]!.instanceId;
    state.players[1]!.hand = [];
    opponentActs(state);
    state = apply(state, 1, legalIntents(state, 1).find((intent) =>
      intent.kind === "activate-ability" && intent.sourceInstanceId === weapon && intent.targetAllyId === allyId
    )!);
    const open = () =>
      state.stack.length > 0 || state.pendingDecision !== null || state.chain.some((link) => !link.resolved);
    for (let step = 0; step < 40 && open() && state.winner === null; step++) {
      const seat = actor(state);
      const takes = unblocked && seat === 0 && state.pendingDecision?.kind === "defend";
      const intent: GameIntent = takes ? { kind: "defend", instanceIds: [] } :
        seat === 0 ? chooseGravyIntent(input(state)) : passive(state, 1);
      state = apply(state, seat, intent);
    }
    return state;
  }

  it("discards Fearless Confrontation to save an ally from an exactly lethal attack", () => {
    let state = newGame();
    const swabbie = addToBoard(state, SWABBIE, { life: weaponPower(state) });
    replaceHand(state, 0, [FEARLESS_CONFRONTATION, FEARLESS_CONFRONTATION]);
    state = weaponSwing(state, swabbie);
    expect(boardIds(state)).toContain(SWABBIE);
    expect(handIds(state)).toEqual([FEARLESS_CONFRONTATION]);
  });

  it("keeps Fearless Confrontation when one power less still destroys the ally", () => {
    let state = newGame();
    const swabbie = addToBoard(state, SWABBIE, { life: weaponPower(state) - 1 });
    replaceHand(state, 0, [FEARLESS_CONFRONTATION]);
    state = weaponSwing(state, swabbie);
    expect(boardIds(state)).not.toContain(SWABBIE);
    expect(handIds(state)).toEqual([FEARLESS_CONFRONTATION]);
  });

  it("keeps Fearless Confrontation when the ally survives anyway", () => {
    let state = newGame();
    const swabbie = addToBoard(state, SWABBIE, { life: weaponPower(state) + 1 });
    replaceHand(state, 0, [FEARLESS_CONFRONTATION]);
    state = weaponSwing(state, swabbie);
    expect(boardIds(state)).toContain(SWABBIE);
    expect(handIds(state)).toEqual([FEARLESS_CONFRONTATION]);
  });

  it("discards Fearless Confrontation to survive an exactly lethal unblocked attack", () => {
    let state = newGame();
    replaceHand(state, 0, [FEARLESS_CONFRONTATION]);
    state.players[0]!.life = weaponPower(state);
    state = weaponSwing(state, undefined, true);
    expect(state.winner).toBeNull();
    expect(handIds(state)).toEqual([]);
  });

  it("keeps Fearless Confrontation against an unblocked attack that is not lethal", () => {
    let state = newGame();
    replaceHand(state, 0, [FEARLESS_CONFRONTATION]);
    state = weaponSwing(state, undefined, true);
    expect(handIds(state)).toEqual([FEARLESS_CONFRONTATION]);
  });
});

describe("Gravy presentation", () => {
  const present = (heroId: string) => gravyPresentationFor({ heroId, weaponIds: [], equipment: {} });

  it("presents the full 65-card list with Crown and Boots by default", () => {
    const deck = present(decklists.rhinar.heroId);
    expect(deck.deck).toHaveLength(65);
    expect(deck.weaponIds).toEqual(["GEM037"]);
    expect(deck.equipment).toEqual({ head: "ANQ005", chest: "SEA080", arms: "SEA125", legs: "ARC154" });
  });

  it("brings Arcane Barrier pieces against wizards", () => {
    expect(present("OMN094").equipment).toMatchObject({ head: "ARC155", legs: "SGB009" });
  });
});
