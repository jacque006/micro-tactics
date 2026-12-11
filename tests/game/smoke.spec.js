// Gameplay checks for Susurrate Prototype 1 ("The Audition"). The game runs inside the sandboxed
// frame #game-frame, so read its state and find its canvas through that frame (gameFrame below).
// The CSP and sandbox are checked in tests/security/.
//
// The tests assert state read from window.__debug, never pixels. Most of them set up a position
// with the test hooks in __debug.dev (startMap, placePlayer, placeGuard, setGuardHp, setHand) and
// then act through the same play() and endTurn() functions the UI calls.
//
// Map 0 ("Gravel Yard"): the hero starts at (1,1) in the top-left room (x 1-4, y 1-5). A wall
// column at x=5 (y 1-3) separates it from the middle room (x 6-12). The bottom-right
// corner (17,12) is far from everything the tests do.
const { test, expect } = require("@playwright/test");
const fs = require("fs");
const path = require("path");
const { validateScenario } = require("../../tools/capture.js");

const FAR = { x: 17, y: 12 };

async function gameFrame(page) {
  const handle = await page.locator("#game-frame").elementHandle();
  const frame = await handle.contentFrame();
  await frame.waitForFunction(() => typeof window.__debug === "object");
  return frame;
}

// Start map 0 with the hero at (1,1), guard 0 at g0 and guard 1 far away, and the given hand.
async function setup(page, g0, hand) {
  await page.goto("/index.html");
  const frame = await gameFrame(page);
  await frame.evaluate(({ g0, hand, far }) => {
    const d = window.__debug.dev;
    d.startMap(0);
    d.placePlayer(1, 1);
    d.placeGuard(0, g0.x, g0.y);
    d.placeGuard(1, far.x, far.y);
    d.setHand(hand);
  }, { g0, hand, far: FAR });
  return frame;
}

const lastEvent = (frame) => frame.evaluate(() => {
  const e = window.__debug.noiseEvents;
  return e[e.length - 1];
});

test("boots clean: canvas visible, all three maps selectable", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  // Title-screen map buttons, as tile coordinates on the 16px grid.
  const buttons = [[8, 5], [8, 7], [8, 10]];
  for (let i = 0; i < buttons.length; i++) {
    await page.goto("/index.html");
    const frame = await gameFrame(page);
    const canvas = frame.locator("canvas#game");
    await expect(canvas).toBeVisible();
    expect(await frame.evaluate(() => window.__debug.phase)).toBe("title");
    const box = await canvas.boundingBox();
    const size = await canvas.evaluate((c) => ({ w: c.width, h: c.height }));
    await page.mouse.click(
      box.x + ((buttons[i][0] * 16 + 8) * box.width) / size.w,
      box.y + ((buttons[i][1] * 16 + 8) * box.height) / size.h
    );
    expect(await frame.evaluate(() => window.__debug.phase)).toBe("playing");
    expect(await frame.evaluate(() => window.__debug.mapIndex)).toBe(i);
    const state = await frame.evaluate(() => ({
      turn: window.__debug.turn,
      guards: window.__debug.guards.length,
      hp: window.__debug.player.hp,
      handSize: window.__debug.player.handSize,
      pity: window.__debug.pityDraws
    }));
    expect(state).toEqual({ turn: 1, guards: 2, hp: 10, handSize: 5, pity: 0 });
  }
  await page.waitForTimeout(300);
  expect(errors).toEqual([]);
});

test("Pebble Toss makes its noise at the target tile, not at the hero", async ({ page }) => {
  const frame = await setup(page, { x: 7, y: 2 }, ["Pebble Toss", "Walk"]);
  expect(await frame.evaluate(() => window.__debug.noiseEvents)).toEqual([]);
  expect(await frame.evaluate(() => window.__debug.dev.play(0, 4, 2))).toBe(true);
  const events = await frame.evaluate(() => window.__debug.noiseEvents);
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({ x: 4, y: 2, strength: 3, turn: 1 });
  expect(events.some((e) => e.x === 1 && e.y === 1)).toBe(false);
});

test("Pebble Toss refuses a target more than 4 tiles away", async ({ page }) => {
  const frame = await setup(page, { x: 7, y: 2 }, ["Pebble Toss", "Walk"]);
  expect(await frame.evaluate(() => window.__debug.dev.play(0, 8, 1))).toBe(false);
  expect(await frame.evaluate(() => window.__debug.noiseEvents)).toEqual([]);
  expect(await frame.evaluate(() => window.__debug.player.handSize)).toBe(2);
});

test("a guard inside the event radius turns SUSPICIOUS at the event tile in one enemy turn", async ({ page }) => {
  // The guard is at (7,2), 3 tiles from the pebble's tile (4,2), behind the wall at x=5.
  const frame = await setup(page, { x: 7, y: 2 }, ["Pebble Toss", "Walk"]);
  expect((await frame.evaluate(() => window.__debug.guards[0])).state).toBe("PATROL");
  await frame.evaluate(() => window.__debug.dev.play(0, 4, 2));
  await frame.evaluate(() => window.__debug.dev.endTurn());
  const g = await frame.evaluate(() => window.__debug.guards[0]);
  expect(g.state).toBe("SUSPICIOUS");
  expect(g.suspicionTile).toEqual({ x: 4, y: 2 });
  expect(await frame.evaluate(() => window.__debug.turn)).toBe(2);
});

test("a guard outside every event radius stays on PATROL", async ({ page }) => {
  const frame = await setup(page, { x: 7, y: 2 }, ["Pebble Toss", "Walk"]);
  await frame.evaluate(() => window.__debug.dev.play(0, 4, 2));
  await frame.evaluate(() => window.__debug.dev.endTurn());
  const far = await frame.evaluate(() => window.__debug.guards[1]);
  expect(far.state).toBe("PATROL");
  expect(far.suspicionTile).toBeNull();
});

test("an enemy with no line of sight never shows in the visible set", async ({ page }) => {
  const frame = await setup(page, { x: 7, y: 2 }, ["Pebble Toss", "Walk"]);
  const hidden = () => frame.evaluate(() => window.__debug.guards.map((g) => window.__debug.visibleSet(g.x, g.y)));
  expect(await hidden()).toEqual([false, false]);
  await frame.evaluate(() => window.__debug.dev.play(0, 4, 2));
  expect(await hidden()).toEqual([false, false]); // events exist now, the guards are still unseen
  await frame.evaluate(() => window.__debug.dev.endTurn());
  expect(await frame.evaluate(() => window.__debug.visibleSet(17, 12))).toBe(false);
  // Control: the visible set does see a guard standing in the open next to the hero.
  await frame.evaluate(() => window.__debug.dev.placeGuard(0, 2, 1));
  expect(await frame.evaluate(() => window.__debug.visibleSet(2, 1))).toBe(true);
});

test("pity rule: a hand with no movement card gets one at end of turn", async ({ page }) => {
  const frame = await setup(page, { x: 7, y: 2 }, ["Knife", "Strike"]);
  expect(await frame.evaluate(() => window.__debug.pityDraws)).toBe(0);
  await frame.evaluate(() => window.__debug.dev.endTurn());
  expect(await frame.evaluate(() => window.__debug.pityDraws)).toBeGreaterThanOrEqual(1);
  const hand = await frame.evaluate(() => window.__debug.player.hand);
  expect(hand.some((c) => ["Walk", "Sneak", "Sprint"].includes(c))).toBe(true);
});

test("pity rule: a hand that already has a movement card draws no pity cards", async ({ page }) => {
  const frame = await setup(page, { x: 7, y: 2 }, ["Knife", "Walk"]);
  await frame.evaluate(() => window.__debug.dev.endTurn());
  expect(await frame.evaluate(() => window.__debug.pityDraws)).toBe(0);
});

test("Knife makes a radius 2 noise and Strike a radius 5 noise", async ({ page }) => {
  const frame = await setup(page, { x: 2, y: 1 }, ["Knife", "Strike", "Walk"]);
  await frame.evaluate(() => {
    const d = window.__debug.dev;
    d.setGuardHp(0, 3); // one Knife hit kills it
    d.placeGuard(1, 1, 2);
  });
  expect(await frame.evaluate(() => window.__debug.dev.play(0, 2, 1))).toBe(true); // Knife
  expect(await frame.evaluate(() => window.__debug.guards.length)).toBe(1);
  expect(await lastEvent(frame)).toMatchObject({ strength: 2, turn: 1 });
  expect(await frame.evaluate(() => window.__debug.dev.play(0, 1, 2))).toBe(true); // Strike
  expect(await lastEvent(frame)).toMatchObject({ strength: 5, turn: 1 });
  expect((await frame.evaluate(() => window.__debug.guards[0])).hp).toBe(6); // Strike does 4
});

test("a player may play at most 2 cards a turn", async ({ page }) => {
  const frame = await setup(page, { x: 7, y: 2 }, ["Walk", "Sneak", "Sneak", "Sprint"]);
  expect(await frame.evaluate(() => window.__debug.dev.play(0, 1, 2))).toBe(true);
  expect(await frame.evaluate(() => window.__debug.dev.play(0, 1, 3))).toBe(true);
  expect(await frame.evaluate(() => window.__debug.dev.play(0, 1, 4))).toBe(false);
  expect(await frame.evaluate(() => window.__debug.player.handSize)).toBe(2);
});

test("a guard next to a hero it sees attacks, and the hero loses HP", async ({ page }) => {
  const frame = await setup(page, { x: 2, y: 1 }, ["Walk", "Sneak"]);
  expect((await frame.evaluate(() => window.__debug.player)).hp).toBe(10);
  await frame.evaluate(() => window.__debug.dev.endTurn());
  const g = await frame.evaluate(() => window.__debug.guards[0]);
  expect(g.state).toBe("ALERTED");
  expect((await frame.evaluate(() => window.__debug.player)).hp).toBe(7);
  // Being struck is loud: a radius 5 event at the hero's tile.
  const events = await frame.evaluate(() => window.__debug.noiseEvents);
  expect(events.some((e) => e.x === 1 && e.y === 1 && e.strength === 5)).toBe(true);
});

test("reaching the exit wins", async ({ page }) => {
  const frame = await setup(page, { x: 7, y: 2 }, ["Sprint", "Walk"]);
  await frame.evaluate(() => {
    const d = window.__debug.dev;
    d.placePlayer(17, 1); // the exit is at (18,1)
  });
  expect(await frame.evaluate(() => window.__debug.dev.play(0, 18, 1))).toBe(true);
  expect(await frame.evaluate(() => window.__debug.phase)).toBe("won");
});

test("Pebble Toss cannot be thrown through a wall, and a refused throw costs nothing", async ({ page }) => {
  // The hero at (4,2) is 2 tiles from (6,2), but the wall column x=5 is between them.
  const frame = await setup(page, { x: 12, y: 2 }, ["Pebble Toss", "Walk"]);
  await frame.evaluate(() => window.__debug.dev.placePlayer(4, 2));
  expect(await frame.evaluate(() => window.__debug.dev.play(0, 6, 2))).toBe(false);
  expect(await frame.evaluate(() => window.__debug.noiseEvents)).toEqual([]);
  expect(await frame.evaluate(() => window.__debug.player.handSize)).toBe(2);
  // The same card still works on a tile in the open, so the refusal did not use a play.
  expect(await frame.evaluate(() => window.__debug.dev.play(0, 3, 2))).toBe(true);
});

test("a guard's hit on the hero starts the hit effect", async ({ page }) => {
  const frame = await setup(page, { x: 2, y: 1 }, ["Walk"]);
  expect(await frame.evaluate(() => window.__debug.hitCount)).toBe(0);
  await frame.evaluate(() => window.__debug.dev.endTurn()); // the guard sees the hero and turns ALERTED
  await frame.evaluate(() => window.__debug.dev.endTurn()); // next turn it strikes
  expect(await frame.evaluate(() => window.__debug.hitCount)).toBeGreaterThan(0);
});

test("the PR capture scenario is valid", () => {
  const scenario = JSON.parse(fs.readFileSync(path.join(__dirname, "capture.json"), "utf8"));
  expect(validateScenario(scenario)).toEqual([]);
});
