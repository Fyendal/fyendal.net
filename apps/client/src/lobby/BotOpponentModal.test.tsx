import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TestI18nProvider } from "../i18n/TestI18nProvider.js";
import { BOT_MATCHMAKING_PREFERENCE_STORAGE_KEY, BOT_SHOW_BANNED_STORAGE_KEY } from "../storage.js";
import type { StoreState } from "../store/types.js";

const botModalStore = vi.hoisted(() => ({ state: { betaTester: false } as StoreState }));

vi.mock("../store.js", () => ({
  useStore: (selector: (state: StoreState) => unknown) => selector(botModalStore.state),
}));

import { BotOpponentModal } from "./BotOpponentModal.js";

afterEach(() => {
  vi.unstubAllGlobals();
  botModalStore.state = { betaTester: false } as StoreState;
});

describe("BotOpponentModal", () => {
  it("offers the legal CC bots in a focused opponent dialog and hides banned Hala, Cindra, and Jarl", () => {
    const html = renderToStaticMarkup(
      <TestI18nProvider>
        <BotOpponentModal format="cc" onSelect={vi.fn()} onClose={vi.fn()} />
      </TestI18nProvider>,
    );

    expect(html).toContain('role="dialog"');
    expect(html).toContain("Choose Your Opponent");
    expect(html).toContain("Keep searching for a real player");
    expect(html).toContain('type="checkbox" checked=""');
    expect(html).toContain("Ira");
    expect(html).toContain("Scarlet Revenger");
    expect(html).toContain("Beginner");
    expect(html).toContain("A straightforward Armory Deck that&#x27;s great for beginners.");
    expect(html).not.toContain("Bladesaint of the Vow");
    expect(html).not.toContain("Dracai of Retribution");
    expect(html).not.toContain("Vetreiði");
    expect(html).toContain("Hala, Cindra, and Jarl are hidden because their decks include banned cards.");
    expect(html).toContain('>Show</button>');
    expect(html).toContain("Aggro");
    expect(html).toContain("Levia");
    expect(html).toContain("Shadowborn Abomination");
    expect(html).toContain("An aggressive deck that builds Gates for explosive Bloodrush turns.");
    expect(html).toContain("Boltyn");
    expect(html).toContain("Breaker of Dawn");
    expect(html).toContain("Legacy of Tempest");
    expect(html).toContain("A tempo deck that charges Soul for Raydn swings and explosive V of the Vanguard turns.");
    expect(html).not.toContain("Starvo");
    expect(html).not.toContain("Star of the Show");
    expect(html).toContain('aria-label="Close Choose Your Opponent"');
    expect(html).toContain('class="bot-deck-type bot-deck-type-aggro">Aggro</span>');
    // Deck-type chips are text only; the dialog's close icon is the sole decoration.
    expect(html.match(/aria-hidden="true"/g)).toHaveLength(1);
  });

  it("lists beta-only Gravy Bones first for beta testers and hides it from other players", () => {
    const hidden = renderToStaticMarkup(
      <TestI18nProvider>
        <BotOpponentModal format="cc" onSelect={vi.fn()} onClose={vi.fn()} />
      </TestI18nProvider>,
    );
    expect(hidden).not.toContain("Shipwrecked Looter");

    botModalStore.state = { betaTester: true } as StoreState;
    const html = renderToStaticMarkup(
      <TestI18nProvider>
        <BotOpponentModal format="cc" onSelect={vi.fn()} onClose={vi.fn()} />
      </TestI18nProvider>,
    );
    expect(html).toContain("Shipwrecked Looter");
    expect(html).toContain("A board state deck that plays allies from the graveyard and attacks with his crew.");
    expect(html.indexOf("Shipwrecked Looter")).toBeLessThan(html.indexOf("Dracai of Blades"));
    expect(html.match(/class="bot-new-ribbon"/g)).toHaveLength(1);
    const firstCard = /data-modal-initial-focus="">(.*?)<\/button>/.exec(html)?.[1];
    expect(firstCard).toContain('<span class="bot-new-ribbon">New</span>');
    expect(firstCard).toContain('<strong class="bot-opponent-name">Gravy Bones</strong>');
  });

  it("lists Fang first without a New ribbon outside the beta", () => {
    const html = renderToStaticMarkup(
      <TestI18nProvider>
        <BotOpponentModal format="cc" onSelect={vi.fn()} onClose={vi.fn()} />
      </TestI18nProvider>,
    );

    expect(html).toContain("A tempo deck that swings daggers and collects Fealty to finish his quest.");
    expect(html.indexOf("Legacy of Tempest")).toBeLessThan(html.indexOf("Scarlet Revenger"));
    expect(html).not.toContain('class="bot-new-ribbon"');
    const firstCard = /data-modal-initial-focus="">(.*?)<\/button>/.exec(html)?.[1];
    expect(firstCard).toContain('<strong class="bot-opponent-name">Fang</strong>');
  });

  it("lists banned Dorinthea first in Silver Age without a New ribbon once banned bots are shown", () => {
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => key === BOT_SHOW_BANNED_STORAGE_KEY ? "1" : null,
      setItem: vi.fn(),
    });
    const html = renderToStaticMarkup(
      <TestI18nProvider>
        <BotOpponentModal format="silver-age" onSelect={vi.fn()} onClose={vi.fn()} />
      </TestI18nProvider>,
    );

    expect(html).toContain("A defensive deck that blocks patiently and swings Decimator Great Axe every turn.");
    expect(html.indexOf("Decimator Great Axe")).toBeLessThan(html.indexOf("SAGE Kayo"));
    expect(html).toContain('role="tooltip">Banned cards:\nDecimator Great Axe, Sirens of Safe Harbor (Blue)');
    expect(html).not.toContain('class="bot-new-ribbon"');
  });

  it("offers Kayo and Bravo for Silver Age and hides banned Dorinthea, Briar, and SAGE Ira by default", () => {
    const html = renderToStaticMarkup(
      <TestI18nProvider>
        <BotOpponentModal format="silver-age" onSelect={vi.fn()} onClose={vi.fn()} />
      </TestI18nProvider>,
    );

    expect(html).toContain("Kayo");
    expect(html).toContain("Aggro");
    expect(html).toContain("Bravo");
    expect(html).toContain("Flattering Showman");
    expect(html).toContain("Defensive");
    expect(html).not.toContain("Decimator Great Axe");
    expect(html).not.toContain("Crimson Haze");
    expect(html).not.toContain("Scarlet Revenger");
    expect(html).not.toContain("Elemental Runeblade");
    expect(html).not.toContain("Needs Open");
    expect(html).toContain("Dorinthea, Briar, and Ira are hidden because their decks include banned cards.");
  });

  it("shows banned Briar with an accessible custom tooltip once the toggle is on", () => {
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => key === BOT_SHOW_BANNED_STORAGE_KEY ? "1" : null,
      setItem: vi.fn(),
    });
    const html = renderToStaticMarkup(
      <TestI18nProvider>
        <BotOpponentModal
          format="silver-age"
          onSelect={vi.fn()}
          onClose={vi.fn()}
        />
      </TestI18nProvider>,
    );

    expect(html).toContain("Elemental Runeblade");
    expect(html).toContain("Needs Open");
    expect(html).toContain('role="tooltip">Banned cards:\nBriar');
    expect(html).toContain('aria-describedby=');
    expect(html).not.toContain('title="Banned cards:');
    expect(html).toContain("Showing bots with banned cards.");
    expect(html).toContain('>Hide</button>');
    expect(html).toContain("Kayo");
    expect(html).toContain("Bravo");
  });

  it("restores a disabled matchmaking preference", () => {
    const getItem = vi.fn((key: string) => key === BOT_MATCHMAKING_PREFERENCE_STORAGE_KEY
      ? JSON.stringify({ version: 1, searchForPlayer: false })
      : null);
    vi.stubGlobal("localStorage", {
      getItem,
      setItem: vi.fn(),
    });
    const html = renderToStaticMarkup(
      <TestI18nProvider>
        <BotOpponentModal format="cc" onSelect={vi.fn()} onClose={vi.fn()} />
      </TestI18nProvider>,
    );

    expect(html).toContain('type="checkbox"');
    expect(html).not.toContain('type="checkbox" checked=""');
    expect(getItem).toHaveBeenCalledWith(BOT_MATCHMAKING_PREFERENCE_STORAGE_KEY);
  });
});
