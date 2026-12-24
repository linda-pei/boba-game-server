import { loseMission } from "../engine";
import { createNumberDeck, drawNumbers } from "./numberDeck";
import type { MissionRule, RuleParams } from "./types";

/**
 * Missions 9 & 16: some values must be cut in order. Number cards A → B → C are laid out; no B
 * wire may be cut until `threshold` A wires are cut, and so on. Other values are unrestricted.
 * FAQ: a player whose remaining wires can't be cut yet makes the bomb explode.
 */
export interface SequenceState {
  cards: number[];
  /** Index of the card currently in force; cards before it are done. */
  index: number;
}
type Params = { cards: number; threshold: number };

/** FAQ (missions 9, 16, and 36's order): nothing left you're allowed to cut means the bomb explodes. */
export function stuckExplodes<P extends RuleParams, S>(): NonNullable<MissionRule<P, S>["cantPlay"]> {
  return {
    label: "💥 I can't cut anything yet",
    apply: (uid, { game, state }) => ({
      game: loseMission(game, "A player's remaining wires couldn't be cut yet."),
      state,
      endTurn: false,
      log: `💥 @${uid}@ has no wire they're allowed to cut yet, and the bomb explodes.`,
    }),
  };
}

export const sequence: MissionRule<Params, SequenceState> = {
  id: "sequence",
  describe: ({ threshold }, state) =>
    `Cut in order: ${state.cards.join(" → ")}. ${threshold === 4 ? "All 4" : threshold} of each before the next.`,
  setup: (built, { params, random }) => ({ built, state: { cards: drawNumbers(createNumberDeck(random), params.cards).drawn, index: 0 } }),
  canCut: (declared, { state }) => {
    if (declared === "yellow") return null;
    const position = state.cards.indexOf(declared);
    if (position <= state.index) return null;
    return `Not yet: cut the ${state.cards[state.index]}s first.`;
  },
  afterCut: (_wire, { game, params, state }) => {
    let index = state.index;
    while (index < state.cards.length && (game.cutCounts.blue[state.cards[index]] ?? 0) >= params.threshold) index += 1;
    return { state: { ...state, index } };
  },
  cantPlay: stuckExplodes(),
};

