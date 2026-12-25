import { rotateToRandomCaptain, type SecretRoleState } from "./secretRole";
import type { MissionRule } from "./types";

/**
 * Mission 17: Red Herring (random Captain-card holder) places 2 fake setup info tokens and every info
 * token on their stand is false: a failed Dual Cut on them places a token showing the named (wrong)
 * value. Red Herring can't use equipment, but still takes part in Walkie-Talkies and General Radar.
 */
export const redHerring: MissionRule<Record<string, never>, SecretRoleState> = {
  id: "redHerring",
  describe: () =>
    "The player dealt the Captain card is Red Herring. All of Red Herring's info tokens are fake: at setup they place 2 that don't match their wires (never on a red wire), and when a Dual Cut on their stand fails, the token shows the value that was named. Red Herring can't use equipment cards, but still takes part in Walkie-Talkies (2) and the General Radar (8).",
  choosePlayerOrder: (order, { random }) => rotateToRandomCaptain(order, random),
  setup: (built) => ({ built, state: { uid: built.game.captain } }),
  setupInfoPolicy: (uid, { state }) => (uid === state.uid ? { count: 2, fake: true } : undefined),
  wrongGuessToken: (_wire, declared, { state, target }) =>
    target !== state.uid ? undefined : declared === "yellow" ? { color: "yellow" } : { color: "blue", value: declared },
  canUseEquipment: (uid, _cardId, { state }) => (uid === state.uid ? "Red Herring can't use equipment." : null),
};
