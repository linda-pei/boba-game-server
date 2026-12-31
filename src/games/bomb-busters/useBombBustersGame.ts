import { useEffect, useState } from "react";
import { doc, onSnapshot, runTransaction, writeBatch, type DocumentReference, type Transaction } from "firebase/firestore";
import { db } from "../../firebase";
import type { BBDeclared, BBDetector, BBGame, BBHand, BBHandWire, BBInfoToken, BBPendingAction, Room } from "../../types";
import {
  addLog,
  canDeclare,
  canRevealRed,
  canRewind,
  describeDeclared,
  describeWire,
  advanceDial,
  addBesideToken,
  besideTokensOf,
  describeToken,
  hasDoubleDetector,
  isMarkedSlot,
  isXSlot,
  locateSlot,
  loseMission,
  missingValues,
  tokensLeft,
  matchedValue,
  FALSE_BOTTOM,
  drawExtraEquipment,
  refreshEquipment,
  nextCaptainOrder,
  areAdjacent,
  sameValue,
  swapIntoHand,
  wrapPublic,
  wireMatches,
  placeInfoToken,
  revealExplodedWire,
  resolveDualCut,
  rewind,
  soloCutIndices,
  onOneStand,
  uncutOnStand,
  unwrapHand,
  unwrapPublic,
  wrapHand,
  type BuiltMission,
} from "./engine";
import { getMission } from "./missions";
import { designateBatCutter, revealBatCard } from "./rules/batRadar";
import type { ConstraintId } from "./rules/constraints";
import { pickConstraint } from "./rules/chosenConstraints";
import { flippedIndex } from "./rules/flippedWire";
import { placeNobleToken } from "./rules/nobleWires";
import { placeArrow } from "./rules/pointedSequence";
import { swapConstraint } from "./rules/sharedConstraint";
import { rewindForTripwire } from "./rules/tripwires";
import { accuseWeakestLink } from "./rules/weakestLink";
import { playGuessCard } from "./rules/guessingGame";
import { flipOpenDeck, type OpenDeckState } from "./rules/openDeck";
import { pauseAudio, resumeAudio, startAudio, type AudioTimerState } from "./rules/audioTimer";
import { flipNumberCard, playableNumbers, type PickNumberState } from "./rules/pickNumber";
import { draftRecipient, placeDraftToken, takeDraftToken, type TokenDraftState } from "./rules/tokenDraft";
import {
  buildMissionWithRules,
  cutWithRules,
  deadlyCheck,
  endTurnEffects,
  equipmentUnlockCheck,
  finishTurnWithRules,
  applyCantPlay,
  cantPlayOption,
  ruleCanCut,
  ruleCanClaimTurn,
  ruleCanPointAt,
  ruleCanReveal,
  ruleCanSolo,
  ruleCanUseDoubleDetector,
  ruleIdentifyValue,
  ruleFailDial,
  ruleFailPlacesToken,
  ruleLockedSlot,
  ruleLossReason,
  startPlayWithRules,
  ruleCanUseEquipment,
  ruleInfoToken,
  rulePostItOnCut,
  ruleSwapDiscardsTokens,
  setupInfoPolicy,
  unlockableTotals,
  wrongGuessLoss,
  wrongGuessToken,
} from "./rules";

/** Log entries store `@uid@` mentions; the UI swaps in player names. */
export const mention = (uid: string) => `@${uid}@`;

export function useBombBustersGame(roomCode: string | undefined) {
  const [game, setGame] = useState<BBGame | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!roomCode) return;
    return onSnapshot(doc(db, "games", roomCode), (snapshot) => {
      setGame(snapshot.exists() ? (snapshot.data() as BBGame) : null);
      setLoading(false);
    });
  }, [roomCode]);

  return { game, loading: roomCode ? loading : false };
}

export function useBombBustersHand(roomCode: string | undefined, uid: string | null) {
  const [hand, setHand] = useState<BBHandWire[][] | null>(null);

  useEffect(() => {
    if (!roomCode || !uid) return;
    return onSnapshot(doc(db, "games", roomCode, "hands", uid), (snapshot) => {
      setHand(snapshot.exists() ? unwrapHand((snapshot.data() as BBHand).stands) : null);
    });
  }, [roomCode, uid]);

  return hand;
}

function writeMission(batch: ReturnType<typeof writeBatch>, roomCode: string, built: BuiltMission) {
  batch.set(doc(db, "games", roomCode), built.game);
  Object.entries(built.hands).forEach(([uid, stands]) => {
    const hand: BBHand = { ownerUid: uid, stands: wrapHand(stands) };
    batch.set(doc(db, "games", roomCode, "hands", uid), hand);
  });
}

export async function startBombBustersGame(roomCode: string, room: Room, missionId = 1): Promise<void> {
  const joined = Object.entries(room.players)
    .sort(([, first], [, second]) => first.order - second.order)
    .map(([uid]) => uid);
  // The first captain is random; seats stay in join order (clockwise).
  const captainIndex = Math.floor(Math.random() * joined.length);
  const playerOrder = [...joined.slice(captainIndex), ...joined.slice(0, captainIndex)];

  const built = buildMissionWithRules(playerOrder, getMission(missionId));
  const batch = writeBatch(db);
  writeMission(batch, roomCode, built);
  batch.update(doc(db, "rooms", roomCode), { status: "in-progress" });
  await batch.commit();
}

async function readGameAndHand(transaction: Transaction, roomCode: string, uid: string) {
  const gameRef = doc(db, "games", roomCode);
  const handRef = doc(db, "games", roomCode, "hands", uid);
  const [gameSnap, handSnap] = await Promise.all([transaction.get(gameRef), transaction.get(handRef)]);
  if (!gameSnap.exists() || !handSnap.exists()) throw new Error("Bomb Busters game not found.");
  return {
    gameRef,
    handRef,
    game: gameSnap.data() as BBGame,
    hand: unwrapHand((handSnap.data() as BBHand).stands),
  };
}

/** The whole stand (cut wires included) that holds this flat slot. */
function standOf(hand: BBHandWire[][], flatIndex: number): BBHandWire[] {
  return hand[locateSlot(hand, flatIndex).stand];
}

/**
 * A cut that ends the mission turns the cut wire(s) face up for everyone, whatever their color.
 * `hand` and `handRef` are the stand owner's (`uid`); does nothing unless `game` is lost.
 */
function revealOnLoss(transaction: Transaction, handRef: DocumentReference, hand: BBHandWire[][], game: BBGame, uid: string, slots: number[]): BBGame {
  if (game.phase !== "mission-lost" || slots.length === 0) return game;
  const wires = hand.flat();
  transaction.update(handRef, { stands: wrapHand(slots.reduce((next, slot) => cutInHand(next, slot), hand)) });
  return slots.reduce((next, slot) => revealExplodedWire(next, uid, slot, wires[slot]), game);
}

function cutInHand(hand: BBHandWire[][], flatIndex: number): BBHandWire[][] {
  let index = 0;
  return hand.map((stand) =>
    stand.map((wire) => {
      const isTarget = index === flatIndex;
      index += 1;
      return isTarget ? { ...wire, cut: true } : wire;
    }),
  );
}

/**
 * Setup: every player, at the same time, points info tokens at their wires — normally one, on a blue
 * wire, showing its value. A rule may change that (e.g. Red Herring places 2 fake tokens, choosing a
 * value that must not match the wire, never on red). `fakeValue` is the chosen value for fake tokens.
 * Mission 22 puts tokens beside the stand instead: `flatIndex` null with `fakeValue` the value the
 * player doesn't hold, or with no value to stop early (no other value is missing).
 */
export async function placeSetupInfo(roomCode: string, uid: string, flatIndex: number | null, fakeValue?: BBDeclared): Promise<void> {
  await runTransaction(db, async (transaction) => {
    const { gameRef, game, hand } = await readGameAndHand(transaction, roomCode, uid);
    if (game.phase !== "setup-info") throw new Error("Setup is over.");
    const done = game.setupDone ?? [];
    if (done.includes(uid)) throw new Error("You've already placed your info tokens.");
    const policy = setupInfoPolicy(game, uid);
    const wires = hand.flat();

    let next = game;
    let finishedEarly = false;
    if (policy.beside) {
      if (flatIndex !== null) throw new Error("These tokens go beside your stand.");
      const missing = missingValues(wires).filter((value) => !besideTokensOf(game, uid).includes(value) && tokensLeft(game, value) > 0);
      if (fakeValue === undefined) {
        if (missing.length > 0) throw new Error(`You can still place a token: you have no ${missing.map(describeDeclared).join(", ")}.`);
        finishedEarly = true;
        next = addLog(next, `${mention(uid)} has no other values to show.`);
      } else {
        if (!missing.includes(fakeValue)) throw new Error(`You can't place a ${describeDeclared(fakeValue)} token beside your stand.`);
        next = addLog(addBesideToken(next, uid, fakeValue), `${mention(uid)} has no ${describeDeclared(fakeValue)}${fakeValue === "yellow" ? " wires" : "s"}.`);
      }
    } else if (flatIndex === null) {
      if (policy.value !== undefined) {
        // A forced token with no matching wire goes face up beside the stand (public information).
        if (wires.some((wire) => wire.color === "blue" && wire.sortKey === policy.value)) throw new Error(`Point it at one of your ${policy.value}s.`);
        next = addLog(addBesideToken(next, uid, policy.value), `${mention(uid)} has no ${policy.value}s.`);
      } else {
        // Only allowed when you have no blue wires at all (real tokens).
        const xSlots = unwrapPublic(game.stands)[uid].flat();
        if (policy.fake || wires.some((wire, i) => wire.color === "blue" && xSlots[i]?.mark !== "x")) throw new Error("Choose one of your wires.");
        next = addLog(next, `${mention(uid)} has no blue wires to mark.`);
      }
    } else {
      const wire = wires[flatIndex];
      const slot = unwrapPublic(game.stands)[uid].flat()[flatIndex];
      if (!wire) throw new Error("Choose one of your wires.");
      if (slot?.info) throw new Error("That wire already has an info token.");
      if (slot?.mark === "flipped") throw new Error("You can't see your flipped wire.");
      if (slot?.mark === "x") throw new Error("The X token already sits in front of that wire.");
      if (policy.fake) {
        if (wire.color === "red") throw new Error("Fake info tokens can't go in front of a red wire.");
        if (fakeValue === undefined) throw new Error("Choose the value to show.");
        const matches = fakeValue === "yellow" ? wire.color === "yellow" : wire.color === "blue" && wire.sortKey === fakeValue;
        if (matches) throw new Error("A fake info token must not match its wire.");
        const token = fakeValue === "yellow" ? { color: "yellow" as const } : { color: "blue" as const, value: fakeValue };
        next = addLog(placeInfoToken(next, uid, flatIndex, token), `${mention(uid)} placed an info token.`);
      } else {
        if (wire.color !== "blue") throw new Error("Setup info tokens go on a blue wire.");
        if (policy.value !== undefined && wire.sortKey !== policy.value) throw new Error(`Your token is a ${policy.value}: point it at a ${policy.value}.`);
        const token = ruleInfoToken(game, wire, standOf(hand, flatIndex));
        if (!token) throw new Error("No info token can go in front of that wire.");
        next = addLog(placeInfoToken(next, uid, flatIndex, token), `${mention(uid)} placed an info token (${describeToken(token)}).`);
      }
    }

    const placed = { ...(game.setupPlaced ?? {}), [uid]: ((game.setupPlaced ?? {})[uid] ?? 0) + 1 };
    const finished = finishedEarly || (flatIndex === null && !policy.beside) || placed[uid] >= policy.count;
    const setupDone = finished ? [...done, uid] : done;
    const allDone = setupDone.length >= game.playerOrder.length;
    const updated = { ...next, setupPlaced: placed, setupDone };
    transaction.set(gameRef, allDone ? startPlayWithRules(updated) : { ...updated, phase: "setup-info", turn: game.captain });
  });
}

const DETECTOR_SLOTS: Record<Exclude<BBDetector, "super">, number> = { none: 1, double: 2, triple: 3 };
const DETECTOR_EQUIPMENT: Partial<Record<BBDetector, number>> = { triple: 3, super: 5 };
const X_OR_Y_RAY = 10;

function spendEquipment(game: BBGame, id: number, uid: string): BBGame {
  const objection = ruleCanUseEquipment(game, uid, id);
  if (objection) throw new Error(objection);
  const card = game.equipment.find((item) => item.id === id);
  if (!card) throw new Error("That equipment isn't on the board this mission.");
  if (!card.unlocked) throw new Error("That equipment isn't unlocked yet.");
  if (card.used) throw new Error("That equipment has already been used.");
  return { ...game, equipment: game.equipment.map((item) => (item.id === id ? { ...item, used: true } : item)) };
}

/**
 * Dual Cut, step 1: the active player points at a teammate's wire(s) and names a value.
 * Detectors point at more wires on one stand (Double: 2, Triple: 3, Super: the whole stand holding
 * `slots[0]`); the X or Y Ray names a second value.
 */
export async function declareDualCut(
  roomCode: string,
  uid: string,
  target: string,
  slots: number[],
  declared: BBDeclared,
  detector: BBDetector = "none",
  alsoDeclared?: BBDeclared,
): Promise<void> {
  await runTransaction(db, async (transaction) => {
    const { gameRef, game, hand } = await readGameAndHand(transaction, roomCode, uid);
    if (game.phase !== "playing" || game.turn !== uid || game.pendingAction || game.pendingSwap) throw new Error("It's not your turn.");
    if (target === uid || !game.playerOrder.includes(target)) throw new Error("Point at a teammate's wire.");
    const values = alsoDeclared === undefined ? [declared] : [declared, alsoDeclared];
    if (alsoDeclared !== undefined && alsoDeclared === declared) throw new Error("Name two different values.");
    const usable = (value: BBDeclared) => hand.flat().some((wire, index) => !wire.cut && wireMatches(wire, value) && !ruleLockedSlot(game, uid, index));
    // Mission 38: naming a value you don't visibly hold claims your flipped wire is that value.
    const flipped = flippedIndex(game, uid) !== -1 && alsoDeclared === undefined && !usable(declared);
    if (flipped && detector !== "none") throw new Error("No detectors when cutting your flipped wire.");
    if (!flipped && !canDeclare(hand, values)) throw new Error("You can only name values you hold.");
    for (const value of values) {
      const objection = ruleCanCut(game, value);
      if (objection) throw new Error(objection);
      // Your own matching wire gets cut too, so it can't be one a rule locks (e.g. 35's X wire).
      if (!flipped && !usable(value)) throw new Error(`Your ${describeDeclared(value)} can't be cut yet.`);
    }
    // FAQ: detectors (the Double Detector too) only name numbers 1–12, never yellow.
    if (detector !== "none" && values.includes("yellow")) throw new Error("Detectors can't name yellow.");

    const targetStands = unwrapPublic(game.stands)[target];
    const targetSlots = targetStands.flat();
    if (slots.some((slot) => !targetSlots[slot])) throw new Error("No such wire.");
    if (detector === "super" && slots.length === 0) throw new Error("Point at a stand.");
    // The Super Detector skips wires that can't be pointed at (X wires, a constraint's wires).
    const pointed =
      detector === "super" ? uncutOnStand(targetStands, slots[0]).filter((slot) => !isXSlot(targetStands, slot) && !ruleCanPointAt(game, target, slot)) : slots;
    if (detector !== "super" && (new Set(pointed).size !== pointed.length || pointed.length !== DETECTOR_SLOTS[detector])) {
      throw new Error(`Point at ${DETECTOR_SLOTS[detector]} wire${DETECTOR_SLOTS[detector] === 1 ? "" : "s"}.`);
    }
    if (!onOneStand(targetStands, pointed)) throw new Error("Point at wires on one stand.");
    // Mission 20: equipment (detectors, X or Y Ray) ignores X wires; a plain Dual Cut may point at one.
    if ((detector !== "none" || alsoDeclared !== undefined) && pointed.some((slot) => isXSlot(targetStands, slot))) {
      throw new Error("Equipment can't point at an X wire.");
    }
    for (const slot of pointed) {
      const objection = ruleCanPointAt(game, target, slot);
      if (objection) throw new Error(objection);
    }
    if (pointed.length === 0 || pointed.some((slot) => !targetSlots[slot] || targetSlots[slot].cut)) throw new Error("That wire is already cut.");

    let next = game;
    if (detector === "double") {
      const constrained = ruleCanUseDoubleDetector(game, uid);
      if (constrained) throw new Error(constrained);
      if (!hasDoubleDetector(game, uid)) throw new Error(game.characters[uid]?.removed ? "You have no Double Detector this mission." : "Your Double Detector is used up.");
      next = { ...next, characters: { ...next.characters, [uid]: { used: true } } };
    }
    const detectorCard = DETECTOR_EQUIPMENT[detector];
    if (detectorCard) next = spendEquipment(next, detectorCard, uid);
    if (alsoDeclared !== undefined) next = spendEquipment(next, X_OR_Y_RAY, uid);

    const where = detector === "super" ? "stand" : `wire ${pointed.map((slot) => `#${slot + 1}`).join(" / ")}`;
    const what = values.map(describeDeclared).join(" or ");
    const tool = detector === "none" ? "" : ` (${detector[0].toUpperCase()}${detector.slice(1)} Detector)`;
    transaction.set(
      gameRef,
      addLog(
        {
          ...next,
          phase: "resolving",
          pendingAction: {
            kind: "dual-cut",
            by: uid,
            target,
            slots: pointed,
            declared,
            ...(alsoDeclared !== undefined ? { alsoDeclared } : {}),
            detector,
            ...(flipped ? { flipped: true } : {}),
          },
        },
        `${mention(uid)} asks if ${mention(target)}'s ${where} has ${what}${tool}.`,
      ),
    );
  });
}

export type ResolveResult =
  | { status: "done" }
  | { status: "needs-choice"; choose: "cut" | "info" | "own"; options: number[] };

/**
 * Dual Cut, step 2 — runs on the target's client, which is the only one that can read their stand.
 * `choice` is a flat slot index, needed when the rules let the target pick (two matches, or where to
 * put the info token after a failed Double Detector). When several wires were pointed at, the target
 * always confirms by clicking, even with a single option, so the speed of the reply gives nothing away.
 */
export async function resolveDualCutAsTarget(roomCode: string, uid: string, choice?: number): Promise<ResolveResult> {
  return runTransaction(db, async (transaction): Promise<ResolveResult> => {
    const { gameRef, handRef, game, hand } = await readGameAndHand(transaction, roomCode, uid);
    const pending = game.pendingAction;
    if (game.phase !== "resolving" || pending?.kind !== "dual-cut" || pending.target !== uid) return { status: "done" };

    const wires = hand.flat();
    const values = pending.alsoDeclared === undefined ? [pending.declared] : [pending.declared, pending.alsoDeclared];
    const mustConfirm = pending.slots.length > 1;
    const needsChoice = (options: number[]) => (options.length > 1 || mustConfirm) && (choice === undefined || !options.includes(choice));
    const outcome = resolveDualCut(pending.slots.map((slot) => wires[slot]), values, deadlyCheck(game));

    if (outcome.result === "explode") {
      if (game.stabilized) {
        transaction.set(gameRef, finishTurnWithRules(addLog(game, `🛡️ The Stabilizer held: ${mention(pending.by)} hit a red wire, but the bomb didn't explode.`), pending.by));
      } else {
        const lost = revealOnLoss(transaction, handRef, hand, loseMission(game, "A red wire was cut."), uid, pending.slots);
        transaction.set(gameRef, addLog(lost, `💥 ${mention(pending.by)} cut a red wire.`));
      }
      return { status: "done" };
    }

    if (outcome.result === "success") {
      const options = outcome.matching.map((index) => pending.slots[index]);
      if (needsChoice(options)) return { status: "needs-choice", choose: "cut", options };
      const slot = choice !== undefined && options.includes(choice) ? choice : options[0];
      transaction.update(handRef, { stands: wrapHand(cutInHand(hand, slot)) });
      const next = cutWithRules(game, uid, slot, wires[slot]);
      const ownCut = { kind: "own-cut" as const, by: pending.by, declared: matchedValue(wires[slot], values), ...(pending.flipped ? { flipped: true } : {}) };
      transaction.set(
        gameRef,
        addLog(
          { ...next, pendingAction: ownCut },
          `✂️ ${mention(pending.by)} dual cut ${mention(uid)}'s ${describeWire(wires[slot])}.`,
        ),
      );
      return { status: "done" };
    }

    // Mission 38: a flipped-wire cut that misses explodes the bomb.
    if (pending.flipped) {
      transaction.set(gameRef, addLog(revealOnLoss(transaction, handRef, hand, loseMission(game, "The captain's flipped-wire cut missed."), uid, pending.slots), `💥 ${mention(pending.by)} guessed ${describeDeclared(pending.declared)} for their flipped wire, but ${mention(uid)}'s wire didn't match.`));
      return { status: "done" };
    }
    const options = outcome.infoCandidates.map((index) => pending.slots[index]);
    if (needsChoice(options)) return { status: "needs-choice", choose: "info", options };
    const slot = choice !== undefined && options.includes(choice) ? choice : options[0];
    // Say what was guessed, then what the marked wire really was.
    const guessed = `${mention(pending.by)} guessed ${values.map(describeDeclared).join(" or ")}`;
    const fatal = wrongGuessLoss(game, pending.by, uid);
    if (fatal) {
      transaction.set(gameRef, addLog(revealOnLoss(transaction, handRef, hand, loseMission(game, fatal), uid, pending.slots), `💥 ${guessed} and missed. ${fatal}`));
      return { status: "done" };
    }
    // A rule may swap the token (even/odd, ×N, Red Herring's fake one) or allow none (constraint H,
    // ×N can't show 4).
    const shown = ruleInfoToken(game, wires[slot], standOf(hand, slot));
    const token = (shown && ruleFailPlacesToken(game, pending.by) && wrongGuessToken(game, wires[slot], pending.declared, uid, shown)) || null;
    // The log says only what the table learns: what the placed token shows.
    const truthful = Boolean(token && !token.parity && token.count === undefined && wireMatches(wires[slot], token.color === "yellow" ? "yellow" : token.value!));
    const learned = truthful
      ? `a ${describeWire(wires[slot])}`
      : token?.parity
        ? token.parity
        : token?.count !== undefined
          ? `marked ×${token.count}`
          : null;
    const actual = mustConfirm
      ? `none of ${mention(uid)}'s wires matched${learned ? ` (one is ${learned})` : ""}`
      : learned
        ? `${mention(uid)}'s wire is ${learned}`
        : `${mention(uid)}'s wire didn't match`;
    const marked = token ? placeInfoToken(game, uid, slot, token) : game;
    // Constraint L: a miss moves the dial 2 spaces.
    let wrong = marked;
    if (!game.stabilized) for (let step = 0; step < ruleFailDial(game, pending.by) && wrong.phase !== "mission-lost"; step += 1) wrong = advanceDial(wrong);
    const text = game.stabilized
      ? `🛡️ ${guessed}, but ${actual}. The Stabilizer kept the dial still.`
      : wrong.phase === "mission-lost"
        ? `💥 ${guessed}, but ${actual}. The detonator reached the skull.`
        : `❌ ${guessed}, but ${actual}.`;
    transaction.set(gameRef, finishTurnWithRules(addLog(revealOnLoss(transaction, handRef, hand, wrong, uid, pending.slots), text), pending.by));
    return { status: "done" };
  });
}

/** Dual Cut, step 3 — the active player's client turns up one of their own matching wires. */
/**
 * Dual Cut, step 3 — the active player turns up one of their own matching wires. With several
 * matches the player chooses which (it reveals a position), so `choice` is needed then.
 */
export async function completeOwnCut(roomCode: string, uid: string, choice?: number): Promise<ResolveResult> {
  return runTransaction(db, async (transaction): Promise<ResolveResult> => {
    const { gameRef, handRef, game, hand } = await readGameAndHand(transaction, roomCode, uid);
    const pending = game.pendingAction;
    if (game.phase !== "resolving" || pending?.kind !== "own-cut" || pending.by !== uid) return { status: "done" };

    const wires = hand.flat();
    if (pending.flipped) {
      // Mission 38: the claimed wire is the flipped one; if it isn't that value, the bomb explodes.
      const slot = flippedIndex(game, uid);
      if (slot === -1 || !wireMatches(wires[slot], pending.declared)) {
        transaction.set(gameRef, addLog(revealOnLoss(transaction, handRef, hand, loseMission(game, "The captain's flipped wire wasn't that value."), uid, slot === -1 ? [] : [slot]), `💥 ${mention(uid)}'s flipped wire wasn't a ${describeDeclared(pending.declared)}.`));
        return { status: "done" };
      }
      transaction.update(handRef, { stands: wrapHand(cutInHand(hand, slot)) });
      transaction.set(gameRef, finishTurnWithRules(addLog(cutWithRules(game, uid, slot, wires[slot]), `🔄 ${mention(uid)}'s flipped wire was a ${describeDeclared(pending.declared)}!`), uid));
      return { status: "done" };
    }
    const options = wires.flatMap((wire, index) =>
      !wire.cut && resolveDualCut([wire], pending.declared).result === "success" && !ruleLockedSlot(game, uid, index) ? [index] : [],
    );
    if (options.length === 0) throw new Error("No matching wire left to cut.");
    if (options.length > 1 && (choice === undefined || !options.includes(choice))) {
      return { status: "needs-choice", choose: "own", options };
    }
    const slot = options.length > 1 ? choice! : options[0];
    transaction.update(handRef, { stands: wrapHand(cutInHand(hand, slot)) });
    transaction.set(gameRef, finishTurnWithRules(cutWithRules(game, uid, slot, wires[slot]), uid));
    return { status: "done" };
  });
}

/**
 * Solo Cut: cut every remaining wire of a value, all in your hand. Mission 38: `withFlipped` claims
 * your flipped wire is one of them; if it isn't, the bomb explodes.
 */
export async function soloCut(roomCode: string, uid: string, declared: BBDeclared, withFlipped = false): Promise<void> {
  await runTransaction(db, async (transaction) => {
    const { gameRef, handRef, game, hand } = await readGameAndHand(transaction, roomCode, uid);
    if (game.phase !== "playing" || game.turn !== uid || game.pendingAction) throw new Error("It's not your turn.");
    const objection = ruleCanCut(game, declared) ?? ruleCanSolo(game);
    if (objection) throw new Error(objection);
    const flippedSlot = withFlipped ? flippedIndex(game, uid) : -1;
    if (withFlipped) {
      if (flippedSlot === -1) throw new Error("You have no flipped wire.");
      const visible = hand.flat().flatMap((wire, index) => (index !== flippedSlot && !wire.cut && wireMatches(wire, declared) ? [index] : []));
      const remaining = declared === "yellow" ? game.wireTotals.yellow - game.cutCounts.yellow : (game.wireTotals.blue[declared] ?? 0) - (game.cutCounts.blue[declared] ?? 0);
      if (visible.length + 1 !== remaining) throw new Error("That wouldn't be every remaining wire of that value.");
      if (!wireMatches(hand.flat()[flippedSlot], declared)) {
        transaction.set(gameRef, addLog(revealOnLoss(transaction, handRef, hand, loseMission(game, "The captain's flipped wire wasn't that value."), uid, [flippedSlot]), `💥 ${mention(uid)}'s flipped wire wasn't a ${describeDeclared(declared)}.`));
        return;
      }
    }
    const indices = soloCutIndices(hand, declared, game.wireTotals, game.cutCounts);
    if (!indices) throw new Error("You don't hold every remaining wire of that value.");
    if (indices.some((index) => index !== flippedSlot && ruleLockedSlot(game, uid, index))) throw new Error("One of those wires can't be cut yet.");

    const wires = hand.flat();
    let nextHand = hand;
    let next = game;
    indices.forEach((slot) => {
      nextHand = cutInHand(nextHand, slot);
      next = cutWithRules(next, uid, slot, wires[slot]);
    });
    transaction.update(handRef, { stands: wrapHand(nextHand) });
    transaction.set(gameRef, finishTurnWithRules(addLog(next, `✂️ ${mention(uid)} solo-cut ${indices.length} × ${describeDeclared(declared)}.`), uid));
  });
}

export async function revealRedWires(roomCode: string, uid: string): Promise<void> {
  await runTransaction(db, async (transaction) => {
    const { gameRef, handRef, game, hand } = await readGameAndHand(transaction, roomCode, uid);
    if (game.phase !== "playing" || game.turn !== uid || game.pendingAction) throw new Error("It's not your turn.");
    if (!canRevealRed(hand, deadlyCheck(game))) throw new Error("You can only reveal when all your remaining wires are red.");
    const revealObjection = ruleCanReveal(game, uid);
    if (revealObjection) throw new Error(revealObjection);

    const wires = hand.flat();
    let nextHand = hand;
    let next = game;
    wires.forEach((wire, slot) => {
      if (wire.cut) return;
      nextHand = cutInHand(nextHand, slot);
      next = cutWithRules(next, uid, slot, wire);
    });
    transaction.update(handRef, { stands: wrapHand(nextHand) });
    transaction.set(gameRef, finishTurnWithRules(addLog(next, `🟥 ${mention(uid)} revealed their red wires.`), uid));
  });
}

/** Host: after a win or loss, the captain passes left and the next mission (or a retry) is dealt. */
export async function startNextMission(roomCode: string, uid: string, hostUid: string, game: BBGame, missionId: number): Promise<void> {
  if (uid !== hostUid) throw new Error("Only the host can start the next mission.");
  if (game.phase !== "mission-won" && game.phase !== "mission-lost") throw new Error("The mission isn't over yet.");
  const built = buildMissionWithRules(nextCaptainOrder(game.playerOrder), getMission(missionId));
  const batch = writeBatch(db);
  writeMission(batch, roomCode, built);
  await batch.commit();
}

// ---- Equipment ----

function assertActive(game: BBGame) {
  if (game.phase !== "playing" || game.pendingAction || game.pendingSwap) throw new Error("Wait until the current action finishes.");
}

async function updateGame(roomCode: string, change: (game: BBGame) => BBGame): Promise<void> {
  await runTransaction(db, async (transaction) => {
    const gameRef = doc(db, "games", roomCode);
    const snapshot = await transaction.get(gameRef);
    if (!snapshot.exists()) throw new Error("Bomb Busters game not found.");
    transaction.set(gameRef, change(snapshot.data() as BBGame));
  });
}

/** #6 Rewinder: move the detonator dial back 1 space. Any time. */
export async function rewindDial(roomCode: string, uid: string): Promise<void> {
  await updateGame(roomCode, (game) => {
    assertActive(game);
    if (!canRewind(game.dial)) throw new Error("The dial is already as far from the skull as it goes.");
    const next = spendEquipment(game, 6, uid);
    return addLog({ ...next, dial: rewind(next.dial) }, `⏪ ${mention(uid)} used the Rewinder.`);
  });
}

/** #7 Emergency Batteries: make 1 or 2 used Double Detectors usable again. Any time. */
export async function rechargeDetectors(roomCode: string, uid: string, players: string[]): Promise<void> {
  await updateGame(roomCode, (game) => {
    assertActive(game);
    if (players.length < 1 || players.length > 2) throw new Error("Choose 1 or 2 players.");
    if (players.some((player) => !game.characters[player]?.used || game.characters[player]?.removed)) throw new Error("Only used Double Detectors can be recharged.");
    const next = spendEquipment(game, 7, uid);
    const characters = { ...next.characters };
    players.forEach((player) => {
      characters[player] = { used: false };
    });
    return addLog({ ...next, characters }, `🔋 ${mention(uid)} recharged ${players.map(mention).join(" and ")}'s Double Detector.`);
  });
}

/** #9 Stabilizer: at the start of your turn, before your Dual Cut. */
export async function activateStabilizer(roomCode: string, uid: string): Promise<void> {
  await updateGame(roomCode, (game) => {
    assertActive(game);
    if (game.turn !== uid) throw new Error("Use the Stabilizer at the start of your own turn.");
    return addLog({ ...spendEquipment(game, 9, uid), stabilized: true }, `🛡️ ${mention(uid)} switched on the Stabilizer.`);
  });
}

/** #11 Coffee Mug: skip your turn and choose who goes next. Your turn only. */
export async function passTurnWithCoffee(roomCode: string, uid: string, nextPlayer: string): Promise<void> {
  await updateGame(roomCode, (game) => {
    assertActive(game);
    if (game.turn !== uid) throw new Error("Use the Coffee Mug on your own turn.");
    if (!game.playerOrder.includes(nextPlayer)) throw new Error("Choose a player.");
    if (!unwrapPublic(game.stands)[nextPlayer].flat().some((slot) => !slot.cut)) throw new Error("That player has no wires left.");
    // Skipping still ends the turn for the rules (e.g. mission 29: take the face-down card).
    const skipped = endTurnEffects(spendEquipment(game, 11, uid), uid);
    return addLog({ ...skipped, turn: nextPlayer, stabilized: false }, `☕ ${mention(uid)} passed the turn to ${mention(nextPlayer)}.`);
  });
}

/** #4 Post-it: put an info token on one of your own blue wires. Any time. */
export async function placePostIt(roomCode: string, uid: string, slot: number): Promise<void> {
  await runTransaction(db, async (transaction) => {
    const { gameRef, game, hand } = await readGameAndHand(transaction, roomCode, uid);
    assertActive(game);
    const wire = hand.flat()[slot];
    const onCut = rulePostItOnCut(game);
    if (!wire || (wire.cut && !onCut) || wire.color !== "blue") throw new Error(`The Post-it goes on one of your ${onCut ? "" : "uncut "}blue wires.`);
    const slots = unwrapPublic(game.stands)[uid];
    if (isMarkedSlot(slots, slot)) throw new Error("Equipment can't be used on that wire.");
    if (slots.flat()[slot]?.info) throw new Error("That wire already has an info token.");
    const token = ruleInfoToken(game, wire, standOf(hand, slot));
    if (!token) throw new Error("No info token can go in front of that wire.");
    const next = placeInfoToken(spendEquipment(game, 4, uid), uid, slot, token);
    transaction.set(gameRef, addLog(next, `📝 ${mention(uid)} put an info token (${describeToken(token)}) in front of their wire #${slot + 1}.`));
  });
}

/** #1 Label ≠ / #12 Label =: mark two of your adjacent wires as different / the same. Any time. */
export async function placeLabel(roomCode: string, uid: string, kind: "neq" | "eq", left: number): Promise<void> {
  await runTransaction(db, async (transaction) => {
    const { gameRef, game, hand } = await readGameAndHand(transaction, roomCode, uid);
    assertActive(game);
    if (!areAdjacent(hand, left)) throw new Error("Pick two adjacent wires on the same stand.");
    const slots = unwrapPublic(game.stands)[uid];
    if (isMarkedSlot(slots, left) || isMarkedSlot(slots, left + 1)) throw new Error("Equipment can't be used on that wire.");
    const [a, b] = [hand.flat()[left], hand.flat()[left + 1]];
    if (sameValue(a, b) !== (kind === "eq")) {
      throw new Error(kind === "eq" ? "Those wires don't have the same value." : "Those wires have the same value.");
    }
    const next = spendEquipment(game, kind === "eq" ? 12 : 1, uid);
    transaction.set(
      gameRef,
      addLog({ ...next, labels: [...next.labels, { uid, at: left, kind }] }, `🏷️ ${mention(uid)} labeled wires #${left + 1} and #${left + 2} ${kind === "eq" ? "=" : "≠"}.`),
    );
  });
}

/** #8 General Radar: name a value; every player's client answers from its own stand. Any time. */
export async function runGeneralRadar(roomCode: string, uid: string, value: number): Promise<void> {
  await updateGame(roomCode, (game) => {
    assertActive(game);
    if (!Number.isInteger(value) || value < 1 || value > 12) throw new Error("Choose a number from 1 to 12.");
    const answers = Object.fromEntries(game.playerOrder.map((player) => [player, null]));
    return addLog({ ...spendEquipment(game, 8, uid), radar: { by: uid, value, answers } }, `📡 ${mention(uid)} ran the General Radar for ${value}.`);
  });
}

/** Each player's client answers the radar for itself, stand by stand. */
export async function answerRadar(roomCode: string, uid: string): Promise<void> {
  await runTransaction(db, async (transaction) => {
    const { gameRef, game, hand } = await readGameAndHand(transaction, roomCode, uid);
    if (!game.radar || game.radar.answers[uid] !== null) return;
    // Missions 20, 35: the radar doesn't see X wires; 38: the captain can't see their flipped wire.
    const slots = unwrapPublic(game.stands)[uid];
    const offsets = hand.map((_, index) => hand.slice(0, index).reduce((sum, stand) => sum + stand.length, 0));
    const perStand = hand.map((stand, standIndex) =>
      stand.some((wire, position) => !wire.cut && wire.color === "blue" && wire.sortKey === game.radar!.value && !isMarkedSlot(slots, offsets[standIndex] + position)),
    );
    const radar = {
      ...game.radar,
      answers: { ...game.radar.answers, [uid]: perStand.some(Boolean) },
      standAnswers: { ...game.radar.standAnswers, [uid]: perStand },
    };
    transaction.set(gameRef, { ...game, radar });
  });
}

/**
 * #2 Walkie-Talkies, step 1: hand one of your uncut wires to a teammate. Their client then asks them
 * to hand one back (step 2), and your client swaps the returned wire in (step 3). Any time.
 */
export async function startWalkieTalkies(roomCode: string, uid: string, to: string, fromSlot: number): Promise<void> {
  await runTransaction(db, async (transaction) => {
    const { gameRef, game, hand } = await readGameAndHand(transaction, roomCode, uid);
    assertActive(game);
    if (to === uid || !game.playerOrder.includes(to)) throw new Error("Choose a teammate.");
    const wire = hand.flat()[fromSlot];
    if (!wire || wire.cut) throw new Error("Pick one of your uncut wires.");
    if (isMarkedSlot(unwrapPublic(game.stands)[uid], fromSlot)) throw new Error("Equipment can't be used on that wire.");
    const next = spendEquipment(game, 2, uid);
    const given = { id: wire.id, color: wire.color, sortKey: wire.sortKey };
    transaction.update(doc(db, "games", roomCode, "hands", to), { incoming: [given] });
    transaction.set(
      gameRef,
      addLog({ ...next, pendingSwap: { by: uid, to, fromSlot, stage: "await-target" } }, `📻 ${mention(uid)} hands ${mention(to)} their wire #${fromSlot + 1} (Walkie-Talkies).`),
    );
  });
}

/**
 * Swap the incoming wire into your stand in place of `giveSlot`, keeping public slots in step. Info
 * tokens travel with their wires (FAQ), unless the mission discards them (24): `incomingInfo` is the
 * arriving wire's token, and `givenInfo` the leaving wire's.
 */
async function swapOwnWire(transaction: Transaction, roomCode: string, uid: string, giveSlot: number, incomingInfo: (game: BBGame) => BBInfoToken | undefined) {
  const { gameRef, handRef, game, hand } = await readGameAndHand(transaction, roomCode, uid);
  const handSnap = await transaction.get(handRef);
  const incoming = ((handSnap.data() as BBHand).incoming ?? [])[0];
  if (!incoming) throw new Error("No wire has arrived yet.");
  const publicStands = unwrapPublic(game.stands);
  const discard = ruleSwapDiscardsTokens(game);
  const arriving = discard ? undefined : incomingInfo(game);
  const givenInfo = discard ? undefined : publicStands[uid].flat()[giveSlot]?.info;
  const swapped = swapIntoHand(hand, publicStands[uid], giveSlot, incoming, arriving);
  transaction.update(handRef, { stands: wrapHand(swapped.hand), incoming: [] });
  const stands = wrapPublic({ ...publicStands, [uid]: swapped.slots });
  // Positions on this stand shifted, so drop this player's labels.
  return { gameRef, game: { ...game, stands, labels: game.labels.filter((label) => label.uid !== uid) }, given: swapped.given, givenInfo };
}

/** Walkie-Talkies, step 2 (the teammate's client): hand a wire back. */
export async function returnWalkieTalkies(roomCode: string, uid: string, giveSlot: number): Promise<void> {
  await runTransaction(db, async (transaction) => {
    // The wire arriving from the initiator brings the token in front of it on their stand.
    const fromInitiator = (game: BBGame) => (game.pendingSwap ? unwrapPublic(game.stands)[game.pendingSwap.by]?.flat()[game.pendingSwap.fromSlot]?.info : undefined);
    const before = await transaction.get(doc(db, "games", roomCode));
    if (isMarkedSlot(unwrapPublic((before.data() as BBGame).stands)[uid] ?? [], giveSlot)) throw new Error("Equipment can't be used on that wire.");
    const { gameRef, game, given, givenInfo } = await swapOwnWire(transaction, roomCode, uid, giveSlot, fromInitiator);
    const swap = game.pendingSwap;
    if (!swap || swap.to !== uid || swap.stage !== "await-target") throw new Error("There's no swap waiting for you.");
    transaction.update(doc(db, "games", roomCode, "hands", swap.by), {
      incoming: [{ id: given.id, color: given.color, sortKey: given.sortKey }],
    });
    const pendingSwap = { ...swap, stage: "await-return" as const, ...(givenInfo ? { returnInfo: givenInfo } : {}) };
    transaction.set(gameRef, addLog({ ...game, pendingSwap }, `📻 ${mention(uid)} hands back their wire #${giveSlot + 1}.`));
  });
}

/** Walkie-Talkies, step 3 (the initiator's client): take the returned wire. */
export async function finishWalkieTalkies(roomCode: string, uid: string): Promise<void> {
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(doc(db, "games", roomCode));
    const swap = (snapshot.data() as BBGame | undefined)?.pendingSwap;
    if (!swap || swap.by !== uid || swap.stage !== "await-return") return;
    const { gameRef, game } = await swapOwnWire(transaction, roomCode, uid, swap.fromSlot, (current) => current.pendingSwap?.returnInfo);
    transaction.set(gameRef, { ...game, pendingSwap: null });
  });
}

/** #13 False Bottom: draw 2 more equipment cards from the unused pool onto the board. Any time. */
export async function openFalseBottom(roomCode: string, uid: string): Promise<void> {
  await updateGame(roomCode, (game) => {
    assertActive(game);
    const next = spendEquipment(game, FALSE_BOTTOM, uid);
    const extra = drawExtraEquipment(getMission(game.missionId), next.equipment.map((card) => card.id), 2, Math.random, unlockableTotals(next));
    const equipment = refreshEquipment([...next.equipment, ...extra.map((id) => ({ id, unlocked: false, used: false }))], next.cutCounts, equipmentUnlockCheck(next));
    return addLog({ ...next, equipment }, `🧰 ${mention(uid)} opened the False Bottom: ${extra.length ? extra.map((id) => `#${id}`).join(" and ") : "nothing left"} added.`);
  });
}

/**
 * Free turn order (mission 10): when the turn is open (`turn === ""`), an eligible player says
 * "Snip!" to take it. A rule decides eligibility (e.g. not the player who just went).
 */
export async function claimTurn(roomCode: string, uid: string): Promise<void> {
  await updateGame(roomCode, (game) => {
    if (game.phase !== "playing" || game.turn !== "" || game.pendingAction || game.pendingSwap) throw new Error("Someone else already took the turn.");
    const objection = ruleCanClaimTurn(game, uid);
    if (objection) throw new Error(objection);
    return addLog({ ...game, turn: uid }, `✂️ ${mention(uid)}: "Snip!"`);
  });
}

/** Any client: end the mission if a rule says it's lost now (e.g. the timer ran out). */
export async function checkTimeUp(roomCode: string, reason?: string): Promise<void> {
  await updateGame(roomCode, (game) => {
    if (game.phase === "mission-won" || game.phase === "mission-lost") return game;
    const lost = reason ?? ruleLossReason(game);
    return lost ? addLog(loseMission(game, lost), `⏰ ${lost}`) : game;
  });
}

// ---- Group cuts: mission 13's Red Alert, mission 23's "Identify all four" ----

type WirePick = { uid: string; slot: number };
type GroupCut = { kind: "red-alert" } | { kind: "identify"; value: number };

/** How each group cut checks its picks and what it logs. */
function groupCutSpec(cut: GroupCut) {
  const list = (picks: WirePick[]) => picks.map((pick) => `${mention(pick.uid)}'s wire #${pick.slot + 1}`).join(", ");
  return cut.kind === "red-alert"
    ? {
        count: 3,
        matches: (wire: BBHandWire) => wire.color === "red",
        lost: "Red Alert hit a wire that wasn't red.",
        failLog: (owner: string) => `💥 Red Alert hit a wire on ${mention(owner)}'s stand that wasn't red.`,
        startLog: (uid: string, picks: WirePick[]) => `🚨 ${mention(uid)} called Red Alert on ${list(picks)}.`,
        doneLog: "🚨 Red Alert: all three reds cut!",
      }
    : {
        count: 4,
        matches: (wire: BBHandWire) => wire.color === "blue" && wire.sortKey === cut.value,
        lost: `A wire picked as a ${cut.value} wasn't one.`,
        failLog: (owner: string) => `💥 A wire picked on ${mention(owner)}'s stand wasn't a ${cut.value}.`,
        startLog: (uid: string, picks: WirePick[]) => `🔎 ${mention(uid)} points at ${list(picks)} as the four ${cut.value}s.`,
        doneLog: `🔎 All four ${cut.value}s found and cut!`,
      };
}

/**
 * A group cut, step 1: point at wires anywhere (yours included). Your own picks are checked and cut
 * now; the other stands' owners check theirs (step 2). Any wrong pick explodes the bomb.
 */
async function declareGroupCut(roomCode: string, uid: string, picks: WirePick[], cut: GroupCut | ((game: BBGame) => GroupCut)): Promise<void> {
  await runTransaction(db, async (transaction) => {
    const { gameRef, handRef, game, hand } = await readGameAndHand(transaction, roomCode, uid);
    if (game.phase !== "playing" || game.turn !== uid || game.pendingAction || game.pendingSwap) throw new Error("It's not your turn.");
    const kind = typeof cut === "function" ? cut(game) : cut;
    const spec = groupCutSpec(kind);
    const keys = new Set(picks.map((pick) => `${pick.uid}:${pick.slot}`));
    if (picks.length !== spec.count || keys.size !== spec.count) throw new Error(`Point at exactly ${spec.count} different wires.`);
    const publicStands = unwrapPublic(game.stands);
    if (picks.some((pick) => !publicStands[pick.uid]?.flat()[pick.slot] || publicStands[pick.uid].flat()[pick.slot].cut)) {
      throw new Error(`Pick ${spec.count} uncut wires.`);
    }

    const wires = hand.flat();
    const mine = picks.filter((pick) => pick.uid === uid);
    if (mine.some((pick) => !spec.matches(wires[pick.slot]))) {
      const shown = revealOnLoss(transaction, handRef, hand, loseMission(game, spec.lost), uid, mine.map((pick) => pick.slot));
      transaction.set(gameRef, addLog(shown, spec.failLog(uid)));
      return;
    }
    let nextHand = hand;
    let next = game;
    mine.forEach((pick) => {
      nextHand = cutInHand(nextHand, pick.slot);
      next = cutWithRules(next, uid, pick.slot, wires[pick.slot]);
    });
    if (mine.length > 0) transaction.update(handRef, { stands: wrapHand(nextHand) });

    const others = picks.filter((pick) => pick.uid !== uid);
    const log = spec.startLog(uid, picks);
    if (others.length === 0) {
      transaction.set(gameRef, finishTurnWithRules(addLog(next, log), uid));
      return;
    }
    const pendingAction: BBPendingAction =
      kind.kind === "red-alert"
        ? { kind: "red-alert", by: uid, picks: others, confirmed: [] }
        : { kind: "identify", by: uid, value: kind.value, picks: others, confirmed: [] };
    transaction.set(gameRef, addLog({ ...next, phase: "resolving", pendingAction }, log));
  });
}

/** Red Alert (mission 13): point at the three reds anywhere to cut them at once. */
export async function declareRedAlert(roomCode: string, uid: string, picks: WirePick[]): Promise<void> {
  await declareGroupCut(roomCode, uid, picks, { kind: "red-alert" });
}

/** Missions 23, 39: point at the face-up number's four wires anywhere to cut them at once. */
export async function declareIdentify(roomCode: string, uid: string, picks: WirePick[]): Promise<void> {
  await declareGroupCut(roomCode, uid, picks, (game) => {
    const value = ruleIdentifyValue(game);
    if (value === null) throw new Error("There's nothing to identify.");
    return { kind: "identify", value };
  });
}

/** A group cut, step 2 — each picked stand's owner checks (and cuts) its own picks. */
export async function resolveGroupCutAsOwner(roomCode: string, uid: string): Promise<void> {
  await runTransaction(db, async (transaction) => {
    const { gameRef, handRef, game, hand } = await readGameAndHand(transaction, roomCode, uid);
    const pending = game.pendingAction;
    if (game.phase !== "resolving" || (pending?.kind !== "red-alert" && pending?.kind !== "identify") || pending.confirmed.includes(uid)) return;
    const mine = pending.picks.filter((pick) => pick.uid === uid);
    if (mine.length === 0) return;
    const spec = groupCutSpec(pending.kind === "red-alert" ? { kind: "red-alert" } : { kind: "identify", value: pending.value });

    const wires = hand.flat();
    if (mine.some((pick) => !spec.matches(wires[pick.slot]))) {
      const shown = revealOnLoss(transaction, handRef, hand, loseMission(game, spec.lost), uid, mine.map((pick) => pick.slot));
      transaction.set(gameRef, addLog(shown, spec.failLog(uid)));
      return;
    }
    let nextHand = hand;
    let next = game;
    mine.forEach((pick) => {
      nextHand = cutInHand(nextHand, pick.slot);
      next = cutWithRules(next, uid, pick.slot, wires[pick.slot]);
    });
    transaction.update(handRef, { stands: wrapHand(nextHand) });

    const confirmed = [...pending.confirmed, uid];
    const owners = new Set(pending.picks.map((pick) => pick.uid));
    if (confirmed.length >= owners.size) {
      transaction.set(gameRef, finishTurnWithRules(addLog({ ...next, pendingAction: null }, spec.doneLog), pending.by));
    } else {
      transaction.set(gameRef, { ...next, pendingAction: { ...pending, confirmed } });
    }
  });
}

// ---- Mission 18: Bat Helping Hand ----

/** Turn step 1: reveal the top number card, which runs the General Radar for it. */
export async function revealBatNumber(roomCode: string, uid: string): Promise<void> {
  await runTransaction(db, async (transaction) => {
    const { gameRef, game, hand } = await readGameAndHand(transaction, roomCode, uid);
    if (game.phase !== "playing" || game.pendingAction || game.pendingSwap) throw new Error("It's not your turn.");
    if (canRevealRed(hand, deadlyCheck(game))) throw new Error("You only hold red wires: Reveal them instead.");
    const next = revealBatCard(game, uid);
    transaction.set(gameRef, addLog(next, `🦇 ${mention(uid)} revealed number card ${next.radar!.value}.`));
  });
}

/** Turn step 2: choose who carries out the cut (they then take a normal Dual or Solo Cut). */
export async function chooseBatCutter(roomCode: string, uid: string, cutter: string): Promise<void> {
  await updateGame(roomCode, (game) => {
    if (game.phase !== "playing" || game.pendingAction || game.pendingSwap) throw new Error("It's not your turn.");
    const value = game.radar?.value;
    return addLog(designateBatCutter(game, uid, cutter), `🦇 ${mention(uid)} chose ${cutter === uid ? "themselves" : mention(cutter)} to cut a ${value}.`);
  });
}

// ---- Mission 22 & 27: info token draft ----

const draftMode = (game: BBGame) =>
  getMission(game.missionId).rules.find((rule) => rule.id === "tokenDraft")?.params?.mode === "pick" ? ("pick" as const) : ("give" as const);

/** Take a token: from the box for the player on your left (22), or one of the face-up ones for yourself (27). */
export async function takeDraftedToken(roomCode: string, uid: string, token: BBDeclared): Promise<void> {
  await updateGame(roomCode, (game) => {
    const mode = draftMode(game);
    const next = takeDraftToken(game, uid, token, mode);
    const recipient = draftRecipient(game, uid, mode);
    const text =
      mode === "give"
        ? `🎁 ${mention(uid)} gives ${mention(recipient)} a ${describeDeclared(token)} info token.`
        : `🎯 ${mention(uid)} takes the ${describeDeclared(token)} info token.`;
    return addLog(next, text);
  });
}

/** Place the drafted token in front of a matching wire, or (`flatIndex` null, none match) beside your stand. */
export async function placeDraftedToken(roomCode: string, uid: string, flatIndex: number | null): Promise<void> {
  await runTransaction(db, async (transaction) => {
    const { gameRef, game, hand } = await readGameAndHand(transaction, roomCode, uid);
    const token = (game.ruleState.tokenDraft as TokenDraftState | undefined)?.holding?.token;
    const next = placeDraftToken(game, uid, hand, flatIndex);
    const what = token === undefined ? "the" : `the ${describeDeclared(token)}`;
    const text =
      flatIndex === null
        ? `${mention(uid)} has no match for ${what} token: it goes beside their stand.`
        : `${mention(uid)} put ${what} token in front of their wire #${flatIndex + 1}.`;
    transaction.set(gameRef, addLog(next, text));
  });
}

// ---- Mission 25: The Better to Hear You With ----

/** Someone said a number out loud: the detonator advances 1 space. */
export async function reportSpokenNumber(roomCode: string, uid: string): Promise<void> {
  await updateGame(roomCode, (game) => {
    if (game.phase !== "playing" && game.phase !== "resolving") throw new Error("The mission isn't in play.");
    const next = advanceDial(game);
    const text =
      next.phase === "mission-lost"
        ? `💥 ${mention(uid)}: someone said a number out loud, and the detonator reached the skull.`
        : `🗣️ ${mention(uid)}: someone said a number out loud. The detonator advances.`;
    return addLog(next, text);
  });
}

// ---- Mission 26: Speaking of the Wolf ----

/** Turn step 1: flip a face-up number card; it's the value you must cut this turn. */
export async function flipPickedNumber(roomCode: string, uid: string, value: number): Promise<void> {
  await runTransaction(db, async (transaction) => {
    const { gameRef, game, hand } = await readGameAndHand(transaction, roomCode, uid);
    assertActive(game);
    transaction.set(gameRef, addLog(flipNumberCard(game, uid, value, hand), `🃏 ${mention(uid)} flipped the ${value}: they must cut ${value}s.`));
  });
}

/** No face-up number matches your wires: skip your turn (the dial doesn't move). */
export async function skipPickTurn(roomCode: string, uid: string): Promise<void> {
  await runTransaction(db, async (transaction) => {
    const { gameRef, game, hand } = await readGameAndHand(transaction, roomCode, uid);
    assertActive(game);
    if (game.turn !== uid) throw new Error("It's not your turn.");
    if ((game.ruleState.pickNumber as PickNumberState | undefined)?.current != null) throw new Error("You already flipped a card: cut it.");
    if (playableNumbers(game, hand).length > 0) throw new Error("You can cut one of the face-up numbers.");
    if (canRevealRed(hand, deadlyCheck(game))) throw new Error("You only hold red wires: Reveal them instead.");
    transaction.set(gameRef, finishTurnWithRules(addLog(game, `⏭️ ${mention(uid)} holds none of the face-up numbers and skips their turn.`), uid));
  });
}

// ---- Mission 29: Guessing Game ----

/** Before the active player's turn, the player on their right plays a number card face down. */
export async function playGuessNumber(roomCode: string, uid: string, value: number): Promise<void> {
  await updateGame(roomCode, (game) => addLog(playGuessCard(game, uid, value), `🂠 ${mention(uid)} played a number card face down.`));
}

// ---- Missions 19, 30, 42: the mission audio ----

export type AudioControl = "start" | "pause" | "resume";

/** Anyone starts the mission audio for the whole team, then pauses or resumes it for everyone. */
export async function controlAudio(roomCode: string, uid: string, control: AudioControl): Promise<void> {
  await updateGame(roomCode, (game) => {
    if (game.phase !== "playing" && game.phase !== "resolving") throw new Error("The mission isn't in play.");
    const state = game.ruleState.audioTimer as AudioTimerState | undefined;
    if (!state) return game;
    const now = Date.now();
    const next = control === "start" ? startAudio(state, now) : control === "pause" ? pauseAudio(state, now) : resumeAudio(state, now);
    if (next === state) return game;
    const verb = { start: "▶ %s started the audio for everyone.", pause: "⏸ %s paused the audio.", resume: "▶ %s resumed the audio." }[control];
    return addLog({ ...game, ruleState: { ...game.ruleState, audioTimer: next } }, verb.replace("%s", mention(uid)));
  });
}

// ---- Mission 30: Speed Mission ----

/** The active player flips the next number card when the audio says to. */
export async function flipNextNumber(roomCode: string, uid: string): Promise<void> {
  await updateGame(roomCode, (game) => {
    if (game.phase !== "playing" && game.phase !== "resolving") throw new Error("The mission isn't in play.");
    if (game.turn !== uid) throw new Error("Only the active player flips the next card.");
    const next = flipOpenDeck(game);
    const flipped = (next.ruleState.openDeck as OpenDeckState).flipped;
    return addLog(next, `🃏 ${mention(uid)} flipped number card ${flipped[flipped.length - 1]}.`);
  });
}

/** The active player advances the detonator when the audio says to. */
export async function advanceDetonator(roomCode: string, uid: string): Promise<void> {
  await updateGame(roomCode, (game) => {
    if (game.phase !== "playing" && game.phase !== "resolving") throw new Error("The mission isn't in play.");
    if (game.turn !== uid) throw new Error("Only the active player advances the detonator.");
    const next = advanceDial(game);
    const text =
      next.phase === "mission-lost"
        ? `💥 ${mention(uid)} advanced the detonator, and it reached the skull.`
        : `⏩ ${mention(uid)} advanced the detonator.`;
    return addLog(next, text);
  });
}

// ---- Can't play (constraints, missions 9/16/36's stuck sequence, 38) ----

/** The active player can't make any allowed cut: the mission's rule decides what happens (flip, skip, explode…). */
export async function declareCantPlay(roomCode: string, uid: string): Promise<void> {
  await runTransaction(db, async (transaction) => {
    const { gameRef, game, hand } = await readGameAndHand(transaction, roomCode, uid);
    if (game.phase !== "playing" || game.turn !== uid || game.pendingAction || game.pendingSwap) throw new Error("It's not your turn.");
    if (!cantPlayOption(game, uid, hand)) throw new Error("You can still play.");
    const result = applyCantPlay(game, uid, hand);
    const logged = addLog(result.game, result.log);
    transaction.set(gameRef, result.endTurn ? finishTurnWithRules(logged, uid) : logged);
  });
}

// ---- Mission 31: chosen constraints; 32: the captain swaps the shared one ----

export async function chooseConstraint(roomCode: string, uid: string, id: ConstraintId): Promise<void> {
  await updateGame(roomCode, (game) => addLog(pickConstraint(game, uid, id), `🃏 ${mention(uid)} takes constraint ${id}.`));
}

export async function swapSharedConstraint(roomCode: string, uid: string): Promise<void> {
  await updateGame(roomCode, (game) => {
    assertActive(game);
    return addLog(swapConstraint(game, uid), `🔀 ${mention(uid)} swapped the constraint card.`);
  });
}

// ---- Mission 34: The Weakest Link ----

export async function accuseWeakest(roomCode: string, uid: string, suspect: string, card: ConstraintId): Promise<void> {
  await updateGame(roomCode, (game) => {
    const { game: next, right } = accuseWeakestLink(game, uid, suspect, card);
    const text = right
      ? `🎯 ${mention(uid)} named ${mention(suspect)} with constraint ${card}: right! Roles are revealed and Double Detectors are back.`
      : `❌ ${mention(uid)} named ${mention(suspect)} with constraint ${card}: wrong. The detonator advances.`;
    return addLog(next, text);
  });
}

// ---- Mission 36: the sequence arrow ----

export async function placeSequenceArrow(roomCode: string, uid: string, atStart: boolean): Promise<void> {
  await updateGame(roomCode, (game) => addLog(placeArrow(game, uid, atStart), `➡️ ${mention(uid)} placed the sequence card at the ${atStart ? "start" : "end"} of the line.`));
}

// ---- Mission 39: info tokens from dealt number cards ----

export async function placeDealtNumberToken(roomCode: string, uid: string, value: number, flatIndex: number | null): Promise<void> {
  await runTransaction(db, async (transaction) => {
    const { gameRef, game, hand } = await readGameAndHand(transaction, roomCode, uid);
    const next = placeNobleToken(game, uid, hand, value, flatIndex);
    const text = flatIndex === null ? `${mention(uid)} has no ${value} to mark: the card is ignored.` : `${mention(uid)} put a ${value} info token in front of their wire #${flatIndex + 1}.`;
    transaction.set(gameRef, addLog(next, text));
  });
}

// ---- Mission 41: tripwires ----

/** Step 1: point at a teammate's wire, claiming it's a tripwire (yellow). */
export async function declareTripwire(roomCode: string, uid: string, target: string, slot: number): Promise<void> {
  await updateGame(roomCode, (game) => {
    if (game.phase !== "playing" || game.turn !== uid || game.pendingAction || game.pendingSwap) throw new Error("It's not your turn.");
    if (target === uid || !game.playerOrder.includes(target)) throw new Error("Point at a teammate's wire.");
    const targetSlot = unwrapPublic(game.stands)[target]?.flat()[slot];
    if (!targetSlot || targetSlot.cut) throw new Error("Point at an uncut wire.");
    return addLog({ ...game, phase: "resolving", pendingAction: { kind: "tripwire", by: uid, target, slot } }, `🪤 ${mention(uid)} asks if ${mention(target)}'s wire #${slot + 1} is a tripwire.`);
  });
}

/** Step 2 (the target's client): yellow is cut and the dial moves back; red explodes; blue gets a token and the dial advances. */
export async function resolveTripwireAsTarget(roomCode: string, uid: string): Promise<void> {
  await runTransaction(db, async (transaction) => {
    const { gameRef, handRef, game, hand } = await readGameAndHand(transaction, roomCode, uid);
    const pending = game.pendingAction;
    if (game.phase !== "resolving" || pending?.kind !== "tripwire" || pending.target !== uid) return;
    const wire = hand.flat()[pending.slot];
    if (wire.color === "red") {
      transaction.set(gameRef, addLog(revealOnLoss(transaction, handRef, hand, loseMission(game, "The tripwire action hit a red wire."), uid, [pending.slot]), `💥 ${mention(pending.by)} pointed at ${mention(uid)}'s red wire.`));
      return;
    }
    if (wire.color === "yellow") {
      transaction.update(handRef, { stands: wrapHand(cutInHand(hand, pending.slot)) });
      const cut = cutWithRules(game, uid, pending.slot, wire);
      const next = { ...cut, dial: rewindForTripwire(cut), pendingAction: null };
      transaction.set(gameRef, finishTurnWithRules(addLog(next, `🪤 ${mention(pending.by)} found ${mention(uid)}'s tripwire! The detonator moves back.`), pending.by));
      return;
    }
    const token = ruleInfoToken(game, wire, standOf(hand, pending.slot));
    const marked = token ? placeInfoToken(game, uid, pending.slot, token) : game;
    const wrong = advanceDial({ ...marked, pendingAction: null });
    const text = wrong.phase === "mission-lost" ? `💥 ${mention(uid)}'s wire was a ${describeWire(wire)}, not a tripwire. The detonator reached the skull.` : `❌ ${mention(uid)}'s wire was a ${describeWire(wire)}, not a tripwire.`;
    transaction.set(gameRef, finishTurnWithRules(addLog(revealOnLoss(transaction, handRef, hand, wrong, uid, [pending.slot]), text), pending.by));
  });
}
