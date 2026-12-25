import type { BBGame, BBHandWire } from "../../../types";
import { DIAL_SPACES, createAllWires, hasUncutWires, loseMission, publicStandsFor, sortStand, unwrapPublic, wrapPublic } from "../engine";
import type { MissionRule } from "./types";

/**
 * Mission 41: yellow wires are tripwires. One per player (max 4; with 5 players the captain gets none;
 * 2 players: one each) is dealt into a random stand of theirs. The dial starts 1 space from the skull.
 * Tripwires can't be named in a Dual or Solo Cut: instead, on your turn, point at one of a teammate's
 * wires (see `declareTripwire`): yellow is cut and the dial moves back 1; red explodes; blue gets an
 * info token and the dial advances 1. A player left with only their tripwire(s) and red wires may
 * skip their turn; the tripwire action stays available to them, or the last tripwires could never be
 * found once every blue wire is cut. If nobody else has wires left, the last tripwire can't be found
 * and the mission is lost: find them early.
 */
export const tripwires: MissionRule<Record<string, never>, Record<string, never>> = {
  id: "tripwires",
  describe: () =>
    "The yellow wires are tripwires: they can't be cut normally, only one at a time with this mission's special action. On your turn, you can point at one of a teammate's wires as a tripwire: if it is, it's revealed and the detonator moves back 1 space; if not, an info token goes on it and the detonator advances 1 space (a red wire explodes the bomb). If you only have your own tripwire and red wires left, skip your turn.",
  setup: (built, { random }) => {
    const order = built.game.playerOrder;
    const recipients = order.length === 5 ? order.slice(1) : order.slice(0, 4);
    const yellows = createAllWires().filter((wire) => wire.color === "yellow");
    for (let i = yellows.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      [yellows[i], yellows[j]] = [yellows[j], yellows[i]];
    }
    const hands: Record<string, BBHandWire[][]> = { ...built.hands };
    recipients.forEach((uid, index) => {
      const stand = Math.floor(random() * hands[uid].length);
      hands[uid] = hands[uid].map((wires, i) => (i === stand ? sortStand([...wires, { ...yellows[index], cut: false }]) : wires));
    });
    const dealt = yellows.slice(0, recipients.length);
    const stands = wrapPublic(Object.fromEntries(order.map((uid) => [uid, publicStandsFor(hands[uid])])));
    const markers = [...built.game.markers, ...dealt.map((wire) => ({ color: "yellow" as const, sortKey: wire.sortKey, uncertain: false }))].sort((a, b) => a.sortKey - b.sortKey);
    const { dial } = built.game;
    return {
      built: {
        hands,
        game: {
          ...built.game,
          stands,
          markers,
          wireTotals: { ...built.game.wireTotals, yellow: dealt.length },
          // One space from the skull.
          dial: { ...dial, wrongGuesses: dial.limit - 1 },
        },
      },
      state: {},
    };
  },
  canCut: (declared) => (declared === "yellow" ? "Tripwires can only be found with the tripwire action." : null),
  cantPlay: {
    label: "Only my tripwire and reds are left: skip my turn",
    allowed: (_uid, hand) => {
      const left = hand.flat().filter((wire) => !wire.cut);
      return left.some((wire) => wire.color === "yellow") && left.every((wire) => wire.color === "yellow" || wire.color === "red");
    },
    apply: (uid, { game, state }) => {
      // Nobody else has wires left, so nobody can ever find this player's tripwire.
      const stands = unwrapPublic(game.stands);
      if (!game.playerOrder.some((player) => player !== uid && hasUncutWires(stands[player] ?? []))) {
        return {
          game: loseMission(game, "Nobody was left to find the last tripwire."),
          state,
          endTurn: false,
          log: `💥 Only @${uid}@ has wires left, so nobody can find their tripwire.`,
        };
      }
      return { state, endTurn: true, log: `⏭️ @${uid}@ only has their tripwire and red wires left, and skips their turn.` };
    },
  },
};

/** The dial after finding a tripwire: back 1 space, up to 5 from the skull. */
export function rewindForTripwire(game: BBGame): BBGame["dial"] {
  const left = game.dial.limit - game.dial.wrongGuesses;
  return left < DIAL_SPACES ? { ...game.dial, wrongGuesses: game.dial.wrongGuesses - 1 } : game.dial;
}

