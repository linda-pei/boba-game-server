import type { MissionRule } from "./types";

/**
 * Mission 24: every info token is ×1, ×2 or ×3: how many wires of that wire's value are on its stand,
 * cut ones included. There's no ×4, so a value with all 4 wires on one stand never gets a token, and
 * tokens never go in front of red wires. The Post-it (#4) may mark a cut wire, and Walkie-Talkies
 * discard a swapped wire's token.
 */
export const countTokens: MissionRule<Record<string, never>, undefined> = {
  id: "countTokens",
  describe: () => "Info tokens show ×1, ×2 or ×3: how many of that value are on the stand, cut wires included. The Post-it may mark a cut wire.",
  infoToken: (wire, { stand }) => {
    if (wire.color === "red") return null;
    const count = stand.filter((other) => other.color === wire.color && (wire.color !== "blue" || other.sortKey === wire.sortKey)).length;
    return count > 3 ? null : { count };
  },
  postItOnCutWires: true,
  // FAQ: a token's count belongs to its stand, so a swapped wire's token is discarded.
  swapDiscardsTokens: true,
};
