import type { ComponentType } from "react";
import type { BBGame, BBHandWire, Room } from "../../../../types";
import {
  AudioTimerPanel,
  BatRadarPanel,
  ChosenConstraintsPanel,
  FlippedSoloAction,
  ForwichPanel,
  IdentifyAction,
  NobleWiresPanel,
  PointedSequencePanel,
  SharedConstraintPanel,
  TripwireAction,
  WeakestLinkPanel,
  GuessingGamePanel,
  NoNumbersPanel,
  OpenDeckPanel,
  PickNumberPanel,
  TokenDraftPanel,
  RedAlertAction,
  RedAlertPanel,
  DeadlyValuePanel,
  FreeTurnsPanel,
  RedHerringPanel,
  RedTapePanel,
  RookiePanel,
  RussianToolboxPanel,
  SequencePanel,
  TimerPanel,
} from "./RulePanels";

export interface RulePanelProps {
  roomCode: string;
  game: BBGame;
  room: Room;
  uid: string;
  /** The viewer's own stands, for panels that check their wires (e.g. which number cards they can cut). */
  hand?: BBHandWire[][];
  /**
   * Ask the player to pick `count` uncut wires on any stand (`ownOnly`: their own). Once they have, a
   * `label` button confirms and calls `onDone` with the picks (its errors show on the board).
   */
  requestPick?: (
    count: number,
    label: string,
    onDone: (picks: { uid: string; slot: number }[]) => Promise<void>,
    options?: { ownOnly?: boolean },
  ) => void;
}

/** Board widgets for rules that show something (sequence cards, timer, number card, roles…). */
export const RULE_PANELS: Record<string, ComponentType<RulePanelProps>> = {
  sequence: SequencePanel,
  deadlyValue: DeadlyValuePanel,
  redTape: RedTapePanel,
  russianToolbox: RussianToolboxPanel,
  rookie: RookiePanel,
  redHerring: RedHerringPanel,
  timer: TimerPanel,
  freeTurns: FreeTurnsPanel,
  audioTimer: AudioTimerPanel,
  redAlert: RedAlertPanel,
  batRadar: BatRadarPanel,
  tokenDraft: TokenDraftPanel,
  forwich: ForwichPanel,
  noNumbers: NoNumbersPanel,
  pickNumber: PickNumberPanel,
  guessingGame: GuessingGamePanel,
  openDeck: OpenDeckPanel,
  chosenConstraints: ChosenConstraintsPanel,
  sharedConstraint: SharedConstraintPanel,
  weakestLink: WeakestLinkPanel,
  pointedSequence: PointedSequencePanel,
  nobleWires: NobleWiresPanel,
};

/** Rule-specific actions shown with Solo Cut / Reveal under Dual Cut on your turn. */
export const RULE_ACTIONS: Record<string, ComponentType<RulePanelProps>> = {
  redAlert: RedAlertAction,
  forwich: IdentifyAction,
  nobleWires: IdentifyAction,
  tripwires: TripwireAction,
  flippedWire: FlippedSoloAction,
};
