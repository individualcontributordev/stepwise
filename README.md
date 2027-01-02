# Stepwise

An FF7 encounter router that runs in the browser. Enter how far you travel on each screen, see every
random battle before it happens, mark where you walk or menu glitch, and take the result with you.

## Using it

1. **Open route** to load a route file (or drop it on the page).
2. Each screen lists its battles and walking. Click or drag the squares to change where you walk;
   `W` marks walking and `G` marks a menu glitch.
   A purple square is a stutter step: let go of run for one frame just before it, which gives
   walking's danger at nearly running speed. Click it to turn it back to running.
3. **Edit screens** changes distances and encounter values, to build or adjust a route.
4. **Save route** downloads the file to share. **Download notes** gives a plain text list for a run.
   **Export spreadsheet** gives the route in brutalspeed's `RepmStepCount` workbook (`.xls`).

The built-in routes always show the latest published version. Changing one makes your own copy, which
updates leave alone. Your routes are kept in your browser's local storage. Nothing is uploaded anywhere.

One square is 2 on the StepID counter: one running step. A walking step is 4, so two squares.

## Credit and accuracy

The `No Slots TAS (lil_gecko)` route was read from the game's memory while replaying
[lil_gecko's TAS](https://tasvideos.org/4800M).

The two No Slots routes marked (Zheal), Long Range and No Long Range, are Zheal's work, taken from their
route spreadsheets. The math, and the workbook behind **Export spreadsheet**,
are brutalspeed's `RepmStepCount` spreadsheet. The engine was
checked against Excel's results for all of its segments and for randomised walking and glitch inputs.

Enemy formations come from the tables and method in AceZephyr's Final Fantasy VII Formation Router.
Give a screen an area under "Edit screens" to see its enemies. Click a fight to lock it in place or, when it can
be skipped, skip it with the menu. Set the level of up to two Enemy Lure, Enemy Away and Pre-Emptive materia on a screen while editing to see how they move fights. You can keep several routes and switch between them from the list at the top.

Unofficial fan tool, not affiliated with Square Enix.

## Running locally

No build step. Serve the folder with any static server, for example `python -m http.server`.

## Development

Push to `main`. GitHub runs the tests and publishes the site only if they pass. See [tests/README.md](tests/README.md)
for how older route files are kept working.
