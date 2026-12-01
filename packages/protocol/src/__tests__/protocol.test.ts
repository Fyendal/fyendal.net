import { describe, expect, it } from "vitest";
import {
  decodeReplayPendingAchievements,
  ACTIVE_ACHIEVEMENT_IDS,
  decodeAccountExportResponse,
  decodeAccountCosmeticsResponse,
  decodeAccountEmailResponse,
  decodeAchievementsResponse,
  decodeBotTaskEnvelope,
  decodeBugReportNotificationsResponse,
  decodeBugReportResponse,
  decodePlayerReportResponse,
  decodeApiError,
  decodeClientMessage,
  decodeManualEdit,
  decodeDeckDetailResponse,
  decodeDeckInvalidResponse,
  decodeDeckArtRequest,
  decodeDeckResponse,
  decodeDecksResponse,
  decodeFabraryDeckPreviewResponse,
  decodeGameView,
  decodeGameLogViewEntry,
  decodeGameMessage,
  decodeGameClockSummary,
  decodeLoginResponse,
  decodeRoomClock,
  decodeOkResponse,
  decodeReplayFile,
  decodeReplayNoteInput,
  decodeReplayNotesResponse,
  decodeReplayResponse,
  decodeMatchRecordsResponse,
  decodeMatchesResponse,
  decodeReplaysResponse,
  decodeReplayShareInput,
  decodeReplayShareResponse,
  decodeSharedReplayDenialResponse,
  decodeSharedReplayResponse,
  decodeServerMessage,
  decodeStatsResponse,
  playmatRef,
} from "../index.js";

describe("Fabrary deck previews", () => {
  it("decodes bounded public metadata, including a missing hero", () => {
    const value = { ok: true, deck: { name: "Public deck", heroName: "Rhinar" } };
    expect(decodeFabraryDeckPreviewResponse(value)).toEqual(value);
    expect(decodeFabraryDeckPreviewResponse({ ok: true, deck: { name: "Public deck", heroName: null } }))
      .not.toBeNull();
  });

  it("rejects extra keys and malformed or unbounded metadata", () => {
    for (const value of [null, { ok: false }, { ok: true, deck: { name: "Deck" } },
      { ok: true, deck: { name: "", heroName: null } },
      { ok: true, deck: { name: "x".repeat(257), heroName: null } },
      { ok: true, deck: { name: "Deck", heroName: 1 } },
      { ok: true, deck: { name: "Deck", heroName: "x".repeat(257) } },
      { ok: true, deck: { name: "Deck", heroName: "Rhinar", userId: 1 } },
      { ok: true, deck: { name: "Deck", heroName: "Rhinar" }, extra: true }]) {
      expect(decodeFabraryDeckPreviewResponse(value)).toBeNull();
    }
  });
});

describe("semantic game messages", () => {
  it("accepts bounded primitive and typed reference values", () => {
    expect(decodeGameMessage({
      id: "engine.decision.crank",
      values: {
        card: { kind: "card", cardId: "SEA123" },
        player: { kind: "player", seat: 1 },
        term: { kind: "term", id: "action-point" },
        count: 1,
        optional: true,
        detail: "steam",
      },
    })).not.toBeNull();
  });

  it("rejects malformed, nested, oversized, and non-exact messages", () => {
    expect(decodeGameMessage({ id: "Crank" })).toBeNull();
    expect(decodeGameMessage({ id: "engine.crank", extra: true })).toBeNull();
    expect(decodeGameMessage({ id: "engine.crank", values: { nested: { value: 1 } } })).toBeNull();
    expect(decodeGameMessage({ id: "engine.crank", values: { count: 1.5 } })).toBeNull();
    expect(decodeGameMessage({
      id: "engine.crank",
      values: Object.fromEntries(Array.from({ length: 17 }, (_, index) => [`value${index}`, index])),
    })).toBeNull();
    expect(decodeGameMessage({
      id: "engine.crank",
      values: { card: { kind: "card", cardId: "SEA123", name: "hidden" } },
    })).toBeNull();
  });

  it.each([
    "engine.decision.priority.base",
    "engine.decision.priority.card",
    "engine.decision.priority.ability",
    "engine.decision.priority.ability.hidden",
    "engine.decision.priority.ability.triggered",
    "engine.decision.priority.trigger",
    "engine.decision.priority.trigger.hidden",
    "engine.decision.priority.trigger.generic",
    "engine.decision.priority.attacking",
    "engine.decision.reaction.attack",
    "engine.decision.reaction.attack.card",
    "engine.decision.reaction.defense",
    "engine.decision.reaction.defense.card",
    "engine.decision.defend",
    "engine.decision.arsenal",
    "engine.decision.triggers.order",
    "engine.decision.payment",
    "engine.decision.deckbottom.first",
    "engine.decision.deckbottom.next",
    "engine.decision.activation.discard",
    "engine.decision.attack.target",
    "engine.decision.token.playerorder",
    "engine.decision.token.next",
    "engine.decision.wager.next",
    "card.common.arcane.damage.target",
    "card.sea.target.card",
    "card.sea.treasure.counter.add",
    "card.sea.treasure.counter.remove",
  ])("accepts the projected decision message id %s", (id) => {
    expect(decodeGameMessage({ id })).toEqual({ id });
  });
});

describe("semantic game log entries", () => {
  const structured = {
    fallback: "Hero 0 plays Test Card",
    sequence: 1,
    message: {
      id: "engine.log.card.played",
      values: {
        player: { kind: "player", seat: 0 },
        card: { kind: "card", cardId: "WTR001" },
      },
    },
    event: {
      kind: "card-moved",
      cardId: "WTR001",
      ownerSeat: 0,
      from: "hand",
      to: "stack",
    },
  } as const;

  it("accepts exact bounded messages and event metadata", () => {
    expect(decodeGameLogViewEntry(structured)).toEqual(structured);
    expect(decodeGameView({
      ...gameView(),
      log: [structured.fallback],
      logEntries: [structured],
    })).not.toBeNull();
  });

  it("rejects misaligned fallbacks and malformed event metadata", () => {
    expect(decodeGameView({
      ...gameView(),
      log: ["different fallback"],
      logEntries: [structured],
    })).toBeNull();
    expect(decodeGameLogViewEntry({
      ...structured,
      event: { ...structured.event, ownerSeat: 2 },
    })).toBeNull();
    expect(decodeGameLogViewEntry({
      fallback: structured.fallback,
      event: structured.event,
    })).toBeNull();
    expect(decodeGameLogViewEntry({ ...structured, sequence: 0 })).toBeNull();
    expect(decodeGameLogViewEntry({ ...structured, extra: true })).toBeNull();
    expect(decodeGameView({
      ...gameView(),
      log: [structured.fallback, structured.fallback],
      logEntries: [structured, structured],
    })).toBeNull();
  });

  it("decodes revealed secret numbers with bounded seats and values", () => {
    const numbers = {
      ...structured,
      event: {
        kind: "numbers-revealed",
        sourceCardId: "HNT255",
        choices: [{ seat: 0, number: 5 }, { seat: 1, number: 2 }],
      },
    } as const;
    expect(decodeGameLogViewEntry(numbers)).toEqual(numbers);
    expect(decodeGameLogViewEntry({ ...numbers, event: { ...numbers.event, choices: [] } })).toBeNull();
    expect(decodeGameLogViewEntry({
      ...numbers,
      event: { ...numbers.event, choices: [{ seat: 2, number: 1 }] },
    })).toBeNull();
    expect(decodeGameLogViewEntry({
      ...numbers,
      event: { ...numbers.event, choices: [{ seat: 0, number: -1 }] },
    })).toBeNull();
    expect(decodeGameLogViewEntry({
      ...numbers,
      event: { ...numbers.event, choices: [{ seat: 0, number: 1, hidden: true }] },
    })).toBeNull();
  });
});

const player = (seat: 0 | 1) => ({
  seat,
  heroCardId: `HERO${seat}`,
  heroInstanceId: seat,
  heroName: `Hero ${seat}`,
  heroAttackAbilityIndexes: [0],
  heroTapAbilityIndexes: [0],
  life: 20,
  actionPoints: 1,
  resources: 0,
  hand: [],
  handCount: 0,
  deckCount: 40,
  arsenal: [],
  arsenalCount: 0,
  pitch: [],
  pitchCount: 0,
  graveyard: [],
  banish: [],
  soul: [],
  equipment: {},
  weapons: [],
  board: [],
});

const card = {
  instanceId: 1,
  cardId: "WTR001",
  name: "Bravo, Showstopper",
  owner: 0,
  pitchCount: 2,
  subcards: [{ instanceId: 2, cardId: "UPR043", owner: 0 }],
  grantedNames: ["Surging Strike"],
  attack: 4,
  defense: 3,
  faceDown: false,
  tapped: true,
  defCounters: 1,
  counters: { lesson: 2 },
  grantedColor: 4,
  playableFromSourceCardId: "HERO0",
  usedAbilityIndexes: [0, 2],
  remainingAbilityActivations: [1, 0],
  activatedAbilityLabels: ["Attack", "Reload"],
  turnTriggers: [{
    event: "end-of-turn",
    label: "Recover",
    labelMessage: { id: "test.recover" },
    optional: true,
    choices: [{
      hook: "trigger-choice",
      options: [{ value: "yes", message: { id: "common.option.yes" } }, { value: "no", message: { id: "common.option.no" } }],
    }],
  }],
  attackAbilityIndexes: [0],
  tapAbilityIndexes: [0],
  life: 1,
  hidden: false,
};

const gameView = () => ({
  gameId: "game",
  turn: 1,
  phase: "action",
  activePlayer: 0,
  priorityPlayer: 1,
  turnFacts: {
    players: [0, 1].map(() => ({
      attacks: 0,
      weaponAttacks: 0,
      banishedSixPlusThisTurn: false,
      playedSubtypes: [],
      usedOncePerTurnEffectSourceIds: [],
      dealtDamage: false,
      physicalDamageDealt: false,
      arcaneDamageDealt: false,
      damageTaken: false,
      physicalDamageTaken: false,
      arcaneDamageTaken: false,
    })),
  },
  players: [{
    ...player(0),
    hand: [card],
    handCount: 1,
    deck: [card],
    visibleDeckTop: card,
    heroDefCounters: 1,
    heroSubcards: [card],
    heroAbilityLabels: ["Attack", "Transform"],
  }, player(1)],
  chain: [{
    attackingCard: card,
    defendingCards: [card],
    attackValue: 4,
    defenseValue: 3,
    attackModifiers: [{ sourceCardId: "WTR001", amount: 2 }],
    defenseModifiers: [{ sourceCardId: "UPR043", amount: -1 }],
    onHitEffects: [{
      sourceCardId: "WTR001",
      text: "When this hits, draw a card.",
      impact: { drawCards: 1, grantsTempo: true },
    }],
    damageToPrevent: 1,
    preventionModifiers: [{ sourceCardId: "UPR043", amount: 1 }],
    damage: 1,
    resolved: false,
    onStack: true,
    hit: false,
    goAgain: true,
    wagered: true,
    wagerRewards: ["Winner creates Gold"],
    dominate: false,
    overpower: true,
    veil: true,
    maxNonBlockDefenders: 2,
    defenseReactionsBlockedFromHand: true,
    defenseReactionsBlockedFromArsenal: true,
    reactions: [card],
    targetAllyName: "Ally",
    targetAlly: card,
    additionalTargets: [{
      ally: card,
      damage: 5,
      damageToPrevent: 1,
      preventionModifiers: [{ sourceCardId: "AGB015", amount: 1 }],
    }],
  }],
  stack: [{
    card,
    seat: 0,
    label: "Trigger",
    labelMessage: { id: "card.test.trigger" },
    optional: true,
  }],
  stackContext: "DAMAGE STEP · ON-HIT TRIGGERS",
  ongoing: [{ seat: 0, cardId: "WTR001", label: "+1" }],
  pendingDecision: {
    player: 1,
    kind: "choose-target",
    prompt: "Choose",
    options: ["1"],
    defaultOption: "1",
    optionCards: [card],
    revealedCards: [card],
    stagedCards: [card],
    stagedHandCount: 1,
    stagedDefense: 3,
    stagedAttack: 5,
    stagedAttackModifiers: [{ sourceCardId: "WTR001", amount: 1 }],
    defenderDefense: [{ instanceId: 1, defense: 3, attack: 5, triggersPhantasm: true }],
    reactionDefense: [{ instanceId: 1, defense: 3 }],
  },
  winner: null,
  log: ["started"],
});

const playerProfiles = [
  { username: "alice", badge: "early-tester" },
  { username: "bob", badge: null },
];

const summary = {
  id: "deck-id",
  name: "Deck",
  format: "cc",
  fabraryUrl: null,
  heroName: "Hero",
  deckSize: 80,
  updatedAt: 1,
  art: { highestRarity: false, picks: {} },
};

const pool = {
  heroId: "HERO0",
  weaponIds: ["WTR001"],
  equipmentPool: ["WTR002"],
  inventoryPool: ["DTD164B"],
  deck: ["WTR003"],
  sideboard: ["WTR004"],
};

describe("client messages", () => {
  const variants = [
    { type: "auth", token: "token" },
    { type: "social-sync" },
    { type: "friend-request", username: "Alice_1" },
    { type: "friend-request-respond", username: "Alice_1", accept: true },
    { type: "friend-request-cancel", username: "Alice_1" },
    { type: "friend-remove", username: "Alice_1" },
    { type: "chat-history", username: "Alice_1", beforeId: "123" },
    { type: "chat-send", username: "Alice_1", text: "hello", clientMessageId: "message-123" },
    { type: "chat-read", username: "Alice_1", throughId: "123" },
    { type: "create-friend-room", username: "Alice_1", format: "cc", deckId: "deck" },
    { type: "create-friend-room", username: "Alice_1", format: "cc", deckId: "deck", sandbox: true },
    { type: "friend-game-invite-dismiss", inviteId: "invite-123" },
    { type: "create-room", format: "cc", deckId: "precon-asr" },
    { type: "create-room", format: "silver-age", deckId: "deck", private: true },
    { type: "create-room", format: "cc", deckId: "deck", private: true, sandbox: false },
    { type: "create-room", format: "cc", deckId: "deck", private: true, sandbox: true },
    { type: "create-bot-room", format: "silver-age", deckId: "precon-sba", bot: "briar" },
    { type: "create-bot-room", format: "silver-age", deckId: "precon-ska", bot: "kayo" },
    { type: "create-bot-room", format: "cc", deckId: "precon-asr", bot: "ira" },
    { type: "create-bot-room", format: "cc", deckId: "precon-asr", bot: "cindra" },
    { type: "create-bot-room", format: "cc", deckId: "precon-asr", bot: "jarl" },
    { type: "create-bot-room", format: "cc", deckId: "precon-asr", bot: "levia" },
    { type: "create-bot-room", format: "cc", deckId: "precon-asr", bot: "starvo" },
    { type: "create-bot-room", format: "cc", deckId: "precon-asr", bot: "boltyn" },
    { type: "create-bot-room", format: "cc", deckId: "precon-asr", bot: "aurora" },
    { type: "create-bot-room", format: "silver-age", deckId: "precon-sba", bot: "ira-sage" },
    { type: "create-bot-room", format: "silver-age", deckId: "precon-sba", bot: "dorinthea" },
    { type: "create-bot-room", format: "cc", deckId: "precon-asr", bot: "fang" },
    { type: "create-bot-room", format: "cc", deckId: "precon-asr", bot: "gravy" },
    { type: "create-bot-room", format: "cc", deckId: "precon-asr", bot: "ira", searchForPlayer: true, avoidRoomCodes: ["ABC123"] },
    { type: "create-bot-room", deckId: "precon-sba" },
    { type: "create-solo-room", format: "cc", deckId: "deck", opponentDeckId: "precon-asr" },
    { type: "create-solo-room", format: "silver-age", deckId: "precon-sba", opponentDeckId: "precon-sba", cardPoolMode: "open" },
    { type: "solo-seat", seat: 0 },
    { type: "solo-seat", seat: 1 },
    { type: "join-room", code: "ABC123", token: "seat-token", deckId: "deck", spectate: false },
    { type: "inspect-room", code: "ABC123" },
    { type: "list-rooms" },
    { type: "queue-join", format: "cc", deckId: "deck" },
    { type: "queue-join", format: "cc", deckId: "deck", avoidRoomCodes: ["ABC123", "DEF456"] },
    { type: "queue-leave" },
    { type: "background-matchmaking-status" },
    { type: "background-matchmaking-leave" },
    { type: "background-match-accept", roomCode: "ABC123" },
    { type: "background-match-decline", roomCode: "ABC123" },
    { type: "decline-pending-bot-match", roomCode: "ABC123" },
    { type: "decline-match", roomCode: "ABC123" },
    { type: "accept-match" },
    { type: "present-arena", arena: { weaponIds: [], equipment: {} } },
    { type: "present-deck", deck: { weaponIds: [], equipment: {}, deck: [] } },
    { type: "prep-unready" },
    { type: "choose-first", first: true },
    { type: "priority-mode", mode: "auto-pass" },
    { type: "priority-mode", mode: "always-pause" },
    { type: "standing-orders", orders: {} },
    { type: "standing-orders", orders: { "golden cog|0": { "sea-cog-maintenance": "remove" }, "valiant dynamo|0": { "trigger-choice": "no" } } },
    { type: "runechant-skip", enabled: true },
    { type: "runechant-skip", enabled: false },
    { type: "seismic-surge-skip", enabled: true },
    { type: "remember-target", optionId: "12" },
    { type: "remember-target", optionId: "12", commandId: "00000000-0000-4000-8000-000000000001", expectedVersion: 3 },
    { type: "leave-room" },
    { type: "leave-room", endGame: true },
    { type: "undo" },
    { type: "emote", message: "Thinking..." },
    { type: "emote", message: "No problem!" },
    { type: "kick-spectator", username: "Alice_1" },
    { type: "claim-victory" },
  ];
  const intents = [
    {
      kind: "play-card",
      instanceId: 1,
      pitchInstanceIds: [],
      pitchRequired: 2,
      targetCardInstanceId: 2,
      boost: true,
      boostCount: 2,
      alternativeCostCardInstanceIds: [3],
      cardCostSelection: {
        kind: "choose-card-cost",
        cardLabel: "zombies",
        minimum: 0,
        maximum: 6,
        modes: [
          { kind: "destroy", maximum: 3 },
          { kind: "discard", maximum: 3 },
        ],
      },
    },
    { kind: "play-from-arsenal", instanceId: 1, pitchInstanceIds: [], meldSide: "both", boost: true },
    { kind: "play-from-zone", zone: "deck", instanceId: 1, pitchInstanceIds: [], targetAllyId: 2, boost: true },
    {
      kind: "activate-ability",
      sourceInstanceId: 1,
      pitchInstanceIds: [2],
      abilityIndex: 0,
      targetCardInstanceId: 3,
      cardCostSelection: {
        kind: "choose-card-cost",
        cardLabel: "cards",
        minimum: 1,
        maximum: 1,
        modes: [{ kind: "discard", maximum: 1 }],
      },
    },
    { kind: "pass" },
    { kind: "defend", instanceIds: [1], pitchInstanceIds: [2] },
    { kind: "stage-defenders", instanceIds: [1] },
    { kind: "choose", optionId: "yes" },
    { kind: "choose", optionId: "pay 3", pitchInstanceIds: [4, 5] },
    { kind: "choose-many", optionIds: ["11", "12", "13"] },
    { kind: "order-triggers", optionIds: ["41:0", "42:0"] },
    { kind: "skip-runechant" },
    { kind: "skip-seismic-surge" },
    { kind: "close-chain" },
    { kind: "concede" },
    { kind: "offer-draw" },
    { kind: "accept-draw" },
    { kind: "decline-draw" },
    { kind: "withdraw-draw" },
  ];

  it("accepts every variant and every intent variant", () => {
    for (const message of variants) {
      expect(decodeClientMessage(message)).toEqual(message);
      expect(decodeClientMessage({ ...message, unknown: true })).toBeNull();
    }
    for (const intent of intents) {
      expect(decodeClientMessage({ type: "intent", intent })).not.toBeNull();
      expect(decodeClientMessage({ type: "intent", intent: { ...intent, unknown: true } })).toBeNull();
    }
    expect(decodeClientMessage({
      type: "intent",
      intent: { kind: "pass" },
      autoPass: true,
    })).not.toBeNull();
    expect(decodeClientMessage({
      type: "intent",
      intent: {
        kind: "play-card",
        instanceId: 1,
        pitchInstanceIds: [],
        deferPlayPresentation: true,
      },
    })).not.toBeNull();
    expect(decodeClientMessage({
      type: "intent",
      intent: {
        kind: "activate-ability",
        sourceInstanceId: 1,
        pitchInstanceIds: [2],
        deferActivationPresentation: true,
      },
    })).not.toBeNull();
    for (const target of ["last-action", "current-turn", "previous-turn"]) {
      expect(decodeClientMessage({ type: "undo", target })).not.toBeNull();
    }
  });

  it("decodes sandbox edits with exact keys", () => {
    expect(decodeClientMessage({ type: "sandbox-edit", seat: 0, edit: { kind: "set-life", life: 12 } })).not.toBeNull();
    expect(decodeClientMessage({
      type: "sandbox-edit", seat: 1, edit: { kind: "set-resources", resources: 3 }, commandId: "00000000-0000-4000-8000-000000000001", expectedVersion: 4,
    })).not.toBeNull();
    expect(decodeManualEdit({ kind: "set-life", life: 5 })).toEqual({ kind: "set-life", life: 5 });
    expect(decodeManualEdit({ kind: "reorder-deck", instanceIds: [3, 0, 7] })).toEqual({ kind: "reorder-deck", instanceIds: [3, 0, 7] });
    expect(decodeManualEdit({ kind: "reorder-deck", instanceIds: Array.from({ length: 256 }, (_, i) => i) })).not.toBeNull();
    expect(decodeManualEdit({ kind: "shuffle-deck" })).toEqual({ kind: "shuffle-deck" });
    expect(decodeManualEdit({ kind: "reveal-deck" })).toEqual({ kind: "reveal-deck" });
    for (const to of ["hand", "deck-top", "deck-bottom", "graveyard", "banish"]) {
      expect(decodeManualEdit({ kind: "move-card", instanceId: 4, to })).toEqual({ kind: "move-card", instanceId: 4, to });
    }
    for (const edit of [
      { kind: "set-life" },
      { kind: "set-life", life: 1.5 },
      { kind: "set-life", life: "5" },
      { kind: "set-life", life: 5, extra: true },
      { kind: "set-life", resources: 5 },
      { kind: "set-resources", resources: Number.MAX_SAFE_INTEGER + 1 },
      { kind: "set-chi", chi: 1 },
      { kind: "reorder-deck" },
      { kind: "reorder-deck", instanceIds: [1, -2] },
      { kind: "reorder-deck", instanceIds: [1, 2.5] },
      { kind: "reorder-deck", instanceIds: ["1"] },
      { kind: "reorder-deck", instanceIds: Array.from({ length: 257 }, (_, i) => i) },
      { kind: "reorder-deck", instanceIds: [1], extra: 1 },
      { kind: "shuffle-deck", seed: 1 },
      { kind: "reveal-deck", seat: 0 },
      { kind: "move-card", instanceId: 4 },
      { kind: "move-card", instanceId: -1, to: "hand" },
      { kind: "move-card", instanceId: "4", to: "hand" },
      { kind: "move-card", instanceId: 4, to: "deck" },
      { kind: "move-card", instanceId: 4, to: "arsenal" },
      { kind: "move-card", instanceId: 4, to: "hand", seat: 1 },
      null,
      [],
    ]) {
      expect(decodeManualEdit(edit)).toBeNull();
      expect(decodeClientMessage({ type: "sandbox-edit", seat: 0, edit })).toBeNull();
    }
    for (const seat of [2, -1, "0", null, undefined]) {
      expect(decodeClientMessage({ type: "sandbox-edit", seat, edit: { kind: "set-life", life: 5 } })).toBeNull();
    }
    expect(decodeClientMessage({ type: "sandbox-edit", seat: 0, edit: { kind: "set-life", life: 5 }, extra: 1 })).toBeNull();
    expect(decodeClientMessage({ type: "sandbox-edit", seat: 0, edit: { kind: "set-life", life: 5 }, commandId: "00000000-0000-4000-8000-000000000001" })).toBeNull();
  });

  it("rejects unknown fields, unsafe integers, oversized data, bad nesting, and non-literal Boost", () => {
    expect(decodeClientMessage({ type: "list-rooms", extra: true })).toBeNull();
    expect(decodeClientMessage({ type: "create-bot-room", format: "classic-battles", deckId: "precon-asr" })).toBeNull();
    expect(decodeClientMessage({ type: "create-room", format: "classic-battles", hero: "rhinar" })).toBeNull();
    expect(decodeClientMessage({ type: "create-room", format: "cc" })).toBeNull();
    expect(decodeClientMessage({ type: "queue-join", format: "cc" })).toBeNull();
    expect(decodeClientMessage({ type: "join-room", code: "ABC123", hero: "rhinar" })).toBeNull();
    expect(decodeClientMessage({ type: "create-bot-room", format: "cc", deckId: "precon-asr", bot: "unknown" })).toBeNull();
    // Bot rooms convert on first sandbox edit; creation takes no flag.
    expect(decodeClientMessage({ type: "create-bot-room", format: "cc", deckId: "precon-asr", sandbox: true })).toBeNull();
    expect(decodeClientMessage({ type: "create-solo-room", format: "cc", deckId: "deck" })).toBeNull();
    expect(decodeClientMessage({ type: "create-solo-room", deckId: "deck", opponentDeckId: "deck" })).toBeNull();
    expect(decodeClientMessage({ type: "create-solo-room", format: "cc", deckId: "deck", opponentDeckId: "" })).toBeNull();
    expect(decodeClientMessage({ type: "create-solo-room", format: "cc", deckId: "deck", opponentDeckId: "deck", bot: "ira" })).toBeNull();
    for (const seat of [2, -1, "0", null, 0.5, undefined]) {
      expect(decodeClientMessage({ type: "solo-seat", seat })).toBeNull();
    }
    expect(decodeClientMessage({ type: "solo-seat" })).toBeNull();
    expect(decodeClientMessage({ type: "auth", token: "x".repeat(129) })).toBeNull();
    expect(decodeClientMessage({ type: "friend-request", username: "has space" })).toBeNull();
    expect(decodeClientMessage({ type: "chat-send", username: "Alice", text: "x".repeat(1_001), clientMessageId: "message-1" })).toBeNull();
    expect(decodeClientMessage({ type: "chat-send", username: "Alice", text: "", clientMessageId: "message-1" })).toBeNull();
    expect(decodeClientMessage({ type: "chat-read", username: "Alice", throughId: "9007199254740992" })).not.toBeNull();
    expect(decodeClientMessage({ type: "chat-read", username: "Alice", throughId: "1.5" })).toBeNull();
    expect(decodeClientMessage({ type: "create-friend-room", username: "Alice", format: "classic-battles", deckId: "deck" })).toBeNull();
    expect(decodeClientMessage({ type: "create-friend-room", username: "Alice", format: "cc", deckId: "deck", sandbox: "yes" })).toBeNull();
    expect(decodeClientMessage({ type: "create-room", format: "cc", deckId: "deck", private: true, sandbox: 1 })).toBeNull();
    expect(decodeClientMessage({ type: "intent", intent: { kind: "choose", optionId: "x".repeat(257) } })).toBeNull();
    expect(decodeClientMessage({ type: "intent", intent: { kind: "choose", optionId: "pay 3", pitchInstanceIds: [-1] } })).toBeNull();
    expect(decodeClientMessage({ type: "intent", intent: { kind: "play-card", instanceId: Number.MAX_SAFE_INTEGER + 1, pitchInstanceIds: [] } })).toBeNull();
    expect(decodeClientMessage({ type: "intent", intent: { kind: "play-card", instanceId: 1, pitchInstanceIds: [], pitchRequired: -1 } })).toBeNull();
    expect(decodeClientMessage({ type: "intent", intent: { kind: "play-card", instanceId: 1, pitchInstanceIds: [], deferPlayPresentation: false } })).toBeNull();
    expect(decodeClientMessage({ type: "intent", intent: { kind: "activate-ability", sourceInstanceId: 1, pitchInstanceIds: [], deferActivationPresentation: false } })).toBeNull();
    expect(decodeClientMessage({ type: "intent", intent: { kind: "defend", instanceIds: Array(257).fill(1) } })).toBeNull();
    expect(decodeClientMessage({ type: "present-deck", deck: { weaponIds: [], equipment: { crown: "x" }, deck: [] } })).toBeNull();
    expect(decodeClientMessage({ type: "intent", intent: { kind: "pass" }, autoPass: false })).toBeNull();
    expect(decodeClientMessage({ type: "intent", intent: { kind: "pass" }, autoPass: "yes" })).toBeNull();
    expect(decodeClientMessage({ type: "priority-mode" })).toBeNull();
    expect(decodeClientMessage({ type: "priority-mode", mode: "sometimes" })).toBeNull();
    expect(decodeClientMessage({ type: "standing-orders" })).toBeNull();
    expect(decodeClientMessage({ type: "standing-orders", orders: [] })).toBeNull();
    // The pre-turn-trigger shape is accepted only as a stored legacy repair.
    expect(decodeClientMessage({ type: "standing-orders", orders: { a: { priorityWindow: "pass" } } })).toBeNull();
    expect(decodeClientMessage({ type: "standing-orders", orders: { a: { optionalTrigger: "yes" } } })).toBeNull();
    expect(decodeClientMessage({ type: "standing-orders", orders: { a: { "trigger-choice": 1 } } })).toBeNull();
    expect(decodeClientMessage({ type: "standing-orders", orders: { a: { "trigger-choice": "Yes" } } })).toBeNull();
    expect(decodeClientMessage({ type: "standing-orders", orders: { a: { "trigger-choice": "y".repeat(65) } } }))
      .toBeNull();
    expect(decodeClientMessage({ type: "standing-orders", orders: { a: "yes" } })).toBeNull();
    expect(decodeClientMessage({
      type: "standing-orders",
      orders: { a: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`hook-${i}`, "yes"])) },
    })).toBeNull();
    expect(decodeClientMessage({
      type: "standing-orders",
      orders: Object.fromEntries(Array.from({ length: 257 }, (_, i) => [`k${i}`, { "trigger-choice": "yes" }])),
    })).toBeNull();
    expect(decodeClientMessage({ type: "runechant-skip" })).toBeNull();
    expect(decodeClientMessage({ type: "runechant-skip", enabled: "yes" })).toBeNull();
    expect(decodeClientMessage({ type: "seismic-surge-skip" })).toBeNull();
    expect(decodeClientMessage({ type: "remember-target" })).toBeNull();
    expect(decodeClientMessage({ type: "remember-target", optionId: 12 })).toBeNull();
    expect(decodeClientMessage({ type: "undo", target: "entire-game" })).toBeNull();
    expect(decodeClientMessage({ type: "emote", message: "custom text" })).toBeNull();
    expect(decodeClientMessage({ type: "emote", message: "Well played!" })).toBeNull();
    expect(decodeClientMessage({ type: "emote", message: "Hello!", seat: 0 })).toBeNull();
    expect(decodeClientMessage({ type: "queue-join", format: "cc", deckId: "deck", avoidRoomCodes: Array(21).fill("ABC123") })).toBeNull();
    expect(decodeClientMessage({ type: "queue-join", format: "cc", deckId: "deck", avoidRoomCodes: ["bad"] })).toBeNull();
    for (const boost of [false, "true", 1, null]) {
      expect(decodeClientMessage({ type: "intent", intent: { kind: "play-card", instanceId: 1, pitchInstanceIds: [], boost } })).toBeNull();
    }
    for (const boostCount of [0, 1, 9, 2.5, "2", null]) {
      expect(decodeClientMessage({ type: "intent", intent: { kind: "play-card", instanceId: 1, pitchInstanceIds: [], boost: true, boostCount } })).toBeNull();
    }
    expect(decodeClientMessage({ type: "intent", intent: { kind: "play-card", instanceId: 1, pitchInstanceIds: [], boostCount: 2 } })).toBeNull();
  });
});

describe("GameView and server messages", () => {
  it("accepts an owner-visible six-power banish fact and rejects malformed values", () => {
    const current = gameView();
    expect(decodeGameView(current)).not.toBeNull();
    const previous = gameView();
    Reflect.deleteProperty(previous.turnFacts.players[0]!, "banishedSixPlusThisTurn");
    expect(decodeGameView(previous)).not.toBeNull();
    const malformed = gameView();
    Object.assign(malformed.turnFacts.players[0]!, { banishedSixPlusThisTurn: "yes" });
    expect(decodeGameView(malformed)).toBeNull();
  });

  it("accepts the lost hero abilities fact and rejects malformed values", () => {
    const view = gameView();
    Object.assign(view.players[0]!, { heroAbilitiesLost: true });
    expect(decodeGameView(view)).not.toBeNull();
    Object.assign(view.players[0]!, { heroAbilitiesLost: false });
    expect(decodeGameView(view)).toBeNull();
  });

  it("accepts defender defense entries without the optional phantasm flag", () => {
    const view = gameView();
    view.pendingDecision.defenderDefense = [{ instanceId: 1, defense: 3, attack: 5 }] as never;
    expect(decodeGameView(view)).not.toBeNull();
    view.pendingDecision.defenderDefense = [{ instanceId: 1, defense: 3, attack: 5, triggersPhantasm: false }] as never;
    expect(decodeGameView(view)).toBeNull();
  });
  it("rejects reaction defense entries with extra or negative values", () => {
    const view = gameView();
    view.pendingDecision.reactionDefense = [{ instanceId: 1, defense: -1 }] as never;
    expect(decodeGameView(view)).toBeNull();
    view.pendingDecision.reactionDefense = [{ instanceId: 1, defense: 3, attack: 5 }] as never;
    expect(decodeGameView(view)).toBeNull();
  });
  it("accepts the public soul turn facts and rejects malformed values", () => {
    const current = gameView();
    Object.assign(current.turnFacts.players[0]!, {
      chargesThisTurn: 2, yellowSoulThisTurn: true, soulBanishedThisChain: 1, weaponAttacksProhibited: true,
      actionLimit: { turn: 4, remaining: 1 }, actionsThisTurn: 2,
    });
    expect(decodeGameView(current)).not.toBeNull();
    for (const malformed of [{ chargesThisTurn: -1 }, { yellowSoulThisTurn: "yes" }, { soulBanishedThisChain: 1.5 },
      { weaponAttacksProhibited: 1 }, { actionLimit: { turn: 4 } }, { actionLimit: { turn: 4, remaining: -1 } },
      { actionsThisTurn: -1 }]) {
      const view = gameView();
      Object.assign(view.turnFacts.players[0]!, malformed);
      expect(decodeGameView(view), JSON.stringify(malformed)).toBeNull();
    }
  });
  it("decodes the attack queue and rejects empty or malformed entries", () => {
    const card = { instanceId: 7, cardId: "HNT012", owner: 0 };
    expect(decodeGameView({ ...gameView(), attackQueue: [{ card, seat: 0 }] })).not.toBeNull();
    expect(decodeGameView({ ...gameView(), attackQueue: [] })).toBeNull();
    expect(decodeGameView({ ...gameView(), attackQueue: [{ card, seat: 2 }] })).toBeNull();
    expect(decodeGameView({ ...gameView(), attackQueue: [{ card, seat: 0, extra: true }] })).toBeNull();
  });
  it("decodes a pending draw offer and a completed drawn game", () => {
    expect(decodeGameView({ ...gameView(), drawOfferSeat: 0 })).not.toBeNull();
    expect(decodeGameView({ ...gameView(), drawOfferSeat: 2 })).toBeNull();
    expect(decodeGameView({ ...gameView(), phase: "game-over", winner: null })).not.toBeNull();
  });
  it("bounds the public staged hand count", () => {
    expect(decodeGameView(gameView())).not.toBeNull();
    expect(decodeGameView({
      ...gameView(),
      pendingDecision: { ...gameView().pendingDecision, stagedHandCount: -1 },
    })).toBeNull();
    expect(decodeGameView({
      ...gameView(),
      pendingDecision: { ...gameView().pendingDecision, stagedHandCount: 1.5 },
    })).toBeNull();
  });

  it("accepts bounded arsenal slot metadata", () => {
    const valid = gameView();
    const validPlayer = valid.players[0] as unknown as {
      arsenal: unknown[];
      arsenalCount: number;
      arsenalCapacity?: number;
    };
    validPlayer.arsenal = [{ instanceId: 30, cardId: "ELE213", owner: 0, arsenalSlot: 1 }];
    validPlayer.arsenalCount = 1;
    validPlayer.arsenalCapacity = 2;
    expect(decodeGameView(valid)).not.toBeNull();

    const invalidSlot = gameView();
    const invalidSlotPlayer = invalidSlot.players[0] as unknown as {
      arsenal: unknown[];
      arsenalCount: number;
    };
    invalidSlotPlayer.arsenal = [{ instanceId: 30, cardId: "ELE213", owner: 0, arsenalSlot: 2 }];
    invalidSlotPlayer.arsenalCount = 1;
    expect(decodeGameView(invalidSlot)).toBeNull();

    const invalidCapacity = gameView();
    (invalidCapacity.players[0] as unknown as { arsenalCapacity?: number }).arsenalCapacity = 3;
    expect(decodeGameView(invalidCapacity)).toBeNull();

    const inactiveZone = gameView();
    (inactiveZone.players[0] as unknown as { arsenalZones?: number }).arsenalZones = 2;
    expect(decodeGameView(inactiveZone)).not.toBeNull();

    const invalidZones = gameView();
    (invalidZones.players[0] as unknown as { arsenalZones?: number }).arsenalZones = 0;
    expect(decodeGameView(invalidZones)).toBeNull();
  });

  it("accepts frozen card status and rejects an unfreeze turn without it", () => {
    const withArsenal = (card: Record<string, unknown>) => {
      const view = gameView();
      const player = view.players[0] as unknown as { arsenal: unknown[]; arsenalCount: number };
      player.arsenal = [{ instanceId: 30, cardId: "ELE213", owner: 0, ...card }];
      player.arsenalCount = 1;
      return decodeGameView(view);
    };
    expect(withArsenal({ frozen: true, frozenUntilTurn: 8 })).not.toBeNull();
    expect(withArsenal({ frozen: true })).not.toBeNull();
    expect(withArsenal({ frozenUntilTurn: 8 })).toBeNull();
    expect(withArsenal({ frozen: false, frozenUntilTurn: 8 })).toBeNull();
    expect(withArsenal({ frozen: true, frozenUntilTurn: -1 })).toBeNull();
  });

  it("accepts server-grouped stack layers with a bounded count", () => {
    const grouped = gameView();
    (grouped.stack[0] as typeof grouped.stack[0] & { count: number }).count = 3;
    expect(decodeGameView(grouped)).not.toBeNull();

    const invalid = gameView();
    (invalid.stack[0] as typeof invalid.stack[0] & { count: number }).count = 1;
    expect(decodeGameView(invalid)).toBeNull();
  });

  it("accepts only the presence-only end-turn pass flag", () => {
    expect(decodeGameView({ ...gameView(), endTurnPassPending: true })).not.toBeNull();
    expect(decodeGameView({ ...gameView(), endTurnPassPending: false })).toBeNull();
  });

  it("accepts negative projection-local ids only for hidden card backs", () => {
    const hiddenCard = {
      instanceId: -1,
      cardId: "",
      owner: 1 as const,
      faceDown: true,
      hidden: true,
    };
    const hiddenView = gameView();
    (hiddenView.players[1] as unknown as { graveyard: unknown[] }).graveyard = [hiddenCard];

    expect(decodeGameView(hiddenView)).not.toBeNull();

    const visibleNegativeId = gameView();
    (visibleNegativeId.players[1] as unknown as { graveyard: unknown[] }).graveyard = [{
      ...hiddenCard,
      hidden: false,
    }];
    expect(decodeGameView(visibleNegativeId)).toBeNull();

    const malformedHiddenBack = gameView();
    (malformedHiddenBack.players[1] as unknown as { graveyard: unknown[] }).graveyard = [{
      ...hiddenCard,
      faceDown: false,
    }];
    expect(decodeGameView(malformedHiddenBack)).toBeNull();
  });

  it("decodes structured lingering-effect metadata and keeps legacy effects valid", () => {
    const structured = {
      seat: 1,
      cardId: "OBK001",
      label: "Create a token · each of their end phases",
      sourceSeat: 0,
      summary: "Create a token",
      summaryMessage: { id: "card.trigger.example" },
      lifetime: "game",
      duration: "each of their end phases",
      durationMessage: { id: "engine.effect.duration.each.end.phase" },
      recurring: true,
    };
    const withEffect = (effect: Record<string, unknown>) => ({ ...gameView(), ongoing: [effect] });

    expect(decodeGameView(withEffect(structured))?.ongoing).toEqual([structured]);
    expect(decodeGameView(withEffect({ seat: 0, cardId: "", label: "+1 · next attack" }))).not.toBeNull();
    expect(decodeGameView(withEffect({ ...structured, lifetime: "forever" }))).toBeNull();
    expect(decodeGameView(withEffect({ ...structured, recurring: false }))).toBeNull();
    expect(decodeGameView(withEffect({ ...structured, inactive: true }))).not.toBeNull();
    expect(decodeGameView(withEffect({ ...structured, inactive: false }))).toBeNull();
    expect(decodeGameView(withEffect({ ...structured, sourceSeat: 2 }))).toBeNull();
    expect(decodeGameView(withEffect({ ...structured, durationMessage: { id: 7 } }))).toBeNull();
    expect(decodeGameView(withEffect({ ...structured, owner: 0 }))).toBeNull();
    expect(decodeGameView(withEffect({ ...structured, cardId: "", sourceHidden: true }))).not.toBeNull();
    // A hidden source must not also disclose its identity.
    expect(decodeGameView(withEffect({ ...structured, sourceHidden: true }))).toBeNull();
  });

  it("decodes the hero's used once-per-turn ability indexes", () => {
    const withHeroUsage = (heroUsedAbilityIndexes: unknown) => {
      const view = gameView();
      return { ...view, players: [{ ...view.players[0], heroUsedAbilityIndexes }, view.players[1]] };
    };

    expect(decodeGameView(withHeroUsage([0, 1]))?.players[0].heroUsedAbilityIndexes).toEqual([0, 1]);
    expect(decodeGameView(withHeroUsage([-1]))).toBeNull();
    expect(decodeGameView(withHeroUsage([33]))).toBeNull();
    expect(decodeGameView(withHeroUsage("0"))).toBeNull();
  });

  it("decodes the rules facts of a modifier-backed effect", () => {
    const effect = {
      seat: 0,
      cardId: "OMN245",
      label: "+2 power, costs 1 less to play or activate · next Draconic attack",
      facts: {
        power: 2, playCostReduction: 1, activationCostReduction: 1, goAgain: true, dominate: true,
        onHitDraw: 1, preventDamage: 3, nextAttack: true,
      },
    };
    const withEffect = (value: Record<string, unknown>) => ({ ...gameView(), ongoing: [value] });

    expect(decodeGameView(withEffect(effect))?.ongoing).toEqual([effect]);
    expect(decodeGameView(withEffect({ ...effect, facts: {} }))).not.toBeNull();
    expect(decodeGameView(withEffect({ ...effect, facts: { playCostReduction: -1 } }))).not.toBeNull();
    expect(decodeGameView(withEffect({ ...effect, facts: { power: 1.5 } }))).toBeNull();
    expect(decodeGameView(withEffect({ ...effect, facts: { goAgain: false } }))).toBeNull();
    expect(decodeGameView(withEffect({ ...effect, facts: { preventDamage: 0 } }))).toBeNull();
    expect(decodeGameView(withEffect({ ...effect, facts: { onHitDraw: -1 } }))).toBeNull();
    expect(decodeGameView(withEffect({ ...effect, facts: { nextAttack: "yes" } }))).toBeNull();
    expect(decodeGameView(withEffect({ ...effect, facts: { overpower: true } }))).toBeNull();
    expect(decodeGameView(withEffect({ ...effect, facts: null }))).toBeNull();
  });

  it("does not treat a card's zone index as its nested-subcard depth", () => {
    const view = gameView();
    (view.players[1] as unknown as { graveyard: unknown[] }).graveyard = Array.from({ length: 10 }, (_, index) => ({
      instanceId: 100 + index,
      cardId: `CARD${index}`,
      owner: 1 as const,
    }));

    expect(decodeGameView(view)).not.toBeNull();
  });

  it("still enforces the nested-subcard depth limit", () => {
    const nestedCard = (depth: number, instanceId = 100): Record<string, unknown> => ({
      instanceId,
      cardId: `CARD${instanceId}`,
      owner: 0,
      ...(depth > 0 ? { subcards: [nestedCard(depth - 1, instanceId + 1)] } : {}),
    });
    const atLimit = gameView();
    atLimit.players[0]!.hand = [nestedCard(8) as typeof card];
    const overLimit = gameView();
    overLimit.players[0]!.hand = [nestedCard(9) as typeof card];

    expect(decodeGameView(atLimit)).not.toBeNull();
    expect(decodeGameView(overLimit)).toBeNull();
  });

  it("validates additional attack-targets with their damage and prevention", () => {
    const link = gameView().chain[0]!;
    const withTargets = (additionalTargets: unknown) =>
      decodeGameView({ ...gameView(), chain: [{ ...link, additionalTargets }] });
    expect(withTargets([{ ally: card, damage: 0 }])).not.toBeNull();
    expect(withTargets([])).not.toBeNull();
    expect(withTargets({ ally: card, damage: 1 })).toBeNull();
    expect(withTargets([{ ally: card }])).toBeNull();
    expect(withTargets([{ ally: card, damage: -1 }])).toBeNull();
    expect(withTargets([{ ally: card, damage: 1, extra: true }])).toBeNull();
    expect(withTargets([{ ally: { ...card, poison: true }, damage: 1 }])).toBeNull();
    expect(withTargets([{ ally: card, damage: 1, preventionModifiers: [{ sourceCardId: "X", amount: "1" }] }])).toBeNull();
    expect(decodeGameView({ ...gameView(), chain: [{ ...link, additionalTargetAllies: [card] }] })).toBeNull();
  });

  it("validates the complete nested view and rejects unknown or malformed nested fields", () => {
    expect(decodeGameView(gameView())).not.toBeNull();
    expect(decodeGameView({
      ...gameView(),
      chain: [{ ...gameView().chain[0], attackModifiers: [{ sourceCardId: "WTR001", amount: "two" }] }],
    })).toBeNull();
    expect(decodeGameView({
      ...gameView(),
      chain: [{ ...gameView().chain[0], defenseReactionsBlockedFromHand: false }],
    })).toBeNull();
    expect(decodeGameView({ ...gameView(), extra: true })).toBeNull();
    const badCard = gameView();
    (badCard.players[0] as unknown as { hand: unknown[] }).hand = [{ ...card, poison: "SECRET" }];
    expect(decodeGameView(badCard)).toBeNull();

    const badCardName = gameView();
    (badCardName.players[0] as unknown as { hand: unknown[] }).hand = [{ ...card, name: 42 }];
    expect(decodeGameView(badCardName)).toBeNull();
    const chosenName = gameView();
    (chosenName.chain[0] as unknown as { defendingCards: unknown[] }).defendingCards = [{
      ...card,
      chosenName: "Sink Below",
    }];
    expect(decodeGameView(chosenName)).not.toBeNull();
    const boundCard = gameView();
    (boundCard.players[0] as unknown as { hand: unknown[] }).hand = [{
      ...card,
      boundToInstanceId: 42,
    }];
    expect(decodeGameView(boundCard)).not.toBeNull();
    const badBoundCard = gameView();
    (badBoundCard.players[0] as unknown as { hand: unknown[] }).hand = [{
      ...card,
      boundToInstanceId: -1,
    }];
    expect(decodeGameView(badBoundCard)).toBeNull();
    const badChosenName = gameView();
    (badChosenName.chain[0] as unknown as { defendingCards: unknown[] }).defendingCards = [{
      ...card,
      chosenName: 42,
    }];
    expect(decodeGameView(badChosenName)).toBeNull();
    const badSubcard = gameView();
    (badSubcard.players[0] as unknown as { hand: unknown[] }).hand = [{
      ...card,
      subcards: [{ instanceId: 2, cardId: "UPR043", owner: 0, poison: true }],
    }];
    expect(decodeGameView(badSubcard)).toBeNull();
    const badDecision = gameView();
    badDecision.pendingDecision.optionCards = [];
    expect(decodeGameView(badDecision)).toBeNull();
    expect(decodeGameView({
      ...gameView(),
      pendingDecision: { ...gameView().pendingDecision, defaultOption: "missing" },
    })).toBeNull();
    expect(decodeGameView({
      ...gameView(),
      pendingDecision: {
        player: 0,
        kind: "choose-target",
        prompt: "Choose up to 3 cards",
        options: ["11", "12", "13"],
        minimumSelections: 0,
        maximumSelections: 3,
      },
    })).not.toBeNull();
    expect(decodeGameView({
      ...gameView(),
      pendingDecision: {
        player: 0,
        kind: "optional-effect",
        prompt: "Golden Cog: Crank?",
        promptMessage: {
          id: "engine.decision.crank",
          values: { card: { kind: "card", cardId: "SEA123" } },
        },
        warningMessage: { id: "card.trigger.common.silver.equip.blocked" },
        options: ["yes", "no"],
        optionMessages: [{ id: "common.option.yes" }, { id: "common.option.no" }],
      },
    })).not.toBeNull();
    expect(decodeGameView({
      ...gameView(),
      pendingDecision: {
        player: 0,
        kind: "optional-effect",
        prompt: "Golden Cog: Crank?",
        options: ["yes", "no"],
        optionMessages: [{ id: "common.option.yes" }],
      },
    })).toBeNull();
    const modeDecision = {
      player: 0,
      kind: "choose-target",
      prompt: "Forsaken Strike: choose effect 2 of 3",
      options: ["Give Forsaken Strike +2 power"],
      chosenOptions: ["Create a Gate to i'Arathael"],
    };
    expect(decodeGameView({
      ...gameView(),
      pendingDecision: { ...modeDecision, chosenOptionMessages: [{ id: "card.iar.forsaken.option.gate" }] },
    })).not.toBeNull();
    expect(decodeGameView({
      ...gameView(),
      pendingDecision: { ...modeDecision, chosenOptionMessages: [] },
    })).toBeNull();
    expect(decodeGameView({
      ...gameView(),
      pendingDecision: {
        player: 0,
        kind: "choose-target",
        prompt: "Choose up to 3 cards",
        options: ["11", "12"],
        minimumSelections: 0,
        maximumSelections: 3,
      },
    })).toBeNull();
    expect(decodeGameView({
      ...gameView(),
      pendingDecision: {
        player: 0,
        kind: "optional-effect",
        prompt: "Use cards?",
        options: ["yes", "no"],
        minimumSelections: 0,
        maximumSelections: 2,
      },
    })).toBeNull();
    expect(decodeGameView({ ...gameView(), log: Array(201).fill("x") })).toBeNull();
    expect(decodeGameView({ ...gameView(), chain: Array(257).fill(gameView().chain[0]) })).toBeNull();
    const resourcePayment = {
      ...gameView(),
      pendingDecision: {
        player: 0,
        kind: "choose-target",
        prompt: "Pay 4 resources",
        options: ["pay with two cards"],
        resourcePayment: {
          cost: 4,
          options: [{ optionId: "pay with two cards", pitchInstanceIds: [2, 3] }],
        },
      },
    };
    expect(decodeGameView(resourcePayment)).not.toBeNull();
    for (const sourceInstanceId of [2, -1, 1.5, "2"]) {
      const decoded = decodeGameView({
        ...resourcePayment,
        pendingDecision: {
          ...resourcePayment.pendingDecision,
          resourcePayment: { ...resourcePayment.pendingDecision.resourcePayment, sourceInstanceId },
        },
      });
      if (sourceInstanceId === 2) expect(decoded).not.toBeNull();
      else expect(decoded).toBeNull();
    }
    expect(decodeGameView({
      ...gameView(),
      pendingDecision: {
        player: 0,
        kind: "choose-target",
        prompt: "Choose X",
        options: ["0", "1"],
        preStackSource: { card, zone: "hand" },
      },
    })).not.toBeNull();
    expect(decodeGameView({
      ...gameView(),
      pendingDecision: {
        player: 0,
        kind: "choose-target",
        prompt: "Choose X",
        options: ["0", "1"],
        preStackSource: { card, zone: "resolving" },
      },
    })).toBeNull();
    for (const zone of ["hero", "equipment", "weapon", "board"]) {
      expect(decodeGameView({
        ...gameView(),
        pendingDecision: {
          player: 0, kind: "choose-target", prompt: "",
          preStackSource: { card, zone },
        },
      })).not.toBeNull();
    }
    for (const turnTriggers of [
      [{ event: "end-of-turn", label: "" }],
      [{ event: "end-of-turn", label: "Recover", extra: 1 }],
      [{ event: "damage-dealt", label: "Recover" }],
      [{ label: "Recover" }],
      "Recover",
      [{ event: "end-of-turn", label: "Recover", choices: [{ hook: "trigger-choice", options: [] }] }],
      [{ event: "end-of-turn", label: "Recover", choices: [{ hook: "Trigger Choice", options: [{ value: "yes", message: { id: "a" } }] }] }],
      [{ event: "end-of-turn", label: "Recover", choices: [{ hook: "trigger-choice", options: [{ value: "yes" }] }] }],
      [{ event: "end-of-turn", label: "Recover", choices: [{ hook: "trigger-choice", options: [{ value: "yes", message: { id: "a" }, extra: 1 }] }] }],
    ]) {
      const base = gameView();
      expect(decodeGameView({
        ...base,
        players: [{ ...base.players[0], weapons: [{ ...card, turnTriggers }] }, base.players[1]],
      })).toBeNull();
    }
    for (const sourceInstanceId of [7, -1, 1.5, "7"]) {
      const decoded = decodeGameView({
        ...gameView(),
        pendingDecision: {
          player: 0, kind: "optional-effect", prompt: "Recover?",
          options: ["yes", "no"],
          sourceInstanceId,
        },
      });
      if (sourceInstanceId === 7) expect(decoded).not.toBeNull();
      else expect(decoded).toBeNull();
    }
    const triggerOrder = {
      ...gameView(),
      pendingDecision: {
        player: 0,
        kind: "order-triggers",
        prompt: "Order your triggered abilities",
        options: ["41:0", "42:0"],
        optionLabels: ["Create a Might token", "Draw a card"],
        optionCounts: [null, 3],
        optionCards: [card, card],
      },
    };
    expect(decodeGameView(triggerOrder)).not.toBeNull();
    const effectList = {
      ...gameView(),
      pendingDecision: {
        player: 0,
        kind: "choose-target",
        prompt: "Choose a replacement effect",
        options: ["optional-friendly:41", "none"],
        optionCards: [card, null],
        optionLayout: "effect-list",
      },
    };
    expect(decodeGameView(effectList)).not.toBeNull();
    expect(decodeGameView({
      ...effectList,
      pendingDecision: { ...effectList.pendingDecision, optionLayout: "grid" },
    })).toBeNull();
    expect(decodeGameView({
      ...triggerOrder,
      pendingDecision: {
        ...triggerOrder.pendingDecision,
        optionLabels: ["missing the second label"],
      },
    })).toBeNull();
    expect(decodeGameView({
      ...resourcePayment,
      pendingDecision: {
        ...resourcePayment.pendingDecision,
        resourcePayment: { ...resourcePayment.pendingDecision.resourcePayment, cost: -1 },
      },
    })).toBeNull();
    expect(decodeGameView({
      ...gameView(),
      gameStats: {
        turns: [{
          turn: 1,
          activePlayer: 0,
          attacks: [1, 0],
          threatened: [4, 0],
          blocked: [0, 2],
          damageDealt: [2, 0],
          allyAbsorbed: [0, 3],
          lifeGained: [1, 0],
          lifeLost: [0, 1],
        }],
      },
    })).not.toBeNull();
    expect(decodeGameView({
      ...gameView(),
      gameStats: { turns: [{
        turn: 1, activePlayer: 0, attacks: [0, 0], threatened: [0, 0],
        blocked: [0, 0], damageDealt: [0, 0], lifeLost: [0, -1],
      }] },
    })).toBeNull();
    expect(decodeGameView({
      ...gameView(),
      gameStats: {
        turns: [{
          turn: 1,
          activePlayer: 0,
          attacks: [1, 0],
          threatened: [4, 0],
          blocked: [0, 2],
          damageDealt: [2, 0],
        }],
      },
    })).not.toBeNull();
    expect(decodeGameView({
      ...gameView(),
      gameStats: {
        turns: [{
          turn: 1,
          activePlayer: 0,
          attacks: [1, 0],
          threatened: [4, 0],
          blocked: [0, 2],
          damageDealt: [2, 0],
          allyAbsorbed: [0, -1],
        }],
      },
    })).toBeNull();
    expect(decodeGameView({
      ...gameView(),
      gameStats: {
        turns: [{
          turn: 1,
          activePlayer: 0,
          attacks: [1, -1],
          threatened: [4, 0],
          blocked: [0, 2],
          damageDealt: [2, 0],
        }],
      },
    })).toBeNull();
  });

  it("accepts every server variant", () => {
    const variants = [
      { type: "authed", username: "alice" }, { type: "auth-failed" },
      { type: "social-snapshot", snapshot: { friends: [{ username: "Alice", presence: "online", friendsSince: 1, unreadCount: 2 }], requests: [{ username: "Bob", direction: "incoming", createdAt: 2 }] } },
      { type: "friend-presence", username: "Alice", presence: "offline" },
      { type: "chat-history", username: "Alice", messages: [{ id: "9007199254740992", friendUsername: "Alice", senderUsername: "Alice", text: "hello", sentAt: 1, readAt: null }], hasMore: false },
      { type: "chat-message", message: { id: "123", friendUsername: "Alice", senderUsername: "alice", text: "hello", sentAt: 1, readAt: 2 } },
      { type: "friend-game-invite", invite: { inviteId: "invite-123", fromUsername: "Alice", room: { code: "ABC123", format: "cc" }, sentAt: 1 } },
      { type: "friend-game-invite-dismissed", inviteId: "invite-123" },
      { type: "room-created", code: "ABC123", seat: 0, token: "token", version: 1 },
      { type: "joined", code: "ABC123", seat: null, token: "", spectator: true, version: 1 },
      { type: "game-started", version: 1 },
      { type: "state", version: 1, view: gameView(), transition: { fromVersion: 0, kind: "forward", events: [{ kind: "move", from: { kind: "deck", seat: 0, position: "top" }, to: { kind: "hand", seat: 0 }, count: 1 }] }, playerProfiles, yourSeat: 0, legal: [{ kind: "play-card", instanceId: 1, pitchInstanceIds: [], boost: true }], actionCandidates: [{ kind: "play-card", instanceId: 2, pitchInstanceIds: [], pitchRequired: 4, deferPlayPresentation: true }], spectators: 2, lastActionAt: [0, 1], botGame: true },
      { type: "state", version: 3, view: gameView(), transition: { fromVersion: 2, kind: "replace", restoreVersion: 1, events: [] }, playerProfiles, yourSeat: 0, legal: [], lastActionAt: [0, 1] },
      { type: "state", version: 4, view: gameView(), playerProfiles, yourSeat: 1, legal: [], lastActionAt: [0, 1], soloGame: true, boardSeat: 0 },
      { type: "state", version: 5, view: gameView(), playerProfiles, yourSeat: 0, legal: [], lastActionAt: [0, 1], sandbox: true },
      { type: "spectators", count: 2, version: 1 },
      { type: "spectator-list", usernames: ["Alice", null], version: 1 },
      { type: "opponent-disconnected", version: 1 }, { type: "opponent-reconnected", version: 1 },
      { type: "emote", seat: 1, message: "Good game!" },
      { type: "emote", seat: 1, message: "No problem!" },
      { type: "spectator-kicked" },
      { type: "rooms", rooms: [{ code: "ABC123", format: "cc", heroes: ["A", null], createdAt: 1, spectateOnly: false, yours: true, cardPoolMode: "open" }] },
      { type: "room-info", room: { code: "ABC123", format: "silver-age", spectateOnly: true, yours: false, cardPoolMode: "future" } },
      { type: "queue-status", counts: {
        cc: { legal: { legal: 1, future: 0, open: 0 }, future: { legal: 0, future: 2, open: 0 }, open: { legal: 0, future: 0, open: 1 } },
        "silver-age": { legal: { legal: 0, future: 0, open: 0 }, future: { legal: 0, future: 0, open: 0 }, open: { legal: 0, future: 0, open: 0 } },
      } },
      { type: "queued", format: "silver-age" }, { type: "queue-left" }, { type: "match-timeout" },
      { type: "background-matchmaking", status: { state: "inactive" } },
      { type: "background-matchmaking", status: { state: "pending", format: "cc" } },
      { type: "background-matchmaking", status: { state: "searching", format: "silver-age" } },
      { type: "background-matchmaking", status: {
        state: "offer",
        format: "cc",
        roomCode: "ABC123",
        deadlineAt: 30_000,
        opponent: { username: "bob", heroId: "HERO1", heroName: "Bob Hero" },
        acceptedByYou: false,
        opponentAccepted: true,
      } },
      { type: "prep-state", version: 1, prep: {
        format: "cc", phase: "accept", yourSeat: 0,
        seats: [0, 1].map((seat) => ({
          username: `Player ${seat}`, heroId: `HERO${seat}`, heroName: `Hero ${seat}`,
          ready: false, arenaLocked: false, connected: true, accepted: false,
        })),
        die: { rolls: [3, 5], winner: 1 }, startPlayer: null,
        cardPoolMode: "open", sandbox: true, deadlineAt: 30_000, deadlinePhase: "accept",
      } },
      { type: "prep-state", version: 2, prep: {
        format: "cc", phase: "accept", yourSeat: 1, soloGame: true,
        seats: [0, 1].map((seat) => ({
          username: `Player ${seat}`, heroId: `HERO${seat}`, heroName: `Hero ${seat}`,
          ready: false, arenaLocked: false, connected: true, accepted: false,
        })),
        die: { rolls: [3, 5], winner: 1 }, startPlayer: null,
      } },
      { type: "left", playAgainSolo: { format: "silver-age", deckId: "deck", opponentDeckId: "precon-sba" } },
      { type: "left" }, { type: "left", playAgain: { format: "cc", deckId: "precon-asb", bot: "hala" } },
      { type: "error", code: "ROOM_NOT_FOUND", message: "gone" },
    ];
    for (const message of variants) {
      expect(decodeServerMessage(message)).not.toBeNull();
      expect(decodeServerMessage({ ...message, unknown: true })).toBeNull();
    }
    for (const playAgain of [
      { format: "cc", deckId: "precon-asb", bot: "nobody" },
      { format: "draft", deckId: "precon-asb", bot: "hala" },
      { format: "cc", bot: "hala" },
      { format: "cc", deckId: "precon-asb", bot: "hala", extra: true },
      { format: "cc", deckId: "precon-asb", bot: "hala", sandbox: true },
    ]) expect(decodeServerMessage({ type: "left", playAgain })).toBeNull();
    for (const playAgainSolo of [
      { format: "cc", deckId: "deck" },
      { format: "draft", deckId: "deck", opponentDeckId: "deck" },
      { format: "cc", deckId: "deck", opponentDeckId: "deck", bot: "hala" },
    ]) expect(decodeServerMessage({ type: "left", playAgainSolo })).toBeNull();
    expect(decodeServerMessage({
      type: "left",
      playAgain: { format: "cc", deckId: "precon-asb", bot: "hala" },
      playAgainSolo: { format: "cc", deckId: "deck", opponentDeckId: "deck" },
    })).toBeNull();
    expect(decodeServerMessage({ type: "state", version: 1, view: gameView(), playerProfiles, yourSeat: 0, legal: [], lastActionAt: [0, 1], soloGame: "yes" })).toBeNull();
    expect(decodeServerMessage({ type: "state", version: 1, view: gameView(), playerProfiles, yourSeat: 0, legal: [], lastActionAt: [0, 1], soloGame: true, boardSeat: 2 })).toBeNull();
    for (const sandbox of [false, "yes", 1]) {
      expect(decodeServerMessage({ type: "state", version: 1, view: gameView(), playerProfiles, yourSeat: 0, legal: [], lastActionAt: [0, 1], sandbox })).toBeNull();
    }
  });

  it("decodes arena stages and rejects premature reveals and malformed commitments", () => {
    const arena = { weaponIds: ["WTR001"], equipment: { head: "WTR002" } };
    expect(decodeClientMessage({ type: "present-arena", arena })).not.toBeNull();
    for (const invalid of [
      { ...arena, deck: [] }, { ...arena, weaponIds: ["a", "b", "c"] },
      { ...arena, equipment: { crown: "x" } }, { ...arena, equipment: { head: null } },
      { ...arena, weaponIds: ["x".repeat(300)] },
    ]) expect(decodeClientMessage({ type: "present-arena", arena: invalid })).toBeNull();
    const prep = {
      format: "cc", phase: "select-arena", yourSeat: 0,
      seats: [
        { username: "Alice", heroId: "HERO0", heroName: "Hero 0", ready: false, arenaLocked: true, connected: true },
        { username: "Bob", heroId: "HERO1", heroName: "Hero 1", ready: false, arenaLocked: false, connected: true },
      ],
      yourArena: arena, die: { rolls: [3, 5], winner: 1 }, startPlayer: 0,
    };
    const wire = (value: unknown) => ({ type: "prep-state", version: 1, prep: value });
    expect(decodeServerMessage(wire(prep))).not.toBeNull();
    expect(decodeServerMessage(wire({ ...prep, phase: "prepare" }))).toBeNull();
    expect(decodeServerMessage(wire({ ...prep, yourArena: { ...arena, extra: true } }))).toBeNull();
    expect(decodeServerMessage(wire({ ...prep, seats: [{ ...prep.seats[0], arena }, prep.seats[1]] }))).toBeNull();
    const revealed = { ...prep, phase: "select-deck", seats: prep.seats.map((s) => ({ ...s, arenaLocked: true, arena })) };
    expect(decodeServerMessage(wire(revealed))).not.toBeNull();
    expect(decodeServerMessage(wire({ ...revealed, deadlineAt: 1, deadlinePhase: "select-arena" }))).toBeNull();
    for (const invalid of [
      { ...prep, phase: { toString: "select-arena" } },
      { ...prep, startPlayer: null },
      { ...prep, yourArena: undefined },
      { ...prep, phase: "choose-first", startPlayer: null },
      { ...prep, phase: "waiting", die: null, startPlayer: null },
      { ...revealed, phase: "select-arena" },
      { ...revealed, startPlayer: null },
      { ...revealed, die: null },
      { ...revealed, seats: [revealed.seats[0], null] },
    ]) expect(decodeServerMessage(wire(invalid))).toBeNull();
  });

  it("rejects unknown fields, oversized collections, unsafe versions, and bad Boost", () => {
    expect(decodeServerMessage({ type: "auth-failed", why: "x" })).toBeNull();
    expect(decodeServerMessage({ type: "friend-presence", username: "Alice", presence: "busy" })).toBeNull();
    expect(decodeServerMessage({ type: "chat-message", message: { id: "1", friendUsername: "Alice", senderUsername: "Alice", text: "x".repeat(1_001), sentAt: 1, readAt: null } })).toBeNull();
    expect(decodeServerMessage({ type: "chat-history", username: "Alice", messages: [{ id: "unsafe", friendUsername: "Alice", senderUsername: "Alice", text: "hi", sentAt: 1, readAt: null }], hasMore: false })).toBeNull();
    expect(decodeClientMessage({ type: "leave-room", endGame: false })).toBeNull();
    expect(decodeServerMessage({ type: "rooms", rooms: Array(10_001).fill({}) })).toBeNull();
    expect(decodeServerMessage({ type: "game-started", version: 1.5 })).toBeNull();
    expect(decodeServerMessage({ type: "emote", seat: 2, message: "Hello!" })).toBeNull();
    expect(decodeServerMessage({ type: "emote", seat: 0, message: "custom text" })).toBeNull();
    expect(decodeServerMessage({ type: "state", version: 1, view: gameView(), playerProfiles, yourSeat: 0, legal: [{ kind: "play-card", instanceId: 1, pitchInstanceIds: [], boost: false }], lastActionAt: [0, 0] })).toBeNull();
    expect(decodeServerMessage({ type: "state", version: 1, view: gameView(), playerProfiles, yourSeat: 0, legal: [{ kind: "play-card", instanceId: 1, pitchInstanceIds: [], asInstant: true }], lastActionAt: [0, 0] })).not.toBeNull();
    expect(decodeServerMessage({ type: "state", version: 1, view: gameView(), playerProfiles, yourSeat: 0, legal: [{ kind: "play-card", instanceId: 1, pitchInstanceIds: [], asInstant: false }], lastActionAt: [0, 0] })).toBeNull();
    expect(decodeServerMessage({ type: "state", version: 1, view: gameView(), transition: { fromVersion: 0, kind: "replace", events: [{ kind: "move", from: null, to: { kind: "hand", seat: 0 }, count: 1 }] }, playerProfiles, yourSeat: 0, legal: [], lastActionAt: [0, 0] })).toBeNull();
    expect(decodeServerMessage({ type: "state", version: 2, view: gameView(), transition: { fromVersion: 1, kind: "forward", restoreVersion: 0, events: [] }, playerProfiles, yourSeat: 0, legal: [], lastActionAt: [0, 0] })).toBeNull();
    expect(decodeServerMessage({ type: "state", version: 2, view: gameView(), transition: { fromVersion: 1, kind: "replace", restoreVersion: -1, events: [] }, playerProfiles, yourSeat: 0, legal: [], lastActionAt: [0, 0] })).toBeNull();
    expect(decodeServerMessage({ type: "state", version: 1, view: gameView(), transition: { fromVersion: 0, kind: "forward", events: [{ kind: "move", from: { kind: "hand", seat: 0, position: "bottom" }, to: { kind: "deck", seat: 0, position: "bottom" }, count: 1 }] }, playerProfiles, yourSeat: 0, legal: [], lastActionAt: [0, 0] })).toBeNull();
  });

  it("accepts legal lists longer than a card zone and routes undecodable bot tasks to fallback", () => {
    // Four Gates, each with four pitches and 22 targets.
    const legal = Array.from({ length: 353 }, (_, index) => ({
      kind: "activate-ability", sourceInstanceId: 1, pitchInstanceIds: [2], pitchRequired: 1, targetCardInstanceId: index,
    }));
    const task = { type: "bot-task", code: "ABC123", version: 7, runtimeId: "a".repeat(64), botId: "levia", seat: 1, view: { ...gameView(), gameId: "ABC123" }, legal, delayMs: 1_000 };
    expect(decodeServerMessage({ type: "state", version: 1, view: gameView(), playerProfiles, yourSeat: 0, legal, actionCandidates: legal, lastActionAt: [0, 0] })).not.toBeNull();
    expect(decodeServerMessage(task)).not.toBeNull();
    expect(decodeServerMessage({ ...task, view: null })).toBeNull();
    expect(decodeBotTaskEnvelope({ ...task, view: null })).toEqual({ type: "bot-fallback-needed", code: "ABC123", version: 7, runtimeId: "a".repeat(64), delayMs: 1_000 });
    expect(decodeBotTaskEnvelope({ ...task, code: "abc" })).toBeNull();
  });
});

describe("game clock decoding", () => {
  const summary = { seatMs: [9_000, 6_000] };

  it("decodes the persisted room clock exhaustively", () => {
    const clock = { awaiting: 1, since: 1_700_000_000_000, seatMs: [9_000, 6_000] };
    expect(decodeRoomClock(clock)).toEqual(clock);
    expect(decodeRoomClock({ ...clock, awaiting: null })).not.toBeNull();
    expect(decodeRoomClock({ ...clock, awaiting: 2 })).toBeNull();
    expect(decodeRoomClock({ ...clock, since: -1 })).toBeNull();
    expect(decodeRoomClock({ ...clock, seatMs: [1.5, 0] })).toBeNull();
    expect(decodeRoomClock({ ...clock, extra: true })).toBeNull();
    const { since: _since, ...withoutSince } = clock;
    expect(decodeRoomClock(withoutSince)).toBeNull();
  });

  it("decodes the final clock summary", () => {
    expect(decodeGameClockSummary(summary)).toEqual(summary);
    expect(decodeGameClockSummary({ ...summary, awaiting: null })).toBeNull();
    expect(decodeGameClockSummary({ seatMs: [0] })).toBeNull();
  });

  it("accepts an optional clock on state messages", () => {
    const base = { type: "state", version: 1, view: gameView(), playerProfiles, yourSeat: null, legal: [], lastActionAt: [0, 0] };
    const live = { awaiting: 0, seatMs: [1_000, 0] };
    expect(decodeServerMessage(base)).not.toBeNull();
    expect(decodeServerMessage({ ...base, clock: live })).not.toBeNull();
    expect(decodeServerMessage({ ...base, clock: { ...live, awaiting: null } })).not.toBeNull();
    expect(decodeServerMessage({ ...base, clock: { seatMs: [0, 0] } })).toBeNull();
    expect(decodeServerMessage({ ...base, clock: { ...live, since: 1 } })).toBeNull();
    expect(decodeServerMessage({ ...base, clock: { ...live, seatMs: [-1, 0] } })).toBeNull();
  });

  it("keeps a replay's final clock and accepts replays without one", () => {
    const frames = [{ view: gameView(), transition: null }];
    expect(decodeReplayFile({ version: 2, seat: 0, clock: summary, frames })).toMatchObject({ clock: summary });
    expect(decodeReplayFile({ version: 3, seat: 0, clock: summary, frames, notes: [] })).toMatchObject({ clock: summary });
    expect(decodeReplayFile({ version: 2, seat: 0, frames })).not.toHaveProperty("clock");
    expect(decodeReplayFile({ version: 2, seat: 0, clock: { seatMs: null }, frames })).toBeNull();
    expect(decodeReplayFile({ version: 1, seat: 0, clock: summary, views: [gameView()] })).toBeNull();
  });
});

describe("replays and HTTP responses", () => {
  it("accepts only exact initial replay frames", () => {
    expect(decodeReplayFile({ version: 1, seat: 0, views: [gameView()] })).not.toBeNull();
    expect(decodeReplayFile({ version: 2, seat: 0, frames: [
      { view: gameView(), transition: null },
      { view: { ...gameView(), turn: 2 }, transition: { kind: "forward", events: [{ kind: "move", from: { kind: "deck", seat: 0 }, to: { kind: "hand", seat: 0 }, count: 1 }] } },
    ] })).not.toBeNull();
    expect(decodeReplayFile({ version: 3, seat: 0, frames: [
      { view: gameView(), transition: null },
      { view: { ...gameView(), turn: 2 }, transition: null },
    ], notes: [{ frame: 1, text: "Reconsider this block." }] })).toMatchObject({
      version: 3,
      notes: [{ frame: 1, text: "Reconsider this block." }],
    });
    expect(decodeReplayFile({ version: 2, seat: 0, views: [gameView()] })).toBeNull();
    expect(decodeReplayFile({ version: 3, seat: 0, frames: [
      { view: gameView(), transition: null },
    ], notes: [{ frame: 1, text: "Out of range" }] })).toBeNull();
    expect(decodeReplayFile({ version: 3, seat: 0, frames: [
      { view: gameView(), transition: null },
    ], notes: [{ frame: 0, text: "First" }, { frame: 0, text: "Duplicate" }] })).toBeNull();
    expect(decodeReplayFile({ version: 1, seat: 0, views: [gameView()], extra: true })).toBeNull();
    expect(decodeReplayFile({ version: 1, seat: 0, views: Array(10_001).fill(gameView()) })).toBeNull();
  });

  it("keeps legacy string-only replay frames compatible", () => {
    const decoded = decodeReplayFile({ version: 1, seat: 0, views: [gameView()] });
    expect(decoded).not.toBeNull();
    expect(decoded?.version === 1 ? decoded.views[0]?.logEntries : undefined).toBeUndefined();
  });

  it("decodes every HTTP response shape with exact keys and bounds", () => {
    expect(decodeApiError({ ok: false, error: "bad" })).not.toBeNull();
    expect(decodeOkResponse({ ok: true })).not.toBeNull();
    expect(decodeReplayNotesResponse({
      ok: true,
      notes: [
        { frame: 0, roomVersion: 12, text: "Live thought" },
        { frame: 2, text: "Final thought" },
      ],
    })).not.toBeNull();
    expect(decodeReplayNotesResponse({
      ok: true,
      notes: [{ frame: 0, text: "First" }, { frame: 0, text: "Duplicate" }],
    })).toBeNull();
    expect(decodeReplayNotesResponse({
      ok: true,
      notes: [{ frame: 0, text: "Note", opponent: true }],
    })).toBeNull();
    expect(decodeReplayNoteInput({
      roomCode: "abc123",
      roomVersion: 12,
      frame: 0,
      text: "  Live thought  ",
    })).toEqual({ roomCode: "ABC123", roomVersion: 12, frame: 0, text: "Live thought" });
    expect(decodeReplayNoteInput({
      replayId: "0123456789abcdef01234567",
      frame: 2,
      text: "",
    })).not.toBeNull();
    expect(decodeReplayNoteInput({
      replayId: "0123456789abcdef01234567",
      roomCode: "ABC123",
      frame: 0,
      text: "Invalid mixed target",
    })).toBeNull();
    expect(decodeLoginResponse({ ok: true, token: "token", username: "alice" })).not.toBeNull();
    expect(decodeStatsResponse({ ok: true, inGame: 1, openRooms: 2 })).not.toBeNull();
    expect(decodeBugReportResponse({ ok: true, reportId: "report-id" })).not.toBeNull();
    expect(decodePlayerReportResponse({ ok: true, reportId: "report-id" })).not.toBeNull();
    expect(decodePlayerReportResponse({ ok: true, reportId: "report-id", reason: "stalling" })).toBeNull();
    expect(decodeBugReportNotificationsResponse({
      ok: true,
      notifications: [{ reportId: "report-id", fixedAt: 123 }],
    })).toEqual({
      ok: true,
      notifications: [{ reportId: "report-id", fixedAt: 123 }],
    });
    const clarification = { reportId: "report-id", fixedAt: null, closedAt: 123, message: "This is intended behavior." };
    expect(decodeBugReportNotificationsResponse({ ok: true, notifications: [clarification] }))
      .toEqual({ ok: true, notifications: [clarification] });
    for (const notification of [
      { ...clarification, message: "x".repeat(2001) },
      { ...clarification, message: "" },
      { ...clarification, message: 123 },
      { ...clarification, closedAt: -1 },
      { ...clarification, fixedAt: 123 },
      { reportId: "report-id", fixedAt: null },
    ]) {
      expect(decodeBugReportNotificationsResponse({ ok: true, notifications: [notification] })).toBeNull();
    }
    expect(decodeDecksResponse({
      ok: true,
      decks: [{ ...summary, bannedCards: ["Art of War"], futureCards: ["Tomorrow's Attack"] }],
      plays: [{ deckId: summary.id, playedAt: 123 }],
    })).not.toBeNull();
    expect(decodeDecksResponse({
      ok: true,
      decks: [{
        ...summary,
        constructionIssues: [
          { kind: "too-many-copies", cardName: "Wounded Bull", count: 3, limit: 2 },
          { kind: "pool-too-large", count: 60, limit: 55 },
        ],
      }],
      plays: [],
    })).not.toBeNull();
    expect(decodeDecksResponse({
      ok: true,
      decks: [{ ...summary, constructionIssues: [{ kind: "pool-too-large", count: 60 }] }],
      plays: [],
    })).toBeNull();
    expect(decodeDecksResponse({ ok: true, decks: [], plays: [{ deckId: "precon-sba", playedAt: -1 }] })).toBeNull();
    expect(decodeDecksResponse({ ok: true, decks: [] })).toBeNull();
    const withArt = (art: unknown) => decodeDeckResponse({ ok: true, deck: { ...summary, art } });
    expect(withArt({ highestRarity: true, picks: { WTR159: "ANQ000-MV", DYN234: "standard" } })).not.toBeNull();
    expect(withArt({ highestRarity: true, picks: { WTR159: "../evil" } })).toBeNull();
    expect(withArt({ highestRarity: "yes", picks: {} })).toBeNull();
    expect(withArt({ highestRarity: false })).toBeNull();
    expect(decodeDeckResponse({ ok: true, deck: { ...summary, art: undefined } })).toBeNull();
    expect(decodeDeckArtRequest({ id: "deck-id", art: { highestRarity: false, picks: {} } })).not.toBeNull();
    expect(decodeDeckArtRequest({ id: "deck-id", art: { highestRarity: false, picks: {} }, extra: 1 })).toBeNull();
    expect(decodeDeckResponse({ ok: true, deck: summary })).not.toBeNull();
    expect(decodeDeckDetailResponse({
      ok: true,
      deck: {
        ...summary,
        decklist: pool,
        matchups: [{
          id: "bravo-plan",
          name: "Into Bravo",
          heroIdentifiers: ["bravo_showstopper"],
          preferredTurnOrder: "second",
          notes: "Keep defense reactions.",
        }],
        selectedMatchupId: "bravo-plan",
      },
    })).not.toBeNull();
    const withPins = (fabraryArt: unknown) =>
      decodeDeckDetailResponse({ ok: true, deck: { ...summary, decklist: pool, fabraryArt } });
    expect(withPins({ HNT215: "FAB294-MV" })).toMatchObject({ deck: { fabraryArt: { HNT215: "FAB294-MV" } } });
    expect(withPins({ HNT215: "../evil" })).toBeNull();
    expect(decodeDeckInvalidResponse({ ok: false, errors: ["bad"], missing: [], unimplemented: [] })).not.toBeNull();
    expect(decodeAccountCosmeticsResponse({
      ok: true,
      availableBadges: ["early-tester"],
      selectedBadge: "early-tester",
      playmat: "monarch",
    })).not.toBeNull();
    expect(decodeAccountCosmeticsResponse({
      ok: true,
      availableBadges: [],
      selectedBadge: "early-tester",
      playmat: null,
    })).toBeNull();
    expect(decodeAccountCosmeticsResponse({
      ok: true,
      availableBadges: [],
      selectedBadge: null,
      playmat: "Bad Mat",
    })).toBeNull();
    expect(decodeAccountEmailResponse({ ok: true, available: true, email: null, pendingEmail: "a@b.io" }))
      .toEqual({ ok: true, available: true, email: null, pendingEmail: "a@b.io" });
    expect(decodeAccountEmailResponse({ ok: true, available: true, email: "", pendingEmail: null })).toBeNull();
    expect(decodeAccountEmailResponse({ ok: true, available: true, email: `${"a".repeat(250)}@b.io`, pendingEmail: null }))
      .toBeNull();
    expect(decodeAccountEmailResponse({ ok: true, available: "yes", email: null, pendingEmail: null })).toBeNull();
    const achievements = {
      ok: true,
      unlocks: [{ id: "big-turn", unlockedAt: 123, roomCode: "ABC123" }],
      percentages: [
        "first-victory", "first-pvp-win", "first-bot-win", "big-turn", "relentless-victory",
        "full-hand", "overkill", "healthy-victory", "last-life",
        "five-strike-turn", "iron-wall", "second-wind", "long-game", "against-the-odds", "empty-tank",
        "beat-bravo", "beat-briar", "beat-kayo", "beat-cindra", "beat-ira", "beat-hala",
        "beat-jarl", "beat-levia", "beat-starvo", "beat-boltyn", "beat-ira-sage", "beat-aurora", "beat-dorinthea", "beat-fang", "beat-gravy",
      ].map((id) => ({ id, percent: 12.5 })),
    };
    for (const id of [
      "full-hand", "overkill", "healthy-victory", "last-life",
      "five-strike-turn", "iron-wall", "second-wind", "long-game", "against-the-odds", "empty-tank",
    ]) {
      expect(decodeAchievementsResponse({ ...achievements, unlocks: [
        { id, unlockedAt: 123, roomCode: "ABC123" },
      ] })).not.toBeNull();
    }
    expect(ACTIVE_ACHIEVEMENT_IDS).not.toContain("beat-starvo");
    expect(ACTIVE_ACHIEVEMENT_IDS).toContain("beat-levia");
    expect(decodeAchievementsResponse(achievements)).not.toBeNull();
    expect(decodeAchievementsResponse({ ...achievements, unlocks: [
      { id: "beat-levia", unlockedAt: 123, roomCode: "ABC123" },
    ] })).not.toBeNull();
    expect(decodeAchievementsResponse({ ...achievements, unlocks: [
      { id: "beat-starvo", unlockedAt: 123, roomCode: "ABC123" },
    ] })).not.toBeNull();
    expect(decodeAchievementsResponse({ ...achievements, unlocks: [
      { id: "big-turn", unlockedAt: 123, roomCode: "ABC123", secret: true },
    ] })).toBeNull();
    expect(decodeAccountExportResponse({
      ok: true,
      export: {
        exportedAt: "2026-01-01T00:00:00.000Z",
        account: {
          username: "alice", createdAt: 1, earlyTester: true, supporterUntil: null, selectedBadge: "early-tester", playmat: "monarch",
          betaTester: false, email: null, pendingEmail: null,
        },
        decks: [{
          id: summary.id,
          name: summary.name,
          format: summary.format,
          fabraryUrl: summary.fabraryUrl,
          decklist: pool,
          art: summary.art,
          heroName: summary.heroName,
          createdAt: 1,
          updatedAt: summary.updatedAt,
        }],
        deckPlays: [{ deckId: summary.id, playedAt: 2 }],
        rooms: [{ code: "ABC123", format: "cc", status: "playing", winner: null, createdAt: 1, seat: 0, cardPoolMode: "open" }],
        matchmaking: {
          format: "silver-age",
          deckId: "precon-ira",
          retainedRoomCode: "ABC123",
          joinedAt: 2,
          mode: "background",
          sourceRoomCode: "BOT123",
          pendingOfferRoomCode: "ABC123",
          avoidedRoomCodes: ["OLD123"],
          avoidedUserIds: [3],
          avoidedHeroes: ["ASR001"],
          pendingBotStart: {
            format: "silver-age",
            deckId: "precon-ira",
            bot: "briar",
            cardPoolMode: "legal",
            requestedAt: 2,
            candidates: [{ candidateUserId: 2, ordinal: 0, attempted: false, skipped: false }],
          },
          offer: { roomCode: "ABC123", opponentUserId: 2, createdAt: 3 },
        },
        bugReports: [{
          id: "report-id",
          roomCode: "ABC123",
          roomVersion: 2,
          rulesetVersion: "rules-a",
          description: "The attack resolved incorrectly.",
          createdAt: 2,
          fixedAt: null,
          closedAt: null,
          dismissedAt: null,
        }],
        playerReports: [{
          id: "player-report-id",
          source: "game",
          roomCode: "ABC123",
          roomVersion: 2,
          reportedUsername: "bob",
          reason: "stalling",
          details: "",
          includesChat: false,
          createdAt: 2,
        }, {
          id: "chat-report-id",
          source: "chat",
          roomCode: null,
          roomVersion: null,
          reportedUsername: "bob",
          reason: "harassment",
          details: "",
          includesChat: true,
          createdAt: 3,
        }],
        gameDays: [1_700_006_400_000],
        achievements: [],
        replays: [{
          id: "replay-id",
          finishedAt: 3,
          expiresAt: 4,
          favorite: true,
          share: { visibility: "friends", includeNotes: false },
          replay: { version: 1, seat: 0, views: [gameView()] },
        }],
        matches: [{
          id: "abcdefabcdefabcdefabcdef",
          format: "cc",
          yourSeat: 0,
          winner: 0,
          endReason: "concede",
          finishedAt: 3,
          players: [
            { heroId: "H1", controller: "human", username: "alice", bot: null, deckName: "Mine" },
            { heroId: "H2", controller: "human", username: null, bot: null, deckName: null },
          ],
          replay: null,
        }],
        heroRecords: [{
          heroId: "H1", opponentKind: "player", format: "cc",
          games: 1, wins: 1, losses: 0, draws: 0, ended: 0, lastPlayedAt: 3,
        }],
        matchupRecords: [{
          heroId: "H1", opponentHeroId: "H2", opponentKind: "player", format: "cc",
          games: 1, wins: 1, losses: 0, draws: 0,
        }],
        friends: [{ username: "Bob", friendsSince: 1 }],
        friendRequests: [{ username: "Carol", direction: "outgoing", createdAt: 2 }],
        friendMessages: [{ id: "1", friendUsername: "Bob", senderUsername: "alice", text: "hello", sentAt: 3, readAt: null }],
        leagues: [],
        kofiPayments: [{ paidAt: 3, tierName: "Monthly" }],
      },
    })).not.toBeNull();
    const replaySummary = {
      id: "replay-id",
      format: "cc",
      heroIds: ["HERO0", "HERO1"],
      yourSeat: 0,
      winner: 1,
      finishedAt: 3,
      expiresAt: 4,
      frameCount: 2,
      favorite: false,
      share: null,
    };
    expect(decodeReplaysResponse({ ok: true, replays: [replaySummary] })).not.toBeNull();
    expect(decodeReplaysResponse({ ok: true, replays: [{ ...replaySummary, sandbox: true }] })?.replays[0]?.sandbox)
      .toBe(true);
    expect(decodeReplaysResponse({ ok: true, replays: [{ ...replaySummary, sandbox: false }] })).toBeNull();
    const share = { token: "AbCdEfGhIjKlMnOpQr_-12", visibility: "public", includeNotes: true };
    expect(decodeReplaysResponse({ ok: true, replays: [{ ...replaySummary, share }] })).not.toBeNull();
    expect(decodeReplaysResponse({
      ok: true,
      replays: [{ ...replaySummary, share: { ...share, token: "short" } }],
    })).toBeNull();
    expect(decodeReplaysResponse({
      ok: true,
      replays: [{ ...replaySummary, share: { ...share, visibility: "everyone" } }],
    })).toBeNull();
    expect(decodeReplayShareInput({ replayId: "aabbccddeeff001122334455", visibility: "friends", includeNotes: false }))
      .toEqual({ replayId: "aabbccddeeff001122334455", visibility: "friends", includeNotes: false });
    expect(decodeReplayShareInput({ replayId: "../x", visibility: "friends", includeNotes: false })).toBeNull();
    expect(decodeReplayShareInput({ replayId: "aabbccddeeff001122334455", visibility: "friends" })).toBeNull();
    const shared = {
      ok: true,
      replay: { version: 1, seat: 0, views: [gameView()] },
      shared: { ownerUsername: "alice", visibility: "friends", notes: [{ frame: 0, text: "look" }] },
    };
    expect(decodeSharedReplayResponse(shared)?.shared.notes).toEqual([{ frame: 0, text: "look" }]);
    expect(decodeSharedReplayResponse({
      ...shared,
      shared: { ...shared.shared, notes: [{ frame: 0, text: "live", roomVersion: 3 }] },
    })).toBeNull();
    expect(decodeSharedReplayDenialResponse({ ok: false, error: "sign in", code: "AUTH_REQUIRED" }))
      .toEqual({ ok: false, error: "sign in", code: "AUTH_REQUIRED" });
    expect(decodeSharedReplayDenialResponse({ ok: false, error: "no", code: "FORBIDDEN" })).toBeNull();
    expect(decodeReplaysResponse({
      ok: true,
      replays: [{ ...replaySummary, winner: null }],
    })).not.toBeNull();
    expect(decodeReplayResponse({ ok: true, replay: { version: 1, seat: 0, views: [gameView()] } })).not.toBeNull();
    const exactResponseCases = [
      [decodeApiError, { ok: false, error: "bad" }],
      [decodeOkResponse, { ok: true }],
      [decodeLoginResponse, { ok: true, token: "token", username: "alice" }],
      [decodeStatsResponse, { ok: true, inGame: 1, openRooms: 2 }],
      [decodeBugReportResponse, { ok: true, reportId: "report-id" }],
      [decodeBugReportNotificationsResponse, {
        ok: true,
        notifications: [{ reportId: "report-id", fixedAt: 123 }],
      }],
      [decodeDecksResponse, { ok: true, decks: [summary], plays: [] }],
      [decodeDeckResponse, { ok: true, deck: summary }],
      [decodeDeckDetailResponse, { ok: true, deck: { ...summary, decklist: pool } }],
      [decodeDeckInvalidResponse, { ok: false, errors: ["bad"], missing: [], unimplemented: [] }],
      [decodeAccountCosmeticsResponse, {
        ok: true,
        availableBadges: ["early-tester"],
        selectedBadge: "early-tester",
        playmat: null,
      }],
      [decodeAccountEmailResponse, { ok: true, available: true, email: "a@b.io", pendingEmail: null }],
      [decodeAccountExportResponse, {
        ok: true,
        export: {
          exportedAt: "2026-01-01T00:00:00.000Z",
          account: { username: "alice", createdAt: 1, earlyTester: true, selectedBadge: "early-tester", betaTester: false, email: null, pendingEmail: null },
          decks: [],
          deckPlays: [],
          rooms: [],
          matchmaking: null,
          bugReports: [],
          playerReports: [],
          gameDays: [],
          achievements: [],
          replays: [],
          friends: [],
          friendRequests: [],
          friendMessages: [],
          leagues: [],
        },
      }],
      [decodeReplaysResponse, { ok: true, replays: [replaySummary] }],
      [decodeReplayShareResponse, { ok: true, share }],
      [decodeSharedReplayResponse, shared],
      [decodeReplayResponse, { ok: true, replay: { version: 1, seat: 0, views: [gameView()] } }],
    ] as const;
    for (const [decode, response] of exactResponseCases) {
      expect(decode({ ...response, unknown: true })).toBeNull();
    }
    expect(decodeStatsResponse({ ok: true, inGame: -1, openRooms: 2 })).toBeNull();
    expect(decodeDecksResponse({ ok: true, decks: Array(1_001).fill(summary), plays: [] })).toBeNull();
    expect(decodeDeckDetailResponse({ ok: true, deck: { ...summary, decklist: { ...pool, nested: {} } } })).toBeNull();
    expect(decodeDeckDetailResponse({
      ok: true,
      deck: {
        ...summary,
        decklist: pool,
        matchups: [{ id: "plan", name: "Plan", preferredTurnOrder: "sometimes" }],
      },
    })).toBeNull();
  });
});

describe("match history decoders", () => {
  const participant = { heroId: "H1", controller: "human", username: "alice", bot: null, deckName: null };
  const bot = { heroId: "H2", controller: "bot", username: "Bravo Bot", bot: "bravo", deckName: "Flarvo" };
  const match = {
    id: "abcdefabcdefabcdefabcdef",
    format: "silver-age",
    yourSeat: 0,
    winner: 1,
    endReason: "lethal",
    finishedAt: 1_700_000_000_000,
    players: [participant, bot],
    replay: { id: "abcdefabcdefabcdefabcdef", expiresAt: 1_700_600_000_000, favorite: false },
  };

  const page = { ok: true, matches: [match], nextCursor: null };

  it("accepts a match page and rejects malformed entries", () => {
    expect(decodeMatchesResponse({ ok: true, matches: [match], nextCursor: null })).not.toBeNull();
    expect(decodeMatchesResponse({ ok: true, matches: [{ ...match, replay: null, endReason: null }], nextCursor: "17.abcdefabcdefabcdefabcdef" })).not.toBeNull();
    expect(decodeMatchesResponse({ ok: true, matches: [match], nextCursor: "bad cursor" })).toBeNull();
    expect(decodeMatchesResponse({ ...page, matches: [{ ...match, endReason: "timeout" }] })).toBeNull();
    expect(decodeMatchesResponse({ ...page, matches: [{ ...match, format: "classic-battles" }] })).toBeNull();
    expect(decodeMatchesResponse({ ok: true, matches: [{ ...match, players: [participant] }], nextCursor: null })).toBeNull();
    expect(decodeMatchesResponse({ ok: true, matches: [{ ...match, players: [{ ...participant, bot: "bravo" }, bot] }], nextCursor: null })).toBeNull();
    expect(decodeMatchesResponse({ ok: true, matches: [{ ...match, players: [participant, { ...bot, bot: "unknown" }] }], nextCursor: null })).toBeNull();
    expect(decodeMatchesResponse({ ok: true, matches: [{ ...match, extra: 1 }], nextCursor: null })).toBeNull();
    expect(decodeMatchesResponse({ ok: true, matches: [match] })).toBeNull();
  });

  it("accepts counter rows whose totals agree and rejects the rest", () => {
    const hero = {
      heroId: "H1", opponentKind: "bot", format: "cc",
      games: 3, wins: 1, losses: 1, draws: 0, ended: 1, lastPlayedAt: 5,
    };
    const matchup = { heroId: "H1", opponentHeroId: "H2", opponentKind: "player", format: "cc", games: 2, wins: 1, losses: 1, draws: 0 };
    expect(decodeMatchRecordsResponse({ ok: true, heroes: [hero], matchups: [matchup] })).not.toBeNull();
    expect(decodeMatchRecordsResponse({ ok: true, heroes: [], matchups: [] })).not.toBeNull();
    expect(decodeMatchRecordsResponse({ ok: true, heroes: [{ ...hero, games: 4 }], matchups: [] })).toBeNull();
    expect(decodeMatchRecordsResponse({ ok: true, heroes: [{ ...hero, opponentKind: "human" }], matchups: [] })).toBeNull();
    expect(decodeMatchRecordsResponse({ ok: true, heroes: [{ ...hero, format: "classic-battles" }], matchups: [] })).toBeNull();
    expect(decodeMatchRecordsResponse({ ok: true, heroes: [], matchups: [{ ...matchup, wins: -1 }] })).toBeNull();
    expect(decodeMatchRecordsResponse({ ok: true, heroes: [], matchups: [{ ...matchup, games: 3 }] })).toBeNull();
    expect(decodeMatchRecordsResponse({ ok: true, heroes: [] })).toBeNull();
  });
});

describe("replay pending achievements", () => {
  it("decodes only known history checks per seat", () => {
    expect(decodeReplayPendingAchievements({ "0": ["full-hand"], "1": ["against-the-odds", "full-hand"] }))
      .toEqual({ 0: ["full-hand"], 1: ["against-the-odds", "full-hand"] });
    for (const invalid of [
      null, [], "full-hand", { "2": ["full-hand"] }, { "0": [] }, { "0": ["full-hand", "full-hand"] },
      { "0": ["big-turn"] }, { "0": "full-hand" }, { "0": ["full-hand"], extra: true },
    ]) {
      expect(decodeReplayPendingAchievements(invalid)).toBeNull();
    }
  });
});

describe("account playmats", () => {
  it("bounds playmat refs to short lowercase ids", () => {
    expect(playmatRef("map-of-rathe")).toBe(true);
    expect(playmatRef("Map of Rathe")).toBe(false);
    expect(playmatRef("")).toBe(false);
    expect(playmatRef("a".repeat(41))).toBe(false);
    expect(playmatRef(null)).toBe(false);
  });
});
