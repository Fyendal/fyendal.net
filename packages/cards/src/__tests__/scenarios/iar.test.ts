import { describe, expect, it } from "vitest";
import { actionCandidates, applyIntent, legalIntents, projectStateFor } from "@fyendal/engine";
import { cardData, isImplemented } from "../../index.js";
import { functionalKeyOf } from "../../functional.js";
import { scenario } from "../harness.js";

const NO_EQUIPMENT = { head: null, chest: null, arms: null, legs: null } as const;
const RUNECHANT_ID = "ARC112";

function chargeWithoutSettling(game: ReturnType<typeof scenario>, key: string): void {
  const card = game.state.players[0]!.hand.find((c) => functionalKeyOf(cardData[c.cardId]!) === key)!;
  game.doRaw({ kind: "choose", optionId: String(card.instanceId) });
}

function boardNames(game: ReturnType<typeof scenario>, seat: number): string[] {
  return game.state.players[seat]!.board.map((card) => cardData[card.cardId]!.name);
}

describe("IAR cards", () => {
  it("Shadowrealm Harvester's overpower counts Burn Up // Shock as an action defender", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        heroKey: "baalghor, omen of the end|0",
        board: ["gate to i'arathael|0"],
        banish: ["shadowrealm harvester|1"],
        resources: 3,
        equipment: NO_EQUIPMENT,
      },
      {
        hero: "dorinthea",
        heroKey: "briar|0",
        hand: ["burn up // shock|1", "lightning surge|1"],
        equipment: NO_EQUIPMENT,
      },
    ] });
    g.activate("gate to i'arathael|0", { targetCard: "shadowrealm harvester|1" })
      .play("shadowrealm harvester|1", { fromZone: "banish" });
    expect(projectStateFor(g.state, 1).chain.at(-1)?.overpower).toBe(true);

    const [split, action] = g.state.players[1]!.hand;
    g.doRaw({ kind: "stage-defenders", instanceIds: [split!.instanceId] });
    expect(legalIntents(g.state, 1)).not.toContainEqual({
      kind: "stage-defenders", instanceIds: [action!.instanceId],
    });
    for (const kind of ["stage-defenders", "defend"] as const) {
      expect(applyIntent(g.state, 1, {
        kind, instanceIds: [split!.instanceId, action!.instanceId],
      })).toMatchObject({ ok: false, error: expect.stringContaining("Overpower") });
    }
    g.blockWith("burn up // shock|1");
    expect(g.state.chain.at(-1)?.defendingCards.map((card) => card.cardId)).toEqual([split!.cardId]);
  });

  it("registers every IAR card as implemented", () => {
    const cards = Object.values(cardData).filter((card) => card.set === "IAR");
    expect(cards.length).toBeGreaterThan(0);
    expect(cards.every(isImplemented)).toBe(true);
  });

  it("Forsaken Strike is a yellow zero-cost attack", () => {
    expect(cardData.IAR057).toMatchObject({ pitch: 2, cost: 0 });
  });

  it("Hex Gauntlet cannot be activated over an automatic End Phase Blood Debt trigger", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        life: 20,
        banish: ["grimoire of the haunt|0"],
        equipment: { ...NO_EQUIPMENT, arms: "hex gauntlet|0" },
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.passActionPhase();
    expect(g.state.pendingDecision?.kind).not.toBe("priority-window");
    expect(g.state.stack).toHaveLength(0);
    expect(g.state.players[0]!.equipment.arms).toBeDefined();
    expect(g.state.players[0]!.banish.find((card) => card.cardId === "DTD136")?.faceDown)
      .not.toBe(true);
    g.expectLife(0, 19).expectTurn(2);
  });

  it.each([
    ["red", "shadowrealm strength|1", 10],
    ["yellow", "shadowrealm swiftness|2", 13],
  ])("Shadowrealm Strength/Swiftness (%s) recovers a face-up zombie and buffs the next attack", (
    _color,
    strength,
    expectedLife,
  ) => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: [strength, "raging onslaught|1"],
        banish: ["restless cleric|1"],
        resources: 3,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play(strength).chooseCard("restless cleric|1");
    expect(g.state.players[0]!.graveyard).toContainEqual(
      expect.objectContaining({ cardId: "IAR084" }),
    );
    expect(g.state.players[0]!.actionPoints).toBe(1);

    g.play("raging onslaught|1").blockWith().settle().expectLife(1, expectedLife);
  });

  it("Shadowrealm Strength cannot choose a face-down banished card", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["shadowrealm strength|1", "raging onslaught|1"],
        banishFaceDown: ["restless cleric|1"],
        resources: 3,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("shadowrealm strength|1");
    expect(g.state.pendingDecision).toBeNull();
    expect(g.state.players[0]!.banish).toContainEqual(
      expect.objectContaining({ cardId: "IAR084", faceDown: true }),
    );

    g.play("raging onslaught|1").blockWith().settle().expectLife(1, 13);
  });

  it("Shadowrealm Swiftness gives an already-controlled ally's next attack go again", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["shadowrealm swiftness|2"],
        banish: ["corrupted corpse|0"],
        board: ["restless magister|1"],
        resources: 1,
        weapons: ["vox necropolis|0"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("shadowrealm swiftness|2")
      .chooseCard("corrupted corpse|0")
      .activate("restless magister|1")
      .blockWith()
      .settle()
      .expectLife(1, 17)
      .expectAP(0, 1);
  });

  it("Malignant Migration cannot choose a face-down banished card", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["malignant migration|1", "restless cleric|1"],
        banish: ["corrupted corpse|0"],
        banishFaceDown: ["restless templar|1"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });
    const faceUp = g.state.players[0]!.banish.find((card) => card.cardId === "IAR090")!;
    const faceDown = g.state.players[0]!.banish.find((card) => card.cardId === "IAR059")!;

    g.play("malignant migration|1").chooseCard("restless cleric|1");

    expect(g.state.pendingDecision).toMatchObject({
      chooseHook: "iar-malignant-recover",
      options: [String(faceUp.instanceId)],
    });
    expect(g.state.pendingDecision?.options).not.toContain(String(faceDown.instanceId));

    g.chooseCard("corrupted corpse|0");
    expect(g.state.players[0]!.graveyard).toContainEqual(
      expect.objectContaining({ instanceId: faceUp.instanceId }),
    );
    expect(g.state.players[0]!.banish).toContainEqual(
      expect.objectContaining({ instanceId: faceDown.instanceId, faceDown: true }),
    );
  });

  it("Restless Cleric gains life and then loses base life to Decay", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        life: 18,
        board: ["restless cleric|1"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.activate("restless cleric|1").expectLife(0, 19);
    expect(g.state.players[0]!.actionPoints).toBe(1);

    g.endTurn();
    expect(g.state.players[0]!.board[0]).toEqual(expect.objectContaining({
      life: 2,
      scriptState: expect.objectContaining({ lifePenalty: 1 }),
    }));
  });

  it("Restless Magister banishes only when its own attack hits", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["raging onslaught|1", "titanium bauble|3"],
        board: ["restless magister|1"],
        weapons: ["vox necropolis|0"],
        resources: 3,
        equipment: NO_EQUIPMENT,
      },
      {
        hero: "dorinthea",
        life: 20,
        hand: ["sink below|1", "snatch|1"],
        equipment: NO_EQUIPMENT,
      },
    ] });

    g.activate("restless magister|1")
      .blockWith()
      .settle()
      .chooseCard("sink below|1");

    expect(g.state.players[1]!.banish).toHaveLength(1);

    g.doRaw({ kind: "close-chain" }).endTurn().endTurn();
    g.play("raging onslaught|1", { pitch: ["titanium bauble|3"] }).blockWith().settle();

    expect(g.state.pendingDecision).toBeNull();
    expect(g.state.players[1]!.banish).toHaveLength(1);
  });

  it("Restless Quartermaster banishes only when its own attack hits", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["raging onslaught|1", "titanium bauble|3"],
        board: ["restless quartermaster|1"],
        weapons: ["vox necropolis|0"],
        resources: 3,
        equipment: NO_EQUIPMENT,
      },
      {
        hero: "dorinthea",
        life: 20,
        arsenal: ["sink below|1", "snatch|1"],
        equipment: NO_EQUIPMENT,
      },
    ] });

    g.activate("restless quartermaster|1")
      .blockWith()
      .settle()
      .chooseCard("sink below|1");

    expect(g.state.players[1]!.banish).toHaveLength(1);

    g.doRaw({ kind: "close-chain" }).endTurn().endTurn();
    g.play("raging onslaught|1", { pitch: ["titanium bauble|3"] }).blockWith().settle();

    expect(g.state.pendingDecision).toBeNull();
    expect(g.state.players[1]!.banish).toHaveLength(1);
    expect(g.state.players[1]!.arsenal).toHaveLength(1);
  });

  it.each(["restless cleric|1", "restless corporal|1"])(
    "%s consumes an action point when played because only its activated ability has go again",
    (ally) => {
      const g = scenario({ seats: [
        {
          hero: "rhinar",
          hand: [ally],
          equipment: NO_EQUIPMENT,
        },
        { hero: "dorinthea", equipment: NO_EQUIPMENT },
      ] });

      g.play(ally).expectAP(0, 0);
    },
  );

  it("Seven Sin Nebula unlocks after a banished-zone play and creates a Runechant on hit", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        banish: ["invert existence|3"],
        weapons: ["seven sin nebula|0"],
        resources: 2,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("invert existence|3", { fromZone: "banish" });
    g.attackWithWeapon("seven sin nebula|0").blockWith().settle().expectLife(1, 17);

    expect(g.state.players[0]!.board).toContainEqual(
      expect.objectContaining({ cardId: RUNECHANT_ID }),
    );
  });

  it("Usurp the Shadow Throne turns face-up banished cards down and swings life", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        life: 20,
        hand: ["usurp the shadow throne|3"],
        resources: 13,
        equipment: NO_EQUIPMENT,
      },
      {
        hero: "dorinthea",
        life: 20,
        banish: ["raging onslaught|1", "raging onslaught|2"],
        banishFaceDown: ["raging onslaught|3"],
        equipment: NO_EQUIPMENT,
      },
    ] });

    g.play("usurp the shadow throne|3").blockWith().settle();

    expect(g.state.players[1]!.banish.every((card) => card.faceDown)).toBe(true);
    g.expectLife(0, 22).expectLife(1, 5);
  });

  it("Otherworldly Sins creates a Runechant and buffs a matching next attack", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["otherworldly sins|1", "rift bind|1"],
        resources: 2,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("otherworldly sins|1");
    expect(g.state.players[0]!.board).toContainEqual(
      expect.objectContaining({ cardId: RUNECHANT_ID }),
    );

    g.play("rift bind|1").blockWith().settle().expectLife(1, 13);
  });

  it("Baalghor banishes pitched cards", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        heroKey: "baalghor, omen of the end|0",
        hand: ["raging onslaught|1", "titanium bauble|3"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.play("raging onslaught|1", { pitch: ["titanium bauble|3"], settle: false });

    expect(g.state.players[0]!.pitch).toHaveLength(0);
    expect(g.state.players[0]!.banish).toEqual([
      expect.objectContaining({ cardId: "DVR027" }),
    ]);
  });

  it("Baalghor gives attack actions played from banish +3 power", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        heroKey: "baalghor, omen of the end|0",
        banish: ["rift bind|1"],
        resources: 1,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("rift bind|1", { fromZone: "banish" }).blockWith().settle().expectLife(1, 14);
  });

  it("Gate to i'Arathael grants its chosen blood-debt action play access", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        heroKey: "baalghor, omen of the end|0",
        board: ["gate to i'arathael|0"],
        banish: ["rift bind|1"],
        resources: 1,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.activate("gate to i'arathael|0", { targetCard: "rift bind|1" });

    expect(g.state.players[0]!.banish[0]?.playableFrom).toContain("banish");
    expect(g.state.players[0]!.board).toHaveLength(0);
  });

  it("Gate declares its target before Baalghor banishes the pitched card", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        heroKey: "baalghor, omen of the end|0",
        board: ["gate to i'arathael|0"],
        hand: ["shadowrealm harvester|1"],
        banish: ["rift bind|1"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    const player = g.state.players[0]!;
    const pitched = player.hand[0]!;
    const existingTarget = player.banish[0]!;
    const gate = player.board[0]!;
    const gateTargets = legalIntents(g.state, 0).flatMap((intent) =>
      intent.kind === "activate-ability" &&
        intent.sourceInstanceId === gate.instanceId &&
        intent.pitchInstanceIds.includes(pitched.instanceId)
        ? [intent.targetCardInstanceId]
        : []
    );
    expect(gateTargets).toEqual([existingTarget.instanceId]);
    expect(applyIntent(g.state, 0, {
      kind: "activate-ability",
      sourceInstanceId: gate.instanceId,
      pitchInstanceIds: [pitched.instanceId],
      targetCardInstanceId: pitched.instanceId,
    })).toMatchObject({ ok: false, error: "not a legal card target" });

    g.activate("gate to i'arathael|0", {
      pitch: ["shadowrealm harvester|1"],
      targetCard: "rift bind|1",
    });

    const resolvedPlayer = g.state.players[0]!;
    expect(resolvedPlayer.banish.find((card) => card.instanceId === pitched.instanceId)?.playableFrom)
      .toBeUndefined();
    expect(resolvedPlayer.banish.find((card) => card.instanceId === existingTarget.instanceId)?.playableFrom)
      .toContain("banish");
  });

  it("Soul of Existence pitches for 4 and its trigger costs 1 life", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        life: 20,
        hand: ["beckoning hunger|1", "soul of existence|4"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("beckoning hunger|1", { pitch: ["soul of existence|4"] })
      .blockWith()
      .settle()
      .expectLife(0, 19)
      .expectLife(1, 13);

    expect(g.state.players[0]!.resources).toBe(1);
  });

  it("Usurp replaces a specialized Runechant after the attack is played", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["demonbound gloomblade|1"],
        board: ["runechant of pride|2"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("demonbound gloomblade|1").chooseCard("runechant of pride|2")
      .blockWith()
      .settle()
      .expectLife(1, 14)
      .expectInZone(0, "runechant|0", "board");

    expect(g.state.players[0]!.flags.usurpedThisTurn).toBe(true);
  });

  it("Runic Reaving can be discarded at instant speed to create a Runechant", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["runic reaving|1"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.activate("runic reaving|1");

    expect(g.state.players[0]!.graveyard).toContainEqual(
      expect.objectContaining({ cardId: "IAR149" }),
    );
    expect(g.state.players[0]!.board).toContainEqual(
      expect.objectContaining({ cardId: RUNECHANT_ID }),
    );
  });

  it("Runic Disposition can be discarded at instant speed to create a Runechant", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["runic disposition|1"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.activate("runic disposition|1")
      .expectInZone(0, "runic disposition|1", "graveyard")
      .expectInZone(0, "runechant|0", "board");
  });

  it("Runic Reaving usurps a Runechant for +2 power", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["runic reaving|1"],
        board: ["runechant|0"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("runic reaving|1")
      .chooseCard("runechant|0")
      .blockWith()
      .settle()
      .expectLife(1, 14);

    expect(g.state.players[0]!.board).toHaveLength(0);
  });

  it("Runic Reaving does not trigger the Runechant created by usurping Sloth", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["runic reaving|1"],
        board: ["runechant of sloth|2"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("runic reaving|1")
      .chooseCard("runechant of sloth|2")
      .blockWith()
      .settle()
      .expectLife(1, 14)
      .expectAP(0, 1)
      .expectInZone(0, "runechant|0", "board");
  });

  it("Deathly Delight destroys Sloth without usurping it or gaining go again", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["deathly delight|1"],
        board: ["runechant of sloth|2"],
        resources: 2,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("deathly delight|1")
      .blockWith()
      .settle()
      .expectLife(1, 15)
      .expectAP(0, 0)
      .expectInZone(0, "runechant of sloth|2", "graveyard")
      .expectInZone(0, "runechant|0", "board");

    expect(g.state.players[0]!.flags.usurpedThisTurn).not.toBe(true);
    expect(boardNames(g, 0)).toEqual(["Runechant"]);
  });

  it("Become the Shadow Lord and Open the Gate each create their Gate", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["become the shadow lord|3", "open the gate to i'arathael|1"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.play("become the shadow lord|3").chooseCard("open the gate to i'arathael|1");

    expect(g.state.players[0]!.banish).toContainEqual(
      expect.objectContaining({ cardId: "IAR166" }),
    );
    expect(g.state.players[0]!.board.filter((card) => card.cardId === "IAR222")).toHaveLength(2);
  });

  it.each([
    ["open the gate to i'arathael|1", "IAR222"],
    ["beckoning hunger|1", "IAR221"],
  ])("%s creates its token when it hits an ally", (attack, tokenId) => {
    const g = scenario({ seats: [
      { hero: "rhinar", hand: [attack], resources: 3, equipment: NO_EQUIPMENT },
      { hero: "dorinthea", board: ["restless cleric|1"], equipment: NO_EQUIPMENT },
    ] });

    g.play(attack, { targetAlly: "restless cleric|1" });

    expect(g.state.players[0]!.board.filter((card) => card.cardId === tokenId)).toHaveLength(1);
  });

  it("Become the Shadow Lord banishes from hand only when its layer resolves", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        heroKey: "viserai, the forsaken|0",
        hand: ["become the shadow lord|3", "cull|1", "runic reaving|1"],
        deck: ["bounding demigon|1", "bounding demigon|1"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.play("become the shadow lord|3", { settle: false });

    expect(g.state.pendingDecision?.kind).toBe("priority-window");
    expect(g.state.players[0]!.banish).toHaveLength(0);
    expect(g.state.players[0]!.board).toHaveLength(0);

    g.passPriority().passPriority();

    expect(g.state.pendingDecision?.kind).toBe("choose-target");
    expect(g.state.stack[0]?.card?.cardId).toBe("IAR113");
    const cull = g.state.players[0]!.hand.find((card) => card.cardId === "HNT259")!;
    g.doRaw({ kind: "choose", optionId: String(cull.instanceId) });

    expect(g.state.stack.some((layer) => layer.card?.cardId === "IAR113")).toBe(false);
    expect(g.state.players[0]!.graveyard).toContainEqual(
      expect.objectContaining({ cardId: "IAR113" }),
    );
    expect(g.state.stack[0]?.label).toContain("Banish the top card");

    g.activate("runic reaving|1", { settle: false }).settle();

    expect(g.state.stack).toHaveLength(0);
    expect(g.state.players[0]!.graveyard).toContainEqual(
      expect.objectContaining({ cardId: "IAR149" }),
    );
    expect(g.state.players[0]!.banish).toHaveLength(3);
  });

  it("Become the Shadow Lord can resolve with no other card in hand", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["become the shadow lord|3"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.play("become the shadow lord|3");

    expect(g.state.stack).toHaveLength(0);
    expect(g.state.players[0]!.graveyard).toContainEqual(
      expect.objectContaining({ cardId: "IAR113" }),
    );
    expect(g.state.players[0]!.actionPoints).toBe(1);
  });

  it("Pull from Beyond creates a Gate when the post-opt top card matches", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["pull from beyond|1"],
        deck: ["raging onslaught|1", "raging onslaught|3"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.play("pull from beyond|1").chooseOption("pass");

    expect(g.state.players[0]!.banish).toHaveLength(1);
    expect(g.state.players[0]!.board).toContainEqual(
      expect.objectContaining({ cardId: "IAR222" }),
    );
  });

  it("Viserai traverses after creating the third Runechant", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        heroKey: "viserai, between worlds|0",
        hand: ["otherworldly sins|1", "otherworldly sins|1", "otherworldly sins|1"],
        deck: ["raging onslaught|1", "raging onslaught|2", "raging onslaught|3"],
        resources: 3,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.play("otherworldly sins|1")
      .play("otherworldly sins|1")
      .play("otherworldly sins|1");

    expect(g.state.players[0]!.heroCardId).toBe("IAR107B");
    expect(g.state.players[0]!.banish).toHaveLength(3);
    expect(g.state.players[0]!.life).toBe(20);
  });

  it("Viserai's Runechant ability uses a triggered layer", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        heroKey: "viserai, the forsaken|0",
        hand: ["runic reaving|1"],
        deck: ["raging onslaught|1"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.activate("runic reaving|1", { settle: false })
      .passPriority()
      .passPriority();

    expect(g.state.players[0]!.board).toContainEqual(
      expect.objectContaining({ cardId: RUNECHANT_ID }),
    );
    expect(g.state.players[0]!.banish).toHaveLength(0);
    expect(g.state.stack[0]?.label).toContain("Banish the top card");
    expect(g.state.pendingDecision?.kind).toBe("priority-window");

    g.passPriority().passPriority();

    expect(g.state.players[0]!.banish).toHaveLength(1);
    expect(g.state.players[0]!.heroCardId).toBe("IAR106");
  });

  it("Viserai banishes when a token copy of a specialized Runechant is created", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        heroKey: "viserai, the forsaken|0",
        hand: ["fractal creation|3", "runechant of pride|2"],
        deck: ["raging onslaught|1"],
        resources: 3,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.play("fractal creation|3", { settle: false })
      .react("runechant of pride|2")
      .blockWith()
      .settle()
      .chooseCard("runechant of pride|2");

    expect(boardNames(g, 0).filter((name) => name === "Runechant of Pride")).toHaveLength(2);
    expect(g.state.players[0]!.banish).toHaveLength(1);
  });

  it("Viserai, Usurper gives the first blood-debt attack go again", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        heroKey: "IAR107B",
        hand: ["open the gate to i'arathael|1"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("open the gate to i'arathael|1").blockWith().settle();

    expect(g.state.players[0]!.actionPoints).toBe(1);
  });

  it("Viserai, Usurper's go again shows on the chain before the attack is declared", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        heroKey: "IAR107B",
        hand: ["demonbound gloomblade|1", "runic reaving|1"],
        board: ["runechant|0"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    // Usurp's destroyed Runechant leaves its arcane trigger ahead of the attack-layer.
    g.play("demonbound gloomblade|1", { settle: false });
    const runechant = g.state.players[0]!.board.find((card) => card.cardId === RUNECHANT_ID)!;
    g.doRaw({ kind: "choose", optionId: String(runechant.instanceId) });

    expect(g.state.chain[0]?.flags.attackStepBegan).toBeUndefined();
    expect(projectStateFor(g.state, 0).chain[0]?.goAgain).toBe(true);
  });

  it("Viserai, Usurper gives go again when Malefic Incantation causes the traverse", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        heroKey: "viserai, the forsaken|0",
        hand: [
          "malefic incantation|1",
          "otherworldly sins|1",
          "otherworldly sins|1",
          "bloodsong gloomblade|1",
        ],
        deck: ["raging onslaught|1", "raging onslaught|2", "raging onslaught|3"],
        resources: 2,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 30, equipment: NO_EQUIPMENT },
    ] });

    g.play("malefic incantation|1")
      .play("otherworldly sins|1")
      .play("otherworldly sins|1")
      .play("bloodsong gloomblade|1")
      .chooseCard("runechant|0")
      .blockWith()
      .settle();

    expect(g.state.players[0]!.heroCardId).toBe("IAR106B");
    expect(g.state.players[0]!.actionPoints).toBe(1);
  });

  it("Viserai, Usurper gives go again when Murmuring Gloomblade creates the third Runechant mid attack", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        heroKey: "viserai, between worlds|0",
        hand: ["otherworldly sins|1", "otherworldly sins|1", "murmuring gloomblade|1"],
        deck: ["raging onslaught|1", "raging onslaught|2", "raging onslaught|3"],
        resources: 4,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 30, equipment: NO_EQUIPMENT },
    ] });

    g.play("otherworldly sins|1")
      .play("otherworldly sins|1")
      .play("murmuring gloomblade|1")
      .chooseCard("runechant|0")
      .blockWith()
      .settle();

    expect(g.state.players[0]!.heroCardId).toBe("IAR107B");
    expect(g.state.players[0]!.actionPoints).toBe(1);
  });

  it("Viserai, Usurper counts a blood-debt attack played before traversing", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        heroKey: "viserai, between worlds|0",
        hand: [
          "captain's call|3",
          "open the gate to i'arathael|1",
          "otherworldly sins|1",
          "otherworldly sins|1",
          "otherworldly sins|1",
          "unbound by shadow|1",
        ],
        resources: 3,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 30, equipment: NO_EQUIPMENT },
    ] });

    g.play("captain's call|3")
      .chooseOption("go-again")
      .play("open the gate to i'arathael|1")
      .blockWith()
      .settle()
      .play("otherworldly sins|1")
      .play("otherworldly sins|1")
      .play("otherworldly sins|1");

    expect(g.state.players[0]!.heroCardId).toBe("IAR107B");

    g.play("unbound by shadow|1").blockWith().settle();

    expect(g.state.players[0]!.actionPoints).toBe(0);
  });

  it("Blasmophet, the Insatiable Hunger keeps its banish play when a card uses its own permission", () => {
    const banishPlayIds = (g: ReturnType<typeof scenario>) => new Set(legalIntents(g.state, 0).flatMap((i) =>
      i.kind === "play-from-zone" && i.zone === "banish" ? [i.instanceId] : []));
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        board: ["blasmophet, the insatiable hunger|0"],
        banish: ["ghostly visit|1", "feeding frenzy|1", "feeding frenzy|1"],
        resources: 20,
      },
      { hero: "dorinthea" },
    ] });
    const visit = g.state.players[0]!.banish.find((card) => cardData[card.cardId]?.name === "Ghostly Visit")!;
    const playFromBanish = (instanceId: number) => {
      const intent = legalIntents(g.state, 0).find((i) =>
        i.kind === "play-from-zone" && i.zone === "banish" && i.instanceId === instanceId)!;
      g.doRaw(intent).settle().blockWith().settle();
      g.state.players[0]!.actionPoints = 1;
    };

    playFromBanish(visit.instanceId);
    expect(banishPlayIds(g).size).toBe(2);
    playFromBanish([...banishPlayIds(g)][0]!);
    expect(banishPlayIds(g).size).toBe(0);
  });

  it("Unique prevents a second Blasmophet token from entering", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["beckoning hunger|1"],
        board: ["blasmophet, the insatiable hunger|0"],
        resources: 3,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("beckoning hunger|1").blockWith().settle();

    expect(g.state.players[0]!.board.filter((card) => card.cardId === "IAR221")).toHaveLength(1);
  });

  it("Bloodsong Gloomblade usurps and banishes an opposing aura on hit", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["bloodsong gloomblade|1"],
        board: ["runechant|0"],
        equipment: NO_EQUIPMENT,
      },
      {
        hero: "dorinthea",
        life: 20,
        board: ["runechant of pride|2"],
        equipment: NO_EQUIPMENT,
      },
    ] });

    g.play("bloodsong gloomblade|1")
      .chooseCard("runechant|0")
      .blockWith()
      .settle()
      .chooseCard("runechant of pride|2")
      .expectLife(1, 16)
      .expectInZone(1, "runechant of pride|2", "banish");
  });

  it("Cullingsong Gloomblade makes the hit hero banish a card from hand", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["cullingsong gloomblade|1"],
        equipment: NO_EQUIPMENT,
      },
      {
        hero: "dorinthea",
        hand: ["raging onslaught|1"],
        life: 20,
        equipment: NO_EQUIPMENT,
      },
    ] });

    g.play("cullingsong gloomblade|1")
      .blockWith()
      .settle()
      .chooseCard("raging onslaught|1")
      .expectLife(1, 18)
      .expectInZone(1, "raging onslaught|1", "banish");
  });

  it.each([
    ["red", "vexing gloomblade|1", 13],
    ["yellow", "vexing gloomblade|2", 14],
    ["blue", "vexing gloomblade|3", 15],
  ])("Vexing Gloomblade (%s) deals its on-hit arcane damage to the chosen target", (
    _color,
    vexing,
    expectedLife,
  ) => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: [vexing],
        resources: 3,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play(vexing)
      .blockWith()
      .settle();
    expect(g.stackLabels()).toEqual(["On hit"]);
    g.declareTarget(1).expectLife(1, expectedLife);
  });

  it("Embrace Sin grants dynamic Runechant-aura play access from banish", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: [
          "embrace sin|2",
          "become the shadow lord|3",
          "runechant of pride|2",
          "raging onslaught|1",
        ],
        resources: 4,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("embrace sin|2")
      .play("become the shadow lord|3")
      .chooseCard("runechant of pride|2")
      .play("runechant of pride|2", { fromZone: "banish" });

    expect(g.state.players[0]!.board).toContainEqual(
      expect.objectContaining({ cardId: "IAR155" }),
    );
    g.play("raging onslaught|1").blockWith().settle().expectLife(1, 10);
  });

  it("Harbinger of Destruction creates two Gates after banishing a Shadow card", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["harbinger of destruction|1", "tribute to greater power|1"],
        resources: 8,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("harbinger of destruction|1")
      .chooseCard("tribute to greater power|1")
      .blockWith()
      .settle()
      .expectLife(1, 7);

    expect(g.state.players[0]!.board.filter((card) => card.cardId === "IAR222"))
      .toHaveLength(2);
  });

  it("Tribute to Greater Power gives only the next attack overpower", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["tribute to greater power|1", "raging onslaught|1"],
        resources: 3,
        equipment: NO_EQUIPMENT,
      },
      {
        hero: "dorinthea",
        hand: ["raging onslaught|2", "raging onslaught|3"],
        equipment: NO_EQUIPMENT,
      },
    ] });

    g.activate("tribute to greater power|1").play("raging onslaught|1");
    expect(() => g.blockWith("raging onslaught|2", "raging onslaught|3"))
      .toThrow(/no legal defend intent/);
    g.blockWith("raging onslaught|2").settle().expectLife(1, 16);
  });

  it("Crushing Headache removes only revealed non-attack actions", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["crushing headache|1"],
        resources: 6,
        equipment: NO_EQUIPMENT,
      },
      {
        hero: "dorinthea",
        life: 20,
        hand: ["nimblism|1", "raging onslaught|1"],
        arsenalFaceDown: ["nimblism|2"],
        equipment: NO_EQUIPMENT,
      },
    ] });

    g.play("crushing headache|1").blockWith().settle().expectLife(1, 10);

    g.expectInZone(1, "nimblism|1", "graveyard")
      .expectInZone(1, "nimblism|2", "graveyard")
      .expectInZone(1, "raging onslaught|1", "hand");
    expect(g.state.players[1]!.arsenal).toHaveLength(0);
  });

  it("Bone Barrier destroys an ally to gain 2 defense", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["raging onslaught|1"],
        resources: 3,
        equipment: NO_EQUIPMENT,
      },
      {
        hero: "dorinthea",
        life: 20,
        hand: ["bone barrier|3"],
        board: ["restless cleric|1"],
        equipment: NO_EQUIPMENT,
      },
    ] });

    g.play("raging onslaught|1")
      .blockWith()
      .passPriority()
      .react("bone barrier|3")
      .chooseCard("restless cleric|1")
      .settle()
      .expectLife(1, 17);

    expect(g.state.players[1]!.board).toHaveLength(0);
  });

  it("Head Banging Chorus grants its hit trigger to the first Guardian attack already on the chain", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["crushing headache|1", "head banging chorus|2"],
        deck: ["nimblism|1"],
        board: ["timesnap potion|3"],
        resources: 7,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 40, equipment: NO_EQUIPMENT },
    ] });

    g.activate("timesnap potion|3")
      .play("crushing headache|1")
      .blockWith()
      .react("head banging chorus|2")
      .settle()
      .expectHandSize(0, 1);
  });

  it("Head Banging Chorus ignores earlier non-Guardian attacks", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["raging onslaught|1", "crushing headache|1"],
        deck: ["nimblism|1"],
        board: ["head banging chorus|2", "timesnap potion|3"],
        resources: 9,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 40, equipment: NO_EQUIPMENT },
    ] });

    g.activate("timesnap potion|3")
      .play("raging onslaught|1")
      .blockWith()
      .settle()
      .play("crushing headache|1")
      .blockWith()
      .settle()
      .expectHandSize(0, 1);
  });

  it("Head Banging Chorus does not grant its hit trigger to a second Guardian attack", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["crushing headache|1", "crushing headache|1"],
        deck: ["nimblism|1"],
        board: ["head banging chorus|2", "timesnap potion|3"],
        resources: 12,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 40, equipment: NO_EQUIPMENT },
    ] });

    g.activate("timesnap potion|3")
      .play("crushing headache|1")
      .blockWith()
      .settle()
      .play("crushing headache|1")
      .blockWith()
      .settle()
      .expectHandSize(0, 0);
  });

  it("Ice Aged Oak's Ice Bond grants dominate and fills exposed equipment zones", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        heroKey: "MPG000",
        hand: ["ROS057", "IAR260", "AJV017"],
        equipment: NO_EQUIPMENT,
      },
      {
        hero: "dorinthea",
        heroKey: "HNT054",
        life: 20,
        hand: ["raging onslaught|1", "raging onslaught|2"],
        equipment: NO_EQUIPMENT,
      },
    ] });

    g.activate("ROS057")
      .play("IAR260", { pitch: ["AJV017"] });
    expect(projectStateFor(g.state, 1).chain.at(-1)?.dominate).toBe(true);

    const bothHandCards = g.state.players[1]!.hand.map((card) => card.instanceId);
    const illegalDefense = applyIntent(g.state, 1, {
      kind: "stage-defenders",
      instanceIds: bothHandCards,
    });
    expect(illegalDefense).toMatchObject({
      ok: false,
      error: "Dominate: at most 1 card from hand may defend",
    });

    g.blockWith().settle().expectLife(1, 16);

    expect(boardNames(g, 0).filter((name) => name === "Embodiment of Earth")).toHaveLength(1);
    expect(boardNames(g, 1).filter((name) => name === "Frostbite")).toHaveLength(4);
  });

  it("Ancient Earth Oak's Earth Bond adds power and bottoms the attack on hit", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["ancient earth oak|1", "earthlore surge|3"],
        deck: ["nimblism|1"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("ancient earth oak|1", { pitch: ["earthlore surge|3"] })
      .blockWith()
      .settle()
      .expectLife(1, 12)
      .doRaw({ kind: "close-chain" })
      .expectDeckBottom(0, "ancient earth oak|1");

    expect(g.state.players[1]!.board.filter((card) => card.cardId === "AJV029"))
      .toHaveLength(1);
  });

  it("Apex Buster discards itself to destroy a defender of a 6-base-power attack", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["raging onslaught|1", "apex buster|2"],
        resources: 5,
        equipment: NO_EQUIPMENT,
      },
      {
        hero: "dorinthea",
        life: 20,
        hand: ["raging onslaught|2", "raging onslaught|3"],
        equipment: NO_EQUIPMENT,
      },
    ] });

    g.play("raging onslaught|1")
      .blockWith("raging onslaught|2", "raging onslaught|3")
      .activate("apex buster|2")
      .chooseCard("raging onslaught|2")
      .expectLife(1, 16)
      .expectInZone(0, "apex buster|2", "graveyard")
      .expectInZone(1, "raging onslaught|2", "graveyard");
  });

  it("Apex Buster does not count power above an attack's base power", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["nimblism|1", "snatch|1", "apex buster|2"],
        resources: 2,
        equipment: NO_EQUIPMENT,
      },
      {
        hero: "dorinthea",
        hand: ["raging onslaught|3"],
        equipment: NO_EQUIPMENT,
      },
    ] });

    g.play("nimblism|1").play("snatch|1").blockWith("raging onslaught|3");
    expect(() => g.activate("apex buster|2"))
      .toThrow(/no legal intent to activate/);
  });

  it("Danse Macabre gives an entering ally's first attack go again, then destroys it", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        heroKey: "malice, domina of the dead|0",
        graveyard: ["restless cleric|1"],
        weapons: ["vox necropolis|0"],
        resources: 5,
        equipment: { ...NO_EQUIPMENT, legs: "danse macabre|0" },
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.activate("malice, domina of the dead|0")
      .chooseCard("restless cleric|1")
      .play("restless cleric|1", { fromZone: "graveyard" });
    const payment = g.state.pendingDecision?.options?.find((option) => option !== "no");
    expect(payment).toBeDefined();
    g.doRaw({ kind: "choose", optionId: payment! })
      .settle()
      .blockWith()
      .settle()
      .expectLife(1, 17)
      .expectAP(0, 1);
    expect(g.state.players[0]!.equipment.legs?.tapped).toBe(true);

    const lifeBeforeEndPhase = g.state.players[0]!.life;
    g.passActionPhase();
    const triggerOrder = g.state.pendingDecision;
    expect(triggerOrder).toMatchObject({
      kind: "order-triggers",
      player: 0,
      optionLabels: expect.arrayContaining([
        "Decay",
        "Destroy Restless Cleric",
      ]),
    });
    expect(projectStateFor(g.state, 0).pendingDecision?.optionMessages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "engine.term.card.destroy",
          values: { card: { kind: "card", cardId: "IAR084" } },
        }),
      ]),
    );
    const destroy = triggerOrder?.options?.find((_, index) =>
      triggerOrder.optionLabels?.[index] === "Destroy Restless Cleric"
    );
    const decay = triggerOrder?.options?.find((_, index) =>
      triggerOrder.optionLabels?.[index] === "Decay"
    );
    expect(destroy).toBeDefined();
    expect(decay).toBeDefined();
    g.doRaw({ kind: "order-triggers", optionIds: [destroy!, decay!] })
      .settle();

    expect(g.state.players[0]!.board).toHaveLength(0);
    expect(g.state.players[0]!.banish).toContainEqual(expect.objectContaining({
      cardId: "IAR084",
      faceDown: true,
    }));
    expect(g.state.players[0]!.banish.find((card) => card.cardId === "IAR090")?.faceDown)
      .toBeUndefined();
    expect(g.state.players[0]!.life).toBe(lifeBeforeEndPhase);
  });

  it("each Corrupted Corpse attack gets go again in the same turn", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        board: ["corrupted corpse|0", "corrupted corpse|0"],
        resources: 2,
        weapons: ["vox necropolis|0"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.activate("corrupted corpse|0")
      .blockWith()
      .settle()
      .expectLife(1, 17)
      .expectAP(0, 1)
      .activate("corrupted corpse|0")
      .blockWith()
      .settle()
      .expectLife(1, 14)
      .expectAP(0, 1);

    expect(g.state.log.filter((entry) =>
      entry.publicText?.includes("Corrupted Corpse has Go again")
    )).toHaveLength(2);
  });

  it("Danse Macabre leaves excess resources from a pitched card floating", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        heroKey: "malice, domina of the dead|0",
        graveyard: ["restless cleric|1"],
        hand: ["fearless confrontation|3"],
        resources: 1,
        equipment: { ...NO_EQUIPMENT, legs: "danse macabre|0" },
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.activate("malice, domina of the dead|0")
      .chooseCard("restless cleric|1")
      .play("restless cleric|1", { fromZone: "graveyard" });

    const blue = g.state.players[0]!.hand.find((card) => card.cardId === "MPG128")!;
    const payment = g.state.pendingDecision?.resourcePayment?.options.find((option) =>
      option.pitchInstanceIds.includes(blue.instanceId)
    );
    expect(payment).toBeDefined();

    g.doRaw({ kind: "choose", optionId: payment!.optionId })
      .expectResources(0, 1);
  });

  it("Forsaken Strike destroys and discards zombies for independently chosen modes", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: [
          "forsaken strike|2",
          "restless corporal|1",
          "restless magister|1",
        ],
        board: ["restless cleric|1", "restless quartermaster|1"],
        resources: 0,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });
    const strikeId = g.state.players[0]!.hand.find(
      (card) => cardData[card.cardId]?.name === "Forsaken Strike",
    )!.instanceId;
    expect(legalIntents(g.state, 0)).toContainEqual(expect.objectContaining({
      kind: "play-card",
      instanceId: strikeId,
      deferPlayPresentation: true,
    }));

    g.play("forsaken strike|2", {
      settle: false,
      alternativeCost: [
        "restless cleric|1",
        "restless corporal|1",
        "restless magister|1",
      ],
    });
    expect(g.state.pendingDecision).toMatchObject({
      prompt: "Forsaken Strike: choose effect 1 of 3",
      options: [
        "Create a Gate to i'Arathael",
        "Give Forsaken Strike +2 power",
        "Give Forsaken Strike go again",
      ],
    });
    expect(g.state.stack).toHaveLength(0);
    expect(projectStateFor(g.state, 0).pendingDecision?.preStackSource?.card.instanceId).toBe(strikeId);

    g.chooseOption("Create a Gate to i'Arathael");
    expect(g.state.pendingDecision?.prompt).toBe("Forsaken Strike: choose effect 2 of 3");
    // A mode cannot be selected twice (CR 1.7.5b); earlier picks are shown as chosen.
    expect(projectStateFor(g.state, 0).pendingDecision).toMatchObject({
      options: ["Give Forsaken Strike +2 power", "Give Forsaken Strike go again"],
      chosenOptions: ["Create a Gate to i'Arathael"],
      chosenOptionMessages: [{ id: "card.iar.forsaken.option.gate" }],
    });
    expect(projectStateFor(g.state, 1).pendingDecision?.chosenOptions).toBeUndefined();
    expect(g.state.stack).toHaveLength(0);
    expect(projectStateFor(g.state, 0).pendingDecision?.preStackSource?.card.instanceId).toBe(strikeId);

    g.chooseOption("Give Forsaken Strike +2 power");
    expect(g.state.pendingDecision?.prompt).toBe("Forsaken Strike: choose effect 3 of 3");
    expect(g.state.pendingDecision?.options).toEqual(["Give Forsaken Strike go again"]);
    expect(g.state.stack).toHaveLength(0);
    expect(projectStateFor(g.state, 0).pendingDecision?.preStackSource?.card.instanceId).toBe(strikeId);

    g.chooseOption("Give Forsaken Strike go again");
    expect(projectStateFor(g.state, 0).pendingDecision?.preStackSource).toBeUndefined();
    g.blockWith()
      .settle()
      .expectLife(1, 15)
      .expectAP(0, 1)
      .expectInZone(0, "restless cleric|1", "graveyard")
      .expectInZone(0, "restless corporal|1", "graveyard")
      .expectInZone(0, "restless magister|1", "graveyard");

    expect(g.state.players[0]!.board.filter((card) => card.cardId === "IAR222"))
      .toHaveLength(1);
  });

  it.each([
    {
      paid: ["restless corporal|1"],
      expectedLife: 15,
      modes: ["Give Forsaken Strike +2 power"],
    },
    {
      paid: ["restless cleric|1", "restless corporal|1"],
      expectedLife: 15,
      modes: [
        "Give Forsaken Strike +2 power",
        "Give Forsaken Strike go again",
      ],
    },
  ])("Forsaken Strike may pay with $paid.length zombie(s)", ({ paid, expectedLife, modes }) => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: [
          "forsaken strike|2",
          "restless corporal|1",
          "restless magister|1",
        ],
        board: ["restless cleric|1", "restless quartermaster|1"],
        resources: 0,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("forsaken strike|2", { settle: false, alternativeCost: paid });
    for (const mode of modes) g.chooseOption(mode);
    g.blockWith()
      .settle()
      .expectLife(1, expectedLife)
      .expectInZone(0, "restless corporal|1", "graveyard")
      .expectInZone(0, "restless magister|1", "hand")
      .expectInZone(0, "restless quartermaster|1", "board");
  });

  it("Restless Outlaw creates a Corrupted Corpse when it dies", () => {
    const g = scenario({ active: 1, seats: [
      {
        hero: "rhinar",
        board: ["restless outlaw|1"],
        equipment: NO_EQUIPMENT,
      },
      {
        hero: "dorinthea",
        resources: 3,
        weapons: ["titan's fist|0"],
        equipment: NO_EQUIPMENT,
      },
    ] });

    g.attackWithWeapon("titan's fist|0", { targetAlly: "restless outlaw|1" });

    g.expectInZone(0, "restless outlaw|1", "graveyard")
      .expectInZone(0, "corrupted corpse|0", "banish");
  });

  it("Restless Corporal moves a face-up banished card to the graveyard", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        board: ["restless corporal|1"],
        banish: ["raging onslaught|1"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.activate("restless corporal|1", { ability: 0 })
      .chooseCard("raging onslaught|1")
      .expectInZone(0, "raging onslaught|1", "graveyard")
      .expectAP(0, 1);

    expect(g.state.players[0]!.board[0]?.tapped).toBe(true);
  });

  it("Plundersong Gloomblade banishes a card chosen by the arsenal's owner face up", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        banish: ["plundersong gloomblade|1"],
        equipment: NO_EQUIPMENT,
      },
      {
        hero: "dorinthea",
        life: 20,
        arsenalFaceDown: ["wounding blow|1"],
        equipment: NO_EQUIPMENT,
      },
    ] });

    g.play("plundersong gloomblade|1", { fromZone: "banish" })
      .blockWith()
      .settle();

    expect(g.state.pendingDecision?.player).toBe(1);
    g.chooseCard("wounding blow|1")
      .expectLife(1, 18)
      .expectInZone(1, "wounding blow|1", "banish");
    const banished = g.state.players[1]!.banish.find(
      (card) => cardData[card.cardId]?.name === "Wounding Blow",
    );
    expect(banished).toBeDefined();
    expect(banished?.faceDown).not.toBe(true);
    expect(projectStateFor(g.state, 0).players[1]!.banish).toContainEqual(
      expect.objectContaining({ cardId: banished?.cardId }),
    );
    expect(g.state.log.some((entry) => entry.publicText?.includes("Wounding Blow is banished")))
      .toBe(true);
  });

  it("Countdown to Extinction creates a Gate and may search for Darkest Hour", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["countdown to extinction|1"],
        deck: ["darkest hour|1", "wounding blow|1"],
        resources: 3,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("countdown to extinction|1")
      .blockWith()
      .settle()
      .chooseCard("darkest hour|1")
      .expectLife(1, 14)
      .expectInZone(0, "darkest hour|1", "banish")
      .expectInZone(0, "gate to i'arathael|0", "board");
  });

  it("Dimenxxional Ferryman bottoms itself and a chosen blood-debt action", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["dimenxxional ferryman|3"],
        banish: ["rift bind|1"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.play("dimenxxional ferryman|3")
      .chooseCard("rift bind|1")
      .chooseCard("dimenxxional ferryman|3")
      .expectInZone(0, "dimenxxional ferryman|3", "deck")
      .expectInZone(0, "rift bind|1", "deck")
      .expectZoneSize(0, "banish", 0)
      .expectAP(0, 1);
  });

  it("Planar Chaos lets the next Gate target an opponent's banished action", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["planar chaos|1"],
        resources: 2,
        equipment: NO_EQUIPMENT,
      },
      {
        hero: "dorinthea",
        life: 20,
        banish: ["rift bind|1"],
        equipment: NO_EQUIPMENT,
      },
    ] });

    g.play("planar chaos|1")
      .activate("gate to i'arathael|0", { targetCard: "rift bind|1" });

    expect(g.state.players[1]!.banish[0]).toMatchObject({
      playableFrom: ["banish"],
      playableBySeat: 0,
    });

    g.play("rift bind|1", { fromZone: "banish" })
      .blockWith()
      .settle()
      .expectLife(1, 16);
  });

  it.each([
    ["red", "darkest hour|1", 6, 14],
    ["blue", "darkest hour|3", 4, 16],
  ])("Darkest Hour (%s) uses its alternative cost and buffs the next Shadow attack", (
    _color,
    darkestHour,
    expectedAttack,
    expectedLife,
  ) => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: [darkestHour, "wounding blow|1", "plundersong gloomblade|1"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play(darkestHour, { alternativeCost: "wounding blow|1" })
      .expectDeckTop(0, "wounding blow|1")
      .play("plundersong gloomblade|1")
      .expectAttackValue(expectedAttack)
      .blockWith()
      .settle()
      .expectLife(1, expectedLife)
      .expectAP(0, 0);
  });

  it.each([
    ["Corrupted Corpse", "corrupted corpse|0"],
    ["another Malice zombie", "restless commander|1"],
  ])("Darkest Hour buffs %s attacks", (_label, zombie) => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["darkest hour|1", "wounding blow|1"],
        board: [zombie],
        resources: 1,
        weapons: ["vox necropolis|0"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.play("darkest hour|1", { alternativeCost: "wounding blow|1" })
      .activate(zombie)
      .expectAttackValue(7);
  });

  it("Stoke Vengeance buffs one following attack without retriggering when that attack hits", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        weapons: ["edge of autumn|0"],
        hand: ["stoke vengeance|1", "crouching tiger|0", "wounding blow|1"],
        resources: 4,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 30, equipment: NO_EQUIPMENT },
    ] });

    g.attackWithWeapon("edge of autumn|0")
      .blockWith()
      .settle()
      .play("stoke vengeance|1")
      .blockWith()
      .settle()
      .expectAP(0, 1)
      .play("crouching tiger|0")
      .expectAttackValue(2)
      .blockWith()
      .settle()
      .play("wounding blow|1")
      .expectAttackValue(4);
  });

  it("Echoing Trap ambushes a repeated attack and makes its hero discard", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["crouching tiger|0", "crouching tiger|0", "raging onslaught|1"],
        equipment: NO_EQUIPMENT,
      },
      {
        hero: "dorinthea",
        arsenalFaceDown: ["echoing trap|3"],
        equipment: NO_EQUIPMENT,
      },
    ] });

    g.play("crouching tiger|0")
      .blockWith()
      .settle()
      .play("crouching tiger|0")
      .blockWith("echoing trap|3")
      .settle();

    expect(g.state.pendingDecision?.player).toBe(0);
    g.chooseCard("raging onslaught|1")
      .expectInZone(0, "raging onslaught|1", "graveyard");
  });

  it("Deadly Spinneret equips a Graphene Chelicera in each empty weapon zone", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["deadly spinneret|1"],
        weapons: [],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.activate("deadly spinneret|1")
      .expectInZone(0, "deadly spinneret|1", "graveyard");

    expect(g.state.players[0]!.weapons).toHaveLength(2);
    expect(g.state.players[0]!.weapons.every((card) =>
      cardData[card.cardId]?.name === "Graphene Chelicera"
    )).toBe(true);
  });

  it("Deadly Spinneret does not equip over a two-handed weapon", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["deadly spinneret|1"],
        weapons: ["vox necropolis|0"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.activate("deadly spinneret|1");

    expect(g.state.players[0]!.weapons).toHaveLength(1);
    expect(cardData[g.state.players[0]!.weapons[0]!.cardId]?.name).toBe("Vox Necropolis");
  });

  it("Rush of Knowledge may cash in a Ponder to draw and gain an action point", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["rush of knowledge|3"],
        deck: ["wounding blow|1"],
        board: ["ponder|0"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("rush of knowledge|3")
      .chooseCard("ponder|0")
      .blockWith()
      .settle()
      .expectInZone(0, "wounding blow|1", "hand")
      .expectNotInZone(0, "ponder|0", "board")
      .expectAP(0, 1)
      .expectLife(1, 16);
  });

  it("Sigil of the Muse replaces action-phase draws with Ponder tokens", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["rush of knowledge|3"],
        deck: ["wounding blow|1"],
        board: ["sigil of the muse|1", "ponder|0"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.play("rush of knowledge|3")
      .chooseCard("ponder|0")
      .blockWith()
      .settle()
      .expectDeckTop(0, "wounding blow|1")
      .expectNotInZone(0, "wounding blow|1", "hand");

    expect(g.state.players[0]!.board.filter((card) =>
      cardData[card.cardId]?.name === "Ponder"
    )).toHaveLength(1);
  });

  it("Sigil of the Muse destroys itself for a Ponder at the beginning of its action phase", () => {
    const g = scenario({
      active: 1,
      seats: [
        {
          hero: "rhinar",
          board: ["sigil of the muse|1"],
          equipment: NO_EQUIPMENT,
        },
        { hero: "dorinthea", equipment: NO_EQUIPMENT },
      ],
    });

    g.endTurn()
      .expectInZone(0, "sigil of the muse|1", "graveyard")
      .expectInZone(0, "ponder|0", "board");
  });

  it("Chains of Consecration prevents a Shadow ally's damage and banishes it face-down", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["chains of consecration|2"],
        board: ["restless outlaw|1"],
        weapons: ["vox necropolis|0"],
        resources: 1,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("chains of consecration|2")
      .activate("restless outlaw|1")
      .blockWith()
      .settle()
      .expectLife(1, 20)
      .expectInZone(0, "restless outlaw|1", "banish");

    expect(g.state.players[0]!.banish.find((card) =>
      cardData[card.cardId]?.name === "Restless Outlaw"
    )?.faceDown).toBe(true);
  });

  it("Chains of Consecration also prevents the chosen ally from damaging another ally", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["chains of consecration|2"],
        board: ["restless outlaw|1"],
        weapons: ["vox necropolis|0"],
        resources: 1,
        equipment: NO_EQUIPMENT,
      },
      {
        hero: "dorinthea",
        board: ["restless magister|1"],
        equipment: NO_EQUIPMENT,
      },
    ] });

    g.play("chains of consecration|2", { targetPermanent: "restless outlaw|1" })
      .activate("restless outlaw|1", { targetAlly: "restless magister|1" })
      .expectInZone(1, "restless magister|1", "board");

    expect(g.state.players[1]!.board.find((card) =>
      cardData[card.cardId]?.name === "Restless Magister"
    )?.life).toBe(3);
  });
});

describe("August 29–31 IAR and GEM Pack 6 spoilers", () => {
  it("registers all eight spoiled printings as implemented", () => {
    const expected = {
      IAR250: "Astral Ambience",
      GEM193: "Consuming Appetite",
      GEM198: "Ominous Toll",
      IAR078: "Ominous Toll",
      IAR079: "Ominous Toll",
      IAR080: "Ominous Toll",
      IAR160: "Reach of the Abyss",
      GEM205: "Embrace Ursur",
    } as const;

    expect(Object.fromEntries(
      Object.keys(expected).map((id) => [id, cardData[id]?.name]),
    )).toEqual(expected);
    expect(Object.keys(expected).every((id) => isImplemented(cardData[id]!))).toBe(true);
  });

  it("Astral Ambience creates a Spectral Shield when it fragments", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["astral ambience|2"],
        resources: 2,
        equipment: NO_EQUIPMENT,
      },
      {
        hero: "dorinthea",
        hand: ["raging onslaught|1"],
        life: 20,
        equipment: NO_EQUIPMENT,
      },
    ] });

    g.play("astral ambience|2").blockWith("raging onslaught|1").settle();

    expect(boardNames(g, 0)).toContain("Spectral Shield");
    g.expectLife(1, 19);
  });

  it("Astral Ambience can tap a Spectral Shield to get go again", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["astral ambience|2"],
        board: ["spectral shield|0"],
        resources: 2,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("astral ambience|2")
      .blockWith()
      .activate("astral ambience|2")
      .chooseCard("spectral shield|0")
      .settle();

    expect(boardNames(g, 0)).toContain("Spectral Shield");
    expect(g.state.players[0]!.board[0]!.tapped).toBe(true);
    g.expectLife(1, 14).expectAP(0, 1);
  });

  it("a Spectral Shield tapped by Astral Ambience can still attack with Reality Refractor", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        heroKey: "prism, advent of thrones|0",
        weapons: ["reality refractor|0"],
        hand: ["astral ambience|2"],
        board: ["spectral shield|0"],
        resources: 4,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("astral ambience|2")
      .blockWith()
      .activate("astral ambience|2")
      .chooseCard("spectral shield|0")
      .settle();

    expect(g.state.players[0]!.board[0]!.tapped).toBe(true);
    g.activate("spectral shield|0", { settle: false }).expectAttackValue(5);
  });

  it("Astral Ambience cannot tap an already tapped Spectral Shield", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["astral ambience|2"],
        board: ["spectral shield|0"],
        resources: 2,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.state.players[0]!.board[0]!.tapped = true;
    g.play("astral ambience|2").blockWith();

    const ambience = g.state.chain.at(-1)!.attackingCard;
    expect(legalIntents(g.state, 0)).not.toContainEqual(expect.objectContaining({
      kind: "activate-ability",
      sourceInstanceId: ambience.instanceId,
    }));
  });

  it("Consuming Appetite grants Blasmophet a zero-cost tap attack with go again", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["consuming appetite|2"],
        board: ["blasmophet, the insatiable hunger|0"],
        resources: 3,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.activate("consuming appetite|2")
      .expectInZone(0, "consuming appetite|2", "banish")
      .activate("blasmophet, the insatiable hunger|0")
      .blockWith()
      .settle()
      .expectLife(1, 14)
      .expectAP(0, 1)
      .expectResources(0, 2);

    const blasmophet = g.state.players[0]!.board[0]!;
    expect(blasmophet.tapped).toBe(true);
    expect(legalIntents(g.state, 0)).not.toContainEqual(expect.objectContaining({
      kind: "activate-ability",
      sourceInstanceId: blasmophet.instanceId,
    }));
  });

  it("Cleave the Heavens' activation log tags the activated printing, not a visible namesake", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["cleave the heavens|1"],
        banish: ["cleave the heavens|3"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.activate("cleave the heavens|1");

    const activation = g.state.log.find((entry) =>
      entry.publicPayload?.message.id === "engine.log.card.activated"
    );
    expect(activation?.publicPayload?.message.values).toMatchObject({
      card: { kind: "card", cardId: "IAR020" },
    });
    expect(activation?.publicPayload?.fallback).toMatch(/⟦IAR020⟧$/);
    expect(activation?.publicText).toMatch(/⟦IAR020⟧$/);
  });

  it("Consuming Lash gives the next attack go again", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["consuming lash|2", "hungering slaughterbeast|1"],
        graveyard: ["raging onslaught|1", "raging onslaught|2", "raging onslaught|3"],
        board: ["blasmophet, the insatiable hunger|0"],
        resources: 3,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.activate("consuming lash|2")
      .expectInZone(0, "consuming lash|2", "banish")
      .play("hungering slaughterbeast|1")
      .blockWith()
      .settle()
      .expectAP(0, 1);
  });

  it("Ominous Toll discards a zombie to create a Gate and has go again", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["ominous toll|1", "restless cleric|1"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("ominous toll|1")
      .chooseCard("restless cleric|1")
      .blockWith()
      .settle()
      .expectInZone(0, "restless cleric|1", "graveyard")
      .expectLife(1, 17)
      .expectAP(0, 1);

    expect(boardNames(g, 0)).toContain("Gate to i'Arathael");
  });

  it("Reach of the Abyss banishes defending cards across the entire chain", () => {
    const g = scenario({
      active: 1,
      seats: [
        {
          hero: "rhinar",
          hand: ["raging onslaught|3", "sink below|1"],
          equipment: { ...NO_EQUIPMENT, arms: "reach of the abyss|0" },
        },
        {
          hero: "dorinthea",
          hand: ["head jab|1", "snatch|1"],
          equipment: NO_EQUIPMENT,
        },
      ],
    });

    g.play("head jab|1")
      .blockWith("raging onslaught|3")
      .settle()
      .play("snatch|1")
      .blockWith("reach of the abyss|0")
      .passPriority()
      .react("sink below|1")
      .chooseOption("pass")
      .endTurn()
      .expectNoEquipment(0, "arms")
      .expectInZone(0, "reach of the abyss|0", "banish")
      .expectInZone(0, "raging onslaught|3", "banish")
      .expectInZone(0, "sink below|1", "banish");
  });

  it("Reach of the Abyss stays equipped when it did not defend", () => {
    const g = scenario({
      active: 1,
      seats: [
        {
          hero: "rhinar",
          hand: ["raging onslaught|3"],
          equipment: { ...NO_EQUIPMENT, arms: "reach of the abyss|0" },
        },
        {
          hero: "dorinthea",
          hand: ["snatch|1"],
          equipment: NO_EQUIPMENT,
        },
      ],
    });

    g.play("snatch|1")
      .blockWith("raging onslaught|3")
      .settle()
      .endTurn()
      .expectEquipped(0, "arms", "reach of the abyss|0")
      .expectInZone(0, "raging onslaught|3", "graveyard")
      .expectNotInZone(0, "reach of the abyss|0", "banish");
  });

  it("Embrace Ursur rewards both types on a Shadow Runeblade card", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["embrace ursur|1", "vexing gloomblade|1"],
        resources: 1,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("embrace ursur|1")
      .chooseCard("vexing gloomblade|1")
      .blockWith()
      .settle()
      .expectInZone(0, "vexing gloomblade|1", "banish")
      .expectLife(1, 17)
      .expectAP(0, 1);

    expect(boardNames(g, 0)).toContain("Runechant");
  });
});

describe("August 31–September 1 IAR spoilers", () => {
  it("registers all newly published and corrected printings as implemented", () => {
    const expected = {
      IAR007: "Ingest the Unknown",
      IAR008: "Consuming Appetite",
      IAR011: "Hellbound Assault",
      IAR012: "Hellbound Assault",
      IAR013: "Hellbound Assault",
      IAR086: "Restless Outlaw",
      IAR127: "Demonbound Gloomblade",
      IAR128: "Demonbound Gloomblade",
      IAR129: "Embrace Ursur",
      IAR130: "Embrace Ursur",
      IAR131: "Embrace Ursur",
      IAR144: "Sonata Dystopia",
      IAR147: "Runic Disposition",
      IAR148: "Runic Disposition",
      IAR149: "Runic Reaving",
      IAR150: "Runic Reaving",
      IAR151: "Runic Reaving",
      IAR168: "Countdown to Extinction",
      IAR169: "Countdown to Extinction",
      IAR210: "Darkest Hour",
      IAR233: "Battle Prep",
      IAR234: "Battle Prep",
      IAR235: "Battle Prep",
      IAR666: "Soul of Existence",
    } as const;

    expect(Object.fromEntries(
      Object.keys(expected).map((id) => [id, cardData[id]?.name]),
    )).toEqual(expected);
    expect(Object.keys(expected).every((id) => isImplemented(cardData[id]!))).toBe(true);
  });

  it("Ingest the Unknown banishes the top card and gains its base power", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["ingest the unknown|2"],
        deck: ["raging onslaught|1"],
        resources: 1,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("ingest the unknown|2")
      .blockWith()
      .settle()
      .expectLife(1, 13)
      .expectInZone(0, "raging onslaught|1", "banish");
  });

  it("Hellbound Assault banishes itself after it hits", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["hellbound assault|1"],
        resources: 2,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("hellbound assault|1")
      .blockWith()
      .settle()
      .doRaw({ kind: "close-chain" })
      .expectLife(1, 13)
      .expectInZone(0, "hellbound assault|1", "banish");
  });

  it("Sonata Dystopia destroys X Runechants and empowers the next attack", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["sonata dystopia|3", "raging onslaught|1"],
        board: ["runechant|0", "runechant|0"],
        resources: 3,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("sonata dystopia|3", { settle: false })
      .chooseOption("X = 2");
    expect(g.state.pendingDecision).toMatchObject({
      chooseHook: "iar-sonata-dystopia-runechants",
      minimumSelections: 2,
      maximumSelections: 2,
    });
    g.doRaw({
      kind: "choose-many",
      optionIds: g.state.pendingDecision!.options!,
    }).settle();

    expect(boardNames(g, 0)).not.toContain("Runechant");
    expect(g.state.modifiers).toEqual(expect.arrayContaining([
      expect.objectContaining({
        seat: 0,
        scope: "next-attack",
        appliesTo: "attack-action",
        attack: 2,
        overpower: true,
        onHitCreateToken: { cardId: RUNECHANT_ID, count: 2 },
      }),
    ]));
    g.play("raging onslaught|1");
    expect(g.state.modifiers).toEqual(expect.arrayContaining([
      expect.objectContaining({ scope: "chain-link", attack: 2 }),
    ]));
    expect(projectStateFor(g.state, 0).chain.at(-1)?.attackValue).toBe(9);
    g.blockWith()
      .settle()
      .expectLife(1, 11)
      .expectResources(0, 0);
    expect(boardNames(g, 0).filter((name) => name === "Runechant")).toHaveLength(2);
  });

  it("Battle Prep buffs the next attack only when played from arsenal", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["raging onslaught|1"],
        arsenal: ["battle prep|1"],
        resources: 3,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("battle prep|1", { fromArsenal: true })
      .play("raging onslaught|1")
      .blockWith()
      .settle()
      .expectLife(1, 10);
  });
});

describe("September 2 IAR spoilers", () => {
  it("registers all four spoiled printings as implemented", () => {
    const expected = {
      IAR229: "Exorcism",
      IAR254: "Bravery of the Blade",
      IAR257: "Channel Stormgarden",
      IAR258: "Blessing of Suraya",
    } as const;

    expect(Object.fromEntries(
      Object.keys(expected).map((id) => [id, cardData[id]?.name]),
    )).toEqual(expected);
    expect(Object.keys(expected).every((id) => isImplemented(cardData[id]!))).toBe(true);
  });

  it("Exorcism empowers the next attack and turns the hit hero's banished cards face-down", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["exorcism|1", "snatch|1"],
        resources: 1,
        equipment: NO_EQUIPMENT,
      },
      {
        hero: "dorinthea",
        life: 20,
        banish: ["snatch|1", "wounding blow|1"],
        banishFaceDown: ["raging onslaught|3"],
        equipment: NO_EQUIPMENT,
      },
    ] });

    g.play("exorcism|1")
      .play("snatch|1")
      .blockWith()
      .settle()
      .expectFinalAttack(7)
      .expectLife(1, 13);

    expect(g.state.players[1]!.banish.every((card) => card.faceDown === true)).toBe(true);
  });

  it("Bravery of the Blade charges, gains go again, and creates Courage on hit", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["bravery of the blade|1", "raging onslaught|1"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("bravery of the blade|1")
      .chooseCard("raging onslaught|1")
      .blockWith()
      .settle()
      .expectInZone(0, "raging onslaught|1", "soul")
      .expectLife(1, 17)
      .expectAP(0, 1);

    expect(boardNames(g, 0)).toContain("Courage");
  });

  it("Banneret of Swordsmanship's Solflare uses the stack before creating Flurry", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["bravery of the blade|1", "banneret of swordsmanship|2"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.play("bravery of the blade|1", { settle: false });
    chargeWithoutSettling(g, "banneret of swordsmanship|2");

    expect(g.stackLabels()[0]).toBe("Create a Flurry");
    expect(boardNames(g, 0)).not.toContain("Flurry");
    g.settle();
    expect(boardNames(g, 0)).toContain("Flurry");
  });

  it("Ripple Away can respond to Banneret of Swordsmanship's Solflare trigger", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["bravery of the blade|1", "banneret of swordsmanship|2"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", hand: ["ripple away|3"], equipment: NO_EQUIPMENT },
    ] });

    g.play("bravery of the blade|1", { settle: false });
    chargeWithoutSettling(g, "banneret of swordsmanship|2");
    g.passPriority()
      .activate("ripple away|3")
      .settle();

    expect(g.state.pendingDecision).toMatchObject({ player: 1, kind: "defend" });
    expect(boardNames(g, 0)).not.toContain("Flurry");
  });

  it("Bravery of the Blade receives Charge of the Light Brigade's charged-attack bonus", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["charge of the light brigade|1", "bravery of the blade|1", "raging onslaught|1"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("charge of the light brigade|1")
      .play("bravery of the blade|1")
      .chooseCard("raging onslaught|1")
      .blockWith()
      .settle()
      .expectFinalAttack(6)
      .expectLife(1, 14);
  });

  it("Bravery of the Blade keeps its charge rewards when Spirit of Eirina replaces the soul move", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["bravery of the blade|1", "spirit of eirina|2"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("bravery of the blade|1")
      .chooseCard("spirit of eirina|2")
      .blockWith()
      .settle()
      .expectInZone(0, "spirit of eirina|2", "board")
      .expectLife(1, 17)
      .expectAP(0, 1);

    expect(boardNames(g, 0)).toContain("Courage");
  });

  it("Bravery of the Blade has neither conditional reward without a charge", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["bravery of the blade|1"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("bravery of the blade|1")
      .blockWith()
      .settle()
      .expectLife(1, 17)
      .expectAP(0, 0);

    expect(boardNames(g, 0)).not.toContain("Courage");
  });

  it("Channel Stormgarden creates Lightning Flow and can pay Channel Lightning", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["channel stormgarden|2"],
        pitch: ["arc ramp|3"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.play("channel stormgarden|2");
    expect(boardNames(g, 0)).toContain("Lightning Flow");

    g.doRaw({ kind: "pass" })
      .settle()
      .chooseCard("arc ramp|3")
      .expectTurn(2)
      .expectInZone(0, "channel stormgarden|2", "board")
      .expectZoneSize(0, "pitch", 0);

    const channel = g.state.players[0]!.board.find((card) =>
      cardData[card.cardId]?.name === "Channel Stormgarden"
    );
    expect(channel?.counters?.flow).toBe(1);
  });

  it("Channel Stormgarden returned to hand loses its flow counters", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["channel stormgarden|2"],
        deck: ["sigil of lightning|3"],
        pitch: ["arc ramp|3"],
        equipment: { ...NO_EQUIPMENT, head: "flash of brilliance|0" },
      },
      { hero: "dorinthea", deck: ["arc ramp|3"], equipment: NO_EQUIPMENT },
    ] });

    g.play("channel stormgarden|2")
      .doRaw({ kind: "pass" })
      .settle()
      .chooseCard("arc ramp|3")
      .expectTurn(2)
      .attackWithWeapon()
      .blockWith("flash of brilliance|0")
      .passPriority()
      .passPriority()
      .chooseCard("sigil of lightning|3")
      .chooseCard("channel stormgarden|2")
      .expectInZone(0, "channel stormgarden|2", "hand");

    const channel = g.state.players[0]!.hand.find((card) =>
      cardData[card.cardId]?.name === "Channel Stormgarden"
    );
    expect(channel?.counters?.flow).toBeUndefined();
  });

  it("Channel Stormgarden destroys itself when Channel Lightning cannot be paid", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        board: ["channel stormgarden|2"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.endTurn()
      .expectInZone(0, "channel stormgarden|2", "graveyard")
      .expectNotInZone(0, "channel stormgarden|2", "board");
  });

  it("Channel Stormgarden amps only the first Lightning Flow its controller destroys", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["arc ramp|3", "arc ramp|3"],
        board: ["channel stormgarden|2", "lightning flow|0", "lightning flow|0"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.play("arc ramp|3")
      .chooseCard("lightning flow|0")
      .play("arc ramp|3")
      .chooseCard("lightning flow|0");

    expect(g.state.players[0]!.flags.nextArcaneBonus).toBe(3);
    expect(boardNames(g, 0)).not.toContain("Lightning Flow");
  });

  it("Blessing of Suraya creates Ponder when its controller charges", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["light the way|1", "raging onslaught|1"],
        board: ["blessing of suraya|2"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.play("light the way|1").chooseCard("raging onslaught|1");

    expect(boardNames(g, 0)).toContain("Ponder");
  });

  it("Blessing of Suraya moves itself into soul and creates Ponder at start of turn", () => {
    const g = scenario({
      active: 1,
      seats: [
        {
          hero: "rhinar",
          board: ["blessing of suraya|2"],
          equipment: NO_EQUIPMENT,
        },
        { hero: "dorinthea", equipment: NO_EQUIPMENT },
      ],
    });

    g.endTurn()
      .expectInZone(0, "blessing of suraya|2", "soul");

    expect(boardNames(g, 0).filter((name) => name === "Ponder")).toHaveLength(1);
  });

  it("Blessing of Suraya played from an opponent's deck goes into its controller's soul", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["tome of pandemonium|2"],
        resources: 3,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", deck: ["blessing of suraya|2"], equipment: NO_EQUIPMENT },
    ] });

    g.play("tome of pandemonium|2")
      .play("blessing of suraya|2", { fromZone: "banish" })
      .endTurn()
      .endTurn()
      .expectInZone(0, "blessing of suraya|2", "soul");

    expect(g.state.players[1]!.soul).toHaveLength(0);
    expect(boardNames(g, 0).filter((name) => name === "Ponder")).toHaveLength(1);
  });
});

describe("September 3 IAR spoilers", () => {
  it("registers all seven spoiled printings as implemented", () => {
    const expected = {
      IAR059: "Restless Templar",
      IAR063: "Restless Looter",
      IAR066: "Mark of Neverest",
      IAR067: "Mark of Pathstone",
      IAR068: "Mark of Ushering",
      IAR092: "Tome of Necrosis",
      IAR228: "Violent Gusto",
    } as const;

    expect(Object.fromEntries(
      Object.keys(expected).map((id) => [id, cardData[id]?.name]),
    )).toEqual(expected);
    expect(["IAR066", "IAR067", "IAR068"].map((id) => cardData[id]?.pitch))
      .toEqual([3, 3, 3]);
    expect(Object.keys(expected).every((id) => isImplemented(cardData[id]!))).toBe(true);
  });

  it("Mark of Pathstone binds to an ally, gives it +1 power, and gains life on hit", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        life: 18,
        hand: ["mark of pathstone|3"],
        board: ["restless outlaw|1"],
        weapons: ["vox necropolis|0"],
        resources: 1,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("mark of pathstone|3").chooseCard("restless outlaw|1");

    const ally = g.state.players[0]!.board.find((card) => card.cardId === "IAR086")!;
    expect(g.state.players[0]!.board.find((card) => card.cardId === "IAR067"))
      .toEqual(expect.objectContaining({ boundToInstanceId: ally.instanceId }));

    g.activate("restless outlaw|1")
      .blockWith()
      .settle()
      .expectFinalAttack(4)
      .expectLife(0, 19)
      .expectLife(1, 16);
  });

  it("a Mark played during reactions immediately gives its bound attacking ally +1 power", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        life: 18,
        hand: ["mark of pathstone|3"],
        board: ["restless outlaw|1"],
        weapons: ["vox necropolis|0"],
        resources: 1,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.activate("restless outlaw|1")
      .blockWith()
      .expectAttackValue(3)
      .react("mark of pathstone|3")
      .chooseCard("restless outlaw|1")
      .expectFinalAttack(4)
      .expectLife(0, 19)
      .expectLife(1, 16);
  });

  it("Mark of Neverest turns a banished card face-down and creates a Corrupted Corpse", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["mark of neverest|3"],
        board: ["restless outlaw|1"],
        weapons: ["vox necropolis|0"],
        banish: ["snatch|1"],
        resources: 1,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.play("mark of neverest|3")
      .chooseCard("restless outlaw|1")
      .activate("restless outlaw|1")
      .blockWith()
      .settle()
      .chooseCard("snatch|1");

    expect(g.state.players[0]!.banish).toEqual(expect.arrayContaining([
      expect.objectContaining({ cardId: "ASB012", faceDown: true }),
      expect.objectContaining({ cardId: "IAR090" }),
    ]));
  });

  it("a bound Mark triggers when its ally dies and is then cleared from the arena", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["mark of ushering|3", "tome of necrosis|1"],
        board: ["restless outlaw|1"],
        deck: ["snatch|1"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.play("mark of ushering|3")
      .chooseCard("restless outlaw|1")
      .play("tome of necrosis|1", { alternativeCost: "restless outlaw|1" });

    expect(boardNames(g, 0)).toContain("Gate to i'Arathael");
    expect(boardNames(g, 0)).not.toContain("Mark of Ushering");
    g.expectInZone(0, "mark of ushering|3", "graveyard")
      .expectInZone(0, "restless outlaw|1", "graveyard")
      .expectInZone(0, "snatch|1", "hand");
    expect(g.state.players[0]!.hero.tapped).toBeUndefined();
  });

  it("a bound Mark does not trigger when an Incarnate ally is removed from the game", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["mark of ushering|3", "tome of necrosis|1"],
        board: ["corrupted corpse|0"],
        deck: ["snatch|1"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.play("mark of ushering|3")
      .chooseCard("corrupted corpse|0")
      .play("tome of necrosis|1", { alternativeCost: "corrupted corpse|0" });

    expect(boardNames(g, 0)).not.toContain("Corrupted Corpse");
    expect(boardNames(g, 0)).not.toContain("Gate to i'Arathael");
    g.expectInZone(0, "mark of ushering|3", "graveyard");
  });

  it("Restless Templar creates a Gate when another Decay zombie dies", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["tome of necrosis|1"],
        board: ["restless templar|1", "restless outlaw|1"],
        deck: ["snatch|1"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.play("tome of necrosis|1", { alternativeCost: "restless outlaw|1" });

    expect(boardNames(g, 0)).toContain("Gate to i'Arathael");
  });

  it("Restless Templar creates a Gate when it dies", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["tome of necrosis|1"],
        board: ["restless templar|1"],
        deck: ["snatch|1"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.play("tome of necrosis|1", { alternativeCost: "restless templar|1" });

    expect(boardNames(g, 0)).toContain("Gate to i'Arathael");
  });

  it("hides the other Restless Templar's inline Decay while ordering both Gate triggers", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        board: ["restless templar|1", "restless templar|1"],
        deck: ["snatch|1", "snatch|1", "snatch|1", "snatch|1"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });
    const [dying, survivor] = g.state.players[0]!.board;
    dying!.life = 1;
    survivor!.life = 2;

    g.passActionPhase();
    for (let guard = 0; guard < 4 && g.state.pendingDecision?.kind !== "order-triggers"; guard++) {
      g.passPriority();
    }

    const pd = g.state.pendingDecision!;
    expect(pd.kind).toBe("order-triggers");
    expect(pd.options).toEqual([`${survivor!.instanceId}:0`, `${dying!.instanceId}:1`]);
    expect(pd.optionMessages?.map((message) => message?.id))
      .toEqual(["card.iar.forsaken.option.gate", "card.iar.forsaken.option.gate"]);
    expect(projectStateFor(g.state, 0).stack).toEqual([]);
  });

  it("Tome of Necrosis can discard an ally, then draws and untaps the hero", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        heroTapped: true,
        hand: ["tome of necrosis|1", "restless outlaw|1"],
        deck: ["snatch|1"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    const tome = g.state.players[0]!.hand.find((card) => card.cardId === "IAR092")!;
    const tomeIntents = legalIntents(g.state, 0).filter((intent) =>
      intent.kind === "play-card" && intent.instanceId === tome.instanceId
    );
    expect(tomeIntents.length).toBeGreaterThan(0);
    expect(tomeIntents.every((intent) =>
      intent.kind === "play-card" && intent.alternativeCostCardInstanceIds?.length === 1
    )).toBe(true);

    g.play("tome of necrosis|1", { alternativeCost: "restless outlaw|1" })
      .expectInZone(0, "restless outlaw|1", "graveyard")
      .expectInZone(0, "snatch|1", "hand");
    expect(g.state.players[0]!.hero.tapped).toBeUndefined();
  });

  it("Tome of Necrosis offers a grouped prompt to destroy or discard one ally", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["tome of necrosis|1", "restless outlaw|1"],
        board: ["restless templar|1"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    const tome = g.state.players[0]!.hand.find((card) => card.cardId === "IAR092")!;
    const handAlly = g.state.players[0]!.hand.find((card) => card.cardId === "IAR086")!;
    const boardAlly = g.state.players[0]!.board.find((card) => card.cardId === "IAR059")!;
    const intents = legalIntents(g.state, 0)
      .filter((intent) => intent.kind === "play-card")
      .filter((intent) => intent.instanceId === tome.instanceId);

    expect(intents.map((intent) => intent.alternativeCostCardInstanceIds)).toEqual(
      expect.arrayContaining([[handAlly.instanceId], [boardAlly.instanceId]]),
    );
    expect(intents.every((intent) => intent.cardCostSelection &&
      intent.cardCostSelection.kind === "choose-card-cost" &&
      intent.cardCostSelection.cardLabel === "allies" &&
      intent.cardCostSelection.minimum === 1 &&
      intent.cardCostSelection.maximum === 1 &&
      intent.cardCostSelection.modes.some((mode) => mode.kind === "destroy") &&
      intent.cardCostSelection.modes.some((mode) => mode.kind === "discard")
    )).toBe(true);
    expect(actionCandidates(g.state, 0).some((intent) =>
      intent.kind === "play-card" &&
      intent.instanceId === tome.instanceId &&
      intent.cardCostSelection?.minimum === 1
    )).toBe(true);
  });

  it("Restless Looter discards, draws, and taps as an instant", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["snatch|1"],
        deck: ["wounding blow|1"],
        board: ["restless looter|1"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.activate("restless looter|1")
      .chooseCard("snatch|1")
      .expectInZone(0, "snatch|1", "graveyard")
      .expectInZone(0, "wounding blow|1", "hand");
    expect(g.state.players[0]!.board[0]!.tapped).toBe(true);
  });

  it("Violent Gusto returns every aura with the named aura's name and token auras cease", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["violent gusto|1"],
        resources: 2,
        equipment: NO_EQUIPMENT,
      },
      {
        hero: "dorinthea",
        life: 20,
        board: ["runechant|0", "runechant|0"],
        equipment: NO_EQUIPMENT,
      },
    ] });

    g.play("violent gusto|1")
      .chooseCard("runechant|0")
      .blockWith()
      .settle()
      .expectLife(1, 14);

    expect(boardNames(g, 1)).not.toContain("Runechant");
    expect(g.state.players[1]!.hand).toHaveLength(0);
  });

  it("Feeding Frenzy banishes the top card and gains go again after banishing a six-power card", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["feeding frenzy|1"],
        deck: ["raging onslaught|1"],
        resources: 2,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("feeding frenzy|1")
      .blockWith()
      .settle()
      .expectLife(1, 14)
      .expectAP(0, 1)
      .expectInZone(0, "raging onslaught|1", "banish");
  });

  it("Feeding Frenzy gains go again when Hex Gauntlet is banished after it attacks", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["feeding frenzy|1"],
        deck: ["snatch|1"],
        resources: 2,
        equipment: {
          ...NO_EQUIPMENT,
          arms: "hex gauntlet|0",
          legs: "hooves of the shadowbeast|0",
        },
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("feeding frenzy|1")
      .blockWith()
      .activate("hex gauntlet|0")
      .chooseOption("yes")
      .chooseCard("hex gauntlet|0")
      .settle()
      .expectAP(0, 2)
      .expectNoEquipment(0, "arms")
      .expectNoEquipment(0, "legs")
      .expectInZone(0, "hex gauntlet|0", "banish");
  });

  it("Feasting Shadowbeast gets +2 power when a six-power banish happens after its trigger misses", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["feasting shadowbeast|1"],
        deck: ["snatch|1"],
        resources: 2,
        equipment: {
          ...NO_EQUIPMENT,
          arms: "hex gauntlet|0",
          legs: "hooves of the shadowbeast|0",
        },
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("feasting shadowbeast|1")
      .expectAttackValue(6)
      .blockWith()
      .activate("hex gauntlet|0")
      .chooseOption("yes")
      .chooseCard("hex gauntlet|0")
      .settle()
      .expectLife(1, 12);
  });

  it("Blasmophet's Boon counts as six power when banished while controlling Blasmophet", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["feasting shadowbeast|1"],
        deck: ["blasmophet's boon|3"],
        board: ["blasmophet, the insatiable hunger|0"],
        resources: 2,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("feasting shadowbeast|1")
      .expectAttackValue(8)
      .blockWith()
      .settle()
      .expectLife(1, 12)
      .expectInZone(0, "blasmophet's boon|3", "banish");
  });

  it("Rocktop Bellow bottoms a failed reveal and buffs the next attack", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["rocktop bellow|1", "snatch|1"],
        deck: ["nimblism|1"],
        resources: 2,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.play("rocktop bellow|1")
      .expectDeckBottom(0, "nimblism|1")
      .play("snatch|1")
      .blockWith()
      .settle()
      .expectLife(1, 12);
  });

  it("Promise of Power creates two Runechants for the next attack played from banish", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["promise of power|2"],
        banish: ["rift bind|1"],
        board: ["blasmophet, the insatiable hunger|0"],
        resources: 2,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.play("promise of power|2")
      .play("rift bind|1", { fromZone: "banish" });

    expect(boardNames(g, 0).filter((name) => name === "Runechant")).toHaveLength(2);
  });

  it("Ripple Away reduces Promise of Power's Runechants", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["promise of power|2", "ripple away|3"],
        banish: ["rift bind|1"],
        board: ["blasmophet, the insatiable hunger|0"],
        resources: 2,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.activate("ripple away|3")
      .play("promise of power|2")
      .play("rift bind|1", { fromZone: "banish" });

    expect(boardNames(g, 0).filter((name) => name === "Runechant")).toHaveLength(1);
  });

  it("Enshrine Sin charges its extra banish cost, opts, and creates a Runechant", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        banish: ["enshrine sin|1"],
        deck: ["nimblism|1"],
        resources: 1,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.play("enshrine sin|1", { fromZone: "banish" })
      .chooseOption("bottom")
      .expectResources(0, 0);
    expect(boardNames(g, 0)).toContain("Runechant");
  });

  it("Corpse Cover can destroy a controlled ally to prevent damage while defending", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["raging onslaught|1"],
        resources: 3,
        equipment: NO_EQUIPMENT,
      },
      {
        hero: "dorinthea",
        life: 20,
        hand: ["corpse cover|1"],
        board: ["restless cleric|1"],
        equipment: NO_EQUIPMENT,
      },
    ] });

    g.play("raging onslaught|1").blockWith("corpse cover|1").passPriority();
    const cover = g.state.chain.at(-1)!.defendingCards[0]!;
    const ally = g.state.players[1]!.board[0]!;
    const activation = legalIntents(g.state, 1).find((intent) =>
      intent.kind === "activate-ability" &&
      intent.sourceInstanceId === cover.instanceId &&
      intent.pitchInstanceIds?.[0] === ally.instanceId
    );
    expect(activation).toMatchObject({
      cardCostSelection: {
        kind: "choose-card-cost",
        cardLabel: "allies",
        minimum: 1,
        maximum: 1,
        modes: [
          { kind: "destroy", maximum: 1 },
          { kind: "discard", maximum: 1 },
        ],
      },
    });
    g.doRaw(activation!).settle().expectLife(1, 18);
    expect(g.state.players[1]!.board).toHaveLength(0);
  });

  it("Corpse Cover can prevent damage from a later chain link while it still defends", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["head jab|3", "raging onslaught|1"],
        resources: 3,
        equipment: NO_EQUIPMENT,
      },
      {
        hero: "dorinthea",
        life: 20,
        hand: ["corpse cover|1"],
        board: ["restless cleric|1"],
        equipment: NO_EQUIPMENT,
      },
    ] });

    g.play("head jab|3").blockWith("corpse cover|1").settle();
    const cover = g.state.chain[0]!.defendingCards[0]!;
    const ally = g.state.players[1]!.board[0]!;
    g.play("raging onslaught|1").blockWith().passPriority();
    const activation = legalIntents(g.state, 1).find((intent) =>
      intent.kind === "activate-ability" &&
      intent.sourceInstanceId === cover.instanceId &&
      intent.pitchInstanceIds[0] === ally.instanceId
    );
    expect(activation).toBeDefined();
    expect(actionCandidates(g.state, 1)).toContainEqual(activation);
    g.doRaw(activation!);
    expect(legalIntents(g.state, 1).some((intent) =>
      intent.kind === "activate-ability" && intent.sourceInstanceId === cover.instanceId
    )).toBe(false);
    g.settle().expectLife(1, 15);
    expect(g.state.players[1]!.board).toHaveLength(0);
  });

  it("Shadow Resist destroys its source and prevents damage from a Shadow hero", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        heroKey: "IAR002",
        hand: ["head jab|1"],
        equipment: NO_EQUIPMENT,
      },
      {
        hero: "dorinthea",
        life: 20,
        equipment: { ...NO_EQUIPMENT, head: "dark arcanite helm|0" },
      },
    ] });

    g.play("head jab|1").blockWith().settle().chooseOption("use").expectLife(1, 18);
    g.expectNoEquipment(1, "head");
  });

  it("Wind Slicer attacks, suppresses the hit hero, and is destroyed when the chain closes", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        board: ["wind slicer|3"],
        resources: 1,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", life: 20, equipment: NO_EQUIPMENT },
    ] });

    g.activate("wind slicer|3")
      .blockWith()
      .settle()
      .expectLife(1, 19)
      .doRaw({ kind: "close-chain" })
      .expectInZone(0, "wind slicer|3", "graveyard");
    expect(g.state.modifiers).toContainEqual(expect.objectContaining({
      seat: 1,
      suppressesHeroAbilities: true,
    }));
  });

  it("Hoodwink counts the base defense of every discarded card", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["hoodwink|3", "raging onslaught|1"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.activate("hoodwink|3");
    const other = g.state.players[0]!.hand[0]!;
    g.chooseMany([String(other.instanceId)])
      .settle()
      .expectInZone(0, "raging onslaught|1", "graveyard");
    expect(g.state.players[0]!.flags.preventNextArcaneDamage).toBe(6);
  });

  it("Rally the Shadow Horde banishes its ability cost while defending", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["raging onslaught|1"],
        resources: 3,
        equipment: NO_EQUIPMENT,
      },
      {
        hero: "dorinthea",
        life: 20,
        hand: ["rally the shadow horde|1", "snatch|1"],
        equipment: NO_EQUIPMENT,
      },
    ] });

    g.play("raging onslaught|1")
      .blockWith("rally the shadow horde|1")
      .passPriority();
    const rally = g.state.chain.at(-1)!.defendingCards[0]!;
    const snatch = g.state.players[1]!.hand[0]!;
    expect(legalIntents(g.state, 1).find((intent) =>
      intent.kind === "activate-ability" &&
      intent.sourceInstanceId === rally.instanceId &&
      intent.pitchInstanceIds[0] === snatch.instanceId
    )).toMatchObject({
      cardCostSelection: {
        kind: "choose-card-cost",
        cardLabel: "cards",
        minimum: 1,
        maximum: 1,
        modes: [{ kind: "banish", maximum: 1 }],
      },
    });

    g.activate("rally the shadow horde|1", { discard: ["snatch|1"] })
      .expectInZone(1, "snatch|1", "banish")
      .expectLife(1, 17);
  });

  it("Favorable Winds requires Goldfin Harpoon, pays it, and draws two", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["favorable winds|2", "SEA093"],
        deck: ["snatch|1", "nimblism|1"],
        resources: 1,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.play("favorable winds|2", { alternativeCost: "SEA093" })
      .expectNotInZone(0, "goldfin harpoon|0", "graveyard")
      .expectNotInZone(0, "goldfin harpoon|0", "banish")
      .expectHandSize(0, 2)
      .expectAP(0, 1);
  });

  it("Favorable Winds announces the Goldfin Harpoon discard as an additional cost", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["favorable winds|2", "SEA093"],
        resources: 1,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    expect(legalIntents(g.state, 0)).toContainEqual(expect.objectContaining({
      kind: "play-card",
      cardCostSelection: expect.objectContaining({
        minimum: 1,
        maximum: 1,
        modes: [{ kind: "discard", maximum: 1 }],
      }),
    }));
  });

  it("Banneret of Swordsmanship creates a Flurry when charged", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["bravery of the blade|1", "banneret of swordsmanship|2"],
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.play("bravery of the blade|1")
      .chooseCard("banneret of swordsmanship|2")
      .expectInZone(0, "banneret of swordsmanship|2", "soul");
    expect(boardNames(g, 0)).toContain("Flurry");
  });

  it("Cogwerx Prong Bot recognizes Crank granted to Hyper Driver by Maxx", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        heroKey: "maxx nitro|0",
        hand: ["cogwerx prong bot|2"],
        board: ["hyper driver|0"],
        resources: 3,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.play("cogwerx prong bot|2")
      .blockWith()
      .settle()
      .chooseCard("hyper driver|0");
    expect(g.state.players[0]!.board[0]!.counters?.steam).toBe(1);
  });

  it("Cogwerx Prong Bot discards itself as an instant to create a Golden Cog", () => {
    const g = scenario({ seats: [
      {
        hero: "rhinar",
        hand: ["cogwerx prong bot|2"],
        resources: 1,
        equipment: NO_EQUIPMENT,
      },
      { hero: "dorinthea", equipment: NO_EQUIPMENT },
    ] });

    g.activate("cogwerx prong bot|2")
      .expectInZone(0, "cogwerx prong bot|2", "graveyard");
    expect(boardNames(g, 0)).toContain("Golden Cog");
  });
});
