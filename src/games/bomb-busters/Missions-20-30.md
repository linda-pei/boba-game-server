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
| 27 | Playing with Wire | 1 | 4 | Captain places no setup token | `tokenDraft` after 2 yellow cuts (random tokens, one per player, captain picks first); no Double Detectors. #7 excluded. |
| 28 | Captain Careless | 2 | 4 | 3 red, 4 yellow | `careless`: captain has no Double Detector and can't use equipment, and a failed Dual Cut explodes. Teammates' Walkie-Talkies and General Radar still include them. |
| 29 | Guessing Game | 3 | 0 | Captain places no setup token | `guessingGame`: hidden number-card hands; each turn, the player to the active player's right plays a hidden card; if the active player cut that value, the dial advances. |
| 30 | Speed Mission | 1 out of 2 | 4 | — | `audioTimer` with mission 30's track (the audio runs the mission) + `numberDeck`: a shared face-down deck anyone can flip when the audio says to. |

From mission 20 on, missions use all 48 blue wires, one equipment card per player, and the False Bottom in the pool, unless noted.

## Reuse from 9–19

| Existing piece | Reused by |
| --- | --- |
| `numberDeck.ts` | 23, 26, 29, 30 |
| `wrongGuessToken` hook (17's fake tokens) | 21, 24 (generalized; see "Info token variants") |
| `onWrongGuess` → "explode" (14's Rookie) | 28 |
| `canUseEquipment` (14, 17) | 28 |
| `setupInfoPolicy` (13, 17) | 21, 22, 24, 27 (2p), 29 (2p) |
| `canCut` + a "current number" step (18's `batRadar`) | 23 (blocks the target value), 26 (only the flipped value) |
| Multi-stand pick + per-owner confirm (13's Red Alert, `requestPick`) | 23's "identify all 4" action |
| `nextTurn` (10, 18) | 23 (discard at round end), 26 (skip), 29 (hidden card step) |
| `afterCut` (9, 15, 16) | 22, 27 (trigger the draft at 2 yellows), 23, 26, 29 (retire number cards) |
| `audioTimer` (19) | 30 (probably) |
| `equipment.exclude` | 20 (#2), 26 (#10), 27 (#7) |

## New framework pieces

1. **Info token variants (21, 24).**
   - `BBInfoToken` gains an optional `kind`: `"value"` (default, unchanged), `"parity"` (`parity: "even" | "odd"`) or `"count"` (`count: 1 | 2 | 3`).
   - Add a `infoTokenFor(wire, ctx)` hook that replaces `engine.infoTokenFor` everywhere a token is made: setup, a failed Dual Cut, and the Post-it (#4). It gets the stand, so `count` can tally that value on that stand.
   - The stand UI renders each kind: "even"/"odd", "×2".
   - No Firestore rules change: token shapes aren't validated there.
2. **Several beside tokens (22, 27).** `besideTokens: Record<uid, number>` becomes `Record<uid, BBDeclared[]>`, so "No 3s · No yellow" can show together. Mission 13's single token moves to a one-element list.
3. **Token draft (22, 27).** A shared `tokenDraft` helper and pending state, `{ queue: uid[], offer: BBInfoToken[] | null, holding?: { uid, token } }`, triggered from `afterCut` when the yellow cut count reaches 2. Play pauses until the queue is empty. One step per player:
   - **22:** the giver picks a token from the supply and gives it to the player on their left. The supply is the box's 26 info tokens (2 of each value plus 2 yellow) minus every token already in front of or beside a stand.
   - **27:** the player picks one of the face-up random tokens for themselves.
   - **Both:** the holder's own client places the token on a matching uncut wire they choose, or beside the stand if they have none. Stands are owner-only, so only that client can check the match.
4. **Wire marks + equipment targeting (20).** `BBPublicSlot` gains `mark?: "x"`. Add a `canTargetWire(cardId | "double", uid, slot)` hook. Detectors, X or Y Ray, Labels, Post-it and Walkie-Talkies skip X wires, the Super Detector covers the stand minus X, and the General Radar's answer ignores X wires. A plain Dual Cut (no detector) and a Solo Cut can still include X.
5. **No Double Detector (27, 28).** `characters[uid]` gains `removed: true`. The detector dropdown and Emergency Batteries skip removed characters.
6. **Hidden number-card hands (29):** honor system. Cards live in public `ruleState`, and the UI shows each player only their own cards and the played card's back. Nothing changes in `firestore.rules`.

## Missions in detail

- **20, `xWire`:** during `setup`, the last-dealt wire on each stand (so a 2-stand player has two X wires) moves to the far right of that stand unsorted, and its public slot gets `mark: "x"`. Online, the "last-dealt" wire is a random one from that stand, of any color. Sorting-based reasoning, such as Solo Cut indices, already uses real positions, so it isn't affected.
- **21, `parityTokens`:** `infoTokenFor` returns `{ kind: "parity", parity }` for blue wires, and a yellow wire still gets the yellow token. Setup, a failed Dual Cut, and the Post-it all go through it.
- **22, `negativeTokens`:**
  - `setupInfoPolicy` returns `{ count: 2, beside: true }`. The player picks up to 2 values (1–12 or yellow) that they don't hold.
  - A player with 2 stands puts 1 beside each stand. A player missing fewer than 2 values places fewer tokens, and a "skip" button covers 0.
  - The action checks the values against the player's own hand, client-side, like today's setup.
  - At 2 yellow cuts, the draft runs (giver → left neighbor).
- **23, `forwich`:**
  - `setup` empties the board equipment, deals a 7-card deck into `ruleState`, and draws the face-up number N.
  - `canCut` blocks N.
  - A new action, "Identify all 4 Ns", reuses Red Alert's pick flow: pick 4 wires on any stands, including your own, and each owner confirms. All 4 are N: they're cut. Otherwise the bomb explodes. No detector or equipment is involved.
  - Each time the turn comes back to the captain, `nextTurn` discards the top deck card until the action succeeds.
  - On success, the remaining deck cards go onto the board already unlocked, via `isEquipmentUnlocked` → true.
- **24, `countTokens`:**
  - `infoTokenFor` counts the wire's value on that stand, cut wires included.
  - Tokens can't go on red wires. With the Post-it, a token may go in front of a cut wire.
  - There's no ×4. A value with all 4 wires on one stand can't take a token: setup and the Post-it offer only other wires, and a failed Dual Cut on such a wire places no token.
- **25, `noNumbers`:** the rule is described on the mission card. A panel button, "🗣️ Someone said a number", advances the dial by 1 and logs who pressed it. The button needs a two-step confirm, since it can't be undone.
- **26, `pickNumber`:**
  - State: `{ faceUp: number[], removed: number[], current: number | null }`.
  - At turn start, the active player flips one face-up card. If none are face up, all remaining cards flip face up first. Then `canCut` allows only `current`.
  - If the player holds none of the face-up values, a "Skip (no matching wire)" button passes the turn with no dial change. Holding only red wires means Reveal, as usual.
  - `afterCut` removes a card once its 4 wires are cut.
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
    1. Before the active player acts, the player to their right picks one of their cards to play face down. This is a new pre-turn step, gated like 18's reveal step.
    2. The active player takes their turn.
    3. The card is revealed. If the active player cut that value this turn, the dial advances 1.
    4. The active player takes the card.
  - **Card upkeep:** any card whose value is fully cut is discarded from hands and the deck. A player down to 1 card draws until they get a live value. When only 1 value is left to cut, the last card is discarded and the step stops.
- **30, `audioTimer` + `numberDeck`:**
  - The card has no other rules: the audio track gives the instructions and acts as the timer, like 19.
  - The board shows a face-down deck of the 12 number cards and a "Flip the next number card" button that anyone can press. The flipped card is shown to everyone, and the deck reshuffles when it runs out.

## Implementation order

1. **Framework:**
   - info token variants with the `infoTokenFor` hook
   - beside-token lists
   - `removed` characters
   - `canTargetWire`

   Missions 1–19 stay unchanged, and the existing simulations must still pass.
2. **Token rules:** 21 (parity) and 24 (count). Both are mostly the new hook.
3. **Simple rules:** 25 (dial button), 28 (`careless`), 26 (`pickNumber`, close to `batRadar`).
4. **Draft:** the `tokenDraft` helper, then 22 and 27.
5. **20 (`xWire`):** setup placement plus the targeting filters across every equipment flow.
6. **23 (`forwich`):** generalize Red Alert's multi-stand pick into a helper, then the deck and round-end discard.
7. **29 (`guessingGame`):** the pre-turn hidden card step and the card upkeep.
8. **30:** mission 30's audio URL plus the shared number-card flip.
9. **Playthrough:** a rule-aware simulation test per mission where it applies, then a manual playthrough.

Each step is its own PR. None of them should need a `firestore.rules` change. If one does, it stops for review.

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
