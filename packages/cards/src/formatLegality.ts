import type { CardData, CardPoolMode, DeckPool, Format } from "@fyendal/shared";
import { hasType } from "@fyendal/shared";

/**
 * Product codes whose spoiled cards are implemented but not tournament-legal
 * yet. Remove a code when the product releases; imports remain usable either
 * way because release legality is checked when a game starts.
 */
export const FUTURE_SET_CODES: ReadonlySet<string> = new Set(["AMG", "OBK"]);

/**
 * Official policy source for this snapshot. Living Legend changes are checked
 * weekly by LSS, so this date must move whenever the lists below are refreshed.
 * https://fabtcg.com/rules-and-policy-center/card-legality-policy/
 */
export const CLASSIC_CONSTRUCTED_LEGALITY_CHECKED_ON = "2026-11-30";

/**
 * Silver Age season snapshot beginning with the Usurp the Shadow Throne
 * pre-release. Refresh the benched-hero and banned-card lists together when
 * the next standalone booster season begins.
 * https://fabtcg.com/rules-and-policy-center/card-legality-policy/
 */
export const SILVER_AGE_LEGALITY_CHECKED_ON = "2026-11-30";

/** Lowercase Classic Constructed Living Legend hero names. */
export const LIVING_LEGEND_HEROES: ReadonlySet<string> = new Set([
  "arakni, marionette",
  "aurora, shooting star",
  "azalea, ace in the hole",
  "bravo, star of the show",
  "briar, warden of thorns",
  "chane, bound by shadow",
  "cindra, dracai of retribution",
  "dash i/o",
  "dash, inventor extraordinaire",
  "dromai, ash artist",
  "enigma, ledger of ancestry",
  "fai, rising rebellion",
  "florian, rotwood harbinger",
  "iyslander, stormbind",
  "kano, dracai of aether",
  "kassai of the golden sand",
  "kayo, armed and dangerous",
  "lexi, livewire",
  "nuu, alluring desire",
  "oldhim, grandfather of eternity",
  "oscilio, constella intelligence",
  "prism, awakener of sol",
  "prism, sculptor of arc light",
  "verdance, thorn of the rose",
  "victor goldmane, high and mighty",
  "viserai, rune blood",
  "zen, tamer of purpose",
]);

const LIVING_LEGEND_WEAPONS = new Set([
  "star fall",
  "death dealer",
  "rosetta thorn",
  "galaxxi black",
  "teklo plasma pistol",
  "storm of sandikai",
  "cosmo, scroll of ancestral tapestry",
  "rotwood reaper",
  "kraken's aethervein",
  "crucible of aetherweave",
  "mandible claw",
  "voltaire, strike twice",
  "beckoning mistblade",
  "winter's wail",
  "luminaris, angel's glow",
  "luminaris, celestial fury",
  "luminaris",
  "staff of verdant shoots",
  "miller's grindstone",
  "nebula blade",
  "tiger taming khakkara",
  "symbiosis shot",
  "hunter's klaive",
  "searing emberblade",
  "kunai of retribution",
]);

/** Classic Constructed cards banned at every pitch. */
const CLASSIC_CONSTRUCTED_BANNED_CARD_NAMES = new Set([
  "art of war",
  "awakening",
  "ball lightning",
  "belittle",
  "berserk",
  "bloodsheath skeleta",
  "bonds of agony",
  "cash in",
  "channel lightning valley",
  "count your blessings",
  "crown of seeds",
  "decimator great axe",
  "drone of brutality",
  "duskblade",
  "high octane",
  "orihon of mystic tenets",
  "phantom tidemaw",
  "remembrance",
  "ripple away",
  "stubby hammerers",
  "tome of aetherwind",
  "tome of divinity",
  "tome of fyendal",
  "tome of firebrand",
  "traverse the universe",
  "volzar, the lightning rod",
  "zephyr needle",
]);

const CLASSIC_CONSTRUCTED_BANNED_FUNCTIONAL_KEYS = new Set([
  "electromagnetic somersault|1",
  "electromagnetic somersault|2",
  "golden tipple|1",
  "golden tipple|2",
]);

const SILVER_AGE_BENCHED_HERO_NAMES = new Set([
  "chane",
  "briar",
  "oldhim",
  "oscilio",
]);

/** Silver Age cards banned at every pitch. */
const SILVER_AGE_BANNED_CARD_NAMES = new Set([
  "aether flare",
  "aether ironweave",
  "ball lightning",
  "beaten trackers",
  "belittle",
  "bittering thorns",
  "bracers of belief",
  "count your blessings",
  "deadwood dirge",
  "decimator great axe",
  "drone of brutality",
  "ebon fold",
  "fate foreseen",
  "fiddler's green",
  "flic flak",
  "flying kick",
  "goliath gauntlet",
  "harmonized kodachi",
  "heartened cross strap",
  "lightning press",
  "mask of many faces",
  "mask of three tails",
  "old knocker",
  "ragamuffin's hat",
  "reality refractor",
  "reaping blade",
  "rosetta thorn",
  "sigil of solace",
  "sigil of suffering",
  "sink below",
  "snapback",
  "snapdragon scalers",
  "stubby hammerers",
  "vest of the first fist",
  "volzar, the lightning rod",
  "waning moon",
  "zephyr needle",
]);

const SILVER_AGE_BANNED_FUNCTIONAL_KEYS = new Set([
  "bonds of ancestry|1",
  "bonds of ancestry|2",
  "electromagnetic somersault|1",
  "electromagnetic somersault|2",
  "emeritus scolding|1",
  "emeritus scolding|3",
  "nimby|1",
  "nimby|2",
  "plunder run|1",
  "plunder run|3",
  "run through|2",
  "run through|3",
  "sirens of safe harbor|2",
  "sirens of safe harbor|3",
]);

const BAN_LISTS: Record<Format, {
  formatName: string;
  names: ReadonlySet<string>;
  functionalKeys: ReadonlySet<string>;
}> = {
  cc: {
    formatName: "Classic Constructed",
    names: CLASSIC_CONSTRUCTED_BANNED_CARD_NAMES,
    functionalKeys: CLASSIC_CONSTRUCTED_BANNED_FUNCTIONAL_KEYS,
  },
  "silver-age": {
    formatName: "Silver Age",
    names: SILVER_AGE_BANNED_CARD_NAMES,
    functionalKeys: SILVER_AGE_BANNED_FUNCTIONAL_KEYS,
  },
};

const PITCH_NAMES: Record<NonNullable<CardData["pitch"]>, string> = {
  1: "Red",
  2: "Yellow",
  3: "Blue",
  4: "Colorless",
};

/** Most copies of one card (same name and pitch) a registered pool may hold. */
const MAX_COPIES: Record<Format, number> = {
  cc: 3,
  "silver-age": 2,
};

/** Maximum registered pool size: every card except the hero. */
const MAX_POOL_SIZE: Record<Format, number> = {
  cc: 80,
  "silver-age": 55,
};

export type FormatLegalityIssue =
  | {
    kind:
      | "living-legend-hero"
      | "living-legend-weapon"
      | "benched-hero"
      | "banned-card"
      | "future-card";
    cardId: string;
    cardName: string;
    /** Name qualified by pitch when only some pitches are banned. */
    cardLabel?: string;
    message: string;
  }
  | DeckConstructionIssue;

/** A deckbuilding limit the pool exceeds; only the open card pool waives these. */
export type DeckConstructionIssue =
  | { kind: "too-many-copies"; cardId: string; cardName: string; count: number; limit: number; message: string }
  | { kind: "pool-too-large"; count: number; limit: number; message: string };

export function isDeckConstructionIssue(issue: FormatLegalityIssue): issue is DeckConstructionIssue {
  return issue.kind === "too-many-copies" || issue.kind === "pool-too-large";
}

function normalizedName(card: CardData): string {
  return card.name.trim().toLowerCase();
}

function uniquePoolIds(pool: DeckPool): string[] {
  return [...new Set([
    pool.heroId,
    ...pool.weaponIds,
    ...pool.equipmentPool,
    ...(pool.inventoryPool ?? []),
    ...pool.deck,
    ...(pool.sideboard ?? []),
  ])];
}

function deckConstructionIssues(
  cards: Record<string, CardData>,
  pool: DeckPool,
  format: Format,
): DeckConstructionIssue[] {
  const issues: DeckConstructionIssue[] = [];
  const copies = new Map<string, { card: CardData; count: number }>();
  for (const id of [...pool.deck, ...(pool.sideboard ?? [])]) {
    const card = cards[id];
    if (!card || card.keywords?.some((keyword) => keyword.trim().toLowerCase() === "unlimited")) continue;
    const key = `${normalizedName(card)}|${card.pitch ?? 0}`;
    const entry = copies.get(key);
    if (entry) entry.count += 1;
    else copies.set(key, { card, count: 1 });
  }
  const limit = MAX_COPIES[format];
  for (const { card, count } of copies.values()) {
    if (count <= limit) continue;
    issues.push({
      kind: "too-many-copies",
      cardId: card.id,
      cardName: card.name,
      count,
      limit,
      message: `too many copies of ${card.name} (${count}, max ${limit})`,
    });
  }
  const size = pool.weaponIds.length + pool.equipmentPool.length + (pool.inventoryPool?.length ?? 0) +
    pool.deck.length + (pool.sideboard?.length ?? 0);
  const max = MAX_POOL_SIZE[format];
  if (size > max) {
    issues.push({
      kind: "pool-too-large",
      count: size,
      limit: max,
      message: `card pool too large (${size} cards, ${format} allows at most ${max})`,
    });
  }
  return issues;
}

/** Return every tracked ban-list, Living Legend, release, or deckbuilding-limit violation in a card-pool. */
export function formatLegalityIssues(
  cards: Record<string, CardData>,
  pool: DeckPool,
  format: Format,
  options: { cardPoolMode?: CardPoolMode } = {},
): FormatLegalityIssue[] {
  const mode = options.cardPoolMode ?? "legal";
  const issues: FormatLegalityIssue[] = [];
  for (const id of uniquePoolIds(pool)) {
    const card = cards[id];
    if (!card) continue;
    const name = normalizedName(card);
    if (
      mode !== "open" &&
      format === "silver-age" &&
      id === pool.heroId &&
      SILVER_AGE_BENCHED_HERO_NAMES.has(name)
    ) {
      issues.push({
        kind: "benched-hero",
        cardId: id,
        cardName: card.name,
        message: `${card.name} is benched and not legal in Silver Age`,
      });
      continue;
    }
    if (mode !== "open" && format === "cc" && id === pool.heroId && LIVING_LEGEND_HEROES.has(name)) {
      issues.push({
        kind: "living-legend-hero",
        cardId: id,
        cardName: card.name,
        message: `${card.name} has Living Legend status and is not legal in Classic Constructed`,
      });
      continue;
    }
    if (mode !== "open" && format === "cc" && hasType(card, "weapon") && LIVING_LEGEND_WEAPONS.has(name)) {
      issues.push({
        kind: "living-legend-weapon",
        cardId: id,
        cardName: card.name,
        message: `${card.name} is a Living Legend signature weapon and is not legal in Classic Constructed`,
      });
      continue;
    }
    const banList = BAN_LISTS[format];
    const bannedAtEveryPitch = banList.names.has(name);
    const bannedAtThisPitch = banList.functionalKeys.has(`${name}|${card.pitch ?? 0}`);
    if (mode !== "open" && (bannedAtEveryPitch || bannedAtThisPitch)) {
      const pitchLabel = !bannedAtEveryPitch && card.pitch ? ` (${PITCH_NAMES[card.pitch]})` : "";
      issues.push({
        kind: "banned-card",
        cardId: id,
        cardName: card.name,
        ...(pitchLabel ? { cardLabel: `${card.name}${pitchLabel}` } : {}),
        message: `${card.name}${pitchLabel} is banned in ${banList.formatName}`,
      });
      continue;
    }
    if (mode === "legal" && card.set && FUTURE_SET_CODES.has(card.set)) {
      issues.push({
        kind: "future-card",
        cardId: id,
        cardName: card.name,
        message: `${card.name} is from the unreleased ${card.set} set`,
      });
    }
  }
  if (mode !== "open") issues.push(...deckConstructionIssues(cards, pool, format));
  return issues;
}

export function formatLegalityErrors(
  cards: Record<string, CardData>,
  pool: DeckPool,
  format: Format,
  options: { cardPoolMode?: CardPoolMode } = {},
): string[] {
  return formatLegalityIssues(cards, pool, format, options).map((issue) => issue.message);
}
