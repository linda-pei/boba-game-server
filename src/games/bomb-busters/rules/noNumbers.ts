import type { MissionRule } from "./types";

/**
 * Mission 25: nobody may say a number out loud (spell it, gesture, make noises…). Saying one advances
 * the detonator 1 space: anyone presses "Someone said a number" (see the rule panel).
 */
export const noNumbers: MissionRule<Record<string, never>, undefined> = {
  id: "noNumbers",
  describe: () => "Never say a number out loud: spell it, hold up fingers, make noises. Each slip advances the detonator 1 space.",
};
