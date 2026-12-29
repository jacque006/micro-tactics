// Gameplay checks for Susurrate Prototype 2 ("Versión Dos", the fair duel). The game runs inside
// the sandboxed frame #game-frame, so read its state through that frame (gameFrame below).
// The CSP and sandbox are checked in tests/security/.
//
// The tests assert state read from window.__debug, never pixels. Most of them start a small test
// map (tests/game/arenas.js) with __debug.dev.startArena, place the hero, the guards and the hand
// with the other dev hooks, then act through the same functions the UI calls:
//   dev.move(i, x, y)   play hand[i] as a MOVE to (x, y)
//   dev.play(i, x, y)   play hand[i] as its EFFECT at (x, y)  (Listen ignores x and y)
//   dev.endTurn()       end the hero's turn; the guards act
// Both return true if the card was played and false if the game refused it (a refusal costs nothing).
const { test, expect } = require("@playwright/test");
const fs = require("fs");
const path = require("path");
const { validateScenario } = require("../../tools/capture.js");
const { ARENA_A, ARENA_B } = require("./arenas.js");

async function gameFrame(page) {
  const handle = await page.locator("#game-frame").elementHandle();
  const frame = await handle.contentFrame();
  await frame.waitForFunction(() => typeof window.__debug === "object");
  return frame;
}

// Start an arena. opts: hero {x, y}, guards [{x, y}, {x, y}] (default: where the patrols start), hand [names].
async function setup(page, arena, opts) {
  await page.goto("/index.html");
  const frame = await gameFrame(page);
  await frame.evaluate(({ arena, opts }) => {
    const d = window.__debug.dev;
    d.startArena(arena.rows, arena.patrols);
    d.placePlayer(opts.hero.x, opts.hero.y);
    (opts.guards || []).forEach((g, i) => { d.placeGuard(i, g.x, g.y); });
    d.setHand(opts.hand || []);
  }, { arena, opts });
  return frame;
}

const move = (frame, i, x, y) => frame.evaluate(([i, x, y]) => window.__debug.dev.move(i, x, y), [i, x, y]);
const play = (frame, i, x, y) => frame.evaluate(([i, x, y]) => window.__debug.dev.play(i, x, y), [i, x, y]);
const endTurn = (frame) => frame.evaluate(() => window.__debug.dev.endTurn());
const events = (frame) => frame.evaluate(() => window.__debug.noiseEvents);
const guard = (frame, i) => frame.evaluate((i) => window.__debug.guards[i], i);
const player = (frame) => frame.evaluate(() => window.__debug.player);
const short = (list) => list.map((e) => ({ x: e.x, y: e.y, strength: e.strength }));

// The guards are sealed in arena A's chamber, far from the hall.
const SEALED = [{ x: 13, y: 9 }, { x: 17, y: 11 }];

// ---------- 1. Boot, maps ----------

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
      handSize: window.__debug.player.handSize
    }));
    expect(state).toEqual({ turn: 1, guards: 2, hp: 10, handSize: 5 });
  }
  await page.waitForTimeout(300);
  expect(errors).toEqual([]);
});

test("each authored map is well formed and both wins are reachable on foot", async ({ page }) => {
  await page.goto("/index.html");
  const frame = await gameFrame(page);
  const maps = await frame.evaluate(() => window.__debug.maps);
  expect(maps).toHaveLength(3);
  for (const m of maps) {
    expect(m.rows, m.name).toHaveLength(14);
    m.rows.forEach((r) => { expect(r, m.name).toHaveLength(20); });
    const flat = m.rows.join("");
    expect(flat.split("@").length - 1, m.name + " has one start").toBe(1);
    expect(flat.includes("E"), m.name + " has an exit").toBe(true);
    expect(flat.includes(","), m.name + " has gravel").toBe(true);
    expect(flat.includes("."), m.name + " has grass").toBe(true);
    expect(m.patrols, m.name + " has two guards").toHaveLength(2);
    // Flood fill from the start over non-wall tiles.
    const start = { x: m.rows.findIndex((r) => r.includes("@")) };
    start.y = start.x;
    start.x = m.rows[start.y].indexOf("@");
    const reached = new Set([start.x + "," + start.y]);
    const queue = [start];
    while (queue.length) {
      const c = queue.shift();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const x = c.x + dx, y = c.y + dy, k = x + "," + y;
        if (!reached.has(k) && m.rows[y] && m.rows[y][x] !== undefined && m.rows[y][x] !== "#") {
          reached.add(k);
          queue.push({ x, y });
        }
      }
    }
    const exit = { y: m.rows.findIndex((r) => r.includes("E")) };
    exit.x = m.rows[exit.y].indexOf("E");
    expect(reached.has(exit.x + "," + exit.y), m.name + ": exit reachable").toBe(true);
    for (const patrol of m.patrols) {
      expect(patrol.length, m.name + ": a route has waypoints").toBeGreaterThanOrEqual(2);
      for (const [x, y] of patrol) {
        expect(reached.has(x + "," + y), m.name + ": waypoint " + x + "," + y + " reachable").toBe(true);
      }
    }
  }
});

// ---------- 2. Universal movement ----------

// [card, noise, move range, noise per emission]: range = floor(log2(noise)) + 2, emission = max(1, noise - 1).
const CARD_TABLE = [["LISTEN", 1, 2, 1], ["KNIFE", 2, 3, 1], ["PEBBLE", 4, 4, 3], ["STRIKE", 5, 4, 4]];

test("the card table follows the formulas", () => {
  for (const [name, noise, range, emission] of CARD_TABLE) {
    expect(Math.floor(Math.log2(noise)) + 2, name + " range").toBe(range);
    expect(Math.max(1, noise - 1), name + " emission").toBe(emission);
  }
});

for (const [name, noise, range, emission] of CARD_TABLE) {
  test(name + " as a move goes " + range + " tiles at most and emits " + emission + " at the start and every 2 tiles", async ({ page }) => {
    const frame = await setup(page, ARENA_A, { hero: { x: 1, y: 3 }, guards: SEALED, hand: [name] });
    // One tile too far is refused, and the refusal costs nothing.
    expect(await move(frame, 0, 1 + range + 1, 3)).toBe(false);
    expect(await events(frame)).toEqual([]);
    expect((await player(frame)).handSize).toBe(1);
    // The full range works, and the card does only movement.
    expect(await move(frame, 0, 1 + range, 3)).toBe(true);
    expect((await player(frame)).x).toBe(1 + range);
    const expected = [];
    for (let i = 0; i <= range; i += 2) { expected.push({ x: 1 + i, y: 3, strength: emission }); }
    expect(short(await events(frame))).toEqual(expected);
    for (const e of await events(frame)) {
      expect(e).toMatchObject({ turn: 1, side: "hero" });
    }
    expect(noise).toBeGreaterThan(0);
  });
}

test("a card used as a move has no effect: Strike next to a guard only moves", async ({ page }) => {
  const frame = await setup(page, ARENA_A, { hero: { x: 1, y: 3 }, guards: [{ x: 2, y: 3 }, SEALED[1]], hand: ["STRIKE"] });
  expect(await move(frame, 0, 1, 2)).toBe(true);
  expect((await guard(frame, 0)).hp).toBe(10);
});

test("a move cannot go through a wall or onto a guard", async ({ page }) => {
  const frame = await setup(page, ARENA_B, { hero: { x: 10, y: 3 }, hand: ["STRIKE", "STRIKE"] });
  expect(await move(frame, 0, 12, 3)).toBe(false); // 2 tiles away, but the wall at x=11 is between
  expect(await move(frame, 0, 0, 3)).toBe(false); // a wall tile
  expect((await player(frame)).handSize).toBe(2);
});

// ---------- 3. Gravel ----------

test("a move across gravel emits +2 radius there; the same move on grass does not", async ({ page }) => {
  // Row 1 has gravel at x 6-8. Path from (4,1): (4,1) (5,1) (6,1) (7,1): emissions at (4,1) and (6,1).
  const gravel = await setup(page, ARENA_A, { hero: { x: 4, y: 1 }, guards: SEALED, hand: ["KNIFE"] });
  expect(await move(gravel, 0, 7, 1)).toBe(true);
  expect(short(await events(gravel))).toEqual([{ x: 4, y: 1, strength: 1 }, { x: 6, y: 1, strength: 3 }]);
  // Control: the same move on row 3 (grass).
  const grass = await setup(page, ARENA_A, { hero: { x: 4, y: 3 }, guards: SEALED, hand: ["KNIFE"] });
  expect(await move(grass, 0, 7, 3)).toBe(true);
  expect(short(await events(grass))).toEqual([{ x: 4, y: 3, strength: 1 }, { x: 6, y: 3, strength: 1 }]);
});

test("the gravel bonus counts only for emissions made ON gravel", async ({ page }) => {
  // Start on grass at (5,1), end on gravel at (8,1): emissions at (5,1) grass and (7,1) gravel.
  const frame = await setup(page, ARENA_A, { hero: { x: 5, y: 1 }, guards: SEALED, hand: ["KNIFE"] });
  expect(await move(frame, 0, 8, 1)).toBe(true);
  expect(short(await events(frame))).toEqual([{ x: 5, y: 1, strength: 1 }, { x: 7, y: 1, strength: 3 }]);
});

test("a move prefers the path with less gravel when two paths are equally short", async ({ page }) => {
  // (6,2) to (9,1) is 4 steps by several routes; some cross the gravel on row 1 (x 6-8), one does not.
  const frame = await setup(page, ARENA_A, { hero: { x: 6, y: 2 }, guards: SEALED, hand: ["STRIKE"] });
  expect(await move(frame, 0, 9, 1)).toBe(true);
  expect(short(await events(frame)).every((e) => e.strength === 4)).toBe(true);
});

// ---------- 4. Double move ----------

test("a chained double move goes range(first) + range(second) + 1, with a separate noise profile per segment", async ({ page }) => {
  const frame = await setup(page, ARENA_A, { hero: { x: 1, y: 3 }, guards: SEALED, hand: ["KNIFE", "STRIKE"] });
  expect(await move(frame, 0, 4, 3)).toBe(true); // Knife: 3 tiles, emission 1
  // Strike alone would go 4; chained it goes 4 + 1 = 5. Total 3 + 4 + 1 = 8, more than either card alone.
  expect(await move(frame, 0, 10, 3)).toBe(false);
  expect(await move(frame, 0, 9, 3)).toBe(true);
  expect((await player(frame)).x).toBe(9);
  expect(await frame.evaluate(() => window.__debug.phase)).toBe("playing");
  expect(short(await events(frame))).toEqual([
    { x: 1, y: 3, strength: 1 }, { x: 3, y: 3, strength: 1 },   // sneak segment
    { x: 4, y: 3, strength: 4 }, { x: 6, y: 3, strength: 4 }, { x: 8, y: 3, strength: 4 }   // sprint segment
  ]);
});

test("the chain bonus needs two moves: a move after an effect has its normal range", async ({ page }) => {
  const frame = await setup(page, ARENA_A, { hero: { x: 1, y: 3 }, guards: SEALED, hand: ["PEBBLE", "KNIFE"] });
  expect(await play(frame, 0, 2, 3)).toBe(true); // Pebble toss (an effect)
  expect(await move(frame, 0, 5, 3)).toBe(false); // Knife range is 3: (4,3) is the limit
  expect(await move(frame, 0, 4, 3)).toBe(true);
});

test("a hero may play at most 2 cards a turn", async ({ page }) => {
  const frame = await setup(page, ARENA_A, { hero: { x: 1, y: 3 }, guards: SEALED, hand: ["KNIFE", "KNIFE", "KNIFE"] });
  expect(await move(frame, 0, 2, 3)).toBe(true);
  expect(await move(frame, 0, 3, 3)).toBe(true);
  expect(await move(frame, 0, 4, 3)).toBe(false);
  expect((await player(frame)).handSize).toBe(1);
});

// ---------- 5. Belief purity ----------

test("guards act only on beliefs: a heard-but-unseen hero draws the guard to the noise, never to the hero", async ({ page }) => {
  // Hero at (10,2) in the left room; guard 1 at (13,3) in the right room, behind the wall at x=11.
  const frame = await setup(page, ARENA_B, { hero: { x: 10, y: 2 }, guards: [{ x: 18, y: 5 }, { x: 13, y: 3 }], hand: ["STRIKE"] });
  // Strike as a move to (10,5): emissions of radius 4 at (10,2) and (10,4). The hero ends at (10,5).
  expect(await move(frame, 0, 10, 5)).toBe(true);
  const emitted = (await events(frame)).map((e) => e.x + "," + e.y);
  expect(emitted).toEqual(["10,2", "10,4"]);
  expect(await frame.evaluate(() => window.__debug.visibleSet(13, 3))).toBe(false);
  await endTurn(frame);
  const truth = await player(frame);
  expect({ x: truth.x, y: truth.y }).toEqual({ x: 10, y: 5 });
  for (let turn = 0; turn < 3; turn++) {
    const g = await guard(frame, 1);
    expect(g.state).toBe("SUSPICIOUS");
    expect(emitted).toContain(g.beliefTile.x + "," + g.beliefTile.y);
    expect(g.beliefTile).not.toEqual({ x: truth.x, y: truth.y });
    expect(await frame.evaluate(() => window.__debug.sharedBeliefs.map((b) => b.kind))).not.toContain("seen");
    await endTurn(frame);
  }
});

test("a guard outside every event radius stays on PATROL with no belief", async ({ page }) => {
  const frame = await setup(page, ARENA_B, { hero: { x: 10, y: 2 }, guards: [{ x: 18, y: 5 }, { x: 13, y: 3 }], hand: ["KNIFE"] });
  await move(frame, 0, 7, 2); // radius 1 noise, nowhere near a guard
  await endTurn(frame);
  for (const i of [0, 1]) {
    const g = await guard(frame, i);
    expect(g.state).toBe("PATROL");
    expect(g.beliefTile).toBeNull();
  }
  expect(await frame.evaluate(() => window.__debug.sharedBeliefs)).toEqual([]);
});

test("an enemy with no line of sight is never in the visible set", async ({ page }) => {
  const frame = await setup(page, ARENA_B, { hero: { x: 10, y: 2 }, guards: [{ x: 18, y: 5 }, { x: 13, y: 3 }], hand: ["STRIKE"] });
  const hidden = () => frame.evaluate(() => window.__debug.guards.map((g) => window.__debug.visibleSet(g.x, g.y)));
  expect(await hidden()).toEqual([false, false]);
  await move(frame, 0, 10, 5);
  expect(await hidden()).toEqual([false, false]); // events exist now, the guards are still unseen
  // Control: a guard standing in the open next to the hero is visible.
  await frame.evaluate(() => window.__debug.dev.placeGuard(0, 9, 5));
  expect(await frame.evaluate(() => window.__debug.visibleSet(9, 5))).toBe(true);
});

// ---------- 6. Team share ----------

test("team-share: one guard sees the hero and the other, with no line of sight, heads for the last-seen tile", async ({ page }) => {
  const frame = await setup(page, ARENA_B, { hero: { x: 1, y: 3 }, guards: [{ x: 6, y: 3 }, { x: 13, y: 3 }], hand: ["KNIFE"] });
  expect((await guard(frame, 1)).state).toBe("PATROL");
  await endTurn(frame);
  expect((await guard(frame, 0)).state).toBe("ALERTED");
  const b = await guard(frame, 1);
  expect(b.state).toBe("SUSPICIOUS");
  expect(b.beliefTile).toEqual({ x: 1, y: 3 });
  expect(await frame.evaluate(() => window.__debug.sharedBeliefs.some((s) => s.kind === "seen" && s.x === 1 && s.y === 3))).toBe(true);
  expect(await frame.evaluate(() => window.__debug.visibleSet(13, 3))).toBe(false);
  // It moved, and no more than 4 tiles.
  const moved = Math.abs(b.x - 13) + Math.abs(b.y - 3);
  expect(moved).toBeGreaterThan(0);
  expect(moved).toBeLessThanOrEqual(4);
});

// ---------- 7. Pebble ----------

test("Pebble effect makes noise 4 at the target tile, not at the hero", async ({ page }) => {
  const frame = await setup(page, ARENA_A, { hero: { x: 1, y: 3 }, guards: SEALED, hand: ["PEBBLE", "KNIFE"] });
  expect(await events(frame)).toEqual([]);
  expect(await play(frame, 0, 4, 3)).toBe(true);
  const list = await events(frame);
  expect(list).toHaveLength(1);
  expect(list[0]).toMatchObject({ x: 4, y: 3, strength: 4, turn: 1, side: "hero" });
  expect(list.some((e) => e.x === 1 && e.y === 3)).toBe(false);
  expect((await player(frame)).x).toBe(1);
});

test("Pebble refuses a target more than 4 tiles away or behind a wall, and a refusal costs nothing", async ({ page }) => {
  const frame = await setup(page, ARENA_B, { hero: { x: 10, y: 2 }, hand: ["PEBBLE"] });
  expect(await play(frame, 0, 10, 7)).toBe(false); // wall
  expect(await play(frame, 0, 12, 2)).toBe(false); // 2 tiles away, but the wall at x=11 is between
  expect(await play(frame, 0, 5, 2)).toBe(false); // 5 tiles away
  expect(await events(frame)).toEqual([]);
  expect((await player(frame)).handSize).toBe(1);
  expect(await play(frame, 0, 6, 2)).toBe(true); // 4 tiles away
});

test("a pebble pulls a guard to the tile it landed on", async ({ page }) => {
  const frame = await setup(page, ARENA_B, { hero: { x: 10, y: 3 }, guards: [{ x: 18, y: 5 }, { x: 13, y: 3 }], hand: ["PEBBLE"] });
  // Landing at (10,5): 3.6 tiles from the guard at (13,3), through the wall: heard, not seen.
  expect(await play(frame, 0, 10, 5)).toBe(true);
  await endTurn(frame);
  const g = await guard(frame, 1);
  expect(g.state).toBe("SUSPICIOUS");
  expect(g.beliefTile).toEqual({ x: 10, y: 5 });
});

test("a pebble that lands on a guard deals 1 damage", async ({ page }) => {
  const frame = await setup(page, ARENA_A, { hero: { x: 1, y: 3 }, guards: [{ x: 4, y: 3 }, SEALED[1]], hand: ["PEBBLE", "KNIFE"] });
  const before = await frame.evaluate(() => window.__debug.enemies[0].hp);
  expect(await play(frame, 0, 4, 3)).toBe(true);
  expect(await frame.evaluate(() => window.__debug.enemies[0].hp)).toBe(before - 1);
});

// ---------- 8. Two guard actions ----------

test("a patrolling guard with an unreachable belief still moves at most 4 tiles", async ({ page }) => {
  const frame = await setup(page, ARENA_B, { hero: { x: 1, y: 1 }, guards: [{ x: 18, y: 5 }, { x: 13, y: 3 }], hand: ["KNIFE"] });
  // A belief inside a wall can never be reached. The guard drops it and walks its route.
  await frame.evaluate(() => window.__debug.dev.addBelief(0, 0));
  await endTurn(frame);
  const g = await guard(frame, 1);
  expect(g.state).toBe("PATROL");
  expect(g.beliefTile).toBeNull();
  // Its route runs along row 3 to (17,3): 4 tiles, not 8.
  expect({ x: g.x, y: g.y }).toEqual({ x: 17, y: 3 });
  expect(await frame.evaluate(() => window.__debug.sharedBeliefs)).toEqual([]);
  // Guards make footstep noise on the same event system, tagged with their side.
  expect((await events(frame)).some((e) => e.side === "guard")).toBe(true);
});

test("a guard next to the hero it sees attacks only once in one turn", async ({ page }) => {
  const frame = await setup(page, ARENA_A, { hero: { x: 1, y: 3 }, guards: [{ x: 2, y: 3 }, SEALED[1]], hand: ["KNIFE"] });
  await endTurn(frame);
  expect((await player(frame)).hp).toBe(7); // 1 attack x 3 damage
  expect((await guard(frame, 0)).state).toBe("ALERTED");
  expect(await frame.evaluate(() => window.__debug.hitCount)).toBeGreaterThan(0);
});

test("a guard can move and attack in one turn", async ({ page }) => {
  const frame = await setup(page, ARENA_A, { hero: { x: 1, y: 3 }, guards: [{ x: 4, y: 3 }, SEALED[1]], hand: ["KNIFE"] });
  await endTurn(frame);
  expect({ x: (await guard(frame, 0)).x, y: (await guard(frame, 0)).y }).toEqual({ x: 2, y: 3 });
  expect((await player(frame)).hp).toBe(7); // moved 2, then one attack
});

// ---------- 9. Deck ----------

test("the pity-draw rule and its counter are gone", async ({ page }) => {
  const frame = await setup(page, ARENA_A, { hero: { x: 1, y: 3 }, guards: SEALED, hand: ["LISTEN", "LISTEN"] });
  expect(await frame.evaluate(() => "pityDraws" in window.__debug)).toBe(false);
  await endTurn(frame);
  // 2 cards in hand + exactly 2 drawn: nothing extra is drawn for want of a movement card.
  expect((await player(frame)).handSize).toBe(4);
});

test("the deck holds only the 12 action cards, and every one can move", async ({ page }) => {
  await page.goto("/index.html");
  const frame = await gameFrame(page);
  await frame.evaluate(() => window.__debug.dev.startMap(0));
  expect(await frame.evaluate(() => window.__debug.deckCounts)).toEqual({ KNIFE: 4, STRIKE: 2, PEBBLE: 3, LISTEN: 3 });
});

test("a hand over 7 cards is discarded down to 7 at the end of the turn, then 2 are drawn", async ({ page }) => {
  const frame = await setup(page, ARENA_A, { hero: { x: 1, y: 3 }, guards: SEALED, hand: ["KNIFE", "KNIFE", "KNIFE", "KNIFE", "STRIKE", "STRIKE", "PEBBLE", "PEBBLE"] });
  await endTurn(frame);
  // Discarded down to 7 at the end of the turn, then 2 drawn at the start of the next.
  expect((await player(frame)).handSize).toBe(9);
});

// ---------- Effects ----------

test("Knife does 3 damage for noise 2 at the target; Strike does 4 for noise 5", async ({ page }) => {
  const frame = await setup(page, ARENA_A, { hero: { x: 1, y: 3 }, guards: [{ x: 2, y: 3 }, SEALED[1]], hand: ["KNIFE", "STRIKE", "KNIFE"] });
  expect(await play(frame, 0, 3, 3)).toBe(false); // nothing there
  expect(await play(frame, 0, 2, 3)).toBe(true);
  expect((await guard(frame, 0)).hp).toBe(7);
  expect(short(await events(frame))).toEqual([{ x: 2, y: 3, strength: 2 }]);
  expect(await play(frame, 0, 2, 3)).toBe(true);
  expect((await guard(frame, 0)).hp).toBe(3);
  expect(short(await events(frame))[1]).toEqual({ x: 2, y: 3, strength: 5 });
});

test("Listen emits nothing and reveals the last 3 turns of noise", async ({ page }) => {
  const frame = await setup(page, ARENA_A, { hero: { x: 1, y: 3 }, guards: SEALED, hand: ["LISTEN"] });
  expect(await frame.evaluate(() => window.__debug.listening)).toBe(false);
  expect(await play(frame, 0, 0, 0)).toBe(true);
  expect(await events(frame)).toEqual([]);
  expect(await frame.evaluate(() => window.__debug.listening)).toBe(true);
});

test("noise events are kept for 3 turns", async ({ page }) => {
  const frame = await setup(page, ARENA_A, { hero: { x: 1, y: 3 }, guards: SEALED, hand: ["PEBBLE"] });
  await play(frame, 0, 4, 3);
  for (let i = 0; i < 2; i++) { await endTurn(frame); }
  const fromHero = async () => (await events(frame)).filter((e) => e.turn === 1 && e.side === "hero");
  expect(await fromHero()).toHaveLength(1); // turn 3: still known
  await endTurn(frame);
  expect(await fromHero()).toHaveLength(0);
});

// ---------- Preview ----------

test("the preview shows the noise bill of a move or an effect before it is committed", async ({ page }) => {
  const frame = await setup(page, ARENA_A, { hero: { x: 4, y: 1 }, guards: SEALED, hand: ["KNIFE", "PEBBLE"] });
  const preview = (i, mode, x, y) => frame.evaluate(([i, mode, x, y]) => window.__debug.dev.preview(i, mode, x, y), [i, mode, x, y]);
  expect(short((await preview(0, "move", 7, 1)).rings)).toEqual([{ x: 4, y: 1, strength: 1 }, { x: 6, y: 1, strength: 3 }]);
  expect(short((await preview(1, "effect", 7, 1)).rings)).toEqual([{ x: 7, y: 1, strength: 6 }]); // 4 + 2 for gravel
  expect((await preview(0, "move", 9, 1))).toMatchObject({ ok: false, rings: [] }); // out of range
  // Previewing commits nothing.
  expect(await events(frame)).toEqual([]);
  expect((await player(frame)).handSize).toBe(2);
});

// ---------- Outcomes ----------

test("reaching the exit wins", async ({ page }) => {
  const frame = await setup(page, ARENA_A, { hero: { x: 15, y: 5 }, guards: SEALED, hand: ["KNIFE"] });
  expect(await move(frame, 0, 18, 5)).toBe(true);
  expect(await frame.evaluate(() => window.__debug.phase)).toBe("won");
});

test("eliminating both guards wins", async ({ page }) => {
  const frame = await setup(page, ARENA_A, { hero: { x: 1, y: 3 }, guards: [{ x: 2, y: 3 }, { x: 1, y: 4 }], hand: ["KNIFE", "KNIFE"] });
  await frame.evaluate(() => { window.__debug.dev.setGuardHp(0, 3); window.__debug.dev.setGuardHp(1, 3); });
  expect(await play(frame, 0, 2, 3)).toBe(true);
  expect(await frame.evaluate(() => window.__debug.guards.length)).toBe(1);
  expect(await play(frame, 0, 1, 4)).toBe(true);
  expect(await frame.evaluate(() => window.__debug.phase)).toBe("won");
});

test("hero HP at 0 loses", async ({ page }) => {
  const frame = await setup(page, ARENA_A, { hero: { x: 1, y: 3 }, guards: [{ x: 2, y: 3 }, { x: 1, y: 4 }], hand: ["KNIFE"] });
  await endTurn(frame); // 2 guards x 1 attack x 3 = 6, so 10 -> 4
  expect((await player(frame)).hp).toBe(4);
  await endTurn(frame); // 4 -> -2
  expect(await frame.evaluate(() => window.__debug.phase)).toBe("lost");
  expect((await player(frame)).hp).toBeLessThanOrEqual(0);
});

test("the PR capture scenario is valid", () => {
  const scenario = JSON.parse(fs.readFileSync(path.join(__dirname, "capture.json"), "utf8"));
  expect(validateScenario(scenario)).toEqual([]);
});
