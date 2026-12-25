import type { BBGame } from "../../../types";
import { advanceDial, hasUncutWires, unwrapPublic } from "../engine";
import { ALL_CONSTRAINTS, type ConstraintId } from "./constraints";
import type { MissionRule } from "./types";

/**
 * Missions 32 and 37: the 12 constraint cards are shuffled into a deck and the top one is face up;
 * everyone follows it (never for Reveal). A player who can't skips their turn, and the dial doesn't
 * move. Once the deck runs out, no constraint applies (FAQ).
 * - "captain" (32): at the start of each turn, the captain may swap the card for the next one.
 * - "progress" (37): the card is replaced each time a value's 4 wires are cut. If nobody can play for
 *   a whole round, the dial advances 1 and the card is replaced.
 */
export interface SharedConstraintState {
  deck: ConstraintId[];
  current: ConstraintId | null;
  /** 32: the captain already swapped this turn. */
  swapped: boolean;
  /** 37: players who skipped in a row. */
  skips: number;
}
type Params = { mode: "captain" | "progress" };

const nextCard = (state: SharedConstraintState): SharedConstraintState => ({ ...state, current: state.deck[0] ?? null, deck: state.deck.slice(1) });

/** 32: the captain swaps the face-up card for the next one (once per turn). */
export function swapConstraint(game: BBGame, uid: string): BBGame {
  const state = game.ruleState.sharedConstraint as SharedConstraintState;
  if (uid !== game.captain) throw new Error("Only the captain can swap the constraint.");
  if (state.swapped) throw new Error("The constraint was already swapped this turn.");
  if (state.current === null) throw new Error("There are no constraint cards left.");
  return { ...game, ruleState: { ...game.ruleState, sharedConstraint: { ...nextCard(state), swapped: true } } };
}

export const sharedConstraint: MissionRule<Params, SharedConstraintState> = {
  id: "sharedConstraint",
  describe: ({ mode }, state) =>
    state.current === null
      ? "The constraint deck is empty: no more constraints this mission."
      : mode === "captain"
        ? "Everyone must follow the face-up constraint. At the start of each turn, the captain may (after consulting the team) replace it with the top card of the deck. If the active player can't play because of it, they say so and skip their turn; the detonator doesn't advance. The constraint doesn't apply to Reveal Your Red Wires."
        : "Everyone must follow the face-up constraint on their turn. Each time all 4 wires of a value are cut, it's replaced with the top card of the deck. If the active player can't play because of it, they say so and skip their turn; the detonator doesn't advance, but if nobody can play for a whole round, it advances 1 space and the constraint is replaced. Once the deck is empty, there are no more constraints. The constraint doesn't apply to Reveal Your Red Wires.",
  setup: (built, { random }) => {
    const deck = [...ALL_CONSTRAINTS];
    for (let i = deck.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    return { built, state: { deck: deck.slice(1), current: deck[0], swapped: false, skips: 0 } };
  },
  constraintFor: (_uid, { state }) => state.current,
  afterCut: (wire, { game, params, state }) => {
    let next = { ...state, skips: 0 };
    const value = wire.sortKey;
    const finished = wire.color === "blue" && (game.cutCounts.blue[value] ?? 0) >= (game.wireTotals.blue[value] ?? 4);
    if (params.mode === "progress" && finished && next.current !== null) next = nextCard(next);
    return { state: next };
  },
  onTurnEnd: (_actor, { state }) => ({ state: { ...state, swapped: false } }),
  cantPlay: {
    label: "Can't follow the constraint: skip my turn",
    apply: (uid, { game, params, state }) => {
      const skips = state.skips + 1;
      const active = game.playerOrder.filter((player) => hasUncutWires(unwrapPublic(game.stands)[player] ?? [])).length;
      if (params.mode === "progress" && skips >= active) {
        return {
          game: advanceDial(game),
          state: { ...nextCard(state), skips: 0 },
          endTurn: true,
          log: `⏭️ @${uid}@ can't follow the constraint either. Nobody could play this round: the detonator advances and the constraint changes.`,
        };
      }
      return { state: { ...state, skips }, endTurn: true, log: `⏭️ @${uid}@ can't follow the constraint and skips their turn.` };
    },
  },
};
