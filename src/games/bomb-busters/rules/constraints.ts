import type { BBDeclared, BBPublicSlot } from "../../../types";

/**
 * The 12 constraint cards (missions 31, 32, 34, 37). A rule says who follows which card (the
 * `constraintFor` hook); the framework folds the card into the usual checks. Number cards (A–F)
 * only limit blue values: yellow can always be cut. Constraints never apply to Reveal.
 */
export type ConstraintId = "A" | "B" | "C" | "D" | "E" | "F" | "G" | "H" | "I" | "J" | "K" | "L";

export interface ConstraintCard {
  id: ConstraintId;
  text: string;
  /** A–F: whether a value may be named / cut. */
  allows?: (value: number) => boolean;
  /** H, I, J: whether this wire on a teammate's stand may be pointed at. */
  pointable?: (stand: BBPublicSlot[], position: number) => boolean;
  /** G: no equipment and no Double Detector. */
  noEquipment?: boolean;
  /** H: equipment cards this constraint forbids (the Post-it). */
  blockedEquipment?: number[];
  /** H: a failed cut places no info token. */
  noFailToken?: boolean;
  /** K: no Solo Cut. */
  noSolo?: boolean;
  /** L: how far a failed cut moves the dial. */
  failDial?: number;
}

const uncutPositions = (stand: BBPublicSlot[]) => stand.flatMap((slot, index) => (slot.cut ? [] : [index]));

export const CONSTRAINTS: Record<ConstraintId, ConstraintCard> = {
  A: { id: "A", text: "Cut only even values.", allows: (v) => v % 2 === 0 },
  B: { id: "B", text: "Cut only odd values.", allows: (v) => v % 2 === 1 },
  C: { id: "C", text: "Cut only values 1–6.", allows: (v) => v <= 6 },
  D: { id: "D", text: "Cut only values 7–12.", allows: (v) => v >= 7 },
  E: { id: "E", text: "Cut only values 4–9.", allows: (v) => v >= 4 && v <= 9 },
  F: { id: "F", text: "You can't cut values 4–9.", allows: (v) => v < 4 || v > 9 },
  G: { id: "G", text: "You can't use equipment or your Double Detector.", noEquipment: true },
  H: {
    id: "H",
    text: "If a cut fails, no info token is placed and the value isn't revealed. You can't cut a wire that has an info token. The Post-it (4) can't be used.",
    pointable: (stand, position) => !stand[position]?.info,
    blockedEquipment: [4],
    noFailToken: true,
  },
  I: { id: "I", text: "You can't cut the far-right wire of a teammate's stand.", pointable: (stand, position) => uncutPositions(stand).at(-1) !== position },
  J: { id: "J", text: "You can't cut the far-left wire of a teammate's stand.", pointable: (stand, position) => uncutPositions(stand)[0] !== position },
  K: { id: "K", text: "You can't do a Solo Cut.", noSolo: true },
  L: { id: "L", text: "A failed cut advances the detonator 2 spaces.", failDial: 2 },
};

export const ALL_CONSTRAINTS = Object.keys(CONSTRAINTS) as ConstraintId[];
export const NUMBER_CONSTRAINTS: ConstraintId[] = ["A", "B", "C", "D", "E"];

/** Whether a card allows naming this value (yellow is always allowed). */
export function constraintAllows(card: ConstraintCard, value: BBDeclared): boolean {
  return value === "yellow" || !card.allows || card.allows(value);
}

export const describeConstraint = (card: ConstraintCard) => `Constraint ${card.id}: ${card.text}`;
