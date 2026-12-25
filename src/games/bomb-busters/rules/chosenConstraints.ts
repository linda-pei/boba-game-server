import type { BBGame } from "../../../types";
import { CONSTRAINTS, NUMBER_CONSTRAINTS, type ConstraintId } from "./constraints";
import type { MissionRule } from "./types";

/**
 * Mission 31: during setup, starting with the captain and going clockwise, each player picks one of
 * constraint cards A–E and must follow it. A player who can't follow it at the start of their turn
 * flips it face down and plays normally for the rest of the mission, even if Walkie-Talkies later
 * bring a wire that fits it (FAQ). Leftover cards are discarded.
 */
export interface ChosenConstraintsState {
  picks: Record<string, ConstraintId>;
  /** Players whose card is face down. */
  flipped: string[];
  /** Players still to pick, in order. */
  queue: string[];
  offer: ConstraintId[];
}

const WAIT = "Wait until everyone has picked a constraint card.";

export function pickConstraint(game: BBGame, uid: string, id: ConstraintId): BBGame {
  const state = game.ruleState.chosenConstraints as ChosenConstraintsState;
  if (state.queue[0] !== uid) throw new Error("It's not your turn to pick a constraint.");
  if (!state.offer.includes(id)) throw new Error("That card isn't on offer.");
  const next: ChosenConstraintsState = {
    ...state,
    picks: { ...state.picks, [uid]: id },
    queue: state.queue.slice(1),
    offer: state.offer.filter((card) => card !== id),
  };
  return { ...game, ruleState: { ...game.ruleState, chosenConstraints: next } };
}

export const chosenConstraints: MissionRule<Record<string, never>, ChosenConstraintsState> = {
  id: "chosenConstraints",
  describe: () =>
    "Each player must follow the constraint card they picked. If you can't follow it at the start of your turn, flip it face down: you play normally for the rest of the game.",
  setup: (built) => ({ built, state: { picks: {}, flipped: [], queue: [...built.game.playerOrder], offer: [...NUMBER_CONSTRAINTS] } }),
  constraintFor: (uid, { state }) => (state.flipped.includes(uid) ? null : (state.picks[uid] ?? null)),
  canCut: (_declared, { state }) => (state.queue.length > 0 ? WAIT : null),
  canReveal: (_uid, { state }) => (state.queue.length > 0 ? WAIT : null),
  cantPlay: {
    label: "Can't follow my constraint: flip it",
    allowed: (uid, _hand, { state, noLegalMove }) => noLegalMove && state.queue.length === 0 && Boolean(state.picks[uid]) && !state.flipped.includes(uid),
    apply: (uid, { state }) => ({
      state: { ...state, flipped: [...state.flipped, uid] },
      endTurn: false,
      log: `🔄 @${uid}@ can't follow constraint ${state.picks[uid]} (${CONSTRAINTS[state.picks[uid]].text.replace(/\.$/, "")}) and flips it face down.`,
    }),
  },
  turnStatus: (viewer, { state }) => {
    if (state.queue.length === 0) return undefined;
    return state.queue[0] === viewer ? { mine: true, text: "Pick your constraint card." } : { mine: false, text: "Waiting for constraint cards to be picked…" };
  },
};
