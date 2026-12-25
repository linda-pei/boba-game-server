import type { BBGame, BBHandWire } from "../../../types";
import type { MissionRule } from "./types";

/**
 * Mission 26: all 12 number cards start face up. On their turn a player first flips a face-up card of
 * their choice face down, then must cut that value (Dual or Solo Cut). With no face-up cards left,
 * they all flip face up again. A value whose 4 wires are cut leaves the game. A player holding none
 * of the face-up values skips their turn (the dial doesn't move).
 */
export interface PickNumberState {
  faceUp: number[];
  /** This turn's flipped card. */
  current: number | null;
}

const stateOf = (game: BBGame) => game.ruleState.pickNumber as PickNumberState;

/** Face-up cards still in the game; when none are left, every remaining card is face up again. */
export function visibleNumbers(game: BBGame): number[] {
  const live = (value: number) => !game.validated.includes(value);
  const faceUp = stateOf(game).faceUp.filter(live);
  return faceUp.length > 0 ? faceUp : Array.from({ length: 12 }, (_, i) => i + 1).filter(live);
}

/** Blue values this hand could cut among the face-up cards. */
export function playableNumbers(game: BBGame, hand: BBHandWire[][]): number[] {
  return visibleNumbers(game).filter((value) => hand.flat().some((wire) => !wire.cut && wire.color === "blue" && wire.sortKey === value));
}

/** The active player flips a face-up card they can cut; that's the value they must cut this turn. */
export function flipNumberCard(game: BBGame, uid: string, value: number, hand: BBHandWire[][]): BBGame {
  const state = stateOf(game);
  if (game.turn !== uid) throw new Error("It's not your turn.");
  if (state.current !== null) throw new Error(`You already flipped the ${state.current}.`);
  if (!visibleNumbers(game).includes(value)) throw new Error("That card isn't face up.");
  if (!playableNumbers(game, hand).includes(value)) throw new Error(`You hold no ${value}s to cut.`);
  const faceUp = visibleNumbers(game).filter((card) => card !== value);
  return { ...game, ruleState: { ...game.ruleState, pickNumber: { faceUp, current: value } } };
}

export const pickNumber: MissionRule<Record<string, never>, PickNumberState> = {
  id: "pickNumber",
  describe: (_params, state) =>
    state.current === null
      ? "On your turn, first flip one of the face-up number cards (your choice), then cut wires matching that number with a Dual or Solo Cut. When none are face up, they're all turned face up again. A number card is removed once its 4 wires are cut. If you have no wires matching any face-up number, skip your turn; the detonator doesn't advance."
      : `This turn's number card is ${state.current}: cut wires matching it.`,
  setup: (built) => ({ built, state: { faceUp: Array.from({ length: 12 }, (_, i) => i + 1), current: null } }),
  canCut: (declared, { state }) => {
    if (state.current === null) return "Flip a number card first.";
    return declared === state.current ? null : `This turn's cut must be a ${state.current}.`;
  },
  onTurnEnd: (_actor, { state }) => ({ state: { ...state, current: null } }),
  turnStatus: (viewer, { game, state }) => {
    if (state.current !== null || game.turn !== viewer || game.pendingAction) return undefined;
    return { mine: true, text: "Your turn: flip a face-up number card, then cut that value." };
  },
};
