import { describe, expect, it } from "vitest";
import { legalIntents } from "@fyendal/engine";
import { cardData, isImplemented, scripts } from "../../index.js";
import { functionalKeyOf } from "../../functional.js";
import { printingId, scenario } from "../harness.js";

const valda = {
  hero: "rhinar" as const,
  heroKey: "valda brightaxe|0",
  weapons: [] as string[],
};

describe("MPG — import and Guardian pressure", () => {
  it("registers all eligible MPG printings as implemented cards", () => {
    const cards = Object.values(cardData).filter((card) => card.set === "MPG");
    expect(cards).toHaveLength(130);
    expect(cards.every((card) => isImplemented(card))).toBe(true);
    expect(new Set(cards.map(functionalKeyOf))).toHaveLength(130);
    expect(scripts.MPG001).toBeDefined();
  });

  it("Visit Anvilheim removes the declared number of defense counters", () => {
    const g = scenario({
      seats: [
        { ...valda, resources: 2, hand: ["visit anvilheim|3"], weapons: ["seasoned saviour|0"] },
        { hero: "dorinthea" },
      ],
    });
    g.state.players[0]!.weapons[0]!.defCounters = 2;

    g.play("visit anvilheim|3").chooseOption("X = 2").chooseCard("seasoned saviour|0");

    expect(g.state.players[0]!.weapons[0]?.defCounters).toBe(0);
  });

  it("Valda, Seismic Impact creates Seismic Surges when an opponent draws during the action phase", () => {
    const g = scenario({
      active: 1,
      seats: [
        {
          hero: "rhinar",
          heroKey: "valda, seismic impact|0",
          board: ["promising terrain|3"],
        },
        { hero: "dorinthea", hand: ["snatch|1"], deck: ["wrecker romp|3"] },
      ],
    });

    g.play("snatch|1").blockWith().settle();

    expect(g.state.players[0]!.board.filter(
      (card) => cardData[card.cardId]?.name === "Seismic Surge",
    )).toHaveLength(2);
  });

  it("Valda creates one Seismic Surge per card redrawn by Put 'Em In Their Place", () => {
    const g = scenario({
      seats: [
        {
          hero: "rhinar",
          heroKey: "valda, seismic impact|0",
          hand: ["put 'em in their place|1"],
          resources: 7,
        },
        {
          hero: "dorinthea",
          hand: ["head jab|1", "head jab|2", "head jab|3"],
          deck: ["wrecker romp|1", "wrecker romp|2", "wrecker romp|3"],
        },
      ],
    });

    g.play("put 'em in their place|1").blockWith().settle();

    expect(g.state.players[0]!.board.filter(
      (card) => cardData[card.cardId]?.name === "Seismic Surge",
    )).toHaveLength(3);
    expect(g.state.players[1]!.hand).toHaveLength(3);
  });

  it("Valda gives crush attacks dominate after starting the turn with five Seismic Surges", () => {
    const g = scenario({
      active: 1,
      seats: [
        {
          hero: "rhinar",
          heroKey: "valda, seismic impact|0",
          board: Array.from({ length: 5 }, () => "seismic surge|0"),
          hand: ["spinal crush|1"],
        },
        {
          hero: "dorinthea",
          hand: ["raging onslaught|1", "raging onslaught|2"],
        },
      ],
    });

    g.endTurn().play("spinal crush|1");

    const handIds = new Set(g.state.players[1]!.hand.map((card) => card.instanceId));
    const defendIntents = legalIntents(g.state, 1).filter((intent) => intent.kind === "defend");
    expect(defendIntents.length).toBeGreaterThan(0);
    expect(defendIntents.every(
      (intent) => intent.instanceIds.filter((instanceId) => handIds.has(instanceId)).length <= 1,
    )).toBe(true);
  });

  it("offers arsenal Solid Ground after Bravo passes priority on a dominated attack", () => {
    const g = scenario({
      active: 1,
      seats: [
        {
          hero: "rhinar",
          heroKey: "bravo, star of the show|0",
          hand: ["autumn's touch|1", "channel lake frigid|3", "heaven's claws|3"],
        },
        {
          ...valda,
          hand: ["disable|3"],
          arsenalFaceDown: ["solid ground|3"],
          board: Array.from({ length: 3 }, () => "seismic surge|0"),
        },
      ],
    });

    g.endTurn().chooseOption("yes");
    g.chooseOption(g.state.pendingDecision!.options![0]!);
    g.play("autumn's touch|1", {
      pitch: ["channel lake frigid|3"],
    }).blockWith("disable|3");

    expect(g.state.pendingDecision).toMatchObject({
      player: 0,
      kind: "attack-reaction",
    });
    g.passPriority();

    const solidGround = g.state.players[1]!.arsenal[0]!;
    expect(legalIntents(g.state, 1)).toContainEqual({
      kind: "play-from-arsenal",
      instanceId: solidGround.instanceId,
      pitchInstanceIds: [],
      pitchRequired: 0,
    });
  });

  it("Testament of Valahai gets +4 defense with six Seismic Surges", () => {
    const g = scenario({
      active: 1,
      seats: [
        {
          ...valda,
          hand: [],
          board: Array.from({ length: 6 }, () => "seismic surge|0"),
          equipment: { chest: "testament of valahai|0" },
        },
        { hero: "dorinthea", hand: ["head jab|1"] },
      ],
    });

    g.play("head jab|1").blockWith("testament of valahai|0").settle().expectFinalDefense(5);
  });

  it("Base of the Mountain banishes any number of hand actions, then adds them as defenders", () => {
    const g = scenario({
      active: 1,
      seats: [
        {
          ...valda,
          hand: ["head jab|1", "raging onslaught|1", "raging onslaught|2", "sink below|1"],
          equipment: { legs: "base of the mountain|0" },
        },
        { hero: "dorinthea", hand: ["head jab|1"] },
      ],
    });

    g.play("head jab|1")
      .blockWith("base of the mountain|0")
      .settle()
      .expectLog("Base of the Mountain triggers: When this defends");
    expect(legalIntents(g.state, 0)).toContainEqual({ kind: "choose-many", optionIds: [] });
    const selected = g.state.players[0]!.hand
      .filter((card) => [
        "head jab|1",
        "raging onslaught|1",
      ].includes(functionalKeyOf(cardData[card.cardId]!)))
      .map((card) => String(card.instanceId));
    expect(selected).toHaveLength(2);
    g.chooseMany(selected)
      .settle()
      .expectFinalDefense(7)
      .expectHandSize(0, 2)
      .expectInZone(0, "raging onslaught|2", "hand")
      .expectInZone(0, "sink below|1", "hand")
      .expectLog("Head Jab is banished")
      .expectLog("Raging Onslaught is added to the chain link as a defending card");
  });

  it("Call for Backup lets the defender choose different attacks and the opponent choose which to banish", () => {
    const g = scenario({
      active: 1,
      seats: [
        {
          hero: "rhinar",
          hand: ["call for backup|1"],
          graveyard: ["head jab|1", "head jab|2", "raging onslaught|1"],
        },
        { hero: "dorinthea", hand: ["head jab|1"] },
      ],
    });

    g.play("head jab|1").blockWith("call for backup|1").settle();
    expect(g.state.pendingDecision).toMatchObject({
      player: 0,
      chooseHook: "backup-pair",
      minimumSelections: 2,
      maximumSelections: 2,
      distinctCardNames: true,
    });
    const graveyardId = (name: string) =>
      String(g.state.players[0]!.graveyard.find((card) => cardData[card.cardId]?.name === name)!.instanceId);
    const headJabIds = g.state.players[0]!.graveyard
      .filter((card) => cardData[card.cardId]?.name === "Head Jab")
      .map((card) => String(card.instanceId));
    expect(() => g.doRaw({ kind: "choose-many", optionIds: headJabIds })).toThrow(/different names/);
    g.chooseMany([graveyardId("Head Jab"), graveyardId("Raging Onslaught")]);
    expect(g.state.pendingDecision).toMatchObject({ player: 1 });
    g.chooseCard("raging onslaught|1");

    expect(g.state.players[0]!.banish.map((card) => cardData[card.cardId]?.name))
      .toContain("Raging Onslaught");
    expect(cardData[g.state.players[0]!.deck[0]!.cardId]?.name).toBe("Head Jab");
    expect(g.state.players[0]!.graveyard.map((card) => cardData[card.cardId]?.name))
      .toContain("Head Jab");
  });

  it("Call for Backup banishes the chosen attack when the graveyard holds only one attack name", () => {
    const g = scenario({
      active: 1,
      seats: [
        { hero: "rhinar", hand: ["call for backup|1"], graveyard: ["head jab|1", "head jab|2"] },
        { hero: "dorinthea", hand: ["head jab|1"] },
      ],
    });

    g.play("head jab|1").blockWith("call for backup|1").settle();
    expect(g.state.pendingDecision).toMatchObject({
      player: 0,
      chooseHook: "backup-pair",
      minimumSelections: 1,
      maximumSelections: 1,
    });
    const deckSize = g.state.players[0]!.deck.length;
    const headJab2 = g.state.players[0]!.graveyard.find((card) => cardData[card.cardId]?.pitch === 2)!;
    g.chooseMany([String(headJab2.instanceId)]);

    expect(g.state.players[0]!.banish.map((card) => card.instanceId)).toEqual([headJab2.instanceId]);
    expect(g.state.players[0]!.deck).toHaveLength(deckSize);
  });

  it("Call for Backup does nothing without an attack in the graveyard", () => {
    const g = scenario({
      active: 1,
      seats: [
        { hero: "rhinar", hand: ["call for backup|1"], graveyard: [] },
        { hero: "dorinthea", hand: ["head jab|1"] },
      ],
    });

    g.play("head jab|1").blockWith("call for backup|1").settle();
    expect(g.state.pendingDecision?.chooseHook).not.toBe("backup-pair");
    expect(g.state.players[0]!.banish).toHaveLength(0);
  });

  it("Leave a Dent grants its deck-mill crush trigger to the next Guardian attack", () => {
    const g = scenario({
      seats: [
        { ...valda, hand: ["leave a dent|3", "aftershock|1"], resources: 4 },
        { hero: "dorinthea", hand: [], deck: ["head jab|1", "head jab|2", "head jab|3", "raging onslaught|1"] },
      ],
    });

    g.play("leave a dent|3").play("aftershock|1").blockWith().settle().expectZoneSize(1, "graveyard", 4);

    const belowCrush = scenario({
      seats: [
        { ...valda, hand: ["leave a dent|3", "aftershock|1"], resources: 4 },
        {
          hero: "dorinthea",
          hand: ["aftershock|3", "aftershock|3"],
          deck: ["head jab|1", "head jab|2", "head jab|3", "raging onslaught|1"],
        },
      ],
    });

    belowCrush
      .play("leave a dent|3")
      .play("aftershock|1")
      .blockWith("aftershock|3", "aftershock|3")
      .settle()
      .expectZoneSize(1, "deck", 4);
  });

  it("Gauntlet of Boulderhold buffs the next Guardian attack played from hand", () => {
    const g = scenario({
      seats: [
        {
          ...valda,
          hand: ["thunder quake|3", "thunder quake|3", "thunder quake|3", "aftershock|3"],
          equipment: { arms: "gauntlet of boulderhold|0" },
        },
        { ...valda, hand: [] },
      ],
    });

    g.activate("gauntlet of boulderhold|0", { pitch: ["thunder quake|3"] })
      .play("aftershock|3", { pitch: ["thunder quake|3", "thunder quake|3"] })
      .expectAttackValue(8);
  });

  it("Craterhoof ignores a Guardian attack played from hand", () => {
    const g = scenario({
      seats: [
        {
          ...valda,
          hand: ["thunder quake|3", "thunder quake|3", "thunder quake|3", "aftershock|3"],
          equipment: { arms: "craterhoof|0" },
        },
        { hero: "dorinthea", hand: ["raging onslaught|1", "raging onslaught|2"] },
      ],
    });

    g.activate("craterhoof|0", { pitch: ["thunder quake|3"] })
      .play("aftershock|3", { pitch: ["thunder quake|3", "thunder quake|3"] })
      .blockWith("raging onslaught|1", "raging onslaught|2");
  });

  it("Promising Terrain increases Richter Scale's token batch once", () => {
    const g = scenario({
      seats: [
        {
          ...valda,
          hand: [],
          board: ["promising terrain|3"],
          equipment: { chest: "richter scale|0" },
        },
        { hero: "dorinthea", hand: [] },
      ],
    });

    g.activate("richter scale|0").expectZoneSize(0, "board", 4);
    expect(g.state.players[0]!.board.filter((card) => functionalKeyOf(cardData[card.cardId]!) === "seismic surge|0")).toHaveLength(3);
  });

  it("Tectonic Instability cycles each arsenal and creates one Surge per draw", () => {
    const g = scenario({
      seats: [
        {
          ...valda,
          heroKey: "bravo|0",
          hand: ["tectonic instability|3"],
          deck: ["head jab|1"],
          arsenal: ["raging onslaught|1"],
        },
        {
          hero: "dorinthea",
          hand: [],
          deck: ["head jab|2"],
          arsenal: ["raging onslaught|2"],
        },
      ],
    });

    g.play("tectonic instability|3")
      .chooseCard("raging onslaught|1")
      .chooseCard("raging onslaught|2")
      .expectHandSize(0, 1)
      .expectHandSize(1, 1);
    expect(g.state.players[0]!.board.filter((card) => functionalKeyOf(cardData[card.cardId]!) === "seismic surge|0")).toHaveLength(2);
  });

  it("Clash of Heads marks the losing hero's equipped head", () => {
    const g = scenario({
      active: 1,
      seats: [
        { ...valda, hand: ["clash of heads|2"], deck: ["thunder quake|1"] },
        {
          ...valda,
          hand: ["aftershock|1", "thunder quake|3", "thunder quake|3"],
          deck: ["head jab|1"],
          equipment: { head: "ironrot helm|0" },
        },
      ],
    });

    g.play("aftershock|1", { pitch: ["thunder quake|3", "thunder quake|3"] })
      .blockWith("clash of heads|2")
      .settle()
      .expectEquipmentDefense(1, "head", 0);
  });

  it("Headbutt only destroys the equipped head when its defense reaches zero", () => {
    const crown = scenario({
      seats: [
        { ...valda, hand: ["headbutt|3"], resources: 4 },
        { hero: "dorinthea", equipment: { head: "crown of providence|0" } },
      ],
    });

    crown.play("headbutt|3").blockWith().settle();

    expect(crown.state.players[1]!.equipment.head?.defCounters).toBe(1);
    crown.expectEquipped(1, "head", "crown of providence|0");

    const ironrot = scenario({
      seats: [
        { ...valda, hand: ["headbutt|3"], resources: 4 },
        { hero: "dorinthea", equipment: { head: "ironrot helm|0" } },
      ],
    });

    ironrot.play("headbutt|3").blockWith().settle().expectNoEquipment(1, "head");
  });

  it("Geyser removes its last energy counter, creates a Surge, and destroys itself", () => {
    const g = scenario({
      seats: [
        { ...valda, hand: ["geyser of seismic stirrings|3", "thunder quake|3"] },
        { hero: "dorinthea", hand: [] },
      ],
    });

    g.play("geyser of seismic stirrings|3", { pitch: ["thunder quake|3"] })
      .endTurn()
      .expectInZone(0, "geyser of seismic stirrings|3", "graveyard")
      .expectInZone(0, "seismic surge|0", "board");
  });

  it("Renounce Grandeur gains power from an aura token and stops next-turn aura creation", () => {
    const g = scenario({
      seats: [
        {
          ...valda,
          hand: ["renounce grandeur|1", "thunder quake|3"],
        },
        {
          ...valda,
          hand: ["seismic stir|3", "thunder quake|3"],
          board: ["seismic surge|0"],
        },
      ],
    });

    g.play("renounce grandeur|1", { pitch: ["thunder quake|3"] })
      .expectAttackValue(8)
      .blockWith()
      .settle()
      .endTurn()
      .play("seismic stir|3", { pitch: ["thunder quake|3"] })
      .expectNotInZone(1, "seismic surge|0", "board")
      .expectLog("can't create aura tokens");
  });

  it("Sunkwater equipment cycles a face-up arsenal card for +1 defense", () => {
    const g = scenario({
      active: 1,
      seats: [
        {
          ...valda,
          hand: [],
          deck: ["raging onslaught|1"],
          arsenal: ["head jab|1"],
          equipment: { head: "sunkwater lookout|0" },
        },
        { hero: "dorinthea", hand: [], resources: 1 },
      ],
    });

    g.attackWithWeapon("dawnblade, resplendent|0")
      .blockWith("sunkwater lookout|0")
      .passPriority()
      .passPriority()
      .chooseCard("head jab|1")
      .expectFinalDefense(1)
      .expectHandSize(0, 1)
      .expectDeckBottom(0, "head jab|1");
  });

  it("Fearless Confrontation can weaken an opponent's attack", () => {
    const g = scenario({
      active: 1,
      seats: [
        { ...valda, hand: ["fearless confrontation|3"] },
        { hero: "dorinthea", hand: ["head jab|1"] },
      ],
    });

    g.play("head jab|1", { settle: false })
      .passPriority()
      .activate("fearless confrontation|3", { settle: false })
      .passPriority()
      .passPriority()
      .expectAttackValue(2)
      .blockWith()
      .settle()
      .expectFinalAttack(2)
      .expectInZone(0, "fearless confrontation|3", "graveyard");
  });

  it("Fearless Confrontation can weaken an opponent's attack targeting an ally", () => {
    const g = scenario({
      active: 1,
      seats: [
        { ...valda, hand: ["fearless confrontation|3"], board: ["barnacle|2"] },
        { hero: "dorinthea", hand: ["head jab|1"] },
      ],
    });

    g.play("head jab|1", { targetAlly: "barnacle|2", settle: false })
      .passPriority()
      .passPriority()
      .passPriority()
      .activate("fearless confrontation|3", { settle: false })
      .passPriority()
      .passPriority()
      .expectAttackValue(2)
      .settle()
      .expectFinalAttack(2)
      .expectInZone(0, "fearless confrontation|3", "graveyard");
  });

  it("Fearless Confrontation removes dominate from an opponent's attack before defense", () => {
    const g = scenario({
      active: 1,
      seats: [
        {
          ...valda,
          hand: ["fearless confrontation|3", "head jab|1", "head jab|2"],
        },
        {
          ...valda,
          heroKey: "bravo, showstopper|0",
          hand: ["aftershock|1"],
          resources: 6,
        },
      ],
    });

    g.activate("bravo, showstopper|0")
      .play("aftershock|1", { settle: false })
      .passPriority()
      .activate("fearless confrontation|3", { settle: false })
      .passPriority()
      .passPriority()
      .blockWith("head jab|1", "head jab|2")
      .settle()
      .expectFinalDefense(4);
  });

  it("Fearless Confrontation can target an attack from a previous chain link", () => {
    const g = scenario({
      active: 1,
      seats: [
        { ...valda, hand: ["fearless confrontation|3"] },
        { hero: "dorinthea", hand: ["head jab|1", "snatch|1"] },
      ],
    });

    g.play("head jab|1").blockWith().settle();
    const previousAttackId = g.state.chain[0]!.attackingCard.instanceId;

    g.play("snatch|1", { settle: false })
      .passPriority()
      .activate("fearless confrontation|3", { settle: false })
      .passPriority()
      .passPriority()
      .chooseCard("head jab|1")
      .expectAttackValue(4);

    expect(g.state.chain.find(
      (link) => link.attackingCard.instanceId === previousAttackId,
    )?.finalAttack).toBe(2);
  });

  it("Blinding of the Old Ones removes all abilities from owned cards", () => {
    const g = scenario({
      seats: [
        {
          ...valda,
          hand: ["blinding of the old ones|1", "thunder quake|3", "thunder quake|3"],
        },
        {
          ...valda,
          hand: ["head jab|1", "seismic stir|3", "thunder quake|3"],
          equipment: { chest: "richter scale|0" },
        },
      ],
    });

    g.play("blinding of the old ones|1", { pitch: ["thunder quake|3", "thunder quake|3"] })
      .blockWith()
      .settle()
      .endTurn();
    g.state.players[1]!.actionPoints = 2;
    expect(legalIntents(g.state, 1).some((intent) =>
      intent.kind === "activate-ability" &&
      intent.sourceInstanceId === g.state.players[1]!.equipment.chest?.instanceId
    )).toBe(false);
    g.play("head jab|1")
      .blockWith()
      .settle()
      .expectAP(1, 1)
      .play("seismic stir|3", { pitch: ["thunder quake|3"] })
      .expectNotInZone(1, "seismic surge|0", "board");
  });

  it("Annexation of All Things Known transfers face-up arsenal play access", () => {
    const g = scenario({
      seats: [
        {
          ...valda,
          hand: ["annexation of all things known|2", "thunder quake|3", "thunder quake|3"],
          deck: ["thunder quake|3", "thunder quake|3", "thunder quake|3", "thunder quake|3"],
        },
        { ...valda, hand: [], arsenal: ["seismic stir|1"] },
      ],
    });

    g.play("annexation of all things known|2", { pitch: ["thunder quake|3", "thunder quake|3"] })
      .blockWith()
      .settle();
    const arsenal = g.state.players[1]!.arsenal[0]!;
    g.endTurn();
    expect(legalIntents(g.state, 1).some((intent) =>
      (intent.kind === "play-card" || intent.kind === "play-from-arsenal") &&
      intent.instanceId === arsenal.instanceId
    )).toBe(false);
    g.endTurn();
    expect(legalIntents(g.state, 0).some((intent) =>
      intent.kind === "play-from-arsenal" && intent.instanceId === arsenal.instanceId
    )).toBe(true);
    g.play("seismic stir|1", { fromArsenal: true, pitch: ["thunder quake|3"] })
      .expectInZone(1, "seismic stir|1", "graveyard");
  });

  it("Annexation of the Forge equips opposing equipment", () => {
    const g = scenario({
      seats: [
        {
          ...valda,
          hand: ["annexation of the forge|2", "thunder quake|3", "thunder quake|3"],
          equipment: { head: null },
        },
        { ...valda, hand: [], equipment: { head: "ironrot helm|0" } },
      ],
    });

    g.play("annexation of the forge|2", { pitch: ["thunder quake|3", "thunder quake|3"] })
      .blockWith()
      .settle()
      .chooseCard("ironrot helm|0")
      .expectEquipped(0, "head", "ironrot helm|0")
      .expectNoEquipment(1, "head");
  });

  it("Annexation of the Forge equips an opposing Parry Blade from its weapon zone", () => {
    const g = scenario({
      seats: [
        {
          ...valda,
          hand: ["annexation of the forge|2", "thunder quake|3", "thunder quake|3"],
          equipment: { head: null, chest: null, arms: null, legs: null },
        },
        { ...valda, hand: [], weapons: ["parry blade|0"], equipment: { head: null, chest: null, arms: null, legs: null } },
      ],
    });

    g.play("annexation of the forge|2", { pitch: ["thunder quake|3", "thunder quake|3"] })
      .blockWith()
      .settle()
      .chooseCard("parry blade|0");
    expect(g.state.players[0]!.weapons.map((card) => card.cardId)).toEqual([printingId("parry blade|0")]);
    expect(g.state.players[1]!.weapons).toEqual([]);
  });

  it("Annexation of the Forge does not crush a non-Guardian hero", () => {
    const g = scenario({
      seats: [
        {
          ...valda,
          hand: ["annexation of the forge|2", "thunder quake|3", "thunder quake|3"],
          equipment: { head: null },
        },
        { hero: "dorinthea", equipment: { head: "ironrot helm|0" } },
      ],
    });

    g.play("annexation of the forge|2", { pitch: ["thunder quake|3", "thunder quake|3"] })
      .blockWith()
      .settle()
      .expectNoLog("Annexation of the Forge triggers: On hit")
      .expectNoEquipment(0, "head")
      .expectEquipped(1, "head", "ironrot helm|0");
  });

  it("Test of Iron Grip makes its own controller discard after losing the clash", () => {
    const g = scenario({
      active: 1,
      seats: [
        { ...valda, hand: ["test of iron grip|1", "thunder quake|3"], deck: ["head jab|1"] },
        {
          ...valda,
          hand: ["aftershock|1", "thunder quake|3", "thunder quake|3"],
          deck: ["thunder quake|1"],
        },
      ],
    });

    g.play("aftershock|1", { pitch: ["thunder quake|3", "thunder quake|3"] })
      .blockWith("test of iron grip|1")
      .settle();

    expect(g.state.pendingDecision).toMatchObject({ chooseHook: "iron-discard", player: 0 });
    g.chooseCard("thunder quake|3")
      .expectHandSize(0, 0)
      .expectInZone(0, "thunder quake|3", "graveyard");
  });
});
