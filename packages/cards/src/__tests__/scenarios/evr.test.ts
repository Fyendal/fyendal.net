import { describe, expect, it } from "vitest";
import { legalIntents, projectStateFor } from "@fyendal/engine";
import { cardData, scripts } from "../../index.js";
import { printingId, scenario } from "../harness.js";

const BLUE = "wrecker romp|3";
const RED_SIX = "wrecker romp|1";

describe("EVR — registration and combat designs", () => {
  it("registers the young heroes and all imported printings", () => {
    expect(cardData.EVR019?.name).toBe("Valda Brightaxe");
    expect(cardData.EVR085?.name).toBe("Genis Wotchuneed");
    expect(cardData.EVR120?.name).toBe("Iyslander");
    expect(Object.keys(cardData).filter((id) => id.startsWith("EVR"))).toHaveLength(198);
    expect(scripts.EVR019).toBeDefined();
    expect(scripts.EVR085).toBeDefined();
  });

  it("Pulverize's hit gives the opponent's first attack next turn -4 power, weapons included", () => {
    const g = scenario({
      seats: [
        { hero: "rhinar", hand: ["pulverize|1"], resources: 10 },
        { hero: "dorinthea", hand: [], deck: [BLUE, BLUE, BLUE, BLUE] },
      ],
    });
    g.play("pulverize|1")
      .expectAttackValue(14)
      .blockWith()
      .settle()
      .expectLog("Pulverize: opponent's next attack gets -4{p}")
      .expectLife(1, 6)
      .endTurn()
      .attackWithWeapon()
      .expectAttackValue(0);
  });

  it("Dreadbore loads an arrow face up, buffs it, and does not attack", () => {
    const g = scenario({
      seats: [
        {
          hero: "rhinar",
          heroKey: "riptide, lurker of the deep|0",
          weapons: ["dreadbore|0"],
          resources: 2,
          hand: ["infecting shot|1", "sink below|1"],
        },
        { hero: "dorinthea" },
      ],
    });

    g.activate("dreadbore|0");
    expect(g.state.chain).toHaveLength(0);
    expect(g.state.pendingDecision?.options).toContain("pass");
    expect(g.state.pendingDecision?.options).toHaveLength(2);
    g.chooseCard("infecting shot|1")
      .expectInZone(0, "infecting shot|1", "arsenal")
      .expectFaceDown(0, "infecting shot|1", false)
      .expectAP(0, 1);
    expect(g.state.players[0]!.resources).toBe(1);
    expect(g.state.chain).toHaveLength(0);
    const dreadboreId = g.state.players[0]!.weapons[0]!.instanceId;
    expect(legalIntents(g.state, 0).some((intent) =>
      intent.kind === "activate-ability" && intent.sourceInstanceId === dreadboreId
    )).toBe(false);
    g.play("infecting shot|1", { fromArsenal: true }).expectAttackValue(6);
  });

  it("Dreadbore's power bonus stays on the arrow it loaded", () => {
    const g = scenario({
      seats: [
        {
          hero: "rhinar",
          heroKey: "riptide, lurker of the deep|0",
          weapons: ["dreadbore|0"],
          equipment: { head: "new horizon|0" },
          resources: 2,
          arsenal: ["pathing helix|1"],
          hand: ["infecting shot|1"],
        },
        { hero: "dorinthea" },
      ],
    });

    g.activate("dreadbore|0").chooseCard("infecting shot|1");
    expect(g.state.players[0]!.arsenal).toHaveLength(2);
    g.play("pathing helix|1", { fromArsenal: true }).expectAttackValue(4);
  });

  it("Helm of Sharp Eye costs {r}, needs double power, and lets the banished card be played", () => {
    const g = scenario({
      seats: [
        {
          hero: "dorinthea",
          weapons: ["dawnblade|0"],
          equipment: { head: "helm of sharp eye|0" },
          resources: 6,
          hand: ["overpower|1"],
          deck: ["thrust|1"],
        },
        { hero: "rhinar", hand: [] },
      ],
    });
    const helmId = g.state.players[0]!.equipment.head!.instanceId;
    const helmLegal = () => legalIntents(g.state, 0).some((intent) =>
      intent.kind === "activate-ability" && intent.sourceInstanceId === helmId
    );
    const resolveTop = () => g.passPriority().passPriority();

    g.attackWithWeapon("dawnblade|0").blockWith();
    expect(helmLegal()).toBe(false);
    g.play("overpower|1", { settle: false });
    resolveTop().expectAttackValue(7).expectResources(0, 2);
    g.activate("helm of sharp eye|0", { settle: false }).expectResources(0, 1).expectNoEquipment(0, "head");
    resolveTop().expectInZone(0, "thrust|1", "banish").play("thrust|1", { fromZone: "banish", settle: false });
    resolveTop().expectAttackValue(10);
  });

  it("Dreadbore's arrow reaction restriction applies without loading", () => {
    const g = scenario({
      seats: [
        {
          hero: "rhinar",
          heroKey: "riptide, lurker of the deep|0",
          weapons: ["dreadbore|0"],
          resources: 1,
          arsenal: ["infecting shot|1"],
        },
        {
          hero: "dorinthea",
          hand: ["sink below|1"],
          arsenal: ["fate foreseen|1"],
        },
      ],
    });

    g.play("infecting shot|1", { fromArsenal: true })
      .expectAttackValue(5)
      .blockWith()
      .passPriority();
    const legal = legalIntents(g.state, 1);
    const handId = g.state.players[1]!.hand[0]!.instanceId;
    const arsenalId = g.state.players[1]!.arsenal[0]!.instanceId;
    expect(legal.some((intent) => intent.kind === "play-card" && intent.instanceId === handId)).toBe(false);
    expect(legal.some((intent) => intent.kind === "play-from-arsenal" && intent.instanceId === arsenalId)).toBe(true);
  });

  it("Dreadbore can decline the load and still gets go again", () => {
    const g = scenario({
      seats: [
        {
          hero: "rhinar",
          heroKey: "riptide, lurker of the deep|0",
          weapons: ["dreadbore|0"],
          resources: 1,
          hand: ["infecting shot|1"],
        },
        { hero: "dorinthea" },
      ],
    });

    g.activate("dreadbore|0").chooseOption("pass").expectAP(0, 1);
    g.expectInZone(0, "infecting shot|1", "hand").expectNotInZone(0, "infecting shot|1", "arsenal");
    expect(g.state.chain).toHaveLength(0);
  });

  it("Hundred Winds counts earlier copies on the combat chain", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["hundred winds|1", "hundred winds|1"] },
        { hero: "dorinthea" },
      ],
    });
    s.play("hundred winds|1").blockWith().settle();
    expect(s.state.chain).toHaveLength(1);
    s.play("hundred winds|1");
    expect(s.state.chain).toHaveLength(2);
    s.expectAttackValue(4);
  });

  it("Winds of Eternity follows Hundred Winds and shuffles owned copies on hit", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["hundred winds|1", "hundred winds|1", "winds of eternity|3"] },
        { hero: "dorinthea" },
      ],
    });
    s.play("hundred winds|1").blockWith().settle();
    s.play("hundred winds|1").blockWith().settle();
    s.play("winds of eternity|3").expectAttackValue(4).blockWith().settle();

    expect(s.state.players[0]!.deck.filter((card) => cardData[card.cardId]?.name === "Hundred Winds"))
      .toHaveLength(2);
    expect(s.state.chain.slice(0, 2).every((link) => link.flags.attackGone === true)).toBe(true);
    expect(s.state.players[0]!.graveyard.some((card) => cardData[card.cardId]?.name === "Hundred Winds"))
      .toBe(false);
    s.doRaw({ kind: "close-chain" });
    expect(s.state.players[0]!.deck.filter((card) => cardData[card.cardId]?.name === "Hundred Winds"))
      .toHaveLength(2);
  });

  it("Winds of Eternity has no combo bonus or shuffle without a preceding Hundred Winds", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["winds of eternity|3"], graveyard: ["hundred winds|1"] },
        { hero: "dorinthea" },
      ],
    });
    s.play("winds of eternity|3").expectAttackValue(2).blockWith().settle();
    s.expectInZone(0, "hundred winds|1", "graveyard");
    expect(s.state.players[0]!.deck).toHaveLength(0);
  });

  it("Break Tide's combo hit banishes the deck top and permits play through the next turn", () => {
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          weapons: [],
          resources: 1,
          hand: ["torrent of tempo|1", "rushing river|1", "break tide|2"],
          deck: ["head jab|1"],
        },
        { hero: "dorinthea", weapons: [], hand: ["raging onslaught|1", "raging onslaught|1"] },
      ],
    });

    s.play("torrent of tempo|1").blockWith().settle()
      .play("rushing river|1").blockWith("raging onslaught|1", "raging onslaught|1").settle()
      .play("break tide|2").expectAttackValue(5).blockWith().settle();

    const banished = s.state.players[0]!.banish.find((card) => card.cardId === printingId("head jab|1"));
    expect(banished?.playableFrom).toContain("banish");
    expect(banished?.playableFromUntilEndOfSeatTurn).toBe(0);

    s.endTurn().endTurn();
    expect(legalIntents(s.state, 0).some((intent) =>
      intent.kind === "play-from-zone" && intent.instanceId === banished?.instanceId
    )).toBe(true);

    s.endTurn();
    expect(s.state.players[0]!.banish.find((card) => card.instanceId === banished?.instanceId)?.playableFrom)
      .toBeUndefined();
  });

  it("Break Tide without combo does not banish a card on hit", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["break tide|2"], deck: ["head jab|1"] },
        { hero: "dorinthea", weapons: [] },
      ],
    });

    s.play("break tide|2").expectAttackValue(2).blockWith().settle();
    s.expectDeckTop(0, "head jab|1").expectZoneSize(0, "banish", 0);
  });

  it("a boosted T-Bone requires an equipment defender when one is able", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["t-bone|3", BLUE], deck: ["payload|3"] },
        { hero: "dorinthea", hand: [RED_SIX, RED_SIX] },
      ],
    });
    s.play("t-bone|3", { boost: true });
    const defender = s.state.pendingDecision!.player;
    const equipmentIds = new Set(
      Object.values(s.state.players[defender]!.equipment)
        .filter((card) => card !== undefined)
        .map((card) => card.instanceId),
    );
    const equipmentId = [...equipmentIds][0]!;
    s.doRaw({ kind: "stage-defenders", instanceIds: [equipmentId] });
    const intents = legalIntents(s.state, defender).filter((intent) => intent.kind === "defend");
    expect(intents.length).toBeGreaterThan(0);
    expect(intents.every((intent) => intent.instanceIds.some((id) => equipmentIds.has(id)))).toBe(true);
  });

  it("puts Stalagmite's defend trigger on the stack before creating Frostbite", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["head jab|1", "parable of humility|2"] },
        {
          hero: "dorinthea",
          equipment: { head: "stalagmite, bastion of isenloft|0" },
        },
      ],
    });

    s.play("head jab|1").blockWith("stalagmite, bastion of isenloft|0");

    s.expectNotInZone(0, "frostbite|0", "board");
    expect(s.state.stack[0]?.engineEffect?.kind).toBe("on-defend-hook");
    expect(s.state.pendingDecision?.kind).toBe("priority-window");
    expect(projectStateFor(s.state, 0).stackContext).toBe("DEFEND STEP · TRIGGERS");

    s.settle().expectInZone(0, "frostbite|0", "board");
  });

  it("Fatigue Shot halves only the first attack action played next turn", () => {
    const s = scenario({
      seats: [
        { hero: "dorinthea", hand: [BLUE], arsenal: ["fatigue shot|3"], weapons: ["death dealer|0"] },
        { hero: "rhinar", hand: ["raging onslaught|1", "raging onslaught|1", BLUE] },
      ],
    });
    s.play("fatigue shot|3", { pitch: [BLUE], fromArsenal: true }).blockWith().settle().endTurn()
      .play("raging onslaught|1", { pitch: [BLUE] }).expectAttackValue(4)
      .expectAttackModifier("fatigue shot|3", -3);
  });

  it("Valda creates one Seismic Surge for a card an opponent draws in the action phase", () => {
    const s = scenario({
      active: 1,
      seats: [
        { hero: "rhinar", heroKey: "valda brightaxe|0" },
        { hero: "dorinthea", hand: ["snatch|1"], deck: [BLUE] },
      ],
    });
    s.play("snatch|1").blockWith().settle();
    s.expectInZone(0, "seismic surge|0", "board");
  });

  it("Pry presents the completed reveal group before the optional bottom", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["pry|3"] },
        { hero: "dorinthea", hand: ["raging onslaught|1", "wrecker romp|3"] },
      ],
    });

    s.play("pry|3");
    s.chooseOption("opposing hero").settle().chooseCard("raging onslaught|1");
    expect(s.state.pendingDecision?.chooseHook).toBe("pry-bottom");
    expect(s.state.pendingDecision?.revealedCardIds).toHaveLength(1);
    expect(projectStateFor(s.state, 0).pendingDecision?.revealedCards).toHaveLength(1);
    expect(projectStateFor(s.state, 1).pendingDecision?.revealedCards).toHaveLength(1);
    s.chooseOption("pass");
  });

  it("Mask of the Pouncing Lynx defaults its optional destruction to no", () => {
    const setup = () => scenario({
      seats: [
        {
          hero: "rhinar",
          hand: ["head jab|1"],
          deck: ["rising knee thrust|3"],
          equipment: { head: "mask of the pouncing lynx|0" },
        },
        { hero: "dorinthea" },
      ],
    });

    const declined = setup();
    declined.play("head jab|1").blockWith().settle();
    expect(declined.state.pendingDecision).toMatchObject({
      chooseHook: "lynx-destroy",
      defaultOption: "no",
    });
    declined.chooseOption("no").expectEquipped(0, "head", "mask of the pouncing lynx|0");

    const accepted = setup();
    accepted.play("head jab|1").blockWith().settle().chooseOption("yes");
    expect(accepted.state.pendingDecision?.chooseHook).toBe("lynx-search");
    accepted.chooseCard("rising knee thrust|3")
      .expectNoEquipment(0, "head")
      .expectInZone(0, "rising knee thrust|3", "banish");
    const searched = accepted.state.players[0]!.banish.find(
      (card) => cardData[card.cardId]?.name === "Rising Knee Thrust",
    );
    expect(legalIntents(accepted.state, 0).some((intent) =>
      intent.kind === "play-from-zone" && intent.instanceId === searched?.instanceId
    )).toBe(true);
  });
});

describe("EVR — auras, items, and utility", () => {
  it("Imposing Visage pays X plus 3, finds any aura costing X or less, then shuffles on resolution", () => {
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          hand: ["imposing visage|3", BLUE, BLUE],
          deck: ["passing mirage|3", "runeblood incantation|3", "nerves of steel|3", RED_SIX],
        },
        { hero: "dorinthea" },
      ],
    });
    const rngBeforePlay = s.state.rngState;

    s.play("imposing visage|3", { settle: false }).expectResources(0, 0);
    expect(s.state.pendingDecision).toMatchObject({
      chooseHook: "engine-variable-play-x",
      options: ["X = 0", "X = 1", "X = 2", "X = 3"],
    });
    s.expectInZone(0, "imposing visage|3", "hand").expectZoneSize(0, "pitch", 0);

    s.chooseOption("X = 2").expectResources(0, 0).expectZoneSize(0, "pitch", 0);
    expect(s.state.pendingDecision).toMatchObject({
      chooseHook: "engine-variable-play-payment",
      prompt: "Pay 5 resources",
    });

    s.chooseOption("pay 5").expectResources(0, 1).expectZoneSize(0, "pitch", 2);
    expect(s.state.rngState).toBe(rngBeforePlay);
    expect(s.state.pendingDecision?.chooseHook).toBe("visage-search");
    const offeredCardIds = (s.state.pendingDecision?.cardOptions ?? []).flatMap((instanceId) =>
      s.state.players[0]!.deck.find((card) => card.instanceId === instanceId)?.cardId ?? []
    );
    expect(offeredCardIds).toContain(cardData.EVR142!.id);
    expect(offeredCardIds).toContain(cardData.EVR109!.id);
    expect(offeredCardIds).not.toContain(cardData.EVR023!.id);

    s.chooseCard("runeblood incantation|3")
      .expectInZone(0, "runeblood incantation|3", "board")
      .expectInZone(0, "imposing visage|3", "graveyard")
      .expectResources(0, 1)
      .expectAP(0, 1);
    expect(s.state.rngState).not.toBe(rngBeforePlay);
  });

  it("Imposing Visage adds play-cost taxes after X is declared", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["imposing visage|3", BLUE, BLUE] },
        { hero: "dorinthea", board: ["channel lake frigid|3"] },
      ],
    });

    s.play("imposing visage|3", { settle: false });
    expect(s.state.pendingDecision?.options).toEqual(["X = 0", "X = 1", "X = 2"]);
    s.chooseOption("X = 2").expectZoneSize(0, "pitch", 0);
    expect(s.state.pendingDecision).toMatchObject({
      chooseHook: "engine-variable-play-payment",
      prompt: "Pay 6 resources",
    });
  });

  it("Imposing Visage accepts any non-overpitching pitch order for its declared X", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["imposing visage|3", BLUE, BLUE, RED_SIX] },
        { hero: "dorinthea" },
      ],
    });
    const pitchCards = s.state.players[0]!.hand.filter((card) => cardData[card.cardId]?.name === "Wrecker Romp");
    const [blue, otherBlue] = pitchCards.filter((card) => cardData[card.cardId]?.pitch === 3);
    const red = pitchCards.find((card) => cardData[card.cardId]?.pitch === 1)!;

    s.play("imposing visage|3", { settle: false }).chooseOption("X = 2");
    const optionId = s.state.pendingDecision!.resourcePayment!.options[0]!.optionId;
    expect(() => s.doRaw({
      kind: "choose",
      optionId,
      pitchInstanceIds: [blue!.instanceId, otherBlue!.instanceId, red.instanceId],
    })).toThrow(/overpitch/);

    s.doRaw({
      kind: "choose",
      optionId,
      pitchInstanceIds: [red.instanceId, blue!.instanceId, otherBlue!.instanceId],
    }).expectResources(0, 2).expectZoneSize(0, "pitch", 3);
  });

  it("Imposing Visage counts its declared X cost for What Happens Next?", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", board: ["what happens next?|3"], hand: ["imposing visage|3", BLUE, BLUE] },
        { hero: "dorinthea" },
      ],
    });
    const whatNext = s.state.players[0]!.board[0]!;

    s.play("imposing visage|3", { settle: false }).chooseOption("X = 2");
    expect(s.state.pendingDecision).toMatchObject({
      chooseHook: "engine-variable-play-payment",
      prompt: "Pay 4 resources",
    });
    s.chooseOption("pay 4").expectResources(0, 2);
    expect(s.state.players[0]!.flags[`whatNextUsed:${whatNext.instanceId}`]).toBe(true);
  });

  it("Revel in Runeblood creates Runechants after an attack and another non-attack action", () => {
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          hand: ["runeblood incantation|3", BLUE, "head jab|1", "revel in runeblood|1"],
        },
        { hero: "dorinthea" },
      ],
    });

    s.play("runeblood incantation|3", { pitch: [BLUE] })
      .play("head jab|1")
      .blockWith()
      .settle();

    expect(s.state.players[0]!.flags.playedAttackAction).toBe(true);
    expect(s.state.players[0]!.flags.attackActionsPlayedThisTurn).toBe(1);
    expect(s.state.players[0]!.flags.nonAttackActionsPlayedThisTurn).toBe(1);

    s.play("revel in runeblood|1");
    expect(s.state.players[0]!.board.filter((card) => cardData[card.cardId]?.name === "Runechant"))
      .toHaveLength(4);
  });

  it("Revel in Runeblood does not count itself as the other non-attack action", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["head jab|1", "revel in runeblood|1"] },
        { hero: "dorinthea" },
      ],
    });

    s.play("head jab|1").blockWith().settle().play("revel in runeblood|1");
    s.expectNotInZone(0, "runechant|0", "board");
  });

  it("Revel in Runeblood resolves through Spellbound Creepers during combat", () => {
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          equipment: { legs: "spellbound creepers|0" },
          hand: ["runeblood incantation|3", BLUE, BLUE, "head jab|1", "revel in runeblood|1"],
        },
        { hero: "dorinthea" },
      ],
    });

    s.play("runeblood incantation|3", { pitch: [BLUE] })
      .play("head jab|1")
      .blockWith()
      .activate("spellbound creepers|0", { settle: false })
      .passPriority()
      .passPriority()
      .play("revel in runeblood|1", { asInstant: true })
      .expectZoneSize(0, "board", 5)
      .expectInZone(0, "revel in runeblood|1", "graveyard")
      .expectAP(0, 2);

    expect(s.state.players[0]!.board.filter((card) => cardData[card.cardId]?.name === "Runechant"))
      .toHaveLength(4);

    s.endTurn()
      .expectNotInZone(0, "runechant|0", "board")
      .expectNoEquipment(0, "legs");
  });

  it("Revel in Runeblood schedules Runechant cleanup independently of its later zone", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["revel in runeblood|1"], board: ["runechant|0"] },
        { hero: "dorinthea" },
      ],
    });

    s.play("revel in runeblood|1");
    const graveyard = s.state.players[0]!.graveyard;
    const index = graveyard.findIndex((card) => cardData[card.cardId]?.name === "Revel in Runeblood");
    expect(index).toBeGreaterThanOrEqual(0);
    s.state.players[0]!.banish.push(graveyard.splice(index, 1)[0]!);

    s.endTurn();
    s.expectNotInZone(0, "runechant|0", "board");
  });

  it("Revel in Runeblood does not trigger while face down in arsenal", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", arsenal: ["revel in runeblood|1"], board: ["runechant|0"] },
        { hero: "dorinthea" },
      ],
    });

    s.endTurn();
    s.expectInZone(0, "runechant|0", "board");
    expect(s.state.log.some((entry) => entry.publicText?.includes("face-down card triggers: Destroy Runechants"))).toBe(false);
  });

  it("Runeblood Incantation removes a verse and creates a Runechant at the next action phase", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["runeblood incantation|3", BLUE] },
        { hero: "dorinthea" },
      ],
    });
    s.play("runeblood incantation|3", { pitch: [BLUE] }).endTurn().endTurn();
    s.expectInZone(0, "runechant|0", "board");
  });

  it("Talisman of Recompense replaces a one-resource pitch with three", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["runeblood incantation|3", RED_SIX], board: ["talisman of recompense|2"] },
        { hero: "dorinthea" },
      ],
    });
    s.play("runeblood incantation|3", { pitch: [RED_SIX] })
      .expectResources(0, 2)
      .expectNotInZone(0, "talisman of recompense|2", "board")
      .expectInZone(0, "talisman of recompense|2", "graveyard");
  });

  it("Talisman of Tithes replaces an opponent's draw during its controller's action phase", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "genis wotchuneed|0", resources: 2, board: ["talisman of tithes|3"] },
        { hero: "dorinthea", hand: [RED_SIX], deck: [BLUE] },
      ],
    });
    s.activate("genis wotchuneed|0").chooseCard(RED_SIX);
    s.expectHandSize(1, 0)
      .expectNotInZone(0, "talisman of tithes|3", "board")
      .expectInZone(0, "talisman of tithes|3", "graveyard");
  });

  it("Vexing Quillhand is an action activation with go again", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", equipment: { arms: "vexing quillhand|0" } },
        { hero: "dorinthea" },
      ],
    });

    s.activate("vexing quillhand|0", { settle: false }).expectAP(0, 0);
    s.settle()
      .expectAP(0, 1)
      .expectNotInZone(0, "vexing quillhand|0", "board")
      .expectInZone(0, "vexing quillhand|0", "graveyard");
    expect(s.state.players[0]!.board.filter((card) => cardData[card.cardId]?.name === "Runechant"))
      .toHaveLength(2);
  });

  it("Timekeeper's Whim played on the opponent's turn goes to the bottom of its deck", () => {
    const s = scenario({
      active: 1,
      seats: [
        {
          hero: "rhinar",
          heroKey: "iyslander|0",
          hand: [BLUE],
          arsenalFaceDown: ["timekeeper's whim|3"],
          deck: [BLUE, BLUE, BLUE, BLUE],
        },
        { hero: "dorinthea", hand: ["snatch|1"] },
      ],
    });
    s.play("snatch|1").blockWith().passPriority().react("timekeeper's whim|3", { pitch: [BLUE] });
    // arcane damage defaults to the opposing hero
    expect(s.state.pendingDecision?.defaultOption).toBe("opposing hero");
    s.chooseOption("opposing hero").settle().endTurn();
    s.expectInZone(0, "timekeeper's whim|3", "deck");
  });

  it("Potion of Luck shuffles hand and arsenal into the deck and redraws that many", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: [RED_SIX], arsenalFaceDown: [BLUE], deck: ["snatch|1"], board: ["potion of luck|3"] },
        { hero: "dorinthea" },
      ],
    });
    s.activate("potion of luck|3").expectHandSize(0, 2).expectZoneSize(0, "arsenal", 0);
  });

  it.each([
    [0, 3, 0],
    [1, 3, 1],
    [2, 4, 1],
  ])("Swarming Gloomveil with %i aura(s) this turn has %i power and %i action point(s) after resolving", (auras, power, ap) => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["swarming gloomveil|1"] },
        { hero: "dorinthea" },
      ],
    });
    s.state.players[0]!.flags["createdSubtypeCount:aura"] = auras;

    s.play("swarming gloomveil|1").expectAttackValue(power).blockWith().settle().expectAP(0, ap);
  });

  it.each([
    [2, 0],
    [3, 1],
  ])("Swarming Gloomveil with %i auras lets %i arcane damage through prevention after it hits", (auras, dealt) => {
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          weapons: ["kraken's aethervein|0"],
          resources: 3,
          hand: ["swarming gloomveil|1"],
        },
        { hero: "dorinthea", board: ["pyroglyphic protection|3"] },
      ],
    });
    s.state.players[0]!.flags["createdSubtypeCount:aura"] = auras;

    s.play("swarming gloomveil|1").blockWith().settle();
    const life = s.state.players[1]!.life;
    s.activate("kraken's aethervein|0").expectLife(1, life - dealt);
  });
});

describe("EVR — rules regression coverage", () => {
  it("Pick a Card, Any Card names a transcended card by its active back face", () => {
    const g = scenario({
      seats: [
        { hero: "rhinar", hand: ["pick a card, any card|3"], resources: 3 },
        { hero: "dorinthea", hand: ["a drop in the ocean|3"] },
      ],
    });
    g.state.players[1]!.hand[0]!.flipped = true;
    g.play("pick a card, any card|3", { settle: false });
    for (let guard = 0; guard < 6 && g.state.pendingDecision?.chooseHook !== "pick-name"; guard++) g.passPriority();
    expect(g.state.pendingDecision?.options).toEqual(["Inner Chi"]);
  });

  it("Talisman of Balance fills an empty additional arsenal zone when behind on arsenal cards", () => {
    const lexi = {
      hero: "rhinar",
      heroKey: "lexi, livewire|0",
      equipment: { head: "new horizon|0" },
    } as const;
    const s = scenario({
      seats: [
        { ...lexi, arsenal: ["head shot|1"], board: ["talisman of balance|3"], deck: ["swift shot|1"] },
        { ...lexi, arsenal: ["head shot|1", "swift shot|1"], hand: [] },
      ],
    });
    s.settle().doRaw({ kind: "pass" }).settle()
      .expectNotInZone(0, "talisman of balance|3", "board")
      .expectInZone(0, "swift shot|1", "arsenal");
    expect(s.state.players[0]!.arsenal).toHaveLength(2);
  });

  it("Life of the Party can destroy Crazy Brew instead of paying and gets all modes", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", life: 18, hand: ["life of the party|1"], board: ["crazy brew|3"] },
        { hero: "dorinthea" },
      ],
    });
    s.play("life of the party|1", { alternativeCost: "crazy brew|3" })
      .expectNotInZone(0, "crazy brew|3", "board")
      .expectInZone(0, "crazy brew|3", "graveyard")
      .expectAttackValue(6)
      .blockWith()
      .settle()
      .expectLife(0, 20)
      .expectAP(0, 1);
  });

  it("Life of the Party can destroy an attack named Crazy Brew by Mask of Many Faces", () => {
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          life: 18,
          resources: 1,
          hand: ["head jab|1", "life of the party|1"],
          equipment: { head: "mask of many faces|0" },
        },
        { hero: "dorinthea" },
      ],
    });

    s.activate("mask of many faces|0")
      .chooseName("Crazy Brew")
      .play("head jab|1")
      .blockWith()
      .settle()
      .play("life of the party|1", { alternativeCost: "head jab|1" });

    expect(s.state.chain[0]!.flags.attackGone).toBe(true);
    s.expectInZone(0, "head jab|1", "graveyard")
      .expectAttackValue(6)
      .blockWith()
      .settle()
      .expectLife(0, 20)
      .expectAP(0, 1);
  });

  it("Amulet of Intervention can answer lethal non-combat damage", () => {
    const s = scenario({
      active: 1,
      seats: [
        { hero: "rhinar", life: 3, board: ["amulet of intervention|3"] },
        { hero: "dorinthea", hand: ["aether flare|1", BLUE] },
      ],
    });
    s.play("aether flare|1", { pitch: [BLUE], settle: false }).passPriority();
    s.activate("amulet of intervention|3")
      .expectLife(0, 1)
      .expectNotInZone(0, "amulet of intervention|3", "board")
      .expectInZone(0, "amulet of intervention|3", "graveyard");
  });

  it("Talisman of Featherfoot observes an exact +1 reaction-step effect", () => {
    const s = scenario({
      seats: [
        { hero: "dorinthea", hand: ["razor reflex|3", BLUE], board: ["talisman of featherfoot|2"] },
        { hero: "rhinar" },
      ],
    });
    s.attackWithWeapon(undefined, { pitch: [BLUE] }).blockWith().react("razor reflex|3").settle();
    s.expectAP(0, 1).expectNotInZone(0, "talisman of featherfoot|2", "board");
  });
});

describe("EVR — Sigil of Parapets", () => {
  it("gains +2{d} each time you play a Wizard card while it defends", () => {
    const NO_EQUIPMENT = { head: null, chest: null, arms: null, legs: null } as const;
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["raging onslaught|1"], resources: 3, weapons: [], equipment: NO_EQUIPMENT },
        { hero: "dorinthea", hand: ["sigil of parapets|3", "sigil of brilliance|2", "sigil of brilliance|2"], life: 20, resources: 3, weapons: [], equipment: NO_EQUIPMENT },
      ],
    });
    s.play("raging onslaught|1").blockWith().passPriority()
      .react("sigil of parapets|3", { settle: false })
      .passPriority().passPriority() // Resolve Sigil of Parapets.
      .passPriority().passPriority() // Resolve its "when this defends" trigger.
      .passPriority()
      .react("sigil of brilliance|2", { settle: false })
      .passPriority().passPriority() // Resolve the first Parapets trigger.
      .passPriority()
      .react("sigil of brilliance|2", { settle: false })
      .settle();
    s.expectLife(1, 20 - (7 - (2 + 2 + 2)));
  });
});

describe("EVR — Amulet of Echoes", () => {
  it("makes the target hero choose exactly 2 cards to discard at once", () => {
    const g = scenario({
      active: 1,
      seats: [
        { hero: "rhinar", board: ["amulet of echoes|3"] },
        { hero: "dorinthea", hand: ["nimblism|3", "nimblism|3", BLUE, RED_SIX, "head jab|1"] },
      ],
    });
    g.play("nimblism|3").play("nimblism|3", { settle: false }).passPriority();
    g.activate("amulet of echoes|3");
    g.chooseOption("opposing hero");
    const pd = g.state.pendingDecision!;
    expect(pd.chooseHook).toBe("echoes-discard");
    expect(pd.player).toBe(1);
    expect([pd.minimumSelections, pd.maximumSelections]).toEqual([2, 2]);
    const hand = g.state.players[1]!.hand;
    const discarded = [BLUE, RED_SIX].map((key) =>
      String(hand.find((card) => card.cardId === printingId(key))!.instanceId),
    );
    expect(() => g.doRaw({ kind: "choose-many", optionIds: discarded.slice(0, 1) })).toThrow(/selection count/);
    g.chooseMany(discarded).settle();
    g.expectInZone(1, BLUE, "graveyard").expectInZone(1, RED_SIX, "graveyard").expectInZone(1, "head jab|1", "hand");
  });
});

describe("EVR — Aether Wildfire", () => {
  const WILDFIRE = "aether wildfire|1";
  const SNAPBACK = "snapback|1";

  function opponentTurn() {
    const s = scenario({
      active: 1,
      seats: [
        {
          hero: "rhinar",
          equipment: { legs: "storm striders|0" },
          hand: [WILDFIRE, SNAPBACK],
          resources: 4,
        },
        { hero: "rhinar", resources: 3 },
      ],
    });
    s.attackWithWeapon(undefined, { settle: false }).passPriority();
    s.activate("storm striders|0", { settle: false }).passPriority().passPriority().passPriority();
    s.react(WILDFIRE);
    return s;
  }

  it("on an opponent's turn amps later action card arcane damage by the damage it dealt", () => {
    const s = opponentTurn().expectLife(1, 16);
    s.blockWith().passPriority().react(SNAPBACK).chooseOption("opposing hero").expectLife(1, 9);
  });

  it("on your own turn does not amp later arcane damage", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: [WILDFIRE, SNAPBACK], resources: 3 },
        { hero: "dorinthea" },
      ],
    });
    s.play(WILDFIRE).expectLife(1, 16);
    s.react(SNAPBACK).chooseOption("opposing hero").expectLife(1, 13);
  });
});

describe("EVR — Crown of Reflection", () => {
  const CROWN = "crown of reflection|0";
  const SHIELD = "spectral shield|0";
  const PIERCE = "pierce reality|3";

  it("destroys the targeted aura and puts an aura of no greater cost from hand into the arena", () => {
    const g = scenario({
      seats: [
        { hero: "rhinar", hand: [PIERCE], board: [SHIELD], equipment: { head: CROWN } },
        { hero: "dorinthea" },
      ],
    });

    g.activate(CROWN, { targetCard: SHIELD }).expectInZone(0, CROWN, "graveyard");
    expect(g.state.players[0]!.board).toHaveLength(0);
    expect(g.state.pendingDecision?.options).toHaveLength(2);
    g.chooseCard(PIERCE).expectInZone(0, PIERCE, "board");
  });

  it("can't be activated outside its controller's action phase", () => {
    const g = scenario({
      active: 1,
      seats: [
        { hero: "rhinar", board: [SHIELD], equipment: { head: CROWN } },
        { hero: "rhinar", hand: ["wounding blow|1"] },
      ],
    });

    g.play("wounding blow|1").blockWith().passPriority();
    expect(() => g.activate(CROWN, { targetCard: SHIELD })).toThrow(/no legal intent/);
  });
});

describe("EVR — Scour", () => {
  it("destroys chosen aura tokens such as Gate to i'Arathael and skips auras with cost", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", resources: 5, hand: ["scour|3"] },
        { hero: "dorinthea", board: ["gate to i'arathael|0", "runechant|0", "parable of humility|2"] },
      ],
    });
    const [gate] = s.state.players[1]!.board;
    const life = s.state.players[1]!.life;

    s.play("scour|3").chooseOption("= 1");
    const pd = s.state.pendingDecision!;
    expect(pd.chooseHook).toBe("scour-auras");
    expect(pd.options).toHaveLength(2);
    s.chooseMany([String(gate!.instanceId)]).settle();

    s.expectNotInZone(1, "gate to i'arathael|0", "board")
      .expectInZone(1, "runechant|0", "board")
      .expectInZone(1, "parable of humility|2", "board");
    expect(s.state.players[1]!.life).toBe(life - 1);
  });

  it("destroys every eligible aura without asking when X covers them", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", resources: 5, hand: ["scour|3"] },
        { hero: "dorinthea", board: ["gate to i'arathael|0", "runechant|0"] },
      ],
    });
    const life = s.state.players[1]!.life;

    s.play("scour|3").chooseOption("= 3").settle();

    s.expectZoneSize(1, "board", 0);
    expect(s.state.players[1]!.life).toBe(life - 2);
  });
});
