import { cardData, decklists, findPrinting, precon, scripts } from "@fyendal/cards";
import { applyIntent, createGame, legalIntents, projectStateFor } from "@fyendal/engine";
import type { Decklist, GameIntent } from "@fyendal/shared";
import { describe, expect, it } from "vitest";
import { decklistsFromState } from "./deck-knowledge.js";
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

/** Gravy plays its current turn against a passive opponent. */
function playTurn(state: Game): TurnLog {
  const log: TurnLog = { state, actions: [], pitched: [], chosen: [] };
  const turn = state.turn;
  for (let step = 0; step < 120 && state.turn === turn && state.winner === null; step++) {
    const seat = actor(state);
    const intent = seat === 0 ? chooseGravyIntent(input(state)) : passive(state, 1);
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

describe("Gravy going first", () => {
  /** Turn one, Gravy to act, the opponent still holding a full hand. */
  function opening(hand: readonly string[]): Game {
    const state = newGame();
    state.turn = 1;
    replaceHand(state, 0, hand);
    return state;
  }

  it("bins an ally with a blue cantrip and brings it back, holding plain attacks", () => {
    const turn = playTurn(opening([PORTSIDE, SAWBONES, SUNKEN_TREASURE, CONQUEROR]));
    expect(turn.chosen[0]).toBe(SAWBONES);
    expect(turn.actions).toContain("Sawbones, Dock Hand from graveyard");
    expect(turn.actions).toContain("Sawbones, Dock Hand attack");
    expect(turn.actions).not.toContain(named(CONQUEROR));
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
    attacker.resources = 3;
    attacker.actionPoints = 1;
    state.activePlayer = 1;
    state.priorityPlayer = 1;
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
