import type { BBGame, BBHandWire } from "../../../types";
import { addLog, placeInfoToken, tokenOf, unwrapPublic, wireMatches } from "../engine";
import { roundEnds } from "./forwich";
import { createNumberDeck } from "./numberDeck";
import type { MissionRule } from "./types";

/**
 * Mission 39: no equipment. One number card is face up, and its 4 wires must be cut together with
 * "Identify all four" (pointing anywhere, even if you hold none; a miss explodes). Until then, at
 * the end of each round the face-up card is discarded and the top card of the 8-card deck replaces
 * it (the user's ruling). Afterwards, the rest of
 * the deck is dealt out (captain first, clockwise) and each player puts an info token in front of a
 * wire matching each card they got; a card they can't match is ignored (FAQ).
 */
export interface NobleWiresState {
  value: number;
  deck: number[];
  done: boolean;
  /** Number cards dealt after the identify, still to be turned into info tokens. */
  dealt: Record<string, number[]>;
  /** The number card discarded at the end of the last round, so the change is easy to see. */
  discarded?: number | null;
}

const stateOf = (game: BBGame) => game.ruleState.nobleWires as NobleWiresState;

/** Uncut wires a dealt card could mark (matching, no token yet). */
export function nobleTargets(game: BBGame, uid: string, hand: BBHandWire[][], value: number): number[] {
  const slots = unwrapPublic(game.stands)[uid]?.flat() ?? [];
  return hand.flat().flatMap((wire, index) => (!wire.cut && wireMatches(wire, value) && !slots[index]?.info ? [index] : []));
}

/** Turn a dealt card into an info token in front of a matching wire, or (`flatIndex` null, none match) drop it. */
export function placeNobleToken(game: BBGame, uid: string, hand: BBHandWire[][], value: number, flatIndex: number | null): BBGame {
  const state = stateOf(game);
  const mine = state.dealt[uid] ?? [];
  const at = mine.indexOf(value);
  if (at === -1) throw new Error("You don't have that number card.");
  const targets = nobleTargets(game, uid, hand, value);
  let next = game;
  if (flatIndex === null) {
    if (targets.length > 0) throw new Error(`You have a ${value}: put the token in front of it.`);
  } else {
    if (!targets.includes(flatIndex)) throw new Error(`Put the token in front of one of your uncut ${value}s.`);
    next = placeInfoToken(game, uid, flatIndex, tokenOf(value));
  }
  const dealt = { ...state.dealt, [uid]: [...mine.slice(0, at), ...mine.slice(at + 1)] };
  return { ...next, ruleState: { ...next.ruleState, nobleWires: { ...state, dealt } } };
}

export const nobleWires: MissionRule<Record<string, never>, NobleWiresState> = {
  id: "nobleWires",
  describe: (_params, state) =>
    state.done
      ? `The four ${state.value}s are cut. Mark your wires for the number cards you were dealt.`
      : `The 4 wires matching the number card (${state.value}) must be cut at the same time. Special action ("Identify all four"): point at and cut the four ${state.value}s, even if you don't have any of them. If you fail, the bomb explodes. Until then, at the end of each round, before the captain's turn, the number card is discarded and the next card from the number deck replaces it.`,
  setup: (built, { random }) => {
    const numbers = createNumberDeck(random);
    return { built, state: { value: numbers[0], deck: numbers.slice(1, 9), done: false, dealt: {} } };
  },
  identifyValue: ({ state }) => (state.done ? null : state.value),
  canCut: (declared, { state }) =>
    !state.done && declared === state.value ? `The four ${state.value}s must be cut together: use "Identify all four".` : null,
  afterCut: (_wire, { game, state }) => {
    if (state.done || !game.validated.includes(state.value)) return { state };
    // Deal the rest of the deck, captain first, clockwise.
    const dealt: Record<string, number[]> = Object.fromEntries(game.playerOrder.map((uid) => [uid, []]));
    state.deck.forEach((card, index) => dealt[game.playerOrder[index % game.playerOrder.length]].push(card));
    return { state: { ...state, deck: [], done: true, dealt } };
  },
  onTurnEnd: (actor, { game, state }) => {
    if (state.done || !roundEnds(game, actor)) return { state };
    // The face-up card is discarded and the next deck card takes its place. A card whose value
    // already has a wire cut can't be cut four at once, so it's discarded too.
    const at = state.deck.findIndex((card) => !(game.cutCounts.blue[card] ?? 0));
    if (at === -1) return { state };
    const value = state.deck[at];
    const deck = state.deck.slice(at + 1);
    const skipped = at > 0 ? ` (${state.deck.slice(0, at).join(", ")} skipped: already partly cut)` : "";
    const text = `🗑️ End of the round: the ${state.value} number card is discarded. The new number card is ${value}${skipped}; ${deck.length} left in the deck.`;
    return { game: addLog(game, text), state: { ...state, value, deck, discarded: state.value } };
  },
};
