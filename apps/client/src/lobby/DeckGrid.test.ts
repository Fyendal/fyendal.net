import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { DeckSummary } from "@fyendal/protocol";
import { TestI18nProvider } from "../i18n/TestI18nProvider.js";

describe("deckChoicesFor", () => {
  it("lists the user's decks before shared precons", async () => {
    const values = new Map<string, string>();
    const storage: Storage = {
      get length() { return values.size; },
      clear: () => values.clear(),
      getItem: (key) => values.get(key) ?? null,
      key: (index) => [...values.keys()][index] ?? null,
      removeItem: (key) => values.delete(key),
      setItem: (key, value) => values.set(key, value),
    };
    Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
    Object.defineProperty(globalThis, "location", {
      value: { pathname: "/", search: "" },
      configurable: true,
    });
    const { deckChoicesFor } = await import("./DeckGrid.js");
    const ownDeck: DeckSummary = {
      id: "saved-deck",
      name: "My Briar Deck",
      format: "silver-age",
      fabraryUrl: null,
      heroName: "Briar",
      deckSize: 40,
      updatedAt: 1,
      art: { highestRarity: false, picks: {} },
    };

    const choices = deckChoicesFor("silver-age", [ownDeck]);

    expect(choices[0]).toEqual(ownDeck);
    expect(choices.slice(1).every((deck) => deck.id.startsWith("precon-"))).toBe(true);
  });

  it("shows banned card names on the red legality warning and blocks room play", async () => {
    const { DeckTile, deckIsLegalForRoom } = await import("./DeckGrid.js");
    const deck: DeckSummary = {
      id: "banned-deck",
      name: "Banned deck",
      format: "cc",
      fabraryUrl: null,
      heroName: "Bravo",
      deckSize: 80,
      updatedAt: 1,
      art: { highestRarity: false, picks: {} },
      bannedCards: ["Art of War"],
    };

    const html = renderToStaticMarkup(createElement(
      TestI18nProvider,
      null,
      createElement(DeckTile, { deck, onSelect: () => {} }),
    ));

    expect(html).toContain("Needs Open");
    expect(html).toContain("Banned cards:\nArt of War");
    expect(html).toContain("deck-legality-hint banned");
    expect(deckIsLegalForRoom(deck, "legal")).toBe(false);
    expect(deckIsLegalForRoom(deck, "future")).toBe(false);
    expect(deckIsLegalForRoom(deck, "open")).toBe(true);
  });

  it("names exceeded deckbuilding limits and allows the deck only in the open card pool", async () => {
    const { DeckTile, deckIsLegalForRoom } = await import("./DeckGrid.js");
    const deck: DeckSummary = {
      id: "brew",
      name: "Brew",
      format: "silver-age",
      fabraryUrl: null,
      heroName: "Ira",
      deckSize: 66,
      updatedAt: 1,
      art: { highestRarity: false, picks: {} },
      constructionIssues: [
        { kind: "too-many-copies", cardName: "Wounded Bull", count: 3, limit: 2 },
        { kind: "pool-too-large", count: 66, limit: 55 },
      ],
    };

    const html = renderToStaticMarkup(createElement(
      TestI18nProvider,
      null,
      createElement(DeckTile, { deck, onSelect: () => {} }),
    ));

    expect(html).toContain("Needs Open");
    expect(html).toContain("Wounded Bull: 3 copies (limit 2)\n66 cards in the card pool (limit 55)");
    expect(deckIsLegalForRoom(deck, "legal")).toBe(false);
    expect(deckIsLegalForRoom(deck, "future")).toBe(false);
    expect(deckIsLegalForRoom(deck, "open")).toBe(true);
  });
});

describe("sortDecksForPicker", () => {
  it("orders decks by the later of their play and update times without changing the input", async () => {
    const { sortDecksForPicker } = await import("./DeckGrid.js");
    const deck = (id: string, updatedAt: number): DeckSummary => ({
      id,
      name: id,
      format: "silver-age",
      fabraryUrl: null,
      heroName: "Briar",
      deckSize: 40,
      updatedAt,
      art: { highestRarity: false, picks: {} },
    });
    const decks = [deck("older", 1), deck("newest", 9), deck("played", 2), deck("precon", 0)];

    expect(sortDecksForPicker(decks, { played: 12, older: 4 }).map((choice) => choice.id))
      .toEqual(["played", "newest", "older", "precon"]);
    expect(sortDecksForPicker(decks, { played: 5, newest: 3 }).map((choice) => choice.id))
      .toEqual(["newest", "played", "older", "precon"]);
    expect(decks.map((choice) => choice.id))
      .toEqual(["older", "newest", "played", "precon"]);
  });
});

describe("filterAndSortDecks", () => {
  it("searches by hero, filters legality, and sorts saved decks by update time", async () => {
    const { filterAndSortDecks } = await import("./DeckGrid.js");
    const decks: DeckSummary[] = [
      {
        id: "old",
        name: "Old Bravo",
        format: "cc",
        fabraryUrl: null,
        heroName: "Bravo",
        deckSize: 80,
        updatedAt: 1,
        art: { highestRarity: false, picks: {} },
      },
      {
        id: "new",
        name: "Tournament List",
        format: "cc",
        fabraryUrl: null,
        heroName: "Bravo, Star of the Show",
        deckSize: 80,
        updatedAt: 9,
        art: { highestRarity: false, picks: {} },
      },
      {
        id: "future",
        name: "Future Aurora",
        format: "cc",
        fabraryUrl: null,
        heroName: "Aurora",
        deckSize: 80,
        updatedAt: 12,
        art: { highestRarity: false, picks: {} },
        futureCards: ["Future Card"],
      },
    ];

    expect(filterAndSortDecks(decks, {
      query: "bravo",
      legality: "playable",
      cardPoolMode: "legal",
    }).map((deck) => deck.id)).toEqual(["new", "old"]);
    expect(filterAndSortDecks(decks, {
      query: "",
      legality: "attention",
      cardPoolMode: "legal",
    }).map((deck) => deck.id)).toEqual(["future"]);
  });
});

describe("deckNeededPool", () => {
  it("names the narrowest pool that admits a deck", async () => {
    const { deckIsLegalForRoom, deckNeededPool } = await import("./DeckGrid.js");
    const base: DeckSummary = {
      id: "deck", name: "Deck", format: "cc", fabraryUrl: null, heroName: "Briar",
      deckSize: 60, updatedAt: 1, art: { highestRarity: false, picks: {} },
    };
    const future = { ...base, futureCards: ["Unreleased"] };
    const banned = { ...future, bannedCards: ["Banned"] };

    expect(deckNeededPool(base)).toBeNull();
    expect(deckNeededPool(future)).toBe("future");
    expect(deckNeededPool(banned)).toBe("open");
    expect(deckIsLegalForRoom(future, deckNeededPool(future)!)).toBe(true);
    expect(deckIsLegalForRoom(banned, deckNeededPool(banned)!)).toBe(true);
  });
});
