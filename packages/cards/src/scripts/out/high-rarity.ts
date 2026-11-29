import type { CardInstance, CardScript, DeepReadonly, ScriptCtx } from "@fyendal/engine";
import {
  bothHeroSeats,
  buffNextAttack,
  cardNamed,
  commonOptionMessages,
  decisionMessage,
  decisionPrompt,
  faceUpGraveyard,
  hasCardSubtype,
  hitHookLabel,
  isArrow,
  isAttackAction,
  isDagger,
  localizedLog,
  ongoingLabel,
  opponentSeat,
  previousAttackHasName,
  sharesName,
  yesNoPrompt,
  silverEquipment,
} from "../shared-helpers.js";
import { BLOODROT_POX, FRAILTY, INERTIA, PONDER } from "../tokens.js";

function dagger(extra: CardScript = {}): CardScript {
  return {
    ...extra,
    activated: { cost: 2, isAttack: true, goAgain: true, oncePerTurn: true },
    onAttackDeclared(ctx) {
      extra.onAttackDeclared?.(ctx);
    },
  };
}
function meltingPointWeapons(ctx: ScriptCtx): DeepReadonly<CardInstance>[] {
  return ctx
    .player(opponentSeat(ctx))
    .weapons.filter((card) => hasCardSubtype(ctx, card, "1h") && ctx.basePower(card) === 1);
}
function arsenalFromHand(ctx: ScriptCtx, hook: string, filter = (_card: DeepReadonly<CardInstance>) => true): void {
  const cards = ctx.player(ctx.seat).hand.filter(filter);
  if (cards.length)
    ctx.requestCardChoice(
      hook,
      decisionPrompt("Choose a card for arsenal", "card.out.arsenal.card.choose", {
        optionMessages: commonOptionMessages("no"),
      }),
      ["no", ...cards.map((card) => card.instanceId)],
    );
}
function chooseDiscard(ctx: ScriptCtx, hook: string, seat: number): void {
  const hand = ctx.player(seat).hand;
  if (hand.length)
    ctx.requestCardChoice(
      hook,
      decisionPrompt("Choose a card to discard", "card.common.card.discard.choose"),
      hand.map((card) => card.instanceId),
      seat,
    );
}
const ABYSSAL_DEPTHS_HOOK = "abyssal-depths";
function flickKnivesDaggers(ctx: ScriptCtx): DeepReadonly<CardInstance>[] {
  const activeAttackId = ctx.link?.attackingCard.instanceId;
  const candidates = [
    ...ctx.player(ctx.seat).weapons,
    ...ctx.player(ctx.seat).board,
    ...ctx.state.chain
      .filter((link) => link.attacker === ctx.seat && link.flags.attackGone !== true)
      .map((link) => link.attackingCard),
    // Cards you played that are still on the stack, and attacks in your
    // queue, which CR 3.15.7f treats as on the stack for targeting.
    ...ctx.state.stack
      .filter((layer) => layer.seat === ctx.seat && layer.ability !== true)
      .flatMap((layer) => (layer.card ? [layer.card] : [])),
    ...ctx.queuedAttacks(ctx.seat),
  ];
  return candidates.filter(
    (card, index) =>
      card.instanceId !== activeAttackId &&
      isDagger(ctx, card) &&
      candidates.findIndex((candidate) => candidate.instanceId === card.instanceId) === index,
  );
}
function codexHeroIndex(ctx: ScriptCtx, hook: string): number {
  return bothHeroSeats(ctx).indexOf(Number(hook.split(":")[1]));
}
function codexBloodrotChoice(ctx: ScriptCtx, index: number): void {
  const seat = bothHeroSeats(ctx)[index];
  if (seat === undefined) {
    ctx.createToken(PONDER);
    ctx.createToken(BLOODROT_POX, opponentSeat(ctx));
    return;
  }
  const player = ctx.player(seat);
  if (!player.hand.length || !ctx.hasArsenalSpace(seat)) return codexBloodrotChoice(ctx, index + 1);
  ctx.requestCardChoice(
    `codex-bloodrot:${seat}`,
    decisionPrompt("Choose a card for arsenal", "card.out.arsenal.card.choose"),
    player.hand.map((card) => card.instanceId),
    seat,
  );
}
function codexFrailtyDiscard(ctx: ScriptCtx, fromIndex: number): void {
  const seat = bothHeroSeats(ctx).slice(fromIndex).find(
    (target) => ctx.getState(`codexFrailtyMoved:${target}`) > 0 && ctx.player(target).hand.length,
  );
  if (seat !== undefined) chooseDiscard(ctx, `codex-frailty-discard:${seat}`, seat);
  else {
    ctx.createToken(PONDER);
    ctx.createToken(FRAILTY, opponentSeat(ctx));
  }
}
function codexFrailtyChoice(ctx: ScriptCtx, index: number): void {
  const seat = bothHeroSeats(ctx)[index];
  if (seat === undefined) return codexFrailtyDiscard(ctx, 0);
  const attacks = faceUpGraveyard(ctx, seat).filter((card) => isAttackAction(ctx, card));
  if (!attacks.length || !ctx.hasArsenalSpace(seat)) return codexFrailtyChoice(ctx, index + 1);
  ctx.requestCardChoice(
    `codex-frailty:${seat}`,
    decisionPrompt("Choose an attack for arsenal", "card.out.arsenal.attack.choose"),
    attacks.map((card) => card.instanceId),
    seat,
  );
}

const UZURI_BANISHED_CARD = "uzuriBanishedCard";

export const uzuriAbility: CardScript = {
  activated: {
    cost: 0,
    isAttack: false,
    goAgain: false,
    oncePerTurn: true,
    timing: "attack-reaction",
    label: "Swap a stealth attack",
    effectCardCosts: [
      {
        zone: "hand",
        move: "banish",
        count: 1,
        faceDown: true,
        prompt: decisionPrompt("Banish a card from hand face down", "card.common.cost.hand.banishfacedown"),
      },
    ],
    canActivate: (ctx) =>
      !!ctx.link &&
      ctx.link.attacker === ctx.seat &&
      ctx.link.flags.attackGone !== true &&
      ctx.hasKeyword(ctx.link.attackingCard, "stealth") &&
      ctx.player(ctx.seat).hand.length > 0,
    onCostPaid(ctx, paidCards) {
      ctx.setFlag("player", UZURI_BANISHED_CARD, paidCards.at(-1)?.instanceId ?? 0);
    },
    onActivate(ctx) {
      const instanceId = Number(ctx.getFlag("player", UZURI_BANISHED_CARD));
      ctx.setFlag("player", UZURI_BANISHED_CARD, false);
      const card = ctx.player(ctx.seat).banish.find((candidate) => candidate.instanceId === instanceId);
      if (!card || !ctx.setCardFaceDown(instanceId, false)) return;
      ctx.logPublic(
        localizedLog(`${ctx.cardData(card.cardId).name} is turned face up`, "card.log.out.banish.faceup", {
          target: { kind: "card", cardId: card.cardId },
        }),
      );
      ctx.replaceAttackFromBanish(instanceId, 2);
    },
  },
};

export const outHighRarity: Record<string, CardScript> = {
  "plague hive|2": {
    triggers: [
      {
        event: "card-pitched",
        sourceZone: "pitch",
        label: "Create a random disease token",
        condition: (ctx, pitched) => pitched?.instanceId === ctx.self.instanceId,
        effect(ctx) {
          const tokens = [BLOODROT_POX, FRAILTY, INERTIA];
          ctx.createToken(tokens[ctx.randomInt(tokens.length)]!, opponentSeat(ctx));
        },
      },
    ],
  },
  "uzuri, switchblade|0": uzuriAbility,
  "nerve scalpel|0": dagger({
    canTriggerOnHit(ctx) {
      return !!ctx.link && ctx.link.targetAllyId === undefined;
    },
    onHit(ctx) {
      ctx.addModifier({
        scope: "until-end-of-turn",
        seat: opponentSeat(ctx),
        defense: -1,
        appliesToCardType: "reaction",
        once: true,
      });
    },
    onEffectHit(ctx, targetSeat) {
      ctx.addModifier({
        scope: "until-end-of-turn",
        seat: targetSeat,
        defense: -1,
        appliesToCardType: "reaction",
        once: true,
      });
    },
  }),
  "orbitoclast|0": dagger({
    canTriggerOnHit(ctx) {
      return !!ctx.link && ctx.link.targetAllyId === undefined;
    },
    onHit(ctx) {
      ctx.addModifier({
        scope: "until-end-of-turn",
        seat: opponentSeat(ctx),
        defense: -1,
        appliesToCardType: "action",
        excludesSubtype: "attack",
        once: true,
      });
    },
    onEffectHit(ctx, targetSeat) {
      ctx.addModifier({
        scope: "until-end-of-turn",
        seat: targetSeat,
        defense: -1,
        appliesToCardType: "action",
        excludesSubtype: "attack",
        once: true,
      });
    },
  }),
  "scale peeler|0": dagger({
    canTriggerOnHit(ctx) {
      return !!ctx.link && ctx.link.targetAllyId === undefined;
    },
    onHit(ctx) {
      ctx.addModifier({
        scope: "until-end-of-turn",
        seat: opponentSeat(ctx),
        defense: -1,
        appliesToEquipment: true,
        once: true,
      });
    },
    onEffectHit(ctx, targetSeat) {
      ctx.addModifier({
        scope: "until-end-of-turn",
        seat: targetSeat,
        defense: -1,
        appliesToEquipment: true,
        once: true,
      });
    },
  }),
  "redback shroud|0": silverEquipment({
    activated: {
      cost: 0,
      isAttack: false,
      goAgain: false,
      timing: "attack-reaction",
      destroySelfCost: true,
      onActivate(ctx) {
        ctx.addModifier({ scope: "next-play", playCostReduction: 1, appliesToCardType: "attack-reaction" });
      },
    },
  }),
  "shake down|1": {
    canTriggerOnHit(ctx) {
      return ctx.link?.targetAllyId === undefined && ctx.getFlag("link", "reactionPlayedOrActivated") === true;
    },
    onHit(ctx) {
      ctx.requestChoice(
        "shake-color",
        decisionPrompt("Choose a color", "card.common.color.choose", {
          optionMessages: {
            red: decisionMessage("card.common.option.red"),
            yellow: decisionMessage("card.common.option.yellow"),
            blue: decisionMessage("card.common.option.blue"),
          },
        }),
        ["red", "yellow", "blue"],
      );
    },
    onChoose(ctx, hook, option) {
      if (hook === "shake-color") {
        const hand = ctx.player(opponentSeat(ctx)).hand;
        const revealedIds = hand.map((card) => card.instanceId);
        if (!ctx.revealCards(revealedIds, opponentSeat(ctx))) return;
        const pitch = option === "red" ? 1 : option === "yellow" ? 2 : 3;
        const matching = hand.filter((card) => ctx.cardData(card.cardId).pitch === pitch);
        ctx.requestCardChoice(
          "shake-banish",
          decisionPrompt(
            matching.length ? `Banish a revealed ${option} card` : `No revealed ${option} cards`,
            matching.length ? "card.out.revealed.banish" : "card.out.revealed.none",
            { values: { color: option }, optionMessages: { Close: decisionMessage("common.option.close") } },
          ),
          matching.length ? matching.map((card) => card.instanceId) : ["Close"],
          undefined,
          revealedIds,
        );
        return;
      }
      if (hook === "shake-banish" && option !== "Close") ctx.banish(Number(option));
    },
  },
  "spreading plague|2": {
    onPlay(ctx) {
      const count = (ctx.link?.defendingCards.length ?? 0) + (ctx.link?.defendingEquipment.length ?? 0);
      ctx.createTokens(BLOODROT_POX, count, opponentSeat(ctx));
    },
  },
  "cyclone roundhouse|2": {
    friendlyDefendedTrigger: {
      label: "Cyclone Roundhouse combo",
      condition: (ctx) => previousAttackHasName(ctx, "spinning wheel kick"),
    },
    onFriendlyDefended(ctx) {
      for (const link of ctx.state.chain) {
        if (!link.defendingCards.length) continue;
        const card = link.defendingCards[ctx.randomInt(link.defendingCards.length)]!;
        ctx.banish(card.instanceId);
      }
    },
  },
  "dishonor|3": {
    modifyAttack: (ctx) => (previousAttackHasName(ctx, "bonds of ancestry") ? 2 : 0),
    canTriggerOnHit(ctx) {
      const names = new Set(
        ctx.state.chain
          .filter((link) => link.attacker === ctx.seat)
          .flatMap((link) => ctx.cardNames(link.attackingCard)),
      );
      return (
        ctx.link?.targetAllyId === undefined &&
        ["surging strike", "descendent gustwave", "bonds of ancestry"].every((name) => names.has(name))
      );
    },
    onHit(ctx) {
      ctx.suppressHeroAbilitiesPermanently(opponentSeat(ctx));
    },
  },
  "head leads the tail|1": {
    onAttackDeclared(ctx) {
      ctx.requestNameChoice("head-tail-name", decisionPrompt("Name another card", "card.out.card.name.another"));
    },
    onChoose(ctx, hook, option) {
      if (hook === "head-tail-name" && option.toLowerCase() !== ctx.data.name.toLowerCase())
        ctx.addModifier({ scope: "combat-chain", attack: 1, appliesToName: option.toLowerCase() });
    },
  },
  "wander with purpose|2": {
    onHit(ctx) {
      const zeroes = ctx.player(ctx.seat).hand.filter((card) => (ctx.cardData(card.cardId).cost ?? -1) === 0);
      if (zeroes.length)
        ctx.requestCardChoice("wander-discard", yesNoPrompt("Discard a zero-cost card?", "card.out.zero.discard"), [
          "no",
          ...zeroes.map((card) => card.instanceId),
        ]);
    },
    onChoose(ctx, hook, option) {
      if (hook === "wander-discard") {
        if (option === "no" || !ctx.discardCard(ctx.seat, Number(option))) return;
        const combos = ctx
          .player(ctx.seat)
          .deck.filter((card) =>
            ctx.hasKeyword(card, "combo"),
          );
        if (combos.length)
          ctx.requestCardChoice(
            "wander-search",
            decisionPrompt("Choose a combo card", "card.out.combo.card.choose"),
            combos.map((card) => card.instanceId),
          );
        else ctx.shuffleDeck();
      } else if (hook === "wander-search" && ctx.banish(Number(option))) ctx.shuffleDeck();
    },
  },
  "silverwind shuriken|3": {
    activated: {
      cost: 0,
      isAttack: false,
      goAgain: false,
      timing: "attack-reaction",
      destroySelfCost: true,
      canActivate: (ctx) =>
        !!ctx.link &&
        ctx.hasKeyword(ctx.link.attackingCard, "combo"),
      onActivate(ctx) {
        ctx.addModifier({ scope: "chain-link", attack: 1 });
      },
    },
  },
  "visit the floating dojo|3": {
    onPlay(ctx) {
      const strikes = faceUpGraveyard(ctx).filter((card) => cardNamed(ctx, card, "surging strike"));
      if (strikes.length)
        ctx.requestCardChoice(
          "dojo-strike",
          decisionPrompt("Choose a Surging Strike", "card.out.surgingstrike.choose"),
          strikes.map((card) => card.instanceId),
        );
      else {
        const combos = faceUpGraveyard(ctx).filter((card) => ctx.hasKeyword(card, "combo"));
        if (combos.length)
          ctx.requestCardChoice(
            "dojo-combo",
            decisionPrompt("Choose a combo card", "card.out.combo.card.choose"),
            combos.map((card) => card.instanceId),
          );
      }
    },
    onChoose(ctx, hook, option) {
      if (hook === "dojo-strike" || hook === "dojo-combo") {
        ctx.setState(hook === "dojo-strike" ? "dojoStrike" : "dojoCombo", Number(option));
        ctx.requestChoice(
          `${hook}-position`,
          decisionPrompt("Put it on top or bottom?", "card.out.deck.position", {
            optionMessages: commonOptionMessages("top", "bottom"),
          }),
          ["top", "bottom"],
        );
      } else if (hook.endsWith("-position")) {
        const isStrike = hook.startsWith("dojo-strike");
        const id = ctx.getState(isStrike ? "dojoStrike" : "dojoCombo");
        if (option === "top") ctx.putOnDeckTop(id);
        else ctx.putOnDeckBottom(id);
        if (isStrike) {
          const combos = faceUpGraveyard(ctx).filter((card) => ctx.hasKeyword(card, "combo") && card.instanceId !== id);
          if (combos.length)
            ctx.requestCardChoice(
              "dojo-combo",
              decisionPrompt("Choose a combo card", "card.out.combo.card.choose"),
              combos.map((card) => card.instanceId),
            );
        }
      }
    },
  },
  "barbed castaway|0": {
    activated: [
      {
        cost: 1,
        isAttack: false,
        goAgain: false,
        timing: "instant",
        oncePerTurn: true,
        label: "Load an arrow",
        onActivate(ctx) {
          arsenalFromHand(ctx, "castaway-load", (card) => isArrow(ctx, card));
        },
      },
      {
        cost: 1,
        isAttack: false,
        goAgain: false,
        timing: "instant",
        oncePerTurn: true,
        label: "Turn an arrow face up",
        canActivate: (ctx) => ctx.player(ctx.seat).arsenal.some((card) => card.faceDown && isArrow(ctx, card)),
        onActivate(ctx) {
          const card = ctx
            .player(ctx.seat)
            .arsenal.find((candidate) => candidate.faceDown && isArrow(ctx, candidate));
          if (card) {
            ctx.turnArsenalFaceUp(card.instanceId);
            ctx.addCounter(card.instanceId, "aim", 1);
          }
        },
      },
    ],
    onChoose(ctx, hook, option) {
      if (hook === "castaway-load" && option !== "no") ctx.putIntoArsenal(Number(option), "hand", { faceUp: true });
    },
  },
  "trench of sunken treasure|0": {
    activated: {
      cost: 0,
      isAttack: false,
      goAgain: false,
      timing: "instant",
      oncePerTurn: true,
      canActivate: (ctx) => ctx.player(ctx.seat).arsenal.some((card) => card.faceDown),
      onActivate(ctx) {
        const cards = ctx.player(ctx.seat).arsenal.filter((card) => card.faceDown);
        ctx.requestCardChoice(
          "trench-bottom",
          decisionPrompt("Choose a face-down arsenal card", "card.out.arsenal.facedown.choose"),
          cards.map((card) => card.instanceId),
        );
      },
    },
    onChoose(ctx, hook, option) {
      if (hook === "trench-bottom" && ctx.putOnDeckBottom(Number(option))) ctx.gainResources(ctx.seat, 1);
    },
  },
  "quiver of abyssal depths|0": {
    activated: {
      cost: 3,
      isAttack: false,
      goAgain: false,
      timing: "instant",
      destroySelfCost: true,
      onActivate(ctx) {
        const arrows = faceUpGraveyard(ctx).filter((card) => isArrow(ctx, card));
        if (!arrows.length) {
          ctx.shuffleDeck();
          return;
        }
        ctx.requestCardChoices(
          ABYSSAL_DEPTHS_HOOK,
          decisionPrompt(
            "Choose up to 3 arrows with different names to shuffle into your deck",
            "card.out.abyssal.arrow.choose",
          ),
          arrows.map((card) => card.instanceId),
          0,
          3,
          undefined,
          undefined,
          undefined,
          true,
        );
      },
    },
    onChooseMany(ctx, hook, options) {
      if (hook !== ABYSSAL_DEPTHS_HOOK) return;
      for (const option of options) ctx.putOnDeckBottom(Number(option));
      ctx.shuffleDeck();
    },
  },
  "quiver of rustling leaves|0": {
    activated: {
      cost: 3,
      isAttack: false,
      goAgain: false,
      timing: "instant",
      oncePerTurn: false,
      onActivate(ctx) {
        const top = ctx.player(ctx.seat).deck[0];
        if (top) ctx.lookAt(top.instanceId);
        if (top && isArrow(ctx, top) && ctx.putIntoArsenal(top.instanceId, "deck", { faceUp: true }))
          ctx.destroySelf();
      },
    },
  },
  "driftwood quiver|0": {
    activated: {
      cost: 0,
      isAttack: false,
      goAgain: false,
      timing: "instant",
      destroySelfCost: true,
      canActivate: (ctx) => ctx.player(ctx.seat).arsenal.length > 0,
      onActivate(ctx) {
        ctx.requestCardChoice(
          "driftwood-bottom",
          decisionPrompt("Choose an arsenal card", "card.out.arsenal.card.choose"),
          ctx.player(ctx.seat).arsenal.map((card) => card.instanceId),
        );
      },
    },
    onChoose(ctx, hook, option) {
      if (hook === "driftwood-bottom") ctx.putOnDeckBottom(Number(option));
    },
  },
  "amplifying arrow|2": {
    replacePowerGain(_ctx, amount) {
      return amount > 0 ? amount + 1 : amount;
    },
  },
  "buzzsaw trap|3": {
    canTriggerOnDefend: (ctx) => !!ctx.link && ctx.currentAttackPower() > ctx.basePower(ctx.link.attackingCard),
    onDefend(ctx) {
      ctx.setFlag("link", "cannotGainPower", true);
    },
  },
  "collapsing trap|3": {
    canTriggerOnDefend: (ctx) => ctx.currentAttackHasGoAgain(),
    onDefend(ctx) {
      if (!ctx.link) return;
      const seat = ctx.link.attacker;
      const count = ctx.player(seat).hand.length;
      for (const card of [...ctx.player(seat).hand]) ctx.discardCard(seat, card.instanceId);
      ctx.drawCards(seat, Math.max(0, count - 1));
    },
  },
  "spike pit trap|3": {
    canTriggerOnDefend: (ctx) => ctx.getFlag("link", "reactionPlayedOrActivated") === true,
    onDefend(ctx) {
      if (!ctx.link) return;
      const seat = ctx.link.attacker;
      const top = ctx.player(seat).deck[0];
      if (!top) return;
      ctx.moveToGraveyard(top.instanceId, "deck");
      ctx.loseLife(seat, faceUpGraveyard(ctx, seat).filter((card) => sharesName(ctx, card, top)).length);
    },
  },
  "melting point|1": {
    onPlay(ctx) {
      buffNextAttack(ctx, {
        attack: 4,
        appliesToSubtype: "arrow",
        onHitScriptHook: {
          hook: "melting-point-hit",
          ...hitHookLabel("destroy a 1H weapon they control with 1 base power", "card.effect.out.meltingpoint"),
          heroOnly: true,
          requiresAttackCounter: "aim",
        },
      });
    },
    onGrantedHit(ctx, hook) {
      if (hook !== "melting-point-hit") return;
      const weapons = meltingPointWeapons(ctx);
      if (weapons.length)
        ctx.requestCardChoice(
          "melting-point-weapon",
          decisionPrompt("Melting Point: choose a weapon to destroy", "card.out.meltingpoint.weapon.destroy"),
          weapons.map((card) => card.instanceId),
        );
    },
    onChoose(ctx, hook, option) {
      if (hook !== "melting-point-weapon") return;
      const weapon = meltingPointWeapons(ctx).find((card) => card.instanceId === Number(option));
      if (weapon) ctx.destroyPermanent(weapon.instanceId);
    },
  },
  "flick knives|0": {
    activated: {
      cost: 0,
      isAttack: false,
      goAgain: false,
      timing: "attack-reaction",
      oncePerTurn: true,
      canActivate: (ctx) => flickKnivesDaggers(ctx).length > 0,
      onActivate(ctx) {
        const daggers = flickKnivesDaggers(ctx);
        if (daggers.length > 0) {
          ctx.requestCardChoice(
            "flick-knives-dagger",
            decisionPrompt(
              "Flick Knives: choose a dagger to deal 1 damage, then destroy it",
              "card.out.flickknives.dagger.choose",
            ),
            daggers.map((card) => card.instanceId),
          );
        }
      },
    },
    onChoose(ctx, hook, option) {
      if (hook !== "flick-knives-dagger") return;
      const dagger = flickKnivesDaggers(ctx).find((card) => card.instanceId === Number(option));
      if (!dagger) return;
      ctx.dealDamage(opponentSeat(ctx), 1, {
        sourceInstanceId: dagger.instanceId,
        countsAsHit: true,
        destroySourceAfterDamage: true,
      });
    },
  },
  "stab wound|3": {
    canTriggerOnHit: (ctx) => ctx.link?.targetAllyId === undefined,
    onHit(ctx) {
      ctx.loseLife(opponentSeat(ctx), Number(ctx.getFlag("player", "daggerHitsThisChain")));
    },
  },
  "concealed blade|3": {
    canPlay: (ctx) =>
      ctx.link?.attackCardType === "action" &&
      (hasCardSubtype(ctx, ctx.link.attackingCard, "assassin") || hasCardSubtype(ctx, ctx.link.attackingCard, "ninja")),
    onPlay(ctx) {
      ctx.addModifier({ scope: "chain-link", attack: 1 });
    },
    onHit(ctx) {
      const daggers = (ctx.player(ctx.seat).inventory ?? []).filter((card) => isDagger(ctx, card));
      if (daggers.length)
        ctx.requestCardChoice(
          "concealed-dagger",
          decisionPrompt("Choose a dagger to equip", "card.out.dagger.equip"),
          daggers.map((card) => card.instanceId),
        );
    },
    onChoose(ctx, hook, option) {
      if (hook === "concealed-dagger") ctx.equipFromInventory(Number(option));
    },
  },
  "knives out|3": {
    onPlay(ctx) {
      ctx.addModifier({ scope: "until-end-of-turn", attack: 1, appliesToSubtype: "dagger" });
    },
  },
  "codex of bloodrot|2": {
    onPlay(ctx) {
      codexBloodrotChoice(ctx, 0);
    },
    onChoose(ctx, hook, option) {
      if (!hook.startsWith("codex-bloodrot:")) return;
      ctx.putIntoArsenal(Number(option), "hand", { faceUp: false });
      codexBloodrotChoice(ctx, codexHeroIndex(ctx, hook) + 1);
    },
  },
  "codex of frailty|2": {
    onPlay(ctx) {
      // Script state survives zone moves, so clear a previous play's marks.
      for (const seat of bothHeroSeats(ctx)) ctx.setState(`codexFrailtyMoved:${seat}`, 0);
      codexFrailtyChoice(ctx, 0);
    },
    onChoose(ctx, hook, option) {
      if (hook.startsWith("codex-frailty-discard:")) {
        ctx.discardCard(Number(hook.split(":")[1]), Number(option));
        codexFrailtyDiscard(ctx, codexHeroIndex(ctx, hook) + 1);
        return;
      }
      if (!hook.startsWith("codex-frailty:")) return;
      const seat = Number(hook.split(":")[1]);
      if (ctx.putIntoArsenal(Number(option), "graveyard", { faceUp: false }))
        ctx.setState(`codexFrailtyMoved:${seat}`, 1);
      codexFrailtyChoice(ctx, codexHeroIndex(ctx, hook) + 1);
    },
  },
  "codex of inertia|2": {
    onPlay(ctx) {
      for (const seat of bothHeroSeats(ctx)) {
        const top = ctx.player(seat).deck[0];
        if (top && ctx.putIntoArsenal(top.instanceId, "deck", { faceUp: false }))
          chooseDiscard(ctx, `codex-discard:${seat}`, seat);
      }
      ctx.createToken(PONDER);
      ctx.createToken(INERTIA, opponentSeat(ctx));
    },
    onChoose(ctx, hook, option) {
      if (hook.startsWith("codex-discard:")) ctx.discardCard(Number(hook.split(":")[1]), Number(option));
    },
  },
  "vambrace of determination|0": {
    defendCost: 1,
    activated: {
      cost: 1,
      isAttack: false,
      goAgain: false,
      timing: "attack-reaction",
      oncePerTurn: true,
      onActivate(ctx) {
        ctx.setPlayerFlag(ctx.seat, "nextPhysicalPreventionReduction", 1);
      },
    },
    onDefend(ctx) {
      ctx.requestPayment(
        "vambrace",
        decisionPrompt("Pay 1 for +1 defense and blade break?", "card.out.defense.pay", {
          optionMessages: commonOptionMessages("no"),
        }),
        1,
      );
    },
    onChoose(ctx, hook, option) {
      if (hook === "vambrace" && option === "paid") {
        ctx.addCardTempDefense(ctx.self.instanceId, 1);
        ctx.grantCardKeyword(ctx.self.instanceId, "blade break");
      }
    },
  },
  "amnesia|1": {
    canTriggerOnHit: (ctx) => ctx.link?.targetAllyId === undefined,
    onHit(ctx) {
      ctx.addModifier({
        scope: "until-end-of-turn",
        seat: opponentSeat(ctx),
        suppressesOwnedNames: true,
        expiresAtStartOfSeatTurn: ctx.seat,
        ...ongoingLabel("cards and tokens they own lose and can't gain names", "card.effect.out.amnesia"),
      });
    },
  },
  "down and dirty|1": { canDefendFromArsenal: true },
  "gore belching|1": {
    onAttackDeclared(ctx) {
      const deck = ctx.player(ctx.seat).deck;
      const card = deck.find((candidate) => isAttackAction(ctx, candidate));
      if (card) {
        ctx.banish(card.instanceId);
        ctx.addModifier({ scope: "chain-link", attack: -(ctx.cardData(card.cardId).attack ?? 0) });
      } else ctx.addModifier({ scope: "chain-link", attack: -7 });
      ctx.shuffleDeck();
    },
  },
  "burdens of the past|3": {
    onPlay(ctx) {
      const target = opponentSeat(ctx);
      ctx.addModifier({
        scope: "until-end-of-turn",
        seat: target,
        prohibitsDefenseReactionNamesInGraveyard: true,
        ...ongoingLabel(
          "can't play defense reaction cards with the same name as a card in their graveyard",
          "card.effect.out.burdensofthepast",
        ),
      });
      const count = faceUpGraveyard(ctx, target)
        .filter((card) => ctx.hasCardType(card, "defense-reaction")).length;
      if (count >= 10) ctx.drawCards(ctx.seat, 1);
    },
  },
  "premeditate|1": {
    onPlay(ctx) {
      buffNextAttack(ctx, { attack: 3, appliesTo: "attack-action", appliesToFromArsenal: true });
      ctx.setState("ponderOnHit", 1);
      ctx.addModifier({
        scope: "until-end-of-turn",
        ...ongoingLabel(
          "the next time an attack action card hits a hero, create a Ponder token",
          "card.effect.out.premeditate",
        ),
      });
    },
    canTriggerOnHit(ctx) {
      return (
        ctx.getState("ponderOnHit") > 0 && ctx.link?.targetAllyId === undefined && ctx.link?.attackCardType === "action"
      );
    },
    onHit(ctx) {
      ctx.setState("ponderOnHit", 0);
      ctx.createToken(PONDER);
    },
  },
};
