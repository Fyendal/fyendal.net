import type { ClientBotTask, BotWorkerResponse } from "@fyendal/shared";
import { MANUAL_MOVE_DESTINATIONS, STANDARD_CARD_ART } from "@fyendal/shared";
import { decodeSerializedStateEnvelope } from "./simulationState.js";
import type {
  AttackQueueEntryView,
  BotOpponent,
  CardPoolMode,
  CardView,
  ChainAdditionalTargetView,
  ChatMessage,
  CombatValueModifierView,
  ClientMessage,
  SeatStandingOrder,
  SeatStandingOrders,
  DeckArt,
  DeckPool,
  DefenderDefenseView,
  EffectLifetime,
  Format,
  GameIntent,
  GameLogEvent,
  ManualEdit,
  ReactionDefenseView,
  GameLogViewEntry,
  GameMessage,
  GameMessageValue,
  GameStatsView,
  GameClockSummary,
  GameClockView,
  RoomClock,
  GameTransitionMove,
  GameTransitionView,
  GameTurnStatsView,
  GameView,
  GlobalNotice,
  LeagueAction,
  LeagueAvailabilityRequest,
  LeagueAvailabilityWindow,
  LeagueJoinPreview,
  LeagueJoinRequest,
  LeagueMatchRequest,
  LeagueMatchResult,
  LeagueMatchStatus,
  LeagueMatchView,
  LeagueMembership,
  LeagueBracketPlayer,
  LeagueBracketView,
  LeagueStandingView,
  LeaguePairingNote,
  LeagueProposeRequest,
  LeagueTimeRange,
  LeagueStage,
  LeagueStatus,
  VersionUpdateNotice,
  FriendGameInvite,
  FriendRequestSummary,
  FriendSummary,
  OnHitEffectView,
  OnHitImpactView,
  PassUntilMode,
  PendingDecision,
  PlayerBadge,
  PlayerReportReason,
  PlayerReportSource,
  PlayerView,
  PrepView,
  MatchPrepPhase,
  PresentedArena,
  RevealedArena,
  ReplayFile,
  ReplayNote,
  RoomSummary,
  ServerMessage,
  StateFrame,
  StateMessage,
  PlayerTurnFactsView,
  TurnFactsView,
  TurnTriggerChoiceOption,
  TurnTriggerChoiceView,
  TurnTriggerView,
} from "@fyendal/shared";

type JsonObject = Record<string, unknown>;
type Decoder<T> = (value: unknown) => T | null;

export interface ApiError { ok: false; error: string }
export interface OkResponse { ok: true }
export interface LoginResponse { ok: true; token: string; username: string }
export interface StatsResponse { ok: true; inGame: number; openRooms: number }
export interface GlobalNoticeResponse { ok: true; notice: GlobalNotice | null }
export interface VersionUpdateNoticeResponse { ok: true; notice: VersionUpdateNotice | null }
export const MAX_VERSION_UPDATE_MARKDOWN_LENGTH = 10_000;

export function decodeVersionUpdateNotice(value: unknown): VersionUpdateNotice | null {
  const notice = object(value);
  const legacy = notice !== null && !Object.hasOwn(notice, "publishedAt");
  const publishedAt = legacy ? null : notice?.publishedAt;
  if (!notice || !exactKeys(notice, legacy
    ? ["id", "version", "markdown"]
    : ["id", "version", "markdown", "publishedAt"])
    || !id(notice.id) || !string(notice.version, 80, false) || !notice.version.trim()
    || !string(notice.markdown, MAX_VERSION_UPDATE_MARKDOWN_LENGTH, false)
    || !notice.markdown.trim()
    || !(publishedAt === null || (nonNegativeInteger(publishedAt)
      && publishedAt <= 8_640_000_000_000_000))) return null;
  return { id: notice.id, version: notice.version, markdown: notice.markdown,
    publishedAt };
}

export function decodeVersionUpdateNoticeResponse(value: unknown): VersionUpdateNoticeResponse | null {
  const data = object(value);
  if (!data || !exactKeys(data, ["ok", "notice"]) || data.ok !== true) return null;
  if (data.notice === null) return { ok: true, notice: null };
  const notice = decodeVersionUpdateNotice(data.notice);
  return notice ? { ok: true, notice } : null;
}

/** An image a version update notice may display. Screenshots ship with the
 * client under `/updates/` and encode their intrinsic size in the file name so
 * the notice can reserve layout space before they load. */
export interface VersionUpdateImage {
  kind: "screenshot" | "card";
  src: string;
  width: number;
  height: number;
  /** CSS width from a `#w=<px>` fragment; null keeps the default size. */
  displayWidth: number | null;
}

const VERSION_UPDATE_SCREENSHOT =
  /^\/updates\/[a-z0-9]+(?:-[a-z0-9]+)*\/[a-z0-9]+(?:-[a-z0-9]+)*\.([1-9]\d{1,3})x([1-9]\d{1,3})\.(?:webp|png|jpg|avif)$/;
const VERSION_UPDATE_CARD = /^https:\/\/content\.fabrary\.net\/cards\/[A-Z0-9]{3,12}(?:[-_][A-Z0-9]{1,8})?\.webp$/;
const MAX_VERSION_UPDATE_IMAGE_SIDE = 4096;
/** Fabrary card objects are 450x628. */
const CARD_IMAGE_WIDTH = 450;
const CARD_IMAGE_HEIGHT = 628;

const VERSION_UPDATE_DISPLAY_WIDTH = /^w=([1-9]\d{1,3})$/;
const MIN_VERSION_UPDATE_DISPLAY_WIDTH = 40;
const MAX_VERSION_UPDATE_DISPLAY_WIDTH = 2000;

export function decodeVersionUpdateImageSource(value: unknown): VersionUpdateImage | null {
  if (!string(value, 300, false)) return null;
  const hash = value.indexOf("#");
  const src = hash === -1 ? value : value.slice(0, hash);
  let displayWidth: number | null = null;
  if (hash !== -1) {
    const fragment = VERSION_UPDATE_DISPLAY_WIDTH.exec(value.slice(hash + 1));
    if (!fragment) return null;
    displayWidth = Number(fragment[1]);
    if (displayWidth < MIN_VERSION_UPDATE_DISPLAY_WIDTH || displayWidth > MAX_VERSION_UPDATE_DISPLAY_WIDTH) return null;
  }
  if (VERSION_UPDATE_CARD.test(src)) {
    return { kind: "card", src, width: CARD_IMAGE_WIDTH, height: CARD_IMAGE_HEIGHT, displayWidth };
  }
  const screenshot = VERSION_UPDATE_SCREENSHOT.exec(src);
  if (!screenshot) return null;
  const width = Number(screenshot[1]);
  const height = Number(screenshot[2]);
  if (width > MAX_VERSION_UPDATE_IMAGE_SIDE || height > MAX_VERSION_UPDATE_IMAGE_SIDE) return null;
  return { kind: "screenshot", src, width, height, displayWidth };
}

export const MAX_GLOBAL_NOTICE_LENGTH = 1_000;

export function decodeGlobalNotice(value: unknown): GlobalNotice | null {
  const notice = object(value);
  if (!notice || !exactKeys(notice, ["id", "message", "expiresAt"])
    || !id(notice.id) || !string(notice.message, MAX_GLOBAL_NOTICE_LENGTH, false)
    || notice.message.trim().length === 0
    || !(notice.expiresAt === null || (nonNegativeInteger(notice.expiresAt)
      && notice.expiresAt <= 8_640_000_000_000_000))) return null;
  return { id: notice.id, message: notice.message, expiresAt: notice.expiresAt };
}

export function decodeGlobalNoticeResponse(value: unknown): GlobalNoticeResponse | null {
  const data = object(value);
  if (!data || !exactKeys(data, ["ok", "notice"]) || data.ok !== true) return null;
  if (data.notice === null) return { ok: true, notice: null };
  const notice = decodeGlobalNotice(data.notice);
  return notice ? { ok: true, notice } : null;
}
export interface DeckSummary {
  id: string;
  name: string;
  format: Format;
  fabraryUrl: string | null;
  heroName: string;
  deckSize: number;
  updatedAt: number;
  /** Current legality hints; omitted when the corresponding list is empty. */
  bannedCards?: string[];
  futureCards?: string[];
  /** Deckbuilding limits the pool exceeds; only the open card pool waives them. */
  constructionIssues?: DeckConstructionIssue[];
  art: DeckArt;
}
export type DeckConstructionIssue =
  | { kind: "too-many-copies"; cardName: string; count: number; limit: number }
  | { kind: "pool-too-large"; count: number; limit: number };
export interface DeckPlay { deckId: string; playedAt: number }
export interface DecksResponse { ok: true; decks: DeckSummary[]; plays: DeckPlay[] }
export interface DeckResponse { ok: true; deck: DeckSummary }
export interface DeckArtRequest { id: string; art: DeckArt }
export interface FabraryMatchup {
  id: string;
  name: string;
  heroIdentifiers?: string[];
  preferredTurnOrder: "first" | "second" | null;
  notes?: string;
}
export interface DeckDetailResponse {
  ok: true;
  deck: DeckSummary & {
    decklist: DeckPool;
    matchups?: FabraryMatchup[];
    selectedMatchupId?: string;
    /** The fetched Fabrary deck's printing pins, shown under the player's picks. */
    fabraryArt?: Record<string, string>;
  };
}
export interface DeckInvalidResponse {
  ok: false;
  errors?: string[];
  missing?: string[];
  unimplemented?: string[];
  error?: string;
}
export interface BugReportResponse { ok: true; reportId: string }
export const GAME_REPORT_REASONS: readonly PlayerReportReason[] = [
  "stalling",
  "emote-spam",
  "offensive-name",
  "cheating",
  "other",
];
export const CHAT_REPORT_REASONS: readonly PlayerReportReason[] = [
  "harassment",
  "spam",
  "offensive-name",
  "other",
];
export const PLAYER_REPORT_DETAILS_MAX = 500;
/** Newest friend messages copied into a report when the reporter opts in. */
export const PLAYER_REPORT_CHAT_MESSAGES = 100;
export function isPlayerReportReason(
  value: unknown,
  source: PlayerReportSource,
): value is PlayerReportReason {
  const reasons = source === "game" ? GAME_REPORT_REASONS : CHAT_REPORT_REASONS;
  return typeof value === "string" && (reasons as readonly string[]).includes(value);
}
export interface PlayerReportResponse { ok: true; reportId: string }
export interface FixedBugReportNotification {
  reportId: string;
  fixedAt: number | null;
  closedAt?: number;
  message?: string;
}
export interface BugReportNotificationsResponse {
  ok: true;
  notifications: FixedBugReportNotification[];
}
export const MAX_FAVORITE_REPLAYS = 20;
export interface ReplaySummary {
  id: string;
  format: Format;
  heroIds: [string, string];
  yourSeat: 0 | 1;
  /** Null when a bot practice game was ended manually. */
  winner: 0 | 1 | null;
  finishedAt: number;
  expiresAt: number;
  frameCount: number;
  favorite: boolean;
  share: ReplayShare | null;
  /** A sandbox or solo game: it counts toward no match history or stats. */
  sandbox?: true;
}
export interface ReplaysResponse { ok: true; replays: ReplaySummary[] }
/** "public" opens for anyone holding the link, signed in or not; "friends"
 * also requires the viewer to be the owner's friend at read time. */
export const REPLAY_SHARE_VISIBILITIES = ["public", "friends"] as const;
export type ReplayShareVisibility = typeof REPLAY_SHARE_VISIBILITIES[number];
/** 16 random bytes as unpadded base64url. */
export const REPLAY_SHARE_TOKEN_RE = /^[A-Za-z0-9_-]{22}$/;
export interface ReplayShare {
  token: string;
  visibility: ReplayShareVisibility;
  includeNotes: boolean;
}
export interface ReplayShareInput {
  replayId: string;
  visibility: ReplayShareVisibility;
  includeNotes: boolean;
}
export interface ReplayShareResponse { ok: true; share: ReplayShare }
/** A shared copy is always the owner's seat perspective. Notes are present
 * only when the owner chose to include them. */
export interface SharedReplayResponse {
  ok: true;
  replay: ReplayFile;
  shared: {
    ownerUsername: string;
    visibility: ReplayShareVisibility;
    notes: ReplayServerNote[];
  };
}
/** Why a valid share link refused this viewer. Unknown, revoked, and expired
 * links are plain 404s. */
export type SharedReplayDenial = "AUTH_REQUIRED" | "FRIEND_REQUIRED";
export interface SharedReplayDenialResponse { ok: false; error: string; code: SharedReplayDenial }
/** How a recorded game finished. Null for games backfilled from replays. */
export type MatchEndReason = "lethal" | "concede" | "idle" | "draw" | "ended";
export type MatchOpponentKind = "player" | "bot";
export interface MatchParticipant {
  heroId: string;
  controller: "human" | "bot";
  /** Null for a deleted account or a bot whose identity was not recorded. */
  username: string | null;
  bot: BotOpponent | null;
  deckName: string | null;
}
/** Match history only records Constructed games. */
export interface MatchSummary {
  id: string;
  format: Format;
  yourSeat: 0 | 1;
  winner: 0 | 1 | null;
  endReason: MatchEndReason | null;
  finishedAt: number;
  players: [MatchParticipant, MatchParticipant];
  /** Present while the replay can still be watched by this account. */
  replay: { id: string; expiresAt: number; favorite: boolean } | null;
}
export interface MatchListFilters {
  opponent?: "all" | "players" | "bots";
  format?: Format;
  heroId?: string;
}
export const MATCH_OPPONENT_FILTERS = ["all", "players", "bots"] as const;
export interface MatchesResponse { ok: true; matches: MatchSummary[]; nextCursor: string | null }
/** Counters maintained at game over, keyed by the dimensions the history tab filters on. */
export interface HeroRecord {
  heroId: string;
  opponentKind: MatchOpponentKind;
  format: Format;
  games: number;
  wins: number;
  losses: number;
  draws: number;
  ended: number;
  lastPlayedAt: number;
}
export interface MatchupRecord {
  heroId: string;
  opponentHeroId: string;
  opponentKind: MatchOpponentKind;
  format: Format;
  games: number;
  wins: number;
  losses: number;
  draws: number;
}
export interface MatchRecords { heroes: HeroRecord[]; matchups: MatchupRecord[] }
export interface MatchRecordsResponse extends MatchRecords { ok: true }
export interface ReplayResponse { ok: true; replay: ReplayFile }
export interface ReplayServerNote extends ReplayNote {
  /** Present while a replay is still recording/finalizing. */
  roomVersion?: number;
}
export interface ReplayNotesResponse { ok: true; notes: ReplayServerNote[] }
export type ReplayNoteInput =
  | { replayId: string; frame: number; text: string }
  | { roomCode: string; roomVersion?: number; frame: number; text: string };
export const EMAIL_MAX_LENGTH = 254;
export const PASSWORD_MIN_LENGTH = 8;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The one recovery-email shape check shared by client and server. Returns
 * the trimmed address, or null when it is not address-shaped or too long. */
export function normalizeEmailAddress(input: string): string | null {
  const email = input.trim();
  return email.length <= EMAIL_MAX_LENGTH && EMAIL_RE.test(email) ? email : null;
}
export interface AccountEmailResponse {
  ok: true;
  /** False when the server has no email transport configured. */
  available: boolean;
  /** Verified recovery address. */
  email: string | null;
  /** Address awaiting its confirmation link. */
  pendingEmail: string | null;
}
/** The account's public presentation: badge entitlements with the chosen
 * badge, and the arena mat shown on this player's half. */
export interface AccountCosmeticsResponse {
  ok: true;
  availableBadges: PlayerBadge[];
  selectedBadge: PlayerBadge | null;
  playmat: string | null;
}
/** Any subset of the cosmetics; an omitted field keeps its value. */
export interface AccountCosmeticsUpdate {
  badge?: PlayerBadge | null;
  playmat?: string | null;
}
export interface AccountBetaResponse {
  ok: true;
  betaTester: boolean;
}
export const ACHIEVEMENT_IDS = [
  "first-victory", "first-pvp-win", "first-bot-win", "big-turn", "relentless-victory",
  "full-hand", "overkill", "healthy-victory", "last-life",
  "five-strike-turn", "iron-wall", "second-wind", "long-game", "against-the-odds", "empty-tank",
  "beat-bravo", "beat-briar", "beat-kayo", "beat-cindra",
  "beat-ira", "beat-hala", "beat-jarl", "beat-levia", "beat-starvo", "beat-boltyn",
  "beat-ira-sage", "beat-aurora", "beat-dorinthea", "beat-fang", "beat-gravy",
] as const;
export type AchievementId = typeof ACHIEVEMENT_IDS[number];
// Keep retired IDs decodable so existing unlocks and account exports remain valid.
export const ACTIVE_ACHIEVEMENT_IDS: readonly AchievementId[] = ACHIEVEMENT_IDS
  .filter((id) => id !== "beat-starvo");
/** Awards decided by the whole game's frames rather than its final state. */
export const HISTORY_ACHIEVEMENT_IDS = ["full-hand", "against-the-odds"] as const;
export type HistoryAchievementId = typeof HISTORY_ACHIEVEMENT_IDS[number];
/** Per-seat history checks a replay's finalization still owes; stored on replay_games. */
export interface ReplayPendingAchievements {
  0?: HistoryAchievementId[];
  1?: HistoryAchievementId[];
}
export interface AchievementUnlock {
  id: AchievementId;
  unlockedAt: number;
  roomCode: string;
}
export interface AchievementsResponse {
  ok: true;
  unlocks: AchievementUnlock[];
  percentages: Array<{ id: AchievementId; percent: number }>;
}
export interface AccountExport {
  exportedAt: string;
  account: {
    username: string;
    createdAt: number;
    earlyTester: boolean;
    /** End of the Ko-fi supporter entitlement matched by recovery email. */
    supporterUntil: number | null;
    selectedBadge: PlayerBadge | null;
    playmat: string | null;
    betaTester: boolean;
    email: string | null;
    pendingEmail: string | null;
  };
  kofiPayments: Array<{ paidAt: number; tierName: string | null }>;
  decks: Array<{
    id: string;
    name: string;
    format: Format;
    fabraryUrl: string | null;
    decklist: DeckPool;
    art: DeckArt;
    heroName: string;
    createdAt: number;
    updatedAt: number;
  }>;
  deckPlays: DeckPlay[];
  rooms: Array<{
    code: string;
    format: Format;
    status: string;
    winner: number | null;
    createdAt: number;
    seat: number;
    cardPoolMode?: Exclude<CardPoolMode, "legal">;
  }>;
  matchmaking: null | {
    format: Format;
    deckId: string | null;
    retainedRoomCode: string | null;
    joinedAt: number;
    mode: "foreground" | "background";
    sourceRoomCode: string | null;
    pendingOfferRoomCode: string | null;
    avoidedRoomCodes: string[];
    avoidedUserIds: number[];
    avoidedHeroes: string[];
    pendingBotStart: null | {
      format: Format;
      deckId: string;
      bot: string;
      cardPoolMode: CardPoolMode;
      requestedAt: number;
      candidates: Array<{
        candidateUserId: number;
        ordinal: number;
        attempted: boolean;
        skipped: boolean;
      }>;
    };
    offer: null | {
      roomCode: string;
      opponentUserId: number;
      createdAt: number;
    };
  };
  bugReports: Array<{
    id: string;
    roomCode: string;
    roomVersion: number;
    rulesetVersion: string;
    description: string;
    createdAt: number;
    fixedAt: number | null;
    closedAt: number | null;
    dismissedAt: number | null;
    resolutionMessage?: string | null;
  }>;
  playerReports: Array<{
    id: string;
    source: PlayerReportSource;
    roomCode: string | null;
    roomVersion: number | null;
    reportedUsername: string;
    reason: PlayerReportReason;
    details: string;
    includesChat: boolean;
    createdAt: number;
  }>;
  gameDays: number[];
  achievements: AchievementUnlock[];
  replays: Array<{
    id: string;
    finishedAt: number;
    expiresAt: number;
    favorite: boolean;
    share: { visibility: ReplayShareVisibility; includeNotes: boolean } | null;
    replay: ReplayFile;
  }>;
  matches: MatchSummary[];
  heroRecords: HeroRecord[];
  matchupRecords: MatchupRecord[];
  friends: Array<{ username: string; friendsSince: number }>;
  friendRequests: FriendRequestSummary[];
  friendMessages: ChatMessage[];
  leagues: LeagueExport[];
}
export interface LeagueExport {
  name: string;
  format: Format;
  leagueStatus: LeagueStatus;
  memberStatus: "active" | "dropped";
  joinedAt: number;
  timeZone: string;
  availability: LeagueAvailabilityWindow[];
  availabilityWeeks: Array<{ week: number; availability: LeagueAvailabilityWindow[] }>;
  matches: Array<{
    stage: LeagueStage;
    week: number | null;
    bracketSlot: number | null;
    /** Null for a bye or a deleted opponent account. */
    opponent: string | null;
    status: LeagueMatchStatus;
    scheduledAt: number | null;
    result: LeagueMatchResult | null;
    /** Null while unresolved or after a draw. */
    won: boolean | null;
  }>;
}
export interface AccountExportResponse { ok: true; export: AccountExport }

const MAX_ID = 128;
const MAX_SHORT_TEXT = 256;
const MAX_TEXT = 4096;
const MAX_CARDS = 256;
// Repeated instant sources multiply pitch and target choices well past MAX_CARDS.
const MAX_LEGAL_INTENTS = 4_096;
const MAX_INPUT_CARDS = 100;
const MAX_LOG = 200;
const MAX_ROOMS = 10_000;
const MAX_DECKS = 1_000;
const MAX_DECK_PLAYS = MAX_DECKS + 500;
const MAX_REPLAY_VIEWS = 10_000;
export const MAX_REPLAY_NOTE_LENGTH = 2_000;
const MAX_REPLAY_NOTES = MAX_REPLAY_VIEWS;
const MAX_COUNTERS = 128;
const MAX_MESSAGE_VALUES = 16;
const MAX_MESSAGE_VALUE_TEXT = 256;
const MAX_MESSAGE_VALUE_KEY = 64;
const MAX_CHAT_TEXT = 1_000;
const MAX_SOCIAL_ITEMS = 2_000;
export const MAX_MATCHMAKING_AVOID_ROOM_CODES = 20;
export const MAX_MATCHMAKING_AVOID_USERS = 50;
export const MAX_MATCHMAKING_AVOID_HEROES = 50;

const MESSAGE_ID_RE = /^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9]*)+$/;
const MESSAGE_VALUE_KEY_RE = /^[a-zA-Z][a-zA-Z0-9_]*$/;
const TERM_ID_RE = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/;
const GAME_LOG_ZONES = new Set([
  "hand", "deck", "arsenal", "pitch", "graveyard", "banish", "soul", "board",
  "equipment", "weapon", "stack", "chain", "inventory",
]);

const FORMATS = new Set(["cc", "silver-age"]);
const CARD_POOL_MODES = new Set(["legal", "future", "open"]);
const PHASES = new Set(["start", "action", "layer", "reaction", "defend", "end", "game-over"]);
const MELD_SIDES = new Set(["left", "right", "both"]);
const BOT_OPPONENTS = new Set(["bravo", "briar", "kayo", "cindra", "ira", "hala", "jarl", "levia", "starvo", "boltyn", "ira-sage", "aurora", "dorinthea", "fang", "gravy"]);
/** Practice bots offered only to operator-allowlisted beta testers. */
export const BETA_BOT_OPPONENTS: ReadonlySet<BotOpponent> = new Set<BotOpponent>(["gravy"]);
const PLAYABLE_ZONES = new Set(["banish", "graveyard", "deck"]);
const EQUIPMENT_SLOTS = new Set(["head", "chest", "arms", "legs"]);
const DECISION_KINDS = new Set([
  "defend", "attack-reaction", "defense-reaction", "priority-window",
  "arsenal", "choose-target", "choose-name", "order-triggers", "optional-effect",
]);
const ERROR_CODES = new Set([
  "AUTH_REQUIRED", "ROOM_NOT_FOUND", "ROOM_BUSY", "ALREADY_IN_ROOM", "NOT_IN_ROOM",
  "SESSION_REPLACED", "INVALID_PRESENTATION", "INVALID_MESSAGE", "FORBIDDEN", "CONFLICT",
  "INTERNAL_ERROR", "RESYNC_REQUIRED",
  "USER_NOT_FOUND", "INVALID_FRIEND_REQUEST", "FRIEND_REQUEST_CONFLICT", "FRIEND_REQUIRED",
  "FRIEND_UNAVAILABLE", "MESSAGE_BOUNDS", "MESSAGE_RATE_LIMITED", "DECK_LOCKED",
  "SANDBOX_REQUIRED", "SANDBOX_SEAT_FORBIDDEN", "SANDBOX_EDIT_UNAVAILABLE",
]);
const UNDO_TARGETS = new Set(["last-action", "current-turn", "previous-turn"]);
const EMOTE_MESSAGES = new Set([
  "Hello!",
  "Good luck, have fun!",
  "Good game!",
  "Thanks!",
  "Sorry!",
  "No problem!",
  "Nice play!",
  "Thinking...",
  "Oops!",
]);

export function isPlayerBadge(value: unknown): value is PlayerBadge {
  return value === "early-tester" || value === "supporter";
}

function object(value: unknown): JsonObject | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as JsonObject
    : null;
}

function exactKeys(value: JsonObject, allowed: readonly string[], required = allowed): boolean {
  const keys = Object.keys(value);
  const allowedSet = new Set(allowed);
  return keys.every((key) => allowedSet.has(key)) && required.every((key) => key in value);
}

function string(value: unknown, max = MAX_TEXT, allowEmpty = true): value is string {
  return typeof value === "string" && (allowEmpty || value.length > 0) && value.length <= max;
}

const id = (value: unknown): value is string => string(value, MAX_ID, false);
const integer = (value: unknown): value is number => Number.isSafeInteger(value);
const nonNegativeInteger = (value: unknown): value is number => integer(value) && (value as number) >= 0;
const positiveInteger = (value: unknown): value is number => integer(value) && (value as number) > 0;
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const seat = (value: unknown): value is 0 | 1 => value === 0 || value === 1;
const nullableSeat = (value: unknown): value is 0 | 1 | null => value === null || seat(value);
const optional = <T>(value: unknown, decode: (v: unknown) => v is T): value is T | undefined =>
  value === undefined || decode(value);

function array<T>(value: unknown, decode: (item: unknown) => item is T, max: number): value is T[] {
  // Forward only the item. Array#every also passes (index, array), which can
  // accidentally bind optional decoder parameters such as cardView's nested
  // subcard depth and make ordinary long zones fail validation.
  return Array.isArray(value) && value.length <= max && value.every((item) => decode(item));
}

const shortStrings = (value: unknown, max = MAX_CARDS): value is string[] =>
  array(value, (item): item is string => string(item, MAX_SHORT_TEXT), max);
/** Zero-based indexes into a source's activated abilities. */
const abilityIndexes = (value: unknown): value is number[] =>
  array(value, (index): index is number => nonNegativeInteger(index) && index <= 32, 33);
const instanceId = (value: unknown): value is number => nonNegativeInteger(value);
const instanceIds = (value: unknown): value is number[] => array(value, instanceId, MAX_INPUT_CARDS);
const username = (value: unknown): value is string =>
  typeof value === "string" && /^[a-zA-Z0-9_]{3,20}$/.test(value);
const decimalId = (value: unknown): value is string =>
  typeof value === "string" && /^[1-9][0-9]{0,19}$/.test(value);
const requestId = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(value);

function gameMessageValue(value: unknown): value is GameMessageValue {
  if (
    typeof value === "boolean" ||
    (typeof value === "string" && string(value, MAX_MESSAGE_VALUE_TEXT)) ||
    Number.isSafeInteger(value)
  ) return true;
  const reference = object(value);
  if (!reference || typeof reference.kind !== "string") return false;
  if (reference.kind === "card") {
    return exactKeys(reference, ["kind", "cardId"]) && id(reference.cardId);
  }
  if (reference.kind === "player") {
    return exactKeys(reference, ["kind", "seat"]) && seat(reference.seat);
  }
  if (reference.kind === "term") {
    return exactKeys(reference, ["kind", "id"])
      && string(reference.id, MAX_ID, false) && TERM_ID_RE.test(reference.id);
  }
  return false;
}

/** Decode a locale-independent message received from a wire or replay boundary. */
export function decodeGameMessage(value: unknown): GameMessage | null {
  const message = object(value);
  if (
    !message ||
    !exactKeys(message, ["id", "values"], ["id"]) ||
    !string(message.id, MAX_ID, false) ||
    !MESSAGE_ID_RE.test(message.id)
  ) return null;
  if (message.values === undefined) return { id: message.id };
  const values = object(message.values);
  if (!values) return null;
  const entries = Object.entries(values);
  if (
    entries.length > MAX_MESSAGE_VALUES ||
    entries.some(([key, entry]) =>
      key.length > MAX_MESSAGE_VALUE_KEY ||
      !MESSAGE_VALUE_KEY_RE.test(key) ||
      !gameMessageValue(entry))
  ) return null;
  return { id: message.id, values: values as Record<string, GameMessageValue> };
}

function gameLogEvent(value: unknown): value is GameLogEvent {
  const event = object(value);
  if (!event || typeof event.kind !== "string") return false;
  if (event.kind === "card-moved") {
    return exactKeys(event, ["kind", "cardId", "ownerSeat", "from", "to", "faceDown"], [
      "kind", "ownerSeat", "from", "to",
    ])
      && optional(event.cardId, id)
      && seat(event.ownerSeat)
      && GAME_LOG_ZONES.has(String(event.from))
      && GAME_LOG_ZONES.has(String(event.to))
      && optional(event.faceDown, (entry): entry is true => entry === true);
  }
  if (event.kind === "cards-revealed") {
    return exactKeys(event, ["kind", "cards", "sourceZone"])
      && array(event.cards, (value): value is { cardId: string; ownerSeat: number } => {
        const card = object(value);
        return !!card && exactKeys(card, ["cardId", "ownerSeat"])
          && id(card.cardId) && seat(card.ownerSeat);
      }, MAX_CARDS)
      && event.cards.length > 0
      && (event.sourceZone === "hand" || event.sourceZone === "deck" || event.sourceZone === "inventory");
  }
  if (event.kind === "damage") {
    return exactKeys(event, ["kind", "targetSeat", "amount", "damageType", "sourceCardId"], [
      "kind", "targetSeat", "amount", "damageType",
    ])
      && seat(event.targetSeat)
      && nonNegativeInteger(event.amount) && event.amount > 0
      && (event.damageType === "physical" || event.damageType === "arcane")
      && optional(event.sourceCardId, id);
  }
  if (event.kind === "turn-start") {
    return exactKeys(event, ["kind", "turn", "activeSeat"])
      && nonNegativeInteger(event.turn) && event.turn > 0 && seat(event.activeSeat);
  }
  if (event.kind === "shuffle") {
    return exactKeys(event, ["kind", "seat"]) && seat(event.seat);
  }
  if (event.kind === "roll") {
    return exactKeys(event, ["kind", "result", "seat", "sides"], ["kind", "result"])
      && nonNegativeInteger(event.result) && event.result > 0
      && optional(event.seat, seat)
      && optional(event.sides, (entry): entry is number => nonNegativeInteger(entry) && entry > 0)
      && (event.sides === undefined || event.result <= event.sides);
  }
  if (event.kind === "numbers-revealed") {
    return exactKeys(event, ["kind", "sourceCardId", "choices"])
      && id(event.sourceCardId)
      && array(event.choices, (value): value is { seat: number; number: number } => {
        const choice = object(value);
        return !!choice && exactKeys(choice, ["seat", "number"])
          && seat(choice.seat) && nonNegativeInteger(choice.number);
      }, 2)
      && event.choices.length > 0;
  }
  return false;
}

export function decodeGameLogViewEntry(value: unknown): GameLogViewEntry | null {
  const entry = object(value);
  if (!entry || !exactKeys(entry, ["fallback", "sequence", "message", "event"], ["fallback"])
    || !string(entry.fallback, MAX_TEXT)) return null;
  if (entry.message === undefined) {
    return Object.keys(entry).length === 1 ? { fallback: entry.fallback } : null;
  }
  const message = decodeGameMessage(entry.message);
  if (!message || !nonNegativeInteger(entry.sequence) || entry.sequence <= 0
    || !optional(entry.event, gameLogEvent)) return null;
  return {
    fallback: entry.fallback,
    sequence: entry.sequence,
    message,
    ...(entry.event === undefined ? {} : { event: entry.event }),
  };
}

function gameLogViewEntries(value: unknown, legacyLog: unknown): value is GameLogViewEntry[] {
  if (!Array.isArray(legacyLog)
    || !array(value, (entry): entry is GameLogViewEntry => decodeGameLogViewEntry(entry) !== null, MAX_LOG)
    || value.length !== legacyLog.length
    || !value.every((entry, index) => entry.fallback === legacyLog[index])) return false;
  let previousSequence = 0;
  for (const entry of value) {
    if (!("message" in entry)) continue;
    if (entry.sequence <= previousSequence) return false;
    previousSequence = entry.sequence;
  }
  return true;
}

function numberRecord(value: unknown): value is Record<string, number> {
  const record = object(value);
  return !!record && Object.keys(record).length <= MAX_COUNTERS
    && Object.keys(record).every((key) => string(key, MAX_SHORT_TEXT, false))
    && Object.values(record).every(finite);
}

function equipmentRecord<T>(value: unknown, decode: (v: unknown) => v is T): value is Partial<Record<"head" | "chest" | "arms" | "legs", T>> {
  const record = object(value);
  return !!record && Object.keys(record).every((key) => EQUIPMENT_SLOTS.has(key))
    && Object.values(record).every(decode);
}

function decodeDeckPoolValue(value: unknown): value is DeckPool {
  const deck = object(value);
  return !!deck
    && exactKeys(deck, ["heroId", "weaponIds", "equipmentPool", "inventoryPool", "deck", "sideboard"], ["heroId", "weaponIds", "equipmentPool", "deck"])
    && id(deck.heroId)
    && array(deck.weaponIds, id, MAX_CARDS)
    && array(deck.equipmentPool, id, MAX_CARDS)
    && optional(deck.inventoryPool, (v): v is string[] => array(v, id, MAX_CARDS))
    && array(deck.deck, id, MAX_CARDS)
    && optional(deck.sideboard, (v): v is string[] => array(v, id, MAX_CARDS));
}

function presentedArena(value: unknown): value is PresentedArena {
  const arena = object(value);
  return !!arena && exactKeys(arena, ["weaponIds", "equipment"])
    && array(arena.weaponIds, id, 2) && equipmentRecord(arena.equipment, id);
}

/** Decode durable arena commitments with the same bounds as wire commands. */
export function decodePresentedArena(value: unknown): PresentedArena | null {
  return presentedArena(value) ? value : null;
}

function revealedArena(value: unknown): value is RevealedArena {
  const arena = object(value);
  const visibleId = (value: unknown): value is string | null => value === null || id(value);
  return !!arena && exactKeys(arena, ["weaponIds", "equipment"])
    && array(arena.weaponIds, visibleId, 2) && equipmentRecord(arena.equipment, visibleId);
}

function presentedDeck(value: unknown): boolean {
  const deck = object(value);
  return !!deck && exactKeys(deck, ["weaponIds", "equipment", "deck"])
    && array(deck.weaponIds, id, 2)
    && equipmentRecord(deck.equipment, id)
    && array(deck.deck, id, MAX_INPUT_CARDS);
}

function decodeGameIntentValue(value: unknown): value is GameIntent {
  const intent = object(value);
  if (!intent || !string(intent.kind, 32, false)) return false;
  const meld = (v: unknown): boolean => v === undefined || MELD_SIDES.has(String(v));
  const target = (v: unknown): boolean => v === undefined || instanceId(v);
  const presenceFlag = (v: unknown): boolean => v === undefined || v === true;
  const boostCount = (v: unknown): boolean =>
    v === undefined || (nonNegativeInteger(v) && v >= 2 && v <= 8);
  const cardCostSelection = (v: unknown): boolean => {
    if (v === undefined) return true;
    const selection = object(v);
    const modes = selection && Array.isArray(selection.modes) ? selection.modes : null;
    return !!selection &&
      exactKeys(selection, ["kind", "cardLabel", "minimum", "maximum", "modes"]) &&
      selection.kind === "choose-card-cost" &&
      string(selection.cardLabel, MAX_SHORT_TEXT, false) &&
      nonNegativeInteger(selection.minimum) && selection.minimum <= 16 &&
      nonNegativeInteger(selection.maximum) && selection.maximum <= 16 &&
      selection.minimum <= selection.maximum &&
      !!modes && modes.length > 0 && modes.length <= 3 &&
      modes.every((value) => {
        const mode = object(value);
        return !!mode && exactKeys(mode, ["kind", "maximum"]) &&
          (mode.kind === "destroy" || mode.kind === "discard" || mode.kind === "banish") &&
          nonNegativeInteger(mode.maximum) && mode.maximum <= 16;
      }) &&
      new Set(modes.map((value) => object(value)?.kind)).size === modes.length;
  };
  switch (intent.kind) {
    case "play-card":
    case "play-from-arsenal":
      return exactKeys(intent, ["kind", "instanceId", "pitchInstanceIds", "pitchRequired", "meldSide", "targetAllyId", "targetCardInstanceId", "boost", "boostCount", "asInstant", "alternativeCostCardInstanceIds", "cardCostSelection", "deferPlayPresentation"], ["kind", "instanceId", "pitchInstanceIds"])
        && instanceId(intent.instanceId) && instanceIds(intent.pitchInstanceIds)
        && optional(intent.pitchRequired, nonNegativeInteger)
        && meld(intent.meldSide) && target(intent.targetAllyId) && target(intent.targetCardInstanceId)
        && presenceFlag(intent.boost) && boostCount(intent.boostCount)
        && (intent.boostCount === undefined || intent.boost === true)
        && presenceFlag(intent.asInstant)
        && presenceFlag(intent.deferPlayPresentation)
        && optional(intent.alternativeCostCardInstanceIds, instanceIds)
        && cardCostSelection(intent.cardCostSelection);
    case "play-from-zone":
      return exactKeys(intent, ["kind", "zone", "instanceId", "pitchInstanceIds", "pitchRequired", "meldSide", "targetAllyId", "targetCardInstanceId", "boost", "boostCount", "asInstant", "alternativeCostCardInstanceIds", "cardCostSelection", "deferPlayPresentation"], ["kind", "zone", "instanceId", "pitchInstanceIds"])
        && PLAYABLE_ZONES.has(String(intent.zone)) && instanceId(intent.instanceId)
        && instanceIds(intent.pitchInstanceIds) && optional(intent.pitchRequired, nonNegativeInteger)
        && meld(intent.meldSide)
        && target(intent.targetAllyId) && target(intent.targetCardInstanceId)
        && presenceFlag(intent.boost) && boostCount(intent.boostCount)
        && (intent.boostCount === undefined || intent.boost === true)
        && presenceFlag(intent.asInstant)
        && presenceFlag(intent.deferPlayPresentation)
        && optional(intent.alternativeCostCardInstanceIds, instanceIds)
        && cardCostSelection(intent.cardCostSelection);
    case "activate-ability":
      return exactKeys(intent, ["kind", "sourceInstanceId", "pitchInstanceIds", "pitchRequired", "abilityIndex", "targetAllyId", "targetCardInstanceId", "alternativeCostCardInstanceIds", "cardCostSelection", "deferActivationPresentation"], ["kind", "sourceInstanceId", "pitchInstanceIds"])
        && instanceId(intent.sourceInstanceId) && instanceIds(intent.pitchInstanceIds)
        && optional(intent.pitchRequired, nonNegativeInteger)
        && (intent.abilityIndex === undefined || (nonNegativeInteger(intent.abilityIndex) && intent.abilityIndex <= 32))
        && target(intent.targetAllyId) && target(intent.targetCardInstanceId)
        && presenceFlag(intent.deferActivationPresentation)
        && cardCostSelection(intent.cardCostSelection)
        && optional(intent.alternativeCostCardInstanceIds, instanceIds);
    case "defend":
      return exactKeys(intent, ["kind", "instanceIds", "pitchInstanceIds"], ["kind", "instanceIds"])
        && instanceIds(intent.instanceIds)
        && optional(intent.pitchInstanceIds, (v): v is number[] => instanceIds(v));
    case "stage-defenders":
      return exactKeys(intent, ["kind", "instanceIds"]) && instanceIds(intent.instanceIds);
    case "choose":
      return exactKeys(intent, ["kind", "optionId", "pitchInstanceIds"], ["kind", "optionId"])
        && string(intent.optionId, MAX_SHORT_TEXT, false)
        && optional(intent.pitchInstanceIds, instanceIds);
    case "choose-many":
      return exactKeys(intent, ["kind", "optionIds"])
        && array(intent.optionIds, (v): v is string => string(v, MAX_SHORT_TEXT, false), MAX_CARDS);
    case "order-triggers":
      return exactKeys(intent, ["kind", "optionIds"])
        && array(intent.optionIds, (v): v is string => string(v, MAX_SHORT_TEXT, false), MAX_CARDS);
    case "skip-runechant":
    case "skip-seismic-surge":
    case "pass":
    case "close-chain":
    case "concede":
    case "offer-draw":
    case "accept-draw":
    case "decline-draw":
    case "withdraw-draw":
      return exactKeys(intent, ["kind"]);
    default:
      return false;
  }
}

const commandId = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(value);

const MAX_STANDING_ORDER_KEYS = 256;
const MAX_STANDING_ORDER_KEY_LENGTH = 120;
const MAX_STANDING_ORDER_HOOKS = 8;
const MAX_STANDING_CHOICE_OPTIONS = 8;

function standingChoiceToken(value: unknown): value is string {
  return typeof value === "string" && value.length <= 64 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

function defineEntry<T>(record: Record<string, T>, key: string, value: T): void {
  // Keeps a key such as "__proto__" an ordinary entry.
  Object.defineProperty(record, key, { value, enumerable: true, writable: true, configurable: true });
}

/** Empty cards are dropped. */
export function decodeSeatStandingOrders(value: unknown): SeatStandingOrders | null {
  const record = object(value);
  if (!record) return null;
  const keys = Object.keys(record);
  if (keys.length > MAX_STANDING_ORDER_KEYS) return null;
  const orders: SeatStandingOrders = {};
  for (const key of keys) {
    if (key.length === 0 || key.length > MAX_STANDING_ORDER_KEY_LENGTH) return null;
    const entry = object(record[key]);
    if (!entry) return null;
    const hooks = Object.keys(entry);
    if (hooks.length > MAX_STANDING_ORDER_HOOKS) return null;
    const order: SeatStandingOrder = {};
    for (const hook of hooks) {
      const option = entry[hook];
      if (!standingChoiceToken(hook) || !standingChoiceToken(option)) return null;
      defineEntry(order, hook, option);
    }
    if (hooks.length > 0) defineEntry(orders, key, order);
  }
  return orders;
}

function turnTriggerChoice(value: unknown): value is TurnTriggerChoiceView {
  const choice = object(value);
  return !!choice && exactKeys(choice, ["hook", "options"], ["hook", "options"])
    && standingChoiceToken(choice.hook)
    && Array.isArray(choice.options) && choice.options.length > 0
    && array(choice.options, (entry): entry is TurnTriggerChoiceOption => {
      const option = object(entry);
      return !!option && exactKeys(option, ["value", "message"], ["value", "message"])
        && standingChoiceToken(option.value)
        && decodeGameMessage(option.message) !== null;
    }, MAX_STANDING_CHOICE_OPTIONS);
}

/** Shape only; the engine enforces ranges so refusals carry a reason. */
export function decodeManualEdit(value: unknown): ManualEdit | null {
  const edit = object(value);
  if (!edit) return null;
  switch (edit.kind) {
    case "set-life":
      return exactKeys(edit, ["kind", "life"]) && integer(edit.life) ? edit as ManualEdit : null;
    case "set-resources":
      return exactKeys(edit, ["kind", "resources"]) && integer(edit.resources) ? edit as ManualEdit : null;
    case "reorder-deck":
      return exactKeys(edit, ["kind", "instanceIds"]) && array(edit.instanceIds, nonNegativeInteger, MAX_CARDS)
        ? edit as ManualEdit
        : null;
    case "shuffle-deck":
    case "reveal-deck":
      return exactKeys(edit, ["kind"]) ? edit as ManualEdit : null;
    case "move-card":
      return exactKeys(edit, ["kind", "instanceId", "to"]) && nonNegativeInteger(edit.instanceId)
        && (MANUAL_MOVE_DESTINATIONS as readonly unknown[]).includes(edit.to)
        ? edit as ManualEdit
        : null;
    default:
      return null;
  }
}

function commandFields(message: Record<string, unknown>): boolean {
  if (message.commandId === undefined && message.expectedVersion === undefined) return true;
  return commandId(message.commandId) && nonNegativeInteger(message.expectedVersion);
}

export const MAX_BOT_TASK_BYTES = 256 * 1024;
const BOT_FAILURES = new Set([
  "loading", "crash", "timeout", "invalid-result", "rejected", "circuit-open", "oversized",
]);
const BOT_RESULT_STATUSES = new Set(["applied", "stale", "rejected"]);
const roomCode = (value: unknown): value is string => typeof value === "string" && /^[A-Z0-9]{6}$/.test(value);
const runtimeId = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

function botDecklists(value: unknown): boolean {
  const lists = object(value);
  return !!lists && exactKeys(lists, ["own", "opponent"], [])
    && optional(lists.own, (v): v is string[] => shortStrings(v))
    && optional(lists.opponent, (v): v is string[] => shortStrings(v));
}

/** Routing fields of a bot task whose body this client cannot decode. */
export function decodeBotTaskEnvelope(value: unknown): Extract<ServerMessage, { type: "bot-fallback-needed" }> | null {
  const message = object(value);
  if (message?.type !== "bot-task" || !roomCode(message.code) || !nonNegativeInteger(message.version)
    || !runtimeId(message.runtimeId) || !nonNegativeInteger(message.delayMs) || message.delayMs > 10_000) return null;
  return {
    type: "bot-fallback-needed", code: message.code, version: message.version,
    runtimeId: message.runtimeId, delayMs: message.delayMs,
  };
}

export function decodeBotTask(value: unknown): ClientBotTask | null {
  const message = object(value);
  const required = ["type", "code", "version", "runtimeId", "botId", "seat", "view", "legal", "delayMs"];
  if (!message || !exactKeys(message, [...required, "simulation", "decklists"], required)) return null;
  try {
    if (new TextEncoder().encode(JSON.stringify(value)).byteLength > MAX_BOT_TASK_BYTES) return null;
    const view = decodeGameView(message.view);
    if (!decodeBotTaskEnvelope(message) || typeof message.botId !== "string" || !BOT_OPPONENTS.has(message.botId)
      || !seat(message.seat) || !view || view.gameId !== message.code
      || !array(message.legal, decodeGameIntentValue, MAX_LEGAL_INTENTS)) return null;
    if (message.decklists !== undefined && !botDecklists(message.decklists)) return null;
    if (message.simulation !== undefined) decodeSerializedStateEnvelope(message.simulation, message.code);
    return message as unknown as ClientBotTask;
  } catch { return null; }
}

export function decodeBotWorkerResponse(value: unknown): BotWorkerResponse | null {
  const message = object(value);
  if (!message) return null;
  if (message.type === "ready" && exactKeys(message, ["type"])) return { type: "ready" };
  if (!roomCode(message.code) || !nonNegativeInteger(message.version)) return null;
  if (message.type === "failed" && exactKeys(message, ["type", "code", "version"])) {
    return { type: "failed", code: message.code, version: message.version };
  }
  if (message.type === "decision" && exactKeys(message, ["type", "code", "version", "intent", "computeMs"])
    && decodeGameIntentValue(message.intent) && finite(message.computeMs)
    && message.computeMs >= 0 && message.computeMs <= 60_000) {
    return {
      type: "decision", code: message.code, version: message.version,
      intent: message.intent, computeMs: message.computeMs,
    };
  }
  return null;
}

export function decodeClientMessage(value: unknown): ClientMessage | null {
  const message = object(value);
  if (!message || !string(message.type, 32, false)) return null;
  let valid = false;
  switch (message.type) {
    case "bot-ready":
      valid = exactKeys(message, ["type", "runtimeId"]) && runtimeId(message.runtimeId);
      break;
    case "bot-intent":
      valid = exactKeys(message, ["type", "runtimeId", "commandId", "expectedVersion", "elapsedMs", "computeMs", "intent", "failure"], ["type", "runtimeId", "commandId", "expectedVersion", "elapsedMs"])
        && runtimeId(message.runtimeId) && commandFields(message)
        && finite(message.elapsedMs) && message.elapsedMs >= 0 && message.elapsedMs <= 60_000
        && optional(message.computeMs, (v): v is number => finite(v) && v >= 0 && v <= 60_000)
        && ((message.failure === undefined && decodeGameIntentValue(message.intent)) || (message.intent === undefined && typeof message.failure === "string" && BOT_FAILURES.has(message.failure)));
      break;
    case "auth":
      valid = exactKeys(message, ["type", "token"]) && string(message.token, 128, false);
      break;
    case "social-sync":
      valid = exactKeys(message, ["type"]);
      break;
    case "friend-request":
    case "friend-request-cancel":
    case "friend-remove":
      valid = exactKeys(message, ["type", "username"]) && username(message.username);
      break;
    case "friend-request-respond":
      valid = exactKeys(message, ["type", "username", "accept"])
        && username(message.username) && typeof message.accept === "boolean";
      break;
    case "chat-history":
      valid = exactKeys(message, ["type", "username", "beforeId"], ["type", "username"])
        && username(message.username) && optional(message.beforeId, decimalId);
      break;
    case "chat-send":
      valid = exactKeys(message, ["type", "username", "text", "clientMessageId"])
        && username(message.username) && string(message.text, MAX_CHAT_TEXT, false)
        && message.text.trim().length > 0 && requestId(message.clientMessageId);
      break;
    case "chat-read":
      valid = exactKeys(message, ["type", "username", "throughId"])
        && username(message.username) && decimalId(message.throughId);
      break;
    case "create-friend-room":
      valid = exactKeys(message, ["type", "username", "format", "deckId", "cardPoolMode", "sandbox"], ["type", "username", "format", "deckId"])
        && username(message.username) && FORMATS.has(String(message.format))
        && id(message.deckId)
        && (message.cardPoolMode === undefined || CARD_POOL_MODES.has(String(message.cardPoolMode)))
        && (message.sandbox === undefined || typeof message.sandbox === "boolean");
      break;
    case "friend-game-invite-dismiss":
      valid = exactKeys(message, ["type", "inviteId"]) && requestId(message.inviteId);
      break;
    case "invite-friend-to-room":
      valid = exactKeys(message, ["type", "username"]) && username(message.username);
      break;
    case "change-deck":
      valid = exactKeys(message, ["type", "deckId"]) && id(message.deckId);
      break;
    case "enter-league-room":
      valid = exactKeys(message, ["type", "matchId", "deckId"]) && leagueRecordId(message.matchId) && id(message.deckId);
      break;
    case "create-room":
      valid = exactKeys(message, ["type", "format", "deckId", "private", "cardPoolMode", "sandbox"], ["type", "format", "deckId"])
        && FORMATS.has(String(message.format))
        && id(message.deckId)
        && (message.private === undefined || typeof message.private === "boolean")
        && (message.cardPoolMode === undefined || CARD_POOL_MODES.has(String(message.cardPoolMode)))
        && (message.sandbox === undefined || typeof message.sandbox === "boolean");
      break;
    case "queue-join":
      valid = exactKeys(message, ["type", "format", "deckId", "cardPoolMode", "avoidRoomCodes"], ["type", "format", "deckId"])
        && FORMATS.has(String(message.format))
        && id(message.deckId)
        && (message.cardPoolMode === undefined || CARD_POOL_MODES.has(String(message.cardPoolMode)))
        && (message.avoidRoomCodes === undefined || (
          Array.isArray(message.avoidRoomCodes)
          && message.avoidRoomCodes.length <= MAX_MATCHMAKING_AVOID_ROOM_CODES
          && message.avoidRoomCodes.every((code) => typeof code === "string" && /^[A-Za-z0-9]{6}$/.test(code))
        ));
      break;
    case "create-bot-room":
      valid = exactKeys(message, ["type", "format", "deckId", "bot", "cardPoolMode", "searchForPlayer", "avoidRoomCodes"], ["type", "deckId"])
        && (message.format === undefined || FORMATS.has(String(message.format)))
        && id(message.deckId)
        && (message.bot === undefined || BOT_OPPONENTS.has(String(message.bot)))
        && (message.cardPoolMode === undefined || CARD_POOL_MODES.has(String(message.cardPoolMode)))
        && (message.searchForPlayer === undefined || typeof message.searchForPlayer === "boolean")
        && (message.avoidRoomCodes === undefined || (
          Array.isArray(message.avoidRoomCodes)
          && message.avoidRoomCodes.length <= MAX_MATCHMAKING_AVOID_ROOM_CODES
          && message.avoidRoomCodes.every((code) => typeof code === "string" && /^[A-Za-z0-9]{6}$/.test(code))
        ));
      break;
    case "create-solo-room":
      valid = exactKeys(message, ["type", "format", "deckId", "opponentDeckId", "cardPoolMode"], ["type", "format", "deckId", "opponentDeckId"])
        && FORMATS.has(String(message.format))
        && id(message.deckId)
        && id(message.opponentDeckId)
        && (message.cardPoolMode === undefined || CARD_POOL_MODES.has(String(message.cardPoolMode)));
      break;
    case "solo-seat":
      valid = exactKeys(message, ["type", "seat"]) && seat(message.seat);
      break;
    case "join-room":
      valid = exactKeys(message, ["type", "code", "token", "deckId", "spectate"], ["type", "code"])
        && typeof message.code === "string" && /^[A-Za-z0-9]{6}$/.test(message.code)
        && (message.token === undefined || string(message.token, 128, false))
        && (message.deckId === undefined || id(message.deckId))
        && (message.spectate === undefined || typeof message.spectate === "boolean");
      break;
    case "inspect-room":
      valid = exactKeys(message, ["type", "code"])
        && typeof message.code === "string" && /^[A-Za-z0-9]{6}$/.test(message.code);
      break;
    case "present-arena":
      valid = exactKeys(message, ["type", "arena"]) && presentedArena(message.arena);
      break;
    case "present-deck":
      valid = exactKeys(message, ["type", "deck"]) && presentedDeck(message.deck);
      break;
    case "choose-first":
      valid = exactKeys(message, ["type", "first"]) && typeof message.first === "boolean";
      break;
    case "intent":
      valid = exactKeys(message, ["type", "intent", "autoPass", "commandId", "expectedVersion"], ["type", "intent"])
        && decodeGameIntentValue(message.intent)
        && (message.autoPass === undefined || message.autoPass === true)
        && commandFields(message);
      break;
    case "priority-mode":
      valid = exactKeys(message, ["type", "mode", "commandId", "expectedVersion"], ["type", "mode"])
        && (message.mode === "auto-pass" || message.mode === "always-pause")
        && commandFields(message);
      break;
    case "standing-orders":
      valid = exactKeys(message, ["type", "orders", "commandId", "expectedVersion"], ["type", "orders"])
        && decodeSeatStandingOrders(message.orders) !== null
        && commandFields(message);
      break;
    case "pass-until":
      valid = exactKeys(message, ["type", "mode", "ignorePlays", "commandId", "expectedVersion"], ["type", "mode"])
        && (message.mode === null || passUntilMode(message.mode))
        && optional(message.ignorePlays, (value) => value === true)
        && commandFields(message);
      break;
    case "remember-target":
      valid = exactKeys(message, ["type", "optionId", "commandId", "expectedVersion"], ["type", "optionId"])
        && string(message.optionId, MAX_SHORT_TEXT, false)
        && commandFields(message);
      break;
    case "runechant-skip":
    case "seismic-surge-skip":
      valid = exactKeys(message, ["type", "enabled", "commandId", "expectedVersion"], ["type", "enabled"])
        && typeof message.enabled === "boolean"
        && commandFields(message);
      break;
    case "undo":
      valid = exactKeys(message, ["type", "target", "commandId", "expectedVersion"], ["type"])
        && (message.target === undefined || UNDO_TARGETS.has(String(message.target)))
        && commandFields(message);
      break;
    case "sandbox-edit":
      valid = exactKeys(message, ["type", "seat", "edit", "commandId", "expectedVersion"], ["type", "seat", "edit"])
        && (message.seat === 0 || message.seat === 1)
        && decodeManualEdit(message.edit) !== null
        && commandFields(message);
      break;
    case "emote":
      valid = exactKeys(message, ["type", "message"])
        && EMOTE_MESSAGES.has(String(message.message));
      break;
    case "kick-spectator":
      valid = exactKeys(message, ["type", "username"]) && username(message.username);
      break;
    case "list-rooms":
    case "queue-leave":
    case "prep-unready":
    case "claim-victory":
      valid = exactKeys(message, ["type", "commandId", "expectedVersion"], ["type"])
        && commandFields(message);
      break;
    case "accept-match":
      valid = exactKeys(message, ["type"]);
      break;
    case "background-matchmaking-status":
    case "background-matchmaking-leave":
      valid = exactKeys(message, ["type"]);
      break;
    case "background-match-accept":
    case "background-match-decline":
    case "decline-pending-bot-match":
    case "decline-match":
      valid = exactKeys(message, ["type", "roomCode"])
        && typeof message.roomCode === "string" && /^[A-Za-z0-9]{6}$/.test(message.roomCode);
      break;
    case "background-match-avoid-hero":
      valid = exactKeys(message, ["type", "heroId"]) && id(message.heroId);
      break;
    case "leave-room":
      valid = exactKeys(message, ["type", "endGame"], ["type"])
        && (message.endGame === undefined || message.endGame === true);
      break;
  }
  return valid ? value as ClientMessage : null;
}

function cardView(value: unknown, depth = 0): value is CardView {
  if (depth > 8) return false;
  const card = object(value);
  if (!card || !exactKeys(card, [
    "instanceId", "cardId", "name", "owner", "pitchCount", "attack", "defense", "faceDown", "arsenalSlot", "tapped",
    "defCounters", "counters", "usedAbilityIndexes", "remainingAbilityActivations", "activatedAbilityLabels", "turnTriggers", "attackAbilityIndexes", "tapAbilityIndexes", "life", "hidden", "subcards", "grantedNames", "chosenName", "boundToInstanceId",
    "grantedTypes", "grantedColor", "playableFromSourceCardId", "intimidated", "frozen", "frozenUntilTurn",
  ], ["instanceId", "cardId", "owner"])) return false;
  const validInstanceId = instanceId(card.instanceId)
    || (card.hidden === true
      && card.faceDown === true
      && card.cardId === ""
      && integer(card.instanceId)
      && card.instanceId < 0);
  return validInstanceId && string(card.cardId, MAX_ID)
    && optional(card.name, (v): v is string => string(v, MAX_SHORT_TEXT, false))
    && seat(card.owner)
    && optional(card.pitchCount, nonNegativeInteger)
    && optional(card.attack, finite) && optional(card.defense, finite)
    && optional(card.faceDown, (v): v is boolean => typeof v === "boolean")
    && optional(card.arsenalSlot, (v): v is number => v === 0 || v === 1)
    && optional(card.intimidated, (v): v is boolean => typeof v === "boolean")
    && optional(card.tapped, (v): v is boolean => typeof v === "boolean")
    && optional(card.frozen, (v): v is boolean => typeof v === "boolean")
    && optional(card.frozenUntilTurn, nonNegativeInteger)
    && (card.frozenUntilTurn === undefined || card.frozen === true)
    && optional(card.defCounters, nonNegativeInteger) && optional(card.counters, numberRecord)
    && optional(card.usedAbilityIndexes, abilityIndexes)
    && optional(card.remainingAbilityActivations, (v): v is number[] =>
      array(v, (count): count is number => nonNegativeInteger(count) && count <= 32, 33))
    && optional(card.activatedAbilityLabels, (v): v is string[] =>
      array(v, (label): label is string => string(label, MAX_SHORT_TEXT, false), 33))
    && optional(card.turnTriggers, (v): v is TurnTriggerView[] => array(v, (entry): entry is TurnTriggerView => {
      const trigger = object(entry);
      return !!trigger && exactKeys(trigger, ["event", "label", "labelMessage", "optional", "choices"], ["event", "label"])
        && (trigger.event === "start-of-turn" || trigger.event === "begin-action-phase" || trigger.event === "end-of-turn")
        && string(trigger.label, MAX_SHORT_TEXT, false)
        && optional(trigger.labelMessage, (value): value is GameMessage => decodeGameMessage(value) !== null)
        && optional(trigger.optional, (value): value is boolean => typeof value === "boolean")
        && optional(trigger.choices, (value): value is TurnTriggerChoiceView[] => array(value, turnTriggerChoice, 4));
    }, 16))
    && optional(card.attackAbilityIndexes, abilityIndexes)
    && optional(card.tapAbilityIndexes, abilityIndexes)
    && optional(card.subcards, (v): v is CardView[] => array(v, (entry) => cardView(entry, depth + 1), MAX_CARDS))
    && optional(card.grantedNames, (v): v is string[] => array(v, (entry): entry is string => string(entry, MAX_ID), 16))
    && optional(card.chosenName, (v): v is string => string(v, MAX_SHORT_TEXT, false))
    && optional(card.boundToInstanceId, instanceId)
    && optional(card.grantedTypes, (v): v is string[] => array(v, (entry): entry is string => string(entry, MAX_ID), 16))
    && optional(card.grantedColor, (v): v is 1 | 2 | 3 | 4 =>
      v === 1 || v === 2 || v === 3 || v === 4)
    && optional(card.playableFromSourceCardId, (v): v is string => string(v, MAX_ID, false))
    && optional(card.life, finite) && optional(card.hidden, (v): v is boolean => typeof v === "boolean");
}

const TRANSITION_ZONE_KINDS = new Set([
  "hand", "deck", "arsenal", "pitch", "graveyard", "banish", "soul",
  "board", "equipment", "weapon", "stack", "chain",
]);

function gameTransitionZone(value: unknown): boolean {
  const zone = object(value);
  return !!zone && exactKeys(zone, ["kind", "seat", "position"], ["kind", "seat"])
    && TRANSITION_ZONE_KINDS.has(String(zone.kind)) && seat(zone.seat)
    && optional(zone.position, (position): position is "top" | "bottom" => (
      position === "top" || position === "bottom"
    ))
    && (zone.position === undefined || zone.kind === "deck");
}

function gameTransitionMove(value: unknown): value is GameTransitionMove {
  const move = object(value);
  return !!move && exactKeys(move, ["kind", "from", "to", "count", "instanceId"], ["kind", "from", "to", "count"])
    && move.kind === "move"
    && (move.from === null || gameTransitionZone(move.from))
    && (move.to === null || gameTransitionZone(move.to))
    && (move.from !== null || move.to !== null)
    && nonNegativeInteger(move.count) && Number(move.count) > 0 && Number(move.count) <= MAX_CARDS
    && optional(move.instanceId, instanceId);
}

function gameTransitionView(value: unknown): value is GameTransitionView {
  const transition = object(value);
  return !!transition
    && exactKeys(transition, ["fromVersion", "kind", "restoreVersion", "events"], ["fromVersion", "kind", "events"])
    && nonNegativeInteger(transition.fromVersion)
    && (transition.kind === "forward" || transition.kind === "replace")
    && optional(transition.restoreVersion, nonNegativeInteger)
    && (transition.kind === "replace" || transition.restoreVersion === undefined)
    && array(transition.events, gameTransitionMove, 512)
    && (transition.kind === "forward" || transition.events.length === 0);
}

const cardViews = (value: unknown): value is CardView[] => array(value, cardView, MAX_CARDS);

function playerView(value: unknown): value is PlayerView {
  const player = object(value);
  if (!player || !exactKeys(player, [
    "seat", "heroCardId", "heroInstanceId", "heroTapped", "heroAbilitiesLost", "heroCounters", "heroDefCounters", "heroSubcards",
    "heroAbilityLabels", "heroAttackAbilityIndexes", "heroTapAbilityIndexes", "heroUsedAbilityIndexes", "heroName",
    "life", "actionPoints", "resources", "chi", "hand", "handCount", "deckCount", "deck",
    "arsenal", "arsenalCount", "arsenalCapacity", "arsenalZones", "pitch", "pitchCount", "graveyard", "banish", "soul",
    "visibleDeckTop", "equipment", "weapons", "board",
  ], [
    "seat", "heroCardId", "heroInstanceId", "heroName", "life", "actionPoints", "resources",
    "hand", "handCount", "deckCount", "arsenal", "arsenalCount", "pitch", "pitchCount",
    "graveyard", "banish", "soul", "equipment", "weapons", "board",
  ])) return false;
  return seat(player.seat) && id(player.heroCardId) && instanceId(player.heroInstanceId)
    && optional(player.heroTapped, (v): v is boolean => typeof v === "boolean")
    && optional(player.heroAbilitiesLost, (v): v is true => v === true)
    && optional(player.heroCounters, numberRecord) && optional(player.heroDefCounters, nonNegativeInteger)
    && optional(player.heroSubcards, cardViews)
    && string(player.heroName, MAX_SHORT_TEXT, false)
    && optional(player.heroAbilityLabels, (v): v is string[] =>
      array(v, (label): label is string => string(label, MAX_SHORT_TEXT, false), 33))
    && optional(player.heroAttackAbilityIndexes, abilityIndexes)
    && optional(player.heroTapAbilityIndexes, abilityIndexes)
    && optional(player.heroUsedAbilityIndexes, abilityIndexes)
    && finite(player.life) && finite(player.actionPoints) && finite(player.resources)
    && optional(player.chi, finite) && cardViews(player.hand) && nonNegativeInteger(player.handCount)
    && nonNegativeInteger(player.deckCount) && optional(player.deck, cardViews) && cardViews(player.arsenal)
    && nonNegativeInteger(player.arsenalCount)
    && optional(player.arsenalCapacity, (v): v is number => v === 1 || v === 2)
    && optional(player.arsenalZones, (v): v is number => v === 1 || v === 2)
    && cardViews(player.pitch)
    && nonNegativeInteger(player.pitchCount) && cardViews(player.graveyard) && cardViews(player.banish)
    && cardViews(player.soul)
    && optional(player.visibleDeckTop, cardView)
    && equipmentRecord(player.equipment, cardView) && cardViews(player.weapons) && cardViews(player.board);
}

function chainLink(value: unknown): boolean {
  const link = object(value);
  return !!link && exactKeys(link, [
    "attackingCard", "defendingCards", "attackValue", "defenseValue", "damage", "resolved",
    "attackModifiers", "defenseModifiers", "onHitEffects", "damageToPrevent", "preventionModifiers", "damageUnpreventable", "onStack", "hit", "goAgain", "goAgainBlocked", "defenseReactionsBlockedFromHand", "defenseReactionsBlockedFromArsenal", "wagered", "wagerRewards", "dominate", "overpower", "veil", "maxNonBlockDefenders", "reactions", "targetAllyName", "targetAlly", "additionalTargets",
  ], ["attackingCard", "defendingCards", "attackValue", "defenseValue", "damage", "resolved", "reactions"])
    && cardView(link.attackingCard) && cardViews(link.defendingCards) && finite(link.attackValue)
    && finite(link.defenseValue) && finite(link.damage) && typeof link.resolved === "boolean"
    && optional(link.attackModifiers, combatValueModifiers)
    && optional(link.defenseModifiers, combatValueModifiers)
    && optional(link.onHitEffects, onHitEffects)
    && optional(link.damageToPrevent, nonNegativeInteger)
    && optional(link.preventionModifiers, combatValueModifiers)
    && optional(link.damageUnpreventable, (v): v is true => v === true)
    && optional(link.onStack, (v): v is boolean => typeof v === "boolean")
    && optional(link.hit, (v): v is boolean => typeof v === "boolean")
    && optional(link.goAgain, (v): v is boolean => typeof v === "boolean")
    && optional(link.goAgainBlocked, (v): v is true => v === true)
    && optional(link.defenseReactionsBlockedFromHand, (v): v is true => v === true)
    && optional(link.defenseReactionsBlockedFromArsenal, (v): v is true => v === true)
    && optional(link.wagered, (v): v is boolean => typeof v === "boolean")
    && optional(link.wagerRewards, (v): v is string[] => shortStrings(v, 32))
    && optional(link.dominate, (v): v is boolean => typeof v === "boolean")
    && optional(link.overpower, (v): v is boolean => typeof v === "boolean")
    && optional(link.veil, (v): v is boolean => typeof v === "boolean")
    && optional(link.maxNonBlockDefenders, nonNegativeInteger)
    && cardViews(link.reactions)
    && optional(link.targetAllyName, (v): v is string => string(v, MAX_SHORT_TEXT, false))
    && optional(link.targetAlly, cardView)
    && optional(link.additionalTargets, (v): v is ChainAdditionalTargetView[] => array(v, chainAdditionalTarget, MAX_CARDS));
}

function chainAdditionalTarget(value: unknown): value is ChainAdditionalTargetView {
  const target = object(value);
  return !!target && exactKeys(target, ["ally", "damage", "damageToPrevent", "preventionModifiers"], ["ally", "damage"])
    && cardView(target.ally) && nonNegativeInteger(target.damage)
    && optional(target.damageToPrevent, nonNegativeInteger)
    && optional(target.preventionModifiers, combatValueModifiers);
}

function onHitEffects(value: unknown): value is OnHitEffectView[] {
  return array(value, (entry): entry is OnHitEffectView => {
    const effect = object(entry);
    return !!effect && exactKeys(effect, ["sourceCardId", "text", "impact"], ["sourceCardId", "text"])
      && string(effect.sourceCardId, MAX_SHORT_TEXT)
      && string(effect.text, MAX_TEXT, false)
      && optional(effect.impact, onHitImpact);
  }, MAX_CARDS);
}

function onHitImpact(value: unknown): value is OnHitImpactView {
  const impact = object(value);
  return !!impact && Object.keys(impact).length > 0 && exactKeys(impact, [
    "damage", "delayedDamage", "drawCards", "discardCards", "destroysArsenal",
    "damagesEquipment", "createsToken", "grantsTempo",
  ], [])
    && optional(impact.damage, nonNegativeInteger)
    && optional(impact.delayedDamage, nonNegativeInteger)
    && optional(impact.drawCards, nonNegativeInteger)
    && optional(impact.discardCards, nonNegativeInteger)
    && optional(impact.destroysArsenal, (entry): entry is true => entry === true)
    && optional(impact.damagesEquipment, (entry): entry is true => entry === true)
    && optional(impact.createsToken, (entry): entry is true => entry === true)
    && optional(impact.grantsTempo, (entry): entry is true => entry === true);
}

function combatValueModifiers(value: unknown): value is CombatValueModifierView[] {
  return array(value, (entry): entry is CombatValueModifierView => {
    const modifier = object(entry);
    return !!modifier && exactKeys(modifier, ["sourceCardId", "amount"])
      && string(modifier.sourceCardId, MAX_SHORT_TEXT) && finite(modifier.amount);
  }, MAX_CARDS);
}

function attackQueueEntry(value: unknown): value is AttackQueueEntryView {
  const entry = object(value);
  return !!entry && exactKeys(entry, ["card", "seat"], ["card", "seat"])
    && cardView(entry.card) && seat(entry.seat);
}

function stackLayer(value: unknown): boolean {
  const layer = object(value);
  return !!layer && exactKeys(
    layer,
    ["card", "seat", "label", "labelMessage", "optional", "count"],
    ["card", "seat", "label", "optional"],
  )
    && (layer.card === null || cardView(layer.card)) && seat(layer.seat)
    && string(layer.label, MAX_SHORT_TEXT) && typeof layer.optional === "boolean"
    && (layer.labelMessage === undefined || decodeGameMessage(layer.labelMessage) !== null)
    && (layer.count === undefined
      || (integer(layer.count) && layer.count >= 2 && layer.count <= MAX_CARDS));
}

const EFFECT_LIFETIMES = new Set<unknown>(["once", "chain", "turn", "later", "game"] satisfies EffectLifetime[]);

function ongoingEffectFacts(value: unknown): boolean {
  const facts = object(value);
  return !!facts && exactKeys(
    facts,
    [
      "power", "playCostReduction", "activationCostReduction", "goAgain", "dominate", "onHitDraw",
      "preventDamage", "nextAttack",
    ],
    [],
  )
    && optional(facts.power, integer)
    && optional(facts.playCostReduction, integer)
    && optional(facts.activationCostReduction, integer)
    && optional(facts.onHitDraw, positiveInteger)
    && optional(facts.preventDamage, positiveInteger)
    && (facts.goAgain === undefined || facts.goAgain === true)
    && (facts.dominate === undefined || facts.dominate === true)
    && (facts.nextAttack === undefined || facts.nextAttack === true);
}

function ongoingEffect(value: unknown): boolean {
  const effect = object(value);
  return !!effect && exactKeys(
    effect,
    [
      "seat", "cardId", "label", "sourceHidden", "sourceSeat", "summary", "summaryMessage",
      "lifetime", "duration", "durationMessage", "recurring", "inactive", "facts",
    ],
    ["seat", "cardId", "label"],
  )
    && seat(effect.seat) && string(effect.cardId, MAX_ID) && string(effect.label, MAX_SHORT_TEXT)
    && (effect.sourceHidden === undefined || (effect.sourceHidden === true && effect.cardId === ""))
    && (effect.sourceSeat === undefined || seat(effect.sourceSeat))
    && (effect.summary === undefined || string(effect.summary, MAX_SHORT_TEXT))
    && (effect.summaryMessage === undefined || decodeGameMessage(effect.summaryMessage) !== null)
    && (effect.lifetime === undefined || EFFECT_LIFETIMES.has(effect.lifetime))
    && (effect.duration === undefined || string(effect.duration, MAX_SHORT_TEXT))
    && (effect.durationMessage === undefined || decodeGameMessage(effect.durationMessage) !== null)
    && (effect.recurring === undefined || effect.recurring === true)
    && (effect.inactive === undefined || effect.inactive === true)
    && (effect.facts === undefined || ongoingEffectFacts(effect.facts));
}

function seatCounters(value: unknown): value is [number, number] {
  return Array.isArray(value) && value.length === 2 && value.every(nonNegativeInteger);
}

function gameTurnStats(value: unknown): value is GameTurnStatsView {
  const stats = object(value);
  return !!stats && exactKeys(stats, [
    "turn", "activePlayer", "attacks", "threatened", "blocked", "damageDealt", "allyAbsorbed", "lifeGained", "lifeLost",
  ], ["turn", "activePlayer", "attacks", "threatened", "blocked", "damageDealt"])
    && nonNegativeInteger(stats.turn) && seat(stats.activePlayer)
    && seatCounters(stats.attacks) && seatCounters(stats.threatened)
    && seatCounters(stats.blocked) && seatCounters(stats.damageDealt)
    && (stats.allyAbsorbed === undefined || seatCounters(stats.allyAbsorbed))
    && (stats.lifeGained === undefined || seatCounters(stats.lifeGained))
    && (stats.lifeLost === undefined || seatCounters(stats.lifeLost));
}

function gameStats(value: unknown): value is GameStatsView {
  const stats = object(value);
  return !!stats && exactKeys(stats, ["turns"])
    && array(stats.turns, gameTurnStats, MAX_REPLAY_VIEWS);
}

function gameClockSummary(value: unknown): value is GameClockSummary {
  const clock = object(value);
  return !!clock && exactKeys(clock, ["seatMs"]) && seatCounters(clock.seatMs);
}

function gameClockView(value: unknown): value is GameClockView {
  const clock = object(value);
  return !!clock && exactKeys(clock, ["awaiting", "seatMs"])
    && nullableSeat(clock.awaiting) && seatCounters(clock.seatMs);
}

/** Decode the `rooms.clock` database column. */
export function decodeRoomClock(value: unknown): RoomClock | null {
  const clock = object(value);
  return clock && exactKeys(clock, ["awaiting", "since", "seatMs"])
    && nullableSeat(clock.awaiting) && nonNegativeInteger(clock.since) && seatCounters(clock.seatMs)
    ? value as RoomClock
    : null;
}

/** Decode the final clock stored with a finishing replay. */
export function decodeGameClockSummary(value: unknown): GameClockSummary | null {
  return gameClockSummary(value) ? value : null;
}

const historyAchievementId = (value: unknown): value is HistoryAchievementId =>
  typeof value === "string" && (HISTORY_ACHIEVEMENT_IDS as readonly string[]).includes(value);

export function decodeReplayPendingAchievements(value: unknown): ReplayPendingAchievements | null {
  const pending = object(value);
  if (!pending || !exactKeys(pending, ["0", "1"], [])) return null;
  const result: ReplayPendingAchievements = {};
  for (const seat of ["0", "1"] as const) {
    if (!(seat in pending)) continue;
    const checks = pending[seat];
    if (!array(checks, historyAchievementId, HISTORY_ACHIEVEMENT_IDS.length)
      || checks.length === 0 || new Set(checks).size !== checks.length) return null;
    result[seat] = checks;
  }
  return result;
}

function actionLimitFact(value: unknown): value is NonNullable<PlayerTurnFactsView["actionLimit"]> {
  const limit = object(value);
  return !!limit && exactKeys(limit, ["turn", "remaining"], ["turn", "remaining"])
    && nonNegativeInteger(limit.turn) && nonNegativeInteger(limit.remaining);
}

function playerTurnFacts(value: unknown): value is PlayerTurnFactsView {
  const facts = object(value);
  return !!facts && exactKeys(facts, [
    "attacks", "weaponAttacks", "playedSubtypes", "usedOncePerTurnEffectSourceIds", "dealtDamage",
    "physicalDamageDealt", "arcaneDamageDealt", "damageTaken",
    "physicalDamageTaken", "arcaneDamageTaken", "banishedSixPlusThisTurn",
    "chargesThisTurn", "yellowSoulThisTurn", "soulBanishedThisChain", "weaponAttacksProhibited", "actionLimit",
    "actionsThisTurn",
  ], [
    "attacks", "weaponAttacks", "playedSubtypes", "usedOncePerTurnEffectSourceIds", "dealtDamage",
    "physicalDamageDealt", "arcaneDamageDealt", "damageTaken",
    "physicalDamageTaken", "arcaneDamageTaken",
  ])
    && nonNegativeInteger(facts.attacks)
    && nonNegativeInteger(facts.weaponAttacks)
    && optional(facts.banishedSixPlusThisTurn, (value): value is boolean => typeof value === "boolean")
    && optional(facts.chargesThisTurn, nonNegativeInteger)
    && optional(facts.yellowSoulThisTurn, (value): value is boolean => typeof value === "boolean")
    && optional(facts.soulBanishedThisChain, nonNegativeInteger)
    && optional(facts.weaponAttacksProhibited, (value): value is boolean => typeof value === "boolean")
    && optional(facts.actionLimit, actionLimitFact)
    && optional(facts.actionsThisTurn, nonNegativeInteger)
    && shortStrings(facts.playedSubtypes)
    && array(facts.usedOncePerTurnEffectSourceIds, instanceId, MAX_CARDS)
    && typeof facts.dealtDamage === "boolean"
    && typeof facts.physicalDamageDealt === "boolean"
    && typeof facts.arcaneDamageDealt === "boolean"
    && typeof facts.damageTaken === "boolean"
    && typeof facts.physicalDamageTaken === "boolean"
    && typeof facts.arcaneDamageTaken === "boolean";
}

function turnFacts(value: unknown): value is TurnFactsView {
  const facts = object(value);
  return !!facts && exactKeys(facts, ["players"])
    && Array.isArray(facts.players) && facts.players.length === 2
    && facts.players.every(playerTurnFacts);
}

function pendingDecision(value: unknown): boolean {
  const decision = object(value);
  return !!decision && exactKeys(decision, [
    "player", "kind", "prompt", "promptMessage", "warningMessage", "options", "minimumSelections", "maximumSelections", "distinctCardNames", "defaultOption", "optionLabels", "optionMessages", "chosenOptions", "chosenOptionMessages", "optionCounts", "optionCards", "optionEnabledCards", "revealedCards", "lookedCards", "stagedCards", "stagedHandCount", "stagedDefense", "stagedAttack", "stagedAttackModifiers", "defenderDefense",
    "reactionDefense",
    "resourcePayment", "preStackSource", "optionLayout", "sourceInstanceId", "triggerTarget",
  ], ["player", "kind", "prompt"])
    && seat(decision.player) && DECISION_KINDS.has(String(decision.kind))
    && string(decision.prompt, MAX_TEXT)
    && optional(decision.promptMessage, (value): value is GameMessage => decodeGameMessage(value) !== null)
    && optional(decision.warningMessage, (value): value is GameMessage => decodeGameMessage(value) !== null)
    && optional(decision.options, (v): v is string[] => shortStrings(v))
    && optional(decision.minimumSelections, nonNegativeInteger)
    && optional(decision.maximumSelections, nonNegativeInteger)
    && optional(decision.distinctCardNames, (v): v is boolean => typeof v === "boolean")
    && optional(decision.defaultOption, (v): v is string => string(v, MAX_SHORT_TEXT, false))
    && optional(decision.triggerTarget, (v): v is NonNullable<PendingDecision["triggerTarget"]> => {
      const target = object(v);
      return !!target && exactKeys(target, ["sourceInstanceId", "sourceCardId"], ["sourceInstanceId", "sourceCardId"])
        && nonNegativeInteger(target.sourceInstanceId) && string(target.sourceCardId, MAX_SHORT_TEXT, false);
    })
    && optional(decision.optionLabels, (v): v is string[] => shortStrings(v))
    && optional(decision.optionMessages, (v): v is Array<GameMessage | null> =>
      array(v, (item): item is GameMessage | null => item === null || decodeGameMessage(item) !== null, MAX_CARDS))
    && optional(decision.chosenOptions, (v): v is string[] => shortStrings(v))
    && optional(decision.chosenOptionMessages, (v): v is Array<GameMessage | null> =>
      array(v, (item): item is GameMessage | null => item === null || decodeGameMessage(item) !== null, MAX_CARDS))
    && optional(decision.optionCounts, (v): v is Array<number | null> =>
      array(v, (count): count is number | null =>
        count === null || (integer(count) && count >= 2 && count <= MAX_CARDS), MAX_CARDS))
    && optional(decision.optionCards, (v): v is Array<CardView | null> =>
      array(v, (item): item is CardView | null => item === null || cardView(item), MAX_CARDS))
    && optional(decision.optionEnabledCards, (v): v is CardView[][] => array(v, cardViews, MAX_CARDS))
    && optional(decision.revealedCards, cardViews)
    && optional(decision.lookedCards, cardViews)
    && optional(decision.stagedCards, cardViews)
    && optional(decision.stagedHandCount, (value): value is number =>
      nonNegativeInteger(value) && value <= MAX_CARDS)
    && optional(decision.stagedDefense, finite)
    && optional(decision.stagedAttack, nonNegativeInteger)
    && optional(decision.stagedAttackModifiers, combatValueModifiers)
    && optional(decision.defenderDefense, (value): value is DefenderDefenseView[] =>
      array(value, (entry): entry is DefenderDefenseView => {
        const item = object(entry);
        return !!item && exactKeys(item, ["instanceId", "defense", "attack", "triggersPhantasm"], ["instanceId", "defense", "attack"])
          && instanceId(item.instanceId) && nonNegativeInteger(item.defense)
          && nonNegativeInteger(item.attack)
          && optional(item.triggersPhantasm, (v): v is true => v === true);
      }, MAX_CARDS))
    && optional(decision.reactionDefense, (value): value is ReactionDefenseView[] =>
      array(value, (entry): entry is ReactionDefenseView => {
        const item = object(entry);
        return !!item && exactKeys(item, ["instanceId", "defense"], ["instanceId", "defense"])
          && instanceId(item.instanceId) && nonNegativeInteger(item.defense);
      }, MAX_CARDS))
    && optional(decision.optionLayout, (value): value is "effect-list" => value === "effect-list")
    && optional(decision.sourceInstanceId, instanceId)
    && optional(decision.resourcePayment, (value): value is PendingDecision["resourcePayment"] => {
      const payment = object(value);
      return !!payment && exactKeys(payment, ["cost", "options", "sourceInstanceId"], ["cost", "options"])
        && nonNegativeInteger(payment.cost)
        && optional(payment.sourceInstanceId, instanceId)
        && array(payment.options, (entry): entry is {
          optionId: string;
          pitchInstanceIds: number[];
        } => {
          const option = object(entry);
          return !!option && exactKeys(option, ["optionId", "pitchInstanceIds"])
            && string(option.optionId, MAX_SHORT_TEXT, false)
            && instanceIds(option.pitchInstanceIds);
        }, MAX_CARDS);
    })
    && optional(decision.preStackSource, (value): value is PendingDecision["preStackSource"] => {
      const source = object(value);
      return !!source && exactKeys(source, ["card", "zone"], ["card", "zone"])
        && cardView(source.card)
        && (source.zone === "hand" || source.zone === "arsenal" || PLAYABLE_ZONES.has(String(source.zone))
          || source.zone === "hero" || source.zone === "equipment" || source.zone === "weapon" || source.zone === "board");
    })
    && (!(Array.isArray(decision.options) && Array.isArray(decision.optionCards))
      || decision.options.length === decision.optionCards.length)
    && (!(Array.isArray(decision.options) && Array.isArray(decision.optionEnabledCards))
      || decision.options.length === decision.optionEnabledCards.length)
    && (!(Array.isArray(decision.options) && Array.isArray(decision.optionLabels))
      || decision.options.length === decision.optionLabels.length)
    && (!(Array.isArray(decision.options) && Array.isArray(decision.optionMessages))
      || decision.options.length === decision.optionMessages.length)
    && (decision.chosenOptionMessages === undefined
      || (Array.isArray(decision.chosenOptions) && Array.isArray(decision.chosenOptionMessages)
        && decision.chosenOptions.length === decision.chosenOptionMessages.length))
    && (!(Array.isArray(decision.options) && Array.isArray(decision.optionCounts))
      || decision.options.length === decision.optionCounts.length)
    && ((decision.minimumSelections === undefined) === (decision.maximumSelections === undefined))
    && (decision.maximumSelections === undefined || (
      decision.kind === "choose-target"
      && Array.isArray(decision.options)
      && Number(decision.minimumSelections) <= Number(decision.maximumSelections)
      && Number(decision.maximumSelections) <= decision.options.length
    ))
    && (decision.distinctCardNames === undefined || decision.maximumSelections !== undefined)
    && (typeof decision.defaultOption !== "string"
      || (Array.isArray(decision.options) && decision.options.includes(decision.defaultOption)));
}

export function decodeGameView(value: unknown): GameView | null {
  const view = object(value);
  if (!view || !exactKeys(view, [
    "gameId", "turn", "phase", "activePlayer", "priorityPlayer", "endTurnPassPending", "players", "chain", "stack",
    "stackContext", "attackQueue", "ongoing", "pendingDecision", "gameStats", "turnFacts", "winner", "drawOfferSeat",
    "log", "logEntries",
  ], [
    "gameId", "turn", "phase", "activePlayer", "priorityPlayer", "players", "chain", "stack",
    "ongoing", "pendingDecision", "winner", "log",
  ])) return null;
  const valid = id(view.gameId) && nonNegativeInteger(view.turn) && PHASES.has(String(view.phase))
    && seat(view.activePlayer) && seat(view.priorityPlayer)
    && optional(view.endTurnPassPending, (v): v is true => v === true)
    && Array.isArray(view.players) && view.players.length === 2 && view.players.every(playerView)
    && Array.isArray(view.chain) && view.chain.length <= MAX_CARDS && view.chain.every(chainLink)
    && Array.isArray(view.stack) && view.stack.length <= MAX_CARDS && view.stack.every(stackLayer)
    && optional(view.stackContext, (v): v is string => string(v, MAX_SHORT_TEXT, false))
    && optional(view.attackQueue, (v): v is AttackQueueEntryView[] =>
      array(v, attackQueueEntry, MAX_CARDS) && v.length > 0)
    && Array.isArray(view.ongoing) && view.ongoing.length <= MAX_CARDS && view.ongoing.every(ongoingEffect)
    && (view.pendingDecision === null || pendingDecision(view.pendingDecision))
    && optional(view.gameStats, gameStats)
    && optional(view.turnFacts, turnFacts)
    && nullableSeat(view.winner)
    && optional(view.drawOfferSeat, seat)
    && array(view.log, (item): item is string => string(item, MAX_TEXT), MAX_LOG)
    && optional(view.logEntries, (entries): entries is GameLogViewEntry[] =>
      gameLogViewEntries(entries, view.log));
  return valid ? value as GameView : null;
}

function roomSummary(value: unknown): value is RoomSummary {
  const room = object(value);
  return !!room && exactKeys(room, ["code", "format", "heroes", "createdAt", "spectateOnly", "started", "yours", "cardPoolMode"], ["code", "format", "heroes", "createdAt"])
    && string(room.code, 6, false) && FORMATS.has(String(room.format))
    && Array.isArray(room.heroes) && room.heroes.length === 2
    && room.heroes.every((hero) => hero === null || string(hero, MAX_SHORT_TEXT, false))
    && nonNegativeInteger(room.createdAt)
    && optional(room.spectateOnly, (v): v is boolean => typeof v === "boolean")
    && optional(room.started, (v): v is true => v === true)
    && optional(room.yours, (v): v is boolean => typeof v === "boolean")
    && optional(room.cardPoolMode, (v): v is "future" | "open" => v === "future" || v === "open");
}

/** A playmat id is client presentation data; the wire only bounds its shape. */
export function playmatRef(value: unknown): value is string {
  return string(value, 40, false) && /^[a-z0-9-]+$/.test(value);
}

function playerProfile(value: unknown): boolean {
  const profile = object(value);
  return !!profile && exactKeys(profile, ["username", "badge", "playmat"], ["username", "badge"])
    && string(profile.username, MAX_SHORT_TEXT, false)
    && (profile.badge === null || isPlayerBadge(profile.badge))
    && optional(profile.playmat, playmatRef);
}

function roomInvite(value: unknown): boolean {
  const room = object(value);
  return !!room && exactKeys(room, ["code", "format", "spectateOnly", "yours", "cardPoolMode"], ["code", "format"])
    && string(room.code, 6, false) && FORMATS.has(String(room.format))
    && optional(room.spectateOnly, (v): v is boolean => typeof v === "boolean")
    && optional(room.yours, (v): v is boolean => typeof v === "boolean")
    && optional(room.cardPoolMode, (v): v is "future" | "open" => v === "future" || v === "open");
}

function friendSummary(value: unknown): value is FriendSummary {
  const friend = object(value);
  return !!friend && exactKeys(friend, ["username", "presence", "friendsSince", "unreadCount"])
    && username(friend.username) && (friend.presence === "online" || friend.presence === "offline")
    && nonNegativeInteger(friend.friendsSince) && nonNegativeInteger(friend.unreadCount);
}

function friendRequestSummary(value: unknown): value is FriendRequestSummary {
  const request = object(value);
  return !!request && exactKeys(request, ["username", "direction", "createdAt"])
    && username(request.username) && (request.direction === "incoming" || request.direction === "outgoing")
    && nonNegativeInteger(request.createdAt);
}

function chatMessage(value: unknown): value is ChatMessage {
  const message = object(value);
  return !!message && exactKeys(message, ["id", "friendUsername", "senderUsername", "text", "sentAt", "readAt"])
    && decimalId(message.id) && username(message.friendUsername) && username(message.senderUsername)
    && string(message.text, MAX_CHAT_TEXT, false) && nonNegativeInteger(message.sentAt)
    && (message.readAt === null || nonNegativeInteger(message.readAt));
}

function friendGameInvite(value: unknown): value is FriendGameInvite {
  const invite = object(value);
  return !!invite && exactKeys(invite, ["inviteId", "fromUsername", "room", "sentAt"])
    && requestId(invite.inviteId) && username(invite.fromUsername) && roomInvite(invite.room)
    && nonNegativeInteger(invite.sentAt);
}

function matchPrepPhase(value: unknown): value is MatchPrepPhase {
  return value === "accept" || value === "choose-first" || value === "select-arena" || value === "select-deck";
}

function prepSeat(value: unknown): boolean {
  const item = object(value);
  return !!item && exactKeys(item, ["username", "heroId", "heroName", "ready", "connected", "accepted", "arenaLocked", "arena"], ["username", "heroId", "heroName", "ready", "connected", "arenaLocked"])
    && string(item.username, MAX_SHORT_TEXT, false) && id(item.heroId)
    && string(item.heroName, MAX_SHORT_TEXT, false)
    && typeof item.arenaLocked === "boolean"
    && optional(item.arena, revealedArena)
    && typeof item.ready === "boolean" && typeof item.connected === "boolean"
    && optional(item.accepted, (v): v is boolean => typeof v === "boolean");
}

function prepView(value: unknown): value is PrepView {
  const prep = object(value);
  if (!prep || !exactKeys(prep, ["format", "seats", "yourSeat", "yourDeckId", "die", "startPlayer", "botGame", "soloGame", "sandbox", "searching", "cardPoolMode", "deadlineAt", "deadlinePhase", "phase", "yourArena", "yourPresentedDeck"], ["format", "seats", "yourSeat", "die", "startPlayer", "phase"])) return false;
  let dieValid = prep.die === null;
  if (!dieValid) {
    const die = object(prep.die);
    dieValid = !!die && exactKeys(die, ["rolls", "winner"])
      && Array.isArray(die.rolls) && die.rolls.length === 2
      && die.rolls.every((roll) => integer(roll) && roll >= 1 && roll <= 6)
      && seat(die.winner);
  }
  return FORMATS.has(String(prep.format)) && Array.isArray(prep.seats) && prep.seats.length === 2
    && prep.seats.every((item) => item === null || prepSeat(item)) && seat(prep.yourSeat)
    && optional(prep.yourDeckId, id)
    && optional(prep.botGame, (v): v is boolean => typeof v === "boolean")
    && optional(prep.soloGame, (v): v is boolean => typeof v === "boolean")
    && optional(prep.sandbox, (v): v is true => v === true)
    && optional(prep.searching, (v): v is true => v === true)
    && (prep.searching === undefined || prep.phase === "waiting")
    && optional(prep.cardPoolMode, (v): v is "future" | "open" => v === "future" || v === "open")
    && optional(prep.deadlineAt, nonNegativeInteger)
    && (prep.phase === "waiting" || matchPrepPhase(prep.phase))
    && optional(prep.yourArena, presentedArena)
    && optional(prep.yourPresentedDeck, (v): v is string[] => array(v, id, MAX_INPUT_CARDS))
    && optional(prep.deadlinePhase, matchPrepPhase)
    && ((prep.deadlineAt === undefined) === (prep.deadlinePhase === undefined))
    && dieValid && nullableSeat(prep.startPlayer)
    && (prep.phase === "waiting"
      ? prep.seats.some((item) => item === null) && prep.die === null
      : prep.seats.every((item) => item !== null) && prep.die !== null)
    && ((prep.phase === "select-arena" || prep.phase === "select-deck") === (prep.startPlayer !== null))
    && (prep.phase !== "select-arena" || !prep.seats.every((item) => object(item)?.arenaLocked === true))
    && prep.seats.every((item) => {
      if (item === null) return prep.phase !== "select-deck";
      const member = object(item);
      return !!member
        && (member.arena === undefined || (prep.phase === "select-deck" && member.arenaLocked === true))
        && (prep.phase !== "select-deck" || member.arena !== undefined)
        && (member.arenaLocked !== true || prep.phase === "select-arena" || prep.phase === "select-deck")
        && (member.ready !== true || prep.phase === "select-deck");
    })
    && ((prep.yourArena !== undefined) === (object(prep.seats[Number(prep.yourSeat)])?.arenaLocked === true))
    && (prep.yourPresentedDeck === undefined || prep.phase === "select-deck")
    && (prep.deadlinePhase === undefined || prep.deadlinePhase === prep.phase);
}

function botRematch(value: unknown): boolean {
  const rematch = object(value);
  return !!rematch && exactKeys(rematch, ["format", "deckId", "bot"])
    && FORMATS.has(String(rematch.format)) && id(rematch.deckId) && BOT_OPPONENTS.has(String(rematch.bot));
}

function soloRematch(value: unknown): boolean {
  const rematch = object(value);
  return !!rematch && exactKeys(rematch, ["format", "deckId", "opponentDeckId"])
    && FORMATS.has(String(rematch.format)) && id(rematch.deckId) && id(rematch.opponentDeckId);
}

function backgroundMatchmakingStatus(value: unknown): boolean {
  const status = object(value);
  if (!status || typeof status.state !== "string") return false;
  if (status.state === "inactive") return exactKeys(status, ["state"]);
  if (status.state === "pending" || status.state === "searching") {
    return exactKeys(status, ["state", "format"])
      && FORMATS.has(String(status.format));
  }
  if (status.state !== "offer") return false;
  const opponent = object(status.opponent);
  return exactKeys(status, [
    "state", "format", "roomCode", "deadlineAt", "opponent",
    "acceptedByYou", "opponentAccepted",
  ])
    && FORMATS.has(String(status.format))
    && typeof status.roomCode === "string" && /^[A-Z0-9]{6}$/.test(status.roomCode)
    && nonNegativeInteger(status.deadlineAt)
    && !!opponent
    && exactKeys(opponent, ["username", "heroId", "heroName"])
    && string(opponent.username, MAX_SHORT_TEXT, false)
    && id(opponent.heroId)
    && string(opponent.heroName, MAX_SHORT_TEXT, false)
    && typeof status.acceptedByYou === "boolean"
    && typeof status.opponentAccepted === "boolean";
}

/** Decode complete application messages, including reconstructed game state. */
export function decodeServerMessage(value: unknown): ServerMessage | null {
  return decodeStateMessage(value) ?? decodeServerEvent(value);
}

function decodeStateMessage(value: unknown): StateMessage | null {
  const message = object(value);
  if (!message || message.type !== "state") return null;
  const valid = exactKeys(message, [
    "type", "version", "view", "transition", "playerProfiles", "yourSeat", "legal", "actionCandidates",
    "spectators", "lastActionAt", "clock", "botGame", "soloGame", "sandbox", "boardSeat", "cardArt", "passUntil", "endTurnWarning",
  ], ["type", "version", "view", "playerProfiles", "yourSeat", "legal", "lastActionAt"])
    && optional(message.clock, gameClockView)
    && optional(message.cardArt, (v): v is [Record<string, string>, Record<string, string>] =>
      Array.isArray(v) && v.length === 2 && v.every((map) => cardArtMap(map, false, MAX_CARDS)))
    && nonNegativeInteger(message.version) && decodeGameView(message.view) !== null && nullableSeat(message.yourSeat)
    && optional(message.transition, gameTransitionView)
    && Array.isArray(message.playerProfiles) && message.playerProfiles.length === 2
    && message.playerProfiles.every(playerProfile)
    && array(message.legal, decodeGameIntentValue, MAX_LEGAL_INTENTS)
    && optional(message.actionCandidates, (v): v is GameIntent[] =>
      array(v, decodeGameIntentValue, MAX_LEGAL_INTENTS))
    && optional(message.spectators, nonNegativeInteger)
    && optional(message.botGame, (v): v is boolean => typeof v === "boolean")
    && optional(message.soloGame, (v): v is boolean => typeof v === "boolean")
    && optional(message.sandbox, (v): v is true => v === true)
    && optional(message.boardSeat, (v): v is 0 | 1 => v === 0 || v === 1)
    && optional(message.passUntil, passUntilMode)
    && optional(message.endTurnWarning, (v): v is true => v === true)
    && Array.isArray(message.lastActionAt) && message.lastActionAt.length === 2
    && message.lastActionAt.every(nonNegativeInteger);
  return valid ? value as StateMessage : null;
}

function passUntilMode(value: unknown): value is PassUntilMode {
  return value === "chain-link" || value === "turn";
}

/** Queued pool → deck pool → searchers; every cell present and non-negative. */
function queuePoolCounts(value: unknown): boolean {
  const byQueued = object(value);
  return !!byQueued && exactKeys(byQueued, [...CARD_POOL_MODES]) && Object.values(byQueued).every((byDeck) => {
    const cells = object(byDeck);
    return !!cells && exactKeys(cells, [...CARD_POOL_MODES]) && Object.values(cells).every(nonNegativeInteger);
  });
}

/** Events sent directly on the socket; game state travels inside state-frame. */
function decodeServerEvent(value: unknown): Exclude<ServerMessage, StateMessage> | null {
  const message = object(value);
  if (!message || !string(message.type, 32, false)) return null;
  const version = () => nonNegativeInteger(message.version);
  let valid = false;
  switch (message.type) {
    case "bot-fallback-needed":
      valid = exactKeys(message, ["type", "code", "version", "runtimeId", "delayMs"]) && roomCode(message.code) && version() && runtimeId(message.runtimeId) && nonNegativeInteger(message.delayMs) && Number(message.delayMs) <= 10_000;
      break;
    case "bot-task":
      return decodeBotTask(value);
    case "bot-runtime":
      valid = exactKeys(message, ["type", "code", "runtimeId"]) && roomCode(message.code) && runtimeId(message.runtimeId);
      break;
    case "bot-result":
      valid = exactKeys(message, ["type", "code", "commandId", "version", "status"])
        && roomCode(message.code) && commandId(message.commandId) && version()
        && typeof message.status === "string" && BOT_RESULT_STATUSES.has(message.status);
      break;
    case "authed":
      valid = exactKeys(message, ["type", "username"]) && string(message.username, MAX_SHORT_TEXT, false);
      break;
    case "social-snapshot": {
      const snapshot = object(message.snapshot);
      valid = exactKeys(message, ["type", "snapshot"]) && !!snapshot
        && exactKeys(snapshot, ["friends", "requests"])
        && array(snapshot.friends, friendSummary, MAX_SOCIAL_ITEMS)
        && array(snapshot.requests, friendRequestSummary, MAX_SOCIAL_ITEMS);
      break;
    }
    case "friend-presence":
      valid = exactKeys(message, ["type", "username", "presence"])
        && username(message.username) && (message.presence === "online" || message.presence === "offline");
      break;
    case "chat-history":
      valid = exactKeys(message, ["type", "username", "messages", "hasMore"])
        && username(message.username) && array(message.messages, chatMessage, 51)
        && typeof message.hasMore === "boolean";
      break;
    case "chat-message":
      valid = exactKeys(message, ["type", "message"]) && chatMessage(message.message);
      break;
    case "friend-game-invite":
      valid = exactKeys(message, ["type", "invite"]) && friendGameInvite(message.invite);
      break;
    case "friend-game-invite-dismissed":
      valid = exactKeys(message, ["type", "inviteId"]) && requestId(message.inviteId);
      break;
    case "auth-failed": case "queue-left": case "match-timeout": case "spectator-kicked": case "league-updated":
      valid = exactKeys(message, ["type"]);
      break;
    case "left":
      valid = exactKeys(message, ["type", "playAgain", "playAgainSolo"], ["type"])
        && (message.playAgain === undefined || botRematch(message.playAgain))
        && (message.playAgainSolo === undefined || soloRematch(message.playAgainSolo))
        && (message.playAgain === undefined || message.playAgainSolo === undefined);
      break;
    case "background-matchmaking":
      valid = exactKeys(message, ["type", "status"])
        && backgroundMatchmakingStatus(message.status);
      break;
    case "room-created":
      valid = exactKeys(message, ["type", "code", "seat", "token", "version"])
        && string(message.code, 6, false) && seat(message.seat)
        && string(message.token, 128, false) && version();
      break;
    case "joined":
      valid = exactKeys(message, ["type", "code", "seat", "token", "spectator", "resumed", "version"], ["type", "code", "seat", "token", "version"])
        && string(message.code, 6, false) && nullableSeat(message.seat)
        && string(message.token, 128) && optional(message.spectator, (v): v is boolean => typeof v === "boolean")
        && optional(message.resumed, (v): v is true => v === true) && version();
      break;
    case "game-started": case "opponent-disconnected": case "opponent-reconnected":
      valid = exactKeys(message, ["type", "version"]) && version();
      break;
    case "emote":
      valid = exactKeys(message, ["type", "seat", "message"])
        && seat(message.seat) && EMOTE_MESSAGES.has(String(message.message));
      break;
    case "spectators":
      valid = exactKeys(message, ["type", "count", "version"])
        && nonNegativeInteger(message.count) && version();
      break;
    case "spectator-list":
      valid = exactKeys(message, ["type", "usernames", "version"])
        && array(message.usernames, (name): name is string | null => name === null || username(name), 20)
        && version();
      break;
    case "rooms":
      valid = exactKeys(message, ["type", "rooms"]) && array(message.rooms, roomSummary, MAX_ROOMS);
      break;
    case "room-info":
      valid = exactKeys(message, ["type", "room"]) && roomInvite(message.room);
      break;
    case "deck-changed":
      valid = exactKeys(message, ["type", "deckId"]) && id(message.deckId);
      break;
    case "friend-invited":
      valid = exactKeys(message, ["type", "username"]) && username(message.username);
      break;
    case "queue-status": {
      const counts = object(message.counts);
      valid = exactKeys(message, ["type", "counts"]) && !!counts
        && exactKeys(counts, [...FORMATS]) && Object.values(counts).every(queuePoolCounts);
      break;
    }
    case "queued":
      valid = exactKeys(message, ["type", "format"]) && FORMATS.has(String(message.format));
      break;
    case "prep-state":
      valid = exactKeys(message, ["type", "prep", "version"]) && prepView(message.prep) && version();
      break;
    case "error":
      valid = exactKeys(message, ["type", "code", "message"]) && ERROR_CODES.has(String(message.code))
        && string(message.message, MAX_TEXT);
      break;
  }
  return valid ? value as Exclude<ServerMessage, StateMessage> : null;
}

export function decodeReplayFile(value: unknown): ReplayFile | null {
  const replay = object(value);
  if (!replay || !nullableSeat(replay.seat)) return null;
  if (replay.version === 1) {
    if (!exactKeys(replay, ["version", "seat", "views"]) || !Array.isArray(replay.views)
      || replay.views.length > MAX_REPLAY_VIEWS) return null;
    const views = replay.views.map(decodeGameView);
    return views.every((view): view is GameView => view !== null)
      ? { version: 1, seat: replay.seat, views }
      : null;
  }
  if ((replay.version !== 2 && replay.version !== 3)
    || !exactKeys(replay, replay.version === 3
      ? ["version", "seat", "clock", "frames", "notes"]
      : ["version", "seat", "clock", "frames"], replay.version === 3
      ? ["version", "seat", "frames", "notes"]
      : ["version", "seat", "frames"])
    || !optional(replay.clock, gameClockSummary)
    || !Array.isArray(replay.frames) || replay.frames.length > MAX_REPLAY_VIEWS) return null;
  const clock = replay.clock === undefined ? {} : { clock: replay.clock };
  const frames = replay.frames.map((value, index) => {
    const frame = object(value);
    if (!frame || !exactKeys(frame, ["view", "transition"]) || !("transition" in frame)) return null;
    const view = decodeGameView(frame.view);
    const transition = frame.transition === null ? null : decodeReplayTransition(frame.transition, index);
    if (!view || (frame.transition !== null && transition === null)) return null;
    return { view, transition };
  });
  if (!frames.every((frame): frame is NonNullable<typeof frame> => frame !== null)) return null;
  if (replay.version === 2) return { version: 2, seat: replay.seat, ...clock, frames };
  const notes = decodeReplayNotes(replay.notes, frames.length);
  return notes
    ? { version: 3, seat: replay.seat, ...clock, frames, notes }
    : null;
}

/** One stored frame's transition, validated as it would be at `frameIndex` of a replay file. */
export function decodeReplayTransition(
  value: unknown,
  frameIndex: number,
): Omit<GameTransitionView, "fromVersion"> | null {
  const transition = object(value);
  return transition && gameTransitionView({ ...transition, fromVersion: frameIndex === 0 ? 0 : frameIndex - 1 })
    ? value as Omit<GameTransitionView, "fromVersion">
    : null;
}

export function decodeReplayNotes(value: unknown, frameCount: number): ReplayNote[] | null {
  if (!Array.isArray(value) || value.length > MAX_REPLAY_NOTES
    || value.length > frameCount) return null;
  const seenFrames = new Set<number>();
  const notes = value.map((entry) => {
    const note = object(entry);
    if (!note || !exactKeys(note, ["frame", "text"])
      || !nonNegativeInteger(note.frame) || note.frame >= frameCount
      || seenFrames.has(note.frame)
      || !string(note.text, MAX_REPLAY_NOTE_LENGTH, false)) return null;
    seenFrames.add(note.frame);
    return { frame: note.frame, text: note.text };
  });
  return notes.every((note): note is ReplayNote => note !== null) ? notes : null;
}

export function replayFileViews(file: ReplayFile): GameView[] {
  return file.version === 1 ? file.views : file.frames.map((frame) => frame.view);
}

export function replayFileTransitions(
  file: ReplayFile,
): Array<Omit<GameTransitionView, "fromVersion"> | null> {
  return file.version === 1
    ? file.views.map(() => null)
    : file.frames.map((frame) => frame.transition);
}

export function replayFileNotes(file: ReplayFile): ReplayNote[] {
  return file.version === 3 ? file.notes : [];
}

export function replayFileClock(file: ReplayFile): GameClockSummary | null {
  return file.version === 1 ? null : file.clock ?? null;
}

export const decodeApiError: Decoder<ApiError> = (value) => {
  const data = object(value);
  return data && exactKeys(data, ["ok", "error"]) && data.ok === false && string(data.error, MAX_TEXT)
    ? { ok: false, error: data.error }
    : null;
};

export const decodeOkResponse: Decoder<OkResponse> = (value) => {
  const data = object(value);
  return data && exactKeys(data, ["ok"]) && data.ok === true ? { ok: true } : null;
};

export const decodeBugReportResponse: Decoder<BugReportResponse> = (value) => {
  const data = object(value);
  return data && exactKeys(data, ["ok", "reportId"]) && data.ok === true && id(data.reportId)
    ? { ok: true, reportId: data.reportId }
    : null;
};

export const decodePlayerReportResponse: Decoder<PlayerReportResponse> = (value) => {
  const data = object(value);
  return data && exactKeys(data, ["ok", "reportId"]) && data.ok === true && id(data.reportId)
    ? { ok: true, reportId: data.reportId }
    : null;
};

export const decodeBugReportNotificationsResponse: Decoder<BugReportNotificationsResponse> = (value) => {
  const data = object(value);
  if (!data || !exactKeys(data, ["ok", "notifications"]) || data.ok !== true
    || !Array.isArray(data.notifications) || data.notifications.length > MAX_ROOMS) return null;
  const notifications = data.notifications.map((value): FixedBugReportNotification | null => {
    const notification = object(value);
    if (!notification
      || !exactKeys(notification, ["reportId", "fixedAt", "closedAt", "message"], ["reportId", "fixedAt"])
      || !id(notification.reportId)) return null;
    const { fixedAt, closedAt, message } = notification;
    if (fixedAt !== null && !nonNegativeInteger(fixedAt)) return null;
    if (closedAt !== undefined && !nonNegativeInteger(closedAt)) return null;
    if (message !== undefined && !string(message, 2_000, false)) return null;
    if (fixedAt === null ? closedAt === undefined || message === undefined : closedAt !== undefined) return null;
    return {
      reportId: notification.reportId, fixedAt,
      ...(closedAt === undefined ? {} : { closedAt }),
      ...(message === undefined ? {} : { message }),
    };
  });
  return notifications.every(
    (notification): notification is FixedBugReportNotification => notification !== null,
  )
    ? { ok: true, notifications }
    : null;
};

function replayShareVisibility(value: unknown): value is ReplayShareVisibility {
  return value === "public" || value === "friends";
}

function replayShare(value: unknown): value is ReplayShare {
  const share = object(value);
  return !!share && exactKeys(share, ["token", "visibility", "includeNotes"])
    && typeof share.token === "string" && REPLAY_SHARE_TOKEN_RE.test(share.token)
    && replayShareVisibility(share.visibility)
    && typeof share.includeNotes === "boolean";
}

export const decodeReplayShareInput: Decoder<ReplayShareInput> = (value) => {
  const input = object(value);
  return input && exactKeys(input, ["replayId", "visibility", "includeNotes"])
    && typeof input.replayId === "string" && /^[a-f0-9]{24}$/.test(input.replayId)
    && replayShareVisibility(input.visibility)
    && typeof input.includeNotes === "boolean"
    ? { replayId: input.replayId, visibility: input.visibility, includeNotes: input.includeNotes }
    : null;
};

export const decodeReplayShareResponse: Decoder<ReplayShareResponse> = (value) => {
  const data = object(value);
  return data && exactKeys(data, ["ok", "share"]) && data.ok === true && replayShare(data.share)
    ? { ok: true, share: { ...data.share } }
    : null;
};

function decodeReplaySummary(value: unknown): ReplaySummary | null {
  const replay = object(value);
  return replay
    && exactKeys(
      replay,
      ["id", "format", "heroIds", "yourSeat", "winner", "finishedAt", "expiresAt", "frameCount", "favorite", "share", "sandbox"],
      ["id", "format", "heroIds", "yourSeat", "winner", "finishedAt", "expiresAt", "frameCount", "favorite", "share"],
    )
    && id(replay.id)
    && FORMATS.has(String(replay.format))
    && Array.isArray(replay.heroIds) && replay.heroIds.length === 2 && replay.heroIds.every(id)
    && seat(replay.yourSeat) && nullableSeat(replay.winner)
    && nonNegativeInteger(replay.finishedAt) && nonNegativeInteger(replay.expiresAt)
    && nonNegativeInteger(replay.frameCount)
    && typeof replay.favorite === "boolean"
    && (replay.share === null || replayShare(replay.share))
    && (replay.sandbox === undefined || replay.sandbox === true)
    ? value as ReplaySummary
    : null;
}

export const decodeReplaysResponse: Decoder<ReplaysResponse> = (value) => {
  const data = object(value);
  if (!data || !exactKeys(data, ["ok", "replays"]) || data.ok !== true || !Array.isArray(data.replays)
    || data.replays.length > MAX_ROOMS) return null;
  const replays = data.replays.map(decodeReplaySummary);
  return replays.every((replay): replay is ReplaySummary => replay !== null)
    ? { ok: true, replays }
    : null;
};

const MAX_MATCHES = 10_000;
const MAX_HERO_RECORDS = 5_000;
const MATCH_END_REASONS = new Set(["lethal", "concede", "idle", "draw", "ended"]);
const MATCH_CURSOR_RE = /^[0-9]{1,16}\.[0-9a-f]{24}$/;

function matchParticipant(value: unknown): value is MatchParticipant {
  const participant = object(value);
  return !!participant
    && exactKeys(participant, ["heroId", "controller", "username", "bot", "deckName"])
    && id(participant.heroId)
    && (participant.controller === "human" || participant.controller === "bot")
    && (participant.username === null || string(participant.username, MAX_SHORT_TEXT, false))
    && (participant.bot === null || BOT_OPPONENTS.has(String(participant.bot)))
    && (participant.controller === "bot" || participant.bot === null)
    && (participant.deckName === null || string(participant.deckName, MAX_SHORT_TEXT));
}

function matchSummary(value: unknown): value is MatchSummary {
  const match = object(value);
  if (!match || !exactKeys(match, ["id", "format", "yourSeat", "winner", "endReason", "finishedAt", "players", "replay"])
    || !id(match.id) || !FORMATS.has(String(match.format)) || !seat(match.yourSeat) || !nullableSeat(match.winner)
    || !(match.endReason === null || MATCH_END_REASONS.has(String(match.endReason)))
    || !nonNegativeInteger(match.finishedAt)
    || !Array.isArray(match.players) || match.players.length !== 2 || !match.players.every(matchParticipant)) {
    return false;
  }
  if (match.replay === null) return true;
  const replay = object(match.replay);
  return !!replay && exactKeys(replay, ["id", "expiresAt", "favorite"])
    && id(replay.id) && nonNegativeInteger(replay.expiresAt) && typeof replay.favorite === "boolean";
}

export const decodeMatchesResponse: Decoder<MatchesResponse> = (value) => {
  const data = object(value);
  return data && exactKeys(data, ["ok", "matches", "nextCursor"]) && data.ok === true
    && array(data.matches, matchSummary, MAX_MATCHES)
    && (data.nextCursor === null || (typeof data.nextCursor === "string" && MATCH_CURSOR_RE.test(data.nextCursor)))
    ? value as MatchesResponse
    : null;
};

function heroRecord(value: unknown): value is HeroRecord {
  const row = object(value);
  return !!row
    && exactKeys(row, ["heroId", "opponentKind", "format", "games", "wins", "losses", "draws", "ended", "lastPlayedAt"])
    && id(row.heroId) && (row.opponentKind === "player" || row.opponentKind === "bot")
    && FORMATS.has(String(row.format))
    && nonNegativeInteger(row.games) && nonNegativeInteger(row.wins) && nonNegativeInteger(row.losses)
    && nonNegativeInteger(row.draws) && nonNegativeInteger(row.ended)
    && row.games === row.wins + row.losses + row.draws + row.ended
    && nonNegativeInteger(row.lastPlayedAt);
}

function matchupRecord(value: unknown): value is MatchupRecord {
  const row = object(value);
  return !!row
    && exactKeys(row, ["heroId", "opponentHeroId", "opponentKind", "format", "games", "wins", "losses", "draws"])
    && id(row.heroId) && id(row.opponentHeroId) && (row.opponentKind === "player" || row.opponentKind === "bot")
    && FORMATS.has(String(row.format))
    && nonNegativeInteger(row.games) && nonNegativeInteger(row.wins) && nonNegativeInteger(row.losses)
    && nonNegativeInteger(row.draws)
    && row.games === row.wins + row.losses + row.draws;
}

export const decodeMatchRecordsResponse: Decoder<MatchRecordsResponse> = (value) => {
  const data = object(value);
  return data && exactKeys(data, ["ok", "heroes", "matchups"]) && data.ok === true
    && array(data.heroes, heroRecord, MAX_HERO_RECORDS)
    && array(data.matchups, matchupRecord, MAX_HERO_RECORDS)
    ? value as MatchRecordsResponse
    : null;
};

/** Availability grid granularity; every window edge falls on this boundary. */
export const LEAGUE_SLOT_MINUTES = 30;
const MAX_LEAGUE_WINDOWS = 7 * (24 * 60 / LEAGUE_SLOT_MINUTES);
const MAX_LEAGUE_WEEK = 16;
const MAX_LEAGUE_NAME = 80;
const MAX_LEAGUE_PLAYERS = 20;
const MAX_TIMESTAMP = 8_640_000_000_000_000;
const LEAGUE_STATUSES = new Set(["signup", "season", "playoffs", "complete", "cancelled"]);
const LEAGUE_OUTCOMES = new Set(["a", "b", "draw", "double-forfeit", "void"]);

export interface LeagueJoinPreviewResponse { ok: true; league: LeagueJoinPreview }

/** IANA zones only; the runtime's Intl database is authoritative. */
export function decodeLeagueTimeZone(value: unknown): string | null {
  if (!string(value, 64, false) || !/^[A-Za-z0-9_+\-/]+$/.test(value)) return null;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return value;
  } catch {
    return null;
  }
}

function leagueWindow(value: unknown): value is LeagueAvailabilityWindow {
  const window = object(value);
  return !!window && exactKeys(window, ["weekday", "start", "end"])
    && nonNegativeInteger(window.weekday) && window.weekday <= 6
    && nonNegativeInteger(window.start) && nonNegativeInteger(window.end)
    && window.start < window.end && window.end <= 24 * 60
    && window.start % LEAGUE_SLOT_MINUTES === 0 && window.end % LEAGUE_SLOT_MINUTES === 0;
}

export function decodeLeagueAvailability(value: unknown): LeagueAvailabilityWindow[] | null {
  return array(value, leagueWindow, MAX_LEAGUE_WINDOWS)
    ? value.map(({ weekday, start, end }) => ({ weekday, start, end }))
    : null;
}

/** Sign-up links carry a 32-byte base64url capability. */
export const LEAGUE_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
/** League and league-match ids are both 12 random bytes in hex. */
const leagueRecordId = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{24}$/.test(value);
const leagueId = leagueRecordId;

export function decodeLeagueJoinRequest(value: unknown): LeagueJoinRequest | null {
  const data = object(value);
  if (!data || !exactKeys(data, ["token", "timeZone", "availability"])
    || typeof data.token !== "string" || !LEAGUE_TOKEN_RE.test(data.token)) return null;
  const timeZone = decodeLeagueTimeZone(data.timeZone);
  const availability = decodeLeagueAvailability(data.availability);
  return timeZone && availability ? { token: data.token, timeZone, availability } : null;
}

export function decodeLeagueAvailabilityRequest(value: unknown): LeagueAvailabilityRequest | null {
  const data = object(value);
  if (!data || !exactKeys(data, ["leagueId", "timeZone", "availability", "week"], ["leagueId", "timeZone", "availability"])
    || !leagueId(data.leagueId)) return null;
  const timeZone = decodeLeagueTimeZone(data.timeZone);
  const availability = decodeLeagueAvailability(data.availability);
  if (!timeZone || !availability) return null;
  const request = { leagueId: data.leagueId, timeZone, availability };
  if (data.week === undefined) return request;
  return positiveInteger(data.week) && data.week <= MAX_LEAGUE_WEEK ? { ...request, week: data.week } : null;
}

export function decodeLeagueIdRequest(value: unknown): { leagueId: string } | null {
  const data = object(value);
  return data && exactKeys(data, ["leagueId"]) && leagueId(data.leagueId) ? { leagueId: data.leagueId } : null;
}

export function decodeLeagueMatchRequest(value: unknown): LeagueMatchRequest | null {
  const data = object(value);
  return data && exactKeys(data, ["matchId"]) && leagueRecordId(data.matchId) ? { matchId: data.matchId } : null;
}

export function decodeLeagueProposeRequest(value: unknown): LeagueProposeRequest | null {
  const data = object(value);
  return data && exactKeys(data, ["matchId", "at"]) && leagueRecordId(data.matchId)
    && nonNegativeInteger(data.at) && data.at <= MAX_TIMESTAMP
    ? { matchId: data.matchId, at: data.at }
    : null;
}

export function decodeLeaguePairingNote(value: unknown): LeaguePairingNote | null {
  const note = object(value);
  if (!note || !exactKeys(note, ["overlapMinutes", "scoreGap", "rematches", "cost"])
    || !nonNegativeInteger(note.overlapMinutes) || note.overlapMinutes > 7 * 24 * 60
    || !finite(note.scoreGap) || note.scoreGap < 0 || note.scoreGap > 3
    || !nonNegativeInteger(note.rematches) || !finite(note.cost)) return null;
  return { overlapMinutes: note.overlapMinutes, scoreGap: note.scoreGap, rematches: note.rematches, cost: note.cost };
}

export function decodeLeagueAction(value: unknown): LeagueAction | null {
  const action = object(value);
  if (!action) return null;
  switch (action.kind) {
    case "close-signup":
    case "start":
    case "cancel":
      return exactKeys(action, ["kind"]) ? { kind: action.kind } : null;
    case "drop":
      return exactKeys(action, ["kind", "memberId"]) && positiveInteger(action.memberId)
        ? { kind: "drop", memberId: action.memberId }
        : null;
    case "set-result":
      return exactKeys(action, ["kind", "matchId", "outcome"]) && id(action.matchId)
        && LEAGUE_OUTCOMES.has(String(action.outcome))
        ? { kind: "set-result", matchId: action.matchId, outcome: action.outcome as "a" | "b" | "draw" | "double-forfeit" | "void" }
        : null;
    case "extend-deadline":
      return exactKeys(action, ["kind", "matchId", "deadlineAt"]) && id(action.matchId)
        && nonNegativeInteger(action.deadlineAt) && action.deadlineAt <= MAX_TIMESTAMP
        ? { kind: "extend-deadline", matchId: action.matchId, deadlineAt: action.deadlineAt }
        : null;
    default:
      return null;
  }
}

export const decodeLeagueJoinPreviewResponse: Decoder<LeagueJoinPreviewResponse> = (value) => {
  const data = object(value);
  if (!data || !exactKeys(data, ["ok", "league"]) || data.ok !== true) return null;
  const league = object(data.league);
  if (!league || !exactKeys(league, [
    "name", "format", "status", "startsAt", "members", "maxPlayers", "matchesPerWeek", "seasonWeeks", "joined",
  ]) || !string(league.name, MAX_LEAGUE_NAME, false) || !FORMATS.has(String(league.format))
    || !LEAGUE_STATUSES.has(String(league.status))
    || !(league.startsAt === null || (nonNegativeInteger(league.startsAt) && league.startsAt <= MAX_TIMESTAMP))
    || !positiveInteger(league.maxPlayers) || league.maxPlayers > MAX_LEAGUE_PLAYERS
    || !nonNegativeInteger(league.members) || league.members > league.maxPlayers
    || !positiveInteger(league.matchesPerWeek) || league.matchesPerWeek > 7
    || !positiveInteger(league.seasonWeeks) || league.seasonWeeks > MAX_LEAGUE_WEEK
    || typeof league.joined !== "boolean") return null;
  return {
    ok: true,
    league: {
      name: league.name,
      format: league.format as Format,
      status: league.status as LeagueStatus,
      startsAt: league.startsAt,
      members: league.members,
      maxPlayers: league.maxPlayers,
      matchesPerWeek: league.matchesPerWeek,
      seasonWeeks: league.seasonWeeks,
      joined: league.joined,
    },
  };
};

export interface LeaguesResponse { ok: true; leagues: LeagueMembership[] }
export type LeagueErrorCode = "LEAGUE_NOT_FOUND" | "LEAGUE_FULL" | "LEAGUE_CLOSED";
export interface LeagueErrorResponse { ok: false; error: string; code: LeagueErrorCode }
const LEAGUE_ERROR_CODES = new Set(["LEAGUE_NOT_FOUND", "LEAGUE_FULL", "LEAGUE_CLOSED"]);

export const decodeLeagueErrorResponse: Decoder<LeagueErrorResponse> = (value) => {
  const data = object(value);
  return data && exactKeys(data, ["ok", "error", "code"]) && data.ok === false && string(data.error, MAX_TEXT)
    && LEAGUE_ERROR_CODES.has(String(data.code))
    ? { ok: false, error: data.error, code: data.code as LeagueErrorCode }
    : null;
};

const LEAGUE_STAGES = new Set(["season", "quarterfinal", "semifinal", "final"]);
const LEAGUE_MATCH_STATUSES = new Set(["unscheduled", "proposed", "scheduled", "in-room", "complete", "cancelled"]);
const LEAGUE_MATCH_RESULTS = new Set(["played", "draw", "forfeit", "double-forfeit", "bye", "operator"]);
const MAX_LEAGUES = 50;
const MAX_LEAGUE_MATCHES = 200;
const nullableTimestamp = (value: unknown): value is number | null =>
  value === null || (nonNegativeInteger(value) && value <= MAX_TIMESTAMP);
const leagueWindows = (value: unknown): value is LeagueAvailabilityWindow[] => decodeLeagueAvailability(value) !== null;

const MAX_LEAGUE_OVERLAPS = 7 * 48;
const LEAGUE_PROPOSERS = new Set(["you", "opponent", "league"]);

function leagueTimeRange(value: unknown): value is LeagueTimeRange {
  const range = object(value);
  return !!range && exactKeys(range, ["start", "end"]) && nonNegativeInteger(range.start)
    && nonNegativeInteger(range.end) && range.start < range.end && range.end <= MAX_TIMESTAMP;
}

function leagueMatchView(value: unknown): value is LeagueMatchView {
  const match = object(value);
  if (!match || !exactKeys(match, [
    "id", "stage", "week", "opponent", "status", "scheduledAt", "proposedBy", "deadlineAt",
    "youReady", "opponentReady", "roomCode", "result", "won", "overlap",
  ])) return false;
  const opponent = match.opponent === null ? null : object(match.opponent);
  return leagueRecordId(match.id) && LEAGUE_STAGES.has(String(match.stage))
    && (match.week === null || (positiveInteger(match.week) && match.week <= MAX_LEAGUE_WEEK))
    && (match.opponent === null || (!!opponent && exactKeys(opponent, ["username", "timeZone"])
      && (opponent.username === null || username(opponent.username)) && decodeLeagueTimeZone(opponent.timeZone) !== null))
    && LEAGUE_MATCH_STATUSES.has(String(match.status)) && nullableTimestamp(match.scheduledAt)
    && (match.proposedBy === null || LEAGUE_PROPOSERS.has(String(match.proposedBy)))
    && nonNegativeInteger(match.deadlineAt) && match.deadlineAt <= MAX_TIMESTAMP
    && typeof match.youReady === "boolean" && typeof match.opponentReady === "boolean"
    && (match.roomCode === null || roomCode(match.roomCode))
    && (match.result === null || LEAGUE_MATCH_RESULTS.has(String(match.result)))
    && (match.won === null || typeof match.won === "boolean")
    && array(match.overlap, leagueTimeRange, MAX_LEAGUE_OVERLAPS);
}

const LEAGUE_PLAYOFF_STAGES = new Set(["quarterfinal", "semifinal", "final"]);
const MAX_LEAGUE_COUNT = 1_000;
const leagueCount = (value: unknown): value is number => nonNegativeInteger(value) && value <= MAX_LEAGUE_COUNT;

function leagueStanding(value: unknown): value is LeagueStandingView {
  const row = object(value);
  return !!row && exactKeys(row, [
    "rank", "username", "you", "points", "wins", "losses", "draws", "byes", "opponentMatchWinRate", "dropped", "playoffSeed",
  ]) && positiveInteger(row.rank) && row.rank <= MAX_LEAGUE_PLAYERS
    && (row.username === null || username(row.username)) && typeof row.you === "boolean"
    && leagueCount(row.points) && leagueCount(row.wins) && leagueCount(row.losses) && leagueCount(row.draws) && leagueCount(row.byes)
    && finite(row.opponentMatchWinRate) && row.opponentMatchWinRate >= 0 && row.opponentMatchWinRate <= 1
    && typeof row.dropped === "boolean"
    && (row.playoffSeed === null || (positiveInteger(row.playoffSeed) && row.playoffSeed <= 8));
}

function leagueBracketPlayer(value: unknown): value is LeagueBracketPlayer {
  const player = object(value);
  return !!player && exactKeys(player, ["username", "seed", "you"])
    && (player.username === null || username(player.username))
    && nonNegativeInteger(player.seed) && player.seed <= 8 && typeof player.you === "boolean";
}

function leagueBracket(value: unknown): value is LeagueBracketView {
  const match = object(value);
  return !!match && exactKeys(match, ["stage", "slot", "a", "b", "status", "result", "advancer"])
    && LEAGUE_PLAYOFF_STAGES.has(String(match.stage)) && nonNegativeInteger(match.slot) && match.slot < 4
    && leagueBracketPlayer(match.a) && leagueBracketPlayer(match.b)
    && LEAGUE_MATCH_STATUSES.has(String(match.status))
    && (match.result === null || LEAGUE_MATCH_RESULTS.has(String(match.result)))
    && (match.advancer === null || match.advancer === "a" || match.advancer === "b");
}

function leagueMembership(value: unknown): value is LeagueMembership {
  const league = object(value);
  return !!league && exactKeys(league, [
    "id", "name", "format", "status", "startsAt", "seasonWeeks", "matchesPerWeek", "matchMinutes",
    "maxPlayers", "signupOpen", "roster", "timeZone", "availability", "matches", "standings", "bracket",
  ]) && leagueId(league.id) && string(league.name, MAX_LEAGUE_NAME, false) && FORMATS.has(String(league.format))
    && LEAGUE_STATUSES.has(String(league.status)) && nullableTimestamp(league.startsAt)
    && positiveInteger(league.seasonWeeks) && league.seasonWeeks <= MAX_LEAGUE_WEEK
    && positiveInteger(league.matchesPerWeek) && league.matchesPerWeek <= 7
    && positiveInteger(league.matchMinutes) && league.matchMinutes <= 180
    && positiveInteger(league.maxPlayers) && league.maxPlayers <= MAX_LEAGUE_PLAYERS
    && typeof league.signupOpen === "boolean"
    && array(league.roster, (item): item is LeagueMembership["roster"][number] => {
      const member = object(item);
      return !!member && exactKeys(member, ["username", "you"])
        && (member.username === null || username(member.username)) && typeof member.you === "boolean";
    }, MAX_LEAGUE_PLAYERS)
    && decodeLeagueTimeZone(league.timeZone) !== null && leagueWindows(league.availability)
    && array(league.matches, leagueMatchView, MAX_LEAGUE_MATCHES)
    && array(league.standings, leagueStanding, MAX_LEAGUE_PLAYERS)
    && array(league.bracket, leagueBracket, 8);
}

export const decodeLeaguesResponse: Decoder<LeaguesResponse> = (value) => {
  const data = object(value);
  return data && exactKeys(data, ["ok", "leagues"]) && data.ok === true && array(data.leagues, leagueMembership, MAX_LEAGUES)
    ? value as LeaguesResponse
    : null;
};

function exportLeague(value: unknown): value is LeagueExport {
  const league = object(value);
  return !!league && exactKeys(league, [
    "name", "format", "leagueStatus", "memberStatus", "joinedAt", "timeZone", "availability",
    "availabilityWeeks", "matches",
  ]) && string(league.name, MAX_LEAGUE_NAME, false) && FORMATS.has(String(league.format))
    && LEAGUE_STATUSES.has(String(league.leagueStatus))
    && (league.memberStatus === "active" || league.memberStatus === "dropped")
    && nonNegativeInteger(league.joinedAt) && decodeLeagueTimeZone(league.timeZone) !== null
    && leagueWindows(league.availability)
    && array(league.availabilityWeeks, (item): item is LeagueExport["availabilityWeeks"][number] => {
      const week = object(item);
      return !!week && exactKeys(week, ["week", "availability"])
        && positiveInteger(week.week) && week.week <= MAX_LEAGUE_WEEK && leagueWindows(week.availability);
    }, MAX_LEAGUE_WEEK)
    && array(league.matches, (item): item is LeagueExport["matches"][number] => {
      const match = object(item);
      return !!match && exactKeys(match, ["stage", "week", "bracketSlot", "opponent", "status", "scheduledAt", "result", "won"])
        && LEAGUE_STAGES.has(String(match.stage))
        && (match.week === null || (positiveInteger(match.week) && match.week <= MAX_LEAGUE_WEEK))
        && (match.bracketSlot === null || (nonNegativeInteger(match.bracketSlot) && match.bracketSlot < 8))
        && (match.opponent === null || username(match.opponent))
        && LEAGUE_MATCH_STATUSES.has(String(match.status)) && nullableTimestamp(match.scheduledAt)
        && (match.result === null || LEAGUE_MATCH_RESULTS.has(String(match.result)))
        && (match.won === null || typeof match.won === "boolean");
    }, MAX_LEAGUE_MATCHES);
}

export const decodeReplayResponse: Decoder<ReplayResponse> = (value) => {
  const data = object(value);
  if (!data || !exactKeys(data, ["ok", "replay"]) || data.ok !== true) return null;
  const replay = decodeReplayFile(data.replay);
  return replay ? { ok: true, replay } : null;
};

export const decodeReplayNotesResponse: Decoder<ReplayNotesResponse> = (value) => {
  const data = object(value);
  if (!data || !exactKeys(data, ["ok", "notes"]) || data.ok !== true
    || !Array.isArray(data.notes) || data.notes.length > MAX_REPLAY_NOTES) return null;
  const notes = data.notes.map((value) => {
    const note = object(value);
    if (!note || !exactKeys(note, ["frame", "text", "roomVersion"], ["frame", "text"])
      || !nonNegativeInteger(note.frame)
      || !string(note.text, MAX_REPLAY_NOTE_LENGTH, false)
      || ("roomVersion" in note && !nonNegativeInteger(note.roomVersion))) return null;
    return {
      frame: note.frame,
      text: note.text,
      ...(note.roomVersion === undefined ? {} : { roomVersion: note.roomVersion }),
    };
  });
  if (!notes.every((note): note is ReplayServerNote => note !== null)) return null;
  const targets = new Set(notes.map((note) => note.roomVersion === undefined
    ? `frame:${note.frame}`
    : `version:${note.roomVersion}`));
  return targets.size === notes.length
    ? { ok: true, notes }
    : null;
};

export const decodeSharedReplayResponse: Decoder<SharedReplayResponse> = (value) => {
  const data = object(value);
  if (!data || !exactKeys(data, ["ok", "replay", "shared"]) || data.ok !== true) return null;
  const shared = object(data.shared);
  if (!shared || !exactKeys(shared, ["ownerUsername", "visibility", "notes"])
    || !string(shared.ownerUsername, MAX_SHORT_TEXT, false)
    || !replayShareVisibility(shared.visibility)) return null;
  const notes = decodeReplayNotesResponse({ ok: true, notes: shared.notes });
  if (!notes || notes.notes.some((note) => note.roomVersion !== undefined)) return null;
  const replay = decodeReplayFile(data.replay);
  return replay
    ? {
        ok: true,
        replay,
        shared: { ownerUsername: shared.ownerUsername, visibility: shared.visibility, notes: notes.notes },
      }
    : null;
};

export const decodeSharedReplayDenialResponse: Decoder<SharedReplayDenialResponse> = (value) => {
  const data = object(value);
  return data && exactKeys(data, ["ok", "error", "code"]) && data.ok === false
    && string(data.error, MAX_TEXT)
    && (data.code === "AUTH_REQUIRED" || data.code === "FRIEND_REQUIRED")
    ? { ok: false, error: data.error, code: data.code }
    : null;
};

export const decodeReplayNoteInput: Decoder<ReplayNoteInput> = (value) => {
  const input = object(value);
  if (!input || !nonNegativeInteger(input.frame) || typeof input.text !== "string") return null;
  const text = input.text.trim();
  if (text.length > MAX_REPLAY_NOTE_LENGTH) return null;
  if (typeof input.replayId === "string") {
    return exactKeys(input, ["replayId", "frame", "text"])
      && /^[a-f0-9]{24}$/.test(input.replayId)
      ? { replayId: input.replayId, frame: input.frame, text }
      : null;
  }
  return exactKeys(input, ["roomCode", "roomVersion", "frame", "text"], ["roomCode", "frame", "text"])
    && typeof input.roomCode === "string"
    && /^[A-Za-z0-9]{6}$/.test(input.roomCode)
    && optional(input.roomVersion, nonNegativeInteger)
    ? {
        roomCode: input.roomCode.toUpperCase(),
        frame: input.frame,
        text,
        ...(input.roomVersion === undefined ? {} : { roomVersion: input.roomVersion }),
      }
    : null;
};

export const decodeLoginResponse: Decoder<LoginResponse> = (value) => {
  const data = object(value);
  return data && exactKeys(data, ["ok", "token", "username"]) && data.ok === true
    && string(data.token, 128, false) && string(data.username, MAX_SHORT_TEXT, false)
    ? { ok: true, token: data.token, username: data.username }
    : null;
};

export const decodeStatsResponse: Decoder<StatsResponse> = (value) => {
  const data = object(value);
  return data && exactKeys(data, ["ok", "inGame", "openRooms"]) && data.ok === true
    && nonNegativeInteger(data.inGame) && nonNegativeInteger(data.openRooms)
    ? { ok: true, inGame: data.inGame, openRooms: data.openRooms }
    : null;
};

function nullableEmail(value: unknown): value is string | null {
  return value === null || string(value, EMAIL_MAX_LENGTH, false);
}

/** The fields Fyendal reads from a Ko-fi webhook's `data` JSON. */
export interface KofiWebhook {
  verificationToken: string;
  type: string;
  isSubscriptionPayment: boolean;
  transactionId: string;
  timestamp: string;
  email: string;
  tierName: string | null;
}

/** Ko-fi adds payload fields over time, so unknown keys are ignored. */
export const decodeKofiWebhook: Decoder<KofiWebhook> = (value) => {
  const data = object(value);
  if (!data) return null;
  const tierName = data.tier_name ?? null;
  return string(data.verification_token, MAX_SHORT_TEXT, false)
    && string(data.type, MAX_SHORT_TEXT, false)
    && typeof data.is_subscription_payment === "boolean"
    && string(data.kofi_transaction_id, MAX_SHORT_TEXT, false)
    && string(data.timestamp, 64, false)
    && string(data.email, EMAIL_MAX_LENGTH)
    && (tierName === null || string(tierName, MAX_SHORT_TEXT))
    ? {
      verificationToken: data.verification_token,
      type: data.type,
      isSubscriptionPayment: data.is_subscription_payment,
      transactionId: data.kofi_transaction_id,
      timestamp: data.timestamp,
      email: data.email,
      tierName: tierName || null,
    }
    : null;
};

export const decodeAccountEmailResponse: Decoder<AccountEmailResponse> = (value) => {
  const data = object(value);
  return !!data
    && exactKeys(data, ["ok", "available", "email", "pendingEmail"])
    && data.ok === true
    && typeof data.available === "boolean"
    && nullableEmail(data.email)
    && nullableEmail(data.pendingEmail)
    ? { ok: true, available: data.available, email: data.email, pendingEmail: data.pendingEmail }
    : null;
};

export const decodeAccountBetaResponse: Decoder<AccountBetaResponse> = (value) => {
  const data = object(value);
  return !!data && exactKeys(data, ["ok", "betaTester"]) && data.ok === true
    && typeof data.betaTester === "boolean"
    ? { ok: true, betaTester: data.betaTester }
    : null;
};

export const decodeAccountCosmeticsResponse: Decoder<AccountCosmeticsResponse> = (value) => {
  const data = object(value);
  return !!data
    && exactKeys(data, ["ok", "availableBadges", "selectedBadge", "playmat"])
    && data.ok === true
    && array(data.availableBadges, isPlayerBadge, 32)
    && new Set(data.availableBadges).size === data.availableBadges.length
    && (data.selectedBadge === null || isPlayerBadge(data.selectedBadge))
    && (data.selectedBadge === null || data.availableBadges.includes(data.selectedBadge))
    && (data.playmat === null || playmatRef(data.playmat))
    ? value as AccountCosmeticsResponse
    : null;
};

function achievementUnlock(value: unknown): value is AchievementUnlock {
  const item = object(value);
  return !!item && exactKeys(item, ["id", "unlockedAt", "roomCode"])
    && typeof item.id === "string" && (ACHIEVEMENT_IDS as readonly string[]).includes(item.id)
    && nonNegativeInteger(item.unlockedAt) && item.unlockedAt <= 8_640_000_000_000_000
    && roomCode(item.roomCode);
}

export const decodeAchievementUnlock: Decoder<AchievementUnlock> = (value) =>
  achievementUnlock(value) ? value : null;

export const decodeAchievementsResponse: Decoder<AchievementsResponse> = (value) => {
  const data = object(value);
  if (!data || !exactKeys(data, ["ok", "unlocks", "percentages"]) || data.ok !== true
    || !array(data.unlocks, achievementUnlock, ACHIEVEMENT_IDS.length)) return null;
  const percentages = data.percentages;
  if (!array(percentages, (entry): entry is AchievementsResponse["percentages"][number] => {
    const item = object(entry);
    return !!item && exactKeys(item, ["id", "percent"])
      && typeof item.id === "string" && (ACHIEVEMENT_IDS as readonly string[]).includes(item.id)
      && typeof item.percent === "number" && Number.isFinite(item.percent)
      && item.percent >= 0 && item.percent <= 100;
  }, ACHIEVEMENT_IDS.length) || percentages.length !== ACHIEVEMENT_IDS.length) return null;
  if (new Set(data.unlocks.map((item) => item.id)).size !== data.unlocks.length
    || new Set(percentages.map((item) => item.id)).size !== percentages.length) return null;
  return { ok: true, unlocks: data.unlocks, percentages };
};

/** Fabrary image object ids, e.g. "DYN234-CF", "UPR007-MV_BACK", or "KO_HER172-RF". */
const CARD_ART_IMAGE_RE = /^(?:[A-Z]{2}_)?[A-Z0-9]{6}(?:[-_][A-Z0-9_]+)*$/;
const MAX_DECK_ART_PICKS = 100;

export function cardArtImage(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_ID && CARD_ART_IMAGE_RE.test(value);
}

/** printing id -> Fabrary image id. */
function cardArtMap(value: unknown, allowStandard: boolean, max: number): value is Record<string, string> {
  const map = object(value);
  if (!map) return false;
  const entries = Object.entries(map);
  return entries.length <= max && entries.every(([cardId, image]) => string(cardId, MAX_ID, false)
    && (cardArtImage(image) || allowStandard && image === STANDARD_CARD_ART));
}

/** A seat's resolved images; picks never resolve to the standard sentinel. */
export function resolvedCardArt(value: unknown): value is Record<string, string> {
  return cardArtMap(value, false, MAX_CARDS);
}

export function deckArt(value: unknown): value is DeckArt {
  const art = object(value);
  return !!art && exactKeys(art, ["highestRarity", "picks"])
    && typeof art.highestRarity === "boolean" && cardArtMap(art.picks, true, MAX_DECK_ART_PICKS);
}

export const decodeDeckArtRequest: Decoder<DeckArtRequest> = (value) => {
  const data = object(value);
  return data && exactKeys(data, ["id", "art"]) && id(data.id) && deckArt(data.art) ? value as DeckArtRequest : null;
};

function deckConstructionIssue(value: unknown): value is DeckConstructionIssue {
  const issue = object(value);
  if (!issue || !nonNegativeInteger(issue.count) || !nonNegativeInteger(issue.limit)) return false;
  if (issue.kind === "pool-too-large") return exactKeys(issue, ["kind", "count", "limit"]);
  return issue.kind === "too-many-copies" && exactKeys(issue, ["kind", "cardName", "count", "limit"])
    && string(issue.cardName, MAX_SHORT_TEXT, false);
}

function decodeDeckSummary(value: unknown): DeckSummary | null {
  const deck = object(value);
  return deck && exactKeys(
    deck,
    ["id", "name", "format", "fabraryUrl", "heroName", "deckSize", "updatedAt", "bannedCards", "futureCards",
      "constructionIssues", "art"],
    ["id", "name", "format", "fabraryUrl", "heroName", "deckSize", "updatedAt", "art"],
  )
    && deckArt(deck.art)
    && id(deck.id) && string(deck.name, MAX_SHORT_TEXT, false) && FORMATS.has(String(deck.format))
    && (deck.fabraryUrl === null || string(deck.fabraryUrl, 2048))
    && string(deck.heroName, MAX_SHORT_TEXT, false) && nonNegativeInteger(deck.deckSize)
    && nonNegativeInteger(deck.updatedAt)
    && optional(deck.bannedCards, shortStrings)
    && optional(deck.futureCards, shortStrings)
    && optional(deck.constructionIssues, (issues): issues is DeckConstructionIssue[] => array(issues, deckConstructionIssue, MAX_CARDS))
    ? value as DeckSummary
    : null;
}

export const decodeDecksResponse: Decoder<DecksResponse> = (value) => {
  const data = object(value);
  if (!data || !exactKeys(data, ["ok", "decks", "plays"])
    || data.ok !== true || !Array.isArray(data.decks)
    || data.decks.length > MAX_DECKS) return null;
  const decks = data.decks.map(decodeDeckSummary);
  if (!decks.every((deck): deck is DeckSummary => deck !== null)) return null;
  if (!array(data.plays, (item): item is DeckPlay => {
    const play = object(item);
    return !!play && exactKeys(play, ["deckId", "playedAt"])
      && id(play.deckId) && nonNegativeInteger(play.playedAt);
  }, MAX_DECK_PLAYS)) return null;
  return { ok: true, decks, plays: data.plays };
};

export interface FabraryDeckPreviewResponse {
  ok: true;
  deck: { name: string; heroName: string | null };
}

export const decodeFabraryDeckPreviewResponse: Decoder<FabraryDeckPreviewResponse> = (value) => {
  const data = object(value);
  const deck = object(data?.deck);
  return data && exactKeys(data, ["ok", "deck"]) && data.ok === true
    && deck && exactKeys(deck, ["name", "heroName"])
    && string(deck.name, MAX_SHORT_TEXT, false)
    && (deck.heroName === null || string(deck.heroName, MAX_SHORT_TEXT, false))
    ? { ok: true, deck: { name: deck.name, heroName: deck.heroName } }
    : null;
};

export const decodeDeckResponse: Decoder<DeckResponse> = (value) => {
  const data = object(value);
  if (!data || !exactKeys(data, ["ok", "deck"]) || data.ok !== true) return null;
  const deck = decodeDeckSummary(data.deck);
  return deck ? { ok: true, deck } : null;
};

export const decodeDeckDetailResponse: Decoder<DeckDetailResponse> = (value) => {
  const data = object(value);
  const rawDeck = data?.ok === true ? object(data.deck) : null;
  if (!data || !exactKeys(data, ["ok", "deck"]) || !rawDeck
    || !exactKeys(
      rawDeck,
      [
        "id", "name", "format", "fabraryUrl", "heroName", "deckSize", "updatedAt", "bannedCards", "futureCards",
        "constructionIssues", "art",
        "decklist", "matchups", "selectedMatchupId", "fabraryArt",
      ],
      ["id", "name", "format", "fabraryUrl", "heroName", "deckSize", "updatedAt", "art", "decklist"],
    )) return null;
  const { decklist: rawPool, matchups: rawMatchups, selectedMatchupId, fabraryArt, ...summaryValue } = rawDeck;
  const summary = decodeDeckSummary(summaryValue);
  const matchup = (item: unknown): item is FabraryMatchup => {
    const data = object(item);
    return !!data && exactKeys(data, ["id", "name", "heroIdentifiers", "preferredTurnOrder", "notes"], ["id", "name", "preferredTurnOrder"])
      && id(data.id) && string(data.name, MAX_SHORT_TEXT, false)
      && optional(data.heroIdentifiers, (identifiers): identifiers is string[] => shortStrings(identifiers, 64))
      && (data.preferredTurnOrder === null || data.preferredTurnOrder === "first" || data.preferredTurnOrder === "second")
      && optional(data.notes, (notes): notes is string => string(notes, MAX_TEXT));
  };
  const matchupsValid = rawMatchups === undefined || array(rawMatchups, matchup, 128);
  return summary && decodeDeckPoolValue(rawPool) && matchupsValid
    && (selectedMatchupId === undefined || id(selectedMatchupId))
    && (fabraryArt === undefined || resolvedCardArt(fabraryArt))
    ? {
      ok: true,
      deck: {
        ...summary,
        decklist: rawPool,
        ...(rawMatchups === undefined ? {} : { matchups: rawMatchups }),
        ...(selectedMatchupId === undefined ? {} : { selectedMatchupId }),
        ...(fabraryArt === undefined ? {} : { fabraryArt }),
      },
    }
    : null;
};

export const decodeDeckInvalidResponse: Decoder<DeckInvalidResponse> = (value) => {
  const data = object(value);
  if (!data || !exactKeys(data, ["ok", "errors", "missing", "unimplemented", "error"], ["ok"])
    || data.ok !== false) return null;
  const list = (v: unknown): boolean => v === undefined || shortStrings(v, MAX_CARDS);
  return list(data.errors) && list(data.missing) && list(data.unimplemented)
    && (data.error === undefined || string(data.error, MAX_TEXT))
    ? value as DeckInvalidResponse
    : null;
};

function exportDeck(value: unknown): boolean {
  const deck = object(value);
  return !!deck && exactKeys(deck, ["id", "name", "format", "fabraryUrl", "decklist", "art", "heroName", "createdAt", "updatedAt"])
    && deckArt(deck.art) && id(deck.id) && string(deck.name, MAX_SHORT_TEXT, false) && FORMATS.has(String(deck.format))
    && (deck.fabraryUrl === null || string(deck.fabraryUrl, 2048)) && decodeDeckPoolValue(deck.decklist)
    && string(deck.heroName, MAX_SHORT_TEXT, false) && nonNegativeInteger(deck.createdAt)
    && nonNegativeInteger(deck.updatedAt);
}

function exportRoom(value: unknown): boolean {
  const room = object(value);
  return !!room && exactKeys(
    room,
    ["code", "format", "status", "winner", "createdAt", "seat", "cardPoolMode"],
    ["code", "format", "status", "winner", "createdAt", "seat"],
  )
    && string(room.code, 6, false) && FORMATS.has(String(room.format))
    && string(room.status, 32, false) && nullableSeat(room.winner)
    && nonNegativeInteger(room.createdAt) && seat(room.seat)
    && optional(room.cardPoolMode, (v): v is "future" | "open" => v === "future" || v === "open");
}

function exportBugReport(value: unknown): boolean {
  const report = object(value);
  return !!report
    && exactKeys(report, ["id", "roomCode", "roomVersion", "rulesetVersion", "description", "createdAt", "fixedAt", "closedAt", "dismissedAt", "resolutionMessage"], ["id", "roomCode", "roomVersion", "rulesetVersion", "description", "createdAt", "fixedAt", "closedAt", "dismissedAt"])
    && optional(report.resolutionMessage, (v): v is string | null => v === null || string(v, 2_000, false))
    && id(report.id) && string(report.roomCode, 6, false) && nonNegativeInteger(report.roomVersion)
    && string(report.rulesetVersion, MAX_SHORT_TEXT, false) && string(report.description, MAX_TEXT, false)
    && nonNegativeInteger(report.createdAt)
    && (report.fixedAt === null || nonNegativeInteger(report.fixedAt))
    && (report.closedAt === null || nonNegativeInteger(report.closedAt))
    && (report.fixedAt === null || report.closedAt === null)
    && (report.dismissedAt === null || nonNegativeInteger(report.dismissedAt));
}

function exportPlayerReport(value: unknown): boolean {
  const report = object(value);
  if (!report || !exactKeys(report, [
    "id", "source", "roomCode", "roomVersion", "reportedUsername", "reason", "details", "includesChat", "createdAt",
  ])) return false;
  const source = report.source === "game" || report.source === "chat" ? report.source : null;
  const room = source === "game"
    ? string(report.roomCode, 6, false) && nonNegativeInteger(report.roomVersion)
    : report.roomCode === null && report.roomVersion === null;
  return !!source && room && id(report.id)
    && string(report.reportedUsername, MAX_SHORT_TEXT, false) && isPlayerReportReason(report.reason, source)
    && string(report.details, PLAYER_REPORT_DETAILS_MAX, true) && typeof report.includesChat === "boolean"
    && nonNegativeInteger(report.createdAt);
}

function exportMatchmaking(value: unknown): boolean {
  if (value === null) return true;
  const matchmaking = object(value);
  const pendingBotStart = matchmaking ? object(matchmaking.pendingBotStart) : null;
  const offer = matchmaking ? object(matchmaking.offer) : null;
  return !!matchmaking
    && exactKeys(matchmaking, [
      "format", "deckId", "retainedRoomCode", "joinedAt", "mode", "sourceRoomCode",
      "pendingOfferRoomCode", "avoidedRoomCodes", "avoidedUserIds", "avoidedHeroes", "pendingBotStart", "offer",
    ])
    && FORMATS.has(String(matchmaking.format))
    && (matchmaking.deckId === null || id(matchmaking.deckId))
    && (matchmaking.retainedRoomCode === null || string(matchmaking.retainedRoomCode, 6, false))
    && nonNegativeInteger(matchmaking.joinedAt)
    && (matchmaking.mode === "foreground" || matchmaking.mode === "background")
    && (matchmaking.sourceRoomCode === null || string(matchmaking.sourceRoomCode, 6, false))
    && (matchmaking.pendingOfferRoomCode === null || string(matchmaking.pendingOfferRoomCode, 6, false))
    && array(matchmaking.avoidedRoomCodes, roomCode, MAX_MATCHMAKING_AVOID_ROOM_CODES)
    && array(matchmaking.avoidedUserIds, positiveInteger, MAX_MATCHMAKING_AVOID_USERS)
    && array(matchmaking.avoidedHeroes, id, MAX_MATCHMAKING_AVOID_HEROES)
    && (matchmaking.pendingBotStart === null || (
      !!pendingBotStart
      && exactKeys(pendingBotStart, [
        "format", "deckId", "bot", "cardPoolMode", "requestedAt", "candidates",
      ])
      && FORMATS.has(String(pendingBotStart.format))
      && id(pendingBotStart.deckId)
      && BOT_OPPONENTS.has(String(pendingBotStart.bot))
      && CARD_POOL_MODES.has(String(pendingBotStart.cardPoolMode))
      && nonNegativeInteger(pendingBotStart.requestedAt)
      && array(pendingBotStart.candidates, (candidate): candidate is {
        candidateUserId: number;
        ordinal: number;
        attempted: boolean;
        skipped: boolean;
      } => {
        const item = object(candidate);
        return !!item
          && exactKeys(item, ["candidateUserId", "ordinal", "attempted", "skipped"])
          && positiveInteger(item.candidateUserId)
          && nonNegativeInteger(item.ordinal)
          && typeof item.attempted === "boolean"
          && typeof item.skipped === "boolean";
      }, MAX_ROOMS)
    ))
    && (matchmaking.offer === null || (
      !!offer
      && exactKeys(offer, ["roomCode", "opponentUserId", "createdAt"])
      && roomCode(offer.roomCode)
      && positiveInteger(offer.opponentUserId)
      && nonNegativeInteger(offer.createdAt)
    ));
}

function exportReplayShare(value: unknown): boolean {
  const share = object(value);
  return !!share && exactKeys(share, ["visibility", "includeNotes"])
    && replayShareVisibility(share.visibility) && typeof share.includeNotes === "boolean";
}

function exportReplay(value: unknown): boolean {
  const replay = object(value);
  return !!replay
    && exactKeys(replay, ["id", "finishedAt", "expiresAt", "favorite", "share", "replay"])
    && id(replay.id) && nonNegativeInteger(replay.finishedAt) && nonNegativeInteger(replay.expiresAt)
    && typeof replay.favorite === "boolean"
    && (replay.share === null || exportReplayShare(replay.share))
    && decodeReplayFile(replay.replay) !== null;
}

export const decodeAccountExportResponse: Decoder<AccountExportResponse> = (value) => {
  const data = object(value);
  const exported = data?.ok === true ? object(data.export) : null;
  const account = exported ? object(exported.account) : null;
  const valid = !!data && exactKeys(data, ["ok", "export"]) && data.ok === true && !!exported
    && exactKeys(
      exported,
      ["exportedAt", "account", "decks", "deckPlays", "rooms", "matchmaking", "bugReports",
        "playerReports", "gameDays", "achievements", "replays", "matches", "heroRecords", "matchupRecords",
        "friends", "friendRequests", "friendMessages", "leagues", "kofiPayments"],
    ) && !!account
    && exactKeys(account, ["username", "createdAt", "earlyTester", "supporterUntil", "selectedBadge", "playmat", "betaTester", "email", "pendingEmail"])
    && (account.playmat === null || playmatRef(account.playmat))
    && typeof account.betaTester === "boolean"
    && nullableEmail(account.email) && nullableEmail(account.pendingEmail)
    && string(exported.exportedAt, 64, false) && string(account.username, MAX_SHORT_TEXT, false)
    && nonNegativeInteger(account.createdAt) && typeof account.earlyTester === "boolean"
    && (account.selectedBadge === null || isPlayerBadge(account.selectedBadge))
    && (account.supporterUntil === null || nonNegativeInteger(account.supporterUntil))
    && (account.selectedBadge !== "early-tester" || account.earlyTester === true)
    && (account.selectedBadge !== "supporter" || account.supporterUntil !== null)
    && array(exported.decks, (item): item is AccountExport["decks"][number] => exportDeck(item), MAX_DECKS)
    && array(exported.deckPlays, (item): item is DeckPlay => {
      const play = object(item);
      return !!play && exactKeys(play, ["deckId", "playedAt"])
        && id(play.deckId) && nonNegativeInteger(play.playedAt);
    }, MAX_DECK_PLAYS)
    && array(exported.rooms, (item): item is AccountExport["rooms"][number] => exportRoom(item), MAX_ROOMS)
    && exportMatchmaking(exported.matchmaking)
    && array(exported.bugReports, (item): item is AccountExport["bugReports"][number] => exportBugReport(item), MAX_ROOMS)
    && array(exported.playerReports, (item): item is AccountExport["playerReports"][number] => exportPlayerReport(item), MAX_ROOMS)
    && array(exported.gameDays, (item): item is number => nonNegativeInteger(item) && item % 86_400_000 === 0, MAX_ROOMS)
    && array(exported.achievements, achievementUnlock, ACHIEVEMENT_IDS.length)
    && array(exported.replays, (item): item is AccountExport["replays"][number] => exportReplay(item), MAX_ROOMS)
    && array(exported.matches, matchSummary, MAX_MATCHES)
    && array(exported.heroRecords, heroRecord, MAX_HERO_RECORDS)
    && array(exported.matchupRecords, matchupRecord, MAX_HERO_RECORDS)
    && array(exported.friends, (item): item is AccountExport["friends"][number] => {
      const friend = object(item);
      return !!friend && exactKeys(friend, ["username", "friendsSince"])
        && username(friend.username) && nonNegativeInteger(friend.friendsSince);
    }, MAX_SOCIAL_ITEMS)
    && array(exported.friendRequests, friendRequestSummary, MAX_SOCIAL_ITEMS)
    && array(exported.friendMessages, chatMessage, MAX_SOCIAL_ITEMS)
    && array(exported.leagues, exportLeague, MAX_LEAGUES)
    && array(exported.kofiPayments, (item): item is AccountExport["kofiPayments"][number] => {
      const payment = object(item);
      return !!payment && exactKeys(payment, ["paidAt", "tierName"])
        && nonNegativeInteger(payment.paidAt)
        && (payment.tierName === null || string(payment.tierName, MAX_SHORT_TEXT, false));
    }, MAX_ROOMS);
  return valid ? value as AccountExportResponse : null;
};

export { decodeGameIntentValue as isGameIntent };

export { decodeSerializedStateEnvelope, CorruptRoomError, PERSISTED_STATE_VERSION, MAX_PERSISTED_STATE_BYTES } from "./simulationState.js";

/** Bump whenever the live socket framing changes incompatibly. */
export const LIVE_TRANSPORT_VERSION = "2";
export const CLIENT_UPDATE_CLOSE_CODE = 4406;

/** Both ends discard delivery history at the same session boundaries. */
export function resetsStateStream(type: ServerMessage["type"]): boolean {
  switch (type) {
    case "authed": case "auth-failed": case "joined":
    case "room-created": case "left": case "spectator-kicked":
      return true;
    default:
      return false;
  }
}

export function liveWebSocketUrl(url: string | URL): string {
  const result = new URL(url);
  result.searchParams.set("transport", LIVE_TRANSPORT_VERSION);
  return result.toString();
}

export function decodeStateFrame(value: unknown): StateFrame | null {
  const frame = object(value);
  if (!frame || !exactKeys(frame, ["type", "stream", "sequence", "drop", "state"])
    || frame.type !== "state-frame" || !string(frame.stream, 64, false)
    || !nonNegativeInteger(frame.sequence) || frame.sequence === 0
    || !(frame.drop === null || (nonNegativeInteger(frame.drop) && frame.drop <= MAX_LOG))) return null;
  const state = decodeStateMessage(frame.state);
  return state ? {
    type: "state-frame", stream: frame.stream, sequence: frame.sequence, drop: frame.drop, state,
  } : null;
}

export class StateStreamError extends Error {
  constructor() { super("Live log stream must be reloaded"); }
}

/** A state that fails to decode on its own; when it persists across
 * reconnects, the server speaks a newer protocol. */
export class IncompatibleStateFrameError extends Error {
  constructor() { super("State frame does not match this client's protocol"); }
}

/** Whose log a state carries: a solo board's log is the same for whichever seat acts. */
export function stateLogAudience(state: StateMessage): string {
  return state.boardSeat === undefined ? `seat:${state.yourSeat}` : `board:${state.boardSeat}`;
}

/** Socket-local delivery history, independent of room versions and replay UI.
 * Only projected logs are retained; callers always receive a complete state. */
export class LiveServerMessageDecoder {
  private baseline: {
    stream: string; sequence: number; gameId: string; audience: string;
    log: string[]; logEntries: GameLogViewEntry[] | undefined;
  } | null = null;

  reset(): void { this.baseline = null; }

  decode(value: unknown): ServerMessage | null {
    const raw = object(value);
    if (raw?.type !== "state-frame") {
      const message = decodeServerEvent(value);
      if (message && resetsStateStream(message.type)) this.reset();
      return message;
    }
    const frame = decodeStateFrame(value);
    if (!frame) {
      this.reset();
      throw decodeStateMessage(raw.state) ? new StateStreamError() : new IncompatibleStateFrameError();
    }
    let state = frame.state;
    if (frame.drop !== null) {
      const previous = this.baseline;
      if (!previous || previous.stream !== frame.stream || previous.sequence + 1 !== frame.sequence
        || previous.gameId !== state.view.gameId || previous.audience !== stateLogAudience(state)
        || frame.drop > previous.log.length
        || (previous.logEntries === undefined) !== (state.view.logEntries === undefined)) {
        this.reset(); throw new StateStreamError();
      }
      const view = { ...state.view, log: [...previous.log.slice(frame.drop), ...state.view.log] };
      if (previous.logEntries && state.view.logEntries) {
        view.logEntries = [...previous.logEntries.slice(frame.drop), ...state.view.logEntries];
      }
      // Validate the combined bound and entry sequence across the append boundary.
      if (!decodeGameView(view)) { this.reset(); throw new StateStreamError(); }
      state = { ...state, view };
    }
    this.baseline = {
      stream: frame.stream, sequence: frame.sequence, gameId: state.view.gameId, audience: stateLogAudience(state),
      log: [...state.view.log], logEntries: state.view.logEntries && structuredClone(state.view.logEntries),
    };
    return state;
  }
}
