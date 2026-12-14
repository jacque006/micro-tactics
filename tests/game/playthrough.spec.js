// Three whole games, each played through the same move(), play() and endTurn() the UI uses, on the
// small arenas in arenas.js. Each turn's hand is set with a test hook so the cards are the same
// every run. They show that different wins need different tricks:
//   bait    a pebble draws a guard off its post and the hero slips past (no fighting)
//   brawl   the hero closes in and kills a guard, and pays for it
//   loss    standing in plain sight of two guards loses
const { test, expect } = require("@playwright/test");
const { ARENA_A, ARENA_C } = require("./arenas.js");

async function start(page, arena, hero, guards) {
  await page.goto("/index.html");
  const handle = await page.locator("#game-frame").elementHandle();
  const frame = await handle.contentFrame();
  await frame.waitForFunction(() => typeof window.__debug === "object");
  await frame.evaluate(({ arena, hero, guards }) => {
    const d = window.__debug.dev;
    d.startArena(arena.rows, arena.patrols);
    d.placePlayer(hero[0], hero[1]);
    guards.forEach((g, i) => { d.placeGuard(i, g[0], g[1]); });
  }, { arena, hero, guards });
  return frame;
}

const move = (frame, i, x, y) => frame.evaluate(([i, x, y]) => window.__debug.dev.move(i, x, y), [i, x, y]);
const play = (frame, i, x, y) => frame.evaluate(([i, x, y]) => window.__debug.dev.play(i, x, y), [i, x, y]);
const endTurn = (frame) => frame.evaluate(() => window.__debug.dev.endTurn());
const hand = (frame, names) => frame.evaluate((n) => window.__debug.dev.setHand(n), names);
const guards = (frame) => frame.evaluate(() => window.__debug.guards);
const player = (frame) => frame.evaluate(() => window.__debug.player);

test("bait win: a pebble draws the guard off the exit, the hero goes the quiet way round", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const frame = await start(page, ARENA_C, [1, 6], [[3, 2], [13, 9]]);
  // Turn 1: toss a pebble at the far corner (1,2), then slip out of the column it can be seen down.
  await hand(frame, ["PEBBLE", "KNIFE"]);
  expect(await play(frame, 0, 1, 2)).toBe(true);
  expect(await move(frame, 0, 4, 6)).toBe(true);
  await endTurn(frame);
  const lured = (await guards(frame))[0];
  expect(lured.state).toBe("SUSPICIOUS");
  expect(lured.x).toBeLessThan(3); // it went west, towards the noise
  // Turn 2: two Knife moves chained go 3 + 3 + 1 = 7 tiles: along the bottom and up the right column.
  await hand(frame, ["KNIFE", "KNIFE"]);
  expect(await move(frame, 0, 7, 6)).toBe(true);
  expect(await move(frame, 0, 7, 3)).toBe(true);
  await endTurn(frame);
  expect(await frame.evaluate(() => window.__debug.phase)).toBe("playing");
  // Turn 3: the exit.
  await hand(frame, ["KNIFE"]);
  expect(await move(frame, 0, 7, 2)).toBe(true);
  expect(await frame.evaluate(() => window.__debug.phase)).toBe("won");
  expect((await player(frame)).hp).toBe(10);
  expect(errors).toEqual([]);
});

test("brawl: sprint in and kill a guard, and pay for it", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const frame = await start(page, ARENA_A, [1, 3], [[6, 3], [17, 11]]);
  // Turn 1: Strike as a move closes 4 tiles; Knife lands 3 damage (10 -> 7). The guard hits back once (3 damage).
  await hand(frame, ["STRIKE", "KNIFE", "KNIFE"]);
  expect(await move(frame, 0, 5, 3)).toBe(true);
  expect(await play(frame, 0, 6, 3)).toBe(true);
  expect((await guards(frame))[0].hp).toBe(7);
  await endTurn(frame);
  expect((await player(frame)).hp).toBe(7);
  // Turn 2: Knife then Strike: 7 -> 4 -> dead. The other guard is still sealed away, so the game goes on.
  await hand(frame, ["KNIFE", "STRIKE"]);
  expect(await play(frame, 0, 6, 3)).toBe(true);
  expect(await play(frame, 0, 6, 3)).toBe(true); // the second blow kills
  expect(await frame.evaluate(() => window.__debug.guards.length)).toBe(1);
  expect(await frame.evaluate(() => window.__debug.phase)).toBe("playing");
  expect(errors).toEqual([]);
});

test("loss: standing in plain sight of two guards", async ({ page }) => {
  const frame = await start(page, ARENA_A, [1, 3], [[6, 3], [6, 4]]);
  for (let i = 0; i < 8 && (await frame.evaluate(() => window.__debug.phase)) === "playing"; i++) {
    await hand(frame, ["LISTEN"]);
    await play(frame, 0, 0, 0);
    await endTurn(frame);
  }
  expect(await frame.evaluate(() => window.__debug.phase)).toBe("lost");
  expect((await player(frame)).hp).toBeLessThanOrEqual(0);
});
