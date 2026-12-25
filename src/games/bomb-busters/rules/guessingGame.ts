import type { BBGame } from "../../../types";
import { addLog, advanceDial, hasUncutWires, unwrapPublic } from "../engine";
import { createNumberDeck } from "./numberDeck";
import type { MissionRule } from "./types";

/**
 * Mission 29: each player holds number cards (2, or 3 for the player on the captain's right); the rest
 * are a face-down deck. Before each turn, the player to the active player's right plays one of their
 * cards face down. After the turn it's revealed: if the active player cut wires of that value this
 * turn, the detonator advances 1 space. The active player then takes the card.
 * - A value whose 4 wires are cut is discarded from hands and the deck.
 * - A player down to 1 card draws until they get a value that's still in play.
 * - Once only 1 value is left to cut, every number card is discarded and the step stops.
 * - A player with no wires left puts their cards under the deck (FAQ).
 * - With the Coffee Mug, the active player skips and takes the face-down card: the dial can't move (FAQ).
 * Cards are public data that the UI hides (honor system).
 */
export interface GuessingGameState {
  hands: Record<string, number[]>;
  deck: number[];
  /** The card played face down for this turn. */
  played: { by: string; value: number } | null;
  /** Blue values cut during the current turn. */
  cutThisTurn: number[];
  /** Only 1 value was left: the cards are gone. */
  over: boolean;
}

const stateOf = (game: BBGame) => game.ruleState.guessingGame as GuessingGameState;
const live = (game: BBGame, value: number) => !game.validated.includes(value);

/** Drop finished values, end the step at 1 value left, and refill hands down to 1 card. */
function upkeep(game: BBGame, state: GuessingGameState): GuessingGameState {
  if (state.over) return state;
  const valuesLeft = Object.keys(game.wireTotals.blue).map(Number).filter((value) => live(game, value));
  if (valuesLeft.length <= 1) return { ...state, hands: {}, deck: [], played: null, over: true };
  let deck = state.deck.filter((value) => live(game, value));
  const stands = unwrapPublic(game.stands);
  // FAQ: a player with no wires left puts their cards face down under the deck.
  game.playerOrder.forEach((uid) => {
    if (!hasUncutWires(stands[uid] ?? [])) deck = [...deck, ...(state.hands[uid] ?? []).filter((value) => live(game, value))];
  });
  const hands = Object.fromEntries(
    game.playerOrder.map((uid) => {
      if (!hasUncutWires(stands[uid] ?? [])) return [uid, []];
      const hand = (state.hands[uid] ?? []).filter((value) => live(game, value));
      // Down to 1 card: draw back up to 2. Dead cards were already discarded from the deck.
      while (hand.length < 2 && deck.length > 0) {
        hand.push(deck[0]);
        deck = deck.slice(1);
      }
      return [uid, hand];
    }),
  );
  return { ...state, hands, deck };
}

/** Who plays the face-down card for `active`'s turn: the nearest player to their right holding a card. */
export function guessGiver(game: BBGame, active: string = game.turn): string | null {
  const state = stateOf(game);
  if (state.over) return null;
  const order = game.playerOrder;
  for (let step = 1; step < order.length; step += 1) {
    const uid = order[(order.indexOf(active) - step + order.length * 2) % order.length];
    if ((state.hands[uid] ?? []).length > 0) return uid;
  }
  return null;
}

/** Whether the active player must wait for the face-down card before acting. */
export function awaitingGuessCard(game: BBGame): boolean {
  const state = stateOf(game);
  return game.phase === "playing" && !game.pendingAction && state.played === null && guessGiver(game) !== null;
}

export function playGuessCard(game: BBGame, uid: string, value: number): BBGame {
  const state = stateOf(game);
  if (!awaitingGuessCard(game)) throw new Error("No card is needed right now.");
  if (guessGiver(game) !== uid) throw new Error("It's not your card to play.");
  const hand = state.hands[uid] ?? [];
  const index = hand.indexOf(value);
  if (index === -1) throw new Error("You don't hold that card.");
  const hands = { ...state.hands, [uid]: [...hand.slice(0, index), ...hand.slice(index + 1)] };
  const next = upkeep(game, { ...state, hands, played: { by: uid, value } });
  return { ...game, ruleState: { ...game.ruleState, guessingGame: next } };
}

const WAIT = "Wait for the number card to be played face down.";

export const guessingGame: MissionRule<Record<string, never>, GuessingGameState> = {
  id: "guessingGame",
  describe: (_params, state) =>
    state.over
      ? "Only one value is left to cut: the last number card is discarded."
      : "At the start of each turn, the player to the right of the active player puts one of their number cards face down. The active player plays as usual, then the card is revealed: if they just cut wires of that value, the detonator advances 1 space. The active player then takes the card. A number card is discarded once its 4 wires are cut, and a player down to 1 card draws until they get a value that isn't all cut.",
  setup: (built, { random }) => {
    const order = built.game.playerOrder;
    let deck = createNumberDeck(random);
    const hands: Record<string, number[]> = {};
    order.forEach((uid, index) => {
      // The player on the captain's right (last in clockwise order) plays first, so gets 3.
      const count = index === order.length - 1 ? 3 : 2;
      hands[uid] = deck.slice(0, count);
      deck = deck.slice(count);
    });
    return { built, state: { hands, deck, played: null, cutThisTurn: [], over: false } };
  },
  canCut: (_declared, { game }) => (awaitingGuessCard(game) ? WAIT : null),
  canReveal: (_uid, { game }) => (awaitingGuessCard(game) ? WAIT : null),
  afterCut: (wire, { game, state }) => {
    const cutThisTurn = wire.color === "blue" && !state.cutThisTurn.includes(wire.sortKey) ? [...state.cutThisTurn, wire.sortKey] : state.cutThisTurn;
    return { state: upkeep(game, { ...state, cutThisTurn }) };
  },
  // Reveal the face-down card: a match advances the dial; then the active player takes it.
  onTurnEnd: (actor, { game, state }) => {
    if (!state.played) return { state: { ...state, cutThisTurn: [] } };
    const { value } = state.played;
    const hit = state.cutThisTurn.includes(value);
    const keeps = live(game, value);
    const hands = keeps ? { ...state.hands, [actor]: [...(state.hands[actor] ?? []), value] } : state.hands;
    const next = upkeep(game, { ...state, hands, played: null, cutThisTurn: [] });
    const text = hit
      ? `🔢 The face-down card was a ${value}, and @${actor}@ cut ${value}s: the detonator advances.`
      : `🔢 The face-down card was a ${value}.${keeps ? ` @${actor}@ takes it.` : ""}`;
    const logged = addLog(hit ? advanceDial(game) : game, text);
    return { game: logged, state: next };
  },
  turnStatus: (viewer, { game }) => {
    if (!awaitingGuessCard(game)) return undefined;
    return guessGiver(game) === viewer
      ? { mine: true, text: "Play one of your number cards face down for this turn." }
      : { mine: false, text: "Waiting for the number card to be played face down…" };
  },
};
