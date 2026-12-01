import { FormattedMessage } from "react-intl";

export function EndTurnPassToast({
  placement = "divider",
  passer = "opponent",
  closesChain = false,
}: {
  placement?: "divider" | "mobile-hand";
  /** Self-play only: "you" when your own seat passed and the opposing seat now acts. */
  passer?: "opponent" | "you";
  /** The pass only closes an open combat chain; the turn continues. */
  closesChain?: boolean;
}) {
  const id = closesChain
    ? passer === "you" ? "game.turn.closeChainPassPendingYours" : "game.turn.closeChainPassPending"
    : passer === "you" ? "game.turn.endPassPendingYours" : "game.turn.endPassPending";
  return (
    <div
      className={`end-turn-pass-toast end-turn-pass-toast-${placement}${passer === "you" ? " end-turn-pass-toast-opposing" : ""}`}
      role="status"
      aria-live="polite"
    >
      <FormattedMessage id={id} />
    </div>
  );
}
