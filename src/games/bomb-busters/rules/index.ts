import type { BBDeclared, BBGame, BBHandWire, BBInfoToken, BBMission, BBWire } from "../../../types";
import {
  applyCutToGame,
  buildMission,
  canRevealRed,
  finishTurn,
  flatWires,
  infoTokenFor,
  isMissionWon,
  isRed,
  loseMission,
  refreshEquipment,
  soloCutIndices,
  unwrapPublic,
  type BuiltMission,
  type DeadlyCheck,
  type UnlockCheck,
} from "../engine";
import { getMission } from "../missions";
import { audioTimer } from "./audioTimer";
import { batRadar } from "./batRadar";
import { captainNoSetupToken } from "./captainNoSetupToken";
import { CONSTRAINTS, constraintAllows, describeConstraint, type ConstraintCard } from "./constraints";
import { careless } from "./careless";
import { chosenConstraints } from "./chosenConstraints";
import { countTokens } from "./countTokens";
import { deadlyValue } from "./deadlyValue";
import { flippedWire } from "./flippedWire";
import { forwich } from "./forwich";
import { freeTurns } from "./freeTurns";
import { guessingGame } from "./guessingGame";
import { negativeTokens } from "./negativeTokens";
import { nobleWires } from "./nobleWires";
import { noDoubleDetector } from "./noDoubleDetector";
import { noNumbers } from "./noNumbers";
import { openDeck } from "./openDeck";
import { parityTokens } from "./parityTokens";
import { pickNumber } from "./pickNumber";
import { pointedSequence } from "./pointedSequence";
import { randomSetupToken } from "./randomSetupToken";
import { redAlert } from "./redAlert";
import { redHerring } from "./redHerring";
import { redTape } from "./redTape";
import { rookie } from "./rookie";
import { russianToolbox } from "./russianToolbox";
import { sequence } from "./sequence";
import { sharedConstraint } from "./sharedConstraint";
import { timer } from "./timer";
import { tokenDraft } from "./tokenDraft";
import { tripwires } from "./tripwires";
import { weakestLink } from "./weakestLink";
import { xWire } from "./xWire";
import type { MissionRule, RuleParams, RuleRegistry, SetupInfoPolicy } from "./types";

/** Every registered rule module. Each mission lists the ones it uses (see missions.ts). */
export const RULES: RuleRegistry = {
  sequence,
  deadlyValue,
  redTape,
  russianToolbox,
  rookie,
  redHerring,
  timer,
  freeTurns,
  audioTimer,
  redAlert,
  batRadar,
  xWire,
  parityTokens,
  negativeTokens,
  tokenDraft,
  forwich,
  countTokens,
  noNumbers,
  pickNumber,
  noDoubleDetector,
  captainNoSetupToken,
  careless,
  guessingGame,
  openDeck,
  randomSetupToken,
  chosenConstraints,
  sharedConstraint,
  weakestLink,
  pointedSequence,
  flippedWire,
  nobleWires,
  tripwires,
} as unknown as RuleRegistry;

/** Where rules and missions come from; tests pass fakes, the app uses the defaults. */
export interface RuleEnv {
  registry: RuleRegistry;
  getMission: (id: number) => BBMission;
}
export const DEFAULT_RULE_ENV: RuleEnv = { registry: RULES, getMission };

interface ActiveRule {
  rule: MissionRule<RuleParams, unknown>;
  params: RuleParams;
}

/** The rule modules a mission uses, with their params. Unknown ids are an error (caught by tests). */
export function activeRules(mission: BBMission, env: RuleEnv = DEFAULT_RULE_ENV): ActiveRule[] {
  return mission.rules.map((ref) => {
    const rule = env.registry[ref.id];
    if (!rule) throw new Error(`Unknown mission rule "${ref.id}" (mission ${mission.id}).`);
    return { rule, params: ref.params ?? {} };
  });
}

const rulesOf = (game: BBGame, env: RuleEnv) => activeRules(env.getMission(game.missionId), env);
const stateOf = (game: BBGame, id: string) => game.ruleState?.[id];

/** Build a mission and let its rules adjust the setup and create their state. */
export function buildMissionWithRules(
  playerOrder: string[],
  mission: BBMission,
  random: () => number = Math.random,
  env: RuleEnv = DEFAULT_RULE_ENV,
): BuiltMission {
  let order = playerOrder;
  for (const { rule, params } of activeRules(mission, env)) {
    if (rule.choosePlayerOrder) order = rule.choosePlayerOrder(order, { params, random });
  }
  let built = buildMission(order, mission, random);
  for (const { rule, params } of activeRules(mission, env)) {
    if (!rule.setup) continue;
    const result = rule.setup(built, { mission, params, random });
    built = { ...result.built, game: { ...result.built.game, ruleState: { ...result.built.game.ruleState, [rule.id]: result.state } } };
  }
  // Rules may skip setup info tokens for everyone (mission 18): then play starts right away.
  if (built.game.setupDone.length >= built.game.playerOrder.length) built = { ...built, game: startPlayWithRules(built.game, Date.now(), env) };
  return built;
}

/** The constraint card this player follows right now (31, 32, 34, 37), or null. */
export function activeConstraint(game: BBGame, uid: string, env: RuleEnv = DEFAULT_RULE_ENV): ConstraintCard | null {
  for (const { rule, params } of rulesOf(game, env)) {
    const id = rule.constraintFor?.(uid, { game, params, state: stateOf(game, rule.id) });
    if (id) return CONSTRAINTS[id];
  }
  return null;
}

/** The first rule objection to the active player cutting this value (constraints included), or null. */
export function ruleCanCut(game: BBGame, declared: BBDeclared, env: RuleEnv = DEFAULT_RULE_ENV): string | null {
  for (const { rule, params } of rulesOf(game, env)) {
    const error = rule.canCut?.(declared, { game, params, state: stateOf(game, rule.id) });
    if (error) return error;
  }
  const constraint = activeConstraint(game, game.turn, env);
  return constraint && !constraintAllows(constraint, declared) ? describeConstraint(constraint) : null;
}

/** Whether the active player may point at this wire of a teammate's (rules, then their constraint). */
export function ruleCanPointAt(game: BBGame, target: string, slot: number, env: RuleEnv = DEFAULT_RULE_ENV): string | null {
  for (const { rule, params } of rulesOf(game, env)) {
    const error = rule.canPointAt?.(target, slot, { game, params, state: stateOf(game, rule.id) });
    if (error) return error;
  }
  const constraint = activeConstraint(game, game.turn, env);
  if (!constraint?.pointable) return null;
  const stands = unwrapPublic(game.stands)[target] ?? [];
  let index = slot;
  for (const stand of stands) {
    if (index < stand.length) return constraint.pointable(stand, index) ? null : describeConstraint(constraint);
    index -= stand.length;
  }
  return null;
}

/** Whether a rule keeps this wire of the owner's from being cut by them right now. */
export function ruleLockedSlot(game: BBGame, owner: string, slot: number, env: RuleEnv = DEFAULT_RULE_ENV): boolean {
  return rulesOf(game, env).some(({ rule, params }) => rule.isLockedSlot?.(owner, slot, { game, params, state: stateOf(game, rule.id) }) ?? false);
}

/** Whether the active player's constraint forbids a Solo Cut (K). */
export function ruleCanSolo(game: BBGame, env: RuleEnv = DEFAULT_RULE_ENV): string | null {
  const constraint = activeConstraint(game, game.turn, env);
  return constraint?.noSolo ? describeConstraint(constraint) : null;
}

/** Whether this player's constraint forbids their Double Detector (G). */
export function ruleCanUseDoubleDetector(game: BBGame, uid: string, env: RuleEnv = DEFAULT_RULE_ENV): string | null {
  const constraint = activeConstraint(game, uid, env);
  return constraint?.noEquipment ? describeConstraint(constraint) : null;
}

/** How far a failed cut by this player moves the dial (L: 2). */
export function ruleFailDial(game: BBGame, by: string, env: RuleEnv = DEFAULT_RULE_ENV): number {
  return activeConstraint(game, by, env)?.failDial ?? 1;
}

/** Whether a failed cut by this player places an info token (H: no). */
export function ruleFailPlacesToken(game: BBGame, by: string, env: RuleEnv = DEFAULT_RULE_ENV): boolean {
  return !activeConstraint(game, by, env)?.noFailToken;
}

/**
 * Whether this player (on their turn) has any cut the rules allow: Reveal, a Solo Cut, or a Dual Cut
 * (a value they may name, and a teammate's wire they may point at).
 */
export function hasLegalMove(game: BBGame, uid: string, hand: BBHandWire[][], env: RuleEnv = DEFAULT_RULE_ENV): boolean {
  const deadly = deadlyCheck(game, env);
  if (canRevealRed(hand, deadly) && !ruleCanReveal(game, uid, env)) return true;
  const wires = hand.flat();
  const usable = wires.flatMap((wire, index) => (!wire.cut && !deadly(wire) && !ruleLockedSlot(game, uid, index, env) ? [wire] : []));
  const values = [...new Set(usable.map((wire): BBDeclared => (wire.color === "yellow" ? "yellow" : wire.sortKey)))].filter((value) => !ruleCanCut(game, value, env));
  if (values.length === 0) return false;
  const soloOk =
    !ruleCanSolo(game, env) &&
    values.some((value) => {
      const indices = soloCutIndices(hand, value, game.wireTotals, game.cutCounts);
      return indices !== null && indices.every((index) => !ruleLockedSlot(game, uid, index, env));
    });
  if (soloOk) return true;
  const stands = unwrapPublic(game.stands);
  return game.playerOrder.some(
    (target) => target !== uid && flatWires(stands[target] ?? []).some((slot, index) => !slot.cut && !ruleCanPointAt(game, target, index, env)),
  );
}

/** The "can't play" option this rule set offers this player right now (its button label), or null. */
export function cantPlayOption(game: BBGame, uid: string, hand: BBHandWire[][], env: RuleEnv = DEFAULT_RULE_ENV): string | null {
  for (const { rule, params } of rulesOf(game, env)) {
    if (!rule.cantPlay) continue;
    const state = stateOf(game, rule.id);
    const noLegalMove = !hasLegalMove(game, uid, hand, env);
    const allowed = rule.cantPlay.allowed ? rule.cantPlay.allowed(uid, hand, { game, params, state, noLegalMove }) : noLegalMove;
    if (allowed) return rule.cantPlay.label;
  }
  return null;
}

/** Apply the first rule's "can't play" outcome (after `cantPlayOption` allowed it). */
export function applyCantPlay(game: BBGame, uid: string, hand: BBHandWire[][], env: RuleEnv = DEFAULT_RULE_ENV): { game: BBGame; endTurn: boolean; log: string } {
  for (const { rule, params } of rulesOf(game, env)) {
    if (!rule.cantPlay) continue;
    const state = stateOf(game, rule.id);
    const noLegalMove = !hasLegalMove(game, uid, hand, env);
    const allowed = rule.cantPlay.allowed ? rule.cantPlay.allowed(uid, hand, { game, params, state, noLegalMove }) : noLegalMove;
    if (!allowed) continue;
    const result = rule.cantPlay.apply(uid, { game, params, state });
    const next = result.game ?? game;
    return { game: { ...next, ruleState: { ...next.ruleState, [rule.id]: result.state } }, endTurn: result.endTurn, log: result.log };
  }
  throw new Error("You can still play.");
}

/** Red, or anything a rule marks deadly this mission. */
export function deadlyCheck(game: BBGame, env: RuleEnv = DEFAULT_RULE_ENV): DeadlyCheck {
  const rules = rulesOf(game, env);
  return (wire) => isRed(wire) || rules.some(({ rule, params }) => rule.isDeadly?.(wire, { game, params, state: stateOf(game, rule.id) }) ?? false);
}

/** Wire totals minus blue values a rule makes deadly: those are never cut, so their cards never unlock. */
export function unlockableTotals(game: BBGame, env: RuleEnv = DEFAULT_RULE_ENV): BBGame["wireTotals"] {
  const isDeadly = deadlyCheck(game, env);
  const blue = Object.fromEntries(
    Object.entries(game.wireTotals.blue).map(([value, count]) => [value, isDeadly({ id: "", color: "blue", sortKey: Number(value) }) ? 0 : count]),
  );
  return { ...game.wireTotals, blue };
}

function unlockCheck(game: BBGame, env: RuleEnv): UnlockCheck | undefined {
  const rules = rulesOf(game, env).filter(({ rule }) => rule.isEquipmentUnlocked);
  if (rules.length === 0) return undefined;
  return (card, cuts) => {
    for (const { rule, params } of rules) {
      const verdict = rule.isEquipmentUnlocked!(card.id, { game, params, state: stateOf(game, rule.id), cuts });
      if (verdict !== undefined) return verdict;
    }
    return undefined;
  };
}

/** Cut a wire (engine) and then let every rule react; the one entry point actions use for cuts. */
export function cutWithRules(game: BBGame, uid: string, flatIndex: number, wire: BBWire, env: RuleEnv = DEFAULT_RULE_ENV): BBGame {
  let next = applyCutToGame(game, uid, flatIndex, wire, unlockCheck(game, env));
  for (const { rule, params } of rulesOf(next, env)) {
    if (!rule.afterCut) continue;
    const result = rule.afterCut(wire, { game: next, params, state: stateOf(next, rule.id) });
    next = { ...(result.game ?? next), ruleState: { ...(result.game ?? next).ruleState, [rule.id]: result.state } };
  }
  // Rules may have changed what unlocks (e.g. mission 15 flipping a card), so refresh with their new state.
  return { ...next, equipment: refreshEquipment(next.equipment, next.cutCounts, unlockCheck(next, env)) };
}

/** Unlock check for equipment changes made outside a cut (e.g. False Bottom adding cards). */
export function equipmentUnlockCheck(game: BBGame, env: RuleEnv = DEFAULT_RULE_ENV): UnlockCheck | undefined {
  return unlockCheck(game, env);
}

/** Whether a rule keeps this equipment card face down (identity hidden). */
export function ruleEquipmentFaceDown(game: BBGame, cardId: number, env: RuleEnv = DEFAULT_RULE_ENV): boolean {
  return rulesOf(game, env).some(({ rule, params }) => rule.equipmentFaceDown?.(cardId, { game, params, state: stateOf(game, rule.id) }) ?? false);
}

/** How many setup info tokens this player places, and whether they're fake (default: 1, real). */
export function setupInfoPolicy(game: BBGame, uid: string, env: RuleEnv = DEFAULT_RULE_ENV): SetupInfoPolicy {
  for (const { rule, params } of rulesOf(game, env)) {
    const policy = rule.setupInfoPolicy?.(uid, { game, params, state: stateOf(game, rule.id) });
    if (policy) return policy;
  }
  return { count: 1, fake: false };
}

/** Why a failed Dual Cut explodes the bomb under this mission's rules (e.g. the Rookie's), or null. */
export function wrongGuessLoss(game: BBGame, by: string, target: string, env: RuleEnv = DEFAULT_RULE_ENV): string | null {
  for (const { rule, params } of rulesOf(game, env)) {
    const reason = rule.onWrongGuess?.({ game, params, state: stateOf(game, rule.id), by, target });
    if (reason) return reason;
  }
  return null;
}

/**
 * The info token placed in front of this wire (setup, a failed Dual Cut, the Post-it): the value
 * token unless a rule swaps it (even/odd, ×N), or null when no token can go there.
 */
export function ruleInfoToken(game: BBGame, wire: BBWire, stand: BBWire[], env: RuleEnv = DEFAULT_RULE_ENV): BBInfoToken | null {
  for (const { rule, params } of rulesOf(game, env)) {
    const token = rule.infoToken?.(wire, { game, params, state: stateOf(game, rule.id), stand });
    if (token !== undefined) return token;
  }
  return infoTokenFor(wire);
}

/** The value "Identify all four" must find right now (missions 23, 39), or null. */
export function ruleIdentifyValue(game: BBGame, env: RuleEnv = DEFAULT_RULE_ENV): number | null {
  for (const { rule, params } of rulesOf(game, env)) {
    const value = rule.identifyValue?.({ game, params, state: stateOf(game, rule.id) });
    if (value !== undefined && value !== null) return value;
  }
  return null;
}

/** Whether Walkie-Talkies discard a swapped wire's info token this mission (instead of moving it). */
export function ruleSwapDiscardsTokens(game: BBGame, env: RuleEnv = DEFAULT_RULE_ENV): boolean {
  return rulesOf(game, env).some(({ rule }) => rule.swapDiscardsTokens);
}

/** Whether the Post-it may mark a cut wire this mission. */
export function rulePostItOnCut(game: BBGame, env: RuleEnv = DEFAULT_RULE_ENV): boolean {
  return rulesOf(game, env).some(({ rule }) => rule.postItOnCutWires);
}

/** The info token a failed Dual Cut places (a rule may replace the true value, e.g. Red Herring). */
export function wrongGuessToken(game: BBGame, wire: BBWire, declared: BBDeclared, target: string, fallback: BBInfoToken, env: RuleEnv = DEFAULT_RULE_ENV): BBInfoToken {
  for (const { rule, params } of rulesOf(game, env)) {
    const token = rule.wrongGuessToken?.(wire, declared, { game, params, state: stateOf(game, rule.id), target });
    if (token) return token;
  }
  return fallback;
}

/** The first rule objection to this player using this equipment card (constraints G and H included), or null. */
export function ruleCanUseEquipment(game: BBGame, uid: string, cardId: number, env: RuleEnv = DEFAULT_RULE_ENV): string | null {
  for (const { rule, params } of rulesOf(game, env)) {
    const error = rule.canUseEquipment?.(uid, cardId, { game, params, state: stateOf(game, rule.id) });
    if (error) return error;
  }
  const constraint = activeConstraint(game, uid, env);
  return constraint && (constraint.noEquipment || constraint.blockedEquipment?.includes(cardId)) ? describeConstraint(constraint) : null;
}

/** Setup is finished and play begins: let rules start timers, open the turn, etc. */
export function startPlayWithRules(game: BBGame, now: number = Date.now(), env: RuleEnv = DEFAULT_RULE_ENV): BBGame {
  let next: BBGame = { ...game, phase: "playing", turn: game.captain };
  for (const { rule, params } of rulesOf(next, env)) {
    if (!rule.onPlay) continue;
    const result = rule.onPlay({ game: next, params, state: stateOf(next, rule.id), now });
    next = { ...(result.game ?? next), ruleState: { ...(result.game ?? next).ruleState, [rule.id]: result.state } };
  }
  return next;
}

/** The first rule reason the mission is lost right now (e.g. "Time ran out."), or null. */
export function ruleLossReason(game: BBGame, now: number = Date.now(), env: RuleEnv = DEFAULT_RULE_ENV): string | null {
  for (const { rule, params } of rulesOf(game, env)) {
    const reason = rule.checkLoss?.({ game, params, state: stateOf(game, rule.id), now });
    if (reason) return reason;
  }
  return null;
}

/** Rules' end-of-turn effects (e.g. mission 29 reveals its face-down card); also run by the Coffee Mug's skip. */
export function endTurnEffects(game: BBGame, actor: string, env: RuleEnv = DEFAULT_RULE_ENV): BBGame {
  let ended = game;
  for (const { rule, params } of rulesOf(ended, env)) {
    if (!rule.onTurnEnd) continue;
    const result = rule.onTurnEnd(actor, { game: ended, params, state: stateOf(ended, rule.id) });
    ended = { ...(result.game ?? ended), ruleState: { ...(result.game ?? ended).ruleState, [rule.id]: result.state } };
  }
  return ended;
}

/** End a turn: win/lose checks, then the next player (or a rule's choice, e.g. an open turn). */
export function finishTurnWithRules(game: BBGame, actor: string, now: number = Date.now(), env: RuleEnv = DEFAULT_RULE_ENV): BBGame {
  const lost = game.phase !== "mission-lost" ? ruleLossReason(game, now, env) : null;
  if (lost) return loseMission(game, lost);
  const ended = isMissionWon(unwrapPublic(game.stands)) ? game : endTurnEffects(game, actor, env);
  let next = finishTurn(ended, actor);
  if (next.phase !== "playing") return next;
  for (const { rule, params } of rulesOf(next, env)) {
    const result = rule.nextTurn?.(actor, { game: next, params, state: stateOf(next, rule.id) });
    if (result) next = { ...next, turn: result.turn, ruleState: { ...next.ruleState, [rule.id]: result.state } };
  }
  return next;
}

/** When the turn is open (free turn order): the first rule objection to this player taking it, or null. */
export function ruleCanClaimTurn(game: BBGame, uid: string, env: RuleEnv = DEFAULT_RULE_ENV): string | null {
  for (const { rule, params } of rulesOf(game, env)) {
    const error = rule.canClaimTurn?.(uid, { game, params, state: stateOf(game, rule.id) });
    if (error) return error;
  }
  return null;
}

/** The first rule objection to Reveal Red right now, or null. */
export function ruleCanReveal(game: BBGame, uid: string, env: RuleEnv = DEFAULT_RULE_ENV): string | null {
  for (const { rule, params } of rulesOf(game, env)) {
    const error = rule.canReveal?.(uid, { game, params, state: stateOf(game, rule.id) });
    if (error) return error;
  }
  return null;
}

/** A rule's status line for this viewer during play (e.g. mission 18's turn steps), or null. */
export function ruleTurnStatus(game: BBGame, viewer: string, env: RuleEnv = DEFAULT_RULE_ENV): { mine: boolean; text: string } | null {
  for (const { rule, params } of rulesOf(game, env)) {
    const status = rule.turnStatus?.(viewer, { game, params, state: stateOf(game, rule.id) });
    if (status) return status;
  }
  return null;
}

/** Summary lines for the mission card. */
export function describeRules(game: BBGame, env: RuleEnv = DEFAULT_RULE_ENV): string[] {
  return rulesOf(game, env).flatMap(({ rule, params }) => (rule.describe ? [rule.describe(params, stateOf(game, rule.id), game)] : []));
}
