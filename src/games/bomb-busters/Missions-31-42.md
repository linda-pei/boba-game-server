# Bomb Busters — Missions 31–42 Plan

Missions 31–42 keep the rule-module architecture from [`Missions-9-19.md`](Missions-9-19.md) and [`Missions-20-30.md`](Missions-20-30.md): one module per special rule, plugged in through named hooks, with no `missionId` checks in the engine, actions or UI.

Source notes: [`notes/bomb-busters/missions-31-42.txt`](../../../notes/bomb-busters/missions-31-42.txt), a voice transcription of the mission cards. Several cards are garbled there; see Decisions. The publisher's FAQ is transcribed in [`notes/bomb-busters/faq-2025-07-11.md`](../../../notes/bomb-busters/faq-2025-07-11.md); its rulings are folded in below.

## New components

- **Constraint cards A–L (31, 32, 34, 37).** Each one limits what a player may do:

| Card | Effect |
| --- | --- |
| A | Cut only even values (yellow is always allowed under A–F) |
| B | Cut only odd values |
| C | Cut only values 1–6 |
| D | Cut only values 7–12 |
| E | Cut only values 4–9 |
| F | You can't cut values 4–9 |
| G | No equipment cards and no Double Detector |
| H | You can't cut a wire that has an info token, a failed cut places no token, and no Post-it (#4) |
| I | You can't cut the far-right wire of a teammate's stand |
| J | You can't cut the far-left wire of a teammate's stand |
| K | No Solo Cut |
| L | A failed cut advances the detonator 2 spaces instead of 1 |

- **Tripwires (41):** yellow wires dealt one per player that are found by a special action, not cut normally.
- **Flipped wire (38):** one captain wire facing the wrong way, so teammates see its value and the captain doesn't.

## Missions 31–42

| # | Name | Red | Yellow | 2 players | Special rule (module) |
| --- | --- | --- | --- | --- | --- |
| 31 | With One Hand Tied Behind My Back | 2 out of 3 | 0 | Same; the UI steers away from taking A+B or C+D | `chosenConstraints`: during setup, starting with the captain, each player takes one of A–E and must follow it. A player who can't follow it at the start of their turn flips it face down for the rest of the mission. |
| 32 | Pranks Aplenty | 2 | 0 | 3 red | `sharedConstraint` (mode "captain"): one face-up card from the shuffled A–L deck applies to everyone. At the start of each turn the captain may swap it for the next card. A player who can't follow it skips their turn with no dial change. Reveal is unaffected. |
| 33 | What Happens in Vegas? | 2 out of 3 | 0 | 3 red | `parityTokens` (from 21) |
| 34 | The Weakest Link | 1 | 0 | Not playable with 2 | `weakestLink`: character cards are dealt secretly, with the Captain card in the mix, and one constraint from A–E goes face down to each player. Whoever holds the Captain card is the weakest link, and only their constraint applies. Details below. |
| 35 | No Link, Single Wire | 2 out of 3 | 4 | 3 red, 4 yellow | `xWire` (blue-only, locked): each stand gets one blue X wire at the right end. X wires can only be cut once all 4 yellows are cut, and equipment ignores them. #2 excluded. |
| 36 | Panic Under the Palm Trees | 1 out of 3 | 2 | 2 out of 3 red, 4 yellow | `pointedSequence`: 5 number cards in a line, with an arrow at one end that the captain places. Values on the cards must be cut in arrow order. Once 2 wires of the card next to the arrow are cut, that card leaves and the cutter places the arrow at either end again. Other values can be cut any time. |
| 37 | Joker's Gone Wild | 2 | 0 | 3 red | `sharedConstraint` (mode "progress"): the face-up card changes each time a value's 4 wires are cut. A player who can't follow it skips their turn. If nobody can play for a whole round, the dial advances 1 and the card changes. Once the deck is empty, no constraint applies. Reveal is unaffected. |
| 38 | Knit a Wire, Purl a Wire | 2 | 0 | 3 red | `flippedWire`: one random captain wire sits at the far right, face out. Only the captain can cut it, with a plain Dual Cut on a teammate (their own matching wire being the flipped one) or a Solo Cut, using no equipment and no Double Detector. A miss explodes the bomb. |
| 39 | The Four Noble Wires | 2 out of 3 | 4 | 3 red, 4 yellow | `randomSetupToken` + `forwich` variant: setup tokens are drawn at random, as in 13. One face-up number's 4 wires must be identified together. An 8-card number deck loses a card each round, and when the identify succeeds its remaining cards are dealt out: one info token per card. No equipment. |
| 40 | Hard to Die (A Christmas Tale) | 3 | 0 | Captain places no setup token | `countTokens` (from 24) + `captainNoSetupToken` (2 players only) |
| 41 | Latin Bombshell | 1 out of 3 | 1 per player (max 4) as tripwires | 2 out of 3 red, 2 yellow | `tripwires` + `randomSetupToken`: details below. The False Bottom is excluded. |
| 42 | Time to Run Away and Join the Circus | 1 out of 3 | 4 | — | `audioTimer` with mission 42's track: audio only |

From mission 31 on, missions use all 48 blue wires, one equipment card per player, and the False Bottom in the pool, unless noted.

## Reuse from 9–30

| Existing piece | Reused by |
| --- | --- |
| `parityTokens`, `countTokens`, `captainNoSetupToken` | 33, 40 |
| `xWire` | 35, with params: blue only, locked until the yellows are cut |
| `forwich`: identify-all-four group cut + per-round deck discard | 39, generalized to a number deck and no equipment |
| `sequence` (9, 16) | 36's ordering check |
| `redAlert`'s random setup tokens | 39, 41: split out into `randomSetupToken` |
| `rotateToRandomCaptain` / secret roles (14, 17) | 34 |
| `onTurnEnd`, `canCut`, `canUseEquipment`, `wrongGuessToken`, `infoToken` | the constraints |
| `audioTimer` | 42 |

## New framework pieces

1. **Constraint cards** (`rules/constraints.ts`): a data table of A–L. Each card declares only the checks it needs:
   - `canName(value)` (A–F)
   - `canPointAt(stand, slot)` (H, I, J)
   - `noEquipment` (G)
   - `noSolo` (K)
   - `noFailToken` (H)
   - `failDial` (L)

   A rule says which card applies to whom through a new `constraintFor(uid, ctx)` hook. The framework then folds the card into the existing checks, so constraint rules don't each re-implement them.
2. **New hooks the constraints need:**
   - `canPointAt(uid, target, slot)`: checked in `declareDualCut`, and the UI disables those wires.
   - `canSoloCut(uid)`.
   - `wrongGuessDial(by)`: how far a miss moves the dial (L).
   - `canUseEquipment` gets `"double"` for the Double Detector (G, 34).
   - `canCut` currently has no player argument and always means the active player. It gets one, so per-player constraints (31, 34) can use it.
3. **"Can't play" check.** A pure `legalCuts(game, uid, hand)` lists every Dual Cut value and target, and every Solo Cut, that the rules allow. The UI shows "I can't follow the constraint" only when that list is empty, and the server re-checks it. What happens next is up to the rule:
   - **31:** the card flips face down.
   - **32, 37:** the turn is skipped.
   - **34:** the dial advances 2 and everything is revealed.
4. **Setup steps in order (31).** Constraint cards are picked one player at a time, captain first, during setup. Info tokens can be placed at the same time, since they don't depend on the picks.
5. **Secret roles with hidden state (34).** The weakest link's identity and constraint live in rule state the UI hides: the honor system, like 29.
6. **Hidden-from-owner wire (38).** The flipped wire's value is public, so teammates see it, but the captain's own stand shows it face down (honor system).
7. **Tripwire action (41).** A new pending action, `{ kind: "tripwire", by, target, slot }`, resolved on the target's client like a Dual Cut. It succeeds if the wire is yellow.

## Missions in detail

- **31, `chosenConstraints`:**
  - During setup, A–E are offered. Captain first, then clockwise, each player picks one, shown face up by their name.
  - With 2 players, picking B after A (or D after C) asks "Are you sure?".
  - On a player's turn, if `legalCuts` is empty under their card, they press "Can't follow my constraint". The card flips face down, and they then play normally for the rest of the mission. It stays face down even if Walkie-Talkies later give them a wire that fits it (FAQ).
- **32 and 37, `sharedConstraint`:** a shuffled A–L deck with one card face up. The card applies to the active player's cuts, but never to Reveal.
  - **32:** at the start of each turn, before the active player acts, the captain may press "Swap the constraint". That's a captain-only button, usable once per turn. If the deck runs out, play continues with no constraint (FAQ).
  - **37:** the card is replaced whenever a value's 4 wires are cut. If every player skipped during one full round, the dial advances 1 and the card is replaced. Once the deck is empty, no constraint applies.
  - **Both:** a player with no legal cut presses "Can't play: skip", and the dial doesn't move.
- **34, `weakestLink`:**
  - **Setup:** the Captain card is dealt at random among the character cards, and its holder is the weakest link. One of A–E goes face down to each player. Each player's panel shows their own role and constraint; others see only "?".
  - **Until the weakest link is revealed:** nobody has a Double Detector, and only the weakest link's constraint is enforced, on their client only.
  - **If the weakest link can't follow it:** "Can't play" advances the dial 2. All characters and constraints are revealed, and the constraints are discarded.
  - **Accusations:** at the start of their turn, any other player may name a player and a constraint card.
    - **Wrong** (player or card): the dial advances 1, and the turn goes on as usual.
    - **Right:** everything is revealed, the constraints are discarded, and Double Detectors become usable.
- **35, `xWire` with `{ color: "blue", lockedUntil: "yellow" }`:**
  - During setup, each stand gets a random blue wire at the right end, marked X.
  - Until all 4 yellows are cut:
    - Dual Cuts can't point at an X wire.
    - A Solo Cut can't include one.
    - The active player's own matching wire can't be their X wire, so naming a value needs a non-X wire of it.
  - Equipment ignores X wires, as in 20.
- **36, `pointedSequence`:**
  - **State:** `{ cards: number[] (5), arrowAtStart: boolean, choosing: uid | null }`. The captain picks the arrow's end at setup, as part of setup info.
  - **Order:** `canCut` blocks any value on the cards other than the one next to the arrow.
  - **After 2 cuts of that value:** the card is removed and `choosing` = the active player, who picks the arrow's end. Cuts wait until they've chosen.
- **38, `flippedWire`:**
  - During setup, a random captain wire moves to the far right and is marked `flipped`. Its value is public: teammates see it, and the captain's UI hides it.
  - Teammates can't point at it, and a Solo Cut never includes it.
  - **The captain's cut:** the captain doesn't know the flipped wire's value. In a Dual Cut they may name any value, which claims "my flipped wire is this". This flipped cut allows no detector and no equipment.
    - **Success:** the teammate's wire and the flipped wire both match, and both are cut.
    - **Miss:** if either doesn't match, the bomb explodes.
  - **Captain's Solo Cut:** the selection may include the flipped wire. If the flipped wire isn't that value, the bomb explodes.
  - **Normal cuts:** a value the captain visibly holds is a normal Dual Cut, and the own-cut step never picks the flipped wire.
  - **Hiding the value:** the captain's UI never reveals it. The flipped wire is drawn face down, gets no Solo Cut hint, and isn't counted in the value buttons.
  - A teammate whose only possible cuts would need that wire skips their turn, and the dial advances 1.
  - **A red flipped wire:** the captain reveals it with the Reveal action, once every uncut wire they hold is red (FAQ).
    - The Reveal button shows when every wire the captain can see is red.
    - If the flipped wire then turns out not to be red, the Reveal is refused, and the captain's only option is a flipped cut.
- **39, `randomSetupToken` + `noblewires` (a `forwich` variant):**
  - **Setup:** no equipment. One face-up number N, and an 8-card face-down number deck. Setup tokens are random values, with yellow redrawn: put on a matching wire, or beside the stand if there's none.
  - **Rule:** `canCut` blocks N. "Identify all four" can be done even if you hold no N, and a miss explodes the bomb. Until then, at the end of each round `onTurnEnd` discards the face-up card and the deck's top card becomes the new N (user's ruling, 2026-12-24; the transcribed card text says the deck's top card is discarded). A deck card whose value already has a cut wire is skipped, since it can't be cut four at once.
  - **After a success:** the remaining deck cards are dealt out, captain first. Each player places an info token for every card they got, in front of a matching uncut wire. A card for a value they don't hold, or that's all cut, is ignored (FAQ). Like the token draft, each placement runs on the player's own client.
- **41, `tripwires`:**
  - **Setup:** yellow wires = the number of players (max 4). One goes to each player (none to the captain with 5 players), sorted into their stand like any wire. The dial starts 1 space from the skull, and setup tokens are random as in 39. The False Bottom is excluded.
  - **Rule:** yellow can't be named in a Dual or Solo Cut. New action: "Point at a tripwire" on a teammate's wire.
    - **Yellow:** it's cut, and the dial moves back 1 (up to 5 spaces from the skull).
    - **Red:** the bomb explodes.
    - **Blue:** an info token goes on it, and the dial advances 1.
  - **Skip:** a player whose only uncut wires are their own tripwire and reds may skip their turn. As built, the tripwire action stays available to them too. A forced skip would deadlock: once every blue is cut, nobody could find the last tripwires.
  - **Stranded tripwire:** if a player's tripwire is the last thing left and nobody else has wires, it can never be found, and the mission is lost. Find tripwires early.
- **33, 40, 42:** mission data only, using the existing modules.

## FAQ fixes for missions already built

The FAQ shows these differences from what the app does today. They come first, as their own PR:

1. **Double Detector:** it can't name yellow. Today only the Triple and Super Detectors are blocked.
2. **Walkie-Talkies:** an info token travels with its wire to the new stand. Today it's dropped. Mission 24 is the exception: there the token is discarded (`countTokens` sets a flag).
3. **Mission 10:** a player may take back-to-back turns when they're the only one with wires left. Today a 3+ player game can stall.
4. **Missions 9 and 16:** a player whose remaining wires can't be cut yet makes the bomb explode. Today the turn gets stuck. This uses the new "can't play" action (framework step 2), with the `sequence` rule choosing "explode".
5. **Mission 29:**
   - A player with no wires left puts their number cards under the deck.
   - **Coffee Mug:** the active player takes the face-down card, so the dial can't advance. To do that, the Coffee Mug runs the rules' end-of-turn effects through a shared `endTurnEffects`.
6. **Token supply (22, 27):** a token in front of a cut wire can be reused, so `tokensLeft` ignores those.

## Status

All of 31–42 are implemented, along with the FAQ fixes, including the mission 9/16 "can't play" explosion.

**Framework as built:**
- `rules/constraints.ts` holds the card table.
- New hooks: `constraintFor`, `canPointAt`, `isLockedSlot`, `cantPlay` (`label`, `allowed`, `apply`) and `identifyValue`.
- Folds: `activeConstraint`, `ruleCanPointAt`, `ruleLockedSlot`, `ruleCanSolo`, `ruleCanUseDoubleDetector`, `ruleFailDial`, `ruleFailPlacesToken`, `hasLegalMove`, `cantPlayOption` / `applyCantPlay` and `ruleIdentifyValue`.
- `ruleCanCut` and `ruleCanUseEquipment` now include the active constraint.
- The "can't play" button shows under your stand on your turn, only when a rule offers it.

**Rule modules:**
- 31 `chosenConstraints`
- 32, 37 `sharedConstraint`
- 33 `parityTokens`
- 34 `weakestLink`
- 35 `xWire` (`color: "blue"`, `lockedUntilYellow`)
- 36 `pointedSequence`
- 38 `flippedWire`
- 39 `nobleWires` + `randomSetupToken`
- 40 `countTokens` + `captainNoSetupToken`
- 41 `tripwires` + `randomSetupToken`
- 42 `audioTimer`

Mission 34 has `minPlayers: 3`, and the lobby enforces it.

**Tests:** unit tests per rule and per constraint card. The rule-aware simulation wins every mission 9–42 at every allowed player count. To do that, its team advances sequences first (36), the captain swaps constraints (32), the team skips stuck rounds (37), and it finds tripwires early (41). Manual playthroughs are still to do.

## Decisions

Answered:

1. **Constraint H:** you can't cut a wire with an info token in front of it. A failed cut places no info token, and the Post-it (#4) can't be used.
2. **Constraints A–F:** yellow wires can always be cut.
3. **Mission 38:** the captain cuts the flipped wire with a teammate-style Dual Cut, where their own matching wire is the flipped one, or with a Solo Cut if eligible. No equipment, and any miss explodes the bomb.
4. **Mission 39:** after the identify succeeds, each player places one info token per number card they got, in front of a matching wire. Per the FAQ, a card for a value they don't hold, or that's all cut, is ignored.
5. **Mission 41:** pointing the tripwire action at a red wire explodes the bomb.
6. **Mission 42:** audio only.
7. **Mission 34:** honor system. The weakest link and constraints are in game state the UI hides.
8. **Mission 36, 2 players:** 2 out of 3 red, 4 yellow.

Defaults (change any of these if they're wrong):

9. **I / J:** "far-left / far-right wire" means the leftmost / rightmost **uncut** wire on that stand.
10. **Constraints and Dual Cuts:**
    - The number constraints (A–F) apply to the value you name.
    - I, J and H apply to the wire you point at.
    - Detectors pointing at several wires must avoid I/J/H wires entirely.
11. **"Can't play" is player-declared:** the app enables the button only when no legal cut exists, so it can't be pressed early.
12. **Mission 31:** info tokens and constraint picks happen at the same time during setup.
13. **Mission 32:** the captain's swap is optional and offered before each turn's first action, once per turn.
14. **Mission 37:** a "whole round" means every player with wires skipping in a row.
15. **Mission 34:** an accusation happens at the start of the accuser's turn, before any other action. It replaces nothing: a wrong guess advances the dial 1 and the turn goes on.
16. **Mission 35:** the X wire is a random blue wire from that stand, so each stand still has the usual number of wires.
17. **Mission 41:** the tripwire action is the whole turn, success or failure.
