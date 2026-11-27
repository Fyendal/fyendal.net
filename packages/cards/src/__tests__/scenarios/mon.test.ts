import { describe, expect, it } from "vitest";
import { actionCandidates, applyIntent, legalIntents, projectStateFor } from "@fyendal/engine";
import { printingId, scenario } from "../harness.js";

const BLUE = "raging onslaught|3";
const SIX = "raging onslaught|2";
const SEVEN = "raging onslaught|1";

function prismSeat(extra: Record<string, unknown> = {}) {
  return { hero: "rhinar" as const, heroKey: "prism|0", ...extra };
}

function leviaSeat(extra: Record<string, unknown> = {}) {
  return { hero: "rhinar" as const, heroKey: "levia|0", ...extra };
}

function chaneSeat(extra: Record<string, unknown> = {}) {
  return { hero: "rhinar" as const, heroKey: "chane|0", ...extra };
}

function opposingGraveyardId(s: ReturnType<typeof scenario>, key: string): string {
  return String(s.state.players[1]!.graveyard.find((c) => c.cardId === printingId(key))!.instanceId);
}

describe("MON — Light Illusionist", () => {
  it("Great Library resolves into the arena and draws to five after pitching two yellows", () => {
    const library = "great library of solana|0";
    const s = scenario({
      seats: [
        prismSeat({
          hand: [library, "herald of protection|2"],
          pitch: ["arc light sentinel|2"],
          deck: Array(8).fill(BLUE),
        }),
        { hero: "dorinthea" },
      ],
    });
    s.play(library, { pitch: ["herald of protection|2"] })
      .expectInZone(0, library, "board")
      .expectZoneSize(0, "graveyard", 0)
      .endTurn()
      .expectZoneSize(0, "hand", 5);
    expect(s.state.players[0]!.flags.bonusIntellect).toBeUndefined();
  });

  it.each([0, 1] as const)("Great Library benefits qualifying hero %i regardless of controller", (active) => {
    const s = scenario({
      active,
      seats: [
        prismSeat({ board: ["great library of solana|0"], pitch: [SIX, SIX], deck: Array(8).fill(BLUE) }),
        { hero: "dorinthea", pitch: [SIX, SIX], deck: Array(8).fill(BLUE) },
      ],
    });
    s.endTurn().expectZoneSize(0, "hand", 5).expectZoneSize(1, "hand", 5);
  });

  it("Great Library does not increase intellect with fewer than two yellows", () => {
    const s = scenario({
      seats: [
        prismSeat({ hand: ["great library of solana|0", BLUE], deck: Array(8).fill(BLUE) }),
        { hero: "dorinthea" },
      ],
    });
    s.play("great library of solana|0", { pitch: [BLUE] }).endTurn().expectZoneSize(0, "hand", 4);
  });

  it.each([0, 1] as const)("Hero %i can discard two yellows to destroy a played Great Library", (active) => {
    const library = "great library of solana|0";
    const s = scenario({
      active,
      seats: [
        prismSeat({ board: [library], hand: [SIX, SIX] }),
        { hero: "dorinthea", hand: [SIX, SIX] },
      ],
    });
    s.activate(library).chooseCard(SIX).chooseCard(SIX).settle()
      .expectZoneSize(0, "board", 0)
      .expectInZone(0, library, "graveyard")
      .expectZoneSize(active, "hand", 0);
    expect(s.state.players[active]!.actionPoints).toBe(1);
  });

  it("A resolving landmark clears the previous landmark across both boards", () => {
    const library = "great library of solana|0";
    const s = scenario({
      seats: [
        prismSeat({ board: [library], hand: [library, BLUE] }),
        { hero: "dorinthea", board: [library] },
      ],
    });
    s.play(library, { pitch: [BLUE] }).expectZoneSize(0, "board", 1)
      .expectZoneSize(1, "board", 0)
      .expectInZone(0, library, "graveyard")
      .expectInZone(1, library, "graveyard");
    expect(s.state.log.some((entry) => entry.publicText?.includes("is destroyed"))).toBe(false);
  });

  it("Shared landmark activation still requires two yellows and preserves other sources' control", () => {
    const s = scenario({
      active: 1,
      seats: [
        { hero: "rhinar", board: ["great library of solana|0"] },
        { hero: "dorinthea", hand: [SIX, BLUE] },
      ],
    });
    const libraryId = s.state.players[0]!.board[0]!.instanceId;
    expect(legalIntents(s.state, 1).some((intent) =>
      intent.kind === "activate-ability" && intent.sourceInstanceId === libraryId
    )).toBe(false);
    for (const sourceInstanceId of [libraryId, s.state.players[0]!.hero.instanceId]) {
      expect(applyIntent(s.state, 1, {
        kind: "activate-ability", sourceInstanceId, pitchInstanceIds: [],
      }).ok).toBe(false);
    }
  });

  it("Seek Enlightenment puts the next attack into soul when its hit trigger resolves", () => {
    const s = scenario({
      seats: [
        prismSeat({ hand: ["seek enlightenment|1", "snatch|1", BLUE] }),
        { hero: "dorinthea" },
      ],
    });

    s.play("seek enlightenment|1", { pitch: [BLUE] })
      .play("snatch|1")
      .blockWith()
      .settle()
      .expectInZone(0, "snatch|1", "soul");
  });

  it("Prism banishes a soul card to create a Spectral Shield", () => {
    const s = scenario({
      seats: [
        prismSeat({ resources: 2, soul: [SIX] }),
        { hero: "dorinthea" },
      ],
    });

    s.activate("prism|0")
      .chooseCard(SIX)
      .expectZoneSize(0, "soul", 0)
      .expectInZone(0, SIX, "banish")
      .expectInZone(0, "spectral shield|0", "board");
  });

  it("Merciful Retribution converts a Light attack destroyed by phantasm into soul and damage", () => {
    const s = scenario({
      seats: [
        prismSeat({ board: ["merciful retribution|2"], hand: ["wartune herald|1", BLUE] }),
        { hero: "dorinthea", life: 20, hand: [SEVEN] },
      ],
    });

    s.play("wartune herald|1", { pitch: [BLUE] })
      .blockWith(SEVEN)
      .settle();
    expect(s.stackLabels()[0]).toBe("Deal 1 arcane damage to target hero");
    s.declareTarget(1)
      .expectInZone(0, "wartune herald|1", "soul")
      .expectLife(1, 19);
  });

  it("Merciful Retribution triggers on its own destruction and goes into the soul", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", life: 20, hand: ["snatch|1"] },
        prismSeat({ board: ["merciful retribution|2"] }),
      ],
    });

    s.play("snatch|1", { targetAlly: "merciful retribution|2", settle: false })
      .passUntilLayer("Deal 1 arcane damage to target hero")
      .declareTarget(0)
      .expectInZone(1, "merciful retribution|2", "soul")
      .expectLife(0, 19);
  });

  it("Parable of Humility lowers defending attack power without lowering defense", () => {
    const s = scenario({
      seats: [
        prismSeat({ board: ["parable of humility|2"], hand: ["wartune herald|1", BLUE] }),
        { hero: "dorinthea", hand: [SIX] },
      ],
    });

    s.play("wartune herald|1", { pitch: [BLUE] })
      .blockWith(SIX)
      .settle()
      .expectFinalAttack(7)
      .expectFinalDefense(3);
  });

  it("Ode to Wrath gives Illusionist attacks go again and causes extra life loss", () => {
    const s = scenario({
      seats: [
        prismSeat({ board: ["ode to wrath|2"], hand: ["spears of surreality|1", BLUE] }),
        { hero: "dorinthea", life: 20 },
      ],
    });

    s.play("spears of surreality|1", { pitch: [BLUE] })
      .blockWith()
      .settle()
      .expectLife(1, 14)
      .expectAP(0, 1);
  });

  it("Iris of Reality grants Illusionist aura attacks go again", () => {
    const s = scenario({
      seats: [
        prismSeat({ weapons: ["iris of reality|0"], board: ["parable of humility|2"], hand: [BLUE] }),
        { hero: "dorinthea" },
      ],
    });

    s.activate("parable of humility|2", { pitch: [BLUE] })
      .expectAttackValue(4)
      .blockWith()
      .settle()
      .expectAP(0, 1);
  });

  it("Luminaris lets any Illusionist aura attack, not only Ward auras", () => {
    const s = scenario({
      seats: [
        prismSeat({ weapons: ["luminaris|0"], board: ["parable of humility|2"] }),
        { hero: "dorinthea" },
      ],
    });

    s.activate("parable of humility|2").expectAttackValue(1);
  });

  it("Dream Weavers makes the next Illusionist attack lose phantasm", () => {
    const s = scenario({
      seats: [
        prismSeat({ equipment: { arms: "dream weavers|0" }, hand: ["enigma chimera|1", BLUE] }),
        { hero: "dorinthea", hand: [SEVEN] },
      ],
    });

    s.activate("dream weavers|0")
      .play("enigma chimera|1", { pitch: [BLUE] })
      .blockWith(SEVEN)
      .settle()
      .expectFinalAttack(8);
  });

  describe("defender projection", () => {
    const projected = (s: ReturnType<typeof scenario>, key: string) => {
      const view = projectStateFor(s.state, 1);
      const card = view.players[1].hand.find((held) => held.cardId === printingId(key));
      const decision = view.pendingDecision;
      return decision?.kind === "defend"
        ? decision.defenderDefense?.find((entry) => entry.instanceId === card?.instanceId)
        : undefined;
    };

    it("flags a six-power defender against Phantasm", () => {
      const s = scenario({
        seats: [prismSeat({ hand: ["enigma chimera|1", BLUE] }), { hero: "dorinthea", hand: [SIX, BLUE] }],
      });
      s.play("enigma chimera|1", { pitch: [BLUE] });
      expect(projected(s, SIX)?.triggersPhantasm).toBe(true);
      expect(projected(s, BLUE)?.triggersPhantasm).toBeUndefined();
    });

    it("counts Herald of Triumph's -1 power on the defender", () => {
      const s = scenario({
        seats: [prismSeat({ hand: ["herald of triumph|1", BLUE] }), { hero: "dorinthea", hand: [SIX, SEVEN] }],
      });
      s.play("herald of triumph|1", { pitch: [BLUE] });
      expect(projected(s, SIX)?.triggersPhantasm).toBeUndefined();
      expect(projected(s, SEVEN)?.triggersPhantasm).toBe(true);
    });

    it("drops Kayo's off-chain power from a projected defender", () => {
      const s = scenario({
        seats: [
          prismSeat({ hand: ["herald of triumph|1", BLUE] }),
          { hero: "rhinar", heroKey: "kayo|0", hand: [SIX, SEVEN] },
        ],
      });
      s.play("herald of triumph|1", { pitch: [BLUE] });
      expect(projected(s, SIX)?.triggersPhantasm).toBeUndefined();
      expect(projected(s, SEVEN)?.triggersPhantasm).toBe(true);
    });

    it("drops the flag once Dream Weavers removes Phantasm", () => {
      const s = scenario({
        seats: [
          prismSeat({ equipment: { arms: "dream weavers|0" }, hand: ["enigma chimera|1", BLUE] }),
          { hero: "dorinthea", hand: [SEVEN] },
        ],
      });
      s.activate("dream weavers|0").play("enigma chimera|1", { pitch: [BLUE] });
      expect(projected(s, SEVEN)?.triggersPhantasm).toBeUndefined();
    });
  });

  it("Dream Weavers suppresses phantasm granted by Phantasmify", () => {
    const s = scenario({
      seats: [
        prismSeat({
          equipment: { arms: "dream weavers|0" },
          hand: ["phantasmify|1", "invigorating light|1", BLUE, BLUE],
        }),
        { hero: "dorinthea", hand: [SEVEN] },
      ],
    });

    s.activate("dream weavers|0")
      .play("phantasmify|1", { pitch: [BLUE] })
      .play("invigorating light|1", { pitch: [BLUE] })
      .blockWith(SEVEN)
      .settle()
      .expectFinalAttack(11);
  });
});

describe("MON — Light and Charge", () => {
  it("Charge moves the chosen card from hand into the hero's soul", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["cross the line|1", BLUE, SIX] },
        { hero: "dorinthea" },
      ],
    });

    s.play("cross the line|1", { pitch: [BLUE] })
      .chooseCard(SIX)
      .expectInZone(0, SIX, "soul")
      .blockWith()
      .settle();
  });

  it("Bolting Blade costs 2 less for each time the hero charged this turn", () => {
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          heroKey: "ser boltyn, breaker of dawn|0",
          resources: 1,
          hand: [
            "v of the vanguard|2",
            "bolting blade|2",
            "beaming bravado|2",
            "light the way|1",
          ],
        },
        { hero: "dorinthea" },
      ],
    });

    s.play("v of the vanguard|2");
    const handId = (key: string) =>
      String(s.state.players[0]!.hand.find((c) => c.cardId === printingId(key))!.instanceId);
    s.chooseMany([handId("beaming bravado|2"), handId("light the way|1")])
      .settle()
      .blockWith()
      .activate("ser boltyn, breaker of dawn|0", { settle: false });
    s.doRaw({
      kind: "choose",
      optionId: String(s.state.players[0]!.soul[0]!.instanceId),
    });
    s.passPriority()
      .passPriority()
      .settle()
      .expectAP(0, 1)
      .expectResources(0, 0)
      .play("bolting blade|2")
      .blockWith()
      .settle()
      .expectFinalAttack(9); // 7 base +2 from V of the Vanguard
  });

  it("Herald of Judgment locks the hit hero out of playing from banish next turn", () => {
    const s = scenario({
      seats: [
        prismSeat({ hand: ["herald of judgment|2", BLUE] }),
        chaneSeat({ banish: ["ghostly visit|1"], hand: [BLUE] }),
      ],
    });

    s.play("herald of judgment|2", { pitch: [BLUE] })
      .blockWith()
      .settle()
      .endTurn()
      .expectNoLegalPlay("ghostly visit|1");
  });
});

describe("MON — Shadow Brute and Blood Debt", () => {
  it("Endless Maw publicly logs each random card banished from graveyard", () => {
    const s = scenario({
      seats: [
        leviaSeat({
          resources: 3,
          hand: ["endless maw|1"],
          graveyard: ["ghostly visit|1", "void wraith|1", "snatch|1"],
        }),
        { hero: "dorinthea" },
      ],
    });

    s.play("endless maw|1")
      .expectLog("Ghostly Visit is banished from graveyard")
      .expectLog("Void Wraith is banished from graveyard")
      .expectLog("Snatch is banished from graveyard");
  });

  it("Carrion Husk does not prevent damage or banish itself when it did not defend", () => {
    const s = scenario({
      active: 1,
      seats: [
        leviaSeat({ life: 39, equipment: { chest: "carrion husk|0" } }),
        { hero: "dorinthea", resources: 1, weapons: ["harmonized kodachi|0"] },
      ],
    });

    s.attackWithWeapon("harmonized kodachi|0")
      .blockWith()
      .settle()
      .expectLife(0, 38)
      .expectEquipped(0, "chest", "carrion husk|0")
      .expectNotInZone(0, "carrion husk|0", "banish");
  });

  it("Carrion Husk is banished when the combat chain closes after it defends", () => {
    const s = scenario({
      active: 1,
      seats: [
        leviaSeat({ life: 39, equipment: { chest: "carrion husk|0" } }),
        { hero: "dorinthea", hand: ["snatch|1"] },
      ],
    });

    s.play("snatch|1")
      .blockWith("carrion husk|0")
      .settle()
      .expectEquipped(0, "chest", "carrion husk|0")
      .expectNotInZone(0, "carrion husk|0", "banish")
      .doRaw({ kind: "close-chain" })
      .expectNoEquipment(0, "chest")
      .expectInZone(0, "carrion husk|0", "banish");
  });

  it.each([
    { life: 13, banished: true },
    { life: 14, banished: false },
  ])("Carrion Husk start-of-turn threshold at $life life", ({ life, banished }) => {
    const s = scenario({
      active: 1,
      seats: [
        leviaSeat({ life, equipment: { chest: "carrion husk|0" } }),
        { hero: "dorinthea" },
      ],
    });

    s.endTurn();
    if (banished) {
      s.expectNoEquipment(0, "chest").expectInZone(0, "carrion husk|0", "banish");
    } else {
      s.expectEquipped(0, "chest", "carrion husk|0")
        .expectNotInZone(0, "carrion husk|0", "banish");
    }
  });

  it("Blood Debt loses one life for each face-up blood-debt card in banish", () => {
    const s = scenario({
      seats: [
        leviaSeat({ life: 20, hand: [BLUE, BLUE, BLUE, BLUE], banish: ["ghostly visit|1"] }),
        { hero: "dorinthea" },
      ],
    });

    s.passActionPhase();
    s.expectLife(0, 19).expectTurn(1);
    expect(s.state.gameStats.turns[0]).toMatchObject({
      lifeLost: [1, 0],
      damageDealt: [0, 0],
    });
    expect(s.state.pendingDecision?.kind).toBe("arsenal");
    expect(s.state.stack).toHaveLength(0);
    s.settle().expectTurn(2);
  });

  it("groups different Blood Debt cards without a redundant ordering decision", () => {
    const s = scenario({
      seats: [
        leviaSeat({ life: 20, banish: ["ghostly visit|1", "void wraith|1"] }),
        { hero: "dorinthea" },
      ],
    });

    s.passActionPhase();
    s.expectLife(0, 18).expectTurn(2);
    expect(s.state.pendingDecision).toBeNull();
    expect(s.state.pendingDecision?.kind).not.toBe("order-triggers");
    expect(s.state.log.filter((entry) => entry.publicText?.includes("Blood Debt triggers")))
      .toEqual([expect.objectContaining({
        publicText: "Blood Debt triggers ×2",
        publicPayload: expect.objectContaining({
          message: {
            id: "card.log.common.blooddebt.triggered",
            values: expect.objectContaining({ occurrences: 2 }),
          },
        }),
      })]);
  });

  it("stores Blood Debt as one counted server layer beside distinct triggers", () => {
    const s = scenario({
      seats: [
        leviaSeat({
          life: 20,
          banish: ["ghostly visit|1", "void wraith|1"],
          board: ["loan shark|2"],
        }),
        { hero: "dorinthea" },
      ],
    });

    s.passActionPhase();
    expect(s.state.pendingDecision).toMatchObject({
      kind: "order-triggers",
      optionLabels: [
        "Pay Loan Shark",
        "Blood Debt — lose 1 life",
      ],
      optionCounts: [null, 2],
    });
    expect(projectStateFor(s.state, 0).pendingDecision?.optionCounts).toEqual([null, 2]);
    const order = s.state.pendingDecision?.options;
    expect(order).toHaveLength(2);
    s.doRaw({ kind: "order-triggers", optionIds: order! });
    // Ordering remains a real decision, but confirming it does not create an
    // End Phase priority window. Both layers resolve automatically.
    expect(s.state.pendingDecision).toBeNull();
    expect(s.state.stack).toHaveLength(0);
    s.expectLife(0, 16).expectTurn(2);
  });

  it("auto-resolves counted Blood Debt occurrences and the next distinct end trigger", () => {
    const s = scenario({
      seats: [
        leviaSeat({
          life: 20,
          banish: ["ghostly visit|1", "void wraith|1"],
          board: ["loan shark|2"],
        }),
        { hero: "dorinthea" },
      ],
    });

    s.passActionPhase();
    const decision = s.state.pendingDecision;
    const bloodDebt = decision?.options?.find((_, index) =>
      decision.optionLabels?.[index] === "Blood Debt — lose 1 life"
    );
    const loanShark = decision?.options?.find((_, index) =>
      decision.optionLabels?.[index] === "Pay Loan Shark"
    );
    expect(bloodDebt).toBeDefined();
    expect(loanShark).toBeDefined();
    s.doRaw({ kind: "order-triggers", optionIds: [bloodDebt!, loanShark!] });

    s.expectLife(0, 16).expectTurn(2);
    expect(s.state.stack).toHaveLength(0);
    expect(s.state.pendingDecision).toBeNull();
  });

  it("Levia suppresses Blood Debt after a 6-power card is banished this turn", () => {
    const s = scenario({
      seats: [
        leviaSeat({
          life: 20,
          hand: ["boneyard marauder|1", BLUE],
          graveyard: [SEVEN, "ghostly visit|1", "void wraith|1"],
        }),
        { hero: "dorinthea" },
      ],
    });

    s.play("boneyard marauder|1", { pitch: [BLUE] })
      .blockWith()
      .settle()
      .endTurn()
      .expectLife(0, 20);
    expect(s.state.log.some((entry) => entry.publicText?.includes("Blood Debt triggers")))
      .toBe(false);
  });

  it("Levia does not suppress Blood Debt while her hero abilities are lost", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["crush confidence|3", "titanium bauble|3"] },
        leviaSeat({
          life: 20,
          hand: ["boneyard marauder|1", BLUE],
          graveyard: [SEVEN, "ghostly visit|1", "void wraith|1"],
        }),
      ],
    });

    s.play("crush confidence|3")
      .blockWith()
      .settle()
      .expectLog("Crush Confidence: opponent loses hero abilities until end of next turn")
      .expectLife(1, 15)
      .endTurn()
      .play("boneyard marauder|1", { pitch: [BLUE] })
      .blockWith()
      .settle()
      .endTurn()
      .expectLife(1, 13);
  });

  it("Hooves of the Shadowbeast warns that no action point will be gained off-turn", () => {
    const s = scenario({
      active: 1,
      seats: [
        leviaSeat({
          resources: 1,
          equipment: { arms: "ebon fold|0", legs: "hooves of the shadowbeast|0" },
          hand: ["consuming aftermath|1"],
          deck: [BLUE],
        }),
        { hero: "dorinthea", hand: ["come to fight|1"], resources: 1 },
      ],
    });

    s.play("come to fight|1", { settle: false })
      .passPriority()
      .activate("ebon fold|0")
      .chooseCard("consuming aftermath|1");
    expect(s.state.pendingDecision?.warningMessage?.id).toBe("card.common.actionpoint.nogain");
    s.chooseOption("yes").expectAP(0, 0);
  });

  it("Hooves of the Shadowbeast can destroy itself after a 6-power card is banished", () => {
    const s = scenario({
      seats: [
        leviaSeat({
          resources: 1,
          equipment: { arms: "ebon fold|0", legs: "hooves of the shadowbeast|0" },
          hand: ["consuming aftermath|1"],
          deck: [BLUE],
        }),
        { hero: "dorinthea" },
      ],
    });

    s.activate("ebon fold|0")
      .chooseCard("consuming aftermath|1")
      .chooseOption("yes")
      .expectNoEquipment(0, "arms")
      .expectNoEquipment(0, "legs")
      .expectAP(0, 2);
  });

  it("Doomsday ignores face-down Blood Debt cards in the banished zone", () => {
    const debt = Array.from({ length: 6 }, () => "ghostly visit|1");
    const faceUp = scenario({
      seats: [leviaSeat({ hand: ["doomsday|3"], banish: debt }), { hero: "dorinthea" }],
    });
    faceUp.play("doomsday|3"); // six face-up Blood Debt cards: playable

    const faceDown = scenario({
      seats: [leviaSeat({ hand: ["doomsday|3"], banishFaceDown: debt }), { hero: "dorinthea" }],
    });
    expect(legalIntents(faceDown.state, 0).filter((i) => i.kind === "play-card")).toEqual([]);
  });

  it("Blasmophet, the Soul Harvester offers only Shadow hand cards and resolves soul banish before Hooves", () => {
    const s = scenario({
      seats: [
        leviaSeat({
          hand: ["consuming aftermath|1", BLUE],
          board: ["blasmophet, the soul harvester|0"],
          equipment: { legs: "hooves of the shadowbeast|0" },
        }),
        prismSeat({ soul: ["herald of erudition|2"] }),
      ],
    });
    const aftermathId = String(s.state.players[0]!.hand[0]!.instanceId);

    s.activate("blasmophet, the soul harvester|0");
    expect(s.state.pendingDecision?.options).toEqual(["no", aftermathId]);

    s.chooseCard("consuming aftermath|1");
    expect(s.state.pendingDecision?.chooseHook).toBe("blasmophet-soul");

    s.chooseCard("herald of erudition|2");
    expect(s.state.pendingDecision?.chooseHook).toBe("hooves-shadowbeast");

    s.chooseOption("yes")
      .expectInZone(0, "consuming aftermath|1", "banish")
      .expectInZone(0, BLUE, "hand")
      .expectInZone(1, "herald of erudition|2", "banish")
      .expectZoneSize(1, "soul", 0)
      .expectAP(0, 1);
  });

  it("Blasmophet, the Soul Harvester handles optional declines, non-Shadow hands, and ally targets", () => {
    const declineHand = scenario({
      seats: [
        leviaSeat({ hand: ["ghostly visit|1"], board: ["blasmophet, the soul harvester|0"] }),
        prismSeat({ soul: ["herald of erudition|2"] }),
      ],
    });
    declineHand
      .activate("blasmophet, the soul harvester|0")
      .chooseOption("no")
      .expectInZone(0, "ghostly visit|1", "hand")
      .expectZoneSize(1, "soul", 1);
    expect(declineHand.state.phase).toBe("defend");

    const declineSoul = scenario({
      seats: [
        leviaSeat({ hand: ["ghostly visit|1"], board: ["blasmophet, the soul harvester|0"] }),
        prismSeat({ soul: ["herald of erudition|2"] }),
      ],
    });
    declineSoul
      .activate("blasmophet, the soul harvester|0")
      .chooseCard("ghostly visit|1")
      .chooseOption("no")
      .expectInZone(0, "ghostly visit|1", "banish")
      .expectZoneSize(1, "soul", 1);
    expect(declineSoul.state.phase).toBe("defend");

    const vsAlly = scenario({
      seats: [
        leviaSeat({ hand: ["ghostly visit|1", BLUE], board: ["blasmophet, the soul harvester|0"] }),
        prismSeat({ board: ["ursur, the soul reaper|0"], soul: ["herald of erudition|2"] }),
      ],
    });
    vsAlly
      .activate("blasmophet, the soul harvester|0", { targetAlly: "ursur, the soul reaper|0" })
      .chooseCard("ghostly visit|1")
      .chooseCard("herald of erudition|2")
      .expectInZone(0, "ghostly visit|1", "banish")
      .expectInZone(1, "herald of erudition|2", "banish")
      .expectZoneSize(1, "soul", 0);

    const noShadowInHand = scenario({
      seats: [
        leviaSeat({ hand: [BLUE], board: ["blasmophet, the soul harvester|0"] }),
        prismSeat({ soul: ["herald of erudition|2"] }),
      ],
    });
    noShadowInHand
      .activate("blasmophet, the soul harvester|0")
      .expectZoneSize(1, "soul", 1);
    expect(noShadowInHand.state.phase).toBe("defend");
  });

  it("Ursur, the Soul Reaper gains go again against an ally when the defending hero has a soul", () => {
    const s = scenario({
      seats: [
        leviaSeat({ board: ["ursur, the soul reaper|0"] }),
        prismSeat({ board: ["blasmophet, the soul harvester|0"], soul: ["herald of erudition|2"] }),
      ],
    });
    s.activate("ursur, the soul reaper|0", { targetAlly: "blasmophet, the soul harvester|0" });
    expect(s.state.chain.at(-1)?.goAgain).toBe(true);
  });

  it.each([
    [false, true],
    [true, false],
  ])("Mark of the Beast is banished with its chain power (Fearless Confrontation: %s)", (weakened, sixPlus) => {
    const s = scenario({
      seats: [
        leviaSeat({ banish: [], hand: [BLUE, "mark of the beast|2"] }),
        { hero: "dorinthea", hand: weakened ? ["fearless confrontation|3"] : [] },
      ],
    });

    s.play("mark of the beast|2", { pitch: [BLUE], settle: false });
    if (weakened) {
      s.passPriority()
        .activate("fearless confrontation|3", { settle: false })
        .passPriority()
        .passPriority();
    }
    s.blockWith()
      .settle()
      .expectFinalAttack(weakened ? 5 : 6);
    while (s.state.chain.length > 0) s.passPriority();
    s.expectTurn(1).expectInZone(0, "mark of the beast|2", "banish");
    expect(s.state.players[0]!.flags.banishedSixPlusThisTurn === true).toBe(sixPlus);
  });

  it("Blood-debt attacks with conditional permission can be played from hand", () => {
    const s = scenario({
      seats: [
        leviaSeat({ banish: [], hand: [BLUE, "deep rooted evil|2"] }),
        { hero: "dorinthea" },
      ],
    });
    s.state.players[0]!.flags.banishedSixPlusThisTurn = false;

    s.play("deep rooted evil|2", { pitch: [BLUE] })
      .blockWith()
      .settle()
      .expectFinalAttack(6)
  });

  it("Blood-debt attacks with conditional permission can be played from banish", () => {
    const s = scenario({
      seats: [leviaSeat({ banish: ["deep rooted evil|2"], hand: [BLUE] }), { hero: "dorinthea" }],
    });
    s.state.players[0]!.flags.banishedSixPlusThisTurn = true;

    s.play("deep rooted evil|2", { pitch: [BLUE], fromZone: "banish" })
      .blockWith()
      .settle()
      .expectFinalAttack(6)
  });

  it("Blood-debt attacks with conditional permission cannot be played from banish", () => {
    const s = scenario({
      seats: [leviaSeat({ banish: ["deep rooted evil|2"], hand: [BLUE] }), { hero: "dorinthea" }],
    });
    s.state.players[0]!.flags.banishedSixPlusThisTurn = false;
    expect(legalIntents(s.state, 0).filter((i) => i.kind === "play-from-zone" && i.zone === "banish")).toEqual([]);
  });

  it("Blasmophet can grant Deep Rooted Evil a separate play-from-banish permission", () => {
    const s = scenario({
      seats: [
        leviaSeat({
          banish: ["deep rooted evil|2"],
          hand: [BLUE],
          board: ["blasmophet, the insatiable hunger|0"],
        }),
        { hero: "dorinthea" },
      ],
    });
    s.state.players[0]!.flags.banishedSixPlusThisTurn = false;

    s.play("deep rooted evil|2", { pitch: [BLUE], fromZone: "banish" })
      .blockWith()
      .settle()
      .expectFinalAttack(6);
  });

  it("Soul Harvest banishes exactly 6 chosen graveyard cards and counts blood debt", () => {
    const s = scenario({
      seats: [
        leviaSeat({
          resources: 6,
          hand: ["soul harvest|3"],
          graveyard: ["ghostly visit|1", "void wraith|1", "snatch|1", "snatch|2", "snatch|3", SIX, SEVEN],
        }),
        { hero: "dorinthea" },
      ],
    });

    s.play("soul harvest|3", { settle: false });
    while (s.state.pendingDecision?.chooseHook !== "soul-harvest-banish") s.passPriority();
    const pd = s.state.pendingDecision!;
    expect([pd.minimumSelections, pd.maximumSelections]).toEqual([6, 6]);
    expect(pd.options).toHaveLength(7);
    const graveyardId = (key: string) =>
      String(s.state.players[0]!.graveyard.find((c) => c.cardId === printingId(key))!.instanceId);
    const chosen = ["ghostly visit|1", "snatch|1", "snatch|2", "snatch|3", SIX, SEVEN].map(graveyardId);

    expect(() => s.doRaw({ kind: "choose-many", optionIds: chosen.slice(0, 5) })).toThrow();
    s.chooseMany(chosen)
      .settle()
      .expectZoneSize(0, "banish", 6)
      .expectInZone(0, "void wraith|1", "graveyard")
      .expectAttackValue(7);
  });
});

describe("MON — Chane and banished-zone play", () => {
  it("Chane creates a Soul Shackle and gives the next Runeblade action go again", () => {
    const s = scenario({
      seats: [
        chaneSeat({ hand: ["vexing malice|1", BLUE] }),
        { hero: "dorinthea", life: 20 },
      ],
    });

    s.activate("chane|0")
      .expectInZone(0, "soul shackle|0", "board")
      .play("vexing malice|1", { pitch: [BLUE] })
      .blockWith()
      .settle()
      .expectAP(0, 1)
      .expectLife(1, 15);
  });

  it("Chane gives a Runeblade weapon attack go again", () => {
    const s = scenario({
      seats: [
        chaneSeat({
          weapons: ["nebula blade|0"],
          hand: [BLUE],
          banish: ["ghostly visit|1"],
        }),
        { hero: "dorinthea" },
      ],
    });

    s.activate("chane|0")
      .attackWithWeapon("nebula blade|0", { pitch: [BLUE] })
      .blockWith()
      .settle()
      .expectAP(0, 1)
      .play("ghostly visit|1", { fromZone: "banish" });
  });

  it("Soul Shackle banishes the top card at the beginning of its controller's action phase", () => {
    const s = scenario({
      seats: [
        chaneSeat({ board: ["soul shackle|0"], hand: [BLUE, BLUE, BLUE, BLUE], deck: ["ghostly visit|1"] }),
        { hero: "dorinthea" },
      ],
    });

    s.endTurn()
      .endTurn()
      .expectInZone(0, "ghostly visit|1", "banish");
  });

  it("Blood-debt attacks with static permission can be played from banish", () => {
    const s = scenario({
      seats: [
        chaneSeat({ banish: ["ghostly visit|1"], hand: [BLUE] }),
        { hero: "dorinthea" },
      ],
    });

    s.play("ghostly visit|1", { pitch: [BLUE], fromZone: "banish" })
      .blockWith()
      .settle()
      .expectFinalAttack(4);
  });

  it("Seeping Shadows buffs the next qualifying attack and gives it go again", () => {
    const s = scenario({
      seats: [
        chaneSeat({ banish: ["seeping shadows|1"], hand: [BLUE, "bounding demigon|1"] }),
        { hero: "dorinthea" },
      ],
    });

    s.play("seeping shadows|1", { pitch: [BLUE], fromZone: "banish" })
      .play("bounding demigon|1")
      .blockWith()
      .settle()
      .expectFinalAttack(4)
      .expectAP(0, 1);
  });

  it("Spew Shadow grants one selected banished attack permission and a Light-target bonus", () => {
    const s = scenario({
      seats: [
        chaneSeat({ banish: ["ghostly visit|1"], hand: ["spew shadow|1", BLUE] }),
        prismSeat(),
      ],
    });

    s.play("spew shadow|1", { pitch: [BLUE] })
      .chooseCard("ghostly visit|1")
      .play("ghostly visit|1", { fromZone: "banish" })
      .blockWith()
      .settle()
      .expectFinalAttack(6);
  });

  it("Invert Existence chooses opposing graveyard cards and its arcane damage maintains Spellbound Creepers", () => {
    const s = scenario({
      seats: [
        chaneSeat({
          resources: 5,
          banish: ["ghostly visit|1", "invert existence|3"],
          equipment: { legs: "spellbound creepers|0" },
        }),
        {
          hero: "dorinthea",
          life: 20,
          graveyard: ["ironrot gauntlet|0", "snatch|1", "snapback|3"],
        },
      ],
    });

    s.activate("chane|0")
      .play("ghostly visit|1", { fromZone: "banish" })
      .blockWith()
      .settle()
      .expectLife(1, 16)
      .activate("spellbound creepers|0")
      .play("invert existence|3", { fromZone: "banish" });
    const pd = s.state.pendingDecision!;
    expect(pd.chooseHook).toBe("invert-existence-banish");
    expect([pd.minimumSelections, pd.maximumSelections]).toEqual([0, 2]);
    expect(pd.options).toHaveLength(3);
    s.chooseMany([opposingGraveyardId(s, "snatch|1"), opposingGraveyardId(s, "snapback|3")])
      .settle()
      .expectLife(1, 14)
      .expectLog("takes 2 arcane damage")
      .expectInZone(1, "snatch|1", "banish")
      .expectInZone(1, "snapback|3", "banish")
      .expectInZone(1, "ironrot gauntlet|0", "graveyard")
      .endTurn()
      .expectEquipped(0, "legs", "spellbound creepers|0");
  });

  it("Invert Existence only deals damage for an attack and a non-attack action", () => {
    const s = scenario({
      seats: [
        chaneSeat({ resources: 3, banish: ["invert existence|3"] }),
        {
          hero: "dorinthea",
          life: 20,
          graveyard: ["snatch|1", "ironrot gauntlet|0"],
        },
      ],
    });

    s.play("invert existence|3", { fromZone: "banish" })
      .doRaw({
        kind: "choose-many",
        optionIds: [opposingGraveyardId(s, "snatch|1"), opposingGraveyardId(s, "ironrot gauntlet|0")],
      })
      .settle()
      .expectLife(1, 20);
  });

  it("Invert Existence may banish fewer than two cards", () => {
    const s = scenario({
      seats: [
        chaneSeat({ resources: 3, banish: ["invert existence|3"] }),
        { hero: "dorinthea", graveyard: ["snatch|1", "snapback|3"] },
      ],
    });

    s.play("invert existence|3", { fromZone: "banish" })
      .chooseMany([opposingGraveyardId(s, "snatch|1")])
      .settle()
      .expectInZone(1, "snatch|1", "banish")
      .expectInZone(1, "snapback|3", "graveyard");
  });
});

describe("MON — generic commons and rares", () => {
  it("Blood Drop Brocade requires physical damage in the current turn", () => {
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          hand: ["fry|1", SIX],
          equipment: { chest: "blood drop brocade|0" },
        },
        { hero: "dorinthea", hand: ["fry|1"] },
      ],
    });

    const brocade = s.state.players[0]!.equipment.chest!;
    expect(actionCandidates(s.state, 0)).not.toContainEqual(expect.objectContaining({
      kind: "activate-ability",
      sourceInstanceId: brocade.instanceId,
    }));

    s.play("fry|1").blockWith().settle();
    expect(s.state.players[0]!.flags.physicalDamageDealtThisTurn).toBe(true);
    expect(actionCandidates(s.state, 0)).toContainEqual(expect.objectContaining({
      kind: "activate-ability",
      sourceInstanceId: brocade.instanceId,
    }));

    s.endTurn();
    s.play("fry|1").blockWith(SIX).passPriority();

    expect(s.state.players[0]!.flags.physicalDamageDealtThisTurn).not.toBe(true);
    expect(s.state.players[0]!.flags.physicalDamageTakenThisTurn).not.toBe(true);
    expect(actionCandidates(s.state, 0)).not.toContainEqual(expect.objectContaining({
      kind: "activate-ability",
      sourceInstanceId: brocade.instanceId,
    }));
    expect(legalIntents(s.state, 0)).not.toContainEqual(expect.objectContaining({
      kind: "activate-ability",
      sourceInstanceId: brocade.instanceId,
    }));
  });

  it("Pulping gains dominate from a random 6-power discard and go again under two defenders", () => {
    const s = scenario({
      seats: [
        { hero: "dorinthea", hand: ["pulping|2", BLUE], deck: [SEVEN] },
        { hero: "rhinar", hand: [SIX] },
      ],
    });

    s.play("pulping|2", { pitch: [BLUE] })
      .blockWith(SIX)
      .settle()
      .expectAP(0, 1);
    expect(s.state.chain.at(-1)?.flags.dominateAtResolution).toBe(true);
  });

  it("Seek Horizon puts a chosen hand card on top and gains go again", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["seek horizon|1", SIX] },
        { hero: "dorinthea" },
      ],
    });

    s.play("seek horizon|1")
      .chooseCard(SIX)
      .blockWith()
      .settle()
      .expectDeckTop(0, SIX)
      .expectAP(0, 1);
  });

  it("Captain's Call buffs the next qualifying attack", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["captain's call|1", "smash with big tree|1", BLUE] },
        { hero: "dorinthea" },
      ],
    });

    s.play("captain's call|1")
      .chooseOption("power")
      .play("smash with big tree|1", { pitch: [BLUE] })
      .blockWith()
      .settle()
      .expectFinalAttack(9);
  });

  it("Memorial Ground puts a qualifying graveyard attack on top of the deck", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["memorial ground|1"], graveyard: ["ghostly visit|1"] },
        { hero: "dorinthea" },
      ],
    });

    s.play("memorial ground|1")
      .chooseCard("ghostly visit|1")
      .expectDeckTop(0, "ghostly visit|1");
  });

  it("Nourishing Emptiness grants +1 intellect on hit with no attack action in graveyard", () => {
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          hand: ["nourishing emptiness|1", BLUE],
          deck: [SEVEN, SEVEN, SEVEN, SEVEN, SEVEN],
        },
        { hero: "dorinthea" },
      ],
    });

    s.play("nourishing emptiness|1", { pitch: [BLUE] })
      .blockWith()
      .settle()
      .endTurn()
      .expectHandSize(0, 5);
  });

  it("Nourishing Emptiness has neither conditional effect with an attack action in graveyard", () => {
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          hand: ["nourishing emptiness|1", BLUE],
          deck: [SEVEN, SEVEN, SEVEN, SEVEN, SEVEN],
          graveyard: [SIX],
        },
        { hero: "dorinthea" },
      ],
    });

    s.play("nourishing emptiness|1", { pitch: [BLUE] })
      .blockWith()
      .settle();

    expect(s.state.chain.at(-1)?.flags.dominateAtResolution).not.toBe(true);
    s.endTurn().expectHandSize(0, 4);
  });
});

describe("MON — rules regression coverage", () => {
  it("Shadow of Blasmophet draws, discards, and searches after discarding a 6+ card", () => {
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          hand: ["shadow of blasmophet|1", BLUE, SEVEN],
          deck: [SIX, "ghostly visit|1"],
        },
        { hero: "dorinthea" },
      ],
    });

    s.play("shadow of blasmophet|1", { pitch: [BLUE] })
      .expectLog("draws 1 card(s)")
      .expectLog("discards")
      .expectHandSize(0, 1)
      .expectZoneSize(0, "graveyard", 1)
      .chooseCard("ghostly visit|1")
      .expectInZone(0, "ghostly visit|1", "banish")
      .expectNotInZone(0, "ghostly visit|1", "deck");
  });

  it("Ravenous Meataxe costs 2 resources to attack", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", weapons: ["ravenous meataxe|0"], resources: 2 },
        { hero: "dorinthea" },
      ],
    });

    s.activate("ravenous meataxe|0", { settle: false }).expectResources(0, 0);
  });

  it("Tear Limb from Limb buffs the next Brute attack by that attack's base power", () => {
    const s = scenario({
      seats: [
        { hero: "dorinthea", hand: ["tear limb from limb|3", "swing big|1"], deck: ["swing big|1"], resources: 4 },
        { hero: "rhinar" },
      ],
    });

    s.play("tear limb from limb|3")
      .expectInZone(0, "swing big|1", "graveyard")
      .play("swing big|1")
      .expectAttackValue(16);
  });

  it("Valiant Dynamo removes a Battleworn counter after two weapon attacks", () => {
    const s = scenario({
      seats: [
        {
          hero: "dorinthea",
          equipment: { legs: "valiant dynamo|0" },
          hand: ["on a knife edge|2", BLUE],
        },
        { hero: "rhinar", hand: ["pack hunt|1", BLUE] },
      ],
      active: 1,
    });

    s.play("pack hunt|1", { pitch: [BLUE] })
      .blockWith("valiant dynamo|0")
      .settle()
      .endTurn()
      .expectEquipmentDefense(0, "legs", 0)
      .play("on a knife edge|2")
      .attackWithWeapon()
      .blockWith()
      .settle()
      .attackWithWeapon()
      .blockWith()
      .settle()
      .passActionPhase()
      .chooseOption("yes")
      .expectEquipmentDefense(0, "legs", 1);
  });

  it("Spectra auras can be attacked and destroy themselves before the attack resolves", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["snatch|1"] },
        prismSeat({ board: ["parable of humility|2"], hand: ["sigil of solace|1"] }),
      ],
    });

    s.play("snatch|1", { targetAlly: "parable of humility|2", settle: false });
    expect(s.state.stack[0]?.engineEffect).toEqual({ kind: "spectra-destroy" });
    s.expectInZone(1, "parable of humility|2", "board");

    s.settle()
      .expectInZone(1, "parable of humility|2", "graveyard")
      .expectInZone(0, "snatch|1", "graveyard");
    expect(s.state.chain).toHaveLength(0);
  });

  it("Rise Above can put a hand card on top instead of paying resources", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["snatch|1"] },
        { hero: "dorinthea", hand: ["rise above|1", SIX] },
      ],
    });

    s.play("snatch|1")
      .blockWith()
      .passPriority()
      .react("rise above|1", { alternativeCost: SIX })
      .expectDeckTop(1, SIX);
  });

  it("Soul Reaping can banish hand cards instead of paying resources", () => {
    const s = scenario({
      seats: [
        chaneSeat({ hand: ["soul reaping|1", "ghostly visit|1"] }),
        { hero: "dorinthea" },
      ],
    });

    s.play("soul reaping|1", { alternativeCost: "ghostly visit|1" })
      .expectInZone(0, "ghostly visit|1", "banish")
      .expectResources(0, 1);
  });

  it("Blinding Beam costs one less when it targets a Shadow card", () => {
    const s = scenario({
      seats: [
        chaneSeat({ hand: ["ghostly visit|1", BLUE] }),
        prismSeat({ hand: ["blinding beam|1", BLUE] }),
      ],
    });

    s.play("ghostly visit|1", { pitch: [BLUE] })
      .blockWith(BLUE)
      .passPriority();

    const link = s.state.chain[s.state.chain.length - 1]!;
    const beamTargets = legalIntents(s.state, 1)
      .flatMap((intent) =>
        (intent.kind === "play-card" || intent.kind === "play-from-arsenal") &&
        intent.instanceId === s.state.players[1]!.hand[0]!.instanceId
          ? [intent.targetCardInstanceId]
          : []);
    expect(beamTargets).toEqual([link.attackingCard.instanceId]);

    s.react("blinding beam|1", { targetCard: "ghostly visit|1", settle: false })
      .passPriority()
      .passPriority();
    s.expectAttackValue(1);
  });

  it("Dimenxxional Gateway offers its Shadow banish after arcane prevention", () => {
    const s = scenario({
      seats: [
        chaneSeat({ hand: ["dimenxxional gateway|3", BLUE], deck: ["unhallowed rites|1"] }),
        {
          hero: "dorinthea",
          resources: 1,
          equipment: { head: "nullrune hood|0" },
        },
      ],
    });

    s.play("dimenxxional gateway|3", { pitch: [BLUE] })
      .chooseOption("top")
      .chooseOption("pay 1")
      .chooseCard("unhallowed rites|1")
      .expectInZone(0, "unhallowed rites|1", "banish");
  });
});

describe("MON — granted hit effects", () => {
  it("Shadow Puppetry's granted hit effect looks at and may banish the top card", () => {
    const g = scenario({
      seats: [
        { hero: "rhinar", hand: ["shadow puppetry|1", "head jab|1"], deck: ["head jab|2"] },
        { hero: "dorinthea", hand: [] },
      ],
    });
    g.play("shadow puppetry|1");
    g.play("head jab|1").expectAttackValue(4).blockWith().settle(); // 3 + 1, hits
    // "If this attack hits, look at the top card of your deck. You may banish it."
    const top = g.state.players[0]!.deck[0]!;
    expect(g.state.pendingDecision?.chooseHook).toBe("shadow-puppetry-banish");
    expect(g.state.pendingDecision?.options).toContain(String(top.instanceId));
    expect(
      projectStateFor(g.state, 0).log.some((line) => line.includes("You look at Head Jab")),
    ).toBe(true);
    g.chooseCard("head jab|2").expectInZone(0, "head jab|2", "banish");
  });

  it("opens only one empty Damage Step priority round after Shadow Puppetry resolves", () => {
    const g = scenario({
      seats: [
        {
          hero: "rhinar",
          hand: ["shadow puppetry|1", "head jab|1", "sigil of solace|3"],
          deck: ["head jab|2"],
        },
        { hero: "dorinthea", hand: [] },
      ],
    });

    g.play("shadow puppetry|1");
    g.play("head jab|1").blockWith().settle();
    expect(g.state.pendingDecision?.chooseHook).toBe("shadow-puppetry-banish");
    expect(legalIntents(g.state, 0)).toContainEqual({ kind: "choose", optionId: "no" });

    g.doRaw({ kind: "choose", optionId: "no" });
    expect(g.state.stack).toHaveLength(0);
    expect(g.state.pendingDecision).toMatchObject({ kind: "priority-window", player: 0 });

    g.passPriority().passPriority();
    expect(g.state.chain[0]?.resolved).toBe(true);
    expect(g.state.phase).toBe("action");
  });
});
