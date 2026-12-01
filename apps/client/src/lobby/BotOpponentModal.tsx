import { useId, useRef, useState } from "react";
import { useIntl } from "react-intl";
import { FUTURE_SET_CODES, cardData, formatLegalityIssues, isDeckConstructionIssue, precon } from "@fyendal/cards/client";
import type { BotOpponent, Format } from "@fyendal/shared";
import { BETA_BOT_OPPONENTS } from "@fyendal/protocol";
import { heroImageUrl } from "./heroImage.js";
import { cardImageUrl } from "../game/Card.js";
import { ModalSurface } from "../components/ModalSurface.js";
import { ViewportTooltip } from "../components/ViewportTooltip.js";
import {
  loadBotMatchmakingPreference,
  loadBotShowBannedPreference,
  saveBotMatchmakingPreference,
  saveBotShowBannedPreference,
} from "../storage.js";
import { useStore } from "../store.js";

interface BotOption {
  id: BotOpponent;
  name: string;
  title: string;
  heroName: string;
  deckId: string;
  deckType: DeckType;
  descriptionId: string;
  /** Recently released; wears the "New" ribbon. */
  isNew?: boolean;
}

type DeckType = "beginner" | "midrange" | "aggro" | "elemental" | "guardian" | "boss";

const BOTS: Readonly<Record<Format, readonly BotOption[]>> = {
  cc: [
    {
      id: "gravy",
      name: "Gravy Bones",
      title: "Shipwrecked Looter",
      heroName: "Gravy Bones, Shipwrecked Looter",
      deckId: "bot-gravy-bones",
      deckType: "midrange",
      descriptionId: "lobby.bot.gravy.description",
      isNew: true,
    },
    {
      id: "fang",
      name: "Fang",
      title: "Dracai of Blades",
      heroName: "Fang, Dracai of Blades",
      deckId: "bot-fang-dracai",
      deckType: "aggro",
      descriptionId: "lobby.bot.fang.description",
      isNew: true,
    },
    {
      id: "aurora",
      name: "Aurora",
      title: "Legacy of Tempest",
      heroName: "Aurora, Legacy of Tempest",
      deckId: "bot-aurora-tempest",
      deckType: "elemental",
      descriptionId: "lobby.bot.aurora.description",
    },
    {
      id: "ira",
      name: "Ira",
      title: "Scarlet Revenger",
      heroName: "Ira, Scarlet Revenger",
      deckId: "precon-asr",
      deckType: "beginner",
      descriptionId: "lobby.bot.ira.description",
    },
    {
      id: "hala",
      name: "Hala",
      title: "Bladesaint of the Vow",
      heroName: "Hala, Bladesaint of the Vow",
      deckId: "precon-hala-masterclass",
      deckType: "midrange",
      descriptionId: "lobby.bot.hala.description",
    },
    {
      id: "cindra",
      name: "Cindra",
      title: "Dracai of Retribution",
      heroName: "Cindra, Dracai of Retribution",
      deckId: "bot-cindra-head-jabs",
      deckType: "aggro",
      descriptionId: "lobby.bot.cindra.description",
    },
    {
      id: "jarl",
      name: "Jarl",
      title: "Vetreiði",
      heroName: "Jarl Vetreiði",
      deckId: "bot-jarl",
      deckType: "guardian",
      descriptionId: "lobby.bot.jarl.description",
    },
    {
      id: "levia",
      name: "Levia",
      title: "Shadowborn Abomination",
      heroName: "Levia, Shadowborn Abomination",
      deckId: "bot-levia-gates",
      deckType: "aggro",
      descriptionId: "lobby.bot.levia.description",
    },
    {
      id: "boltyn",
      name: "Boltyn",
      title: "Breaker of Dawn",
      heroName: "Ser Boltyn, Breaker of Dawn",
      deckId: "bot-boltyn-raydn",
      deckType: "aggro",
      descriptionId: "lobby.bot.boltyn.description",
    },
  ],
  "silver-age": [
    {
      id: "dorinthea",
      name: "Dorinthea",
      title: "Decimator Great Axe",
      heroName: "Dorinthea",
      deckId: "bot-dorinthea-sage",
      deckType: "guardian",
      descriptionId: "lobby.bot.dorinthea.description",
      isNew: true,
    },
    {
      id: "kayo",
      name: "Kayo",
      title: "SAGE Kayo",
      heroName: "Kayo",
      deckId: "bot-kayo-sage",
      deckType: "aggro",
      descriptionId: "lobby.bot.kayo.description",
    },
    {
      id: "briar",
      name: "Briar",
      title: "Elemental Runeblade",
      heroName: "Briar",
      deckId: "bot-briar-broccoli",
      deckType: "elemental",
      descriptionId: "lobby.bot.briar.description",
    },
    {
      id: "bravo",
      name: "Bravo",
      title: "Flattering Showman",
      heroName: "Bravo, Flattering Showman",
      deckId: "bot-bravo-flarvo",
      deckType: "guardian",
      descriptionId: "lobby.bot.bravo.description",
    },
    {
      id: "ira-sage",
      name: "Ira",
      title: "Crimson Haze",
      heroName: "Ira, Crimson Haze",
      deckId: "bot-ira-sage",
      deckType: "midrange",
      descriptionId: "lobby.bot.irasage.description",
    },
  ],
};

function botCardWarnings(bot: BotOption): { banned: string[]; future: string[] } {
  const deck = precon(bot.deckId);
  if (!deck) return { banned: [], future: [] };
  const issues = formatLegalityIssues(cardData, deck.pool, deck.format);
  const pool = deck.pool;
  const cardIds = [
    pool.heroId,
    ...pool.weaponIds,
    ...pool.equipmentPool,
    ...(pool.inventoryPool ?? []),
    ...pool.deck,
    ...(pool.sideboard ?? []),
  ];
  return {
    banned: [...new Set(issues.flatMap((issue) =>
      isDeckConstructionIssue(issue) || issue.kind === "future-card" ? [] : [issue.cardName]))],
    future: [...new Set(cardIds.flatMap((id) => {
      const card = cardData[id];
      return card?.set && FUTURE_SET_CODES.has(card.set) ? [card.name] : [];
    }))],
  };
}

const BOT_CARD_WARNINGS = new Map(
  Object.values(BOTS).flat().map((bot) => [bot.id, botCardWarnings(bot)]),
);

export function BotOpponentModal(props: {
  format: Format;
  onSelect: (bot: BotOpponent, searchForPlayer: boolean) => void;
  onClose: () => void;
}) {
  const intl = useIntl();
  return (
    <ModalSurface
      className="bot-opponent-modal"
      title={intl.formatMessage({ id: "lobby.bot.chooseOpponent" })}
      onClose={props.onClose}
    >
      <BotOpponentPicker format={props.format} onSelect={props.onSelect} />
    </ModalSurface>
  );
}

/** The bot roster and its matchmaking switch, for any dialog that hosts it. */
export function BotOpponentPicker(props: {
  format: Format;
  onSelect: (bot: BotOpponent, searchForPlayer: boolean) => void;
}) {
  const intl = useIntl();
  const betaTester = useStore((state) => state.betaTester);
  const [showBanned, setShowBanned] = useState(() =>
    typeof localStorage === "undefined" ? false : loadBotShowBannedPreference(localStorage)
  );
  const availableBots = BOTS[props.format].filter((bot) => betaTester || !BETA_BOT_OPPONENTS.has(bot.id));
  const bannedBots = availableBots.filter((bot) => BOT_CARD_WARNINGS.get(bot.id)!.banned.length > 0);
  const bots = showBanned ? availableBots : availableBots.filter((bot) => !bannedBots.includes(bot));
  const [searchForPlayer, setSearchForPlayer] = useState(() =>
    typeof localStorage === "undefined" ? true : loadBotMatchmakingPreference(localStorage)
  );
  const tooltipId = useId();
  const warningRefs = useRef<Partial<Record<BotOpponent, HTMLSpanElement | null>>>({});
  const [hoveredBot, setHoveredBot] = useState<BotOpponent | null>(null);
  const [focusedBot, setFocusedBot] = useState<BotOpponent | null>(null);
  const activeBot = hoveredBot ?? focusedBot;

  const warningText = (warnings: { banned: string[]; future: string[] }) => [
    ...(warnings.banned.length > 0
      ? [intl.formatMessage({ id: "lobby.deck.bannedList" }, { cards: warnings.banned.join(", ") })]
      : []),
    ...(warnings.future.length > 0
      ? [intl.formatMessage({ id: "lobby.deck.futureList" }, { cards: warnings.future.join(", ") })]
      : []),
  ].join("\n\n");

  const activeWarnings = activeBot ? BOT_CARD_WARNINGS.get(activeBot) : undefined;
  return (
    <>
      <label className="bot-matchmaking-option">
        <span className="bot-matchmaking-copy">
          <strong>{intl.formatMessage({ id: "lobby.bot.searchForPlayer" })}</strong>
          <small>{intl.formatMessage({ id: "lobby.bot.searchForPlayer.description" })}</small>
        </span>
        <input
          type="checkbox"
          checked={searchForPlayer}
          onChange={(event) => {
            const enabled = event.target.checked;
            setSearchForPlayer(enabled);
            if (typeof localStorage !== "undefined") saveBotMatchmakingPreference(localStorage, enabled);
          }}
        />
        <span className="switch-track" />
      </label>
      <div className="bot-opponent-options">
        {bots.map((bot, index) => {
          const warnings = BOT_CARD_WARNINGS.get(bot.id)!;
          return (
            <button
              type="button"
              key={bot.id}
              className="bot-opponent-card"
              data-modal-initial-focus={index === 0 ? "" : undefined}
              aria-describedby={warnings.banned.length > 0 || warnings.future.length > 0
                ? `${tooltipId}-${bot.id}`
                : undefined}
              onFocus={() => {
                if (warnings.banned.length > 0 || warnings.future.length > 0) {
                  setFocusedBot(bot.id);
                }
              }}
              onBlur={() => setFocusedBot((current) => current === bot.id ? null : current)}
              onClick={() => props.onSelect(bot.id, searchForPlayer)}
            >
              <BotArt bot={bot} />
              {bot.isNew ? (
                <span className="bot-new-ribbon">{intl.formatMessage({ id: "lobby.bot.new" })}</span>
              ) : null}
              <strong className="bot-opponent-name">{bot.name}</strong>
              <small className="bot-opponent-title">{bot.title}</small>
              {warnings.banned.length > 0 || warnings.future.length > 0 ? (
                <span
                  className="bot-card-warnings"
                  ref={(element) => { warningRefs.current[bot.id] = element; }}
                  onPointerEnter={() => setHoveredBot(bot.id)}
                  onPointerLeave={() => setHoveredBot((current) => current === bot.id ? null : current)}
                >
                  <span className={`deck-legality-hint ${warnings.banned.length > 0 ? "banned" : "future"}`}>
                    {intl.formatMessage({
                      id: warnings.banned.length > 0 ? "lobby.deck.needsPool.open" : "lobby.deck.needsPool.future",
                    })}
                  </span>
                </span>
              ) : null}
              <span className="bot-opponent-foot">
                <span className={`bot-deck-type bot-deck-type-${bot.deckType}`}>
                  {intl.formatMessage({ id: `lobby.bot.type.${bot.deckType}` })}
                </span>
                <span className="bot-opponent-description">
                  {intl.formatMessage({ id: bot.descriptionId })}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      {bannedBots.length > 0 ? (
        <p className="bot-banned-note">
          <span>
            {showBanned
              ? intl.formatMessage({ id: "lobby.bot.bannedShown" })
              : intl.formatMessage({ id: "lobby.bot.bannedHidden" }, {
                  bots: intl.formatList(bannedBots.map((bot) => bot.name), { type: "conjunction" }),
                  count: bannedBots.length,
                })}
          </span>
          <button
            type="button"
            className="bot-banned-toggle"
            onClick={() => {
              const enabled = !showBanned;
              setShowBanned(enabled);
              if (typeof localStorage !== "undefined") saveBotShowBannedPreference(localStorage, enabled);
            }}
          >
            {intl.formatMessage({ id: showBanned ? "lobby.bot.bannedHide" : "lobby.bot.bannedShow" })}
          </button>
        </p>
      ) : null}
      {bots.map((bot) => {
        const warnings = BOT_CARD_WARNINGS.get(bot.id)!;
        return warnings.banned.length > 0 || warnings.future.length > 0 ? (
          <span
            key={bot.id}
            className="bot-card-warning-description"
            id={`${tooltipId}-${bot.id}`}
            role="tooltip"
          >
            {warningText(warnings)}
          </span>
        ) : null;
      })}
      {activeBot && activeWarnings
        ? <ViewportTooltip
            key={activeBot}
            anchor={warningRefs.current[activeBot] ?? null}
            content={warningText(activeWarnings)}
            className="lobby-tooltip bot-card-warning-tooltip"
          />
        : null}
    </>
  );
}

/** The hero card's art, as on deck banners; the headshot stands in when it fails. */
function BotArt(props: { bot: BotOption }) {
  const heroId = precon(props.bot.deckId)?.pool.heroId;
  const [artOk, setArtOk] = useState(true);
  const [headshotOk, setHeadshotOk] = useState(true);
  if (heroId && artOk) {
    return (
      <span className="deck-card-art">
        <img src={cardImageUrl(heroId)} alt="" loading="lazy" onError={() => setArtOk(false)} />
      </span>
    );
  }
  return headshotOk ? (
    <img
      className="deck-card-img"
      src={heroImageUrl(props.bot.heroName)}
      alt=""
      loading="lazy"
      onError={() => setHeadshotOk(false)}
    />
  ) : null;
}
