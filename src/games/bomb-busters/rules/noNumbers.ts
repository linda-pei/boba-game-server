import type { MissionRule } from "./types";

/**
 * Mission 25: nobody may say a number out loud (spell it, gesture, make noises…). Saying one advances
 * the detonator 1 space: anyone presses "Someone said a number" (see the rule panel).
 */
export const noNumbers: MissionRule<Record<string, never>, undefined> = {
  id: "noNumbers",
  describe: () =>
    "Never say a number out loud. Get it across some other way: spell it, make noises, hold up fingers… If someone says a number, the detonator advances 1 space.",
};
