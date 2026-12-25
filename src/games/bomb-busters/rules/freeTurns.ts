import { hasUncutWires, unwrapPublic } from "../engine";
import type { MissionRule } from "./types";

/**
 * Mission 10: no clockwise order. When the turn is open, any player with wires says "Snip!" to take
 * it — but not the player who just went (except with 2 players, or when nobody else has wires left).
 */
export interface FreeTurnsState {
  last: string | null;
}

export const freeTurns: MissionRule<Record<string, never>, FreeTurnsState> = {
  id: "freeTurns",
  describe: () =>
    'You don\'t play in clockwise order: take turns in any order you like. Say "Snip!" to become the active player. The same player can\'t take two turns in a row, except with 2 players or when they\'re the only one with wires left (FAQ).',
  setup: (built) => ({ built, state: { last: null } }),
  onPlay: ({ game, state }) => ({ game: { ...game, turn: "" }, state }),
  nextTurn: (actor) => ({ turn: "", state: { last: actor } }),
  canClaimTurn: (uid, { game, state }) => {
    if (!hasUncutWires(unwrapPublic(game.stands)[uid] ?? [])) return "You have no wires left.";
    // FAQ: back-to-back turns are fine with 2 players, or when nobody else has wires left.
    const othersCanGo = game.playerOrder.some((other) => other !== uid && hasUncutWires(unwrapPublic(game.stands)[other] ?? []));
    if (game.playerOrder.length > 2 && state.last === uid && othersCanGo) return "You just went: someone else has to snip first.";
    return null;
  },
};
