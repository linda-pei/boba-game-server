import type { MissionRule } from "./types";

/**
 * Mission 21: every info token shows only whether its blue wire is even or odd: during setup, after a
 * failed Dual Cut and with the Post-it (#4). A yellow wire still gets the yellow token.
 */
export const parityTokens: MissionRule<Record<string, never>, undefined> = {
  id: "parityTokens",
  describe: () => "Info tokens show only even or odd, never the number (setup, failed cuts and the Post-it).",
  infoToken: (wire) => (wire.color === "blue" ? { parity: wire.sortKey % 2 === 0 ? "even" : "odd" } : undefined),
};
