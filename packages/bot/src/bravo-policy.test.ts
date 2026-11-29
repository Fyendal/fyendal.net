import { cardData, decklists, precon, scripts } from "@fyendal/cards";
import { createGame, legalIntents, projectStateFor } from "@fyendal/engine";
import type { CardView, Decklist, GameIntent } from "@fyendal/shared";
import { describe, expect, it } from "vitest";
import { chooseBravoIntent } from "./bravo-policy.js";
import { handDamage } from "./hand-value.js";
import { bravoPresentationFor } from "./sideboard.js";

function bravoDeck(opponent: Decklist = decklists.dorinthea): Decklist {
  const pool = precon("bot-bravo-flarvo")!.pool;
  return { heroId: pool.heroId, ...bravoPresentationFor(opponent) };
}

function replaceHand(
  state: ReturnType<typeof createGame>,
  seat: 0 | 1,
  cardIds: readonly string[],
): void {
  state.players[seat]!.hand = cardIds.map((cardId) => ({
    instanceId: state.nextInstanceId++,
    cardId,
    owner: seat,
  }));
}

function inputFor(
  state: ReturnType<typeof createGame>,
  legal: readonly GameIntent[] = legalIntents(state, 0),
) {
  return {
    seat: 0 as const,
    view: projectStateFor(state, 0),
    legal,
    cards: cardData,
    state,
  };
}

describe("Bravo policy", () => {
  it("passes on the opening turn to preserve its four-card hand", () => {
    const state = createGame({
      decklists: [bravoDeck(), decklists.dorinthea],
      cards: cardData,
      scripts,
      seed: 9601,
      startPlayer: 0,
    });
    replaceHand(state, 0, ["SBR013", "SBR023", "SBR022", "MPG047"]);

    expect(chooseBravoIntent(inputFor(state))).toEqual({ kind: "pass" });
  });

  it("attacks at exactly two opposing cards while retaining an arsenal card", () => {
    const state = createGame({
      decklists: [bravoDeck(), decklists.dorinthea],
      cards: cardData,
      scripts,
      seed: 9614,
      startPlayer: 0,
    });
    replaceHand(state, 0, ["SBR013", "SBR023", "SBR022", "MPG047"]);
    replaceHand(state, 1, ["WTR121", "WTR122"]);

    const intent = chooseBravoIntent(inputFor(state));

    expect(intent).toMatchObject({ kind: "play-card" });
    if (intent.kind !== "play-card") return;
    const spent = new Set([intent.instanceId, ...intent.pitchInstanceIds]);
    expect(state.players[0]!.hand.some((card) => !spent.has(card.instanceId))).toBe(true);
  });

  it.each([
    [40, "defend"],
    [20, "stage-defenders"],
  ] as const)("times two-block Temper equipment at %s life", (life, expectedKind) => {
    const state = createGame({
      decklists: [bravoDeck(), decklists.dorinthea],
      cards: cardData,
      scripts,
      seed: 9600 + life,
      startPlayer: 1,
    });
    state.turn = 3;
    const view = projectStateFor(state, 0);
    view.players[0].life = life;
    const steps = view.players[0].equipment.legs!;
    expect(cardData[steps.cardId]?.name).toBe("Civic Steps");
    view.phase = "defend";
    view.priorityPlayer = 0;
    view.pendingDecision = { player: 0, kind: "defend", prompt: "Choose defenders" };
    view.chain = [{
      attackingCard: { instanceId: 96_001, cardId: "WTR159", owner: 1 },
      defendingCards: [],
      attackValue: 2,
      defenseValue: 0,
      damage: 2,
      resolved: false,
      reactions: [],
    }];
    const legal: GameIntent[] = [
      { kind: "defend", instanceIds: [] },
      { kind: "stage-defenders", instanceIds: [steps.instanceId] },
    ];

    expect(chooseBravoIntent({ seat: 0, view, legal, cards: cardData }).kind).toBe(expectedKind);
  });

  it("uses a blue to send the largest available two-card attack", () => {
    const state = createGame({
      decklists: [bravoDeck(), decklists.dorinthea],
      cards: cardData,
      scripts,
      seed: 9602,
      startPlayer: 0,
    });
    state.turn = 2;
    replaceHand(state, 0, ["SBR013", "SBR023", "SBR022", "MPG047"]);
    const redBoulder = state.players[0]!.hand[0]!;
    const blueBoulder = state.players[0]!.hand[1]!;

    const intent = chooseBravoIntent(inputFor(state));
    expect(intent).toMatchObject({
      kind: "play-card",
      instanceId: redBoulder.instanceId,
      pitchInstanceIds: [blueBoulder.instanceId],
    });
  });

  it("uses two blues from hand to set up a dominated arsenal crush", () => {
    const state = createGame({
      decklists: [bravoDeck(), decklists.dorinthea],
      cards: cardData,
      scripts,
      seed: 9605,
      startPlayer: 0,
    });
    state.turn = 2;
    replaceHand(state, 0, ["SBR023", "SBR024", "SBR022", "MPG047"]);
    state.players[0]!.arsenal = [{
      instanceId: state.nextInstanceId++,
      cardId: "SBR013",
      owner: 0,
      faceDown: true,
    }];

    const intent = chooseBravoIntent(inputFor(state));
    expect(intent.kind).toBe("activate-ability");
    if (intent.kind !== "activate-ability") return;
    expect(intent.sourceInstanceId).toBe(state.players[0]!.hero.instanceId);
    expect(intent.pitchInstanceIds).toHaveLength(1);
  });

  it("blocks with the rest of its hand and sacrifices offense to stop a threatening on-hit", () => {
    const state = createGame({
      decklists: [bravoDeck(), decklists.dorinthea],
      cards: cardData,
      scripts,
      seed: 9603,
      startPlayer: 1,
    });
    replaceHand(state, 0, ["SBR013", "SBR023", "SBR022", "MPG047"]);
    const view = projectStateFor(state, 0);
    view.players[0].arsenal = [];
    view.players[0].arsenalCount = 0;
    const [attack, pitch, crash, clash] = view.players[0].hand as [CardView, CardView, CardView, CardView];
    view.phase = "defend";
    view.priorityPlayer = 0;
    view.pendingDecision = { player: 0, kind: "defend", prompt: "Choose defenders" };
    view.chain = [{
      attackingCard: { instanceId: 96_031, cardId: "SBR013", owner: 1 },
      defendingCards: [],
      attackValue: 7,
      defenseValue: 0,
      onHitEffects: [{ sourceCardId: "SBR013", text: "Put a card from hand on top of deck" }],
      damage: 7,
      resolved: false,
      reactions: [],
    }];
    const legal: GameIntent[] = [
      { kind: "defend", instanceIds: [] },
      { kind: "defend", instanceIds: [crash.instanceId] },
      { kind: "defend", instanceIds: [clash.instanceId] },
      { kind: "defend", instanceIds: [crash.instanceId, clash.instanceId] },
      { kind: "defend", instanceIds: [attack.instanceId, crash.instanceId] },
      { kind: "defend", instanceIds: [pitch.instanceId, crash.instanceId] },
    ];

    const intent = chooseBravoIntent({ seat: 0, view, legal, cards: cardData });
    expect(intent.kind).toBe("defend");
    if (intent.kind !== "defend") return;
    expect(intent.instanceIds).toHaveLength(2);
    expect(intent.instanceIds).toContain(crash.instanceId);
    expect(intent.instanceIds).not.toContain(attack.instanceId);
  });

  it("blocks lethal with spare hand cards instead of falling to one life", () => {
    const state = createGame({
      decklists: [bravoDeck(), decklists.dorinthea],
      cards: cardData,
      scripts,
      seed: 9604,
      startPlayer: 1,
    });
    replaceHand(state, 0, ["SBR023", "SBR024", "SBR013", "SBR015"]);
    state.players[0]!.life = 7;
    // Pummel is frozen through Bravo's next turn, so it funds no line.
    state.players[0]!.arsenal = [{
      instanceId: state.nextInstanceId++,
      cardId: "SBR020",
      owner: 0,
      faceDown: true,
      scriptState: { frozenUntilTurn: state.turn + 2 },
    }];
    const view = projectStateFor(state, 0);
    expect(view.players[0].arsenal[0]?.frozen).toBe(true);
    const gauntlets = Object.values(view.players[0].equipment)
      .find((card) => cardData[card?.cardId ?? ""]?.name === "Blade Beckoner Gauntlets")!;
    const [blue, , red] = view.players[0].hand as [CardView, CardView, CardView, CardView];
    view.phase = "defend";
    view.priorityPlayer = 0;
    view.pendingDecision = { player: 0, kind: "defend", prompt: "Choose defenders" };
    view.chain = [{
      attackingCard: { instanceId: 96_041, cardId: "AST011", owner: 1 },
      defendingCards: [],
      attackValue: 7,
      defenseValue: 0,
      damage: 7,
      resolved: false,
      reactions: [],
    }];
    const legal: GameIntent[] = [
      { kind: "defend", instanceIds: [gauntlets.instanceId] },
      { kind: "defend", instanceIds: [gauntlets.instanceId, blue.instanceId] },
      { kind: "defend", instanceIds: [gauntlets.instanceId, red.instanceId] },
    ];

    expect(chooseBravoIntent({ seat: 0, view, legal, cards: cardData })).toEqual(legal[1]);
  });

  it("ignores an arsenal card that stays frozen through its next turn", () => {
    const state = createGame({
      decklists: [bravoDeck(), decklists.dorinthea],
      cards: cardData,
      scripts,
      seed: 9605,
      startPlayer: 1,
    });
    replaceHand(state, 0, ["SBR023", "SBR024", "SBR013"]);
    const pummel = { instanceId: state.nextInstanceId++, cardId: "SBR020", owner: 0 as const, faceDown: true };
    const damageWithPummelUntil = (unfreezeTurn: number | undefined) => {
      state.players[0]!.arsenal = [{ ...pummel, ...(unfreezeTurn ? { scriptState: { frozenUntilTurn: unfreezeTurn } } : {}) }];
      const input = inputFor(state, []);
      const me = input.view.players[0];
      return handDamage([...me.hand, ...me.arsenal], input, () => ({ name: "frozen-test" }));
    };

    const unfrozen = damageWithPummelUntil(undefined);
    expect(damageWithPummelUntil(state.turn + 1)).toBe(unfrozen);
    expect(damageWithPummelUntil(state.turn + 2)).toBeLessThan(unfrozen);
  });

  it("blocks Phantasm with only the six-power attack that destroys it", () => {
    const state = createGame({
      decklists: [bravoDeck(), decklists.dorinthea],
      cards: cardData,
      scripts,
      seed: 9603,
      startPlayer: 1,
    });
    replaceHand(state, 0, ["SBR013", "SBR023", "SBR022", "MPG047"]);
    const view = projectStateFor(state, 0);
    view.players[0].arsenal = [];
    view.players[0].arsenalCount = 0;
    const [phantasmBlocker, , crash] = view.players[0].hand as [CardView, CardView, CardView, CardView];
    const [armorA, armorB] = Object.values(view.players[0].equipment)
      .filter((card): card is CardView => card !== undefined && (card.defense ?? 0) > 0);
    view.phase = "defend";
    view.priorityPlayer = 0;
    view.pendingDecision = {
      player: 0,
      kind: "defend",
      prompt: "Choose defenders",
      defenderDefense: [{
        instanceId: phantasmBlocker.instanceId, defense: phantasmBlocker.defense ?? 0, attack: 8, triggersPhantasm: true,
      }],
    };
    view.chain = [{
      attackingCard: { instanceId: 96_032, cardId: "MON098", owner: 1 },
      defendingCards: [],
      attackValue: 8,
      defenseValue: 0,
      damage: 8,
      resolved: false,
      reactions: [],
    }];
    const legal: GameIntent[] = [
      { kind: "defend", instanceIds: [phantasmBlocker.instanceId] },
      { kind: "defend", instanceIds: [phantasmBlocker.instanceId, crash.instanceId] },
      { kind: "defend", instanceIds: [phantasmBlocker.instanceId, armorA!.instanceId, armorB!.instanceId] },
      { kind: "defend", instanceIds: [phantasmBlocker.instanceId, crash.instanceId, armorA!.instanceId] },
    ];

    expect(chooseBravoIntent({ seat: 0, view, legal, cards: cardData })).toEqual(legal[0]);
  });

  it("does not count on Phantasm when the engine says the defender no longer triggers it", () => {
    const state = createGame({
      decklists: [bravoDeck(), decklists.dorinthea],
      cards: cardData,
      scripts,
      seed: 9603,
      startPlayer: 1,
    });
    replaceHand(state, 0, ["SBR030", "SBR023", "SBR022", "MPG047"]);
    const view = projectStateFor(state, 0);
    view.players[0].arsenal = [];
    view.players[0].arsenalCount = 0;
    const [flatten, blocker] = view.players[0].hand as [CardView, CardView, CardView, CardView];
    view.phase = "defend";
    view.priorityPlayer = 0;
    view.pendingDecision = {
      player: 0,
      kind: "defend",
      prompt: "Choose defenders",
      defenderDefense: [{ instanceId: flatten.instanceId, defense: 3, attack: 7 }],
    };
    view.chain = [{
      attackingCard: { instanceId: 96_033, cardId: "MON008", owner: 1 },
      defendingCards: [],
      attackValue: 7,
      defenseValue: 0,
      damage: 7,
      resolved: false,
      reactions: [],
    }];
    const legal: GameIntent[] = [
      { kind: "defend", instanceIds: [flatten.instanceId] },
      { kind: "defend", instanceIds: [flatten.instanceId, blocker.instanceId] },
    ];
    const destroyed = chooseBravoIntent({
      seat: 0,
      view: {
        ...view,
        pendingDecision: {
          ...view.pendingDecision,
          defenderDefense: [{ instanceId: flatten.instanceId, defense: 3, attack: 7, triggersPhantasm: true }],
        },
      },
      legal,
      cards: cardData,
    });

    expect(destroyed).toEqual(legal[0]);
    expect(chooseBravoIntent({ seat: 0, view, legal, cards: cardData })).toEqual(legal[1]);
  });

  it("blocks Static Shock for three instead of saving that card to pitch for AB1", () => {
    const state = createGame({
      decklists: [bravoDeck(), decklists.dorinthea],
      cards: cardData,
      scripts,
      seed: 9606,
      startPlayer: 1,
    });
    replaceHand(state, 0, ["SBR022", "SBR023", "SBR024", "MPG047"]);
    const view = projectStateFor(state, 0);
    const blocker = view.players[0].hand[1]!;
    expect(blocker.defense ?? cardData[blocker.cardId]?.defense).toBe(3);
    view.phase = "defend";
    view.priorityPlayer = 0;
    view.pendingDecision = { player: 0, kind: "defend", prompt: "Choose defenders" };
    view.chain = [{
      attackingCard: { instanceId: 96_061, cardId: "SBA022", owner: 1 },
      defendingCards: [],
      attackValue: 4,
      defenseValue: 0,
      onHitEffects: [{
        sourceCardId: "SBA022",
        text: "When this hits, deal 1 arcane damage.",
        impact: { damage: 1 },
      }],
      damage: 4,
      resolved: false,
      reactions: [],
    }];
    const legal: GameIntent[] = [
      { kind: "defend", instanceIds: [] },
      { kind: "stage-defenders", instanceIds: [blocker.instanceId] },
    ];

    expect(chooseBravoIntent({ seat: 0, view, legal, cards: cardData })).toEqual({
      kind: "stage-defenders",
      instanceIds: [blocker.instanceId],
    });
  });

  it.each(["Blaze, Firemind", "Kano, Dracai of Aether"])(
    "keeps a two-card attack but does not spend its blue on Bravo into %s",
    (heroName) => {
      const state = createGame({
        decklists: [bravoDeck(), decklists.dorinthea],
        cards: cardData,
        scripts,
        seed: 9607,
        startPlayer: 0,
      });
      state.turn = 2;
      replaceHand(state, 0, ["SBR013", "SBR023", "SBR022", "MPG047"]);
      state.players[0]!.arsenal = [{
        instanceId: state.nextInstanceId++,
        cardId: "SBR013",
        owner: 0,
        faceDown: true,
      }];
      const view = projectStateFor(state, 0);
      view.players[1].heroName = heroName;
      const legal = legalIntents(state, 0);
      const intent = chooseBravoIntent({ seat: 0, view, legal, cards: cardData });

      expect(intent.kind).toBe("play-from-arsenal");
      if (intent.kind !== "play-from-arsenal") return;
      expect(intent.instanceId).toBe(view.players[0].arsenal[0]!.instanceId);
      expect(intent.pitchInstanceIds).toEqual([view.players[0].hand[1]!.instanceId]);
    },
  );

  it.each(["Blaze, Firemind", "Kano, Dracai of Aether"])(
    "pays the full available AB3 and pitches a blue into %s",
    (heroName) => {
      const state = createGame({
        decklists: [bravoDeck(), decklists.dorinthea],
        cards: cardData,
        scripts,
        seed: 9608,
        startPlayer: 1,
      });
      replaceHand(state, 0, ["SBR013", "SBR023", "SBR022"]);
      const view = projectStateFor(state, 0);
      view.players[1].heroName = heroName;
      view.players[0].life = 2;
      view.pendingDecision = {
        player: 0,
        kind: "choose-target",
        prompt: "Arcane Barrier: you would be dealt 4 arcane damage — pay {r} to prevent that much?",
        promptMessage: {
          id: "engine.decision.damage.arcane.barrier",
          values: { amount: 4 },
        },
        options: ["pay 0", "pay 1", "pay 2", "pay 3"],
      };
      let legal: GameIntent[] = view.pendingDecision.options!.map((optionId) => ({
        kind: "choose",
        optionId,
      }));
      expect(chooseBravoIntent({ seat: 0, view, legal, cards: cardData }))
        .toEqual({ kind: "choose", optionId: "pay 3" });

      const [red, blue, block] = view.players[0].hand;
      view.pendingDecision = {
        player: 0,
        kind: "choose-target",
        prompt: "Pitch cards to pay 3 for Arcane Barrier (3 more needed)",
        promptMessage: {
          id: "engine.decision.damage.arcane.barrier.pay",
          values: { total: 3, need: 3 },
        },
        options: [String(red!.instanceId), String(blue!.instanceId), String(block!.instanceId)],
        optionCards: [red!, blue!, block!],
      };
      legal = [red!, blue!, block!].map((card) => ({
        kind: "choose",
        optionId: String(card.instanceId),
      }));
      expect(chooseBravoIntent({ seat: 0, view, legal, cards: cardData })).toEqual({
        kind: "choose",
        optionId: String(blue!.instanceId),
      });
    },
  );

  it.each(["Blaze, Firemind", "Kano, Dracai of Aether"])(
    "plays Oasis before a visible four arcane damage packet from %s",
    (heroName) => {
      const state = createGame({
        decklists: [bravoDeck(), decklists.dorinthea],
        cards: cardData,
        scripts,
        seed: 9609,
        startPlayer: 1,
      });
      replaceHand(state, 0, ["SLY019", "SBR023"]);
      const view = projectStateFor(state, 0);
      view.players[1].heroName = heroName;
      view.phase = "action";
      view.priorityPlayer = 0;
      view.pendingDecision = {
        player: 0,
        kind: "priority-window",
        prompt: "Priority window",
      };
      const [oasis, blue] = view.players[0].hand;
      const damageSource: CardView = {
        instanceId: 96_091,
        cardId: "SBZ013",
        owner: 1,
      };
      view.stack = [{
        card: damageSource,
        seat: 1,
        label: "Aether Spindle",
        optional: false,
      }];
      const legal: GameIntent[] = [
        { kind: "pass" },
        {
          kind: "play-card",
          instanceId: oasis!.instanceId,
          pitchInstanceIds: [blue!.instanceId],
        },
      ];

      expect(chooseBravoIntent({ seat: 0, view, legal, cards: cardData })).toEqual({
        kind: "play-card",
        instanceId: oasis!.instanceId,
        pitchInstanceIds: [blue!.instanceId],
      });

      view.pendingDecision = {
        player: 0,
        kind: "choose-target",
        prompt: "Oasis Respite: target which hero?",
        promptMessage: { id: "card.sly.oasis.hero.choose" },
        options: ["opposing hero", "your hero"],
      };
      expect(chooseBravoIntent({
        seat: 0,
        view,
        legal: view.pendingDecision.options!.map((optionId) => ({ kind: "choose", optionId })),
        cards: cardData,
      })).toEqual({ kind: "choose", optionId: "your hero" });

      view.pendingDecision = {
        player: 0,
        kind: "choose-target",
        prompt: "Prevent the next 4 damage from which source?",
        promptMessage: { id: "card.sly.damage.source.choose", values: { amount: 4 } },
        options: [String(view.players[1].heroInstanceId), String(damageSource.instanceId)],
      };
      expect(chooseBravoIntent({
        seat: 0,
        view,
        legal: view.pendingDecision.options!.map((optionId) => ({ kind: "choose", optionId })),
        cards: cardData,
      })).toEqual({ kind: "choose", optionId: String(damageSource.instanceId) });
    },
  );

  it("does not stack a second Oasis on an attack the first already covers", () => {
    const state = createGame({
      decklists: [bravoDeck(), decklists.dorinthea],
      cards: cardData,
      scripts,
      seed: 9610,
      startPlayer: 1,
    });
    replaceHand(state, 0, ["SLY019", "SBR032"]);
    const view = projectStateFor(state, 0);
    view.phase = "layer";
    view.priorityPlayer = 0;
    view.pendingDecision = { player: 0, kind: "priority-window", prompt: "Priority window" };
    const [oasis, blue] = view.players[0].hand;
    const attack: CardView = { instanceId: 96_101, cardId: "OMN219", owner: 1 };
    view.chain = [{
      attackingCard: attack,
      defendingCards: [],
      attackValue: 4,
      defenseValue: 0,
      damage: 4,
      resolved: false,
      onStack: true,
      reactions: [],
    }];
    view.stack = [{ card: attack, seat: 1, label: "Conflicting Thoughts", optional: false }];
    const legal: GameIntent[] = [
      { kind: "pass" },
      { kind: "play-card", instanceId: oasis!.instanceId, pitchInstanceIds: [blue!.instanceId] },
    ];
    expect(chooseBravoIntent({ seat: 0, view, legal, cards: cardData })).toEqual(legal[1]);

    view.stack = [
      ...view.stack,
      { card: { instanceId: 96_102, cardId: "SLY019", owner: 0 }, seat: 0, label: "Oasis Respite", optional: false },
    ];
    expect(chooseBravoIntent({ seat: 0, view, legal, cards: cardData })).toEqual({ kind: "pass" });
  });

  it("does not block an attack its established prevention already covers", () => {
    const state = createGame({
      decklists: [bravoDeck(), decklists.dorinthea],
      cards: cardData,
      scripts,
      seed: 9611,
      startPlayer: 1,
    });
    replaceHand(state, 0, ["SBR032", "SBR031"]);
    const view = projectStateFor(state, 0);
    const [quake, macho] = view.players[0].hand as [CardView, CardView];
    view.phase = "defend";
    view.priorityPlayer = 0;
    view.pendingDecision = { player: 0, kind: "defend", prompt: "Choose defenders" };
    view.chain = [{
      attackingCard: { instanceId: 96_111, cardId: "OMN219", owner: 1 },
      defendingCards: [],
      attackValue: 7,
      defenseValue: 0,
      damage: 7,
      resolved: false,
      reactions: [],
    }];
    const legal: GameIntent[] = [
      { kind: "defend", instanceIds: [] },
      { kind: "defend", instanceIds: [quake.instanceId] },
      { kind: "defend", instanceIds: [macho.instanceId] },
      { kind: "defend", instanceIds: [quake.instanceId, macho.instanceId] },
    ];
    expect(chooseBravoIntent({ seat: 0, view, legal, cards: cardData })).not.toEqual(legal[0]);

    view.chain[0]!.damageToPrevent = 8;
    expect(chooseBravoIntent({ seat: 0, view, legal, cards: cardData })).toEqual(legal[0]);
  });

  it("uses Pummel when +4 secures a crush hit", () => {
    const state = createGame({
      decklists: [bravoDeck(), decklists.dorinthea],
      cards: cardData,
      scripts,
      seed: 9604,
      startPlayer: 0,
    });
    replaceHand(state, 0, ["SBR020", "SBR023"]);
    state.turn = 2;
    const view = projectStateFor(state, 0);
    const [pummel, blue] = view.players[0].hand;
    view.phase = "reaction";
    view.priorityPlayer = 0;
    view.pendingDecision = { player: 0, kind: "attack-reaction", prompt: "Attack reactions" };
    view.chain = [{
      attackingCard: { instanceId: 96_041, cardId: "SBR013", owner: 0 },
      defendingCards: [],
      attackValue: 7,
      defenseValue: 7,
      damage: 0,
      resolved: false,
      reactions: [],
    }];
    const legal: GameIntent[] = [
      { kind: "pass" },
      { kind: "play-card", instanceId: pummel!.instanceId, pitchInstanceIds: [blue!.instanceId] },
    ];

    const intent = chooseBravoIntent({ seat: 0, view, legal, cards: cardData });
    expect(intent).toMatchObject({ kind: "play-card", instanceId: pummel!.instanceId });

  });
});
