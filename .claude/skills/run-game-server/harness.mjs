// Multi-player browser harness for the Boba Game Server, against the local Firebase emulators.
// Each player is its own browser context (its own anonymous sign-in). Import these helpers from a
// throwaway script for custom flows; driver.mjs is the ready-made Bomb Busters entry point.
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const unit = path.resolve(here, "../../..");

// playwright-core is installed into the skill folder (.pw/, git-ignored), not the app's package.json.
const { chromium } = createRequire(path.join(here, ".pw", "package.json"))("playwright-core");

export const BASE = process.env.BASE_URL ?? "http://localhost:5199";
export const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

export function launch() {
  return chromium.launch({ executablePath: CHROME, headless: true });
}

/** A signed-in player: their own context and page, collecting console/page errors. */
export async function addPlayer(browser, name, { phone = false } = {}) {
  const context = await browser.newContext(
    phone ? { viewport: { width: 390, height: 844 }, colorScheme: "dark", deviceScaleFactor: 2 } : { viewport: { width: 1200, height: 1000 } },
  );
  const page = await context.newPage();
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(`${m.text()} @${new URL(page.url()).pathname}`));
  page.on("pageerror", (e) => errors.push(`${String(e)} @${new URL(page.url()).pathname}`));
  await page.goto(BASE + "/");
  await page.getByPlaceholder("Your name").fill(name);
  await page.getByRole("button", { name: "Continue" }).click();
  return { name, page, errors };
}

/** The first player creates a room, the rest join it. Returns the room code. */
export async function seatRoom(players) {
  const host = players[0].page;
  await host.getByRole("button", { name: "Create New Room" }).click();
  await host.waitForURL(/\/lobby\//);
  const code = host.url().split("/lobby/")[1];
  for (const p of players.slice(1)) {
    await p.page.getByPlaceholder("ABCD").fill(code);
    await p.page.getByRole("button", { name: "Join Room" }).click();
    await p.page.waitForURL(/\/lobby\//);
  }
  return code;
}

/** Seat players, pick Bomb Busters and a mission, start, and wait for everyone's board. */
export async function startBombBusters(browser, missionId, names = ["Ann", "Bob", "Cat"], options = {}) {
  const players = [];
  for (const name of names) players.push(await addPlayer(browser, name, options));
  const code = await seatRoom(players);
  const host = players[0].page;
  await host.getByText("Bomb Busters", { exact: true }).first().click();
  const select = host.locator("label:has-text('Mission') select");
  await select.waitFor();
  await select.selectOption(String(missionId));
  await host.waitForTimeout(400);
  await host.getByRole("button", { name: "Start Game" }).click();
  for (const p of players) await p.page.locator(".bb-board").waitFor({ timeout: 15000 });
  // The home page throws an unrelated permission error for every new player; only count game errors.
  players.forEach((p) => (p.errors.length = 0));
  return { players, code };
}

/** Everyone places their setup info token(s) the default way, whatever the mission asks for. */
export async function bombBustersSetup(players) {
  for (let round = 0; round < 4; round += 1) {
    for (const p of players) {
      const text = await p.page.locator("body").innerText();
      if (/beside your stand, each a value you don't have/.test(text)) {
        // Mission 22: a value button, or "done" when nothing else is missing.
        const button = p.page.locator(".bb-me .bb-fake-values button:not([disabled])").first();
        if (await button.count()) await button.click();
      } else if (/Place your info token|point it at one of your|fake info tokens/.test(text)) {
        const wire = p.page.locator(".bb-me button.bb-wire:not([disabled])").first();
        if (await wire.count()) {
          await wire.click();
          const fake = p.page.locator(".bb-me .bb-fake-values button:not([disabled])").first();
          if (await fake.count()) await fake.click();
        } else {
          const beside = p.page.getByRole("button", { name: /place it beside your stand|No blue wires: skip/ });
          if (await beside.count()) await beside.click();
        }
      }
    }
    await players[0].page.waitForTimeout(500);
  }
  // Mission 31: constraint picks, in turn order.
  for (let i = 0; i < players.length; i += 1) {
    for (const p of players) {
      const pick = p.page.locator(".bb-rule-panel button.btn--sm", { hasText: /^[A-E]: / });
      if (await pick.count()) {
        await pick.first().click();
        await p.page.waitForTimeout(500);
      }
    }
  }
}

/** The player whose turn it is (their stand is outlined). */
export async function activePlayer(players) {
  for (const p of players) if (await p.page.locator("section.bb-me.bb-player--turn").count()) return p;
  return null;
}

/** Click wire `index` (flat, across stands) on `ownerName`'s stand as seen by `viewer`. */
export async function clickTeammateWire(viewer, ownerName, index) {
  const stand = viewer.page.locator(".bb-player", { has: viewer.page.locator(`strong:text-is("${ownerName}")`) });
  await stand.locator(".bb-slot").nth(index).locator("button, span.bb-wire").first().click();
}

export async function screenshots(players, outDir, label) {
  const files = [];
  for (const p of players) {
    const file = path.join(outDir, `${label}-${p.name}.png`);
    await p.page.screenshot({ path: file, fullPage: true });
    files.push(file);
  }
  return files;
}

/**
 * Read or write the emulator's Firestore directly (rules bypassed), e.g. to see hidden hands or
 * set up a state. Uses the app's own firebase-admin dependency.
 */
export function emulatorAdmin() {
  process.env.FIRESTORE_EMULATOR_HOST ??= "127.0.0.1:8080";
  const require = createRequire(path.join(unit, "package.json"));
  const { initializeApp, getApps } = require("firebase-admin/app");
  const { getFirestore } = require("firebase-admin/firestore");
  if (!getApps().length) initializeApp({ projectId: "demo-clover" });
  const db = getFirestore();
  return {
    db,
    game: async (code) => (await db.doc(`games/${code}`).get()).data(),
    setGame: (code, data) => db.doc(`games/${code}`).set(data),
    hand: async (code, uid) => (await db.doc(`games/${code}/hands/${uid}`).get()).data().stands.map((s) => s.wires),
    /** Player name → uid for a room. */
    uids: async (code) => Object.fromEntries(Object.entries((await db.doc(`rooms/${code}`).get()).data().players).map(([uid, p]) => [p.name, uid])),
  };
}
