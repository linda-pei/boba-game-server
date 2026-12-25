import type { BBGame } from "../../../types";
import { equipmentPool, nextTurn, unwrapPublic } from "../engine";
import { createNumberDeck } from "./numberDeck";
import type { MissionRule } from "./types";

/**
 * Mission 23: no equipment on the board. Instead, `deck` random equipment cards sit face down, and one
 * number card is face up. Its 4 wires must be cut together: a special action points at 4 wires anywhere
 * (no equipment, no Double Detector); if they're all that value they're cut, otherwise the bomb
 * explodes (see `declareGroupCut`). Until then, the top equipment card is discarded at the end of each
 * round (before the captain's turn). Once it's done, the rest of the deck goes onto the board, usable
 * right away.
 */
export interface ForwichState {
  value: number;
  /** Face-down equipment ids, top first. */
  deck: number[];
  done: boolean;
}
type Params = { deck: number };

/** Whether the turn passing on from `actor` ends a round (it reaches or passes the captain's seat). */
export function roundEnds(game: BBGame, actor: string): boolean {
  const order = game.playerOrder;
  const next = nextTurn(order, actor, unwrapPublic(game.stands));
  return order.indexOf(next) <= order.indexOf(actor);
}

export const forwich: MissionRule<Params, ForwichState> = {
  id: "forwich",
  describe: (_params, state) =>
    state.done
      ? `The four ${state.value}s are cut: the remaining equipment is face up and usable.`
      : `The 4 wires matching the number card (${state.value}) must be cut at the same time. Special action ("Identify all four"): point at the four ${state.value}s, without equipment or the Double Detector. If you're right they're cut; if not, the bomb explodes. Until then, at the end of each round, before the captain's turn, the top card of the equipment deck is discarded. Once it's done, every card left in the equipment deck is placed face up and usable right away.`,
  setup: (built, { mission, params, random }) => {
    const pool = equipmentPool(mission);
    for (let i = pool.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const value = createNumberDeck(random)[0];
    return { built: { ...built, game: { ...built.game, equipment: [] } }, state: { value, deck: pool.slice(0, params.deck), done: false } };
  },
  identifyValue: ({ state }) => (state.done ? null : state.value),
  canCut: (declared, { state }) =>
    !state.done && declared === state.value ? `The four ${state.value}s must be cut together: use "Identify all four".` : null,
  afterCut: (_wire, { game, state }) => {
    if (state.done || !game.validated.includes(state.value)) return { state };
    // Done: the rest of the deck goes onto the board, usable right away.
    const equipment = [...game.equipment, ...state.deck.map((id) => ({ id, unlocked: true, used: false }))];
    return { game: { ...game, equipment }, state: { ...state, deck: [], done: true } };
  },
  isEquipmentUnlocked: (_cardId, { state }) => (state.done ? true : undefined),
  // The round ends when the turn passes back around to (or past) the captain's seat.
  onTurnEnd: (actor, { game, state }) => {
    if (state.done || state.deck.length === 0 || !roundEnds(game, actor)) return { state };
    return { state: { ...state, deck: state.deck.slice(1) } };
  },
};
