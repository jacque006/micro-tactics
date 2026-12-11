# Susurrate: Prototype 1, "The Audition"

A turn-based stealth-tactics prototype in a single HTML file. One question: **is making noise to deceive a guard as strong a plan as attacking it?** (The earlier game, Micro Tactics, is on tag `v0.0.1`.)

**Play it** at https://jacque006.github.io/micro-tactics/, or download the HTML file from any CI run and open it offline.

You are a hero with a fixed 12-card deck on a 20x14 map with two guards. Reach the exit, or eliminate both guards. You lose at 0 HP.

## Controls (mouse / touch)

| Input | Action |
| --- | --- |
| Tap a map on the title screen | Start it |
| Tap a card | Select it (blue tiles = where it can go, red = what it can hit). Tap it again to deselect |
| Tap a highlighted tile | Play the selected card there |
| Tap Listen | Plays at once |
| END TURN button | End your turn; the guards move |
| Tap on the win / lose screen | Back to the title, to pick a map |

## Cards

12 cards, no deckbuilding. Hand of 5 to start, draw 2 at the start of each later turn, play up to 2 cards a turn, discard down to 7 at the end of the turn. An empty deck reshuffles the discards. **Pity rule:** if your hand has no movement card at the end of your turn, you draw until it does. The first game after a page load always opens with Walk, Sneak, Pebble Toss, Knife and Listen; every other draw is random.

| Card | Count | Effect | Noise radius |
| --- | --- | --- | --- |
| Walk | 3 | Move up to 2 tiles | 2 |
| Sneak | 2 | Move 1 tile | 1 |
| Sprint | 1 | Move up to 3 tiles | 4 |
| Pebble Toss | 1 | Pick any floor tile within 4; the noise is made **there** | 3 (at the target) |
| Knife | 2 | 3 damage to an adjacent guard | 2 |
| Strike | 2 | 4 damage to an adjacent guard | 5 |
| Listen | 1 | Show the last 3 turns of noise as fuzzy zones, even far away | none |

## Noise

Every action makes a noise event `{ x, y, strength, turn }`. A guard hears an event if it is within `strength` tiles (straight-line distance, through walls) and goes to the **event tile**, which may be a lie. Moving onto gravel adds 2 to the noise radius of a move. A blow that lands on the hero (3 damage from a guard) is also a radius 5 event. Guards make footstep noise (radius 2, +2 on gravel) that other guards ignore; you only see it when you are within its radius or have played Listen.

## Seeing

Vision is 6 tiles, blocked by walls. Tiles are unknown (black), visited (dimmed) or visible. **A guard is drawn only on a visible tile.** Noise you cannot see the cause of shows as a blurred ring around the event tile that fades over 2 turns: "somewhere over there", never "there".

## Guards

Two per map, each walking its own waypoints. Guards see 5 tiles (a tile less than you do), 2 tiles of movement a turn, 10 HP, 3 damage per hit.

- **PATROL**: walk the waypoints.
- **SUSPICIOUS**: heard an event: walk to that tile, look at 2 tiles next to it, then go back to PATROL.
- **ALERTED**: has line of sight to you: chase your last seen tile, hit you when it starts its turn next to you. When it loses sight of you it turns SUSPICIOUS at that tile.

## Maps

Gravel Yard, Warehouse and Cloister, each a string constant in `game.html` (`#` wall, `.` grass, `,` gravel, `E` exit, `@` start). Both win conditions work on each.

## Architecture

- **`game.html` is the whole game:** one inline script drawing on one canvas.
- **`tools/build.py` turns it into `dist/index.html`:** a small shell page (`shell/`) that runs the game inside a sandboxed iframe under a strict CSP. The result is one self-contained file that works hosted anywhere or opened from disk. [SECURITY.md](SECURITY.md) explains what the sandbox allows.
- **Board:** 20x14 tiles of 16px (320x224) above a 64px panel with your hand, on a 320x288 canvas. Pointer events, so mouse and touch share one code path. The game has no audio and no saves.
- **Debug handle:** `__debug` (a top-level `var`, so `window.__debug` inside the game frame) exposes `phase`, `mapIndex`, `turn` (and `wave`, the older name), `pityDraws`, `player` (`x`, `y`, `hp`, `handSize`, `hand`, `selected`), `guards` (and `enemies`: `x`, `y`, `hp`, `state`, `suspicionTile`), `noiseEvents` (last 3 turns) and `visibleSet(x, y)`. `__debug.dev` holds test hooks: `startMap`, `placePlayer`, `placeGuard`, `setGuardHp`, `setHand`, `play(handIndex, x, y)`, `endTurn`.

## Working on it

```sh
npm ci                          # Playwright and acorn; no install scripts run
npx playwright install chromium
python3 tools/dev.py            # rebuilds on save, serves http://127.0.0.1:8000/
npm test                        # game and security suites, in Chromium
```

`python3 tools/build.py` builds once. It refuses a `game.html` that uses a browser API outside `tools/api-allowlist.json`, and says which line.

## Working with Claude

- **On an issue you opened:** mention `@claude` in the body or a comment. Claude pushes a `claude/` branch and opens the PR itself; you review and approve it before it can merge.
- **On a PR:** review as usual, inline comments included, then leave one ordinary PR comment that mentions `@claude`, such as "@claude please address my review". Inline review comments and review summaries don't start a run by themselves ([SECURITY.md](SECURITY.md) explains why). Once a run starts, Claude reads them along with the rest of the PR.
- Claude reads only your comments, and acts only on issues and PRs that you (or Claude) opened. It can change `game.html`, `tests/game/` and this README. For anything else it describes the change for you to make.

## Previews, downloads and screenshots

- Every open PR gets a playable preview at `https://jacque006.github.io/micro-tactics/pr/<number>/`. A comment on the PR links it and shows up to 3 screenshots and a GIF, and it updates on every push. It appears about two minutes after the PR opens or changes.
- `tests/game/capture.json` decides what those screenshots show. Edit it to show your PR's feature (format: [tools/CAPTURE.md](tools/CAPTURE.md)).
- Every CI run, on every branch, has a single-file download of that build in its summary.

## Assets and licenses

No external assets. All graphics are drawn procedurally on the canvas.
