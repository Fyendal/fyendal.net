import { useId, useState } from "react";
import { useIntl } from "react-intl";
import { useShallow } from "zustand/react/shallow";
import type { DeckSummary } from "@fyendal/protocol";
import type { CardPoolMode, Format } from "@fyendal/shared";
import { loadHomeFormat, loadHomeGameMode, saveHomeFormat, saveHomeGameMode, type HomeGameMode } from "../storage.js";
import { useStore } from "../store.js";
import playPoster from "../../../assets/play-poster.jpg";
import {
  ImportDeckModal,
  deckChoicesFor,
  deckIsLegalForRoom,
  deckNeededPool,
  sortDecksForPicker,
} from "./DeckGrid.js";
import { DeckDropdown } from "./CreateRoomModal.js";
import { RoomCard } from "./RoomCard.js";
import { SoloModeModal } from "./SoloModeModal.js";
import { CardPoolHelp } from "./CardPoolHelp.js";
import { SandboxSwitch } from "./SandboxSwitch.js";
import { OpponentPicker, startMessageId } from "./OpponentPicker.js";
import { formatSelectLabel } from "./FormatBadge.js";
import { UiIcon } from "../components/UiIcon.js";
import { deckCardPool, pairableSearchers } from "../matchmaking/pairableSearchers.js";

/** Play setup and rooms the account can reclaim. */
export function Home() {
  const intl = useIntl();
  const {
    authUser,
    cardPoolModes,
    createBotRoom,
    createRoom,
    createSoloRoom,
    decks,
    decksLoading,
    deckPlayedAt,
    joinRoom,
    queuedFormat,
    queueJoin,
    queueCounts,
    queueLeave,
    rooms,
    refreshDecks,
    setCardPoolMode,
  } = useStore(useShallow((state) => ({
    authUser: state.authUser,
    cardPoolModes: state.cardPoolModes,
    createBotRoom: state.createBotRoom,
    createRoom: state.createRoom,
    createSoloRoom: state.createSoloRoom,
    decks: state.decks,
    decksLoading: state.decksLoading,
    deckPlayedAt: state.deckPlayedAt,
    joinRoom: state.joinRoom,
    queuedFormat: state.queuedFormat,
    queueJoin: state.queueJoin,
    queueCounts: state.queueCounts,
    queueLeave: state.queueLeave,
    rooms: state.rooms,
    refreshDecks: state.refreshDecks,
    setCardPoolMode: state.setCardPoolMode,
  })));
  const [format, setFormat] = useState<Format>(() =>
    typeof localStorage === "undefined"
      ? "silver-age"
      : loadHomeFormat(localStorage, authUser)
  );
  const [selectedDeckId, setSelectedDeckId] = useState("");
  const [mode, setMode] = useState<HomeGameMode>(() =>
    typeof localStorage === "undefined"
      ? "find-match"
      : loadHomeGameMode(localStorage, authUser)
  );
  const [choosingSolo, setChoosingSolo] = useState(false);
  const [sandbox, setSandbox] = useState(false);
  const [importing, setImporting] = useState(false);
  const cardPoolId = useId();
  const opponentLabelId = useId();

  if (decksLoading) {
    return <div className="panel home-panel"><p className="muted" role="status">{intl.formatMessage({ id: "lobby.loadingDecks" })}</p></div>;
  }

  const cardPoolMode = cardPoolModes[format];
  const choices = deckChoicesFor(format, decks, cardPoolMode);
  const selectedDeck = choices.find((deck) =>
    deck.id === selectedDeckId && deckIsLegalForRoom(deck, cardPoolMode)
  ) ?? sortDecksForPicker(choices, deckPlayedAt).find((deck) => deckIsLegalForRoom(deck, cardPoolMode));
  const rejoinRooms = rooms.filter((room) => room.yours === true);
  // Live searchers this choice could pair with, including players searching
  // in the background of a bot game.
  const searching = pairableSearchers(
    queueCounts[format], cardPoolMode, deckCardPool(selectedDeck), queuedFormat === format,
  );

  const chooseFormat = (nextFormat: Format) => {
    setFormat(nextFormat);
    setSelectedDeckId("");
    if (typeof localStorage !== "undefined") {
      saveHomeFormat(localStorage, authUser, nextFormat);
    }
  };

  // The form follows an imported deck: its format, a pool that admits it.
  const selectImportedDeck = (deck: DeckSummary) => {
    setImporting(false);
    if (deck.format !== format) chooseFormat(deck.format);
    const neededPool = deckIsLegalForRoom(deck, cardPoolModes[deck.format]) ? null : deckNeededPool(deck);
    if (neededPool) setCardPoolMode(deck.format, neededPool);
    setSelectedDeckId(deck.id);
  };

  const selectMode = (nextMode: HomeGameMode) => {
    setMode(nextMode);
    if (typeof localStorage !== "undefined") {
      saveHomeGameMode(localStorage, authUser, nextMode);
    }
  };

  const start = () => {
    if (!selectedDeck || queuedFormat !== null) return;
    if (mode === "find-match") {
      queueJoin(format, selectedDeck.id);
    } else if (mode === "invite-friend") {
      createRoom(format, selectedDeck.id, "private", sandbox);
    } else {
      setChoosingSolo(true);
    }
  };

  return (
    <div className="panel home-panel">
      {rejoinRooms.length > 0 ? (
        <section className="room-section home-rejoin-section" aria-labelledby="rejoin-rooms-title">
          <h3 id="rejoin-rooms-title" className="panel-title">
            {intl.formatMessage({ id: "lobby.home.rejoinRooms" })}
          </h3>
          <div className="room-grid">
            {rejoinRooms.map((room) => (
              <RoomCard
                key={room.code}
                room={room}
                onRejoin={(code) => joinRoom(code, undefined, false)}
              />
            ))}
          </div>
        </section>
      ) : null}

      <section className="home-play" aria-label={intl.formatMessage({ id: "lobby.home.play" })}>
        <div className="home-play-poster">
          <img
            src={playPoster}
            alt=""
            width={2000}
            height={761}
          />
        </div>

        <form className="home-play-form" onSubmit={(event) => {
          event.preventDefault();
          start();
        }}>
          <div className="home-play-primary-fields">
            <label className="home-play-field">
              <span>{intl.formatMessage({ id: "common.format" })}</span>
              <select
                value={format}
                disabled={queuedFormat !== null}
                onChange={(event) => chooseFormat(event.target.value as Format)}
              >
                <option value="silver-age">{formatSelectLabel(intl, "silver-age")}</option>
                <option value="cc">{formatSelectLabel(intl, "cc")}</option>
              </select>
            </label>

            <div className="home-play-field home-play-deck-field">
              <div className="home-play-field-label">
                <span>{intl.formatMessage({ id: "common.deck" })}</span>
                <button
                  type="button"
                  className="home-deck-import"
                  disabled={queuedFormat !== null}
                  onClick={() => setImporting(true)}
                >
                  <UiIcon name="plus" />
                  {intl.formatMessage({ id: "lobby.deck.import" })}
                </button>
              </div>
              <DeckDropdown
                key={format}
                decks={choices}
                selected={selectedDeck}
                cardPoolMode={cardPoolMode}
                deckPlayedAt={deckPlayedAt}
                onOpen={() => { void refreshDecks(true); }}
                onSelect={setSelectedDeckId}
              />
            </div>
          </div>

          <div className="home-play-field home-card-pool-field">
            <div className="home-play-field-label">
              <label htmlFor={cardPoolId}>{intl.formatMessage({ id: "lobby.cardPool.title" })}</label>
              <CardPoolHelp />
            </div>
            <select
              id={cardPoolId}
              value={cardPoolMode}
              disabled={queuedFormat !== null}
              onChange={(event) => setCardPoolMode(format, event.target.value as CardPoolMode)}
            >
              <option value="legal">{intl.formatMessage({ id: "lobby.cardPool.legal" })}</option>
              <option value="future">{intl.formatMessage({ id: "lobby.cardPool.future" })}</option>
              <option value="open">{intl.formatMessage({ id: "lobby.cardPool.open" })}</option>
            </select>
          </div>

          <div className="home-play-field home-play-mode-field">
            <span id={opponentLabelId}>{intl.formatMessage({ id: "lobby.home.opponent" })}</span>
            <OpponentPicker
              mode={mode}
              disabled={queuedFormat !== null}
              labelledBy={opponentLabelId}
              searching={queuedFormat === null ? searching : 0}
              onChange={selectMode}
            />
            {mode === "invite-friend" ? <SandboxSwitch checked={sandbox} onChange={setSandbox} /> : null}
          </div>

          <div className="home-play-actions">
            {queuedFormat !== null ? (
              <button type="button" className="btn-primary" onClick={queueLeave}>
                {intl.formatMessage({ id: "lobby.action.cancelSearch" })}
              </button>
            ) : (
              <button type="submit" className="btn-cta" disabled={!selectedDeck}>
                {intl.formatMessage({ id: startMessageId(mode) })}
              </button>
            )}
            {searching > 0 && queuedFormat === format ? (
              <p className="home-play-live">
                <span className="home-play-live-dot" aria-hidden="true" />
                {intl.formatMessage({ id: "lobby.home.othersSearchingNow" }, { count: searching })}
              </p>
            ) : null}
          </div>
        </form>
      </section>

      {importing ? (
        <ImportDeckModal format={format} onImported={selectImportedDeck} onClose={() => setImporting(false)} />
      ) : null}
      {choosingSolo && selectedDeck ? (
        <SoloModeModal
          format={format}
          deckId={selectedDeck.id}
          onSelectBot={(bot, searchForPlayer) => {
            createBotRoom(format, selectedDeck.id, bot, searchForPlayer);
            setChoosingSolo(false);
          }}
          onStartSolo={(opponentDeckId) => {
            createSoloRoom(format, selectedDeck.id, opponentDeckId);
            setChoosingSolo(false);
          }}
          onClose={() => setChoosingSolo(false)}
        />
      ) : null}
    </div>
  );
}
