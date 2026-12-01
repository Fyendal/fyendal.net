import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { GameLogViewEntry } from "@fyendal/shared";
import {
  damagePacketsFromLog,
  damagePacketsFromLogEntries,
  lifeChange,
  StatusFloat,
} from "./StatusFloat.js";
import { TestI18nProvider } from "../i18n/TestI18nProvider.js";

function renderStatus(props: ComponentProps<typeof StatusFloat>, locale: "en" | "zh-Hans" = "en") {
  return renderToStaticMarkup(createElement(
    TestI18nProvider,
    { locale, children: createElement(StatusFloat, props) },
  ));
}

describe("life change animation", () => {
  it("describes damage when life decreases", () => {
    expect(lifeChange(20, 16)).toEqual({ amount: 4, kind: "damage" });
    expect(lifeChange(1, -2)).toEqual({ amount: 3, kind: "damage" });
  });

  it("describes life gain when life increases", () => {
    expect(lifeChange(16, 20)).toEqual({ amount: 4, kind: "gain" });
  });

  it("does not animate an unchanged total", () => {
    expect(lifeChange(20, 20)).toBeNull();
  });

  it("recovers separate damage packets from one batched server update", () => {
    const previous = ["Runechant triggers"];
    const current = [
      ...previous,
      "Dorinthea Ironsong takes 1 arcane damage (19 life left)",
      "Runechant is destroyed",
      "Dorinthea Ironsong takes 1 arcane damage (18 life left)",
      "Dorinthea Ironsong takes 1 arcane damage (17 life left)",
    ];

    expect(damagePacketsFromLog(previous, current, "Dorinthea Ironsong", 3))
      .toEqual([1, 1, 1]);
  });

  it("keeps one damage event as one popup and rejects unrelated log totals", () => {
    const previous = ["before"];
    const current = [
      ...previous,
      "Dorinthea Ironsong takes 3 arcane damage (17 life left)",
    ];

    expect(damagePacketsFromLog(previous, current, "Dorinthea Ironsong", 3))
      .toEqual([3]);
    expect(damagePacketsFromLog(previous, current, "Rhinar", 3)).toBeNull();
  });

  it("maps combat damage to slash and arcane packets to zap", () => {
    const previous: GameLogViewEntry[] = [{
      fallback: "before",
      sequence: 8,
      message: { id: "engine.log.before" },
    }];
    const combat: GameLogViewEntry = {
      fallback: "Attack hits for 4",
      sequence: 9,
      message: { id: "engine.log.damage.hit" },
      event: {
        kind: "damage",
        targetSeat: 1,
        amount: 4,
        damageType: "physical",
      },
    };
    const arcane: GameLogViewEntry = {
      fallback: "Hero takes 1 arcane damage",
      sequence: 10,
      message: { id: "engine.log.damage.hero.takes.arcane" },
      event: {
        kind: "damage",
        targetSeat: 1,
        amount: 1,
        damageType: "arcane",
      },
    };

    expect(damagePacketsFromLogEntries(previous, [...previous, combat], 1, 4))
      .toEqual([{ amount: 4, animation: "slash" }]);
    expect(damagePacketsFromLogEntries([...previous, combat], [...previous, combat, arcane], 1, 1))
      .toEqual([{ amount: 1, animation: "zap" }]);
  });

  it("keeps non-combat physical damage on the default life-loss animation", () => {
    const entry: GameLogViewEntry = {
      fallback: "Effect deals 1 damage",
      sequence: 1,
      message: { id: "card.log.effect.damage" },
      event: {
        kind: "damage",
        targetSeat: 0,
        amount: 1,
        damageType: "physical",
      },
    };

    expect(damagePacketsFromLogEntries([], [entry], 0, 1))
      .toEqual([{ amount: 1, animation: "default" }]);
    expect(damagePacketsFromLogEntries([], [entry], 1, 1)).toBeNull();
    expect(damagePacketsFromLogEntries([], [entry], 0, 2)).toBeNull();
  });
});

describe("status action", () => {
  it("puts the sandbox button beside the action points only when given a handler", () => {
    const props = {
      dockRect: null,
      oppHeroCardId: "MON001",
      myHeroCardId: "WTR001",
      oppLife: 20,
      myLife: 20,
      oppHeroName: "Rhinar",
      myHeroName: "Briar",
      log: [],
      activeHeroName: "Briar",
      actionPoints: 1,
      myResources: 0,
      primaryAction: null,
      onPass: vi.fn(),
    } satisfies ComponentProps<typeof StatusFloat>;
    const html = renderStatus({ ...props, onOpenSandbox: vi.fn() });
    expect(html).toMatch(/<div class="hud-ap-row"><div class="ap-pip"[^]*?<\/div><button[^>]*aria-label="Sandbox tools"[^>]*class="hud-sandbox"/);
    expect(html).not.toContain("not recorded");
    const plain = renderStatus(props);
    expect(plain).not.toContain("hud-sandbox");
    expect(plain).not.toContain("hud-ap-row");
  });

  it("uses the status button to confirm staged blocks", () => {
    const html = renderStatus({
      dockRect: null,
      oppHeroCardId: "MON001",
      myHeroCardId: "WTR001",
      oppLife: 20,
      myLife: 19,
      oppHeroName: "Rhinar",
      myHeroName: "Briar",
      log: [],
      activeHeroName: "Briar",
      actionPoints: 0,
      myResources: 0,
      primaryAction: "confirm-blocks",
      onPass: vi.fn(),
    });

    expect(html).toContain("Confirm blocks (Space)");
    expect(html).toContain(">CONFIRM<");
    expect(html).toContain("https://content.fabrary.net/heroes/briar.webp");
    expect(html).toContain("https://content.fabrary.net/heroes/rhinar.webp");
    expect(html).toContain("0 action points remaining");
    expect(html).not.toContain("YOUR TURN");
    expect(html).not.toContain("THEIR TURN");
    expect(html).not.toContain(">YOU<");
    expect(html).not.toContain(">OPP<");
    expect(html).not.toContain("player-nameplate");
    expect(html).not.toContain("/logo.png");
  });

  it.each([
    ["end-turn", "End turn (Space)"],
    ["close-chain", "Close chain (Space)"],
    ["pass", "Pass (Space)"],
    ["confirm-no-blocks", "Confirm no blocks (Space)"],
  ] as const)("renders the derived %s primary action", (primaryAction, title) => {
    const html = renderStatus({
      dockRect: null,
      oppHeroCardId: "MON001",
      myHeroCardId: "WTR001",
      oppLife: 20,
      myLife: 20,
      oppHeroName: "Rhinar",
      myHeroName: "Briar",
      log: [],
      activeHeroName: "Briar",
      actionPoints: 1,
      myResources: 0,
      primaryAction,
      onPass: vi.fn(),
    });

    expect(html).toContain(title);
    expect(html).toContain("game-hud");
  });

  it("disables the primary action while its room command is pending", () => {
    const html = renderStatus({
      dockRect: null,
      oppHeroCardId: "MON001",
      myHeroCardId: "WTR001",
      oppLife: 20,
      myLife: 20,
      oppHeroName: "Rhinar",
      myHeroName: "Briar",
      log: [],
      activeHeroName: "Briar",
      actionPoints: 1,
      myResources: 0,
      primaryAction: "end-turn",
      passDisabled: true,
      onPass: vi.fn(),
    });

    expect(html).toContain("disabled");
    expect(html).toContain("End turn (Space)");
  });

  it("shows action points and the viewer's resources without duplicating the board's turn status", () => {
    const html = renderStatus({
      dockRect: null,
      oppHeroCardId: "MON001",
      myHeroCardId: "WTR001",
      oppLife: 20,
      myLife: 20,
      oppHeroName: "Briar",
      myHeroName: "Briar",
      log: [],
      activeHeroName: "Briar",
      actionPoints: 2,
      myResources: 3,
      primaryAction: null,
      onPass: vi.fn(),
    });

    expect(html).toContain("2 action points remaining");
    expect(html).toContain("You have 3 resources");
    expect(html).not.toContain("hud-resources-empty");
    expect(html).not.toContain("TURN");
  });

  it("brands only the marked hero's portrait and names the mark for screen readers", () => {
    const html = renderStatus({
      dockRect: null,
      oppHeroCardId: "MON001",
      myHeroCardId: "WTR001",
      oppLife: 18,
      myLife: 20,
      oppHeroName: "Rhinar",
      myHeroName: "Briar",
      oppMarked: true,
      log: [],
      activeHeroName: "Briar",
      actionPoints: 1,
      myResources: 0,
      primaryAction: null,
      onPass: vi.fn(),
    });

    expect(html.match(/life-hero-marked/g)).toHaveLength(1);
    expect(html.match(/life-hero-brand/g)).toHaveLength(1);
    expect(html).toContain("Opponent life: 18, marked");
    expect(html).not.toContain("20, marked");
  });

  it("lights the awaited hero's portrait and recedes the other, from either seat", () => {
    const base = {
      dockRect: null,
      oppHeroCardId: "MON001",
      myHeroCardId: "WTR001",
      oppLife: 18,
      myLife: 20,
      oppHeroName: "Rhinar",
      myHeroName: "Briar",
      log: [],
      activeHeroName: "Briar",
      actionPoints: 1,
      myResources: 0,
      primaryAction: null,
      onPass: vi.fn(),
    } as const;

    const nobody = renderStatus(base);
    expect(nobody).not.toContain("life-priority-");

    const mine = renderStatus({ ...base, mySeat: 1, priorityHolderSeat: 1, priorityPulse: true });
    expect(mine).toMatch(/class="life life-me life-priority-holder life-priority-pulse"/);
    expect(mine).toMatch(/class="life life-opp life-priority-waiting"/);

    const theirs = renderStatus({ ...base, mySeat: 1, priorityHolderSeat: 0 });
    expect(theirs).toMatch(/class="life life-opp life-priority-holder"/);
    expect(theirs).toMatch(/class="life life-me life-priority-waiting"/);
    expect(theirs).not.toContain("life-priority-pulse");
  });

  it("renders the primary game HUD in Simplified Chinese", () => {
    const html = renderStatus({
      dockRect: null,
      oppHeroCardId: "MON001",
      myHeroCardId: "WTR001",
      oppLife: 20,
      myLife: 18,
      oppHeroName: "Rhinar",
      myHeroName: "Briar",
      log: [],
      activeHeroName: "Briar",
      actionPoints: 1,
      myResources: 0,
      primaryAction: "end-turn",
      onPass: vi.fn(),
    }, "zh-Hans");

    expect(html).toContain("对局状态与主要操作");
    expect(html).toContain("结束回合");
    expect(html).toContain("剩余 1 个行动点");
    expect(html).toContain("你有 0 点资源");
    expect(html).toContain("hud-resources-empty");
  });
});
