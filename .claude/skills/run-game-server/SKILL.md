---
name: run-game-server
description: Run, start, launch, play, screenshot, or playtest the Boba Game Server locally (Bomb Busters and the other games) with several players in separate browser contexts against the Firebase emulators. Use to check a UI change in the real app, drive a Bomb Busters mission, or run the unit and emulator tests.
---

# Run the Boba Game Server

A React + Vite app on Firebase (Firestore and anonymous Auth). Agents drive it with `driver.mjs` (one Bomb Busters mission, N players, screenshots) or with the helpers in `harness.mjs` (custom flows). Both use headless Google Chrome through `playwright-core`, with one browser context per player, so each player has their own anonymous sign-in. All paths below are relative to the repo root.

## Prerequisites

- **Node:** this repo pins `ASDF_NODEJS_VERSION=24.19.0`; prefix node and npm commands with it.
- **Chrome:** Google Chrome at `/Applications/Google Chrome.app` (macOS). To use another browser, set `CHROME=/path/to/chrome`.
- **Firebase CLI:** `firebase`, for the emulators.
- **playwright-core:** installed into the skill folder, not the app's `package.json`. It's git-ignored.

```bash
ASDF_NODEJS_VERSION=24.19.0 npm i --silent --no-save --prefix .claude/skills/run-game-server/.pw playwright-core@1.49.1
```

## Start the backend and the app

The app needs both emulators: Firestore on 8080 and Auth on 9099. Check what's already up:

```bash
nc -z localhost 8080 && echo firestore-up; nc -z localhost 9099 && echo auth-up
```

If Firestore is up but Auth isn't, start Auth on its own, in the background:

```bash
firebase emulators:start --only auth --project demo-clover > /tmp/game-server-auth-emulator.log 2>&1
```

If neither is up, `npm run emulators` starts both. This skill was written with Firestore already running, so that path wasn't exercised.

Start the dev server **pointed at the emulators**, in the background. The env vars override `.env`, which points at production:

```bash
VITE_USE_FIREBASE_EMULATOR=true VITE_FIREBASE_PROJECT_ID=demo-clover ASDF_NODEJS_VERSION=24.19.0 npx vite --port 5199 --strictPort > /tmp/game-server-vite.log 2>&1
```

Wait for both:

```bash
timeout 60 bash -c 'until nc -z localhost 9099 && curl -sf http://localhost:5199 >/dev/null; do sleep 1; done' && echo ready
```

## Run (agent path): the driver

`driver.mjs` seats N players (Ann, Bob, Cat, …) and has the first create a room. Then it:
1. picks Bomb Busters and the mission, and starts the game;
2. does every player's setup the default way (info tokens, mission 22's beside tokens, mission 31's constraint picks);
3. prints each player's status line, plus any errors during the game;
4. screenshots every player's full page.

```bash
ASDF_NODEJS_VERSION=24.19.0 node .claude/skills/run-game-server/driver.mjs --mission 38 --players 3
```

Flags:
- `--phone`: 390×844, dark mode, 2× scale.
- `--no-setup`: stop at the setup screen.
- `--out DIR`: where screenshots go. The default is `/tmp/game-server-shots`, as `m<mission>-<Name>.png`.

**Look at the screenshots.** Overflow at phone width shows up as a screenshot wider than 780px.

```bash
ASDF_NODEJS_VERSION=24.19.0 node .claude/skills/run-game-server/driver.mjs --mission 34 --players 3 --phone --out /tmp/game-server-shots/phone
sips -g pixelWidth /tmp/game-server-shots/phone/m34-Ann.png
```

## Custom flows: the harness

To go past setup, import `harness.mjs` from a throwaway script. Its helpers:
- `launch`, `startBombBusters`, `bombBustersSetup`: get a mission started.
- `activePlayer`: the player whose turn it is.
- `clickTeammateWire(viewer, ownerName, flatIndex)`: click a wire on a teammate's stand.
- `screenshots(players, outDir, label)`.
- `emulatorAdmin()`: reads and writes Firestore directly with the rules bypassed. Use it to see hidden hands or set up a state. It provides `game`, `setGame`, `hand` and `uids`.

This example finds a teammate's tripwire in mission 41 from the hidden hands, then points at it through the UI:

```bash
ASDF_NODEJS_VERSION=24.19.0 node --input-type=module <<'EOF'
const h = await import(`${process.cwd()}/.claude/skills/run-game-server/harness.mjs`);
const browser = await h.launch();
const { players, code } = await h.startBombBusters(browser, 41);
await h.bombBustersSetup(players);
const admin = h.emulatorAdmin();
const game = await admin.game(code);
const names = Object.fromEntries(Object.entries(await admin.uids(code)).map(([n, u]) => [u, n]));
const active = players.find((p) => p.name === names[game.turn]);
for (const uid of game.playerOrder.filter((u) => u !== game.turn)) {
  const slot = (await admin.hand(code, uid)).flat().findIndex((w) => w.color === "yellow" && !w.cut);
  if (slot === -1) continue;
  await active.page.getByRole("button", { name: /Point at a tripwire/ }).click();
  await h.clickTeammateWire(active, names[uid], slot);
  await active.page.getByRole("button", { name: "Is it a tripwire?" }).click();
  break;
}
await active.page.waitForTimeout(2500);
console.log("log:", (await admin.game(code)).log.at(-1).text.replace(/@[^@]+@/g, "@…@"));
console.log(await h.screenshots([active], "/tmp/game-server-shots", "m41-found"));
await browser.close();
EOF
```

## Stop

These stop the dev server and the Auth emulator you started. Leave a Firestore emulator you didn't start running.

```bash
lsof -ti:5199 -sTCP:LISTEN | xargs kill; lsof -ti:9099 -sTCP:LISTEN | xargs kill
```

## Tests

`test:rules` needs the Firestore emulator on 8080. It includes the Bomb Busters action tests (`tests/bombBustersActions.firestore.test.ts`), which run each action as the right player with the real security rules.

```bash
ASDF_NODEJS_VERSION=24.19.0 npm test
ASDF_NODEJS_VERSION=24.19.0 npm run test:rules
```

## Gotchas

- **`.env` is production.** Without `VITE_USE_FIREBASE_EMULATOR=true VITE_FIREBASE_PROJECT_ID=demo-clover`, the dev server talks to the real Firebase project.
- **Project ID:** the emulators run in single-project mode as `demo-clover`, so the app must use that ID too.
- **The home page throws an uncaught `PERMISSION_DENIED`** for every new player, right after they pick a name. It isn't Bomb Busters, and it isn't the dev-feedback access check, which catches its own errors. The harness clears errors once the game board appears, so reported errors are game errors only.
- **One context per player:** anonymous auth persists per browser context. Two players in one context are the same user.
- **The captain is random,** so don't assume Ann goes first. Use `activePlayer(players)` (outlined stand) or `game.turn` from `emulatorAdmin()`.
- **Hidden information** (other stands, mission 29's cards, mission 34's weakest link) is only in Firestore. Read it with `emulatorAdmin().hand(code, uid)` and `game(code)` to make correct moves.
- **Log text in Firestore** stores players as `@uid@`; the UI swaps in names.
- **Teammate wires** are buttons, except cut wires and mission 38's flipped wire, which are spans. `clickTeammateWire` handles both.
- **Rule picks off-turn:** "Point at…" and "Identify…" actions and draft placements finish with a confirm button. Its label is the action's own text, e.g. "Is it a tripwire?" or "Place the 5 token".

## Troubleshooting

- **`PERMISSION_DENIED` in a player's errors on `/`:** the home-page issue above. It's harmless here.
- **`Cannot find module` for playwright-core:** run the install line under Prerequisites. It installs into `.claude/skills/run-game-server/.pw/`.
- **Running vitest with `--root /` hangs,** because it scans the whole disk. Keep test files under the repo, and use the project configs (`npm test`, `npm run test:rules`).
