import { describe, expect, it } from "vitest";
import { legalIntents, projectStateFor } from "@fyendal/engine";
import { cardData, scripts } from "../../index.js";
import { printingId, scenario } from "../harness.js";

const BLUE = "wrecker romp|3";
const NON_ATTACK = "nimblism|3";
const GRAPHENE = "graphene chelicera|0";

// Swaps in the attacker's last hand card, then stops at the defender's reaction priority.
function swapToLastHandCard(s: ReturnType<typeof scenario>): void {
  s.activate("uzuri|0");
  s.doRaw({ kind: "choose", optionId: String(s.state.players[0]!.hand.at(-1)!.instanceId) });
  while (s.state.stack.length > 0 || s.state.priorityPlayer !== 1) s.passPriority();
}

function resolveStack(s: ReturnType<typeof scenario>): void {
  while (s.state.stack.length > 0) s.passPriority();
}

function reactionPlayableAfterSwap(s: ReturnType<typeof scenario>, reaction: number): boolean {
  swapToLastHandCard(s);
  return legalIntents(s.state, 1).some((intent) => intent.kind === "play-card" && intent.instanceId === reaction);
}

describe("OUT — registration and core mechanics", () => {
  it("registers every printing and all heroes", () => {
    expect(Object.keys(cardData).filter((id) => id.startsWith("OUT"))).toHaveLength(239);
    for (const id of ["OUT002", "OUT003", "OUT046", "OUT047", "OUT090", "OUT092"]) {
      expect(cardData[id]?.types).toContain("hero");
      expect(scripts[id]).toBeDefined();
    }
  });

  it("Trench of Sunken Treasure does not prevent arcane damage without payment", () => {
    const g = scenario({
      seats: [
        { hero: "rhinar", board: ["runechant|0"], hand: ["ravenous rabble|1"] },
        { hero: "dorinthea", hand: [], equipment: { chest: "trench of sunken treasure|0" } },
      ],
    });

    g.play("ravenous rabble|1").expectLife(1, 19);
    expect(g.state.pendingDecision?.kind).toBe("defend");
  });

  it("Looking for a Scrap gains +1 and go again only when its additional cost is paid", () => {
    const declined = scenario({
      seats: [
        { hero: "rhinar", resources: 2, hand: ["looking for a scrap|1"], graveyard: ["infect|3"] },
        { hero: "dorinthea" },
      ],
    });
    declined.play("looking for a scrap|1").chooseOption("pass").blockWith().settle().expectAP(0, 0);

    const paid = scenario({
      seats: [
        { hero: "rhinar", resources: 2, hand: ["looking for a scrap|1"], graveyard: ["infect|3"] },
        { hero: "dorinthea" },
      ],
    });
    const base = cardData[paid.state.players[0]!.hand[0]!.cardId]!.attack ?? 0;
    paid.play("looking for a scrap|1")
      .chooseCard("infect|3")
      .expectAttackValue(base + 1)
      .blockWith()
      .settle()
      .expectAP(0, 1);
  });

  it("Looking for a Scrap can banish a 1 power card that Kayo set to 6 base power on the chain", () => {
    const g = scenario({
      seats: [
        {
          hero: "rhinar",
          heroKey: "kayo, strong-arm|0",
          weapons: [],
          resources: 4,
          hand: ["insult to injury|3", "looking for a scrap|1"],
          deck: [BLUE, BLUE, BLUE, BLUE, BLUE, BLUE],
        },
        { hero: "dorinthea" },
      ],
    });
    g.play("insult to injury|3")
      .blockWith()
      .activate("kayo, strong-arm|0", { settle: false })
      .passPriority()
      .passPriority()
      .expectAttackValue(6)
      .endTurn()
      .endTurn()
      .expectInZone(0, "insult to injury|3", "graveyard");

    const base = cardData[printingId("looking for a scrap|1")]!.attack ?? 0;
    g.play("looking for a scrap|1", { pitch: [BLUE] })
      .chooseCard("insult to injury|3")
      .expectAttackValue(base + 1)
      .expectInZone(0, "insult to injury|3", "banish");
  });

  it("Arakni gives only the first stealth attack go again and Prowl buffs the next one", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "arakni, solitary confinement|0", hand: ["prowl|1", "infect|1"] },
        { hero: "dorinthea" },
      ],
    });
    s.play("prowl|1").blockWith().settle().expectAP(0, 1)
      .play("infect|1").expectAttackValue(4).blockWith().settle().expectAP(0, 0)
      .expectInZone(1, "bloodrot pox|0", "board");
  });

  it.each([
    ["nerve scalpel|0", "ancestral empowerment|1", 2],
    ["orbitoclast|0", "bloodrush bellow|2", 2],
    ["scale peeler|0", "ironrot helm|0", 0],
  ] as const)("%s applies its delayed defense penalty when the matching card defends", (dagger, defender, expectedDefense) => {
    const defenderEquipment = defender === "ironrot helm|0"
      ? { head: defender }
      : undefined;
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          heroKey: "arakni, solitary confinement|0",
          resources: 2,
          hand: ["infect|1"],
          weapons: [dagger],
        },
        {
          hero: "dorinthea",
          ...(defenderEquipment ? { equipment: defenderEquipment } : { hand: [defender] }),
        },
      ],
    });

    s.attackWithWeapon(dagger).blockWith().settle()
      .play("infect|1")
      .blockWith(defender)
      .settle()
      .expectFinalDefense(expectedDefense);
  });

  it("an activated attack reaction enables Sneak Attack's +4 power", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", resources: 4, hand: ["sneak attack|1"], equipment: { arms: "fisticuffs|0" } },
        { hero: "dorinthea" },
      ],
    });
    s.play("sneak attack|1").blockWith()
      .activate("fisticuffs|0", { settle: false })
      .passPriority().passPriority()
      .expectAttackValue(8);
  });

  it("Spreading Plague counts defense reactions only after they resolve", () => {
    const responding = scenario({
      seats: [
        {
          hero: "rhinar",
          heroKey: "arakni, solitary confinement|0",
          resources: 2,
          hand: ["leave no witnesses|1", "spreading plague|2"],
        },
        { hero: "dorinthea", hand: ["flic flak|1"] },
      ],
    });

    responding.play("leave no witnesses|1")
      .blockWith()
      .passPriority() // defender's reaction window
      .react("flic flak|1", { settle: false })
      .passPriority() // defender passes priority after playing Flic Flak
      .react("spreading plague|2", { settle: false })
      .passPriority().passPriority(); // Spreading Plague resolves above Flic Flak

    responding.expectZoneSize(1, "board", 0);

    const afterResolution = scenario({
      seats: [
        {
          hero: "rhinar",
          heroKey: "arakni, solitary confinement|0",
          resources: 2,
          hand: ["leave no witnesses|1", "spreading plague|2"],
        },
        { hero: "dorinthea", hand: ["flic flak|1"] },
      ],
    });

    afterResolution.play("leave no witnesses|1")
      .blockWith()
      .passPriority() // defender's reaction window
      .react("flic flak|1", { settle: false })
      .passPriority().passPriority() // Flic Flak resolves and becomes defending
      .react("spreading plague|2")
      .expectInZone(1, "bloodrot pox|0", "board");
  });

  it("shows Flick Knives on the chain after its attack reaction resolves", () => {
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          hand: ["infect|1"],
          equipment: { arms: "flick knives|0" },
          weapons: ["spider's bite|0", "nerve scalpel|0"],
        },
        { hero: "dorinthea" },
      ],
    });
    s.play("infect|1").blockWith()
      .activate("flick knives|0", { settle: false });

    expect(projectStateFor(s.state, 0).chain.at(-1)?.reactions).toEqual([]);
    s.passPriority().passPriority();
    expect(projectStateFor(s.state, 0).chain.at(-1)?.reactions).toEqual([]);
    s.chooseCard("spider's bite|0");
    expect(projectStateFor(s.state, 0).chain.at(-1)?.reactions).toContainEqual(
      expect.objectContaining({ cardId: "OUT139" }),
    );
  });

  it("Humble suppresses the defending hero through the end of their next turn", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["humble|1", BLUE] },
        { hero: "dorinthea" },
      ],
    });
    s.play("humble|1", { pitch: [BLUE] }).blockWith().settle();
    expect(s.state.modifiers).toContainEqual(expect.objectContaining({
      seat: 1,
      suppressesHeroAbilities: true,
      expiresAtEndOfSeatTurn: 1,
    }));
  });

  it("Toxicity makes the next Assassin or Ranger hit cause life loss", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", resources: 1, hand: ["toxicity|1", "infect|1"] },
        { hero: "dorinthea" },
      ],
    });
    s.play("toxicity|1").play("infect|1").blockWith().settle().expectLife(1, 12);
  });

  it("Codex of Frailty makes an opponent with an empty arsenal recover and discard an attack", () => {
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          hand: ["codex of frailty|2", BLUE],
          graveyard: ["infect|1"],
        },
        {
          hero: "dorinthea",
          hand: [NON_ATTACK],
          graveyard: ["the weakest link|1"],
        },
      ],
    });

    s.play("codex of frailty|2")
      .chooseCard("infect|1")
      .chooseCard("the weakest link|1")
      .chooseCard(BLUE)
      .chooseCard(NON_ATTACK)
      .expectInZone(0, "infect|1", "arsenal")
      .expectInZone(1, "the weakest link|1", "arsenal")
      .expectInZone(1, NON_ATTACK, "graveyard")
      .expectLog("Infect is put face down into")
      .expectLog("The Weakest Link is put face down into")
      .expectNoLog("puts a card face down into arsenal");
    expect(s.state.players[1]!.arsenal[0]!.faceDown).toBe(true);
    const moves = s.state.log.flatMap((entry) =>
      entry.publicPayload?.event?.kind === "card-moved" ? [entry.publicPayload.event] : []);
    expect(moves).toContainEqual(expect.objectContaining({ from: "graveyard", to: "arsenal", ownerSeat: 1, faceDown: true }));
  });

  it("Codex of Frailty cannot recover a face-down graveyard attack", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["codex of frailty|2", BLUE] },
        {
          hero: "dorinthea",
          hand: [NON_ATTACK],
          graveyard: ["the weakest link|1"],
        },
      ],
    });
    s.state.players[1]!.graveyard[0]!.faceDown = true;

    s.play("codex of frailty|2")
      .expectInZone(1, "the weakest link|1", "graveyard")
      .expectInZone(1, NON_ATTACK, "hand");
    expect(s.state.players[1]!.arsenal).toHaveLength(0);
    expect(s.state.pendingDecision).toBeNull();
  });

  it("Codex of Inertia makes only heroes whose arsenal took the top card discard", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["codex of inertia|2", NON_ATTACK], deck: ["infect|1"] },
        {
          hero: "dorinthea",
          arsenal: ["head shot|1"],
          hand: [BLUE],
          deck: ["the weakest link|1"],
        },
      ],
    });

    s.play("codex of inertia|2")
      .chooseCard(NON_ATTACK)
      .expectInZone(0, "infect|1", "arsenal")
      .expectInZone(0, NON_ATTACK, "graveyard")
      .expectInZone(1, BLUE, "hand")
      .expectDeckTop(1, "the weakest link|1");
    expect(s.state.pendingDecision).toBeNull();
  });

  describe("Codex choices start with the controller when seat 1 plays it", () => {
    // Makes each choice in order and returns the seat that made it.
    const chooseInOrder = (s: ReturnType<typeof scenario>, keys: string[]) => keys.map((key) => {
      const seat = s.state.pendingDecision!.player;
      s.chooseCard(key);
      return seat;
    });

    it("Codex of Bloodrot", () => {
      const s = scenario({ active: 1, seats: [
        { hero: "rhinar", hand: [NON_ATTACK] },
        { hero: "dorinthea", hand: ["codex of bloodrot|2", BLUE] },
      ] });

      s.play("codex of bloodrot|2");

      expect(chooseInOrder(s, [BLUE, NON_ATTACK])).toEqual([1, 0]);
      s.expectInZone(1, BLUE, "arsenal").expectInZone(0, NON_ATTACK, "arsenal");
    });

    it("Codex of Frailty", () => {
      const s = scenario({ active: 1, seats: [
        { hero: "rhinar", hand: [NON_ATTACK], graveyard: ["infect|1"] },
        { hero: "dorinthea", hand: ["codex of frailty|2", BLUE], graveyard: ["the weakest link|1"] },
      ] });

      s.play("codex of frailty|2");

      expect(chooseInOrder(s, ["the weakest link|1", "infect|1", BLUE, NON_ATTACK])).toEqual([1, 0, 1, 0]);
      s.expectInZone(1, BLUE, "graveyard").expectInZone(0, NON_ATTACK, "graveyard");
    });

    it("Codex of Inertia", () => {
      const s = scenario({ active: 1, seats: [
        { hero: "rhinar", hand: [NON_ATTACK], deck: ["infect|1"] },
        { hero: "dorinthea", hand: ["codex of inertia|2", BLUE], deck: ["the weakest link|1"] },
      ] });

      s.play("codex of inertia|2");

      expect(chooseInOrder(s, [BLUE, NON_ATTACK])).toEqual([1, 0]);
      s.expectInZone(1, BLUE, "graveyard").expectInZone(0, NON_ATTACK, "graveyard");
    });
  });

  it("Codex of Frailty fills New Horizon's empty additional arsenal zone", () => {
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          heroKey: "lexi, livewire|0",
          equipment: { head: "new horizon|0" },
          arsenal: ["head shot|1"],
          hand: ["codex of frailty|2", BLUE],
          graveyard: ["infect|1"],
        },
        { hero: "dorinthea" },
      ],
    });

    s.play("codex of frailty|2")
      .chooseCard("infect|1")
      .chooseCard(BLUE)
      .expectInZone(0, "head shot|1", "arsenal")
      .expectInZone(0, "infect|1", "arsenal");
    expect(s.state.players[0]!.arsenal).toHaveLength(2);
    expect(s.state.players[0]!.arsenal[1]?.arsenalSlot).toBe(1);
  });

  it("Codex of Bloodrot fills New Horizon's empty additional arsenal zone", () => {
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          heroKey: "lexi, livewire|0",
          equipment: { head: "new horizon|0" },
          arsenal: ["head shot|1"],
          hand: ["codex of bloodrot|2", BLUE],
        },
        { hero: "dorinthea" },
      ],
    });

    s.play("codex of bloodrot|2")
      .chooseCard(BLUE)
      .expectInZone(0, "head shot|1", "arsenal")
      .expectInZone(0, BLUE, "arsenal");
    expect(s.state.players[0]!.arsenal).toHaveLength(2);
    expect(s.state.players[0]!.arsenal[1]?.arsenalSlot).toBe(1);
  });

  it("Hurl attributes its optional effect hit to the chosen dagger and destroys it", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", resources: 1, hand: ["hurl|1"], weapons: ["spider's bite|0"] },
        { hero: "dorinthea" },
      ],
    });
    s.play("hurl|1").chooseOption("pay").chooseCard("spider's bite|0")
      .expectLife(1, 19);
    expect(s.state.players[0]!.weapons).toHaveLength(0);
  });

  it("Flick Knives chooses an eligible dagger, including Kiss of Death on a prior link", () => {
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          heroKey: "arakni, solitary confinement|0",
          weapons: ["spider's bite|0"],
          equipment: { arms: "flick knives|0" },
          hand: ["kiss of death|1", "infect|1"],
        },
        { hero: "dorinthea", hand: [BLUE, BLUE] },
      ],
    });

    s.play("kiss of death|1").blockWith(BLUE).settle().expectAP(0, 1);
    const kissId = s.state.chain[0]!.attackingCard.instanceId;
    const weaponId = s.state.players[0]!.weapons[0]!.instanceId;

    s.play("infect|1").blockWith(BLUE).activate("flick knives|0");
    expect(s.state.pendingDecision?.options).toEqual(expect.arrayContaining([
      String(kissId),
      String(weaponId),
    ]));

    s.chooseCard("kiss of death|1").expectLife(1, 18);
    expect(s.state.players[0]!.weapons.map((card) => card.instanceId)).toContain(weaponId);
    expect(s.state.players[0]!.graveyard.map((card) => card.instanceId)).toContain(kissId);
    expect(s.state.chain[0]!.flags.attackGone).toBe(true);
  });

  it("Flick Knives applies Hunter's Klaive's on-hit effect", () => {
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          hand: ["infect|1"],
          weapons: ["hunter's klaive|0"],
          equipment: { arms: "flick knives|0" },
        },
        { hero: "dorinthea" },
      ],
    });
    const klaiveId = s.state.players[0]!.weapons[0]!.instanceId;

    s.play("infect|1").blockWith()
      .activate("flick knives|0", { settle: false })
      .passPriority().passPriority()
      .doRaw({ kind: "choose", optionId: String(klaiveId) })
      .expectLife(1, 19);

    s.expectInZone(0, "hunter's klaive|0", "graveyard");
    expect(s.state.players[1]!.hero.scriptState?.marked ?? 0).toBe(0);
    expect(s.state.stack[0]?.engineEffect?.kind).toBe("on-effect-hit-hook");
    expect(s.state.pendingDecision?.kind).toBe("attack-reaction");

    s.passPriority().passPriority();
    expect(s.state.players[1]!.hero.scriptState?.marked).toBe(1);
  });

  it.each([
    ["spider's bite|0", "wounding blow|1", 2],
    ["nerve scalpel|0", "ancestral empowerment|1", 2],
    ["orbitoclast|0", "bloodrush bellow|2", 2],
    ["scale peeler|0", "ironrot helm|0", 0],
  ] as const)("Flick Knives applies %s's on-hit defense penalty", (dagger, defender, expectedDefense) => {
    const defenderEquipment = defender === "ironrot helm|0"
      ? { head: defender }
      : undefined;
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          heroKey: "arakni, solitary confinement|0",
          hand: ["infect|1", "infect|1"],
          weapons: [dagger],
          equipment: { arms: "flick knives|0" },
        },
        {
          hero: "dorinthea",
          hand: [BLUE, ...(defenderEquipment ? [] : [defender])],
          ...(defenderEquipment ? { equipment: defenderEquipment } : {}),
        },
      ],
    });

    s.play("infect|1").blockWith(BLUE)
      .activate("flick knives|0")
      .chooseCard(dagger)
      .play("infect|1")
      .blockWith(defender)
      .settle()
      .expectFinalDefense(expectedDefense);
  });

  it("Scale Peeler's -1{d} still applies when Temper checks at chain close", () => {
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          heroKey: "arakni, solitary confinement|0",
          hand: ["infect|1", "infect|1"],
          weapons: ["scale peeler|0"],
          equipment: { arms: "flick knives|0" },
        },
        { hero: "dorinthea", hand: [BLUE], equipment: { arms: "steelbraid buckler|0" } },
      ],
    });

    s.play("infect|1").blockWith(BLUE)
      .activate("flick knives|0")
      .chooseCard("scale peeler|0")
      .play("infect|1")
      .blockWith("steelbraid buckler|0")
      .settle()
      .expectFinalDefense(1)
      .endTurn()
      .expectNoEquipment(1, "arms");
  });

  it("Nerve Scalpel's -1{d} ends when Shimmering Mirage leaves the chain and is replayed", () => {
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          hand: ["head jab|1", "head jab|1", "head jab|1"],
          weapons: ["nerve scalpel|0"],
          equipment: { arms: "flick knives|0" },
        },
        { hero: "dorinthea", hand: [BLUE, "shimmering mirage|3"] },
      ],
    });

    s.play("head jab|1").blockWith(BLUE)
      .activate("flick knives|0")
      .chooseCard("nerve scalpel|0")
      .play("head jab|1").blockWith()
      .passPriority()
      .react("shimmering mirage|3")
      .settle()
      .expectFinalDefense(1)
      .expectLife(1, 17) // Flick Knives 1, then 3 - (2 - 1)
      .expectInZone(1, "shimmering mirage|3", "banish")
      .play("head jab|1").blockWith()
      .passPriority()
      .react("shimmering mirage|3")
      .settle()
      .expectFinalDefense(2)
      .expectLife(1, 16); // 3 - 2: the replayed Mirage is a new object
  });

  it("Nerve Scalpel's -1{d} is projected onto the defender's defense reactions", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", resources: 6, weapons: ["nerve scalpel|0", "spider's bite|0"] },
        { hero: "dorinthea", hand: ["sink below|1"] },
      ],
    });

    s.attackWithWeapon("nerve scalpel|0").blockWith().settle()
      .attackWithWeapon("spider's bite|0");
    const sinkBelow = s.state.players[1]!.hand[0]!.instanceId;
    expect(s.state.pendingDecision?.kind).toBe("defend");
    expect(projectStateFor(s.state, 1).pendingDecision?.reactionDefense)
      .toEqual([{ instanceId: sinkBelow, defense: 3 }]);
    expect(projectStateFor(s.state, 0).pendingDecision?.reactionDefense).toBeUndefined();

    s.blockWith().passPriority();
    expect(s.state.pendingDecision?.kind).toBe("defense-reaction");
    expect(projectStateFor(s.state, 1).pendingDecision?.reactionDefense)
      .toEqual([{ instanceId: sinkBelow, defense: 3 }]);
    s.react("sink below|1").doRaw({ kind: "choose", optionId: "pass" });
    expect(projectStateFor(s.state, 1).chain[1]?.defenseValue).toBe(3);
  });

  it("Nerve Scalpel's -1{d} ends when Rout returns the defending card to hand", () => {
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          resources: 6,
          hand: ["rout|1"],
          weapons: ["nerve scalpel|0", "spider's bite|0"],
        },
        { hero: "dorinthea", hand: [BLUE, "shimmering mirage|3"] },
      ],
    });

    s.attackWithWeapon("nerve scalpel|0").blockWith().settle()
      .attackWithWeapon("spider's bite|0").blockWith(BLUE)
      .passPriority()
      .react("shimmering mirage|3", { settle: false })
      .passPriority().passPriority()
      .react("rout|1", { settle: false })
      .passPriority().passPriority();
    const mirage = s.state.chain[1]!.defendingCards.find(
      (card) => card.cardId === printingId("shimmering mirage|3"),
    )!;
    s.doRaw({ kind: "choose", optionId: String(mirage.instanceId) })
      .expectInZone(1, "shimmering mirage|3", "hand")
      .passPriority()
      .react("shimmering mirage|3")
      .settle()
      .expectFinalDefense(5); // Wrecker Romp 3 + a fresh Mirage 2
  });

  it("Scale Peeler's -1{d} follows Quickdodge Flexors when it moves to a new link", () => {
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          hand: ["head jab|1", "head jab|1", "head jab|1"],
          weapons: ["scale peeler|0"],
          equipment: { arms: "flick knives|0" },
        },
        { hero: "dorinthea", resources: 2, hand: [BLUE], equipment: { legs: "quickdodge flexors|0" } },
      ],
    });

    s.play("head jab|1").blockWith(BLUE)
      .activate("flick knives|0")
      .chooseCard("scale peeler|0")
      .play("head jab|1").blockWith()
      .passPriority()
      .activate("quickdodge flexors|0")
      .settle()
      .expectFinalDefense(1)
      .play("head jab|1").blockWith()
      .passPriority()
      .activate("quickdodge flexors|0")
      .settle()
      .expectFinalDefense(1);
  });

  it("Flick Knives keeps a fully defended link in Mask of Momentum's hit streak", () => {
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          hand: ["head jab|1", "head jab|1", "head jab|1", "head jab|1"],
          deck: [BLUE],
          weapons: ["spider's bite|0"],
          equipment: { head: "mask of momentum|0", arms: "flick knives|0" },
        },
        { hero: "dorinthea", hand: [BLUE] },
      ],
    });

    s.play("head jab|1").blockWith().settle();
    s.play("head jab|1").blockWith().settle();
    s.play("head jab|1").blockWith(BLUE).activate("flick knives|0").chooseCard("spider's bite|0");

    expect(s.state.chain[2]).toMatchObject({ damage: 0, hit: true, resolved: true });
    s.expectHandSize(0, 1).expectZoneSize(0, "deck", 1);

    s.play("head jab|1").blockWith().settle()
      .expectInZone(0, BLUE, "hand");
  });

  it("Fletch weakens matching-pitch defenders when the arrow has an aim counter", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["fletch a red tail|1", BLUE], arsenal: ["falcon wing|1"], weapons: ["death dealer|0"] },
        { hero: "dorinthea", hand: ["wounding blow|1"] },
      ],
    });
    s.state.players[0]!.arsenal[0]!.counters = { aim: 1 };
    s.play("fletch a red tail|1", { pitch: [BLUE] })
      .play("falcon wing|1", { fromArsenal: true })
      .blockWith("wounding blow|1").settle()
      .expectLife(1, 14);
  });

  it.each([
    [true, "graveyard"],
    [false, "weapons"],
  ] as const)("Melting Point destroys a 1-base-power 1H weapon on hit only with an aim counter (aim %s)", (aim, zone) => {
    const s = scenario({
      seats: [
        { hero: "rhinar", resources: 3, hand: ["melting point|1"], arsenal: ["falcon wing|1"], weapons: ["death dealer|0"] },
        { hero: "dorinthea", hand: [], weapons: ["kunai of retribution|0", "dawnblade|0"] },
      ],
    });
    if (aim) s.state.players[0]!.arsenal[0]!.counters = { aim: 1 };
    s.play("melting point|1").play("falcon wing|1", { fromArsenal: true }).blockWith().settle();
    if (aim) {
      expect(s.state.pendingDecision?.options).toHaveLength(1);
      s.chooseCard("kunai of retribution|0");
    }
    s.expectInZone(1, "kunai of retribution|0", zone).expectInZone(1, "dawnblade|0", "weapons");
  });

  it("Tarpit Trap suppresses the next attack-action hit without being spent by a miss", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["head jab|1", "infect|1"] },
        { hero: "dorinthea", arsenal: ["tarpit trap|2"] },
      ],
    });
    s.play("head jab|1").blockWith().passPriority().react("tarpit trap|2").settle()
      .play("infect|1").blockWith().settle();
    expect(s.state.players[1]!.board.some((card) => cardData[card.cardId]?.name === "Bloodrot Pox")).toBe(false);
  });

  it("Shake Down presents the revealed hand and lets the attacker choose the named color", () => {
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          resources: 4,
          hand: ["shake down|1"],
          equipment: { arms: "fisticuffs|0" },
        },
        { hero: "dorinthea", hand: ["raging onslaught|1", "wrecker romp|3"] },
      ],
    });

    s.play("shake down|1").blockWith()
      .activate("fisticuffs|0")
      .chooseOption("red");
    expect(s.state.pendingDecision?.chooseHook).toBe("shake-banish");
    expect(s.state.pendingDecision?.revealedCardIds).toHaveLength(2);
    expect(s.state.pendingDecision?.options).toHaveLength(1);
    expect(projectStateFor(s.state, 1).pendingDecision?.revealedCards).toHaveLength(2);
    s.chooseCard("raging onslaught|1").expectInZone(1, "raging onslaught|1", "banish");
  });
});

describe("OUT — rules regression coverage", () => {
  it("Infectious Host copies disease tokens that another card created", () => {
    const noEquipment = { head: null, chest: null, arms: null, legs: null } as const;
    const s = scenario({
      seats: [
        { hero: "rhinar", resources: 2, hand: ["bloodrot courier|1", "infectious host|1"], weapons: [], equipment: noEquipment },
        { hero: "dorinthea", hand: [], weapons: [], equipment: noEquipment },
      ],
    });
    const boardNames = (seat: number) => s.state.players[seat]!.board.map((card) => cardData[card.cardId]!.name);

    s.play("bloodrot courier|1").blockWith().settle();
    expect(boardNames(1)).toEqual(["Bloodrot Pox"]);
    s.play("infectious host|1");
    expect(boardNames(1)).toEqual(["Bloodrot Pox", "Bloodrot Pox"]);
  });

  it("Quiver of Abyssal Depths shuffles in up to 3 chosen arrows with different names", () => {
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          resources: 3,
          deck: [BLUE],
          weapons: ["sandscour greatbow|0", "quiver of abyssal depths|0"],
          graveyard: ["infecting shot|1", "infecting shot|2", "falcon wing|1", "barbed undertow|1", NON_ATTACK],
        },
        { hero: "dorinthea", hand: [] },
      ],
    });
    const graveyardId = (key: string) =>
      String(s.state.players[0]!.graveyard.find((c) => c.cardId === printingId(key))!.instanceId);

    s.activate("quiver of abyssal depths|0");
    while (s.state.pendingDecision?.chooseHook !== "abyssal-depths") s.passPriority();
    const pd = s.state.pendingDecision!;
    expect(pd.distinctCardNames).toBe(true);
    expect([pd.minimumSelections, pd.maximumSelections]).toEqual([0, 3]);
    expect(pd.options).toHaveLength(4);

    const offered = legalIntents(s.state, 0).flatMap((intent) => intent.kind === "choose-many" ? [intent.optionIds] : []);
    const infecting = [graveyardId("infecting shot|1"), graveyardId("infecting shot|2")];
    expect(offered[0]).toEqual([]);
    expect(offered.some((ids) => ids.length === 3)).toBe(true);
    expect(offered.every((ids) => ids.length <= 3 && !infecting.every((id) => ids.includes(id)))).toBe(true);

    expect(() =>
      s.doRaw({ kind: "choose-many", optionIds: infecting })
    ).toThrow(/different names/);
    s.chooseMany([graveyardId("infecting shot|2"), graveyardId("falcon wing|1")]);

    s.expectZoneSize(0, "deck", 3)
      .expectInZone(0, "infecting shot|2", "deck")
      .expectInZone(0, "falcon wing|1", "deck")
      .expectInZone(0, "infecting shot|1", "graveyard")
      .expectInZone(0, "barbed undertow|1", "graveyard")
      .expectInZone(0, NON_ATTACK, "graveyard");
  });

  it("Infiltrate's banished card stays playable until the end of the attacker's next turn", () => {
    const g = scenario({
      seats: [
        { hero: "rhinar", hand: ["infiltrate|1"] },
        { hero: "dorinthea", hand: [], deck: ["cut through|1"] },
      ],
    });

    g.play("infiltrate|1").blockWith().settle().expectInZone(1, "cut through|1", "banish");
    g.endTurn().endTurn().expectTurn(3);
    g.play("cut through|1", { fromZone: "banish" }).expectNotInZone(1, "cut through|1", "banish");
    expect(g.state.chain.at(-1)?.attackingCard.cardId).toBe(printingId("cut through|1"));
  });

  it("Infiltrate's banished card expires after the attacker's next turn", () => {
    const g = scenario({
      seats: [
        { hero: "rhinar", hand: ["infiltrate|1"] },
        { hero: "dorinthea", hand: [], deck: ["cut through|1"] },
      ],
    });

    g.play("infiltrate|1").blockWith().settle();
    g.endTurn().endTurn().endTurn().endTurn().expectTurn(5)
      .expectNoLegalPlay("cut through|1");
  });

  describe("an Infiltrated defense reaction defends for its controller", () => {
    function infiltrated(reaction: string, attack: string) {
      const g = scenario({
        seats: [
          { hero: "rhinar", hand: ["infiltrate|1"], deck: Array(6).fill(BLUE) },
          { hero: "dorinthea", hand: [], deck: [reaction, attack] },
        ],
      });
      g.play("infiltrate|1").blockWith().settle().endTurn();
      g.play(attack).blockWith().passPriority();
      return g.react(reaction);
    }

    it("Drag Down weakens the opposing attack", () => {
      infiltrated("drag down|1", "snatch|1").settle().expectLife(0, 19);
    });

    it("That All You Got? draws for its controller when the chain closes", () => {
      const g = infiltrated("that all you got?|2", "wounding blow|3");
      const hands = g.state.players.map((player) => player.hand.length);
      while (g.state.chain.length > 0) g.passPriority();
      g.expectHandSize(0, hands[0]! + 1).expectHandSize(1, hands[1]!);
    });
  });

  it("Redback Shroud reduces the next attack reaction's cost", () => {
    const g = scenario({
      seats: [
        { hero: "rhinar", resources: 3, hand: ["pummel|1"], equipment: { chest: "redback shroud|0" } },
        { hero: "dorinthea", hand: [] },
      ],
    });

    g.attackWithWeapon()
      .blockWith()
      .expectNoLegalPlay("pummel|1")
      .activate("redback shroud|0", { settle: false })
      .passPriority()
      .passPriority()
      .react("pummel|1")
      .expectResources(0, 0)
      .expectFinalAttack(8)
      .expectInZone(0, "redback shroud|0", "graveyard");
  });

  it("Premeditate creates a Ponder when the next attack action card hits a hero", () => {
    const g = scenario({
      seats: [
        { hero: "rhinar", hand: ["premeditate|1", "scar for a scar|1"], deck: [BLUE] },
        { hero: "dorinthea", hand: [] },
      ],
    });

    g.play("premeditate|1")
      .play("scar for a scar|1")
      .expectAttackValue(4)
      .blockWith()
      .settle()
      .expectInZone(0, "ponder|0", "board");
  });

  it.each([
    "bonds of ancestry|1",
    "gustwave of the second wind|1",
  ])("%s does not have unconditional go again", (card) => {
    const s = scenario({
      seats: [
        { hero: "rhinar", resources: 2, hand: [card] },
        { hero: "dorinthea" },
      ],
    });

    s.play(card).blockWith().settle().expectAP(0, 0);
  });

  it("Bonds of Ancestry lets its searched same-name card be played this combat chain", () => {
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          resources: 2,
          hand: ["surging strike|1", "descendent gustwave|1", "bonds of ancestry|1"],
          graveyard: ["gustwave of the second wind|1"],
          deck: ["gustwave of the second wind|1"],
        },
        { hero: "dorinthea" },
      ],
    });

    s.play("surging strike|1")
      .blockWith()
      .settle()
      .play("descendent gustwave|1")
      .blockWith()
      .settle()
      .play("bonds of ancestry|1")
      .chooseCard("gustwave of the second wind|1")
      .chooseCard("gustwave of the second wind|1")
      .blockWith()
      .settle()
      .play("gustwave of the second wind|1", { fromZone: "banish" });
  });

  it.each([
    ["Bonds of Ancestry", 4],
    ["Bonds of Agony", 2],
  ] as const)(
    "Dishonor checks Retrace the Past named %s for its combo bonus",
    (chosenName, expectedAttack) => {
      const s = scenario({
        seats: [
          {
            hero: "rhinar",
            resources: 2,
            hand: [
              "surging strike|1",
              "descendent gustwave|1",
              "retrace the past|3",
              "dishonor|3",
            ],
          },
          { hero: "dorinthea" },
        ],
      });

      s.play("surging strike|1").blockWith().settle()
        .play("descendent gustwave|1").blockWith().settle()
        .play("retrace the past|3").chooseName(chosenName).blockWith().settle()
        .play("dishonor|3")
        .expectAttackValue(expectedAttack);
    },
  );

  it.each(["Crazy Brew", "Crouching Tiger", "Moon Wish"])(
    "Mask of Many Faces can name %s",
    (chosenName) => {
      const s = scenario({
        seats: [
          {
            hero: "rhinar",
            resources: 1,
            hand: ["head jab|1"],
            equipment: { head: "mask of many faces|0" },
          },
          { hero: "dorinthea" },
        ],
      });

      s.activate("mask of many faces|0");
      expect(s.state.pendingDecision).toMatchObject({
        kind: "choose-name",
        chooseHook: "mask-name",
      });

      s.chooseName(chosenName).play("head jab|1");
      expect(s.state.chain.at(-1)!.attackingCard.grantedNames).toContain(chosenName);
    },
  );
  it("Buzzsaw Trap prevents an attack from gaining power", () => {
    const s = scenario({
      active: 1,
      seats: [
        { hero: "rhinar", hand: ["buzzsaw trap|3"] },
        { hero: "dorinthea", hand: ["head jab|1", "nimblism|1", "razor reflex|1"], resources: 1 },
      ],
    });
    s.play("nimblism|1").settle();
    s.play("head jab|1").blockWith().expectAttackValue(6).passPriority()
      .react("buzzsaw trap|3", { settle: false })
      .passPriority().passPriority() // Resolve Buzzsaw Trap.
      .passPriority().passPriority() // Resolve its "when this defends" trigger.
      .expectAttackValue(3) // Buzzsaw Trap stops buffs that already happened
      .react("razor reflex|1", { settle: false })
      .passPriority().passPriority()
      .expectAttackValue(3); // Buzzsaw Trap stops future buffs from happening
  });

  it("Riptide deals damage when a controlled trap triggers", () => {
    const s = scenario({
      active: 1,
      seats: [
        { hero: "rhinar", heroKey: "riptide|0", arsenal: ["frailty trap|1"] },
        { hero: "dorinthea", hand: ["head jab|1", BLUE] },
      ],
    });
    s.play("head jab|1").blockWith().passPriority().react("frailty trap|1").settle();
    expect(s.state.players[1]!.life).toBe(19);
  });

  it.each(["chain reaction|2", "collapsing trap|3"])(
    "Riptide, Lurker of the Deep deals damage when %s triggers",
    (trap) => {
      const s = scenario({
        active: 1,
        seats: [
          { hero: "rhinar", heroKey: "riptide, lurker of the deep|0", arsenal: [trap] },
          { hero: "dorinthea", hand: ["head jab|1", BLUE] },
        ],
      });
      s.play("head jab|1").blockWith().passPriority().react(trap).settle();
      expect(s.state.players[1]!.life).toBe(19);
    },
  );

  describe("Riptide, Lurker of the Deep's arsenal trigger", () => {
    const lurker = (spec: { arsenal?: string[]; arsenalFaceDown?: string[]; head?: string } = {}) =>
      scenario({
        seats: [
          {
            hero: "rhinar",
            heroKey: "riptide, lurker of the deep|0",
            hand: ["wounded bull|1", BLUE, BLUE],
            resources: 3,
            ...(spec.arsenal ? { arsenal: spec.arsenal } : {}),
            ...(spec.arsenalFaceDown ? { arsenalFaceDown: spec.arsenalFaceDown } : {}),
            ...(spec.head ? { equipment: { head: spec.head } } : {}),
          },
          { hero: "dorinthea" },
        ],
      });

    it("offers hand cards directly and arsenals the picked one face down", () => {
      const g = lurker();
      g.play("wounded bull|1", { pitch: [] });
      const hand = g.state.players[0]!.hand;
      const blue = hand.find((card) => card.cardId === printingId(BLUE))!.instanceId;
      expect(g.state.pendingDecision).toMatchObject({ chooseHook: "riptide-arsenal", defaultOption: "pass" });
      expect(g.state.pendingDecision?.options).toEqual(["pass", ...hand.map((card) => String(card.instanceId))]);
      g.chooseOption(String(blue));
      expect(g.state.players[0]!.arsenal).toMatchObject([{ instanceId: blue, faceDown: true }]);
    });

    it("does not trigger with a full arsenal", () => {
      const g = lurker({ arsenalFaceDown: [BLUE] });
      g.play("wounded bull|1", { pitch: [] });
      expect(g.state.pendingDecision?.chooseHook).not.toBe("riptide-arsenal");
      expect(g.state.log.some((entry) => entry.publicText?.includes("face down into arsenal?"))).toBe(false);
    });

    it("triggers when New Horizon adds a second arsenal zone", () => {
      const g = lurker({ arsenal: ["falcon wing|1"], head: "new horizon|0" });
      g.play("wounded bull|1", { pitch: [] });
      expect(g.state.pendingDecision?.chooseHook).toBe("riptide-arsenal");
    });
  });

  it("Be Like Water's chosen name enables the matching Combo condition", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", resources: 1, hand: ["be like water|1", "descendent gustwave|1", BLUE] },
        { hero: "dorinthea" },
      ],
    });
    s.play("be like water|1").blockWith().settle()
      .chooseOption("pay 1").chooseOption("Surging Strike")
      .play("descendent gustwave|1")
      .expectAttackValue(5);
  });

  it("Back Heel Kick replaces an existing all-zone power gain", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["twin twisters|1", "back heel kick|1", BLUE] },
        { hero: "dorinthea" },
      ],
    });
    s.play("twin twisters|1", { pitch: [BLUE] })
      .chooseOption("next attack")
      .blockWith().settle()
      .play("back heel kick|1")
      .expectAttackValue(5);
  });

  it("Brush Off skips an oversized packet and prevents the next eligible packet", () => {
    const s = scenario({
      active: 1,
      seats: [
        { hero: "rhinar", hand: ["brush off|1"] },
        { hero: "dorinthea", hand: ["dust runner outlaw|1", "be like water|1", BLUE] },
      ],
    });
    s.play("dust runner outlaw|1", { pitch: [BLUE] }).blockWith()
      .passPriority().react("brush off|1").settle()
      .expectLife(0, 16)
      .play("be like water|1").blockWith().settle()
      .expectLife(0, 16);
  });

  it("Uzuri replaces the stealth attack with the same card banished for the cost", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "uzuri|0", hand: ["infect|1", "sneak attack|1", BLUE] },
        { hero: "dorinthea" },
      ],
    });
    s.play("infect|1").blockWith()
      .activate("uzuri|0")
      .chooseCard("sneak attack|1");
    expect(cardData[s.state.chain.at(-1)!.attackingCard.cardId]!.name).toBe("Sneak Attack");
    expect(s.state.players[0]!.hand.map((card) => cardData[card.cardId]?.name)).toContain("Wrecker Romp");
    expect(s.state.players[0]!.banish).toHaveLength(0);
    expect(s.state.log.find((entry) => entry.publicText?.includes("banished"))?.publicText)
      .toBe("A face-down card is banished");
  });

  it("Uzuri's replacement attack counts as not played from hand or arsenal", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "uzuri|0", hand: ["infect|1", "remember the mists|3"] },
        { hero: "dorinthea" },
      ],
    });
    s.play("infect|1").blockWith()
      .activate("uzuri|0")
      .chooseCard("remember the mists|3");
    expect(cardData[s.state.chain.at(-1)!.attackingCard.cardId]!.name).toBe("Remember the Mists");
    expect(s.state.chain.at(-1)!.damage).toBe(6);
  });

  it("Uzuri's replacement attack applies its defense-reaction prohibition", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "uzuri|0", hand: ["infect|1", "command and conquer|1"] },
        { hero: "dorinthea", hand: ["sink below|1"] },
      ],
    });
    s.play("infect|1").blockWith();
    const reaction = s.state.players[1]!.hand[0]!.instanceId;
    expect(reactionPlayableAfterSwap(s, reaction)).toBe(false);
    expect(cardData[s.state.chain.at(-1)!.attackingCard.cardId]!.name).toBe("Command and Conquer");
  });

  it("Uzuri replacing Back Stab removes its defense-reaction prohibition", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "uzuri|0", hand: ["back stab|1", "infect|1"] },
        { hero: "dorinthea", hand: ["sink below|1"] },
      ],
    });
    s.play("back stab|1").blockWith();
    const reaction = s.state.players[1]!.hand[0]!.instanceId;
    expect(reactionPlayableAfterSwap(s, reaction)).toBe(true);
    expect(cardData[s.state.chain.at(-1)!.attackingCard.cardId]!.name).toBe("Infect");
  });

  it("Uzuri's replacement Malign's damage can't be prevented", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "uzuri|0", hand: ["infect|1", "malign|1"] },
        { hero: "dorinthea" },
      ],
    });
    s.play("infect|1").blockWith();
    swapToLastHandCard(s);
    expect(projectStateFor(s.state, 1).chain.at(-1)!.damageUnpreventable).toBe(true);
  });

  it("Uzuri replacing Malign makes damage preventable again", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "uzuri|0", hand: ["malign|1", "infect|1"] },
        { hero: "dorinthea" },
      ],
    });
    s.play("malign|1").blockWith();
    expect(projectStateFor(s.state, 1).chain.at(-1)!.damageUnpreventable).toBe(true);
    swapToLastHandCard(s);
    expect(projectStateFor(s.state, 1).chain.at(-1)!.damageUnpreventable).toBeUndefined();
  });

  it("Uzuri replacing Scuttle the Canal removes its go again", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "uzuri|0", hand: ["reaper's call|1", "scuttle the canal|1", "infect|1"] },
        { hero: "dorinthea", hand: [] },
      ],
    });
    s.activate("reaper's call|1");
    s.play("scuttle the canal|1").blockWith();
    expect(s.state.chain.at(-1)!.goAgain).toBe(true);
    swapToLastHandCard(s);
    expect(projectStateFor(s.state, 1).chain.at(-1)!.goAgain).toBe(false);
  });

  it("Uzuri replacing Continued Coercion keeps its leave-trigger go again", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "uzuri|0", hand: ["continued coercion|2", "infect|1"] },
        { hero: "dorinthea", hand: [] },
      ],
    });
    s.play("continued coercion|2").blockWith();
    swapToLastHandCard(s);
    expect(projectStateFor(s.state, 1).chain.at(-1)!.goAgain).toBe(true);
  });

  it("Uzuri's replacement Vigor Rush checks its go again condition", () => {
    const withAction = scenario({
      seats: [
        { hero: "rhinar", heroKey: "uzuri|0", hand: [NON_ATTACK, "infect|1", "vigor rush|1"] },
        { hero: "dorinthea", hand: [] },
      ],
    });
    withAction.play(NON_ATTACK).play("infect|1").blockWith();
    swapToLastHandCard(withAction);
    expect(projectStateFor(withAction.state, 1).chain.at(-1)!.goAgain).toBe(true);

    const without = scenario({
      seats: [
        { hero: "rhinar", heroKey: "uzuri|0", hand: ["infect|1", "vigor rush|1"] },
        { hero: "dorinthea", hand: [] },
      ],
    });
    without.play("infect|1").blockWith();
    swapToLastHandCard(without);
    expect(projectStateFor(without.state, 1).chain.at(-1)!.goAgain).toBe(false);
  });

  it("Uzuri's replacement Zealous Belting checks the pitch zone for go again", () => {
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          heroKey: "uzuri|0",
          hand: ["come to fight|1", "thunder quake|3", "infect|1", "zealous belting|1"],
        },
        { hero: "dorinthea", hand: [] },
      ],
    });
    s.play("come to fight|1", { pitch: ["thunder quake|3"] }).play("infect|1").blockWith();
    swapToLastHandCard(s);
    expect(projectStateFor(s.state, 1).chain.at(-1)!.goAgain).toBe(true);
  });

  it("Uzuri's own banish cost gives replacement Rumbling of i'Arathael overpower", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "uzuri|0", hand: ["infect|1", "rumbling of i'arathael|1"] },
        { hero: "dorinthea", hand: [] },
      ],
    });
    s.play("infect|1").blockWith();
    swapToLastHandCard(s);
    expect(projectStateFor(s.state, 1).chain.at(-1)!.overpower).toBe(true);
  });

  it("Uzuri's replacement Nourishing Emptiness checks the graveyard for dominate", () => {
    const blocked = scenario({
      seats: [
        { hero: "rhinar", heroKey: "uzuri|0", hand: ["infect|1", "nourishing emptiness|1"], graveyard: ["sneak attack|1"] },
        { hero: "dorinthea", hand: [] },
      ],
    });
    blocked.play("infect|1").blockWith();
    swapToLastHandCard(blocked);
    expect(projectStateFor(blocked.state, 1).chain.at(-1)!.dominate).toBe(false);

    const open = scenario({
      seats: [
        { hero: "rhinar", heroKey: "uzuri|0", hand: ["infect|1", "nourishing emptiness|1"] },
        { hero: "dorinthea", hand: [] },
      ],
    });
    open.play("infect|1").blockWith();
    swapToLastHandCard(open);
    expect(projectStateFor(open.state, 1).chain.at(-1)!.dominate).toBe(true);
  });

  it("Uzuri's replacement Mutually Assured Destruction triggers on the first reaction", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "uzuri|0", hand: ["infect|1", "mutually assured destruction|1"] },
        { hero: "dorinthea", hand: ["sink below|1"] },
      ],
    });
    s.play("infect|1").blockWith();
    swapToLastHandCard(s);
    const reaction = s.state.players[1]!.hand[0]!.instanceId;
    s.doRaw({ kind: "play-card", instanceId: reaction, pitchInstanceIds: [] }).settle();
    expect(s.state.players[0]!.board.map((card) => cardData[card.cardId]!.name)).toContain("Bloodrot Pox");
  });

  it("Uzuri's replacement Demoralize the Dracai banishes on its hit and on later hits", () => {
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          heroKey: "uzuri|0",
          hand: ["continued coercion|2", "infect|1", "demoralize the dracai|1"],
        },
        { hero: "dorinthea", hand: [], deck: [BLUE, BLUE, BLUE] },
      ],
    });
    s.play("continued coercion|2").blockWith();
    swapToLastHandCard(s);
    s.settle();
    expect(s.state.players[1]!.banish).toHaveLength(1);
    s.play("infect|1").blockWith().settle();
    expect(s.state.players[1]!.banish).toHaveLength(2);
  });

  it("Uzuri ends pumps on the replaced attack but keeps played-reaction conditions", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "uzuri|0", hand: ["infect|1", "razor's edge|1", "sneak attack|1"], resources: 1 },
        { hero: "dorinthea", hand: [] },
      ],
    });
    s.play("infect|1").blockWith();
    s.play("razor's edge|1", { settle: false });
    resolveStack(s);
    while (s.state.priorityPlayer !== 0) s.passPriority();
    expect(projectStateFor(s.state, 1).chain.at(-1)!.attackValue).toBe(6);
    swapToLastHandCard(s);
    expect(projectStateFor(s.state, 1).chain.at(-1)!.attackValue).toBe(7);
  });

  it("Uzuri replacing Flip the Script keeps its link-wide +1 but not a pump on the old attack", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "uzuri|0", hand: ["flip the script|3", "razor's edge|1", "infect|1"], resources: 1 },
        { hero: "dorinthea", hand: [] },
      ],
    });
    s.play("flip the script|3").blockWith();
    s.play("razor's edge|1", { settle: false });
    resolveStack(s);
    while (s.state.priorityPlayer !== 0) s.passPriority();
    swapToLastHandCard(s);
    expect(projectStateFor(s.state, 1).chain.at(-1)!.attackValue).toBe(cardData[printingId("infect|1")]!.attack! + 1);
  });

  it("Uzuri replacing Spike Slasher keeps the link's attack reaction discount", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "uzuri|0", hand: ["spike slasher|1", "infect|1"] },
        { hero: "dorinthea", hand: [] },
      ],
    });
    s.play("spike slasher|1").blockWith();
    expect(s.state.modifiers.some((modifier) => modifier.playCostReduction === 1)).toBe(true);
    swapToLastHandCard(s);
    expect(s.state.modifiers.some((modifier) => modifier.playCostReduction === 1)).toBe(true);
  });

  it("An attack reaction's targeted effect fails when Uzuri replaces its target in response", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "uzuri|0", hand: ["infect|1", "razor's edge|1", "sneak attack|1"], resources: 1 },
        { hero: "dorinthea", hand: [] },
      ],
    });
    s.play("infect|1").blockWith();
    s.play("razor's edge|1", { settle: false });
    swapToLastHandCard(s);
    expect(cardData[s.state.chain.at(-1)!.attackingCard.cardId]!.name).toBe("Sneak Attack");
    expect(projectStateFor(s.state, 1).chain.at(-1)!.attackValue).toBe(7);
    s.expectLog("Razor's Edge's targeted effect fails");
  });

  it("An attack reaction ability's targeted effect fails when Uzuri replaces its target in response", () => {
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          heroKey: "uzuri|0",
          hand: ["infect|1", "sneak attack|1"],
          equipment: { legs: "stalker's steps|0" },
        },
        { hero: "dorinthea", hand: [] },
      ],
    });
    s.play("infect|1").blockWith();
    s.activate("stalker's steps|0", { settle: false });
    swapToLastHandCard(s);
    expect(cardData[s.state.chain.at(-1)!.attackingCard.cardId]!.name).toBe("Sneak Attack");
    expect(projectStateFor(s.state, 1).chain.at(-1)!.goAgain).toBe(false);
    s.expectLog("Stalker's Steps's targeted effect fails");
  });

  it("An instant with a declared target fails when Uzuri replaces it in response", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "uzuri|0", hand: ["infect|1", "lightning press|1", "sneak attack|1"], resources: 3 },
        { hero: "dorinthea", hand: [] },
      ],
    });
    s.play("infect|1").blockWith();
    s.play("lightning press|1", { settle: false });
    swapToLastHandCard(s);
    expect(cardData[s.state.chain.at(-1)!.attackingCard.cardId]!.name).toBe("Sneak Attack");
    s.expectLog("Lightning Press's targeted effect fails");
  });

  it("An instant's targeted effect fails when Uzuri replaces its target in response", () => {
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          heroKey: "uzuri|0",
          hand: ["infect|1", "the grain that tips the scale|3", "sneak attack|1"],
        },
        { hero: "dorinthea", hand: [] },
      ],
    });
    s.play("infect|1").blockWith();
    s.play("the grain that tips the scale|3", { settle: false });
    swapToLastHandCard(s);
    expect(projectStateFor(s.state, 1).chain.at(-1)!.attackValue).toBe(7);
    s.expectLog("The Grain that Tips the Scale's targeted effect fails");
  });

  it("An instant ability's targeted effect fails when Uzuri replaces its target in response", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "uzuri|0", hand: ["infect|1", "sneak attack|1"], board: ["concealed object|3"] },
        { hero: "dorinthea", hand: [] },
      ],
    });
    s.play("infect|1").blockWith();
    s.activate("concealed object|3", { settle: false });
    swapToLastHandCard(s);
    expect(projectStateFor(s.state, 1).chain.at(-1)!.attackValue).toBe(7);
    s.expectLog("Concealed Object's targeted effect fails");
  });

  it("An instant still resolves when its target stays the attacking card", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "uzuri|0", hand: ["infect|1", "lightning press|1"], resources: 3 },
        { hero: "dorinthea", hand: [] },
      ],
    });
    s.play("infect|1").blockWith();
    s.play("lightning press|1", { settle: false });
    resolveStack(s);
    expect(projectStateFor(s.state, 1).chain.at(-1)!.attackValue).toBe(6);
  });

  it("An attack reaction whose target left still generates its other effects", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "uzuri|0", hand: ["infect|1", "exposed|3", "sneak attack|1"], resources: 3 },
        { hero: "dorinthea", hand: [] },
      ],
    });
    s.play("infect|1").blockWith();
    s.play("exposed|3", { settle: false });
    swapToLastHandCard(s);
    expect(projectStateFor(s.state, 1).chain.at(-1)!.attackValue).toBe(7);
    expect(s.state.players[1]!.hero.scriptState?.marked).toBeGreaterThan(0);
    s.expectLog("Exposed's targeted effect fails");
  });

  it("A modal attack reaction's later choice can't affect the replacement attack", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "uzuri|0", hand: ["infect|1", "two sides to the blade|1", "sneak attack|1"], resources: 3 },
        { hero: "dorinthea", hand: [] },
      ],
    });
    s.play("infect|1").blockWith();
    s.play("two sides to the blade|1", { settle: false });
    s.activate("uzuri|0");
    s.doRaw({ kind: "choose", optionId: String(s.state.players[0]!.hand.at(-1)!.instanceId) });
    for (let guard = 0; guard < 20; guard++) {
      const options = s.state.pendingDecision?.options;
      if (options) s.doRaw({ kind: "choose", optionId: options.at(-1)! });
      else if (s.state.stack.length === 0 && s.state.priorityPlayer === 1) break;
      else s.passPriority();
    }
    expect(projectStateFor(s.state, 1).chain.at(-1)!.attackValue).toBe(7);
    s.settle();
    expect(s.state.players[1]!.hero.scriptState?.marked ?? 0).toBe(0);
  });

  it("A granted on-hit rider doesn't move to the replacement attack", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "uzuri|0", hand: ["infect|1", "spike with frailty|1", "sneak attack|1"], resources: 3 },
        { hero: "dorinthea", hand: [] },
      ],
    });
    s.play("infect|1").blockWith();
    s.play("spike with frailty|1", { settle: false });
    swapToLastHandCard(s);
    s.settle();
    expect(s.state.players[1]!.board.map((card) => cardData[card.cardId]!.name)).not.toContain("Frailty");
  });

  it("A departed attack doesn't take effects from other commands", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "uzuri|0", hand: ["infect|1", "nourishing emptiness|1"] },
        { hero: "dorinthea", hand: [], equipment: { legs: "unflinching foothold|0" } },
      ],
    });
    s.play("infect|1").blockWith();
    s.passPriority();
    s.activate("unflinching foothold|0", { settle: false }).passPriority();
    swapToLastHandCard(s);
    expect(projectStateFor(s.state, 1).chain.at(-1)!.dominate).toBe(true);
    expect(s.state.players[0]!.deck.at(-1)!.suppressedKeywords).toBeUndefined();
    s.expectLog("Unflinching Foothold's targeted effect fails");
  });

  it("Uzuri's replacement Prowl buffs the next attack with stealth", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "uzuri|0", hand: ["continued coercion|2", "infect|1", "prowl|1"] },
        { hero: "dorinthea", hand: [] },
      ],
    });
    s.play("continued coercion|2").blockWith();
    swapToLastHandCard(s);
    s.settle();
    s.play("infect|1");
    expect(projectStateFor(s.state, 1).chain.at(-1)!.attackValue).toBe(cardData[printingId("infect|1")]!.attack! + 1);
  });

  it("Uzuri replacing Prowl ends its buff on the next attack", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "uzuri|0", hand: ["prowl|1", "infect|1"] },
        { hero: "dorinthea", hand: [] },
      ],
    });
    s.play("prowl|1").blockWith();
    expect(s.state.modifiers.some((modifier) => modifier.scope === "next-attack")).toBe(true);
    swapToLastHandCard(s);
    expect(s.state.modifiers.some((modifier) => modifier.scope === "next-attack")).toBe(false);
  });

  it("Uzuri replacing Creep keeps the go again its attack trigger already created", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "uzuri|0", hand: ["creep|1", "infect|1"] },
        { hero: "dorinthea", hand: [] },
      ],
    });
    s.play("creep|1").blockWith();
    swapToLastHandCard(s);
    expect(s.state.modifiers.some((modifier) => modifier.scope === "next-attack" && modifier.goAgain)).toBe(true);
  });

  it("A granted type on the replaced attack doesn't reach the replacement", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "uzuri|0", hand: ["brand with cinderclaw|1", "infect|1", "sneak attack|1"], resources: 3 },
        { hero: "dorinthea", hand: [] },
      ],
    });
    s.play("brand with cinderclaw|1").blockWith().settle();
    s.play("infect|1").blockWith();
    expect(s.state.chain.at(-1)!.flags["grantedType:draconic"]).toBe(true);
    swapToLastHandCard(s);
    expect(s.state.chain.at(-1)!.flags["grantedType:draconic"]).toBeUndefined();
  });

  it("A resolved reaction doesn't keep its recorded attack target", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "uzuri|0", hand: ["infect|1", "razor's edge|1"], resources: 1 },
        { hero: "dorinthea", hand: [] },
      ],
    });
    s.play("infect|1").blockWith();
    s.play("razor's edge|1", { settle: false });
    resolveStack(s);
    expect(s.state.players[0]!.graveyard.at(-1)!.playTargetInstanceId).toBeUndefined();
  });

  it("An attack reaction still resolves when its target stays the attacking card", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "uzuri|0", hand: ["infect|1", "razor's edge|1"], resources: 1 },
        { hero: "dorinthea", hand: [] },
      ],
    });
    s.play("infect|1").blockWith();
    s.play("razor's edge|1", { settle: false });
    resolveStack(s);
    expect(projectStateFor(s.state, 1).chain.at(-1)!.attackValue).toBe(6);
  });

  it("Uzuri turns an ineligible cost card face up without replacing the attack", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "uzuri|0", hand: ["infect|1", NON_ATTACK] },
        { hero: "dorinthea" },
      ],
    });
    s.play("infect|1").blockWith()
      .activate("uzuri|0")
      .chooseCard(NON_ATTACK);
    expect(cardData[s.state.chain.at(-1)!.attackingCard.cardId]!.name).toBe("Infect");
    expect(s.state.players[0]!.banish).toHaveLength(1);
    expect(s.state.players[0]!.banish[0]!.faceDown).not.toBe(true);
  });

  it("Uzuri replaces an attacking Graphene Chelicera and the token ceases to exist", () => {
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          heroKey: "uzuri|0",
          weapons: [GRAPHENE],
          resources: 1,
          hand: ["sneak attack|1"],
        },
        { hero: "dorinthea" },
      ],
    });
    s.attackWithWeapon(GRAPHENE).blockWith()
      .activate("uzuri|0")
      .chooseCard("sneak attack|1");

    expect(cardData[s.state.chain.at(-1)!.attackingCard.cardId]!.name).toBe("Sneak Attack");
    expect(s.state.chain.at(-1)!.attackCardType).toBe("action");
    expect(s.state.players[0]!.weapons).toHaveLength(0);
    s.expectNotInZone(0, GRAPHENE, "deck")
      .expectNotInZone(0, GRAPHENE, "graveyard")
      .expectLog("Graphene Chelicera ceases to exist");
  });
});
