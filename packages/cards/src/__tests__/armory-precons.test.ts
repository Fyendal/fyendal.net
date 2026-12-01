import { describe, expect, it } from "vitest";
import {
  cardData,
  formatLegalityIssues,
  isImplemented,
  precon,
  precons,
  preconsForFormat,
} from "../index.js";

describe("Classic Constructed shared decks", () => {
  it("offers shared decks in release order", () => {
    expect(preconsForFormat("cc").map((deck) => deck.id)).toEqual([
      "precon-asb",
      "precon-ajv",
      "precon-amx",
      "precon-agb",
      "precon-asr",
      "precon-aps",
      "precon-arr",
      "precon-aha",
      "precon-azs",
      "precon-aol",
      "precon-amo",
    ]);
    expect(precon("precon-ako")?.name).toBe("Armory Deck: Kayo");
  });

  it("hides shared decks with Living Legend heroes or banned cards", () => {
    const hidden = precons
      .filter((deck) => deck.format === "cc")
      .filter((deck) => formatLegalityIssues(cardData, deck.pool, deck.format).length > 0);
    expect(hidden.map((deck) => deck.id)).toEqual([
      "precon-ako", "precon-aaz", "precon-aio", "precon-ast", "precon-aac", "bot-cindra-head-jabs",
      "precon-hala-masterclass", "bot-jarl", "bot-starvo-boss",
    ]);
    expect(hidden.map((deck) => cardData[deck.pool.heroId]!.name)).toEqual([
      "Kayo, Armed and Dangerous",
      "Azalea, Ace in the Hole",
      "Dash I/O",
      "Aurora, Shooting Star",
      "Arakni, 5L!p3d 7hRu 7h3 cR4X",
      "Cindra, Dracai of Retribution",
      "Hala, Bladesaint of the Vow",
      "Jarl Vetreiði",
      "Bravo, Star of the Show",
    ]);
  });

  it("registers complete pools of at least 60 cards containing only implemented cards", () => {
    for (const deck of precons.filter((candidate) => candidate.format === "cc")) {
      expect(deck.pool.deck.length, `${deck.id} main deck`).toBeGreaterThanOrEqual(60);
      expect(cardData[deck.pool.heroId]?.types, `${deck.id} hero`).toContain("hero");
      for (const id of [
        ...deck.pool.weaponIds,
        ...deck.pool.equipmentPool,
        ...deck.pool.deck,
        ...(deck.pool.sideboard ?? []),
      ]) {
        expect(cardData[id], `${deck.id}: ${id} has data`).toBeTruthy();
        expect(isImplemented(cardData[id]!), `${deck.id}: ${id} implemented`).toBe(true);
      }
    }
  });

  it("registers the Hala Masterclass list only for the practice bot", () => {
    expect(precon("precon-hala-masterclass")).toMatchObject({
      name: "Masterclass: Hala, Bladesaint of the Vow",
      format: "cc",
      botOnly: true,
    });
    expect(preconsForFormat("cc").map((deck) => deck.id))
      .not.toContain("precon-hala-masterclass");
  });

  it("registers the Cindra Fabrary list only for the practice bot", () => {
    const cindra = precon("bot-cindra-head-jabs");
    expect(cindra).toMatchObject({
      name: "Art of the Dragon: Head Jab",
      format: "cc",
      botOnly: true,
    });
    expect(preconsForFormat("cc").map((deck) => deck.id))
      .not.toContain("bot-cindra-head-jabs");

    const pool = cindra!.pool;
    expect(pool.weaponIds.length + pool.equipmentPool.length + pool.deck.length + pool.sideboard!.length)
      .toBe(80);
    for (const id of [...pool.weaponIds, ...pool.equipmentPool, ...pool.deck, ...pool.sideboard!]) {
      expect(cardData[id], id).toBeTruthy();
      expect(isImplemented(cardData[id]!), id).toBe(true);
    }
  });

  it("keeps the complete Levia Gates pool internal and implemented", () => {
    const levia = precon("bot-levia-gates");
    expect(levia).toMatchObject({ name: "Levia — Gates and Bloodrush", format: "cc", botOnly: true });
    expect(preconsForFormat("cc").map((deck) => deck.id)).not.toContain("bot-levia-gates");
    const pool = levia!.pool;
    expect(pool.heroId).toBe("MON119");
    expect(pool.deck).toHaveLength(60);
    expect(pool.sideboard).toHaveLength(8);
    expect(pool.inventoryPool).toEqual(["DTD164"]);
    expect(pool.weaponIds).toEqual(["MON121", "MON221B"]);
    expect(new Set(pool.equipmentPool)).toEqual(new Set([
      "IAR038", "MON187", "PEN192", "WTR150", "IAR004",
      "ARC157", "AKO004", "WTR004", "CRU006",
    ]));
    const counts: Record<string, number> = {};
    for (const id of [...pool.deck, ...pool.sideboard!]) counts[id] = (counts[id] ?? 0) + 1;
    expect(counts).toEqual({
      IAR017: 3, IAR020: 3, IAR218: 2, LEV011: 3, MON126: 1,
      IAR026: 3, IAR014: 1, MST236: 3, CRU007: 3, WTR007: 3,
      IAR009: 3, PEN194: 2, IAR165: 3, SUP165: 3, ARC178: 1,
      ROS218: 3, DTD170: 2, IAR022: 3, MON140: 3, DTD107: 3,
      MON189: 1, IAR037: 3, IAR214: 3, PEN322: 3, MON198: 1,
      WTR031: 3, IAR005: 3,
    });
    for (const id of [
      ...pool.weaponIds, ...pool.equipmentPool, ...(pool.inventoryPool ?? []),
      ...pool.deck, ...(pool.sideboard ?? []),
    ]) {
      expect(cardData[id], id).toBeTruthy();
      expect(isImplemented(cardData[id]!), id).toBe(true);
    }
  });

  it("registers the complete Atlanta Jarl list only for the practice bot", () => {
    const jarl = precon("bot-jarl");
    expect(jarl).toMatchObject({
      name: "Jarl",
      format: "cc",
      botOnly: true,
    });
    expect(preconsForFormat("cc").map((deck) => deck.id)).not.toContain("bot-jarl");

    const pool = jarl!.pool;
    expect(pool.deck).toHaveLength(60);
    expect(pool.weaponIds.length + pool.equipmentPool.length + pool.deck.length + pool.sideboard!.length)
      .toBe(80);
    expect(new Set([...pool.weaponIds, ...pool.equipmentPool])).toEqual(new Set([
      "ROS028", "OMN204", "IAR223", "PEN215", "PEN227", "PEN310",
      "EVO249", "AJV006", "ELE144", "PEN313", "SBR002", "EVR018", "SLY002",
    ]));
    const counts = Object.fromEntries(
      [...pool.deck, ...pool.sideboard!].map((id) => [id, 0]),
    );
    for (const id of [...pool.deck, ...pool.sideboard!]) counts[id] = (counts[id] ?? 0) + 1;
    expect(counts).toEqual({
      IAR261: 3, PEN319: 3, PEN320: 1, SUP261: 3, AJV011: 2,
      ELE005: 3, SBR020: 2, ROS042: 3, PEN321: 3, ASR018: 2,
      SBA028: 3, SBR021: 1, SUP262: 3, AJV014: 3, ELE147: 1,
      TER027: 2, ELE146: 3, AJV018: 3, SEA258: 3, AJV020: 3,
      ROS057: 3, ELE018: 2, IAR260: 3, EVR022: 2, ELE114: 1,
      HVY209: 2, APS021: 2, SIY033: 2,
    });
    for (const id of [...pool.weaponIds, ...pool.equipmentPool, ...pool.deck, ...pool.sideboard!]) {
      expect(cardData[id], id).toBeTruthy();
      expect(isImplemented(cardData[id]!), id).toBe(true);
    }
  });

  it("keeps the complete Raydn Boltyn pool internal and implemented", () => {
    const boltyn = precon("bot-boltyn-raydn");
    expect(boltyn).toMatchObject({ name: "Raydn Boltyn", format: "cc", botOnly: true });
    expect(preconsForFormat("cc").map((deck) => deck.id)).not.toContain("bot-boltyn-raydn");
    const pool = boltyn!.pool;
    expect(pool.heroId).toBe("ASB001");
    expect(pool.weaponIds).toEqual(["ASB002"]);
    expect(pool.deck).toHaveLength(60);
    expect(pool.sideboard).toHaveLength(8);
    expect(pool.equipmentPool).toHaveLength(11);
    for (const id of [...pool.weaponIds, ...pool.equipmentPool, ...pool.deck, ...pool.sideboard!]) {
      expect(cardData[id], id).toBeTruthy();
      expect(isImplemented(cardData[id]!), id).toBe(true);
    }
    const names = [...pool.deck, ...pool.sideboard!].map((id) => cardData[id]!.name);
    expect(names.filter((name) => name === "V of the Vanguard")).toHaveLength(3);
    expect(names.filter((name) => name === "Blessing of Suraya")).toHaveLength(3);
    expect(names.filter((name) => name === "Saving Grace")).toHaveLength(3);
  });

  it("keeps the complete Aurora pool internal and implemented", () => {
    const aurora = precon("bot-aurora-tempest");
    expect(aurora).toMatchObject({ name: "Aurora, Legacy of Tempest", format: "cc", botOnly: true });
    expect(preconsForFormat("cc").map((deck) => deck.id)).not.toContain("bot-aurora-tempest");
    const pool = aurora!.pool;
    expect(pool.heroId).toBe("OMN047");
    expect(pool.weaponIds).toEqual(["SBA002"]);
    expect(pool.deck).toHaveLength(60);
    expect(pool.sideboard).toHaveLength(10);
    expect(pool.equipmentPool).toHaveLength(9);
    expect(formatLegalityIssues(cardData, pool, "cc")).toEqual([]);
    for (const id of [...pool.weaponIds, ...pool.equipmentPool, ...pool.deck, ...pool.sideboard!]) {
      expect(cardData[id], id).toBeTruthy();
      expect(isImplemented(cardData[id]!), id).toBe(true);
    }
    const names = [...pool.deck, ...pool.sideboard!].map((id) => cardData[id]!.name);
    expect(names.filter((name) => name === "Arc Lightning")).toHaveLength(3);
    expect(names.filter((name) => name === "Lightning Surge")).toHaveLength(4);
    expect(names.filter((name) => name === "Scar for a Scar")).toHaveLength(3);
  });

  it("keeps the complete Fang pool internal and implemented", () => {
    const fang = precon("bot-fang-dracai");
    expect(fang).toMatchObject({ name: "Fang, Dracai of Blades", format: "cc", botOnly: true });
    expect(preconsForFormat("cc").map((deck) => deck.id)).not.toContain("bot-fang-dracai");
    const pool = fang!.pool;
    expect(pool.heroId).toBe("HNT098");
    expect(pool.weaponIds).toEqual(["HNT100", "HNT100"]);
    expect(pool.deck).toHaveLength(60);
    expect(pool.sideboard).toHaveLength(11);
    expect(pool.equipmentPool).toHaveLength(7);
    expect(formatLegalityIssues(cardData, pool, "cc")).toEqual([]);
    for (const id of [...pool.weaponIds, ...pool.equipmentPool, ...pool.deck, ...pool.sideboard!]) {
      expect(cardData[id], id).toBeTruthy();
      expect(isImplemented(cardData[id]!), id).toBe(true);
    }
    const blue = pool.deck.filter((id) => cardData[id]!.pitch === 3);
    expect(blue).toHaveLength(15);
  });

  it("keeps the complete Gravy Bones pool internal, legal and implemented", () => {
    const gravy = precon("bot-gravy-bones");
    expect(gravy).toMatchObject({ name: "Gravy Bones, Shipwrecked Looter", format: "cc", botOnly: true });
    expect(preconsForFormat("cc").map((deck) => deck.id)).not.toContain("bot-gravy-bones");
    const pool = gravy!.pool;
    expect(pool.heroId).toBe("SEA043");
    expect(pool.weaponIds).toEqual(["GEM037"]);
    expect(pool.deck).toHaveLength(65);
    expect(pool.sideboard).toHaveLength(7);
    expect(pool.equipmentPool).toHaveLength(7);
    expect(formatLegalityIssues(cardData, pool, "cc")).toEqual([]);
    for (const id of [...pool.weaponIds, ...pool.equipmentPool, ...pool.deck, ...pool.sideboard!]) {
      expect(cardData[id], id).toBeTruthy();
      expect(isImplemented(cardData[id]!), id).toBe(true);
    }
    const allies = pool.deck.filter((id) => cardData[id]!.subtypes?.includes("ally"));
    expect(allies).toHaveLength(13);
  });

  it("registers the open-pool Starvo boss only for the practice bot", () => {
    const starvo = precon("bot-starvo-boss");
    expect(starvo).toMatchObject({
      name: "Bravo, Star of the Show — Boss Battle",
      format: "cc",
      botOnly: true,
    });
    expect(preconsForFormat("cc").map((deck) => deck.id)).not.toContain("bot-starvo-boss");

    const pool = starvo!.pool;
    expect(pool.deck).toHaveLength(60);
    expect(pool.weaponIds.length + pool.equipmentPool.length + pool.deck.length + pool.sideboard!.length)
      .toBe(77);
    for (const id of [...pool.weaponIds, ...pool.equipmentPool, ...pool.deck, ...pool.sideboard!]) {
      expect(cardData[id], id).toBeTruthy();
      expect(isImplemented(cardData[id]!), id).toBe(true);
    }
  });
});

describe("Silver Age bot decks", () => {
  it("keeps the complete SAGE Dorinthea pool internal and implemented", () => {
    const dorinthea = precon("bot-dorinthea-sage");
    expect(dorinthea).toMatchObject({ name: "SAGE Dorinthea", format: "silver-age", botOnly: true });
    expect(preconsForFormat("silver-age").map((deck) => deck.id)).not.toContain("bot-dorinthea-sage");
    const pool = dorinthea!.pool;
    expect(cardData[pool.heroId]?.name).toBe("Dorinthea");
    expect(pool.weaponIds.map((id) => cardData[id]?.name)).toEqual(["Decimator Great Axe"]);
    expect(pool.equipmentPool).toHaveLength(8);
    expect(pool.deck).toHaveLength(46);
    // Bot decks are checked in open mode; this pins the 2026-12-07 bans so a rebuild is deliberate.
    expect(formatLegalityIssues(cardData, pool, "silver-age").map((issue) => issue.message)).toEqual([
      "Decimator Great Axe is banned in Silver Age",
      "Sirens of Safe Harbor (Blue) is banned in Silver Age",
    ]);
    for (const id of [...pool.weaponIds, ...pool.equipmentPool, ...pool.deck]) {
      expect(cardData[id], id).toBeTruthy();
      expect(isImplemented(cardData[id]!), id).toBe(true);
    }
  });


  it("keeps the complete SAGE Ira pool internal and implemented", () => {
    const ira = precon("bot-ira-sage");
    expect(ira).toMatchObject({ name: "SAGE Ira", format: "silver-age", botOnly: true });
    expect(preconsForFormat("silver-age").map((deck) => deck.id)).not.toContain("bot-ira-sage");
    const pool = ira!.pool;
    expect(cardData[pool.heroId]?.name).toBe("Ira, Crimson Haze");
    expect(pool.weaponIds).toEqual(["ASR002"]);
    expect(pool.equipmentPool).toHaveLength(6);
    expect(pool.deck).toHaveLength(48);
    expect(formatLegalityIssues(cardData, pool, "silver-age").map((issue) => issue.message)).toEqual([
      "Bittering Thorns is banned in Silver Age",
      "Flying Kick is banned in Silver Age",
      "Flying Kick is banned in Silver Age",
      "Sirens of Safe Harbor (Yellow) is banned in Silver Age",
      "Sirens of Safe Harbor (Blue) is banned in Silver Age",
    ]);
    for (const id of [...pool.weaponIds, ...pool.equipmentPool, ...pool.deck]) {
      expect(cardData[id], id).toBeTruthy();
      expect(isImplemented(cardData[id]!), id).toBe(true);
    }
  });
});
