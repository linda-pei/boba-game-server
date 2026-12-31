import { useEffect, useRef, useState } from "react";
import { useAuthContext } from "../../hooks/useAuthContext";
import { useCelebration } from "../../hooks/useCelebration";
import { updateRoomSettings, useRoom } from "../../hooks/useRoom";
import type { BBDeclared, BBDetector, BBGame, BBHandWire, BBLabel, BBPublicSlot, Room } from "../../types";
import GameBanner from "../../components/shared/GameBanner";
import GameEndButtons from "../../components/shared/GameEndButtons";
import ResignButton from "../../components/shared/ResignButton";
import SideDrawer from "../../components/shared/SideDrawer";
import TurnStatus from "../../components/shared/TurnStatus";
import {
  areAdjacent,
  besideTokensOf,
  canRevealRed,
  canRewind,
  describeDeclared,
  dialSpacesLeft,
  hasDoubleDetector,
  isXSlot,
  missingValues,
  onOneStand,
  soloCutIndices,
  tokensLeft,
  uncutOnStand,
  unwrapPublic,
} from "./engine";
import { getEquipment } from "./equipment";
import { MISSIONS, getMission } from "./missions";
import {
  cantPlayOption,
  deadlyCheck,
  describeRules,
  ruleCanCut,
  ruleCanPointAt,
  ruleCanReveal,
  ruleCanSolo,
  ruleCanUseDoubleDetector,
  ruleCanUseEquipment,
  ruleLockedSlot,
  ruleEquipmentFaceDown,
  ruleInfoToken,
  rulePostItOnCut,
  ruleTurnStatus,
  setupInfoPolicy,
} from "./rules";
import { flippedIndex } from "./rules/flippedWire";
import { RULE_ACTIONS, RULE_PANELS, type RulePanelProps } from "./rules/ui";
import {
  type ResolveResult,
  activateStabilizer,
  openFalseBottom,
  answerRadar,
  completeOwnCut,
  declareCantPlay,
  declareDualCut,
  finishWalkieTalkies,
  passTurnWithCoffee,
  placeLabel,
  placePostIt,
  placeSetupInfo,
  rechargeDetectors,
  resolveDualCutAsTarget,
  resolveGroupCutAsOwner,
  resolveTripwireAsTarget,
  returnWalkieTalkies,
  revealRedWires,
  rewindDial,
  runGeneralRadar,
  soloCut,
  startNextMission,
  startWalkieTalkies,
  useBombBustersGame,
  useBombBustersHand,
} from "./useBombBustersGame";
import "./bomb-busters.css";

const name = (room: Room, uid: string) => room.players[uid]?.name ?? "Player";

/** Log entries store `@uid@` mentions; swap in player names. */
const renderLog = (room: Room, text: string) => text.replace(/@([^@]+)@/g, (_, uid: string) => name(room, uid));

/** Flat index where each stand starts, for players with two stands. */
const standOffsets = (stands: unknown[][]) => stands.map((_, i) => stands.slice(0, i).reduce((sum, stand) => sum + stand.length, 0));

const DETECTOR_LABEL: Record<BBDetector, string> = { none: "Single wire", double: "with Double Detector", triple: "with Triple Detector", super: "with Super Detector" };
const DETECTOR_SLOTS: Record<BBDetector, number> = { none: 1, double: 2, triple: 3, super: 0 };
/** Your-turn equipment used from the Dual Cut controls rather than a Use button: #3, #5 and #10. */
const DUAL_CUT_EQUIPMENT = [3, 5, 10];

/** Equipment that opens extra controls on the board when used (others fire immediately or live in the cut panel). */
type EquipMode = "batteries" | "coffee" | "radar" | "post-it" | "label-neq" | "label-eq" | "walkie" | null;

/** Wire label: blue shows its value; red/yellow show their sorting decimal (e.g. 6.5, 4.1). */
const wireLabel = (color: string, sortKey: number) => (color === "blue" ? String(sortKey) : sortKey.toFixed(1));

function WireFace({ color, sortKey }: { color: string; sortKey: number }) {
  return <span className={`bb-wire bb-wire--${color}${color === "blue" ? "" : " bb-wire--decimal"}`}>{wireLabel(color, sortKey)}</span>;
}

function InfoToken({ slot }: { slot: BBPublicSlot }) {
  const token = slot.info;
  if (!token) return <span className="bb-info bb-info--empty" />;
  // Even/odd (mission 21) and ×N (mission 24) tokens don't show the wire's color.
  if (token.parity) {
    return (
      <span className="bb-info bb-info--neutral" title={`Info token: ${token.parity}`}>
        {token.parity === "even" ? "Even" : "Odd"}
      </span>
    );
  }
  if (token.count !== undefined) {
    return (
      <span className="bb-info bb-info--neutral" title={`Info token: ${token.count} of this value on the stand`}>
        ×{token.count}
      </span>
    );
  }
  return (
    <span className={`bb-info bb-info--${token.color}`} title="Info token">
      {token.color === "yellow" ? "Y" : token.value}
    </span>
  );
}

/** Mission 20: the X wire sits unsorted at the right end, and equipment ignores it. */
function XMark({ slot }: { slot: BBPublicSlot | undefined }) {
  return slot?.mark === "x" ? (
    <span className="bb-x-mark" title="X wire: not sorted, and equipment ignores it">
      X
    </span>
  ) : null;
}

/** Tokens face up beside a stand ("No 3s"), and the Double Detector (or its absence). */
function StandTags({ game, uid, where }: { game: BBGame; uid: string; where: string }) {
  const character = game.characters[uid];
  return (
    <>
      {besideTokensOf(game, uid).map((value, index) => (
        <span key={`${String(value)}-${index}`} className="bb-tag" title={`Info token beside ${where}`}>
          No {value === "yellow" ? "yellow" : `${value}s`}
        </span>
      ))}
      {character?.removed ? (
        <span className="bb-tag bb-tag--used">No Double Detector</span>
      ) : (
        <span className={`bb-tag${character?.used ? " bb-tag--used" : ""}`}>Double Detector</span>
      )}
    </>
  );
}

function LabelMark({ labels, index }: { labels: BBLabel[]; index: number }) {
  const label = labels.find((item) => item.at === index);
  // A bracket under this wire and the next, with the symbol centered between them.
  return label ? (
    <span className="bb-label-mark" title={label.kind === "eq" ? "These two wires have the same value" : "These two wires have different values"}>
      <span className="bb-label-mark__symbol">{label.kind === "eq" ? "=" : "≠"}</span>
    </span>
  ) : null;
}

function Board({
  roomCode,
  game,
  room,
  uid,
  hand,
  canUse,
  onUse,
  requestPick,
}: {
  roomCode: string;
  game: BBGame;
  room: Room;
  uid: string;
  hand: BBHandWire[][];
  canUse: (id: number) => boolean;
  onUse: (id: number) => void;
  requestPick: RulePanelProps["requestPick"];
}) {
  const mission = getMission(game.missionId);
  const dialSteps = Math.max(game.dial.limit, dialSpacesLeft(game.dial));
  const [historyOpen, setHistoryOpen] = useState(false);
  return (
    <section className="bb-board" aria-label="Bomb">
      <div className="bb-mission">
        <span className="bb-mission__id">Mission {mission.id}</span>
        <strong>{mission.name}</strong>
        <span className="bb-muted">{mission.subtitle}</span>
        {describeRules(game).map((line) => (
          <span key={line} className="bb-rule-line">⚠️ {line}</span>
        ))}
      </div>
      {/* The latest move sits right under the mission so nobody misses it. */}
      {game.log.length > 0 && (
        <div className="bb-last-action-row">
          <p className="bb-last-action" aria-live="polite">{renderLog(room, game.log[game.log.length - 1].text)}</p>
          <button type="button" className="btn btn--ghost btn--sm" aria-expanded={historyOpen} onClick={() => setHistoryOpen((open) => !open)}>
            📜 History
          </button>
        </div>
      )}
      <SideDrawer open={historyOpen} title="Game history" onClose={() => setHistoryOpen(false)}>
        <ol className="bb-history">
          {[...game.log].reverse().map((entry, index) => (
            <li key={`${entry.at}-${index}`} className="bb-history__item">
              <time className="bb-history__time" dateTime={new Date(entry.at).toISOString()}>
                {new Date(entry.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
              </time>
              <span>{renderLog(room, entry.text)}</span>
            </li>
          ))}
        </ol>
        {game.log.length >= 40 && <p className="bb-muted">Showing the last 40 moves.</p>}
      </SideDrawer>
      {getMission(game.missionId).rules.map(({ id }) => {
        const Panel = RULE_PANELS[id];
        return Panel ? <Panel key={id} roomCode={roomCode} game={game} room={room} uid={uid} hand={hand} requestPick={requestPick} /> : null;
      })}
      <div className="bb-dial" aria-label={`Detonator: ${dialSpacesLeft(game.dial)} wrong guesses left`}>
        <span className="bb-label">Detonator</span>
        {/* A Rewinder used before any wrong guess adds spaces in front, up to 5. */}
        <div className="bb-dial__track">
          {Array.from({ length: dialSteps }, (_, index) => (
            <span
              key={index}
              className={`bb-dial__step${index < dialSteps - dialSpacesLeft(game.dial) ? " bb-dial__step--hit" : ""}${index === dialSteps - 1 ? " bb-dial__step--skull" : ""}`}
            >
              {index === dialSteps - 1 ? "☠" : ""}
            </span>
          ))}
        </div>
        {game.stabilized && <span className="bb-tag bb-tag--on">🛡️ Stabilizer on</span>}
      </div>
      {game.markers.length > 0 && (
        <div className="bb-markers">
          <span className="bb-label">In play</span>
          {/* One group per color. Known wires show only how many are in play; "N out of M"
              candidates read "N of" followed by their possible values. */}
          {(["red", "yellow"] as const).map((color) => {
            const known = game.markers.filter((marker) => marker.color === color && !marker.uncertain).length;
            const candidates = game.markers.filter((marker) => marker.color === color && marker.uncertain).map((marker) => marker.sortKey);
            if (known === 0 && candidates.length === 0) return null;
            const fromCandidates = game.wireTotals[color] - known;
            return (
              <span key={color} className="bb-marker-group">
                {known > 0 && (
                  <span className={`bb-marker bb-marker--${color}`}>
                    {known} {color}
                  </span>
                )}
                {candidates.length > 0 && (
                  <span
                    className="bb-marker-group__candidates"
                    aria-label={`${fromCandidates} ${color} in play, out of ${candidates.join(", ")}`}
                  >
                    {known > 0 && <span className="bb-muted">+</span>}
                    <span className="bb-marker-group__count">{fromCandidates} of</span>
                    {candidates.map((value) => (
                      <span key={value} className={`bb-marker bb-marker--${color}`}>
                        {value}
                      </span>
                    ))}
                  </span>
                )}
              </span>
            );
          })}
        </div>
      )}
      <div className="bb-validation" aria-label="Validation track">
        {Object.keys(game.wireTotals.blue)
          .map(Number)
          .sort((a, b) => a - b)
          .map((value) => (
            <span key={value} className={`bb-validation__value${game.validated.includes(value) ? " bb-validation__value--done" : ""}`}>
              {value}
              {game.validated.includes(value) ? (
                <small className="bb-validation__check" aria-label="All cut">✓</small>
              ) : (
                <small>{game.cutCounts.blue[value] ?? 0}/{game.wireTotals.blue[value]}</small>
              )}
            </span>
          ))}
      </div>
      {game.radar && (
        <div className="bb-radar">
          <span className="bb-label">Radar: {game.radar.value}</span>
          {game.playerOrder.flatMap((player) => {
            const answer = game.radar!.answers[player];
            const stands = game.radar!.standAnswers?.[player];
            // Players with two stands answer for each stand separately.
            if (answer !== null && stands && stands.length > 1) {
              return stands.map((has, index) => (
                <span key={`${player}-${index}`} className="bb-tag">
                  {name(room, player)} (stand {index + 1}): {has ? "yes" : "no"}
                </span>
              ));
            }
            return [
              <span key={player} className="bb-tag">
                {name(room, player)}: {answer === null ? "…" : answer ? "yes" : "no"}
              </span>,
            ];
          })}
        </div>
      )}
      {game.equipment.length > 0 && (
        <div className="bb-equipment">
          {game.equipment.map((card) => {
            const info = getEquipment(card.id);
            if (ruleEquipmentFaceDown(game, card.id)) {
              return (
                <div key={card.id} className="bb-equipment__card bb-equipment__card--face-down" title="Face-down equipment">
                  <span className="bb-equipment__number">?</span>
                  <strong>Face down</strong>
                </div>
              );
            }
            return (
              <div
                key={card.id}
                className={`bb-equipment__card${card.unlocked ? " bb-equipment__card--unlocked" : ""}${card.used ? " bb-equipment__card--used" : ""}`}
              >
                <span className={`bb-equipment__number${card.id === 13 ? " bb-equipment__number--yellow" : ""}`}>{card.id === 13 ? "Y" : card.id}</span>
                <div className="bb-equipment__body">
                  {/* The full effect is behind the info icon (hover, or tap to focus) to keep the cards compact. */}
                  <div className="bb-equipment__name">
                    <strong>{info.name}</strong>
                    <span className="bb-equipment__info" tabIndex={0} role="button" aria-label={`About ${info.name}`} aria-describedby={`bb-equipment-tip-${card.id}`}>
                      i
                    </span>
                    <span className="bb-equipment__tip" role="tooltip" id={`bb-equipment-tip-${card.id}`}>
                      {info.effect}
                    </span>
                  </div>
                  <span className="bb-muted">{card.used ? "Used" : card.unlocked ? (DUAL_CUT_EQUIPMENT.includes(card.id) ? "Ready · use via Dual Cut" : "Ready") : card.id === 13 ? "Unlocks at two yellow wires" : `Unlocks at two ${card.id}s`}</span>
                  {canUse(card.id) && (
                    <button type="button" className="btn btn--secondary btn--sm" onClick={() => onUse(card.id)}>
                      Use
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function TeammateStand({
  game,
  room,
  uid,
  selectable,
  slotDisabled,
  selected,
  onSelect,
  children,
}: {
  game: BBGame;
  room: Room;
  uid: string;
  selectable: boolean;
  /** Wires that can't be picked right now (e.g. X wires while using a detector). */
  slotDisabled?: (slot: number) => boolean;
  selected: number[];
  onSelect: (slot: number) => void;
  /** The "is it…" prompt, shown under the stand you're pointing at. */
  children?: React.ReactNode;
}) {
  const stands = unwrapPublic(game.stands)[uid] ?? [];
  const offsets = standOffsets(stands);
  const labels = game.labels.filter((label) => label.uid === uid);
  return (
    <div className={`bb-player${game.turn === uid && game.phase === "playing" ? " bb-player--turn" : ""}`}>
      <div className="bb-player__header">
        <strong>{name(room, uid)}</strong>
        {uid === game.captain && <span className="bb-tag">Captain</span>}
        <StandTags game={game} uid={uid} where="the stand" />
      </div>
      {stands.map((slots, standIndex) => (
        <div key={standIndex} className={`bb-stand${labels.length > 0 ? " bb-stand--labeled" : ""}`}>
          {slots.map((slot, position) => {
            const index = offsets[standIndex] + position;
            return (
              <div key={index} className="bb-slot">
                {slot.cut && slot.revealed ? (
                  <WireFace color={slot.revealed.color} sortKey={slot.revealed.sortKey} />
                ) : slot.mark === "flipped" && slot.facing ? (
                  // Mission 38: the captain's flipped wire faces the team (only the captain can cut it).
                  <span className={`bb-wire bb-wire--${slot.facing.color} bb-wire--flipped${slot.facing.color === "blue" ? "" : " bb-wire--decimal"}`} title="Flipped wire: only the captain can cut it, and they can't see it">
                    {wireLabel(slot.facing.color, slot.facing.sortKey)}
                  </span>
                ) : (
                  <button
                    type="button"
                    className={`bb-wire bb-wire--back${selected.includes(index) ? " bb-wire--selected" : ""}`}
                    disabled={!selectable || slot.cut || Boolean(slotDisabled?.(index))}
                    onClick={() => onSelect(index)}
                    aria-label={`${name(room, uid)}'s wire ${index + 1}`}
                  />
                )}
                <InfoToken slot={slot} />
                <LabelMark labels={labels} index={index} />
                <XMark slot={slot} />
              </div>
            );
          })}
        </div>
      ))}
      {children}
    </div>
  );
}

function MyStand({
  hand,
  slots,
  labels,
  highlight,
  hint,
  titleFor,
  pickable,
  onPick,
}: {
  hand: BBHandWire[][];
  slots: BBPublicSlot[][];
  labels: BBLabel[];
  highlight: number[];
  /** Wires that could be solo cut right now (light outline). */
  hint: number[];
  /** Optional tooltip per wire (e.g. why it can't be picked). */
  titleFor?: (wire: BBHandWire) => string | undefined;
  pickable: (wire: BBHandWire, index: number) => boolean;
  onPick: (index: number) => void;
}) {
  const offsets = standOffsets(hand);
  return (
    <>
      {hand.map((stand, standIndex) => (
        <div key={standIndex} className={`bb-stand${labels.length > 0 ? " bb-stand--labeled" : ""}`}>
          {stand.map((wire, position) => {
            const index = offsets[standIndex] + position;
            const slot = slots[standIndex]?.[position] ?? { cut: wire.cut };
            if (slot.mark === "flipped" && !wire.cut) {
              // Mission 38: your flipped wire faces your teammates; you can't see it.
              return (
                <div key={wire.id} className="bb-slot">
                  <span className="bb-wire bb-wire--back bb-wire--flipped" title="Your flipped wire: your teammates see it, you don't" aria-label={`Your wire ${index + 1}: flipped`}>
                    ?
                  </span>
                  <InfoToken slot={slot} />
                </div>
              );
            }
            return (
              <div key={wire.id} className="bb-slot">
                <button
                  type="button"
                  className={`bb-wire bb-wire--${wire.color}${wire.color === "blue" ? "" : " bb-wire--decimal"}${wire.cut ? " bb-wire--cut" : ""}${highlight.includes(index) ? " bb-wire--selected" : hint.includes(index) ? " bb-wire--solo" : ""}`}
                  disabled={!pickable(wire, index)}
                  onClick={() => onPick(index)}
                  title={titleFor?.(wire)}
                  aria-label={`Your wire ${index + 1}: ${wire.color === "blue" ? wire.sortKey : wire.color}${wire.cut ? " (cut)" : ""}`}
                >
                  {wireLabel(wire.color, wire.sortKey)}
                </button>
                <InfoToken slot={slot} />
                <LabelMark labels={labels} index={index} />
                <XMark slot={slot} />
              </div>
            );
          })}
        </div>
      ))}
    </>
  );
}

export default function BombBustersGameBoard({ roomCode }: { roomCode: string }) {
  const { uid } = useAuthContext();
  const { room } = useRoom(roomCode);
  const { game, loading } = useBombBustersGame(roomCode);
  const hand = useBombBustersHand(roomCode, uid);
  const [target, setTarget] = useState<{ uid: string; slots: number[] } | null>(null);
  const [detector, setDetector] = useState<BBDetector>("none");
  const [xray, setXray] = useState<BBDeclared | null>(null);
  const [useXray, setUseXray] = useState(false);
  const [flipGuessOpen, setFlipGuessOpen] = useState(false);
  const [equipMode, setEquipMode] = useState<EquipMode>(null);
  // A rule panel asked the player to pick wires anywhere (e.g. Red Alert's three reds).
  const [rulePick, setRulePick] = useState<{
    count: number;
    label: string;
    picks: { uid: string; slot: number }[];
    onDone: (picks: { uid: string; slot: number }[]) => Promise<void>;
    ownOnly?: boolean;
  } | null>(null);
  const requestPick: RulePanelProps["requestPick"] = (count, label, onDone, options) =>
    setRulePick({ count, label, picks: [], onDone, ownOnly: options?.ownOnly });
  const [walkieTo, setWalkieTo] = useState<string | null>(null);
  const [recharge, setRecharge] = useState<string[]>([]);
  // Your own wires picked for a Solo Cut, one click per wire (like pointing at a teammate's).
  const [soloSelected, setSoloSelected] = useState<number[]>([]);
  // Red Herring's setup: the wire picked for a fake info token, awaiting its value.
  const [fakeSlot, setFakeSlot] = useState<number | null>(null);
  const [choice, setChoice] = useState<Extract<ResolveResult, { status: "needs-choice" }> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const handledPending = useRef<string | null>(null);

  useCelebration(game?.phase === "mission-won");

  // Clear in-progress selections whenever the game moves on. Key on the newest log entry, not the
  // log's length: the log keeps only the last 40, so its length stops changing in long games.
  const lastLog = game?.log[game.log.length - 1];
  const selectionKey = `${game?.missionId}-${game?.phase}-${game?.turn}-${lastLog?.at}-${lastLog?.text}`;
  const [lastSelectionKey, setLastSelectionKey] = useState(selectionKey);
  if (lastSelectionKey !== selectionKey) {
    setLastSelectionKey(selectionKey);
    setTarget(null);
    setDetector("none");
    setXray(null);
    setUseXray(false);
    setFlipGuessOpen(false);
    setEquipMode(null);
    setWalkieTo(null);
    setRecharge([]);
    setSoloSelected([]);
  }

  // Steps only this client can perform (it alone can read its stand) run automatically.
  const pending = game?.pendingAction ?? null;
  const swap = game?.pendingSwap ?? null;
  const radarOwed = Boolean(uid && game?.radar && game.radar.answers[uid] === null);
  const autoKey = JSON.stringify({ pending, swap, radarOwed });
  useEffect(() => {
    if (!uid || handledPending.current === autoKey) return;
    const fail = (message: string) => (autoError: unknown) => setError(autoError instanceof Error ? autoError.message : message);
    if (pending?.kind === "dual-cut" && pending.target === uid) {
      handledPending.current = autoKey;
      resolveDualCutAsTarget(roomCode, uid)
        .then((result) => setChoice(result.status === "needs-choice" ? result : null))
        .catch(fail("Could not resolve the cut."));
    } else if (pending?.kind === "own-cut" && pending.by === uid) {
      handledPending.current = autoKey;
      completeOwnCut(roomCode, uid)
        .then((result) => setChoice(result.status === "needs-choice" ? result : null))
        .catch(fail("Could not cut your wire."));
    } else if (swap?.by === uid && swap.stage === "await-return") {
      handledPending.current = autoKey;
      finishWalkieTalkies(roomCode, uid).catch(fail("Could not finish the swap."));
    } else if ((pending?.kind === "red-alert" || pending?.kind === "identify") && pending.picks.some((pick) => pick.uid === uid) && !pending.confirmed.includes(uid)) {
      handledPending.current = autoKey;
      resolveGroupCutAsOwner(roomCode, uid).catch(fail("Could not check your wires."));
    } else if (pending?.kind === "tripwire" && pending.target === uid) {
      handledPending.current = autoKey;
      resolveTripwireAsTarget(roomCode, uid).catch(fail("Could not check your wire."));
    } else if (radarOwed) {
      handledPending.current = autoKey;
      answerRadar(roomCode, uid).catch(fail("Could not answer the radar."));
    } else {
      // Remember idle states too, so the same step coming up again (e.g. mission 18's radar every
      // turn) isn't mistaken for the one already handled.
      handledPending.current = autoKey;
    }
  }, [autoKey, pending, swap, radarOwed, roomCode, uid]);

  if (loading || !room) return <p>Loading Bomb Busters…</p>;
  if (!game || !uid) return <p>Bomb Busters game not found.</p>;

  const run = async (action: () => Promise<unknown>) => {
    setError(null);
    setBusy(true);
    try {
      await action();
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  const myStands = hand ?? [];
  const myWires = myStands.flat();
  const mySlots = unwrapPublic(game.stands)[uid] ?? [];
  const teammates = game.playerOrder.filter((player) => player !== uid);
  const idle = game.phase === "playing" && !game.pendingAction && !game.pendingSwap;
  const isMyTurn = idle && game.turn === uid;
  // Unlocked, unused, and allowed for this player by the mission's rules (e.g. Red Herring can't use equipment).
  const ready = (id: number) => game.equipment.some((card) => card.id === id && card.unlocked && !card.used) && !ruleCanUseEquipment(game, uid, id);
  const neededSlots = DETECTOR_SLOTS[detector];
  const swapReturnOwed = swap?.to === uid && swap.stage === "await-target";
  const setupOwed = game.phase === "setup-info" && !(game.setupDone ?? []).includes(uid);
  const setupPolicy = setupInfoPolicy(game, uid);
  const setupPlacedCount = (game.setupPlaced ?? {})[uid] ?? 0;
  const mySlotsFlat = mySlots.flat();
  // Setup note: which of your wires can't take an info token.
  const blockedColors = [...new Set(myWires.filter((wire) => wire.color !== "blue").map((wire) => wire.color))];
  const hasXWire = mySlotsFlat.some((slot) => slot?.mark === "x");
  // Mission 22: values you could still put beside your stand (none of them in your hand, some left in the box).
  const myMissing = missingValues(myWires);
  const besideOptions = myMissing.filter((value) => !besideTokensOf(game, uid).includes(value) && tokensLeft(game, value) > 0);

  // Values you could name: you hold an uncut wire of it that no rule locks (e.g. mission 35's X wire).
  const cuttableMine = myWires.filter((wire, index) => !wire.cut && !ruleLockedSlot(game, uid, index));
  const declarable: BBDeclared[] = [...new Set(cuttableMine.filter((wire) => wire.color === "blue").map((wire) => wire.sortKey))].sort((a, b) => a - b);
  if (cuttableMine.some((wire) => wire.color === "yellow")) declarable.push("yellow");
  // Values a mission rule forbids right now (e.g. out of sequence) aren't offered.
  const allowedDeclarable = declarable.filter((value) => !ruleCanCut(game, value));
  // With nothing you may name (e.g. mission 18 before the cutter is chosen), there's no Dual Cut to make.
  const canDualCut = allowedDeclarable.length > 0;
  const dualCutBlocked = declarable.length > 0 && !canDualCut ? ruleCanCut(game, declarable[0]) : null;
  const soloOptions = ruleCanSolo(game)
    ? []
    : allowedDeclarable.filter((value) => soloCutIndices(myStands, value, game.wireTotals, game.cutCounts)?.every((index) => !ruleLockedSlot(game, uid, index)));
  const soloIndices = (value: BBDeclared) => soloCutIndices(myStands, value, game.wireTotals, game.cutCounts) ?? [];
  const soloValueOf = (wire: BBHandWire): BBDeclared | null => {
    const value: BBDeclared = wire.color === "yellow" ? "yellow" : wire.sortKey;
    return !wire.cut && wire.color !== "red" && soloOptions.includes(value) ? value : null;
  };
  const soloHint = isMyTurn && !equipMode ? soloOptions.flatMap(soloIndices) : [];
  // The Solo Cut button appears once the selection is exactly one value's full remaining set.
  const soloReady = soloOptions.find((value) => {
    const indices = soloIndices(value);
    return indices.length === soloSelected.length && indices.every((index) => soloSelected.includes(index));
  });
  const detectorOptions: BBDetector[] = ["none"];
  if (hasDoubleDetector(game, uid) && !ruleCanUseDoubleDetector(game, uid)) detectorOptions.push("double");
  if (ready(3)) detectorOptions.push("triple");
  if (ready(5)) detectorOptions.push("super");

  // Dual Cut equipment lives in the cut panel; the rest can be used here.
  const canUseEquipment = (id: number) => {
    if (!ready(id) || !idle || DUAL_CUT_EQUIPMENT.includes(id)) return false;
    if (id === 6) return canRewind(game.dial);
    if (id === 9 || id === 11) return isMyTurn && !(id === 9 && game.stabilized);
    if (id === 7) return Object.values(game.characters).some((character) => character.used && !character.removed);
    return true;
  };
  const onUseEquipment = (id: number) => {
    setError(null);
    if (id === 6) return void run(() => rewindDial(roomCode, uid));
    if (id === 9) return void run(() => activateStabilizer(roomCode, uid));
    if (id === 13) return void run(() => openFalseBottom(roomCode, uid));
    const modes: Record<number, EquipMode> = { 1: "label-neq", 2: "walkie", 4: "post-it", 7: "batteries", 8: "radar", 11: "coffee", 12: "label-eq" };
    setEquipMode((current) => (current === modes[id] ? null : modes[id]));
  };

  const selectTarget = (player: string, slot: number) => {
    const stands = unwrapPublic(game.stands)[player] ?? [];
    if (detector === "super") {
      setTarget({ uid: player, slots: uncutOnStand(stands, slot).filter((index) => !isXSlot(stands, index) && !ruleCanPointAt(game, player, index)) });
      return;
    }
    setTarget((current) => {
      // Detectors point at one stand: a wire on another player or stand starts over.
      if (!current || current.uid !== player || !onOneStand(stands, [...current.slots, slot])) return { uid: player, slots: [slot] };
      if (current.slots.includes(slot)) return { uid: player, slots: current.slots.filter((s) => s !== slot) };
      return { uid: player, slots: [...current.slots, slot].slice(-neededSlots) };
    });
  };
  const targetReady = Boolean(target && (detector === "super" ? target.slots.length > 0 : target.slots.length === neededSlots));

  const declare = (value: BBDeclared) => {
    if (!target) return;
    if (useXray && xray === null) return setXray(value);
    void run(() => declareDualCut(roomCode, uid, target.uid, target.slots, useXray ? xray! : value, detector, useXray ? value : undefined));
  };

  // Whether an info token can go in front of this wire (mission 24 has no ×4).
  const tokenFits = (index: number) => {
    const offsets = myStands.map((_, i) => myStands.slice(0, i).reduce((sum, stand) => sum + stand.length, 0));
    const standIndex = offsets.filter((offset) => offset <= index).length - 1;
    return ruleInfoToken(game, myWires[index], myStands[standIndex] ?? []) !== null;
  };

  // What clicking one of your own wires does right now.
  const myPickable = (wire: BBHandWire, index: number) => {
    if (rulePick) return !wire.cut;
    if (choice) return choice.options.includes(index);
    if (swapReturnOwed) return !wire.cut;
    if (equipMode === "post-it") {
      return (!wire.cut || rulePostItOnCut(game)) && wire.color === "blue" && !isXSlot(mySlots, index) && !mySlotsFlat[index]?.info && tokenFits(index);
    }
    if (equipMode === "label-neq" || equipMode === "label-eq") return areAdjacent(myStands, index) && !isXSlot(mySlots, index) && !isXSlot(mySlots, index + 1);
    if (equipMode === "walkie") return Boolean(walkieTo) && !wire.cut;
    if (isMyTurn && soloValueOf(wire) !== null) return true;
    // Mission 20/35: the X token already sits in front of the X wire.
    if (setupOwed && isXSlot(mySlots, index)) return false;
    if (setupOwed && setupPolicy.fake) return !wire.cut && wire.color !== "red" && !mySlotsFlat[index]?.info;
    if (setupOwed && setupPolicy.beside) return false;
    if (setupOwed && setupPolicy.value !== undefined) return !wire.cut && wire.color === "blue" && wire.sortKey === setupPolicy.value;
    return setupOwed && !wire.cut && wire.color === "blue" && tokenFits(index);
  };
  const pickForRule = (owner: string, slot: number) => {
    if (!rulePick) return;
    const key = (p: { uid: string; slot: number }) => `${p.uid}:${p.slot}`;
    const exists = rulePick.picks.some((p) => key(p) === `${owner}:${slot}`);
    if (!exists && rulePick.picks.length >= rulePick.count) return;
    const picks = exists ? rulePick.picks.filter((p) => key(p) !== `${owner}:${slot}`) : [...rulePick.picks, { uid: owner, slot }];
    setRulePick({ ...rulePick, picks });
  };
  // Like a Dual Cut: pick the wires first, then confirm the action.
  const confirmRulePick = () => {
    if (!rulePick || rulePick.picks.length !== rulePick.count) return;
    setRulePick(null);
    void run(() => rulePick.onDone(rulePick.picks));
  };
  const onPickMine = (index: number) => {
    if (rulePick) return pickForRule(uid, index);
    if (choice) {
      const resolve = choice.choose === "own" ? completeOwnCut : resolveDualCutAsTarget;
      setChoice(null);
      return void run(async () => {
        const result = await resolve(roomCode, uid, index);
        if (result.status === "needs-choice") setChoice(result);
      });
    }
    if (swapReturnOwed) return void run(() => returnWalkieTalkies(roomCode, uid, index));
    if (equipMode === "post-it") return void run(() => placePostIt(roomCode, uid, index));
    if (equipMode === "label-neq" || equipMode === "label-eq") return void run(() => placeLabel(roomCode, uid, equipMode === "label-eq" ? "eq" : "neq", index));
    if (equipMode === "walkie" && walkieTo) return void run(() => startWalkieTalkies(roomCode, uid, walkieTo, index));
    const soloValue = isMyTurn ? soloValueOf(myWires[index]) : null;
    if (soloValue !== null) {
      // Toggle this wire; picking a wire of a different value starts a fresh selection.
      return setSoloSelected((current) => {
        if (current.includes(index)) return current.filter((i) => i !== index);
        const sameValue = current.every((i) => soloValueOf(myWires[i]) === soloValue);
        return sameValue ? [...current, index] : [index];
      });
    }
    if (setupOwed && setupPolicy.fake) return setFakeSlot(index);
    void run(() => placeSetupInfo(roomCode, uid, index));
  };

  // A rule can forbid Reveal Red (mission 13: those reds go through Red Alert instead).
  // Mission 38: the captain can't see their flipped wire, so it doesn't stop the Reveal button (the action checks it).
  const myFlipped = flippedIndex(game, uid);
  const visibleStands = myFlipped === -1 ? myStands : myStands.map((stand) => stand.map((wire) => (wire.id === myWires[myFlipped]?.id ? { ...wire, color: "red" as const } : wire)));
  const revealable = canRevealRed(visibleStands, deadlyCheck(game)) && !ruleCanReveal(game, uid);
  // No allowed cut left: the mission says what happens (flip your constraint, skip, explode…).
  const cantPlay = isMyTurn && hand ? cantPlayOption(game, uid, myStands) : null;
  const ruled = uid && game.phase === "playing" ? ruleTurnStatus(game, uid) : null;
  const status = (() => {
    if (rulePick) {
      const left = rulePick.count - rulePick.picks.length;
      return { mood: "mine" as const, text: left > 0 ? `Pick ${left} more wire${left === 1 ? "" : "s"} (${rulePick.ownOnly ? "your stand" : "any stand"}).` : `${rulePick.label}, or Cancel.` };
    }
    if (choice) {
      const text = {
        own: "Correct! Choose which of your matching wires to cut.",
        cut: choice.options.length > 1 ? "More than one wire matches: choose which one is cut." : "It matches: click the highlighted wire to confirm the cut.",
        info: choice.options.length > 1 ? "Choose which wire gets the info token." : "No match: click the highlighted wire to place the info token.",
      }[choice.choose];
      return { mood: "mine" as const, text };
    }
    if (swapReturnOwed) return { mood: "mine" as const, text: `${name(room, swap!.by)} handed you a wire (Walkie-Talkies): pick one of yours to hand back.` };
    switch (game.phase) {
      case "setup-info":
        return setupOwed
          ? setupPolicy.beside
            ? { mood: "mine" as const, text: `Put up to ${setupPolicy.count} tokens beside your stand, each a value you don't have (${setupPlacedCount}/${setupPolicy.count}).` }
            : setupPolicy.fake
            ? { mood: "mine" as const, text: `You're Red Herring: place ${setupPolicy.count} fake info tokens (${setupPlacedCount}/${setupPolicy.count}). Pick a wire, then a value that doesn't match it.` }
            : setupPolicy.value !== undefined
            ? { mood: "mine" as const, text: `Your info token is a ${setupPolicy.value}: point it at one of your ${setupPolicy.value}s.` }
            : { mood: "mine" as const, text: "Place your info token: pick one of your blue wires." }
          : { mood: "waiting" as const, text: `Waiting for ${game.playerOrder.filter((player) => !(game.setupDone ?? []).includes(player)).map((player) => name(room, player)).join(", ")} to place an info token…` };
      case "playing":
        if (swap) return { mood: "waiting" as const, text: `Walkie-Talkies: waiting for ${name(room, swap.to)}…` };
        if (game.turn === "") return { mood: "neutral" as const, text: 'The turn is open: say "Snip!" to take it.' };
        if (ruled) return { mood: ruled.mine ? ("mine" as const) : ("waiting" as const), text: ruled.text };
        return isMyTurn ? { mood: "mine" as const, text: "Your turn" } : { mood: "waiting" as const, text: `Waiting for ${name(room, game.turn)}…` };
      case "resolving":
        if (pending?.kind === "red-alert") return { mood: "judging" as const, text: `🚨 Red Alert! Checking ${pending.picks.map((p) => name(room, p.uid)).join(" and ")}'s wires…` };
        if (pending?.kind === "tripwire") return { mood: "judging" as const, text: `🪤 Is ${name(room, pending.target)}'s wire a tripwire? Checking…` };
        if (pending?.kind === "identify") return { mood: "judging" as const, text: `🔎 Checking the four ${pending.value}s on ${[...new Set(pending.picks.map((p) => name(room, p.uid)))].join(" and ")}'s stands…` };
        return { mood: "judging" as const, text: pending?.kind === "dual-cut" ? `Checking ${name(room, pending.target)}'s wire…` : `${pending ? name(room, pending.by) : "A player"} is cutting the matching wire…` };
      case "mission-won":
        return { mood: "judging" as const, text: "Bomb defused! Every wire is cut." };
      default:
        return { mood: "neutral" as const, text: `💥 Boom. ${game.result?.reason ?? ""}` };
    }
  })();

  const equipHint: Record<Exclude<EquipMode, null>, string> = {
    batteries: "Recharge 1 or 2 used Double Detectors:",
    coffee: "Choose who goes next:",
    radar: "Run the radar for:",
    "post-it": "Click one of your uncut blue wires to mark it.",
    "label-neq": "Click the left wire of two adjacent wires with different values.",
    "label-eq": "Click the left wire of two adjacent wires with the same value.",
    walkie: "Choose a teammate, then click the wire you hand them:",
  };

  // Mission 38: with no detector, the captain may name a value they don't visibly hold, claiming it's their flipped wire.
  const flippedChoices: BBDeclared[] =
    myFlipped !== -1 && detector === "none" && !useXray
      ? [...Array.from({ length: 12 }, (_, i) => i + 1), "yellow" as const].filter(
          (value) =>
            !declarable.includes(value) &&
            !ruleCanCut(game, value) &&
            // Only values the flipped wire could still be: some of them are left uncut in the bomb.
            (value === "yellow" ? game.wireTotals.yellow - game.cutCounts.yellow : (game.wireTotals.blue[value] ?? 0) - (game.cutCounts.blue[value] ?? 0)) > 0,
        )
      : [];

  // Only built once wires are selected (it reads the target).
  const cutPrompt = target && targetReady && (
    <div className="bb-cut-prompt">
      <span className="bb-muted">
                {useXray && xray === null
                  ? "Name the first value…"
                  : useXray
                  ? `First value: ${describeDeclared(xray!)}. Now the second…`
                  : detector === "super"
                  ? `${name(room, target.uid)}'s stand: is one of its wires…`
                  : target.slots.length === 1
                  ? `${name(room, target.uid)}'s wire: is it…`
                  : `${name(room, target.uid)}'s ${target.slots.length} wires: is one of them…`}
              </span>
              <div className="bb-values">
                {allowedDeclarable
                  // Detectors only name numbers (FAQ: the Double Detector too).
                  .filter((value) => !(value === "yellow" && detector !== "none"))
                  .filter((value) => value !== xray)
                  .map((value) => (
                    <button
                      key={String(value)}
                      type="button"
                      className={`btn btn--sm${value === "yellow" ? " bb-value--yellow" : ""}`}
                      disabled={busy}
                      onClick={() => declare(value)}
                    >
                      {describeDeclared(value)}
                    </button>
                  ))}
              </div>
              {flippedChoices.length > 0 &&
                (flipGuessOpen ? (
                  <div className="bb-values" aria-label="Your flipped wire">
                    <span className="bb-muted">Your flipped wire is… (if it isn&apos;t, the bomb explodes)</span>
                    {flippedChoices.map((value) => (
                      <button key={String(value)} type="button" className="btn btn--danger btn--sm" disabled={busy} onClick={() => declare(value)}>
                        {describeDeclared(value)}
                      </button>
                    ))}
                    <button type="button" className="btn btn--ghost btn--sm" onClick={() => setFlipGuessOpen(false)}>
                      Cancel
                    </button>
                  </div>
                ) : (
                  <div className="bb-values">
                    <button type="button" className="btn btn--danger btn--sm" disabled={busy} onClick={() => setFlipGuessOpen(true)}>
                      🔄 Pair it with my flipped wire…
                    </button>
                  </div>
                ))}
    </div>
  );

  const isHost = room.host === uid;
  const finished = game.phase === "mission-won" || game.phase === "mission-lost";
  const nextMissionId = Math.min(game.missionId + 1, MISSIONS.length);
  const goToMission = (missionId: number) =>
    run(async () => {
      if (game.phase === "mission-won") {
        const completed = [...new Set([...(room.settings.bombBustersCompleted ?? []), game.missionId])].sort((a, b) => a - b);
        await updateRoomSettings(roomCode, { bombBustersCompleted: completed, bombBustersMission: missionId });
      }
      await startNextMission(roomCode, uid, room.host, game, missionId);
    });

  return (
    <div className="game-screen-wrap bb-wrap">
      <GameBanner game="bb" subtitle={`mission ${game.missionId}`} actions={<ResignButton />} />
      <main className="screen bb-screen">
        <TurnStatus mood={status.mood}>{status.text}</TurnStatus>
        {error && <p className="error-message" role="alert">{error}</p>}

        <Board
          roomCode={roomCode}
          game={game}
          room={room}
          uid={uid}
          hand={myStands}
          canUse={canUseEquipment}
          onUse={onUseEquipment}
          requestPick={requestPick}
        />

        {equipMode && (
          <section className="bb-equip-panel">
            <span>{equipHint[equipMode]}</span>
            {equipMode === "batteries" && (
              <>
                {game.playerOrder.filter((player) => game.characters[player]?.used && !game.characters[player]?.removed).map((player) => (
                  <label key={player} className="bb-detector">
                    <input
                      type="checkbox"
                      checked={recharge.includes(player)}
                      onChange={(e) => setRecharge((current) => (e.target.checked ? [...current, player].slice(-2) : current.filter((p) => p !== player)))}
                    />
                    {name(room, player)}
                  </label>
                ))}
                <button className="btn btn--sm" type="button" disabled={busy || recharge.length === 0} onClick={() => void run(() => rechargeDetectors(roomCode, uid, recharge))}>
                  Recharge
                </button>
              </>
            )}
            {equipMode === "coffee" &&
              game.playerOrder
                .filter((player) => player !== uid && unwrapPublic(game.stands)[player].flat().some((slot) => !slot.cut))
                .map((player) => (
                  <button key={player} className="btn btn--sm" type="button" disabled={busy} onClick={() => void run(() => passTurnWithCoffee(roomCode, uid, player))}>
                    {name(room, player)}
                  </button>
                ))}
            {equipMode === "radar" &&
              Array.from({ length: 12 }, (_, i) => i + 1).map((value) => (
                <button key={value} className="btn btn--sm" type="button" disabled={busy} onClick={() => void run(() => runGeneralRadar(roomCode, uid, value))}>
                  {value}
                </button>
              ))}
            {equipMode === "walkie" &&
              teammates.map((player) => (
                <button key={player} className={`btn btn--sm${walkieTo === player ? "" : " btn--ghost"}`} type="button" onClick={() => setWalkieTo(player)}>
                  {name(room, player)}
                </button>
              ))}
            <button className="btn btn--ghost btn--sm" type="button" onClick={() => setEquipMode(null)}>
              Cancel
            </button>
          </section>
        )}

        <section className="bb-teammates">
          {teammates.map((player) => (
            <TeammateStand
              key={player}
              game={game}
              room={room}
              uid={player}
              selectable={rulePick ? !rulePick.ownOnly : isMyTurn && !equipMode && canDualCut}
              slotDisabled={(slot) =>
                !rulePick &&
                (((detector !== "none" || useXray) && isXSlot(unwrapPublic(game.stands)[player] ?? [], slot)) || (isMyTurn && ruleCanPointAt(game, player, slot) !== null))
              }
              selected={rulePick ? rulePick.picks.filter((p) => p.uid === player).map((p) => p.slot) : target?.uid === player ? target.slots : []}
              onSelect={(slot) => (rulePick ? pickForRule(player, slot) : selectTarget(player, slot))}
            >
              {target?.uid === player && targetReady && cutPrompt}
            </TeammateStand>
          ))}
        </section>

        <section className={`bb-me${game.turn === uid && game.phase === "playing" ? " bb-player--turn" : ""}`}>
          <div className="bb-player__header">
            <strong>Your stand</strong>
            {uid === game.captain && <span className="bb-tag">Captain</span>}
            <StandTags game={game} uid={uid} where="your stand" />
            {soloHint.length > 0 && soloReady === undefined && (
              <span className="bb-solo-hint">✂️ Solo Cut available: select your {soloOptions.map((value) => `"${describeDeclared(value)}"`).join(" or ")} wires</span>
            )}
          </div>
          <MyStand
            hand={myStands}
            slots={mySlots}
            labels={game.labels.filter((label) => label.uid === uid)}
            highlight={rulePick ? rulePick.picks.filter((p) => p.uid === uid).map((p) => p.slot) : (choice?.options ?? soloSelected)}
            hint={soloHint}
            titleFor={(wire) =>
              setupOwed && !wire.cut && (setupPolicy.fake ? wire.color === "red" : wire.color !== "blue")
                ? `Info tokens can't go in front of ${wire.color} wires`
                : undefined
            }
            pickable={myPickable}
            onPick={onPickMine}
          />
          {setupOwed && fakeSlot !== null && (
            <div className="bb-fake-values" role="group" aria-label="Fake value">
              <span className="bb-muted">Wire #{fakeSlot + 1} shows:</span>
              {[...Array.from({ length: 12 }, (_, i) => i + 1), "yellow" as const].map((value) => (
                <button
                  key={String(value)}
                  type="button"
                  className={`btn btn--sm${value === "yellow" ? " bb-value--yellow" : ""}`}
                  disabled={busy}
                  onClick={() => {
                    const slot = fakeSlot;
                    setFakeSlot(null);
                    void run(() => placeSetupInfo(roomCode, uid, slot, value));
                  }}
                >
                  {describeDeclared(value)}
                </button>
              ))}
            </div>
          )}
          {setupOwed && setupPolicy.beside && (
            <div className="bb-fake-values" role="group" aria-label="Values you don't have">
              {[...Array.from({ length: 12 }, (_, i) => i + 1), "yellow" as const].map((value) => (
                <button
                  key={String(value)}
                  type="button"
                  className={`btn btn--sm${value === "yellow" ? " bb-value--yellow" : ""}`}
                  disabled={busy || !besideOptions.includes(value)}
                  title={besideOptions.includes(value) ? undefined : myMissing.includes(value) ? "None left in the box" : "You have this value"}
                  onClick={() => void run(() => placeSetupInfo(roomCode, uid, null, value))}
                >
                  {describeDeclared(value)}
                </button>
              ))}
              {besideOptions.length === 0 && (
                <button className="btn btn--secondary btn--sm" type="button" disabled={busy} onClick={() => void run(() => placeSetupInfo(roomCode, uid, null))}>
                  No other values to show: done
                </button>
              )}
            </div>
          )}
          {setupOwed && !setupPolicy.fake && !setupPolicy.beside && setupPolicy.value === undefined && (blockedColors.length > 0 || hasXWire) && (
            <p className="bb-setup-note">
              Info tokens can&apos;t go in front of {[...(blockedColors.length > 0 ? [`${blockedColors.join(" or ")} wires`] : []), ...(hasXWire ? ["your X wires (the X token is already there)"] : [])].join(", or ")}.
            </p>
          )}
          {setupOwed && setupPolicy.value !== undefined && !myWires.some((wire) => !wire.cut && wire.color === "blue" && wire.sortKey === setupPolicy.value) && (
            <div className="bb-actions">
              <button className="btn" type="button" disabled={busy} onClick={() => void run(() => placeSetupInfo(roomCode, uid, null))}>
                No {setupPolicy.value}s: place it beside your stand
              </button>
            </div>
          )}
          {setupOwed && !setupPolicy.fake && !setupPolicy.beside && setupPolicy.value === undefined && !myWires.some((wire, index) => wire.color === "blue" && !isXSlot(mySlots, index)) && (
            <div className="bb-actions">
              <button className="btn" type="button" disabled={busy} onClick={() => void run(() => placeSetupInfo(roomCode, uid, null))}>
                No blue wires: skip
              </button>
            </div>
          )}

          {isMyTurn && !equipMode && (
            <div className="bb-cut">
              {dualCutBlocked && (
                <div className="bb-cut__row">
                  <span className="bb-muted">{dualCutBlocked}</span>
                </div>
              )}
              {canDualCut && (
                <div className="bb-cut__row">
                  <span className="bb-label">Dual Cut</span>
                  {detectorOptions.length > 1 && (
                    <select
                      value={detector}
                      onChange={(e) => {
                        setDetector(e.target.value as BBDetector);
                        setTarget(null);
                      }}
                      aria-label="Detector"
                      className="bb-select"
                    >
                      {detectorOptions.map((option) => (
                        <option key={option} value={option}>{DETECTOR_LABEL[option]}</option>
                      ))}
                    </select>
                  )}
                  {/* A checkbox, not a dropdown option: X or Y Ray combines with any detector. */}
                  {ready(10) && (
                    <label className="bb-detector">
                      <input type="checkbox" checked={useXray} onChange={(e) => { setUseXray(e.target.checked); setXray(null); }} />
                      {detectorOptions.length > 1 ? "+ X or Y Ray: name 2 values (works with any detector)" : "X or Y Ray: name 2 values"}
                    </label>
                  )}
                </div>
              )}
              {(soloReady !== undefined || revealable || cantPlay) && (
                <div className="bb-cut__row bb-cut__row--actions">
                  {soloReady !== undefined && (
                    <button type="button" className="btn btn--sm" disabled={busy} onClick={() => void run(() => soloCut(roomCode, uid, soloReady))}>
                      Solo Cut {soloSelected.length} × {describeDeclared(soloReady)}
                    </button>
                  )}
                  {revealable && (
                    <button type="button" className="btn btn--danger btn--sm" disabled={busy} onClick={() => void run(() => revealRedWires(roomCode, uid))}>
                      Reveal your red wires
                    </button>
                  )}
                  {cantPlay && (
                    <button type="button" className="btn btn--danger btn--sm" disabled={busy} onClick={() => void run(() => declareCantPlay(roomCode, uid))}>
                      {cantPlay}
                    </button>
                  )}
                </div>
              )}
              {!rulePick && (
                <div className="bb-cut__row bb-cut__row--rule">
                  {getMission(game.missionId).rules.map(({ id }) => {
                    const Action = RULE_ACTIONS[id];
                    return Action ? <Action key={id} roomCode={roomCode} game={game} room={room} uid={uid} hand={myStands} requestPick={requestPick} /> : null;
                  })}
                </div>
              )}
            </div>
          )}
          {/* A rule asked for wires to be picked (e.g. Red Alert, or placing a drafted token): confirm here. */}
          {rulePick && (
            <div className="bb-cut">
              <div className="bb-cut__row bb-cut__row--rule">
                <span className="bb-muted">
                  {rulePick.picks.length} of {rulePick.count} wire{rulePick.count === 1 ? "" : "s"} picked
                </span>
                {rulePick.picks.length === rulePick.count && (
                  // Picks on any stand can explode the bomb (Red Alert, Identify); placing on your own can't.
                  <button type="button" className={`btn btn--sm${rulePick.ownOnly ? "" : " btn--danger"}`} disabled={busy} onClick={confirmRulePick}>
                    {rulePick.label}
                  </button>
                )}
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => setRulePick(null)}>
                  Cancel
                </button>
              </div>
            </div>
          )}
        </section>

        {finished && (
          <section className="bb-result">
            <h3>{game.phase === "mission-won" ? "Mission complete!" : "Mission failed"}</h3>
            {game.phase === "mission-lost" && <p className="bb-muted">{game.result?.reason}</p>}
            {isHost ? (
              <div className="bb-actions">
                {game.phase === "mission-won" && game.missionId < MISSIONS.length && (
                  <button className="btn" type="button" disabled={busy} onClick={() => void goToMission(nextMissionId)}>
                    Next mission ({nextMissionId})
                  </button>
                )}
                <button className="btn btn--secondary" type="button" disabled={busy} onClick={() => void goToMission(game.missionId)}>
                  {game.phase === "mission-won" ? "Play again" : "Retry mission"}
                </button>
              </div>
            ) : (
              <p className="bb-muted">Waiting for the host. The captain passes to the left.</p>
            )}
            <GameEndButtons isHost={isHost} />
          </section>
        )}

      </main>
    </div>
  );
}
