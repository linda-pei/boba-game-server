import type { BBGame } from "../../../types";
import { advanceDial } from "../engine";
import { CONSTRAINTS, NUMBER_CONSTRAINTS, type ConstraintId } from "./constraints";
import type { MissionRule } from "./types";

/**
 * Mission 34 (3+ players): the Captain card is dealt at random among the character cards, and its
 * holder is secretly the weakest link. Constraint cards A–E are dealt face down, one each; only the
 * weakest link's applies. While roles are hidden, nobody has a Double Detector.
 * - If the weakest link can't follow their constraint, the dial advances 2 and everything is revealed.
 * - At the start of their turn, another player may name the weakest link and their constraint: wrong
 *   costs 1 dial space; right reveals everything.
 * Once revealed, constraints are discarded and Double Detectors are usable. Roles are public data the
 * UI hides (honor system).
 */
export interface WeakestLinkState {
  weakest: string;
  constraints: Record<string, ConstraintId>;
  revealed: boolean;
  /** The current player already made an accusation this turn. */
  accused: boolean;
}

const stateOf = (game: BBGame) => game.ruleState.weakestLink as WeakestLinkState;

/** Reveal the roles: constraints are discarded and every Double Detector becomes usable. */
function reveal(game: BBGame, state: WeakestLinkState): BBGame {
  const characters = Object.fromEntries(game.playerOrder.map((uid) => [uid, { used: false }]));
  return { ...game, characters, ruleState: { ...game.ruleState, weakestLink: { ...state, revealed: true } } };
}

/** At the start of your turn: name the weakest link and their constraint. */
export function accuseWeakestLink(game: BBGame, uid: string, suspect: string, card: ConstraintId): { game: BBGame; right: boolean } {
  const state = stateOf(game);
  if (state.revealed) throw new Error("The weakest link is already known.");
  if (game.turn !== uid || game.phase !== "playing" || game.pendingAction || game.pendingSwap) throw new Error("Accuse at the start of your turn.");
  if (state.accused) throw new Error("You already made a guess this turn.");
  if (suspect === uid || !game.playerOrder.includes(suspect)) throw new Error("Name a teammate.");
  const right = suspect === state.weakest && state.constraints[suspect] === card;
  if (right) return { game: reveal(game, state), right };
  return { game: { ...advanceDial(game), ruleState: { ...game.ruleState, weakestLink: { ...state, accused: true } } }, right };
}

export const weakestLink: MissionRule<Record<string, never>, WeakestLinkState> = {
  id: "weakestLink",
  describe: (_params, state) =>
    state.revealed
      ? "The weakest link is known: no more constraints, and Double Detectors are back."
      : "The character cards are hidden, so nobody has a Double Detector. Whoever was dealt the Captain card is secretly the weakest link: only they follow their constraint card, every turn, without saying so; everyone else ignores theirs. If the weakest link can't play because of it, the detonator advances 2 spaces and all the cards are revealed. At the start of your turn, you may name the weakest link and describe their constraint, without consulting the others: if you're wrong about either, the detonator advances 1 space; if you're right, all character cards are revealed, the constraints are discarded and Double Detectors work again.",
  setup: (built, { random }) => {
    const order = built.game.playerOrder;
    if (order.length < 3) throw new Error("This mission needs at least 3 players.");
    const weakest = order[Math.floor(random() * order.length)];
    const cards = [...NUMBER_CONSTRAINTS];
    for (let i = cards.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      [cards[i], cards[j]] = [cards[j], cards[i]];
    }
    const characters = Object.fromEntries(order.map((uid) => [uid, { used: false, removed: true }]));
    return {
      built: { ...built, game: { ...built.game, characters } },
      state: { weakest, constraints: Object.fromEntries(order.map((uid, index) => [uid, cards[index]])), revealed: false, accused: false },
    };
  },
  constraintFor: (uid, { state }) => (!state.revealed && uid === state.weakest ? state.constraints[uid] : null),
  onTurnEnd: (_actor, { state }) => ({ state: { ...state, accused: false } }),
  cantPlay: {
    label: "I can't follow my constraint",
    allowed: (uid, _hand, { state, noLegalMove }) => noLegalMove && !state.revealed && uid === state.weakest,
    apply: (uid, { game, state }) => {
      const dialed = advanceDial(advanceDial(game));
      const revealed = reveal(dialed, state);
      return {
        game: revealed,
        state: { ...state, revealed: true },
        endTurn: false,
        log: `💥 @${uid}@ was the weakest link and couldn't follow constraint ${state.constraints[uid]} (${CONSTRAINTS[state.constraints[uid]].text.replace(/\.$/, "")}): the detonator advances 2, and all roles are revealed.`,
      };
    },
  },
};
