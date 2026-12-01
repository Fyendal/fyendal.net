import { useEffect } from "react";
import type { GameIntent, PendingDecision } from "@fyendal/shared";
import type { ActionStep } from "../useActionAnnouncement.js";
import {
  actionConfirmationHotkey,
  shouldConfirmArsenalPass,
  shouldPassOnSpace,
} from "../passHotkey.js";

export function useGameShortcuts({
  passEnabled,
  hotkeyIntent,
  pendingDecision,
  setConfirmArsenalSkip,
  warnBeforeLethalPass,
  setConfirmLethalPass,
  warnBeforeEndTurn,
  setConfirmEndTurn,
  endTurnConfirmEnabled,
  onConfirmEndTurn,
  onSend,
  onReset,
  actionShortcutEnabled,
  actionStep,
  onSelectDefaultBoost,
  onConfirmAction,
  onConfirmChainClose,
}: {
  passEnabled: boolean;
  hotkeyIntent: GameIntent | null;
  pendingDecision: PendingDecision | null;
  setConfirmArsenalSkip: (confirmed: boolean) => void;
  warnBeforeLethalPass: boolean;
  setConfirmLethalPass: (confirmed: boolean) => void;
  warnBeforeEndTurn: boolean;
  setConfirmEndTurn: (confirmed: boolean) => void;
  /** The end-turn confirmation is open and Space may answer it. */
  endTurnConfirmEnabled: boolean;
  onConfirmEndTurn: () => void;
  onSend: (intent: GameIntent) => boolean;
  onReset: () => void;
  actionShortcutEnabled: boolean;
  actionStep: ActionStep;
  onSelectDefaultBoost: () => void;
  onConfirmAction: () => void;
  onConfirmChainClose: () => void;
}): void {
  useEffect(() => {
    if (!passEnabled || !hotkeyIntent) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!shouldPassOnSpace(event)) return;
      event.preventDefault();
      if (shouldConfirmArsenalPass(pendingDecision, hotkeyIntent)) {
        setConfirmArsenalSkip(true);
        return;
      }
      if (warnBeforeLethalPass) {
        setConfirmLethalPass(true);
        return;
      }
      if (warnBeforeEndTurn && hotkeyIntent.kind === "pass") {
        setConfirmEndTurn(true);
        return;
      }
      if (onSend(hotkeyIntent)) onReset();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    hotkeyIntent,
    onReset,
    onSend,
    passEnabled,
    pendingDecision,
    setConfirmArsenalSkip,
    setConfirmEndTurn,
    setConfirmLethalPass,
    warnBeforeEndTurn,
    warnBeforeLethalPass,
  ]);

  useEffect(() => {
    if (!endTurnConfirmEnabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!shouldPassOnSpace(event)) return;
      event.preventDefault();
      onConfirmEndTurn();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [endTurnConfirmEnabled, onConfirmEndTurn]);

  useEffect(() => {
    if (!actionShortcutEnabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const result = actionConfirmationHotkey(event, actionStep, true);
      if (!result) return;
      event.preventDefault();
      if (result === "select-default-boost") onSelectDefaultBoost();
      else if (result === "confirm-chain-close") onConfirmChainClose();
      else onConfirmAction();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    actionShortcutEnabled,
    actionStep,
    onConfirmAction,
    onConfirmChainClose,
    onSelectDefaultBoost,
  ]);
}
