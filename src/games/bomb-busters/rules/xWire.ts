import type { BBHandWire } from "../../../types";
import { publicStandsFor, wrapPublic } from "../engine";
import type { MissionRule } from "./types";

/**
 * Mission 20: the last wire dealt to each stand isn't sorted in: it sits at the right end with an X
 * token (online, a random wire from that stand). Equipment ignores X wires: detectors (the Double
 * Detector too), X or Y Ray, Labels and the Post-it can't point at them, the Super Detector skips
 * them and the General Radar doesn't count them. A plain Dual Cut or a Solo Cut can still cut them.
 * Walkie-Talkies (#2) is excluded from the mission.
 */
export const xWire: MissionRule<Record<string, never>, Record<string, never>> = {
  id: "xWire",
  describe: () => "Each stand's X wire sits unsorted at the right end. Equipment ignores X wires, the Double Detector included.",
  setup: (built, { random }) => {
    const hands: Record<string, BBHandWire[][]> = Object.fromEntries(
      Object.entries(built.hands).map(([uid, stands]) => [
        uid,
        stands.map((wires) => {
          if (wires.length === 0) return wires;
          const index = Math.floor(random() * wires.length);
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
