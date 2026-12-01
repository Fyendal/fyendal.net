import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createTestIntl, TestI18nProvider } from "../i18n/TestI18nProvider.js";
import { SquareCardPresentation } from "./Card.js";
import { decisionFloatDragKey } from "./DecisionFloat.js";
import { DecisionSheetMinimize } from "./decision/DecisionSheet.js";
import { BloodModeDecision } from "./decision/BloodModeDecision.js";
import { ActionTargetCards, RevealedChoiceCards, targetPlayPermissionNote } from "./decision/CardChoices.js";
import type { PendingDecisionModel } from "./decision/DecisionModels.js";
import { passHotkeyIntent } from "./passHotkey.js";
import {
  assignChoiceHotkeys,
  ChoiceHotkeysEnabled,
  rememberChoiceHotkeys,
} from "./decision/choiceHotkeys.js";
import {
  GuidanceSettingsPopover,
  PendingDecisionPanel,
} from "./decision/PendingDecisionPanel.js";
import {
  ActionConfirmation,
  ArsenalSkipConfirmation,
  boostOptionLabel,
  ChainCloseConfirmation,
  EndTurnConfirmation,
  orderedBoostOptions,
  OptDecisionInstructions,
} from "./decision/ActionConfirmations.js";
import {
  chooseWithoutFocus,
  DecisionPrompt,
  handCardPlayLabel,
} from "./decision/DecisionShared.js";
import {
  cardNameEnterAction,
  cardNameSuggestionParts,
  cardNameSuggestions,
  NameChoiceAutocomplete,
  registeredCardName,
} from "./decision/NameChoiceAutocomplete.js";
import { steppedNumberChoice } from "./decision/NumberChoiceInput.js";
import {
  confirmTriggerOrderOnSpace,
  moveTriggerOrder,
  TriggerOrderDecision,
} from "./decision/TriggerOrderDecision.js";
import {
  bloodModeAllocation,
  boundedCardChoiceModel,
  boundedHandCardChoiceOptions,
  cardChoiceLocationLabels,
  handCardChoiceOptions,
  heroTargetSide,
  numberChoice,
  optDecisionCards,
  boundedCardChoiceSelectable,
  toggleBoundedCardChoice,
} from "./decisionPresentation.js";

function renderLocalized(node: ReactNode) {
  return renderToStaticMarkup(<TestI18nProvider>{node}</TestI18nProvider>);
}

describe("opponent's announced play", () => {
  const model: PendingDecisionModel = {
    decision: {
      player: 1,
      kind: "choose-target",
      prompt: "",
      preStackSource: {
        card: { instanceId: 41, cardId: "ANNOUNCED", name: "Modal Action", owner: 1 },
        zone: "hand",
      },
    },
    isMine: false,
    canPass: false,
    defendPitchIds: new Set(),
    hand: [],
    defendSel: [],
    selectedPitchIds: [],
    onTogglePitch: () => undefined,
    resourcePaymentSelected: 0,
    resourcePaymentRequired: 0,
    confirmSkipArsenal: false,
    onRequestPass: () => undefined,
    onDisableGuidance: () => undefined,
    onConfirmSkipArsenal: () => undefined,
    onCancelSkipArsenal: () => undefined,
    onSend: () => undefined,
  };

  it("leaves the opponent's payment and mode choices to the tinted mat half", () => {
    const html = renderLocalized(<PendingDecisionPanel model={model} viewerSeat={0} />);
    expect(html).toBe("");
  });
});

describe("hero damage targets", () => {
  const model: PendingDecisionModel = {
    decision: {
      player: 0,
      kind: "choose-target",
      prompt: "Choose a target for 7 arcane damage",
      options: ["hero:0", "hero:1"],
      optionMessages: [
        { id: "card.sea.target.card", values: { card: { kind: "card", cardId: "SELF_HERO" } } },
        { id: "card.sea.target.card", values: { card: { kind: "card", cardId: "OPPONENT_HERO" } } },
      ],
      defaultOption: "hero:1",
    },
    isMine: true,
    canPass: false,
    defendPitchIds: new Set(),
    hand: [],
    defendSel: [],
    selectedPitchIds: [],
    onTogglePitch: () => undefined,
    resourcePaymentSelected: 0,
    resourcePaymentRequired: 0,
    confirmSkipArsenal: false,
    onRequestPass: () => undefined,
    onDisableGuidance: () => undefined,
    onConfirmSkipArsenal: () => undefined,
    onCancelSkipArsenal: () => undefined,
    onSend: () => undefined,
  };

  it("classifies relative and seat-encoded hero options from the viewer's side", () => {
    expect(heroTargetSide("opposing hero", 0)).toBe("opponent");
    expect(heroTargetSide("opponent", 1)).toBe("opponent");
    expect(heroTargetSide("your hero", 0)).toBe("self");
    expect(heroTargetSide("you", 1)).toBe("self");
    expect(heroTargetSide("hero:1", 0)).toBe("opponent");
    expect(heroTargetSide("hero:1", 1)).toBe("self");
    expect(heroTargetSide("ally:1:42", 0)).toBeNull();
  });

  it("leads with the opponent as the Space default and tags hero names by side", () => {
    const html = renderLocalized(<PendingDecisionPanel model={model} viewerSeat={0} />);
    expect(html.indexOf("OPPONENT_HERO")).toBeLessThan(html.indexOf("SELF_HERO"));
    expect(html).toMatch(/decision-choice-option decision-choice-opponent shortcut-button/);
    expect(html).toMatch(/decision-choice-option decision-choice-self"/);
    expect(html).toContain('aria-label="OPPONENT_HERO, Opponent"');
    expect(html).toContain('aria-label="SELF_HERO, You"');
  });
});

function bloodDecision(selected = 1, required = 2) {
  const weapons = [
    { instanceId: 41, cardId: "FIRST", owner: 0 },
    { instanceId: 42, cardId: "SECOND", owner: 0 },
  ];
  const modes = ["power", "go-again", "extra-attack"] as const;
  const options: string[] = [];
  const optionCards: Array<(typeof weapons)[number] | null> = [];
  for (const weapon of weapons) {
    for (const mode of modes) {
      const count = weapon.instanceId === 41 && mode === "power" ? selected : 0;
      for (const operation of ["decrement", "increment"] as const) {
        options.push(`blood-mode:${operation}:${mode}:${weapon.instanceId}:${count}:${selected}:${required}`);
        optionCards.push(weapon);
      }
    }
  }
  options.push(`blood-mode:confirm:${selected}:${required}`);
  optionCards.push(null);
  return {
    player: 0,
    kind: "choose-target" as const,
    prompt: `Assign ${required} Blood on Her Hands modes`,
    options,
    optionCards,
  };
}

describe("announcement choice focus", () => {
  it("releases focus after applying a choice so Space can confirm", () => {
    const calls: string[] = [];
    chooseWithoutFocus(
      { blur: () => calls.push("blur") },
      () => calls.push("choose"),
    );

    expect(calls).toEqual(["choose", "blur"]);
  });
});

describe("hand card use labels", () => {
  it("identifies Shelter from the Storm's normal play as a defense reaction", () => {
    expect(handCardPlayLabel(createTestIntl(), "HNT222")).toBe("Play as defense reaction");
  });
});

describe("card-name autocomplete", () => {
  it("deduplicates printings and ranks prefix matches before substring matches", () => {
    const exact = cardNameSuggestions("Become the Bottle");
    expect(exact.filter((name) => name === "Become the Bottle")).toEqual(["Become the Bottle"]);

    const tiger = cardNameSuggestions("tiger", 20);
    const prefixEnd = tiger.findIndex((name) => !name.toLowerCase().startsWith("tiger"));
    expect(prefixEnd).toBeGreaterThan(0);
    expect(tiger.slice(0, prefixEnd).every((name) => name.toLowerCase().startsWith("tiger")))
      .toBe(true);
    expect(tiger.slice(prefixEnd).some((name) => name === "Crouching Tiger")).toBe(true);
    expect(cardNameSuggestions("a")).toHaveLength(8);
  });

  it("renders an accessible list-autocomplete combobox", () => {
    const html = renderLocalized(createElement(NameChoiceAutocomplete, { onChoose() {} }));

    expect(html).toContain('role="combobox"');
    expect(html).toContain('aria-autocomplete="list"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("Start typing a card name");
  });

  it("gives choose-name decisions a wider responsive panel", () => {
    const model: PendingDecisionModel = {
      decision: { player: 0, kind: "choose-name", prompt: "Name a card" },
      isMine: true,
      canPass: false,
      defendPitchIds: new Set(),
      hand: [],
      defendSel: [],
      selectedPitchIds: [],
      onTogglePitch: () => undefined,
      resourcePaymentSelected: 0,
      resourcePaymentRequired: 0,
      confirmSkipArsenal: false,
      onRequestPass: () => undefined,
      onDisableGuidance: () => undefined,
      onConfirmSkipArsenal: () => undefined,
      onCancelSkipArsenal: () => undefined,
      onSend: () => undefined,
    };

    const html = renderLocalized(
      <PendingDecisionPanel model={model} viewerSeat={0} />,
    );

    expect(html).toContain(
      'class="decision decision-options decision-name-choice"',
    );
  });

  it("renders long consecutive number choices as a number input", () => {
    const options = Array.from({ length: 99 }, (_, index) => String(index + 1));
    const decision = { player: 0, kind: "choose-target", prompt: "Choose a number", options } as const;
    expect(numberChoice(decision)).toMatchObject({ minimum: 1, maximum: 99 });
    expect(numberChoice({ ...decision, options: options.slice(0, 6) })).toBeNull();

    const html = renderLocalized(
      <PendingDecisionPanel
        model={{
          decision,
          isMine: true,
          canPass: false,
          defendPitchIds: new Set(),
          hand: [],
          defendSel: [],
          selectedPitchIds: [],
          onTogglePitch: () => undefined,
          resourcePaymentSelected: 0,
          resourcePaymentRequired: 0,
          confirmSkipArsenal: false,
          onRequestPass: () => undefined,
          onDisableGuidance: () => undefined,
          onConfirmSkipArsenal: () => undefined,
          onCancelSkipArsenal: () => undefined,
          onSend: () => undefined,
        }}
        viewerSeat={0}
      />,
    );
    expect(html).toContain('class="number-dial"');
    expect(html).toContain('value="1"');
    expect(html).toContain("1–99");
    expect(html).toContain("Choose 1");
    expect(html).not.toContain(">42<");
  });

  it("routes declared-X options through the number input and keeps other options", () => {
    const choice = numberChoice({
      player: 0,
      kind: "choose-target",
      prompt: "Choose X",
      options: ["X = 0", "X = 2", "X = 5", "no"],
      defaultOption: "X = 2",
    });

    expect(choice).toMatchObject({ minimum: 0, maximum: 5, defaultValue: 2 });
    expect(choice?.optionByValue.get(5)).toBe("X = 5");
    expect(choice?.optionByValue.has(1)).toBe(false);
    expect(numberChoice({ player: 0, kind: "choose-target", prompt: "Choose X", options: ["X = 0", "X = 1", "X = 2", "X = 3", "X = 4"] })).toBeNull();
    expect(numberChoice({ player: 0, kind: "choose-target", prompt: "Choose X", options: ["X = 0"] })).toBeNull();
  });

  it("steps the number dial across gaps and stops at the ends", () => {
    const values = [0, 2, 3, 7];
    expect(steppedNumberChoice(values, 0, 1)).toBe(2);
    expect(steppedNumberChoice(values, 3, -1)).toBe(2);
    expect(steppedNumberChoice(values, 3, 10)).toBe(7);
    expect(steppedNumberChoice(values, 2, -10)).toBe(0);
  });

  it("accepts the highlighted suggestion on Enter without submitting it", () => {
    expect(cardNameEnterAction(true, ["Head Jab", "Hundred Winds"], 1)).toEqual({
      kind: "accept-suggestion",
      name: "Hundred Winds",
    });
    expect(cardNameEnterAction(false, ["Hundred Winds"], 0)).toEqual({ kind: "submit" });
  });

  it("does not pick a suggestion on Enter until one is highlighted", () => {
    expect(cardNameSuggestions("shadowrealm h")[0]).toBe("Shadowrealm Harrower");
    expect(cardNameEnterAction(true, cardNameSuggestions("shadowrealm h"), -1)).toEqual({ kind: "submit" });
  });

  it("only treats a complete registered name as submittable", () => {
    expect(registeredCardName("shadowrealm h")).toBeUndefined();
    expect(registeredCardName("  shadowrealm horror ")).toBe("Shadowrealm Horror");
  });

  it("splits a suggestion around the typed text", () => {
    expect(cardNameSuggestionParts("Shadowrealm Horror", " shadowrealm ")).toEqual(["", "Shadowrealm", " Horror"]);
    expect(cardNameSuggestionParts("Shadowrealm Horror", "horr")).toEqual(["Shadowrealm ", "Horr", "or"]);
    expect(cardNameSuggestionParts("Shadowrealm Horror", "")).toEqual(["", "", "Shadowrealm Horror"]);
  });
});

describe("decision float drag identity", () => {
  it("starts a newly selected action at the initial location", () => {
    const first = decisionFloatDragKey(null, { kind: "play-hand", instanceId: 41 }, false);
    const hidden = decisionFloatDragKey(null, { kind: "none" }, false);
    const second = decisionFloatDragKey(null, { kind: "play-hand", instanceId: 41 }, false);

    expect(first).not.toBe(hidden);
    expect(second).toBe(first);
  });

  it("keeps one action's identity through its internal ability selection", () => {
    expect(decisionFloatDragKey(null, {
      kind: "activate",
      sourceInstanceId: 12,
    }, false)).toBe(decisionFloatDragKey(null, {
      kind: "activate",
      sourceInstanceId: 12,
      abilityIndex: 1,
    }, false));
  });

  it("changes identity for a new authoritative prompt", () => {
    const first = decisionFloatDragKey({
      player: 0,
      kind: "choose-target",
      prompt: "Choose soul card 1 of 2",
      options: ["41", "42"],
    }, { kind: "none" }, false);
    const second = decisionFloatDragKey({
      player: 0,
      kind: "choose-target",
      prompt: "Choose soul card 2 of 2",
      options: ["42"],
    }, { kind: "none" }, false);

    expect(second).not.toBe(first);
  });

  it("keeps the Blood on Her Hands allocator in place while counts change", () => {
    expect(decisionFloatDragKey(
      bloodDecision(0, 2),
      { kind: "none" },
      false,
    )).toBe(decisionFloatDragKey(
      bloodDecision(1, 2),
      { kind: "none" },
      false,
    ));
  });
});

describe("priority guidance help", () => {
  function pendingModel(kind: "defense-reaction" | "optional-effect"): PendingDecisionModel {
    return {
      decision: { player: 0, kind, prompt: "Defense reaction window — play a reaction or pass" },
      isMine: true,
      canPass: true,
      defendPitchIds: new Set(),
      hand: [],
      defendSel: [],
      selectedPitchIds: [],
      onTogglePitch: () => undefined,
      resourcePaymentSelected: 0,
      resourcePaymentRequired: 0,
      confirmSkipArsenal: false,
      onRequestPass: () => undefined,
      onDisableGuidance: () => undefined,
      onConfirmSkipArsenal: () => undefined,
      onCancelSkipArsenal: () => undefined,
      onSend: () => undefined,
    };
  }

  it("explains how to disable future guidance from a reaction prompt", () => {
    const html = renderToStaticMarkup(createElement(
      TestI18nProvider,
      null,
      createElement(PendingDecisionPanel, {
        model: pendingModel("defense-reaction"),
        viewerSeat: 0,
      }),
    ));

    expect(html).toContain('class="decision-guidance-info"');
    expect(html).toContain('class="decision decision-options decision-priority-guidance"');
    expect(html).toMatch(
      /class="decision-prompt">Defense reaction window<br\/>Play a reaction or pass<button[^>]*class="decision-guidance-info"/,
    );
    expect(html).toContain("Uncheck Show guidance in Settings, or select Disable now.");
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('class="shortcut-button"');
    expect(html).not.toContain('aria-keyshortcuts="Space"');
    expect(html).not.toContain(">Pass<");

    const popover = renderToStaticMarkup(createElement(
      TestI18nProvider,
      null,
      createElement(GuidanceSettingsPopover, { onDisableGuidance: () => undefined }),
    ));
    expect(popover).toContain('class="decision-guidance-disable"');
    expect(popover).toContain("disable now");
  });

  it("does not add the guidance opt-out to required decisions", () => {
    const html = renderLocalized(createElement(PendingDecisionPanel, {
      model: pendingModel("optional-effect"),
      viewerSeat: 0,
    }));

    expect(html).not.toContain("decision-guidance-info");
  });

  it("shows a trigger's warning beside its yes/no prompt", () => {
    const model = pendingModel("optional-effect");
    model.decision = {
      player: 0,
      kind: "optional-effect",
      prompt: "Cadaver Handlers: Destroy 2 Silver to equip this",
      warningMessage: {
        id: "card.trigger.common.silver.equip.blocked",
        values: { card: { kind: "card", cardId: "MPA007" } },
      },
      options: ["yes", "no"],
      optionMessages: [{ id: "common.option.yes" }, { id: "common.option.no" }],
    };
    const html = renderLocalized(<PendingDecisionPanel model={model} viewerSeat={0} />);

    expect(html).toContain("can&#x27;t be equipped");
    expect(html).toContain('data-cardid="MPA007"');
  });

  it("renders semantic prompts and unchanged yes/no option ids in Chinese", () => {
    const model = pendingModel("optional-effect");
    model.decision = {
      player: 0,
      kind: "optional-effect",
      prompt: "Reverent Rerebrace: Crank?",
      promptMessage: {
        id: "engine.decision.crank",
        values: { card: { kind: "card", cardId: "AHA005" } },
      },
      options: ["yes", "no"],
      optionMessages: [{ id: "common.option.yes" }, { id: "common.option.no" }],
      defaultOption: "yes",
    };
    const html = renderToStaticMarkup(
      <TestI18nProvider locale="zh-Hans">
        <PendingDecisionPanel model={model} viewerSeat={0} />
      </TestI18nProvider>,
    );

    expect(html).toContain('data-cardid="AHA005"');
    expect(html).toContain("Crank——移除一个 steam 指示物");
    expect(html).toContain(">是");
    expect(html).toContain(">否<");
    expect(html).toContain('title="是（空格键）"');
    expect(model.decision.options).toEqual(["yes", "no"]);
  });

  it("presents text-only effect choices in the shared choice modal", () => {
    const model = pendingModel("optional-effect");
    model.decision = {
      player: 0,
      kind: "optional-effect",
      prompt: "Forsaken Strike: choose effect 1 of 2",
      options: ["gate", "power", "go again"],
    };
    const html = renderLocalized(createElement(PendingDecisionPanel, { model, viewerSeat: 0 }));

    expect(html).toContain('class="decision decision-options decision-choice decision-sheet"');
    expect(html.match(/class="decision-choice-option"/g)).toHaveLength(3);
    expect(html).toContain(">Pass</span>");
    expect(html).not.toContain('class="decision-buttons"');
  });

  it("lists modes already chosen in a multi-mode choice as inert rows", () => {
    const model = pendingModel("optional-effect");
    model.canPass = false;
    model.decision = {
      player: 0,
      kind: "choose-target",
      prompt: "Forsaken Strike: choose effect 2 of 3",
      options: ["Give Forsaken Strike +2 power", "Give Forsaken Strike go again"],
      chosenOptions: ["Create a Gate to i'Arathael"],
    };
    const html = renderLocalized(createElement(PendingDecisionPanel, { model, viewerSeat: 0 }));

    expect(html).toContain('class="decision-choice-option decision-choice-chosen"');
    expect(html).toContain("Create a Gate to i&#x27;Arathael");
    expect(html).toContain(">Chosen<");
    expect(html.match(/<button[^>]*class="decision-choice-option"/g)).toHaveLength(2);
  });

  it("shows option letters only when Option hotkeys is enabled", () => {
    const model = pendingModel("optional-effect");
    model.canPass = false;
    model.decision = { player: 0, kind: "choose-target", prompt: "Pick", options: ["first", "second"] };
    const off = renderLocalized(<PendingDecisionPanel model={model} viewerSeat={0} />);
    const on = renderLocalized(
      <ChoiceHotkeysEnabled.Provider value>
        <PendingDecisionPanel model={model} viewerSeat={0} />
      </ChoiceHotkeysEnabled.Provider>,
    );

    expect(off).not.toContain("choice-hotkey");
    expect(off).not.toMatch(/aria-keyshortcuts="[QW]"/);
    expect(on.match(/class="choice-hotkey"/g)).toHaveLength(2);
    expect(on).toContain('aria-keyshortcuts="W"');
  });

  it("keeps every mode's row and letter in place after an out-of-order pick", () => {
    const model = pendingModel("optional-effect");
    model.canPass = false;
    const modes = ["mode-alpha", "mode-bravo", "mode-charlie"];
    const render = (decision: NonNullable<PendingDecisionModel["decision"]>) => {
      model.decision = decision;
      const html = renderLocalized(
        <ChoiceHotkeysEnabled.Provider value>
          <PendingDecisionPanel model={model} viewerSeat={0} />
        </ChoiceHotkeysEnabled.Provider>,
      );
      const row = /(✓<\/span>|aria-hidden="true">([A-Z])<\/kbd>)<span class="decision-choice-label">([^<]+)/g;
      return [...html.matchAll(row)]
        .map((match) => `${match[2] ?? "✓"} ${match[3]}`);
    };

    expect(render({ player: 0, kind: "choose-target", prompt: "Pick", options: modes }))
      .toEqual(["Q mode-alpha", "W mode-bravo", "E mode-charlie"]);
    // Static rendering runs no effects; record the first prompt as the list would.
    rememberChoiceHotkeys(assignChoiceHotkeys(modes, [], []));
    expect(render({
      player: 0,
      kind: "choose-target",
      prompt: "Pick",
      options: ["mode-alpha", "mode-bravo"],
      chosenOptions: ["mode-charlie"],
    })).toEqual(["Q mode-alpha", "W mode-bravo", "✓ mode-charlie"]);
    expect(render({
      player: 0,
      kind: "choose-target",
      prompt: "Pick",
      options: ["mode-bravo"],
      chosenOptions: ["mode-charlie", "mode-alpha"],
    })).toEqual(["✓ mode-alpha", "W mode-bravo", "✓ mode-charlie"]);
  });

  it("localizes the end-phase arsenal prompt while preserving the rules term", () => {
    const model = pendingModel("optional-effect");
    model.decision = {
      player: 0,
      kind: "arsenal",
      prompt: "You may put a card from your hand into your arsenal, or pass",
      options: ["41"],
    };
    const html = renderToStaticMarkup(
      <TestI18nProvider locale="zh-Hans">
        <PendingDecisionPanel model={model} viewerSeat={0} />
      </TestI18nProvider>,
    );

    expect(html).toContain("你可以将一张手牌放入 arsenal，或选择让过");
    expect(html).not.toContain("You may put a card from your hand");
  });

  it.each([
    [
      "priority-window",
      {
        id: "engine.decision.priority.card",
        values: { card: { kind: "card" as const, cardId: "ATK4" } },
      },
      "位于堆叠上<br/>你可以打出瞬间牌或让过",
    ],
    [
      "attack-reaction",
      { id: "engine.decision.reaction.attack" },
      "攻击反应窗口<br/>你可以打出反应牌或让过",
    ],
    [
      "defense-reaction",
      { id: "engine.decision.reaction.defense" },
      "防御反应窗口<br/>你可以打出反应牌或让过",
    ],
  ] as const)("localizes the generic %s prompt in Chinese", (kind, promptMessage, expected) => {
    const model = pendingModel("optional-effect");
    model.decision = {
      player: 0,
      kind,
      prompt: "legacy English fallback",
      promptMessage,
    };
    const html = renderToStaticMarkup(
      <TestI18nProvider locale="zh-Hans">
        <PendingDecisionPanel model={model} viewerSeat={0} />
      </TestI18nProvider>,
    );

      expect(html).toContain(expected);
      expect(html).not.toContain("legacy English fallback");
      expect(html).not.toContain("——");
      if (kind === "priority-window") expect(html).toContain("</span> 位于堆叠上");
    });

  it("localizes generic defend and trigger-order prompts in Chinese", () => {
    const defend = pendingModel("optional-effect");
    defend.decision = {
      player: 0,
      kind: "defend",
      prompt: "Defend against Test Attack (4 attack)",
      promptMessage: {
        id: "engine.decision.defend",
        values: { card: { kind: "card", cardId: "ATK4" }, attack: 4 },
      },
    };
    defend.defendPitchIds = new Set([41]);
    const defendHtml = renderToStaticMarkup(
      <TestI18nProvider locale="zh-Hans">
        <PendingDecisionPanel model={defend} viewerSeat={0} />
      </TestI18nProvider>,
    );
    expect(defendHtml).toContain("攻击力 4");
    expect(defendHtml).not.toContain("Defend against");

    const triggerOrder = pendingModel("optional-effect");
    triggerOrder.decision = {
      player: 0,
      kind: "order-triggers",
      prompt: "Order your triggered abilities",
      promptMessage: { id: "engine.decision.triggers.order" },
      options: ["41:0", "42:0"],
      optionLabels: ["Add an energy counter", "Remove a steam counter or destroy this"],
      optionMessages: [
        { id: "card.trigger.energycounter.add" },
        { id: "card.trigger.common.steam.maintain" },
      ],
      optionCounts: [null, null],
      optionCards: [null, null],
    };
    const orderHtml = renderToStaticMarkup(
      <TestI18nProvider locale="zh-Hans">
        <PendingDecisionPanel model={triggerOrder} viewerSeat={0} />
      </TestI18nProvider>,
    );
    expect(orderHtml).toContain("排列你的触发能力");
    expect(orderHtml).toContain("增加一个能量指示物");
    expect(orderHtml).toContain("移除一个 steam 指示物，或摧毁此牌");
    expect(orderHtml).not.toContain("Order your triggered abilities");
    expect(orderHtml).not.toContain("Add an energy counter");
    expect(orderHtml).not.toContain("Remove a steam counter or destroy this");
    expect(orderHtml).toContain("decision-trigger-order");
    expect(orderHtml).toContain("确认顺序");
  });

  it("localizes common literal option ids without changing their submitted values", () => {
    const model = pendingModel("optional-effect");
    model.decision = {
      player: 0,
      kind: "optional-effect",
      prompt: "legacy prompt",
      options: ["yes", "no", "pass", "decline", "reroll", "keep", "pay 2", "custom-option"],
    };
    const html = renderToStaticMarkup(
      <TestI18nProvider locale="zh-Hans">
        <PendingDecisionPanel model={model} viewerSeat={0} />
      </TestI18nProvider>,
    );

    expect(html).toContain(">是<");
    expect(html).toContain(">否<");
    expect(html).toContain(">让过<");
    expect(html).toContain(">拒绝<");
    expect(html).toContain(">重新掷骰<");
    expect(html).toContain(">保留结果<");
    expect(html).toContain(">支付 2 点资源<");
    expect(html).toContain(">custom-option<");
    expect(model.decision.options).toEqual([
      "yes", "no", "pass", "decline", "reroll", "keep", "pay 2", "custom-option",
    ]);
  });

  it("renders a card-authored semantic prompt and option in Chinese", () => {
    const model = pendingModel("optional-effect");
    model.decision = {
      player: 0,
      kind: "choose-target",
      prompt: "Choose a target for 7 arcane damage",
      promptMessage: {
        id: "card.common.arcane.damage.target",
        values: { amount: 7 },
      },
      options: ["hero:1"],
      optionMessages: [{
        id: "card.sea.target.card",
        values: { card: { kind: "card", cardId: "AHA005" } },
      }],
    };
    const html = renderToStaticMarkup(
      <TestI18nProvider locale="zh-Hans">
        <PendingDecisionPanel model={model} viewerSeat={0} />
      </TestI18nProvider>,
    );

    expect(html).toContain("选择一个目标，造成 7 点奥术伤害");
    expect(html).toContain("Reverent Rerebrace");
    expect(html).not.toContain("Choose a target for");
    expect(model.decision.options).toEqual(["hero:1"]);
  });

  it("renders localized power symbols as icons in decision options", () => {
    const model = pendingModel("optional-effect");
    model.decision = {
      player: 0,
      kind: "choose-target",
      prompt: "Choose a bonus",
      options: ["power"],
      optionMessages: [{ id: "card.common.option.power.one" }],
    };

    const html = renderLocalized(
      <PendingDecisionPanel model={model} viewerSeat={0} />,
    );

    expect(html).toContain('aria-label="+1 Power"');
    expect(html).toContain('src="/icons/attack.png"');
    expect(html).not.toContain("{p}");
  });
});

describe("scripted card-choice presentation", () => {
  it("keeps reveal and discard as distinct choices for the same hand card", () => {
    const blitz = { instanceId: 41, cardId: "SBL013", owner: 0 };
    expect(handCardChoiceOptions({
      player: 0,
      kind: "choose-target",
      prompt: "Reveal or discard",
      options: ["reveal:41", "discard:41"],
      optionCards: [blitz, blitz],
    }, [blitz])).toBeNull();

    const model: PendingDecisionModel = {
      decision: {
        player: 0,
        kind: "choose-target",
        prompt: "Reveal or discard",
        options: ["reveal:41", "discard:41"],
        optionCards: [blitz, null],
        optionMessages: [
          { id: "card.ska.strongest.survive.reveal" },
          { id: "card.ska.strongest.survive.discard", values: { card: { kind: "card", cardId: blitz.cardId } } },
        ],
      },
      isMine: true,
      canPass: false,
      defendPitchIds: new Set(),
      hand: [blitz],
      defendSel: [],
      selectedPitchIds: [],
      onTogglePitch: () => undefined,
      resourcePaymentSelected: 0,
      resourcePaymentRequired: 0,
      confirmSkipArsenal: false,
      onRequestPass: () => undefined,
      onDisableGuidance: () => undefined,
      onConfirmSkipArsenal: () => undefined,
      onCancelSkipArsenal: () => undefined,
      onSend: () => undefined,
    };
    const html = renderLocalized(<PendingDecisionPanel model={model} viewerSeat={0} />);

    expect(html).toContain('aria-hidden="true">Reveal</span>');
    expect(html).toContain('aria-label="Discard Duty Bound Blitz"');

    const duplicateCardsHtml = renderLocalized(
      <PendingDecisionPanel
        model={{
          ...model,
          decision: { ...model.decision!, optionCards: [blitz, blitz] },
        }}
        viewerSeat={0}
      />,
    );
    expect(duplicateCardsHtml).toContain('aria-hidden="true">Reveal</span>');
    expect(duplicateCardsHtml).toContain('aria-hidden="true">Discard Duty Bound Blitz</span>');
  });

  const LOCATION_TEXT = {
    yourHero: "Your Hero",
    opponentHero: "Opponent's Hero",
    leftWeapon: "Left weapon",
    rightWeapon: "Right weapon",
    yourArsenal: "Your Arsenal",
  };

  it("labels hero choices relative to the deciding player", () => {
    expect(cardChoiceLocationLabels(11, 22, [], [], LOCATION_TEXT)).toEqual(new Map([
      [11, "Your Hero"],
      [22, "Opponent's Hero"],
    ]));
  });

  it("labels arsenal choices so a duplicate in hand stays distinguishable", () => {
    expect(cardChoiceLocationLabels(11, 22, [], [33], LOCATION_TEXT).get(33)).toBe("Your Arsenal");
  });

  it("labels matching weapon choices by their table position", () => {
    const first = { instanceId: 41, cardId: "TST-DAGGER", owner: 0 };
    const second = { instanceId: 42, cardId: "TST-DAGGER", owner: 0 };
    const model: PendingDecisionModel = {
      decision: {
        player: 0,
        kind: "choose-target",
        prompt: "Choose a dagger",
        options: ["41", "42"],
        optionCards: [first, second],
      },
      isMine: true,
      optionCardLabels: new Map([
        [41, "Left weapon"],
        [42, "Right weapon"],
      ]),
      canPass: false,
      defendPitchIds: new Set(),
      hand: [],
      defendSel: [],
      selectedPitchIds: [],
      onTogglePitch: () => undefined,
      resourcePaymentSelected: 0,
      resourcePaymentRequired: 0,
      confirmSkipArsenal: false,
      onRequestPass: () => undefined,
      onDisableGuidance: () => undefined,
      onConfirmSkipArsenal: () => undefined,
      onCancelSkipArsenal: () => undefined,
      onSend: () => undefined,
    };

    const html = renderLocalized(
      <PendingDecisionPanel model={model} viewerSeat={0} />,
    );

    expect(html).toContain('aria-label="TST-DAGGER — Left weapon"');
    expect(html).toContain('aria-label="TST-DAGGER — Right weapon"');
    expect(html).toContain('aria-hidden="true">Left weapon</span>');
    expect(html).toContain('aria-hidden="true">Right weapon</span>');
  });

  it("opens card choices as a sheet that the float can hide", () => {
    const card = { instanceId: 41, cardId: "TST-DAGGER", owner: 0 };
    const model: PendingDecisionModel = {
      decision: {
        player: 0,
        kind: "choose-target",
        prompt: "Choose a dagger",
        options: ["no", "41"],
        optionCards: [null, card],
      },
      isMine: true,
      canPass: false,
      defendPitchIds: new Set(),
      hand: [],
      defendSel: [],
      selectedPitchIds: [],
      onTogglePitch: () => undefined,
      resourcePaymentSelected: 0,
      resourcePaymentRequired: 0,
      confirmSkipArsenal: false,
      onRequestPass: () => undefined,
      onDisableGuidance: () => undefined,
      onConfirmSkipArsenal: () => undefined,
      onCancelSkipArsenal: () => undefined,
      onSend: () => undefined,
    };

    const html = renderLocalized(
      <DecisionSheetMinimize.Provider value={() => undefined}>
        <PendingDecisionPanel model={model} viewerSeat={0} />
      </DecisionSheetMinimize.Provider>,
    );
    expect(html).toContain("decision-sheet");
    expect(html).toContain('aria-label="Hide choice"');

    const handPick = renderLocalized(
      <DecisionSheetMinimize.Provider value={() => undefined}>
        <PendingDecisionPanel
          model={{ ...model, decision: { ...model.decision!, options: ["pass", "41"] }, hand: [card] }}
          viewerSeat={0}
        />
      </DecisionSheetMinimize.Provider>,
    );
    expect(handPick).not.toContain("decision-sheet");
  });

  it("offers don't-ask-again for a trigger target, naming its source", () => {
    const mine = { instanceId: 11, cardId: "TST-HERO-A", owner: 0 };
    const theirs = { instanceId: 22, cardId: "TST-HERO-B", owner: 1 };
    const render = (triggerTarget: boolean, on = false) => renderLocalized(
      <PendingDecisionPanel
        viewerSeat={0}
        model={{
          decision: {
            player: 0,
            kind: "choose-target",
            prompt: "Deal 1 arcane damage to any target",
            options: ["11", "22"],
            optionCards: [mine, theirs],
            defaultOption: "22",
            ...(triggerTarget ? { triggerTarget: { sourceInstanceId: 5, sourceCardId: "TST-ARC" } } : {}),
          },
          isMine: true,
          canPass: false,
          defendPitchIds: new Set(),
          hand: [],
          defendSel: [],
          selectedPitchIds: [],
          onTogglePitch: () => undefined,
          resourcePaymentSelected: 0,
          resourcePaymentRequired: 0,
          confirmSkipArsenal: false,
          onRequestPass: () => undefined,
          onDisableGuidance: () => undefined,
          rememberTarget: { on, onChange: () => undefined },
          onConfirmSkipArsenal: () => undefined,
          onCancelSkipArsenal: () => undefined,
          onSend: () => undefined,
        }}
      />,
    );
    const html = render(true);
    expect(html).toContain("ask again for");
    expect(html).toContain('data-cardid="TST-ARC"');
    expect(html).toContain('role="switch"');
    expect(html).not.toContain("checked");
    expect(render(true, true)).toContain("checked");
    expect(render(false)).not.toContain("ask again for");
  });

  it("marks the scripted Space default among card choices", () => {
    const mine = { instanceId: 11, cardId: "TST-HERO-A", owner: 0 };
    const theirs = { instanceId: 22, cardId: "TST-HERO-B", owner: 1 };
    const model: PendingDecisionModel = {
      decision: {
        player: 0,
        kind: "choose-target",
        prompt: "Target which hero?",
        options: ["11", "22"],
        optionCards: [mine, theirs],
        defaultOption: "11",
      },
      isMine: true,
      optionCardLabels: new Map([
        [11, "Your Hero"],
        [22, "Opponent's Hero"],
      ]),
      canPass: false,
      defendPitchIds: new Set(),
      hand: [],
      defendSel: [],
      selectedPitchIds: [],
      onTogglePitch: () => undefined,
      resourcePaymentSelected: 0,
      resourcePaymentRequired: 0,
      confirmSkipArsenal: false,
      onRequestPass: () => undefined,
      onDisableGuidance: () => undefined,
      onConfirmSkipArsenal: () => undefined,
      onCancelSkipArsenal: () => undefined,
      onSend: () => undefined,
    };

    const html = renderLocalized(
      <PendingDecisionPanel model={model} viewerSeat={0} />,
    );

    expect(html).toContain('title="Your Hero (Space)" aria-keyshortcuts="Space"');
    expect(html).toContain('Your Hero<kbd class="shortcut-key"></kbd></span>');
    expect(html.match(/shortcut-key/g)).toHaveLength(1);
    expect(passHotkeyIntent(
      [{ kind: "choose", optionId: "22" }, { kind: "choose", optionId: "11" }],
      model.decision,
      [],
    )).toEqual({ kind: "choose", optionId: "11" });
  });

  it("offers another player's face-down card as a captioned card back", () => {
    const own = { instanceId: 41, cardId: "SBL013", owner: 0 };
    const hidden = { instanceId: -2, cardId: "", owner: 1, faceDown: true, hidden: true };
    const model: PendingDecisionModel = {
      decision: {
        player: 0,
        kind: "choose-target",
        prompt: "Turn a face-down arsenal card face up",
        options: ["0:0", "1:0"],
        optionCards: [own, hidden],
        optionMessages: [
          { id: "card.evo.emboldened.option.arsenal.own" },
          { id: "card.evo.emboldened.option.arsenal", values: { player: { kind: "player", seat: 1 } } },
        ],
      },
      isMine: true,
      playerName: (seat) => (seat === 1 ? "Rhinar" : "Dorinthea"),
      canPass: false,
      defendPitchIds: new Set(),
      hand: [],
      defendSel: [],
      selectedPitchIds: [],
      onTogglePitch: () => undefined,
      resourcePaymentSelected: 0,
      resourcePaymentRequired: 0,
      confirmSkipArsenal: false,
      onRequestPass: () => undefined,
      onDisableGuidance: () => undefined,
      onConfirmSkipArsenal: () => undefined,
      onCancelSkipArsenal: () => undefined,
      onSend: () => undefined,
    };

    const html = renderLocalized(<PendingDecisionPanel model={model} viewerSeat={0} />);

    expect(html).toContain('aria-label="Duty Bound Blitz — Your arsenal"');
    expect(html).toMatch(/class="[^"]*\bcard-back\b[^"]*\bcard-opponent card-highlight"/);
    expect(html).toContain('aria-label="Rhinar&#x27;s arsenal"');
    expect(html).toContain('decision-card-caption-opponent" aria-hidden="true">Rhinar&#x27;s arsenal</span>');
    expect(html).not.toContain("c-backlabel");
    expect(html).not.toContain("decision-choice-list");
  });

  it("keeps bounded card choices out of the immediate single-card path", () => {
    const first = { instanceId: 41, cardId: "TEST-A", owner: 0 };
    const second = { instanceId: 42, cardId: "TEST-B", owner: 0 };
    const decision = {
      player: 0,
      kind: "choose-target" as const,
      prompt: "Choose any number of action cards",
      options: ["41", "42"],
      optionCards: [first, second],
      minimumSelections: 0,
      maximumSelections: 2,
    };

    expect(handCardChoiceOptions(decision, [first, second])).toBeNull();
    expect(boundedCardChoiceModel(decision)).toEqual({
      choices: [
        { optionId: "41", card: first },
        { optionId: "42", card: second },
      ],
      minimumSelections: 0,
      maximumSelections: 2,
      distinctCardNames: false,
    });
    expect([...boundedHandCardChoiceOptions(decision, [first, second])!]).toEqual([
      [41, "41"],
      [42, "42"],
    ]);
    expect(toggleBoundedCardChoice([], "41", 2)).toEqual(["41"]);
    expect(toggleBoundedCardChoice(["41"], "42", 2)).toEqual(["41", "42"]);
    expect(toggleBoundedCardChoice(["41", "42"], "43", 2)).toEqual(["41", "42"]);
    expect(toggleBoundedCardChoice(["41", "42"], "41", 2)).toEqual(["42"]);
  });

  it("blocks a bounded choice from selecting two cards that share a name", () => {
    const choice = boundedCardChoiceModel({
      player: 0,
      kind: "choose-target",
      prompt: "Choose up to 3 arrows with different names",
      options: ["41", "42", "43"],
      optionCards: [
        { instanceId: 41, cardId: "OUT-RED", owner: 0, name: "Infecting Shot" },
        { instanceId: 42, cardId: "OUT-YELLOW", owner: 0, name: "Infecting Shot" },
        { instanceId: 43, cardId: "OUT-FALCON", owner: 0, name: "Falcon Wing" },
      ],
      minimumSelections: 0,
      maximumSelections: 3,
      distinctCardNames: true,
    })!;

    expect(boundedCardChoiceSelectable(choice, ["41"], "42")).toBe(false);
    expect(boundedCardChoiceSelectable(choice, ["41"], "43")).toBe(true);
    expect(boundedCardChoiceSelectable(choice, ["41"], "41")).toBe(true);
    expect(boundedCardChoiceSelectable(choice, [], "42")).toBe(true);
  });

  it("keeps a bounded hand choice out of the float and renders one confirmation", () => {
    const model: PendingDecisionModel = {
      decision: {
        player: 0,
        kind: "choose-target",
        prompt: "Base of the Mountain: choose any number of action cards",
        options: ["41", "42"],
        optionCards: [
          { instanceId: 41, cardId: "TEST-A", owner: 0 },
          { instanceId: 42, cardId: "TEST-B", owner: 0 },
        ],
        minimumSelections: 0,
        maximumSelections: 2,
      },
      isMine: true,
      canPass: false,
      defendPitchIds: new Set(),
      hand: [],
      defendSel: [],
      selectedPitchIds: [],
      onTogglePitch: () => undefined,
      resourcePaymentSelected: 0,
      resourcePaymentRequired: 0,
      confirmSkipArsenal: false,
      onRequestPass: () => undefined,
      onDisableGuidance: () => undefined,
      onConfirmSkipArsenal: () => undefined,
      onCancelSkipArsenal: () => undefined,
      boundedChoiceSelectedOptionIds: [],
      onConfirmBoundedChoice: () => undefined,
      onSend: () => undefined,
    };

    const html = renderLocalized(
      <PendingDecisionPanel model={model} viewerSeat={0} />,
    );

    expect(html).not.toContain('data-cardid="TEST-A"');
    expect(html).not.toContain('data-cardid="TEST-B"');
    expect(html).toMatch(/>Done<kbd class="shortcut-key"[^>]*><\/kbd><\/button>/);
  });

  it("replaces a guidance dash with a line break", () => {
    const html = renderToStaticMarkup(createElement(DecisionPrompt, {
      prompt: "Command and Conquer triggers: On hit — play an instant or pass",
      breakOnDash: true,
    }));

    expect(html).toContain("Command and Conquer triggers: On hit<br/>Play an instant or pass");
    expect(html).not.toContain(" — ");
  });

  it("makes a leading card name in the prompt hover-inspectable", () => {
    const html = renderToStaticMarkup(createElement(DecisionPrompt, {
      prompt: "Reverent Rerebrace: pay 1 and destroy this?",
    }));

    expect(html).toContain('class="card-ref"');
    expect(html).toContain('data-cardid="AHA005"');
    expect(html).toContain("Reverent Rerebrace");
    expect(html).toContain(": pay 1 and destroy this?");
  });

  it("leaves prompts without a recognized card-name prefix as plain text", () => {
    const html = renderToStaticMarkup(createElement(DecisionPrompt, {
      prompt: "Choose a sword to sharpen",
    }));

    expect(html).not.toContain("data-cardid");
    expect(html).toContain("Choose a sword to sharpen");
  });

  it("renders an unpreventable-damage warning in the warning style", () => {
    const html = renderToStaticMarkup(createElement(DecisionPrompt, {
      prompt: "Warning: this damage cannot be prevented.",
    }));

    expect(html).toContain('class="decision-prompt decision-prompt-warning"');
    expect(html).toContain("Warning: this damage cannot be prevented.");
  });

  it("keeps a card choice with a decline option in the popup", () => {
    const card = { instanceId: 42, cardId: "TEST-CARD", owner: 0 };
    expect(handCardChoiceOptions({
      player: 0,
      kind: "choose-target",
      prompt: "Reveal an Earth card?",
      options: ["no", "42"],
      optionCards: [null, card],
    }, [card])).toBeNull();
  });

  it("picks hand cards in place when the only other option is pass", () => {
    const arrow = { instanceId: 42, cardId: "TEST-ARROW", owner: 0 };
    const other = { instanceId: 43, cardId: "TEST-OTHER", owner: 0 };
    const decision = {
      player: 0,
      kind: "choose-target" as const,
      prompt: "Put an arrow from your hand face up into arsenal?",
      options: ["pass", "42"],
      optionCards: [null, arrow],
    };
    expect([...handCardChoiceOptions(decision, [arrow, other])!]).toEqual([[42, "42"]]);
    expect(handCardChoiceOptions({
      ...decision,
      options: ["pass"],
      optionCards: [null],
    }, [arrow])).toBeNull();
  });

  it("briefly explains ordering when Opt shows multiple cards", () => {
    const html = renderLocalized(createElement(OptDecisionInstructions, { cardCount: 3 }));

    expect(html).toContain("Last Top is topmost; last Bottom is bottommost.");
    expect(html).not.toContain("Choose cards in order");
  });

  it("omits ordering instructions when Opt shows one card", () => {
    const html = renderLocalized(createElement(OptDecisionInstructions, { cardCount: 1 }));

    expect(html).toBe("");
  });

  it("keeps Opt cards in the decision when a pass option is offered", () => {
    const first = { instanceId: 51, cardId: "TEST-A", owner: 0 };
    const second = { instanceId: 52, cardId: "TEST-B", owner: 0 };
    expect(optDecisionCards({
      player: 0,
      kind: "choose-target",
      prompt: "Whisper of the Oracle: Opt 2",
      options: ["top:51", "bottom:51", "top:52", "bottom:52", "pass"],
      optionCards: [first, first, second, second, null],
    })).toEqual([
      { id: "51", card: first },
      { id: "52", card: second },
    ]);
  });
});

describe("Blood on Her Hands mode allocation", () => {
  it("groups authoritative adjustment options into three controls per weapon", () => {
    const allocation = bloodModeAllocation(bloodDecision());

    expect(allocation).not.toBeNull();
    expect(allocation?.weapons).toHaveLength(2);
    expect(allocation?.weapons[0]?.controls.map((control) => [control.mode, control.count])).toEqual([
      ["power", 1],
      ["go-again", 0],
      ["extra-attack", 0],
    ]);
    expect(allocation?.confirmOption).toBe("blood-mode:confirm:1:2");
  });

  it("renders both weapon cards with minus, count, plus controls and confirmation", () => {
    const allocation = bloodModeAllocation(bloodDecision())!;
    const html = renderLocalized(createElement(BloodModeDecision, {
      allocation,
      viewerSeat: 0,
      onChoose: () => undefined,
    }));

    expect(html.match(/card-hand/g)).toHaveLength(2);
    expect(html).toContain("Attacks get +1 power");
    expect(html).toContain("Attacks get go again");
    expect(html).toContain("May attack twice");
    expect(html).toContain("1/2");
    expect(html).toContain("Each mode may be selected up to twice across all weapons");
    expect(html).toContain("Decrease Attacks get +1 power for FIRST");
    expect(html).toContain("Increase Attacks get +1 power for FIRST");
    expect(html).toContain("Confirm modes");
    expect(html).toMatch(/Confirm modes<\/button>/);
  });
});

describe("boost announcement labels", () => {
  it("uses a simple Boost label when the attack can only boost once", () => {
    const intl = createTestIntl();
    expect([0, 1].map((count) => boostOptionLabel(intl, count, false))).toEqual([
      "Don't boost",
      "Boost",
    ]);
  });

  it("keeps numbered labels when the attack can boost more than once", () => {
    const intl = createTestIntl();
    expect([0, 1, 2].map((count) => boostOptionLabel(intl, count, true))).toEqual([
      "Don't boost",
      "Boost once",
      "Boost 2 times",
    ]);
  });

  it("orders affirmative Boost choices before Don't boost", () => {
    expect(orderedBoostOptions([0, 1])).toEqual([1, 0]);
    expect(orderedBoostOptions([0, 1, 2])).toEqual([1, 2, 0]);
  });
});

describe("combat-chain close confirmation", () => {
  it("explains the implicit close and offers play or cancel", () => {
    const html = renderLocalized(createElement(ChainCloseConfirmation, {
      cardId: "TEST-CARD",
      onConfirm: () => undefined,
      onCancel: () => undefined,
    }));

    expect(html).toContain("Close the combat chain?");
    expect(html).toContain("Close chain and play");
    expect(html).toContain("Close chain and play (Space)");
    expect(html).toContain('aria-keyshortcuts="Space"');
    expect(html).toContain("Cancel");
  });
});

describe("action confirmation", () => {
  it("offers an explicit commit or cancel after staging a play", () => {
    const html = renderLocalized(createElement(ActionConfirmation, {
      cardId: "TEST-CARD",
      activation: false,
      onConfirm: () => undefined,
      onCancel: () => undefined,
    }));

    expect(html).toContain("Play");
    expect(html).toContain("Play (Space)");
    expect(html).toContain('aria-keyshortcuts="Space"');
    expect(html).toContain("Cancel");
    expect(html).not.toContain("graveyard");
  });

  it("warns when the played equipment will go to the graveyard", () => {
    const html = renderLocalized(createElement(ActionConfirmation, {
      cardId: "TEST-CARD",
      activation: false,
      equipBlockedBy: "MST228",
      onConfirm: () => undefined,
      onCancel: () => undefined,
    }));

    expect(html).toContain("can&#x27;t be equipped");
    expect(html).toContain("graveyard");
    expect(html).toContain("Evo Recall");
  });

  it("warns when an Evo has no base to transform", () => {
    const html = renderLocalized(createElement(ActionConfirmation, {
      cardId: "TEST-CARD",
      activation: false,
      equipBlockedBy: null,
      onConfirm: () => undefined,
      onCancel: () => undefined,
    }));

    expect(html).toContain("no base equipment");
    expect(html).toContain("graveyard");
  });
});

describe("arsenal skip confirmation", () => {
  it("warns before ending the turn without an arsenal card", () => {
    const html = renderLocalized(createElement(ArsenalSkipConfirmation, {
      onConfirm: () => undefined,
      onCancel: () => undefined,
    }));

    expect(html).toContain("Skip arsenal?");
    expect(html).toContain("Skip arsenal");
    expect(html).toContain("Cancel");
  });
});

describe("end-turn confirmation", () => {
  it("offers Space to end the turn anyway", () => {
    const html = renderLocalized(createElement(EndTurnConfirmation, {
      onConfirm: () => undefined,
      onCancel: () => undefined,
    }));

    expect(html).toContain("End turn anyway");
    expect(html).toContain('aria-keyshortcuts="Space"');
  });
});

describe("attack target choices", () => {
  it("renders targets as board-state cards with status and selection", () => {
    const html = renderLocalized(createElement(ActionTargetCards, {
      choices: [{
        id: 42,
        label: "Test Ally",
        card: {
          instanceId: 42,
          cardId: "TEST-CARD",
          owner: 1,
          tapped: true,
          life: 3,
          counters: { steam: 2 },
        },
      }],
      viewerSeat: 0,
      selectedId: 42,
      selectionMade: true,
      onSelect: () => undefined,
    }));

    expect(html).toContain("aria-label=\"Target Test Ally\"");
    expect(html).toContain("aria-pressed=\"true\"");
    expect(html).toContain("data-bound-preview-card=\"true\"");
    expect(html).toContain("card-tapped");
    expect(html).toContain("3 life");
    expect(html).toContain("2 steam counters");
  });

  it("shows which target has cards bound to it", () => {
    const corpse = (instanceId: number) => ({ instanceId, cardId: "IAR090", owner: 0 });
    const html = renderLocalized(createElement(ActionTargetCards, {
      choices: [
        { id: 1, label: "Corrupted Corpse", card: corpse(1), boundCardNames: ["Mark of Ushering"] },
        { id: 2, label: "Corrupted Corpse", card: corpse(2) },
      ],
      viewerSeat: 0,
      selectedId: null,
      selectionMade: false,
      onSelect: () => undefined,
    }));

    expect(html.match(/decision-target-bound-pip/g)).toHaveLength(1);
    expect(html).toContain("aria-description=\"1 bound card\"");
    expect(html).toContain("class=\"bound-pip-count\">1</span>");
  });

  it("marks a banished target that an earlier Gate activation already made playable", () => {
    const intl = createTestIntl();
    const granted = { instanceId: 7, cardId: "IAR026", owner: 0, playableFromSourceCardId: "IAR222" };
    const fresh = { instanceId: 8, cardId: "IAR026", owner: 0 };
    const note = targetPlayPermissionNote(intl, granted);
    expect(note).toBe("Already playable via Gate to i'Arathael");
    expect(targetPlayPermissionNote(intl, fresh)).toBeUndefined();
    expect(targetPlayPermissionNote(intl, { ...granted, playableFromSourceCardId: "IAR026" }))
      .toBe("Already playable");

    const html = renderLocalized(createElement(ActionTargetCards, {
      choices: [
        { id: 7, label: "Feeding Frenzy", card: granted, ...(note !== undefined ? { playPermission: note } : {}) },
        { id: 8, label: "Feeding Frenzy", card: fresh },
      ],
      viewerSeat: 0,
      selectedId: null,
      selectionMade: false,
      onSelect: () => undefined,
    }));
    expect(html.match(/decision-target-granted/g)).toHaveLength(1);
    expect(html.match(/decision-target-band/g)).toHaveLength(1);
    expect(html).toContain("aria-description=\"Already playable via Gate to i&#x27;Arathael\"");
    expect(html).not.toContain("title=");
  });
});

describe("revealed card choices", () => {
  it("shows the full reveal group with viewer-relative ownership borders", () => {
    const html = renderToStaticMarkup(createElement(RevealedChoiceCards, {
      cards: [
        { instanceId: 41, cardId: "FIRST", owner: 0 },
        { instanceId: 42, cardId: "SECOND", owner: 1 },
      ],
      selectableIds: new Set([42]),
      viewerSeat: 0,
      onChoose: () => undefined,
    }));

    expect(html.match(/card-hand/g)).toHaveLength(2);
    expect(html.match(/card-highlight/g)).toHaveLength(1);
    expect(html.match(/card-clickable/g)).toHaveLength(1);
    expect(html.match(/card-friendly/g)).toHaveLength(1);
    expect(html.match(/card-opponent/g)).toHaveLength(1);
  });
});

describe("simultaneous trigger ordering", () => {
  it("moves a trigger without mutating the received order", () => {
    const original = ["first", "second", "third"];
    expect(moveTriggerOrder(original, 2, 0)).toEqual(["third", "first", "second"]);
    expect(original).toEqual(["first", "second", "third"]);
  });

  it("renders draggable cards with keyboard reorder controls and one confirmation", () => {
    const html = renderLocalized(createElement(SquareCardPresentation, { enabled: true },
      createElement(TriggerOrderDecision, {
        options: ["41:0", "42:0"],
        labels: ["Create a Might token", "Draw a card"],
        counts: [],
        cards: [
          { instanceId: 41, cardId: "IAR999", name: "Uncatalogued IAR Trigger", owner: 0 },
          { instanceId: 42, cardId: "SECOND", owner: 0 },
        ],
        viewerSeat: 0,
        onConfirm: () => undefined,
      })));

    expect(html.match(/draggable="true"/g)).toHaveLength(2);
    expect(html).toContain("The first trigger resolves first");
    expect(html).toContain("Move Uncatalogued IAR Trigger: Create a Might token later");
    expect(html).toContain(">Uncatalogued IAR Trigger<");
    expect(html).toContain("Move SECOND: Draw a card earlier");
    expect(html).toContain("Confirm order");
    expect(html).toContain('aria-label="Confirm order"');
    expect(html).toContain('aria-keyshortcuts="Space"');
    expect(html).not.toContain("card-board-square");
  });

  it("renders consolidated Blood Debt instead of its representative source card", () => {
    const html = renderLocalized(createElement(TriggerOrderDecision, {
      options: ["41:0", "42:0"],
      labels: ["Blood Debt — lose 1 life", "Pay Loan Shark"],
      counts: [3, null],
      cards: [
        { instanceId: 41, cardId: "PEN127", owner: 0 },
        { instanceId: 42, cardId: "OUT183", owner: 0 },
      ],
      viewerSeat: 0,
      onConfirm: () => undefined,
    }));

    expect(html).toContain('aria-label="Blood Debt: lose 3 life"');
    expect(html).toContain("blood-debt-stack-amount\">3");
    expect(html).toContain("Move Blood Debt: Lose 3 life later");
    expect(html).not.toContain("Blood Debt — lose 1 life");
    expect(html).not.toContain("content.fabrary.net/cards/PEN127.webp");
  });

  it("confirms the current order with an unmodified Space press", () => {
    const confirmations: string[][] = [];
    let prevented = false;
    const event = {
      code: "Space",
      repeat: false,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      target: null,
      preventDefault: () => { prevented = true; },
    } as KeyboardEvent;

    expect(confirmTriggerOrderOnSpace(
      event,
      ["42:0", "41:0"],
      (optionIds) => confirmations.push(optionIds),
    )).toBe(true);
    expect(prevented).toBe(true);
    expect(confirmations).toEqual([["42:0", "41:0"]]);
  });
});
