// Two whole games, start to win, played through the same play() and endTurn() the UI uses.
// Each turn's hand is set with a test hook so the cards are the same every run, and the hero
// starts the exit run near the exit instead of walking the whole map.
const { test, expect } = require("@playwright/test");

async function gameFrame(page) {
  const handle = await page.locator("#game-frame").elementHandle();
  const frame = await handle.contentFrame();
  await frame.waitForFunction(() => typeof window.__debug === "object");
  return frame;
}

const play = (frame, i, x, y) => frame.evaluate(([i, x, y]) => window.__debug.dev.play(i, x, y), [i, x, y]);
const endTurn = (frame) => frame.evaluate(() => window.__debug.dev.endTurn());
const hand = (frame, names) => frame.evaluate((n) => window.__debug.dev.setHand(n), names);
const guards = (frame) => frame.evaluate(() => window.__debug.guards);

test("win by exit: listen, bait a guard with a pebble, slip past", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("/index.html");
  const frame = await gameFrame(page);
  await frame.evaluate(() => {
    const d = window.__debug.dev;
    d.startMap(0);
    d.placePlayer(17, 9);     // in the lower-right room, under the door at (17,6)
    d.placeGuard(0, 2, 12);
    d.placeGuard(1, 11, 10);  // in the middle room, behind the wall at x=13
  });
  // Turn 1: toss a pebble at (14,10), 3 tiles from the guard, then listen.
  await hand(frame, ["Pebble Toss", "Listen", "Sprint", "Walk"]);
  expect(await play(frame, 0, 14, 10)).toBe(true);
  expect(await play(frame, 0, 0, 0)).toBe(true); // Listen is now at index 0
  await endTurn(frame);
  const lured = (await guards(frame))[1];
  expect(lured.state).toBe("SUSPICIOUS");
  expect(lured.suspicionTile).toEqual({ x: 14, y: 10 });
  // Turns 2 and 3: head for the exit at (18,1).
  await hand(frame, ["Sprint", "Walk"]);
  expect(await play(frame, 0, 17, 6)).toBe(true);
  expect(await play(frame, 0, 17, 4)).toBe(true);
  await endTurn(frame);
  expect(await frame.evaluate(() => window.__debug.phase)).toBe("playing");
  await hand(frame, ["Sprint", "Walk"]);
  expect(await play(frame, 0, 17, 1)).toBe(true);
  expect(await play(frame, 0, 18, 1)).toBe(true);
  expect(await frame.evaluate(() => window.__debug.phase)).toBe("won");
  expect((await frame.evaluate(() => window.__debug.player)).hp).toBe(10);
  expect(errors).toEqual([]);
});

test("win by elimination: a brawl is survivable but costly", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("/index.html");
  const frame = await gameFrame(page);
  await frame.evaluate(() => {
    const d = window.__debug.dev;
    d.startMap(1);
    d.placePlayer(1, 1);
    d.placeGuard(0, 2, 1);
    d.placeGuard(1, 1, 2);
  });
  // Turn 1: Strike and Knife the first guard (10 -> 3). Both guards hit back.
  await hand(frame, ["Strike", "Knife", "Walk"]);
  await play(frame, 0, 2, 1);
  await play(frame, 0, 2, 1);
  await endTurn(frame);
  expect((await frame.evaluate(() => window.__debug.player)).hp).toBe(4);
  // Turn 2: Knife finishes the first guard, Strike the second (10 -> 6).
  await hand(frame, ["Knife", "Strike", "Walk"]);
  await play(frame, 0, 2, 1);
  await play(frame, 0, 1, 2);
  expect(await frame.evaluate(() => window.__debug.guards.length)).toBe(1);
  await endTurn(frame);
  expect((await frame.evaluate(() => window.__debug.player)).hp).toBe(1);
  // Turn 3: Strike and Knife (6 -> 2 -> dead).
  await hand(frame, ["Strike", "Knife", "Walk"]);
  await play(frame, 0, 1, 2);
  await play(frame, 0, 1, 2);
  expect(await frame.evaluate(() => window.__debug.phase)).toBe("won");
  expect(errors).toEqual([]);
});
