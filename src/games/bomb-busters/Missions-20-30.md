# Bomb Busters — Missions 20–30 Plan

Missions 20–30 keep the rule-module architecture from [`Missions-9-19.md`](Missions-9-19.md): each special rule is its own module in `rules/`, plugged in through named hooks, with no `missionId` checks in the engine, actions or UI. This plan lists what each mission needs, which existing modules and hooks it reuses, and the few framework pieces still missing.

Source notes: [`notes/bomb-busters/missions-20-30.txt`](../../../notes/bomb-busters/missions-20-30.txt), a voice transcription of the mission cards. Mission 30 is cut off there.

## New components

- **X token (20):** marks each player's one unsorted wire.
- **Even/odd tokens (21):** replace info tokens for the whole mission.
- **×1 / ×2 / ×3 tokens (24):** replace info tokens. Each shows how many wires of that value are on the stand, cut wires included.
- **Equipment deck (23):** 7 random equipment cards, face down, discarded one per round.
- **Number-card hands (29):** players hold number cards the others don't see (hidden in the UI, honor system).

## Missions 20–30

| # | Name | Red | Yellow | 2 players | Special rule (module) |
| --- | --- | --- | --- | --- | --- |
| 20 | The Big Bad Wolf | 2 | 2 | 2 out of 3 red, 4 yellow | `xWire`: each stand's last-dealt wire sits unsorted at the far right, marked X; equipment ignores X wires. #2 excluded. |
| 21 | Death by Haggis | 1 out of 2 | 0 | 2 red | `parityTokens`: every info token shows even/odd instead of the value. |
| 22 | Negative Impressions | 1 | 4 | — | `negativeTokens`: setup puts up to 2 "I have no N" tokens beside each player; after 2 yellow cuts, a `tokenDraft` round where each player gives a token to their left. |
| 23 | Defusing in Forwich | 1 out of 3 | 0 | 2 out of 3 red | `forwich`: no equipment dealt; a 7-card equipment deck loses its top card each round; one number card's 4 wires must be cut together by a special "identify all 4" action, which then unlocks the rest of the deck. |
| 24 | Tally Ho | 2 | 0 | 3 red | `countTokens`: every info token shows ×1/×2/×3 (how many of that value are on the stand). |
| 25 | The Better to Hear You With | 2 | 0 | 3 red | `noNumbers`: table-talk rule only; a "someone said a number" button advances the dial. |
| 26 | Speaking of the Wolf | 2 | 0 | — | `pickNumber`: all number cards face up; each turn, flip one down and cut that value; skip with no matching wire. #10 excluded. |
| 27 | Playing with Wire | 1 | 4 | Captain places no setup token | `tokenDraft` after 2 yellow cuts (random tokens, one per player, captain picks first); `noDoubleDetector`; `captainNoSetupToken`. #7 excluded. |
| 28 | Captain Careless | 2 | 4 | 3 red, 4 yellow | `careless`: captain has no Double Detector and can't use equipment, and a failed Dual Cut explodes. Teammates' Walkie-Talkies and General Radar still include them. |
| 29 | Guessing Game | 3 | 0 | Captain places no setup token (`captainNoSetupToken`) | `guessingGame`: hidden number-card hands; each turn, the player to the active player's right plays a hidden card; if the active player cut that value, the dial advances. |
| 30 | Speed Mission | 1 out of 2 | 4 | — | `audioTimer` with mission 30's track (the audio runs the mission) + `openDeck`: a shared face-down number deck the active player flips when the audio says to. |

From mission 20 on, missions use all 48 blue wires, one equipment card per player, and the False Bottom in the pool, unless noted.

## Reuse from 9–19

| Existing piece | Reused by |
| --- | --- |
| `numberDeck.ts` | 23, 29, 30 |
| `wrongGuessToken` hook (17's fake tokens) | 21, 24 (via the new `infoToken` hook) |
| `onWrongGuess` (14's Rookie) | 28 |
| `canUseEquipment` (14, 17) | 28, and 22/27 (paused during the draft) |
| `setupInfoPolicy` (13, 17) | 22 (tokens beside the stand) |
| `canCut` + a "current number" step (18's `batRadar`) | 23 (blocks the target value), 26 (only the flipped value), 29 (wait for the card) |
| Multi-stand pick + per-owner confirm (13's Red Alert, `requestPick`) | 23's "Identify all four", via the shared `declareGroupCut` / `resolveGroupCutAsOwner` |
| `afterCut` (9, 15, 16) | 22, 27 (start the draft at 2 yellows), 23 (unlock the deck), 29 (track cuts, retire cards) |
| `audioTimer` (19) | 30 |
| `equipment.exclude` | 20 (#2), 26 (#10), 27 (#7) |

## Framework pieces (as built)

1. **Info token variants (21, 24).**
   - `BBInfoToken` keeps `color` + `value` for value tokens and gains `parity` ("even" / "odd") or `count` (1–3). Those two have no `color`, since they say nothing else about the wire.
   - The `infoToken(wire, { stand })` hook returns the token for a wire, or null when none can go there (×4). `ruleInfoToken` is used everywhere a token is made: setup, a failed Dual Cut, and the Post-it (#4). `postItOnCutWires` lets the Post-it mark a cut wire (24).
   - `describeToken` writes tokens in logs without giving away more than the token shows.
   - Firestore rules don't validate token shapes, so they're unchanged.
2. **Several beside tokens (22, 27).** `besideTokens` is now `Record<uid, BBDeclared[]>`, read through `besideTokensOf`, which also accepts the single number older games stored. `tokensLeft` counts what's left in the box: 2 of each value and 2 yellow, minus tokens in front of wires or beside stands.
3. **Token draft (22, 27).** The `tokenDraft` rule (`mode: "give" | "pick"`) keeps `{ status, queue, offer, holding }` in its rule state. It starts from `afterCut` at the second yellow cut. While it runs, `canCut`, `canReveal` and `canUseEquipment` pause play.
   - **Step 1:** the next player takes a token (`takeDraftedToken`).
   - **Step 2:** whoever holds it places it on a matching uncut wire or beside their stand (`placeDraftedToken`). That runs on their own client, since only it can read their stand.
4. **X wires (20).** `BBPublicSlot.mark = "x"`. No new hook: equipment flows check the public slot with `isXSlot`.
   - **Blocked on X wires:** detectors, the X or Y Ray, Labels, the Post-it, and the radar answer.
   - **Super Detector:** points at the whole stand except X wires.
   - **Still allowed:** a plain Dual Cut and a Solo Cut.
5. **No Double Detector (27, 28).** `characters[uid].removed`. `hasDoubleDetector` gates the Double Detector, and Emergency Batteries skips removed characters.
6. **Turn-end effects (23, 26, 29).** The `onTurnEnd` hook runs before the turn passes and may change the game:
   - **23:** discards a deck card at the end of each round.
   - **26:** clears the flipped card.
   - **29:** reveals the face-down card and may advance the dial.
7. **Fatal misses (14, 28).** `onWrongGuess` returns a loss reason; `wrongGuessLoss` replaces `wrongGuessExplodes`.
8. **Hidden number-card hands (29):** honor system. Cards live in public `ruleState`, and the UI shows each player only their own cards and the played card's back.
9. **Rule panels** get the viewer's `hand`, and `requestPick` can be limited to your own stand (`ownOnly`). A pending pick is confirmed under your stand even when it isn't your turn.

## Missions in detail

- **20, `xWire`:** during `setup`, the last-dealt wire on each stand (so a 2-stand player has two X wires) moves to the far right of that stand unsorted, and its public slot gets `mark: "x"`. Online, the "last-dealt" wire is a random one from that stand, of any color. Sorting-based reasoning, such as Solo Cut indices, already uses real positions, so it isn't affected.
- **21, `parityTokens`:** the `infoToken` hook returns `{ parity }` for blue wires, and a yellow wire still gets the yellow token. Setup, a failed Dual Cut, and the Post-it all go through it.
- **22, `negativeTokens`:**
  - `setupInfoPolicy` returns `{ count: 2, fake: false, beside: true }`. The player picks up to 2 values (1–12 or yellow) that they don't hold.
  - A player with 2 stands puts 1 beside each stand. A player missing fewer than 2 values places fewer tokens, and a "skip" button covers 0.
  - The action checks the values against the player's own hand, client-side, like today's setup.
  - At 2 yellow cuts, the draft runs (giver → left neighbor).
- **23, `forwich`:**
  - `setup` empties the board equipment, deals a 7-card deck into `ruleState`, and draws the face-up number N.
  - `canCut` blocks N.
  - A new action, "Identify all 4 Ns", reuses Red Alert's pick flow: pick 4 wires on any stands, including your own, and each owner confirms. All 4 are N: they're cut. Otherwise the bomb explodes. No detector or equipment is involved.
  - Each time the turn comes back to the captain, `onTurnEnd` discards the top deck card until the action succeeds.
  - On success, the remaining deck cards go onto the board already unlocked, via `isEquipmentUnlocked` → true.
- **24, `countTokens`:**
  - The `infoToken` hook counts the wire's value on that stand, cut wires included.
  - Tokens can't go on red wires. With the Post-it, a token may go in front of a cut wire.
  - There's no ×4. A value with all 4 wires on one stand can't take a token: setup and the Post-it offer only other wires, and a failed Dual Cut on such a wire places no token.
- **25, `noNumbers`:** the rule is described on the mission card. A panel button, "🗣️ Someone said a number", advances the dial by 1 and logs who pressed it. The button needs a two-step confirm, since it can't be undone.
- **26, `pickNumber`:**
  - State: `{ faceUp: number[], current: number | null }`. A card whose 4 wires are cut (validated) is out of the game.
  - At turn start, the active player flips one face-up card they can cut. If none are face up, all remaining cards flip face up first. Then `canCut` allows only `current`, and `onTurnEnd` clears it.
  - If the player holds none of the face-up values, a "None match: skip my turn" button passes the turn with no dial change. Holding only red wires means Reveal, as usual.
- **27, `tokenDraft` (random):**
  - At 2 yellow cuts, the game draws as many tokens as there are players, from the 26-token supply minus tokens already on the board.
  - Starting with the captain and going clockwise, each player picks one and places it.
  - Double Detectors are removed, and #7 is excluded.
- **28, `careless`:** a parameterized sibling of `rookie`:
  - the role is fixed to the captain
  - `onWrongGuess` → explode
  - `canUseEquipment` → blocks everything
  - the captain's character is `removed`
  - teammates' Walkie-Talkies can still swap with the captain, and the General Radar still asks them, since only using equipment themselves is blocked
- **29, `guessingGame`:**
  - **Setup:** deal 2 number cards to each player, 3 to the player on the captain's right, and the rest as a face-down deck.
  - **Each turn:**
    1. Before the active player acts, the nearest player to their right holding a card plays one face down. Until then `canCut` and `canReveal` wait.
    2. The active player takes their turn.
    3. The card is revealed. If the active player cut that value this turn, the dial advances 1.
    4. The active player takes the card.
  - **Card upkeep:** any card whose value is fully cut is discarded from hands and the deck. A player down to 1 card draws back up to 2 (dead cards are skipped). When only 1 value is left to cut, every card is discarded and the step stops.
  - FAQ: with the Coffee Mug (#11), the active player skips their action and takes the face-down card, so the dial can't advance. A player with no wires left puts their cards under the deck. Both are listed as fixes in `Missions-31-42.md`.
- **30, `audioTimer` + `openDeck`:**
  - The card has no other rules: the audio track gives the instructions and acts as the timer, like 19.
  - The board shows a face-down deck of the 12 number cards and a "Flip the next number card" button that only the active player sees. The flipped card is shown to everyone, and the deck reshuffles when it runs out.

## Status

All of 20–30 are implemented. Rule modules:
- 20 `xWire`
- 21 `parityTokens`
- 22 `negativeTokens` + `tokenDraft`
- 23 `forwich`
- 24 `countTokens`
- 25 `noNumbers`
- 26 `pickNumber`
- 27 `noDoubleDetector` + `tokenDraft` + `captainNoSetupToken`
- 28 `careless`
- 29 `guessingGame` + `captainNoSetupToken`
- 30 `audioTimer` + `openDeck`

Each has unit tests in `rules/rules.test.ts`, and the rule-aware simulation wins every mission 9–30 at 2–5 players. Manual playthroughs are still to do.

## Decisions

Answered:

1. **Mission 29 secrecy:** honor system. Number cards are public data that the UI hides.
2. **Mission 21:** 1 out of 2 red, no yellow. 2 players: 2 red.
3. **Mission 25:** add the "🗣️ Someone said a number" button, which advances the dial by 1 after a two-step confirm.
4. **Mission 24:** there's no ×4 token. A value whose 4 wires are all on one stand can't get a count token.
5. **Mission 20:** one X wire per stand, so a 2-stand player has two.
6. **Mission 29:** the captain skips the setup info token only in 2-player games.
7. **Mission 30:** the card has no other rules; the audio track drives the mission.
8. **Mission 22:** a giver can only give tokens still in the box (26 info tokens minus those already placed).
9. **Mission 28:** Captain Careless still answers teammates' General Radar and can be a teammate's Walkie-Talkies partner. They just can't use any equipment themselves.
10. **Mission 30 audio:** https://cdn.pegasus.de/public/media/44/46/01/1759224867/BB-Final_Mission-30.mp3?ts=1759240277

Defaults (change any of these if they're wrong):

11. **Mission 20:** the X wire can be any color, red included.
12. **Mission 20:** a plain Dual Cut (no detector) and a Solo Cut may include the X wire.
13. **Mission 21:** a yellow wire still gets the yellow token.
14. **Mission 22:** turns pause until every gift is placed.
15. **Mission 23:**
    - The "identify all 4" picks may include your own wires.
    - "Round end" means the turn passing back to the captain.
16. **Mission 26:** skipping a turn doesn't flip a card.
17. **Mission 27:** random tokens come from the 26-token supply (2 of each value plus 2 yellow), minus those already on the board.
18. **Mission 29:**
    - "Just cut wires matching this value" means any successful cut of that value on the turn: Dual or Solo, by the active player.
    - A failed Dual Cut doesn't count.
19. **Equipment pool:** the False Bottom stays in the pool for 20–30.
