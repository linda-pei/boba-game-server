import type { MissionRule } from "./types";

/**
 * Mission 28: Captain Careless (the captain) has no Double Detector, can't use equipment, and their
 * failed Dual Cut explodes the bomb. Teammates' equipment still includes them (Walkie-Talkies, General
 * Radar).
 */
export const careless: MissionRule<Record<string, never>, Record<string, never>> = {
  id: "careless",
  describe: () =>
    "The captain is Captain Careless: they have no character card, so no Double Detector, and can't use any equipment cards. If they fail a Dual Cut, the bomb explodes immediately. They still answer the General Radar and can be swapped with by Walkie-Talkies.",
  setup: (built) => {
    const { game } = built;
    const characters = { ...game.characters, [game.captain]: { used: false, removed: true } };
    return { built: { ...built, game: { ...game, characters } }, state: {} };
  },
  onWrongGuess: ({ game, by }) => (by === game.captain ? "Captain Careless's cut failed." : undefined),
  canUseEquipment: (uid, _cardId, { game }) => (uid === game.captain ? "Captain Careless can't use equipment." : null),
};
