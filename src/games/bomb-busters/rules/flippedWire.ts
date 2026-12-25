import type { BBGame, BBHandWire, BBPublicSlot } from "../../../types";
import { advanceDial, flatWires, unwrapPublic, wrapPublic } from "../engine";
import type { MissionRule } from "./types";

/**
 * Mission 38: one of the captain's wires (random, of any color) is flipped around and sits at the far
 * right of their last stand: teammates see its value, the captain doesn't. Only the captain can cut
 * it, with a plain Dual Cut on a teammate or a Solo Cut, using no equipment and no Double Detector;
 * any miss explodes the bomb (see `declareDualCut` / `soloCut`). If it's red, the captain reveals it
 * with their other reds (FAQ). A teammate whose only possible cut would need the flipped wire skips,
 * and the dial advances 1. Its value is public data the captain's UI hides (honor system).
 */
export const isFlippedSlot = (stands: BBPublicSlot[][], flatIndex: number) => flatWires(stands)[flatIndex]?.mark === "flipped";

/** The captain's uncut flipped wire's flat index, or -1. */
export function flippedIndex(game: BBGame, uid: string): number {
  return flatWires(unwrapPublic(game.stands)[uid] ?? []).findIndex((slot) => slot.mark === "flipped" && !slot.cut);
}

export const flippedWire: MissionRule<Record<string, never>, Record<string, never>> = {
  id: "flippedWire",
  describe: () =>
    "The captain's flipped wire faces the team, so the captain can't see it. Only the captain can cut it, with a regular cut and no equipment or Double Detector; if that cut fails, the bomb explodes. If your only possible cut would be the captain's flipped wire, skip your turn and the detonator advances 1 space. If the flipped wire is red, the captain reveals it once all their other wires are red (FAQ).",
  setup: (built, { random }) => {
    const { captain } = built.game;
    const stands = built.hands[captain];
    const last = stands.length - 1;
    const index = Math.floor(random() * stands[last].length);
    const wire = stands[last][index];
    const hand: BBHandWire[][] = stands.map((wires, i) => (i === last ? [...wires.slice(0, index), ...wires.slice(index + 1), wire] : wires));
    const publicStands = unwrapPublic(built.game.stands);
    publicStands[captain] = hand.map((wires, i) =>
      wires.map((_, position) => (i === last && position === wires.length - 1 ? { cut: false, mark: "flipped" as const, facing: { color: wire.color, sortKey: wire.sortKey } } : { cut: false })),
    );
    return { built: { hands: { ...built.hands, [captain]: hand }, game: { ...built.game, stands: wrapPublic(publicStands) } }, state: {} };
  },
  canPointAt: (target, slot, { game }) =>
    isFlippedSlot(unwrapPublic(game.stands)[target] ?? [], slot) ? "Only the captain can cut their flipped wire." : null,
  // Normal cuts never use it: the captain cuts it only by claiming its value (a flipped cut).
  isLockedSlot: (owner, slot, { game }) => isFlippedSlot(unwrapPublic(game.stands)[owner] ?? [], slot),
  cantPlay: {
    label: "My only cut would be the captain's flipped wire: skip",
    allowed: (uid, _hand, { game, noLegalMove }) => noLegalMove && uid !== game.captain,
    apply: (uid, { game, state }) => ({
      game: advanceDial(game),
      state,
      endTurn: true,
      log: `⏭️ @${uid}@ could only cut the captain's flipped wire, so they skip, and the detonator advances.`,
    }),
  },
};
