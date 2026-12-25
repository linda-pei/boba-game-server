import { rotateToRandomCaptain, type SecretRoleState } from "./secretRole";
import type { MissionRule } from "./types";

/** Mission 14: the Rookie (random Captain-card holder) explodes the bomb on any failed Dual Cut and can't use the Stabilizer. */
export const rookie: MissionRule<Record<string, never>, SecretRoleState> = {
  id: "rookie",
  describe: () =>
    "The player dealt the Captain card is the Rookie. If the Rookie fails a Dual Cut, the bomb explodes immediately, and the Rookie can't use the Stabilizer (9). If possible, leave the easy cuts to them!",
  choosePlayerOrder: (order, { random }) => rotateToRandomCaptain(order, random),
  setup: (built) => ({ built, state: { uid: built.game.captain } }),
  onWrongGuess: ({ state, by }) => (by === state.uid ? "The Rookie's cut failed." : undefined),
  canUseEquipment: (uid, cardId, { state }) => (uid === state.uid && cardId === 9 ? "The Rookie can't use the Stabilizer." : null),
};
