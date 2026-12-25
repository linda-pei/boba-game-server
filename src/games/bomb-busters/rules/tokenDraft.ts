import type { BBDeclared, BBGame, BBHandWire } from "../../../types";
import { addBesideToken, describeDeclared, placeInfoToken, TOKENS_PER_VALUE, tokenOf, tokensLeft, unwrapPublic, wireMatches } from "../engine";
import type { MissionRule } from "./types";

/**
 * Missions 22 and 27: as soon as the first 2 yellow wires are cut, play pauses for a token draft.
 * Starting with the captain and going clockwise, each player takes one info token:
 * - "give" (22): any token still in the box, handed to the player on their left;
 * - "pick" (27): one of the tokens drawn at random (one per player) and laid face up, kept.
 * Whoever ends up with the token puts it in front of a matching uncut wire of their choice, or beside
 * their stand if they have none. Only their own client can check that, so it's a second step.
 */
export interface TokenDraftState {
  /** The box's tokens in a random order, drawn from when a "pick" draft starts. */
  bag: BBDeclared[];
  status: "waiting" | "drafting" | "done";
  /** Players still to take a token, in order. */
  queue: string[];
  /** "pick": the face-up tokens left to choose from. */
  offer: BBDeclared[];
  /** A token taken and waiting for its holder to place it. */
  holding: { uid: string; token: BBDeclared } | null;
}
type Params = { mode: "give" | "pick" };

const stateOf = (game: BBGame) => game.ruleState.tokenDraft as TokenDraftState;
const withState = (game: BBGame, state: TokenDraftState): BBGame => ({ ...game, ruleState: { ...game.ruleState, tokenDraft: state } });

const leftOf = (game: BBGame, uid: string) => game.playerOrder[(game.playerOrder.indexOf(uid) + 1) % game.playerOrder.length];

export const isDrafting = (game: BBGame) => (game.ruleState.tokenDraft as TokenDraftState | undefined)?.status === "drafting";

/** Who receives the token this player takes. */
export function draftRecipient(game: BBGame, uid: string, mode: Params["mode"]): string {
  return mode === "give" ? leftOf(game, uid) : uid;
}

/** "pick": draw one token per player from the box, in the bag's random order. */
function drawOffer(game: BBGame, bag: BBDeclared[]): BBDeclared[] {
  const offer: BBDeclared[] = [];
  for (const token of bag) {
    if (offer.length >= game.playerOrder.length) break;
    if (tokensLeft(game, token) > offer.filter((taken) => taken === token).length) offer.push(token);
  }
  return offer;
}

/** The next player in the queue takes a token (from the box, or from the face-up offer). */
export function takeDraftToken(game: BBGame, uid: string, token: BBDeclared, mode: Params["mode"]): BBGame {
  const state = stateOf(game);
  if (state.status !== "drafting") throw new Error("There's no token draft right now.");
  if (state.holding) throw new Error("Wait for the last token to be placed.");
  if (state.queue[0] !== uid) throw new Error("It's not your turn to take a token.");
  let offer = state.offer;
  if (mode === "pick") {
    const index = offer.indexOf(token);
    if (index === -1) throw new Error("That token isn't on offer.");
    offer = [...offer.slice(0, index), ...offer.slice(index + 1)];
  } else if (tokensLeft(game, token) === 0) {
    throw new Error(`There are no ${describeDeclared(token)} tokens left in the box.`);
  }
  return withState(game, { ...state, queue: state.queue.slice(1), offer, holding: { uid: draftRecipient(game, uid, mode), token } });
}

/** Uncut wires the held token could go in front of (matching, no token there yet). */
export function draftTargets(game: BBGame, uid: string, hand: BBHandWire[][], token: BBDeclared): number[] {
  const slots = unwrapPublic(game.stands)[uid]?.flat() ?? [];
  return hand.flat().flatMap((wire, index) => (!wire.cut && wireMatches(wire, token) && !slots[index]?.info ? [index] : []));
}

/** The holder places their token: in front of a matching wire, or (`flatIndex` null, none match) beside the stand. */
export function placeDraftToken(game: BBGame, uid: string, hand: BBHandWire[][], flatIndex: number | null): BBGame {
  const state = stateOf(game);
  if (state.holding?.uid !== uid) throw new Error("You have no token to place.");
  const { token } = state.holding;
  const targets = draftTargets(game, uid, hand, token);
  let next: BBGame;
  if (flatIndex === null) {
    if (targets.length > 0) throw new Error(`You have a ${describeDeclared(token)}: put the token in front of it.`);
    next = addBesideToken(game, uid, token);
  } else {
    if (!targets.includes(flatIndex)) throw new Error(`Put the token in front of one of your uncut ${describeDeclared(token)} wires.`);
    next = placeInfoToken(game, uid, flatIndex, tokenOf(token));
  }
  const done = state.queue.length === 0;
  return withState(next, { ...state, holding: null, status: done ? "done" : "drafting" });
}

const PAUSED = "Finish handing out the info tokens first.";

export const tokenDraft: MissionRule<Params, TokenDraftState> = {
  id: "tokenDraft",
  describe: ({ mode }, state) =>
    state.status === "done"
      ? "The info tokens have been handed out."
      : mode === "give"
        ? "As soon as the first 2 yellow wires are cut, each player, starting with the captain and going clockwise, chooses an info token and gives it to the player on their left. That player puts it in front of a matching wire, or beside their stand if they have none."
        : "As soon as the first 2 yellow wires are cut, as many random info tokens as there are players are laid out face up. Starting with the captain and going clockwise, each player takes one and puts it in front of a matching wire, or face up beside their stand if they have none.",
  setup: (built, { random }) => {
    const bag: BBDeclared[] = [...Array.from({ length: 12 }, (_, i) => i + 1), "yellow" as const].flatMap((value) => Array<BBDeclared>(TOKENS_PER_VALUE).fill(value));
    for (let i = bag.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      [bag[i], bag[j]] = [bag[j], bag[i]];
    }
    return { built, state: { bag, status: "waiting", queue: [], offer: [], holding: null } };
  },
  afterCut: (_wire, { game, params, state }) => {
    if (state.status !== "waiting" || game.cutCounts.yellow < 2) return { state };
    return { state: { ...state, status: "drafting", queue: [...game.playerOrder], offer: params.mode === "pick" ? drawOffer(game, state.bag) : [] } };
  },
  canCut: (_declared, { state }) => (state.status === "drafting" ? PAUSED : null),
  canReveal: (_uid, { state }) => (state.status === "drafting" ? PAUSED : null),
  canUseEquipment: (_uid, _cardId, { state }) => (state.status === "drafting" ? PAUSED : null),
  turnStatus: (viewer, { params, state }) => {
    if (state.status !== "drafting") return undefined;
    if (state.holding) {
      return state.holding.uid === viewer
        ? { mine: true, text: `Place your ${describeDeclared(state.holding.token)} info token: in front of a matching wire, or beside your stand.` }
        : { mine: false, text: "Waiting for the token to be placed…" };
    }
    if (state.queue[0] === viewer) {
      return { mine: true, text: params.mode === "give" ? "Choose an info token to give to the player on your left." : "Choose one of the face-up info tokens." };
    }
    return { mine: false, text: "Waiting for the info token draft…" };
  },
};
