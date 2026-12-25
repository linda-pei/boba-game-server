import type { BBGame, BBHandWire } from "../../../types";
import { isXSlot, publicStandsFor, unwrapPublic, wrapPublic } from "../engine";
import type { MissionRule } from "./types";

/**
 * Mission 20: the last wire dealt to each stand isn't sorted in: it sits at the right end with an X
 * token (online, a random wire from that stand). Equipment ignores X wires: detectors (the Double
 * Detector too), X or Y Ray, Labels and the Post-it can't point at them, the Super Detector skips
 * them and the General Radar doesn't count them. A plain Dual Cut or a Solo Cut can still cut them.
 * Walkie-Talkies (#2) is excluded from the mission.
 *
 * Mission 35 (`color: "blue"`, `lockedUntilYellow`): the X wire is always blue, and nobody can cut
 * an X wire until all the yellow wires are cut.
 */
type Params = { color?: "blue"; lockedUntilYellow?: boolean };

const locked = (game: BBGame, params: Params) => Boolean(params.lockedUntilYellow) && game.cutCounts.yellow < game.wireTotals.yellow;
const LOCKED = "X wires can't be cut until all the yellow wires are cut.";

export const xWire: MissionRule<Params, Record<string, never>> = {
  id: "xWire",
  describe: (params) =>
    params.lockedUntilYellow
      ? "Each stand has an X wire: a blue wire dealt before the others, not sorted, at the far right of the stand, with the X token in front. X wires are cut normally with a Dual or Solo Cut, but only after all the yellow wires are cut. Equipment can't be used on X wires: they ignore all equipment, including the Double Detector, the Super Detector and the General Radar."
      : "The last wire dealt to each stand is its X wire: not sorted, at the far right of the stand, with the X token in front. Equipment can't be used on X wires: they ignore all equipment, including the Double Detector, the Super Detector and the General Radar.",
  canPointAt: (target, slot, { game, params }) => (locked(game, params) && isXSlot(unwrapPublic(game.stands)[target] ?? [], slot) ? LOCKED : null),
  isLockedSlot: (owner, slot, { game, params }) => locked(game, params) && isXSlot(unwrapPublic(game.stands)[owner] ?? [], slot),
  setup: (built, { params, random }) => {
    const hands: Record<string, BBHandWire[][]> = Object.fromEntries(
      Object.entries(built.hands).map(([uid, stands]) => [
        uid,
        stands.map((wires) => {
          // Mission 35 picks a blue wire; otherwise any wire.
          const candidates = wires.flatMap((wire, i) => (!params.color || wire.color === params.color ? [i] : []));
          if (candidates.length === 0) return wires;
          const index = candidates[Math.floor(random() * candidates.length)];
          return [...wires.slice(0, index), ...wires.slice(index + 1), wires[index]];
        }),
      ]),
    );
    const stands = wrapPublic(
      Object.fromEntries(
        built.game.playerOrder.map((uid) => [uid, publicStandsFor(hands[uid]).map((slots) => slots.map((slot, i) => (i === slots.length - 1 ? { ...slot, mark: "x" as const } : slot)))]),
      ),
    );
    return { built: { hands, game: { ...built.game, stands } }, state: {} };
  },
};
