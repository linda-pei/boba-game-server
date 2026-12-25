import type { MissionRule } from "./types";

/**
 * Mission 22, setup: instead of an info token on a wire, each player puts up to 2 tokens face up
 * beside their stand, each a value they don't hold (yellow allowed), from what's left in the box.
 * Fewer if fewer values are missing. The token draft after 2 yellow cuts is `tokenDraft`.
 */
export const negativeTokens: MissionRule<Record<string, never>, undefined> = {
  id: "negativeTokens",
  describe: () =>
    "Setup: instead of an info token, put 2 tokens beside your stand showing values you don't have (yellow is allowed). With fewer than 2 values missing, place fewer.",
  setupInfoPolicy: () => ({ count: 2, fake: false, beside: true }),
};
