#!/usr/bin/env node
// Start a Bomb Busters mission with N players in separate browser contexts, do setup, screenshot
// every player's view, and print each player's status line plus any errors during the game.
//
//   node .claude/skills/run-game-server/driver.mjs --mission 38 [--players 3] [--phone] [--no-setup] [--out DIR]
import { mkdirSync } from "node:fs";
import path from "node:path";
import { activePlayer, bombBustersSetup, launch, screenshots, startBombBusters } from "./harness.mjs";

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const value = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at === -1 ? fallback : args[at + 1];
};

const mission = Number(value("mission", "1"));
const count = Number(value("players", "3"));
const out = path.resolve(value("out", "/tmp/game-server-shots"));
mkdirSync(out, { recursive: true });

const names = ["Ann", "Bob", "Cat", "Dan", "Eve"].slice(0, count);
const browser = await launch();
try {
  const { players, code } = await startBombBusters(browser, mission, names, { phone: flag("phone") });
  console.log(`room ${code}, mission ${mission}, players ${names.join(", ")}`);
  if (!flag("no-setup")) await bombBustersSetup(players);
  await players[0].page.waitForTimeout(1000);
  const active = await activePlayer(players);
  for (const p of players) {
    const status = (await p.page.locator(".bb-screen").innerText()).split("\n")[0];
    console.log(`${p.name}${p === active ? " (active)" : ""}: ${status}${p.errors.length ? `\n  errors: ${p.errors.join("\n  ")}` : ""}`);
  }
  for (const file of await screenshots(players, out, `m${mission}`)) console.log(`screenshot ${file}`);
} finally {
  await browser.close();
}
