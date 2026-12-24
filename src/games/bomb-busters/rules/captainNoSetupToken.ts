import type { MissionRule } from "./types";

type Params = { twoPlayerOnly: boolean };

/** Missions 27 and 29 (2 players): the captain places no setup info token. */
export const captainNoSetupToken: MissionRule<Params, Record<string, never>> = {
  id: "captainNoSetupToken",
  setup: (built, { params }) => {
    const { game } = built;
    if (params.twoPlayerOnly && game.playerOrder.length !== 2) return { built, state: {} };
    return { built: { ...built, game: { ...game, setupDone: [...game.setupDone, game.captain] } }, state: {} };
  },
};
