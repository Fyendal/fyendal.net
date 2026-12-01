import { cardData, precon } from "@fyendal/cards";
import type { CardData, EquipmentSlot, PresentedDeck, RevealedArena } from "@fyendal/shared";
import { auroraMatchupForHeroName, type AuroraMatchup } from "./aurora-strategy.js";
import { briarMatchupForHeroName } from "./briar-strategy.js";
import { fangMatchupForHeroName, type FangHead } from "./fang-strategy.js";

/** Only information visible after arena reveal; never the opponent's deck. */
export interface BotPrepOpponent extends RevealedArena {
  heroId: string;
}

const BRIAR_BOT_DECK_ID = "bot-briar-broccoli";
const BRAVO_BOT_DECK_ID = "bot-bravo-flarvo";
const CINDRA_BOT_DECK_ID = "bot-cindra-head-jabs";
const HALA_MASTERCLASS_PRECON_ID = "precon-hala-masterclass";
const IRA_PRECON_ID = "precon-asr";
const IRA_SAGE_BOT_DECK_ID = "bot-ira-sage";
const JARL_BOT_DECK_ID = "bot-jarl";
const LEVIA_BOT_DECK_ID = "bot-levia-gates";
const STARVO_BOT_DECK_ID = "bot-starvo-boss";
const BOLTYN_BOT_DECK_ID = "bot-boltyn-raydn";
const AURORA_BOT_DECK_ID = "bot-aurora-tempest";
const FANG_BOT_DECK_ID = "bot-fang-dracai";

const BRAVO_ARCANE_POLARITY = ["SBA030", "SBA030"];
const BRAVO_RED_CHOKESLAM = ["SBR016", "SBR016"];
const BRAVO_OASIS = ["SLY019", "SLY019"];
const BRAVO_PUMMEL = ["SBR020", "SBR020"];
const BRAVO_STAUNCH = ["SBR021", "SBR021"];
const BRAVO_CLASH_OF_HEADS = "MPG047";

const CINDRA_DREACTS = [
  "PEN321", "PEN321", "PEN321",
  "ANQ034", "ANQ034", "ANQ034",
];
const CINDRA_WARMONGERS = ["DTD230", "DTD230"];
const CINDRA_HUNTSMAN_CARDS = ["GEM015", "GEM015", "GEM015", "SUP216"];

type CindraMatchup =
  | "arakni-marionette"
  | "oscilio"
  | "gravy"
  | "vynnset"
  | "warrior"
  | "marlynn"
  | "cindra"
  | "huntsman"
  | "katsu"
  | "dorinthea"
  | "dash-io"
  | "boltyn"
  | "stock";

type BravoMatchup =
  | "arcane"
  | "blaze"
  | "bravo"
  | "briar"
  | "dromai"
  | "enigma"
  | "fai"
  | "iyslander"
  | "kano"
  | "oldhim"
  | "olympia"
  | "oscilio"
  | "default";

const HALA_FLEX_IDS = new Set([
  "MPW076", // Big Blinder (red)
  "MPW126", // Showdown (red)
  "MPW130", // Swordmaster's Path (red)
  "MST192", // The Weakest Link (red)
  "PEN321", // Shelter from the Storm (red)
  "ASB016", // Sink Below (red)
  "MPW089", // Slice Up (red)
  "PEN049", // Blunten (yellow)
]);

const HALA_ASSERTIVE_PACKAGE = [
  "MPW076",
  "MPW126", "MPW126",
  "MPW130", "MPW130", "MPW130",
  "MST192", "MST192",
];

const HALA_DEFENSIVE_PACKAGE = [
  "PEN321", "PEN321", "PEN321",
  "ASB016", "ASB016", "ASB016",
];

function opponentHeroName(
  opponent: BotPrepOpponent,
  cards: Readonly<Record<string, CardData>>,
): string {
  return cards[opponent.heroId]?.name.trim().toLowerCase() ?? "";
}

function briarMatchupFor(
  opponent: BotPrepOpponent,
  cards: Readonly<Record<string, CardData>>,
): ReturnType<typeof briarMatchupForHeroName> {
  return briarMatchupForHeroName(opponentHeroName(opponent, cards));
}

function removeCopies(deck: string[], cardId: string, count: number): void {
  for (let copy = 0; copy < count; copy++) {
    const index = deck.indexOf(cardId);
    if (index < 0) throw new Error(`Matchup is missing ${cardId}`);
    deck.splice(index, 1);
  }
}

function swapCards(
  deck: string[],
  removals: readonly [cardId: string, count: number][],
  additions: readonly string[],
): void {
  for (const [cardId, count] of removals) removeCopies(deck, cardId, count);
  deck.push(...additions);
}

/**
 * Present the published Broccoli Briar list for the opponent hero. The source
 * has separate mirror plans for Briar going first and second; all other known
 * branches are selected solely by opponent hero.
 * Source: https://fabrary.net/decks/01KSQ4VJB4J94KJYYWCPMY996H
 */
export function briarPresentationFor(
  opponent: BotPrepOpponent,
  turnOrder: "first" | "second" = "first",
  cards: Readonly<Record<string, CardData>> = cardData,
): PresentedDeck {
  const registered = precon(BRIAR_BOT_DECK_ID);
  if (!registered || registered.format !== "silver-age" || registered.botOnly !== true) {
    throw new Error("Briar bot deck is not registered");
  }
  const matchup = briarMatchupFor(opponent, cards);
  const deck = [...registered.pool.deck];

  if (matchup === "ninja") {
    swapCards(deck, [["SBA013", 1], ["SBA032", 1]], ["SBA023", "SBA023"]);
  } else if (matchup === "fatigue" || matchup === "enigma") {
    swapCards(deck, [["SBA033", 1], ["SBA020", 2]], ["ELE119", "ELE119", "OMN085"]);
  } else if (matchup === "wizard") {
    swapCards(deck, [["OMN085", 1], ["IRA009", 1]], ["SBA031", "SBA031"]);
  } else if (matchup === "dominate") {
    swapCards(deck, [
      ["SBA013", 1], ["SEA201", 1], ["SBA033", 1], ["OMN085", 1],
    ], ["SBA031", "SBA031", "SBA023", "SBA023"]);
  } else if (matchup === "briar" && turnOrder === "first") {
    swapCards(deck, [["SBA013", 2]], ["SBA023", "SBA023"]);
  } else if (matchup === "briar") {
    swapCards(deck, [["OMN085", 1]], ["SBA023"]);
  } else if (matchup === "iyslander") {
    swapCards(deck, [["SBA033", 1], ["IRA009", 2]], ["SBA031", "SBA031", "OMN085"]);
  }

  if (deck.length !== 40) {
    throw new Error(`Briar matchup presentation has ${deck.length} cards, expected 40`);
  }

  const magicHelm = ["wizard", "runeblade", "dromai", "briar", "iyslander"].includes(matchup);
  const swiftstrike = ["fatigue", "wizard", "runeblade", "dromai", "enigma"].includes(matchup);
  const nullrune = matchup === "wizard" || matchup === "iyslander";
  const equipment: Partial<Record<EquipmentSlot, string>> = {
    head: magicHelm ? "PEN093" : "SLY005",
    chest: "SBL005",
    arms: swiftstrike ? "SBA008" : "SBA007",
    legs: nullrune ? "SBL010" : "SBA009",
  };
  return { weaponIds: ["SBA003"], equipment, deck };
}

function cindraMatchupFor(
  opponent: BotPrepOpponent,
  cards: Readonly<Record<string, CardData>>,
): CindraMatchup {
  const name = opponentHeroName(opponent, cards);
  if (name.includes("arakni, marionette")) return "arakni-marionette";
  if (name.includes("oscilio")) return "oscilio";
  if (name.includes("gravy bones")) return "gravy";
  if (name.includes("vynnset")) return "vynnset";
  if (name.includes("kassai") || name.includes("hala")) return "warrior";
  if (name.includes("marlynn")) return "marlynn";
  if (name.includes("cindra")) return "cindra";
  if (name.includes("arakni, huntsman")) return "huntsman";
  if (name.includes("katsu")) return "katsu";
  if (name.includes("dorinthea")) return "dorinthea";
  if (name.includes("dash i/o") || name.includes("dash io")) return "dash-io";
  if (name.includes("boltyn")) return "boltyn";
  return "stock";
}

function swapCindraCards(
  deck: string[],
  removals: readonly [cardId: string, count: number][],
  additions: readonly string[],
): void {
  for (const [cardId, count] of removals) removeCopies(deck, cardId, count);
  deck.push(...additions);
}

/**
 * Present Art of the Dragon: Head Jab using its published Fabrary matchup
 * plans. Unknown heroes retain the source deck's stock sixty and global
 * second-player preference.
 * Source: https://fabrary.net/decks/01KPKJKVM3ZRYQE7N6KZJS24CT
 */
export function cindraPresentationFor(
  opponent: BotPrepOpponent,
  cards: Readonly<Record<string, CardData>> = cardData,
): PresentedDeck {
  const registered = precon(CINDRA_BOT_DECK_ID);
  if (!registered || registered.format !== "cc" || registered.botOnly !== true) {
    throw new Error("Cindra bot deck is not registered");
  }
  const matchup = cindraMatchupFor(opponent, cards);
  const deck = [...registered.pool.deck];

  if (matchup === "arakni-marionette") {
    swapCindraCards(deck, [
      ["UPR093", 2], ["GEM011", 3], ["OMN245", 3], ["GEM014", 2],
    ], [...CINDRA_HUNTSMAN_CARDS, ...CINDRA_DREACTS]);
  } else if (matchup === "oscilio" || matchup === "cindra" || matchup === "katsu" || matchup === "boltyn") {
    swapCindraCards(deck, [["UPR093", 1], ["GEM011", 3], ["GEM014", 2]], CINDRA_DREACTS);
  } else if (matchup === "dorinthea") {
    swapCindraCards(deck, [
      ["UPR093", 1], ["GEM011", 3], ["GEM014", 2], ["UPR098", 2],
    ], [...CINDRA_DREACTS, ...CINDRA_WARMONGERS]);
  } else if (matchup === "dash-io") {
    swapCindraCards(deck, [
      ["UPR093", 2], ["GEM011", 3], ["GEM014", 2], ["UPR098", 1],
    ], [...CINDRA_DREACTS, ...CINDRA_WARMONGERS]);
  } else if (
    matchup === "gravy" || matchup === "vynnset" || matchup === "warrior" || matchup === "marlynn"
  ) {
    swapCindraCards(deck, [["UPR098", 2]], CINDRA_WARMONGERS);
  } else if (matchup === "huntsman") {
    deck.push(...CINDRA_HUNTSMAN_CARDS);
  }

  const furnace = matchup === "arakni-marionette" || matchup === "oscilio" ||
    matchup === "cindra" || matchup === "katsu" || matchup === "dorinthea" ||
    matchup === "dash-io" || matchup === "boltyn";
  const claw = matchup === "oscilio" || matchup === "vynnset";
  return {
    weaponIds: claw ? ["GEM003", "SEA257"] : ["GEM003", "GEM003"],
    equipment: {
      head: "WTR079",
      chest: furnace ? "UPR084" : "HNT168",
      arms: "SUP244",
      legs: "HNT143",
    },
    deck,
  };
}

/**
 * Present the complete user-supplied 100th Calling: Atlanta 3rd list.
 * Crown of Frozen Thoughts is reserved for Malice, Boltyn, Arakni Marionette,
 * and Teklovossen. Wizards get AB3; Runeblades get AB1 from Heart of Ice.
 */
export function jarlPresentationFor(
  opponent: BotPrepOpponent,
  cards: Readonly<Record<string, CardData>> = cardData,
): PresentedDeck {
  const registered = precon(JARL_BOT_DECK_ID);
  if (!registered || registered.format !== "cc" || registered.botOnly !== true) {
    throw new Error("Jarl bot deck is not registered");
  }
  const name = opponentHeroName(opponent, cards);
  const classes = cards[opponent.heroId]?.classes?.map((value) => value.toLowerCase()) ?? [];
  const frozenHead = name.includes("malice") || name.includes("boltyn") ||
    name.includes("arakni, marionette") || name.includes("teklo");
  const wizard = classes.includes("wizard");
  const runeblade = classes.includes("runeblade");
  return {
    weaponIds: ["SLY002", "EVR018"],
    equipment: {
      head: frozenHead ? "PEN227" : wizard ? "PEN215" : "PEN310",
      chest: wizard || runeblade ? "ELE144" : "ROS028",
      arms: "AJV006",
      legs: "OMN204",
    },
    deck: [...registered.pool.deck, ...(registered.pool.sideboard ?? [])],
  };
}

type LeviaPackage = "physical" | "grindy" | "marlynn" | "mirror" | "runeblade" |
  "huntsman" | "gravy" | "malice" | "tuffnut" | "puffin" | "wizard";

/** The guide's arena and deck cuts are keyed only by the revealed hero. */
function leviaMatchup(name: string): LeviaPackage {
  if (name.includes("oscilio")) return "wizard";
  if (name.includes("marlynn")) return "marlynn";
  if (name.includes("levia")) return "mirror";
  if (name.includes("viserai") || name.includes("vynnset")) return "runeblade";
  if (name.includes("arakni, huntsman")) return "huntsman";
  if (name.includes("gravy bones")) return "gravy";
  if (name.includes("malice")) return "malice";
  if (name.includes("tuffnut")) return "tuffnut";
  if (name.includes("puffin")) return "puffin";
  if (["jarl", "betsy", "bravo", "mortimer", "hala", "kayo", "pleiades", "teklovossen", "zyggy", "maxx", "lyath", "valda"].some((hero) => name.includes(hero))) {
    return "grindy";
  }
  return "physical";
}

/** Published first-player preference; in bot rooms the human makes the pick. */
export function leviaPreferredTurnOrderFor(
  opponent: BotPrepOpponent,
  cards: Readonly<Record<string, CardData>> = cardData,
): "first" | "second" {
  const name = opponentHeroName(opponent, cards);
  return ["levia", "fang", "kayo", "riptide", "boltyn", "teklovossen"].some((hero) =>
    name.includes(hero)
  ) ? "second" : "first";
}

/**
 * Levia's 68-card Gates/Bloodrush pool, with the exact published 60-card cuts
 * (63 into Arakni, Huntsman) and five-card arena for each guide package.
 * Unknown heroes use the guide's common physical package and go-first plan.
 * Source: https://fabrary.net/decks/01M34PF2XGB3QJT17TE8T1BCCN
 */
export function leviaPresentationFor(
  opponent: BotPrepOpponent,
  cards: Readonly<Record<string, CardData>> = cardData,
): PresentedDeck {
  const registered = precon(LEVIA_BOT_DECK_ID);
  if (!registered || registered.format !== "cc" || registered.botOnly !== true) {
    throw new Error("Levia bot deck is not registered");
  }
  const name = opponentHeroName(opponent, cards);
  const matchup = leviaMatchup(name);
  const deck = [...registered.pool.deck, ...(registered.pool.sideboard ?? [])];
  const cut = (id: string, count: number) => removeCopies(deck, id, count);

  if (matchup === "wizard") {
    cut("IAR218", 2); cut("MON126", 1); cut("PEN194", 2); cut("SUP165", 3);
  } else if (matchup === "marlynn") {
    cut("IAR218", 2); cut("IAR014", 1); cut("IAR009", 3); cut("SUP165", 2);
  } else if (matchup === "mirror") {
    cut("IAR009", 3); cut("SUP165", 3); cut("IAR037", 2);
  } else if (matchup === "huntsman") {
    cut("IAR218", 2); cut("IAR014", 1); cut("DTD170", 2);
  } else if (matchup === "gravy") {
    cut("IAR218", 2); cut("MON126", 1); cut("PEN194", 2);
    cut("IAR165", 1); cut("IAR037", 2);
  } else if (matchup === "malice") {
    cut("MON126", 1); cut("PEN194", 2); cut("IAR165", 3); cut("DTD170", 2);
  } else if (matchup === "tuffnut") {
    cut("IAR218", 2); cut("IAR014", 1); cut("IAR165", 3); cut("DTD170", 2);
  } else if (matchup === "puffin") {
    cut("IAR017", 1); cut("IAR218", 2); cut("IAR009", 3); cut("DTD170", 2);
  } else if (matchup === "runeblade") {
    cut("IAR020", 2); cut("IAR014", 1); cut("IAR009", 3); cut("DTD170", 2);
  } else if (matchup === "grindy") {
    cut("IAR017", 1); cut("IAR218", 2); cut("IAR014", 1);
    cut("PEN194", 2); cut("DTD170", 2);
  } else {
    cut("IAR218", 2); cut("IAR014", 1); cut("IAR009", 3); cut("DTD170", 2);
  }

  const wizard = matchup === "wizard";
  const carrion = ["dorinthea", "rhinar", "olympia", "lyath", "valda", "uzuri", "vynnset"].some((hero) =>
    name.includes(hero)
  );
  const grindy = ["jarl", "betsy", "bravo", "mortimer", "hala", "kayo", "pleiades", "teklovossen", "zyggy", "arakni, huntsman"].some((hero) =>
    name.includes(hero)
  );
  const equipment: Partial<Record<EquipmentSlot, string>> = {
    head: wizard ? "CRU006" : "IAR038",
    chest: wizard ? "AKO004" : grindy ? "WTR150" : carrion || matchup === "marlynn" ? "MON187" : "AKO004",
    arms: wizard || matchup === "runeblade" ? "ARC157" : grindy ? "IAR004" : "PEN192",
    legs: "WTR004",
  };
  const weaponIds = [wizard ? "MON221B" : "MON121"];
  if (deck.length !== (matchup === "huntsman" ? 63 : 60)) {
    throw new Error(`Levia matchup presentation has ${deck.length} cards`);
  }
  return { weaponIds, equipment, deck };
}

function bravoMatchupFor(
  opponent: BotPrepOpponent,
  cards: Readonly<Record<string, CardData>>,
): BravoMatchup {
  const name = opponentHeroName(opponent, cards);
  if (name.includes("blaze")) return "blaze";
  if (name.includes("bravo, flattering")) return "bravo";
  if (name.includes("briar")) return "briar";
  if (name.includes("dromai")) return "dromai";
  if (name.includes("enigma")) return "enigma";
  if (name.includes("fai")) return "fai";
  if (name.includes("iyslander")) return "iyslander";
  if (name.includes("kano")) return "kano";
  if (name.includes("oldhim")) return "oldhim";
  if (name.includes("olympia")) return "olympia";
  if (name.includes("oscilio")) return "oscilio";
  // Unlisted Wizards and Runeblades still need the anti-arcane package.
  const classes = cards[opponent.heroId]?.classes?.map((value) => value.toLowerCase()) ?? [];
  if (classes.includes("wizard") || classes.includes("runeblade")) return "arcane";
  return "default";
}

function bravoPhysicalEquipment(): Partial<Record<EquipmentSlot, string>> {
  return {
    head: "SLY005",
    chest: "SBR007",
    arms: "SBA007",
    legs: "TCC033",
  };
}

function bravoArcaneEquipment(): Partial<Record<EquipmentSlot, string>> {
  return {
    head: "SBR006",
    chest: "SBR007",
    arms: "SGB006",
    legs: "SBL010",
  };
}

/**
 * Trichr0matic's Skirmish Season 15 Bravo list, including the published
 * matchup-specific forty and equipment. Unknown heroes use the guide's common
 * proactive package (red Chokeslams and Pummels).
 * Source: https://fabrary.net/decks/01KZKV4909PJJ6PNK8PJQRY630
 */
export function bravoPresentationFor(
  opponent: BotPrepOpponent,
  cards: Readonly<Record<string, CardData>> = cardData,
): PresentedDeck {
  const registered = precon(BRAVO_BOT_DECK_ID);
  if (!registered || registered.format !== "silver-age" || registered.botOnly !== true) {
    throw new Error("Bravo bot deck is not registered");
  }
  const matchup = bravoMatchupFor(opponent, cards);
  let deck = [...registered.pool.deck];
  let additions: string[];

  if (matchup === "blaze" || matchup === "iyslander" || matchup === "kano" || matchup === "arcane") {
    deck = deck.filter((id) => id !== "SBR017");
    additions = [...BRAVO_ARCANE_POLARITY, ...BRAVO_OASIS, ...BRAVO_PUMMEL];
  } else if (matchup === "bravo") {
    additions = [...BRAVO_PUMMEL, ...BRAVO_STAUNCH];
  } else if (matchup === "briar") {
    additions = [...BRAVO_ARCANE_POLARITY, ...BRAVO_RED_CHOKESLAM];
  } else if (matchup === "oldhim" || matchup === "olympia") {
    deck = deck.filter((id) => id !== BRAVO_CLASH_OF_HEADS);
    additions = [...BRAVO_RED_CHOKESLAM, ...BRAVO_PUMMEL, ...BRAVO_STAUNCH];
  } else if (matchup === "oscilio") {
    deck = deck.filter((id) => id !== BRAVO_CLASH_OF_HEADS);
    additions = [...BRAVO_ARCANE_POLARITY, ...BRAVO_OASIS, ...BRAVO_PUMMEL];
  } else {
    additions = [...BRAVO_RED_CHOKESLAM, ...BRAVO_PUMMEL];
  }
  deck.push(...additions);
  if (deck.length !== 40) {
    throw new Error(`Bravo matchup presentation has ${deck.length} cards, expected 40`);
  }

  const arcaneEquipment = matchup === "blaze" || matchup === "iyslander" ||
    matchup === "kano" || matchup === "oscilio" || matchup === "arcane";
  const briarEquipment = matchup === "briar";
  return {
    weaponIds: ["SLY002", "SBR004"],
    equipment: arcaneEquipment
      ? bravoArcaneEquipment()
      : briarEquipment
      ? { ...bravoPhysicalEquipment(), head: "SBR006" }
      : bravoPhysicalEquipment(),
    deck,
  };
}

/**
 * Present Yuki Lee Bender's Hala Masterclass pool using the article's public
 * matchup packages. The registered sixty is the proactive default; the
 * eleven-card sideboard completes the defensive Cindra, Arakni, Warrior, and
 * fatigue configurations described in the guide.
 * Source: https://fabtcg.com/articles/masterclass-hala/
 * Deck setup: https://fabrary.net/decks/01M0EVE7YR9FCMQQCE438QF3E8
 */
export function halaPresentationFor(
  opponent: BotPrepOpponent,
  cards: Readonly<Record<string, CardData>> = cardData,
): PresentedDeck {
  const registered = precon(HALA_MASTERCLASS_PRECON_ID);
  if (!registered || registered.format !== "cc") {
    throw new Error("Hala Masterclass precon is not registered");
  }
  const pool = registered.pool;
  const allCards = [...pool.deck, ...(pool.sideboard ?? [])];
  let core = allCards.filter((id) => !HALA_FLEX_IDS.has(id));
  if (core.length !== 52) {
    throw new Error(`Hala Masterclass core has ${core.length} cards, expected 52`);
  }

  const heroName = opponentHeroName(opponent, cards);
  const opponentHero = cards[opponent.heroId];
  const warrior = opponentHero?.classes?.some((value) => value.toLowerCase() === "warrior") === true;
  const arakniMarionette = heroName.includes("arakni, marionette");
  const cindra = heroName.includes("cindra");
  const oscilio = heroName.includes("oscilio");
  const fatigue = heroName.includes("jarl") || heroName.includes("betsy") ||
    heroName.includes("arakni, huntsman");

  let matchup: string[];
  if (arakniMarionette) {
    // The published package cuts one Point of Escalation to present sixty.
    const point = core.indexOf("MPW025");
    if (point >= 0) core = core.filter((_, index) => index !== point);
    matchup = [
      ...HALA_DEFENSIVE_PACKAGE,
      "PEN049", "PEN049", "PEN049",
    ];
  } else if (cindra) {
    matchup = [
      ...HALA_DEFENSIVE_PACKAGE,
      "MPW089", "MPW089",
    ];
  } else if (warrior) {
    matchup = [
      ...HALA_DEFENSIVE_PACKAGE,
      "MPW130", "MPW130", "MPW130",
      "PEN049", "PEN049", "PEN049",
    ];
  } else if (fatigue) {
    matchup = [
      ...HALA_ASSERTIVE_PACKAGE,
      ...HALA_DEFENSIVE_PACKAGE,
      "PEN049", "PEN049", "PEN049",
    ];
  } else if (oscilio) {
    matchup = [
      "MST192", "MST192",
      "MPW089", "MPW089",
      "MPW126", "MPW126",
      "MPW130", "MPW130",
    ];
  } else {
    matchup = [...HALA_ASSERTIVE_PACKAGE];
  }

  // Oscilio's hidden deck cannot inform preparation. Use the guide's arcane
  // equipment package against the publicly revealed Wizard hero.
  const aurora = heroName.includes("aurora");
  const vynnset = heroName.includes("vynnset");
  const equipment: Partial<Record<EquipmentSlot, string>> = {
    head: warrior && !heroName.includes("olympia")
      ? "HNT115"
      : oscilio || aurora || vynnset
      ? "ARC155"
      : "PEN310",
    chest: oscilio ? "ARC156" : "MPW010",
    arms: "AHA005",
    legs: oscilio ? "ARC158" : "MPW012",
  };
  return {
    weaponIds: ["MPW005"],
    equipment,
    deck: [...core, ...matchup],
  };
}

/** Ira's Armory Deck is an exact sixty with one fixed piece in each slot. */
export function iraPresentation(): PresentedDeck {
  const registered = precon(IRA_PRECON_ID);
  if (!registered || registered.format !== "cc") {
    throw new Error("Ira precon is not registered");
  }
  const [head, chest, arms, legs] = registered.pool.equipmentPool;
  if (!head || !chest || !arms || !legs || registered.pool.deck.length !== 60) {
    throw new Error("Ira precon does not have its expected fixed presentation");
  }
  return {
    weaponIds: [...registered.pool.weaponIds],
    equipment: { head, chest, arms, legs },
    deck: [...registered.pool.deck],
  };
}

/**
 * Present the complete 65-card Michael Hamilton Starvo list from TCGplayer's
 * Living Legend Library. This CC practice opponent lets players challenge the
 * best deck in FAB history and keeps the published main intact. The article
 * calls out Lightning Greaves for Illusionist, while arcane opponents get the
 * list's Lantern, Heart, and Greaves package; physical opponents face
 * Stalagmite and Tunic.
 * Source: https://www.tcgplayer.com/content/article/Living-Legend-Library-Bravo-Star-of-the-Show/20ef7f41-bec2-4042-bb76-3a4d723bcc90/
 */
export function starvoPresentationFor(
  opponent: BotPrepOpponent,
  cards: Readonly<Record<string, CardData>> = cardData,
): PresentedDeck {
  const registered = precon(STARVO_BOT_DECK_ID);
  if (!registered || registered.format !== "cc" || registered.botOnly !== true) {
    throw new Error("Starvo boss deck is not registered");
  }
  const opponentHero = cards[opponent.heroId];
  const classes = opponentHero?.classes?.map((value) => value.toLowerCase()) ?? [];
  const arcane = classes.includes("wizard") || classes.includes("runeblade");
  const illusionist = classes.includes("illusionist");
  const deck = [...registered.pool.deck, ...(registered.pool.sideboard ?? [])];
  if (deck.length !== 65) {
    throw new Error(`Starvo boss presentation has ${deck.length} cards, expected 65`);
  }
  return {
    weaponIds: ["ELE003", arcane ? "EVR155" : "EVR018"],
    equipment: {
      head: "ELE115",
      chest: arcane ? "ELE144" : "WTR150",
      arms: "ELE173",
      legs: arcane || illusionist ? "ROS071" : "TCC033",
    },
    deck,
  };
}

/** Adapt the old guide's aggro/slow split to the supplied current list.
 * Keep the supplied pool; do not restore cards from the old article list.
 * Sources: https://www.age.events/articles/i-dont-have-enough-arms-for-all-these-gold-foils-a-sage-kayo-deck-tech
 * https://fabrary.net/decks/01M31Z058ZJKSZREQANG1564PS
 */
export function kayoPresentationFor(
  opponent: BotPrepOpponent,
  cards: Readonly<Record<string, CardData>> = cardData,
): PresentedDeck {
  const registered = precon("bot-kayo-sage");
  if (!registered || registered.botOnly !== true || registered.format !== "silver-age") {
    throw new Error("Kayo bot deck is not registered");
  }
  const name = opponentHeroName(opponent, cards);
  const slow = /oldhim|dorinthea|enigma|nuu|terra|riptide/.test(name);
  const classes = cards[opponent.heroId]?.classes?.map((value) => value.toLowerCase()) ?? [];
  const wizard = classes.includes("wizard") || classes.includes("runeblade") ||
    /kano|blaze|iyslander/.test(name);
  const dominate = /bravo|azalea|valda/.test(name);
  const omit = slow
    ? new Set(["clash of agility|1", "clash of might|1", "bear hug|1"])
    : new Set(["agile windup|2", "buckwild|2", "mighty windup|3"]);
  const deck = registered.pool.deck.filter((id) => {
    const data = cards[id]!;
    return !omit.has(`${data.name.toLowerCase()}|${data.pitch ?? 0}`);
  });
  if (deck.length !== 40) throw new Error(`Kayo presentation has ${deck.length} cards, expected 40`);
  const equipmentId = (equipmentName: string): string => {
    const id = registered.pool.equipmentPool.find((candidate) => cards[candidate]?.name === equipmentName);
    if (!id) throw new Error(`Kayo equipment missing: ${equipmentName}`);
    return id;
  };
  return {
    weaponIds: [...registered.pool.weaponIds],
    equipment: {
      head: equipmentId(wizard ? "Nullrune Hood" : "Knucklehead"),
      chest: equipmentId("Predatory Plating"),
      arms: equipmentId(wizard
        ? name.includes("iyslander") ? "Nullrune Gloves" : "Skera Strapping"
        : "Blade Beckoner Gauntlets"),
      legs: equipmentId(dominate ? "Unflinching Foothold" : "Flat Trackers"),
    },
    deck,
  };
}

// ── Ira, Crimson Haze (Silver Age) ───────────────────────────────────────

export type IraSageMatchup = "arcane" | "dominate" | "aggro" | "slow" | "default";

const IRA_SAGE_FLEX: Readonly<Record<IraSageMatchup, string>> = {
  arcane: "SBW023", // Arcane Polarity
  dominate: "HVY219", // Reinforce the Line
  aggro: "SIY017", // On the Horizon
  slow: "AKO009", // Humble
  default: "SUP221", // Bluster Buff
};
const IRA_SAGE_FLEX_IDS = new Set(Object.values(IRA_SAGE_FLEX));

/** Opponent groups shared with the Kayo and Bravo Silver Age plans. */
export function iraSageMatchupForHeroName(name: string, classes: readonly string[] = []): IraSageMatchup {
  if (classes.includes("wizard") || classes.includes("runeblade") ||
    /kano|blaze|iyslander|oscilio|briar|viserai|aurora/.test(name)) return "arcane";
  if (/bravo|azalea|valda/.test(name)) return "dominate";
  if (/oldhim|dorinthea|enigma|nuu|terra|riptide|dromai/.test(name)) return "slow";
  if (/\b(?:kayo|rhinar|katsu|fai|ira|cindra|dash|boltyn|fang|kassai|levia)\b/.test(name)) return "aggro";
  return "default";
}

/**
 * Tatsuya Okanishi's Kyoto Sunday Showdown list. The source publishes no
 * guide, so the forty is the 38-card core plus one flex pair per matchup:
 * Arcane Polarity into arcane, Reinforce the Line into dominate, On the
 * Horizon into aggro, Humble into slow heroes and Bluster Buff otherwise.
 * Source: https://fabrary.net/decks/01M57QBBDFVVG0QW20JFCAEDDQ
 */
export function iraSagePresentationFor(
  opponent: BotPrepOpponent,
  cards: Readonly<Record<string, CardData>> = cardData,
): PresentedDeck {
  const registered = precon(IRA_SAGE_BOT_DECK_ID);
  if (!registered || registered.format !== "silver-age" || registered.botOnly !== true) {
    throw new Error("SAGE Ira bot deck is not registered");
  }
  const classes = cards[opponent.heroId]?.classes?.map((value) => value.toLowerCase()) ?? [];
  const matchup = iraSageMatchupForHeroName(opponentHeroName(opponent, cards), classes);
  const flex = IRA_SAGE_FLEX[matchup];
  const deck = registered.pool.deck.filter((id) => id === flex || !IRA_SAGE_FLEX_IDS.has(id));
  if (deck.length !== 40) throw new Error(`SAGE Ira presentation has ${deck.length} cards, expected 40`);
  const arcane = matchup === "arcane";
  return {
    weaponIds: [...registered.pool.weaponIds],
    equipment: {
      head: arcane ? "SFA005" : "SLY005",
      chest: arcane ? "SFA007" : "SFA006",
      arms: "SFA008",
      legs: "SFA009",
    },
    deck,
  };
}

// ── Dorinthea (Silver Age) ───────────────────────────────────────────────

export type DorintheaSageMatchup =
  | "wizard"
  | "runeblade"
  | "briar"
  | "aggro"
  | "value"
  | "guardian"
  | "fatigue"
  | "default";

const DORINTHEA_SAGE_BOT_DECK_ID = "bot-dorinthea-sage";
const DORINTHEA_POLARITY = ["SBW023", "SBW023"]; // Arcane Polarity
const DORINTHEA_OASIS = ["SLY019", "SLY019"]; // Oasis Respite
const DORINTHEA_HORIZON = ["SIY017", "SIY017"]; // On the Horizon
const DORINTHEA_TEST = ["SEN019", "SEN019"]; // Test of Strength
const DORINTHEA_FATIGUE_ATTACKS = ["SEA198", "WTR190"]; // Crash Down the Gates, Raging Onslaught
const DORINTHEA_FLEX = [
  ...DORINTHEA_POLARITY, ...DORINTHEA_OASIS, ...DORINTHEA_HORIZON, ...DORINTHEA_TEST, ...DORINTHEA_FATIGUE_ATTACKS,
];

/** The four flex cards each matchup adds to the 36-card Axe core. */
const DORINTHEA_SAGE_PACKAGE: Readonly<Record<DorintheaSageMatchup, readonly string[]>> = {
  wizard: [...DORINTHEA_POLARITY, ...DORINTHEA_OASIS],
  runeblade: [...DORINTHEA_POLARITY, ...DORINTHEA_OASIS],
  briar: [...DORINTHEA_POLARITY, ...DORINTHEA_HORIZON],
  aggro: [...DORINTHEA_HORIZON, ...DORINTHEA_TEST],
  value: [...DORINTHEA_HORIZON, ...DORINTHEA_OASIS],
  guardian: [...DORINTHEA_HORIZON, ...DORINTHEA_OASIS],
  fatigue: [...DORINTHEA_OASIS, ...DORINTHEA_FATIGUE_ATTACKS],
  default: [...DORINTHEA_HORIZON, ...DORINTHEA_TEST],
};

export function dorintheaSageMatchupForHeroName(
  name: string,
  classes: readonly string[] = [],
): DorintheaSageMatchup {
  if (classes.includes("wizard") || /kano|blaze|iyslander|oscilio|verdance/.test(name)) return "wizard";
  if (name.includes("briar")) return "briar";
  if (classes.includes("runeblade") || /viserai|aurora|florian|chane|vynnset/.test(name)) return "runeblade";
  if (/dorinthea|riptide/.test(name)) return "fatigue";
  if (classes.includes("guardian") || /oldhim|bravo|jarl|terra|victor|betsy|valda/.test(name)) return "guardian";
  if (/\b(?:rhinar|katsu|fai|ira|cindra|dash|boltyn|fang|levia)\b/.test(name)) return "aggro";
  if (classes.includes("warrior") || /azalea|kassai|hala|olympia/.test(name)) return "value";
  return "default";
}

/** Present the matchup's forty: Nullrune against arcane damage, and Refraction
 * Bolters against Guardians, fatigue, and aggro decks when on the draw. */
export function dorintheaSagePresentationFor(
  opponent: BotPrepOpponent,
  botTurnOrder: "first" | "second" = "first",
  cards: Readonly<Record<string, CardData>> = cardData,
): PresentedDeck {
  const registered = precon(DORINTHEA_SAGE_BOT_DECK_ID);
  if (!registered || registered.format !== "silver-age" || registered.botOnly !== true) {
    throw new Error("SAGE Dorinthea bot deck is not registered");
  }
  const classes = cards[opponent.heroId]?.classes?.map((value) => value.toLowerCase()) ?? [];
  const matchup = dorintheaSageMatchupForHeroName(opponentHeroName(opponent, cards), classes);
  const deck = [...registered.pool.deck];
  for (const id of DORINTHEA_FLEX) removeCopies(deck, id, 1);
  deck.push(...DORINTHEA_SAGE_PACKAGE[matchup]);
  if (deck.length !== 40) throw new Error(`SAGE Dorinthea presentation has ${deck.length} cards, expected 40`);
  const wizard = matchup === "wizard";
  const barrier = wizard || matchup === "runeblade" || matchup === "briar";
  const racing = (matchup === "briar" || matchup === "aggro") && botTurnOrder === "second";
  const bolters = matchup === "fatigue" || matchup === "guardian" || racing;
  return {
    weaponIds: [...registered.pool.weaponIds],
    equipment: {
      head: barrier ? "SLY006" : "SBL004", // Nullrune Hood / Helm of Unity
      chest: wizard ? "SLY008" : "PEN045", // Nullrune Robe / Plating of Unity
      arms: wizard ? "SGB006" : "SBL007", // Nullrune Gloves / Gauntlets of Unity
      legs: bolters ? "MPW020" : "PEN047", // Refraction Bolters / Pillar of Unity
    },
    deck,
  };
}

// ── Ser Boltyn, Breaker of Dawn ──────────────────────────────────────────

const BOLTYN_EDICT = "SBL020";
const BOLTYN_STEELHAND = "ASB014";
const BOLTYN_TENACITY = "ANQ015";
const BOLTYN_SAVING_GRACE = "ASB025";
const BOLTYN_SINK_BELOW = "ASB016";
const BOLTYN_SOUL_SHIELD = "MON063";
const BOLTYN_ENERGY_POTION = "MPW146";

/** The registered sixty carries the guide's default seven on top of the
 * fifty-three card source main deck; every matchup rebuilds from that core. */
const BOLTYN_DEFAULT_PACKAGE: readonly [cardId: string, count: number][] = [
  [BOLTYN_EDICT, 2], [BOLTYN_STEELHAND, 2], [BOLTYN_TENACITY, 1], [BOLTYN_SAVING_GRACE, 2],
];
const BOLTYN_CORE_SIZE = 53;

const BOLTYN_AGGRESSIVE_PACKAGE = [
  BOLTYN_EDICT, BOLTYN_EDICT, BOLTYN_STEELHAND, BOLTYN_STEELHAND,
  BOLTYN_ENERGY_POTION, BOLTYN_ENERGY_POTION, BOLTYN_TENACITY,
];
const BOLTYN_DEFENSIVE_PACKAGE = [
  BOLTYN_SAVING_GRACE, BOLTYN_SAVING_GRACE, BOLTYN_SAVING_GRACE,
  BOLTYN_SINK_BELOW, BOLTYN_SINK_BELOW, BOLTYN_SINK_BELOW, BOLTYN_EDICT,
];
const BOLTYN_SAVING_GRACES = [BOLTYN_SAVING_GRACE, BOLTYN_SAVING_GRACE, BOLTYN_SAVING_GRACE];
const BOLTYN_SOUL_SHIELDS = [BOLTYN_SOUL_SHIELD, BOLTYN_SOUL_SHIELD];
const BOLTYN_SWORD_PACKAGE = [BOLTYN_EDICT, BOLTYN_EDICT, BOLTYN_STEELHAND, BOLTYN_STEELHAND];

const BOLTYN_HEAD = { helm: "ASB003", circlet: "IAR223", kabuto: "HNT115", warband: "EVO247" } as const;
const BOLTYN_CHEST = { soulbond: "DTD047", tunic: "PEN311" } as const;
const BOLTYN_ARMS = { ironsong: "DTD207", solforge: "PEN179" } as const;
const BOLTYN_LEGS = { warpath: "ASB006", snapdragon: "BOL008" } as const;

export type BoltynMatchup =
  | "marionette"
  | "hyper-aggro"
  | "dash"
  | "aggressive-defender"
  | "levia"
  | "marlynn"
  | "aurora"
  | "viserai"
  | "vynnset"
  | "wizard"
  | "victor"
  | "jarl"
  | "valda"
  | "fatigue"
  | "dorinthea"
  | "warrior"
  | "fang"
  | "olympia"
  | "gravy"
  | "zyggy"
  | "default";

/** Guide matchup chapters keyed by the revealed hero, falling back to class. */
export function boltynMatchupForHeroName(name: string, classes: readonly string[] = []): BoltynMatchup {
  if (name.includes("arakni, marionette")) return "marionette";
  if (name.includes("dash")) return "dash";
  if (name.includes("cindra") || name.includes("fai")) return "hyper-aggro";
  if (name.includes("levia")) return "levia";
  if (name.includes("marlynn")) return "marlynn";
  if (name.includes("aurora")) return "aurora";
  if (name.includes("viserai")) return "viserai";
  if (name.includes("vynnset")) return "vynnset";
  if (name.includes("victor")) return "victor";
  if (name.includes("jarl")) return "jarl";
  if (name.includes("valda")) return "valda";
  if (name.includes("arakni, huntsman") || name.includes("teklovossen") || name.includes("pleiades")) return "fatigue";
  if (name.includes("dorinthea")) return "dorinthea";
  if (name.includes("fang")) return "fang";
  if (name.includes("olympia")) return "olympia";
  if (name.includes("gravy bones")) return "gravy";
  if (name.includes("zyggy")) return "zyggy";
  if (["ira", "puffin", "rhinar", "lyath"].some((hero) => name.includes(hero))) return "aggressive-defender";
  if (name.includes("hala") || name.includes("kassai") || classes.includes("warrior")) return "warrior";
  if (name.includes("oscilio") || classes.includes("wizard")) return "wizard";
  return "default";
}

function boltynMatchupFor(
  opponent: BotPrepOpponent,
  cards: Readonly<Record<string, CardData>>,
): BoltynMatchup {
  const classes = cards[opponent.heroId]?.classes?.map((value) => value.toLowerCase()) ?? [];
  return boltynMatchupForHeroName(opponentHeroName(opponent, cards), classes);
}

/** The guide's turn-order preference; bot rooms let the human pick. */
export function boltynPreferredTurnOrderFor(
  opponent: BotPrepOpponent,
  cards: Readonly<Record<string, CardData>> = cardData,
): "first" | "second" {
  const matchup = boltynMatchupFor(opponent, cards);
  return matchup === "marionette" || matchup === "dorinthea" ? "second" : "first";
}

/** Present the Raydn Boltyn list by guide matchup: stance, flex package and deck size. */
export function boltynPresentationFor(
  opponent: BotPrepOpponent,
  cards: Readonly<Record<string, CardData>> = cardData,
): PresentedDeck {
  const registered = precon(BOLTYN_BOT_DECK_ID);
  if (!registered || registered.format !== "cc" || registered.botOnly !== true) {
    throw new Error("Boltyn bot deck is not registered");
  }
  const deck = [...registered.pool.deck];
  for (const [cardId, count] of BOLTYN_DEFAULT_PACKAGE) removeCopies(deck, cardId, count);
  if (deck.length !== BOLTYN_CORE_SIZE) {
    throw new Error(`Boltyn core has ${deck.length} cards, expected ${BOLTYN_CORE_SIZE}`);
  }
  const matchup = boltynMatchupFor(opponent, cards);

  const defender: Partial<Record<EquipmentSlot, string>> = {
    head: BOLTYN_HEAD.helm, chest: BOLTYN_CHEST.soulbond, arms: BOLTYN_ARMS.ironsong, legs: BOLTYN_LEGS.warpath,
  };
  const aggressor: Partial<Record<EquipmentSlot, string>> = {
    head: BOLTYN_HEAD.warband, chest: BOLTYN_CHEST.tunic, arms: BOLTYN_ARMS.ironsong, legs: BOLTYN_LEGS.warpath,
  };
  let equipment: Partial<Record<EquipmentSlot, string>>;
  let flex: readonly string[];
  switch (matchup) {
    case "marionette":
    case "hyper-aggro":
    case "dash":
      equipment = defender;
      flex = BOLTYN_DEFENSIVE_PACKAGE;
      break;
    case "aggressive-defender":
      equipment = defender;
      flex = [...BOLTYN_SAVING_GRACES, ...BOLTYN_SWORD_PACKAGE];
      break;
    case "levia":
      equipment = defender;
      flex = [...BOLTYN_SAVING_GRACES, ...BOLTYN_SOUL_SHIELDS, BOLTYN_SINK_BELOW, BOLTYN_SINK_BELOW];
      break;
    case "marlynn":
      equipment = defender;
      flex = [...BOLTYN_SAVING_GRACES, BOLTYN_SINK_BELOW, BOLTYN_SINK_BELOW, BOLTYN_SINK_BELOW, BOLTYN_STEELHAND];
      break;
    case "aurora":
      equipment = { ...defender, arms: BOLTYN_ARMS.solforge };
      flex = BOLTYN_DEFENSIVE_PACKAGE;
      break;
    case "viserai":
      equipment = { ...defender, head: BOLTYN_HEAD.circlet, arms: BOLTYN_ARMS.solforge };
      flex = BOLTYN_DEFENSIVE_PACKAGE;
      break;
    case "vynnset":
      equipment = { ...aggressor, head: BOLTYN_HEAD.circlet, arms: BOLTYN_ARMS.solforge };
      flex = [...BOLTYN_AGGRESSIVE_PACKAGE, ...BOLTYN_SAVING_GRACES];
      break;
    case "wizard":
      equipment = { ...aggressor, arms: BOLTYN_ARMS.solforge, legs: BOLTYN_LEGS.snapdragon };
      flex = BOLTYN_AGGRESSIVE_PACKAGE;
      break;
    case "victor":
      equipment = aggressor;
      flex = [...BOLTYN_AGGRESSIVE_PACKAGE, ...BOLTYN_SOUL_SHIELDS];
      break;
    case "jarl":
      equipment = aggressor;
      flex = [...BOLTYN_AGGRESSIVE_PACKAGE, ...BOLTYN_SOUL_SHIELDS, BOLTYN_SINK_BELOW];
      break;
    case "valda":
      equipment = { ...aggressor, chest: BOLTYN_CHEST.soulbond };
      flex = [...BOLTYN_SWORD_PACKAGE, ...BOLTYN_SAVING_GRACES, ...BOLTYN_SOUL_SHIELDS, BOLTYN_SINK_BELOW];
      break;
    case "fatigue":
    case "zyggy":
      equipment = { ...aggressor, legs: BOLTYN_LEGS.snapdragon };
      flex = BOLTYN_AGGRESSIVE_PACKAGE;
      break;
    case "dorinthea":
      equipment = { ...aggressor, head: BOLTYN_HEAD.kabuto };
      flex = [
        ...BOLTYN_SAVING_GRACES, BOLTYN_SINK_BELOW, BOLTYN_SINK_BELOW, BOLTYN_SINK_BELOW, ...BOLTYN_SWORD_PACKAGE,
      ];
      break;
    case "warrior":
      equipment = { ...aggressor, head: BOLTYN_HEAD.kabuto };
      flex = [...BOLTYN_SAVING_GRACES, ...BOLTYN_SWORD_PACKAGE, BOLTYN_TENACITY, BOLTYN_SINK_BELOW, BOLTYN_SINK_BELOW];
      break;
    case "fang":
      equipment = { ...aggressor, head: BOLTYN_HEAD.kabuto, arms: BOLTYN_ARMS.solforge };
      flex = BOLTYN_AGGRESSIVE_PACKAGE;
      break;
    case "olympia":
      equipment = aggressor;
      flex = [...BOLTYN_AGGRESSIVE_PACKAGE, ...BOLTYN_SAVING_GRACES];
      break;
    case "gravy":
      equipment = aggressor;
      flex = BOLTYN_AGGRESSIVE_PACKAGE;
      break;
    default:
      equipment = aggressor;
      flex = BOLTYN_DEFAULT_PACKAGE.flatMap(([cardId, count]) => Array<string>(count).fill(cardId));
      break;
  }
  deck.push(...flex);
  if (deck.length < 60 || deck.length > 65) {
    throw new Error(`Boltyn matchup presentation has ${deck.length} cards`);
  }
  return { weaponIds: ["ASB002"], equipment, deck };
}

// ── Aurora, Legacy of Tempest ───────────────────────────────────────────

const AURORA_BEATDOWN_PACKAGE = [
  "AST010", "AST010", "AST010", // Flittering Charge
  "LGS347", "LGS347", "LGS347", // Electrostatic Discharge
  "FAB262", "FAB262", "FAB262", // Lightning Press
];
const AURORA_DEFENSIVE_PACKAGE = [
  "ELE227", "ELE227", "ELE227", // Sigil of Suffering
  "ANQ034", "ANQ034", "ANQ034", // Sink Below
  "OMN068", "OMN068", // Rush of Power
  "ANQ030", // Scar for a Scar
];
const AURORA_CORE_SIZE = 51;

function auroraMatchupFor(
  opponent: BotPrepOpponent,
  cards: Readonly<Record<string, CardData>>,
): AuroraMatchup {
  const classes = cards[opponent.heroId]?.classes?.map((value) => value.toLowerCase()) ?? [];
  return auroraMatchupForHeroName(opponentHeroName(opponent, cards), classes);
}

/** Present the Aurora list in the guide's beatdown or defensive stance. */
export function auroraPresentationFor(
  opponent: BotPrepOpponent,
  cards: Readonly<Record<string, CardData>> = cardData,
): PresentedDeck {
  const registered = precon(AURORA_BOT_DECK_ID);
  if (!registered || registered.format !== "cc" || registered.botOnly !== true) {
    throw new Error("Aurora bot deck is not registered");
  }
  const deck = [...registered.pool.deck];
  for (const cardId of AURORA_BEATDOWN_PACKAGE) removeCopies(deck, cardId, 1);
  if (deck.length !== AURORA_CORE_SIZE) {
    throw new Error(`Aurora core has ${deck.length} cards, expected ${AURORA_CORE_SIZE}`);
  }
  const matchup = auroraMatchupFor(opponent, cards);
  deck.push(...(matchup.stance === "defensive" ? AURORA_DEFENSIVE_PACKAGE : AURORA_BEATDOWN_PACKAGE));
  return {
    weaponIds: [...registered.pool.weaponIds],
    equipment: {
      head: "PEN310", // Crown of Providence
      chest: matchup.arcane ? "DTD211" : "MON230", // Dyadic Carapace / Aether Ironweave
      arms: matchup.arcane ? "EVR103" : "ARC078", // Vexing Quillhand / Grasp of the Arknight
      legs: "WTR154", // Snapdragon Scalers
    },
    deck,
  };
}

// ── Fang, Dracai of Blades ──────────────────────────────────────────────

const FANG_FLEX = {
  sinkBelow: "ANQ034",
  smokeOut: "HNT162",
  fireAndBrimstone: "HNT105",
  imperialIntent: "HNT109",
  blazeHeadlong: "SFA011",
  swornVengeance: "HNT140",
  fateForeseen: "ARC200",
  parchedTerrain: "SUP260",
} as const;

const FANG_HEAD: Readonly<Record<FangHead, string>> = {
  crown: "PEN310", // Crown of Providence
  kabuto: "HNT115", // Kabuto of Imperial Authority
  balance: "PEN309", // Balance of Justice
  skullcap: "EVR154", // Arcanite Skullcap
};

/** Present the Fang list by the guide's matchup configurations. */
export function fangPresentationFor(
  opponent: BotPrepOpponent,
  cards: Readonly<Record<string, CardData>> = cardData,
): PresentedDeck {
  const registered = precon(FANG_BOT_DECK_ID);
  if (!registered || registered.format !== "cc" || registered.botOnly !== true) {
    throw new Error("Fang bot deck is not registered");
  }
  const classes = cards[opponent.heroId]?.classes?.map((value) => value.toLowerCase()) ?? [];
  const matchup = fangMatchupForHeroName(opponentHeroName(opponent, cards), classes);
  const deck = [...registered.pool.deck];
  const swap = (out: readonly (readonly [string, number])[], into: readonly (readonly [string, number])[]) => {
    for (const [cardId, count] of out) removeCopies(deck, cardId, count);
    for (const [cardId, count] of into) deck.push(...Array<string>(count).fill(cardId));
  };
  if (matchup.stance === "aggro") {
    swap([[FANG_FLEX.sinkBelow, 3], [FANG_FLEX.smokeOut, 3]], [[FANG_FLEX.blazeHeadlong, 3], [FANG_FLEX.swornVengeance, 3]]);
  } else if (matchup.stance === "defensive") {
    swap([[FANG_FLEX.fireAndBrimstone, 1], [FANG_FLEX.imperialIntent, 2]], [[FANG_FLEX.fateForeseen, 3]]);
  }
  if (matchup.parched) {
    // Against arcane racers Parched replaces Imperial Intent; otherwise the deck grows to 62.
    if (matchup.head === "skullcap" && deck.includes(FANG_FLEX.imperialIntent)) {
      removeCopies(deck, FANG_FLEX.imperialIntent, 2);
    }
    deck.push(FANG_FLEX.parchedTerrain, FANG_FLEX.parchedTerrain);
  }
  return {
    weaponIds: [...registered.pool.weaponIds],
    equipment: {
      head: FANG_HEAD[matchup.head],
      chest: "MPW010", // Grains of Bloodspill
      arms: "MPW011", // Braveforge Bracers
      legs: "MPW012", // Valiant Dynamo
    },
    deck,
  };
}

// ── Gravy Bones, Shipwrecked Looter ─────────────────────────────────────

const GRAVY_BOT_DECK_ID = "bot-gravy-bones";

/** One main deck for every matchup; arcane heroes get the Arcane Barrier pieces. */
export function gravyPresentationFor(
  opponent: BotPrepOpponent,
  cards: Readonly<Record<string, CardData>> = cardData,
): PresentedDeck {
  const registered = precon(GRAVY_BOT_DECK_ID);
  if (!registered || registered.format !== "cc" || registered.botOnly !== true) {
    throw new Error("Gravy bot deck is not registered");
  }
  const classes = cards[opponent.heroId]?.classes?.map((value) => value.toLowerCase()) ?? [];
  const arcane = classes.includes("wizard") || classes.includes("runeblade");
  return {
    weaponIds: [...registered.pool.weaponIds],
    equipment: {
      head: arcane ? "ARC155" : "ANQ005", // Nullrune Hood : Crown of Providence
      chest: "SEA080", // Dead Threads
      arms: "SEA125", // Gold-Baited Hook
      legs: arcane ? "SGB009" : "ARC154", // Scuttle Toes : Mage Master Boots
    },
    deck: [...registered.pool.deck],
  };
}
