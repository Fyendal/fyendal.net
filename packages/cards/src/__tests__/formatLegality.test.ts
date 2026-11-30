import { describe, expect, it } from "vitest";
import type { CardData, CardType, DeckPool } from "@fyendal/shared";
import { formatLegalityIssues } from "../formatLegality.js";

const card = (
  id: string,
  name: string,
  type: CardType = "action",
  pitch?: CardData["pitch"],
  set?: string,
): CardData => ({ id, name, types: [type], ...(pitch ? { pitch } : {}), ...(set ? { set } : {}), text: "" });

const SILVER_AGE_BANNED_NAMES = [
  "Aether Flare",
  "Aether Ironweave",
  "Ball Lightning",
  "Beaten Trackers",
  "Belittle",
  "Bittering Thorns",
  "Bracers of Belief",
  "Count Your Blessings",
  "Decimator Great Axe",
  "Deadwood Dirge",
  "Drone of Brutality",
  "Ebon Fold",
  "Fate Foreseen",
  "Fiddler's Green",
  "Flic Flak",
  "Flying Kick",
  "Goliath Gauntlet",
  "Harmonized Kodachi",
  "Heartened Cross Strap",
  "Lightning Press",
  "Mask of Many Faces",
  "Mask of Three Tails",
  "Old Knocker",
  "Ragamuffin's Hat",
  "Reality Refractor",
  "Reaping Blade",
  "Rosetta Thorn",
  "Sigil of Solace",
  "Sigil of Suffering",
  "Sink Below",
  "Snapback",
  "Snapdragon Scalers",
  "Stubby Hammerers",
  "Vest of the First Fist",
  "Volzar, the Lightning Rod",
  "Waning Moon",
  "Zephyr Needle",
] as const;

const silverAgeBannedCards: Record<string, CardData> = Object.fromEntries(
  SILVER_AGE_BANNED_NAMES.map((name, index) => {
    const id = `SA_BANNED_${index}`;
    return [id, card(id, name)];
  }),
);

const cards: Record<string, CardData> = {
  HERO: card("HERO", "Rhinar, Reckless Rampage", "hero"),
  AZALEA: card("AZALEA", "Azalea, Ace in the Hole", "hero"),
  DEATH_DEALER: card("DEATH_DEALER", "Death Dealer", "weapon"),
  KAYO: card("KAYO", "Kayo, Armed and Dangerous", "hero"),
  MANDIBLE_CLAW: card("MANDIBLE_CLAW", "Mandible Claw", "weapon"),
  PRISM_AWAKENER: card("PRISM_AWAKENER", "Prism, Awakener of Sol", "hero"),
  LUMINARIS_ANGEL: card("LUMINARIS_ANGEL", "Luminaris, Angel's Glow", "weapon"),
  LUMINARIS_CELESTIAL: card("LUMINARIS_CELESTIAL", "Luminaris, Celestial Fury", "weapon"),
  VERDANCE: card("VERDANCE", "Verdance, Thorn of the Rose", "hero"),
  STAFF: card("STAFF", "Staff of Verdant Shoots", "weapon"),
  VICTOR: card("VICTOR", "Victor Goldmane, High and Mighty", "hero"),
  GRINDSTONE: card("GRINDSTONE", "Miller's Grindstone", "weapon"),
  DASH_IO: card("DASH_IO", "Dash I/O", "hero"),
  SYMBIOSIS_SHOT: card("SYMBIOSIS_SHOT", "Symbiosis Shot", "weapon"),
  KASSAI_ADULT: card("KASSAI_ADULT", "Kassai of the Golden Sand", "hero"),
  OSCILIO_ADULT: card("OSCILIO_ADULT", "Oscilio, Constella Intelligence", "hero"),
  FAI_ADULT: card("FAI_ADULT", "Fai, Rising Rebellion", "hero"),
  SEARING_EMBERBLADE: card("SEARING_EMBERBLADE", "Searing Emberblade", "weapon"),
  ARAKNI_MARIONETTE: card("ARAKNI_MARIONETTE", "Arakni, Marionette", "hero"),
  HUNTERS_KLAIVE: card("HUNTERS_KLAIVE", "Hunter's Klaive", "weapon"),
  CINDRA_ADULT: card("CINDRA_ADULT", "Cindra, Dracai of Retribution", "hero"),
  KUNAI: card("KUNAI", "Kunai of Retribution", "weapon"),
  ART: card("ART", "Art of War"),
  CHANNEL_LIGHTNING_VALLEY: card("CHANNEL_LIGHTNING_VALLEY", "Channel Lightning Valley"),
  PHANTOM_TIDEMAW: card("PHANTOM_TIDEMAW", "Phantom Tidemaw"),
  REAPING_BLADE: card("REAPING_BLADE", "Reaping Blade", "weapon"),
  DECIMATOR: card("DECIMATOR", "Decimator Great Axe", "weapon"),
  RIPPLE_AWAY: card("RIPPLE_AWAY", "Ripple Away", "action", 3),
  PLUNDER_RED: card("PLUNDER_RED", "Plunder Run", "action", 1),
  PLUNDER_YELLOW: card("PLUNDER_YELLOW", "Plunder Run", "action", 2),
  PLUNDER_BLUE: card("PLUNDER_BLUE", "Plunder Run", "action", 3),
  RUN_THROUGH_RED: card("RUN_THROUGH_RED", "Run Through", "action", 1),
  RUN_THROUGH_YELLOW: card("RUN_THROUGH_YELLOW", "Run Through", "action", 2),
  RUN_THROUGH_BLUE: card("RUN_THROUGH_BLUE", "Run Through", "action", 3),
  REMEMBRANCE: card("REMEMBRANCE", "Remembrance"),
  VOLZAR: card("VOLZAR", "Volzar, the Lightning Rod", "weapon"),
  ROOTBOUND_CARAPACE: card("ROOTBOUND_CARAPACE", "Rootbound Carapace", "defense-reaction", 1),
  SCEPTER_OF_PAIN: card("SCEPTER_OF_PAIN", "Scepter of Pain", "weapon"),
  TALK_A_BIG_GAME: card("TALK_A_BIG_GAME", "Talk a Big Game"),
  BONDS_RED: card("BONDS_RED", "Bonds of Ancestry", "action", 1),
  BONDS_YELLOW: card("BONDS_YELLOW", "Bonds of Ancestry", "action", 2),
  BONDS_BLUE: card("BONDS_BLUE", "Bonds of Ancestry", "action", 3),
  SOMERSAULT_RED: card("SOMERSAULT_RED", "Electromagnetic Somersault", "action", 1),
  SOMERSAULT_YELLOW: card("SOMERSAULT_YELLOW", "Electromagnetic Somersault", "action", 2),
  SOMERSAULT_BLUE: card("SOMERSAULT_BLUE", "Electromagnetic Somersault", "action", 3),
  NORMAL: card("NORMAL", "Wrecker Romp", "action", 3),
  FUTURE: card("FUTURE", "Tomorrow's Attack", "action", 1, "OBK"),
  IAR_RELEASED: card("IAR000", "Soul of Existence", "resource", undefined, "IAR"),
  MALICE_RELEASED: card("AMA001", "Malice, Domina of the Dead", "hero", undefined, "AMA"),
  CHANE: card("CHANE", "Chane", "hero"),
  BRIAR: card("BRIAR", "Briar", "hero"),
  OLDHIM: card("OLDHIM", "Oldhim", "hero"),
  OSCILIO: card("OSCILIO", "Oscilio", "hero"),
  ...silverAgeBannedCards,
};

function pool(overrides: Partial<DeckPool> = {}): DeckPool {
  return {
    heroId: "HERO",
    weaponIds: [],
    equipmentPool: [],
    deck: ["NORMAL"],
    sideboard: [],
    ...overrides,
  };
}

describe("Classic Constructed format legality", () => {
  it("rejects Living Legend heroes and their signature weapons", () => {
    const pairs = [
      ["AZALEA", ["DEATH_DEALER"]],
      ["KAYO", ["MANDIBLE_CLAW"]],
      ["PRISM_AWAKENER", ["LUMINARIS_ANGEL", "LUMINARIS_CELESTIAL"]],
      ["VERDANCE", ["STAFF"]],
      ["VICTOR", ["GRINDSTONE"]],
      ["DASH_IO", ["SYMBIOSIS_SHOT"]],
      ["KASSAI_ADULT", []],
      ["OSCILIO_ADULT", []],
      ["FAI_ADULT", ["SEARING_EMBERBLADE"]],
      ["ARAKNI_MARIONETTE", ["HUNTERS_KLAIVE"]],
      ["CINDRA_ADULT", ["KUNAI"]],
    ] as const;

    for (const [heroId, weaponIds] of pairs) {
      const issues = formatLegalityIssues(
        cards,
        pool({ heroId, weaponIds: [...weaponIds] }),
        "cc",
      );
      expect(issues.map((issue) => issue.kind)).toEqual([
        "living-legend-hero",
        ...weaponIds.map(() => "living-legend-weapon" as const),
      ]);
    }
  });

  it("rejects cards banned at every pitch", () => {
    const issues = formatLegalityIssues(cards, pool({
      weaponIds: ["DECIMATOR", "VOLZAR"],
      deck: ["ART", "CHANNEL_LIGHTNING_VALLEY", "PHANTOM_TIDEMAW", "REMEMBRANCE", "RIPPLE_AWAY"],
    }), "cc");
    expect(issues.map((issue) => "cardName" in issue ? issue.cardName : issue.kind)).toEqual([
      "Decimator Great Axe",
      "Volzar, the Lightning Rod",
      "Art of War",
      "Channel Lightning Valley",
      "Phantom Tidemaw",
      "Remembrance",
      "Ripple Away",
    ]);
  });

  it("applies pitch-specific bans without banning legal colors", () => {
    expect(formatLegalityIssues(
      cards,
      pool({ deck: ["SOMERSAULT_BLUE"] }),
      "cc",
    )).toEqual([]);
    const issues = formatLegalityIssues(
      cards,
      pool({ deck: ["SOMERSAULT_RED", "SOMERSAULT_YELLOW"] }),
      "cc",
    );
    expect(issues.map((issue) => "cardId" in issue ? issue.cardId : issue.kind)).toEqual([
      "SOMERSAULT_RED",
      "SOMERSAULT_YELLOW",
    ]);
    expect(issues.map((issue) => issue.message)).toEqual([
      "Electromagnetic Somersault (Red) is banned in Classic Constructed",
      "Electromagnetic Somersault (Yellow) is banned in Classic Constructed",
    ]);
  });

  it("allows cards removed from the Classic Constructed ban list", () => {
    expect(formatLegalityIssues(cards, pool({
      weaponIds: ["SCEPTER_OF_PAIN", "REAPING_BLADE"],
      deck: [
        "ROOTBOUND_CARAPACE",
        "TALK_A_BIG_GAME",
        "BONDS_RED",
        "BONDS_YELLOW",
        "BONDS_BLUE",
        "PLUNDER_RED",
        "PLUNDER_YELLOW",
        "PLUNDER_BLUE",
      ],
    }), "cc")).toEqual([]);
  });

  it("does not apply the Classic Constructed list to other formats", () => {
    expect(formatLegalityIssues(cards, pool({ deck: ["ART"] }), "silver-age")).toEqual([]);
  });

  it("allows released IAR and Malice Armory Deck cards in Legal mode", () => {
    for (const format of ["cc", "silver-age"] as const) {
      expect(formatLegalityIssues(cards, pool({
        heroId: "MALICE_RELEASED",
        deck: ["IAR_RELEASED"],
      }), format, { cardPoolMode: "legal" })).toEqual([]);
    }
  });

  it("rejects unreleased-set cards unless the room allows future cards", () => {
    for (const format of ["cc", "silver-age"] as const) {
      expect(formatLegalityIssues(cards, pool({ deck: ["FUTURE"] }), format)).toMatchObject([
        { kind: "future-card", cardName: "Tomorrow's Attack" },
      ]);
      expect(formatLegalityIssues(
        cards,
        pool({ deck: ["FUTURE"] }),
        format,
        { cardPoolMode: "future" },
      )).toEqual([]);
    }
  });

  it("lets Open use future, banned, and Living Legend cards", () => {
    expect(formatLegalityIssues(cards, pool({
      heroId: "AZALEA",
      weaponIds: ["DEATH_DEALER"],
      deck: ["ART", "FUTURE"],
    }), "cc", { cardPoolMode: "open" })).toEqual([]);
  });
});

describe("Silver Age format legality", () => {
  it("rejects every currently benched hero", () => {
    for (const heroId of ["CHANE", "BRIAR", "OLDHIM", "OSCILIO"]) {
      expect(formatLegalityIssues(cards, pool({ heroId }), "silver-age")).toMatchObject([
        {
          kind: "benched-hero",
          cardId: heroId,
          message: `${cards[heroId]!.name} is benched and not legal in Silver Age`,
        },
      ]);
    }
  });

  it("rejects every card banned at every pitch in Silver Age", () => {
    const deck = Object.keys(silverAgeBannedCards);
    const issues = formatLegalityIssues(cards, pool({ deck }), "silver-age");
    expect(issues.map((issue) => issue.kind)).toEqual(deck.map(() => "banned-card"));
    expect(issues.map((issue) => "cardName" in issue ? issue.cardName : issue.kind)).toEqual(SILVER_AGE_BANNED_NAMES);
    expect(issues.map((issue) => issue.message)).toEqual(
      SILVER_AGE_BANNED_NAMES.map((name) => `${name} is banned in Silver Age`),
    );
  });

  it("applies Silver Age pitch-specific bans without banning legal colors", () => {
    const legal = ["BONDS_BLUE", "SOMERSAULT_BLUE", "PLUNDER_YELLOW", "RUN_THROUGH_RED"];
    expect(formatLegalityIssues(cards, pool({ deck: legal }), "silver-age")).toEqual([]);
    const issues = formatLegalityIssues(cards, pool({
      deck: ["BONDS_RED", "BONDS_YELLOW", "PLUNDER_RED", "PLUNDER_BLUE", "RUN_THROUGH_YELLOW", "RUN_THROUGH_BLUE"],
    }), "silver-age");
    expect(issues.map((issue) => issue.message)).toEqual([
      "Bonds of Ancestry (Red) is banned in Silver Age",
      "Bonds of Ancestry (Yellow) is banned in Silver Age",
      "Plunder Run (Red) is banned in Silver Age",
      "Plunder Run (Blue) is banned in Silver Age",
      "Run Through (Yellow) is banned in Silver Age",
      "Run Through (Blue) is banned in Silver Age",
    ]);
  });

  it("keeps the Silver Age-only list out of Classic Constructed", () => {
    const sinkBelowId = Object.keys(silverAgeBannedCards).find(
      (id) => silverAgeBannedCards[id]!.name === "Sink Below",
    )!;
    expect(formatLegalityIssues(cards, pool({ heroId: "CHANE", deck: [sinkBelowId] }), "cc"))
      .toEqual([]);
  });

  it("still enforces benches and bans in Future mode but permits them in Open mode", () => {
    const bannedId = Object.keys(silverAgeBannedCards)[0]!;
    const bannedPool = pool({ heroId: "CHANE", deck: [bannedId] });
    expect(formatLegalityIssues(
      cards,
      bannedPool,
      "silver-age",
      { cardPoolMode: "future" },
    ).map((issue) => issue.kind)).toEqual(["benched-hero", "banned-card"]);
    expect(formatLegalityIssues(
      cards,
      bannedPool,
      "silver-age",
      { cardPoolMode: "open" },
    )).toEqual([]);
  });

  it("enforces copy limits per name and pitch outside Open mode", () => {
    const overCopies = pool({ deck: ["ART", "ART", "ART", "ART"] });
    expect(formatLegalityIssues(cards, pool({ deck: ["ART", "ART"] }), "silver-age")).toEqual([]);
    expect(formatLegalityIssues(cards, pool({ deck: ["ART", "ART"], sideboard: ["ART"] }), "silver-age"))
      .toMatchObject([{ kind: "too-many-copies", cardName: "Art of War", count: 3, limit: 2 }]);
    expect(formatLegalityIssues(cards, overCopies, "cc", { cardPoolMode: "open" })).toEqual([]);
    expect(formatLegalityIssues(cards, pool({ deck: ["BONDS_BLUE", "BONDS_BLUE", "SOMERSAULT_BLUE"] }), "silver-age")
      .map((issue) => issue.kind)).not.toContain("too-many-copies");
  });

  it("does not count Unlimited cards against the copy limit", () => {
    const unlimited = { ...cards, COG: { ...card("COG", "Copper Cog"), keywords: ["Unlimited"] } };
    expect(formatLegalityIssues(unlimited, pool({ deck: Array.from({ length: 6 }, () => "COG") }), "cc"))
      .toEqual([]);
  });

  it("enforces the registered pool maximum outside Open mode", () => {
    const many = Object.fromEntries(Array.from({ length: 60 }, (_, index) => {
      const id = `FILLER_${index}`;
      return [id, card(id, `Filler ${index}`)];
    }));
    const oversized = pool({ deck: Object.keys(many) });
    expect(formatLegalityIssues({ ...cards, ...many }, oversized, "silver-age", { cardPoolMode: "future" }))
      .toMatchObject([{ kind: "pool-too-large", count: 60, limit: 55 }]);
    expect(formatLegalityIssues({ ...cards, ...many }, oversized, "cc")).toEqual([]);
    expect(formatLegalityIssues({ ...cards, ...many }, oversized, "silver-age", { cardPoolMode: "open" }))
      .toEqual([]);
  });
});
