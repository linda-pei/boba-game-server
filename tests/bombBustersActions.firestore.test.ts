import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { initializeTestEnvironment, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, type Firestore } from "firebase/firestore";
import type { BBGame, BBHand, BBHandWire } from "../src/types";
import { missingValues, unwrapHand, unwrapPublic, wrapHand, type BuiltMission } from "../src/games/bomb-busters/engine";
import { getMission } from "../src/games/bomb-busters/missions";
import { buildMissionWithRules, startPlayWithRules } from "../src/games/bomb-busters/rules";

/**
 * End-to-end checks of the Bomb Busters actions (useBombBustersGame.ts) against the Firestore
 * emulator, with the real security rules. Each step runs as the player whose client would run it:
 * the active player declares, the target's client resolves from its own stand, and so on.
 */

// The app's `db` is swapped for the acting player's emulator connection before each action.
const session = vi.hoisted(() => ({ db: null as Firestore | null }));
vi.mock("../src/firebase", () => ({
  get db() {
    return session.db;
  },
  auth: {},
}));

const actions = await import("../src/games/bomb-busters/useBombBustersGame");

const projectId = "demo-clover";
const roomCode = "BB-ACTIONS";
const seeded = (seed = 1) => () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);

let testEnv: RulesTestEnvironment;

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId,
    firestore: { host: "127.0.0.1", port: 8080, rules: readFileSync("firestore.rules", "utf8") },
  });
});

afterEach(async () => {
  await testEnv.clearFirestore();
});

afterAll(async () => {
  await testEnv.cleanup();
});

/** Run an action as this player (their auth, their client). */
function as<T>(uid: string, action: () => Promise<T>): Promise<T> {
  session.db = testEnv.authenticatedContext(uid).firestore() as unknown as Firestore;
  return action();
}

/** Write a mission (game + every hand) straight to the emulator, the way the host's start does. */
async function seat(built: BuiltMission): Promise<void> {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    const players = Object.fromEntries(built.game.playerOrder.map((uid, order) => [uid, { name: uid.toUpperCase(), order }]));
    await setDoc(doc(db, "rooms", roomCode), { host: built.game.playerOrder[0], gameType: "bomb-busters", status: "in-progress", players });
    await setDoc(doc(db, "games", roomCode), built.game);
    for (const [uid, stands] of Object.entries(built.hands)) {
      const hand: BBHand = { ownerUid: uid, stands: wrapHand(stands) };
      await setDoc(doc(db, "games", roomCode, "hands", uid), hand);
    }
  });
}

async function readGame(): Promise<BBGame> {
  let game: BBGame | undefined;
  await testEnv.withSecurityRulesDisabled(async (context) => {
    game = (await getDoc(doc(context.firestore(), "games", roomCode))).data() as BBGame;
  });
  return game!;
}

async function readHand(uid: string): Promise<BBHandWire[][]> {
  let hand: BBHandWire[][] = [];
  await testEnv.withSecurityRulesDisabled(async (context) => {
    hand = unwrapHand(((await getDoc(doc(context.firestore(), "games", roomCode, "hands", uid))).data() as BBHand).stands);
  });
  return hand;
}

/** Build a mission and skip setup tokens, so play starts with the captain. */
function build(missionId: number, players: string[], seed: number, change: (built: BuiltMission) => BuiltMission = (b) => b): BuiltMission {
  const built = buildMissionWithRules(players, getMission(missionId), seeded(seed));
  const game = built.game.phase === "playing" ? built.game : startPlayWithRules({ ...built.game, setupDone: [...players] }, 0);
  return change({ ...built, game });
}

/** Flat index of the first uncut wire in this hand matching `test`. */
const find = (hand: BBHandWire[][], test: (wire: BBHandWire) => boolean) => hand.flat().findIndex((wire) => !wire.cut && test(wire));
const blueValue = (hand: BBHandWire[][], value: number) => find(hand, (wire) => wire.color === "blue" && wire.sortKey === value);
const slotsOf = (game: BBGame, uid: string) => unwrapPublic(game.stands)[uid].flat();

/** A blue value both players hold (for a sure Dual Cut). */
function sharedValue(a: BBHandWire[][], b: BBHandWire[][], skip: number[] = []): number {
  const values = (hand: BBHandWire[][]) => new Set(hand.flat().filter((w) => !w.cut && w.color === "blue").map((w) => w.sortKey));
  const mine = values(a);
  return [...values(b)].find((value) => mine.has(value) && !skip.includes(value))!;
}

/** A blue value the target holds and the active player also holds, plus a wire of the target's that isn't it. */
function missFor(active: BBHandWire[][], target: BBHandWire[][]) {
  const mine = new Set(active.flat().filter((w) => !w.cut && w.color === "blue").map((w) => w.sortKey));
  for (const value of mine) {
    const slot = find(target, (wire) => wire.color === "blue" && wire.sortKey !== value);
    if (slot !== -1) return { value, slot };
  }
  throw new Error("No miss available");
}

describe("Dual Cut, end to end", () => {
  it("declare → the target's client cuts → the active player's client cuts their match → the turn passes", async () => {
    const built = build(4, ["a", "b", "c"], 3);
    await seat(built);
    const value = sharedValue(built.hands.a, built.hands.b);
    await as("a", () => actions.declareDualCut(roomCode, "a", "b", [blueValue(built.hands.b, value)], value));
    expect((await readGame()).phase).toBe("resolving");
    expect(await as("b", () => actions.resolveDualCutAsTarget(roomCode, "b"))).toEqual({ status: "done" });
    const own = await as("a", () => actions.completeOwnCut(roomCode, "a"));
    if (own.status === "needs-choice") await as("a", () => actions.completeOwnCut(roomCode, "a", own.options[0]));
    const game = await readGame();
    expect(game.phase).toBe("playing");
    expect(game.turn).toBe("b");
    expect(game.cutCounts.blue[value]).toBe(2);
    expect((await readHand("b")).flat()[blueValue(built.hands.b, value)].cut).toBe(true);
  });

  it("a miss places an info token and advances the dial; the Double Detector can't name yellow (FAQ)", async () => {
    const built = build(4, ["a", "b", "c"], 5);
    await seat(built);
    const { value, slot } = missFor(built.hands.a, built.hands.b);
    await as("a", () => actions.declareDualCut(roomCode, "a", "b", [slot], value));
    await as("b", () => actions.resolveDualCutAsTarget(roomCode, "b"));
    const game = await readGame();
    expect(game.dial.wrongGuesses).toBe(1);
    expect(slotsOf(game, "b")[slot].info).toEqual({ color: "blue", value: built.hands.b.flat()[slot].sortKey });
    expect(game.turn).toBe("b");
  });

  it("cutting a red wire explodes the bomb and shows that wire to everyone", async () => {
    const built = build(4, ["a", "b", "c"], 5);
    const target = (["b", "c"] as const).find((uid) => find(built.hands[uid], (w) => w.color === "red") !== -1)!;
    expect(target).toBeDefined();
    await seat(built);
    const slot = find(built.hands[target], (w) => w.color === "red");
    const value = built.hands.a.flat().find((w) => w.color === "blue")!.sortKey;
    await as("a", () => actions.declareDualCut(roomCode, "a", target, [slot], value));
    await as(target, () => actions.resolveDualCutAsTarget(roomCode, target));
    const game = await readGame();
    expect(game.phase).toBe("mission-lost");
    expect(slotsOf(game, target)[slot]).toMatchObject({ cut: true, revealed: { color: "red" } });
    expect((await readHand(target)).flat()[slot].cut).toBe(true);
  });

  it("a miss that blows the detonator also shows that wire to everyone, whatever its color", async () => {
    const built = build(4, ["a", "b", "c"], 5, (b) => ({ ...b, game: { ...b.game, dial: { ...b.game.dial, wrongGuesses: b.game.dial.limit - 1 } } }));
    await seat(built);
    const { value, slot } = missFor(built.hands.a, built.hands.b);
    await as("a", () => actions.declareDualCut(roomCode, "a", "b", [slot], value));
    await as("b", () => actions.resolveDualCutAsTarget(roomCode, "b"));
    const game = await readGame();
    expect(game.phase).toBe("mission-lost");
    expect(slotsOf(game, "b")[slot]).toMatchObject({ cut: true, revealed: { color: "blue", sortKey: built.hands.b.flat()[slot].sortKey } });
  });

  it("a miss logs only what the token shows: even/odd in 21, nothing true for Red Herring in 17", async () => {
    const built = build(21, ["a", "b", "c"], 5);
    await seat(built);
    const { value, slot } = missFor(built.hands.a, built.hands.b);
    await as("a", () => actions.declareDualCut(roomCode, "a", "b", [slot], value));
    await as("b", () => actions.resolveDualCutAsTarget(roomCode, "b"));
    const actual = built.hands.b.flat()[slot].sortKey;
    const text = (await readGame()).log.at(-1)!.text;
    expect(text).toMatch(new RegExp(`wire is ${actual % 2 === 0 ? "even" : "odd"}\\.$`));
    expect(text).not.toMatch(new RegExp(`\\b${actual}\\b`));

    await testEnv.clearFirestore();
    // Red Herring is the captain, who plays first: hand the turn to someone else, who misses on their stand.
    const herring = build(17, ["a", "b", "c"], 6, (b) => ({ ...b, game: { ...b.game, turn: b.game.playerOrder[1] } }));
    const target = (herring.game.ruleState.redHerring as { uid: string }).uid;
    const active = herring.game.turn;
    expect(target).not.toBe(active);
    await seat(herring);
    const miss = missFor(herring.hands[active], herring.hands[target]);
    await as(active, () => actions.declareDualCut(roomCode, active, target, [miss.slot], miss.value));
    await as(target, () => actions.resolveDualCutAsTarget(roomCode, target));
    const herringLog = (await readGame()).log.at(-1)!.text;
    expect(herringLog).toMatch(/wire didn't match\.$/);
    expect(herringLog).not.toContain(String(herring.hands[target].flat()[miss.slot].sortKey) + ".");
  });

  it("39: the action that ends a round is logged before the end-of-round discard", async () => {
    // Captain "a" played; it's "b"'s turn, the last of the round.
    const built = build(39, ["a", "b"], 7, (b) => ({ ...b, game: { ...b.game, turn: b.game.playerOrder[1] } }));
    const [captain, last] = built.game.playerOrder;
    await seat(built);
    const { value, slot } = missFor(built.hands[last], built.hands[captain]);
    await as(last, () => actions.declareDualCut(roomCode, last, captain, [slot], value));
    await as(captain, () => actions.resolveDualCutAsTarget(roomCode, captain));
    const log = (await readGame()).log.map((entry) => entry.text);
    expect(log.at(-2)).toMatch(/^❌/);
    expect(log.at(-1)).toMatch(/End of the round/);
  });

  it("the Double Detector can't name yellow (FAQ)", async () => {
    const built = build(4, ["a", "b", "c"], 5);
    const holder = ["a", "b", "c"].find((uid) => find(built.hands[uid], (wire) => wire.color === "yellow") !== -1)!;
    const target = ["a", "b", "c"].find((uid) => uid !== holder)!;
    await seat({ ...built, game: { ...built.game, turn: holder } });
    await expect(as(holder, () => actions.declareDualCut(roomCode, holder, target, [0, 1], "yellow", "double"))).rejects.toThrow(/can't name yellow/);
  });
});

describe("Equipment", () => {
  /** Swap a's wire `fromA` for b's wire `fromB` through all three Walkie-Talkies steps. */
  async function walkie(built: BuiltMission, fromA: number, fromB: number) {
    await as("a", () => actions.startWalkieTalkies(roomCode, "a", "b", fromA));
    await as("b", () => actions.returnWalkieTalkies(roomCode, "b", fromB));
    await as("a", () => actions.finishWalkieTalkies(roomCode, "a"));
    const game = await readGame();
    const aWire = built.hands.a.flat()[fromA];
    const bWire = built.hands.b.flat()[fromB];
    const atB = (await readHand("b")).flat().findIndex((wire) => wire.id === aWire.id);
    const atA = (await readHand("a")).flat().findIndex((wire) => wire.id === bWire.id);
    return { game, atA, atB };
  }
  const withTokens = (built: BuiltMission, fromA: number, fromB: number): BuiltMission => {
    const stands = unwrapPublic(built.game.stands);
    const mark = (uid: string, index: number, value: number) => {
      let i = 0;
      stands[uid] = stands[uid].map((slots) => slots.map((slot) => (i++ === index ? { ...slot, info: { color: "blue" as const, value } } : slot)));
    };
    mark("a", fromA, built.hands.a.flat()[fromA].sortKey);
    mark("b", fromB, built.hands.b.flat()[fromB].sortKey);
    const wrapped = Object.fromEntries(Object.entries(stands).map(([uid, list]) => [uid, list.map((slots) => ({ slots }))]));
    return { ...built, game: { ...built.game, stands: wrapped, equipment: [{ id: 2, unlocked: true, used: false }] } };
  };

  it("Walkie-Talkies: each wire's info token travels with it to the new stand (FAQ)", async () => {
    const base = build(4, ["a", "b", "c"], 7);
    const fromA = find(base.hands.a, (w) => w.color === "blue");
    const fromB = find(base.hands.b, (w) => w.color === "blue");
    const built = withTokens(base, fromA, fromB);
    await seat(built);
    const { game, atA, atB } = await walkie(built, fromA, fromB);
    expect(game.pendingSwap).toBeNull();
    expect(slotsOf(game, "b")[atB].info).toEqual({ color: "blue", value: built.hands.a.flat()[fromA].sortKey });
    expect(slotsOf(game, "a")[atA].info).toEqual({ color: "blue", value: built.hands.b.flat()[fromB].sortKey });
  });

  it("Walkie-Talkies in mission 24: swapped tokens are discarded", async () => {
    const base = build(24, ["a", "b", "c"], 7);
    const fromA = find(base.hands.a, (w) => w.color === "blue");
    const fromB = find(base.hands.b, (w) => w.color === "blue");
    const built = withTokens(base, fromA, fromB);
    await seat(built);
    const { game, atA, atB } = await walkie(built, fromA, fromB);
    expect(slotsOf(game, "b")[atB].info).toBeUndefined();
    expect(slotsOf(game, "a")[atA].info).toBeUndefined();
  });

  it("Coffee Mug in mission 29: the active player takes the face-down card and the dial doesn't move (FAQ)", async () => {
    const built = build(29, ["a", "b", "c"], 9, (b) => ({ ...b, game: { ...b.game, equipment: [{ id: 11, unlocked: true, used: false }] } }));
    await seat(built);
    const card = (built.game.ruleState.guessingGame as { hands: Record<string, number[]> }).hands.c[0];
    await as("c", () => actions.playGuessNumber(roomCode, "c", card));
    await as("a", () => actions.passTurnWithCoffee(roomCode, "a", "b"));
    const game = await readGame();
    const state = game.ruleState.guessingGame as { hands: Record<string, number[]>; played: unknown };
    expect(game.turn).toBe("b");
    expect(game.dial.wrongGuesses).toBe(0);
    expect(state.played).toBeNull();
    expect(state.hands.a).toContain(card);
  });
});

describe("Constraints and can't play", () => {
  const shared = (built: BuiltMission, current: string): BuiltMission => ({
    ...built,
    game: { ...built.game, ruleState: { ...built.game.ruleState, sharedConstraint: { deck: [], current, swapped: false, skips: 0 } } },
  });

  it("L: a miss advances the dial 2; H: a miss places no token and hides the value", async () => {
    const base = build(32, ["a", "b", "c", "d"], 11);
    const { value, slot } = missFor(base.hands.a, base.hands.b);
    for (const card of ["L", "H"]) {
      const built = shared(base, card);
      // Pick a wire H allows (no token) and a value that fits L/H (no number limit).
      await seat(built);
      await as("a", () => actions.declareDualCut(roomCode, "a", "b", [slot], value));
      await as("b", () => actions.resolveDualCutAsTarget(roomCode, "b"));
      const game = await readGame();
      expect(game.dial.wrongGuesses).toBe(card === "L" ? 2 : 1);
      expect(slotsOf(game, "b")[slot].info === undefined).toBe(card === "H");
      // H: the log doesn't reveal the missed wire's value either.
      expect(game.log.at(-1)!.text.includes("wire is a")).toBe(card === "L");
      await testEnv.clearFirestore();
    }
  });

  it("number constraints block values on the server, and J blocks the far-left wire", async () => {
    const base = build(32, ["a", "b", "c"], 12);
    const odd = base.hands.a.flat().find((w) => w.color === "blue" && w.sortKey % 2 === 1)!.sortKey;
    await seat(shared(base, "A"));
    await expect(as("a", () => actions.declareDualCut(roomCode, "a", "b", [1], odd))).rejects.toThrow(/Constraint A/);
    await testEnv.clearFirestore();
    const any = base.hands.a.flat().find((w) => w.color === "blue")!.sortKey;
    await seat(shared(base, "J"));
    await expect(as("a", () => actions.declareDualCut(roomCode, "a", "b", [0], any))).rejects.toThrow(/Constraint J/);
  });

  it("31: picks go in order; with no cut that fits, the player flips their card and keeps playing", async () => {
    const built = build(31, ["a", "b", "c"], 13, (b) => {
      // a holds only odd wires, so constraint A ("only even") can't be followed.
      const hands = { ...b.hands, a: [[{ id: "B1-9", color: "blue" as const, sortKey: 1, cut: false }, { id: "B3-9", color: "blue" as const, sortKey: 3, cut: false }]] };
      const stands = { ...b.game.stands, a: [{ slots: [{ cut: false }, { cut: false }] }] };
      return { hands, game: { ...b.game, stands } };
    });
    await seat(built);
    await expect(as("b", () => actions.chooseConstraint(roomCode, "b", "A"))).rejects.toThrow(/not your turn/);
    await as("a", () => actions.chooseConstraint(roomCode, "a", "A"));
    await as("b", () => actions.chooseConstraint(roomCode, "b", "C"));
    await as("c", () => actions.chooseConstraint(roomCode, "c", "E"));
    await expect(as("a", () => actions.declareDualCut(roomCode, "a", "b", [0], 1))).rejects.toThrow(/Constraint A/);
    await as("a", () => actions.declareCantPlay(roomCode, "a"));
    const game = await readGame();
    expect((game.ruleState.chosenConstraints as { flipped: string[] }).flipped).toEqual(["a"]);
    expect(game.turn).toBe("a");
    await expect(as("b", () => actions.declareCantPlay(roomCode, "b"))).rejects.toThrow(/not your turn/);
  });

  it("FAQ 9: a player with only later-sequence wires declares it, and the bomb explodes", async () => {
    const built = build(9, ["a", "b", "c"], 14, (b) => {
      const later = (b.game.ruleState.sequence as { cards: number[] }).cards[2];
      const hands = { ...b.hands, a: [[{ id: `B${later}-9`, color: "blue" as const, sortKey: later, cut: false }]] };
      return { hands, game: { ...b.game, stands: { ...b.game.stands, a: [{ slots: [{ cut: false }] }] } } };
    });
    await seat(built);
    await as("a", () => actions.declareCantPlay(roomCode, "a"));
    expect((await readGame()).phase).toBe("mission-lost");
  });

  it("34: a wrong accusation costs a dial space", async () => {
    const built = build(34, ["a", "b", "c"], 15);
    const weakest = (built.game.ruleState.weakestLink as { weakest: string }).weakest;
    const accuser = weakest === "a" ? "b" : "a";
    const innocent = ["a", "b", "c"].find((uid) => uid !== accuser && uid !== weakest)!;
    await seat({ ...built, game: { ...built.game, turn: accuser } });
    await as(accuser, () => actions.accuseWeakest(roomCode, accuser, innocent, "A"));
    expect((await readGame()).dial.wrongGuesses).toBe(1);
    await expect(as(accuser, () => actions.accuseWeakest(roomCode, accuser, weakest, "B"))).rejects.toThrow(/already/);
  });
});

describe("Mission special actions", () => {
  it("20: detectors can't point at an X wire, a plain Dual Cut can", async () => {
    const built = build(20, ["a", "b", "c"], 16);
    await seat(built);
    const x = slotsOf(built.game, "b").findIndex((slot) => slot.mark === "x");
    const any = built.hands.a.flat().find((w) => w.color === "blue")!.sortKey;
    await expect(as("a", () => actions.declareDualCut(roomCode, "a", "b", [x - 1, x], any, "double"))).rejects.toThrow(/X wire/);
    await as("a", () => actions.declareDualCut(roomCode, "a", "b", [x], any));
    expect((await readGame()).phase).toBe("resolving");
  });

  it("35: an X wire can't be pointed at until every yellow is cut", async () => {
    const built = build(35, ["a", "b", "c"], 17);
    await seat(built);
    const x = slotsOf(built.game, "b").findIndex((slot) => slot.mark === "x");
    const any = built.hands.a.flat().find((w, i) => w.color === "blue" && slotsOf(built.game, "a")[i].mark !== "x")!.sortKey;
    await expect(as("a", () => actions.declareDualCut(roomCode, "a", "b", [x], any))).rejects.toThrow(/yellow/);
  });

  it("23: Identify all four cuts the number's wires on every stand, then the equipment deck unlocks", async () => {
    const built = build(23, ["a", "b", "c"], 18);
    const { value, deck } = built.game.ruleState.forwich as { value: number; deck: number[] };
    await seat(built);
    const picks = ["a", "b", "c"].flatMap((uid) => built.hands[uid].flat().flatMap((w, slot) => (w.color === "blue" && w.sortKey === value ? [{ uid, slot }] : [])));
    await as("a", () => actions.declareIdentify(roomCode, "a", picks));
    for (const uid of ["b", "c"]) if (picks.some((pick) => pick.uid === uid)) await as(uid, () => actions.resolveGroupCutAsOwner(roomCode, uid));
    const game = await readGame();
    expect(game.cutCounts.blue[value]).toBe(4);
    expect(game.equipment.length).toBeGreaterThan(0);
    expect(game.equipment.every((card) => card.unlocked && deck.includes(card.id))).toBe(true);
    expect(game.turn).toBe("b");
  });

  it("23: a wrong pick in Identify all four explodes the bomb on the owner's check", async () => {
    const built = build(23, ["a", "b", "c"], 18);
    const { value } = built.game.ruleState.forwich as { value: number };
    await seat(built);
    const right = ["a", "b", "c"].flatMap((uid) => built.hands[uid].flat().flatMap((w, slot) => (w.color === "blue" && w.sortKey === value ? [{ uid, slot }] : [])));
    const wrongB = { uid: "b", slot: find(built.hands.b, (w) => !(w.color === "blue" && w.sortKey === value)) };
    const picks = [...right.filter((pick) => pick.uid !== "b").slice(0, 3), wrongB].slice(0, 4);
    while (picks.length < 4) picks.unshift(right.find((pick) => !picks.includes(pick))!);
    await as("a", () => actions.declareIdentify(roomCode, "a", picks));
    const owners = [...new Set(picks.map((pick) => pick.uid))].filter((uid) => uid !== "a");
    for (const uid of owners) {
      if ((await readGame()).phase !== "resolving") break;
      await as(uid, () => actions.resolveGroupCutAsOwner(roomCode, uid));
    }
    expect((await readGame()).phase).toBe("mission-lost");
  });

  it("41: a found tripwire is cut and the dial moves back; a blue miss gets a token and (1 from the skull) explodes", async () => {
    let seed = 19;
    while (find(build(41, ["a", "b", "c"], seed).hands.b, (w) => w.color === "yellow") === -1) seed += 1;
    const built = build(41, ["a", "b", "c"], seed);
    await seat(built);
    const yellow = find(built.hands.b, (w) => w.color === "yellow");
    await as("a", () => actions.declareTripwire(roomCode, "a", "b", yellow));
    await as("b", () => actions.resolveTripwireAsTarget(roomCode, "b"));
    let game = await readGame();
    expect(game.cutCounts.yellow).toBe(1);
    expect(game.dial.wrongGuesses).toBe(built.game.dial.wrongGuesses - 1);
    expect(game.turn).toBe("b");

    await testEnv.clearFirestore();
    await seat(built);
    const blue = find(built.hands.b, (w) => w.color === "blue");
    await as("a", () => actions.declareTripwire(roomCode, "a", "b", blue));
    await as("b", () => actions.resolveTripwireAsTarget(roomCode, "b"));
    game = await readGame();
    expect(slotsOf(game, "b")[blue].info).toEqual({ color: "blue", value: built.hands.b.flat()[blue].sortKey });
    expect(game.phase).toBe("mission-lost");
  });

  it("38: the captain's flipped-wire Dual Cut cuts both wires when right, and explodes when wrong", async () => {
    // Find a deal where the flipped wire is blue, b holds that value, and the captain holds none visibly.
    let seed = 20;
    const fits = (b: BuiltMission) => {
      const flipped = b.hands.a.flat().at(-1)!;
      const visible = b.hands.a.flat().slice(0, -1);
      const unseen = Array.from({ length: 12 }, (_, i) => i + 1).filter((v) => !visible.some((w) => w.color === "blue" && w.sortKey === v));
      // The flipped value is one the captain doesn't visibly hold, and there's another such value to guess wrong.
      return flipped.color === "blue" && blueValue(b.hands.b, flipped.sortKey) !== -1 && unseen.includes(flipped.sortKey) && unseen.length >= 2;
    };
    while (!fits(build(38, ["a", "b", "c"], seed))) seed += 1;
    const built = build(38, ["a", "b", "c"], seed);
    const flipped = built.hands.a.flat().at(-1)!;
    await seat(built);
    await expect(as("a", () => actions.declareDualCut(roomCode, "a", "b", [0, 1], flipped.sortKey, "double"))).rejects.toThrow(/No detectors/);
    await as("a", () => actions.declareDualCut(roomCode, "a", "b", [blueValue(built.hands.b, flipped.sortKey)], flipped.sortKey));
    await as("b", () => actions.resolveDualCutAsTarget(roomCode, "b"));
    await as("a", () => actions.completeOwnCut(roomCode, "a"));
    let game = await readGame();
    expect(game.phase).toBe("playing");
    expect(slotsOf(game, "a").at(-1)!.cut).toBe(true);
    // Teammates can't point at it.
    await testEnv.clearFirestore();
    await seat({ ...built, game: { ...built.game, turn: "b" } });
    const any = built.hands.b.flat().find((w) => w.color === "blue")!.sortKey;
    await expect(as("b", () => actions.declareDualCut(roomCode, "b", "a", [built.hands.a.flat().length - 1], any))).rejects.toThrow(/Only the captain/);

    // A wrong claim explodes: here the teammate's wire doesn't match the named value.
    await testEnv.clearFirestore();
    await seat(built);
    const visible = new Set(built.hands.a.flat().slice(0, -1).filter((w) => w.color === "blue").map((w) => w.sortKey));
    const wrongValue = Array.from({ length: 12 }, (_, i) => i + 1).find((v) => v !== flipped.sortKey && !visible.has(v))!;
    const miss = find(built.hands.b, (w) => !(w.color === "blue" && w.sortKey === wrongValue) && w.color !== "red");
    await as("a", () => actions.declareDualCut(roomCode, "a", "b", [miss], wrongValue));
    await as("b", () => actions.resolveDualCutAsTarget(roomCode, "b"));
    game = await readGame();
    expect(game.phase).toBe("mission-lost");
    expect(game.result?.reason).toMatch(/flipped/);
  });

  it("35: no setup info token in front of an X wire (the X token is there)", async () => {
    const raw = buildMissionWithRules(["a", "b"], getMission(35), seeded(22));
    await seat(raw);
    const x = raw.hands.a[0].length - 1;
    expect(raw.hands.a[0][x].color).toBe("blue");
    await expect(as("a", () => actions.placeSetupInfo(roomCode, "a", x))).rejects.toThrow(/X token/);
    const other = raw.hands.a[0].findIndex((w, i) => w.color === "blue" && i !== x);
    await as("a", () => actions.placeSetupInfo(roomCode, "a", other));
    expect(slotsOf(await readGame(), "a")[other].info).toBeTruthy();
  });

  it("22: setup tokens go beside the stand (values you don't hold); then the draft hands tokens to the left", async () => {
    const raw = buildMissionWithRules(["a", "b", "c"], getMission(22), seeded(21));
    await seat(raw);
    const held = raw.hands.a.flat().find((w) => w.color === "blue")!.sortKey;
    const missing = missingValues(raw.hands.a.flat());
    await expect(as("a", () => actions.placeSetupInfo(roomCode, "a", null, held))).rejects.toThrow(/can't place/);
    for (const value of missing.slice(0, 2)) await as("a", () => actions.placeSetupInfo(roomCode, "a", null, value));
    // With fewer than 2 values missing, the player says they're done.
    if (missing.length < 2) await as("a", () => actions.placeSetupInfo(roomCode, "a", null));
    let game = await readGame();
    expect(game.besideTokens?.a).toEqual(missing.slice(0, 2));
    expect(game.setupDone).toContain("a");

    // The draft: a gives b a value b holds; b's client places it on a matching wire.
    await testEnv.clearFirestore();
    const drafting = build(22, ["a", "b", "c"], 21, (b) => ({
      ...b,
      game: { ...b.game, ruleState: { ...b.game.ruleState, tokenDraft: { bag: [], status: "drafting", queue: ["a", "b", "c"], offer: [], holding: null } } },
    }));
    await seat(drafting);
    const forB = drafting.hands.b.flat().find((w) => w.color === "blue")!.sortKey;
    await as("a", () => actions.takeDraftedToken(roomCode, "a", forB));
    await expect(as("c", () => actions.placeDraftedToken(roomCode, "c", null))).rejects.toThrow(/no token/);
    const slot = blueValue(drafting.hands.b, forB);
    await as("b", () => actions.placeDraftedToken(roomCode, "b", slot));
    game = await readGame();
    expect(slotsOf(game, "b")[slot].info).toEqual({ color: "blue", value: forB });
    expect((game.ruleState.tokenDraft as { queue: string[]; holding: unknown }).holding).toBeNull();
  });

  it("26: flip a card you hold, then only that value can be cut", async () => {
    const built = build(26, ["a", "b", "c"], 22);
    await seat(built);
    const mine = built.hands.a.flat().find((w) => w.color === "blue")!.sortKey;
    const other = built.hands.a.flat().find((w) => w.color === "blue" && w.sortKey !== mine)?.sortKey;
    await as("a", () => actions.flipPickedNumber(roomCode, "a", mine));
    expect((await readGame()).ruleState.pickNumber).toMatchObject({ current: mine });
    if (other !== undefined) await expect(as("a", () => actions.declareDualCut(roomCode, "a", "b", [0], other))).rejects.toThrow(/must be a/);
  });

  it("36: the captain places the arrow; 39: dealt cards become tokens; 25 and 30: anyone moves the dial / flips the deck", async () => {
    const seq = build(36, ["a", "b", "c"], 23);
    await seat(seq);
    await expect(as("b", () => actions.placeSequenceArrow(roomCode, "b", true))).rejects.toThrow(/not your turn/);
    await as("a", () => actions.placeSequenceArrow(roomCode, "a", false));
    expect((await readGame()).ruleState.pointedSequence).toMatchObject({ atStart: false, choosing: null });

    await testEnv.clearFirestore();
    const noble = build(39, ["a", "b", "c"], 24);
    const card = noble.hands.a.flat().find((w) => w.color === "blue")!.sortKey;
    const state = noble.game.ruleState.nobleWires as Record<string, unknown>;
    await seat({ ...noble, game: { ...noble.game, ruleState: { ...noble.game.ruleState, nobleWires: { ...state, done: true, deck: [], dealt: { a: [card], b: [], c: [] } } } } });
    const slot = blueValue(noble.hands.a, card);
    await as("a", () => actions.placeDealtNumberToken(roomCode, "a", card, slot));
    expect(slotsOf(await readGame(), "a")[slot].info).toEqual({ color: "blue", value: card });

    await testEnv.clearFirestore();
    await seat(build(25, ["a", "b", "c"], 25));
    await as("c", () => actions.reportSpokenNumber(roomCode, "c"));
    expect((await readGame()).dial.wrongGuesses).toBe(1);

    await testEnv.clearFirestore();
    await seat(build(30, ["a", "b"], 26));
    const flipper = (await readGame()).turn;
    const other = flipper === "a" ? "b" : "a";
    await expect(as(other, () => actions.flipNextNumber(roomCode, other))).rejects.toThrow("Only the active player");
    await as(flipper, () => actions.flipNextNumber(roomCode, flipper));
    await expect(as(other, () => actions.advanceDetonator(roomCode, other))).rejects.toThrow("Only the active player");
    await as(flipper, () => actions.advanceDetonator(roomCode, flipper));
    expect((await readGame()).dial.wrongGuesses).toBe(1);
    expect(((await readGame()).ruleState.openDeck as { flipped: number[] }).flipped).toHaveLength(1);
  });
});
