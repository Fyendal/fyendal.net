# Browser bot computation

Practice-bot thinking runs in the authenticated human participant's browser.
The server remains authoritative for legality, game execution, persistence,
undo, and replay, and supplies a conservative fallback when browser computation
fails. There is no autonomous server search or startup bot scheduling.
Deploy matching server and client artifacts together; incompatible tabs must
refresh. This does not change persisted game state or the active ruleset.

The browser receives a separate, versioned task only while the bot has priority.
Clean action decisions include a simulation snapshot. Reactive decisions carry
only the bot's view and legal intents. Snapshots preserve rule-relevant fields
but replace both deck orders and the seed/RNG state, remove logs, and retain
current-turn statistics. They reveal deck composition and bot hidden cards to
the human participant, but are never delivered to spectators, stored in browser
storage, recorded in replays, or included in cross-instance events.

The worker keeps one piece of game knowledge between tasks: the bot's own deck
top after an effect showed it (Compass of Sunken Depths). `deck-top-memory.ts`
drops it when the turn or deck size changes or another decision offers the
card, and policies read it as `knownDeckTop`; the planner keeps that card on
top of its re-sorted deck. A reloaded worker, or the server fallback, plays
without it.

The server authenticates each submission in the room transaction, checks bot
priority and the expected room version, and applies only its intent. Commands
use the existing durable deduplication mechanism. Bot-room tabs from the owning
account can reuse a valid room credential.
Optimistic versions fence simultaneous submissions across gateways. Reclaiming
a seat without a valid credential still rotates it and supersedes older tabs;
other rooms retain their existing rotation behavior. Undo invalidates pending
work and continuations.

Worker startup has a ten-second budget; each decision has a five-second budget.
Failure requests a conservative server-selected legal move without search.
Three consecutive loading, computation, or submission failures open a
connection-local circuit breaker.
The recovery notice offers a retry, and reconnect also resets the circuit.
Disconnected and incompatible clients pause bot play. An incompatible client
must refresh; it does not trigger expensive server search. The tab reloads
itself once per runtime pair (guarded in `sessionStorage`) and shows the
refresh notice if the reload still serves the stale bundle.

A bot game starts recorded and becomes sandbox on the human's first accepted
`sandbox-edit` (the deck editor sends a no-op `reveal-deck` to convert before
showing the order); conversion is permanent, undo included. Background search
never converts: a matched PvP game is a new room. The human may edit only
their own seat, and edits bump the room version, so in-flight bot work goes
stale like undo. The human sees their own deck in order; the bot seat's
projection never reveals a deck, and snapshots re-sort both decks, so tasks
are identical whatever order the human set. A converted game keeps a sandbox
replay but writes no match row, counters, achievements, or analytics, and its
rematch is a normal game. Because edits change zones and decks in place, the
`hand-value.ts` solver cache keys on a hash of both decklists and the
opponent's unseen cards, not only on list lengths.

During bot startup, accepting a PvP offer keeps the player on the acceptance
screen until both players accept. If that offer falls through and startup
switches to bot practice, the client names the new bot opponent and requires
acknowledgement before opening prep. This notice survives intermediate search
updates; voluntarily declining an offer continues directly to bot prep.

While practicing, a background search that declines an offer keeps searching
and never pairs with that player again during the same search, even if they
leave and requeue into a new room. Right after a decline the toast offers to
skip the declined hero as well. Both lists live on the search's
`matchmaking_entries` row and are checked from either side of a pairing; they
end with the search and reset when a search starts from another bot room.

The root command `pnpm generate:bot-runtime` generates an ignored runtime
fingerprint from shared contracts, protocol, engine, cards, bot sources, and
dependency versions. Package build, test, typecheck, and dev scripts delegate
to that command so filtered package commands also work on a clean checkout.
The client dev watcher uses the same command when shared runtime sources
change; the server dev entry regenerates it before each restart, including
standalone server development. The fingerprint is separate from the
operator-managed `RULESET_VERSION`.

Tasks are capped at 256 KiB of UTF-8 JSON. Larger tasks send a small fallback
request instead. Representative compact tasks measured 15–22 KB at their
sampled maximum; the worker is a separate lazy asset, approximately 752 KB
gzipped in the initial production build. Normal game-state fan-out remains.

Monitor `client_bot_task` records for task bytes and simulation use, and
`client_bot_submission` for applied/stale/rejected counts, client-reported
compute/elapsed milliseconds, and fallback reasons. These records contain no
snapshots, cards, credentials, or private game logs. Client-reported timing is
telemetry only. Compare server CPU under similar practice-game load.
Frequent loading/timeouts warrant investigation of asset
delivery and device performance; frequent stale submissions warrant inspection
of undo, reconnect, and version churn.
