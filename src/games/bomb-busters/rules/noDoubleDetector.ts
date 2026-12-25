import type { MissionRule } from "./types";

/** Mission 27: the character cards are flipped over, so nobody has a Double Detector. */
export const noDoubleDetector: MissionRule<Record<string, never>, Record<string, never>> = {
  id: "noDoubleDetector",
  describe: () => "The character cards are turned face down: there are no Double Detectors this mission.",
  setup: (built) => {
    const characters = Object.fromEntries(built.game.playerOrder.map((uid) => [uid, { used: false, removed: true }]));
    return { built: { ...built, game: { ...built.game, characters } }, state: {} };
  },
};
