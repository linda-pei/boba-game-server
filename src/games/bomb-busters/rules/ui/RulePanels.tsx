import { useEffect, useRef, useState } from "react";
import type { BBDeclared } from "../../../../types";
import { canRevealRed, describeDeclared, tokensLeft } from "../../engine";
import { getMission } from "../../missions";
import {
  checkTimeUp,
  chooseBatCutter,
  claimTurn,
  declareIdentify,
  declareRedAlert,
  flipNextNumber,
  flipPickedNumber,
  placeDraftedToken,
  playGuessNumber,
  reportSpokenNumber,
  revealBatNumber,
  skipPickTurn,
  takeDraftedToken,
} from "../../useBombBustersGame";
import type { AudioTimerState } from "../audioTimer";
import type { BatRadarState } from "../batRadar";
import type { DeadlyValueState } from "../deadlyValue";
import type { ForwichState } from "../forwich";
import { awaitingGuessCard, guessGiver, type GuessingGameState } from "../guessingGame";
import { deadlyCheck, ruleCanClaimTurn } from "../index";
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

export function AudioTimerPanel({ game, roomCode }: RulePanelProps) {
  const state = game.ruleState.audioTimer as AudioTimerState | undefined;
  const audioRef = useRef<HTMLAudioElement>(null);
  const url = String(getMission(game.missionId).rules.find((rule) => rule.id === "audioTimer")?.params?.url ?? "");
  if (!state) return null;
  const live = game.phase === "playing" || game.phase === "resolving";
  const play = () => {
    const audio = audioRef.current;
    if (!audio || state.startedAt === null) return;
    // Join the track where the team is, so late joiners stay in sync.
    audio.currentTime = Math.max(0, (Date.now() - state.startedAt) / 1000);
    void audio.play();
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
      {state.startedAt === null ? (
        <span className="bb-muted">Starts after setup</span>
      ) : (
        live && (
          <button className="btn btn--sm" type="button" onClick={play}>
            ▶ Play / rejoin audio
          </button>
        )
      )}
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

/** Mission 23's special action, with the other cut actions: point at the four wires of the number. */
export function ForwichAction({ game, uid, roomCode, requestPick }: RulePanelProps) {
  const state = game.ruleState.forwich as ForwichState | undefined;
  const myTurn = game.phase === "playing" && game.turn === uid && !game.pendingAction && !game.pendingSwap;
  if (!state || state.done || !myTurn || !requestPick) return null;
  return (
    <button
      className="btn btn--secondary btn--sm"
      type="button"
      onClick={() => requestPick(4, `Cut the four ${state.value}s`, (picks) => declareIdentify(roomCode, uid, picks))}
    >
      🔎 Identify all four {state.value}s
    </button>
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

/** Mission 30: the number deck anyone flips when the audio says to. */
export function OpenDeckPanel({ game, uid, roomCode }: RulePanelProps) {
  const [error, setError] = useState<string | null>(null);
  const state = game.ruleState.openDeck as OpenDeckState | undefined;
  if (!state) return null;
  const live = game.phase === "playing" || game.phase === "resolving";
  const latest = state.flipped[state.flipped.length - 1];
  return (
    <div className="bb-rule-panel" aria-label="Number cards">
      <span className="bb-label">🃏 Number card</span>
      {latest === undefined ? <span className="bb-muted">None flipped yet</span> : <NumberCard value={latest} state="current" />}
      {state.flipped.length > 1 && <span className="bb-muted">Before: {state.flipped.slice(0, -1).reverse().slice(0, 6).join(", ")}</span>}
      {live && (
        <button className="btn btn--secondary btn--sm" type="button" onClick={() => void flipNextNumber(roomCode, uid).catch((e: unknown) => setError(e instanceof Error ? e.message : "Couldn't flip."))}>
          Flip the next card ({state.deck.length > 0 ? `${state.deck.length} left` : "reshuffles"})
        </button>
      )}
      {error && <span className="bb-muted">{error}</span>}
    </div>
  );
}
