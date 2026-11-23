import { describe, expect, it } from "vitest";
import { actionCandidates, applyIntent, createGame, legalIntents, projectStateFor } from "@fyendal/engine";
import type { Decklist } from "@fyendal/shared";
import { cardData, decklists, scripts } from "../../index.js";
import { printingId, scenario } from "../harness.js";

const BLUE = "wrecker romp|3";
const RED = "wrecker romp|1";

describe("UPR — Crown of Providence reaction transition", () => {
  it("offers a face-down arsenal defense reaction after bottoming a hand card", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["raging onslaught|1"], resources: 3 },
        {
          hero: "dorinthea",
          hand: ["swordmaster's path|1"],
          deck: ["provoke|3"],
          arsenalFaceDown: ["shelter from the storm|1"],
          equipment: { head: "crown of providence|0" },
        },
      ],
    });
    const arsenalId = s.state.players[1]!.arsenal[0]!.instanceId;
    s.play("raging onslaught|1").blockWith("crown of providence|0").settle();
    const choice = {
      kind: "choose" as const,
      optionId: String(s.state.players[1]!.hand[0]!.instanceId),
    };
    expect(legalIntents(s.state, 1)).toContainEqual(choice);
    // chooseCard() also passes reaction windows; keep priority under test control.
    s.doRaw(choice);
    expect(s.state.pendingDecision?.kind).toBe("attack-reaction");
    s.passPriority();
    expect(s.state.pendingDecision?.kind).toBe("defense-reaction");
    const intent = expect.objectContaining({
      kind: "play-from-arsenal", instanceId: arsenalId, pitchInstanceIds: [],
    });
    expect(legalIntents(s.state, 1)).toContainEqual(intent);
    expect(actionCandidates(s.state, 1)).toContainEqual(intent);
    expect(projectStateFor(s.state, 1).players[1]!.arsenal[0]).toMatchObject({
      instanceId: arsenalId, faceDown: true,
    });
    s.react("shelter from the storm|1", { settle: false });
    expect(s.state.players[1]!.arsenal).toHaveLength(0);
  });
});

describe("UPR — registration and heroes", () => {
  it.each([
    ["sand cover|1", 4, 20],
    ["sand cover|2", 3, 19],
    ["sand cover|3", 2, 18],
  ] as const)("%s grants Ash ward %i against Snatch", (sandCover, ward, life) => {
    const s = scenario({
      active: 1,
      seats: [
        { hero: "rhinar", heroKey: "dromai|0", hand: [sandCover], board: ["ash|0"] },
        { hero: "dorinthea", hand: ["snatch|1"] },
      ],
    });
    const ashId = s.state.players[0]!.board[0]!.instanceId;

    s.play("snatch|1").blockWith().passPriority().react(sandCover).chooseCard("ash|0");
    expect(s.state.players[0]!.board[0]?.grantedKeywords).toContain(`ward ${ward}`);
    expect(s.state.pendingDecision).toMatchObject({
      player: 0,
      chooseHook: "ward",
      options: [`destroy ${ashId}`],
    });

    s.chooseOption(`destroy ${ashId}`).expectLife(0, life);
    s.expectNotInZone(0, "ash|0", "board");
    if (ward === 4) {
      expect(s.state.log.some((entry) => entry.publicText?.includes("Snatch triggers: On hit"))).toBe(false);
    }
  });

  it("registers every printing, invocation back, and hero", () => {
    expect(cardData.UPR002?.name).toBe("Dromai");
    expect(cardData.UPR045?.name).toBe("Fai");
    expect(cardData.UPR103?.name).toBe("Iyslander");
    expect(cardData.UPR009?.backId).toBe("UPR009B");
    expect(cardData.UPR009B?.name).toBe("Azvolai");
    expect(cardData.UPR003?.name).toBe("Storm of Sandikai");
    expect(Object.keys(cardData).filter((id) => id.startsWith("UPR"))).toHaveLength(237);
    expect(scripts.UPR002).toBeDefined();
    expect(scripts.UPR045).toBeDefined();
    expect(scripts.UPR103).toBeDefined();
  });

  it("Dromai creates an Ash whenever she pitches a red card", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "dromai|0", resources: 2, hand: ["raging onslaught|1", RED], weapons: ["storm of sandikai|0"] },
        { hero: "dorinthea" },
      ],
    });
    s.play("raging onslaught|1", { pitch: [RED] });
    s.expectInZone(0, "ash|0", "board");
  });

  it("an invocation transforms Ash into its linked Dragon back face", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "dromai|0", hand: ["invoke azvolai|1"], board: ["ash|0"], weapons: ["storm of sandikai|0"] },
        { hero: "dorinthea" },
      ],
    });
    s.play("invoke azvolai|1").chooseCard("ash|0");
    s.expectInZone(0, "azvolai|0", "board");
  });

  it("Storm of Sandikai grants a once-per-turn attack to Dragon allies", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "dromai|0", board: ["azvolai|0"], weapons: ["storm of sandikai|0"] },
        { hero: "dorinthea" },
      ],
    });
    const opposingHeroId = String(s.state.players[1]!.hero.instanceId);
    s.activate("azvolai|0");
    const pd = s.state.pendingDecision!;
    expect(pd.chooseHook).toBe("azvolai");
    expect([pd.minimumSelections, pd.maximumSelections]).toEqual([0, 2]);
    expect(pd.options).toContain(opposingHeroId);
    expect(() => s.doRaw({ kind: "choose-many", optionIds: [opposingHeroId, opposingHeroId] })).toThrow(/duplicate/);
    s.chooseMany([opposingHeroId]).settle().blockWith().settle();
    s.expectLife(1, 17);
  });

  it("Storm of Sandikai grants Aether Ashwing its attack", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "dromai|0", board: ["aether ashwing|0"], weapons: ["storm of sandikai|0"] },
        { hero: "dorinthea" },
      ],
    });
    s.activate("aether ashwing|0").blockWith().settle();
    s.expectLife(1, 19);
  });

  it.each(["dominia|0", "tomeltai|0", "dracona optimai|0"])(
    "Storm of Sandikai lets %s attack without resources or pitching",
    (dragon) => {
      const s = scenario({ seats: [
        { hero: "rhinar", board: [dragon], resources: 0, hand: [], deck: [], weapons: ["storm of sandikai|0"] },
        { hero: "dorinthea" },
      ] });
      s.activate(dragon).blockWith().settle();
      expect(s.state.players[0]!.resources).toBe(0);
      expect(s.state.players[0]!.pitch).toHaveLength(0);
      s.expectLife(1, 20 - cardData[printingId(dragon)]!.attack!);
    },
  );

  it.each(["dominia|0", "tomeltai|0", "dracona optimai|0"])(
    "%s has no attack ability without Storm of Sandikai",
    (dragon) => {
      const s = scenario({ seats: [
        { hero: "rhinar", board: [dragon], resources: 3, weapons: [] },
        { hero: "dorinthea", weapons: ["storm of sandikai|0"] },
      ] });
      const dragonId = s.state.players[0]!.board[0]!.instanceId;
      for (const intents of [legalIntents(s.state, 0), actionCandidates(s.state, 0)]) {
        expect(intents.some((intent) => intent.kind === "activate-ability" && intent.sourceInstanceId === dragonId)).toBe(false);
      }
    },
  );

  it.each(["dominia|0", "tomeltai|0", "dracona optimai|0"])(
    "%s can attack only once per turn even with an action point remaining",
    (dragon) => {
      const s = scenario({ seats: [
        { hero: "rhinar", board: [dragon], resources: 3, deck: [], weapons: ["storm of sandikai|0"], equipment: { legs: "time skippers|0" } },
        { hero: "dorinthea" },
      ] });
      s.activate("time skippers|0").activate(dragon).blockWith().settle();
      expect(s.state.players[0]!.actionPoints).toBe(1);
      const dragonId = s.state.players[0]!.board[0]!.instanceId;
      expect(legalIntents(s.state, 0).some((intent) => intent.kind === "activate-ability" && intent.sourceInstanceId === dragonId)).toBe(false);
    },
  );

  it("Fai returns a Phoenix Flame from his graveyard", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "fai|0", hand: [BLUE], graveyard: ["phoenix flame|1"], weapons: ["searing emberblade|0"] },
        { hero: "dorinthea" },
      ],
    });
    s.activate("fai|0", { pitch: [BLUE] }).chooseCard("phoenix flame|1");
    s.expectInZone(0, "phoenix flame|1", "hand");
  });

  it.each([
    ["yes", 1],
    ["no", 0],
  ] as const)("Fai may answer %s to starting with a Phoenix Flame in the graveyard", (optionId, expectedGraveyardFlames) => {
    const faiDeck: Decklist = {
      heroId: printingId("fai, rising rebellion|0"),
      weaponIds: [printingId("searing emberblade|0")],
      equipment: {},
      deck: [
        printingId("phoenix flame|1"),
        ...Array.from({ length: 59 }, () => printingId(RED)),
      ],
    };
    const setup = createGame({
      decklists: [faiDeck, decklists.dorinthea],
      seed: 7,
      cards: cardData,
      scripts,
    });
    expect(setup.pendingDecision).toMatchObject({
      player: 0,
      chooseHook: "fai-start-flame",
      options: ["yes", "no"],
      defaultOption: "yes",
    });

    const answered = applyIntent(setup, 0, { kind: "choose", optionId });
    expect(answered.ok).toBe(true);
    if (!answered.ok) return;
    expect(answered.state.players[0]!.graveyard.filter(
      (card) => card.cardId === printingId("phoenix flame|1"),
    )).toHaveLength(expectedGraveyardFlames);
  });

  it("Fai setup proceeds without a choice when the deck has no Phoenix Flame", () => {
    const faiDeck: Decklist = {
      heroId: printingId("fai, rising rebellion|0"),
      weaponIds: [printingId("searing emberblade|0")],
      equipment: {},
      deck: Array.from({ length: 60 }, () => printingId(RED)),
    };
    const state = createGame({
      decklists: [faiDeck, decklists.dorinthea],
      seed: 7,
      cards: cardData,
      scripts,
    });

    expect(state.pendingDecision).toBeNull();
    expect(state.phase).toBe("action");
    expect(state.players[0]!.hand).toHaveLength(4);
  });

  it("Iyslander plays a blue Ice action from arsenal on the opponent's turn and creates Frostbite", () => {
    const s = scenario({
      active: 1,
      seats: [
        { hero: "rhinar", heroKey: "iyslander|0", hand: [BLUE], arsenalFaceDown: ["cold snap|3"], weapons: [] },
        { hero: "dorinthea", hand: ["snatch|1"] },
      ],
    });
    s.play("snatch|1").blockWith().passPriority().react("cold snap|3", { pitch: [BLUE] }).chooseOption("opposing hero");
    s.expectInZone(1, "frostbite|0", "board");
  });
});

describe("UPR — rules regression coverage", () => {
  it("Liquefy at chain link 4 grants a hit that strips and destroys a 1-defense equipment", () => {
    const g = scenario({
      seats: [
        {
          hero: "rhinar",
          weapons: [],
          hand: ["head jab|1", "head jab|2", "head jab|3", "wounding blow|1", "liquefy|1", BLUE],
        },
        {
          hero: "dorinthea",
          hand: [],
          equipment: { head: null, chest: "fyendal's spring tunic|0", arms: null, legs: null },
        },
      ],
    });

    g.play("head jab|1").blockWith().settle();
    g.play("head jab|2").blockWith().settle();
    g.play("head jab|3").blockWith().settle();
    g.play("wounding blow|1").blockWith().react("liquefy|1", { pitch: [BLUE], settle: false });
    g.passPriority().passPriority();
    expect(projectStateFor(g.state, 0).chain.at(-1)?.onHitEffects).toContainEqual(expect.objectContaining({
      sourceCardId: printingId("liquefy|1"),
      text: "When this hits, put a -1 defense counter on an equipment they control, " +
        "then destroy it if it has 0 defense.",
    }));

    g.settle().chooseCard("fyendal's spring tunic|0").expectNoEquipment(1, "chest");
  });

  it("Semblance negates a pending Phantasm trigger on its Illusionist attack", () => {
    const g = scenario({
      seats: [
        { hero: "rhinar", weapons: [], hand: ["enigma chimera|1", "semblance|3", "raging onslaught|2", BLUE] },
        { hero: "dorinthea", weapons: [], hand: ["raging onslaught|1"] },
      ],
    });

    g.play("enigma chimera|1", { pitch: ["raging onslaught|2"] }).blockWith("raging onslaught|1");
    expect(g.stackLabels().some((label) => label.includes("Phantasm"))).toBe(true);
    g.react("semblance|3", { pitch: [BLUE] })
      .expectLog("Phantasm resolves without effect")
      .expectLife(1, 15)
      .expectNotInZone(0, "enigma chimera|1", "graveyard");
  });

  it("Phoenix Form counts Phoenix Flames controlled on the combat chain", () => {
    const noFlames = scenario({
      seats: [
        { hero: "rhinar", hand: ["phoenix form|1"], weapons: [] },
        { hero: "dorinthea" },
      ],
    });
    noFlames.play("phoenix form|1").expectAttackValue(3);
    expect(noFlames.state.chain.at(-1)?.goAgain).toBe(false);

    const oneFlame = scenario({
      seats: [
        { hero: "rhinar", hand: ["phoenix flame|1", "phoenix form|1"], deck: [BLUE], weapons: [] },
        { hero: "dorinthea" },
      ],
    });
    oneFlame.play("phoenix flame|1").blockWith().settle()
      .play("phoenix form|1").expectAttackValue(3);
    expect(oneFlame.state.chain.at(-1)?.goAgain).toBe(true);
    oneFlame.blockWith().settle().expectHandSize(0, 0);

    const threeFlames = scenario({
      seats: [
        {
          hero: "rhinar",
          hand: ["phoenix flame|1", "phoenix flame|1", "phoenix flame|1", "phoenix form|1"],
          deck: [BLUE, RED, BLUE],
          weapons: [],
        },
        { hero: "dorinthea" },
      ],
    });
    threeFlames.play("phoenix flame|1").blockWith().settle()
      .play("phoenix flame|1").blockWith().settle()
      .play("phoenix flame|1").blockWith().settle()
      .play("phoenix form|1").expectAttackValue(5)
      .blockWith().settle()
      .expectHandSize(0, 3);
  });

  it("Tiger Stripe Shuko counts Ignite by base power after Rise from the Ashes", () => {
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          hand: [
            "rise from the ashes|1",
            "ignite|1",
            "spreading flames|1",
            "phoenix flame|1",
          ],
          equipment: { arms: "tiger stripe shuko|0" },
        },
        { hero: "dorinthea", hand: [] },
      ],
    });

    s.play("rise from the ashes|1")
      .play("ignite|1")
      .expectAttackValue(5)
      .blockWith()
      .settle();
    expect(s.state.players[0]!.flags.smallAttackCount).toBe(1);
    s
      .play("spreading flames|1")
      .expectAttackValue(3)
      .blockWith()
      .settle();
    expect(s.state.players[0]!.flags.smallAttackCount).toBe(1);
    s.play("phoenix flame|1");
    expect(s.state.players[0]!.flags.smallAttackCount).toBe(2);
    expect(s.state.chain.at(-1)?.attackingCard.tempPower).toBe(1);
    expect(s.state.chain.at(-1)?.flags.unpreventable).toBe(true);
    s.expectAttackValue(3);
  });

  it("That All You Got? draws only when the combat chain closes", () => {
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          resources: 1,
          weapons: ["harmonized kodachi|0"],
        },
        {
          hero: "dorinthea",
          hand: ["that all you got?|2"],
          deck: [BLUE],
        },
      ],
    });

    s.attackWithWeapon("harmonized kodachi|0")
      .blockWith()
      .passPriority()
      .react("that all you got?|2")
      .expectHandSize(1, 0)
      .doRaw({ kind: "close-chain" })
      .expectHandSize(1, 1)
      .expectZoneSize(1, "deck", 0);
  });

  it("That All You Got? does not draw when a reaction pumped the attack above 2", () => {
    const s = scenario({
      seats: [
        { hero: "dorinthea", hand: ["razor reflex|1", "en garde|1", "raging onslaught|2"] },
        { hero: "rhinar", hand: ["that all you got?|2"], deck: [BLUE] },
      ],
    });

    s.attackWithWeapon()
      .blockWith()
      .react("razor reflex|1", { pitch: ["raging onslaught|2"], settle: false })
      .passPriority()
      .react("that all you got?|2")
      .expectFinalAttack(5)
      .doRaw({ kind: "close-chain" })
      .expectHandSize(1, 0)
      .expectZoneSize(1, "deck", 1);
  });

  it("Spreading Flames buffs every eligible Draconic attack on the combat chain", () => {
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          hand: ["ignite|1", "spreading flames|1", "phoenix flame|1", "phoenix flame|1"],
          weapons: [],
        },
        { hero: "dorinthea", hand: [] },
      ],
    });

    s.play("ignite|1").blockWith().settle()
      .play("spreading flames|1").blockWith().settle()
      .play("phoenix flame|1").expectAttackValue(2).blockWith().settle()
      .play("phoenix flame|1").expectAttackValue(2);
  });

  it("invocation transform retains its Ash material as a sub-card", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", heroKey: "dromai|0", hand: ["invoke azvolai|1"], board: ["ash|0"], weapons: ["storm of sandikai|0"] },
        { hero: "dorinthea" },
      ],
    });
    s.play("invoke azvolai|1").chooseCard("ash|0");
    const azvolai = s.state.players[0]!.board.find((card) => card.cardId === "UPR009B")!;
    expect(azvolai).toEqual(expect.objectContaining({
      subcards: [expect.objectContaining({ cardId: "UPR043" })],
    }));
  });

  it("Quell is not a proactive activated ability", () => {
    const s = scenario({
      active: 1,
      seats: [
        { hero: "rhinar", hand: [BLUE], equipment: { legs: "quelling slippers|0" } },
        { hero: "dorinthea", hand: ["snatch|1"] },
      ],
    });
    s.play("snatch|1").blockWith().passPriority();
    const slippers = s.state.players[0]!.equipment.legs!;
    const proactive = legalIntents(s.state, 0).filter((intent) =>
      intent.kind === "activate-ability" && intent.sourceInstanceId === slippers.instanceId);
    expect(proactive).toEqual([]);
    s.passPriority();
    expect(s.state.pendingDecision).toEqual(expect.objectContaining({
      player: 0,
      chooseHook: "quell",
      options: [`use ${slippers.instanceId}`, "decline"],
      optionMessages: [
        { id: "common.option.usecost", values: { cost: 1 } },
        { id: "common.option.decline" },
      ],
    }));
    s.chooseOption(`use ${slippers.instanceId}`);
    expect(s.state.pendingDecision).toMatchObject({
      chooseHook: "quell-pitch",
      optionMessages: undefined,
    });
    s.chooseCard(BLUE).expectLife(0, 17);
    expect(s.state.pendingDestructions).toContainEqual({ seat: 0, instanceId: slippers.instanceId });
  });

  it("passing a Quell offer declines it", () => {
    const s = scenario({
      active: 1,
      seats: [
        { hero: "rhinar", hand: [BLUE], equipment: { legs: "quelling slippers|0" } },
        { hero: "dorinthea", hand: ["snatch|1"] },
      ],
    });
    s.play("snatch|1").blockWith().passPriority().passPriority();
    expect(s.state.pendingDecision?.chooseHook).toBe("quell");
    expect(legalIntents(s.state, 0)).toContainEqual({ kind: "pass" });
    s.passPriority();
    expect(s.state.pendingDecision?.chooseHook).not.toBe("quell");
    s.expectLife(0, 16);
    expect(s.state.players[0]!.equipment.legs?.cardId).toBe("UPR186");
  });

  it.each([
    "azvolai", "cromai", "kyloria", "nekria", "ouvia", "themai",
    "vynserakai", "yendurai", "dracona optimai", "tomeltai", "dominia",
  ])("Phantasm removes invoked %s from the arena when defended by 8 power", (name) => {
    const dragonKey = `${name}|0`;
    const invocationKey = `invoke ${name}|1`;
    const s = scenario({
      seats: [
        {
          hero: "rhinar", heroKey: "dromai|0", resources: 6,
          hand: [invocationKey], board: ["ash|0"], deck: [BLUE, BLUE, BLUE],
          weapons: ["storm of sandikai|0"],
          equipment: { arms: "ghostly touch|0" },
        },
        { hero: "dorinthea", hand: [RED] },
      ],
    });
    expect(cardData[printingId(RED)]?.attack).toBe(8);
    s.play(invocationKey).chooseCard("ash|0");
    const dragon = s.state.players[0]!.board.find((card) => card.cardId === printingId(dragonKey))!;
    s.activate(dragonKey);
    if (name === "azvolai") s.chooseMany([]).settle();
    s.blockWith(RED).settle();

    expect(s.state.log.some((entry) => entry.publicText === `${cardData[dragon.cardId]!.name} is destroyed (Phantasm)`)).toBe(true);
    s.expectNotInZone(0, dragonKey, "board");
    expect(s.state.players[0]!.graveyard.filter((card) => card.instanceId === dragon.instanceId)).toHaveLength(1);
    expect(projectStateFor(s.state, 0).players[0]!.board.some((card) => card.instanceId === dragon.instanceId)).toBe(false);
    expect(s.state.chain).toHaveLength(0);
    // Cromai gains its action point on attack, before Phantasm resolves.
    expect(s.state.players[0]!.actionPoints).toBe(name === "cromai" ? 1 : 0);
    expect(s.state.players[0]!.equipment.arms?.counters?.haunt).toBe(1);
    s.expectLife(1, 20).expectInZone(1, RED, "graveyard");
  });

  it("Phantasm removes an Ash-transformed Aether Ashwing without putting the token in the graveyard", () => {
    const s = scenario({ seats: [
      {
        hero: "rhinar", heroKey: "dromai|0", resources: 1,
        hand: ["rake the embers|3"], weapons: ["storm of sandikai|0"],
      },
      { hero: "dorinthea", hand: [RED] },
    ] });
    s.play("rake the embers|3").chooseCard("ash|0")
      .activate("aether ashwing|0").blockWith(RED).settle();
    s.expectNotInZone(0, "aether ashwing|0", "board")
      .expectNotInZone(0, "aether ashwing|0", "graveyard")
      .expectLife(1, 20);
    expect(s.state.chain).toHaveLength(0);
  });

  it("Miragai protects the first dragon attack but is destroyed by Phantasm when it attacks second", () => {
    const s = scenario({ seats: [
      {
        hero: "rhinar", heroKey: "dromai|0", resources: 3,
        hand: ["invoke miragai|1", "skittering sands|3"], board: ["ash|0", "ash|0"],
        weapons: ["storm of sandikai|0"],
      },
      { hero: "dorinthea", hand: [RED, RED] },
    ] });
    s.play("invoke miragai|1").chooseCard("ash|0")
      .play("skittering sands|3").chooseCard("ash|0")
      .activate("aether ashwing|0").blockWith(RED).settle();
    s.expectInZone(0, "aether ashwing|0", "board");
    expect(s.state.log.some((entry) => entry.publicText?.includes("triggers Phantasm"))).toBe(false);
    s.activate("miragai|0").blockWith(RED).settle();
    s.expectNotInZone(0, "miragai|0", "board")
      .expectInZone(0, "miragai|0", "graveyard")
      .expectInZone(0, "aether ashwing|0", "board")
      .expectLife(1, 20);
    expect(s.state.chain).toHaveLength(0);
  });

  it("Themai removes opposing plays and activations during its controller's turn", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["snatch|1"], board: ["themai|0"], weapons: ["storm of sandikai|0"] },
        { hero: "dorinthea", hand: ["oasis respite|3", BLUE] },
      ],
    });
    s.play("snatch|1").blockWith().passPriority();
    const oasis = s.state.players[1]!.hand.find((card) => card.cardId === printingId("oasis respite|3"))!;
    const opposingPlays = legalIntents(s.state, 1).filter((intent) =>
      (intent.kind === "play-card" || intent.kind === "play-from-arsenal") && intent.instanceId === oasis.instanceId);
    expect(opposingPlays).toEqual([]);
  });

  it("Oasis Respite defaults its hero target to the caster's own hero", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["snatch|1"] },
        { hero: "dorinthea", hand: ["oasis respite|3", BLUE] },
      ],
    });
    s.play("snatch|1").blockWith().passPriority();
    s.react("oasis respite|3", { pitch: [BLUE] });
    expect(s.state.pendingDecision?.defaultOption).toBe("your hero");
  });

  it("Oasis Respite (blue) can choose the attacking card as its damage source", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["snatch|1"] },
        { hero: "dorinthea", hand: ["oasis respite|3", BLUE] },
      ],
    });
    s.play("snatch|1").blockWith().passPriority();
    s.react("oasis respite|3", { pitch: [BLUE] }).chooseOption("your hero");
    const decision = projectStateFor(s.state, 1).pendingDecision;
    expect(decision?.promptMessage).toMatchObject({ values: { amount: 2 } });
    expect(decision?.optionCards?.[0]).toMatchObject({ cardId: printingId("snatch|1") });
    s.chooseCard("snatch|1").settle().expectLife(1, 18);
  });

  it("Nekria triggers from damage dealt to it and keeps its life counter through reset", () => {
    const s = scenario({
      active: 1,
      seats: [
        { hero: "rhinar", board: ["nekria|0"], weapons: ["storm of sandikai|0"] },
        { hero: "dorinthea", hand: ["singe|3", BLUE] },
      ],
    });
    s.play("singe|3", { pitch: [BLUE] }).chooseOption("opposing hero");
    const nekriaId = s.state.players[0]!.board.find((card) => card.cardId === printingId("nekria|0"))!.instanceId;
    s.chooseMany([String(nekriaId)]).endTurn();
    expect(s.state.players[0]!.board.find((card) => card.instanceId === nekriaId)!.life).toBe(6);
    s.expectInZone(0, "ash|0", "board");
  });

  it("Kyloria keeps control of the stolen item after the action phase", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", board: ["kyloria|0"], weapons: ["storm of sandikai|0"] },
        { hero: "dorinthea", board: ["talisman of recompense|2"] },
      ],
    });
    s.activate("kyloria|0").blockWith().settle().chooseCard("talisman of recompense|2").endTurn();
    s.expectInZone(0, "talisman of recompense|2", "board");
  });

  it("Kyloria triggers only when Kyloria itself hits a hero", () => {
    const otherDragon = scenario({
      seats: [
        {
          hero: "rhinar",
          board: ["kyloria|0", "aether ashwing|0"],
          weapons: ["storm of sandikai|0"],
          deck: [RED],
        },
        { hero: "dorinthea" },
      ],
    });
    otherDragon.activate("aether ashwing|0").blockWith().settle();
    expect(otherDragon.state.players[0]!.hand).toHaveLength(0);

    const kyloria = scenario({
      seats: [
        {
          hero: "rhinar",
          board: ["kyloria|0"],
          weapons: ["storm of sandikai|0"],
          deck: [RED],
        },
        { hero: "dorinthea" },
      ],
    });
    kyloria.activate("kyloria|0").blockWith().settle();
    kyloria.expectInZone(0, RED, "hand");
  });

  it("Yendurai consumes endurance during an incoming ally damage event", () => {
    const s = scenario({
      active: 1,
      seats: [
        { hero: "rhinar", board: ["yendurai|0"], weapons: ["storm of sandikai|0"] },
        { hero: "dorinthea", hand: ["singe|3", BLUE] },
      ],
    });
    s.play("singe|3", { pitch: [BLUE] }).chooseOption("opposing hero");
    const yenduraiId = s.state.players[0]!.board.find((card) => card.cardId === printingId("yendurai|0"))!.instanceId;
    s.chooseMany([String(yenduraiId)]).settle();
    const yendurai = s.state.players[0]!.board.find((card) => card.instanceId === yenduraiId)!;
    expect(yendurai.life).toBe(3);
    expect(yendurai.counters?.endurance).toBeUndefined();
  });

  it("Hypothermia enters the opponent's arena and is destroyed in their end phase", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["hypothermia|3"], weapons: [] },
        { hero: "dorinthea", weapons: [] },
      ],
    });
    s.play("hypothermia|3")
      .expectInZone(1, "hypothermia|3", "board")
      .expectNotInZone(0, "hypothermia|3", "board");
    expect(s.state.players[1]!.board.find((card) => card.cardId === printingId("hypothermia|3"))?.owner).toBe(0);
    s.endTurn().expectInZone(1, "hypothermia|3", "board");
    s.endTurn()
      .expectNotInZone(1, "hypothermia|3", "board")
      .expectInZone(0, "hypothermia|3", "graveyard");
  });

  it("Hypothermia stops its controller's attacks from gaining go again", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["hypothermia|3"], weapons: [] },
        { hero: "dorinthea", arsenal: ["fervent forerunner|3"], weapons: [] },
      ],
    });
    s.play("hypothermia|3").endTurn();
    s.play("fervent forerunner|3", { fromArsenal: true, settle: false });
    expect(s.state.chain.at(-1)?.goAgain).toBe(false);
    s.blockWith().settle().expectAP(1, 0);
  });

  it("Hypothermia leaves printed go again intact", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["hypothermia|3"], weapons: [] },
        { hero: "dorinthea", hand: ["head jab|1"], weapons: [] },
      ],
    });
    s.play("hypothermia|3").endTurn();
    s.play("head jab|1", { settle: false });
    expect(s.state.chain.at(-1)?.goAgain).toBe(true);
  });

  it("Fervent Forerunner from arsenal still gains go again without Hypothermia", () => {
    const s = scenario({
      seats: [
        { hero: "dorinthea", arsenal: ["fervent forerunner|3"], weapons: [] },
        { hero: "rhinar", weapons: [] },
      ],
    });
    s.play("fervent forerunner|3", { fromArsenal: true, settle: false });
    expect(s.state.chain.at(-1)?.goAgain).toBe(true);
  });
});

describe("UPR — look-at floats", () => {
  it("Tome of Duplicity floats both looked cards in one decision", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["tome of duplicity|3", BLUE], deck: ["wrecker romp|1", "snatch|1"] },
        { hero: "dorinthea" },
      ],
    });
    s.play("tome of duplicity|3", { pitch: [BLUE] });
    // one float: both looked cards are the decision's card options
    const top2 = s.state.players[0]!.deck.slice(0, 2).map((card) => card.instanceId);
    expect(s.state.pendingDecision?.chooseHook).toBe("duplicity");
    expect(s.state.pendingDecision?.cardOptions).toEqual(top2);
    const ownView = projectStateFor(s.state, 0);
    expect(ownView.pendingDecision?.optionCards?.filter(Boolean)).toHaveLength(2);
    expect(ownView.pendingDecision?.lookedCards ?? []).toEqual([]);
    // private: the opponent sees neither the options nor any looked cards
    expect(projectStateFor(s.state, 1).pendingDecision?.optionCards).toBeUndefined();
    s.chooseCard("wrecker romp|1").expectInZone(0, "wrecker romp|1", "banish");
  });
});

describe("UPR — bounded multi-card choices", () => {
  const ids = (s: ReturnType<typeof scenario>, seat: number, zone: "hand" | "board", keys: string[]) => {
    const used = new Set<number>();
    return keys.map((key) => {
      const card = s.state.players[seat]![zone].find(
        (candidate) => candidate.cardId === printingId(key) && !used.has(candidate.instanceId),
      )!;
      used.add(card.instanceId);
      return String(card.instanceId);
    });
  };

  it("Sift bottoms the chosen hand cards at once and draws that many", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["sift|1", BLUE, RED, "raging onslaught|1"], deck: ["head jab|1", "head jab|1", "head jab|1"] },
        { hero: "dorinthea" },
      ],
    });
    s.play("sift|1");
    const pd = s.state.pendingDecision!;
    expect(pd.chooseHook).toBe("sift");
    expect([pd.minimumSelections, pd.maximumSelections]).toEqual([0, 3]);
    s.chooseMany(ids(s, 0, "hand", [BLUE, RED])).settle();
    s.expectHandSize(0, 3)
      .expectInZone(0, "raging onslaught|1", "hand")
      .expectInZone(0, BLUE, "deck")
      .expectInZone(0, RED, "deck")
      .expectDeckBottom(0, RED)
      .expectZoneSize(0, "deck", 3);
  });

  it("Singe deals arcane damage to the target hero and the chosen allies they control", () => {
    const s = scenario({
      seats: [
        { hero: "rhinar", hand: ["singe|2"], resources: 1 },
        { hero: "dorinthea", board: ["aether ashwing|0", "aether ashwing|0", "barnacle|2"] },
      ],
    });
    s.play("singe|2").chooseOption("opposing hero");
    const pd = s.state.pendingDecision!;
    expect(pd.chooseHook).toBe("singe-allies");
    expect([pd.minimumSelections, pd.maximumSelections]).toEqual([0, 2]);
    expect(pd.options).toHaveLength(3);
    s.chooseMany(ids(s, 1, "board", ["aether ashwing|0", "barnacle|2"])).settle();
    s.expectLife(1, 19);
    expect(s.state.players[1]!.board.filter((card) => card.cardId === printingId("aether ashwing|0"))).toHaveLength(1);
    expect(s.state.players[1]!.board.find((card) => card.cardId === printingId("barnacle|2"))?.life).toBe(2);
  });

  it("Channel the Bleak Expanse bottoms exactly one Ice card per flow counter", () => {
    const s = scenario({
      seats: [
        {
          hero: "rhinar",
          board: ["channel the bleak expanse|3"],
          pitch: ["winter's grasp|1", "winter's grasp|3"],
          deck: [BLUE, BLUE, BLUE, BLUE, BLUE, BLUE],
        },
        { hero: "dorinthea" },
      ],
    });
    const [first, chosen] = s.state.players[0]!.pitch.map((card) => String(card.instanceId));
    s.passActionPhase().settle();
    const pd = s.state.pendingDecision!;
    expect(pd.chooseHook).toBe("bleak-channel");
    expect([pd.minimumSelections, pd.maximumSelections]).toEqual([1, 1]);
    expect(pd.options).toEqual([first, chosen]);
    s.chooseMany([chosen!]);
    expect(s.state.players[0]!.deck.slice(-2).map((card) => String(card.instanceId))).toEqual([chosen, first]);
    s.expectInZone(0, "channel the bleak expanse|3", "board");
  });
});

describe("UPR — Coronet Peak", () => {
  it("lets the activating player target their own hero", () => {
    const g = scenario({
      seats: [
        { hero: "rhinar", hand: ["wrecker romp|1"], resources: 3, equipment: { head: "coronet peak|0" } },
        { hero: "dorinthea", hand: [BLUE] },
      ],
    });
    g.activate("coronet peak|0");
    expect(g.state.pendingDecision?.defaultOption).toBe("opposing hero");
    g.chooseOption("your hero");
    expect(g.state.pendingDecision).toMatchObject({ player: 0, chooseHook: "coronet:pay:0" });
    const own = g.state.players[0]!.hand[0]!.instanceId;
    const opposing = g.state.players[1]!.hand[0]!.instanceId;
    g.chooseOption("no").chooseCard(RED);
    expect(g.state.players[0]!.graveyard.map((card) => card.instanceId)).toContain(own);
    expect(g.state.players[1]!.graveyard.map((card) => card.instanceId)).not.toContain(opposing);
  });
});
