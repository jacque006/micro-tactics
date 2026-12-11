// Small test maps, passed to window.__debug.dev.startArena(rows, patrols). They keep the tests
// independent of the three authored maps. 20 columns by 14 rows each.
// # wall, . grass, , gravel, E exit.

// A: an open hall (x 1-18, y 1-5) with a gravel strip on row 1 (x 6-8) and the exit at (18,5).
// The two guards are sealed in a chamber below it, so nothing in the hall is seen or heard
// unless a test moves a guard in.
const ARENA_A = {
  rows: [
    "####################",
    "#.....,,,..........#",
    "#..................#",
    "#..................#",
    "#..................#",
    "#.................E#",
    "####################",
    "####################",
    "############.......#",
    "############.......#",
    "############.......#",
    "############.......#",
    "############.......#",
    "####################"
  ],
  patrols: [[[13, 9], [17, 9]], [[13, 11], [17, 11]]]
};

// B: a left room (x 1-10, y 1-5) and a right room (x 12-18, y 1-5) split by a solid wall at x=11.
// The only way between them is a long loop: down the column x=5, along row 11, up the column
// x=15. A guard in one room neither sees nor (on foot) reaches the other room for many turns.
const ARENA_B = {
  rows: [
    "####################",
    "#..........#.......#",
    "#..........#.......#",
    "#..........#.......#",
    "#..........#.......#",
    "#..........#......E#",
    "#####.#########.####",
    "#####.#########.####",
    "#####.#########.####",
    "#####.#########.####",
    "#####.#########.####",
    "#####...........####",
    "####################",
    "####################"
  ],
  patrols: [[[6, 3], [9, 3]], [[13, 3], [17, 3]]]
};

module.exports = { ARENA_A, ARENA_B };
