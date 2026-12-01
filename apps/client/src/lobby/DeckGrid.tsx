import { useId, useRef, useState } from "react";
import { useIntl, type IntlShape } from "react-intl";
import { findPrinting, precon, preconsForFormat } from "@fyendal/cards/client";
import type { DeckSummary } from "@fyendal/protocol";
import type { CardPoolMode, Format } from "@fyendal/shared";
import { useStore } from "../store.js";
import { preconPrepDeck } from "../prep/prepDeck.js";
import { formatSelectLabel, shortFormatLabel } from "./FormatBadge.js";
import { heroImageUrl } from "./heroImage.js";
import { cardImageUrl } from "../game/Card.js";
import { deckArtIsCustom, useCardArtCatalog } from "../game/cardArtCatalog.js";
import { shownCardArt } from "../components/CardArtVariants.js";
import { deckErrorMessages } from "./deckErrors.js";
import { ModalSurface } from "../components/ModalSurface.js";
import { ViewportTooltip } from "../components/ViewportTooltip.js";

export type DeckLegalityFilter = "all" | "playable" | "attention";

export function filterAndSortDecks(
  decks: readonly DeckSummary[],
  options: {
    query: string;
    legality: DeckLegalityFilter;
    cardPoolMode: CardPoolMode;
  },
): DeckSummary[] {
  const query = options.query.trim().toLocaleLowerCase();
  return decks
    .filter((deck) => {
      const legal = deckIsLegalForRoom(deck, options.cardPoolMode);
      if (options.legality === "playable" && !legal) return false;
      if (options.legality === "attention" && legal) return false;
      return !query || deck.name.toLocaleLowerCase().includes(query) ||
        deck.heroName.toLocaleLowerCase().includes(query);
    })
    .slice()
    .sort((left, right) => right.updatedAt - left.updatedAt);
}

/** Built-in precons share the saved-deck shape but have no DB row. */
export function isPreconDeck(deck: DeckSummary): boolean {
  return precon(deck.id) !== null;
}

/** Shared precons as deck tiles (synthesized, no DB row). */
export function preconSummaries(format: Format, cardPoolMode: CardPoolMode = "legal"): DeckSummary[] {
  return preconsForFormat(format, { cardPoolMode }).map((p) => preconPrepDeck(p.id)!);
}

/**
 * Everything a format offers as a playable tile: the user's own saved decks
 * first, followed by the hardcoded precons (free for everyone, not editable).
 */
export function deckChoicesFor(
  format: Format,
  decks: DeckSummary[],
  cardPoolMode: CardPoolMode = "legal",
): DeckSummary[] {
  const own = decks.filter((d) => d.format === format);
  return [...own, ...preconSummaries(format, cardPoolMode)];
}

export function sortDecksForPicker(
  decks: readonly DeckSummary[],
  deckPlayedAt: Readonly<Record<string, number>>,
): DeckSummary[] {
  return [...decks].sort((left, right) =>
    Math.max(right.updatedAt, deckPlayedAt[right.id] ?? 0) -
    Math.max(left.updatedAt, deckPlayedAt[left.id] ?? 0)
  );
}

/** Cards the pool rejects: open allows everything, future only bans. */
export function deckBlockedCards(deck: DeckSummary, cardPoolMode: CardPoolMode): string[] {
  if (cardPoolMode === "open") return [];
  const banned = deck.bannedCards ?? [];
  return cardPoolMode === "future" ? banned : [...banned, ...(deck.futureCards ?? [])];
}

/** Only the open pool waives deckbuilding limits. */
export function deckOverLimits(deck: DeckSummary, cardPoolMode: CardPoolMode): boolean {
  return cardPoolMode !== "open" && (deck.constructionIssues?.length ?? 0) > 0;
}

export function deckIsLegalForRoom(deck: DeckSummary, cardPoolMode: CardPoolMode): boolean {
  return deckBlockedCards(deck, cardPoolMode).length === 0 && !deckOverLimits(deck, cardPoolMode);
}

/** Narrowest pool that admits the deck; null when the legal pool does. */
export function deckNeededPool(deck: DeckSummary): Exclude<CardPoolMode, "legal"> | null {
  if ((deck.bannedCards?.length ?? 0) > 0 || (deck.constructionIssues?.length ?? 0) > 0) return "open";
  return (deck.futureCards?.length ?? 0) > 0 ? "future" : null;
}

export function deckConstructionMessages(intl: IntlShape, deck: DeckSummary): string[] {
  return (deck.constructionIssues ?? []).map((issue) => issue.kind === "too-many-copies"
    ? intl.formatMessage(
      { id: "lobby.deck.construction.tooManyCopies" },
      { card: issue.cardName, count: issue.count, limit: issue.limit },
    )
    : intl.formatMessage({ id: "lobby.deck.construction.poolTooLarge" }, { count: issue.count, limit: issue.limit }));
}

/**
 * One deck tile: hero headshot + deck name. Shared by the deck library
 * and room-join picker. A headshot slug that misses on Fabrary
 * just hides the image — the tile stays usable. Pickers mix saved decks
 * with built-in precons, so their tiles name the source; the library holds
 * only saved decks and passes `format` for the chip beside the hero name.
 * `banner` adds the hero card's artwork, which the library crops into a
 * banner; the 200px headshot is too small to fill one sharply.
 */
export function DeckTile(props: {
  deck: DeckSummary;
  selected?: boolean;
  blocked?: boolean;
  format?: Format;
  banner?: boolean;
  onSelect: () => void;
}) {
  const intl = useIntl();
  const [imgOk, setImgOk] = useState(true);
  const [artOk, setArtOk] = useState(true);
  const d = props.deck;
  const heroCard = props.banner ? findPrinting(d.heroName) : undefined;
  const showArt = heroCard !== undefined && artOk;
  const betaTester = useStore((state) => state.betaTester);
  const artCatalog = useCardArtCatalog(betaTester && showArt && deckArtIsCustom(d.art));
  const heroArt = artCatalog && heroCard ? shownCardArt(artCatalog, heroCard.id, d.art) : undefined;
  const bannedCards = d.bannedCards ?? [];
  const futureCards = d.futureCards ?? [];
  const constructionMessages = deckConstructionMessages(intl, d);
  const neededPool = deckNeededPool(d);
  const poolReasons = [
    ...(bannedCards.length > 0
      ? [intl.formatMessage({ id: "lobby.deck.bannedList" }, { cards: bannedCards.join("\n") })]
      : []),
    ...(constructionMessages.length > 0 ? [constructionMessages.join("\n")] : []),
    ...(futureCards.length > 0
      ? [intl.formatMessage({ id: "lobby.deck.futureList" }, { cards: futureCards.join("\n") })]
      : []),
  ].join("\n\n");
  const reasonsId = useId();
  const pillRef = useRef<HTMLSpanElement>(null);
  const [pillHovered, setPillHovered] = useState(false);
  const [tileFocused, setTileFocused] = useState(false);
  const poolPill = neededPool ? (
    <span
      ref={pillRef}
      className={`deck-legality-hint ${neededPool === "open" ? "banned" : "future"}`}
      onPointerEnter={() => setPillHovered(true)}
      onPointerLeave={() => setPillHovered(false)}
    >
      {intl.formatMessage({ id: `lobby.deck.needsPool.${neededPool}` })}
    </span>
  ) : null;
  const contents = (
    <>
      {showArt ? (
        <span className="deck-card-art">
          <img src={cardImageUrl(heroCard.id, heroArt)} alt="" loading="lazy" onError={() => setArtOk(false)} />
        </span>
      ) : null}
      {imgOk && (
        <img
          className="deck-card-img"
          src={heroImageUrl(d.heroName)}
          alt={d.heroName}
          width={96}
          height={96}
          loading="lazy"
          onError={() => setImgOk(false)}
        />
      )}
      {props.format ? (
        <span className="deck-card-tags">
          <span className="deck-card-format" data-format={props.format}>
            {shortFormatLabel(intl, props.format)}
          </span>
          {poolPill}
        </span>
      ) : null}
      <span className="deck-card-name">{d.name}</span>
      {props.format ? null : poolPill}
      <span className="deck-card-details">
        <span>{d.heroName}</span>
        {props.format ? null : (
          <span>
            {intl.formatMessage({
              id: isPreconDeck(d) ? "lobby.deck.source.preconstructed" : "lobby.deck.source.saved",
            })}
          </span>
        )}
      </span>
    </>
  );
  const className = `deck-card${showArt ? " has-art" : ""}${props.selected ? " selected" : ""}${props.blocked ? " blocked" : ""}`;
  return (
    <>
      <button className={className} data-format={props.format} aria-disabled={props.blocked || undefined}
        aria-expanded={props.selected || undefined}
        aria-describedby={neededPool ? reasonsId : undefined}
        onFocus={(event) => setTileFocused(event.currentTarget.matches(":focus-visible"))}
        onBlur={() => setTileFocused(false)}
        onClick={() => { if (!props.blocked) props.onSelect(); }}>
        {contents}
      </button>
      {neededPool ? (
        <span className="deck-legality-description" id={reasonsId} role="tooltip">{poolReasons}</span>
      ) : null}
      {neededPool && (pillHovered || tileFocused) ? (
        <ViewportTooltip anchor={pillRef.current} content={poolReasons}
          className="lobby-tooltip deck-legality-tooltip" />
      ) : null}
    </>
  );
}

export function ImportDeckModal(props: {
  format: Format;
  onImported: (deck: DeckSummary) => void;
  onClose: () => void;
}) {
  const intl = useIntl();
  const importDeck = useStore((state) => state.importDeck);
  const [source, setSource] = useState<"url" | "text">("url");
  const [format, setFormat] = useState<Format>(props.format);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [decklist, setDecklist] = useState("");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);

  const value = source === "url" ? url.trim() : decklist.trim();
  const submit = async () => {
    if (!value || busy) return;
    setBusy(true);
    setErrors([]);
    const result = await importDeck({
      name: name.trim(),
      format,
      ...(source === "url" ? { url: value } : { text: value }),
    });
    setBusy(false);
    if (result.ok) {
      props.onImported(result.deck);
      return;
    }
    setErrors(deckErrorMessages(
      result,
      intl.formatMessage({ id: "lobby.deck.error.importFailed" }),
      {
        unknownCards: (cards) => intl.formatMessage({ id: "lobby.deck.error.unknownCards" }, { cards }),
        unimplementedCards: (cards) => intl.formatMessage(
          { id: "lobby.deck.error.unimplementedCards" },
          { cards },
        ),
      },
    ));
  };

  return (
    <ModalSurface
      title={intl.formatMessage({ id: "lobby.deck.createImport" })}
      className="deck-import-modal"
      onClose={props.onClose}
    >
        <div
          className="deck-import-source"
          role="group"
          aria-label={intl.formatMessage({ id: "lobby.deck.source" })}
        >
          <button
            className={source === "url" ? "selected" : ""}
            aria-pressed={source === "url"}
            onClick={() => setSource("url")}
          >
            {intl.formatMessage({ id: "lobby.deck.fabraryLink" })}
          </button>
          <button
            className={source === "text" ? "selected" : ""}
            aria-pressed={source === "text"}
            onClick={() => setSource("text")}
          >
            {intl.formatMessage({ id: "lobby.deck.pasteList" })}
          </button>
        </div>
        <form
          className="deck-import-form"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <label>
            <span>{intl.formatMessage({ id: "common.format" })}</span>
            <select value={format} onChange={(event) => setFormat(event.target.value as Format)}>
              <option value="cc">{formatSelectLabel(intl, "cc")}</option>
              <option value="silver-age">{formatSelectLabel(intl, "silver-age")}</option>
            </select>
          </label>
          {source === "url" ? (
            <label className="deck-import-primary">
              <span>{intl.formatMessage({ id: "lobby.deck.fabraryLink" })}</span>
              <input
                name="fabrary-url"
                type="url"
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                placeholder="https://fabrary.net/decks/…"
                autoComplete="off"
                spellCheck={false}
                data-modal-initial-focus
              />
            </label>
          ) : (
            <label className="deck-import-primary">
              <span>{intl.formatMessage({ id: "lobby.deck.deckList" })}</span>
              <textarea
                name="deck-list"
                value={decklist}
                onChange={(event) => setDecklist(event.target.value)}
                placeholder={intl.formatMessage({ id: "lobby.deck.deckListPlaceholder" })}
                rows={12}
                spellCheck={false}
                data-modal-initial-focus
              />
            </label>
          )}
          <label className="deck-import-name">
            <span>{intl.formatMessage({ id: "lobby.deck.optionalName" })}</span>
            <input
              name="deck-name"
              autoComplete="off"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          {errors.length > 0 ? (
            <div className="import-errors" role="alert">
              {errors.map((error, index) => <p key={index}>{error}</p>)}
            </div>
          ) : null}
          <div className="deck-edit-actions">
            <button type="button" onClick={props.onClose}>
              {intl.formatMessage({ id: "common.cancel" })}
            </button>
            <button type="submit" className="btn-primary" disabled={busy || !value}>
              {intl.formatMessage({ id: busy ? "lobby.deck.importing" : "common.import" })}
            </button>
          </div>
        </form>
    </ModalSurface>
  );
}

export function EditDeckModal(props: { deck: DeckSummary; onClose: () => void }) {
  const intl = useIntl();
  const updateDeck = useStore((state) => state.updateDeck);
  const [name, setName] = useState(props.deck.name);
  const [url, setUrl] = useState(props.deck.fabraryUrl ?? "");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);

  const submit = async () => {
    setBusy(true);
    setErrors([]);
    const result = await updateDeck({
      id: props.deck.id,
      name: name.trim(),
      url: url.trim() || undefined,
      text: text.trim() || undefined,
    });
    setBusy(false);
    if (result.ok) {
      props.onClose();
      return;
    }
    setErrors(deckErrorMessages(
      result,
      intl.formatMessage({ id: "lobby.deck.error.updateFailed" }),
      {
        unknownCards: (cards) => intl.formatMessage({ id: "lobby.deck.error.unknownCards" }, { cards }),
        unimplementedCards: (cards) => intl.formatMessage(
          { id: "lobby.deck.error.unimplementedCards" },
          { cards },
        ),
      },
    ));
  };

  return (
    <ModalSurface
      title={intl.formatMessage({ id: "lobby.deck.edit" })}
      className="deck-edit-modal"
      onClose={props.onClose}
    >
        <div className="deck-import-form">
          <label>
            <span>{intl.formatMessage({ id: "lobby.deck.name" })}</span>
            <input
              name="deck-name"
              value={name}
              autoComplete="off"
              data-modal-initial-focus
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label>
            <span>{intl.formatMessage({ id: "lobby.deck.fabraryUrl" })}</span>
            <input
              name="fabrary-url"
              type="url"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://fabrary.net/decks/…"
              autoComplete="off"
              spellCheck={false}
            />
            <small className="deck-edit-source-note">
              {intl.formatMessage({ id: "lobby.deck.fabraryUrlHint" })}
            </small>
          </label>
          <label>
            <span>{intl.formatMessage({ id: "lobby.deck.replacementList" })}</span>
            <textarea
              name="replacement-deck-list"
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder={intl.formatMessage({ id: "lobby.deck.replacementPlaceholder" })}
              rows={7}
              spellCheck={false}
            />
          </label>
          {errors.length > 0 ? (
            <div className="import-errors" role="alert">
              {errors.map((error, index) => <p key={index}>{error}</p>)}
            </div>
          ) : null}
          <div className="deck-edit-actions">
            <button onClick={props.onClose}>{intl.formatMessage({ id: "common.cancel" })}</button>
            <button
              className="btn-primary"
              disabled={busy || !name.trim()}
              onClick={() => void submit()}
            >
              {intl.formatMessage({ id: busy ? "lobby.deck.saving" : "lobby.deck.saveChanges" })}
            </button>
          </div>
        </div>
    </ModalSurface>
  );
}

export function DeleteDeckModal(props: { deck: DeckSummary; onClose: () => void }) {
  const intl = useIntl();
  const deleteDeck = useStore((state) => state.deleteDeck);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remove = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await deleteDeck(props.deck.id);
    setBusy(false);
    if (result.ok) {
      props.onClose();
    } else {
      setError(result.error);
    }
  };

  const close = () => {
    if (!busy) props.onClose();
  };

  return (
    <ModalSurface
      title={intl.formatMessage({ id: "lobby.deck.delete" })}
      description={intl.formatMessage({ id: "lobby.deck.deletePrompt" }, { name: props.deck.name })}
      className="deck-delete-modal"
      onClose={close}
    >
      {error ? <p className="import-errors" role="alert">{error}</p> : null}
      <div className="deck-edit-actions">
        <button data-modal-initial-focus disabled={busy} onClick={close}>
          {intl.formatMessage({ id: "lobby.deck.keep" })}
        </button>
        <button className="btn-danger" disabled={busy} onClick={() => void remove()}>
          {intl.formatMessage({ id: busy ? "lobby.deck.deleting" : "lobby.deck.confirmDelete" })}
        </button>
      </div>
    </ModalSurface>
  );
}
