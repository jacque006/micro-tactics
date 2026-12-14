# Susurrate: Prototype 2, "Versión Dos"

A turn-based stealth-tactics prototype in a single HTML file. Prototype 1 showed that information wins when you have a sensor advantage. Prototype 2 levels the field: **with the guards seeing as far as you, hearing as well as you, sharing what they know and acting twice a turn, is manipulating what they believe still the winning move?** (The earlier game, Micro Tactics, is on tag `v0.0.1`.)

**Play it** at https://jacque006.github.io/micro-tactics/, or download the HTML file from any CI run and open it offline.

You are a hero with a fixed 12-card deck on a 20x14 map with two guards. Reach the exit, or eliminate both guards. You lose at 0 HP.

## Controls (mouse / touch)

| Input | Action |
| --- | --- |
| Tap a map on the title screen | Start it |
| Tap a card | Select it **as a MOVE** (blue tiles = how far it can take you) |
| Tap the selected card again | Switch it to its **EFFECT** (blue = where it can go, red = what it can hit). A third tap deselects |
| Tap a highlighted tile | **Preview**: white rings show the noise that would make. Tap the same tile again to commit |
| Listen (effect) | Tap your own tile to play it |
| END TURN button | End your turn; the guards act |
| Tap on the win / lose screen | Back to the title, to pick a map |

## Cards

Every card is an action card, and **any card can be played as a move instead** (a card played as a move does only the move, no effect). There are no move cards. 12 cards: Knife x4, Strike x2, Pebble x3, Listen x3. Hand of 5 to start, draw 2 at the start of each later turn, play up to 2 cards a turn, discard down to 7 at the end of the turn. An empty deck reshuffles the discards. The first game after a page load always opens with Knife, Pebble, Listen, Strike and Knife; every other draw is random.

| Card | Count | Noise | Move range | Noise per emission as a move | Effect |
| --- | --- | --- | --- | --- | --- |
| Listen | 3 | 1 | 2 | 1 | Shows all noise of the last 3 turns as fuzzy zones, even out of sight. Makes none |
| Knife | 4 | 2 | 3 | 1 | 3 damage to an adjacent guard; noise 2 at the target |
| Pebble | 3 | 4 | 4 | 3 | Pick any floor tile within 4 (no wall between); noise 4 **there** |
| Strike | 2 | 5 | 4 | 4 | 4 damage to an adjacent guard; noise 5 at the target |

Move range is `floor(log2(noise)) + 2`; a move's noise is `max(1, noise - 1)`.

**Double move:** play a second card as a move straight after a first one and it goes 1 tile farther, so the two together go `range(first) + range(second) + 1`. That is the only way to make a real leap. Each card's move is its own noise segment.

## Noise

Every action makes noise events `{ x, y, strength, turn, side }`; `strength` is a radius in tiles. The hero and the guards use the same events and the same hearing: you hear an event if you are within its radius, and so does a guard (straight-line distance, through walls).

- A walker (a move, or a guard's footsteps) makes noise **along the path**: at its start tile and every 2 tiles after. A guard that hears one segment learns only that segment, so sneak-then-sprint leaves a split record.
- Noise made on **gravel** gets +2 radius. Grass adds nothing. Of equally short paths, the hero's move takes the one with the least gravel.
- A guard's footsteps are radius 1 and a blow on you is radius 3. You see these only within their radius, or after Listen. Guards ignore guard noise.
- Events are remembered for 3 turns.

## Seeing

Vision is 6 tiles for everyone, blocked by walls. Tiles are unknown (black), visited (dimmed) or visible. **A guard is drawn only on a visible tile.** Noise you cannot see the cause of shows as a blurred ring around the event tile that fades over 2 turns: "somewhere over there", never "there".

## Guards

Two per map, each walking its own authored waypoints. 10 HP, 3 damage per hit, vision 6 like you. They share everything: **anything one guard sees or hears, both know at once.** One sight of you tells both guards where you were last seen.

Each turn a guard has **two actions**: move (up to 4 tiles in all, which it may split over its moves) and/or attack (one attack per turn, an adjacent hero it sees, 3 damage). A pebble that lands on a guard hurts it for 1. Cards show `→ n` (move range), `🔊 n` (noise) and `⚡` (effect). There are no guard cards and no attacks of opportunity.

- **PATROL**: walk the waypoints.
- **SUSPICIOUS**: head for the team's best belief (the newest heard noise, or the last-seen tile), look at 2 tiles beside it, then go back to PATROL. A belief that can't be reached is dropped.
- **ALERTED**: this guard has line of sight to you: chase the last-seen tile, attack when adjacent. It turns SUSPICIOUS when it loses sight.

**Guards act only on beliefs.** A guard's targets come from the shared belief set (heard events and last-seen tiles); it never reads your real position unless you are in a guard's line of sight, and the tests check that. The belief tile may be a lie: a pebble, or the start of a move you have since finished.

## Maps

Gravel Run, Pump House and Cloister II, each a string constant in `game.html` (`#` wall, `.` grass, `,` gravel, `E` exit, `@` start). Each has corridors, chokepoints and a loud gravel highway to the exit with a longer, quiet grass bypass beside it. Both win conditions work on each.

## Architecture

- **`game.html` is the whole game:** one inline script drawing on one canvas.
- **`tools/build.py` turns it into `dist/index.html`:** a small shell page (`shell/`) that runs the game inside a sandboxed iframe under a strict CSP. The result is one self-contained file that works hosted anywhere or opened from disk. [SECURITY.md](SECURITY.md) explains what the sandbox allows.
- **Board:** 20x14 tiles of 16px (320x224) above a 64px panel with your hand, on a 320x288 canvas. Pointer events, so mouse and touch share one code path. The game has no audio and no saves.
- **Debug handle:** `__debug` (a top-level `var`, so `window.__debug` inside the game frame) exposes `phase`, `mapIndex`, `turn` (and `wave`, the older name), `listening`, `player` (`x`, `y`, `hp`, `handSize`, `hand` card names, `selected`, `mode`), `guards` (and `enemies`: `x`, `y`, `hp`, `state`, `beliefTile`), `sharedBeliefs` (`x`, `y`, `kind`, `turn`), `noiseEvents` (last 3 turns, with `side`), `deckCounts`, `maps`, and `visibleSet(x, y)`. `__debug.dev` holds test hooks: `startMap`, `startArena(rows, patrols)`, `placePlayer`, `placeGuard`, `setGuardHp`, `setHand`, `addBelief`, `play(handIndex, x, y)` (effect), `move(handIndex, x, y)` (as a move), `preview(handIndex, "move" | "effect", x, y)`, `endTurn`.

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
