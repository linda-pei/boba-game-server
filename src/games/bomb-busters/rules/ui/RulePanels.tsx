import { useCallback, useEffect, useRef, useState } from "react";
import type { BBDeclared } from "../../../../types";
import { canRevealRed, describeDeclared, tokensLeft, wireMatches } from "../../engine";
import { getMission } from "../../missions";
import {
  accuseWeakest,
  advanceDetonator,
  checkTimeUp,
  chooseBatCutter,
  chooseConstraint,
  claimTurn,
  declareIdentify,
  declareRedAlert,
  declareTripwire,
  flipNextNumber,
  flipPickedNumber,
  placeDraftedToken,
  placeDealtNumberToken,
  placeSequenceArrow,
  playGuessNumber,
  reportSpokenNumber,
  revealBatNumber,
  controlAudio,
  skipPickTurn,
  soloCut,
  swapSharedConstraint,
  takeDraftedToken,
  type AudioControl,
} from "../../useBombBustersGame";
import type { ChosenConstraintsState } from "../chosenConstraints";
import { CONSTRAINTS, NUMBER_CONSTRAINTS, type ConstraintId } from "../constraints";
import { flippedIndex } from "../flippedWire";
import { nobleTargets, type NobleWiresState } from "../nobleWires";
import { sequenceCurrent, type PointedSequenceState } from "../pointedSequence";
import type { SharedConstraintState } from "../sharedConstraint";
import type { WeakestLinkState } from "../weakestLink";
import { audioPosition, isAudioPaused, type AudioTimerState } from "../audioTimer";
import type { BatRadarState } from "../batRadar";
import type { DeadlyValueState } from "../deadlyValue";
import type { ForwichState } from "../forwich";
import { awaitingGuessCard, guessGiver, type GuessingGameState } from "../guessingGame";
import { deadlyCheck, ruleCanClaimTurn, ruleCanCut, ruleCanSolo, ruleIdentifyValue } from "../index";
import type { OpenDeckState } from "../openDeck";
import { playableNumbers, visibleNumbers, type PickNumberState } from "../pickNumber";
import { draftRecipient, draftTargets, type TokenDraftState } from "../tokenDraft";
import type { TimerState } from "../timer";
import { coverDone, type RedTapeState } from "../redTape";
import type { RussianToolboxState } from "../russianToolbox";
import type { SecretRoleState } from "../secretRole";
import type { SequenceState } from "../sequence";
import type { RulePanelProps } from "./index";

/** A small face-up number card. */
export function NumberCard({ value, state = "normal" }: { value: number | string; state?: "normal" | "current" | "done" | "danger" }) {
  return <span className={`bb-number-card bb-number-card--${state}`}>{value}</span>;
}

export function SequencePanel({ game }: RulePanelProps) {
  const state = game.ruleState.sequence as SequenceState | undefined;
  if (!state) return null;
  return (
    <div className="bb-rule-panel" aria-label="Cutting order">
      <span className="bb-label">Order</span>
      {state.cards.map((value, index) => (
        <span key={value} className="bb-rule-panel__step">
          {index > 0 && <span className="bb-rule-panel__arrow">→</span>}
          <NumberCard value={index < state.index ? "✓" : value} state={index < state.index ? "done" : index === state.index ? "current" : "normal"} />
        </span>
      ))}
    </div>
  );
}

export function DeadlyValuePanel({ game }: RulePanelProps) {
  const state = game.ruleState.deadlyValue as DeadlyValueState | undefined;
  if (!state) return null;
  return (
    <div className="bb-rule-panel">
      <span className="bb-label">Acts like red</span>
      <NumberCard value={state.value} state="danger" />
    </div>
  );
}

export function RedTapePanel({ game }: RulePanelProps) {
  const state = game.ruleState.redTape as RedTapeState | undefined;
  if (!state) return null;
  return (
    <div className="bb-rule-panel">
      <span className="bb-label">Red tape</span>
      {Object.entries(state.covers).map(([cardId, value]) => (
        <span key={cardId} className="bb-rule-panel__step" title={`Equipment #${cardId} also needs a pair of ${value}s`}>
          #{cardId === "13" ? "Y" : cardId}
          <NumberCard value={coverDone(state, Number(cardId), game.cutCounts) ? "✓" : value} state={coverDone(state, Number(cardId), game.cutCounts) ? "done" : "normal"} />
        </span>
      ))}
    </div>
  );
}

export function RussianToolboxPanel({ game }: RulePanelProps) {
  const state = game.ruleState.russianToolbox as RussianToolboxState | undefined;
  if (!state) return null;
  return (
    <div className="bb-rule-panel">
      <span className="bb-label">Unlocks the next tool</span>
      {state.current === null ? <span className="bb-muted">No number cards left</span> : <NumberCard value={state.current} state="current" />}
      <span className="bb-muted">
        {state.flipped}/{game.equipment.length} tools flipped
      </span>
    </div>
  );
}

function RolePanel({ game, room, uid, ruleId, title }: RulePanelProps & { ruleId: string; title: string }) {
  const state = game.ruleState[ruleId] as SecretRoleState | undefined;
  if (!state) return null;
  return (
    <div className="bb-rule-panel">
      <span className="bb-label">{title}</span>
      <span className="bb-tag bb-tag--role">{state.uid === uid ? "You" : room.players[state.uid]?.name ?? "Player"}</span>
    </div>
  );
}

export const RookiePanel = (props: RulePanelProps) => <RolePanel {...props} ruleId="rookie" title="🔰 Rookie" />;
export const RedHerringPanel = (props: RulePanelProps) => <RolePanel {...props} ruleId="redHerring" title="🐟 Red Herring" />;

function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

const formatClock = (ms: number) => {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

export function TimerPanel({ game, roomCode }: RulePanelProps) {
  const state = game.ruleState.timer as TimerState | undefined;
  const now = useNow();
  const live = game.phase === "playing" || game.phase === "resolving";
  const over = game.phase === "mission-won" || game.phase === "mission-lost";
  // Once the mission ends, freeze the clock at the final action (logged in the same write).
  const stoppedAt = over ? (game.log[game.log.length - 1]?.at ?? now) : now;
  const remaining = state?.endsAt ? state.endsAt - stoppedAt : null;
  // When time runs out, any client may end the mission (the action re-checks the clock).
  const expired = live && remaining !== null && remaining <= 0;
  useEffect(() => {
    if (expired) void checkTimeUp(roomCode).catch(() => undefined);
  }, [expired, roomCode]);
  if (!state) return null;
  return (
    <div className="bb-rule-panel">
      <span className="bb-label">⏱ Time left</span>
      <span className={`bb-clock${remaining !== null && remaining < 60_000 ? " bb-clock--urgent" : ""}`}>
        {remaining === null ? "Starts after setup" : formatClock(remaining)}
      </span>
    </div>
  );
}

export function FreeTurnsPanel({ game, room, uid, roomCode }: RulePanelProps) {
  const [error, setError] = useState<string | null>(null);
  if (game.phase !== "playing" || game.turn !== "") return null;
  const objection = ruleCanClaimTurn(game, uid);
  return (
    <div className="bb-rule-panel">
      <span className="bb-label">Turn open</span>
      {objection ? (
        <span className="bb-muted">{objection}</span>
      ) : (
        <button className="btn btn--sm" type="button" onClick={() => void claimTurn(roomCode, uid).catch((e: unknown) => setError(e instanceof Error ? e.message : "Couldn't take the turn."))}>
          ✂️ Snip!
        </button>
      )}
      {error && <span className="bb-muted">{error}</span>}
      <span className="bb-muted">{Object.keys(room.players).length > 2 ? "Anyone but the last player can go." : "Either player can go."}</span>
    </div>
  );
}

const formatTrackTime = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

export function AudioTimerPanel({ game, roomCode, uid }: RulePanelProps) {
  const state = game.ruleState.audioTimer as AudioTimerState | undefined;
  const audioRef = useRef<HTMLAudioElement>(null);
  // Once someone starts the audio for everyone, every player's audio joins in and follows the
  // team's play/pause state. A browser that blocks sound until a click gets a "Join" button.
  const [blocked, setBlocked] = useState(false);
  const [error, setError] = useState("");
  const url = String(getMission(game.missionId).rules.find((rule) => rule.id === "audioTimer")?.params?.url ?? "");
  const live = game.phase === "playing" || game.phase === "resolving";
  const startedAt = state?.startedAt ?? null;
  const pausedAt = state?.pausedAt ?? null;
  const paused = state ? isAudioPaused(state) : false;

  const sync = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || startedAt === null) return;
    const position = audioPosition({ startedAt, pausedAt }, Date.now()) ?? 0;
    if (paused || !live) {
      audio.pause();
      audio.currentTime = position;
      return;
    }
    // Join the track where the team is, so late joiners and resumes stay in sync.
    if (Math.abs(audio.currentTime - position) > 0.75) audio.currentTime = position;
    audio.play().then(
      () => setBlocked(false),
      () => setBlocked(true),
    );
  }, [startedAt, pausedAt, paused, live]);

  useEffect(sync, [sync]);

  if (!state) return null;
  const control = (action: AudioControl) => {
    setError("");
    void controlAudio(roomCode, uid, action).catch((e: unknown) => setError(e instanceof Error ? e.message : "Couldn't change the audio."));
  };
  return (
    <div className="bb-rule-panel">
      <span className="bb-label">🔊 Mission audio</span>
      <audio
        ref={audioRef}
        src={url}
        preload="auto"
        onEnded={() => {
          if (live) void checkTimeUp(roomCode, "The audio timer ran out.").catch(() => undefined);
        }}
      />
      {live &&
        (startedAt === null ? (
          <button className="btn btn--sm" type="button" onClick={() => control("start")}>
            ▶ Start audio for everyone
          </button>
        ) : (
          <>
            {paused && <span className="bb-muted">⏸ Paused at {formatTrackTime((pausedAt ?? 0) / 1000)}</span>}
            {paused ? (
              <button className="btn btn--sm" type="button" onClick={() => control("resume")}>
                ▶ Resume for everyone
              </button>
            ) : (
              <button className="btn btn--secondary btn--sm" type="button" onClick={() => control("pause")}>
                ⏸ Pause for everyone
              </button>
            )}
            {blocked && !paused && (
              <button className="btn btn--sm" type="button" onClick={sync}>
                🔊 Join the audio
              </button>
            )}
          </>
        ))}
      {!live && startedAt === null && <span className="bb-muted">Starts after setup</span>}
      {error && <span className="bb-muted">{error}</span>}
    </div>
  );
}

export function RedAlertPanel({ game }: RulePanelProps) {
  const redsLeft = game.wireTotals.red - game.cutCounts.red;
  return (
    <div className="bb-rule-panel">
      <span className="bb-label">🚨 Red Alert</span>
      <span className="bb-muted">{redsLeft > 0 ? `${redsLeft} red wires to cut at once` : "All reds cut"}</span>
    </div>
  );
}

/** The Red Alert action, shown with the other cut actions under Dual Cut: pick 3 wires, then cut. */
export function RedAlertAction({ game, uid, roomCode, requestPick }: RulePanelProps) {
  const myTurn = game.phase === "playing" && game.turn === uid && !game.pendingAction && !game.pendingSwap;
  const redsLeft = game.wireTotals.red - game.cutCounts.red;
  if (!myTurn || redsLeft <= 0 || !requestPick) return null;
  return (
    <button
      className="btn btn--secondary btn--sm"
      type="button"
      onClick={() => requestPick(3, "Cut the three reds", (picks) => declareRedAlert(roomCode, uid, picks))}
    >
      🚨 Red Alert: pick 3 wires
    </button>
  );
}

export function BatRadarPanel({ game, room, uid, roomCode }: RulePanelProps) {
  const [error, setError] = useState<string | null>(null);
  const state = game.ruleState.batRadar as BatRadarState | undefined;
  if (!state || game.phase !== "playing" || !state.active) return null;
  const who = (player: string) => (player === uid ? "You" : room.players[player]?.name ?? "Player");
  const mine = state.active === uid && game.turn === uid && !game.pendingAction && !game.pendingSwap;
  const fail = (fallback: string) => (e: unknown) => setError(e instanceof Error ? e.message : fallback);
  const answers = game.radar?.value === state.current ? game.radar.answers : null;
  const waiting = !answers || Object.values(answers).some((answer) => answer === null);
  return (
    <div className="bb-rule-panel">
      <span className="bb-label">🦇 Number card</span>
      {state.current === null ? <span className="bb-muted">Not revealed</span> : <NumberCard value={state.current} state="current" />}
      {state.current === null && mine && (
        <button className="btn btn--sm" type="button" onClick={() => void revealBatNumber(roomCode, uid).catch(fail("Couldn't reveal the card."))}>
          Reveal number card
        </button>
      )}
      {state.current === null && !mine && <span className="bb-muted">{who(state.active)} reveals the next card</span>}
      {state.current !== null && state.designated === null && mine && waiting && <span className="bb-muted">Waiting for radar answers…</span>}
      {state.current !== null &&
        state.designated === null &&
        mine &&
        !waiting &&
        game.playerOrder
          .filter((player) => answers?.[player])
          .map((player) => (
            <button key={player} className="btn btn--secondary btn--sm" type="button" onClick={() => void chooseBatCutter(roomCode, uid, player).catch(fail("Couldn't choose."))}>
              {player === uid ? "I'll cut it" : `${who(player)} cuts`}
            </button>
          ))}
      {state.current !== null && state.designated === null && !mine && <span className="bb-muted">{who(state.active)} is choosing who cuts</span>}
      {state.designated !== null && (
        <span className="bb-muted">
          {who(state.designated)} {state.designated === uid ? "cut" : "cuts"} a {state.current}
        </span>
      )}
      {error && <span className="bb-muted">{error}</span>}
    </div>
  );
}

/** Mission 25: anyone reports a number said out loud (two clicks, since it can't be undone). */
export function NoNumbersPanel({ game, uid, roomCode }: RulePanelProps) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (game.phase !== "playing" && game.phase !== "resolving") return null;
  return (
    <div className="bb-rule-panel">
      <span className="bb-label">🤫 No numbers aloud</span>
      {confirming ? (
        <>
          <button
            className="btn btn--danger btn--sm"
            type="button"
            onClick={() => {
              setConfirming(false);
              void reportSpokenNumber(roomCode, uid).catch((e: unknown) => setError(e instanceof Error ? e.message : "Couldn't advance the dial."));
            }}
          >
            Advance the detonator
          </button>
          <button className="btn btn--ghost btn--sm" type="button" onClick={() => setConfirming(false)}>
            Cancel
          </button>
        </>
      ) : (
        <button className="btn btn--danger btn--sm" type="button" onClick={() => setConfirming(true)}>
          🗣️ Someone said a number
        </button>
      )}
      {error && <span className="bb-muted">{error}</span>}
    </div>
  );
}

/** Mission 26: the 12 number cards; the active player flips a face-up one they can cut. */
export function PickNumberPanel({ game, uid, roomCode, hand }: RulePanelProps) {
  const [error, setError] = useState<string | null>(null);
  const state = game.ruleState.pickNumber as PickNumberState | undefined;
  if (!state || game.phase === "setup-info") return null;
  const visible = visibleNumbers(game);
  const myTurn = game.phase === "playing" && game.turn === uid && !game.pendingAction && !game.pendingSwap && state.current === null;
  const playable = myTurn && hand ? playableNumbers(game, hand) : [];
  const fail = (fallback: string) => (e: unknown) => setError(e instanceof Error ? e.message : fallback);
  return (
    <div className="bb-rule-panel" aria-label="Number cards">
      <span className="bb-label">Number cards</span>
      {Array.from({ length: 12 }, (_, i) => i + 1).map((value) => {
        if (game.validated.includes(value)) return <NumberCard key={value} value="✓" state="done" />;
        if (value === state.current) return <NumberCard key={value} value={value} state="current" />;
        if (!visible.includes(value)) return <span key={value} className="bb-number-card bb-number-card--back" title="Face down" />;
        return playable.includes(value) ? (
          <button key={value} type="button" className="bb-number-card bb-number-card--pick" onClick={() => void flipPickedNumber(roomCode, uid, value).catch(fail("Couldn't flip the card."))}>
            {value}
          </button>
        ) : (
          <NumberCard key={value} value={value} />
        );
      })}
      {myTurn && playable.length > 0 && <span className="bb-muted">Flip a card you can cut.</span>}
      {myTurn && hand && playable.length === 0 && !canRevealRed(hand, deadlyCheck(game)) && (
        <button className="btn btn--secondary btn--sm" type="button" onClick={() => void skipPickTurn(roomCode, uid).catch(fail("Couldn't skip."))}>
          None match: skip my turn
        </button>
      )}
      {error && <span className="bb-muted">{error}</span>}
    </div>
  );
}

/** Missions 22 and 27: the info token draft after the first 2 yellow cuts. */
export function TokenDraftPanel({ game, room, uid, roomCode, hand, requestPick }: RulePanelProps) {
  const [error, setError] = useState<string | null>(null);
  const state = game.ruleState.tokenDraft as TokenDraftState | undefined;
  if (!state || state.status !== "drafting") return null;
  const mode = getMission(game.missionId).rules.find((rule) => rule.id === "tokenDraft")?.params?.mode === "pick" ? "pick" : "give";
  const who = (player: string) => (player === uid ? "You" : room.players[player]?.name ?? "Player");
  const fail = (fallback: string) => (e: unknown) => setError(e instanceof Error ? e.message : fallback);
  const values: BBDeclared[] = [...Array.from({ length: 12 }, (_, i) => i + 1), "yellow"];
  const chooser = state.holding ? null : state.queue[0];
  const holding = state.holding;
  const targets = holding?.uid === uid && hand ? draftTargets(game, uid, hand, holding.token) : [];
  const tokenButton = (value: BBDeclared, enabled: boolean, key: string = String(value)) => (
    <button
      key={key}
      type="button"
      className={`btn btn--sm${value === "yellow" ? " bb-value--yellow" : ""}`}
      disabled={!enabled}
      onClick={() => void takeDraftedToken(roomCode, uid, value).catch(fail("Couldn't take the token."))}
    >
      {describeDeclared(value)}
    </button>
  );
  return (
    <div className="bb-rule-panel" aria-label="Info token draft">
      <span className="bb-label">🎁 Token draft</span>
      {mode === "pick" && state.offer.length > 0 && (
        <span className="bb-rule-panel__step">
          Face up:
          {state.offer.map((value, index) =>
            chooser === uid ? tokenButton(value, true, `${String(value)}-${index}`) : <NumberCard key={`${String(value)}-${index}`} value={describeDeclared(value)} />,
          )}
        </span>
      )}
      {chooser === uid && mode === "give" && (
        <span className="bb-rule-panel__step">
          Give {who(draftRecipient(game, uid, "give"))}:
          {values.map((value) => tokenButton(value, tokensLeft(game, value) > 0))}
        </span>
      )}
      {chooser && chooser !== uid && (
        <span className="bb-muted">{who(chooser)} {mode === "give" ? "is choosing a token to give" : "is choosing a token"}…</span>
      )}
      {holding && holding.uid !== uid && (
        <span className="bb-muted">
          {who(holding.uid)} is placing the {describeDeclared(holding.token)} token…
        </span>
      )}
      {holding?.uid === uid && targets.length > 0 && requestPick && (
        <button
          className="btn btn--sm"
          type="button"
          onClick={() => requestPick(1, `Place the ${describeDeclared(holding.token)} token`, (picks) => placeDraftedToken(roomCode, uid, picks[0].slot), { ownOnly: true })}
        >
          Place your {describeDeclared(holding.token)} token on a matching wire
        </button>
      )}
      {holding?.uid === uid && hand && targets.length === 0 && (
        <button className="btn btn--sm" type="button" onClick={() => void placeDraftedToken(roomCode, uid, null).catch(fail("Couldn't place the token."))}>
          No {describeDeclared(holding.token)}: put it beside your stand
        </button>
      )}
      {error && <span className="bb-muted">{error}</span>}
    </div>
  );
}

/** Mission 23: the face-up number and the shrinking equipment deck. */
export function ForwichPanel({ game }: RulePanelProps) {
  const state = game.ruleState.forwich as ForwichState | undefined;
  if (!state) return null;
  return (
    <div className="bb-rule-panel">
      <span className="bb-label">Cut together</span>
      <NumberCard value={state.done ? "✓" : state.value} state={state.done ? "done" : "current"} />
      <span className="bb-muted">
        {state.done ? "Equipment unlocked" : `Equipment deck: ${state.deck.length} card${state.deck.length === 1 ? "" : "s"} left`}
      </span>
    </div>
  );
}

/** Mission 29: your own number cards (others are hidden), and the face-down card for this turn. */
export function GuessingGamePanel({ game, room, uid, roomCode }: RulePanelProps) {
  const [error, setError] = useState<string | null>(null);
  const state = game.ruleState.guessingGame as GuessingGameState | undefined;
  if (!state || state.over) return null;
  const who = (player: string) => (player === uid ? "You" : room.players[player]?.name ?? "Player");
  const giver = game.phase === "playing" ? guessGiver(game) : null;
  const mustPlay = awaitingGuessCard(game) && giver === uid;
  const mine = state.hands[uid] ?? [];
  return (
    <div className="bb-rule-panel" aria-label="Number cards">
      <span className="bb-label">🔢 Your cards</span>
      {mine.length === 0 && <span className="bb-muted">None</span>}
      {mine.map((value, index) =>
        mustPlay ? (
          <button
            key={`${value}-${index}`}
            type="button"
            className="bb-number-card bb-number-card--pick"
            title={`Play the ${value} face down`}
            onClick={() => void playGuessNumber(roomCode, uid, value).catch((e: unknown) => setError(e instanceof Error ? e.message : "Couldn't play the card."))}
          >
            {value}
          </button>
        ) : (
          <NumberCard key={`${value}-${index}`} value={value} />
        ),
      )}
      {state.played ? (
        <span className="bb-rule-panel__step">
          Face down from {who(state.played.by)}: <span className="bb-number-card bb-number-card--back" title="Face-down number card" />
        </span>
      ) : (
        game.phase === "playing" &&
        giver && <span className="bb-muted">{mustPlay ? `Play a card face down for ${who(game.turn)}'s turn.` : `${who(giver)} plays a card face down…`}</span>
      )}
      <span className="bb-muted">
        {game.playerOrder
          .filter((player) => player !== uid)
          .map((player) => `${who(player)}: ${(state.hands[player] ?? []).length}`)
          .join(" · ")}
        {` · Deck: ${state.deck.length}`}
      </span>
      {error && <span className="bb-muted">{error}</span>}
    </div>
  );
}

/** Mission 30: the number deck the active player flips when the audio says to. */
export function OpenDeckPanel({ game, uid, roomCode }: RulePanelProps) {
  const [error, setError] = useState<string | null>(null);
  const [confirmingAdvance, setConfirmingAdvance] = useState(false);
  const state = game.ruleState.openDeck as OpenDeckState | undefined;
  if (!state) return null;
  const live = game.phase === "playing" || game.phase === "resolving";
  const latest = state.flipped[state.flipped.length - 1];
  return (
    <div className="bb-rule-panel" aria-label="Number cards">
      <span className="bb-label">🃏 Number card</span>
      {latest === undefined ? <span className="bb-muted">None flipped yet</span> : <NumberCard value={latest} state="current" />}
      {state.flipped.length > 1 && <span className="bb-muted">Before: {state.flipped.slice(0, -1).reverse().slice(0, 6).join(", ")}</span>}
      {live && game.turn === uid && (
        <button className="btn btn--secondary btn--sm" type="button" onClick={() => void flipNextNumber(roomCode, uid).catch((e: unknown) => setError(e instanceof Error ? e.message : "Couldn't flip."))}>
          Flip the next card ({state.deck.length > 0 ? `${state.deck.length} left` : "reshuffles"})
        </button>
      )}
      {live &&
        game.turn === uid &&
        (confirmingAdvance ? (
          <>
            <button
              className="btn btn--danger btn--sm"
              type="button"
              onClick={() => {
                setConfirmingAdvance(false);
                void advanceDetonator(roomCode, uid).catch((e: unknown) => setError(e instanceof Error ? e.message : "Couldn't advance the detonator."));
              }}
            >
              Yes, advance it
            </button>
            <button className="btn btn--ghost btn--sm" type="button" onClick={() => setConfirmingAdvance(false)}>
              Cancel
            </button>
          </>
        ) : (
          <button className="btn btn--danger btn--sm" type="button" onClick={() => setConfirmingAdvance(true)}>
            ⏩ Advance the detonator
          </button>
        ))}
      {error && <span className="bb-muted">{error}</span>}
    </div>
  );
}

/** A constraint card: its letter, with the rule as a tooltip (and spelled out when `full`). */
export function ConstraintBadge({ id, full = false, faceDown = false }: { id: ConstraintId; full?: boolean; faceDown?: boolean }) {
  if (faceDown) return <span className="bb-constraint bb-constraint--down" title="Face down: no longer applies">✕</span>;
  return (
    <span className="bb-rule-panel__step">
      <span className="bb-constraint" title={CONSTRAINTS[id].text}>
        {id}
      </span>
      {full && <span className="bb-muted">{CONSTRAINTS[id].text}</span>}
    </span>
  );
}

/** Mission 31: who follows which constraint, and the setup pick. */
export function ChosenConstraintsPanel({ game, room, uid, roomCode }: RulePanelProps) {
  const [error, setError] = useState<string | null>(null);
  const state = game.ruleState.chosenConstraints as ChosenConstraintsState | undefined;
  if (!state) return null;
  const who = (player: string) => (player === uid ? "You" : room.players[player]?.name ?? "Player");
  const picking = state.queue[0];
  const twoPlayerClash = (id: ConstraintId) => {
    if (game.playerOrder.length !== 2) return false;
    const other = Object.values(state.picks)[0];
    return (other === "A" && id === "B") || (other === "B" && id === "A") || (other === "C" && id === "D") || (other === "D" && id === "C");
  };
  return (
    <div className="bb-rule-panel" aria-label="Constraints">
      <span className="bb-label">Constraints</span>
      {game.playerOrder
        .filter((player) => state.picks[player])
        .map((player) => (
          <span key={player} className="bb-rule-panel__step">
            {who(player)}: <ConstraintBadge id={state.picks[player]} full={player === uid && !state.flipped.includes(player)} faceDown={state.flipped.includes(player)} />
          </span>
        ))}
      {picking === uid && (
        <span className="bb-rule-panel__step">
          Pick yours:
          {state.offer.map((id) => (
            <button
              key={id}
              type="button"
              className="btn btn--sm"
              title={`${CONSTRAINTS[id].text}${twoPlayerClash(id) ? " (Not recommended: with your teammate's card, few wires could be cut.)" : ""}`}
              onClick={() => void chooseConstraint(roomCode, uid, id).catch((e: unknown) => setError(e instanceof Error ? e.message : "Couldn't pick."))}
            >
              {id}: {CONSTRAINTS[id].text}
              {twoPlayerClash(id) ? " ⚠️" : ""}
            </button>
          ))}
        </span>
      )}
      {picking && picking !== uid && <span className="bb-muted">{who(picking)} is picking a constraint…</span>}
      {error && <span className="bb-muted">{error}</span>}
    </div>
  );
}

/** Missions 32 and 37: the face-up constraint everyone follows (32: the captain may swap it). */
export function SharedConstraintPanel({ game, uid, roomCode }: RulePanelProps) {
  const [error, setError] = useState<string | null>(null);
  const state = game.ruleState.sharedConstraint as SharedConstraintState | undefined;
  if (!state) return null;
  const mode = getMission(game.missionId).rules.find((rule) => rule.id === "sharedConstraint")?.params?.mode;
  const canSwap =
    mode === "captain" && uid === game.captain && state.current !== null && !state.swapped && game.phase === "playing" && !game.pendingAction && !game.pendingSwap;
  return (
    <div className="bb-rule-panel" aria-label="Constraint">
      <span className="bb-label">Constraint</span>
      {state.current === null ? <span className="bb-muted">None left: play freely</span> : <ConstraintBadge id={state.current} full />}
      <span className="bb-muted">Deck: {state.deck.length}</span>
      {canSwap && (
        <button className="btn btn--secondary btn--sm" type="button" onClick={() => void swapSharedConstraint(roomCode, uid).catch((e: unknown) => setError(e instanceof Error ? e.message : "Couldn't swap."))}>
          🔀 Swap for the next card
        </button>
      )}
      {error && <span className="bb-muted">{error}</span>}
    </div>
  );
}

/** Mission 34: your secret role and card; on your turn, accuse; after the reveal, everyone's. */
export function WeakestLinkPanel({ game, room, uid, roomCode }: RulePanelProps) {
  const [suspect, setSuspect] = useState("");
  const [card, setCard] = useState<ConstraintId | "">("");
  const [error, setError] = useState<string | null>(null);
  const state = game.ruleState.weakestLink as WeakestLinkState | undefined;
  if (!state) return null;
  const who = (player: string) => (player === uid ? "You" : room.players[player]?.name ?? "Player");
  if (state.revealed) {
    return (
      <div className="bb-rule-panel">
        <span className="bb-label">🔗 Weakest link</span>
        <span className="bb-tag bb-tag--role">{who(state.weakest)}</span>
        <span className="bb-muted">Constraints discarded</span>
      </div>
    );
  }
  const myTurn = game.phase === "playing" && game.turn === uid && !game.pendingAction && !game.pendingSwap;
  return (
    <div className="bb-rule-panel" aria-label="Weakest link">
      <span className="bb-label">🔗 Weakest link</span>
      {state.weakest === uid ? (
        <span className="bb-tag bb-tag--role" title="Keep it secret!">You (secret)</span>
      ) : (
        <span className="bb-muted">Not you</span>
      )}
      <span className="bb-rule-panel__step">
        Your card: <ConstraintBadge id={state.constraints[uid]} full={state.weakest === uid} />
        {state.weakest !== uid && <span className="bb-muted">(doesn't apply to you)</span>}
      </span>
      {myTurn && !state.accused && (
        <span className="bb-rule-panel__step">
          <select className="bb-select" aria-label="Suspect" value={suspect} onChange={(e) => setSuspect(e.target.value)}>
            <option value="">Who?</option>
            {game.playerOrder
              .filter((player) => player !== uid)
              .map((player) => (
                <option key={player} value={player}>
                  {who(player)}
                </option>
              ))}
          </select>
          <select className="bb-select" aria-label="Their constraint" value={card} onChange={(e) => setCard(e.target.value as ConstraintId)}>
            <option value="">Constraint?</option>
            {NUMBER_CONSTRAINTS.map((id) => (
              <option key={id} value={id}>
                {id}: {CONSTRAINTS[id].text}
              </option>
            ))}
          </select>
          <button
            className="btn btn--danger btn--sm"
            type="button"
            disabled={!suspect || !card}
            onClick={() => void accuseWeakest(roomCode, uid, suspect, card as ConstraintId).catch((e: unknown) => setError(e instanceof Error ? e.message : "Couldn't accuse."))}
          >
            Accuse (wrong: dial +1)
          </button>
        </span>
      )}
      {error && <span className="bb-muted">{error}</span>}
    </div>
  );
}

/** Mission 36: the number cards in a line, with the arrow at one end. */
export function PointedSequencePanel({ game, room, uid, roomCode }: RulePanelProps) {
  const [error, setError] = useState<string | null>(null);
  const state = game.ruleState.pointedSequence as PointedSequenceState | undefined;
  if (!state) return null;
  const current = sequenceCurrent(state);
  const choosing = state.choosing === uid;
  const place = (atStart: boolean) => void placeSequenceArrow(roomCode, uid, atStart).catch((e: unknown) => setError(e instanceof Error ? e.message : "Couldn't place it."));
  const arrow = (atStart: boolean) =>
    choosing ? (
      <button
        key={atStart ? "start" : "end"}
        className="btn btn--secondary btn--sm"
        type="button"
        aria-label={atStart ? "Start here: cut left to right" : "Start here: cut right to left"}
        onClick={() => place(atStart)}
      >
        {atStart ? "➡️ Start here" : "Start here ⬅️"}
      </button>
    ) : state.atStart === atStart && state.cards.length > 0 ? (
      <span key={atStart ? "start" : "end"} className="bb-rule-panel__arrow">{atStart ? "➡️" : "⬅️"}</span>
    ) : null;
  return (
    <div className="bb-rule-panel" aria-label="Cutting order">
      <span className="bb-label">Order</span>
      {state.cards.length === 0 ? (
        <span className="bb-muted">Sequence done</span>
      ) : (
        <>
          {arrow(true)}
          {state.cards.map((value) => (
            <NumberCard key={value} value={value} state={value === current ? "current" : "normal"} />
          ))}
          {arrow(false)}
        </>
      )}
      {state.choosing && !choosing && <span className="bb-muted">{room.players[state.choosing]?.name ?? "Player"} places the sequence card…</span>}
      {error && <span className="bb-muted">{error}</span>}
    </div>
  );
}

/** Mission 39: the number to identify, the shrinking deck, then your dealt cards to mark. */
export function NobleWiresPanel({ game, uid, roomCode, hand, requestPick }: RulePanelProps) {
  const [error, setError] = useState<string | null>(null);
  const state = game.ruleState.nobleWires as NobleWiresState | undefined;
  if (!state) return null;
  const mine = state.dealt[uid] ?? [];
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : "Couldn't place the token.");
  return (
    <div className="bb-rule-panel">
      <span className="bb-label">Number card</span>
      <NumberCard value={state.done ? "✓" : state.value} state={state.done ? "done" : "current"} />
      {!state.done && state.discarded != null && <span className="bb-muted">New card: the {state.discarded} was discarded at the end of the round</span>}
      {!state.done && (
        <span className="bb-muted">
          Number deck: {state.deck.length} card{state.deck.length === 1 ? "" : "s"} left
        </span>
      )}
      {mine.map((value, index) => {
        const targets = hand ? nobleTargets(game, uid, hand, value) : [];
        return targets.length > 0 && requestPick ? (
          <button
            key={`${value}-${index}`}
            className="btn btn--sm"
            type="button"
            onClick={() => requestPick(1, `Mark it as a ${value}`, (picks) => placeDealtNumberToken(roomCode, uid, value, picks[0].slot), { ownOnly: true })}
          >
            Mark one of your {value}s
          </button>
        ) : (
          <button key={`${value}-${index}`} className="btn btn--ghost btn--sm" type="button" onClick={() => void placeDealtNumberToken(roomCode, uid, value, null).catch(fail)}>
            No {value}: discard the card
          </button>
        );
      })}
      {error && <span className="bb-muted">{error}</span>}
    </div>
  );
}

/** Missions 23 and 39's special action, with the other cut actions: point at the four wires of the number. */
export function IdentifyAction({ game, uid, roomCode, requestPick }: RulePanelProps) {
  const value = ruleIdentifyValue(game);
  const myTurn = game.phase === "playing" && game.turn === uid && !game.pendingAction && !game.pendingSwap;
  if (value === null || !myTurn || !requestPick) return null;
  return (
    <button className="btn btn--secondary btn--sm" type="button" onClick={() => requestPick(4, `Cut the four ${value}s`, (picks) => declareIdentify(roomCode, uid, picks))}>
      🔎 Identify all four {value}s
    </button>
  );
}

/** Mission 41's action: point at a teammate's wire you think is a tripwire. */
export function TripwireAction({ game, uid, roomCode, requestPick }: RulePanelProps) {
  const myTurn = game.phase === "playing" && game.turn === uid && !game.pendingAction && !game.pendingSwap;
  const left = game.wireTotals.yellow - game.cutCounts.yellow;
  if (!myTurn || left <= 0 || !requestPick) return null;
  return (
    <button
      className="btn btn--secondary btn--sm"
      type="button"
      onClick={() => requestPick(1, "Is it a tripwire?", (picks) => declareTripwire(roomCode, uid, picks[0].uid, picks[0].slot))}
    >
      🪤 Point at a tripwire
    </button>
  );
}

/** Mission 38: the captain's Solo Cut that includes their flipped wire (a miss explodes), behind one button. */
export function FlippedSoloAction({ game, uid, roomCode, hand }: RulePanelProps) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const myTurn = game.phase === "playing" && game.turn === uid && !game.pendingAction && !game.pendingSwap;
  const flipped = flippedIndex(game, uid);
  if (!myTurn || flipped === -1 || !hand || ruleCanSolo(game)) return null;
  const wires = hand.flat();
  const values: BBDeclared[] = [...Array.from({ length: 12 }, (_, i) => i + 1), "yellow"];
  // Values where your visible wires plus the flipped one would be every remaining wire of that value.
  const options = values.filter((value) => {
    if (ruleCanCut(game, value)) return false;
    const visible = wires.filter((wire, index) => index !== flipped && !wire.cut && wireMatches(wire, value)).length;
    const remaining = value === "yellow" ? game.wireTotals.yellow - game.cutCounts.yellow : (game.wireTotals.blue[value] ?? 0) - (game.cutCounts.blue[value] ?? 0);
    return visible > 0 && visible + 1 === remaining;
  });
  if (options.length === 0) return null;
  if (!open) {
    return (
      <button className="btn btn--secondary btn--sm" type="button" onClick={() => setOpen(true)}>
        ✂️ Solo Cut with my flipped wire…
      </button>
    );
  }
  return (
    <>
      <span className="bb-muted">Your flipped wire is one of these (a miss explodes):</span>
      {options.map((value) => (
        <button
          key={String(value)}
          className="btn btn--danger btn--sm"
          type="button"
          onClick={() => void soloCut(roomCode, uid, value, true).catch((e: unknown) => setError(e instanceof Error ? e.message : "Couldn't cut."))}
        >
          {describeDeclared(value)}
        </button>
      ))}
      <button className="btn btn--ghost btn--sm" type="button" onClick={() => setOpen(false)}>
        Cancel
      </button>
      {error && <span className="bb-muted">{error}</span>}
    </>
  );
}
