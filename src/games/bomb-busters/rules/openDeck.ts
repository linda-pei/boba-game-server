import type { BBGame } from "../../../types";
import { createNumberDeck } from "./numberDeck";
import type { MissionRule } from "./types";

/**
 * Mission 30: the mission audio runs the mission. The 12 number cards sit face down in a deck, and
 * the active player flips the next one when the audio says to; an empty deck is reshuffled.
 */
export interface OpenDeckState {
  deck: number[];
  /** Cards flipped so far, newest last. */
  flipped: number[];
}

export function flipOpenDeck(game: BBGame, random: () => number = Math.random): BBGame {
  const state = game.ruleState.openDeck as OpenDeckState;
  const deck = state.deck.length > 0 ? state.deck : createNumberDeck(random);
  const flipped = state.deck.length > 0 ? [...state.flipped, deck[0]] : [deck[0]];
  return { ...game, ruleState: { ...game.ruleState, openDeck: { deck: deck.slice(1), flipped } } };
}

export const openDeck: MissionRule<Record<string, never>, OpenDeckState> = {
  id: "openDeck",
  describe: () => "The audio runs this mission: when it says so, the active player flips the next number card or advances the detonator.",
  setup: (built, { random }) => ({ built, state: { deck: createNumberDeck(random), flipped: [] } }),
};
