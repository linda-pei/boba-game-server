import type { BBGame } from "../../../types";
import { createNumberDeck } from "./numberDeck";
import { stuckExplodes } from "./sequence";
import type { MissionRule } from "./types";

/**
 * Mission 36: 5 number cards in a line, and the sequence card (an arrow) at one end, placed by the
 * captain. Values on the cards must be cut in arrow order, starting with the card next to the arrow.
 * Once 2 wires of that value are cut, its card leaves the line, and the player who cut them puts the
 * arrow at either end again (not once a single card is left). Values not on the cards can be cut any time. As in mission 9, a player
 * with nothing they may cut makes the bomb explode.
 */
export interface PointedSequenceState {
  cards: number[];
  /** Arrow at the start of the line (else at the end); null until the captain places it. */
  atStart: boolean | null;
  /** Who places the arrow next. */
  choosing: string | null;
}

const stateOf = (game: BBGame) => game.ruleState.pointedSequence as PointedSequenceState;

/** The value that must be cut next: the card beside the arrow. */
export function sequenceCurrent(state: PointedSequenceState): number | null {
  if (state.cards.length === 0 || state.atStart === null) return null;
  return state.atStart ? state.cards[0] : state.cards[state.cards.length - 1];
}

export function placeArrow(game: BBGame, uid: string, atStart: boolean): BBGame {
  const state = stateOf(game);
  if (state.choosing !== uid) throw new Error("It's not your turn to place the sequence card.");
  return { ...game, ruleState: { ...game.ruleState, pointedSequence: { ...state, atStart, choosing: null } } };
}

export const pointedSequence: MissionRule<Record<string, never>, PointedSequenceState> = {
  id: "pointedSequence",
  describe: (_params, state) => {
    const current = sequenceCurrent(state);
    const rule =
      "Wires matching the face-up number cards must be cut in the order the arrow shows. Each time 2 wires of the number next to the arrow are cut, that card is removed, and the player who cut them puts the arrow at either end of the line (once one card is left, it's simply next). Other values can be cut at any time. If you can't cut anything on your turn, the bomb explodes.";
    return current === null ? rule : `${rule} Next in order: ${current}.`;
  },
  setup: (built, { random }) => ({ built, state: { cards: createNumberDeck(random).slice(0, 5), atStart: null, choosing: built.game.captain } }),
  canCut: (declared, { state }) => {
    if (state.choosing) return "Wait for the sequence card to be placed.";
    const current = sequenceCurrent(state);
    if (declared === "yellow" || current === null || !state.cards.includes(declared) || declared === current) return null;
    return `Not yet: cut the ${current}s first.`;
  },
  canReveal: (_uid, { state }) => (state.choosing ? "Wait for the sequence card to be placed." : null),
  afterCut: (wire, { game, state }) => {
    const current = sequenceCurrent(state);
    if (current === null || wire.color !== "blue" || wire.sortKey !== current || (game.cutCounts.blue[current] ?? 0) < 2) return { state };
    const cards = state.cards.filter((card) => card !== current);
    // The active player (whose turn made the cut) places the arrow again. With one card left the
    // direction doesn't matter: it's simply next.
    return { state: { ...state, cards, choosing: cards.length > 1 ? game.turn : null } };
  },
  // Every cut waits while the sequence card is being placed: that isn't being stuck.
  cantPlay: { ...stuckExplodes(), allowed: (_uid, _hand, { state, noLegalMove }) => noLegalMove && !state.choosing },
  turnStatus: (viewer, { state }) =>
    state.choosing === viewer ? { mine: true, text: "Place the sequence card at either end of the number cards." } : undefined,
};
