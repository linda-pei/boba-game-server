import type { MissionRule } from "./types";

/**
 * Missions 39 and 41 (and 13's tokens): instead of choosing, each player draws a setup info token at
 * random and points it at a wire of that value, or places it face up beside their stand if they have
 * none. Yellow tokens are drawn again, so only numbers come out.
 */
export interface RandomSetupTokenState {
  /** Each player's drawn token value. */
  tokens: Record<string, number>;
}

/** Info token pool: 2 blue tokens of each value 1–12 (yellow ones are redrawn, so never drawn). */
export function drawTokenValues(count: number, random: () => number): number[] {
  const pool = Array.from({ length: 12 }, (_, i) => [i + 1, i + 1]).flat();
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, count);
}

export const randomSetupToken: MissionRule<Record<string, never>, RandomSetupTokenState> = {
  id: "randomSetupToken",
  setup: (built, { random }) => {
    const order = built.game.playerOrder;
    const values = drawTokenValues(order.length, random);
    return { built, state: { tokens: Object.fromEntries(order.map((uid, index) => [uid, values[index]])) } };
  },
  setupInfoPolicy: (uid, { state }) => ({ count: 1, fake: false, value: state.tokens[uid] }),
};
