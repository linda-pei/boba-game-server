import { describe, expect, it } from "vitest";
import { audioPosition, isAudioPaused, pauseAudio, resumeAudio, startAudio } from "./audioTimer";
import type { BBDeclared, BBGame } from "../../../types";
import { canRevealRed, drawExtraEquipment, finishTurn, flatWires, placeInfoToken, resolveDualCut, soloCutIndices, tokensLeft, unwrapPublic } from "../engine";
import { MISSIONS, getMission } from "../missions";
import {
  buildMissionWithRules,
  cutWithRules,
  activeConstraint,
  applyCantPlay,
  cantPlayOption,
  hasLegalMove,
  deadlyCheck,
  endTurnEffects,
  finishTurnWithRules,
  ruleCanClaimTurn,
  ruleCanCut,
  ruleCanPointAt,
  ruleCanReveal,
  ruleCanSolo,
  ruleIdentifyValue,
  ruleLockedSlot,
  ruleCanUseDoubleDetector,
  ruleCanUseEquipment,
  ruleFailDial,
  ruleFailPlacesToken,
  ruleLossReason,
  startPlayWithRules,
  ruleEquipmentFaceDown,
  ruleInfoToken,
  rulePostItOnCut,
  ruleSwapDiscardsTokens,
  setupInfoPolicy,
  unlockableTotals,
  wrongGuessLoss,
  wrongGuessToken,
} from "./index";
import { designateBatCutter, revealBatCard, type BatRadarState } from "./batRadar";
import type { RedAlertState } from "./redAlert";
import type { SecretRoleState } from "./secretRole";
import type { DeadlyValueState } from "./deadlyValue";
import type { ForwichState } from "./forwich";
import { pickConstraint, type ChosenConstraintsState } from "./chosenConstraints";
import type { ConstraintId } from "./constraints";
import { flippedIndex, isFlippedSlot } from "./flippedWire";
import { nobleTargets, placeNobleToken, type NobleWiresState } from "./nobleWires";
import { accuseWeakestLink, type WeakestLinkState } from "./weakestLink";
import { placeArrow, sequenceCurrent, type PointedSequenceState } from "./pointedSequence";
import { rewindForTripwire } from "./tripwires";
import { sharedConstraint, swapConstraint, type SharedConstraintState } from "./sharedConstraint";
import { flipOpenDeck, type OpenDeckState } from "./openDeck";
import { awaitingGuessCard, guessGiver, playGuessCard, type GuessingGameState } from "./guessingGame";
import { flipNumberCard, playableNumbers, type PickNumberState } from "./pickNumber";
import { draftRecipient, draftTargets, isDrafting, placeDraftToken, takeDraftToken, type TokenDraftState } from "./tokenDraft";
import type { RedTapeState } from "./redTape";
import type { RussianToolboxState } from "./russianToolbox";
import type { SequenceState } from "./sequence";

const seeded = (seed = 1) => () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
const cuts = (blue: Record<string, number>, yellow = 0) => ({ blue, red: 0, yellow });

describe("sequence (missions 9 & 16)", () => {
  const game = (state: SequenceState, blue: Record<string, number> = {}) =>
    ({ ...buildMissionWithRules(["a", "b"], getMission(9), seeded(1)).game, ruleState: { sequence: state }, cutCounts: cuts(blue) }) as BBGame;

  it("blocks later values until enough of the current one are cut", () => {
    const g = game({ cards: [4, 9, 2], index: 0 });
    expect(ruleCanCut(g, 4)).toBeNull();
    expect(ruleCanCut(g, 9)).toMatch(/cut the 4s first/);
    expect(ruleCanCut(g, 2)).toMatch(/cut the 4s first/);
    expect(ruleCanCut(g, 7)).toBeNull();
    expect(ruleCanCut(g, "yellow")).toBeNull();
  });

  it("advances after `threshold` cuts (2 in mission 9, 4 in mission 16)", () => {
    const built = buildMissionWithRules(["a", "b"], getMission(9), seeded(2));
    const [first] = (built.game.ruleState.sequence as SequenceState).cards;
    let g: BBGame = built.game;
    const wires = Object.entries(built.hands).flatMap(([uid, stands]) => stands.flat().map((wire, index) => ({ uid, wire, index })));
    wires.filter(({ wire }) => wire.color === "blue" && wire.sortKey === first).slice(0, 2).forEach(({ uid, wire, index }) => {
      g = cutWithRules(g, uid, index, wire);
    });
    expect((g.ruleState.sequence as SequenceState).index).toBe(1);

    const built16 = buildMissionWithRules(["a", "b"], getMission(16), seeded(2));
    expect(getMission(16).rules[0].params?.threshold).toBe(4);
    expect((built16.game.ruleState.sequence as SequenceState).cards).toHaveLength(3);
  });
});

describe("deadlyValue (mission 11)", () => {
  it("draws a value, skips the captain's setup token, blocks naming it, and makes it deadly", () => {
    const built = buildMissionWithRules(["cap", "b", "c"], getMission(11), seeded(3));
    const { value } = built.game.ruleState.deadlyValue as DeadlyValueState;
    expect(value).toBeGreaterThanOrEqual(1);
    expect(built.game.setupDone).toEqual(["cap"]);
    expect(ruleCanCut(built.game, value)).toMatch(/detonates/);
    const deadly = deadlyCheck(built.game);
    expect(deadly({ id: "x", color: "blue", sortKey: value })).toBe(true);
    expect(resolveDualCut([{ id: "x", color: "blue", sortKey: value }], value === 12 ? 1 : value + 1, deadly)).toEqual({ result: "explode" });
    expect(canRevealRed([[{ id: "x", color: "blue", sortKey: value, cut: false }]], deadly)).toBe(true);
  });

  it("never deals (or adds via False Bottom) an equipment card of the deadly value", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const built = buildMissionWithRules(["cap", "b", "c", "d", "e"], getMission(11), seeded(seed));
      const { value } = built.game.ruleState.deadlyValue as DeadlyValueState;
      expect(built.game.equipment.map((card) => card.id)).not.toContain(value);
      expect(unlockableTotals(built.game).blue[value]).toBe(0);
      const extra = drawExtraEquipment(getMission(11), built.game.equipment.map((card) => card.id), 12, seeded(seed), unlockableTotals(built.game));
      expect(extra).not.toContain(value);
    }
  });
});

describe("redTape (mission 12)", () => {
  const built = buildMissionWithRules(["a", "b", "c"], getMission(12), seeded(5));
  const state = built.game.ruleState.redTape as RedTapeState;

  it("covers every equipment card with a number card", () => {
    expect(Object.keys(state.covers)).toHaveLength(built.game.equipment.length);
  });

  it("needs both pairs; one pair when the numbers match", () => {
    const game = { ...built.game, ruleState: { redTape: { covers: { 3: 7, 5: 5 } } }, equipment: [{ id: 3, unlocked: false, used: false }, { id: 5, unlocked: false, used: false }] } as BBGame;
    const wire = (value: number) => ({ id: `B${value}`, color: "blue" as const, sortKey: value });
    const stands = { ...game.stands };
    const at = (g: BBGame, value: number) => ({ ...g, cutCounts: { ...g.cutCounts, blue: { ...g.cutCounts.blue, [value]: (g.cutCounts.blue[value] ?? 0) + 1 } } });
    // Own pair of 3s alone isn't enough.
    let g = at(at({ ...game, stands }, 3), 3);
    g = cutWithRules(at(g, 3), "a", 0, wire(3));
    expect(g.equipment.find((c) => c.id === 3)?.unlocked).toBe(false);
    // The covering 7s complete it.
    g = cutWithRules(at(g, 7), "a", 1, wire(7));
    expect(g.equipment.find((c) => c.id === 3)?.unlocked).toBe(true);
    // #5 covered by a 5: one pair of 5s satisfies both.
    g = cutWithRules(at(g, 5), "a", 2, wire(5));
    expect(g.equipment.find((c) => c.id === 5)?.unlocked).toBe(true);
  });
});

describe("russianToolbox (mission 15)", () => {
  it("keeps equipment face down and flips left to right as number cards are finished", () => {
    const built = buildMissionWithRules(["a", "b", "c"], getMission(15), seeded(7));
    const state = built.game.ruleState.russianToolbox as RussianToolboxState;
    expect(state.flipped).toBe(0);
    built.game.equipment.forEach((card) => expect(ruleEquipmentFaceDown(built.game, card.id)).toBe(true));

    let g: BBGame = built.game;
    const current = state.current!;
    const all = Object.entries(built.hands).flatMap(([uid, stands]) => stands.flat().map((wire, index) => ({ uid, wire, index })));
    all.filter(({ wire }) => wire.color === "blue" && wire.sortKey === current).forEach(({ uid, wire, index }) => {
      g = cutWithRules(g, uid, index, wire);
    });
    const after = g.ruleState.russianToolbox as RussianToolboxState;
    expect(after.flipped).toBe(1);
    expect(after.current).not.toBe(current);
    expect(g.equipment[0].unlocked).toBe(true);
    expect(ruleEquipmentFaceDown(g, g.equipment[0].id)).toBe(false);
    expect(ruleEquipmentFaceDown(g, g.equipment[1].id)).toBe(true);
  });
});

describe("secret roles (missions 14 & 17)", () => {
  it("the random Captain-card holder takes the role and goes first", () => {
    const seen = new Set<string>();
    for (let seed = 1; seed < 12; seed += 1) {
      const built = buildMissionWithRules(["a", "b", "c"], getMission(14), seeded(seed));
      const { uid } = built.game.ruleState.rookie as SecretRoleState;
      expect(built.game.captain).toBe(uid);
      expect(built.game.playerOrder[0]).toBe(uid);
      // Seats stay clockwise: the order is a rotation of a, b, c.
      expect(["abc", "bca", "cab"]).toContain(built.game.playerOrder.join(""));
      seen.add(uid);
    }
    expect(seen.size).toBeGreaterThan(1);
  });

  it("Rookie: a failed Dual Cut explodes, others don't; no Stabilizer for the Rookie", () => {
    const built = buildMissionWithRules(["a", "b", "c"], getMission(14), seeded(2));
    const rookieUid = (built.game.ruleState.rookie as SecretRoleState).uid;
    const other = built.game.playerOrder.find((p) => p !== rookieUid)!;
    expect(wrongGuessLoss(built.game, rookieUid, other)).toMatch(/Rookie/);
    expect(wrongGuessLoss(built.game, other, rookieUid)).toBeNull();
    expect(ruleCanUseEquipment(built.game, rookieUid, 9)).toMatch(/Stabilizer/);
    expect(ruleCanUseEquipment(built.game, rookieUid, 6)).toBeNull();
    expect(ruleCanUseEquipment(built.game, other, 9)).toBeNull();
  });

  it("Red Herring: 2 fake setup tokens, false tokens on misses, no equipment", () => {
    const built = buildMissionWithRules(["a", "b", "c"], getMission(17), seeded(3));
    const herring = (built.game.ruleState.redHerring as SecretRoleState).uid;
    const other = built.game.playerOrder.find((p) => p !== herring)!;
    expect(setupInfoPolicy(built.game, herring)).toEqual({ count: 2, fake: true });
    expect(setupInfoPolicy(built.game, other)).toEqual({ count: 1, fake: false });
    const wire = { id: "B5-1", color: "blue" as const, sortKey: 5 };
    const truth = { color: "blue" as const, value: 5 };
    expect(wrongGuessToken(built.game, wire, 8, herring, truth)).toEqual({ color: "blue", value: 8 });
    expect(wrongGuessToken(built.game, wire, "yellow", herring, truth)).toEqual({ color: "yellow" });
    expect(wrongGuessToken(built.game, wire, 8, other, truth)).toEqual(truth);
    expect(ruleCanUseEquipment(built.game, herring, 2)).toMatch(/can't use equipment/);
    expect(ruleCanUseEquipment(built.game, other, 2)).toBeNull();
  });
});

describe("timer, free turns and audio (missions 10 & 19)", () => {
  it("timer: starts when play begins and loses the mission when it runs out", () => {
    const built = buildMissionWithRules(["a", "b", "c"], getMission(10), seeded(1));
    expect(built.game.ruleState.timer).toEqual({ endsAt: null });
    const playing = startPlayWithRules(built.game, 1_000);
    expect(playing.ruleState.timer).toEqual({ endsAt: 1_000 + 15 * 60_000 });
    expect(ruleLossReason(playing, 1_000 + 15 * 60_000 - 1)).toBeNull();
    expect(ruleLossReason(playing, 1_000 + 15 * 60_000)).toBe("Time ran out.");
    const late = finishTurnWithRules({ ...playing, turn: "a" }, "a", 1_000 + 16 * 60_000);
    expect(late.phase).toBe("mission-lost");

    const twoPlayer = startPlayWithRules(buildMissionWithRules(["a", "b"], getMission(10), seeded(1)).game, 0);
    expect(twoPlayer.ruleState.timer).toEqual({ endsAt: 12 * 60_000 });
  });

  it("free turns: the turn opens after each action; the last player can't snip again (except with 2)", () => {
    const playing = startPlayWithRules(buildMissionWithRules(["a", "b", "c"], getMission(10), seeded(2)).game, 0);
    expect(playing.turn).toBe("");
    expect(ruleCanClaimTurn(playing, "b")).toBeNull();
    const after = finishTurnWithRules({ ...playing, turn: "b" }, "b", 1);
    expect(after.turn).toBe("");
    expect(ruleCanClaimTurn(after, "b")).toMatch(/just went/);
    expect(ruleCanClaimTurn(after, "c")).toBeNull();

    const two = startPlayWithRules(buildMissionWithRules(["a", "b"], getMission(10), seeded(2)).game, 0);
    const twoAfter = finishTurnWithRules({ ...two, turn: "a" }, "a", 1);
    expect(ruleCanClaimTurn(twoAfter, "a")).toBeNull();
  });

  it("free turns: players with no wires left can't snip", () => {
    const playing = startPlayWithRules(buildMissionWithRules(["a", "b", "c"], getMission(10), seeded(3)).game, 0);
    const emptied = { ...playing, stands: { ...playing.stands, c: playing.stands.c.map((stand) => ({ slots: stand.slots.map(() => ({ cut: true })) })) } };
    expect(ruleCanClaimTurn(emptied, "c")).toMatch(/no wires/);
  });

  it("free turns: the only player with wires left may go again (FAQ)", () => {
    const playing = startPlayWithRules(buildMissionWithRules(["a", "b", "c"], getMission(10), seeded(3)).game, 0);
    const empty = (stands: BBGame["stands"][string]) => stands.map((stand) => ({ slots: stand.slots.map(() => ({ cut: true })) }));
    const alone = { ...playing, stands: { ...playing.stands, b: empty(playing.stands.b), c: empty(playing.stands.c) } };
    const after = finishTurnWithRules({ ...alone, turn: "a" }, "a", 1);
    expect(ruleCanClaimTurn(after, "a")).toBeNull();
  });

  it("audio timer: waits until someone starts it for everyone", () => {
    const playing = startPlayWithRules(buildMissionWithRules(["a", "b"], getMission(19), seeded(4)).game, 42);
    expect(playing.ruleState.audioTimer).toEqual({ startedAt: null, pausedAt: null });
    const started = startAudio({ startedAt: null, pausedAt: null }, 500);
    expect(started).toEqual({ startedAt: 500, pausedAt: null });
    expect(startAudio(started, 900)).toBe(started);
    expect(String(getMission(19).rules[0].params?.url)).toMatch(/^https:\/\/cdn\.pegasus\.de\//);
  });

  it("audio timer: pausing holds everyone's position, resuming picks up there", () => {
    const started = { startedAt: 1_000, pausedAt: null };
    expect(audioPosition(started, 11_000)).toBe(10);
    const paused = pauseAudio(started, 11_000);
    expect(isAudioPaused(paused)).toBe(true);
    expect(audioPosition(paused, 99_000)).toBe(10);
    expect(pauseAudio(paused, 50_000)).toBe(paused);
    const resumed = resumeAudio(paused, 60_000);
    expect(resumed).toEqual({ startedAt: 50_000, pausedAt: null });
    expect(audioPosition(resumed, 65_000)).toBe(15);
    expect(audioPosition({ startedAt: null }, 5)).toBeNull();
    expect(() => pauseAudio({ startedAt: null }, 5)).toThrow();
  });
});

describe("redAlert (mission 13)", () => {
  const redsOf = (stands: { color: string }[][]) => stands.map((stand) => stand.filter((w) => w.color === "red").length);

  it("deals one red to each of the first three players", () => {
    const built = buildMissionWithRules(["a", "b", "c", "d"], getMission(13), seeded(1));
    expect(built.game.wireTotals.red).toBe(3);
    expect(["a", "b", "c", "d"].map((uid) => redsOf(built.hands[uid]).reduce((x, y) => x + y, 0))).toEqual([1, 1, 1, 0]);
    // Stands stay sorted with the red tucked in.
    Object.values(built.hands).flat().forEach((stand) => expect(stand.map((w) => w.sortKey)).toEqual([...stand.map((w) => w.sortKey)].sort((x, y) => x - y)));
    expect(built.game.markers.filter((m) => m.color === "red")).toHaveLength(3);
  });

  it("with 2 players the captain gets two reds, one per stand, and places no info token", () => {
    const built = buildMissionWithRules(["cap", "b"], getMission(13), seeded(2));
    expect(redsOf(built.hands.cap)).toEqual([1, 1]);
    expect(redsOf(built.hands.b).reduce((x, y) => x + y, 0)).toBe(1);
    expect(built.game.setupDone).toEqual(["cap"]);
  });

  it("draws a random setup token value per player and blocks Reveal Red", () => {
    const built = buildMissionWithRules(["a", "b", "c"], getMission(13), seeded(3));
    const { tokens } = built.game.ruleState.redAlert as RedAlertState;
    expect(Object.keys(tokens)).toEqual(["a", "b", "c"]);
    expect(setupInfoPolicy(built.game, "b")).toEqual({ count: 1, fake: false, value: tokens.b });
    expect(ruleCanReveal(built.game, "a")).toMatch(/Red Alert/);
  });
});

describe("batRadar (mission 18)", () => {
  const start = (players = ["a", "b", "c"], seed = 4) => buildMissionWithRules(players, getMission(18), seeded(seed));
  const answerAll = (game: BBGame, holders: string[]) => ({
    ...game,
    radar: { ...game.radar!, answers: Object.fromEntries(game.playerOrder.map((p) => [p, holders.includes(p)])) },
  });

  it("skips setup tokens, starts play and has no equipment", () => {
    const { game } = start();
    expect(game.phase).toBe("playing");
    expect((game.ruleState.batRadar as BatRadarState).active).toBe("a");
    expect(game.equipment).toEqual([]);
  });

  it("reveals a card (running the radar), then the active player chooses a holder to cut that value", () => {
    let { game } = start();
    expect(ruleCanCut(game, 3)).toMatch(/Reveal the number card/);
    game = revealBatCard(game, "a", seeded(1));
    const value = (game.ruleState.batRadar as BatRadarState).current!;
    expect(game.radar).toEqual({ by: "a", value, answers: { a: null, b: null, c: null } });
    expect(() => designateBatCutter(game, "a", "b")).toThrow(/Wait for everyone/);
    expect(ruleCanReveal(game, "a")).toMatch(/carry out the cut/);
    game = answerAll(game, ["b"]);
    expect(() => designateBatCutter(game, "a", "c")).toThrow(/holds a/);
    expect(() => designateBatCutter(game, "b", "b")).toThrow(/not your turn/);
    game = designateBatCutter(game, "a", "b");
    expect(game.turn).toBe("b");
    expect(ruleCanCut(game, value)).toBeNull();
    expect(ruleCanCut(game, value === 12 ? 11 : value + 1)).toMatch(/must be a/);
    // After b's cut the turn passes on from a (to b), and the card is cleared.
    const next = finishTurnWithRules(game, "b");
    expect(next.turn).toBe("b");
    expect(next.ruleState.batRadar).toMatchObject({ active: "b", current: null, designated: null });
  });

  it("skips fully cut values and reshuffles an empty deck", () => {
    const { game } = start();
    const state = game.ruleState.batRadar as BatRadarState;
    const done = { ...game, cutCounts: { ...game.cutCounts, blue: { [state.deck[0]]: 4 } } };
    expect((revealBatCard(done, "a").ruleState.batRadar as BatRadarState).current).toBe(state.deck[1]);
    const empty = { ...game, ruleState: { batRadar: { ...state, deck: [] } } };
    const drawn = revealBatCard(empty, "a", seeded(2)).ruleState.batRadar as BatRadarState;
    expect(drawn.deck).toHaveLength(11);
  });
});

describe("missions 20–30", () => {
  const blueWire = (value: number, copy = 1) => ({ id: `B${value}-${copy}`, color: "blue" as const, sortKey: value });
  const yellowWire = { id: "Y3.1", color: "yellow" as const, sortKey: 3.1 };
  const playing = (game: BBGame): BBGame => ({ ...game, phase: "playing" });

  it("20: each stand's X wire is moved to the right end and marked", () => {
    for (const players of [["a", "b"], ["a", "b", "c", "d"]]) {
      const built = buildMissionWithRules(players, getMission(20), seeded(5));
      players.forEach((uid) => {
        const hand = built.hands[uid];
        const slots = built.game.stands[uid].map((stand) => stand.slots);
        hand.forEach((wires, stand) => {
          expect(slots[stand].map((slot) => slot.mark ?? null)).toEqual(wires.map((_, i) => (i === wires.length - 1 ? "x" : null)));
          // The rest of the stand is still sorted.
          const rest = wires.slice(0, -1).map((wire) => wire.sortKey);
          expect(rest).toEqual([...rest].sort((x, y) => x - y));
        });
      });
      expect(built.game.equipment.map((card) => card.id)).not.toContain(2);
    }
  });

  it("21: tokens show even or odd; yellow keeps its token", () => {
    const { game } = buildMissionWithRules(["a", "b", "c"], getMission(21), seeded(1));
    expect(ruleInfoToken(game, blueWire(4), [])).toEqual({ parity: "even" });
    expect(ruleInfoToken(game, blueWire(7), [])).toEqual({ parity: "odd" });
    expect(ruleInfoToken(game, yellowWire, [])).toEqual({ color: "yellow" });
  });

  it("24: tokens count that value on the stand (cut wires too), never ×4 or on red", () => {
    const { game } = buildMissionWithRules(["a", "b", "c"], getMission(24), seeded(1));
    const stand = [blueWire(5, 1), blueWire(5, 2), blueWire(6), blueWire(9, 1), blueWire(9, 2), blueWire(9, 3), blueWire(9, 4)];
    expect(ruleInfoToken(game, blueWire(5, 1), stand)).toEqual({ count: 2 });
    expect(ruleInfoToken(game, blueWire(6), stand)).toEqual({ count: 1 });
    expect(ruleInfoToken(game, blueWire(9, 1), stand)).toBeNull();
    expect(ruleInfoToken(game, { id: "R4.5", color: "red", sortKey: 4.5 }, stand)).toBeNull();
    expect(rulePostItOnCut(game)).toBe(true);
    expect(ruleSwapDiscardsTokens(game)).toBe(true);
    expect(ruleSwapDiscardsTokens(buildMissionWithRules(["a", "b", "c"], getMission(21), seeded(1)).game)).toBe(false);
  });

  it("22: setup tokens go beside the stand; 2 yellow cuts start a give-left draft that pauses play", () => {
    const built = buildMissionWithRules(["a", "b", "c"], getMission(22), seeded(2));
    expect(setupInfoPolicy(built.game, "a")).toEqual({ count: 2, fake: false, beside: true });
    let game = playing(built.game);
    const yellows = (uid: string) => built.hands[uid].flat().flatMap((wire, index) => (wire.color === "yellow" ? [{ uid, index, wire }] : []));
    const [first, second] = ["a", "b", "c"].flatMap(yellows);
    game = cutWithRules(game, first.uid, first.index, first.wire);
    expect(isDrafting(game)).toBe(false);
    game = cutWithRules(game, second.uid, second.index, second.wire);
    expect(isDrafting(game)).toBe(true);
    expect(ruleCanCut(game, 5)).toMatch(/info tokens/);
    expect(ruleCanUseEquipment(game, "b", 6)).toMatch(/info tokens/);

    expect(() => takeDraftToken(game, "b", 5, "give")).toThrow(/not your turn/);
    game = takeDraftToken(game, "a", 5, "give");
    const draft = game.ruleState.tokenDraft as TokenDraftState;
    expect(draft.holding).toEqual({ uid: "b", token: 5 });
    game = placeDraftToken(game, "b", built.hands.b, draftTargets(game, "b", built.hands.b, 5)[0] ?? null);
    expect((game.ruleState.tokenDraft as TokenDraftState).holding).toBeNull();
    expect(tokensLeft(game, 5)).toBe(1);
    game = takeDraftToken(game, "b", "yellow", "give");
    game = placeDraftToken(game, "c", built.hands.c, draftTargets(game, "c", built.hands.c, "yellow")[0] ?? null);
    game = takeDraftToken(game, "c", 12, "give");
    expect((game.ruleState.tokenDraft as TokenDraftState).holding?.uid).toBe("a");
    game = placeDraftToken(game, "a", built.hands.a, draftTargets(game, "a", built.hands.a, 12)[0] ?? null);
    expect(isDrafting(game)).toBe(false);
    expect(ruleCanCut(game, 5)).toBeNull();
  });

  it("27: the draft lays out one random token per player from the box; no Double Detectors", () => {
    const built = buildMissionWithRules(["a", "b", "c", "d"], getMission(27), seeded(3));
    expect(Object.values(built.game.characters).every((character) => character.removed)).toBe(true);
    expect(built.game.equipment.map((card) => card.id)).not.toContain(7);
    let game = { ...playing(built.game), cutCounts: { ...built.game.cutCounts, yellow: 1 } };
    const yellow = built.hands.a.flat().findIndex((wire) => wire.color === "yellow");
    const owner = yellow === -1 ? ["b", "c", "d"].find((uid) => built.hands[uid].flat().some((wire) => wire.color === "yellow"))! : "a";
    const index = built.hands[owner].flat().findIndex((wire) => wire.color === "yellow");
    game = cutWithRules(game, owner, index, built.hands[owner].flat()[index]);
    const draft = game.ruleState.tokenDraft as TokenDraftState;
    expect(draft.offer).toHaveLength(4);
    expect(draft.queue).toEqual(game.playerOrder);
    game = takeDraftToken(game, "a", draft.offer[1], "pick");
    expect((game.ruleState.tokenDraft as TokenDraftState).holding).toEqual({ uid: "a", token: draft.offer[1] });
    expect((game.ruleState.tokenDraft as TokenDraftState).offer).toHaveLength(3);
  });

  it("27 and 29: with 2 players only, the captain places no setup token", () => {
    for (const id of [27, 29]) {
      expect(buildMissionWithRules(["a", "b"], getMission(id), seeded(1)).game.setupDone).toEqual(["a"]);
      expect(buildMissionWithRules(["a", "b", "c"], getMission(id), seeded(1)).game.setupDone).toEqual([]);
    }
  });

  it("23: no equipment; the number's 4 wires can't be cut alone; a card is discarded each round; done unlocks the deck", () => {
    const built = buildMissionWithRules(["a", "b", "c"], getMission(23), seeded(4));
    let game = playing(built.game);
    const state = game.ruleState.forwich as ForwichState;
    expect(game.equipment).toEqual([]);
    expect(state.deck).toHaveLength(7);
    expect(ruleCanCut(game, state.value)).toMatch(/together/);
    expect(ruleCanCut(game, state.value === 12 ? 1 : state.value + 1)).toBeNull();

    // a → b → c: the round ends when c's turn passes back to the captain.
    game = finishTurnWithRules(game, "a");
    game = finishTurnWithRules(game, "b");
    expect((game.ruleState.forwich as ForwichState).deck).toHaveLength(7);
    game = finishTurnWithRules(game, "c");
    expect((game.ruleState.forwich as ForwichState).deck).toEqual(state.deck.slice(1));

    ["a", "b", "c"].forEach((uid) =>
      built.hands[uid].flat().forEach((wire, index) => {
        if (wire.color === "blue" && wire.sortKey === state.value) game = cutWithRules(game, uid, index, wire);
      }),
    );
    const done = game.ruleState.forwich as ForwichState;
    expect(done.done).toBe(true);
    expect(game.equipment.map((card) => card.id)).toEqual(state.deck.slice(1));
    expect(game.equipment.every((card) => card.unlocked && !card.used)).toBe(true);
  });

  it("26: flip a face-up card you can cut, then only that value; cards come back once all are flipped", () => {
    const built = buildMissionWithRules(["a", "b", "c"], getMission(26), seeded(6));
    let game = playing(built.game);
    expect(ruleCanCut(game, 3)).toMatch(/Flip a number card/);
    const mine = playableNumbers(game, built.hands.a);
    const missing = Array.from({ length: 12 }, (_, i) => i + 1).find((value) => !mine.includes(value));
    if (missing !== undefined) expect(() => flipNumberCard(game, "a", missing, built.hands.a)).toThrow(/hold no/);
    game = flipNumberCard(game, "a", mine[0], built.hands.a);
    expect(ruleCanCut(game, mine[0])).toBeNull();
    expect(ruleCanCut(game, mine[0] === 12 ? 1 : mine[0] + 1)).toMatch(/must be a/);
    game = finishTurnWithRules(game, "a");
    const state = game.ruleState.pickNumber as PickNumberState;
    expect(state.current).toBeNull();
    expect(state.faceUp).not.toContain(mine[0]);
    // With every card face down, they all flip back up.
    const allDown = { ...game, ruleState: { ...game.ruleState, pickNumber: { faceUp: [], current: null } } };
    expect(playableNumbers(allDown, built.hands.b).length).toBeGreaterThan(0);
  });

  it("28: Captain Careless has no Double Detector or equipment, and their miss is fatal", () => {
    const { game } = buildMissionWithRules(["a", "b", "c"], getMission(28), seeded(1));
    expect(game.characters.a).toEqual({ used: false, removed: true });
    expect(game.characters.b).toEqual({ used: false });
    expect(ruleCanUseEquipment(game, "a", 6)).toMatch(/Careless/);
    expect(ruleCanUseEquipment(game, "b", 6)).toBeNull();
    expect(wrongGuessLoss(game, "a", "b")).toMatch(/Careless/);
    expect(wrongGuessLoss(game, "b", "a")).toBeNull();
  });

  it("29: the player on the right plays a card face down; cutting that value advances the dial", () => {
    const built = buildMissionWithRules(["a", "b", "c"], getMission(29), seeded(7));
    let game = playing(built.game);
    const start = game.ruleState.guessingGame as GuessingGameState;
    expect([start.hands.a.length, start.hands.b.length, start.hands.c.length]).toEqual([2, 2, 3]);
    expect(guessGiver(game)).toBe("c");
    expect(awaitingGuessCard(game)).toBe(true);
    expect(ruleCanCut(game, 4)).toMatch(/face down/);

    const card = start.hands.c[0];
    game = playGuessCard(game, "c", card);
    expect(awaitingGuessCard(game)).toBe(false);
    expect((game.ruleState.guessingGame as GuessingGameState).hands.c).toHaveLength(2);

    // a cuts a wire of that value this turn: the dial advances and a takes the card.
    const owner = ["a", "b", "c"].find((uid) => built.hands[uid].flat().some((wire) => wire.color === "blue" && wire.sortKey === card))!;
    const index = built.hands[owner].flat().findIndex((wire) => wire.color === "blue" && wire.sortKey === card);
    game = cutWithRules(game, owner, index, built.hands[owner].flat()[index]);
    game = finishTurnWithRules(game, "a");
    expect(game.dial.wrongGuesses).toBe(1);
    expect((game.ruleState.guessingGame as GuessingGameState).hands.a).toContain(card);
    expect(game.turn).toBe("b");
    expect(guessGiver(game)).toBe("a");
  });

  it("29 (FAQ): the Coffee Mug skip takes the face-down card without moving the dial; players out of wires give their cards to the deck", () => {
    const built = buildMissionWithRules(["a", "b", "c"], getMission(29), seeded(7));
    let game = playing(built.game);
    const card = (game.ruleState.guessingGame as GuessingGameState).hands.c[0];
    game = playGuessCard(game, "c", card);
    const skipped = endTurnEffects(game, "a");
    expect(skipped.dial.wrongGuesses).toBe(0);
    expect((skipped.ruleState.guessingGame as GuessingGameState).hands.a).toContain(card);
    expect((skipped.ruleState.guessingGame as GuessingGameState).played).toBeNull();

    // b runs out of wires: their cards go under the deck at the next upkeep.
    const before = skipped.ruleState.guessingGame as GuessingGameState;
    const out = { ...skipped, stands: { ...skipped.stands, b: skipped.stands.b.map((stand) => ({ slots: stand.slots.map(() => ({ cut: true })) })) } };
    const wire = built.hands.a.flat().findIndex((w) => w.color === "blue");
    const after = cutWithRules(out, "a", wire, built.hands.a.flat()[wire]).ruleState.guessingGame as GuessingGameState;
    expect(after.hands.b).toEqual([]);
    expect(after.deck).toEqual(expect.arrayContaining(before.hands.b));
  });

  it("30: the number deck flips one card at a time and reshuffles when empty", () => {
    const { game } = buildMissionWithRules(["a", "b"], getMission(30), seeded(1));
    let next = game;
    for (let i = 0; i < 12; i += 1) next = flipOpenDeck(next, seeded(2));
    const state = next.ruleState.openDeck as OpenDeckState;
    expect([...state.flipped].sort((x, y) => x - y)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
    expect(state.deck).toEqual([]);
    expect((flipOpenDeck(next, seeded(3)).ruleState.openDeck as OpenDeckState).flipped).toHaveLength(1);
  });
});

describe("missions 31–42", () => {
  const playing = (game: BBGame): BBGame => ({ ...game, phase: "playing" });
  const withShared = (game: BBGame, current: ConstraintId | null): BBGame => ({
    ...game,
    ruleState: { ...game.ruleState, sharedConstraint: { ...(game.ruleState.sharedConstraint as SharedConstraintState), current } },
  });
  const cutAll = (stands: BBGame["stands"][string]) => stands.map((stand) => ({ slots: stand.slots.map((slot) => ({ ...slot, cut: true })) }));

  it("constraint cards: numbers (yellow always allowed), pointing, Solo, equipment, fail token and dial", () => {
    const base = playing(buildMissionWithRules(["a", "b", "c"], getMission(32), seeded(1)).game);
    expect(ruleCanCut(withShared(base, "A"), 4)).toBeNull();
    expect(ruleCanCut(withShared(base, "A"), 5)).toMatch(/Constraint A/);
    expect(ruleCanCut(withShared(base, "A"), "yellow")).toBeNull();
    expect(ruleCanCut(withShared(base, "F"), 6)).toMatch(/Constraint F/);
    expect(ruleCanCut(withShared(base, "F"), 10)).toBeNull();
    expect(ruleCanSolo(withShared(base, "K"))).toMatch(/Constraint K/);
    expect(ruleCanUseEquipment(withShared(base, "G"), "b", 6)).toMatch(/Constraint G/);
    expect(ruleCanUseDoubleDetector(withShared(base, "G"), "b")).toMatch(/Constraint G/);
    expect(ruleCanUseEquipment(withShared(base, "H"), "b", 4)).toMatch(/Constraint H/);
    expect(ruleCanUseEquipment(withShared(base, "H"), "b", 6)).toBeNull();
    expect(ruleFailPlacesToken(withShared(base, "H"), "a")).toBe(false);
    expect(ruleFailDial(withShared(base, "L"), "a")).toBe(2);
    expect(ruleFailDial(withShared(base, null), "a")).toBe(1);
    // I / J: the rightmost / leftmost uncut wire of a teammate's stand.
    const stand = flatWires(unwrapPublic(base.stands).b);
    expect(ruleCanPointAt(withShared(base, "I"), "b", stand.length - 1)).toMatch(/Constraint I/);
    expect(ruleCanPointAt(withShared(base, "I"), "b", 0)).toBeNull();
    expect(ruleCanPointAt(withShared(base, "J"), "b", 0)).toMatch(/Constraint J/);
    const marked = placeInfoToken(base, "b", 1, { color: "blue", value: 3 });
    expect(ruleCanPointAt(withShared(marked, "H"), "b", 1)).toMatch(/Constraint H/);
  });

  it("FAQ 9/16: a player with nothing they may cut yet can only declare it, and the bomb explodes", () => {
    const built = buildMissionWithRules(["a", "b", "c"], getMission(9), seeded(2));
    const { cards } = built.game.ruleState.sequence as SequenceState;
    const later = cards[2];
    const hand = [[{ id: "B-x", color: "blue" as const, sortKey: later, cut: false }]];
    const game = playing(built.game);
    expect(cantPlayOption(game, "a", hand)).toMatch(/can't cut/);
    expect(applyCantPlay(game, "a", hand).game.phase).toBe("mission-lost");
    // With a cut available, there's no "can't play".
    expect(hasLegalMove(game, "a", built.hands.a)).toBe(true);
    expect(cantPlayOption(game, "a", built.hands.a)).toBeNull();
  });

  it("31: constraints are picked in order; a player who can't follow theirs flips it face down", () => {
    let game = playing(buildMissionWithRules(["a", "b", "c"], getMission(31), seeded(3)).game);
    expect(ruleCanCut(game, 4)).toMatch(/picked a constraint/);
    expect(() => pickConstraint(game, "b", "A")).toThrow(/not your turn/);
    game = pickConstraint(pickConstraint(pickConstraint(game, "a", "A"), "b", "C"), "c", "E");
    expect(activeConstraint(game, "a")?.id).toBe("A");
    expect(ruleCanCut(game, 3)).toMatch(/Constraint A/);
    const odd = [[{ id: "B3", color: "blue" as const, sortKey: 3, cut: false }]];
    expect(cantPlayOption(game, "a", odd)).toMatch(/flip/);
    game = applyCantPlay(game, "a", odd).game;
    expect(activeConstraint(game, "a")).toBeNull();
    expect(ruleCanCut(game, 3)).toBeNull();
  });

  it("32: only the captain swaps, once per turn; an empty deck means no constraint", () => {
    let game = playing(buildMissionWithRules(["a", "b", "c"], getMission(32), seeded(4)).game);
    const first = (game.ruleState.sharedConstraint as SharedConstraintState).current;
    expect(() => swapConstraint(game, "b")).toThrow(/captain/);
    game = swapConstraint(game, "a");
    expect((game.ruleState.sharedConstraint as SharedConstraintState).current).not.toBe(first);
    expect(() => swapConstraint(game, "a")).toThrow(/already/);
    game = finishTurnWithRules(game, "a");
    expect((game.ruleState.sharedConstraint as SharedConstraintState).swapped).toBe(false);
    const empty = { ...game, ruleState: { ...game.ruleState, sharedConstraint: { deck: [], current: "A", swapped: false, skips: 0 } } };
    expect(activeConstraint(swapConstraint(empty, "a"), "b")).toBeNull();
  });

  it("37: the card changes when a value's 4 wires are cut, and after a whole round of skips (dial +1)", () => {
    const built = buildMissionWithRules(["a", "b", "c"], getMission(37), seeded(5));
    let game = playing(built.game);
    const before = game.ruleState.sharedConstraint as SharedConstraintState;
    ["a", "b", "c"].forEach((uid) =>
      built.hands[uid].flat().forEach((wire, index) => {
        if (wire.color === "blue" && wire.sortKey === 1) game = cutWithRules(game, uid, index, wire);
      }),
    );
    expect((game.ruleState.sharedConstraint as SharedConstraintState).current).toBe(before.deck[0]);
    const skip = (g: BBGame, uid: string) => {
      const result = sharedConstraint.cantPlay!.apply(uid, { game: g, params: { mode: "progress" }, state: g.ruleState.sharedConstraint as SharedConstraintState });
      return { ...(result.game ?? g), ruleState: { ...(result.game ?? g).ruleState, sharedConstraint: result.state } };
    };
    game = skip(skip(game, "a"), "b");
    expect(game.dial.wrongGuesses).toBe(0);
    game = skip(game, "c");
    expect(game.dial.wrongGuesses).toBe(1);
    expect((game.ruleState.sharedConstraint as SharedConstraintState).current).toBe(before.deck[1]);
  });

  it("34: needs 3 players; only the weakest link's constraint applies; accusations and the reveal", () => {
    expect(() => buildMissionWithRules(["a", "b"], getMission(34), seeded(1))).toThrow(/at least 3/);
    let game = playing(buildMissionWithRules(["a", "b", "c"], getMission(34), seeded(6)).game);
    const state = game.ruleState.weakestLink as WeakestLinkState;
    expect(Object.values(game.characters).every((character) => character.removed)).toBe(true);
    const others = game.playerOrder.filter((uid) => uid !== state.weakest);
    others.forEach((uid) => expect(activeConstraint(game, uid)).toBeNull());
    expect(activeConstraint(game, state.weakest)?.id).toBe(state.constraints[state.weakest]);

    const accuser = game.turn === state.weakest ? others[0] : game.turn;
    game = { ...game, turn: accuser };
    const innocent = game.playerOrder.find((uid) => uid !== accuser && uid !== state.weakest)!;
    const wrong = accuseWeakestLink(game, accuser, innocent, "A");
    expect(wrong.right).toBe(false);
    expect(wrong.game.dial.wrongGuesses).toBe(1);
    expect(() => accuseWeakestLink(wrong.game, accuser, state.weakest, state.constraints[state.weakest])).toThrow(/already/);
    if (accuser !== state.weakest) {
      const right = accuseWeakestLink(game, accuser, state.weakest, state.constraints[state.weakest]);
      expect(right.right).toBe(true);
      expect(activeConstraint(right.game, state.weakest)).toBeNull();
      expect(Object.values(right.game.characters).some((character) => character.removed)).toBe(false);
    }
  });

  it("35: each stand's X wire is blue, and can't be cut until the yellows are", () => {
    const built = buildMissionWithRules(["a", "b", "c"], getMission(35), seeded(7));
    let game = playing(built.game);
    built.hands.b.forEach((stand) => expect(stand[stand.length - 1].color).toBe("blue"));
    const xSlot = flatWires(unwrapPublic(game.stands).b).findIndex((slot) => slot.mark === "x");
    expect(ruleCanPointAt(game, "b", xSlot)).toMatch(/yellow/);
    expect(ruleLockedSlot(game, "b", xSlot)).toBe(true);
    game = { ...game, cutCounts: { ...game.cutCounts, yellow: game.wireTotals.yellow } };
    expect(ruleCanPointAt(game, "b", xSlot)).toBeNull();
    expect(ruleLockedSlot(game, "b", xSlot)).toBe(false);
  });

  it("36: with one card left, nobody places the arrow: that card is simply next", () => {
    const built = buildMissionWithRules(["a", "b", "c"], getMission(36), seeded(8));
    const base = placeArrow(playing(built.game), "a", true);
    const { cards } = base.ruleState.pointedSequence as PointedSequenceState;
    let game: BBGame = { ...base, ruleState: { ...base.ruleState, pointedSequence: { cards: cards.slice(0, 2), atStart: true, choosing: null } } };
    let cutCount = 0;
    ["a", "b", "c"].forEach((uid) =>
      built.hands[uid].flat().forEach((wire, index) => {
        if (cutCount < 2 && wire.color === "blue" && wire.sortKey === cards[0]) {
          game = cutWithRules(game, uid, index, wire);
          cutCount += 1;
        }
      }),
    );
    const state = game.ruleState.pointedSequence as PointedSequenceState;
    expect(state.cards).toEqual([cards[1]]);
    expect(state.choosing).toBeNull();
    expect(sequenceCurrent(state)).toBe(cards[1]);
    expect(ruleCanCut(game, cards[1])).toBeNull();
  });

  it("36: the captain places the arrow; values go in arrow order; after 2 cuts the card leaves", () => {
    const built = buildMissionWithRules(["a", "b", "c"], getMission(36), seeded(8));
    let game = playing(built.game);
    const { cards } = game.ruleState.pointedSequence as PointedSequenceState;
    expect(ruleCanCut(game, cards[0])).toMatch(/sequence card/);
    // Waiting for the arrow isn't being stuck: no "can't cut anything" (which would explode the bomb).
    expect(cantPlayOption(game, "a", built.hands.a)).toBeNull();
    expect(() => placeArrow(game, "b", true)).toThrow(/not your turn/);
    game = placeArrow(game, "a", false);
    const last = cards[4];
    expect(ruleCanCut(game, cards[0])).toMatch(new RegExp(`cut the ${last}s first`));
    expect(ruleCanCut(game, last)).toBeNull();
    const off = Array.from({ length: 12 }, (_, i) => i + 1).find((value) => !cards.includes(value))!;
    expect(ruleCanCut(game, off)).toBeNull();
    let cutCount = 0;
    ["a", "b", "c"].forEach((uid) =>
      built.hands[uid].flat().forEach((wire, index) => {
        if (cutCount < 2 && wire.color === "blue" && wire.sortKey === last) {
          game = cutWithRules(game, uid, index, wire);
          cutCount += 1;
        }
      }),
    );
    const state = game.ruleState.pointedSequence as PointedSequenceState;
    expect(state.cards).toEqual(cards.slice(0, 4));
    expect(state.choosing).toBe(game.turn);
  });

  it("38: the captain's flipped wire faces the team; only the captain can cut it", () => {
    const built = buildMissionWithRules(["a", "b", "c"], getMission(38), seeded(9));
    const game = playing(built.game);
    const captainSlots = unwrapPublic(game.stands).a;
    const flipped = flippedIndex(game, "a");
    const last = captainSlots[captainSlots.length - 1];
    expect(flipped).toBe(flatWires(captainSlots).length - 1);
    const wire = built.hands.a.flat()[flipped];
    expect(last[last.length - 1].facing).toEqual({ color: wire.color, sortKey: wire.sortKey });
    expect(ruleCanPointAt({ ...game, turn: "b" }, "a", flipped)).toMatch(/Only the captain/);
    expect(ruleLockedSlot(game, "a", flipped)).toBe(true);
    // A teammate whose only possible cut is the flipped wire skips, and the dial advances.
    const alone = { ...game, turn: "b", stands: { ...game.stands, c: cutAll(game.stands.c), a: game.stands.a.map((stand) => ({ slots: stand.slots.map((slot) => (slot.mark ? slot : { ...slot, cut: true })) })) } };
    const bHand = [[{ id: "B5x", color: "blue" as const, sortKey: 5, cut: false }]];
    expect(cantPlayOption(alone, "b", bHand)).toMatch(/flipped/);
    expect(applyCantPlay(alone, "b", bHand).game.dial.wrongGuesses).toBe(1);
    expect(cantPlayOption({ ...alone, turn: "a" }, "a", [[]])).toBeNull();
  });

  it("39: the number's 4 wires go together; each round the face-up card is replaced from the deck; then the deck is dealt out as info", () => {
    const built = buildMissionWithRules(["a", "b", "c"], getMission(39), seeded(10));
    let game = playing(built.game);
    const state = game.ruleState.nobleWires as NobleWiresState;
    expect(game.equipment).toEqual([]);
    expect(state.deck).toHaveLength(8);
    expect(ruleIdentifyValue(game)).toBe(state.value);
    expect(ruleCanCut(game, state.value)).toMatch(/together/);
    expect(setupInfoPolicy(game, "a").value).toEqual(expect.any(Number));
    game = finishTurnWithRules(finishTurnWithRules(finishTurnWithRules(game, "a"), "b"), "c");
    expect((game.ruleState.nobleWires as NobleWiresState).deck).toHaveLength(7);
    const replaced = game.ruleState.nobleWires as NobleWiresState;
    expect(replaced.value).toBe(state.deck[0]);
    expect(replaced.discarded).toBe(state.value);
    expect(game.log.at(-1)?.text).toMatch(new RegExp(`the ${state.value} number card is discarded. The new number card is ${state.deck[0]}`));
    ["a", "b", "c"].forEach((uid) =>
      built.hands[uid].flat().forEach((wire, index) => {
        if (wire.color === "blue" && wire.sortKey === replaced.value) game = cutWithRules(game, uid, index, wire);
      }),
    );
    const done = game.ruleState.nobleWires as NobleWiresState;
    expect(done.done).toBe(true);
    expect(ruleIdentifyValue(game)).toBeNull();
    expect(Object.values(done.dealt).flat().sort()).toEqual([...state.deck.slice(1)].sort());
    const [card] = done.dealt.a;
    const targets = nobleTargets(game, "a", built.hands.a, card);
    const placed = placeNobleToken(game, "a", built.hands.a, card, targets[0] ?? null);
    expect((placed.ruleState.nobleWires as NobleWiresState).dealt.a).not.toContain(card);
  });

  it("41: one tripwire per player (not the captain with 5), the dial one space from the skull, yellow can't be named", () => {
    for (const players of [["a", "b"], ["a", "b", "c", "d", "e"]]) {
      const built = buildMissionWithRules(players, getMission(41), seeded(11));
      const yellows = (uid: string) => built.hands[uid].flat().filter((wire) => wire.color === "yellow").length;
      expect(built.game.wireTotals.yellow).toBe(Math.min(players.length, 4));
      expect(players.map(yellows)).toEqual(players.length === 5 ? [0, 1, 1, 1, 1] : [1, 1]);
      expect(built.game.dial.limit - built.game.dial.wrongGuesses).toBe(1);
      expect(ruleCanCut(playing(built.game), "yellow")).toMatch(/tripwire/);
      expect(built.game.equipment.map((card) => card.id)).not.toContain(13);
    }
    const game = playing(buildMissionWithRules(["a", "b", "c"], getMission(41), seeded(12)).game);
    expect(rewindForTripwire(game).wrongGuesses).toBe(game.dial.wrongGuesses - 1);
    // Only a tripwire and reds left, and nobody else has wires: it can't be found.
    const tripwireOnly = [[{ id: "Y", color: "yellow" as const, sortKey: 2.1, cut: false }]];
    const alone = { ...game, stands: { ...game.stands, b: cutAll(game.stands.b), c: cutAll(game.stands.c) } };
    expect(applyCantPlay(alone, "a", tripwireOnly).game.phase).toBe("mission-lost");
    expect(applyCantPlay(game, "a", tripwireOnly).endTurn).toBe(true);
  });

  it("33, 40 and 42 reuse even/odd tokens, ×N tokens and the audio track", () => {
    const g33 = buildMissionWithRules(["a", "b", "c"], getMission(33), seeded(1)).game;
    expect(ruleInfoToken(g33, { id: "B4", color: "blue", sortKey: 4 }, [])).toEqual({ parity: "even" });
    expect(buildMissionWithRules(["a", "b"], getMission(40), seeded(1)).game.setupDone).toEqual(["a"]);
    expect(String(getMission(42).rules[0].params?.url)).toMatch(/Mission-42\.mp3/);
  });
});

describe("rule-aware mission simulation", () => {
  // An all-knowing team that only takes moves the rules allow: Reveal (red/deadly), else a legal
  // Solo Cut, else a correct legal Dual Cut; a player with no legal move passes.
  function play(missionId: number, players: string[], seed: number) {
    const built = buildMissionWithRules(players, getMission(missionId), seeded(seed));
    const hands = built.hands;
    let game: BBGame = { ...built.game, phase: "playing" };
    // Turns end through the rules (mission 18's turn order, end-of-turn effects), except mission 10's
    // open turns, which this simulation doesn't claim.
    const freeTurns = getMission(missionId).rules.some((rule) => rule.id === "freeTurns");
    const endTurn = (g: BBGame, actor: string) => (freeTurns ? finishTurn(g, actor) : finishTurnWithRules(g, actor));
    const holds = (p: string, value: BBDeclared) => hands[p].flat().some((w) => !w.cut && resolveDualCut([w], value).result === "success");
    // Mission 31: everyone picks a constraint card, in order.
    while ((game.ruleState.chosenConstraints as ChosenConstraintsState | undefined)?.queue.length) {
      const state = game.ruleState.chosenConstraints as ChosenConstraintsState;
      game = pickConstraint(game, state.queue[0], state.offer[0]);
    }
    for (let guard = 0; guard < 900 && game.phase === "playing"; guard += 1) {
      // Mission 36: place the sequence card at the start whenever it's needed.
      const arrow = game.ruleState.pointedSequence as PointedSequenceState | undefined;
      if (arrow?.choosing) game = placeArrow(game, arrow.choosing, true);
      // Missions 22 & 27: hand out the drafted tokens (give each one to someone who holds it).
      while (isDrafting(game)) {
        const draft = game.ruleState.tokenDraft as TokenDraftState;
        const mode = getMission(missionId).rules.find((rule) => rule.id === "tokenDraft")!.params!.mode as "give" | "pick";
        if (!draft.holding) {
          const chooser = draft.queue[0];
          const recipient = draftRecipient(game, chooser, mode);
          const options: BBDeclared[] = mode === "pick" ? draft.offer : [...Array.from({ length: 12 }, (_, i) => i + 1), "yellow" as const].filter((v) => tokensLeft(game, v) > 0);
          game = takeDraftToken(game, chooser, options.find((v) => holds(recipient, v)) ?? options[0], mode);
        } else {
          const { uid: holder, token } = draft.holding;
          game = placeDraftToken(game, holder, hands[holder], draftTargets(game, holder, hands[holder], token)[0] ?? null);
        }
      }
      // Mission 29: the player on the right plays a card face down.
      if (game.ruleState.guessingGame && awaitingGuessCard(game)) {
        const giver = guessGiver(game)!;
        game = playGuessCard(game, giver, (game.ruleState.guessingGame as GuessingGameState).hands[giver][0]);
      }
      // Mission 26: flip a face-up number the active player can cut (one they can solo cut if possible), or skip.
      const pick = game.ruleState.pickNumber as PickNumberState | undefined;
      if (pick && pick.current === null && !canRevealRed(hands[game.turn], deadlyCheck(game))) {
        const playable = playableNumbers(game, hands[game.turn]);
        if (playable.length === 0) {
          game = endTurn(game, game.turn);
          continue;
        }
        const easy = playable.find((v) => soloCutIndices(hands[game.turn], v, game.wireTotals, game.cutCounts)) ?? playable[0];
        game = flipNumberCard(game, game.turn, easy, hands[game.turn]);
      }
      const batState = game.ruleState.batRadar as BatRadarState | undefined;
      if (batState && batState.current === null && !canRevealRed(hands[game.turn], deadlyCheck(game))) {
        // Reveal the number card, answer the radar truthfully, then pick a holder who can make the cut.
        const active = game.turn;
        game = revealBatCard(game, active, seeded(seed + guard));
        const value = game.radar!.value;
        const holds = (p: string) => hands[p].flat().some((w) => !w.cut && w.color === "blue" && w.sortKey === value);
        game = { ...game, radar: { ...game.radar!, answers: Object.fromEntries(players.map((p) => [p, holds(p)])) } };
        const holders = players.filter(holds);
        const cutter = holders.find((p) => soloCutIndices(hands[p], value, game.wireTotals, game.cutCounts)) ?? holders[0];
        game = designateBatCutter(game, active, cutter);
      }
      const uid = game.turn;
      const mine = hands[uid];
      const flat = mine.flat();
      const deadly = deadlyCheck(game);
      const cut = (owner: string, index: number) => {
        const wire = hands[owner].flat()[index];
        expect(deadly(wire)).toBe(false);
        wire.cut = true;
        game = cutWithRules(game, owner, index, wire);
      };
      if (canRevealRed(mine, deadly) && ruleCanReveal(game, uid)) {
        // Mission 13: Red Alert instead of Reveal — the all-knowing team cuts every red at once.
        players.forEach((owner) =>
          hands[owner].flat().forEach((wire, index) => {
            if (!wire.cut && wire.color === "red") {
              wire.cut = true;
              game = cutWithRules(game, owner, index, wire);
            }
          }),
        );
        game = endTurn(game, uid);
        continue;
      }
      if (canRevealRed(mine, deadly)) {
        flat.forEach((wire, index) => {
          if (!wire.cut) {
            wire.cut = true;
            game = cutWithRules(game, uid, index, wire);
          }
        });
        game = endTurn(game, uid);
        continue;
      }
      // Wires this player may cut themselves: not locked (35's X wire), except the captain's flipped wire (38).
      const mySlots = unwrapPublic(game.stands)[uid];
      const ownUsable = (index: number) => !ruleLockedSlot(game, uid, index) || isFlippedSlot(mySlots, index);
      const allowed = [
        ...new Set(flat.filter((w, i) => !w.cut && !deadly(w) && ownUsable(i)).map((w): BBDeclared => (w.color === "yellow" ? "yellow" : w.sortKey))),
      ].filter((value) => !ruleCanCut(game, value));
      // Mission 29: avoid cutting the face-down card's value when there's another choice.
      const played = (game.ruleState.guessingGame as GuessingGameState | undefined)?.played?.value;
      const unplayed = allowed.some((value) => value !== played) ? allowed.filter((value) => value !== played) : allowed;
      // Missions 9, 16, 36: cut the value the sequence is waiting on first, so nobody gets stuck (FAQ: stuck explodes).
      const seq = game.ruleState.sequence as SequenceState | undefined;
      const pointed = game.ruleState.pointedSequence as PointedSequenceState | undefined;
      const due = seq ? seq.cards[seq.index] : pointed ? sequenceCurrent(pointed) : undefined;
      const values = [...unplayed].sort((a, b) => Number(b === due) - Number(a === due));
      // Mission 41: find teammates' tripwires first (each moves the dial back), so none is left stranded.
      const tripwire =
        game.ruleState.tripwires
          ? players.filter((p) => p !== uid).flatMap((p) => hands[p].flat().flatMap((w, i) => (!w.cut && w.color === "yellow" ? [{ p, i }] : [])))[0]
          : undefined;
      if (tripwire) {
        cut(tripwire.p, tripwire.i);
        game = endTurn({ ...game, dial: rewindForTripwire(game) }, uid);
        continue;
      }
      const solo = ruleCanSolo(game)
        ? undefined
        : values.map((value) => soloCutIndices(mine, value, game.wireTotals, game.cutCounts)).find((indices) => indices?.every(ownUsable));
      if (solo) {
        solo.forEach((index) => cut(uid, index));
        game = endTurn(game, uid);
        continue;
      }
      let moved = false;
      done: for (const value of values) {
        for (const target of players.filter((p) => p !== uid)) {
          const t = hands[target].flat().findIndex((w, i) => !w.cut && resolveDualCut([w], value, deadly).result === "success" && !ruleCanPointAt(game, target, i));
          if (t === -1) continue;
          cut(target, t);
          cut(uid, flat.findIndex((w, i) => !w.cut && resolveDualCut([w], value, deadly).result === "success" && ownUsable(i)));
          moved = true;
          break done;
        }
      }
      // Missions 23, 39: with nothing else to cut, identify the number's four wires at once.
      const identify = ruleIdentifyValue(game);
      if (!moved && identify !== null) {
        players.forEach((owner) => hands[owner].flat().forEach((w, index) => w.color === "blue" && w.sortKey === identify && !w.cut && cut(owner, index)));
        moved = true;
      }
      // Missions 32, 37: with no sure cut under the shared constraint, the captain swaps it (32), or
      // the player skips as if they couldn't play (37), so a stuck round changes the card.
      const shared = game.ruleState.sharedConstraint as SharedConstraintState | undefined;
      if (!moved && shared && shared.current !== null) {
        const mode = getMission(missionId).rules.find((rule) => rule.id === "sharedConstraint")!.params!.mode as "captain" | "progress";
        if (mode === "captain" && !shared.swapped) {
          game = swapConstraint(game, game.captain);
          continue;
        }
        if (mode === "progress") {
          const result = sharedConstraint.cantPlay!.apply(uid, { game, params: { mode }, state: shared });
          const next = result.game ?? game;
          game = endTurn({ ...next, ruleState: { ...next.ruleState, sharedConstraint: result.state } }, uid);
          continue;
        }
      }
      // No allowed cut: the mission's "can't play" (flip the constraint, skip, …). Flipping keeps the turn.
      if (!moved && cantPlayOption(game, uid, mine)) {
        const result = applyCantPlay(game, uid, mine);
        game = result.endTurn ? endTurn(result.game, uid) : result.game;
        continue;
      }
      game = endTurn(game, uid);
    }
    return game;
  }

  it("missions 9+ can be won at every player count without ever cutting a deadly wire", () => {
    for (const mission of MISSIONS.filter((m) => m.rules.length > 0)) {
      for (const players of [["a", "b"], ["a", "b", "c"], ["a", "b", "c", "d"], ["a", "b", "c", "d", "e"]]) {
        if (players.length < (mission.minPlayers ?? 2)) continue;
        const game = play(mission.id, players, mission.id * 11 + players.length);
        expect(game.phase, `mission ${mission.id}, ${players.length} players`).toBe("mission-won");
      }
    }
  });
});
